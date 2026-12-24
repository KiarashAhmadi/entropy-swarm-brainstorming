#!/usr/bin/env python3
"""OS-random entropy deck drawer and derangement mutator for Entropy Swarm.

The coordinator selects lenses from the topic. A 48-bit seed controls only
random cards, not lens selection.
"""

from __future__ import annotations

import argparse
import json
import random
import secrets
import sys
from pathlib import Path
from typing import Any

DEFAULT_DECK_PATH = Path(__file__).resolve().parent.parent / "references" / "decks.json"


def load_decks(extra_path: str | None = None) -> dict[str, list[Any]]:
    with DEFAULT_DECK_PATH.open("r", encoding="utf-8") as f:
        decks: dict[str, list[Any]] = json.load(f)
    if extra_path:
        with Path(extra_path).expanduser().open("r", encoding="utf-8") as f:
            extra = json.load(f)
        for key, values in extra.items():
            if not isinstance(values, list):
                continue
            decks.setdefault(key, []).extend(values)
    return decks


def sample_unique(rng: random.Random, pool: list[Any], count: int) -> list[Any]:
    if not pool:
        raise ValueError("Deck pool is empty.")
    if count <= len(pool):
        return rng.sample(pool, count)
    # Only wrap if caller explicitly asks for more items than exist in pool.
    result = list(pool)
    rng.shuffle(result)
    while len(result) < count:
        chunk = list(pool)
        rng.shuffle(chunk)
        result.extend(chunk)
    return result[:count]


def assigned_lenses(pool: list[dict[str, str]], raw: str, n: int) -> list[dict[str, str]]:
    """Resolve the coordinator's topic-ranked IDs in seat order, never at random."""
    catalog = {lens["id"]: lens for lens in pool}
    if len(catalog) != len(pool):
        raise SystemExit("Duplicate lens IDs in deck; each ID must be unique.")
    ids = [part.strip() for part in raw.split(",")]
    if len(ids) != n or not all(ids):
        raise SystemExit(f"Provide --lenses with {n} comma-separated topic-matched IDs. See --mode lenses.")
    if len(set(ids)) != n:
        raise SystemExit("Use a distinct lens for each ideator.")
    unknown = [key for key in ids if key not in catalog]
    if unknown:
        raise SystemExit(f"Unknown lens IDs: {', '.join(unknown)}. See --mode lenses.")
    return [catalog[key] for key in ids]


def cmd_brainstorm(args: argparse.Namespace, rng: random.Random, seed: int, decks: dict[str, list[Any]]) -> dict[str, Any]:
    n = args.workers
    if n < 1 or n > 12:
        raise SystemExit("--workers must be between 1 and 12.")

    if args.level == "quick":
        if args.lenses.strip():
            raise SystemExit("Quick mode does not use cognitive lenses; omit --lenses or use --level high/max.")
        return {
            "mode": "brainstorm",
            "seed": seed,
            "level": "quick",
            "workers": n,
            "ideas_per_worker": 1,
            "extra_round_policy": "dedup_only",
            "max_dedup_retries": 2,
            "hybrids_per_worker": 0,
            "include_ambition_bounce": False,
            "cliche_traps": [],
            "seats": [{"seat": i + 1, "name": f"ideator-{i + 1}"} for i in range(n)],
        }

    lenses = assigned_lenses(decks["lenses"], args.lenses, n)
    domains_per_worker = 2 if args.level == "max" else 1
    domains = sample_unique(rng, decks["alien_domains"], n * domains_per_worker)
    constraints = sample_unique(rng, decks["radical_constraints"], n) if args.level == "max" else [None] * n
    provocations = sample_unique(rng, decks["oblique_provocations"], n) if args.level == "max" else [None] * n
    horizons = sample_unique(rng, decks["horizons"], n) if args.level == "max" else [None] * n

    # Pick 6 cliché traps (always enough to guard against defaults without bloating briefs).
    cliche_count = min(6 if args.level != "max" else len(decks["cliche_traps"]), len(decks["cliche_traps"]))
    cliches = sample_unique(rng, decks["cliche_traps"], cliche_count)
    if args.ban:
        cliches = list(dict.fromkeys(list(args.ban) + cliches))

    seats = []
    for i in range(n):
        lens = lenses[i]
        worker_domains = domains[i * domains_per_worker : (i + 1) * domains_per_worker]
        seat: dict[str, Any] = {
            "seat": i + 1,
            "name": lens["id"],
            "title": lens["title"],
            "directive": lens["directive"],
            "alien_domains": worker_domains,
        }
        if constraints[i] is not None:
            seat["radical_constraint"] = constraints[i]
        if provocations[i] is not None:
            seat["oblique_provocation"] = provocations[i]
        if horizons[i] is not None:
            seat["horizon"] = horizons[i]
        seats.append(seat)

    return {
        "mode": "brainstorm",
        "seed": seed,
        "level": args.level,
        "workers": n,
        "ideas_per_worker": 3,
        "extra_round_policy": "full" if args.level == "max" else "reviewer_optional",
        "hybrids_per_worker": 2 if args.level == "max" else 1,
        "include_ambition_bounce": args.level == "max",
        "cliche_traps": cliches,
        "seats": seats,
    }


def parse_items(raw: str) -> list[tuple[str, str]]:
    """Parse 'author:#seq,author:#seq' or '#seq,#seq' into [(author, seq), ...]."""
    items: list[tuple[str, str]] = []
    for idx, token in enumerate(t.strip() for t in raw.split(",") if t.strip()):
        if ":" in token:
            author, seq = token.split(":", 1)
            author = author.strip().lstrip("@")
            seq = seq.strip()
        else:
            author = f"worker-{idx + 1}"
            seq = token
        if not seq.startswith("#"):
            seq = f"#{seq}"
        items.append((author, seq))
    return items


def cmd_mutate(args: argparse.Namespace, rng: random.Random, seed: int, decks: dict[str, list[Any]]) -> dict[str, Any]:
    items = parse_items(args.items)
    n = len(items)
    if n < 2:
        raise SystemExit("--items must contain at least 2 posts (e.g. 'analogist:#4,inverter:#5').")

    operators = sample_unique(rng, decks["mutation_operators"], n)
    seen_pairs: set[frozenset[str]] = set()
    usage_counts: dict[str, int] = {seq: 0 for _, seq in items}
    assignments = []

    for i, (author, own_seq) in enumerate(items):
        others = [(a, s) for (a, s) in items if a != author and s != own_seq]
        if len(others) < 2:
            # With only 2 posts total, pair own post with the peer's post.
            pair = [items[i], items[(i + 1) % n]]
        else:
            # Prefer unseen pairs and least-used posts so every R1 idea gets crossover exposure.
            all_pairs = []
            for j in range(len(others)):
                for k in range(j + 1, len(others)):
                    all_pairs.append((others[j], others[k]))
            rng.shuffle(all_pairs)
            unseen = [p for p in all_pairs if frozenset((p[0][1], p[1][1])) not in seen_pairs]
            pool = unseen if unseen else all_pairs
            chosen = min(pool, key=lambda p: usage_counts[p[0][1]] + usage_counts[p[1][1]])
            seen_pairs.add(frozenset((chosen[0][1], chosen[1][1])))
            pair = [chosen[0], chosen[1]]

        usage_counts[pair[0][1]] += 1
        usage_counts[pair[1][1]] += 1

        op = operators[i]
        assignments.append({
            "worker": author,
            "source_a": {"author": pair[0][0], "seq": pair[0][1]},
            "source_b": {"author": pair[1][0], "seq": pair[1][1]},
            "operator_id": op["id"],
            "operator_instruction": op["instruction"],
        })

    return {
        "mode": "mutate",
        "seed": seed,
        "assignments": assignments,
    }


def cmd_wildcard(args: argparse.Namespace, rng: random.Random, seed: int, decks: dict[str, list[Any]]) -> dict[str, Any]:
    op = rng.choice(decks["mutation_operators"])
    return {
        "mode": "wildcard",
        "seed": seed,
        "shock_domain": rng.choice(decks["alien_domains"]),
        "shock_constraint": rng.choice(decks["radical_constraints"]),
        "shock_provocation": rng.choice(decks["oblique_provocations"]),
        "shock_horizon": rng.choice(decks["horizons"]),
        "shock_operator": op,
    }


def format_markdown(payload: dict[str, Any]) -> str:
    mode = payload["mode"]
    lines = [f"## Entropy Draw (`mode={mode}`, `seed={payload['seed']}`)"]

    if mode == "brainstorm":
        summary = (
            f"- **Level:** `{payload['level']}` | **Workers:** `{payload['workers']}` "
            f"| **R1 ideas/worker:** `{payload['ideas_per_worker']}` "
            f"| **Extra round:** `{payload['extra_round_policy']}` "
            f"| **R2 hybrids/worker:** `{payload['hybrids_per_worker']}` "
            f"| **R2.5 ambition bounce:** `{payload['include_ambition_bounce']}`"
        )
        if payload.get("max_dedup_retries"):
            summary += f" | **Max dedup retries:** `{payload['max_dedup_retries']}`"
        lines.append(summary)
        if payload.get("cliche_traps"):
            lines.append("\n### Default Cliché Traps")
            for trap in payload["cliche_traps"]:
                lines.append(f"- {trap}")
        lines.append("\n### Worker Seats")
        for s in payload["seats"]:
            heading = f"\n#### Seat {s['seat']}: `@{s['name']}`"
            if s.get("title"):
                heading += f" — {s['title']}"
            lines.append(heading)
            if s.get("directive"):
                lines.append(f"- **Directive:** {s['directive']}")
            alien_domains = s.get("alien_domains") or []
            if len(alien_domains) == 1:
                lines.append(f"- **Alien domain:** {alien_domains[0]}")
            elif len(alien_domains) > 1:
                lines.append(f"- **Alien domain 1:** {alien_domains[0]}")
                lines.append(f"- **Alien domain 2 (collide via bisociation):** {alien_domains[1]}")
            if "radical_constraint" in s:
                lines.append(f"- **Radical constraint:** {s['radical_constraint']}")
            if "oblique_provocation" in s:
                lines.append(f"- **Oblique provocation:** \"{s['oblique_provocation']}\"")
            if "horizon" in s:
                lines.append(f"- **Horizon:** {s['horizon']}")

    elif mode == "mutate":
        lines.append("\n### Cross-Author Mutation Assignments")
        for a in payload["assignments"]:
            lines.append(
                f"- **`@{a['worker']}`** ← `{a['source_a']['seq']}` (`@{a['source_a']['author']}`) "
                f"× `{a['source_b']['seq']}` (`@{a['source_b']['author']}`) "
                f"| **`{a['operator_id']}`**: {a['operator_instruction']}"
            )

    elif mode == "wildcard":
        lines.append("\n### Wildcard Shock Card")
        lines.append(f"- **Alien domain:** {payload['shock_domain']}")
        lines.append(f"- **Radical constraint:** {payload['shock_constraint']}")
        lines.append(f"- **Oblique provocation:** \"{payload['shock_provocation']}\"")
        lines.append(f"- **Horizon:** {payload['shock_horizon']}")
        lines.append(
            f"- **Operator (`{payload['shock_operator']['id']}`):** "
            f"{payload['shock_operator']['instruction']}"
        )

    return "\n".join(lines)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Draw OS-random entropy cards for Entropy Swarm.")
    parser.add_argument("--mode", choices=("lenses", "brainstorm", "mutate", "wildcard"), default="brainstorm")
    parser.add_argument(
        "--lenses",
        default="",
        help="Required for high/max brainstorm: comma-separated topic-matched lens IDs in seat order (omit in quick mode).",
    )
    parser.add_argument("--workers", type=int, default=3, help="Number of ideator workers (1-12).")
    parser.add_argument("--level", choices=("quick", "high", "max"), default="quick")
    parser.add_argument("--items", type=str, default="", help="Comma-separated 'author:#seq' list for mutate mode.")
    parser.add_argument("--seed", type=int, default=None, help="Optional integer seed to replay a draw.")
    parser.add_argument("--extra-deck", type=str, default=None, help="Optional JSON file extending decks.json.")
    parser.add_argument("--ban", action="append", default=[], help="Extra taboo/cliché item to include.")
    parser.add_argument("--json", action="store_true", help="Emit JSON instead of Markdown.")
    args = parser.parse_args(argv)

    decks = load_decks(args.extra_deck)
    if args.mode == "lenses":
        if args.json:
            print(json.dumps(decks["lenses"], ensure_ascii=False, indent=2))
        else:
            for lens in decks["lenses"]:
                print(f"- {lens['id']} ({lens['title']}): {lens['directive']}")
        return 0

    seed = args.seed if args.seed is not None else secrets.randbits(48)
    rng = random.Random(seed)

    if args.mode == "brainstorm":
        payload = cmd_brainstorm(args, rng, seed, decks)
    elif args.mode == "mutate":
        payload = cmd_mutate(args, rng, seed, decks)
    else:
        payload = cmd_wildcard(args, rng, seed, decks)

    if args.json:
        print(json.dumps(payload, indent=2, ensure_ascii=False))
    else:
        print(format_markdown(payload))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
