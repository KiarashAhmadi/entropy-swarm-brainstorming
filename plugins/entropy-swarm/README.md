# Entropy Swarm

Entropy Swarm is a brainstorming plugin for Google Antigravity. It uses `/swarm` to explore a question from different perspectives and returns three distinct ideas ranked by how well they fit your goal.

## How it works

1. **Choose models.** Pick from the models and thinking levels available in Antigravity, or use `auto` to skip the picker. The first-run default favors one model each from Gemini, Claude, and GPT when available; after you launch, the selector automatically restores your last launched mode, models, thinking levels, and reviewer on the next run (skipping any that are currently unavailable).
2. **Explore independently.** Agents write their first ideas before reading each other’s suggestions. In **Quick** (default), each agent answers directly with no added lenses, constraints, or cliché bans. **High** adds topic-matched lenses, one unrelated domain, and taboo/cliché bans; **Max** adds dual-domain bisociation, radical constraints, oblique provocations, horizon shifts, genetic crossover, and an ambition bounce.
3. **Review the options.** A separate reviewer returns three distinct ideas ranked by strongest fit, explaining how each works, why it fits, and its main trade-off. In **Quick**, if two agents propose the same idea, the reviewer forces one to come up with a different idea (up to 2 retries).
4. **Follow up.** Compare two ideas, copy a brief, or choose **Refine**, **Combine**, **Challenge**, or **Surprise me** without restarting. If inline apps aren’t available, use the same actions by name in chat.

## Usage

Invoke directly via slash command (or alongside `/swarm`):

```text
/entropy-swarm <topic>                     # Quick (default): 3 ideators x 1 idea, zero added entropy, reviewer deduplicates
/entropy-swarm high <topic>                # High: 3 ideators x 3 ideas, lenses + 1 alien domain + taboos (optional 1 targeted round)
/entropy-swarm max <topic>                 # Max: 5 ideators x 3 ideas, full entropy + R2 crossover + R2.5 ambition bounce
/entropy-swarm high seed:421337 <topic>    # replay random cards (high/max only; never selects lenses)
/entropy-swarm same-model <topic>          # skip cross-model pinning
```

Ask “Show the roster” or “Show lineage” in the same chat to inspect the run (in High/Max you can also ask for the seed or dropped ideas).

### Optional inline arguments

| Modifier | Effect |
| :--- | :--- |
| *(default)* / `quick` / `small` | `3` ideators × `1` idea (min `3`), zero added entropy; reviewer enforces 3 distinct ideas (up to 2 dedup retries) |
| `high` | `3` ideators × `3` ideas, topic-matched lenses, `1` alien domain, taboo/cliché bans; reviewer may request 1 targeted round |
| `max` / `wild` | `5` ideators × `3` ideas (min `2`), dual-domain bisociation, constraints, provocations, horizon shifts, crossover & ambition bounce |
| `workers:N` | Override ideator count (`1`–`12`; default `3` for `quick`/`high`, `5` for `max`; `quick` requires `>= 3`, `max` requires `>= 2`) |
| `effort:E` | Override thinking level (`low`, `medium`, `high`, `xhigh`, `max`; default `high`) |
| `models:...` | Pin explicit models and skip the visual selector |
| `auto` / `no-picker` | Skip the picker and choose from available models automatically |
| `seed:N` | Replays random cards in `high`/`max` with the same deck, seat count, and level (ignored in `quick`) |
| `same-model` | Keep all workers on your current chat model |
| `taboo: ...` | Extra obvious ideas to ban upfront in `high`/`max` (ignored in `quick`) |

## Customizing the decks

Edit `skills/entropy-swarm/references/decks.json` to add your own domain lenses, constraints, or banned clichés, or pass `--extra-deck /path/to/custom.json` to `scripts/draw_entropy.py`.

For direct Python use, list the current catalog with `--mode lenses`, then supply one unique ID per seat (`--workers` defaults to `3`). The plugin does this automatically. For example, to explore pricing, incentives, and adoption:

```bash
python3 skills/entropy-swarm/scripts/draw_entropy.py --mode brainstorm --workers 3 \
  --lenses economist,anthropologist,outlier --level high --seed 421337
```

To reproduce a specific roster and its random cards, keep the ordered lens IDs along with the seed, level, and deck. The seed alone does not replay model judgments or generated ideas.

## Verification

From the development repository root:

```bash
make test
python3 -m unittest discover -s tests -p 'test_shortlist_ui.py' -v
python3 -m unittest discover -s tests -p 'test_liquid_glass.py' -v
```

`test_liquid_glass.py` measures the model selector in Chrome: refraction, spring motion, a resting lens that needs no live filter and looks the same as the moving one, the Launch pill's droplet and phases, layout density, text contrast against captured pixels, and the solid fallbacks. It does not measure frame rate, which needs real graphics hardware.

## Contents

- `plugin.json` — Plugin manifest (`v0.2.0`)
- `mcp_config.json` — Registers the zero-dependency `selector` MCP App server (`open_model_selector` and `present_shortlist` eager)
- `mcp/server.py` — Stdio MCP server (model selector catalog/filtering, `save_selection`, and `present_shortlist` validation/rendering)
- `mcp/model-selector.html` — Inline theme-adaptive visual model selector UI (SEP-1865 MCP App). It follows the [Google Liquid Glass](https://github.com/KiarashAhmadi/kas-design) design specification with its own dependency-free glass: an SVG displacement filter that bends the live backdrop in Chromium while the mode lens moves, and a still copy of it at rest, so scrolling the conversation never re-runs the filter. Other browsers, blocked `data:` images, and reduced transparency get the design's solid forms.
- `mcp/shortlist.html` — Inline theme-adaptive 3-idea shortlist UI with Compare, Copy brief, and follow-up actions (SEP-1865 MCP App)
- `assets/logo.svg` — Plugin icon
- `skills/entropy-swarm/SKILL.md` — Swarm orchestration protocol and follow-up routing
- `skills/entropy-swarm/scripts/draw_entropy.py` — Cryptographic deck drawer, derangement mutator, and wildcard generator
- `skills/entropy-swarm/references/decks.json` — Curated lenses, alien domains, constraints, provocations, mutations, and cliché traps
- `skills/entropy-swarm/references/worker-briefs.md` — Copy-ready brief templates for Rounds 1–2.5, cold reviewer, targeted extra round, and follow-ups
