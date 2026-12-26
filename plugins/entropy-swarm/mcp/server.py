#!/usr/bin/env python3
"""Zero-dependency stdio MCP App server for Entropy Swarm.

Implements MCP JSON-RPC 2.0 (newline-delimited stdio) with SEP-1865 MCP Apps
UI resources (`ui://entropy-swarm/model-selector.html` and
`ui://entropy-swarm/shortlist.html`). Never writes anything except JSON-RPC
frames to stdout; diagnostics go to stderr only.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import secrets
import sys
from pathlib import Path
from typing import Any

SERVER_NAME = "entropy-swarm-selector"
SERVER_VERSION = "0.2.0"
SUPPORTED_PROTOCOL_VERSIONS = (
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
)
APP_URI = "ui://entropy-swarm/model-selector.html"
SHORTLIST_APP_URI = "ui://entropy-swarm/shortlist.html"
APP_MIME_TYPE = "text/html;profile=mcp-app"
DEFAULT_HTML_PATH = Path(__file__).resolve().parent / "model-selector.html"
DEFAULT_SHORTLIST_HTML_PATH = Path(__file__).resolve().parent / "shortlist.html"
VALID_MODES = ("quick", "high", "max")
DEFAULT_MODE = "quick"
MODE_DEFAULT_WORKERS = {
    "quick": 3,
    "high": 3,
    "max": 5,
}

SNAPSHOT_ID_RE = re.compile(r"[A-Za-z0-9_-]{1,32}")
IDEA_ID_RE = re.compile(r"[A-Za-z0-9_-]{1,24}")
BLANK_LINE_RE = re.compile(r"\n\s*\n")

SHORTLIST_GOAL_MAX_LEN = 300
SHORTLIST_TITLE_MAX_LEN = 90
SHORTLIST_SUMMARY_MAX_LEN = 240
SHORTLIST_PARAGRAPH_MAX_LEN = 450

LEVEL_ORDER = ("low", "medium", "high", "xhigh", "max", "default")
LEVEL_LABELS = {
    "low": "Low",
    "medium": "Med",
    "high": "High",
    "xhigh": "XHigh",
    "max": "Max",
    "default": "Default",
}
LEVEL_SUFFIX_RE = re.compile(r"-(low|medium|high|xhigh|max)$", re.IGNORECASE)
LABEL_LEVEL_RE = re.compile(r"\s*\((low|medium|high|xhigh|max)\)\s*$", re.IGNORECASE)
FAMILY_ORDER = ("Gemini", "Claude", "GPT", "Other")


def normalize_mode_level(raw: Any, default: str | None = DEFAULT_MODE) -> str | None:
    """Normalize canonical and legacy ('balanced') mode identifiers."""
    if not isinstance(raw, str):
        return default
    val = raw.strip().lower()
    if val == "balanced":
        return "quick"
    if val in VALID_MODES:
        return val
    return default


def parse_quota_pct(raw: Any) -> int | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        val = float(raw)
        return int(round(val * 100)) if 0 <= val <= 1 else int(round(val))
    text = str(raw).strip()
    if not text:
        return None
    m = re.search(r"(\d+(?:\.\d+)?)\s*%", text)
    if m:
        return int(round(float(m.group(1))))
    return None


def detect_family(model_id: str, display_name: str) -> str:
    lid = model_id.lower()
    ldisp = display_name.lower()
    if lid.startswith("gemini-") or ldisp.startswith("gemini") or lid == "auto":
        return "Gemini"
    if lid.startswith(("claude-", "opus-", "sonnet-", "haiku-")) or "claude" in ldisp:
        return "Claude"
    if lid.startswith(("gpt-", "o1", "o3", "o4", "chatgpt-")) or ldisp.startswith("gpt"):
        return "GPT"
    return "Other"


def extract_base_and_level(model_id: str, display_name: str) -> tuple[str, str, str]:
    level = "default"
    base_id = model_id
    m = LEVEL_SUFFIX_RE.search(model_id)
    if m:
        level = m.group(1).lower()
        base_id = model_id[: m.start()]
    else:
        lm = LABEL_LEVEL_RE.search(display_name)
        if lm:
            level = lm.group(1).lower()
    base_label = LABEL_LEVEL_RE.sub("", display_name).strip() if display_name else base_id
    if not base_label:
        base_label = base_id
    return base_id, base_label, level


def normalize_raw_variants(payload: Any) -> tuple[list[dict[str, Any]], bool, str]:
    """Extract flat variant records from swarm{action:'models', all:true} or list input."""
    if isinstance(payload, str):
        text = payload.strip()
        if not text:
            return [], False, ""
        payload = json.loads(text)

    if not isinstance(payload, dict):
        if isinstance(payload, list):
            return [x for x in payload if isinstance(x, dict)], False, ""
        return [], False, ""

    quota_note = str(payload.get("quota_note") or "").strip()
    ai_credits = "ai credits are on" in quota_note.lower()
    variants: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    def add_variant(vid: str, display: str, q_rem: Any, q_res: Any, custom: bool = False) -> None:
        vid = vid.strip()
        if not vid or vid in seen_ids:
            return
        seen_ids.add(vid)
        variants.append({
            "id": vid,
            "display_name": (display or vid).strip(),
            "quota_remaining": str(q_rem).strip() if q_rem is not None else "",
            "quota_resets": str(q_res).strip() if q_res is not None else "",
            "custom": custom,
        })

    # Full `all:true` format: {"models": [...], "display_names": {...}, "quotas": {...}}
    raw_models = payload.get("models")
    if isinstance(raw_models, list):
        display_names = payload.get("display_names") if isinstance(payload.get("display_names"), dict) else {}
        quotas = payload.get("quotas") if isinstance(payload.get("quotas"), dict) else {}
        for item in raw_models:
            if isinstance(item, str):
                q = quotas.get(item) if isinstance(quotas.get(item), dict) else {}
                add_variant(item, str(display_names.get(item) or item), q.get("quota_remaining"), q.get("quota_resets"))
            elif isinstance(item, dict):
                vid = str(item.get("id") or item.get("name") or "")
                add_variant(
                    vid,
                    str(item.get("display_name") or item.get("label") or vid),
                    item.get("quota_remaining"),
                    item.get("quota_resets"),
                    bool(item.get("custom", False)),
                )

    # Compact `suggested` format fallback: {"suggested": [{"name": ..., "display_name": ...}]}
    raw_suggested = payload.get("suggested")
    if isinstance(raw_suggested, list):
        for item in raw_suggested:
            if isinstance(item, dict):
                vid = str(item.get("name") or item.get("id") or "")
                add_variant(vid, str(item.get("display_name") or vid), item.get("quota_remaining"), item.get("quota_resets"))

    # Custom BYOM models if present
    raw_custom = payload.get("custom_models")
    if isinstance(raw_custom, list):
        for item in raw_custom:
            if isinstance(item, dict):
                vid = str(item.get("name") or item.get("id") or "")
                add_variant(vid, str(item.get("display_name") or item.get("label") or vid), "", "", custom=True)

    return variants, ai_credits, quota_note


def build_catalog(raw_variants: list[dict[str, Any]], ai_credits: bool) -> tuple[list[dict[str, Any]], list[str]]:
    """Filter to available variants only and group into base models with exact thinking levels."""
    groups: dict[str, dict[str, Any]] = {}
    excluded_exhausted: list[str] = []

    for v in raw_variants:
        vid = v["id"]
        pct = parse_quota_pct(v.get("quota_remaining"))
        if pct is not None and pct <= 0 and not ai_credits:
            excluded_exhausted.append(vid)
            continue

        display = v.get("display_name") or vid
        base_id, base_label, level = extract_base_and_level(vid, display)
        family = detect_family(base_id, base_label)

        group = groups.get(base_id)
        if group is None:
            group = {
                "baseId": base_id,
                "label": base_label,
                "family": family,
                "custom": bool(v.get("custom", False)),
                "levels": {},
                "quotaRemaining": v.get("quota_remaining") or "",
                "quotaPct": pct,
                "quotaResets": v.get("quota_resets") or "",
            }
            groups[base_id] = group

        # Avoid duplicate level key within a base model; keep first occurrence.
        if level not in group["levels"]:
            group["levels"][level] = {
                "level": level,
                "label": LEVEL_LABELS.get(level, level.title()),
                "id": vid,
                "displayName": display,
                "quotaRemaining": v.get("quota_remaining") or "",
                "quotaPct": pct,
                "quotaResets": v.get("quota_resets") or "",
            }

        # Prefer highest observed remaining quota if variants differ (rare; normally shared).
        if pct is not None and (group["quotaPct"] is None or pct > group["quotaPct"]):
            group["quotaPct"] = pct
            group["quotaRemaining"] = v.get("quota_remaining") or f"{pct}%"
            group["quotaResets"] = v.get("quota_resets") or ""

    catalog: list[dict[str, Any]] = []
    for g in groups.values():
        ordered_levels = [
            g["levels"][lvl]
            for lvl in sorted(
                g["levels"].keys(),
                key=lambda k: LEVEL_ORDER.index(k) if k in LEVEL_ORDER else 99,
            )
        ]
        if not ordered_levels:
            continue
        has_tiers = any(x["level"] != "default" for x in ordered_levels)
        catalog.append({
            "baseId": g["baseId"],
            "label": g["label"],
            "family": g["family"],
            "custom": g["custom"],
            "quotaRemaining": g["quotaRemaining"],
            "quotaPct": g["quotaPct"],
            "quotaResets": g["quotaResets"],
            "hasThinkingTiers": has_tiers,
            "levels": ordered_levels,
        })

    # Stable sort preserves Antigravity’s catalog order within each tier.
    catalog.sort(
        key=lambda m: (
            FAMILY_ORDER.index(m["family"]) if m["family"] in FAMILY_ORDER else 99,
            m["custom"],
            not m["hasThinkingTiers"],
        )
    )
    return catalog, excluded_exhausted


def pick_level_for_model(model: dict[str, Any], target: str = "high") -> dict[str, Any]:
    by_level = {x["level"]: x for x in model["levels"]}
    fallback_map = {
        "low": ("low", "medium", "default", "high", "xhigh", "max"),
        "medium": ("medium", "high", "default", "low", "xhigh", "max"),
        "high": ("high", "medium", "xhigh", "max", "default", "low"),
        "xhigh": ("xhigh", "max", "high", "medium", "default", "low"),
        "max": ("max", "xhigh", "high", "medium", "default", "low"),
        "default": ("default", "high", "medium", "low", "xhigh", "max"),
    }
    for cand in fallback_map.get(target, fallback_map["high"]):
        if cand in by_level:
            return by_level[cand]
    return model["levels"][0]


def compute_default_selection(catalog: list[dict[str, Any]], workers: int, target_effort: str = "high") -> dict[str, Any]:
    """Select all 3 families (Gemini, Claude, GPT) at High first, then distinct sub-lines."""
    if not catalog:
        return {"ideators": [], "escalator": ""}

    workers = max(1, min(12, workers))
    by_family: dict[str, list[dict[str, Any]]] = {f: [] for f in FAMILY_ORDER}
    for m in catalog:
        by_family.setdefault(m["family"], []).append(m)

    # Prefer models that actually have the target effort (or explicit thinking tiers) over plain defaults.
    def pop_best(family: str, used: set[str]) -> dict[str, Any] | None:
        pool = [m for m in by_family.get(family, []) if m["baseId"] not in used]
        if not pool:
            return None
        exact = [m for m in pool if any(x["level"] == target_effort for x in m["levels"])]
        if exact:
            return exact[0]
        tiered = [m for m in pool if m["hasThinkingTiers"]]
        return tiered[0] if tiered else pool[0]

    used_bases: set[str] = set()
    ideators: list[str] = []

    # Rotate through the available model families before reusing a model.
    family_cycle = ("Gemini", "Claude", "GPT", "Gemini", "Claude", "GPT", "Other")
    idx = 0
    while len(ideators) < workers and idx < len(family_cycle) * 3:
        fam = family_cycle[idx % len(family_cycle)]
        idx += 1
        chosen = pop_best(fam, used_bases)
        if chosen is not None:
            used_bases.add(chosen["baseId"])
            ideators.append(pick_level_for_model(chosen, target_effort)["id"])

    # If fewer unique base models than requested workers, fill round-robin from already chosen.
    if ideators:
        base_fill = list(ideators)
        while len(ideators) < workers:
            ideators.append(base_fill[len(ideators) % len(base_fill)])

    # Escalator: prefer an unused frontier model from Claude/GPT/Gemini/Other.
    escalator = ""
    for fam in ("Claude", "GPT", "Gemini", "Other"):
        chosen = pop_best(fam, used_bases)
        if chosen is not None:
            used_bases.add(chosen["baseId"])
            escalator = pick_level_for_model(chosen, target_effort)["id"]
            break
    if not escalator and ideators:
        escalator = ideators[0]

    return {"ideators": ideators, "escalator": escalator}


def load_last_selection(data_dir: Path | None, valid_ids: set[str]) -> dict[str, Any] | None:
    if data_dir is None:
        return None
    path = data_dir / "last_selection.json"
    if not path.is_file():
        return None
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(saved, dict):
        return None
    raw_ideators = saved.get("ideators")
    ideators = (
        [x for x in raw_ideators if isinstance(x, str) and x in valid_ids][:12]
        if isinstance(raw_ideators, list)
        else []
    )
    raw_escalator = saved.get("escalator")
    escalator = raw_escalator if isinstance(raw_escalator, str) and raw_escalator in valid_ids else ""
    escalator_dropped = isinstance(raw_escalator, str) and bool(raw_escalator.strip()) and not escalator
    if not ideators:
        return None
    return {
        "ideators": ideators,
        "escalator": escalator,
        "escalatorDropped": escalator_dropped,
        "level": normalize_mode_level(saved.get("level"), default=None),
        "droppedCount": (len(raw_ideators) - len(ideators)) if isinstance(raw_ideators, list) else 0,
    }


def save_last_selection(data_dir: Path | None, args: dict[str, Any]) -> dict[str, Any]:
    if data_dir is None:
        return {"saved": False, "reason": "no data directory configured"}
    ideators = [str(x).strip() for x in (args.get("ideators") or []) if str(x).strip()][:12]
    if not ideators:
        return {"saved": False, "reason": "ideators must be non-empty"}
    escalator = str(args.get("escalator") or "").strip()
    level = normalize_mode_level(args.get("level"), default=DEFAULT_MODE) or DEFAULT_MODE
    data_dir.mkdir(parents=True, exist_ok=True)
    path = data_dir / "last_selection.json"
    tmp = data_dir / "last_selection.json.tmp"
    payload = {"ideators": ideators, "escalator": escalator, "level": level}
    tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    os.replace(tmp, path)
    return {"saved": True, "count": len(ideators)}


def build_tools_list() -> list[dict[str, Any]]:
    return [
        {
            "name": "open_model_selector",
            "title": "Select Entropy Swarm models",
            "description": (
                "Render an inline interactive model and thinking-level selector for /entropy-swarm. "
                "Pass the exact raw JSON string from swarm{action:'models', all:true} in models_json so "
                "only currently available models and thinking levels are shown. After calling this "
                "tool, stop your turn and wait for the user to click Launch in the widget."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "topic": {
                        "type": "string",
                        "description": "Brainstorming topic.",
                    },
                    "models_json": {
                        "type": "string",
                        "description": (
                            "Raw JSON string returned by swarm{action:'models', all:true} "
                            "containing models, display_names, quotas, and optional custom_models/quota_note."
                        ),
                    },
                    "level": {
                        "type": "string",
                        "enum": ["quick", "high", "max"],
                        "description": (
                            "Optional brainstorm mode override. Pass only when the user explicitly requests "
                            "a mode; omit otherwise so the selector restores the user's last launched mode "
                            "(or 'quick' on first run)."
                        ),
                    },
                    "workers": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 12,
                        "description": (
                            "Optional ideator seat count override (1-12). Pass only when the user explicitly "
                            "writes workers:K; omit otherwise so the selector uses the saved setup or mode "
                            "default (3 for quick/high, 5 for max)."
                        ),
                    },
                    "effort": {
                        "type": "string",
                        "enum": ["low", "medium", "high", "xhigh", "max"],
                        "description": (
                            "Optional thinking level override. Pass only when the user explicitly writes "
                            "effort:E; omit otherwise so the selector uses the saved thinking levels "
                            "(or 'high' on first run)."
                        ),
                    },
                    "seed": {
                        "type": "string",
                        "description": "Optional replay seed.",
                    },
                    "taboo": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "Optional initial taboo clichés to pre-fill (used in high and max modes).",
                    },
                },
                "required": ["topic", "models_json"],
            },
            "_meta": {
                "ui": {
                    "resourceUri": APP_URI,
                    "visibility": ["model", "app"],
                }
            },
        },
        {
            "name": "present_shortlist",
            "title": "Present Entropy Swarm shortlist",
            "description": (
                "Render an inline interactive 3-idea shortlist MCP App for /entropy-swarm with "
                "side-by-side comparison, local brief copy, and direct follow-up actions "
                "(Refine, Combine, Challenge, Surprise me). Pass exactly 3 distinct ideas with "
                "stable IDs and concise single-paragraph fields. After calling this tool, do not "
                "repeat the shortlist text in chat."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "snapshotId": {
                        "type": "string",
                        "pattern": "^[A-Za-z0-9_-]{1,32}$",
                        "description": "Optional short snapshot ID (auto-generated if omitted; 1-32 chars of [A-Za-z0-9_-]).",
                    },
                    "goal": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": SHORTLIST_GOAL_MAX_LEN,
                        "description": "User's brainstorming goal as a single paragraph (<= 300 chars).",
                    },
                    "favoriteId": {
                        "type": "string",
                        "pattern": "^[A-Za-z0-9_-]{1,24}$",
                        "description": "ID of the strongest goal-fit idea; must match one of ideas[].id.",
                    },
                    "parentId": {
                        "type": "string",
                        "maxLength": 32,
                        "description": "Optional source snapshotId when branching or updating an earlier shortlist.",
                    },
                    "changedId": {
                        "type": "string",
                        "maxLength": 24,
                        "description": "Optional idea id updated in this snapshot; must match one of ideas[].id when non-empty.",
                    },
                    "ideas": {
                        "type": "array",
                        "minItems": 3,
                        "maxItems": 3,
                        "description": "Exactly 3 distinct ideas.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": {
                                    "type": "string",
                                    "pattern": "^[A-Za-z0-9_-]{1,24}$",
                                    "description": "Unique stable idea ID independent of display order.",
                                },
                                "title": {
                                    "type": "string",
                                    "minLength": 1,
                                    "maxLength": SHORTLIST_TITLE_MAX_LEN,
                                    "description": "Short single-line idea title (<= 90 chars, no newlines).",
                                },
                                "summary": {
                                    "type": "string",
                                    "minLength": 1,
                                    "maxLength": SHORTLIST_SUMMARY_MAX_LEN,
                                    "description": "Concise single-paragraph summary (<= 240 chars).",
                                },
                                "how": {
                                    "type": "string",
                                    "minLength": 1,
                                    "maxLength": SHORTLIST_PARAGRAPH_MAX_LEN,
                                    "description": "Single short paragraph explaining how the idea works (<= 450 chars).",
                                },
                                "fit": {
                                    "type": "string",
                                    "minLength": 1,
                                    "maxLength": SHORTLIST_PARAGRAPH_MAX_LEN,
                                    "description": "Single short paragraph explaining why the idea fits the goal (<= 450 chars).",
                                },
                                "tradeoff": {
                                    "type": "string",
                                    "minLength": 1,
                                    "maxLength": SHORTLIST_PARAGRAPH_MAX_LEN,
                                    "description": "Single short paragraph explaining the main trade-off (<= 450 chars).",
                                },
                            },
                            "required": ["id", "title", "summary", "how", "fit", "tradeoff"],
                        },
                    },
                },
                "required": ["goal", "favoriteId", "ideas"],
            },
            "_meta": {
                "ui": {
                    "resourceUri": SHORTLIST_APP_URI,
                    "visibility": ["model", "app"],
                }
            },
        },
        {
            "name": "save_selection",
            "title": "Save last model selection",
            "description": "Persist the user's chosen Entropy Swarm model roster for future runs.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "ideators": {"type": "array", "items": {"type": "string"}},
                    "escalator": {"type": "string"},
                    "level": {"type": "string", "enum": ["quick", "high", "max"]},
                },
                "required": ["ideators"],
            },
            "_meta": {
                "ui": {
                    "visibility": ["app"],
                }
            },
        },
    ]


def handle_open_model_selector(args: dict[str, Any], data_dir: Path | None) -> dict[str, Any]:
    topic = str(args.get("topic") or "").strip() or "Untitled brainstorm"
    raw_level = args.get("level")
    explicit_level = normalize_mode_level(raw_level, default=None) is not None
    level = normalize_mode_level(raw_level, default=DEFAULT_MODE) or DEFAULT_MODE
    default_workers = MODE_DEFAULT_WORKERS[level]
    raw_workers = args.get("workers")
    workers_provided = False
    if raw_workers is not None and not isinstance(raw_workers, bool):
        try:
            workers = int(raw_workers)
            workers_provided = True
        except (TypeError, ValueError):
            workers = default_workers
    else:
        workers = default_workers
    workers = max(1, min(12, workers))
    explicit_workers = workers != default_workers
    raw_effort = args.get("effort")
    explicit_effort = isinstance(raw_effort, str) and raw_effort.strip().lower() in LEVEL_ORDER
    effort = raw_effort.strip().lower() if explicit_effort else "high"
    seed = str(args.get("seed") or "").strip()
    raw_taboo = args.get("taboo")
    taboo = [str(x).strip() for x in raw_taboo if str(x).strip()] if isinstance(raw_taboo, list) else []

    try:
        raw_variants, ai_credits, quota_note = normalize_raw_variants(args.get("models_json"))
    except (json.JSONDecodeError, TypeError) as exc:
        return {
            "isError": True,
            "content": [{"type": "text", "text": f"Invalid models_json payload: {exc}"}],
        }

    catalog, excluded_exhausted = build_catalog(raw_variants, ai_credits)
    valid_ids = {lvl["id"] for m in catalog for lvl in m["levels"]}
    default_sel = compute_default_selection(catalog, workers=workers, target_effort=effort)
    mode_selections = {
        mode_key: compute_default_selection(catalog, workers=mode_workers, target_effort=effort)
        for mode_key, mode_workers in MODE_DEFAULT_WORKERS.items()
    }
    last_sel = load_last_selection(data_dir, valid_ids)

    available_families = [f for f in FAMILY_ORDER if any(m["family"] == f for m in catalog)]
    available_levels = [
        {"level": lvl, "label": LEVEL_LABELS[lvl]}
        for lvl in LEVEL_ORDER
        if lvl != "default" and any(x["level"] == lvl for m in catalog for x in m["levels"])
    ]

    structured = {
        "topic": topic,
        "level": level,
        "explicitLevel": explicit_level,
        "effort": effort,
        "explicitEffort": explicit_effort,
        "workers": workers,
        "workersProvided": workers_provided,
        "explicitWorkers": explicit_workers,
        "seed": seed,
        "taboo": taboo,
        "aiCredits": ai_credits,
        "quotaNote": quota_note,
        "excludedExhausted": excluded_exhausted,
        "families": available_families,
        "availableLevels": available_levels,
        "catalog": catalog,
        "defaultSelection": default_sel,
        "modeSelections": mode_selections,
        "lastSelection": last_sel,
    }

    summary = (
        f"Opened visual model selector for {topic!r} with {len(catalog)} available base models "
        f"({len(valid_ids)} thinking variants across {', '.join(available_families) or 'none'}). "
        f"Excluded {len(excluded_exhausted)} exhausted variant(s). "
        f"Stop your turn now and wait for the user's Launch message."
    )
    if not catalog:
        summary = (
            "No available models with remaining quota were found in models_json. "
            "Inform the user or fall back to ask_question."
        )

    return {
        "content": [{"type": "text", "text": summary}],
        "structuredContent": structured,
    }


def _validate_single_paragraph(raw: Any, field: str, max_len: int, errors: list[str]) -> str:
    if not isinstance(raw, str):
        errors.append(f"{field} must be a non-empty string.")
        return ""
    val = raw.strip()
    if not val:
        errors.append(f"{field} must be a non-empty string.")
        return ""
    if BLANK_LINE_RE.search(val):
        errors.append(f"{field} must be a single paragraph without blank-line splits.")
        return ""
    if len(val) > max_len:
        errors.append(f"{field} exceeds maximum length of {max_len} characters (got {len(val)}).")
        return ""
    return val


def _validate_single_line(raw: Any, field: str, max_len: int, errors: list[str]) -> str:
    if not isinstance(raw, str):
        errors.append(f"{field} must be a non-empty single-line string.")
        return ""
    if "\n" in raw or "\r" in raw:
        errors.append(f"{field} must be a single line with no newline characters.")
        return ""
    val = raw.strip()
    if not val:
        errors.append(f"{field} must be a non-empty single-line string.")
        return ""
    if len(val) > max_len:
        errors.append(f"{field} exceeds maximum length of {max_len} characters (got {len(val)}).")
        return ""
    return val


def handle_present_shortlist(args: dict[str, Any]) -> dict[str, Any]:
    errors: list[str] = []

    raw_snapshot_id = args.get("snapshotId")
    if raw_snapshot_id is None:
        snapshot_id = f"s-{secrets.token_hex(4)}"
    elif not isinstance(raw_snapshot_id, str):
        errors.append("snapshotId must be a string matching ^[A-Za-z0-9_-]{1,32}$ when provided.")
        snapshot_id = ""
    elif not raw_snapshot_id.strip():
        snapshot_id = f"s-{secrets.token_hex(4)}"
    else:
        if "\n" in raw_snapshot_id or "\r" in raw_snapshot_id or not SNAPSHOT_ID_RE.fullmatch(raw_snapshot_id.strip()):
            errors.append("snapshotId must match ^[A-Za-z0-9_-]{1,32}$.")
            snapshot_id = ""
        else:
            snapshot_id = raw_snapshot_id.strip()

    goal = _validate_single_paragraph(args.get("goal"), "goal", SHORTLIST_GOAL_MAX_LEN, errors)

    raw_parent_id = args.get("parentId")
    if raw_parent_id is None:
        parent_id = ""
    elif not isinstance(raw_parent_id, str):
        errors.append("parentId must be a string matching ^[A-Za-z0-9_-]{1,32}$ when provided.")
        parent_id = ""
    elif not raw_parent_id.strip():
        parent_id = ""
    else:
        if "\n" in raw_parent_id or "\r" in raw_parent_id or not SNAPSHOT_ID_RE.fullmatch(raw_parent_id.strip()):
            errors.append("parentId must match ^[A-Za-z0-9_-]{1,32}$ when non-empty.")
            parent_id = ""
        else:
            parent_id = raw_parent_id.strip()

    raw_ideas = args.get("ideas")
    normalized_ideas: list[dict[str, str]] = []
    idea_ids: list[str] = []
    seen_ids: set[str] = set()
    title_by_id: dict[str, str] = {}

    if not isinstance(raw_ideas, list) or len(raw_ideas) != 3:
        got = len(raw_ideas) if isinstance(raw_ideas, list) else type(raw_ideas).__name__
        errors.append(f"ideas must be a list of exactly 3 idea objects (got {got}).")
    else:
        for idx, item in enumerate(raw_ideas):
            prefix = f"ideas[{idx}]"
            if not isinstance(item, dict):
                errors.append(f"{prefix} must be an object.")
                continue

            raw_id = item.get("id")
            idea_id = ""
            if not isinstance(raw_id, str) or "\n" in raw_id or "\r" in raw_id or not IDEA_ID_RE.fullmatch(raw_id):
                errors.append(f"{prefix}.id must be a string matching ^[A-Za-z0-9_-]{{1,24}}$.")
            elif raw_id in seen_ids:
                errors.append(f"{prefix}.id {raw_id!r} is duplicated; all 3 idea IDs must be unique.")
            else:
                idea_id = raw_id
                seen_ids.add(idea_id)
                idea_ids.append(idea_id)

            title = _validate_single_line(item.get("title"), f"{prefix}.title", SHORTLIST_TITLE_MAX_LEN, errors)
            summary = _validate_single_paragraph(
                item.get("summary"), f"{prefix}.summary", SHORTLIST_SUMMARY_MAX_LEN, errors
            )
            how = _validate_single_paragraph(item.get("how"), f"{prefix}.how", SHORTLIST_PARAGRAPH_MAX_LEN, errors)
            fit = _validate_single_paragraph(item.get("fit"), f"{prefix}.fit", SHORTLIST_PARAGRAPH_MAX_LEN, errors)
            tradeoff = _validate_single_paragraph(
                item.get("tradeoff"), f"{prefix}.tradeoff", SHORTLIST_PARAGRAPH_MAX_LEN, errors
            )

            if idea_id:
                title_by_id[idea_id] = title
            normalized_ideas.append({
                "id": idea_id,
                "title": title,
                "summary": summary,
                "how": how,
                "fit": fit,
                "tradeoff": tradeoff,
            })

    raw_favorite_id = args.get("favoriteId")
    favorite_id = ""
    if not isinstance(raw_favorite_id, str) or not raw_favorite_id:
        errors.append("favoriteId must be a non-empty string matching one of the 3 ideas[].id.")
    elif raw_favorite_id not in seen_ids:
        errors.append(f"favoriteId {raw_favorite_id!r} does not match any idea id in ideas ({idea_ids}).")
    else:
        favorite_id = raw_favorite_id

    raw_changed_id = args.get("changedId")
    changed_id = ""
    if raw_changed_id is None:
        changed_id = ""
    elif not isinstance(raw_changed_id, str):
        errors.append("changedId must be a string matching one of ideas[].id when provided.")
    elif not raw_changed_id.strip():
        changed_id = ""
    elif raw_changed_id not in seen_ids:
        errors.append(f"changedId {raw_changed_id!r} does not match any idea id in ideas ({idea_ids}).")
    else:
        changed_id = raw_changed_id

    if errors:
        return {
            "isError": True,
            "content": [
                {
                    "type": "text",
                    "text": "Invalid present_shortlist payload: " + " ".join(errors),
                }
            ],
        }

    structured = {
        "snapshotId": snapshot_id,
        "goal": goal,
        "favoriteId": favorite_id,
        "parentId": parent_id,
        "changedId": changed_id,
        "ideas": normalized_ideas,
    }
    favorite_title = title_by_id.get(favorite_id, favorite_id)
    summary = (
        f"Presented interactive shortlist snapshot {snapshot_id!r} "
        f"(favorite: {favorite_title!r}). "
        f"Do not repeat the shortlist ideas or summaries in chat."
    )
    return {
        "content": [{"type": "text", "text": summary}],
        "structuredContent": structured,
    }


_HTML_CACHE: dict[Path, tuple[tuple[int, int], str]] = {}


def read_html(path: Path) -> str:
    """Read a UI resource, re-reading it only when the file changes."""
    st = path.stat()
    sig = (st.st_mtime_ns, st.st_size)
    cached = _HTML_CACHE.get(path)
    if cached is None or cached[0] != sig:
        cached = (sig, path.read_text(encoding="utf-8"))
        _HTML_CACHE[path] = cached
    return cached[1]


def read_app_html() -> str:
    return read_html(Path(os.environ.get("ENTROPY_SWARM_SELECTOR_HTML") or DEFAULT_HTML_PATH))


def read_shortlist_html() -> str:
    return read_html(Path(os.environ.get("ENTROPY_SWARM_SHORTLIST_HTML") or DEFAULT_SHORTLIST_HTML_PATH))


def send_message(msg: dict[str, Any]) -> None:
    line = json.dumps(msg, ensure_ascii=False, separators=(",", ":")) + "\n"
    sys.stdout.buffer.write(line.encode("utf-8"))
    sys.stdout.buffer.flush()


def send_result(req_id: Any, result: Any) -> None:
    send_message({"jsonrpc": "2.0", "id": req_id, "result": result})


def send_error(req_id: Any, code: int, message: str) -> None:
    send_message({"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}})


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Entropy Swarm MCP App server.")
    parser.add_argument("--data-dir", type=str, default=os.environ.get("PLUGIN_DATA", ""))
    args = parser.parse_args(argv)
    raw_data_dir = (args.data_dir or "").strip()
    if not raw_data_dir or raw_data_dir == "${PLUGIN_DATA}":
        if raw_data_dir == "${PLUGIN_DATA}":
            sys.stderr.write(f"[{SERVER_NAME}] ignoring unexpanded ${{PLUGIN_DATA}} --data-dir\n")
            sys.stderr.flush()
        data_dir = None
    else:
        data_dir = Path(raw_data_dir).expanduser()

    for raw_line in sys.stdin.buffer:
        line = raw_line.decode("utf-8", errors="replace").strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as exc:
            send_error(None, -32700, f"Parse error: {exc}")
            continue

        if not isinstance(req, dict):
            send_error(None, -32600, "Invalid Request")
            continue

        method = req.get("method")
        req_id = req.get("id")
        params = req.get("params") if isinstance(req.get("params"), dict) else {}

        # Notifications have no id and must not receive a response.
        if req_id is None:
            continue

        try:
            if method == "initialize":
                client_ver = str(params.get("protocolVersion") or "")
                negotiated = client_ver if client_ver in SUPPORTED_PROTOCOL_VERSIONS else SUPPORTED_PROTOCOL_VERSIONS[0]
                send_result(req_id, {
                    "protocolVersion": negotiated,
                    "capabilities": {
                        "tools": {},
                        "resources": {},
                    },
                    "serverInfo": {
                        "name": SERVER_NAME,
                        "version": SERVER_VERSION,
                    },
                })
            elif method == "ping":
                send_result(req_id, {})
            elif method == "tools/list":
                send_result(req_id, {"tools": build_tools_list()})
            elif method == "tools/call":
                tool_name = params.get("name")
                tool_args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
                if tool_name == "open_model_selector":
                    send_result(req_id, handle_open_model_selector(tool_args, data_dir))
                elif tool_name == "present_shortlist":
                    send_result(req_id, handle_present_shortlist(tool_args))
                elif tool_name == "save_selection":
                    res = save_last_selection(data_dir, tool_args)
                    send_result(req_id, {
                        "content": [{"type": "text", "text": json.dumps(res)}],
                        "structuredContent": res,
                    })
                else:
                    send_error(req_id, -32602, f"Unknown tool: {tool_name}")
            elif method == "resources/list":
                send_result(req_id, {
                    "resources": [
                        {
                            "uri": APP_URI,
                            "name": "Entropy Swarm Model Selector",
                            "description": "Interactive visual picker for available swarm models and thinking levels.",
                            "mimeType": APP_MIME_TYPE,
                        },
                        {
                            "uri": SHORTLIST_APP_URI,
                            "name": "Entropy Swarm Shortlist",
                            "description": "Interactive 3-idea shortlist viewer with comparison, brief copy, and follow-up actions.",
                            "mimeType": APP_MIME_TYPE,
                        },
                    ]
                })
            elif method == "resources/templates/list":
                send_result(req_id, {"resourceTemplates": []})
            elif method == "resources/read":
                uri = str(params.get("uri") or "")
                if uri == APP_URI:
                    send_result(req_id, {
                        "contents": [
                            {
                                "uri": APP_URI,
                                "mimeType": APP_MIME_TYPE,
                                "text": read_app_html(),
                                "_meta": {
                                    "ui": {"prefersBorder": True},
                                    "com.google.antigravity/ui": {"scrollable": False},
                                },
                            }
                        ]
                    })
                elif uri == SHORTLIST_APP_URI:
                    send_result(req_id, {
                        "contents": [
                            {
                                "uri": SHORTLIST_APP_URI,
                                "mimeType": APP_MIME_TYPE,
                                "text": read_shortlist_html(),
                                "_meta": {
                                    "ui": {"prefersBorder": True},
                                    "com.google.antigravity/ui": {"scrollable": False},
                                },
                            }
                        ]
                    })
                else:
                    send_error(req_id, -32002, f"Resource not found: {uri}")
            else:
                send_error(req_id, -32601, f"Method not found: {method}")
        except Exception as exc:  # pragma: no cover - defensive stdio guard
            sys.stderr.write(f"[{SERVER_NAME}] error handling {method}: {exc}\n")
            sys.stderr.flush()
            send_error(req_id, -32603, f"Internal error: {exc}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
