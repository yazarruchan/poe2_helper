import re
from typing import Optional
from pydantic import BaseModel

class ParsedPoE2Item(BaseModel):
    item_class: str
    rarity: str
    name: str
    base_type: str
    item_level: Optional[int] = None
    quality: Optional[str] = None
    sockets: Optional[str] = None
    implicit_mods: list[str] = []
    explicit_mods: list[str] = []
    corrupted: bool = False
    raw_text: str

def is_poe2_item(text: str) -> bool:
    if not text or len(text) < 20:
        return False
    return "Item Class:" in text and "Rarity:" in text

def parse_poe2_item(text: str) -> Optional[ParsedPoE2Item]:
    if not is_poe2_item(text):
        return None

    sections = [s.strip() for s in text.strip().split("--------") if s.strip()]
    if not sections:
        return None

    # Section 0: Header (Item Class, Rarity, Name, Base Type)
    header_lines = [line.strip() for line in sections[0].splitlines() if line.strip()]
    item_class = ""
    rarity = ""
    name_lines = []

    for line in header_lines:
        if line.startswith("Item Class:"):
            item_class = line.replace("Item Class:", "").strip()
        elif line.startswith("Rarity:"):
            rarity = line.replace("Rarity:", "").strip()
        else:
            name_lines.append(line)

    name = name_lines[0] if name_lines else "Unknown"
    base_type = name_lines[1] if len(name_lines) > 1 else name

    item_level = None
    quality = None
    sockets = None
    corrupted = False
    implicit_mods = []
    explicit_mods = []

    for sec in sections[1:]:
        lines = [l.strip() for l in sec.splitlines() if l.strip()]
        if not lines:
            continue

        if any(l.startswith("Item Level:") for l in lines):
            for l in lines:
                if l.startswith("Item Level:"):
                    m = re.search(r"\d+", l)
                    if m:
                        item_level = int(m.group())
            continue

        if any(l.startswith(("Requirements:", "Requires Level", "Requires Str", "Requires Dex", "Requires Int")) for l in lines):
            continue

        if len(lines) == 1 and lines[0] == "Corrupted":
            corrupted = True
            continue

        # Capture metadata lines mixed in property blocks
        remaining = []
        for l in lines:
            if l.startswith("Quality:"):
                quality = l.replace("Quality:", "").strip()
            elif l.startswith("Sockets:"):
                sockets = l.replace("Sockets:", "").strip()
            elif "(implicit)" in l:
                implicit_mods.append(l.replace("(implicit)", "").strip())
            elif not l.startswith(("Physical Damage:", "Elemental Damage:", "Critical Hit Chance:", "Attacks per Second:", "Armour:", "Evasion Rating:", "Energy Shield:", "Spirit:")):
                remaining.append(l)

        # Remaining lines in later blocks are typically explicit modifiers
        if remaining and sec != sections[1]:
            explicit_mods.extend(remaining)

    return ParsedPoE2Item(
        item_class=item_class,
        rarity=rarity,
        name=name,
        base_type=base_type,
        item_level=item_level,
        quality=quality,
        sockets=sockets,
        implicit_mods=implicit_mods,
        explicit_mods=explicit_mods,
        corrupted=corrupted,
        raw_text=text.strip(),
    )
