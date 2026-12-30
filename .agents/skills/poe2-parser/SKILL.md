---
name: poe2-parser
description: Parses raw Path of Exile 2 item text copied to the clipboard (Ctrl+C) into structured JSON containing Rarity, Item Class, Base Type, Requirements, and Explicit/Implicit modifiers.
---

# PoE2 Item Text Parsing Rules
1. Validate that the clipboard text contains both `Item Class:` and `Rarity:` headers. Ignore non-item clipboard content.
2. Split the text into logical sections using the `--------` delimiter:
   - **Header Block:** Extract `Item Class`, `Rarity`, `Item Name`, and `Base Type`.
   - **Metadata Blocks:** Extract `Requirements`, `Sockets`, `Item Level`, and `Quality`.
   - **Modifier Blocks:** Separate `Implicit` modifiers from `Explicit` modifiers (preserving numeric roll values), and flag `Corrupted` or `Mirrored` states.
3. Pass the structured item data to the local PoE2 MCP tools for live market price lookup and wiki verification before sending the combined context to `qwen3.8:latest` for build synergy and valuation analysis.
