# Google Liquid Glass — vendored engine

The model selector's glass, springs, and Material 3 tokens. MCP Apps run under a strict offline CSP,
so `mcp/server.py` inlines the two files in `dist/` into `ui://entropy-swarm/model-selector.html`.

- **Source:** `https://github.com/KiarashAhmadi/kas-design`, `skills/google-liquid-glass/resources/`
- **Author:** Kiarash Ahmadi (`KiarashAhmadi`)
- **Pinned commit:** see `UPSTREAM_COMMIT`

## Files

- `resources/` — Verbatim copy of the upstream engine. Never edit it; the skill's audit compares it with upstream.
- `dist/google-liquid-glass.bundle.js` — `mountGlass()`, `getGlassInstance()`, and engine status helpers on `window.GoogleLiquidGlass`.
- `dist/google-liquid-glass.bundle.css` — `tokens.css` and `components/actions.css`. The selector uses only buttons and tabs, so input and overlay styles are left out.
- `build.mjs` — Rebuilds `dist/`, and optionally updates `resources/` first. Uses `esbuild` (through `npx` if it is not installed).

## Update to a new version

```bash
cd plugins/entropy-swarm/mcp/vendor/google-liquid-glass
node build.mjs --source /path/to/kas-design/skills/google-liquid-glass/resources
```

Run `node build.mjs` without arguments to rebuild `dist/` from the vendored copy. Then run `make test`
and the skill's `scripts/audit-glass.mjs` against the running selector.
