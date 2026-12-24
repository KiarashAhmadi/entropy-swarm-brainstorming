/**
 * Google Liquid Glass — Live DOM Backdrop Snapshotter
 *
 * Zero-dependency viewport compositor that paints what is really behind the glass (CSS backgrounds,
 * <img>, <canvas>, <video> frames, <svg>, pseudo-elements, borders, blurred and masked shapes, and
 * text — excluding glass surfaces themselves) into an offscreen 2D canvas for WebGL2 Snell
 * refraction and ambient neighbor rim sampling. CSS painting lives in `css-backdrop-paint.js`.
 */

import { rgbToHex } from './dynamic-color.js';
import {
  applyClipPath,
  applyMask,
  boxFor,
  maskImageOf,
  paintBackground,
  paintBorder,
  resolveCssColor,
  resolveRadii,
  splitTopLevel,
  traceBox,
} from './css-backdrop-paint.js';

const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

const GLASS_SKIP_SELECTOR = [
  '[data-glg-engine-canvas]',
  '[data-glg-surface]:not([data-glg-surface="off"])',
  '[data-glg-webgl-active="true"]',
  '[data-glg-backdrop-ignore]',
  '.glg-glass-clear',
  '.glg-glass-tinted',
  '.glg-glass-card',
  '.glg-glass-overlay',
  '.glg-glass-bar',
  '.glg-btn-glass',
  '.glg-tabs-lens',
  '.glg-tab',
  '[role="tab"]',
  '.glg-ripple-wave',
].join(',');

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'HEAD', 'TITLE']);

const COMPLEX_SVG_SELECTOR =
  'defs, linearGradient, radialGradient, filter, image, text, use, clipPath, mask, pattern, foreignObject, g[transform], [style*="transform"]';

// Presentation properties that must be baked into a serialized <svg> (stylesheets do not travel)
const SVG_STYLE_PROPS = [
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap',
  'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'color', 'stop-color',
  'stop-opacity', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'text-anchor',
  'display', 'visibility', 'mix-blend-mode',
];

// Farthest a lens reaches sideways for its backdrop: maximum bend plus frost radius
const REFRACTION_REACH_PX = 32;

const px = (v) => parseFloat(v) || 0;

const warned = new Set();
function warnOnce(key, message) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[Google Liquid Glass] ${message}`);
}

function isComplexSvg(svgEl, w, h) {
  if (w <= 32 && h <= 32) {
    return Boolean(svgEl.querySelector?.(COMPLEX_SVG_SELECTOR));
  }
  return true;
}

function isGlassOnlyMutation(mutation) {
  const allGlass = (nodes) => {
    for (let i = 0; i < nodes.length; i += 1) {
      const n = nodes[i];
      if (n.nodeType !== 1) return false;
      if (!n.matches?.(GLASS_SKIP_SELECTOR)) return false;
    }
    return true;
  };
  return (
    (mutation.addedNodes.length > 0 || mutation.removedNodes.length > 0) &&
    allGlass(mutation.addedNodes) &&
    allGlass(mutation.removedNodes)
  );
}

// ── Transforms ───────────────────────────────────────────────────────────────

const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
];

const isIdentity = (m) =>
  Math.abs(m[0] - 1) < 1e-3 && Math.abs(m[1]) < 1e-3 && Math.abs(m[2]) < 1e-3 && Math.abs(m[3] - 1) < 1e-3;

/** Linear part `[a, b, c, d]` of an element's own rotate/scale/transform, or null when upright. */
function ownLinear(cs) {
  let out = null;
  if (cs.rotate && cs.rotate !== 'none') {
    const parts = cs.rotate.split(/\s+/);
    const zAxis = parts.length === 1 || parts[0] === 'z' || (parts.length === 4 && parts[2] !== '0');
    const deg = parseFloat(parts[parts.length - 1]);
    if (zAxis && deg) {
      const r = (deg * Math.PI) / 180;
      out = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r)];
    }
  }
  if (cs.scale && cs.scale !== 'none') {
    const [sx, sy = sx] = cs.scale.split(/\s+/).map(Number);
    if (Number.isFinite(sx) && Number.isFinite(sy)) out = multiply(out || [1, 0, 0, 1], [sx, 0, 0, sy]);
  }
  if (cs.transform && cs.transform !== 'none') {
    const v = (cs.transform.match(/-?[\d.]+(?:e[-+]?\d+)?/g) || []).map(Number);
    const m = cs.transform.startsWith('matrix3d') ? [v[1], v[2], v[5], v[6]] : v.slice(0, 4);
    if (cs.transform.startsWith('matrix3d')) v.shift(); // drop the "3" captured from "matrix3d"
    if (m.length === 4 && m.every(Number.isFinite)) out = multiply(out || [1, 0, 0, 1], m);
  }
  return out && !isIdentity(out) ? out : null;
}

/** Untransformed border-box size of a rendered box (element or pseudo-element). */
function layoutSize(cs, fallback) {
  const w = parseFloat(cs.width);
  const h = parseFloat(cs.height);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return fallback;
  if (cs.boxSizing === 'border-box') return { w, h };
  return {
    w: w + px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth),
    h: h + px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth),
  };
}

// ── Image, SVG & Text Painting ───────────────────────────────────────────────

function drawFitted(ctx, img, box, fit, position) {
  const nw = img.naturalWidth || img.videoWidth || img.width;
  const nh = img.naturalHeight || img.videoHeight || img.height;
  if (!nw || !nh || box.w <= 0 || box.h <= 0) return;
  let w = box.w;
  let h = box.h;
  if (fit === 'cover' || fit === 'contain' || fit === 'none' || fit === 'scale-down') {
    const contain = Math.min(box.w / nw, box.h / nh);
    const k =
      fit === 'cover' ? Math.max(box.w / nw, box.h / nh) : fit === 'none' ? 1 : fit === 'contain' ? contain : Math.min(1, contain);
    w = nw * k;
    h = nh * k;
  }
  const [posX = '50%', posY = '50%'] = String(position || '').split(/\s+/);
  const offset = (token, free) => (token.endsWith('%') ? (parseFloat(token) / 100) * free : px(token));
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.drawImage(img, box.x + offset(posX, box.w - w), box.y + offset(posY, box.h - h), w, h);
  ctx.restore();
}

/** Synchronous stand-in for basic shapes while a serialized <svg> is still decoding. */
function drawSvgShapes(ctx, svgEl, box) {
  const vb = (svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const hasVb = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
  const [vx, vy, vw, vh] = hasVb ? vb : [0, 0, box.w, box.h];
  const stretch = svgEl.getAttribute('preserveAspectRatio') === 'none';
  const kx = box.w / vw;
  const ky = box.h / vh;
  const k = Math.min(kx, ky);
  const sx = stretch ? kx : k;
  const sy = stretch ? ky : k;

  ctx.save();
  ctx.translate(box.x + (box.w - vw * sx) * 0.5, box.y + (box.h - vh * sy) * 0.5);
  ctx.scale(sx, sy);
  ctx.translate(-vx, -vy);
  for (const node of svgEl.querySelectorAll('rect, circle, ellipse, line, polyline, polygon, path')) {
    if (typeof Path2D === 'undefined') break;
    const n = (name) => parseFloat(node.getAttribute(name) || '0');
    const shape = new Path2D(node.tagName.toLowerCase() === 'path' ? node.getAttribute('d') || '' : undefined);
    switch (node.tagName.toLowerCase()) {
      case 'rect':
        if (shape.roundRect) shape.roundRect(n('x'), n('y'), n('width'), n('height'), n('rx'));
        else shape.rect(n('x'), n('y'), n('width'), n('height'));
        break;
      case 'circle':
        shape.arc(n('cx'), n('cy'), n('r'), 0, Math.PI * 2);
        break;
      case 'ellipse':
        shape.ellipse(n('cx'), n('cy'), n('rx'), n('ry'), 0, 0, Math.PI * 2);
        break;
      case 'line':
        shape.moveTo(n('x1'), n('y1'));
        shape.lineTo(n('x2'), n('y2'));
        break;
      case 'polyline':
      case 'polygon': {
        const pts = (node.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
        for (let i = 0; i + 1 < pts.length; i += 2) shape.lineTo(pts[i], pts[i + 1]);
        if (node.tagName.toLowerCase() === 'polygon') shape.closePath();
        break;
      }
      default:
        break;
    }
    const cs = window.getComputedStyle(node);
    const fill = resolveCssColor(cs.fill);
    const stroke = resolveCssColor(cs.stroke);
    const strokeWidth = parseFloat(cs.strokeWidth) || 0;
    ctx.save();
    ctx.globalAlpha *= Number.isFinite(parseFloat(cs.opacity)) ? parseFloat(cs.opacity) : 1;
    if (fill && fill[3] > 0) {
      ctx.fillStyle = cs.fill;
      ctx.fill(shape, cs.fillRule === 'evenodd' ? 'evenodd' : 'nonzero');
    }
    if (stroke && stroke[3] > 0 && strokeWidth > 0) {
      ctx.strokeStyle = cs.stroke;
      ctx.lineWidth = strokeWidth;
      ctx.lineCap = cs.strokeLinecap || 'butt';
      ctx.lineJoin = cs.strokeLinejoin || 'miter';
      ctx.stroke(shape);
    }
    ctx.restore();
  }
  ctx.restore();
}

/** Serializes a live <svg> with its computed styles baked in, so CSS classes and variables survive. */
function serializeSvg(svgEl, w, h) {
  const clone = svgEl.cloneNode(true);
  const from = [svgEl, ...svgEl.querySelectorAll('*')];
  const to = [clone, ...clone.querySelectorAll('*')];
  if (from.length <= 600) {
    from.forEach((node, i) => {
      if (!to[i] || !to[i].style || /^(defs|title|desc|metadata|style)$/i.test(node.tagName)) return;
      const cs = window.getComputedStyle(node);
      let css = '';
      for (const prop of SVG_STYLE_PROPS) {
        const value = cs.getPropertyValue(prop);
        if (value) css += `${prop}:${value};`;
      }
      to[i].setAttribute('style', `${to[i].getAttribute('style') || ''};${css}`);
    });
  }
  // The root's own box styling (opacity, blend) is applied by the snapshotter, not the image
  clone.style.opacity = '1';
  clone.style.mixBlendMode = 'normal';
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
}

let textRange = null;

/** Character offsets `[start, end)` of each rendered line of a wrapped text node. */
function lineOffsets(node, lines) {
  const topAt = (offset) => {
    for (let i = offset; i < Math.min(node.length, offset + 12); i += 1) {
      textRange.setStart(node, i);
      textRange.setEnd(node, i + 1);
      const r = textRange.getClientRects()[0];
      if (r && r.width > 0) return r.top;
    }
    return Infinity;
  };
  const starts = lines.map((line, index) => {
    if (index === 0) return 0;
    let lo = 0;
    let hi = node.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (topAt(mid) >= line.top - 1) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  });
  return lines.map((_, i) => [starts[i], starts[i + 1] ?? node.length]);
}

/** Color of gradient-clipped text (`background-clip: text`): its first gradient stop. */
function clippedTextColor(cs) {
  if ((cs.webkitBackgroundClip || cs.backgroundClip) !== 'text') return null;
  const m = String(cs.backgroundImage).match(/gradient\(([\s\S]*)\)$/i);
  for (const arg of m ? splitTopLevel(m[1], ',') : []) {
    const color = resolveCssColor(splitTopLevel(arg, ' ')[0]);
    if (color) return color;
  }
  return null;
}

function paintTextNode(ctx, node, cs, offsetY, zoom, isNear) {
  if (!/\S/.test(node.data)) return 0;
  const size = (parseFloat(cs.fontSize) || 16) * zoom;
  if (size < 8) return 0;
  let fill = resolveCssColor(cs.webkitTextFillColor || cs.color) || resolveCssColor(cs.color);
  if (!fill || fill[3] < 0.02) fill = clippedTextColor(cs);
  if (!fill) return 0;

  if (!textRange) textRange = document.createRange();
  textRange.selectNodeContents(node);
  const lines = Array.from(textRange.getClientRects()).filter((r) => r.width > 0.5);
  if (!lines.some(isNear)) return 0;
  const offsets = lines.length > 1 ? lineOffsets(node, lines) : [[0, node.length]];

  ctx.save();
  ctx.font = `${cs.fontStyle || 'normal'} ${cs.fontWeight || '400'} ${size}px ${cs.fontFamily || 'sans-serif'}`;
  if ('letterSpacing' in ctx) {
    ctx.letterSpacing = cs.letterSpacing && cs.letterSpacing !== 'normal' ? `${px(cs.letterSpacing) * zoom}px` : '0px';
  }
  ctx.fillStyle = `rgba(${fill[0]},${fill[1]},${fill[2]},${fill[3]})`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  let painted = 0;
  lines.forEach((r, i) => {
    if (!isNear(r)) return;
    let text = node.data.slice(offsets[i][0], offsets[i][1]).replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (cs.textTransform === 'uppercase') text = text.toUpperCase();
    else if (cs.textTransform === 'lowercase') text = text.toLowerCase();
    const metrics = ctx.measureText(text);
    const ascent = metrics.fontBoundingBoxAscent ?? size * 0.8;
    const descent = metrics.fontBoundingBoxDescent ?? size * 0.2;
    ctx.fillText(text, r.left, r.top + offsetY + (r.height - ascent - descent) * 0.5 + ascent, r.width + 1);
    painted += 1;
  });
  ctx.restore();
  return painted;
}

/**
 * Three box passes approximate a Gaussian. Runs on a heavily downscaled layer, which is both faster
 * than canvas filters (no GPU round trip) and identical in browsers that lack them (Safari).
 */
function boxBlur(ctx, sigma) {
  const { width: w, height: h } = ctx.canvas;
  const image = ctx.getImageData(0, 0, w, h);
  const src = image.data;
  let a = new Float32Array(src.length);
  let b = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 4) {
    const alpha = src[i + 3] / 255;
    a[i] = src[i] * alpha;
    a[i + 1] = src[i + 1] * alpha;
    a[i + 2] = src[i + 2] * alpha;
    a[i + 3] = src[i + 3];
  }
  const radius = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  const span = radius * 2 + 1;
  const pass = (from, to, count, length, step, stride) => {
    for (let line = 0; line < count; line += 1) {
      const base = line * stride;
      for (let c = 0; c < 4; c += 1) {
        let sum = 0;
        for (let k = -radius; k <= radius; k += 1) sum += from[base + Math.max(0, Math.min(length - 1, k)) * step + c];
        for (let i = 0; i < length; i += 1) {
          to[base + i * step + c] = sum / span;
          sum += from[base + Math.min(length - 1, i + radius + 1) * step + c];
          sum -= from[base + Math.max(0, i - radius) * step + c];
        }
      }
    }
  };
  for (let i = 0; i < 3; i += 1) {
    pass(a, b, h, w, 4, w * 4);
    pass(b, a, w, h, w * 4, 4);
  }
  for (let i = 0; i < src.length; i += 4) {
    const alpha = a[i + 3] / 255;
    src[i] = alpha > 0 ? a[i] / alpha : 0;
    src[i + 1] = alpha > 0 ? a[i + 1] / alpha : 0;
    src[i + 2] = alpha > 0 ? a[i + 2] / alpha : 0;
    src[i + 3] = a[i + 3];
  }
  ctx.putImageData(image, 0, 0);
}

// ── Backdrop Sampling ────────────────────────────────────────────────────────

function srgbChannelLuminance(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function computeSampleResult(r, g, b, prevTone = null) {
  const luminance =
    0.2126 * srgbChannelLuminance(r) +
    0.7152 * srgbChannelLuminance(g) +
    0.0722 * srgbChannelLuminance(b);

  // Hysteresis band around 0.44 prevents flicker near mid-luminance transitions.
  let tone;
  if (prevTone === 'light') tone = luminance < 0.38 ? 'dark' : 'light';
  else if (prevTone === 'dark') tone = luminance > 0.48 ? 'light' : 'dark';
  else tone = luminance >= 0.43 ? 'light' : 'dark';

  const mix = tone === 'light' ? 0.35 : 0.45;
  const target = tone === 'light' ? 255 : 235;
  const br = Math.round(r * (1 - mix) + target * mix);
  const bg = Math.round(g * (1 - mix) + target * mix);
  const bb = Math.round(b * (1 - mix) + target * mix);

  return {
    luminance: Number(luminance.toFixed(4)),
    tone,
    ambientRgb: [Math.round(r), Math.round(g), Math.round(b)],
    borderHex: rgbToHex(br, bg, bb),
  };
}

function fallbackSampleFromAncestors(el) {
  const prevTone = el?.dataset?.glgTone || null;
  if (!isBrowser || !el) return computeSampleResult(248, 250, 253, null);
  for (let node = el.parentElement; node; node = node.parentElement) {
    const color = resolveCssColor(window.getComputedStyle(node).backgroundColor);
    if (color && color[3] > 0.25) return computeSampleResult(color[0], color[1], color[2], prevTone);
  }
  const theme = document.documentElement?.getAttribute('data-theme');
  const isDark =
    theme === 'dark' ||
    (theme !== 'light' && Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches));
  return isDark ? computeSampleResult(14, 18, 24, prevTone) : computeSampleResult(248, 250, 253, prevTone);
}

function samePixels(a, b) {
  if (a.width !== b.width || a.height !== b.height) return false;
  const x = new Uint32Array(a.data.buffer, a.data.byteOffset, a.data.byteLength >> 2);
  const y = new Uint32Array(b.data.buffer, b.data.byteOffset, b.data.byteLength >> 2);
  for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return false;
  return true;
}

// ── Snapshotter Factory ──────────────────────────────────────────────────────

let singletonSnapshotter = null;

/**
 * Creates a live DOM backdrop snapshotter backed by an offscreen 2D canvas.
 * @param {{ overscanY?: number, maxScale?: number, onUpdate?: (snapshotter: any) => void, getSurfaceRects?: () => DOMRect[] }} [opts]
 */
export function createBackdropSnapshotter(opts = {}) {
  const overscanY = opts.overscanY ?? 160;
  const maxScale = opts.maxScale ?? 1.25;
  const listeners = new Set();
  if (typeof opts.onUpdate === 'function') listeners.add(opts.onUpdate);

  const canvas = isBrowser ? document.createElement('canvas') : null;
  const ctx = canvas ? canvas.getContext('2d', { willReadFrequently: true }) : null;
  const supportsCanvasFilter = Boolean(ctx && 'filter' in ctx); // color filters only, never blur
  const svgCache = new WeakMap(); // <svg> -> { signature, img }
  const sharedImages = new Map(); // url -> CORS-readable HTMLImageElement | null once it failed
  const readable = new WeakMap(); // element -> { src, ok }

  let version = 0;
  let tainted = false;
  let dirty = true;
  let viewportWidth = isBrowser ? window.innerWidth : 1280;
  let viewportHeight = isBrowser ? window.innerHeight : 720;
  let scale = 1;
  let capturedScrollX = isBrowser ? window.scrollX : 0;
  let capturedScrollY = isBrowser ? window.scrollY : 0;
  let pendingTimer = null;
  let lastCaptureTime = 0;
  let lastCaptureMs = 0;
  let surfaceRectsProvider = typeof opts.getSurfaceRects === 'function' ? opts.getSurfaceRects : null;
  let destroyed = false;
  let probe = null;
  let sampler = null; // 1/8-scale copy read back once per capture, shared by every surface
  let samples = null; // { version, width, height, scrollX, scrollY, regionsKey, data }
  let regionsKey = '';

  const MIN_CAPTURE_INTERVAL_MS = 64;
  const MAX_PAINT_NODES = 480;
  const MAX_TEXT_LINES = 320;

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  const notify = () => {
    for (const fn of listeners) {
      try {
        fn(api);
      } catch {
        // Isolate subscriber errors
      }
    }
  };

  const scheduleCapture = (delayMs = 32) => {
    if (!isBrowser || destroyed) return;
    dirty = true;
    if (pendingTimer !== null) return;
    // Pace captures so a heavy page never spends more than ~1/4 of its time snapshotting
    const interval = Math.max(MIN_CAPTURE_INTERVAL_MS, lastCaptureMs * 4);
    const wait = Math.max(delayMs, lastCaptureTime > 0 ? interval - (now() - lastCaptureTime) : 0);
    pendingTimer = window.setTimeout(() => {
      pendingTimer = null;
      if (!destroyed && dirty) capture();
    }, Math.max(0, wait));
  };

  /**
   * True when drawing `el` keeps the snapshot readable. One cross-origin image without CORS would
   * otherwise taint the canvas and silently switch off refraction for the whole page.
   */
  const isReadable = (el, src) => {
    const known = readable.get(el);
    if (known && known.src === src) return known.ok;
    if (!probe) {
      const c = document.createElement('canvas');
      c.width = 1;
      c.height = 1;
      probe = c.getContext('2d', { willReadFrequently: true });
    }
    let ok = true;
    try {
      probe.drawImage(el, 0, 0, 1, 1);
      probe.getImageData(0, 0, 1, 1);
    } catch {
      ok = false;
      probe = null; // A tainted probe stays tainted; start fresh next time
    }
    readable.set(el, { src, ok });
    return ok;
  };

  /** Returns a decoded, CORS-readable image for `src`, or null while loading / when blocked. */
  const sharedImage = (src) => {
    if (!sharedImages.has(src)) {
      const img = new Image();
      if (!/^(data|blob):/i.test(src)) img.crossOrigin = 'anonymous';
      img.onload = () => scheduleCapture(16);
      img.onerror = () => {
        sharedImages.set(src, null);
        warnOnce(
          `image:${src}`,
          `Glass cannot refract ${src} because its host does not allow cross-origin reads. Serve the image from your own origin, or from a host that sends Access-Control-Allow-Origin.`
        );
      };
      img.src = src;
      sharedImages.set(src, img);
    }
    const img = sharedImages.get(src);
    return img && img.complete && img.naturalWidth > 0 ? img : null;
  };

  const readableImage = (img) => {
    const src = img.currentSrc || img.src;
    if (!src || !img.complete || !(img.naturalWidth > 0)) return null;
    return isReadable(img, src) ? img : sharedImage(src);
  };

  const svgImage = (svgEl, w, h) => {
    const cs = window.getComputedStyle(svgEl);
    const root = document.documentElement;
    const signature = [
      svgEl.innerHTML.length, Math.round(w), Math.round(h), cs.color, cs.fill, cs.stroke,
      root.getAttribute('data-theme'), root.getAttribute('data-glg-seed'), root.className,
    ].join('|');
    const cached = svgCache.get(svgEl);
    if (!cached || cached.signature !== signature) {
      const img = new Image();
      img.onload = () => scheduleCapture(16);
      img.src = serializeSvg(svgEl, w, h);
      svgCache.set(svgEl, { signature, img, previous: cached?.img || null });
    }
    const entry = svgCache.get(svgEl);
    const ready = (img) => img && img.complete && img.naturalWidth > 0;
    return ready(entry.img) ? entry.img : ready(entry.previous) ? entry.previous : null;
  };

  const isInsideGlass = (el) => {
    if (!el || el === document.body || el === document.documentElement) return false;
    return Boolean(el.closest && el.closest(GLASS_SKIP_SELECTOR));
  };

  /** Padded envelopes around visible glass, or null when no provider is attached. */
  const surfaceRegions = (padX, padY) => {
    if (!surfaceRectsProvider) return null;
    try {
      const rects = surfaceRectsProvider();
      if (!Array.isArray(rects)) return null;
      return rects.map((r) => ({
        left: r.left - padX,
        top: r.top - padY,
        right: r.right + padX,
        bottom: r.bottom + padY,
      }));
    } catch {
      return null;
    }
  };

  const overlapsAny = (rect, regions, spread = 0) =>
    !regions ||
    regions.some(
      (t) =>
        rect.right + spread >= t.left &&
        rect.left - spread <= t.right &&
        rect.bottom + spread >= t.top &&
        rect.top - spread <= t.bottom
    );

  function capture() {
    if (!isBrowser || !canvas || !ctx || destroyed) return version;
    if (document.hidden) {
      dirty = true;
      return version;
    }
    const startedAt = now();

    if (pendingTimer !== null) {
      window.clearTimeout(pendingTimer);
      pendingTimer = null;
    }

    viewportWidth = Math.max(1, window.innerWidth || 1280);
    viewportHeight = Math.max(1, window.innerHeight || 720);
    const minY = -overscanY - 20;
    const maxY = viewportHeight + overscanY + 20;

    // Only paint what glass can actually see: the padded envelopes around registered surfaces
    const docEl = document.documentElement;
    const canScrollY = docEl ? docEl.scrollHeight > viewportHeight + 2 : false;
    const canScrollX = docEl ? docEl.scrollWidth > viewportWidth + 2 : false;
    const regions = surfaceRegions(canScrollX ? 120 : 48, canScrollY ? overscanY + 48 : 48);
    if (regions && regions.length === 0) {
      dirty = true;
      lastCaptureTime = now();
      return version;
    }
    // Which part of the page is painted at all; new or moved glass always needs a fresh upload
    regionsKey = regions ? regions.map((r) => `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`).join(';') : '';

    const dpr = Math.min(window.devicePixelRatio || 1, maxScale);
    const totalH = viewportHeight + overscanY * 2;
    const maxDim = 1440;
    const fitScale = Math.min(1, maxDim / Math.max(viewportWidth * dpr, totalH * dpr));
    scale = Math.max(0.5, dpr * fitScale);

    const pixelW = Math.max(1, Math.round(viewportWidth * scale));
    const pixelH = Math.max(1, Math.round(totalH * scale));
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }

    capturedScrollX = window.scrollX || 0;
    capturedScrollY = window.scrollY || 0;
    tainted = false;

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, viewportWidth, totalH);

    const env = {
      scale,
      image: sharedImage,
      viewport: { x: 0, y: overscanY, w: viewportWidth, h: viewportHeight },
    };

    // 1. Page canvas: the root (or body) background fills everything, positioned on the root box
    const fullArea = { x: 0, y: 0, w: viewportWidth, h: totalH };
    const surfaceVar = window.getComputedStyle(docEl).getPropertyValue('--md-sys-color-surface').trim();
    ctx.fillStyle = surfaceVar && resolveCssColor(surfaceVar) ? surfaceVar : '#f8fafd';
    ctx.fillRect(0, 0, viewportWidth, totalH);
    const hasBackground = (cs) =>
      cs.backgroundImage !== 'none' || (resolveCssColor(cs.backgroundColor)?.[3] ?? 0) > 0.004;
    const rootCs = window.getComputedStyle(docEl);
    const bodyCs = document.body ? window.getComputedStyle(document.body) : null;
    const canvasCs = hasBackground(rootCs) ? rootCs : bodyCs;
    if (canvasCs) {
      const r = docEl.getBoundingClientRect();
      paintBackground(ctx, canvasCs, { x: r.left, y: r.top + overscanY, w: r.width, h: r.height }, {
        ...env,
        paintArea: fullArea,
      });
    }

    // 2. Walk visible DOM nodes in paint order (skipping glass surfaces)
    let paintedNodes = 0;
    let paintedLines = 0;

    /** Runs `fn` with the origin at the element's own (possibly rotated or scaled) box. */
    const inLocalFrame = (target, rect, linear, size, fn) => {
      if (!linear) {
        fn({ x: rect.left, y: rect.top + overscanY, w: rect.width, h: rect.height });
        return;
      }
      target.translate(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5 + overscanY);
      target.transform(linear[0], linear[1], linear[2], linear[3], 0, 0);
      fn({ x: -size.w * 0.5, y: -size.h * 0.5, w: size.w, h: size.h });
    };

    const paintBox = (target, cs, box, content) => {
      const radii = resolveRadii(cs, box.w, box.h);
      target.save();
      if (traceBox(target, box, radii)) target.clip();
      paintBackground(target, cs, box, env);
      content?.(boxFor('content-box', cs, box));
      target.restore();
      paintBorder(target, cs, box, radii);
      paintedNodes += 1;
    };

    // Offscreen groups only need to cover what glass can see
    const bounds = { ...fullArea };
    if (regions) {
      const left = Math.max(0, Math.min(...regions.map((r) => r.left)));
      const top = Math.max(0, Math.min(...regions.map((r) => r.top)) + overscanY);
      const right = Math.min(viewportWidth, Math.max(...regions.map((r) => r.right)));
      const bottom = Math.min(totalH, Math.max(...regions.map((r) => r.bottom)) + overscanY);
      Object.assign(bounds, { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) });
    }

    /** Paints into an offscreen group, then composites it with blur, filters, and masks applied. */
    const paintGroup = (target, blur, otherFilter, mask, paint) => {
      const margin = blur ? Math.min(320, blur * 2.5) : 0;
      // √2 and √12 are the sigmas three box passes of radius 1 and 3 reproduce exactly
      const shrink = blur ? Math.max(1, (blur * scale) / (blur < 8 ? Math.SQRT2 : Math.sqrt(12))) : 1;
      const s = scale / shrink;
      const layerCanvas = document.createElement('canvas');
      layerCanvas.width = Math.max(1, Math.ceil((bounds.w + margin * 2) * s));
      layerCanvas.height = Math.max(1, Math.ceil((bounds.h + margin * 2) * s));
      const layer = layerCanvas.getContext('2d', { willReadFrequently: true });
      if (!layer) return;
      layer.setTransform(s, 0, 0, s, (margin - bounds.x) * s, (margin - bounds.y) * s);
      paint(layer);
      if (blur) boxBlur(layer, blur * s);
      if (mask) mask(layer);
      target.save();
      if (otherFilter && supportsCanvasFilter) target.filter = otherFilter;
      target.imageSmoothingEnabled = true;
      target.imageSmoothingQuality = 'high';
      target.drawImage(
        layerCanvas,
        bounds.x - margin,
        bounds.y - margin,
        layerCanvas.width / s,
        layerCanvas.height / s
      );
      target.restore();
    };

    const readFilter = (cs) => {
      const value = cs.filter;
      if (!value || value === 'none') return { blur: 0, other: '' };
      const m = value.match(/blur\(([\d.]+)px\)/i);
      const blur = m ? parseFloat(m[1]) : 0;
      const other = value.replace(/(blur|drop-shadow)\((?:[^()]|\([^()]*\))*\)/gi, '').trim();
      return { blur: blur >= 2 ? blur : 0, other: /url\(/i.test(other) ? '' : other };
    };

    const paintPseudo = (target, el, cs, name, rect, linear, size) => {
      const ps = window.getComputedStyle(el, name);
      if (!ps || ps.content === 'none' || ps.content === 'normal' || ps.display === 'none') return;
      if (ps.position !== 'absolute' && ps.position !== 'fixed') return;
      const opacity = parseFloat(ps.opacity);
      if (opacity <= 0.01 || ps.visibility === 'hidden') return;

      // Offsets are relative to the containing block: the nearest positioned ancestor's padding box
      let host = el;
      let hostCs = cs;
      while (hostCs.position === 'static' && !ownLinear(hostCs) && host.parentElement) {
        host = host.parentElement;
        hostCs = window.getComputedStyle(host);
      }
      const own = layoutSize(ps, null);
      const left = parseFloat(ps.left);
      const top = parseFloat(ps.top);
      if (!own || !(own.w > 0.5 && own.h > 0.5) || !Number.isFinite(left) || !Number.isFinite(top)) return;
      const t = ps.transform && ps.transform !== 'none' ? new DOMMatrix(ps.transform) : null;
      const cx = left + px(ps.marginLeft) + own.w * 0.5 + (t ? t.e : 0);
      const cy = top + px(ps.marginTop) + own.h * 0.5 + (t ? t.f : 0);

      const { blur, other } = readFilter(ps);
      const draw = (into) => {
        into.save();
        if (ps.position === 'fixed') into.translate(cx, cy + overscanY);
        else if (host === el && linear) {
          into.translate(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5 + overscanY);
          into.transform(linear[0], linear[1], linear[2], linear[3], 0, 0);
          into.translate(cx - size.w * 0.5 + px(cs.borderLeftWidth), cy - size.h * 0.5 + px(cs.borderTopWidth));
        } else {
          const h = host === el ? rect : host.getBoundingClientRect();
          into.translate(h.left + px(hostCs.borderLeftWidth) + cx, h.top + px(hostCs.borderTopWidth) + cy + overscanY);
        }
        const lin = ownLinear(ps);
        if (lin) into.transform(lin[0], lin[1], lin[2], lin[3], 0, 0);
        const box = { x: -own.w * 0.5, y: -own.h * 0.5, w: own.w, h: own.h };
        if (ps.clipPath && ps.clipPath !== 'none') applyClipPath(into, ps.clipPath, box);
        paintBox(into, ps, box);
        if (into !== target && maskImageOf(ps)) applyMask(into, ps, box, { ...env, scale });
        into.restore();
      };
      target.save();
      target.globalAlpha *= opacity;
      if (blur || other || maskImageOf(ps)) paintGroup(target, blur, other, null, draw);
      else draw(target);
      target.restore();
    };

    const walk = (target, el, inherited) => {
      if (paintedNodes >= MAX_PAINT_NODES) return;
      const tag = el.tagName;
      if (!tag || SKIP_TAGS.has(tag)) return;
      if (el.matches && el.matches(GLASS_SKIP_SELECTOR)) return;

      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      const opacity = parseFloat(cs.opacity);
      if (opacity <= 0.01) return;

      const rect = el.getBoundingClientRect();
      const { blur, other } = readFilter(cs);
      const spread = inherited.spread + blur * 2.5;
      const inViewport =
        rect.width >= 0.5 &&
        rect.height >= 0.5 &&
        rect.bottom + spread >= minY &&
        rect.top - spread <= maxY &&
        rect.right + spread >= -20 &&
        rect.left - spread <= viewportWidth + 20;
      const visible = inViewport && overlapsAny(rect, regions, spread);
      const clipsChildren = cs.overflowX !== 'visible' || cs.overflowY !== 'visible';

      // Skip an entire subtree when it is clipped to a box no glass can see
      if (rect.width > 0 && rect.height > 0 && !visible && clipsChildren) return;

      const own = ownLinear(cs);
      const linear = own ? multiply(inherited.linear || [1, 0, 0, 1], own) : inherited.linear;
      const size = linear ? layoutSize(cs, { w: el.offsetWidth || rect.width, h: el.offsetHeight || rect.height }) : null;
      const maskImage = visible ? maskImageOf(cs) : '';
      const isSvg = tag === 'svg' || tag === 'SVG';

      const paintSelf = (into) => {
        into.save();
        const base = into.getTransform();
        if (cs.clipPath && cs.clipPath !== 'none') {
          inLocalFrame(into, rect, linear, size, (box) => applyClipPath(into, cs.clipPath, box));
          into.setTransform(base); // Keep the clip, drop the local frame
        }

        if (visible) {
          const image = tag === 'IMG' ? readableImage(el) : null;
          const canDraw =
            (tag === 'CANVAS' && el !== canvas && el.width > 0 && el.height > 0 && isReadable(el, `${el.width}x${el.height}`)) ||
            (tag === 'VIDEO' && el.readyState >= 2 && isReadable(el, el.currentSrc));
          into.save();
          inLocalFrame(into, rect, linear, size, (box) => {
            paintBox(into, cs, box, (content) => {
              if (image) drawFitted(into, image, content, cs.objectFit, cs.objectPosition);
              else if (canDraw) drawFitted(into, el, content, cs.objectFit, cs.objectPosition);
              else if (isSvg) {
                const img = isComplexSvg(el, content.w, content.h) ? svgImage(el, content.w, content.h) : null;
                if (img) into.drawImage(img, content.x, content.y, content.w, content.h);
                else drawSvgShapes(into, el, content);
              }
            });
          });
          into.restore();
        }

        if (!isSvg && tag !== 'IMG' && tag !== 'CANVAS' && tag !== 'VIDEO') {
          if (visible) paintPseudo(into, el, cs, '::before', rect, linear, size);
          into.save();
          if (clipsChildren) {
            inLocalFrame(into, rect, linear, size, (box) => {
              const radii = resolveRadii(cs, box.w, box.h);
              traceBox(into, boxFor('padding-box', cs, box), radii);
              into.clip();
            });
            into.setTransform(base);
          }
          const zoom = !linear ? 1 : Math.abs(linear[1]) < 1e-3 && Math.abs(linear[2]) < 1e-3 ? linear[3] : 0;
          const next = { linear, spread };
          for (let child = el.firstChild; child; child = child.nextSibling) {
            if (child.nodeType === 1) walk(into, child, next);
            else if (child.nodeType === 3 && visible && zoom > 0 && paintedLines < MAX_TEXT_LINES) {
              paintedLines += paintTextNode(into, child, cs, overscanY, zoom, (r) => overlapsAny(r, regions, spread));
            }
          }
          into.restore();
          if (visible) paintPseudo(into, el, cs, '::after', rect, linear, size);
        }
        into.restore();
      };

      target.save();
      if (opacity < 0.995) target.globalAlpha *= opacity;
      if (cs.mixBlendMode && cs.mixBlendMode !== 'normal') {
        target.globalCompositeOperation = cs.mixBlendMode === 'plus-lighter' ? 'lighter' : cs.mixBlendMode;
      }
      if (blur || other || maskImage) {
        const mask = maskImage
          ? (layer) => {
              layer.save();
              inLocalFrame(layer, rect, linear, size, (box) => applyMask(layer, cs, box, env));
              layer.restore();
            }
          : null;
        paintGroup(target, blur, other, mask, paintSelf);
      } else {
        paintSelf(target);
      }
      target.restore();
    };

    if (document.body) {
      const rootState = { linear: null, spread: 0 };
      if (canvasCs === rootCs && hasBackground(bodyCs)) {
        const r = document.body.getBoundingClientRect();
        paintBox(ctx, bodyCs, { x: r.left, y: r.top + overscanY, w: r.width, h: r.height });
      }
      const r = document.body.getBoundingClientRect();
      paintPseudo(ctx, document.body, bodyCs, '::before', r, null, null);
      for (let child = document.body.firstElementChild; child; child = child.nextElementSibling) {
        walk(ctx, child, rootState);
      }
      paintPseudo(ctx, document.body, bodyCs, '::after', r, null, null);
    }

    dirty = false;
    const previous = samples;
    const scrolled = previous && (previous.scrollX !== capturedScrollX || previous.scrollY !== capturedScrollY);
    version += 1;
    const current = readSamples();
    lastCaptureTime = now();
    lastCaptureMs = lastCaptureTime - startedAt;
    // A clock ticking near glass must not cost a redraw: skip it when nothing behind glass changed
    if (previous && current && !scrolled && regionsKey === previous.regionsKey && samePixels(previous, current)) {
      version -= 1;
      current.version = version;
      return version;
    }
    notify();
    return version;
  }

  /**
   * Samples the backdrop immediately behind `el` for ambient rim mirroring & adaptive WCAG text tone.
   * @param {HTMLElement} el
   * @returns {{ luminance: number, tone: 'light' | 'dark', ambientRgb: [number, number, number], borderHex: string }}
   */
  function sampleElementBackdrop(el) {
    if (!isBrowser || !el || !canvas || !ctx) {
      return fallbackSampleFromAncestors(el);
    }
    // A pending change is captured on schedule; forcing it here would capture once per caller
    if (version === 0) capture();
    if (tainted || version === 0) return fallbackSampleFromAncestors(el);

    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) {
      return fallbackSampleFromAncestors(el);
    }

    const pixels = readSamples();
    if (!pixels) return fallbackSampleFromAncestors(el);

    // Average the area behind the element from the shared low-resolution copy
    const kx = pixels.width / viewportWidth;
    const ky = pixels.height / (viewportHeight + overscanY * 2);
    const offsetY = overscanY + (window.scrollY || 0) - capturedScrollY;
    const clampTo = (v, max) => Math.max(0, Math.min(max, v));
    const x0 = clampTo(Math.floor(rect.left * kx), pixels.width - 1);
    const y0 = clampTo(Math.floor((rect.top + offsetY) * ky), pixels.height - 1);
    const x1 = Math.max(x0 + 1, clampTo(Math.ceil(rect.right * kx), pixels.width));
    const y1 = Math.max(y0 + 1, clampTo(Math.ceil((rect.bottom + offsetY) * ky), pixels.height));

    let r = 0;
    let g = 0;
    let b = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const i = (y * pixels.width + x) * 4;
        r += pixels.data[i];
        g += pixels.data[i + 1];
        b += pixels.data[i + 2];
      }
    }
    const count = (x1 - x0) * (y1 - y0);
    return computeSampleResult(r / count, g / count, b / count, el.dataset?.glgTone || null);
  }

  /** Reads the snapshot back once per capture; a readback per surface would stall the main thread. */
  function readSamples() {
    if (samples && samples.version === version) return samples;
    const width = Math.max(1, Math.round(canvas.width / 8));
    const height = Math.max(1, Math.round(canvas.height / 8));
    if (!sampler) sampler = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!sampler) return null;
    if (sampler.canvas.width !== width || sampler.canvas.height !== height) {
      sampler.canvas.width = width;
      sampler.canvas.height = height;
    }
    try {
      sampler.imageSmoothingQuality = 'medium';
      sampler.drawImage(canvas, 0, 0, width, height);
      samples = {
        version,
        width,
        height,
        scrollX: capturedScrollX,
        scrollY: capturedScrollY,
        regionsKey,
        data: sampler.getImageData(0, 0, width, height).data,
      };
      return samples;
    } catch {
      tainted = true;
      sampler = null;
      return null;
    }
  }

  // ── Lifecycle Listeners (zero polling: wake only when what glass sees may have changed) ──

  /** True when a changed node sits close enough to glass to alter what it refracts. */
  const isNearGlass = (node) => {
    const el = node instanceof Element ? node : node?.parentElement;
    if (!el || isInsideGlass(el)) return false;
    const regions = surfaceRegions(REFRACTION_REACH_PX, REFRACTION_REACH_PX);
    if (!regions) return true;
    if (!regions.length) return false;
    const r = el.getBoundingClientRect();
    return (r.width === 0 && r.height === 0) || overlapsAny(r, regions);
  };

  const onResize = () => {
    if (!isBrowser) return;
    const nw = Math.max(1, window.innerWidth || 1280);
    const nh = Math.max(1, window.innerHeight || 720);
    if (nw === viewportWidth && nh === viewportHeight) return;
    if (version === 0 && !dirty) return;
    scheduleCapture(80);
  };
  const onSeedChange = () => scheduleCapture(16);
  const onMediaLoad = (e) => {
    const tag = e.target?.tagName;
    if ((tag === 'IMG' || tag === 'VIDEO') && !isInsideGlass(e.target)) scheduleCapture(32);
  };
  const onVisibilityChange = () => {
    if (!document.hidden && dirty && !destroyed) {
      scheduleCapture(16);
    }
  };
  // Colors and positions settle only when a transition ends; refresh once more at that point
  const onMotionEnd = (e) => {
    if (version > 0 && isNearGlass(e.target)) scheduleCapture(16);
  };
  const onFontsLoaded = () => {
    if (version > 0) scheduleCapture(16);
  };

  let themeObserver = null;
  let treeObserver = null;
  let scrollSettleTimer = null;

  const settleCapture = () => {
    if (scrollSettleTimer) window.clearTimeout(scrollSettleTimer);
    scrollSettleTimer = window.setTimeout(() => {
      scrollSettleTimer = null;
      if (!destroyed) scheduleCapture(0);
    }, 140);
  };

  const onScroll = (e) => {
    const scroller = e.target;
    if (scroller && scroller !== document && scroller !== window) {
      // Inner scroll pane: its content moved relative to the viewport
      if (version > 0 && !isInsideGlass(scroller)) {
        scheduleCapture(48);
        settleCapture();
      }
      return;
    }
    const dy = Math.abs((window.scrollY || 0) - capturedScrollY);
    // Never block scroll with a synchronous DOM walk; throttle via scheduleCapture.
    if (dy > overscanY * 0.65) scheduleCapture(48);
    settleCapture();
  };

  if (isBrowser) {
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('glg:seedchange', onSeedChange);
    document.addEventListener('load', onMediaLoad, true);
    document.addEventListener('loadeddata', onMediaLoad, true);
    document.addEventListener('transitionend', onMotionEnd, { passive: true });
    document.addEventListener('animationend', onMotionEnd, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.fonts?.addEventListener?.('loadingdone', onFontsLoaded);

    if (typeof MutationObserver !== 'undefined') {
      themeObserver = new MutationObserver(() => scheduleCapture(16));
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme', 'data-glg-seed', 'class', 'style'],
      });

      // Observe from <html> so the watch survives routers that replace <body>
      treeObserver = new MutationObserver((mutations) => {
        if (version === 0 || dirty) return;
        for (let i = 0; i < Math.min(mutations.length, 24); i += 1) {
          const m = mutations[i];
          if (m.target === document.documentElement && m.type === 'attributes') continue;
          if (m.type === 'childList' && isGlassOnlyMutation(m)) continue;
          if (isNearGlass(m.target)) {
            scheduleCapture(32);
            return;
          }
        }
      });
      treeObserver.observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'src', 'srcset', 'hidden', 'open', 'data-theme', 'd', 'fill'],
      });
    }
  }

  const api = {
    get canvas() {
      return canvas;
    },
    get width() {
      return viewportWidth;
    },
    get height() {
      return viewportHeight;
    },
    get overscanY() {
      return overscanY;
    },
    get scale() {
      return scale;
    },
    get version() {
      return version;
    },
    get capturedScrollX() {
      return capturedScrollX;
    },
    get capturedScrollY() {
      return capturedScrollY;
    },
    get lastCaptureMs() {
      return lastCaptureMs;
    },
    capture,
    setSurfaceRectsProvider(fn) {
      surfaceRectsProvider = typeof fn === 'function' ? fn : null;
    },
    invalidate(immediate = false) {
      dirty = true;
      if (immediate) return capture();
      scheduleCapture(16);
      return version;
    },
    sampleElementBackdrop,
    getTextureSource() {
      if (version === 0) capture();
      return canvas;
    },
    subscribe(fn) {
      if (typeof fn === 'function') listeners.add(fn);
      return () => listeners.delete(fn);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (pendingTimer !== null) {
        window.clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      if (scrollSettleTimer !== null) {
        window.clearTimeout(scrollSettleTimer);
        scrollSettleTimer = null;
      }
      if (isBrowser) {
        window.removeEventListener('resize', onResize);
        document.removeEventListener('scroll', onScroll, { capture: true });
        window.removeEventListener('glg:seedchange', onSeedChange);
        document.removeEventListener('load', onMediaLoad, true);
        document.removeEventListener('loadeddata', onMediaLoad, true);
        document.removeEventListener('transitionend', onMotionEnd);
        document.removeEventListener('animationend', onMotionEnd);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        document.fonts?.removeEventListener?.('loadingdone', onFontsLoaded);
      }
      themeObserver?.disconnect();
      treeObserver?.disconnect();
      themeObserver = null;
      treeObserver = null;
      listeners.clear();
      surfaceRectsProvider = null;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (singletonSnapshotter === api) {
        singletonSnapshotter = null;
      }
    },
  };

  return api;
}

/**
 * Returns the shared singleton backdrop snapshotter.
 */
export function getBackdropSnapshotter() {
  if (!singletonSnapshotter) {
    singletonSnapshotter = createBackdropSnapshotter();
  }
  return singletonSnapshotter;
}

/**
 * Marks the live DOM backdrop snapshot dirty and triggers a re-capture + WebGL2 upload.
 * @param {boolean} [immediate=false]
 */
export function invalidateBackdrop(immediate = false) {
  if (!singletonSnapshotter) return 0;
  return singletonSnapshotter.invalidate(immediate);
}

/**
 * Samples the underlying backdrop behind `el` for ambient rim mirroring & adaptive light/dark tone.
 * @param {HTMLElement} el
 * @returns {{ luminance: number, tone: 'light' | 'dark', ambientRgb: [number, number, number], borderHex: string }}
 */
export function sampleElementBackdrop(el) {
  return getBackdropSnapshotter().sampleElementBackdrop(el);
}
