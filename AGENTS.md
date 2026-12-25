# Entropy Swarm — Agent Development Guide

These instructions apply when developing this repository. `plugins/entropy-swarm/skills/entropy-swarm/SKILL.md` is the product being edited, not a runbook to execute during development (unless the user explicitly invokes `/entropy-swarm`).

For user-facing behavior, mode tables, and CLI options, see `README.md` and `plugins/entropy-swarm/README.md`. Read `docs/decisions.md` before changing modes, lens assignment, persistence, or the model selector's glass and layout.

## Layout & Bundle Boundary

- Only `plugins/entropy-swarm/` ships to users. Keep developer docs (`AGENTS.md`, `docs/`) and `tests/` outside it.
- Do not add `plugins/entropy-swarm/rules/AGENTS.md` for developer notes; Antigravity loads plugin rules into every user chat while the plugin is enabled.
- `plugins/entropy-swarm/plugin.json` and `mcp_config.json` define the plugin manifest and stdio MCP server (`open_model_selector` and `present_shortlist` are eager; `save_selection` is app-only).
- `plugins/entropy-swarm/mcp/` holds `server.py` and the two self-contained MCP Apps (`model-selector.html`, `shortlist.html`).
- `plugins/entropy-swarm/skills/entropy-swarm/` holds `SKILL.md`, `scripts/draw_entropy.py` (must retain executable bit `chmod +x`), `references/decks.json`, and `references/worker-briefs.md`.
- `tests/` holds the `unittest` suite (`test_entropy_swarm.py`, `test_selector_ui.py`, `test_shortlist_ui.py`, `test_liquid_glass.py`, `chrome_page.py`).

## Invariants & Cross-File Contracts

- **Wire message prefixes:** `model-selector.html` emits `Launch /entropy-swarm with my selected models:` and `shortlist.html` emits `Entropy Swarm follow-up:`. `SKILL.md` parses both and the UI tests assert them; update all sides together.
- **Shortlist schema limits:** `goal` <= 300, `title` <= 90 (single line), `summary` <= 240, and `how` / `fit` / `tradeoff` <= 450 (single paragraph, no blank lines); `snapshotId` / `parentId` match `^[A-Za-z0-9_-]{1,32}$`; `idea.id` matches `^[A-Za-z0-9_-]{1,24}$`. Keep `server.py`, `SKILL.md`, and `worker-briefs.md` in sync.
- **Version string:** Keep the version aligned across `plugins/entropy-swarm/plugin.json`, `server.py` (`SERVER_VERSION`), `model-selector.html` (`appInfo.version`), `shortlist.html` (`appInfo.version`), `plugins/entropy-swarm/README.md`, and the assertions in `tests/test_entropy_swarm.py` and `tests/test_shortlist_ui.py`.
- **Zero runtime dependencies & offline CSP:** Use Python 3.10+ stdlib only, with no Node build step or external assets. Keep both HTML apps compatible with the strict offline CSP in `tests/test_selector_ui.py` (`default-src 'none'`, inline script/style, `data:`/`blob:` images/fonts/media). Never write non-JSON-RPC output to stdout in `server.py` (use stderr for diagnostics).
- **Quick mode is zero-entropy:** `quick` is the default and uses no `draw_entropy.py`, cognitive lenses, alien domains, taboo lists, or cliché traps (`draw_entropy.py` rejects `--lenses` in `quick`). Keep legacy `balanced` normalized to `quick` in `server.py`, `model-selector.html`, and `SKILL.md`.
- **Coordinator-chosen lenses:** In `high` and `max`, the coordinator selects lenses by topic fit; `draw_entropy.py` and seeds control only random cards and mutation derangements.
- **Model selector glass & scroll:** In `model-selector.html`, `#mode-lens` may use a live `backdrop-filter` only while moving (showing `#mode-lens-still` at rest), `#btn-launch` uses no `backdrop-filter`, and card height must be reported without waiting for `requestAnimationFrame`. Preserve solid fallbacks for unsupported browsers, blocked `data:` images, and reduced transparency. See `docs/decisions.md`.
- **State boundaries:** `server.py` persists only `last_selection.json` under `--data-dir` / `PLUGIN_DATA`. Do not persist `present_shortlist` snapshots to disk; immutable snapshot history lives in conversation context.

## Verification & Local Setup

- There is no CI in this repository. Run `make test` from the repo root after changes (`python3 -m unittest discover -s tests -v`).
- Browser tests run against `/usr/bin/google-chrome` by default; override with `CHROME_BIN`.
- Targeted checks: `make lenses`, `make demo`, or `python3 -m unittest discover -s tests -p 'test_<name>.py' -v` (for example `test_entropy_swarm.py`, `test_selector_ui.py`, `test_shortlist_ui.py`, `test_liquid_glass.py`).
- `make test` does not execute prompt orchestration. After editing `SKILL.md` or `worker-briefs.md`, verify cross-file alignment and check affected flows in a live session.
- **Active plugin copy:** If a global install exists at `~/.gemini/config/plugins/entropy-swarm`, workspace edits only load when overridden by a gitignored `.agents/plugins.json` at the repo root (see `README.md` under *Developing and testing locally*) in a new Antigravity session. `server.py` reloads HTML on file mtime/size change and honors `ENTROPY_SWARM_SELECTOR_HTML` / `ENTROPY_SWARM_SHORTLIST_HTML`.
