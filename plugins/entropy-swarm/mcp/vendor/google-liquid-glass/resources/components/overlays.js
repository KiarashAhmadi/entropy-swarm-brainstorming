/**
 * Google Liquid Glass — Phase 2C: Overlays & Transitions Component Kit
 *
 * Zero-dependency, framework-agnostic ES module implementing:
 *  1. GlassPopup        — Unified anchored overlay engine + SDF liquid neck stretch
 *  2. GlassSelect       — Verb: Choose (combobox/listbox + liquid neck stretch + typeahead)
 *  3. GlassDropdownMenu — Verb: Command (roving menu + shortcuts + destructive items)
 *  4. GlassPopover      — Verb: Unfold (rich contextual panel + focus management)
 *  5. GlassMenu         — Verb: Command / Context (right-click/Shift+F10 + cascading submenus)
 *  6. GlassDialog       — Verb: Rise (M3 28px modal + trailing-right sentence-case verbs)
 *  7. GlassAccordion    — Verb: Expand (parting tonal cards morphing into elevated glass)
 *  8. GlassToaster      — Verb: Arrive (stacking spring queue + hover fan-out + page-lean)
 *  9. GlassCarousel     — Verb: Browse (spring-snapping drag carousel + refractive controls)
 * 10. sweepPage         — Verb: Sweep (4-color Google optical liquid-glass page transition)
 * 11. initOverlays      — Declarative auto-mounter returning cleanup()
 *
 * Google Material 3 Expressive × Calibrated Optical Glass (WCAG AA >= 4.5:1)
 */

import {
  registerGlassSurface,
  linkGlassPair,
  attachFluidPhysics,
  attachGlassRipple,
  createSpring,
  SPRING_PRESETS,
  triggerPageLean,
  createFocusTrap,
  attachRovingTabindex,
  attachDismissable,
  prefersReducedMotion,
  prefersReducedTransparency,
  announce,
  uid,
} from '../core/index.js';

/* ==========================================================================
   Shared Defensive Helpers (SSR-safe, 0% Idle RAF, Core Contract Adapters)
   ========================================================================== */

const isBrowser = () => typeof window !== 'undefined' && typeof document !== 'undefined';

function resolveEl(target) {
  if (!isBrowser()) return null;
  if (!target) return null;
  if (typeof target === 'string') return document.querySelector(target);
  return target instanceof Element ? target : null;
}

function safeCall(fn, ...args) {
  if (typeof fn !== 'function') return undefined;
  try {
    return fn(...args);
  } catch {
    return undefined;
  }
}

function safeCleanup(handle) {
  if (!handle) return;
  try {
    if (typeof handle === 'function') handle();
    else if (typeof handle.destroy === 'function') handle.destroy();
    else if (typeof handle.deactivate === 'function') handle.deactivate();
    else if (typeof handle.disconnect === 'function') handle.disconnect();
  } catch {
    // Ignore teardown errors on already detached nodes
  }
}

function safeReducedMotion() {
  try {
    return Boolean(prefersReducedMotion?.());
  } catch {
    return false;
  }
}

function safeReducedTransparency() {
  try {
    return Boolean(prefersReducedTransparency?.());
  } catch {
    return false;
  }
}

function safeUid(prefix = 'glg') {
  try {
    const generated = uid?.(prefix);
    if (generated) return generated;
  } catch {
    // fallback below
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function safeAnnounce(message, politeness = 'polite') {
  if (!message || !isBrowser()) return;
  try {
    announce?.(message, politeness);
  } catch {
    // Ignore if live region unavailable
  }
}

function safeRegisterSurface(el, opts = {}) {
  const noop = {
    id: null,
    update() {},
    setPair() {},
    setStretch() {},
    pulse() {},
    setTone() {},
    destroy() {},
  };
  if (!el || !isBrowser() || safeReducedTransparency()) return noop;
  try {
    const handle = registerGlassSurface?.(el, opts);
    if (!handle || typeof handle !== 'object') return noop;
    return {
      id: handle.id ?? null,
      update: (...a) => safeCall(handle.update, ...a),
      setPair: (...a) => safeCall(handle.setPair, ...a),
      setStretch: (...a) => safeCall(handle.setStretch, ...a),
      pulse: (...a) => safeCall(handle.pulse, ...a),
      setTone: (...a) => safeCall(handle.setTone, ...a),
      destroy: () => safeCall(handle.destroy),
    };
  } catch {
    return noop;
  }
}

function safeLinkPair(elA, elB, opts = {}) {
  if (!elA || !elB || !isBrowser() || safeReducedTransparency()) return () => {};
  try {
    const unlink = linkGlassPair?.(elA, elB, opts);
    return () => safeCleanup(unlink);
  } catch {
    return () => {};
  }
}

function safeAttachFluid(el, opts = {}) {
  if (!el || !isBrowser()) return () => {};
  try {
    const cleanup = attachFluidPhysics?.(el, opts);
    return () => safeCleanup(cleanup);
  } catch {
    return () => {};
  }
}

function safeAttachRipple(el) {
  if (!el || !isBrowser()) return () => {};
  try {
    const cleanup = attachGlassRipple?.(el);
    return () => safeCleanup(cleanup);
  } catch {
    return () => {};
  }
}

function safeCreateFocusTrap(container, opts = {}) {
  const noop = { activate() {}, deactivate() {} };
  if (!container || !isBrowser()) return noop;
  try {
    const trap = createFocusTrap?.(container, opts);
    if (trap && typeof trap.activate === 'function') {
      return {
        activate: () => safeCall(trap.activate),
        deactivate: () => safeCall(trap.deactivate),
      };
    }
  } catch {
    // Fallback noop
  }
  return noop;
}

function safeAttachRoving(container, selector, opts = {}) {
  if (!container || !isBrowser()) return () => {};
  try {
    const cleanup = attachRovingTabindex?.(container, selector, opts);
    return () => safeCleanup(cleanup);
  } catch {
    return () => {};
  }
}

function safeAttachDismissable(el, onDismiss, opts = {}) {
  if (!el || !isBrowser()) return () => {};
  try {
    const cleanup = attachDismissable?.(el, onDismiss, opts);
    if (typeof cleanup === 'function') return cleanup;
  } catch {
    // Fall through to local fallback
  }

  // Defensive local fallback if core returns nothing
  const resolveIgnored = () => {
    const list = [];
    if (opts.triggerEl) list.push(opts.triggerEl);
    const raw = opts.ignoreElements || opts.ignore || [];
    for (const entry of raw) {
      const val = typeof entry === 'function' ? entry() : entry;
      if (Array.isArray(val)) list.push(...val);
      else if (val) list.push(val);
    }
    return list;
  };
  const onPointerDown = (e) => {
    if (opts.outsideClick === false) return;
    if (el.contains(e.target)) return;
    if (resolveIgnored().some((node) => node === e.target || node.contains?.(e.target))) return;
    onDismiss?.('outside', e);
  };
  const onKeyDown = (e) => {
    if (opts.escape === false) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      onDismiss?.('escape', e);
    }
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  return () => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
  };
}

function safePageLean(el, dir = 'right', strength = 0.35) {
  if (!el || !isBrowser() || safeReducedMotion()) return;
  try {
    triggerPageLean?.(el, dir, strength);
  } catch {
    // Ignore if unavailable
  }
}

function resolveSpringConfig(config = {}) {
  const presetKey = config.preset || 'spatialDefault';
  const presets = SPRING_PRESETS || {};
  const fromPreset =
    presets[presetKey] ||
    presets.fluid?.spatial ||
    presets.spatialDefault ||
    presets.default ||
    null;

  const stiffness = Number(config.stiffness ?? fromPreset?.stiffness ?? 380);
  const damping = Number(config.damping ?? fromPreset?.damping ?? 28);
  const mass = Number(config.mass ?? fromPreset?.mass ?? 1);
  return { stiffness, damping, mass };
}

/**
 * Demand-driven spring animation (0% idle RAF — stops immediately on settle).
 * Shares `core/physics.js`'s zero-idle RAF scheduler via `createSpring` + `SPRING_PRESETS`.
 */
function runSpringAnimation({
  from,
  to,
  velocity = 0,
  stiffness,
  damping,
  mass,
  preset = 'spatialDefault',
  precision = 0.002,
  onUpdate,
  onComplete,
}) {
  if (!isBrowser() || safeReducedMotion() || typeof requestAnimationFrame !== 'function') {
    onUpdate?.(to, 0);
    onComplete?.();
    return () => {};
  }

  const cfg = resolveSpringConfig({ stiffness, damping, mass, preset });
  let cancelled = false;

  // Primary path: use core/physics.js shared zero-idle RAF spring driver directly
  try {
    const coreSpring = createSpring?.(from, {
      stiffness: cfg.stiffness,
      damping: cfg.damping,
      mass: cfg.mass,
      precision,
      onUpdate: (v, vel) => {
        if (!cancelled) onUpdate?.(v, vel);
      },
      onRest: () => {
        if (!cancelled) onComplete?.();
      },
    });
    if (coreSpring && typeof coreSpring.set === 'function' && typeof coreSpring.destroy === 'function') {
      if (velocity && typeof coreSpring.impulse === 'function') {
        coreSpring.impulse(velocity);
      }
      coreSpring.set(to);
      return () => {
        cancelled = true;
        coreSpring.destroy();
      };
    }
  } catch {
    // Fall through to local sub-stepped harmonic solver
  }

  // Fallback path: local semi-implicit Euler harmonic spring solver
  let value = from;
  let vel = velocity;
  let rafId = 0;
  let lastTime = performance.now();

  const tick = (now) => {
    if (cancelled) return;
    const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    const subSteps = Math.max(1, Math.ceil(rawDt / 0.008));
    const dt = rawDt / subSteps;
    for (let i = 0; i < subSteps; i += 1) {
      const force = -cfg.stiffness * (value - to);
      const dampForce = -cfg.damping * vel;
      const accel = (force + dampForce) / cfg.mass;
      vel += accel * dt;
      value += vel * dt;
    }

    if (Math.abs(to - value) <= precision && Math.abs(vel) <= precision * 10) {
      value = to;
      vel = 0;
      onUpdate?.(to, 0);
      rafId = 0;
      onComplete?.();
      return;
    }

    onUpdate?.(value, vel);
    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
  return () => {
    cancelled = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };
}

function createIcon(name, className = '') {
  const span = document.createElement('span');
  span.className = className ? `material-symbols-rounded ${className}` : 'material-symbols-rounded';
  span.setAttribute('aria-hidden', 'true');
  span.textContent = name;
  return span;
}

function emitEvent(el, name, detail = {}) {
  if (!el || !isBrowser()) return true;
  const ev = new CustomEvent(name, { bubbles: true, cancelable: true, detail });
  return el.dispatchEvent(ev);
}

function applySlotContent(container, content) {
  if (!container || content == null) return;
  if (typeof Node !== 'undefined' && content instanceof Node) {
    container.replaceChildren(content);
  } else {
    container.textContent = String(content);
  }
}

function getFocusableElements(root) {
  if (!root || !isBrowser()) return [];
  const selector = [
    'a[href]',
    'button:not([disabled]):not([aria-disabled="true"])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  return Array.from(root.querySelectorAll(selector)).filter((el) => {
    const style = window.getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  });
}

function isVirtualPoint(anchor) {
  return Boolean(
    anchor &&
      typeof anchor === 'object' &&
      !(typeof Element !== 'undefined' && anchor instanceof Element) &&
      typeof anchor.x === 'number' &&
      typeof anchor.y === 'number'
  );
}

function getAnchorRect(anchor) {
  if (!anchor) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  if (isVirtualPoint(anchor)) {
    const w = anchor.width || 0;
    const h = anchor.height || 0;
    return {
      left: anchor.x,
      top: anchor.y,
      right: anchor.x + w,
      bottom: anchor.y + h,
      width: w,
      height: h,
    };
  }
  if (typeof anchor.getBoundingClientRect === 'function') {
    const r = anchor.getBoundingClientRect();
    return {
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
    };
  }
  return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
}

/* ==========================================================================
   1. GlassPopup — Unified Anchored Overlay Engine (+ SDF Liquid Neck Stretch)
   ========================================================================== */

const POPUP_SIDES = ['top', 'bottom', 'left', 'right'];
const OPPOSITE_SIDE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

export class GlassPopup {
  static mount(el, opts = {}) {
    return new GlassPopup(resolveEl(el), opts);
  }

  static create(opts = {}) {
    if (!isBrowser()) throw new Error('GlassPopup.create requires a browser DOM.');
    const root = document.createElement('div');
    root.className = 'glg-popup-root';
    root.dataset.glgComponent = 'popup';

    let trigger = opts.trigger || opts.anchor || null;
    if (!trigger && opts.triggerLabel) {
      trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'glg-btn glg-btn-tonal';
      trigger.dataset.glgPopupTrigger = '';
      trigger.textContent = opts.triggerLabel;
      root.appendChild(trigger);
    }

    const surface = document.createElement('div');
    surface.className = `glg-popup-surface glg-glass-overlay${opts.className ? ` ${opts.className}` : ''}`;
    surface.dataset.glgPopupSurface = '';
    if (opts.role) surface.setAttribute('role', opts.role);
    if (opts.content != null) applySlotContent(surface, opts.content);
    root.appendChild(surface);

    if (opts.parent) opts.parent.appendChild(root);
    return new GlassPopup(root, { ...opts, anchor: trigger || opts.anchor, surface });
  }

  constructor(el, opts = {}) {
    this.el = resolveEl(el);
    this.opts = {
      placement: 'bottom-start',
      offset: 8,
      viewportPadding: 12,
      flip: true,
      shift: true,
      matchWidth: false,
      triggerMode: 'click',
      openDelay: 80,
      closeDelay: 140,
      dismissOnOutside: true,
      dismissOnEscape: true,
      restoreFocus: true,
      portal: true,
      liquidNeck: false,
      neckStrength: 0.78,
      zIndex: null,
      ...opts,
    };

    // Determine trigger/anchor and floating surface
    const foundTrigger = this.el?.querySelector?.('[data-glg-popup-trigger]') || null;
    const foundSurface = this.el?.querySelector?.('[data-glg-popup-surface]') || null;

    this.anchor = this.opts.anchor || this.opts.trigger || foundTrigger || null;
    this.surface = this.opts.surface || foundSurface || this.el;
    this._virtualAnchor = null;

    this._open = false;
    this._destroyed = false;
    this._previousFocus = null;
    this._resolvedPlacement = this.opts.placement;
    this._originalParent = null;
    this._originalNextSibling = null;
    this._portaled = false;
    this._neckEl = null;

    this._cleanups = [];
    this._openCleanups = [];
    this._unlinkPair = () => {};
    this._cancelStretchSpring = () => {};
    this._closeTimer = 0;
    this._hoverOpenTimer = 0;
    this._hoverCloseTimer = 0;
    this._surfaceHandle = null;

    if (this.surface && isBrowser()) {
      this._initSurface();
      this._bindTrigger();
    }
  }

  get isOpen() {
    return this._open;
  }

  _initSurface() {
    this.surface.classList.add('glg-popup-surface');
    if (!this.surface.id) this.surface.id = safeUid('glg-popup');
    if (this.opts.role && !this.surface.getAttribute('role')) {
      this.surface.setAttribute('role', this.opts.role);
    }
    if (this.opts.zIndex != null) {
      this.surface.style.zIndex = String(this.opts.zIndex);
    }
    this.surface.dataset.glgOpen = 'false';
    this.surface.setAttribute('aria-hidden', 'true');
  }

  _bindTrigger() {
    if (!this.anchor || isVirtualPoint(this.anchor)) return;
    const mode = this.opts.triggerMode;
    if (mode === 'manual') return;

    if (mode === 'click') {
      const onClick = (e) => {
        if (this.anchor.disabled || this.anchor.getAttribute('aria-disabled') === 'true') return;
        e.preventDefault();
        this.toggle();
      };
      this.anchor.addEventListener('click', onClick);
      this._cleanups.push(() => this.anchor.removeEventListener('click', onClick));
    } else if (mode === 'hover') {
      const scheduleOpen = () => {
        clearTimeout(this._hoverCloseTimer);
        this._hoverOpenTimer = window.setTimeout(() => this.open(), this.opts.openDelay);
      };
      const scheduleClose = () => {
        clearTimeout(this._hoverOpenTimer);
        this._hoverCloseTimer = window.setTimeout(
          () => this.close({ restoreFocus: false }),
          this.opts.closeDelay
        );
      };
      this.anchor.addEventListener('pointerenter', scheduleOpen);
      this.anchor.addEventListener('pointerleave', scheduleClose);
      this.surface.addEventListener('pointerenter', scheduleOpen);
      this.surface.addEventListener('pointerleave', scheduleClose);
      this._cleanups.push(() => {
        this.anchor.removeEventListener('pointerenter', scheduleOpen);
        this.anchor.removeEventListener('pointerleave', scheduleClose);
        this.surface.removeEventListener('pointerenter', scheduleOpen);
        this.surface.removeEventListener('pointerleave', scheduleClose);
      });
    } else if (mode === 'focus') {
      const onFocus = () => this.open();
      const onBlur = (e) => {
        const next = e.relatedTarget;
        if (next && (this.surface.contains(next) || this.anchor.contains(next))) return;
        this.close({ restoreFocus: false });
      };
      this.anchor.addEventListener('focus', onFocus);
      this.anchor.addEventListener('blur', onBlur);
      this._cleanups.push(() => {
        this.anchor.removeEventListener('focus', onFocus);
        this.anchor.removeEventListener('blur', onBlur);
      });
    }
  }

  setAnchor(anchor) {
    this.anchor = anchor;
    if (this._open) this.reposition();
  }

  _portalIn() {
    if (!this.opts.portal || this._portaled || !this.surface || !document.body) return;
    if (this.surface.parentNode !== document.body) {
      this._originalParent = this.surface.parentNode;
      this._originalNextSibling = this.surface.nextSibling;
      document.body.appendChild(this.surface);
      this._portaled = true;
    }
  }

  _portalOut() {
    if (!this._portaled || !this.surface) return;
    if (this._originalParent && this._originalParent.isConnected) {
      this._originalParent.insertBefore(this.surface, this._originalNextSibling);
    }
    this._portaled = false;
  }

  _ensureNeckEl() {
    if (!this.opts.liquidNeck || !isBrowser() || safeReducedMotion()) return null;
    if (this._neckEl && this._neckEl.isConnected) return this._neckEl;

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'glg-popup-neck');
    svg.setAttribute('aria-hidden', 'true');
    svg.dataset.glgOpen = 'false';

    const fillPath = document.createElementNS(svgNS, 'path');
    fillPath.setAttribute('class', 'glg-popup-neck-fill');
    const rimPath = document.createElementNS(svgNS, 'path');
    rimPath.setAttribute('class', 'glg-popup-neck-rim');

    svg.appendChild(fillPath);
    svg.appendChild(rimPath);
    if (this.opts.zIndex != null) {
      svg.style.zIndex = String(Number(this.opts.zIndex) - 1);
    }
    document.body.appendChild(svg);
    this._neckEl = svg;
    return svg;
  }

  _updateNeckGeometry(anchorRect, surfaceX, surfaceY, surfaceW, surfaceH, side) {
    if (!this._neckEl || isVirtualPoint(this._virtualAnchor || this.anchor)) return;
    const svg = this._neckEl;
    const fillPath = svg.querySelector('.glg-popup-neck-fill');
    const rimPath = svg.querySelector('.glg-popup-neck-rim');
    if (!fillPath || !rimPath) return;

    const overlap = 4;
    if (side === 'bottom' || side === 'top') {
      const minX = Math.max(anchorRect.left + 8, surfaceX + 10);
      const maxX = Math.min(anchorRect.right - 8, surfaceX + surfaceW - 10);
      const neckW = Math.max(24, Math.min(72, maxX - minX));
      const cx = (Math.max(anchorRect.left, surfaceX) + Math.min(anchorRect.right, surfaceX + surfaceW)) / 2;
      const left = Math.round(cx - neckW / 2);

      const topY = side === 'bottom' ? anchorRect.bottom - overlap : surfaceY + surfaceH - overlap;
      const botY = side === 'bottom' ? surfaceY + overlap : anchorRect.top + overlap;
      const neckH = Math.max(8, Math.round(botY - topY));

      svg.style.left = `${left}px`;
      svg.style.top = `${Math.round(topY)}px`;
      svg.setAttribute('width', String(Math.round(neckW)));
      svg.setAttribute('height', String(neckH));
      svg.setAttribute('viewBox', `0 0 ${Math.round(neckW)} ${neckH}`);

      const w = Math.round(neckW);
      const h = neckH;
      const pinch = Math.min(w * 0.24, 14);
      const d = `M 0 0 C ${pinch} ${h * 0.45}, ${pinch} ${h * 0.55}, 0 ${h} L ${w} ${h} C ${w - pinch} ${h * 0.55}, ${w - pinch} ${h * 0.45}, ${w} 0 Z`;
      fillPath.setAttribute('d', d);
      rimPath.setAttribute('d', `M 2 1 C ${pinch + 1} ${h * 0.45}, ${pinch + 1} ${h * 0.55}, 2 ${h - 1}`);
    } else {
      const minY = Math.max(anchorRect.top + 8, surfaceY + 10);
      const maxY = Math.min(anchorRect.bottom - 8, surfaceY + surfaceH - 10);
      const neckH = Math.max(24, Math.min(64, maxY - minY));
      const cy = (Math.max(anchorRect.top, surfaceY) + Math.min(anchorRect.bottom, surfaceY + surfaceH)) / 2;
      const top = Math.round(cy - neckH / 2);

      const leftX = side === 'right' ? anchorRect.right - overlap : surfaceX + surfaceW - overlap;
      const rightX = side === 'right' ? surfaceX + overlap : anchorRect.left + overlap;
      const neckW = Math.max(8, Math.round(rightX - leftX));

      svg.style.left = `${Math.round(leftX)}px`;
      svg.style.top = `${top}px`;
      svg.setAttribute('width', String(neckW));
      svg.setAttribute('height', String(Math.round(neckH)));
      svg.setAttribute('viewBox', `0 0 ${neckW} ${Math.round(neckH)}`);

      const w = neckW;
      const h = Math.round(neckH);
      const pinch = Math.min(h * 0.24, 12);
      const d = `M 0 0 C ${w * 0.45} ${pinch}, ${w * 0.55} ${pinch}, ${w} 0 L ${w} ${h} C ${w * 0.55} ${h - pinch}, ${w * 0.45} ${h - pinch}, 0 ${h} Z`;
      fillPath.setAttribute('d', d);
      rimPath.setAttribute('d', `M 1 2 C ${w * 0.45} ${pinch + 1}, ${w * 0.55} ${pinch + 1}, ${w - 1} 2`);
    }
  }

  _removeNeckEl() {
    if (this._neckEl) {
      this._neckEl.remove();
      this._neckEl = null;
    }
  }

  reposition() {
    if (!this.surface || !isBrowser()) return;
    const activeAnchor = this._virtualAnchor || this.anchor;
    const anchorRect = getAnchorRect(activeAnchor);

    if (this.opts.matchWidth && anchorRect.width > 0) {
      this.surface.style.minWidth = `${Math.round(anchorRect.width)}px`;
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = this.opts.viewportPadding;
    const offset = this.opts.offset;

    const surfaceW = this.surface.offsetWidth || 220;
    const surfaceH = this.surface.offsetHeight || 160;

    const [rawSide, rawAlign = 'center'] = String(this.opts.placement || 'bottom-start').split('-');
    let side = POPUP_SIDES.includes(rawSide) ? rawSide : 'bottom';
    let align = rawAlign;

    // Collision flipping on primary axis
    if (this.opts.flip) {
      const space = {
        top: anchorRect.top - pad,
        bottom: vh - anchorRect.bottom - pad,
        left: anchorRect.left - pad,
        right: vw - anchorRect.right - pad,
      };
      if (side === 'bottom' && space.bottom < surfaceH + offset && space.top > space.bottom) {
        side = 'top';
      } else if (side === 'top' && space.top < surfaceH + offset && space.bottom > space.top) {
        side = 'bottom';
      } else if (side === 'right' && space.right < surfaceW + offset && space.left > space.right) {
        side = 'left';
      } else if (side === 'left' && space.left < surfaceW + offset && space.right > space.left) {
        side = 'right';
      }
    }

    // Cross-axis alignment flip if needed
    const computeCoords = (s, a) => {
      let x = 0;
      let y = 0;
      if (s === 'bottom') y = anchorRect.bottom + offset;
      else if (s === 'top') y = anchorRect.top - surfaceH - offset;
      else if (s === 'right') x = anchorRect.right + offset;
      else if (s === 'left') x = anchorRect.left - surfaceW - offset;

      if (s === 'top' || s === 'bottom') {
        if (a === 'start') x = anchorRect.left;
        else if (a === 'end') x = anchorRect.right - surfaceW;
        else x = anchorRect.left + (anchorRect.width - surfaceW) / 2;
      } else {
        if (a === 'start') y = anchorRect.top;
        else if (a === 'end') y = anchorRect.bottom - surfaceH;
        else y = anchorRect.top + (anchorRect.height - surfaceH) / 2;
      }
      return { x, y };
    };

    let { x, y } = computeCoords(side, align);

    if (this.opts.flip) {
      if ((side === 'top' || side === 'bottom') && align === 'start' && x + surfaceW > vw - pad) {
        const alt = computeCoords(side, 'end');
        if (alt.x >= pad) {
          align = 'end';
          x = alt.x;
        }
      } else if ((side === 'top' || side === 'bottom') && align === 'end' && x < pad) {
        const alt = computeCoords(side, 'start');
        if (alt.x + surfaceW <= vw - pad) {
          align = 'start';
          x = alt.x;
        }
      }
    }

    // Viewport clamping (shift)
    if (this.opts.shift) {
      x = Math.max(pad, Math.min(x, vw - surfaceW - pad));
      y = Math.max(pad, Math.min(y, vh - surfaceH - pad));
    }

    this._resolvedPlacement = align === 'center' ? side : `${side}-${align}`;

    // Compute transform origin right at anchor center projection
    const originX = Math.max(
      12,
      Math.min(surfaceW - 12, anchorRect.left + anchorRect.width / 2 - x)
    );
    const originY =
      side === 'bottom' ? 0 : side === 'top' ? surfaceH : Math.max(12, Math.min(surfaceH - 12, anchorRect.top + anchorRect.height / 2 - y));

    this.surface.dataset.glgPlacement = this._resolvedPlacement;
    this.surface.dataset.glgSide = side;
    this.surface.style.setProperty('--glg-popup-x', `${Math.round(x)}px`);
    this.surface.style.setProperty('--glg-popup-y', `${Math.round(y)}px`);
    this.surface.style.setProperty('--glg-origin-x', `${Math.round(originX)}px`);
    this.surface.style.setProperty('--glg-origin-y', `${Math.round(originY)}px`);

    if (this.opts.liquidNeck && this._open) {
      this._updateNeckGeometry(anchorRect, x, y, surfaceW, surfaceH, side);
    }

    this._surfaceHandle?.update?.();
    this.opts.onPosition?.({ x, y, placement: this._resolvedPlacement, side });
  }

  open(virtualPoint = null) {
    if (this._destroyed || !this.surface || !isBrowser()) return;
    clearTimeout(this._closeTimer);
    clearTimeout(this._hoverOpenTimer);
    clearTimeout(this._hoverCloseTimer);

    if (virtualPoint && isVirtualPoint(virtualPoint)) {
      this._virtualAnchor = virtualPoint;
    } else if (!virtualPoint) {
      this._virtualAnchor = null;
    }

    const wasOpen = this._open;
    this._previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    this._portalIn();
    this._open = true;

    if (this.opts.liquidNeck && !this._virtualAnchor && this.anchor instanceof Element) {
      this._ensureNeckEl();
    }

    this.surface.setAttribute('aria-hidden', 'false');
    if (this.anchor instanceof Element) {
      this.anchor.setAttribute('aria-expanded', 'true');
    }

    this.reposition();

    // Register WebGL2 glass surface on open so closed overlays consume 0 GPU
    if (!this._surfaceHandle) {
      this._surfaceHandle = safeRegisterSurface(this.surface, {
        variant: 'overlay',
        blur: 22,
        dispersion: 0.08,
        elevation: 3,
      });
    }

    // SDF Liquid Neck Stretch via core linkGlassPair + spring stretch easing
    if (this.opts.liquidNeck && !this._virtualAnchor && this.anchor instanceof Element) {
      this._unlinkPair();
      this._unlinkPair = safeLinkPair(this.anchor, this.surface, {
        k: 26,
        strength: this.opts.neckStrength,
        maxDistance: 56,
      });
      const side = this.surface.dataset.glgSide || 'bottom';
      const sx = side === 'right' ? 0.34 : side === 'left' ? -0.34 : 0;
      const sy = side === 'bottom' ? 0.36 : side === 'top' ? -0.36 : 0;
      this._cancelStretchSpring();
      this._cancelStretchSpring = runSpringAnimation({
        from: 1,
        to: 0,
        stiffness: 420,
        damping: 26,
        onUpdate: (t) => {
          this._surfaceHandle?.setStretch?.(sx * t, sy * t);
        },
      });
    }

    // Trigger spatial spring entrance on next paint frame if just opened
    if (!wasOpen) {
      // Force layout before toggling open attribute for reliable CSS transitions
      void this.surface.offsetWidth;
      this.surface.dataset.glgOpen = 'true';
      if (this._neckEl) this._neckEl.dataset.glgOpen = 'true';

      // Reposition listeners + dismissable
      const onViewportChange = () => this.reposition();
      window.addEventListener('scroll', onViewportChange, true);
      window.addEventListener('resize', onViewportChange, { passive: true });
      this._openCleanups.push(() => {
        window.removeEventListener('scroll', onViewportChange, true);
        window.removeEventListener('resize', onViewportChange);
      });

      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => this.reposition());
        ro.observe(this.surface);
        if (this.anchor instanceof Element) ro.observe(this.anchor);
        this._openCleanups.push(() => ro.disconnect());
      }

      if (this.opts.dismissOnOutside || this.opts.dismissOnEscape) {
        const extraIgnore =
          typeof this.opts.ignoreDismiss === 'function'
            ? this.opts.ignoreDismiss()
            : Array.isArray(this.opts.ignoreDismiss)
              ? this.opts.ignoreDismiss
              : [];
        const ignore = [
          ...(this.anchor instanceof Element ? [this.anchor] : []),
          ...extraIgnore,
        ];
        const dismissCleanup = safeAttachDismissable(
          this.surface,
          (reason) => {
            this.close({
              reason: reason || 'dismiss',
              restoreFocus: reason === 'escape',
            });
          },
          {
            escape: this.opts.dismissOnEscape,
            outsideClick: this.opts.dismissOnOutside,
            triggerEl: this.anchor instanceof Element ? this.anchor : null,
            ignoreElements: ignore,
          }
        );
        this._openCleanups.push(dismissCleanup);
      }

      emitEvent(this.surface, 'glg:open', { popup: this, placement: this._resolvedPlacement });
      this.opts.onOpen?.(this);
    }
  }

  close(closeOpts = {}) {
    if (!this._open || !this.surface) return;
    const { reason = 'programmatic', restoreFocus = this.opts.restoreFocus } = closeOpts;
    this._open = false;

    this._openCleanups.splice(0).forEach(safeCleanup);
    this._cancelStretchSpring();

    // Subtle liquid retraction stretch before releasing pair
    if (this.opts.liquidNeck && this._surfaceHandle && !safeReducedMotion()) {
      const side = this.surface.dataset.glgSide || 'bottom';
      const sy = side === 'bottom' ? -0.18 : side === 'top' ? 0.18 : 0;
      const sx = side === 'right' ? -0.18 : side === 'left' ? 0.18 : 0;
      this._surfaceHandle.setStretch?.(sx, sy);
    }

    this.surface.dataset.glgOpen = 'false';
    this.surface.setAttribute('aria-hidden', 'true');
    if (this._neckEl) this._neckEl.dataset.glgOpen = 'false';
    if (this.anchor instanceof Element) {
      this.anchor.setAttribute('aria-expanded', 'false');
    }

    const finishClose = () => {
      if (this._open) return;
      this._unlinkPair();
      this._unlinkPair = () => {};
      this._removeNeckEl();
      if (this._surfaceHandle) {
        this._surfaceHandle.destroy();
        this._surfaceHandle = null;
      }
      this._portalOut();
    };

    const delay = safeReducedMotion() ? 0 : 180;
    if (delay === 0) finishClose();
    else this._closeTimer = window.setTimeout(finishClose, delay);

    if (restoreFocus) {
      const target =
        this.anchor instanceof HTMLElement
          ? this.anchor
          : this._previousFocus && this._previousFocus.isConnected
            ? this._previousFocus
            : null;
      if (target && typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
      }
    }

    emitEvent(this.surface, 'glg:close', { popup: this, reason });
    this.opts.onClose?.(this, reason);
  }

  toggle() {
    if (this._open) this.close({ reason: 'toggle', restoreFocus: true });
    else this.open();
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    clearTimeout(this._closeTimer);
    clearTimeout(this._hoverOpenTimer);
    clearTimeout(this._hoverCloseTimer);
    this._cancelStretchSpring();
    this._openCleanups.splice(0).forEach(safeCleanup);
    this._cleanups.splice(0).forEach(safeCleanup);
    this._unlinkPair();
    this._unlinkPair = () => {};
    this._removeNeckEl();
    if (this._surfaceHandle) {
      this._surfaceHandle.destroy();
      this._surfaceHandle = null;
    }
    this._portalOut();
    this._open = false;
  }
}

/* ==========================================================================
   2. GlassSelect (Verb: Choose) — Built on GlassPopup + Liquid Neck Stretch
   ========================================================================== */

export class GlassSelect {
  static mount(el, opts = {}) {
    return new GlassSelect(resolveEl(el), opts);
  }

  static create(opts = {}) {
    if (!isBrowser()) throw new Error('GlassSelect.create requires a browser DOM.');
    const root = document.createElement('div');
    root.className = `glg-select${opts.size === 'sm' ? ' glg-select-sm' : opts.size === 'lg' ? ' glg-select-lg' : ''}`;
    root.dataset.glgComponent = 'select';

    if (opts.label) {
      const labelEl = document.createElement('span');
      labelEl.className = 'glg-select-label';
      labelEl.id = safeUid('glg-select-lbl');
      labelEl.textContent = opts.label;
      root.appendChild(labelEl);
    }

    if (opts.parent) opts.parent.appendChild(root);
    return new GlassSelect(root, opts);
  }

  constructor(el, opts = {}) {
    this.el = resolveEl(el);
    this.opts = {
      placeholder: 'Select an option',
      placement: 'bottom-start',
      liquidNeck: true,
      disabled: false,
      options: null,
      value: undefined,
      name: '',
      ...opts,
    };

    this._cleanups = [];
    this._optionCleanups = [];
    this._options = [];
    this._value = null;
    this._highlightedIndex = -1;
    this._typeahead = '';
    this._typeaheadTimer = 0;
    this._destroyed = false;

    if (this.el && isBrowser()) {
      this._setup();
    }
  }

  _setup() {
    this.el.classList.add('glg-select');

    // Enhance native <select> if present inside container
    this._nativeSelect = this.el.querySelector('select');
    if (this._nativeSelect) {
      this._nativeSelect.classList.add('glg-select-native-hidden');
      this._nativeSelect.setAttribute('tabindex', '-1');
      this._nativeSelect.setAttribute('aria-hidden', 'true');
      if (!this.opts.options) {
        this._options = Array.from(this._nativeSelect.options).map((o) => ({
          value: o.value,
          label: o.textContent.trim(),
          disabled: o.disabled,
          icon: o.dataset.glgIcon || '',
          description: o.dataset.glgDescription || '',
        }));
      }
      if (this.opts.value === undefined) this.opts.value = this._nativeSelect.value;
      if (this._nativeSelect.disabled) this.opts.disabled = true;
    }

    // Or extract declarative options from existing [role="option"] elements
    let existingListbox = this.el.querySelector('[role="listbox"], .glg-select-listbox');
    if (!this.opts.options && !this._options.length && existingListbox) {
      const nodes = Array.from(existingListbox.querySelectorAll('[role="option"], .glg-select-option'));
      this._options = nodes.map((node) => ({
        value: node.dataset.value ?? node.getAttribute('value') ?? node.textContent.trim(),
        label: (node.dataset.label || node.querySelector('.glg-select-option-label')?.textContent || node.textContent).trim(),
        disabled: node.getAttribute('aria-disabled') === 'true' || node.hasAttribute('disabled'),
        icon: node.dataset.glgIcon || '',
        description: node.dataset.glgDescription || '',
        selected: node.getAttribute('aria-selected') === 'true',
      }));
      const preSelected = this._options.find((o) => o.selected);
      if (this.opts.value === undefined && preSelected) this.opts.value = preSelected.value;
    }

    if (Array.isArray(this.opts.options)) {
      this._options = this.opts.options.map((item) =>
        typeof item === 'string' ? { value: item, label: item } : { ...item }
      );
    }

    // Optional hidden form input if `name` is supplied without native <select>
    if (this.opts.name && !this._nativeSelect) {
      this._hiddenInput = document.createElement('input');
      this._hiddenInput.type = 'hidden';
      this._hiddenInput.name = this.opts.name;
      this.el.appendChild(this._hiddenInput);
    }

    // Trigger pill
    this.trigger = this.el.querySelector('[data-glg-select-trigger], .glg-select-trigger');
    if (!this.trigger) {
      this.trigger = document.createElement('button');
      this.trigger.type = 'button';
      this.trigger.className = 'glg-select-trigger';
      this.trigger.dataset.glgSelectTrigger = '';
      this.el.appendChild(this.trigger);
    }

    this.listbox = existingListbox;
    if (!this.listbox) {
      this.listbox = document.createElement('div');
      this.listbox.className = 'glg-select-listbox glg-glass-overlay';
      this.el.appendChild(this.listbox);
    } else {
      this.listbox.classList.add('glg-select-listbox', 'glg-glass-overlay');
    }

    if (!this.listbox.id) this.listbox.id = safeUid('glg-listbox');
    this.listbox.setAttribute('role', 'listbox');
    this.listbox.setAttribute('tabindex', '-1');

    // ARIA Combobox wiring
    const labelEl = this.el.querySelector('.glg-select-label, label');
    if (labelEl) {
      if (!labelEl.id) labelEl.id = safeUid('glg-select-lbl');
      this.trigger.setAttribute('aria-labelledby', labelEl.id);
      this.listbox.setAttribute('aria-labelledby', labelEl.id);
    } else if (this.opts.ariaLabel || this.opts.label) {
      this.trigger.setAttribute('aria-label', this.opts.ariaLabel || this.opts.label);
      this.listbox.setAttribute('aria-label', this.opts.ariaLabel || this.opts.label);
    }

    this.trigger.setAttribute('role', 'combobox');
    this.trigger.setAttribute('aria-haspopup', 'listbox');
    this.trigger.setAttribute('aria-expanded', 'false');
    this.trigger.setAttribute('aria-controls', this.listbox.id);

    this._renderTrigger();
    this._renderOptions();

    // Determine initial value
    if (this.opts.value !== undefined && this.opts.value !== null && this.opts.value !== '') {
      this._applyValue(this.opts.value, false);
    } else {
      this._syncTriggerLabel();
    }

    this.setDisabled(Boolean(this.opts.disabled));

    // Unified GlassPopup engine with unmistakable liquid neck stretch
    this.popup = new GlassPopup(this.listbox, {
      anchor: this.trigger,
      surface: this.listbox,
      placement: this.opts.placement,
      offset: 6,
      matchWidth: true,
      triggerMode: 'manual',
      liquidNeck: this.opts.liquidNeck,
      neckStrength: 0.85,
      restoreFocus: true,
      onOpen: () => {
        const currentIdx = this._options.findIndex((o) => o.value === this._value && !o.disabled);
        const startIdx = currentIdx >= 0 ? currentIdx : this._findNextEnabled(-1, 1);
        this._highlight(startIdx);
      },
      onClose: () => {
        this._highlight(-1);
      },
    });

    // Register trigger pill with optical engine + fluid physics + ripple
    const triggerSurf = safeRegisterSurface(this.trigger, { variant: 'clear', blur: 14, dispersion: 0.14 });
    this._cleanups.push(() => triggerSurf.destroy());
    this._cleanups.push(
      safeAttachFluid(this.trigger, { strength: 0.75, ripple: false, surfaceHandle: triggerSurf })
    );
    this._cleanups.push(safeAttachRipple(this.trigger));

    const onTriggerClick = (e) => {
      if (this.opts.disabled) return;
      e.preventDefault();
      this.toggle();
    };

    const onTriggerKeyDown = (e) => this._handleKeyDown(e);
    const onListboxKeyDown = (e) => this._handleKeyDown(e);

    this.trigger.addEventListener('click', onTriggerClick);
    this.trigger.addEventListener('keydown', onTriggerKeyDown);
    this.listbox.addEventListener('keydown', onListboxKeyDown);
    this._cleanups.push(() => {
      this.trigger.removeEventListener('click', onTriggerClick);
      this.trigger.removeEventListener('keydown', onTriggerKeyDown);
      this.listbox.removeEventListener('keydown', onListboxKeyDown);
    });
  }

  _renderTrigger() {
    this.trigger.replaceChildren();
    const wrap = document.createElement('span');
    wrap.className = 'glg-select-value-wrap';

    this._leadingIconSlot = document.createElement('span');
    this._leadingIconSlot.className = 'glg-select-leading-slot';
    this._leadingIconSlot.style.display = 'none';

    this._valueText = document.createElement('span');
    this._valueText.className = 'glg-select-value';

    wrap.appendChild(this._leadingIconSlot);
    wrap.appendChild(this._valueText);

    const chevron = createIcon('expand_more', 'glg-select-chevron');
    this.trigger.appendChild(wrap);
    this.trigger.appendChild(chevron);
  }

  _renderOptions() {
    this._optionCleanups.splice(0).forEach(safeCleanup);
    this.listbox.replaceChildren();
    this._optionEls = [];

    this._options.forEach((opt, idx) => {
      const optEl = document.createElement('div');
      optEl.className = 'glg-select-option';
      optEl.id = `${this.listbox.id}-opt-${idx}`;
      optEl.setAttribute('role', 'option');
      optEl.dataset.value = opt.value;
      optEl.dataset.index = String(idx);
      optEl.setAttribute('aria-selected', opt.value === this._value ? 'true' : 'false');
      if (opt.disabled) optEl.setAttribute('aria-disabled', 'true');

      if (opt.icon) {
        optEl.appendChild(createIcon(opt.icon, 'glg-select-option-icon'));
      }

      const body = document.createElement('span');
      body.className = 'glg-select-option-body';

      const labelSpan = document.createElement('span');
      labelSpan.className = 'glg-select-option-label';
      labelSpan.textContent = opt.label;
      body.appendChild(labelSpan);

      if (opt.description) {
        const descSpan = document.createElement('span');
        descSpan.className = 'glg-select-option-desc';
        descSpan.textContent = opt.description;
        body.appendChild(descSpan);
      }

      optEl.appendChild(body);
      optEl.appendChild(createIcon('check', 'glg-select-check'));

      const rippleCleanup = safeAttachRipple(optEl);
      this._optionCleanups.push(rippleCleanup);

      optEl.addEventListener('pointerenter', () => {
        if (!opt.disabled) this._highlight(idx, false);
      });
      optEl.addEventListener('click', (e) => {
        e.preventDefault();
        if (opt.disabled) return;
        this._applyValue(opt.value, true);
        this.close();
      });

      this.listbox.appendChild(optEl);
      this._optionEls.push(optEl);
    });
  }

  _syncTriggerLabel() {
    const selected = this._options.find((o) => o.value === this._value);
    if (selected) {
      this._valueText.textContent = selected.label;
      this._valueText.dataset.placeholder = 'false';
      if (selected.icon) {
        this._leadingIconSlot.replaceChildren(createIcon(selected.icon));
        this._leadingIconSlot.style.display = 'inline-flex';
      } else {
        this._leadingIconSlot.replaceChildren();
        this._leadingIconSlot.style.display = 'none';
      }
    } else {
      this._valueText.textContent = this.opts.placeholder;
      this._valueText.dataset.placeholder = 'true';
      this._leadingIconSlot.replaceChildren();
      this._leadingIconSlot.style.display = 'none';
    }
  }

  _applyValue(value, notify = true) {
    const idx = this._options.findIndex((o) => o.value === value);
    if (idx < 0 || this._options[idx].disabled) return;
    const changed = this._value !== value;
    this._value = value;

    this._optionEls?.forEach((el, i) => {
      el.setAttribute('aria-selected', i === idx ? 'true' : 'false');
    });

    if (this._nativeSelect) this._nativeSelect.value = value;
    if (this._hiddenInput) this._hiddenInput.value = value;
    this._syncTriggerLabel();

    if (notify && changed) {
      const option = this._options[idx];
      safeAnnounce(`Selected ${option.label}`, 'polite');
      emitEvent(this.el, 'change', { value, option, index: idx });
      emitEvent(this.el, 'glg:change', { value, option, index: idx });
      this.opts.onChange?.(value, option, idx);
    }
  }

  _findNextEnabled(startIdx, delta) {
    const len = this._options.length;
    if (!len) return -1;
    for (let step = 1; step <= len; step += 1) {
      const i = (startIdx + delta * step + len) % len;
      if (!this._options[i].disabled) return i;
    }
    return -1;
  }

  _highlight(index, scroll = true) {
    this._highlightedIndex = index;
    this._optionEls?.forEach((el, i) => {
      el.dataset.glgHighlighted = i === index ? 'true' : 'false';
    });
    if (index >= 0 && this._optionEls?.[index]) {
      const activeEl = this._optionEls[index];
      this.trigger.setAttribute('aria-activedescendant', activeEl.id);
      if (scroll && typeof activeEl.scrollIntoView === 'function') {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    } else {
      this.trigger.removeAttribute('aria-activedescendant');
    }
  }

  _handleTypeahead(key) {
    clearTimeout(this._typeaheadTimer);
    const char = key.toLowerCase();
    const isRepeated = this._typeahead.length === 1 && this._typeahead === char;
    this._typeahead = isRepeated ? char : this._typeahead + char;
    this._typeaheadTimer = window.setTimeout(() => {
      this._typeahead = '';
    }, 550);

    const len = this._options.length;
    const start = isRepeated ? this._highlightedIndex + 1 : Math.max(0, this._highlightedIndex);
    for (let offset = 0; offset < len; offset += 1) {
      const idx = (start + offset) % len;
      const opt = this._options[idx];
      if (!opt.disabled && opt.label.toLowerCase().startsWith(this._typeahead)) {
        if (this.popup.isOpen) {
          this._highlight(idx);
        } else {
          this._applyValue(opt.value, true);
        }
        break;
      }
    }
  }

  _handleKeyDown(e) {
    if (this.opts.disabled) return;
    const open = this.popup.isOpen;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        this.open();
      } else {
        this._highlight(this._findNextEnabled(this._highlightedIndex, 1));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        this.open();
        this._highlight(this._findNextEnabled(0, -1));
      } else {
        this._highlight(this._findNextEnabled(this._highlightedIndex, -1));
      }
    } else if (e.key === 'Home' && open) {
      e.preventDefault();
      this._highlight(this._findNextEnabled(-1, 1));
    } else if (e.key === 'End' && open) {
      e.preventDefault();
      this._highlight(this._findNextEnabled(0, -1));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) {
        this.open();
      } else if (this._highlightedIndex >= 0 && this._options[this._highlightedIndex]) {
        this._applyValue(this._options[this._highlightedIndex].value, true);
        this.close();
      }
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      this.close();
    } else if (e.key === 'Tab' && open) {
      this.popup.close({ reason: 'tab', restoreFocus: false });
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      this._handleTypeahead(e.key);
    }
  }

  open() {
    if (this.opts.disabled) return;
    this.popup?.open();
  }

  close() {
    this.popup?.close({ reason: 'close', restoreFocus: true });
  }

  toggle() {
    if (this.popup?.isOpen) this.close();
    else this.open();
  }

  select(value) {
    this._applyValue(value, true);
  }

  getValue() {
    return this._value;
  }

  setOptions(options = []) {
    this._options = options.map((item) =>
      typeof item === 'string' ? { value: item, label: item } : { ...item }
    );
    this._renderOptions();
    this._syncTriggerLabel();
  }

  setDisabled(disabled) {
    this.opts.disabled = Boolean(disabled);
    if (this.trigger) {
      this.trigger.disabled = this.opts.disabled;
      this.trigger.setAttribute('aria-disabled', String(this.opts.disabled));
    }
    if (this.opts.disabled && this.popup?.isOpen) this.close();
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    clearTimeout(this._typeaheadTimer);
    this.popup?.destroy();
    this._optionCleanups.splice(0).forEach(safeCleanup);
    this._cleanups.splice(0).forEach(safeCleanup);
  }
}

/* ==========================================================================
   3. GlassDropdownMenu (Verb: Command) — Built on GlassPopup
   ========================================================================== */

function buildMenuItemElement(item, index) {
  if (item.type === 'separator') {
    const hr = document.createElement('hr');
    hr.className = 'glg-menu-separator';
    hr.setAttribute('role', 'separator');
    return hr;
  }
  if (item.type === 'label') {
    const lbl = document.createElement('div');
    lbl.className = 'glg-menu-label';
    lbl.setAttribute('role', 'presentation');
    lbl.textContent = item.label || '';
    return lbl;
  }

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'glg-menu-item';
  btn.dataset.glgItemIndex = String(index);
  if (item.id != null) btn.dataset.glgItemId = String(item.id);

  const role =
    item.type === 'checkbox'
      ? 'menuitemcheckbox'
      : item.type === 'radio'
        ? 'menuitemradio'
        : 'menuitem';
  btn.setAttribute('role', role);

  if (role === 'menuitemcheckbox' || role === 'menuitemradio') {
    btn.setAttribute('aria-checked', item.checked ? 'true' : 'false');
  }

  if (item.variant === 'destructive' || item.variant === 'error') {
    btn.dataset.glgVariant = 'destructive';
    btn.classList.add('glg-menu-item-destructive');
  }

  if (item.disabled) {
    btn.disabled = true;
    btn.setAttribute('aria-disabled', 'true');
  }

  if (item.icon) {
    btn.appendChild(createIcon(item.icon, 'glg-menu-item-icon'));
  } else if ((role === 'menuitemcheckbox' || role === 'menuitemradio') && item.checked) {
    btn.appendChild(createIcon('check', 'glg-menu-item-icon'));
  }

  const label = document.createElement('span');
  label.className = 'glg-menu-item-label';
  label.textContent = item.label || '';
  btn.appendChild(label);

  if (item.shortcut) {
    const kbd = document.createElement('span');
    kbd.className = 'glg-menu-item-shortcut';
    kbd.setAttribute('aria-hidden', 'true');
    kbd.textContent = item.shortcut;
    btn.appendChild(kbd);
  }

  if (Array.isArray(item.children) && item.children.length > 0) {
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.appendChild(createIcon('chevron_right', 'glg-menu-item-chevron'));
  }

  return btn;
}

export class GlassDropdownMenu {
  static mount(el, opts = {}) {
    return new GlassDropdownMenu(resolveEl(el), opts);
  }

  static create(opts = {}) {
    if (!isBrowser()) throw new Error('GlassDropdownMenu.create requires a browser DOM.');
    const root = document.createElement('div');
    root.className = 'glg-dropdown';
    root.dataset.glgComponent = 'dropdown-menu';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = `glg-btn ${opts.triggerVariant ? `glg-btn-${opts.triggerVariant}` : 'glg-btn-tonal'}`;
    trigger.dataset.glgDropdownTrigger = '';
    if (opts.triggerIcon) trigger.appendChild(createIcon(opts.triggerIcon));
    const lbl = document.createElement('span');
    lbl.textContent = opts.triggerLabel || 'Actions';
    trigger.appendChild(lbl);
    if (opts.showChevron !== false) trigger.appendChild(createIcon('expand_more'));
    root.appendChild(trigger);

    const menu = document.createElement('div');
    menu.className = 'glg-menu glg-glass-overlay';
    menu.setAttribute('role', 'menu');
    root.appendChild(menu);

    if (opts.parent) opts.parent.appendChild(root);
    return new GlassDropdownMenu(root, { ...opts, trigger, menu });
  }

  constructor(el, opts = {}) {
    this.el = resolveEl(el);
    this.opts = {
      placement: 'bottom-start',
      liquidNeck: true,
      closeOnSelect: true,
      items: null,
      ...opts,
    };

    this._cleanups = [];
    this._itemCleanups = [];
    this._rovingCleanup = () => {};
    this._items = [];
    this._destroyed = false;

    if (this.el && isBrowser()) {
      this._setup();
    }
  }

  _setup() {
    this.el.classList.add('glg-dropdown');
    this.trigger =
      this.opts.trigger ||
      this.el.querySelector('[data-glg-dropdown-trigger], [data-glg-popup-trigger], button');
    this.menu =
      this.opts.menu ||
      this.el.querySelector('[role="menu"], .glg-menu');

    if (!this.menu) {
      this.menu = document.createElement('div');
      this.menu.className = 'glg-menu glg-glass-overlay';
      this.el.appendChild(this.menu);
    } else {
      this.menu.classList.add('glg-menu', 'glg-glass-overlay');
    }

    if (!this.menu.id) this.menu.id = safeUid('glg-menu');
    this.menu.setAttribute('role', 'menu');
    this.menu.setAttribute('tabindex', '-1');

    if (this.trigger) {
      this.trigger.setAttribute('aria-haspopup', 'menu');
      this.trigger.setAttribute('aria-expanded', 'false');
      this.trigger.setAttribute('aria-controls', this.menu.id);
      this._cleanups.push(safeAttachRipple(this.trigger));
    }

    if (Array.isArray(this.opts.items)) {
      this.setItems(this.opts.items);
    } else {
      this._bindDeclarativeItems();
    }

    this.popup = new GlassPopup(this.menu, {
      anchor: this.trigger,
      surface: this.menu,
      placement: this.opts.placement,
      offset: 6,
      triggerMode: 'manual',
      liquidNeck: this.opts.liquidNeck,
      restoreFocus: true,
      onOpen: () => {
        this._rovingCleanup();
        this._rovingCleanup = safeAttachRoving(
          this.menu,
          '[role^="menuitem"]:not(:disabled):not([aria-disabled="true"])',
          { orientation: 'vertical', loop: true }
        );
      },
      onClose: () => {
        this._rovingCleanup();
        this._rovingCleanup = () => {};
      },
    });

    if (this.trigger) {
      const onClick = (e) => {
        e.preventDefault();
        this.toggle();
      };
      const onTriggerKey = (e) => {
        if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.open({ focus: 'first' });
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          this.open({ focus: 'last' });
        }
      };
      this.trigger.addEventListener('click', onClick);
      this.trigger.addEventListener('keydown', onTriggerKey);
      this._cleanups.push(() => {
        this.trigger.removeEventListener('click', onClick);
        this.trigger.removeEventListener('keydown', onTriggerKey);
      });
    }

    const onMenuKey = (e) => this._handleMenuKeyDown(e);
    this.menu.addEventListener('keydown', onMenuKey);
    this._cleanups.push(() => this.menu.removeEventListener('keydown', onMenuKey));
  }

  _getEnabledItems() {
    return Array.from(
      this.menu.querySelectorAll('[role^="menuitem"]:not(:disabled):not([aria-disabled="true"])')
    );
  }

  _bindDeclarativeItems() {
    this._itemCleanups.splice(0).forEach(safeCleanup);
    const items = Array.from(this.menu.querySelectorAll('[role^="menuitem"], .glg-menu-item'));
    items.forEach((el, idx) => {
      el.classList.add('glg-menu-item');
      if (!el.getAttribute('role')) el.setAttribute('role', 'menuitem');
      this._itemCleanups.push(safeAttachRipple(el));
      const onClick = () => {
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') return;
        const id = el.dataset.glgItemId || el.dataset.value || el.textContent.trim();
        this._activateItem({ id, label: el.textContent.trim(), element: el }, idx, el);
      };
      el.addEventListener('click', onClick);
      this._itemCleanups.push(() => el.removeEventListener('click', onClick));
    });
  }

  _activateItem(item, index, itemEl) {
    const role = itemEl?.getAttribute('role');
    if (role === 'menuitemcheckbox') {
      const nextChecked = itemEl.getAttribute('aria-checked') !== 'true';
      itemEl.setAttribute('aria-checked', String(nextChecked));
      item.checked = nextChecked;
    } else if (role === 'menuitemradio') {
      this.menu.querySelectorAll('[role="menuitemradio"]').forEach((r) => {
        r.setAttribute('aria-checked', r === itemEl ? 'true' : 'false');
      });
      item.checked = true;
    }

    item.onSelect?.(item, index);
    emitEvent(this.el, 'glg:select', { item, id: item.id, index });
    this.opts.onSelect?.(item, index);

    if (this.opts.closeOnSelect && item.closeOnSelect !== false) {
      this.close();
    }
  }

  _handleMenuKeyDown(e) {
    // ArrowUp/ArrowDown/Home/End are handled by attachRovingTabindex on open
    if (e.key === 'Tab') {
      this.popup.close({ reason: 'tab', restoreFocus: false });
      return;
    }

    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const items = this._getEnabledItems();
      if (!items.length) return;
      const currentIdx = items.indexOf(document.activeElement);
      const ch = e.key.toLowerCase();
      const match =
        items.find((el, i) => i > currentIdx && el.textContent.trim().toLowerCase().startsWith(ch)) ||
        items.find((el) => el.textContent.trim().toLowerCase().startsWith(ch));
      if (match) {
        e.preventDefault();
        match.focus();
      }
    }
  }

  setItems(items = []) {
    this._items = items;
    this._itemCleanups.splice(0).forEach(safeCleanup);
    this.menu.replaceChildren();

    items.forEach((item, idx) => {
      const node = buildMenuItemElement(item, idx);
      this.menu.appendChild(node);
      if (item.type !== 'separator' && item.type !== 'label') {
        this._itemCleanups.push(safeAttachRipple(node));
        const onClick = (e) => {
          e.preventDefault();
          if (item.disabled) return;
          this._activateItem(item, idx, node);
        };
        node.addEventListener('click', onClick);
        this._itemCleanups.push(() => node.removeEventListener('click', onClick));
      }
    });
  }

  open({ focus = 'first' } = {}) {
    this.popup?.open();
    const items = this._getEnabledItems();
    if (items.length) {
      requestAnimationFrame(() => {
        if (!this.popup?.isOpen) return;
        const target = focus === 'last' ? items[items.length - 1] : items[0];
        target?.focus({ preventScroll: true });
      });
    }
  }

  close() {
    this.popup?.close({ reason: 'close', restoreFocus: true });
  }

  toggle() {
    if (this.popup?.isOpen) this.close();
    else this.open();
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._rovingCleanup();
    this._itemCleanups.splice(0).forEach(safeCleanup);
    this._cleanups.splice(0).forEach(safeCleanup);
    this.popup?.destroy();
  }
}

/* ==========================================================================
   4. GlassPopover (Verb: Unfold) — Rich Contextual Panel on GlassPopup
   ========================================================================== */

export class GlassPopover {
  static mount(el, opts = {}) {
    return new GlassPopover(resolveEl(el), opts);
  }

  static create(opts = {}) {
    if (!isBrowser()) throw new Error('GlassPopover.create requires a browser DOM.');
    const root = document.createElement('div');
    root.className = 'glg-popover-root';
    root.dataset.glgComponent = 'popover';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = `glg-btn ${opts.triggerVariant ? `glg-btn-${opts.triggerVariant}` : 'glg-btn-outlined'}`;
    trigger.dataset.glgPopoverTrigger = '';
    if (opts.triggerIcon) trigger.appendChild(createIcon(opts.triggerIcon));
    const lbl = document.createElement('span');
    lbl.textContent = opts.triggerLabel || 'Details';
    trigger.appendChild(lbl);
    root.appendChild(trigger);

    const surface = document.createElement('div');
    surface.className = 'glg-popover glg-glass-overlay';
    surface.dataset.glgPopoverSurface = '';
    root.appendChild(surface);

    if (opts.parent) opts.parent.appendChild(root);
    return new GlassPopover(root, { ...opts, trigger, surface });
  }

  constructor(el, opts = {}) {
    this.el = resolveEl(el);
    this.opts = {
      placement: 'bottom-start',
      triggerMode: 'click',
      liquidNeck: true,
      closable: true,
      autoFocus: true,
      trapFocus: false,
      title: '',
      subtitle: '',
      icon: '',
      content: null,
      footer: null,
      ...opts,
    };

    this._cleanups = [];
    this._focusTrap = null;
    this._destroyed = false;

    if (this.el && isBrowser()) {
      this._setup();
    }
  }

  _setup() {
    this.el.classList.add('glg-popover-root');
    this.trigger =
      this.opts.trigger ||
      this.el.querySelector('[data-glg-popover-trigger], [data-glg-popup-trigger], button');
    this.surface =
      this.opts.surface ||
      this.el.querySelector('[data-glg-popover-surface], .glg-popover');

    if (!this.surface) {
      this.surface = document.createElement('div');
      this.surface.className = 'glg-popover glg-glass-overlay';
      this.el.appendChild(this.surface);
    } else {
      this.surface.classList.add('glg-popover', 'glg-glass-overlay');
    }

    if (!this.surface.id) this.surface.id = safeUid('glg-popover');
    this.surface.setAttribute('role', 'dialog');
    this.surface.setAttribute('aria-modal', 'false');
    this.surface.setAttribute('tabindex', '-1');

    // Render programmatic header/body/footer if supplied
    if (this.opts.title || this.opts.subtitle || this.opts.content != null || this.opts.footer != null) {
      this._buildStructuredBody();
    } else {
      // Wire any existing close button inside declarative popover
      this.surface.querySelectorAll('[data-glg-popover-close]').forEach((btn) => {
        const onCloseClick = () => this.close();
        btn.addEventListener('click', onCloseClick);
        this._cleanups.push(() => btn.removeEventListener('click', onCloseClick));
      });
    }

    if (this.trigger) {
      this.trigger.setAttribute('aria-haspopup', 'dialog');
      this.trigger.setAttribute('aria-expanded', 'false');
      this.trigger.setAttribute('aria-controls', this.surface.id);
      this._cleanups.push(safeAttachRipple(this.trigger));
    }

    this.popup = new GlassPopup(this.surface, {
      anchor: this.trigger,
      surface: this.surface,
      placement: this.opts.placement,
      offset: 10,
      triggerMode: this.opts.triggerMode,
      liquidNeck: this.opts.liquidNeck,
      restoreFocus: true,
      onOpen: () => {
        this._relay('glg:open');
        if (this.opts.trapFocus) {
          this._focusTrap = safeCreateFocusTrap(this.surface, {
            returnFocus: false,
            escapeDeactivates: false,
          });
          this._focusTrap.activate();
        } else if (this.opts.autoFocus && this.opts.triggerMode !== 'hover') {
          requestAnimationFrame(() => {
            if (!this.popup?.isOpen) return;
            const focusables = getFocusableElements(this.surface);
            (focusables[0] || this.surface).focus({ preventScroll: true });
          });
        }
      },
      onClose: (_, reason) => {
        this._relay('glg:close', { reason });
        if (this._focusTrap) {
          this._focusTrap.deactivate();
          this._focusTrap = null;
        }
      },
    });
  }

  _buildStructuredBody() {
    this.surface.replaceChildren();

    if (this.opts.title || this.opts.closable) {
      const header = document.createElement('div');
      header.className = 'glg-popover-header';

      const heading = document.createElement('div');
      heading.className = 'glg-popover-heading';
      if (this.opts.icon) heading.appendChild(createIcon(this.opts.icon, 'glg-popover-icon'));

      const textBox = document.createElement('div');
      if (this.opts.title) {
        const h = document.createElement('h3');
        h.className = 'glg-popover-title';
        h.id = safeUid('glg-pop-title');
        h.textContent = this.opts.title;
        textBox.appendChild(h);
        this.surface.setAttribute('aria-labelledby', h.id);
      }
      if (this.opts.subtitle) {
        const sub = document.createElement('p');
        sub.className = 'glg-popover-subtitle';
        sub.textContent = this.opts.subtitle;
        textBox.appendChild(sub);
      }
      heading.appendChild(textBox);
      header.appendChild(heading);

      if (this.opts.closable) {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'glg-popover-close';
        closeBtn.setAttribute('aria-label', 'Close');
        closeBtn.appendChild(createIcon('close'));
        const onCloseClick = () => this.close();
        closeBtn.addEventListener('click', onCloseClick);
        this._cleanups.push(() => closeBtn.removeEventListener('click', onCloseClick));
        this._cleanups.push(safeAttachRipple(closeBtn));
        header.appendChild(closeBtn);
      }
      this.surface.appendChild(header);
    }

    this._bodyEl = document.createElement('div');
    this._bodyEl.className = 'glg-popover-body';
    if (this.opts.content != null) applySlotContent(this._bodyEl, this.opts.content);
    this.surface.appendChild(this._bodyEl);

    if (this.opts.footer != null) {
      const footer = document.createElement('div');
      footer.className = 'glg-popover-footer';
      applySlotContent(footer, this.opts.footer);
      this.surface.appendChild(footer);
    }
  }

  /** The open panel lives in <body>, so its events never bubble to the host; repeat them there. */
  _relay(name, detail = {}) {
    if (!this.el.contains(this.surface)) emitEvent(this.el, name, { popover: this, ...detail });
  }

  open() {
    this.popup?.open();
  }

  close() {
    this.popup?.close({ reason: 'close', restoreFocus: true });
  }

  toggle() {
    this.popup?.toggle();
  }

  setContent(content) {
    const target = this._bodyEl || this.surface.querySelector('.glg-popover-body') || this.surface;
    applySlotContent(target, content);
    this.reposition();
  }

  reposition() {
    this.popup?.reposition();
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    if (this._focusTrap) {
      this._focusTrap.deactivate();
      this._focusTrap = null;
    }
    this._cleanups.splice(0).forEach(safeCleanup);
    this.popup?.destroy();
  }
}

/* ==========================================================================
   5. GlassMenu (Verb: Command / Context) — Context-Menu + Cascading Submenus
   ========================================================================== */

export class GlassMenu {
  static mount(el, opts = {}) {
    return new GlassMenu(resolveEl(el), opts);
  }

  static create(opts = {}) {
    if (!isBrowser()) throw new Error('GlassMenu.create requires a browser DOM.');
    const mode = opts.mode || (opts.target ? 'context' : 'trigger');
    const root = document.createElement('div');
    root.className = mode === 'context' ? 'glg-context-zone' : 'glg-menu-root';
    root.dataset.glgComponent = 'menu';
    root.dataset.glgMenuMode = mode;

    if (mode === 'context' && !opts.target) {
      root.setAttribute('tabindex', '0');
      root.textContent = opts.zoneLabel || 'Right-click or press Shift+F10 to open menu';
    } else if (mode === 'trigger') {
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = `glg-btn ${opts.triggerVariant ? `glg-btn-${opts.triggerVariant}` : 'glg-btn-tonal'}`;
      trigger.dataset.glgMenuTrigger = '';
      if (opts.triggerIcon) trigger.appendChild(createIcon(opts.triggerIcon));
      const lbl = document.createElement('span');
      lbl.textContent = opts.triggerLabel || 'Menu';
      trigger.appendChild(lbl);
      root.appendChild(trigger);
    }

    if (opts.parent) opts.parent.appendChild(root);
    return new GlassMenu(root, { ...opts, mode });
  }

  constructor(el, opts = {}) {
    this.el = resolveEl(el);
    this.opts = {
      mode: this.el?.dataset?.glgMenuMode || 'trigger',
      placement: 'bottom-start',
      liquidNeck: false,
      hoverOpenDelay: 110,
      hoverCloseDelay: 180,
      items: [],
      ...opts,
    };

    this._cleanups = [];
    this._menuCleanups = [];
    this._submenus = new Map(); // triggerBtn -> { popup, menuEl, parentMenu, timerOpen, timerClose, depth }
    this._destroyed = false;

    if (this.el && isBrowser()) {
      this._setup();
    }
  }

  _setup() {
    this.target =
      this.opts.target ||
      (this.opts.mode === 'context'
        ? this.el
        : this.el.querySelector('[data-glg-menu-trigger], [data-glg-popup-trigger], button'));

    this.rootMenu = this.el.querySelector(':scope > [role="menu"], :scope > .glg-menu');
    if (!this.rootMenu) {
      this.rootMenu = document.createElement('div');
      this.rootMenu.className = 'glg-menu glg-glass-overlay';
      this.el.appendChild(this.rootMenu);
    } else {
      this.rootMenu.classList.add('glg-menu', 'glg-glass-overlay');
    }

    if (!this.rootMenu.id) this.rootMenu.id = safeUid('glg-ctx-menu');
    this.rootMenu.setAttribute('role', 'menu');
    this.rootMenu.setAttribute('tabindex', '-1');

    if (Array.isArray(this.opts.items) && this.opts.items.length) {
      this._buildMenuLevel(this.rootMenu, this.opts.items, 0);
    } else {
      this._hydrateDeclarativeLevel(this.rootMenu, 0);
    }

    this.popup = new GlassPopup(this.rootMenu, {
      anchor: this.opts.mode === 'context' ? null : this.target,
      surface: this.rootMenu,
      placement: this.opts.placement,
      offset: this.opts.mode === 'context' ? 4 : 6,
      triggerMode: 'manual',
      liquidNeck: this.opts.mode === 'trigger' && Boolean(this.opts.liquidNeck),
      restoreFocus: true,
      ignoreDismiss: () => Array.from(this._submenus.values(), (entry) => entry.menuEl),
      onClose: () => {
        this.closeAllSubmenus();
      },
    });

    if (this.opts.mode === 'context' && this.target) {
      const onContextMenu = (e) => {
        e.preventDefault();
        this.openAt(e.clientX, e.clientY);
      };
      const onTargetKey = (e) => {
        if ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu') {
          e.preventDefault();
          const r = this.target.getBoundingClientRect();
          this.openAt(r.left + Math.min(r.width / 2, 120), r.top + Math.min(r.height / 2, 48));
        }
      };
      this.target.addEventListener('contextmenu', onContextMenu);
      this.target.addEventListener('keydown', onTargetKey);
      this._cleanups.push(() => {
        this.target.removeEventListener('contextmenu', onContextMenu);
        this.target.removeEventListener('keydown', onTargetKey);
      });
    } else if (this.target) {
      this.target.setAttribute('aria-haspopup', 'menu');
      this.target.setAttribute('aria-expanded', 'false');
      this.target.setAttribute('aria-controls', this.rootMenu.id);
      this._cleanups.push(safeAttachRipple(this.target));
      const onClick = (e) => {
        e.preventDefault();
        if (this.popup.isOpen) this.close();
        else this.open();
      };
      this.target.addEventListener('click', onClick);
      this._cleanups.push(() => this.target.removeEventListener('click', onClick));
    }
  }

  _getMenuItems(menuEl) {
    return Array.from(
      menuEl.querySelectorAll(':scope > [role^="menuitem"]:not(:disabled):not([aria-disabled="true"])')
    );
  }

  _buildMenuLevel(menuEl, items, depth) {
    menuEl.replaceChildren();
    items.forEach((item, idx) => {
      const el = buildMenuItemElement(item, idx);
      menuEl.appendChild(el);
      if (item.type === 'separator' || item.type === 'label') return;

      this._menuCleanups.push(safeAttachRipple(el));

      if (Array.isArray(item.children) && item.children.length > 0) {
        const subMenuEl = document.createElement('div');
        subMenuEl.className = 'glg-menu glg-menu-submenu glg-glass-overlay';
        subMenuEl.setAttribute('role', 'menu');
        subMenuEl.setAttribute('tabindex', '-1');
        subMenuEl.id = safeUid('glg-submenu');
        el.setAttribute('aria-controls', subMenuEl.id);

        this._buildMenuLevel(subMenuEl, item.children, depth + 1);
        this._registerSubmenu(el, subMenuEl, menuEl, depth + 1);
      } else {
        const onClick = (e) => {
          e.preventDefault();
          if (item.disabled) return;
          item.onSelect?.(item, idx);
          emitEvent(this.el, 'glg:select', { item, id: item.id, index: idx });
          this.opts.onSelect?.(item, idx);
          this.close();
        };
        el.addEventListener('click', onClick);
        this._menuCleanups.push(() => el.removeEventListener('click', onClick));
      }
    });

    this._bindLevelKeyboard(menuEl, depth);
  }

  _hydrateDeclarativeLevel(menuEl, depth) {
    const children = Array.from(menuEl.children);
    children.forEach((node, idx) => {
      if (node.matches('[role^="menuitem"], .glg-menu-item')) {
        node.classList.add('glg-menu-item');
        if (!node.getAttribute('role')) node.setAttribute('role', 'menuitem');
        this._menuCleanups.push(safeAttachRipple(node));

        const subSelector = node.dataset.glgSubmenu;
        const nestedSub =
          (subSelector ? document.querySelector(subSelector) : null) ||
          (node.nextElementSibling?.matches?.('[data-glg-submenu-panel], .glg-menu-submenu')
            ? node.nextElementSibling
            : null);

        if (nestedSub) {
          nestedSub.classList.add('glg-menu', 'glg-menu-submenu', 'glg-glass-overlay');
          nestedSub.setAttribute('role', 'menu');
          nestedSub.setAttribute('tabindex', '-1');
          node.setAttribute('aria-haspopup', 'menu');
          node.setAttribute('aria-expanded', 'false');
          this._hydrateDeclarativeLevel(nestedSub, depth + 1);
          this._registerSubmenu(node, nestedSub, menuEl, depth + 1);
        } else {
          const onClick = () => {
            if (node.disabled || node.getAttribute('aria-disabled') === 'true') return;
            const id = node.dataset.glgItemId || node.textContent.trim();
            emitEvent(this.el, 'glg:select', { id, label: node.textContent.trim(), index: idx });
            this.opts.onSelect?.({ id, label: node.textContent.trim(), element: node }, idx);
            this.close();
          };
          node.addEventListener('click', onClick);
          this._menuCleanups.push(() => node.removeEventListener('click', onClick));
        }
      }
    });
    this._bindLevelKeyboard(menuEl, depth);
  }

  _registerSubmenu(triggerBtn, subMenuEl, parentMenuEl, depth) {
    const subPopup = new GlassPopup(subMenuEl, {
      anchor: triggerBtn,
      surface: subMenuEl,
      placement: 'right-start',
      offset: 4,
      triggerMode: 'manual',
      dismissOnOutside: false,
      dismissOnEscape: false,
      restoreFocus: false,
      zIndex: 1120 + depth * 5,
      onOpen: () => {
        triggerBtn.dataset.glgSubmenuOpen = 'true';
        triggerBtn.setAttribute('aria-expanded', 'true');
      },
      onClose: () => {
        triggerBtn.dataset.glgSubmenuOpen = 'false';
        triggerBtn.setAttribute('aria-expanded', 'false');
        this._closeDescendantSubmenus(subMenuEl);
      },
    });

    const entry = {
      popup: subPopup,
      menuEl: subMenuEl,
      parentMenu: parentMenuEl,
      triggerBtn,
      depth,
      timerOpen: 0,
      timerClose: 0,
    };
    this._submenus.set(triggerBtn, entry);

    const openSub = (focusFirst = false) => {
      clearTimeout(entry.timerClose);
      this._closeSiblingSubmenus(parentMenuEl, triggerBtn);
      subPopup.open();
      if (focusFirst) {
        requestAnimationFrame(() => {
          this._getMenuItems(subMenuEl)[0]?.focus({ preventScroll: true });
        });
      }
    };

    const scheduleOpen = () => {
      clearTimeout(entry.timerClose);
      entry.timerOpen = window.setTimeout(() => openSub(false), this.opts.hoverOpenDelay);
    };

    const scheduleClose = () => {
      clearTimeout(entry.timerOpen);
      entry.timerClose = window.setTimeout(() => {
        subPopup.close({ restoreFocus: false });
      }, this.opts.hoverCloseDelay);
    };

    const onEnterSub = () => clearTimeout(entry.timerClose);
    const onClickTrigger = (e) => {
      e.preventDefault();
      openSub(true);
    };

    triggerBtn.addEventListener('pointerenter', scheduleOpen);
    triggerBtn.addEventListener('pointerleave', scheduleClose);
    triggerBtn.addEventListener('click', onClickTrigger);
    subMenuEl.addEventListener('pointerenter', onEnterSub);
    subMenuEl.addEventListener('pointerleave', scheduleClose);

    this._menuCleanups.push(() => {
      clearTimeout(entry.timerOpen);
      clearTimeout(entry.timerClose);
      triggerBtn.removeEventListener('pointerenter', scheduleOpen);
      triggerBtn.removeEventListener('pointerleave', scheduleClose);
      triggerBtn.removeEventListener('click', onClickTrigger);
      subMenuEl.removeEventListener('pointerenter', onEnterSub);
      subMenuEl.removeEventListener('pointerleave', scheduleClose);
      subPopup.destroy();
    });
  }

  _closeSiblingSubmenus(parentMenuEl, exceptTrigger) {
    this._submenus.forEach((entry, trig) => {
      if (entry.parentMenu === parentMenuEl && trig !== exceptTrigger && entry.popup.isOpen) {
        clearTimeout(entry.timerOpen);
        entry.popup.close({ restoreFocus: false });
      }
    });
  }

  _closeDescendantSubmenus(menuEl) {
    this._submenus.forEach((entry) => {
      if (entry.parentMenu === menuEl && entry.popup.isOpen) {
        clearTimeout(entry.timerOpen);
        entry.popup.close({ restoreFocus: false });
      }
    });
  }

  _findParentEntry(menuEl) {
    for (const entry of this._submenus.values()) {
      if (entry.menuEl === menuEl) return entry;
    }
    return null;
  }

  _bindLevelKeyboard(menuEl, depth) {
    const onKeyDown = (e) => {
      const items = this._getMenuItems(menuEl);
      if (!items.length) return;
      const active = document.activeElement;
      const idx = items.indexOf(active);

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        const next = items[(idx + 1) % items.length];
        this._closeSiblingSubmenus(menuEl, next);
        next.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const prev = items[(idx - 1 + items.length) % items.length];
        this._closeSiblingSubmenus(menuEl, prev);
        prev.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        items[0].focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        items[items.length - 1].focus();
      } else if (e.key === 'ArrowRight') {
        const sub = this._submenus.get(active);
        if (sub) {
          e.preventDefault();
          e.stopPropagation();
          this._closeSiblingSubmenus(menuEl, active);
          sub.popup.open();
          requestAnimationFrame(() => {
            this._getMenuItems(sub.menuEl)[0]?.focus({ preventScroll: true });
          });
        }
      } else if (e.key === 'ArrowLeft' && depth > 0) {
        const parentEntry = this._findParentEntry(menuEl);
        if (parentEntry) {
          e.preventDefault();
          e.stopPropagation();
          parentEntry.popup.close({ restoreFocus: false });
          parentEntry.triggerBtn.focus({ preventScroll: true });
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    };

    menuEl.addEventListener('keydown', onKeyDown);
    this._menuCleanups.push(() => menuEl.removeEventListener('keydown', onKeyDown));
  }

  openAt(x, y) {
    this.closeAllSubmenus();
    this.popup?.open({ x, y, width: 0, height: 0 });
    requestAnimationFrame(() => {
      if (this.popup?.isOpen) {
        this._getMenuItems(this.rootMenu)[0]?.focus({ preventScroll: true });
      }
    });
  }

  open(anchor = null) {
    if (anchor) this.popup?.setAnchor(anchor);
    this.closeAllSubmenus();
    this.popup?.open();
    requestAnimationFrame(() => {
      if (this.popup?.isOpen) {
        this._getMenuItems(this.rootMenu)[0]?.focus({ preventScroll: true });
      }
    });
  }

  closeAllSubmenus() {
    this._submenus.forEach((entry) => {
      clearTimeout(entry.timerOpen);
      clearTimeout(entry.timerClose);
      if (entry.popup.isOpen) entry.popup.close({ restoreFocus: false });
    });
  }

  close() {
    this.closeAllSubmenus();
    this.popup?.close({ reason: 'close', restoreFocus: true });
  }

  setItems(items = []) {
    this.closeAllSubmenus();
    this._menuCleanups.splice(0).forEach(safeCleanup);
    this._submenus.clear();
    this.opts.items = items;
    this._buildMenuLevel(this.rootMenu, items, 0);
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this.closeAllSubmenus();
    this._menuCleanups.splice(0).forEach(safeCleanup);
    this._submenus.clear();
    this._cleanups.splice(0).forEach(safeCleanup);
    this.popup?.destroy();
  }
}

/* ==========================================================================
   6. GlassDialog (Verb: Rise) — Google M3 Trailing-Right Sentence-Case Verbs
   ========================================================================== */

let _scrollLockCount = 0;
let _savedBodyOverflow = '';

function lockBodyScroll() {
  if (!isBrowser() || !document.body) return;
  if (_scrollLockCount === 0) {
    _savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  _scrollLockCount += 1;
}

function unlockBodyScroll() {
  if (!isBrowser() || !document.body || _scrollLockCount <= 0) return;
  _scrollLockCount -= 1;
  if (_scrollLockCount === 0) {
    document.body.style.overflow = _savedBodyOverflow;
  }
}

export class GlassDialog {
  static mount(el, opts = {}) {
    return new GlassDialog(resolveEl(el), opts);
  }

  /**
   * Programmatic Google M3 dialog builder enforcing trailing-right sentence-case verbs.
   */
  static create(opts = {}) {
    if (!isBrowser()) throw new Error('GlassDialog.create requires a browser DOM.');
    const backdrop = document.createElement('div');
    backdrop.className = 'glg-dialog-backdrop';
    backdrop.dataset.glgOpen = 'false';

    const dialog = document.createElement('div');
    const sizeClass =
      opts.size === 'compact'
        ? ' glg-dialog-compact'
        : opts.size === 'wide'
          ? ' glg-dialog-wide'
          : '';
    dialog.className = `glg-dialog glg-glass-overlay${sizeClass}`;
    dialog.dataset.glgComponent = 'dialog';
    dialog.dataset.glgOpen = 'false';
    if (opts.destructive) dialog.dataset.glgDestructive = 'true';

    backdrop.appendChild(dialog);
    (opts.parent || document.body).appendChild(backdrop);

    return new GlassDialog(dialog, { ...opts, _createdBackdrop: backdrop });
  }

  /**
   * Ergonomic M3 confirmation helper returning Promise<boolean>.
   * Example: await GlassDialog.confirm({ title: 'Delete draft?', confirmLabel: 'Delete draft', destructive: true })
   */
  static confirm(opts = {}) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      const dialog = GlassDialog.create({
        size: 'compact',
        cancelLabel: 'Cancel',
        confirmLabel: opts.destructive ? 'Delete' : 'Confirm',
        ...opts,
        onConfirm: () => {
          opts.onConfirm?.();
          done(true);
        },
        onCancel: () => {
          opts.onCancel?.();
          done(false);
        },
        onClose: (res) => {
          opts.onClose?.(res);
          done(res === 'confirm');
          window.setTimeout(() => dialog.destroy(), 320);
        },
      });
      dialog.open();
    });
  }

  constructor(el, opts = {}) {
    this.el = resolveEl(el);
    this.opts = {
      title: '',
      description: '',
      content: null,
      icon: '',
      size: 'standard',
      destructive: false,
      dismissable: true,
      closeOnBackdrop: true,
      cancelLabel: 'Cancel',
      confirmLabel: '',
      actions: null,
      ...opts,
    };

    this._open = false;
    this._destroyed = false;
    this._cleanups = [];
    this._openCleanups = [];
    this._surfaceHandle = null;
    this._focusTrap = null;
    this._previousFocus = null;
    this._backdropCreated = false;
    this._programmatic = Boolean(this.opts._createdBackdrop);

    if (this.el && isBrowser()) {
      this._setup();
    }
  }

  get isOpen() {
    return this._open;
  }

  _setup() {
    // Handle case where user passed backdrop wrapper or inner dialog element
    if (this.el.classList.contains('glg-dialog-backdrop')) {
      this.backdrop = this.el;
      this.dialog = this.el.querySelector('.glg-dialog, dialog, [role="dialog"], [role="alertdialog"]');
      if (!this.dialog) {
        this.dialog = document.createElement('div');
        this.dialog.className = 'glg-dialog glg-glass-overlay';
        this.backdrop.appendChild(this.dialog);
      }
    } else {
      this.dialog = this.el;
      if (this.opts._createdBackdrop) {
        this.backdrop = this.opts._createdBackdrop;
        this._backdropCreated = true;
      } else if (this.dialog.parentElement?.classList.contains('glg-dialog-backdrop')) {
        this.backdrop = this.dialog.parentElement;
      } else {
        this.backdrop = document.createElement('div');
        this.backdrop.className = 'glg-dialog-backdrop';
        this.backdrop.dataset.glgOpen = 'false';
        if (this.dialog.parentNode) {
          this.dialog.parentNode.insertBefore(this.backdrop, this.dialog);
        } else {
          document.body.appendChild(this.backdrop);
        }
        this.backdrop.appendChild(this.dialog);
        this._backdropCreated = true;
      }
    }

    this.dialog.classList.add('glg-dialog', 'glg-glass-overlay');
    this.dialog.setAttribute('role', this.opts.destructive ? 'alertdialog' : 'dialog');
    this.dialog.setAttribute('aria-modal', 'true');
    this.dialog.setAttribute('tabindex', '-1');
    if (this.opts.destructive) this.dialog.dataset.glgDestructive = 'true';

    this.backdrop.setAttribute('aria-hidden', 'true');
    this.backdrop.dataset.glgOpen = 'false';
    this.dialog.dataset.glgOpen = 'false';

    // Build structured Google M3 content if supplied programmatically
    const hasStructured =
      this.opts.title ||
      this.opts.description ||
      this.opts.content != null ||
      this.opts.confirmLabel ||
      Array.isArray(this.opts.actions);

    if (hasStructured && !this.dialog.children.length) {
      this._renderStructuredDialog();
    } else {
      this._wireDeclarativeControls();
    }
  }

  _renderStructuredDialog() {
    this.dialog.replaceChildren();

    if (this.opts.title || this.opts.icon) {
      const header = document.createElement('div');
      header.className = 'glg-dialog-header';

      if (this.opts.icon) {
        header.appendChild(createIcon(this.opts.icon, 'glg-dialog-icon'));
      }
      if (this.opts.title) {
        const titleEl = document.createElement('h2');
        titleEl.className = 'glg-dialog-title';
        titleEl.id = safeUid('glg-dlg-title');
        titleEl.textContent = this.opts.title;
        header.appendChild(titleEl);
        this.dialog.setAttribute('aria-labelledby', titleEl.id);
        this._titleEl = titleEl;
      }
      this.dialog.appendChild(header);
    }

    if (this.opts.description) {
      const desc = document.createElement('p');
      desc.className = 'glg-dialog-description';
      desc.id = safeUid('glg-dlg-desc');
      desc.textContent = this.opts.description;
      this.dialog.appendChild(desc);
      this.dialog.setAttribute('aria-describedby', desc.id);
      this._descEl = desc;
    }

    this._bodyEl = document.createElement('div');
    this._bodyEl.className = 'glg-dialog-body';
    if (this.opts.content != null) applySlotContent(this._bodyEl, this.opts.content);
    this.dialog.appendChild(this._bodyEl);

    // Strictly trailing-right Google M3 action row (Cancel on left, primary verb trailing right)
    const actionsRow = document.createElement('div');
    actionsRow.className = 'glg-dialog-actions';

    const actionList = Array.isArray(this.opts.actions)
      ? this.opts.actions
      : this._buildDefaultM3Actions();

    actionList.forEach((act) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const variant = act.variant || 'text';
      btn.className = `glg-btn glg-btn-${variant}`;
      if (act.value) btn.dataset.glgDialogAction = act.value;
      if (act.icon) btn.appendChild(createIcon(act.icon));
      const span = document.createElement('span');
      span.textContent = act.label;
      btn.appendChild(span);

      this._cleanups.push(safeAttachRipple(btn));
      const onClick = (e) => {
        act.onClick?.(e, this);
        if (act.value === 'confirm') {
          this.opts.onConfirm?.(this);
          emitEvent(this.dialog, 'glg:confirm', { dialog: this });
        } else if (act.value === 'cancel') {
          this.opts.onCancel?.(this);
          emitEvent(this.dialog, 'glg:cancel', { dialog: this });
        }
        if (act.closeOnClick !== false) {
          this.close(act.value || 'action');
        }
      };
      btn.addEventListener('click', onClick);
      this._cleanups.push(() => btn.removeEventListener('click', onClick));
      actionsRow.appendChild(btn);
    });

    if (actionsRow.children.length) {
      this.dialog.appendChild(actionsRow);
    }
  }

  _buildDefaultM3Actions() {
    const list = [];
    if (this.opts.cancelLabel !== false && this.opts.cancelLabel) {
      list.push({
        label: this.opts.cancelLabel,
        variant: 'text',
        value: 'cancel',
      });
    }
    if (this.opts.confirmLabel) {
      list.push({
        label: this.opts.confirmLabel,
        variant: this.opts.destructive ? 'error' : 'filled',
        value: 'confirm',
      });
    }
    return list;
  }

  _wireDeclarativeControls() {
    const titleEl = this.dialog.querySelector('.glg-dialog-title, h1, h2, h3');
    if (titleEl && !this.dialog.getAttribute('aria-labelledby')) {
      if (!titleEl.id) titleEl.id = safeUid('glg-dlg-title');
      this.dialog.setAttribute('aria-labelledby', titleEl.id);
    }
    const descEl = this.dialog.querySelector('.glg-dialog-description, p');
    if (descEl && !this.dialog.getAttribute('aria-describedby')) {
      if (!descEl.id) descEl.id = safeUid('glg-dlg-desc');
      this.dialog.setAttribute('aria-describedby', descEl.id);
    }

    this.dialog
      .querySelectorAll('[data-glg-dialog-close], [data-glg-dialog-action], button[value="cancel"], button[value="confirm"]')
      .forEach((btn) => {
        this._cleanups.push(safeAttachRipple(btn));
        const onClick = () => {
          const val = btn.dataset.glgDialogAction || btn.getAttribute('value') || 'close';
          if (val === 'confirm') {
            this.opts.onConfirm?.(this);
            emitEvent(this.dialog, 'glg:confirm', { dialog: this });
          } else if (val === 'cancel') {
            this.opts.onCancel?.(this);
            emitEvent(this.dialog, 'glg:cancel', { dialog: this });
          }
          this.close(val);
        };
        btn.addEventListener('click', onClick);
        this._cleanups.push(() => btn.removeEventListener('click', onClick));
      });
  }

  open() {
    if (this._destroyed || this._open || !this.dialog || !isBrowser()) return;
    this._open = true;
    this._previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    lockBodyScroll();
    this.backdrop.setAttribute('aria-hidden', 'false');

    // Force layout frame for crisp spatial spring scale entrance
    void this.dialog.offsetWidth;
    this.backdrop.dataset.glgOpen = 'true';
    this.dialog.dataset.glgOpen = 'true';

    this._surfaceHandle = safeRegisterSurface(this.dialog, {
      variant: 'overlay',
      blur: 24,
      dispersion: 0.06,
      elevation: 4,
    });

    // Focus trap (for destructive confirmations, focus Cancel safely first!)
    const initialTarget = this.opts.destructive
      ? this.dialog.querySelector('[data-glg-dialog-action="cancel"], button[value="cancel"]') ||
        getFocusableElements(this.dialog)[0]
      : getFocusableElements(this.dialog)[0];

    this._focusTrap = safeCreateFocusTrap(this.dialog, {
      initialFocus: initialTarget || this.dialog,
      returnFocus: false,
      escapeDeactivates: false,
    });
    this._focusTrap.activate();
    requestAnimationFrame(() => {
      if (this._open) {
        (initialTarget || this.dialog).focus({ preventScroll: true });
      }
    });

    // Escape key & backdrop click dismiss
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && this.opts.dismissable) {
        e.preventDefault();
        e.stopPropagation();
        this.opts.onCancel?.(this);
        emitEvent(this.dialog, 'glg:cancel', { dialog: this, reason: 'escape' });
        this.close('cancel');
      }
    };
    const onBackdropClick = (e) => {
      if (e.target === this.backdrop && this.opts.dismissable && this.opts.closeOnBackdrop) {
        this.opts.onCancel?.(this);
        emitEvent(this.dialog, 'glg:cancel', { dialog: this, reason: 'backdrop' });
        this.close('cancel');
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    this.backdrop.addEventListener('pointerdown', onBackdropClick);
    this._openCleanups.push(() => {
      document.removeEventListener('keydown', onKeyDown, true);
      this.backdrop.removeEventListener('pointerdown', onBackdropClick);
    });

    emitEvent(this.dialog, 'glg:open', { dialog: this });
    this.opts.onOpen?.(this);
  }

  close(result = 'close') {
    if (!this._open) return;
    this._open = false;

    this._openCleanups.splice(0).forEach(safeCleanup);
    if (this._focusTrap) {
      this._focusTrap.deactivate();
      this._focusTrap = null;
    }

    this.backdrop.dataset.glgOpen = 'false';
    this.dialog.dataset.glgOpen = 'false';
    this.backdrop.setAttribute('aria-hidden', 'true');

    if (this._surfaceHandle) {
      this._surfaceHandle.destroy();
      this._surfaceHandle = null;
    }

    unlockBodyScroll();

    if (this._previousFocus && this._previousFocus.isConnected) {
      this._previousFocus.focus({ preventScroll: true });
    }

    emitEvent(this.dialog, 'glg:close', { dialog: this, result });
    this.opts.onClose?.(result, this);
  }

  setTitle(title) {
    const el = this._titleEl || this.dialog.querySelector('.glg-dialog-title');
    if (el) el.textContent = title;
  }

  setDescription(description) {
    const el = this._descEl || this.dialog.querySelector('.glg-dialog-description');
    if (el) el.textContent = description;
  }

  setContent(content) {
    const el = this._bodyEl || this.dialog.querySelector('.glg-dialog-body');
    if (el) applySlotContent(el, content);
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    if (this._open) this.close('destroy');
    this._openCleanups.splice(0).forEach(safeCleanup);
    this._cleanups.splice(0).forEach(safeCleanup);
    if (this._backdropCreated && this.backdrop?.isConnected) {
      if (!this._programmatic && this.dialog && this.dialog.parentNode === this.backdrop) {
        this.backdrop.parentNode?.insertBefore(this.dialog, this.backdrop);
      }
      this.backdrop.remove();
    }
  }
}

/* ==========================================================================
   7. GlassAccordion (Verb: Expand) — Parting Tonal Cards -> Elevated Glass
   ========================================================================== */

export class GlassAccordion {
  static mount(el, opts = {}) {
    return new GlassAccordion(resolveEl(el), opts);
  }

  static create(opts = {}) {
    if (!isBrowser()) throw new Error('GlassAccordion.create requires a browser DOM.');
    const root = document.createElement('div');
    root.className = 'glg-accordion';
    root.dataset.glgComponent = 'accordion';
    if (opts.multiple) root.dataset.glgMultiple = 'true';

    (opts.items || []).forEach((item, idx) => {
      const card = document.createElement('div');
      card.className = 'glg-accordion-item';
      card.dataset.glgAccordionId = item.id != null ? String(item.id) : String(idx);
      if (item.expanded) card.dataset.glgExpanded = 'true';

      const heading = document.createElement('h3');
      heading.className = 'glg-accordion-header';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'glg-accordion-trigger';
      btn.setAttribute('aria-expanded', item.expanded ? 'true' : 'false');
      if (item.disabled) btn.disabled = true;

      const titleWrap = document.createElement('span');
      titleWrap.className = 'glg-accordion-title-wrap';
      if (item.icon) titleWrap.appendChild(createIcon(item.icon, 'glg-accordion-icon'));

      const textCol = document.createElement('span');
      textCol.className = 'glg-accordion-text';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = item.title || '';
      textCol.appendChild(titleSpan);
      if (item.subtitle) {
        const sub = document.createElement('span');
        sub.className = 'glg-accordion-subtitle';
        sub.textContent = item.subtitle;
        textCol.appendChild(sub);
      }
      titleWrap.appendChild(textCol);
      btn.appendChild(titleWrap);
      btn.appendChild(createIcon('expand_more', 'glg-accordion-chevron'));
      heading.appendChild(btn);

      const panel = document.createElement('div');
      panel.className = 'glg-accordion-panel';
      const inner = document.createElement('div');
      inner.className = 'glg-accordion-panel-inner';
      if (item.content != null) applySlotContent(inner, item.content);
      panel.appendChild(inner);

      card.appendChild(heading);
      card.appendChild(panel);
      root.appendChild(card);
    });

    if (opts.parent) opts.parent.appendChild(root);
    return new GlassAccordion(root, opts);
  }

  constructor(el, opts = {}) {
    this.el = resolveEl(el);
    this.opts = {
      multiple: this.el?.dataset?.glgMultiple === 'true',
      collapsible: true,
      ...opts,
    };

    this._entries = [];
    this._cleanups = [];
    this._destroyed = false;

    if (this.el && isBrowser()) {
      this._setup();
    }
  }

  _setup() {
    this.el.classList.add('glg-accordion');
    const itemEls = Array.from(this.el.querySelectorAll(':scope > .glg-accordion-item'));

    itemEls.forEach((itemEl, index) => {
      const trigger = itemEl.querySelector('.glg-accordion-trigger, button');
      const panel = itemEl.querySelector('.glg-accordion-panel');
      if (!trigger || !panel) return;

      const id = itemEl.dataset.glgAccordionId || String(index);
      if (!trigger.id) trigger.id = safeUid('glg-acc-btn');
      if (!panel.id) panel.id = safeUid('glg-acc-panel');

      trigger.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'region');
      panel.setAttribute('aria-labelledby', trigger.id);

      const initiallyExpanded =
        itemEl.dataset.glgExpanded === 'true' || trigger.getAttribute('aria-expanded') === 'true';

      const entry = {
        id,
        index,
        itemEl,
        trigger,
        panel,
        expanded: initiallyExpanded,
        cancelSpring: () => {},
        surfaceHandle: null,
      };

      trigger.setAttribute('aria-expanded', String(initiallyExpanded));
      itemEl.dataset.glgExpanded = String(initiallyExpanded);
      panel.hidden = !initiallyExpanded;
      if (initiallyExpanded) {
        entry.surfaceHandle = safeRegisterSurface(itemEl, { variant: 'card', blur: 12, dispersion: 0.08 });
      }

      this._cleanups.push(safeAttachRipple(trigger));

      const onClick = () => {
        if (trigger.disabled) return;
        this.toggle(index);
      };
      const onKeyDown = (e) => this._handleHeaderKeyDown(e, index);

      trigger.addEventListener('click', onClick);
      trigger.addEventListener('keydown', onKeyDown);
      this._cleanups.push(() => {
        trigger.removeEventListener('click', onClick);
        trigger.removeEventListener('keydown', onKeyDown);
      });

      this._entries.push(entry);
    });

    this._syncPartingNeighbors();
  }

  _handleHeaderKeyDown(e, idx) {
    const enabled = this._entries.filter((en) => !en.trigger.disabled);
    if (!enabled.length) return;
    const pos = enabled.findIndex((en) => en.index === idx);

    let nextEntry = null;
    if (e.key === 'ArrowDown') nextEntry = enabled[(pos + 1) % enabled.length];
    else if (e.key === 'ArrowUp') nextEntry = enabled[(pos - 1 + enabled.length) % enabled.length];
    else if (e.key === 'Home') nextEntry = enabled[0];
    else if (e.key === 'End') nextEntry = enabled[enabled.length - 1];

    if (nextEntry) {
      e.preventDefault();
      nextEntry.trigger.focus();
    }
  }

  _resolveEntry(indexOrId) {
    if (typeof indexOrId === 'number') return this._entries[indexOrId] || null;
    return this._entries.find((e) => e.id === String(indexOrId)) || null;
  }

  _syncPartingNeighbors() {
    this._entries.forEach((entry, i) => {
      const prevExpanded = i > 0 && this._entries[i - 1].expanded;
      const nextExpanded = i < this._entries.length - 1 && this._entries[i + 1].expanded;
      entry.itemEl.dataset.glgPartAfter = String(prevExpanded && !entry.expanded);
      entry.itemEl.dataset.glgPartBefore = String(nextExpanded && !entry.expanded);
    });
  }

  _setEntryState(entry, expand, animate = true) {
    if (entry.expanded === expand) return;
    entry.cancelSpring();
    entry.expanded = expand;
    entry.trigger.setAttribute('aria-expanded', String(expand));
    entry.itemEl.dataset.glgExpanded = String(expand);

    // Elevate to WebGL2 optical glass only while expanded; collapsed cards stay pure M3 tonal
    if (expand) {
      if (!entry.surfaceHandle) {
        entry.surfaceHandle = safeRegisterSurface(entry.itemEl, {
          variant: 'card',
          blur: 12,
          dispersion: 0.08,
        });
      }
    } else if (entry.surfaceHandle) {
      entry.surfaceHandle.destroy();
      entry.surfaceHandle = null;
    }

    const panel = entry.panel;
    if (!animate || safeReducedMotion()) {
      panel.style.height = '';
      panel.style.opacity = '';
      panel.hidden = !expand;
      return;
    }

    if (expand) {
      const startH = panel.hidden ? 0 : panel.offsetHeight;
      panel.hidden = false;
      panel.style.height = 'auto';
      const targetH = panel.scrollHeight;
      panel.style.height = `${startH}px`;
      panel.style.opacity = '0';

      entry.cancelSpring = runSpringAnimation({
        from: startH,
        to: targetH,
        stiffness: 240,
        damping: 26,
        precision: 0.5,
        onUpdate: (h) => {
          const clamped = Math.max(0, h);
          panel.style.height = `${clamped.toFixed(1)}px`;
          panel.style.opacity = String(Math.min(1, targetH > 0 ? clamped / targetH : 1));
          entry.surfaceHandle?.update?.();
        },
        onComplete: () => {
          panel.style.height = '';
          panel.style.opacity = '';
          entry.surfaceHandle?.update?.();
        },
      });
    } else {
      const startH = panel.offsetHeight;
      panel.style.height = `${startH}px`;

      entry.cancelSpring = runSpringAnimation({
        from: startH,
        to: 0,
        stiffness: 280,
        damping: 28,
        precision: 0.5,
        onUpdate: (h) => {
          const clamped = Math.max(0, h);
          panel.style.height = `${clamped.toFixed(1)}px`;
          panel.style.opacity = String(Math.max(0, startH > 0 ? clamped / startH : 0));
        },
        onComplete: () => {
          panel.hidden = true;
          panel.style.height = '';
          panel.style.opacity = '';
        },
      });
    }
  }

  expand(indexOrId) {
    const entry = this._resolveEntry(indexOrId);
    if (!entry || entry.trigger.disabled || entry.expanded) return;

    if (!this.opts.multiple) {
      this._entries.forEach((other) => {
        if (other !== entry && other.expanded) this._setEntryState(other, false, true);
      });
    }
    this._setEntryState(entry, true, true);
    this._syncPartingNeighbors();
    this._notify(entry);
  }

  collapse(indexOrId) {
    const entry = this._resolveEntry(indexOrId);
    if (!entry || !entry.expanded) return;
    if (!this.opts.collapsible && this.getExpanded().length <= 1) return;

    this._setEntryState(entry, false, true);
    this._syncPartingNeighbors();
    this._notify(entry);
  }

  toggle(indexOrId) {
    const entry = this._resolveEntry(indexOrId);
    if (!entry) return;
    if (entry.expanded) this.collapse(entry.index);
    else this.expand(entry.index);
  }

  expandAll() {
    if (!this.opts.multiple) return;
    this._entries.forEach((entry) => {
      if (!entry.trigger.disabled) this._setEntryState(entry, true, true);
    });
    this._syncPartingNeighbors();
    this._notify(null);
  }

  collapseAll() {
    this._entries.forEach((entry) => this._setEntryState(entry, false, true));
    this._syncPartingNeighbors();
    this._notify(null);
  }

  getExpanded() {
    return this._entries.filter((e) => e.expanded).map((e) => e.id);
  }

  _notify(changedEntry) {
    const expanded = this.getExpanded();
    emitEvent(this.el, 'glg:change', {
      expanded,
      index: changedEntry?.index ?? -1,
      id: changedEntry?.id ?? null,
    });
    this.opts.onChange?.(expanded, changedEntry?.id ?? null);
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._entries.forEach((e) => {
      e.cancelSpring();
      e.surfaceHandle?.destroy?.();
    });
    this._entries = [];
    this._cleanups.splice(0).forEach(safeCleanup);
  }
}

/* ==========================================================================
   8. GlassToaster (Verb: Arrive) — Spring Stack + Hover Expand + Page-Lean
   ========================================================================== */

const VARIANT_ICONS = {
  info: 'info',
  success: 'check_circle',
  warning: 'warning',
  error: 'error',
};

let _defaultToaster = null;

export class GlassToaster {
  static mount(el, opts = {}) {
    return new GlassToaster(resolveEl(el), opts);
  }

  static create(opts = {}) {
    if (!isBrowser()) throw new Error('GlassToaster.create requires a browser DOM.');
    const root = document.createElement('div');
    root.className = 'glg-toaster';
    root.dataset.glgComponent = 'toaster';
    if (opts.position) root.dataset.glgPosition = opts.position;
    if (opts.tone) root.dataset.glgTone = opts.tone;
    (opts.parent || document.body).appendChild(root);
    return new GlassToaster(root, opts);
  }

  static getDefault(opts = {}) {
    if (!_defaultToaster || _defaultToaster._destroyed || !_defaultToaster.el?.isConnected) {
      _defaultToaster = GlassToaster.create(opts);
    }
    return _defaultToaster;
  }

  constructor(el, opts = {}) {
    this.el = resolveEl(el);
    this.opts = {
      position: this.el?.dataset?.glgPosition || 'bottom-end',
      tone: this.el?.dataset?.glgTone || 'inverse',
      maxVisible: 3,
      duration: 4500,
      pageLean: true,
      leanStrength: 0.35,
      leanTarget: null,
      gap: 10,
      ...opts,
    };

    this._toasts = []; // newest at index 0
    this._expanded = false;
    this._cleanups = [];
    this._destroyed = false;

    if (this.el && isBrowser()) {
      this._setup();
    }
  }

  _setup() {
    this.el.classList.add('glg-toaster');
    this.el.dataset.glgPosition = this.opts.position;
    this.el.dataset.glgTone = this.opts.tone;
    this.el.setAttribute('role', 'region');
    this.el.setAttribute('aria-label', this.opts.ariaLabel || 'Notifications');

    this.listEl = this.el.querySelector('.glg-toaster-list');
    if (!this.listEl) {
      this.listEl = document.createElement('div');
      this.listEl.className = 'glg-toaster-list';
      this.el.appendChild(this.listEl);
    }

    const onEnter = () => this._setExpanded(true);
    const onLeave = () => {
      if (!this.el.contains(document.activeElement)) this._setExpanded(false);
    };
    const onFocusIn = () => this._setExpanded(true);
    const onFocusOut = (e) => {
      if (!this.el.contains(e.relatedTarget)) this._setExpanded(false);
    };

    this.el.addEventListener('pointerenter', onEnter);
    this.el.addEventListener('pointerleave', onLeave);
    this.el.addEventListener('focusin', onFocusIn);
    this.el.addEventListener('focusout', onFocusOut);
    this._cleanups.push(() => {
      this.el.removeEventListener('pointerenter', onEnter);
      this.el.removeEventListener('pointerleave', onLeave);
      this.el.removeEventListener('focusin', onFocusIn);
      this.el.removeEventListener('focusout', onFocusOut);
    });
  }

  _setExpanded(expanded) {
    if (this._expanded === expanded) return;
    this._expanded = expanded;
    this.el.dataset.glgExpanded = String(expanded);

    // Pause / resume auto-dismiss timers smoothly
    const now = performance.now();
    this._toasts.forEach((t) => {
      if (t.duration <= 0 || !Number.isFinite(t.duration)) return;
      if (expanded) {
        if (t.timerId) {
          clearTimeout(t.timerId);
          t.timerId = 0;
          t.remaining = Math.max(600, t.remaining - (now - t.startedAt));
        }
      } else if (!t.exiting) {
        this._scheduleAutoDismiss(t);
      }
    });

    this._layoutStack();
  }

  _scheduleAutoDismiss(toastRec) {
    if (toastRec.duration <= 0 || !Number.isFinite(toastRec.duration) || this._expanded) return;
    clearTimeout(toastRec.timerId);
    toastRec.startedAt = performance.now();
    toastRec.timerId = window.setTimeout(() => {
      this.dismiss(toastRec.id);
    }, toastRec.remaining);
  }

  _layoutStack() {
    if (!this.listEl) return;
    const active = this._toasts.filter((t) => !t.exiting);
    const isTop = String(this.opts.position).startsWith('top');
    const dirSign = isTop ? 1 : -1;
    const gap = this.opts.gap;

    let expandedOffset = 0;
    let maxHeight = 0;

    active.forEach((t, idx) => {
      const h = t.el.offsetHeight || 56;
      const hidden = idx >= this.opts.maxVisible;
      t.el.dataset.glgHiddenStack = String(hidden);
      t.el.style.setProperty('--glg-toast-z', String(100 - idx));

      if (this._expanded) {
        const y = dirSign * expandedOffset;
        t.el.style.setProperty('--glg-toast-y', `${y}px`);
        t.el.style.setProperty('--glg-toast-scale', '1');
        t.el.style.setProperty('--glg-toast-opacity', hidden ? '0' : '1');
        if (!hidden) {
          expandedOffset += h + gap;
          maxHeight = expandedOffset - gap;
        }
      } else {
        const collapsedY = dirSign * idx * 11;
        const scale = Math.max(0.84, 1 - idx * 0.05);
        const opacity = hidden ? 0 : Math.max(0.55, 1 - idx * 0.16);
        t.el.style.setProperty('--glg-toast-y', `${collapsedY}px`);
        t.el.style.setProperty('--glg-toast-scale', String(scale));
        t.el.style.setProperty('--glg-toast-opacity', String(opacity));
        if (idx === 0) maxHeight = h + Math.min(active.length - 1, this.opts.maxVisible - 1) * 11;
      }
    });

    this.listEl.style.height = `${Math.max(0, maxHeight)}px`;
  }

  _bindSwipeDismiss(toastRec) {
    const el = toastRec.el;
    let startX = 0;
    let deltaX = 0;
    let dragging = false;

    const onDown = (e) => {
      if (e.target.closest('button, a')) return;
      dragging = true;
      startX = e.clientX;
      deltaX = 0;
      el.dataset.glgDragging = 'true';
      el.setPointerCapture?.(e.pointerId);
    };

    const onMove = (e) => {
      if (!dragging) return;
      deltaX = e.clientX - startX;
      el.style.setProperty('--glg-toast-drag-x', `${deltaX}px`);
      el.style.setProperty('--glg-toast-opacity', String(Math.max(0.2, 1 - Math.abs(deltaX) / 220)));
    };

    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      el.dataset.glgDragging = 'false';
      if (Math.abs(deltaX) > 84) {
        el.style.setProperty('--glg-toast-exit-x', `${deltaX > 0 ? 180 : -180}px`);
        this.dismiss(toastRec.id);
      } else {
        el.style.setProperty('--glg-toast-drag-x', '0px');
        this._layoutStack();
      }
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    toastRec.cleanups.push(() => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    });
  }

  toast(input) {
    if (!isBrowser() || this._destroyed) return null;
    const cfg = typeof input === 'string' ? { title: input } : { ...input };
    const id = cfg.id || safeUid('glg-toast');
    const variant = cfg.variant || 'default';
    // Per M3 rules: never auto-dismiss an error snackbar unless caller explicitly provides duration
    const duration =
      cfg.duration !== undefined
        ? cfg.duration
        : variant === 'error'
          ? 0
          : this.opts.duration;

    const el = document.createElement('div');
    el.className = 'glg-toast';
    el.dataset.glgToastId = id;
    el.dataset.glgVariant = variant;
    el.dataset.glgState = 'entering';
    el.setAttribute('role', variant === 'error' || variant === 'warning' ? 'alert' : 'status');
    el.setAttribute('aria-live', variant === 'error' ? 'assertive' : 'polite');
    el.setAttribute('aria-atomic', 'true');

    const iconName = cfg.icon ?? VARIANT_ICONS[variant] ?? '';
    if (iconName) {
      el.appendChild(createIcon(iconName, 'glg-toast-icon'));
    }

    const content = document.createElement('div');
    content.className = 'glg-toast-content';

    if (cfg.title) {
      const titleEl = document.createElement('div');
      titleEl.className = 'glg-toast-title';
      titleEl.textContent = cfg.title;
      content.appendChild(titleEl);
    }
    if (cfg.description) {
      const descEl = document.createElement('div');
      descEl.className = 'glg-toast-description';
      descEl.textContent = cfg.description;
      content.appendChild(descEl);
    }
    el.appendChild(content);

    const actions = document.createElement('div');
    actions.className = 'glg-toast-actions';
    const cleanups = [];

    if (cfg.actionLabel) {
      const actBtn = document.createElement('button');
      actBtn.type = 'button';
      actBtn.className = 'glg-toast-action';
      actBtn.textContent = cfg.actionLabel;
      cleanups.push(safeAttachRipple(actBtn));
      const onAction = (e) => {
        cfg.onAction?.(e, id);
        if (cfg.dismissOnAction !== false) this.dismiss(id);
      };
      actBtn.addEventListener('click', onAction);
      cleanups.push(() => actBtn.removeEventListener('click', onAction));
      actions.appendChild(actBtn);
    }

    if (cfg.dismissible !== false) {
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'glg-toast-dismiss';
      closeBtn.setAttribute('aria-label', 'Dismiss notification');
      closeBtn.appendChild(createIcon('close'));
      const onClose = () => this.dismiss(id);
      closeBtn.addEventListener('click', onClose);
      cleanups.push(() => closeBtn.removeEventListener('click', onClose));
      actions.appendChild(closeBtn);
    }

    if (actions.children.length) el.appendChild(actions);

    const record = {
      id,
      el,
      variant,
      title: cfg.title || '',
      description: cfg.description || '',
      duration,
      remaining: duration,
      startedAt: 0,
      timerId: 0,
      exiting: false,
      onDismiss: cfg.onDismiss,
      cleanups,
    };

    this._bindSwipeDismiss(record);
    this._toasts.unshift(record);
    this.listEl.appendChild(el);

    // Paint entrance on next frame
    void el.offsetWidth;
    el.dataset.glgState = 'visible';
    this._layoutStack();
    this._scheduleAutoDismiss(record);

    // Subtle page-lean on arrival via core triggerPageLean
    if (this.opts.pageLean && !safeReducedMotion()) {
      const target =
        resolveEl(this.opts.leanTarget) ||
        document.querySelector('[data-glg-page-shell], main') ||
        document.body;
      const pos = String(this.opts.position);
      const dir = pos.includes('start') ? 'left' : pos.includes('center') ? 'down' : 'right';
      safePageLean(target, dir, this.opts.leanStrength);
    }

    const announcement = [cfg.title, cfg.description].filter(Boolean).join('. ');
    if (announcement) safeAnnounce(announcement, variant === 'error' ? 'assertive' : 'polite');

    emitEvent(this.el, 'glg:toast', { id, variant, title: cfg.title });
    return id;
  }

  update(id, patch = {}) {
    const rec = this._toasts.find((t) => t.id === id);
    if (!rec) return;
    if (patch.title !== undefined) {
      rec.title = patch.title;
      const tEl = rec.el.querySelector('.glg-toast-title');
      if (tEl) tEl.textContent = patch.title;
    }
    if (patch.description !== undefined) {
      rec.description = patch.description;
      const dEl = rec.el.querySelector('.glg-toast-description');
      if (dEl) dEl.textContent = patch.description;
    }
    if (patch.variant) {
      rec.variant = patch.variant;
      rec.el.dataset.glgVariant = patch.variant;
    }
    this._layoutStack();
  }

  dismiss(id) {
    const idx = this._toasts.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const rec = this._toasts[idx];
    if (rec.exiting) return;

    rec.exiting = true;
    clearTimeout(rec.timerId);
    rec.el.dataset.glgState = 'exiting';
    this._layoutStack();

    const finish = () => {
      const i = this._toasts.indexOf(rec);
      if (i >= 0) this._toasts.splice(i, 1);
      rec.cleanups.splice(0).forEach(safeCleanup);
      rec.el.remove();
      this._layoutStack();
      rec.onDismiss?.(id);
    };

    const delay = safeReducedMotion() ? 0 : 240;
    if (delay === 0) finish();
    else window.setTimeout(finish, delay);
  }

  dismissAll() {
    [...this._toasts].forEach((t) => this.dismiss(t.id));
  }

  getToasts() {
    return this._toasts.filter((t) => !t.exiting).map(({ id, title, description, variant }) => ({
      id,
      title,
      description,
      variant,
    }));
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._toasts.forEach((t) => {
      clearTimeout(t.timerId);
      t.cleanups.splice(0).forEach(safeCleanup);
      t.el.remove();
    });
    this._toasts = [];
    this._cleanups.splice(0).forEach(safeCleanup);
    if (_defaultToaster === this) _defaultToaster = null;
  }
}

/* ==========================================================================
   9. GlassCarousel (Verb: Browse) — Spring-Snapping Optical Card Carousel
   ========================================================================== */

export class GlassCarousel {
  static mount(el, opts = {}) {
    return new GlassCarousel(resolveEl(el), opts);
  }

  static create(opts = {}) {
    if (!isBrowser()) throw new Error('GlassCarousel.create requires a browser DOM.');
    const root = document.createElement('div');
    root.className = 'glg-carousel';
    root.dataset.glgComponent = 'carousel';

    const stage = document.createElement('div');
    stage.className = 'glg-carousel-stage';

    const viewport = document.createElement('div');
    viewport.className = 'glg-carousel-viewport';

    const track = document.createElement('div');
    track.className = 'glg-carousel-track';

    (opts.slides || []).forEach((s, idx) => {
      const slide = document.createElement('div');
      slide.className = 'glg-carousel-slide';
      if (s.ariaLabel) slide.setAttribute('aria-label', s.ariaLabel);

      if (s instanceof Node) {
        slide.appendChild(s);
      } else {
        if (s.title) {
          const h = document.createElement('h3');
          h.className = 'glg-title-medium';
          h.style.margin = '0 0 6px';
          h.textContent = s.title;
          slide.appendChild(h);
        }
        if (s.subtitle) {
          const p = document.createElement('p');
          p.className = 'glg-body-medium';
          p.style.margin = '0';
          p.style.color = 'var(--md-sys-color-on-surface-variant)';
          p.textContent = s.subtitle;
          slide.appendChild(p);
        }
        if (s.content != null) {
          const body = document.createElement('div');
          applySlotContent(body, s.content);
          slide.appendChild(body);
        }
      }
      track.appendChild(slide);
    });

    viewport.appendChild(track);
    stage.appendChild(viewport);
    root.appendChild(stage);

    if (opts.parent) opts.parent.appendChild(root);
    return new GlassCarousel(root, opts);
  }

  constructor(el, opts = {}) {
    this.el = resolveEl(el);
    this.opts = {
      loop: this.el?.dataset?.glgLoop === 'true',
      gap: Number(this.el?.dataset?.glgGap || 16),
      slidesPerView: Number(this.el?.dataset?.glgSlidesPerView || 1),
      autoplay: Number(this.el?.dataset?.glgAutoplay || 0),
      showControls: true,
      showIndicators: true,
      label: this.el?.getAttribute?.('aria-label') || 'Carousel',
      initialIndex: 0,
      ...opts,
    };

    this._index = 0;
    this._x = 0;
    this._slideStride = 0;
    this._cancelSpring = () => {};
    this._autoplayTimer = 0;
    this._cleanups = [];
    this._destroyed = false;

    if (this.el && isBrowser()) {
      this._setup();
    }
  }

  _setup() {
    this.el.classList.add('glg-carousel');
    this.el.setAttribute('role', 'region');
    this.el.setAttribute('aria-roledescription', 'carousel');
    this.el.setAttribute('aria-label', this.opts.label);
    if (!this.el.hasAttribute('tabindex')) this.el.setAttribute('tabindex', '0');

    this.stage = this.el.querySelector('.glg-carousel-stage');
    this.viewport = this.el.querySelector('.glg-carousel-viewport');
    this.track = this.el.querySelector('.glg-carousel-track');

    // Auto-wrap bare declarative slides if needed
    if (!this.track) {
      const bareSlides = Array.from(this.el.querySelectorAll(':scope > .glg-carousel-slide'));
      this.stage = document.createElement('div');
      this.stage.className = 'glg-carousel-stage';
      this.viewport = document.createElement('div');
      this.viewport.className = 'glg-carousel-viewport';
      this.track = document.createElement('div');
      this.track.className = 'glg-carousel-track';
      bareSlides.forEach((s) => this.track.appendChild(s));
      this.viewport.appendChild(this.track);
      this.stage.appendChild(this.viewport);
      this.el.prepend(this.stage);
    }

    this.el.style.setProperty('--glg-carousel-gap', `${this.opts.gap}px`);
    this.el.style.setProperty('--glg-carousel-per-view', String(this.opts.slidesPerView));

    this._slides = Array.from(this.track.querySelectorAll(':scope > .glg-carousel-slide'));
    this._slides.forEach((slide, i) => {
      slide.setAttribute('role', 'group');
      slide.setAttribute('aria-roledescription', 'slide');
      if (!slide.getAttribute('aria-label')) {
        slide.setAttribute('aria-label', `Slide ${i + 1} of ${this._slides.length}`);
      }
    });

    if (this.opts.showControls) this._setupControls();
    if (this.opts.showIndicators) this._setupIndicators();

    this._bindDrag();
    this._bindKeyboard();

    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => this.refresh());
      ro.observe(this.viewport);
      this._cleanups.push(() => ro.disconnect());
    }

    this._measure();
    this.goTo(this.opts.initialIndex, { animate: false, silent: true });

    if (this.opts.autoplay > 0 && !safeReducedMotion()) {
      this._startAutoplay();
      const pause = () => this._stopAutoplay();
      const resume = () => this._startAutoplay();
      this.el.addEventListener('pointerenter', pause);
      this.el.addEventListener('pointerleave', resume);
      this.el.addEventListener('focusin', pause);
      this.el.addEventListener('focusout', resume);
      this._cleanups.push(() => {
        this.el.removeEventListener('pointerenter', pause);
        this.el.removeEventListener('pointerleave', resume);
        this.el.removeEventListener('focusin', pause);
        this.el.removeEventListener('focusout', resume);
      });
    }
  }

  _setupControls() {
    let controls = this.el.querySelector('.glg-carousel-controls');
    if (!controls) {
      controls = document.createElement('div');
      controls.className = 'glg-carousel-controls';
      this.prevBtn = document.createElement('button');
      this.prevBtn.type = 'button';
      this.prevBtn.className = 'glg-carousel-nav glg-carousel-prev';
      this.prevBtn.setAttribute('aria-label', 'Previous slide');
      this.prevBtn.appendChild(createIcon('chevron_left'));

      this.nextBtn = document.createElement('button');
      this.nextBtn.type = 'button';
      this.nextBtn.className = 'glg-carousel-nav glg-carousel-next';
      this.nextBtn.setAttribute('aria-label', 'Next slide');
      this.nextBtn.appendChild(createIcon('chevron_right'));

      controls.appendChild(this.prevBtn);
      controls.appendChild(this.nextBtn);
      (this.stage || this.el).appendChild(controls);
    } else {
      this.prevBtn = controls.querySelector('.glg-carousel-prev');
      this.nextBtn = controls.querySelector('.glg-carousel-next');
    }

    [this.prevBtn, this.nextBtn].filter(Boolean).forEach((btn) => {
      const surf = safeRegisterSurface(btn, { variant: 'clear', blur: 14, dispersion: 0.16 });
      this._cleanups.push(() => surf.destroy());
      this._cleanups.push(
        safeAttachFluid(btn, { strength: 0.9, ripple: false, surfaceHandle: surf })
      );
      this._cleanups.push(safeAttachRipple(btn));
    });

    const onPrev = () => this.prev();
    const onNext = () => this.next();
    this.prevBtn?.addEventListener('click', onPrev);
    this.nextBtn?.addEventListener('click', onNext);
    this._cleanups.push(() => {
      this.prevBtn?.removeEventListener('click', onPrev);
      this.nextBtn?.removeEventListener('click', onNext);
    });
  }

  _setupIndicators() {
    let dotsWrap = this.el.querySelector('.glg-carousel-dots');
    if (!dotsWrap) {
      dotsWrap = document.createElement('div');
      dotsWrap.className = 'glg-carousel-dots';
      dotsWrap.setAttribute('role', 'tablist');
      dotsWrap.setAttribute('aria-label', 'Slide indicators');
      this.el.appendChild(dotsWrap);
    }
    this._dotsWrap = dotsWrap;
    this._renderDots();
  }

  _renderDots() {
    if (!this._dotsWrap) return;
    this._dotsWrap.replaceChildren();
    const count = this._maxIndex() + 1;
    this._dots = [];
    for (let i = 0; i < count; i += 1) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'glg-carousel-dot';
      dot.setAttribute('role', 'tab');
      dot.setAttribute('aria-label', `Go to slide ${i + 1}`);
      dot.setAttribute('aria-selected', i === this._index ? 'true' : 'false');
      dot.addEventListener('click', () => this.goTo(i));
      this._dotsWrap.appendChild(dot);
      this._dots.push(dot);
    }
  }

  _maxIndex() {
    return Math.max(0, this._slides.length - Math.max(1, Math.floor(this.opts.slidesPerView)));
  }

  _measure() {
    const first = this._slides[0];
    if (!first) {
      this._slideStride = 0;
      return;
    }
    this._slideStride = first.offsetWidth + this.opts.gap;
  }

  _applyTrackX(x) {
    this._x = x;
    this.track.style.setProperty('--glg-carousel-x', `${x.toFixed(2)}px`);

    if (this._slideStride > 0) {
      const floatIdx = -x / this._slideStride;
      this._slides.forEach((slide, i) => {
        const dist = Math.min(1, Math.abs(i - floatIdx));
        const scale = safeReducedMotion() ? 1 : 1 - dist * 0.028;
        slide.style.setProperty('--glg-slide-progress', (i - floatIdx).toFixed(3));
        slide.style.setProperty('--glg-slide-scale', scale.toFixed(4));
      });
    }
  }

  _bindDrag() {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startTrackX = 0;
    let velocity = 0;
    let lastX = 0;
    let lastTime = 0;

    const onDown = (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (e.target.closest('button, a, input, select, textarea')) return;
      this._cancelSpring();
      dragging = true;
      moved = false;
      startX = e.clientX;
      startTrackX = this._x;
      lastX = e.clientX;
      lastTime = performance.now();
      velocity = 0;
      this.viewport.dataset.glgDragging = 'true';
      this.viewport.setPointerCapture?.(e.pointerId);
    };

    const onMove = (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) > 6) moved = true;

      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      velocity = 0.65 * velocity + 0.35 * ((e.clientX - lastX) / dt) * 1000;
      lastX = e.clientX;
      lastTime = now;

      let nextX = startTrackX + dx;
      const minX = -this._maxIndex() * this._slideStride;
      const maxX = 0;
      // Elastic rubber-band resistance past carousel edges
      if (nextX > maxX) nextX = maxX + (nextX - maxX) * 0.28;
      else if (nextX < minX) nextX = minX + (nextX - minX) * 0.28;

      this._applyTrackX(nextX);
    };

    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      this.viewport.dataset.glgDragging = 'false';

      if (this._slideStride <= 0) return;
      const projectedX = this._x + velocity * 0.14;
      let targetIdx = Math.round(-projectedX / this._slideStride);

      if (this.opts.loop) {
        const count = this._maxIndex() + 1;
        targetIdx = ((targetIdx % count) + count) % count;
      } else {
        targetIdx = Math.max(0, Math.min(this._maxIndex(), targetIdx));
      }

      this.goTo(targetIdx, { velocity });
    };

    const onClickCapture = (e) => {
      if (moved) {
        e.preventDefault();
        e.stopPropagation();
        moved = false;
      }
    };

    this.viewport.addEventListener('pointerdown', onDown);
    this.viewport.addEventListener('pointermove', onMove);
    this.viewport.addEventListener('pointerup', onUp);
    this.viewport.addEventListener('pointercancel', onUp);
    this.viewport.addEventListener('click', onClickCapture, true);
    this._cleanups.push(() => {
      this.viewport.removeEventListener('pointerdown', onDown);
      this.viewport.removeEventListener('pointermove', onMove);
      this.viewport.removeEventListener('pointerup', onUp);
      this.viewport.removeEventListener('pointercancel', onUp);
      this.viewport.removeEventListener('click', onClickCapture, true);
    });
  }

  _bindKeyboard() {
    const onKeyDown = (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.prev();
      } else if (e.key === 'Home') {
        e.preventDefault();
        this.goTo(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        this.goTo(this._maxIndex());
      }
    };
    this.el.addEventListener('keydown', onKeyDown);
    this._cleanups.push(() => this.el.removeEventListener('keydown', onKeyDown));
  }

  _syncControls() {
    const max = this._maxIndex();
    if (this.prevBtn) this.prevBtn.disabled = !this.opts.loop && this._index <= 0;
    if (this.nextBtn) this.nextBtn.disabled = !this.opts.loop && this._index >= max;

    this._slides.forEach((slide, i) => {
      slide.dataset.glgActive = String(i === this._index);
    });
    this._dots?.forEach((dot, i) => {
      dot.setAttribute('aria-selected', String(i === this._index));
    });
  }

  _startAutoplay() {
    this._stopAutoplay();
    if (this.opts.autoplay > 0 && !safeReducedMotion()) {
      this._autoplayTimer = window.setInterval(() => {
        const nextIdx = this._index >= this._maxIndex() ? 0 : this._index + 1;
        this.goTo(nextIdx);
      }, this.opts.autoplay);
    }
  }

  _stopAutoplay() {
    if (this._autoplayTimer) {
      clearInterval(this._autoplayTimer);
      this._autoplayTimer = 0;
    }
  }

  goTo(index, { animate = true, velocity = 0, silent = false } = {}) {
    const max = this._maxIndex();
    let target = index;
    if (this.opts.loop && max > 0) {
      const count = max + 1;
      target = ((index % count) + count) % count;
    } else {
      target = Math.max(0, Math.min(max, index));
    }

    const previousIndex = this._index;
    this._index = target;
    this._syncControls();

    this._measure();
    const targetX = -target * this._slideStride;

    this._cancelSpring();
    if (!animate || safeReducedMotion()) {
      this._applyTrackX(targetX);
    } else {
      this._cancelSpring = runSpringAnimation({
        from: this._x,
        to: targetX,
        velocity,
        stiffness: 320,
        damping: 30,
        precision: 0.4,
        onUpdate: (val) => this._applyTrackX(val),
      });
    }

    if (!silent && previousIndex !== target) {
      safeAnnounce(`Slide ${target + 1} of ${this._slides.length}`, 'polite');
      emitEvent(this.el, 'glg:slide', {
        index: target,
        previousIndex,
        count: this._slides.length,
      });
      this.opts.onSlide?.(target, previousIndex);
    }
  }

  next() {
    this.goTo(this._index + 1);
  }

  prev() {
    this.goTo(this._index - 1);
  }

  getIndex() {
    return this._index;
  }

  getCount() {
    return this._slides.length;
  }

  refresh() {
    this._measure();
    this._applyTrackX(-this._index * this._slideStride);
    this._syncControls();
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._stopAutoplay();
    this._cancelSpring();
    this._cleanups.splice(0).forEach(safeCleanup);
  }
}

/* ==========================================================================
   10. sweepPage (Verb: Sweep) — 4-Color Google Liquid-Glass Page Transition
   ========================================================================== */

const GOOGLE_SWEEP_COLORS = ['#1A73E8', '#D93025', '#F9AB00', '#188038'];

/**
 * Performs a 4-color Google translucent liquid-glass optical sweep transition
 * (`#1A73E8` Blue, `#D93025` Red, `#F9AB00` Yellow, `#188038` Green).
 * Invokes `onMidpoint()` at peak coverage and resolves when the transition completes.
 * Degrades to an instant neutral crossfade under `prefers-reduced-motion`.
 */
export async function sweepPage(options = {}) {
  const {
    onMidpoint = null,
    direction = 'left-to-right',
    duration = 860,
    colors = GOOGLE_SWEEP_COLORS,
    blur = 18,
    container = null,
    label = '',
  } = options;

  if (!isBrowser()) {
    if (typeof onMidpoint === 'function') await onMidpoint();
    return;
  }

  const host = resolveEl(container) || document.body;
  const scoped = host !== document.body && host !== document.documentElement;
  const reduced = safeReducedMotion();

  const overlay = document.createElement('div');
  overlay.className = 'glg-sweep-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.dataset.glgDirection = direction;
  overlay.dataset.glgPhase = 'enter';
  if (scoped) overlay.dataset.glgScoped = 'true';
  if (reduced) overlay.dataset.glgReduced = 'true';
  overlay.style.setProperty('--glg-sweep-blur', `${blur}px`);

  const veil = document.createElement('div');
  veil.className = 'glg-sweep-veil';
  overlay.appendChild(veil);

  const wait = (ms) => new Promise((r) => window.setTimeout(r, ms));

  try {
    host.appendChild(overlay);

    if (reduced) {
      // Reduced-motion: crisp instant crossfade without ribbon sweep motion
      void overlay.offsetWidth;
      overlay.dataset.glgPhase = 'peak';
      await wait(75);
      if (typeof onMidpoint === 'function') await onMidpoint();
      if (label) safeAnnounce(label, 'polite');
      overlay.dataset.glgPhase = 'exit';
      await wait(80);
      return;
    }

    const bandsWrap = document.createElement('div');
    bandsWrap.className = 'glg-sweep-bands';

    const palette = [
      colors[0] || GOOGLE_SWEEP_COLORS[0],
      colors[1] || GOOGLE_SWEEP_COLORS[1],
      colors[2] || GOOGLE_SWEEP_COLORS[2],
      colors[3] || GOOGLE_SWEEP_COLORS[3],
    ];

    palette.forEach((hex, idx) => {
      overlay.style.setProperty(`--glg-sweep-c${idx}`, hex);
      const band = document.createElement('div');
      band.className = 'glg-sweep-band';
      band.dataset.glgBand = String(idx);
      band.style.setProperty('--glg-band-color', hex);
      bandsWrap.appendChild(band);
    });
    overlay.appendChild(bandsWrap);

    const transformFrames = {
      'left-to-right': [
        'translate3d(-118%, 0, 0) skewX(-10deg)',
        'translate3d(0%, 0, 0) skewX(-6deg)',
        'translate3d(118%, 0, 0) skewX(-10deg)',
      ],
      'right-to-left': [
        'translate3d(118%, 0, 0) skewX(10deg)',
        'translate3d(0%, 0, 0) skewX(6deg)',
        'translate3d(-118%, 0, 0) skewX(10deg)',
      ],
      'bottom-to-top': [
        'translate3d(0, 118%, 0) skewY(-5deg)',
        'translate3d(0, 0%, 0) skewY(-2deg)',
        'translate3d(0, -118%, 0) skewY(-5deg)',
      ],
      'top-to-bottom': [
        'translate3d(0, -118%, 0) skewY(5deg)',
        'translate3d(0, 0%, 0) skewY(2deg)',
        'translate3d(0, 118%, 0) skewY(5deg)',
      ],
    }[direction] || [
      'translate3d(-118%, 0, 0) skewX(-10deg)',
      'translate3d(0%, 0, 0) skewX(-6deg)',
      'translate3d(118%, 0, 0) skewX(-10deg)',
    ];

    const halfDur = Math.max(160, Math.round(duration * 0.48));
    const exitDur = Math.max(160, duration - halfDur);

    const bandEls = Array.from(bandsWrap.children);
    const animateSweep = (targetTransform, ms, easing) => {
      if (typeof bandsWrap.animate === 'function') {
        const mainAnim = bandsWrap.animate(
          [{ transform: bandsWrap.style.transform || transformFrames[0] }, { transform: targetTransform }],
          { duration: ms, easing, fill: 'forwards' }
        );
        // Subtle per-ribbon stagger for layered liquid Google refraction feel
        bandEls.forEach((b, i) => {
          const shift = direction.includes('left') || direction.includes('right') ? `${(i - 1.5) * 18}px` : '0px';
          b.animate([{ transform: `translateX(${shift})` }, { transform: 'translateX(0px)' }], {
            duration: ms,
            delay: i * 18,
            easing,
            fill: 'forwards',
          });
        });
        return mainAnim.finished
          .then(() => {
            bandsWrap.style.transform = targetTransform;
          })
          .catch(() => {});
      }
      bandsWrap.style.transition = `transform ${ms}ms ${easing}`;
      bandsWrap.style.transform = targetTransform;
      return wait(ms);
    };

    bandsWrap.style.transform = transformFrames[0];
    void overlay.offsetWidth;
    overlay.dataset.glgPhase = 'peak';

    await animateSweep(transformFrames[1], halfDur, 'cubic-bezier(0.22, 1, 0.36, 1)');

    if (typeof onMidpoint === 'function') {
      await onMidpoint();
    }
    if (label) safeAnnounce(label, 'polite');

    overlay.dataset.glgPhase = 'exit';
    await animateSweep(transformFrames[2], exitDur, 'cubic-bezier(0.4, 0, 0.2, 1)');
  } finally {
    if (overlay.isConnected) overlay.remove();
  }
}

/* ==========================================================================
   11. initOverlays(root = document) — Declarative Auto-Mounter
   ========================================================================== */

const OVERLAY_REGISTRY = {
  popup: GlassPopup,
  select: GlassSelect,
  'dropdown-menu': GlassDropdownMenu,
  popover: GlassPopover,
  menu: GlassMenu,
  dialog: GlassDialog,
  accordion: GlassAccordion,
  toaster: GlassToaster,
  carousel: GlassCarousel,
};

const OVERLAY_SELECTOR = Object.keys(OVERLAY_REGISTRY)
  .map((key) => `[data-glg-component="${key}"]`)
  .join(',');

const MOUNTED_INSTANCES = new WeakMap();

/** Returns the overlay component mounted declaratively on `el`, if any. */
export function getOverlayInstance(el) {
  return (el && MOUNTED_INSTANCES.get(el)) || null;
}

/** Mounts the overlay component declared by `data-glg-component` on `el`, or returns null. */
export function mountOverlay(el) {
  const Ctor = OVERLAY_REGISTRY[el?.dataset?.glgComponent];
  if (!Ctor || !isBrowser() || MOUNTED_INSTANCES.has(el)) return null;

  const opts = {};
  if (el.dataset.glgPlacement) opts.placement = el.dataset.glgPlacement;
  if (el.dataset.glgLiquidNeck != null) opts.liquidNeck = el.dataset.glgLiquidNeck !== 'false';
  if (el.dataset.glgMultiple != null) opts.multiple = el.dataset.glgMultiple === 'true';
  if (el.dataset.glgPosition) opts.position = el.dataset.glgPosition;
  if (el.dataset.glgTone) opts.tone = el.dataset.glgTone;
  if (el.dataset.glgLoop != null) opts.loop = el.dataset.glgLoop === 'true';
  if (el.dataset.glgMode) opts.mode = el.dataset.glgMode;
  if (el.dataset.glgDestructive != null) opts.destructive = el.dataset.glgDestructive === 'true';

  try {
    const instance = Ctor.mount(el, opts);
    MOUNTED_INSTANCES.set(el, instance);
    return instance;
  } catch (error) {
    console.warn(`[Google Liquid Glass] Could not mount "${el.dataset.glgComponent}":`, el, error);
    return null;
  }
}

/** Destroys an overlay mounted by `mountOverlay` and frees its element for a later mount. */
export function unmountOverlay(el, instance) {
  safeCleanup(instance);
  if (MOUNTED_INSTANCES.get(el) === instance) MOUNTED_INSTANCES.delete(el);
}

/**
 * Auto-mounts declarative `[data-glg-component="select|dropdown-menu|popover|menu|dialog|accordion|toaster|carousel"]`
 * (and `popup`) under `root`, returning a single teardown `cleanup()` function.
 */
export function initOverlays(root = isBrowser() ? document : null) {
  if (!root || !isBrowser()) return () => {};
  const elements = Array.from(root.querySelectorAll(OVERLAY_SELECTOR));
  if (root.matches?.(OVERLAY_SELECTOR)) elements.unshift(root);

  const mounted = [];
  for (const el of elements) {
    const instance = mountOverlay(el);
    if (instance) mounted.push([el, instance]);
  }
  return () => mounted.splice(0).forEach(([el, instance]) => unmountOverlay(el, instance));
}
