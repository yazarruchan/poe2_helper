import asyncio
import json
import re
import httpx
import pyperclip
from rich.console import Console
from rich.panel import Panel
from rich.markdown import Markdown

from config import OLLAMA_BASE_URL, PRIMARY_MODEL, FAST_MODEL, DEFAULT_LEAGUE
from parser import parse_poe2_item
from mcp_manager import MCPHub

console = Console()

SYSTEM_PROMPT = f"""You are an expert Path of Exile 2 (PoE2) assistant.
Active Default League: "{DEFAULT_LEAGUE}" (Always use this league unless the user explicitly asks for another league, so you do NOT need to call get_leagues first).

You have access to MCP tools for:
1. Live market prices & currency rates (`poe2_market__*`)
2. Local Path of Building 2 character builds (`poe2_pob__*`)
3. Comparing player builds against guide builds (`poe2_guide__*`)
4. Official Path of Exile 2 Wiki (`poe2_wiki__*` — `poe2_wiki__search` & `poe2_wiki__get_page`)

CRITICAL PRICING RULE:
- `poe2scout` returns item prices denominated IN Exalted Orbs (e.g., if Divine Orb shows price `352.69`, that means **1 Divine Orb = 352.69 Exalted Orbs**, NOT 1 Exalted = 352 Divine). Never invert this ratio!

WIKI RULE:
- Always query `poe2_wiki__search` (and `poe2_wiki__get_page` for full details) whenever the user asks about quests, quest items (including where to turn them in and rewards), NPCs, acts, boss mechanics, or game mechanics.

Rules:
- Think and call tools using exact English PoE2 terminology.
- Keep tool query limits reasonable (e.g., limit=15).
- Present your final response clearly and concisely in Turkish (keeping PoE2 item/mod names in English).
"""

MAX_TOOL_CHARS = 12000

_WIKI_INTENT_RE = re.compile(
    r"(?<!\w)(?:quest\w*|görev\w*|npc|boss\w*|act|nerede|nereye|wiki|nasıl|kim\w*)(?!\w)"
)

def is_quest_item_text(text: str) -> bool:
    lower = text.lower()
    return (
        "item class: quest items" in lower
        or "rarity: quest" in lower
        or '"item_class":"quest items"' in lower
        or '"item_class": "quest items"' in lower
        or '"rarity":"quest"' in lower
        or '"rarity": "quest"' in lower
    )

def detect_intent(user_text: str, is_item: bool) -> str:
    lower = user_text.lower()
    if is_item:
        if is_quest_item_text(lower):
            return "wiki"
        return "market"
    if _WIKI_INTENT_RE.search(lower):
        return "wiki"
    if any(k in lower for k in ["price", "fiyat", "divine", "exalted", "market", "piyasa", "kur", "kaç"]):
        return "market"
    if any(k in lower for k in ["build", "pob", "pasif", "passive", "gem", "guide", "rehber", "dps", "ehp"]):
        return "build"
    return "all"

async def ask_ollama(hub: MCPHub, prompt: str, model: str, intent: str) -> str:
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": prompt},
    ]
    tools = hub.get_tools_for_intent(intent)

    async with httpx.AsyncClient(timeout=120.0) as client:
        for step in range(4):
            # Disable tools on the final step to force a clean text answer
            current_tools = tools if step < 3 else []
            payload = {
                "model": model,
                "messages": messages,
                "stream": False,
                "options": {
                    "num_ctx": 16384,
                    "temperature": 0.2
                }
            }
            if current_tools:
                payload["tools"] = current_tools

            resp = await client.post(f"{OLLAMA_BASE_URL}/api/chat", json=payload)
            if resp.status_code != 200:
                return f"Ollama HTTP {resp.status_code} Error: {resp.text}"

            data = resp.json()
            msg = data["message"]
            tool_calls = msg.get("tool_calls")

            if not tool_calls:
                return msg.get("content", "")

            # Append assistant's tool call intent cleanly
            messages.append({
                "role": "assistant",
                "content": msg.get("content") or "",
                "tool_calls": tool_calls,
            })

            # Collect all tool outputs and feed them as a user turn so qwen3 templates never crash
            tool_results_text = []
            for tc in tool_calls:
                fn_name = tc["function"]["name"]
                fn_args = tc["function"].get("arguments", {})
                if isinstance(fn_args, str):
                    fn_args = json.loads(fn_args)
                console.print(f"[dim]→ Calling MCP tool: {fn_name}({fn_args})[/dim]")
                tool_output = await hub.call_tool(fn_name, fn_args)
                if len(tool_output) > MAX_TOOL_CHARS:
                    tool_output = tool_output[:MAX_TOOL_CHARS] + "\n...[truncated]"
                tool_results_text.append(f"### Result from `{fn_name}`:\n{tool_output}")

            messages.append({
                "role": "user",
                "content": "Here are the tool results. Now answer my original question clearly in Turkish:\n\n" + "\n\n".join(tool_results_text),
            })

    return "Tool call limit reached without final response."

async def clipboard_watcher(hub: MCPHub, state: dict):
    last_clip = ""
    try:
        last_clip = pyperclip.paste()
    except Exception:
        pass

    while state["running"]:
        try:
            current = pyperclip.paste()
            if current != last_clip:
                last_clip = current
                parsed = parse_poe2_item(current)
                if parsed:
                    console.print(Panel(f"[bold cyan]Detected Item:[/bold cyan] {parsed.name} ({parsed.rarity} {parsed.base_type})", border_style="cyan"))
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
                    reply = await ask_ollama(hub, prompt, state["model"], intent=intent)
                    console.print(Panel(Markdown(reply), title="Item Analysis", border_style="green"))
        except Exception as e:
            console.print(f"[yellow]Clipboard watcher warning:[/yellow] {e}")
        await asyncio.sleep(0.6)

async def cli_loop(hub: MCPHub, state: dict):
    console.print(Panel(
        f"[bold green]PoE2 Helper Core (Phase 1 CLI)[/bold green]\n"
        f"Ollama: [cyan]{OLLAMA_BASE_URL}[/cyan] | Active Model: [yellow]{state['model']}[/yellow]\n"
        f"• Copy any item in PoE2 ([bold]Ctrl+C[/bold]) for automatic analysis.\n"
        f"• Type a question below, or use [bold]/fast[/bold] (`{FAST_MODEL}`), [bold]/pro[/bold] (`{PRIMARY_MODEL}`), [bold]/quit[/bold].",
        border_style="blue"
    ))

    loop = asyncio.get_running_loop()
    while state["running"]:
        user_input = await loop.run_in_executor(None, lambda: input("\nPoE2 > ").strip())
        if not user_input:
            continue
        if user_input.lower() in ("/quit", "/exit"):
            state["running"] = False
            break
        if user_input.lower() == "/fast":
            state["model"] = FAST_MODEL
            console.print(f"[yellow]Switched model to {FAST_MODEL}[/yellow]")
            continue
        if user_input.lower() == "/pro":
            state["model"] = PRIMARY_MODEL
            console.print(f"[yellow]Switched model to {PRIMARY_MODEL}[/yellow]")
            continue

        intent = detect_intent(user_input, is_item=False)
        with console.status(f"[cyan]Thinking ({state['model']} | intent={intent})...[/cyan]"):
            reply = await ask_ollama(hub, user_input, state["model"], intent=intent)
        console.print(Panel(Markdown(reply), title="PoE2 Assistant", border_style="green"))

async def main():
    hub = MCPHub()
    await hub.connect_all()
    state = {"running": True, "model": PRIMARY_MODEL}
    try:
        await asyncio.gather(
            clipboard_watcher(hub, state),
            cli_loop(hub, state),
        )
    finally:
        await hub.close()

if __name__ == "__main__":
    asyncio.run(main())
