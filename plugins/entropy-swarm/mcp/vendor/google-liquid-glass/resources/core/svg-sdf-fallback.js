/**
 * Google Liquid Glass — Tier 2 Dynamic SDF SVG & Tier 3 Calibrated CSS Fallback
 *
 * Automatic cross-browser degradation:
 *   Tier 1: WebGL2 shared SDF lens shader (full Snell refraction, dispersion, smin morphing)
 *   Tier 2: Dynamic per-element SDF SVG displacement map (Chromium backdrop-filter: url(#...))
 *   Tier 3: Calibrated CSS backdrop-filter: blur() saturate() + layered specular rims
 *   Solid:  prefers-reduced-transparency solid Material 3 tonal surface fallback
 *
 * Explicitly guards Safari and Firefox so `url(#...)` never breaks `backdrop-filter: blur()`.
 */

import { prefersReducedTransparency, uid } from './a11y.js';

const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

const VALID_REQUESTED_TIERS = new Set(['auto', 'webgl2', 'svg', 'css']);

let cachedWebGL2Support = null;
let cachedBackdropUrlSupport = null;
let requestedTier = 'auto';
let activeTier = null;
const tierListeners = new Set();

export function setCachedWebGL2Support(supported) {
  cachedWebGL2Support = Boolean(supported);
}

/**
 * Returns the cached WebGL2 support result without triggering a probe context (`null` if unknown).
 * @returns {boolean | null}
 */
export function getCachedWebGL2Support() {
  return cachedWebGL2Support;
}

/**
 * Detects whether the current browser supports WebGL2 without leaking a persistent context.
 * @returns {boolean}
 */
export function supportsWebGL2() {
  if (!isBrowser) return false;
  if (cachedWebGL2Support !== null) return cachedWebGL2Support;
  try {
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const gl = probe.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
    });
    cachedWebGL2Support = Boolean(gl);
    if (gl) {
      const loseExt = gl.getExtension('WEBGL_lose_context');
      loseExt?.loseContext();
    }
  } catch {
    cachedWebGL2Support = false;
  }
  return cachedWebGL2Support;
}

/**
 * Detects whether the current browser safely supports `backdrop-filter: url(#svg-filter)`
 * alongside `blur()` and `saturate()`. Only Chromium Blink supports this cleanly;
 * Safari (WebKit) and Firefox (Gecko) drop the entire `backdrop-filter` rule if `url()` is present.
 * @returns {boolean}
 */
export function supportsBackdropUrlFilter() {
  if (!isBrowser) return false;
  if (cachedBackdropUrlSupport !== null) return cachedBackdropUrlSupport;

  const cssSupports =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('backdrop-filter', 'blur(2px)');

  if (!cssSupports) {
    cachedBackdropUrlSupport = false;
    return false;
  }

  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod|CriOS|EdgiOS|OPiOS|FxiOS/i.test(ua);
  const isFirefox = /Firefox|FxiOS/i.test(ua);
  const isChromium =
    !isIOS &&
    /Chrome|Chromium|Edg\/|OPR\/|Android/i.test(ua) &&
    !/Edge\//i.test(ua);
  const isSafariOnly = /Safari/i.test(ua) && !isChromium;

  cachedBackdropUrlSupport = isChromium && !isFirefox && !isSafariOnly && !isIOS;
  return cachedBackdropUrlSupport;
}

/**
 * Automatically detects the highest safe optical rendering tier for this environment.
 * @returns {'webgl2' | 'svg' | 'css' | 'solid'}
 */
export function detectOpticalTier() {
  if (prefersReducedTransparency()) return 'solid';
  if (supportsWebGL2()) return 'webgl2';
  if (supportsBackdropUrlFilter()) return 'svg';
  return 'css';
}

function resolveTier(requested) {
  if (prefersReducedTransparency()) return 'solid';
  if (requested === 'auto') return detectOpticalTier();
  if (requested === 'webgl2') return supportsWebGL2() ? 'webgl2' : detectOpticalTier();
  if (requested === 'svg') return supportsBackdropUrlFilter() ? 'svg' : 'css';
  return 'css';
}

function syncRootTierAttribute(tier) {
  if (!isBrowser || !document.documentElement) return;
  document.documentElement.setAttribute('data-glg-tier', tier);
}

/**
 * Returns the currently active optical tier.
 * @returns {'webgl2' | 'svg' | 'css' | 'solid'}
 */
export function getOpticalTier() {
  if (activeTier === null) {
    activeTier = resolveTier(requestedTier);
    syncRootTierAttribute(activeTier);
  }
  return activeTier;
}

/**
 * Returns the requested tier preference (`'auto' | 'webgl2' | 'svg' | 'css'`).
 */
export function getRequestedOpticalTier() {
  return requestedTier;
}

/**
 * Sets or overrides the optical rendering tier (`'auto' | 'webgl2' | 'svg' | 'css'`).
 * Still respects `prefers-reduced-transparency` and browser capabilities safely.
 *
 * @param {'auto' | 'webgl2' | 'svg' | 'css'} mode
 * @returns {'webgl2' | 'svg' | 'css' | 'solid'} resolved active tier
 */
export function setOpticalTier(mode = 'auto') {
  const normalized = VALID_REQUESTED_TIERS.has(mode) ? mode : 'auto';
  requestedTier = normalized;
  const next = resolveTier(normalized);
  const changed = next !== activeTier;
  activeTier = next;
  syncRootTierAttribute(activeTier);

  if (changed) {
    for (const cb of tierListeners) {
      try {
        cb(activeTier, requestedTier);
      } catch {
        // Isolate subscriber errors
      }
    }
    if (isBrowser) {
      try {
        window.dispatchEvent(
          new CustomEvent('glg:tierchange', {
            detail: { tier: activeTier, requestedTier },
          })
        );
      } catch {
        // Ignore in minimal environments
      }
    }
  }

  return activeTier;
}

/**
 * Subscribes to optical tier changes.
 * @param {(tier: string, requested: string) => void} cb
 * @returns {() => void}
 */
export function onOpticalTierChange(cb) {
  if (typeof cb === 'function') tierListeners.add(cb);
  return () => tierListeners.delete(cb);
}

// ── Tier 2 Dynamic Per-Element SDF Displacement PNG Generator ────────────────

function sdRoundedBox2D(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

const BAKED_SDF_CACHE = new Map();
const MAX_BAKED_SDF_CACHE = 32;

/**
 * Bakes an exact width × height × border-radius RGBA SDF bevel displacement PNG.
 * Interior pixels stay strictly neutral `#808080` so UI text remains razor-sharp.
 * Results are memoized by quantized dimensions to avoid repeated `toDataURL` encodes.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} radius
 * @param {{ mode?: 'convex' | 'radial' | 'lip', bevelWidth?: number, scale?: number }} [opts]
 * @returns {{ dataUrl: string, width: number, height: number, scale: number } | null}
 */
export function bakeSdfDisplacementPng(width, height, radius, opts = {}) {
  if (!isBrowser) return null;

  const quantize = (v) => Math.max(8, Math.min(256, Math.round(v / 2) * 2));
  const w = quantize(width);
  const h = quantize(height);
  const scaleFactor = Math.min(w / Math.max(1, width), h / Math.max(1, height));
  const r = Math.max(0, Math.min(Math.min(w, h) * 0.5, Math.round(radius * scaleFactor)));
  const mode = opts.mode || 'convex';
  const bevel = Math.max(4, Math.min(Math.min(w, h) * 0.45, Math.round((opts.bevelWidth ?? 16) * scaleFactor)));
  const displacementScale = opts.scale ?? (mode === 'radial' ? 12 : mode === 'lip' ? 18 : 16);

  const cacheKey = `${w}x${h}r${r}:${mode}:${bevel}:${displacementScale}`;
  const cached = BAKED_SDF_CACHE.get(cacheKey);
  if (cached) {
    // Refresh LRU order
    BAKED_SDF_CACHE.delete(cacheKey);
    BAKED_SDF_CACHE.set(cacheKey, cached);
    return cached;
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const image = ctx.createImageData(w, h);
  const data = image.data;
  const bx = w * 0.5;
  const by = h * 0.5;
  const eps = 0.75;

  for (let y = 0; y < h; y += 1) {
    const py = y + 0.5 - by;
    for (let x = 0; x < w; x += 1) {
      const px = x + 0.5 - bx;
      const d = sdRoundedBox2D(px, py, bx, by, r);
      const idx = (y * w + x) * 4;

      if (d >= 0 || -d >= bevel) {
        // Strict neutral #808080 outside and inside flat center -> crisp legible text!
        data[idx] = 128;
        data[idx + 1] = 128;
        data[idx + 2] = 128;
        data[idx + 3] = 255;
        continue;
      }

      const depth = -d;
      const t = depth / bevel; // 0 at edge -> 1 at flat interior
      const gx = sdRoundedBox2D(px + eps, py, bx, by, r) - sdRoundedBox2D(px - eps, py, bx, by, r);
      const gy = sdRoundedBox2D(px, py + eps, bx, by, r) - sdRoundedBox2D(px, py - eps, bx, by, r);
      const glen = Math.hypot(gx, gy) || 1;
      const nx = gx / glen;
      const ny = gy / glen;

      let profile = 0;
      if (mode === 'radial') {
        profile = Math.pow(1 - t, 2.2);
      } else if (mode === 'lip') {
        // Subtle inward-then-outward lip meniscus
        profile = Math.sin(t * Math.PI) * (1 - t * 0.55);
      } else {
        // Convex dome fillet: smooth zero-slope entry at center, crisp lens curve at rim
        const z = Math.sqrt(Math.max(0.04, 1 - (1 - t) * (1 - t)));
        profile = Math.min(1, ((1 - t) / z) * 0.42);
      }

      data[idx] = Math.max(0, Math.min(255, Math.round(128 + nx * profile * 127)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + ny * profile * 127)));
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(image, 0, 0);
  const result = {
    dataUrl: canvas.toDataURL('image/png'),
    width: w,
    height: h,
    scale: displacementScale,
  };
  canvas.width = 0;
  canvas.height = 0;
  if (BAKED_SDF_CACHE.size >= MAX_BAKED_SDF_CACHE) {
    const oldest = BAKED_SDF_CACHE.keys().next().value;
    if (oldest !== undefined) BAKED_SDF_CACHE.delete(oldest);
  }
  BAKED_SDF_CACHE.set(cacheKey, result);
  return result;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function ensureSharedSvgDefs() {
  let svg = document.getElementById('glg-dynamic-sdf-svg');
  if (!svg) {
    svg = document.createElementNS(SVG_NS, 'svg');
    svg.id = 'glg-dynamic-sdf-svg';
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    Object.assign(svg.style, {
      position: 'fixed',
      width: '0',
      height: '0',
      overflow: 'hidden',
      pointerEvents: 'none',
    });
    const defs = document.createElementNS(SVG_NS, 'defs');
    svg.appendChild(defs);
    document.body.appendChild(svg);
  }
  return svg.querySelector('defs') || svg;
}

/**
 * Applies a Tier 2 Dynamic per-element SDF SVG displacement filter (Chromium)
 * or gracefully degrades to Tier 3 calibrated CSS `blur() saturate()` (Safari/Firefox)
 * or solid fallback (`prefers-reduced-transparency`).
 *
 * @param {HTMLElement} el
 * @param {{
 *   mode?: 'convex' | 'radial' | 'lip',
 *   blur?: number,
 *   saturate?: number,
 *   scale?: number,
 *   bevelWidth?: number,
 * }} [opts]
 * @returns {() => void} cleanup function
 */
export function applySvgSdfFilter(el, opts = {}) {
  if (!isBrowser || !el) return () => {};

  const blurPx = opts.blur ?? 12;
  const saturatePct = opts.saturate ?? 165;
  const mode = opts.mode || el.getAttribute('data-glg-refract') || 'convex';
  const prevBackdrop = el.style.backdropFilter;
  const prevWebkitBackdrop = el.style.webkitBackdropFilter;

  if (prefersReducedTransparency()) {
    el.style.backdropFilter = 'none';
    el.style.webkitBackdropFilter = 'none';
    return () => {
      el.style.backdropFilter = prevBackdrop;
      el.style.webkitBackdropFilter = prevWebkitBackdrop;
    };
  }

  // Safari / Firefox guard: NEVER prepend `url(#...)` or the browser drops blur() + saturate()!
  if (!supportsBackdropUrlFilter()) {
    const cssFilter = `blur(${blurPx}px) saturate(${saturatePct}%)`;
    el.style.backdropFilter = cssFilter;
    el.style.webkitBackdropFilter = cssFilter;
    return () => {
      el.style.backdropFilter = prevBackdrop;
      el.style.webkitBackdropFilter = prevWebkitBackdrop;
    };
  }

  const filterId = uid('glg-sdf-filter');
  const defs = ensureSharedSvgDefs();
  const filterEl = document.createElementNS(SVG_NS, 'filter');
  filterEl.id = filterId;
  filterEl.setAttribute('x', '0%');
  filterEl.setAttribute('y', '0%');
  filterEl.setAttribute('width', '100%');
  filterEl.setAttribute('height', '100%');
  filterEl.setAttribute('color-interpolation-filters', 'sRGB');

  const feImage = document.createElementNS(SVG_NS, 'feImage');
  feImage.setAttribute('x', '0');
  feImage.setAttribute('y', '0');
  feImage.setAttribute('width', '100%');
  feImage.setAttribute('height', '100%');
  feImage.setAttribute('preserveAspectRatio', 'none');
  feImage.setAttribute('result', 'bevelMap');

  const feDisp = document.createElementNS(SVG_NS, 'feDisplacementMap');
  feDisp.setAttribute('in', 'SourceGraphic');
  feDisp.setAttribute('in2', 'bevelMap');
  feDisp.setAttribute('xChannelSelector', 'R');
  feDisp.setAttribute('yChannelSelector', 'G');
  feDisp.setAttribute('result', 'refracted');

  const feComp = document.createElementNS(SVG_NS, 'feComposite');
  feComp.setAttribute('in', 'refracted');
  feComp.setAttribute('in2', 'SourceAlpha');
  feComp.setAttribute('operator', 'in');

  filterEl.appendChild(feImage);
  filterEl.appendChild(feDisp);
  filterEl.appendChild(feComp);
  defs.appendChild(filterEl);

  let lastW = 0;
  let lastH = 0;
  let lastR = -1;
  let timer = null;

  const bakeAndApply = () => {
    if (el.dataset?.glgAnimating === 'true') return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const cs = window.getComputedStyle(el);
    const parsedRadius = parseFloat(cs.borderTopLeftRadius) || 0;
    const clampedR = Math.min(Math.min(rect.width, rect.height) * 0.5, parsedRadius);

    if (
      Math.abs(rect.width - lastW) < 2 &&
      Math.abs(rect.height - lastH) < 2 &&
      Math.abs(clampedR - lastR) < 1
    ) {
      return;
    }

    lastW = rect.width;
    lastH = rect.height;
    lastR = clampedR;

    const baked = bakeSdfDisplacementPng(rect.width, rect.height, clampedR, {
      mode,
      bevelWidth: opts.bevelWidth,
      scale: opts.scale,
    });
    if (!baked) return;

    feImage.setAttribute('href', baked.dataUrl);
    feDisp.setAttribute('scale', String(baked.scale));

    const combined = `url(#${filterId}) blur(${blurPx}px) saturate(${saturatePct}%)`;
    el.style.backdropFilter = combined;
    el.style.webkitBackdropFilter = combined;
  };

  bakeAndApply();

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => {
      if (el.dataset?.glgAnimating === 'true') return;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(bakeAndApply, 120);
    });
    ro.observe(el);
  }

  return () => {
    if (timer) window.clearTimeout(timer);
    ro?.disconnect();
    filterEl.remove();
    el.style.backdropFilter = prevBackdrop;
    el.style.webkitBackdropFilter = prevWebkitBackdrop;
  };
}
