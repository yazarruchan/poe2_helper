import asyncio
from contextlib import AsyncExitStack
import html
import re
import httpx
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from rich.console import Console
from config import load_mcp_servers

console = Console()

POE2_WIKI_API = "https://www.poe2wiki.net/w/api.php"
WIKI_USER_AGENT = "PoE2Helper/0.1 (local PoE2 desktop assistant)"
WIKI_MAX_CHARS = 6000
_HTML_TAG_RE = re.compile(r"<[^>]+>")

class MCPHub:
    def __init__(self):
        self.exit_stack = AsyncExitStack()
        self.sessions: dict[str, ClientSession] = {}
        self.tool_to_server: dict[str, tuple[str, str]] = {}
        self.ollama_tools: list[dict] = []

    async def connect_all(self):
        IGNORED_TOOLS = {
            "poe2_market__get_api_status",
            "poe2_market__get_landing_splash_info",
            "poe2_market__get_item_filters",
            "poe2_market__get_item_base_types",
            "poe2_pob__analyze_items",  # Returns "empty" for all slots on PoE2 v1.0+ XML; backend injects parsed equipped_items directly.
        }
        servers = load_mcp_servers()
        for server_name, cfg in servers.items():
            try:
                params = StdioServerParameters(
                    command=cfg["command"],
                    args=cfg.get("args", []),
                    env={**cfg.get("env", {})} if cfg.get("env") else None,
                )
                read, write = await self.exit_stack.enter_async_context(stdio_client(params))
                session = await self.exit_stack.enter_async_context(ClientSession(read, write))
                await session.initialize()
                self.sessions[server_name] = session

                tools_resp = await session.list_tools()
                for tool in tools_resp.tools:
                    prefixed_name = f"{server_name.replace('-', '_')}__{tool.name}"
                    if prefixed_name in IGNORED_TOOLS:
                        continue
                    self.tool_to_server[prefixed_name] = (server_name, tool.name)
                    schema = getattr(tool, "input_schema", None) or getattr(tool, "inputSchema", {"type": "object", "properties": {}})
                    self.ollama_tools.append({
                        "type": "function",
                        "function": {
                            "name": prefixed_name,
                            "description": f"[{server_name}] {tool.description or ''}",
                            "parameters": schema,
                        },
                    })
                console.print(f"[green]✓ Connected MCP:[/green] [bold]{server_name}[/bold] ({len(tools_resp.tools)} tools)")
            except Exception as e:
                console.print(f"[red]✗ Failed MCP {server_name}:[/red] {e}")

        self._register_wiki_tools()

    def _register_wiki_tools(self):
        """Registers built-in virtual tools backed by the official PoE2 Wiki API."""
        wiki_tools = [
            {
                "type": "function",
                "function": {
                    "name": "poe2_wiki__search",
                    "description": (
                        "[poe2-wiki] Search the official Path of Exile 2 Wiki (poe2wiki.net) "
                        "for quests, quest items, NPCs, acts, bosses, and game mechanics. "
                        "Returns matching page titles and snippets."
                    ),
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "query": {
                                "type": "string",
                                "description": "English search query (e.g., 'Shark Fin', 'Act 2 bosses', NPC or quest name).",
                            }
                        },
                        "required": ["query"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "poe2_wiki__get_page",
                    "description": (
                        "[poe2-wiki] Fetch the plain-text extract of an official Path of Exile 2 Wiki "
                        "page by title (truncated to 6000 chars)."
                    ),
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "title": {
                                "type": "string",
                                "description": "Exact wiki page title (e.g., from poe2_wiki__search).",
                            }
                        },
                        "required": ["title"],
                    },
                },
            },
        ]
        existing = {t["function"]["name"] for t in self.ollama_tools}
        added = 0
        for tool in wiki_tools:
            if tool["function"]["name"] not in existing:
                self.ollama_tools.append(tool)
                added += 1
        if added:
            console.print(f"[green]✓ Registered built-in:[/green] [bold]poe2-wiki[/bold] ({added} tools)")

    async def _wiki_search(self, query: str) -> str:
        query = (query or "").strip()
        if not query:
            return "Error: 'query' parameter is required."
        try:
            async with httpx.AsyncClient(
                timeout=15.0,
                follow_redirects=True,
                headers={"User-Agent": WIKI_USER_AGENT},
            ) as client:
                resp = await client.get(
                    POE2_WIKI_API,
                    params={
                        "action": "query",
                        "list": "search",
                        "srsearch": query,
                        "format": "json",
                        "srlimit": 5,
                    },
                )
                resp.raise_for_status()
                data = resp.json()
        except Exception as e:
            return f"PoE2 Wiki search error for '{query}': {e}"

        results = data.get("query", {}).get("search", [])
        if not results:
            return f"No PoE2 Wiki pages found for '{query}'."

        lines = [f"PoE2 Wiki search results for '{query}':"]
        for i, item in enumerate(results, start=1):
            title = item.get("title", "Unknown")
            raw_snippet = item.get("snippet", "")
            snippet = html.unescape(_HTML_TAG_RE.sub("", raw_snippet)).strip()
            lines.append(f"{i}. **{title}** — {snippet}")
        return "\n".join(lines)

    async def _wiki_get_page(self, title: str) -> str:
        title = (title or "").strip()
        if not title:
            return "Error: 'title' parameter is required."
        try:
            async with httpx.AsyncClient(
                timeout=15.0,
                follow_redirects=True,
                headers={"User-Agent": WIKI_USER_AGENT},
            ) as client:
                resp = await client.get(
                    POE2_WIKI_API,
                    params={
                        "action": "query",
                        "prop": "extracts",
                        "explaintext": "1",
                        "redirects": "1",
                        "titles": title,
                        "format": "json",
                    },
                )
                resp.raise_for_status()
                data = resp.json()
        except Exception as e:
            return f"PoE2 Wiki page fetch error for '{title}': {e}"

        pages = data.get("query", {}).get("pages", {})
        if not pages:
            return f"PoE2 Wiki page not found: '{title}'."

        page_id, page = next(iter(pages.items()))
        if page_id == "-1" or "missing" in page:
            return f"PoE2 Wiki page not found: '{title}'."

        page_title = page.get("title", title)
        extract = (page.get("extract") or "").strip()
        if not extract:
            return f"PoE2 Wiki page '{page_title}' exists but has no plain-text extract."

        if len(extract) > WIKI_MAX_CHARS:
            extract = extract[:WIKI_MAX_CHARS] + "\n...[truncated]"
        return f"# {page_title}\n\n{extract}"

    def get_tools_for_intent(self, intent: str) -> list[dict]:
        """Filters tools by intent so Ollama stays fast and accurate."""
        if intent == "market":
            prefixes = ("poe2_market__",)
        elif intent == "market_build":
            prefixes = ("poe2_market__", "poe2_pob__")
        elif intent == "build":
            prefixes = ("poe2_pob__", "poe2_guide__")
        elif intent == "build_audit":
            prefixes = ("poe2_pob__", "poe2_wiki__")
        elif intent == "build_guide":
            prefixes = ("poe2_pob__", "poe2_guide__", "poe2_wiki__")
        elif intent == "wiki":
            prefixes = ("poe2_wiki__",)
        else:
            return self.ollama_tools
        filtered = [t for t in self.ollama_tools if t["function"]["name"].startswith(prefixes)]
        return filtered if filtered else self.ollama_tools

    async def call_tool(self, prefixed_name: str, arguments: dict) -> str:
        if prefixed_name == "poe2_wiki__search":
            return await self._wiki_search(arguments.get("query", ""))
        if prefixed_name == "poe2_wiki__get_page":
            return await self._wiki_get_page(arguments.get("title", ""))
        if prefixed_name not in self.tool_to_server:
            return f"Error: Tool '{prefixed_name}' not found."
        server_name, raw_tool_name = self.tool_to_server[prefixed_name]
        session = self.sessions[server_name]
        result = await session.call_tool(raw_tool_name, arguments)
        parts = []
        for item in result.content:
            if hasattr(item, "text"):
                parts.append(item.text)
            else:
                parts.append(str(item))
        return "\n".join(parts)

    async def close(self):
        await self.exit_stack.aclose()
