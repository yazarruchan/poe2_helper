import base64
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import re
from typing import Any, Optional
import xml.etree.ElementTree as ET
import zlib

from config import BUILD_STATE_PATH, get_pob_directory

logger = logging.getLogger("poe2_helper.build_state")

# Mapping from PoE2 clipboard "Item Class:" values to PoB2 equipment slot names.
_ITEM_CLASS_TO_SLOTS: dict[str, tuple[str, ...]] = {
    "rings": ("Ring 1", "Ring 2"),
    "amulets": ("Amulet",),
    "belts": ("Belt",),
    "helmets": ("Helmet",),
    "body armours": ("Body Armour",),
    "gloves": ("Gloves",),
    "boots": ("Boots",),
    "shields": ("Weapon 2", "Weapon 2 Swap"),
    "bucklers": ("Weapon 2", "Weapon 2 Swap"),
    "foci": ("Weapon 2", "Weapon 2 Swap"),
    "quivers": ("Weapon 2", "Weapon 2 Swap"),
    "life flasks": ("Flask 1",),
    "mana flasks": ("Flask 2",),
    "charms": ("Charm 1", "Charm 2", "Charm 3"),
    "bows": ("Weapon 1",),
    "crossbows": ("Weapon 1",),
    "wands": ("Weapon 1", "Weapon 2"),
    "staves": ("Weapon 1",),
    "quarterstaves": ("Weapon 1",),
    "spears": ("Weapon 1", "Weapon 2"),
    "sceptres": ("Weapon 1", "Weapon 2"),
    "one hand axes": ("Weapon 1", "Weapon 2"),
    "two hand axes": ("Weapon 1",),
    "one hand maces": ("Weapon 1", "Weapon 2"),
    "two hand maces": ("Weapon 1",),
    "one hand swords": ("Weapon 1", "Weapon 2"),
    "two hand swords": ("Weapon 1",),
    "daggers": ("Weapon 1", "Weapon 2"),
    "claws": ("Weapon 1", "Weapon 2"),
    "flails": ("Weapon 1", "Weapon 2"),
}

_WANTED_STATS = {
    "Life": "life",
    "EnergyShield": "energy_shield",
    "Armour": "armour",
    "Evasion": "evasion",
    "Spirit": "spirit",
    "Mana": "mana",
    "FireResist": "fire_res",
    "ColdResist": "cold_res",
    "LightningResist": "lightning_res",
    "ChaosResist": "chaos_res",
    "CombinedDPS": "combined_dps",
    "TotalDPS": "total_dps",
    "AverageDamage": "average_damage",
    "TotalEHP": "total_ehp",
    "EffectiveMovementSpeedMod": "movement_speed_mod",
}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def resolve_build_path(build_name: str, pob_dir: Optional[Path] = None) -> Optional[Path]:
    """Safely resolve a .xml build filename inside POB_DIRECTORY (blocks traversal)."""
    if not build_name:
        return None
    directory = (pob_dir or get_pob_directory()).resolve()
    safe_name = Path(build_name.strip()).name
    if not safe_name.lower().endswith(".xml"):
        return None
    candidate = (directory / safe_name).resolve()
    try:
        candidate.relative_to(directory)
    except ValueError:
        return None
    return candidate if candidate.is_file() else None


def list_xml_builds(pob_dir: Optional[Path] = None) -> list[str]:
    """List available .xml build filenames inside POB_DIRECTORY."""
    directory = pob_dir or get_pob_directory()
    if not directory.exists() or not directory.is_dir():
        return []
    return sorted(
        (p.name for p in directory.iterdir() if p.is_file() and p.suffix.lower() == ".xml"),
        key=lambda n: n.lower(),
    )


def encode_pob_share_code(xml_bytes: bytes) -> str:
    """Encode raw PoB2 XML bytes into a PoB2 share code (URL-safe base64 of zlib)."""
    compressed = zlib.compress(xml_bytes, level=9)
    return base64.urlsafe_b64encode(compressed).decode("ascii")


def _safe_float(raw: Optional[str]) -> Optional[float]:
    if raw is None:
        return None
    try:
        val = float(raw)
        return round(val, 2)
    except (TypeError, ValueError):
        return None


_SLOT_ORDER: tuple[str, ...] = (
    "Weapon 1",
    "Weapon 2",
    "Weapon 1 Swap",
    "Weapon 2 Swap",
    "Helmet",
    "Body Armour",
    "Gloves",
    "Boots",
    "Amulet",
    "Ring 1",
    "Ring 2",
    "Ring 3",
    "Belt",
    "Flask 1",
    "Flask 2",
    "Charm 1",
    "Charm 2",
    "Charm 3",
)
_SLOT_RANK = {name: idx for idx, name in enumerate(_SLOT_ORDER)}

_SKIP_ITEM_PREFIXES = (
    "Unique ID:",
    "Crafted:",
    "Prefix:",
    "Suffix:",
    "Selected Variant:",
    "Has Alt Variant:",
    "Has Alt Variant Two:",
    "Variant:",
    "League:",
    "Implicits:",
    "Catalyst:",
    "CatalystQuality:",
)
_RANGE_TAG_RE = re.compile(r"\{range:([0-9.]+)\}")
_BRACE_TAG_RE = re.compile(r"\{[^}]+\}")
_MIN_MAX_RE = re.compile(r"\(([+-]?\d+(?:\.\d+)?)\s*-\s*([+-]?\d+(?:\.\d+)?)\)")


def _resolve_range_rolls(line: str) -> str:
    """Convert PoB2 '{range:t}(min-max)' notation into an approximate rolled numeric value."""
    m = _RANGE_TAG_RE.search(line)
    if not m:
        return line
    try:
        t = max(0.0, min(1.0, float(m.group(1))))
    except ValueError:
        return line

    def _replace(rm: re.Match) -> str:
        lo = float(rm.group(1))
        hi = float(rm.group(2))
        val = lo + t * (hi - lo)
        if rm.group(1).isdigit() and rm.group(2).isdigit():
            return str(round(val))
        if "." not in rm.group(1) and "." not in rm.group(2):
            return str(round(val))
        return f"{val:.2f}".rstrip("0").rstrip(".")

    return _MIN_MAX_RE.sub(_replace, line, count=1)


def _clean_item_text(raw: str) -> str:
    """Strip noisy PoB2 metadata lines/tags while preserving readable item stats and rolls."""
    cleaned: list[str] = []
    for line in (raw or "").splitlines():
        s = line.strip()
        if not s:
            continue
        if s.startswith(_SKIP_ITEM_PREFIXES):
            continue
        is_rune = "{rune}" in s or "{enchant}" in s
        s = _resolve_range_rolls(s)
        s = _BRACE_TAG_RE.sub("", s).strip()
        if not s:
            continue
        if is_rune and not s.startswith(("Rune:", "Bonded:")):
            s = f"{s} (implicit/rune)"
        cleaned.append(s)
    return "\n".join(cleaned)


def _slot_sort_key(slot_name: str) -> tuple[int, str]:
    return (_SLOT_RANK.get(slot_name, len(_SLOT_ORDER)), slot_name)


def parse_pob_xml_snapshot(build_name: str, pob_dir: Optional[Path] = None) -> Optional[dict[str, Any]]:
    """Parse a local PoB2 XML file into a cached snapshot for UI summary and item matching."""
    path = resolve_build_path(build_name, pob_dir)
    if path is None:
        return None

    try:
        xml_bytes = path.read_bytes()
        root = ET.fromstring(xml_bytes)
    except Exception as exc:
        logger.warning("Failed to parse PoB2 XML '%s': %s", build_name, exc)
        return None

    build_el = root.find("Build")
    level = int(build_el.attrib["level"]) if build_el is not None and build_el.attrib.get("level", "").isdigit() else None
    class_name = (build_el.attrib.get("className") or "").strip() if build_el is not None else ""
    ascendancy = (build_el.attrib.get("ascendClassName") or "").strip() if build_el is not None else ""
    if ascendancy.lower() in ("none", ""):
        ascendancy = ""
    main_socket_group = (
        int(build_el.attrib["mainSocketGroup"])
        if build_el is not None and build_el.attrib.get("mainSocketGroup", "").isdigit()
        else 1
    )

    stats: dict[str, float] = {}
    if build_el is not None:
        for stat_el in build_el.findall("PlayerStat"):
            stat_name = stat_el.attrib.get("stat", "")
            mapped_key = _WANTED_STATS.get(stat_name)
            if mapped_key:
                val = _safe_float(stat_el.attrib.get("value"))
                if val is not None:
                    stats[mapped_key] = val

    # Active passive tree count
    passive_count = 0
    tree_el = root.find("Tree")
    if tree_el is not None:
        active_spec_idx = tree_el.attrib.get("activeSpec", "1")
        specs = tree_el.findall("Spec")
        spec_el = None
        if active_spec_idx.isdigit():
            idx = int(active_spec_idx) - 1
            if 0 <= idx < len(specs):
                spec_el = specs[idx]
        if spec_el is None and specs:
            spec_el = specs[0]
        if spec_el is not None:
            nodes_raw = (spec_el.attrib.get("nodes") or "").strip()
            if nodes_raw:
                passive_count = len([n for n in nodes_raw.split(",") if n.strip()])

    # Skills & support gems
    skills_summary: list[dict[str, Any]] = []
    main_skill = ""
    skills_el = root.find("Skills")
    if skills_el is not None:
        skill_nodes = skills_el.findall("Skill")
        if not skill_nodes:
            active_skill_set_id = skills_el.attrib.get("activeSkillSet", "1")
            skill_sets = skills_el.findall("SkillSet")
            chosen_set = next(
                (s for s in skill_sets if s.attrib.get("id") == active_skill_set_id),
                skill_sets[0] if skill_sets else None,
            )
            if chosen_set is not None:
                skill_nodes = chosen_set.findall("Skill")

        for idx, sk in enumerate(skill_nodes, start=1):
            if sk.attrib.get("enabled", "true").lower() == "false":
                continue
            gems = []
            for gem in sk.findall("Gem"):
                if gem.attrib.get("enabled", "true").lower() == "false":
                    continue
                name = (gem.attrib.get("nameSpec") or gem.attrib.get("skillId") or "").strip()
                if name:
                    gems.append(name)
            if not gems:
                continue
            label = (sk.attrib.get("label") or "").strip()
            slot = (sk.attrib.get("slot") or "").strip()
            skills_summary.append({
                "index": idx,
                "label": label or gems[0],
                "slot": slot,
                "gems": gems,
            })
            if idx == main_socket_group and not main_skill:
                main_skill = label or gems[0]

        if not main_skill and skills_summary:
            main_skill = skills_summary[0]["label"]

    # Equipped items by slot (supports both direct <Slot> and <ItemSet><Slot> in PoE2 v1.0+ XML)
    equipped_items: dict[str, str] = {}
    items_el = root.find("Items")
    if items_el is not None:
        item_map: dict[str, str] = {}
        for item_el in items_el.findall("Item"):
            item_id = (item_el.attrib.get("id") or "").strip()
            if item_id:
                item_text = _clean_item_text("".join(item_el.itertext()))
                if item_text:
                    item_map[item_id] = item_text

        slot_nodes: list[ET.Element] = list(items_el.findall("Slot"))

        item_sets = items_el.findall("ItemSet")
        if item_sets:
            active_item_set_id = (items_el.attrib.get("activeItemSet") or "1").strip()
            chosen_item_set = next(
                (s for s in item_sets if (s.attrib.get("id") or "").strip() == active_item_set_id),
                item_sets[0],
            )
            slot_nodes.extend(chosen_item_set.findall("Slot"))

        raw_equipped: dict[str, str] = {}
        for slot_el in slot_nodes:
            slot_name = (slot_el.attrib.get("name") or "").strip()
            item_id = (slot_el.attrib.get("itemId") or "").strip()
            if slot_name and item_id and item_id != "0" and item_id in item_map:
                raw_equipped[slot_name] = item_map[item_id]

        for slot_name in sorted(raw_equipped.keys(), key=_slot_sort_key):
            equipped_items[slot_name] = raw_equipped[slot_name]

    pob_code = None
    try:
        pob_code = encode_pob_share_code(xml_bytes)
    except Exception as exc:
        logger.debug("Could not encode PoB2 share code for '%s': %s", build_name, exc)

    return {
        "build_name": path.name,
        "summary": {
            "build_name": path.name,
            "class_name": class_name,
            "ascendancy": ascendancy,
            "level": level,
            "main_skill": main_skill,
            "passive_count": passive_count,
            "stats": stats,
            "skill_groups": skills_summary[:8],
            "equipped_slots": sorted(equipped_items.keys()),
            "updated_at": _utc_now_iso(),
        },
        "equipped_items": equipped_items,
        "pob_code": pob_code,
        "mcp_overview": None,
    }


def match_equipped_items(item_class: str, equipped_items: dict[str, str]) -> dict[str, str]:
    """Return currently equipped item(s) matching a copied PoE2 item's class."""
    if not item_class or not equipped_items:
        return {}
    cls_key = item_class.strip().lower()
    slots = _ITEM_CLASS_TO_SLOTS.get(cls_key)
    if not slots:
        # Substring fallback for specialized PoE2 classes (e.g. "Two Hand ...")
        for key, candidate_slots in _ITEM_CLASS_TO_SLOTS.items():
            if key in cls_key or cls_key in key:
                slots = candidate_slots
                break
    if not slots:
        return {}
    return {slot: equipped_items[slot] for slot in slots if slot in equipped_items}


def _default_state() -> dict[str, Any]:
    return {
        "active_build": None,
        "target_guide": None,
        "snapshot": None,
        "updated_at": None,
    }


class BuildStateStore:
    """Persists active build, optional target guide, and cached snapshot to backend/build_state.json."""

    def __init__(self, path: Path = BUILD_STATE_PATH):
        self.path = path
        self.data: dict[str, Any] = _default_state()
        self.load()

    def load(self) -> dict[str, Any]:
        if not self.path.exists():
            self.data = _default_state()
            return self.data
        try:
            with open(self.path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, dict):
                base = _default_state()
                base["active_build"] = loaded.get("active_build") or None
                base["target_guide"] = loaded.get("target_guide") or None
                base["snapshot"] = loaded.get("snapshot") if isinstance(loaded.get("snapshot"), dict) else None
                base["updated_at"] = loaded.get("updated_at")
                self.data = base
            else:
                self.data = _default_state()
        except Exception as exc:
            logger.warning("Failed to load build state from %s: %s", self.path, exc)
            self.data = _default_state()
        return self.data

    def save(self) -> None:
        self.data["updated_at"] = _utc_now_iso()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with open(self.path, "w", encoding="utf-8") as f:
            json.dump(self.data, f, ensure_ascii=False, indent=2)

    @property
    def active_build(self) -> Optional[str]:
        return self.data.get("active_build")

    @property
    def target_guide(self) -> Optional[str]:
        return self.data.get("target_guide")

    @property
    def snapshot(self) -> Optional[dict[str, Any]]:
        return self.data.get("snapshot")

    @property
    def summary(self) -> Optional[dict[str, Any]]:
        snap = self.snapshot
        return snap.get("summary") if isinstance(snap, dict) else None

    def public_payload(self) -> dict[str, Any]:
        """Lightweight view safe for REST responses and SSE broadcasts (omits huge pob_code)."""
        return {
            "active_build": self.active_build,
            "target_guide": self.target_guide,
            "summary": self.summary,
            "updated_at": self.data.get("updated_at"),
        }
