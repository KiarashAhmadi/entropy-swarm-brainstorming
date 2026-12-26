# Architecture & Design Decisions

Short record of what was chosen, what was rejected or replaced, and why. Update this file when changing a settled contract or reversing one of the decisions below.

## 1. Zero-dependency bundle with inline glass (no vendored engine)

- **Status:** Active (`afeead6`, `61dd278` — 2026-12-25; supersedes `2c2efbd`, `90e2eed`, `ebd50bf`)
- **Decision:** Keep `server.py` and `draw_entropy.py` on the Python 3.10+ standard library, and keep `model-selector.html` and `shortlist.html` as single self-contained HTML files with no build step. Implement `model-selector.html`'s Liquid Glass effect inline using an SVG displacement filter on `backdrop-filter` (with tonal surfaces carrying the structure, and glass limited to the mode lens and Launch pill).
- **Upstream baseline:** `model-selector.html` follows the code-free [Google Liquid Glass](https://github.com/KiarashAhmadi/kas-design) specification (external to this repo), initially rebuilt on `01738e1` (`afeead6`) and updated to `b579044` (`61dd278`). `shortlist.html` does not use Liquid Glass; it uses host CSS theme variables (`--color-*`).
- **What was replaced:** Early commits (`2c2efbd`, `90e2eed`) bundled a trimmed `google-liquid-glass` build via `build.mjs` and spliced CSS/JS placeholders in `server.py`. Commit `ebd50bf` briefly vendored the unmodified upstream engine under `plugins/entropy-swarm/mcp/vendor/google-liquid-glass/` (~26k lines). Commit `afeead6` removed the vendored tree, `build.mjs`, and server-side splicing.
- **Why:** Eliminates Node tooling and heavy vendored code from a plugin users install by copying a directory, simplifies `server.py` to direct mtime/size-cached HTML reads, and keeps both MCP Apps working offline under strict CSP (`default-src 'none'`, inline script/style, `data:`/`blob:` images/fonts/media). Non-Chromium browsers, blocked `data:` images, and `prefers-reduced-transparency` fall back to the spec's solid forms.

## 2. Resting-static lens, dense selector layout, and immediate height reporting

- **Status:** Active (`2e34c93` — 2026-12-25)
- **Decision:**
  - Apply a live `backdrop-filter` to `#mode-lens` only while it is moving; display a still copy (`#mode-lens-still`) at rest.
  - Omit `backdrop-filter` on the Launch pill (`#btn-launch`).
  - Keep the selector in a dense 3-column grid of compact cards at 720 px conversation width (reduced from 2432 px to 1033 px tall; unselected card height <= 72 px, single-row toolbar and level pills).
  - Report card height without waiting for `requestAnimationFrame`.
- **Why:** Chrome re-runs `backdrop-filter` on every scroll frame of the host conversation, stalling scroll; the Launch pill has nothing behind it to bend; and Chrome withholds animation frames from cards outside the viewport, causing the selector to jump in height when scrolling into view.
- **Spec departures:** These performance and density rules (static lens at rest, no filter on Launch, compact desktop spacing) take priority over always-live filtering or taller default spacing. Touch layouts still lift rows and retain larger targets.
- **Verification:** Covered by `tests/test_liquid_glass.py` in headless Chrome (refraction, rest snapshot parity, spring motion, Launch states, density, contrast, and solid fallbacks). Real frame rate is not measured there and requires actual GPU hardware.

## 3. Quick mode as default with zero added entropy; slimmer High

- **Status:** Active (`e3be13c` — 2026-12-24; supersedes `2c2efbd` default)
- **Decision:** Replace `balanced` with `quick` and make `quick` the built-in first-run/fallback default mode instead of `high` (the visual selector automatically restores the user's last launched mode from `last_selection.json` when no mode modifier is passed; see Decision 5).
  - **`quick`:** 3 ideators (min 3), 1 idea each, zero added entropy (no `draw_entropy.py`, lenses, alien domains, taboo list, or cliché traps). Cold `@escalator` ensures 3 materially distinct ideas with up to 2 `DEDUP_RETRY` passes (`extra_round_policy: "dedup_only"`).
  - **`high`:** 3 ideators (min 1), 3 ideas each, topic-matched lenses, 1 alien domain, topic taboo list + 6 cliché traps, and at most 1 reviewer-requested `TARGETED_ROUND` (`extra_round_policy: "reviewer_optional"`). Radical constraints and oblique provocations were dropped from `high`.
  - **`max`:** 5 ideators (min 2), 3 ideas each, 2 alien domains (bisociation), radical constraints, oblique provocations, horizon shifts, all default cliché traps, R2 crossover (2 hybrids/worker), and R2.5 ambition bounce (`extra_round_policy: "full"`).
- **Compatibility:** Legacy `balanced` normalizes to `quick` in `server.py`, `model-selector.html`, and `SKILL.md` so saved selections and older prompts stay valid. `draw_entropy.py` accepts only `quick`, `high`, and `max`, and exits with an error if `--lenses` is passed with `quick`.
- **Why:** Makes the default run a fast, unbiased 3-family comparison without prompt tricks, and creates a clearer step between `high` and `max`.

## 4. Topic-matched lens assignment; RNG reserved for random cards

- **Status:** Active (`2c2efbd` — 2026-12-23)
- **Decision:** In `high` and `max`, the coordinator reads the full lens catalog (`draw_entropy.py --mode lenses`) and assigns `N` distinct lenses in seat order based on the topic, constraints, and unresolved questions. The script's 48-bit seed (from `secrets.randbits(48)` unless supplied) draws only random cards and mutation derangements.
- **Rejected alternative:** Random lens selection or silently filling missing seats.
- **Consequence:** Reproducing a draw requires the ordered lens IDs alongside the seed, level, and deck. Seeds never replay model outputs or reviewer judgments.

## 5. Conversation-owned shortlist snapshots; minimal disk persistence

- **Status:** Active (`2c2efbd` — 2026-12-23)
- **Decision:** `present_shortlist` validates and renders 3-idea snapshots in memory without writing to disk. The only persisted file is `last_selection.json` under `--data-dir` / `PLUGIN_DATA`, written by the app-only `save_selection` tool when the user clicks **Launch swarm** (so abandoned edits never overwrite it). When `open_model_selector` hydrates with a saved selection and no `workers:K` override, it automatically restores the saved ideators (including thinking levels) and reviewer; the saved mode is also restored unless the caller passed an explicit `level` override (which switches only the mode tab while preserving the saved models). An explicit `effort:E` overrides thinking levels on the restored models, and unavailable or `0%`-quota saved models are skipped with a notice (showing the existing validation banner if fewer than the mode's minimum remain, or falling back to the built-in default if none remain). Follow-up actions (`refine`, `combine`, `challenge`, `surprise`) reference a `snapshotId` resolved strictly from conversation history; the first three emit a new immutable snapshot (`parentId`, `changedId`) preserving the two untouched ideas verbatim, while `challenge` replies directly in chat.
- **Why:** Keeps snapshot history scoped to the conversation and allows branching from older snapshots without server-side cleanup. If a snapshot has been compacted out of context, the coordinator must stop and ask the user rather than silently substituting the latest snapshot.

## 6. Visual selector gate and plain-text wire contracts

- **Status:** Active (`2c2efbd` — 2026-12-23)
- **Decision:** New runs call `swarm{action:"models", all:true}`, pass the raw JSON to `open_model_selector` (where the server filters out exhausted `0%` variants unless AI credits cover them), and wait for the user's `Launch /entropy-swarm with my selected models:` message before starting a swarm. Inline modifiers (`auto`, `no-picker`, `models:...`, `same-model`) bypass the picker; clients without MCP App UI fall back to `ask_question`. Shortlist actions return via `Entropy Swarm follow-up:`.
- **Why:** Avoids creating a swarm before the user confirms mode, models, and thinking levels (chosen via variant IDs because `swarm` has no separate thinking-level parameter), and keeps UI-to-coordinator routing readable and decoupled.

## 7. Developer rules at repository root, outside the plugin bundle

- **Status:** Active (2026-12-25)
- **Decision:** Place `AGENTS.md` at the repository root and store supporting developer docs under `docs/`, rather than inside `plugins/entropy-swarm/`.
- **Rejected alternatives:** Placing `AGENTS.md` inside `plugins/entropy-swarm/skills/entropy-swarm/` (ships to end users and is not auto-loaded from the repo root) or at `plugins/entropy-swarm/rules/AGENTS.md` (Antigravity loads it into every user chat while the plugin is enabled).
