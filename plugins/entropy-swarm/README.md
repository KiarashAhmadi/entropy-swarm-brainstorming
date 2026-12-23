# Entropy Swarm

Entropy Swarm is a brainstorming plugin for Google Antigravity. It uses `/swarm` to explore a question from different perspectives and returns three distinct ideas ranked by how well they fit your goal.

## How it works

1. **Choose models.** Pick from the models and thinking levels available in Antigravity, or use `auto` to skip the picker. The default selection favors a mix of Gemini, Claude, and GPT when available.
2. **Explore independently.** Each agent gets a perspective suited to your question, a random creative constraint, and a list of obvious answers to avoid. Agents write their first ideas before reading each other’s suggestions.
3. **Review the options.** A separate reviewer picks three ideas and explains how each works, why it fits, and its main trade-off. The strongest fit comes first.
4. **Follow up.** Compare two ideas, copy a brief, or choose **Refine**, **Combine**, **Challenge**, or **Surprise me** without restarting. If inline apps aren’t available, use the same actions by name in chat.

## Usage

Invoke directly via slash command (or alongside `/swarm`):

```text
/entropy-swarm <topic>                # 3 ideators + cold reviewer (optional 1 targeted extra round)
/entropy-swarm quick <topic>          # 3 ideators x 2 ideas, no extra round, fastest
/entropy-swarm max <topic>            # 5 ideators x 3 ideas, full R2 crossover + R2.5 ambition bounce
/entropy-swarm seed:421337 <topic>    # replay random cards, not lens selection
/entropy-swarm same-model <topic>     # skip cross-model pinning
```

Ask “Which ideas did you drop?” or “What was the seed?” in the same chat to inspect the run.

### Optional inline arguments

| Modifier | Effect |
| :--- | :--- |
| `quick` / `small` | `3` ideators × `2` ideas (`balanced` entropy), no extra round |
| *(default / `high`)* | 3 agents propose 3 ideas each. The reviewer can request one targeted revision. |
| `max` / `wild` | 5 agents propose 3 ideas each, then combine ideas and challenge assumptions. |
| `workers:N` | Override ideator count (`1`–`12`; default `3`, or `5` in `max`) |
| `effort:E` | Override thinking level (`low`, `medium`, `high`, `xhigh`, `max`; default `high`) |
| `models:...` | Pin explicit models and skip the visual selector |
| `auto` / `no-picker` | Skip the picker and choose from available models automatically |
| `seed:N` | Replays random cards with the same deck, seat count, and level. Lens choice is based on the brief, not the seed. |
| `same-model` | Keep all workers on your current chat model |
| `taboo: ...` | Extra obvious ideas to ban upfront |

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
```

## Contents

- `plugin.json` — Plugin manifest (`v0.2.0`)
- `mcp_config.json` — Registers the zero-dependency `selector` MCP App server (`open_model_selector` and `present_shortlist` eager)
- `mcp/server.py` — Stdio MCP server (model selector catalog/filtering, `save_selection`, and `present_shortlist` validation/rendering)
- `mcp/model-selector.html` — Inline theme-adaptive visual model selector UI (SEP-1865 MCP App)
- `mcp/shortlist.html` — Inline theme-adaptive 3-idea shortlist UI with Compare, Copy brief, and follow-up actions (SEP-1865 MCP App)
- `assets/logo.svg` — Plugin icon
- `skills/entropy-swarm/SKILL.md` — Swarm orchestration protocol and follow-up routing
- `skills/entropy-swarm/scripts/draw_entropy.py` — Cryptographic deck drawer, derangement mutator, and wildcard generator
- `skills/entropy-swarm/references/decks.json` — Curated lenses, alien domains, constraints, provocations, mutations, and cliché traps
- `skills/entropy-swarm/references/worker-briefs.md` — Copy-ready brief templates for Rounds 1–2.5, cold reviewer, targeted extra round, and follow-ups
