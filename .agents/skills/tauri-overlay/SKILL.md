---
name: tauri-overlay
description: Builds the Phase 2 Tauri v2 (React + Rust) transparent game overlay for Path of Exile 2 in Borderless Windowed mode.
---
# Tauri v2 Overlay Guidelines
- Configure Tauri window with `transparent: true`, `decorations: false`, `alwaysOnTop: true`, and `skipTaskbar: true`.
- Use Windows API (`WS_EX_NOACTIVATE` / `set_ignore_cursor_events`) in Rust so the overlay does not steal game focus unless the user toggles interactive input mode via a global hotkey (e.g., `Alt+X`).
- Connect the React UI to the local Python FastAPI service (`http://127.0.0.1:8765`).
