import json
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
MCP_CONFIG_PATH = BASE_DIR / ".agents" / "mcp_config.json"

OLLAMA_BASE_URL = "http://192.168.1.229:11434"
PRIMARY_MODEL = "qwen3.8:latest"
FAST_MODEL = "qwen2.5:14b"

DEFAULT_LEAGUE = "Conquerors of Wraeclast"

def load_mcp_servers() -> dict:
    if not MCP_CONFIG_PATH.exists():
        raise FileNotFoundError(f"MCP config not found at {MCP_CONFIG_PATH}")
    with open(MCP_CONFIG_PATH, "r", encoding="utf-8") as f:
        data = json.load(f)
    return data.get("mcpServers", {})
