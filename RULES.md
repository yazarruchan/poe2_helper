# PoE2 Helper - Master Architecture & Rules

## 1. Grinding Gear Games (GGG) ToS Compliance (Strict)
- NEVER read or modify the game client's memory (RAM) or intercept network packets.
- NEVER perform DLL injection or modify game files.
- NEVER implement macros that execute multiple server actions per single keystroke.
- Input data is strictly limited to item text copied to the Windows clipboard (`Ctrl + C`) by the user and manual text queries.
- Phase 2 UI overlay must strictly be an independent, read-only window running on top of "Borderless Windowed" mode (`WS_EX_NOACTIVATE` / click-through toggle).

## 2. Current Working Stack (Phase 1 Completed)
- **Backend Core (`backend/`):** Python 3.12+ async engine using `mcp`, `httpx`, `pyperclip`, `rich`, `fastapi`, and `pydantic`.
  - `backend/config.py`: Holds `OLLAMA_BASE_URL = "http://192.168.1.229:11434"`, `PRIMARY_MODEL = "qwen3.8:latest"`, `FAST_MODEL = "qwen2.5:14b"`, and `DEFAULT_LEAGUE = "Conquerors of Wraeclast"`.
  - `backend/parser.py`: Parses PoE2 clipboard text (`Item Class:` + `Rarity:`) into structured JSON.
  - `backend/mcp_manager.py`: Connects to 3 local Node.js MCP servers under `D:/antigravity/poe2_helper/poe2-tools/poe2-mcp-servers/` with tool prefixing (`poe2_market__`, `poe2_pob__`, `poe2_guide__`) and intent filtering.
  - `backend/main.py`: Runs the CLI loop + background clipboard watcher.
- **Ollama Tool Calling Workaround:** Always wrap MCP tool outputs inside a `role: "user"` turn when sending back to Ollama so `qwen3.8:latest` chat templates do not throw `no user query found in messages`.
- **Pricing Rule:** `poe2scout` returns prices denominated IN Exalted Orbs (`352.69` means `1 Divine = 352.69 Exalted`). Never invert this ratio.

## 3. Next Milestone (Phase 2: Tauri v2 Overlay)
- Expose `backend/` functions via a local FastAPI server (`127.0.0.1:8765` with REST/WebSocket endpoints) while keeping CLI mode functional.
- Build a lightweight **Tauri v2 (React + TypeScript + Tailwind + Rust)** transparent overlay in `frontend/` that communicates with the Python FastAPI backend.
