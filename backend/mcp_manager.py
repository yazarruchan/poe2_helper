import asyncio
from contextlib import AsyncExitStack
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from rich.console import Console
from config import load_mcp_servers

console = Console()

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

    def get_tools_for_intent(self, intent: str) -> list[dict]:
        """Filters tools by intent so Ollama stays fast and accurate."""
        if intent == "market":
            prefixes = ("poe2_market__",)
        elif intent == "build":
            prefixes = ("poe2_pob__", "poe2_guide__")
        else:
            return self.ollama_tools
        filtered = [t for t in self.ollama_tools if t["function"]["name"].startswith(prefixes)]
        return filtered if filtered else self.ollama_tools

    async def call_tool(self, prefixed_name: str, arguments: dict) -> str:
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
