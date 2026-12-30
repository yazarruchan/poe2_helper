import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import sys
import time
from typing import Optional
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

from config import DEFAULT_LEAGUE, FAST_MODEL, OLLAMA_BASE_URL, PRIMARY_MODEL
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
        logger.info("Detected PoE2 item (%s): %s (%s %s)", source, parsed.name, parsed.rarity, parsed.base_type)

        broadcast_event(
            self.state,
            "item",
            {
                "id": event_id,
                "timestamp": _utc_now_iso(),
                "source": source,
                "item": parsed.model_dump(),
            },
        )

        self._analysis_task = asyncio.create_task(
            self._analyze_item(event_id, parsed, source),
            name=f"poe2-item-analysis-{event_id[:8]}",
        )

    async def _analyze_item(self, event_id: str, parsed: ParsedPoE2Item, source: str) -> None:
        model = self.state["model"]
        is_quest = (
            parsed.item_class.strip().lower() == "quest items"
            or parsed.rarity.strip().lower() == "quest"
        )
        if is_quest:
            prompt = (
                f"Analyze this PoE2 quest item copied by the player:\n"
                f"Structured Data: {parsed.model_dump_json()}\n"
                f"Raw Text:\n{parsed.raw_text}\n\n"
                f"Search the official PoE2 Wiki (`poe2_wiki__search` / `poe2_wiki__get_page`) to explain what quest it belongs to, where/which NPC to turn it in to, and what rewards it gives."
            )
            intent = "wiki"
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

    state = {
        "running": True,
        "model": PRIMARY_MODEL,
        "hub": hub,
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
    return {
        "status": "ok",
        "active_model": core["model"],
        "primary_model": PRIMARY_MODEL,
        "fast_model": FAST_MODEL,
        "ollama_base_url": OLLAMA_BASE_URL,
        "connected_mcp_servers": sorted(hub.sessions.keys()),
        "tool_count": len(hub.ollama_tools),
        "default_league": DEFAULT_LEAGUE,
    }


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
