# Google Liquid Glass — Prebundled Offline Assets

This directory ships prebundled, offline-ready Vanilla assets for **Google Liquid Glass**,
inlined at serve time by `plugins/entropy-swarm/mcp/server.py` into
`ui://entropy-swarm/model-selector.html` so the MCP App works with strict offline CSP
(`default-src 'none'`, zero external requests, zero runtime build step).

## Upstream Attribution

- **Source repository:** `https://github.com/KiarashAhmadi/kas-design`
- **Author:** Kiarash Ahmadi (`KiarashAhmadi`)
- **Upstream path:** `skills/google-liquid-glass/resources/`
- **Pinned commit:** `b22bda9`
- **Bundling method:** Trimmed verbatim unmodified upstream ES modules (used helpers from `core/index.js` + `GlassButton` and `GlassTabs` from `components/actions.js`, tree-shaken by `esbuild`) and stylesheets (`tokens.css` + `components/actions.css`) bundled via `esbuild` into an IIFE (`window.GoogleLiquidGlass`) and a single CSS file.

## Files

- `google-liquid-glass.bundle.css` — Bundled verbatim M3 tonal tokens + actions component styles (`tokens.css` + `actions.css`).
- `google-liquid-glass.bundle.js` — Tree-shaken verbatim optical engine (Tier 1 WebGL2 -> Tier 2 SVG SDF -> Tier 3 CSS -> Solid), fluid spring physics, OKLCH Dynamic Color, a11y core, and `GlassButton` / `GlassTabs` on `window.GoogleLiquidGlass`.
- `build.mjs` — Reproducible local build script to regenerate both bundles from an upstream `kas-design` checkout.

## Rebuilding Locally

```bash
node plugins/entropy-swarm/mcp/vendor/google-liquid-glass/build.mjs \
  --source /path/to/kas-design/skills/google-liquid-glass/resources
```
