# Google Liquid Glass — Prebundled Offline Assets

This directory ships prebundled, offline-ready Vanilla assets for **Google Liquid Glass**,
inlined at serve time by `plugins/entropy-swarm/mcp/server.py` into
`ui://entropy-swarm/model-selector.html` so the MCP App works with strict offline CSP
(`default-src 'none'`, zero external requests, zero runtime build step).

## Upstream Attribution

- **Source repository:** `https://github.com/KiarashAhmadi/kas-design`
- **Author:** Kiarash Ahmadi (`KiarashAhmadi`)
- **Upstream path:** `skills/google-liquid-glass/resources/`
- **Pinned commit:** `5c3565d`
- **Bundling method:** Verbatim unmodified upstream ES modules (`core/index.js` + `components/index.js`)
  and stylesheets (`components/components.css` -> `tokens.css`, `actions.css`, `inputs.css`, `overlays.css`)
  bundled via `esbuild` into an IIFE (`window.GoogleLiquidGlass`) and a single CSS file.

## Files

- `google-liquid-glass.bundle.css` — Bundled verbatim M3 tonal tokens + 22-verb component styles.
- `google-liquid-glass.bundle.js` — Bundled verbatim optical engine (Tier 1 WebGL2 -> Tier 2 SVG SDF -> Tier 3 CSS -> Solid), fluid spring physics, OKLCH Dynamic Color, a11y core, and 22-verb Vanilla components on `window.GoogleLiquidGlass`.
- `build.mjs` — Reproducible local build script to regenerate both bundles from an upstream `kas-design` checkout.

## Rebuilding Locally

```bash
node plugins/entropy-swarm/mcp/vendor/google-liquid-glass/build.mjs \
  --source /path/to/kas-design/skills/google-liquid-glass/resources
```
