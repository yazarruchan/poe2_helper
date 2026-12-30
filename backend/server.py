import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import sys
import time
from typing import Literal, Optional
import uuid

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
import keyboard
from pydantic import BaseModel, Field
import pyperclip
from sse_starlette.sse import EventSourceResponse
import uvicorn

# Ensure sibling modules in backend/ can be imported regardless of working directory.
_BACKEND_DIR = str(Path(__file__).resolve().parent)
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from build_state import (
    BuildStateStore,
    list_xml_builds,
    match_equipped_items,
    parse_pob_xml_snapshot,
)
from config import DEFAULT_LEAGUE, FAST_MODEL, OLLAMA_BASE_URL, PRIMARY_MODEL, get_pob_directory
from main import ask_ollama, detect_intent
from mcp_manager import MCPHub
from parser import ParsedPoE2Item, parse_poe2_item

logger = logging.getLogger("poe2_helper.server")
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

SERVER_HOST = "127.0.0.1"
SERVER_PORT = 8765

CLIPBOARD_RETRIES = 3
CLIPBOARD_RETRY_DELAY = 0.05  # 50ms between retries for PoE2 clipboard lock
HOTKEY_DELAY = 0.10           # 100ms delay after Ctrl+C before reading clipboard
POLL_INTERVAL = 0.50          # Background clipboard polling interval
POLL_DEDUP_WINDOW = 0.25      # Prevent poll+hotkey double-fire on the same Ctrl+C

ALLOWED_MODELS: dict[str, str] = {
    PRIMARY_MODEL: PRIMARY_MODEL,
    FAST_MODEL: FAST_MODEL,
    "primary": PRIMARY_MODEL,
    "pro": PRIMARY_MODEL,
    "fast": FAST_MODEL,
}

TAURI_CORS_ORIGINS = [
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    "http://localhost:1420",
    "http://127.0.0.1:1420",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]
TAURI_CORS_ORIGIN_REGEX = (
    r"^(https?://(localhost|127\.0\.0\.1)(:\d+)?|https?://tauri\.localhost|tauri://localhost)$"
)


class AskRequest(BaseModel):
    prompt: str = Field(..., min_length=1, description="User question or instruction for PoE2 Assistant.")
    model: Optional[str] = Field(default=None, description="Optional Ollama model override.")


class AskResponse(BaseModel):
    response: str
    model: str
    intent: str


class ModelSwitchRequest(BaseModel):
    model: str = Field(..., min_length=1, description=f"Target model: '{PRIMARY_MODEL}' or '{FAST_MODEL}'.")


class ModelSwitchResponse(BaseModel):
    active_model: str
    previous_model: str


class ActiveBuildRequest(BaseModel):
    active_build: Optional[str] = Field(default=None, description="PoB2 .xml build filename (or null to clear).")
    target_guide: Optional[str] = Field(
        default=None,
        description="Optional guide .xml filename, pobb.in link, or raw PoB2 share code (or null to clear).",
    )


class AnalyzeBuildRequest(BaseModel):
    mode: Literal["audit", "passives", "guide"]
    model: Optional[str] = Field(default=None, description="Optional Ollama model override.")


class AnalyzeBuildResponse(BaseModel):
    mode: str
    active_build: str
    target_guide: Optional[str] = None
    model: str
    response: str


def _parse_build_list_text(raw: str) -> list[str]:
    """Extract .xml filenames from poe2_pob__list_builds output text."""
    names: list[str] = []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            for entry in parsed:
                if isinstance(entry, str) and entry.lower().endswith(".xml"):
                    names.append(Path(entry).name)
                elif isinstance(entry, dict):
                    candidate = entry.get("name") or entry.get("file") or entry.get("filename")
                    if isinstance(candidate, str) and candidate.lower().endswith(".xml"):
                        names.append(Path(candidate).name)
        elif isinstance(parsed, dict):
            for key in ("builds", "files"):
                if isinstance(parsed.get(key), list):
                    for entry in parsed[key]:
                        if isinstance(entry, str) and entry.lower().endswith(".xml"):
                            names.append(Path(entry).name)
    except Exception:
        pass
    if not names:
        for line in (raw or "").splitlines():
            for token in line.replace(",", " ").replace("`", " ").split():
                clean = token.strip(" \t\r\n-•*:'\"()[]")
                if clean.lower().endswith(".xml"):
                    names.append(Path(clean).name)
    return sorted(set(names), key=lambda n: n.lower())


async def _list_available_builds(hub: MCPHub) -> list[str]:
    """List available .xml builds via poe2_pob MCP tool with local directory scan fallback."""
    found = set(list_xml_builds(get_pob_directory()))
    if "poe2_pob__list_builds" in hub.tool_to_server:
        try:
            raw = await hub.call_tool("poe2_pob__list_builds", {})
            for name in _parse_build_list_text(raw):
                found.add(name)
        except Exception as exc:
            logger.debug("poe2_pob__list_builds failed, using directory scan: %s", exc)
    return sorted(found, key=lambda n: n.lower())


async def _refresh_build_snapshot(hub: MCPHub, build_name: str) -> Optional[dict]:
    """Build a cached snapshot using local XML parsing + optional poe2_pob MCP enrichment."""
    snapshot = parse_pob_xml_snapshot(build_name, get_pob_directory())
    if snapshot is None:
        snapshot = {
            "build_name": build_name,
            "summary": {
                "build_name": build_name,
                "class_name": "",
                "ascendancy": "",
                "level": None,
                "main_skill": "",
                "passive_count": 0,
                "stats": {},
                "skill_groups": [],
                "equipped_slots": [],
                "updated_at": _utc_now_iso(),
            },
            "equipped_items": {},
            "pob_code": None,
            "mcp_overview": None,
        }

    if "poe2_pob__analyze_build" in hub.tool_to_server:
        try:
            overview_parts = []
            analysis_text = await hub.call_tool("poe2_pob__analyze_build", {"build_name": build_name})
            if analysis_text:
                overview_parts.append(analysis_text[:2000])
            if "poe2_pob__get_build_stats" in hub.tool_to_server:
                stats_text = await hub.call_tool("poe2_pob__get_build_stats", {"build_name": build_name})
                if stats_text:
                    overview_parts.append(stats_text[:1000])
            if overview_parts:
                snapshot["mcp_overview"] = "\n\n".join(overview_parts)[:3000]
        except Exception as exc:
            logger.warning("Could not enrich snapshot via poe2_pob MCP for '%s': %s", build_name, exc)

    return snapshot


def _format_equipped_items_block(equipped_items: dict[str, str]) -> str:
    if not equipped_items:
        return "(No equipped items found in build XML snapshot.)"
    sections = [f"#### {slot}\n{text}" for slot, text in equipped_items.items()]
    return "\n\n".join(sections)


def _format_build_context_header(store: BuildStateStore) -> str:
    summary = store.summary
    if not summary:
        return f"Active Build File: {store.active_build}"
    parts = [f"Active Build File: {summary.get('build_name') or store.active_build}"]
    identity = " ".join(
        p
        for p in [
            f"Lv.{summary['level']}" if summary.get("level") else "",
            summary.get("ascendancy") or summary.get("class_name") or "",
        ]
        if p
    )
    if identity:
        parts.append(f"Character: {identity}")
    if summary.get("main_skill"):
        parts.append(f"Main Skill: {summary['main_skill']}")
    if summary.get("passive_count"):
        parts.append(f"Allocated Passives: {summary['passive_count']}")
    stats = summary.get("stats") or {}
    if stats:
        compact = ", ".join(f"{k}={v}" for k, v in stats.items())
        parts.append(f"Stats: {compact}")
    return "\n".join(parts)


def _is_xml_build_ref(ref: str) -> bool:
    clean = ref.strip()
    return (
        bool(clean)
        and clean.lower().endswith(".xml")
        and not clean.lower().startswith(("http://", "https://"))
        and " " not in clean
    )


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def broadcast_event(state: dict, event: str, data: dict) -> None:
    """Broadcast an SSE event to all connected subscribers without blocking."""
    subscribers: set[asyncio.Queue[dict]] = state["subscribers"]
    if not subscribers:
        return

    message = {
        "event": event,
        "data": json.dumps(data, ensure_ascii=False),
    }
    for queue in list(subscribers):
        if queue.full():
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            queue.put_nowait(message)
        except asyncio.QueueFull:
            pass


async def read_clipboard_with_retry(
    retries: int = CLIPBOARD_RETRIES,
    delay: float = CLIPBOARD_RETRY_DELAY,
) -> Optional[str]:
    """Read the Windows clipboard with retry logic to handle PoE2's brief lock."""
    loop = asyncio.get_running_loop()
    last_error: Optional[Exception] = None

    for attempt in range(retries + 1):
        try:
            text = await loop.run_in_executor(None, pyperclip.paste)
            return text if isinstance(text, str) else ""
        except Exception as exc:
            last_error = exc
            if attempt < retries:
                await asyncio.sleep(delay)

    logger.warning("Failed to read clipboard after %d retries: %s", retries, last_error)
    return None


class ClipboardMonitor:
    """Watches Windows clipboard via both polling and passive Ctrl+C hotkey listener."""

    def __init__(self, hub: MCPHub, state: dict):
        self.hub = hub
        self.state = state
        self.last_clip: str = ""
        self.hotkey_pending: bool = False
        self._last_poll_text: str = ""
        self._last_poll_time: float = 0.0
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._hotkey_handle: Optional[object] = None
        self._hotkey_task: Optional[asyncio.Task] = None
        self._poll_task: Optional[asyncio.Task] = None
        self._analysis_task: Optional[asyncio.Task] = None

    async def start(self) -> None:
        self._loop = asyncio.get_running_loop()

        initial_clip = await read_clipboard_with_retry()
        if initial_clip is not None:
            self.last_clip = initial_clip

        try:
            # Passive listener only (suppress=False) so Ctrl+C reaches PoE2 unmodified.
            self._hotkey_handle = keyboard.add_hotkey(
                "ctrl+c",
                self._on_ctrl_c,
                suppress=False,
            )
            logger.info("Registered passive Ctrl+C hotkey listener (delay=%.0fms).", HOTKEY_DELAY * 1000)
        except Exception as exc:
            logger.warning("Could not register Ctrl+C hotkey listener (polling remains active): %s", exc)

        self._poll_task = asyncio.create_task(self._poll_loop(), name="poe2-clipboard-poll")

    async def stop(self) -> None:
        if self._hotkey_handle is not None:
            try:
                keyboard.remove_hotkey(self._hotkey_handle)
            except Exception as exc:
                logger.debug("Error removing hotkey hook: %s", exc)
            self._hotkey_handle = None

        tasks = [t for t in (self._poll_task, self._hotkey_task, self._analysis_task) if t and not t.done()]
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    def _on_ctrl_c(self) -> None:
        """Called on the keyboard hook thread; bounce onto the asyncio event loop."""
        loop = self._loop
        if loop is not None and not loop.is_closed():
            loop.call_soon_threadsafe(self._schedule_hotkey_check)

    def _schedule_hotkey_check(self) -> None:
        if not self.state["running"]:
            return
        self.hotkey_pending = True
        if self._hotkey_task and not self._hotkey_task.done():
            self._hotkey_task.cancel()
        self._hotkey_task = asyncio.create_task(self._handle_hotkey_trigger(), name="poe2-hotkey-check")

    async def _handle_hotkey_trigger(self) -> None:
        current_task = asyncio.current_task()
        try:
            await asyncio.sleep(HOTKEY_DELAY)
            text = await read_clipboard_with_retry()
            if text is None:
                return

            # Skip only if the poller just dispatched the exact same copy moments ago.
            if (
                text == self._last_poll_text
                and (time.monotonic() - self._last_poll_time) < POLL_DEDUP_WINDOW
            ):
                return

            await self._process_clipboard_text(text, source="hotkey", force=True)
        except asyncio.CancelledError:
            raise
        finally:
            if self._hotkey_task is current_task:
                self.hotkey_pending = False

    async def _poll_loop(self) -> None:
        while self.state["running"]:
            try:
                await asyncio.sleep(POLL_INTERVAL)
                if not self.state["running"] or self.hotkey_pending:
                    continue

                text = await read_clipboard_with_retry()
                if text is None or self.hotkey_pending:
                    continue

                if text != self.last_clip:
                    await self._process_clipboard_text(text, source="poll", force=False)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Clipboard polling warning: %s", exc)

    async def _process_clipboard_text(self, text: str, source: str, force: bool) -> None:
        if not force and text == self.last_clip:
            return

        self.last_clip = text
        parsed = parse_poe2_item(text)
        if not parsed:
            return

        if source == "poll":
            self._last_poll_text = text
            self._last_poll_time = time.monotonic()

        # Cancel any stale in-flight item analysis when a new copy event arrives.
        if self._analysis_task and not self._analysis_task.done():
            self._analysis_task.cancel()

        event_id = uuid.uuid4().hex
        store: Optional[BuildStateStore] = self.state.get("build_store")
        active_build_name = store.active_build if store else None
        matched_slots: list[str] = []
        if active_build_name and store and store.snapshot:
            matched_slots = list(
                match_equipped_items(
                    parsed.item_class,
                    store.snapshot.get("equipped_items") or {},
                ).keys()
            )
        is_quest = (
            parsed.item_class.strip().lower() == "quest items"
            or parsed.rarity.strip().lower() == "quest"
        )
        logger.info("Detected PoE2 item (%s): %s (%s %s)", source, parsed.name, parsed.rarity, parsed.base_type)

        broadcast_event(
            self.state,
            "item",
            {
                "id": event_id,
                "timestamp": _utc_now_iso(),
                "source": source,
                "active_build": None if is_quest else active_build_name,
                "matched_slots": [] if is_quest else matched_slots,
                "item": parsed.model_dump(),
            },
        )

        self._analysis_task = asyncio.create_task(
            self._analyze_item(event_id, parsed, source),
            name=f"poe2-item-analysis-{event_id[:8]}",
        )

    async def _analyze_item(self, event_id: str, parsed: ParsedPoE2Item, source: str) -> None:
        model = self.state["model"]
        store: Optional[BuildStateStore] = self.state.get("build_store")
        active_build_name = store.active_build if store else None
        is_quest = (
            parsed.item_class.strip().lower() == "quest items"
            or parsed.rarity.strip().lower() == "quest"
        )
        matched_items: dict[str, str] = {}
        if is_quest:
            prompt = (
                f"Analyze this PoE2 quest item copied by the player:\n"
                f"Structured Data: {parsed.model_dump_json()}\n"
                f"Raw Text:\n{parsed.raw_text}\n\n"
                f"Search the official PoE2 Wiki (`poe2_wiki__search` / `poe2_wiki__get_page`) to explain what quest it belongs to, where/which NPC to turn it in to, and what rewards it gives."
            )
            intent = "wiki"
        elif active_build_name and store is not None:
            snapshot = store.snapshot or {}
            equipped_items = snapshot.get("equipped_items") or {}
            matched_items = match_equipped_items(parsed.item_class, equipped_items)
            build_ctx = _format_build_context_header(store)
            if matched_items:
                equipped_block = "\n\n".join(
                    f"[Currently Equipped - {slot}]\n{text}"
                    for slot, text in matched_items.items()
                )
            else:
                equipped_block = "(No direct matching slot found in snapshot.)"
            all_gear_block = _format_equipped_items_block(equipped_items)
            prompt = (
                f"Analyze this PoE2 item copied by the player AND compare it against their active build.\n\n"
                f"### Player Active Build Context\n{build_ctx}\n\n"
                f"### Currently Equipped Matching Slot(s)\n{equipped_block}\n\n"
                f"### Full Equipped Gear Snapshot (Parsed from PoB2 XML)\n{all_gear_block}\n\n"
                f"### Copied Item\nStructured Data: {parsed.model_dump_json()}\n"
                f"Raw Text:\n{parsed.raw_text}\n\n"
                f"Use `poe2_market__*` for pricing (and `poe2_pob__*` for tree/stats/skills — do NOT guess gear as empty; rely on the Equipped Gear Snapshot above).\n"
                f"Structure your Turkish answer strictly into these 3 concise sections:\n"
                f"1. **Build Fit & Upgrade Verdict** — Start with `UPGRADE ✅`, `SIDEGRADE ⚖️`, or `DOWNGRADE ❌` for this specific build and explain why vs the currently equipped slot item.\n"
                f"2. **Modifier Breakdown** — Top Prefix/Suffix highlights and tier quality.\n"
                f"3. **Market Value Estimate** — Live `poe2_market` price estimate denominated in Exalted/Divine."
            )
            intent = "market_build"
        else:
            prompt = (
                f"Analyze this PoE2 item copied by the player:\n"
                f"Structured Data: {parsed.model_dump_json()}\n"
                f"Raw Text:\n{parsed.raw_text}\n\n"
                f"Check market value via tools if relevant, highlight top mods, and give a quick verdict."
            )
            intent = detect_intent(prompt, is_item=True)
        try:
            analysis = await ask_ollama(self.hub, prompt, model, intent=intent)
            broadcast_event(
                self.state,
                "analysis",
                {
                    "id": event_id,
                    "timestamp": _utc_now_iso(),
                    "source": source,
                    "model": model,
                    "active_build": None if is_quest else active_build_name,
                    "matched_slots": list(matched_items.keys()),
                    "item": parsed.model_dump(),
                    "analysis": analysis,
                },
            )
        except asyncio.CancelledError:
            logger.debug("Cancelled superseded analysis for %s", parsed.name)
            raise
        except Exception as exc:
            logger.exception("Item analysis failed for %s", parsed.name)
            broadcast_event(
                self.state,
                "error",
                {
                    "id": event_id,
                    "timestamp": _utc_now_iso(),
                    "source": source,
                    "item_name": parsed.name,
                    "error": str(exc),
                },
            )


@asynccontextmanager
async def lifespan(app: FastAPI):
    hub = MCPHub()
    await hub.connect_all()

    build_store = BuildStateStore()
    state = {
        "running": True,
        "model": PRIMARY_MODEL,
        "hub": hub,
        "build_store": build_store,
        "subscribers": set(),
    }
    monitor = ClipboardMonitor(hub, state)
    await monitor.start()

    app.state.core = state
    app.state.monitor = monitor
    logger.info(
        "PoE2 Helper API ready at http://%s:%d | model=%s | mcp=%s",
        SERVER_HOST,
        SERVER_PORT,
        state["model"],
        sorted(hub.sessions.keys()),
    )

    try:
        yield
    finally:
        state["running"] = False
        await monitor.stop()
        await hub.close()
        logger.info("PoE2 Helper API shut down cleanly.")


app = FastAPI(
    title="PoE2 Helper API",
    description="Local FastAPI backend for the PoE2 Helper Tauri v2 overlay.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=TAURI_CORS_ORIGINS,
    allow_origin_regex=TAURI_CORS_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _get_core(request: Request) -> dict:
    core = getattr(request.app.state, "core", None)
    if core is None:
        raise HTTPException(status_code=503, detail="Backend core is not initialized.")
    return core


@app.get("/health")
async def health(request: Request) -> dict:
    core = _get_core(request)
    hub: MCPHub = core["hub"]
    store: Optional[BuildStateStore] = core.get("build_store")
    return {
        "status": "ok",
        "active_model": core["model"],
        "primary_model": PRIMARY_MODEL,
        "fast_model": FAST_MODEL,
        "ollama_base_url": OLLAMA_BASE_URL,
        "connected_mcp_servers": sorted(hub.sessions.keys()),
        "tool_count": len(hub.ollama_tools),
        "default_league": DEFAULT_LEAGUE,
        "active_build": store.active_build if store else None,
        "target_guide": store.target_guide if store else None,
    }


def _get_build_store(core: dict) -> BuildStateStore:
    store = core.get("build_store")
    if store is None:
        store = BuildStateStore()
        core["build_store"] = store
    return store


@app.get("/builds")
async def get_builds(request: Request) -> dict:
    core = _get_core(request)
    hub: MCPHub = core["hub"]
    store = _get_build_store(core)
    builds = await _list_available_builds(hub)
    return {
        "builds": builds,
        "pob_directory": str(get_pob_directory()),
        **store.public_payload(),
    }


@app.post("/active-build")
async def set_active_build(payload: ActiveBuildRequest, request: Request) -> dict:
    core = _get_core(request)
    hub: MCPHub = core["hub"]
    store = _get_build_store(core)
    fields = payload.model_fields_set

    if "active_build" in fields:
        cleaned_build = (payload.active_build or "").strip() or None
        store.data["active_build"] = cleaned_build
        if cleaned_build:
            store.data["snapshot"] = await _refresh_build_snapshot(hub, cleaned_build)
        else:
            store.data["snapshot"] = None

    if "target_guide" in fields:
        cleaned_guide = (payload.target_guide or "").strip() or None
        store.data["target_guide"] = cleaned_guide

    store.save()
    public = store.public_payload()
    broadcast_event(core, "build_changed", public)
    logger.info(
        "Updated build config: active_build=%s | target_guide=%s",
        store.active_build,
        "set" if store.target_guide else None,
    )
    return public


@app.post("/analyze-build", response_model=AnalyzeBuildResponse)
async def analyze_build(payload: AnalyzeBuildRequest, request: Request) -> AnalyzeBuildResponse:
    core = _get_core(request)
    hub: MCPHub = core["hub"]
    store = _get_build_store(core)

    active_build = store.active_build
    if not active_build:
        raise HTTPException(
            status_code=400,
            detail="No active build selected. Choose a PoB2 .xml build in the header first.",
        )

    target_guide = store.target_guide
    if payload.mode == "guide" and not target_guide:
        raise HTTPException(
            status_code=400,
            detail="No target guide configured. Set a guide .xml file, pobb.in link, or PoB2 share code first.",
        )

    selected_model = (payload.model or "").strip() or core["model"]
    build_ctx = _format_build_context_header(store)
    snapshot = store.snapshot or {}
    equipped_block = _format_equipped_items_block(snapshot.get("equipped_items") or {})
    mcp_overview = snapshot.get("mcp_overview") or ""
    overview_section = f"\n\n### Cached Build Overview\n{mcp_overview}" if mcp_overview else ""

    if payload.mode == "audit":
        intent = "build_audit"
        prompt = (
            f"Perform an organic PoB2 Build Audit WITHOUT comparing to any external guide.\n"
            f"Player Build File: `{active_build}`\n\n"
            f"### Cached Summary\n{build_ctx}{overview_section}\n\n"
            f"### Equipped Gear (Parsed directly from PoB2 XML — use this as ground truth)\n{equipped_block}\n\n"
            f"Use `poe2_pob__validate_build`, `poe2_pob__analyze_build`, and `poe2_pob__optimize_skill_links` "
            f"(with `build_name=\"{active_build}\"`), plus `poe2_wiki__search` / `poe2_wiki__get_page` "
            f"whenever checking keystone or skill mechanics. Base ALL gear evaluation on the Equipped Gear section above.\n\n"
            f"Present your final answer clearly in Turkish with these exact 3 sections:\n"
            f"1. **Critical Mistakes / Bottlenecks** — Uncapped resistances, weak defensive layers, wasted passive travel nodes, or suboptimal support gem links.\n"
            f"2. **Build Opportunities & Synergies** — Keystones, mechanics, or gem combinations that naturally amplify the player's current skills and weapon/stats.\n"
            f"3. **Top 3 Weakest Gear Slots** — Which 3 equipped slots to upgrade next and exact target stats to look for."
        )
    elif payload.mode == "passives":
        intent = "build_audit"
        guide_note = (
            f"\nOptional Target Guide Reference (keep in mind if relevant): `{target_guide[:120]}`"
            if target_guide
            else "\nNo external guide is set — optimize organically around the player's current tree and main skills."
        )
        prompt = (
            f"Recommend the next **5–10 passive skill points** for this PoE2 character.\n"
            f"Player Build File: `{active_build}`{guide_note}\n\n"
            f"### Cached Summary\n{build_ctx}{overview_section}\n\n"
            f"### Equipped Gear (Parsed directly from PoB2 XML — use this as ground truth)\n{equipped_block}\n\n"
            f"Call `poe2_pob__get_nearby_nodes` and `poe2_pob__suggest_optimal_nodes` "
            f"(with `build_name=\"{active_build}\"`, testing goals such as `'damage'` and `'defense'`/`'life'`), "
            f"and use `poe2_wiki__search` / `poe2_wiki__get_page` to verify notable/keystone effects if needed.\n\n"
            f"Present your final answer clearly in Turkish:\n"
            f"- List the highest-value nearby Notable & Keystone clusters to allocate next (in priority order, covering 5–10 points).\n"
            f"- Explain the **DPS vs Survivability trade-off** for each cluster and why it fits this character's current pathing and main skill."
        )
    else:
        intent = "build_guide"
        if _is_xml_build_ref(target_guide or ""):
            prompt = (
                f"Compare the player's active PoB2 build against the selected guide `.xml` build.\n"
                f"Player Build: `{active_build}`\n"
                f"Target Guide Build: `{target_guide}`\n\n"
                f"### Player Cached Summary\n{build_ctx}\n\n"
                f"### Player Equipped Gear (Parsed directly from PoB2 XML — use this as ground truth)\n{equipped_block}\n\n"
                f"Call `poe2_pob__compare_builds` with `build1=\"{active_build}\"` and `build2=\"{target_guide}\"` "
                f"(and `poe2_pob__analyze_build` or `poe2_wiki__*` if needed to clarify keystones/mechanics).\n\n"
                f"Present your final answer clearly in Turkish: prioritize the biggest DPS & EHP upgrades, passive tree gaps, gem link differences, and gear slots to match first."
            )
        else:
            user_pob_code = snapshot.get("pob_code") or ""
            user_ref = (
                f"Player PoB2 Share Code (auto-encoded from `{active_build}`): {user_pob_code}"
                if user_pob_code
                else f"Player Build File: `{active_build}` (could not auto-encode XML; inspect via `poe2_pob__analyze_build`)"
            )
            prompt = (
                f"Compare the player's active PoB2 build against the provided target guide.\n"
                f"{user_ref}\n"
                f"Target Guide (pobb.in link or PoB2 share code): {target_guide}\n\n"
                f"### Player Cached Summary\n{build_ctx}\n\n"
                f"### Player Equipped Gear (Parsed directly from PoB2 XML — use this as ground truth)\n{equipped_block}\n\n"
                f"If a Player PoB2 Share Code is provided above, call `poe2_guide__compare_builds` with "
                f"`user` set to the player share code and `guide` set to the target guide above. "
                f"Present the most impactful upgrades first in Turkish, note any differences where the player's own choice is already better, and preserve any required `notice` caveat verbatim at the end."
            )

    try:
        reply = await ask_ollama(hub, prompt, selected_model, intent=intent)
    except Exception as exc:
        logger.exception("Error processing /analyze-build (mode=%s)", payload.mode)
        raise HTTPException(status_code=500, detail=f"Failed to analyze build: {exc}") from exc

    return AnalyzeBuildResponse(
        mode=payload.mode,
        active_build=active_build,
        target_guide=target_guide,
        model=selected_model,
        response=reply,
    )


@app.post("/ask", response_model=AskResponse)
async def ask(payload: AskRequest, request: Request) -> AskResponse:
    prompt = payload.prompt.strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="Prompt must not be empty.")

    core = _get_core(request)
    hub: MCPHub = core["hub"]
    selected_model = (payload.model or "").strip() or core["model"]
    intent = detect_intent(prompt, is_item=False)

    try:
        reply = await ask_ollama(hub, prompt, selected_model, intent=intent)
    except Exception as exc:
        logger.exception("Error processing /ask request")
        raise HTTPException(status_code=500, detail=f"Failed to query Ollama/MCP: {exc}") from exc

    return AskResponse(response=reply, model=selected_model, intent=intent)


@app.post("/model", response_model=ModelSwitchResponse)
async def switch_model(payload: ModelSwitchRequest, request: Request) -> ModelSwitchResponse:
    requested = payload.model.strip()
    target_model = ALLOWED_MODELS.get(requested) or ALLOWED_MODELS.get(requested.lower())
    if not target_model:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Invalid model '{payload.model}'. "
                f"Allowed values: '{PRIMARY_MODEL}', '{FAST_MODEL}' (or 'primary'/'pro'/'fast')."
            ),
        )

    core = _get_core(request)
    previous_model = core["model"]
    core["model"] = target_model

    broadcast_event(
        core,
        "model_changed",
        {
            "timestamp": _utc_now_iso(),
            "active_model": target_model,
            "previous_model": previous_model,
        },
    )
    logger.info("Switched active model: %s -> %s", previous_model, target_model)

    return ModelSwitchResponse(active_model=target_model, previous_model=previous_model)


@app.get("/events")
async def events(request: Request) -> EventSourceResponse:
    core = _get_core(request)
    hub: MCPHub = core["hub"]
    queue: asyncio.Queue[dict] = asyncio.Queue(maxsize=100)
    core["subscribers"].add(queue)

    async def event_stream():
        try:
            yield {
                "event": "connected",
                "data": json.dumps(
                    {
                        "timestamp": _utc_now_iso(),
                        "active_model": core["model"],
                        "connected_mcp_servers": sorted(hub.sessions.keys()),
                        "default_league": DEFAULT_LEAGUE,
                        **(core["build_store"].public_payload() if core.get("build_store") else {}),
                    },
                    ensure_ascii=False,
                ),
            }
            while core["running"]:
                if await request.is_disconnected():
                    break
                try:
                    message = await asyncio.wait_for(queue.get(), timeout=1.0)
                    yield message
                except asyncio.TimeoutError:
                    continue
        finally:
            core["subscribers"].discard(queue)

    return EventSourceResponse(
        event_stream(),
        ping=15,
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


if __name__ == "__main__":
    uvicorn.run(app, host=SERVER_HOST, port=SERVER_PORT, log_level="info")
