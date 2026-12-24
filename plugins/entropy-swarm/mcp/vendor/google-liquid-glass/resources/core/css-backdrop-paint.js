/**
 * Google Liquid Glass — CSS Backdrop Painter
 *
 * Paints CSS boxes into a 2D canvas the way the browser paints them, so glass refracts the page
 * the user actually sees instead of an approximation of it:
 *  - every color syntax the browser supports (hex, rgb, hsl, oklch, lab, color-mix, …)
 *  - linear / radial / conic gradients, repeating or not, with px, % and calc() stops, hard stops,
 *    color hints, premultiplied transparency, and oklab interpolation (Tailwind v4's default)
 *  - background-size / position / repeat / origin / clip / attachment, multiple layers
 *  - elliptical and percentage radii, borders, clip-path shapes, and gradient masks
 *
 * Zero dependencies and fully synchronous: callers supply already-decoded images.
 */

const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

// ── Color ────────────────────────────────────────────────────────────────────

const COLOR_CACHE = new Map();
const COLOR_CACHE_LIMIT = 512;
const PROBE_SENTINEL = '#010203';
let colorProbe = null;

function parseLegacyColor(raw) {
  const rgb = raw.match(
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i
  );
  if (rgb) {
    const a = rgb[4] === undefined ? 1 : rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
    return [parseFloat(rgb[1]), parseFloat(rgb[2]), parseFloat(rgb[3]), Number.isFinite(a) ? a : 1];
  }
  const hex = raw.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (!hex) return null;
  const h = hex[1].length <= 4 ? hex[1].replace(/./g, '$&$&') : hex[1];
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
    h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
  ];
}

/**
 * Resolves any CSS color the browser understands to sRGB `[r, g, b, a]` (0–255, alpha 0–1).
 * Returns `null` when the value is not a color.
 * @param {string} raw
 * @returns {[number, number, number, number] | null}
 */
export function resolveCssColor(raw) {
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key || key === 'none') return null;
  if (key === 'transparent') return [0, 0, 0, 0];
  const cached = COLOR_CACHE.get(key);
  if (cached !== undefined) return cached;

  let out = parseLegacyColor(key);
  if (!out && isBrowser) {
    if (!colorProbe) {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      colorProbe = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (colorProbe) {
      // Canvas parses every color syntax the browser supports; reading the pixel back gives sRGB.
      colorProbe.fillStyle = PROBE_SENTINEL;
      colorProbe.fillStyle = key;
      if (colorProbe.fillStyle !== PROBE_SENTINEL) {
        colorProbe.clearRect(0, 0, 1, 1);
        colorProbe.fillRect(0, 0, 1, 1);
        const d = colorProbe.getImageData(0, 0, 1, 1).data;
        out = [d[0], d[1], d[2], d[3] / 255];
      }
    }
  }
  if (COLOR_CACHE.size >= COLOR_CACHE_LIMIT) COLOR_CACHE.clear();
  COLOR_CACHE.set(key, out);
  return out;
}

const toLinear = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};

const toGamma = (v) => {
  const c = Math.max(0, Math.min(1, v));
  return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
};

function rgbToOklab([r, g, b]) {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    toGamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toGamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toGamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** Interpolates two colors with premultiplied alpha, in sRGB or Oklab. */
function mixColors(a, b, t, space) {
  const alpha = a[3] + (b[3] - a[3]) * t;
  if (alpha <= 0) return [b[0], b[1], b[2], 0];
  const oklab = space !== 'srgb';
  const from = oklab ? rgbToOklab(a) : a;
  const to = oklab ? rgbToOklab(b) : b;
  const mixed = [0, 1, 2].map((i) => (from[i] * a[3] * (1 - t) + to[i] * b[3] * t) / alpha);
  const rgb = oklab ? oklabToRgb(mixed) : mixed;
  return [rgb[0], rgb[1], rgb[2], alpha];
}

const toCanvasColor = (c) =>
  `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${Number(c[3].toFixed(4))})`;

// ── Value Parsing ────────────────────────────────────────────────────────────

/** Splits on a separator (`,` or whitespace) that is not inside parentheses or quotes. */
export function splitTopLevel(str, separator = ',') {
  const parts = [];
  const isSpace = separator === ' ';
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      if (ch === quote && str[i - 1] !== '\\') quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (isSpace ? /\s/.test(ch) : ch === separator)) {
      if (i > start) parts.push(str.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = str.slice(start).trim();
  if (tail) parts.push(tail);
  return parts.filter(Boolean);
}

/** Resolves a computed `<length-percentage>` (px, %, or a calc() sum) against `base`. */
function resolveLength(token, base) {
  if (token === undefined || token === null) return null;
  const t = String(token).trim();
  const simple = t.match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(px|%)?$/i);
  if (simple) {
    const v = parseFloat(simple[1]);
    if (simple[2] === '%') return (v / 100) * base;
    return simple[2] === 'px' || v === 0 ? v : null;
  }
  if (!/^calc\(/i.test(t)) return null;
  const inner = t.slice(5, -1);
  if (/[*/]|[a-z]+\(/i.test(inner)) return null;
  let sum = 0;
  let found = false;
  for (const m of inner.matchAll(/([-+]?)\s*(\d+\.?\d*|\.\d+)(px|%)/gi)) {
    const v = parseFloat(m[2]) * (m[1] === '-' ? -1 : 1);
    sum += m[3] === '%' ? (v / 100) * base : v;
    found = true;
  }
  return found ? sum : null;
}

function resolveAngleDeg(token) {
  const m = String(token || '')
    .trim()
    .match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(deg|grad|rad|turn)?$/i);
  if (!m) return null;
  const v = parseFloat(m[1]);
  const unit = (m[2] || '').toLowerCase();
  if (unit === 'turn') return v * 360;
  if (unit === 'rad') return (v * 180) / Math.PI;
  if (unit === 'grad') return v * 0.9;
  return unit === 'deg' || v === 0 ? v : null;
}

/** Resolves a CSS `<position>` to `[x, y]`, where percentages refer to the free space. */
function resolvePosition(value, freeW, freeH) {
  const tokens = splitTopLevel(String(value || ''), ' ');
  let x = null;
  let y = null;
  for (let i = 0; i < tokens.length; i += 1) {
    const k = tokens[i].toLowerCase();
    const horizontal = k === 'left' || k === 'right';
    if (horizontal || k === 'top' || k === 'bottom') {
      const free = horizontal ? freeW : freeH;
      let offset = 0;
      if (tokens.length > 2) {
        const next = resolveLength(tokens[i + 1], free);
        if (next !== null) {
          offset = next;
          i += 1;
        }
      }
      const v = k === 'right' || k === 'bottom' ? free - offset : offset;
      if (horizontal) x = v;
      else y = v;
    } else if (k === 'center') {
      const next = (tokens[i + 1] || '').toLowerCase();
      if (x === null && next !== 'left' && next !== 'right') x = freeW * 0.5;
      else y = freeH * 0.5;
    } else if (x === null) x = resolveLength(k, freeW);
    else y = resolveLength(k, freeH);
  }
  return [x ?? freeW * 0.5, y ?? freeH * 0.5];
}

// ── Gradients ────────────────────────────────────────────────────────────────

const SEGMENT_SAMPLES = 12;
const MAX_REPEATED_STOPS = 4000;

function parseStops(args, toFraction, space, currentColor) {
  const stops = [];
  let modern = false;
  for (const arg of args) {
    const parts = splitTopLevel(arg, ' ');
    const positions = [];
    while (parts.length) {
      const f = toFraction(parts[parts.length - 1]);
      if (f === null) break;
      positions.unshift(f);
      parts.pop();
    }
    const color = parts.join(' ');
    if (!color) {
      if (positions.length) stops.push({ hint: true, t: positions[0] });
      continue;
    }
    const rgba = resolveCssColor(/^currentcolor$/i.test(color) ? currentColor : color);
    if (!rgba) return null;
    if (/^(oklch|oklab|lch|lab|color)\(/i.test(color)) modern = true;
    stops.push({ rgba, t: positions.length ? positions[0] : null });
    if (positions.length > 1) stops.push({ rgba, t: positions[1] });
  }
  const colored = stops.filter((s) => !s.hint);
  if (!colored.length) return null;

  // CSS color-stop fix-up: default ends, monotonic positions, evenly spaced gaps
  if (stops[0].t === null) stops[0].t = 0;
  if (stops[stops.length - 1].t === null) stops[stops.length - 1].t = 1;
  let max = -Infinity;
  for (const s of stops) {
    if (s.t === null) continue;
    s.t = Math.max(s.t, max);
    max = s.t;
  }
  for (let i = 1; i < stops.length; i += 1) {
    if (stops[i].t !== null) continue;
    let end = i;
    while (stops[end].t === null) end += 1;
    const from = stops[i - 1].t;
    const step = (stops[end].t - from) / (end - i + 1);
    for (let k = i; k < end; k += 1) stops[k].t = from + step * (k - i + 1);
  }
  return expandStops(stops, space || (modern ? 'oklab' : 'srgb'));
}

/** Rewrites stops so canvas (straight-alpha sRGB) interpolation matches CSS interpolation. */
function expandStops(stops, space) {
  const out = [];
  let prev = null;
  let hint = null;
  for (const s of stops) {
    if (s.hint) {
      hint = s.t;
      continue;
    }
    if (prev && s.t > prev.t) {
      const a = prev.rgba;
      const b = s.rgba;
      const span = s.t - prev.t;
      const sameAlpha = a[3] === b[3] || a[3] === 0 || b[3] === 0;
      if (space === 'srgb' && hint === null && sameAlpha) {
        // Fading to transparent keeps the opaque neighbor's hue (premultiplied behavior)
        if (a[3] === 0) out.push({ t: prev.t, rgba: [b[0], b[1], b[2], 0] });
        if (b[3] === 0) out.push({ t: s.t, rgba: [a[0], a[1], a[2], 0] });
      } else {
        const mid = hint === null ? 0.5 : Math.max(0.001, Math.min(0.999, (hint - prev.t) / span));
        const exponent = Math.log(0.5) / Math.log(mid);
        for (let i = 0; i <= SEGMENT_SAMPLES; i += 1) {
          const u = i / SEGMENT_SAMPLES;
          out.push({ t: prev.t + span * u, rgba: mixColors(a, b, Math.pow(u, exponent), space) });
        }
      }
    }
    out.push({ t: s.t, rgba: s.rgba });
    prev = s;
    hint = null;
  }
  return out;
}

function repeatStops(stops, lo, hi) {
  const first = stops[0].t;
  const period = stops[stops.length - 1].t - first;
  const from = Math.floor((lo - first) / period);
  const to = Math.ceil((hi - first) / period);
  if (!(period > 1e-6) || (to - from + 1) * stops.length > MAX_REPEATED_STOPS) {
    // Bands thinner than a pixel read as their average color
    const avg = [0, 1, 2, 3].map((i) => stops.reduce((n, s) => n + s.rgba[i], 0) / stops.length);
    return [{ t: lo, rgba: avg }, { t: hi, rgba: avg }];
  }
  const out = [];
  for (let k = from; k <= to; k += 1) {
    for (const s of stops) out.push({ t: s.t + k * period, rgba: s.rgba });
  }
  return out;
}

/** Restricts stops to `[0, limit]` and writes them to a canvas gradient. */
function applyStops(gradient, stops, limit = 1) {
  const at = (t) => {
    let left = stops[0];
    let right = stops[stops.length - 1];
    if (t <= left.t) return left.rgba;
    if (t >= right.t) return right.rgba;
    for (let i = 1; i < stops.length; i += 1) {
      if (stops[i].t >= t) {
        left = stops[i - 1];
        right = stops[i];
        break;
      }
    }
    return right.t > left.t ? mixColors(left.rgba, right.rgba, (t - left.t) / (right.t - left.t), 'srgb') : right.rgba;
  };
  gradient.addColorStop(0, toCanvasColor(at(0)));
  for (const s of stops) {
    if (s.t >= 0 && s.t <= limit) gradient.addColorStop(s.t / limit, toCanvasColor(s.rgba));
  }
  gradient.addColorStop(1, toCanvasColor(at(limit)));
}

/**
 * Compiles a computed CSS gradient for a `w × h` box.
 * @returns {((ctx: CanvasRenderingContext2D, x: number, y: number) => void) | null}
 */
function compileGradient(layer, w, h, currentColor) {
  const m = layer.match(/^(repeating-)?(linear|radial|conic)-gradient\(([\s\S]*)\)$/i);
  if (!m) return null;
  const repeating = Boolean(m[1]);
  const kind = m[2].toLowerCase();
  const args = splitTopLevel(m[3], ',');
  if (!args.length) return null;

  const hasPrelude = {
    linear: /^(to\s|in\s|[-+.\d])/i,
    radial: /^(circle|ellipse|closest-|farthest-|at\s|in\s|calc|[-+.\d])/i,
    conic: /^(from\s|at\s|in\s)/i,
  }[kind].test(args[0]);
  let prelude = hasPrelude ? args.shift() : '';
  let space = '';
  prelude = prelude
    .replace(/\bin\s+([a-z0-9-]+)(?:\s+(?:shorter|longer|increasing|decreasing)\s+hue)?/i, (_, s) => {
      space = /^srgb$/i.test(s) ? 'srgb' : 'oklab';
      return '';
    })
    .trim();

  if (kind === 'linear') {
    let dx = 0;
    let dy = 1;
    const side = prelude.match(/^to\s+(.+)$/i);
    if (side) {
      const words = side[1].toLowerCase().split(/\s+/);
      const sx = words.includes('right') ? 1 : words.includes('left') ? -1 : 0;
      const sy = words.includes('bottom') ? 1 : words.includes('top') ? -1 : 0;
      // Corner keywords aim so the 50% line passes through the two neighboring corners
      dx = sx && sy ? sx * h : sx;
      dy = sx && sy ? sy * w : sy;
      const n = Math.hypot(dx, dy) || 1;
      dx /= n;
      dy /= n;
    } else if (prelude) {
      const deg = resolveAngleDeg(prelude);
      if (deg === null) return null;
      dx = Math.sin((deg * Math.PI) / 180);
      dy = -Math.cos((deg * Math.PI) / 180);
    }
    const length = Math.max(0.01, Math.abs(w * dx) + Math.abs(h * dy));
    let stops = parseStops(
      args,
      (tok) => {
        const px = resolveLength(tok, length);
        return px === null ? null : px / length;
      },
      space,
      currentColor
    );
    if (!stops) return null;
    if (repeating) stops = repeatStops(stops, 0, 1);
    return (ctx, x, y) => {
      const cx = x + w * 0.5;
      const cy = y + h * 0.5;
      const half = length * 0.5;
      const g = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
      applyStops(g, stops);
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
    };
  }

  const atIndex = prelude.search(/\bat\s/i);
  const [cx, cy] = atIndex >= 0 ? resolvePosition(prelude.slice(atIndex + 3), w, h) : [w * 0.5, h * 0.5];
  const head = (atIndex >= 0 ? prelude.slice(0, atIndex) : prelude).trim();

  if (kind === 'conic') {
    const from = head ? resolveAngleDeg(head.replace(/^from\s+/i, '')) : 0;
    if (from === null) return null;
    let stops = parseStops(
      args,
      (tok) => {
        if (/%$/.test(tok)) return parseFloat(tok) / 100;
        const deg = resolveAngleDeg(tok);
        return deg === null ? null : deg / 360;
      },
      space,
      currentColor
    );
    if (!stops) return null;
    if (repeating) stops = repeatStops(stops, 0, 1);
    return (ctx, x, y) => {
      if (typeof ctx.createConicGradient !== 'function') return;
      const g = ctx.createConicGradient(((from - 90) * Math.PI) / 180, x + cx, y + cy);
      applyStops(g, stops);
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
    };
  }

  // Radial: resolve the ending shape
  const words = splitTopLevel(head, ' ').map((t) => t.toLowerCase());
  const extent = words.find((t) => /^(closest|farthest)-/.test(t)) || 'farthest-corner';
  const near = extent.startsWith('closest');
  const pick = near ? Math.min : Math.max;
  const sizes = words.filter((t) => !/^(circle|ellipse|closest-|farthest-)/.test(t));
  const isCircle = words.includes('circle') || sizes.length === 1;
  const sideX = pick(Math.abs(cx), Math.abs(w - cx));
  const sideY = pick(Math.abs(cy), Math.abs(h - cy));
  let rx;
  let ry;
  if (sizes.length) {
    rx = resolveLength(sizes[0], w);
    ry = sizes.length > 1 ? resolveLength(sizes[1], h) : rx;
  } else if (isCircle) {
    rx = extent.endsWith('side') ? pick(sideX, sideY) : Math.hypot(sideX, sideY);
    ry = rx;
  } else {
    const k = extent.endsWith('side') ? 1 : Math.SQRT2;
    rx = sideX * k;
    ry = sideY * k;
  }
  if (rx === null || ry === null) return null;
  rx = Math.max(0.01, rx);
  ry = Math.max(0.01, ry);

  let stops = parseStops(
    args,
    (tok) => {
      const px = resolveLength(tok, rx);
      return px === null ? null : px / rx;
    },
    space,
    currentColor
  );
  if (!stops) return null;
  let limit = Math.max(1, stops[stops.length - 1].t);
  if (repeating) {
    const farX = Math.max(Math.abs(cx), Math.abs(w - cx)) / rx;
    const farY = Math.max(Math.abs(cy), Math.abs(h - cy)) / ry;
    limit = Math.max(1, Math.hypot(farX, farY));
    stops = repeatStops(stops, 0, limit);
  }
  return (ctx, x, y) => {
    ctx.save();
    ctx.translate(x + cx, y + cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx * limit);
    applyStops(g, stops, limit);
    ctx.fillStyle = g;
    ctx.fillRect(-cx, (-cy * rx) / ry, w, (h * rx) / ry);
    ctx.restore();
  };
}

// ── Box Geometry ─────────────────────────────────────────────────────────────

const num = (v) => parseFloat(v) || 0;

/** Resolves the four corner radii (px or %, elliptical) for a `w × h` box. */
export function resolveRadii(cs, w, h) {
  return [
    cs.borderTopLeftRadius,
    cs.borderTopRightRadius,
    cs.borderBottomRightRadius,
    cs.borderBottomLeftRadius,
  ].map((value) => {
    const [rx, ry] = splitTopLevel(value || '0', ' ');
    return {
      x: Math.max(0, resolveLength(rx, w) ?? 0),
      y: Math.max(0, resolveLength(ry ?? rx, h) ?? 0),
    };
  });
}

/** Traces a rounded rectangle (or a plain one when every radius is 0). */
export function traceBox(ctx, box, radii) {
  ctx.beginPath();
  const rounded = radii && radii.some((r) => r.x > 0.25 && r.y > 0.25);
  if (rounded && typeof ctx.roundRect === 'function') {
    ctx.roundRect(box.x, box.y, box.w, box.h, radii);
  } else if (rounded) {
    const r = Math.min(Math.max(...radii.map((v) => Math.min(v.x, v.y))), box.w * 0.5, box.h * 0.5);
    ctx.moveTo(box.x + r, box.y);
    ctx.arcTo(box.x + box.w, box.y, box.x + box.w, box.y + box.h, r);
    ctx.arcTo(box.x + box.w, box.y + box.h, box.x, box.y + box.h, r);
    ctx.arcTo(box.x, box.y + box.h, box.x, box.y, r);
    ctx.arcTo(box.x, box.y, box.x + box.w, box.y, r);
    ctx.closePath();
  } else {
    ctx.rect(box.x, box.y, box.w, box.h);
  }
  return Boolean(rounded);
}

function insetBox(box, t, r, b, l) {
  return { x: box.x + l, y: box.y + t, w: Math.max(0, box.w - l - r), h: Math.max(0, box.h - t - b) };
}

/** Returns the border, padding, or content box of `box`. */
export function boxFor(kind, cs, box) {
  if (kind === 'border-box' || !kind) return box;
  const padding = insetBox(
    box,
    num(cs.borderTopWidth),
    num(cs.borderRightWidth),
    num(cs.borderBottomWidth),
    num(cs.borderLeftWidth)
  );
  if (kind !== 'content-box') return padding;
  return insetBox(
    padding,
    num(cs.paddingTop),
    num(cs.paddingRight),
    num(cs.paddingBottom),
    num(cs.paddingLeft)
  );
}

// ── Background & Mask Layers ─────────────────────────────────────────────────

const TILE_CACHE = new Map();
const TILE_CACHE_LIMIT = 48;

function resolveTileSize(value, area, natural) {
  const ratio = natural ? natural.w / natural.h : 0;
  if (value === 'cover' || value === 'contain') {
    if (!natural) return [area.w, area.h];
    const k = (value === 'cover' ? Math.max : Math.min)(area.w / natural.w, area.h / natural.h);
    return [natural.w * k, natural.h * k];
  }
  const [wTok = 'auto', hTok = 'auto'] = splitTopLevel(value || 'auto', ' ');
  let w = wTok === 'auto' ? null : resolveLength(wTok, area.w);
  let h = hTok === 'auto' ? null : resolveLength(hTok, area.h);
  if (w === null && h === null) return natural ? [natural.w, natural.h] : [area.w, area.h];
  if (w === null) w = ratio ? h * ratio : area.w;
  if (h === null) h = ratio ? w / ratio : area.h;
  return [w, h];
}

function paintTiles(ctx, draw, tile, repeatX, repeatY, clip, scale, cacheKey) {
  const coversX = !repeatX || (tile.x <= clip.x + 0.02 && tile.x + tile.w >= clip.x + clip.w - 0.02);
  const coversY = !repeatY || (tile.y <= clip.y + 0.02 && tile.y + tile.h >= clip.y + clip.h - 0.02);
  ctx.save();
  ctx.beginPath();
  ctx.rect(clip.x, clip.y, clip.w, clip.h);
  ctx.clip();
  if (coversX && coversY) {
    draw(ctx, tile.x, tile.y);
    ctx.restore();
    return;
  }

  const pw = Math.max(1, Math.min(2048, Math.round(tile.w * scale)));
  const ph = Math.max(1, Math.min(2048, Math.round(tile.h * scale)));
  const key = cacheKey ? `${cacheKey}|${tile.w}x${tile.h}|${pw}x${ph}` : null;
  let canvas = key ? TILE_CACHE.get(key) : null;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const tctx = canvas.getContext('2d');
    if (!tctx) {
      ctx.restore();
      return;
    }
    tctx.scale(pw / tile.w, ph / tile.h);
    draw(tctx, 0, 0);
    if (key) {
      if (TILE_CACHE.size >= TILE_CACHE_LIMIT) TILE_CACHE.delete(TILE_CACHE.keys().next().value);
      TILE_CACHE.set(key, canvas);
    }
  }
  const pattern = ctx.createPattern(
    canvas,
    repeatX && repeatY ? 'repeat' : repeatX ? 'repeat-x' : 'repeat-y'
  );
  if (pattern) {
    pattern.setTransform?.(new DOMMatrix([tile.w / pw, 0, 0, tile.h / ph, tile.x, tile.y]));
    ctx.fillStyle = pattern;
    ctx.fillRect(clip.x, clip.y, clip.w, clip.h);
  }
  ctx.restore();
}

/**
 * Paints one resolved image layer (gradient or url) of a background or mask.
 * `env.image(url)` returns a decoded, readable image or `null` while it is still loading.
 */
function paintImageLayer(ctx, layer, spec, cs, box, env) {
  if (!layer || layer === 'none') return;
  const clip = env.paintArea || boxFor(spec.clip, cs, box);
  const area = spec.attachment === 'fixed' && env.viewport ? env.viewport : boxFor(spec.origin, cs, box);
  if (clip.w <= 0 || clip.h <= 0 || area.w <= 0 || area.h <= 0) return;

  const url = layer.match(/^(?:-webkit-)?(?:image-set\(\s*)?url\(\s*(["']?)([\s\S]*?)\1\s*\)/i);
  const img = url ? env.image?.(url[2].replace(/\\(["'()\\])/g, '$1')) : null;
  if (url && !img) return;
  const natural = img ? { w: img.naturalWidth || area.w, h: img.naturalHeight || area.h } : null;

  let [w, h] = resolveTileSize(spec.size, area, natural);
  const [repX = 'repeat', repY = repX] = splitTopLevel(spec.repeat || 'repeat', ' ');
  const repeatX = repX !== 'no-repeat' && repX !== 'repeat-y';
  const repeatY = repX === 'repeat-x' ? false : repX === 'repeat-y' ? true : repY !== 'no-repeat';
  if (repX === 'round' && w > 0) w = area.w / Math.max(1, Math.round(area.w / w));
  if (repY === 'round' && h > 0) h = area.h / Math.max(1, Math.round(area.h / h));
  if (!(w > 0.05 && h > 0.05)) return;

  const [px, py] = resolvePosition(spec.position, area.w - w, area.h - h);
  const draw = img
    ? (c, x, y) => c.drawImage(img, x, y, w, h)
    : compileGradient(layer, w, h, cs.color);
  if (!draw) return;
  paintTiles(
    ctx,
    draw,
    { x: area.x + px, y: area.y + py, w, h },
    repeatX,
    repeatY,
    clip,
    env.scale || 1,
    img ? null : `${layer}|${cs.color}`
  );
}

const cycle = (list, i) => list[i % list.length];

/**
 * Paints an element's background color and image layers exactly as CSS stacks them.
 * @param {CanvasRenderingContext2D} ctx
 * @param {CSSStyleDeclaration} cs computed style
 * @param {{ x: number, y: number, w: number, h: number }} box border box in canvas units
 * @param {{ scale?: number, viewport?: object, paintArea?: object, image?: (url: string) => HTMLImageElement | null }} env
 *   `paintArea` overrides the painted region (the page canvas paints far beyond its positioning box).
 */
export function paintBackground(ctx, cs, box, env) {
  const color = resolveCssColor(cs.backgroundColor);
  const hasImages = Boolean(cs.backgroundImage) && cs.backgroundImage !== 'none';
  if (!hasImages && !(color && color[3] > 0.004)) return;

  const layers = hasImages ? splitTopLevel(cs.backgroundImage, ',') : ['none'];
  const clips = splitTopLevel(cs.webkitBackgroundClip || cs.backgroundClip || 'border-box', ',');
  const bottomClip = cycle(clips, layers.length - 1);
  if (color && color[3] > 0.004 && bottomClip !== 'text') {
    const area = env.paintArea || boxFor(bottomClip, cs, box);
    ctx.fillStyle = toCanvasColor(color);
    ctx.fillRect(area.x, area.y, area.w, area.h);
  }
  if (!hasImages) return;

  const sizes = splitTopLevel(cs.backgroundSize || 'auto', ',');
  const positions = splitTopLevel(cs.backgroundPosition || '0% 0%', ',');
  const repeats = splitTopLevel(cs.backgroundRepeat || 'repeat', ',');
  const origins = splitTopLevel(cs.backgroundOrigin || 'padding-box', ',');
  const attachments = splitTopLevel(cs.backgroundAttachment || 'scroll', ',');
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const clip = cycle(clips, i);
    if (clip === 'text') continue; // Painted as glyphs, never as a block
    paintImageLayer(
      ctx,
      layers[i],
      {
        clip,
        size: cycle(sizes, i),
        position: cycle(positions, i),
        repeat: cycle(repeats, i),
        origin: cycle(origins, i),
        attachment: cycle(attachments, i),
      },
      cs,
      box,
      env
    );
  }
}

/** Returns the computed mask-image, or an empty string when the element is not masked. */
export function maskImageOf(cs) {
  const value = cs.maskImage || cs.webkitMaskImage || '';
  return value && value !== 'none' ? value : '';
}

/** Multiplies what is already on `ctx` by the element's mask (`mask-composite` add or intersect). */
export function applyMask(ctx, cs, box, env) {
  const layers = splitTopLevel(maskImageOf(cs), ',');
  const read = (name, fallback) => cs[`mask${name}`] || cs[`webkitMask${name}`] || fallback;
  const sizes = splitTopLevel(read('Size', 'auto'), ',');
  const positions = splitTopLevel(read('Position', '0% 0%'), ',');
  const repeats = splitTopLevel(read('Repeat', 'repeat'), ',');
  const origins = splitTopLevel(read('Origin', 'border-box'), ',');
  const specAt = (i) => ({
    clip: 'border-box',
    size: cycle(sizes, i),
    position: cycle(positions, i),
    repeat: cycle(repeats, i),
    origin: cycle(origins, i),
  });
  const intersect = /intersect|source-in/i.test(read('Composite', '') || cs.webkitMaskComposite || '');

  const groups = intersect ? layers.map((l, i) => [[l, i]]) : [layers.map((l, i) => [l, i])];
  for (const group of groups) {
    const canvas = document.createElement('canvas');
    canvas.width = ctx.canvas.width;
    canvas.height = ctx.canvas.height;
    const mctx = canvas.getContext('2d');
    if (!mctx) return;
    mctx.setTransform(ctx.getTransform());
    for (const [layer, i] of group) paintImageLayer(mctx, layer, specAt(i), cs, box, env);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(canvas, 0, 0);
    ctx.restore();
  }
}

/** Paints solid, dashed, and dotted borders. */
export function paintBorder(ctx, cs, box, radii) {
  const sides = ['Top', 'Right', 'Bottom', 'Left'].map((side) => ({
    width: num(cs[`border${side}Width`]),
    style: cs[`border${side}Style`],
    color: resolveCssColor(cs[`border${side}Color`]),
  }));
  const visible = (s) => s.width > 0.2 && s.style !== 'none' && s.style !== 'hidden' && s.color && s.color[3] > 0.01;
  if (!sides.some(visible)) return;

  const first = sides[0];
  const uniform = sides.every(
    (s) => visible(s) && s.width === first.width && s.style === first.style && String(s.color) === String(first.color)
  );
  if (uniform) {
    const half = first.width * 0.5;
    ctx.save();
    ctx.strokeStyle = toCanvasColor(first.color);
    ctx.lineWidth = first.width;
    if (first.style === 'dashed') ctx.setLineDash([first.width * 3, first.width * 2]);
    if (first.style === 'dotted') ctx.setLineDash([first.width, first.width]);
    traceBox(
      ctx,
      insetBox(box, half, half, half, half),
      radii?.map((r) => ({ x: Math.max(0, r.x - half), y: Math.max(0, r.y - half) }))
    );
    ctx.stroke();
    ctx.restore();
    return;
  }
  const [t, r, b, l] = sides;
  const fill = (side, x, y, w, h) => {
    if (!visible(side)) return;
    ctx.fillStyle = toCanvasColor(side.color);
    ctx.fillRect(x, y, w, h);
  };
  fill(t, box.x, box.y, box.w, t.width);
  fill(b, box.x, box.y + box.h - b.width, box.w, b.width);
  fill(l, box.x, box.y, l.width, box.h);
  fill(r, box.x + box.w - r.width, box.y, r.width, box.h);
}

/**
 * Clips `ctx` to a computed `clip-path` basic shape. Returns false when the shape is unsupported.
 */
export function applyClipPath(ctx, value, box) {
  const m = String(value || '').match(/^(polygon|circle|ellipse|inset|path)\(([\s\S]*?)\)(?:\s+[a-z-]+)?$/i);
  if (!m) return false;
  const kind = m[1].toLowerCase();
  const body = m[2].trim();
  ctx.beginPath();

  if (kind === 'path') {
    const d = body.match(/(["'])([\s\S]*)\1/);
    if (!d || typeof Path2D === 'undefined') return false;
    const shape = new Path2D();
    shape.addPath(new Path2D(d[2]), new DOMMatrix([1, 0, 0, 1, box.x, box.y]));
    ctx.clip(shape);
    return true;
  }
  if (kind === 'polygon') {
    const points = splitTopLevel(body, ',');
    const rule = /^(evenodd|nonzero)$/i.test(points[0]) ? points.shift().toLowerCase() : 'nonzero';
    points.forEach((p, i) => {
      const [px, py] = splitTopLevel(p, ' ');
      const x = box.x + (resolveLength(px, box.w) ?? 0);
      const y = box.y + (resolveLength(py, box.h) ?? 0);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.clip(rule);
    return true;
  }
  if (kind === 'inset') {
    const [edges, round] = body.split(/\s+round\s+/i);
    const v = splitTopLevel(edges, ' ');
    const [t, r = t, b = t, l = r] = v;
    const inner = insetBox(
      box,
      resolveLength(t, box.h) ?? 0,
      resolveLength(r, box.w) ?? 0,
      resolveLength(b, box.h) ?? 0,
      resolveLength(l, box.w) ?? 0
    );
    const corners = round ? splitTopLevel(round.split('/')[0], ' ') : [];
    const [tl, tr = tl, br = tl, bl = tr] = corners;
    const radii = corners.length
      ? [tl, tr, br, bl].map((c) => ({ x: resolveLength(c, box.w) ?? 0, y: resolveLength(c, box.h) ?? 0 }))
      : null;
    traceBox(ctx, inner, radii);
    ctx.clip();
    return true;
  }

  const [sizePart, atPart] = body.split(/\s*\bat\s+/i);
  const [cx, cy] = atPart ? resolvePosition(atPart, box.w, box.h) : [box.w * 0.5, box.h * 0.5];
  const side = (tok, base, near, far) =>
    tok === 'farthest-side' ? far : !tok || tok === 'closest-side' ? near : (resolveLength(tok, base) ?? near);
  const nearX = Math.min(cx, box.w - cx);
  const farX = Math.max(cx, box.w - cx);
  const nearY = Math.min(cy, box.h - cy);
  const farY = Math.max(cy, box.h - cy);
  const sizes = splitTopLevel(sizePart || '', ' ');
  let rx;
  let ry;
  if (kind === 'circle') {
    rx = side(sizes[0], Math.hypot(box.w, box.h) / Math.SQRT2, Math.min(nearX, nearY), Math.max(farX, farY));
    ry = rx;
  } else {
    rx = side(sizes[0], box.w, nearX, farX);
    ry = side(sizes[1], box.h, nearY, farY);
  }
  ctx.ellipse(box.x + cx, box.y + cy, Math.max(0, rx), Math.max(0, ry), 0, 0, Math.PI * 2);
  ctx.clip();
  return true;
}
