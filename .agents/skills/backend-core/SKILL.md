---
name: backend-core
description: Maintains and extends the Python MCP + Ollama core in backend/ without breaking Qwen3 tool-calling compatibility or GGG ToS rules.
---
# Backend Extension Rules
- Never break the `role: "user"` wrapper for MCP tool responses in `backend/main.py` (required for Ollama `qwen3.8:latest` compatibility).
- Keep `MAX_TOOL_CHARS = 12000` and `num_ctx = 16384`.
- When adding FastAPI endpoints (`backend/api.py`), reuse `MCPHub`, `ask_ollama`, and `parse_poe2_item` directly without duplicating logic.
