/**
 * Google Liquid Glass — Phase 2A: Actions & Navigation Vanilla Components
 *
 * Implements 8 verbs via 10 framework-agnostic ES module classes + auto-mount `initActions`:
 *   1. Press   — GlassButton (5 tiers + text & destructive, sm/md/lg, shape morph + fluid physics)
 *   2. Create  — GlassFAB (56px squircle 16px radius & Extended FAB pill, elevation bloom)
 *   3. Commit  — GlassActionPill (idle -> loading -> success | error with real SDF droplet merge)
 *   4. Share   — GlassButtonGroup (connected/segmented & split-button mode, roving keyboard nav)
 *   5. Travel  — GlassTabs & GlassLens (travelling clear refractive lens, spring glide + velocity stretch)
 *   6. Tag     — GlassBadge (status pill, selectable/dismissible filter chip, tabular numeric counter)
 *   7. Confirm — GlassSlideToConfirm (magnifying refractive thumb, spring snap-back, keyboard slider)
 *   8. Hold    — GlassCard (optical refractive card, anti-glass-on-glass guard) & TonalCard (M3 surface)
 *
 * Zero external dependencies. Graceful degradation across Tier 1 WebGL2 -> Tier 2 SVG SDF -> Tier 3 CSS.
 */

import {
  registerGlassSurface,
  linkGlassPair,
  attachFluidPhysics,
  attachCohesionGroup,
  attachGlassRipple,
  attachSpecularRim,
  attachTravellingLens,
  createSpring,
  SPRING_PRESETS,
  attachRovingTabindex,
  prefersReducedMotion,
  prefersReducedTransparency,
  announce,
  uid,
} from '../core/index.js';

// ============================================================================
// Internal Defensive Core Helpers & Shared Utilities
// ============================================================================

const NOOP = () => {};
const NOOP_SURFACE = Object.freeze({
  id: null,
  update: NOOP,
  setPair: NOOP,
  setStretch: NOOP,
  pulse: NOOP,
  setTone: NOOP,
  destroy: NOOP,
});

const hasDom = () => typeof document !== 'undefined';
const hasRaf = () => typeof requestAnimationFrame === 'function';
const hasCancelRaf = () => typeof cancelAnimationFrame === 'function';

const INSTANCE_MAP = new WeakMap();
let fallbackUidSeq = 0;

function safeUid(prefix = 'glg') {
  try {
    if (typeof uid === 'function') return uid(prefix);
  } catch {
    // Fallback below
  }
  fallbackUidSeq += 1;
  return `${prefix}-${fallbackUidSeq}`;
}

function safeReducedMotion() {
  try {
    if (typeof prefersReducedMotion === 'function') return Boolean(prefersReducedMotion());
  } catch {
    // Fallback below
  }
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function safeReducedTransparency() {
  try {
    if (typeof prefersReducedTransparency === 'function') {
      return Boolean(prefersReducedTransparency());
    }
  } catch {
    // Fallback below
  }
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-transparency: reduce)').matches
  );
}

function safeAnnounce(message, politeness = 'polite') {
  if (!message) return;
  try {
    if (typeof announce === 'function') announce(message, politeness);
  } catch {
    // Ignore in stubbed environments
  }
}

function safeRegisterSurface(el, opts = {}) {
  if (!el || safeReducedTransparency()) return NOOP_SURFACE;
  try {
    if (typeof registerGlassSurface === 'function') {
      const handle = registerGlassSurface(el, opts);
      if (handle && typeof handle === 'object') {
        if (handle.id != null && el.dataset) {
          el.dataset.glgWebglSurface = 'true';
        }
        return {
          id: handle.id ?? null,
          update: typeof handle.update === 'function' ? (...a) => { try { handle.update(...a); } catch {} } : NOOP,
          setPair: typeof handle.setPair === 'function' ? (...a) => { try { handle.setPair(...a); } catch {} } : NOOP,
          setStretch: typeof handle.setStretch === 'function' ? (...a) => { try { handle.setStretch(...a); } catch {} } : NOOP,
          pulse: typeof handle.pulse === 'function' ? (...a) => { try { handle.pulse(...a); } catch {} } : NOOP,
          setTone: typeof handle.setTone === 'function' ? (...a) => { try { handle.setTone(...a); } catch {} } : NOOP,
          destroy: () => {
            if (el.dataset) delete el.dataset.glgWebglSurface;
            try {
              if (typeof handle.destroy === 'function') handle.destroy();
            } catch {
              // Ignore teardown errors
            }
          },
        };
      }
    }
  } catch {
    // Fallback seamlessly when WebGL2 or DOM measurements are unavailable
  }
  return NOOP_SURFACE;
}

function safeLinkPair(elA, elB, opts = {}) {
  if (!elA || !elB || safeReducedTransparency()) return NOOP;
  try {
    if (typeof linkGlassPair === 'function') {
      const unlink = linkGlassPair(elA, elB, opts);
      if (typeof unlink === 'function') {
        let done = false;
        return () => {
          if (done) return;
          done = true;
          try { unlink(); } catch {}
        };
      }
    }
  } catch {
    // Ignore when WebGL2 engine is unavailable
  }
  return NOOP;
}

function safeAttach(fn, ...args) {
  if (typeof fn !== 'function') return NOOP;
  try {
    const cleanup = fn(...args);
    if (typeof cleanup === 'function') {
      let called = false;
      return () => {
        if (called) return;
        called = true;
        try { cleanup(); } catch {}
      };
    }
  } catch {
    // Graceful degradation
  }
  return NOOP;
}

function dispatchEventSafe(el, name, detail = {}, cancelable = false) {
  if (!el || typeof el.dispatchEvent !== 'function') return true;
  try {
    const EventCtor = typeof CustomEvent === 'function' ? CustomEvent : null;
    if (EventCtor) {
      return el.dispatchEvent(new EventCtor(name, { bubbles: true, cancelable, detail }));
    }
  } catch {
    // Ignore in minimal stubs
  }
  return true;
}

function createIconEl(name, extraClass = '') {
  const span = document.createElement('span');
  span.className = extraClass ? `material-symbols-rounded ${extraClass}` : 'material-symbols-rounded';
  span.setAttribute('aria-hidden', 'true');
  span.textContent = name;
  return span;
}

function extractDirectLabelText(el) {
  if (!el) return '';
  let text = '';
  for (const node of el.childNodes || []) {
    if (node.nodeType === 3) {
      text += node.nodeValue || '';
    } else if (
      node.nodeType === 1 &&
      !node.classList?.contains('material-symbols-rounded') &&
      !node.classList?.contains('glg-action-droplet')
    ) {
      text += node.textContent || '';
    }
  }
  return text.trim();
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function parseBoolAttr(val, fallback = false) {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'boolean') return val;
  const s = String(val).trim().toLowerCase();
  if (s === '' || s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  return fallback;
}

/**
 * Resolves a spring config from core `SPRING_PRESETS`, handling nested or flat shapes.
 */
function resolveSpringConfig(presetName = 'spatial') {
  const fallback =
    presetName === 'snap'
      ? { stiffness: 420, damping: 30, mass: 1 }
      : { stiffness: 360, damping: 28, mass: 1 };

  try {
    const p = SPRING_PRESETS;
    if (!p || typeof p !== 'object') return fallback;
    const candidate =
      p[presetName] ||
      p.fluid?.spatial ||
      p.fluid ||
      p.spatialDefault ||
      p.spatial ||
      p.default;
    if (candidate && typeof candidate === 'object' && typeof candidate.stiffness === 'number') {
      return {
        stiffness: candidate.stiffness,
        damping: typeof candidate.damping === 'number' ? candidate.damping : fallback.damping,
        mass: typeof candidate.mass === 'number' ? candidate.mass : 1,
      };
    }
  } catch {
    // Use fallback
  }
  return fallback;
}

/**
 * Normalizes `createSpring(initial, config)` from core so components get a consistent
 * `{ value, velocity, target, setTarget, snap, step, isSettled }` interface.
 */
function createSpringDriver(initial = 0, presetName = 'spatial') {
  const cfg = resolveSpringConfig(presetName);
  let coreSpring = null;
  try {
    if (typeof createSpring === 'function') {
      coreSpring = createSpring(initial, cfg);
    }
  } catch {
    coreSpring = null;
  }

  // Check if coreSpring exposes direct synchronous step + target methods
  const hasCoreStep =
    coreSpring &&
    typeof coreSpring === 'object' &&
    (typeof coreSpring.step === 'function' || typeof coreSpring.tick === 'function') &&
    (typeof coreSpring.setTarget === 'function' || typeof coreSpring.to === 'function');

  if (hasCoreStep) {
    return {
      get value() {
        return typeof coreSpring.value === 'number'
          ? coreSpring.value
          : typeof coreSpring.current === 'number'
            ? coreSpring.current
            : typeof coreSpring.get === 'function'
              ? coreSpring.get()
              : initial;
      },
      get velocity() {
        return typeof coreSpring.velocity === 'number' ? coreSpring.velocity : 0;
      },
      get target() {
        return typeof coreSpring.target === 'number' ? coreSpring.target : this.value;
      },
      setTarget(t) {
        if (typeof coreSpring.setTarget === 'function') coreSpring.setTarget(t);
        else if (typeof coreSpring.to === 'function') coreSpring.to(t);
      },
      snap(v) {
        if (typeof coreSpring.snap === 'function') {
          coreSpring.snap(v);
        } else if (typeof coreSpring.set === 'function') {
          coreSpring.set(v);
          this.setTarget(v);
        } else {
          if ('value' in coreSpring) coreSpring.value = v;
          if ('velocity' in coreSpring) coreSpring.velocity = 0;
          this.setTarget(v);
        }
      },
      step(dt) {
        const clampedDt = Math.min(Math.max(dt, 0.001), 0.25);
        if (typeof coreSpring.step === 'function') coreSpring.step(clampedDt);
        else coreSpring.tick(clampedDt);
        return this.value;
      },
      isSettled() {
        if (typeof coreSpring.isSettled === 'function') return Boolean(coreSpring.isSettled());
        if (typeof coreSpring.atRest === 'function') return Boolean(coreSpring.atRest());
        return Math.abs(this.target - this.value) < 0.05 && Math.abs(this.velocity) < 0.1;
      },
    };
  }

  // Damped harmonic oscillator fallback using identical SPRING_PRESETS parameters
  let value = initial;
  let velocity = 0;
  let target = initial;
  const k = cfg.stiffness;
  const c = cfg.damping;
  const m = cfg.mass || 1;

  return {
    get value() { return value; },
    get velocity() { return velocity; },
    get target() { return target; },
    setTarget(t) { target = t; },
    snap(v) {
      value = v;
      target = v;
      velocity = 0;
    },
    step(dt) {
      const h = Math.min(Math.max(dt, 0.001), 0.032);
      const force = -k * (value - target) - c * velocity;
      const accel = force / m;
      velocity += accel * h;
      value += velocity * h;
      if (this.isSettled()) {
        value = target;
        velocity = 0;
      }
      return value;
    },
    isSettled() {
      return Math.abs(target - value) < 0.08 && Math.abs(velocity) < 0.15;
    },
  };
}

function getOrCreateMap(el) {
  let map = INSTANCE_MAP.get(el);
  if (!map) {
    map = new Map();
    INSTANCE_MAP.set(el, map);
  }
  return map;
}

function registerInstance(el, Ctor, instance) {
  if (!el) return;
  const map = getOrCreateMap(el);
  const existing = map.get(Ctor);
  if (existing && existing !== instance && typeof existing.destroy === 'function') {
    existing.destroy();
  }
  map.set(Ctor, instance);
}

function getRegisteredInstance(el, Ctor) {
  if (!el) return null;
  const map = INSTANCE_MAP.get(el);
  return map ? map.get(Ctor) || null : null;
}

function unregisterInstance(el, Ctor, instance) {
  if (!el) return;
  const map = INSTANCE_MAP.get(el);
  if (map && map.get(Ctor) === instance) {
    map.delete(Ctor);
  }
}

// ============================================================================
// 1. GlassButton (Verb: Press)
// ============================================================================

const BUTTON_TIERS = new Set(['clear', 'tinted', 'filled', 'tonal', 'outlined', 'text', 'error']);
const BUTTON_SIZES = new Set(['sm', 'md', 'lg']);

function normalizeButtonTier(tier) {
  if (!tier) return 'filled';
  const t = String(tier).toLowerCase();
  if (t === 'glass') return 'clear';
  return BUTTON_TIERS.has(t) ? t : 'filled';
}

export class GlassButton {
  /**
   * @param {HTMLElement} el
   * @param {object} [opts]
   */
  constructor(el, opts = {}) {
    if (!el) throw new Error('GlassButton requires a host element.');
    this.el = el;
    this.element = el;
    this._destroyed = false;
    this._cleanups = [];
    this._surface = NOOP_SURFACE;

    registerInstance(el, GlassButton, this);

    const ds = el.dataset || {};
    this.tier = normalizeButtonTier(
      opts.tier || opts.variant || ds.tier || ds.variant || this._inferTier()
    );
    this.size = BUTTON_SIZES.has(opts.size || ds.size)
      ? opts.size || ds.size
      : this._inferSize();
    this.toggleable =
      opts.toggle !== undefined
        ? Boolean(opts.toggle)
        : opts.pressed !== undefined || el.hasAttribute('aria-pressed') || parseBoolAttr(ds.toggle, false);
    this.fluid = opts.fluid !== undefined ? Boolean(opts.fluid) : parseBoolAttr(ds.fluid, true);
    this.ripple = opts.ripple !== undefined ? Boolean(opts.ripple) : parseBoolAttr(ds.ripple, true);
    this.specular =
      opts.specular !== undefined
        ? Boolean(opts.specular)
        : this.tier === 'clear' || this.tier === 'tinted';
    this._onClick = typeof opts.onClick === 'function' ? opts.onClick : null;

    this._applyClasses();
    const inferredIconOnly =
      opts.iconOnly !== undefined
        ? Boolean(opts.iconOnly)
        : parseBoolAttr(ds.iconOnly, Boolean(opts.icon) && !opts.label && !opts.trailingIcon);
    if (inferredIconOnly) {
      el.classList.add('glg-btn-icon');
    }
    if (opts.ariaLabel) {
      el.setAttribute('aria-label', opts.ariaLabel);
    }
    if (this.toggleable) {
      const initialPressed =
        opts.pressed !== undefined
          ? Boolean(opts.pressed)
          : el.getAttribute('aria-pressed') === 'true';
      el.setAttribute('aria-pressed', String(initialPressed));
    }
    if (opts.disabled !== undefined) {
      this.setDisabled(Boolean(opts.disabled));
    }

    this._mountEffects();
    this._bindEvents();
  }

  static mount(el, opts = {}) {
    const existing = getRegisteredInstance(el, GlassButton);
    return existing || new GlassButton(el, opts);
  }

  static getInstance(el) {
    return getRegisteredInstance(el, GlassButton);
  }

  static create(opts = {}) {
    if (!hasDom()) throw new Error('GlassButton.create() requires a DOM environment.');
    const tag = opts.href ? 'a' : 'button';
    const el = document.createElement(tag);
    if (tag === 'button') {
      el.type = opts.type || 'button';
    } else {
      el.href = opts.href;
    }
    if (opts.id) el.id = opts.id;
    if (opts.className) el.className = opts.className;
    el.dataset.glgComponent = 'button';

    if (opts.icon) {
      el.appendChild(createIconEl(opts.icon));
    }
    if (opts.label != null && opts.label !== '') {
      const labelSpan = document.createElement('span');
      labelSpan.className = 'glg-btn-label';
      labelSpan.textContent = String(opts.label);
      el.appendChild(labelSpan);
    }
    if (opts.trailingIcon) {
      el.appendChild(createIconEl(opts.trailingIcon));
    }
    return new GlassButton(el, opts);
  }

  _inferTier() {
    const cl = this.el.classList;
    if (cl.contains('glg-btn-clear') || cl.contains('glg-btn-glass')) return 'clear';
    if (cl.contains('glg-btn-tinted')) return 'tinted';
    if (cl.contains('glg-btn-tonal')) return 'tonal';
    if (cl.contains('glg-btn-outlined')) return 'outlined';
    if (cl.contains('glg-btn-text')) return 'text';
    if (cl.contains('glg-btn-error')) return 'error';
    return 'filled';
  }

  _inferSize() {
    const cl = this.el.classList;
    if (cl.contains('glg-btn-sm')) return 'sm';
    if (cl.contains('glg-btn-lg')) return 'lg';
    return 'md';
  }

  _applyClasses() {
    const cl = this.el.classList;
    cl.add('glg-btn');
    for (const t of ['clear', 'glass', 'tinted', 'filled', 'tonal', 'outlined', 'text', 'error']) {
      cl.remove(`glg-btn-${t}`);
    }
    cl.add(`glg-btn-${this.tier}`);
    if (this.tier === 'clear') cl.add('glg-btn-glass');

    cl.remove('glg-btn-sm', 'glg-btn-md', 'glg-btn-lg');
    cl.add(`glg-btn-${this.size}`);

    if (this.ripple) this.el.setAttribute('data-glg-ripple', '');
    if (this.specular) this.el.setAttribute('data-glg-specular', '');
    else this.el.removeAttribute('data-glg-specular');
  }

  _mountEffects() {
    const isOptical = this.tier === 'clear' || this.tier === 'tinted' || this.tier === 'filled';
    if (isOptical) {
      this._surface = safeRegisterSurface(this.el, {
        variant: this.tier === 'clear' ? 'clear' : 'tinted',
        refract: this.tier === 'clear' ? 1.0 : 0.45,
        dispersion: this.tier === 'clear' ? 0.35 : 0.1,
      });
    }
    if (this.fluid) {
      this._cleanups.push(
        safeAttach(attachFluidPhysics, this.el, {
          pull: this.tier !== 'text',
          swell: true,
          press: true,
          morphRadius: true,
          ripple: false,
          strength: this.tier === 'clear' || this.tier === 'tinted' ? 1.0 : 0.72,
          surfaceHandle: this._surface.id ? this._surface : undefined,
        })
      );
    }
    if (this.ripple) {
      this._cleanups.push(safeAttach(attachGlassRipple, this.el));
    }
    if (this.specular) {
      this._cleanups.push(safeAttach(attachSpecularRim, this.el));
    }
  }

  _bindEvents() {
    const onPointerDown = (e) => {
      if (this.isDisabled() || (e.pointerType === 'mouse' && e.button !== 0)) return;
      this.el.dataset.glgPressed = 'true';
      this._surface.pulse(e.clientX, e.clientY);
    };

    const clearPressed = () => {
      if (this.el.dataset) delete this.el.dataset.glgPressed;
    };

    const onClick = (e) => {
      if (this.isDisabled()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (this.toggleable) {
        const next = this.el.getAttribute('aria-pressed') !== 'true';
        this.setPressed(next);
        dispatchEventSafe(this.el, 'change', { pressed: next });
      }
      if (this._onClick) this._onClick(e, this);
    };

    const onKeyDown = (e) => {
      if (this.isDisabled()) return;
      if (e.key === 'Enter' || e.key === ' ') {
        this.el.dataset.glgPressed = 'true';
        this._surface.pulse();
      }
    };

    const onKeyUp = () => clearPressed();

    this.el.addEventListener('pointerdown', onPointerDown);
    this.el.addEventListener('pointerup', clearPressed);
    this.el.addEventListener('pointercancel', clearPressed);
    this.el.addEventListener('pointerleave', clearPressed);
    this.el.addEventListener('click', onClick);
    this.el.addEventListener('keydown', onKeyDown);
    this.el.addEventListener('keyup', onKeyUp);

    this._cleanups.push(() => {
      this.el.removeEventListener('pointerdown', onPointerDown);
      this.el.removeEventListener('pointerup', clearPressed);
      this.el.removeEventListener('pointercancel', clearPressed);
      this.el.removeEventListener('pointerleave', clearPressed);
      this.el.removeEventListener('click', onClick);
      this.el.removeEventListener('keydown', onKeyDown);
      this.el.removeEventListener('keyup', onKeyUp);
    });
  }

  isDisabled() {
    return Boolean(this.el.disabled) || this.el.getAttribute('aria-disabled') === 'true';
  }

  setDisabled(disabled) {
    const val = Boolean(disabled);
    if ('disabled' in this.el) this.el.disabled = val;
    if (val) this.el.setAttribute('aria-disabled', 'true');
    else this.el.removeAttribute('aria-disabled');
    return this;
  }

  setTier(tier) {
    const next = normalizeButtonTier(tier);
    if (next === this.tier) return this;
    this.tier = next;
    this.specular = next === 'clear' || next === 'tinted';
    this._applyClasses();
    this._surface.destroy();
    this._surface = NOOP_SURFACE;
    if (next === 'clear' || next === 'tinted' || next === 'filled') {
      this._surface = safeRegisterSurface(this.el, {
        variant: next === 'clear' ? 'clear' : 'tinted',
        refract: next === 'clear' ? 1.0 : 0.45,
        dispersion: next === 'clear' ? 0.35 : 0.1,
      });
    }
    return this;
  }

  setSize(size) {
    if (!BUTTON_SIZES.has(size)) return this;
    this.size = size;
    this._applyClasses();
    this._surface.update();
    return this;
  }

  setPressed(pressed) {
    this.toggleable = true;
    this.el.setAttribute('aria-pressed', String(Boolean(pressed)));
    this._surface.update();
    return this;
  }

  setLabel(text) {
    const nextText = String(text);
    const labelEl = this.el.querySelector('.glg-btn-label');
    if (labelEl) {
      if (labelEl.textContent === nextText) return this;
      labelEl.textContent = nextText;
    } else {
      const icon = this.el.querySelector('.material-symbols-rounded');
      this.el.textContent = '';
      if (icon) this.el.appendChild(icon);
      const span = document.createElement('span');
      span.className = 'glg-btn-label';
      span.textContent = nextText;
      this.el.appendChild(span);
    }
    this._surface.update();
    return this;
  }

  pulse(xOrOpts, maybeY) {
    this._surface.pulse(xOrOpts, maybeY);
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const fn of this._cleanups) fn();
    this._cleanups.length = 0;
    this._surface.destroy();
    this._surface = NOOP_SURFACE;
    unregisterInstance(this.el, GlassButton, this);
  }
}

// ============================================================================
// 2. GlassFAB (Verb: Create)
// ============================================================================

export class GlassFAB {
  /**
   * @param {HTMLElement} el
   * @param {object} [opts]
   */
  constructor(el, opts = {}) {
    if (!el) throw new Error('GlassFAB requires a host element.');
    this.el = el;
    this.element = el;
    this._destroyed = false;
    this._cleanups = [];
    this._surface = NOOP_SURFACE;

    registerInstance(el, GlassFAB, this);

    const ds = el.dataset || {};
    this.size = opts.size || ds.size || (el.classList.contains('glg-fab-sm') ? 'sm' : el.classList.contains('glg-fab-lg') ? 'lg' : 'md');
    this.tone = opts.tone || opts.variant || ds.tone || ds.variant || 'primary-container';
    this.extended =
      opts.extended !== undefined
        ? Boolean(opts.extended)
        : el.classList.contains('glg-fab-extended') ||
          parseBoolAttr(ds.extended, Boolean(el.querySelector('.glg-fab-label') || (el.textContent && el.children.length > 1)));
    this.collapsed =
      opts.collapsed !== undefined ? Boolean(opts.collapsed) : parseBoolAttr(ds.collapsed, false);
    this.pinned = opts.pinned !== undefined ? Boolean(opts.pinned) : parseBoolAttr(ds.pinned, false);
    this.fluid = opts.fluid !== undefined ? Boolean(opts.fluid) : parseBoolAttr(ds.fluid, true);
    this._onClick = typeof opts.onClick === 'function' ? opts.onClick : null;

    this._applyClasses();
    this._ensureA11y(opts);
    this._mountEffects();
    this._bindEvents(opts);
  }

  static mount(el, opts = {}) {
    const existing = getRegisteredInstance(el, GlassFAB);
    return existing || new GlassFAB(el, opts);
  }

  static getInstance(el) {
    return getRegisteredInstance(el, GlassFAB);
  }

  static create(opts = {}) {
    if (!hasDom()) throw new Error('GlassFAB.create() requires a DOM environment.');
    const el = document.createElement('button');
    el.type = opts.type || 'button';
    if (opts.id) el.id = opts.id;
    if (opts.className) el.className = opts.className;
    el.dataset.glgComponent = 'fab';

    el.appendChild(createIconEl(opts.icon || 'add'));
    if (opts.label) {
      const label = document.createElement('span');
      label.className = 'glg-fab-label';
      label.textContent = String(opts.label);
      el.appendChild(label);
    }

    const derivedOpts = {
      ...opts,
      extended: opts.extended !== undefined ? opts.extended : Boolean(opts.label),
    };
    return new GlassFAB(el, derivedOpts);
  }

  _applyClasses() {
    const cl = this.el.classList;
    cl.add('glg-fab');
    cl.toggle('glg-fab-extended', this.extended);
    cl.toggle('glg-fab-pinned', this.pinned);
    cl.remove('glg-fab-sm', 'glg-fab-lg', 'glg-fab-primary', 'glg-fab-tertiary', 'glg-fab-surface');
    if (this.size === 'sm') cl.add('glg-fab-sm');
    if (this.size === 'lg') cl.add('glg-fab-lg');
    if (this.tone === 'primary') cl.add('glg-fab-primary');
    else if (this.tone === 'tertiary') cl.add('glg-fab-tertiary');
    else if (this.tone === 'surface' || this.tone === 'clear') cl.add('glg-fab-surface');

    if (this.collapsed) this.el.dataset.collapsed = 'true';
    else delete this.el.dataset.collapsed;

    this.el.setAttribute('data-glg-ripple', '');
    this.el.setAttribute('data-glg-specular', '');
  }

  _ensureA11y(opts) {
    if (opts.ariaLabel) {
      this.el.setAttribute('aria-label', opts.ariaLabel);
    } else if (!this.el.getAttribute('aria-label')) {
      const labelEl = this.el.querySelector('.glg-fab-label');
      const fallback = (opts.label || labelEl?.textContent || '').trim();
      if (fallback) this.el.setAttribute('aria-label', fallback);
      else if (!this.extended) this.el.setAttribute('aria-label', 'Create');
    }
  }

  _mountEffects() {
    this._surface = safeRegisterSurface(this.el, {
      variant: this.tone === 'surface' || this.tone === 'clear' ? 'clear' : 'tinted',
      elevation: 10,
      refract: 0.72,
    });
    if (this.fluid) {
      this._cleanups.push(
        safeAttach(attachFluidPhysics, this.el, {
          pull: true,
          swell: true,
          press: true,
          morphRadius: true,
          ripple: false,
          strength: 1.0,
          surfaceHandle: this._surface.id ? this._surface : undefined,
        })
      );
    }
    this._cleanups.push(safeAttach(attachGlassRipple, this.el));
    this._cleanups.push(safeAttach(attachSpecularRim, this.el));
  }

  _bindEvents(opts) {
    const onPointerDown = (e) => {
      if (!this.el.disabled) this._surface.pulse(e.clientX, e.clientY);
    };
    const onClick = (e) => {
      if (this.el.disabled || this.el.getAttribute('aria-disabled') === 'true') {
        e.preventDefault();
        return;
      }
      this._surface.pulse();
      if (this._onClick) this._onClick(e, this);
    };

    this.el.addEventListener('pointerdown', onPointerDown);
    this.el.addEventListener('click', onClick);
    this._cleanups.push(() => {
      this.el.removeEventListener('pointerdown', onPointerDown);
      this.el.removeEventListener('click', onClick);
    });

    // Optional automatic collapse on scroll down for Extended FAB
    const scrollTarget =
      opts.collapseOnScroll === true
        ? typeof window !== 'undefined'
          ? window
          : null
        : opts.collapseOnScroll || null;

    if (scrollTarget && this.extended && typeof scrollTarget.addEventListener === 'function') {
      let lastY = scrollTarget === window ? window.scrollY || 0 : scrollTarget.scrollTop || 0;
      let rafId = 0;

      const onScroll = () => {
        if (rafId || !hasRaf()) return;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (this._destroyed) return;
          const y = scrollTarget === window ? window.scrollY || 0 : scrollTarget.scrollTop || 0;
          const delta = y - lastY;
          if (delta > 24 && !this.collapsed) {
            this.setCollapsed(true);
            lastY = y;
          } else if (delta < -16 && this.collapsed) {
            this.setCollapsed(false);
            lastY = y;
          } else if (y <= 8 && this.collapsed) {
            this.setCollapsed(false);
            lastY = y;
          }
        });
      };

      scrollTarget.addEventListener('scroll', onScroll, { passive: true });
      this._cleanups.push(() => {
        scrollTarget.removeEventListener('scroll', onScroll);
        if (rafId && hasCancelRaf()) cancelAnimationFrame(rafId);
      });
    }
  }

  setExtended(extended) {
    this.extended = Boolean(extended);
    this.el.classList.toggle('glg-fab-extended', this.extended);
    if (!this.extended) this.setCollapsed(false);
    this._surface.update();
    return this;
  }

  setCollapsed(collapsed) {
    this.collapsed = Boolean(collapsed);
    if (this.collapsed) this.el.dataset.collapsed = 'true';
    else delete this.el.dataset.collapsed;
    this._surface.update();
    return this;
  }

  toggleCollapsed() {
    return this.setCollapsed(!this.collapsed);
  }

  setLabel(text) {
    let labelEl = this.el.querySelector('.glg-fab-label');
    if (!labelEl && hasDom()) {
      labelEl = document.createElement('span');
      labelEl.className = 'glg-fab-label';
      this.el.appendChild(labelEl);
    }
    if (labelEl) labelEl.textContent = String(text);
    this.el.setAttribute('aria-label', String(text));
    this._surface.update();
    return this;
  }

  setIcon(iconName) {
    const iconEl = this.el.querySelector('.material-symbols-rounded');
    if (iconEl) iconEl.textContent = String(iconName);
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const fn of this._cleanups) fn();
    this._cleanups.length = 0;
    this._surface.destroy();
    this._surface = NOOP_SURFACE;
    unregisterInstance(this.el, GlassFAB, this);
  }
}

// ============================================================================
// 3. GlassActionPill (Verb: Commit — Async Action Pill with Droplet Merge)
// ============================================================================

const PILL_STATES = new Set(['idle', 'loading', 'success', 'error']);

function createSpinnerSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'glg-spinner');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const circle = document.createElementNS(ns, 'circle');
  circle.setAttribute('cx', '12');
  circle.setAttribute('cy', '12');
  circle.setAttribute('r', '9');
  svg.appendChild(circle);
  return svg;
}

export class GlassActionPill {
  /**
   * Accepts either a `.glg-action-pill-wrap` container or a `<button>` directly.
   * @param {HTMLElement} el
   * @param {object} [opts]
   */
  constructor(el, opts = {}) {
    if (!el) throw new Error('GlassActionPill requires a host element.');
    this._destroyed = false;
    this._cleanups = [];
    this._timers = new Set();
    this._pillSurface = NOOP_SURFACE;
    this._dropletSurface = NOOP_SURFACE;
    this._unlinkPair = NOOP;
    this._wrappedHost = false;
    this._createdDroplet = false;

    const ds = el.dataset || {};

    // Normalize DOM structure: support mounting directly on <button> OR on wrapper
    if (el.tagName === 'BUTTON' || el.classList.contains('glg-action-pill')) {
      this.button = el;
      if (el.parentElement && el.parentElement.classList.contains('glg-action-pill-wrap')) {
        this.el = el.parentElement;
      } else if (hasDom()) {
        const wrap = document.createElement('span');
        wrap.className = 'glg-action-pill-wrap';
        if (el.parentNode) {
          el.parentNode.insertBefore(wrap, el);
        }
        wrap.appendChild(el);
        this.el = wrap;
        this._wrappedHost = true;
      } else {
        this.el = el;
      }
    } else {
      this.el = el;
      this.el.classList.add('glg-action-pill-wrap');
      this.button = el.querySelector('.glg-action-pill, button');
      if (!this.button && hasDom()) {
        this.button = document.createElement('button');
        this.button.type = 'button';
        this.el.prepend(this.button);
      }
    }

    this.element = this.el;
    registerInstance(this.el, GlassActionPill, this);
    if (this.button && this.button !== this.el) {
      registerInstance(this.button, GlassActionPill, this);
    }

    this.button.classList.add('glg-action-pill');
    this.button.setAttribute('data-glg-ripple', '');
    this.button.setAttribute('data-glg-specular', '');

    const existingIcon = this.button.querySelector('.material-symbols-rounded')?.textContent?.trim();
    const existingText = (
      this.button.querySelector('.glg-action-pill-label')?.textContent ||
      extractDirectLabelText(this.button)
    ).trim();
    this.labels = {
      idle: opts.labels?.idle || opts.label || ds.labelIdle || existingText || 'Deploy',
      loading: opts.labels?.loading || ds.labelLoading || 'Deploying…',
      success: opts.labels?.success || ds.labelSuccess || 'Deployed',
      error: opts.labels?.error || ds.labelError || 'Retry',
    };
    this.icons = {
      idle: opts.icons?.idle ?? ds.iconIdle ?? existingIcon ?? 'rocket_launch',
      success: opts.icons?.success ?? ds.iconSuccess ?? 'check_circle',
      error: opts.icons?.error ?? ds.iconError ?? 'error',
    };
    this.announcements = opts.announcements || {};
    this.autoResetMs =
      opts.autoResetMs !== undefined
        ? Number(opts.autoResetMs)
        : ds.autoResetMs !== undefined
          ? Number(ds.autoResetMs)
          : 2400;
    this.errorResetMs = opts.errorResetMs !== undefined ? Number(opts.errorResetMs) : 0;
    this.onAction = typeof opts.onAction === 'function' ? opts.onAction : null;
    this.fluid = opts.fluid !== undefined ? Boolean(opts.fluid) : parseBoolAttr(ds.fluid, true);

    this.state = 'idle';
    this._setupInnerDOM();
    this._mountEffects();
    this._bindEvents();

    const initialState = opts.state || ds.state || 'idle';
    this.setState(PILL_STATES.has(initialState) ? initialState : 'idle', { silent: true, animate: false });
  }

  static mount(el, opts = {}) {
    const existing = getRegisteredInstance(el, GlassActionPill);
    return existing || new GlassActionPill(el, opts);
  }

  static getInstance(el) {
    return getRegisteredInstance(el, GlassActionPill);
  }

  static create(opts = {}) {
    if (!hasDom()) throw new Error('GlassActionPill.create() requires a DOM environment.');
    const wrap = document.createElement('span');
    wrap.className = 'glg-action-pill-wrap';
    wrap.dataset.glgComponent = 'action-pill';
    if (opts.id) wrap.id = opts.id;
    if (opts.className) wrap.className += ` ${opts.className}`;

    const btn = document.createElement('button');
    btn.type = opts.type || 'button';
    btn.className = 'glg-action-pill';
    wrap.appendChild(btn);

    return new GlassActionPill(wrap, opts);
  }

  _setupInnerDOM() {
    // Ensure structured icon + label spans inside the pill button
    let iconSlot = this.button.querySelector('.glg-action-pill-icon');
    let labelSlot = this.button.querySelector('.glg-action-pill-label');

    if (!iconSlot || !labelSlot) {
      this.button.textContent = '';
      iconSlot = document.createElement('span');
      iconSlot.className = 'glg-action-pill-icon';
      iconSlot.setAttribute('aria-hidden', 'true');
      labelSlot = document.createElement('span');
      labelSlot.className = 'glg-action-pill-label';
      this.button.append(iconSlot, labelSlot);
    }

    this._iconSlot = iconSlot;
    this._labelSlot = labelSlot;

    // Ensure auxiliary status droplet for real SDF liquid merge
    let droplet = this.el.querySelector(':scope > .glg-action-droplet');
    if (!droplet && hasDom()) {
      droplet = document.createElement('span');
      droplet.className = 'glg-action-droplet';
      droplet.setAttribute('aria-hidden', 'true');
      this.el.appendChild(droplet);
      this._createdDroplet = true;
    }
    this.droplet = droplet;
  }

  _mountEffects() {
    this._pillSurface = safeRegisterSurface(this.button, {
      variant: 'tinted',
      refract: 0.78,
    });
    if (this.droplet) {
      this._dropletSurface = safeRegisterSurface(this.droplet, {
        variant: 'tinted',
        refract: 0.92,
      });
      // Link main pill & status droplet for real SDF smooth-min (smin) liquid bridge/merge
      this._unlinkPair = safeLinkPair(this.button, this.droplet, {
        k: 26,
        strength: 0.9,
        maxDistance: 44,
      });
    }
    if (this.fluid) {
      this._cleanups.push(
        safeAttach(attachFluidPhysics, this.button, {
          pull: true,
          swell: true,
          press: true,
          morphRadius: true,
          ripple: false,
          strength: 0.9,
          surfaceHandle: this._pillSurface.id ? this._pillSurface : undefined,
        })
      );
    }
    this._cleanups.push(safeAttach(attachGlassRipple, this.button));
    this._cleanups.push(safeAttach(attachSpecularRim, this.button));
  }

  _bindEvents() {
    const onClick = (e) => {
      if (this.state === 'loading') {
        e.preventDefault();
        return;
      }
      if (this.onAction && (this.state === 'idle' || this.state === 'error')) {
        void this.run(this.onAction);
      }
    };
    this.button.addEventListener('click', onClick);
    this._cleanups.push(() => this.button.removeEventListener('click', onClick));
  }

  _schedule(fn, ms) {
    const id = setTimeout(() => {
      this._timers.delete(id);
      if (!this._destroyed) fn();
    }, ms);
    this._timers.add(id);
    return id;
  }

  _clearTimers() {
    for (const id of this._timers) clearTimeout(id);
    this._timers.clear();
  }

  getState() {
    return this.state;
  }

  /**
   * Transitions the action pill across `idle | loading | success | error`,
   * animating pill width, crossfading label/icon, budding/merging the SDF droplet,
   * and announcing status changes via ARIA live region.
   */
  setState(nextState, { message, error, silent = false, animate = true } = {}) {
    if (!PILL_STATES.has(nextState) || this._destroyed) return this;
    this._clearTimers();

    const prevState = this.state;
    const reduced = safeReducedMotion() || !animate;

    // Measure current width before mutating contents for smooth width glide
    const prevWidth =
      !reduced && typeof this.button.getBoundingClientRect === 'function'
        ? this.button.getBoundingClientRect().width
        : 0;

    this.state = nextState;
    this.el.dataset.state = nextState;

    // Preserve focus during loading with aria-disabled + aria-busy (never native disabled)
    if (nextState === 'loading') {
      this.button.setAttribute('aria-busy', 'true');
      this.button.setAttribute('aria-disabled', 'true');
    } else {
      this.button.removeAttribute('aria-busy');
      this.button.removeAttribute('aria-disabled');
    }

    // Populate icon & droplet content per state
    this._iconSlot.textContent = '';
    if (this.droplet) this.droplet.textContent = '';

    if (nextState === 'loading') {
      this._iconSlot.style.display = 'none';
      if (this.droplet && hasDom()) {
        this.droplet.appendChild(createSpinnerSvg());
      }
    } else if (nextState === 'success') {
      this._iconSlot.style.display = '';
      if (this.icons.success) this._iconSlot.appendChild(createIconEl(this.icons.success, 'glg-icon-filled'));
      // Droplet merges back into the pill with a luminous bloom pulse
      this._pillSurface.pulse();
    } else if (nextState === 'error') {
      this._iconSlot.style.display = '';
      if (this.icons.error) this._iconSlot.appendChild(createIconEl('refresh'));
      if (this.droplet && this.icons.error) {
        this.droplet.appendChild(createIconEl(this.icons.error, 'glg-icon-filled'));
      }
      this._pillSurface.pulse();
    } else {
      // idle
      this._iconSlot.style.display = '';
      if (this.icons.idle) this._iconSlot.appendChild(createIconEl(this.icons.idle));
    }

    const labelText = message || this.labels[nextState] || this.labels.idle;
    if (!reduced) {
      this._labelSlot.dataset.swapping = 'true';
      this._labelSlot.textContent = labelText;
      if (hasRaf()) {
        requestAnimationFrame(() => {
          if (!this._destroyed && this._labelSlot?.dataset) {
            delete this._labelSlot.dataset.swapping;
          }
        });
      } else {
        delete this._labelSlot.dataset.swapping;
      }
    } else {
      this._labelSlot.textContent = labelText;
    }

    // Animate pill width cleanly across label length changes
    if (prevWidth > 0 && typeof this.button.getBoundingClientRect === 'function') {
      this.button.style.width = '';
      const targetWidth = this.button.getBoundingClientRect().width;
      if (Math.abs(targetWidth - prevWidth) > 1) {
        this.button.style.width = `${prevWidth.toFixed(1)}px`;
        // Force reflow
        void this.button.offsetWidth;
        this.button.style.width = `${targetWidth.toFixed(1)}px`;
        this._schedule(() => {
          this.button.style.width = '';
          this._pillSurface.update();
          this._dropletSurface.update();
        }, 450);
      }
    }

    this._pillSurface.update();
    this._dropletSurface.update();

    if (!silent) {
      const announcement = this.announcements[nextState] || labelText;
      safeAnnounce(announcement, nextState === 'error' ? 'assertive' : 'polite');
      dispatchEventSafe(this.el, 'statechange', {
        state: nextState,
        previousState: prevState,
        error: error || null,
      });
      if (nextState === 'success') dispatchEventSafe(this.el, 'success', { state: nextState });
      if (nextState === 'error') dispatchEventSafe(this.el, 'error', { state: nextState, error: error || null });
    }

    // Repeatable auto-reset after success (or optional error reset)
    if (nextState === 'success' && this.autoResetMs > 0) {
      this._schedule(() => this.reset({ silent: true }), this.autoResetMs);
    } else if (nextState === 'error' && this.errorResetMs > 0) {
      this._schedule(() => this.reset({ silent: true }), this.errorResetMs);
    }

    return this;
  }

  /**
   * Executes an async action function, driving `idle -> loading -> success | error`.
   */
  async run(asyncFn = this.onAction) {
    if (this.state === 'loading' || this._destroyed) return undefined;
    this.setState('loading');
    try {
      const result = typeof asyncFn === 'function' ? await asyncFn(this) : undefined;
      if (!this._destroyed) this.setState('success');
      return result;
    } catch (err) {
      if (!this._destroyed) {
        this.setState('error', { error: err });
      }
      return undefined;
    }
  }

  trigger() {
    return this.run(this.onAction);
  }

  reset(opts = {}) {
    return this.setState('idle', opts);
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._clearTimers();
    for (const fn of this._cleanups) fn();
    this._cleanups.length = 0;
    this._unlinkPair();
    this._unlinkPair = NOOP;
    this._pillSurface.destroy();
    this._dropletSurface.destroy();
    this._pillSurface = NOOP_SURFACE;
    this._dropletSurface = NOOP_SURFACE;
    if (this._createdDroplet && this.droplet && this.droplet.parentNode) {
      this.droplet.remove();
    }
    if (this._wrappedHost && this.el.parentNode && this.button) {
      this.el.parentNode.insertBefore(this.button, this.el);
      this.el.remove();
    }
    unregisterInstance(this.el, GlassActionPill, this);
    if (this.button) unregisterInstance(this.button, GlassActionPill, this);
  }
}

// ============================================================================
// 4. GlassButtonGroup (Verb: Share — Connected / Segmented & Split-Button Mode)
// ============================================================================

export class GlassButtonGroup {
  /**
   * @param {HTMLElement} el
   * @param {object} [opts]
   */
  constructor(el, opts = {}) {
    if (!el) throw new Error('GlassButtonGroup requires a host element.');
    this.el = el;
    this.element = el;
    this._destroyed = false;
    this._cleanups = [];
    this._surfaces = [];

    registerInstance(el, GlassButtonGroup, this);

    const ds = el.dataset || {};
    this.mode = opts.mode || ds.mode || (el.classList.contains('glg-btn-group-split') ? 'split' : 'connected');
    this.orientation = opts.orientation || el.getAttribute('aria-orientation') || ds.orientation || 'horizontal';
    this.variant = opts.variant || ds.variant || (this.mode === 'split' ? 'filled' : 'tonal');
    this.selection =
      opts.selection ||
      ds.selection ||
      (this.mode === 'split'
        ? 'none'
        : el.querySelector('[aria-pressed]')
          ? 'single'
          : 'single');
    this.cohesion = opts.cohesion !== undefined ? Boolean(opts.cohesion) : parseBoolAttr(ds.cohesion, true);

    this._applyStructure(opts);
    this._mountEffects();
    this._bindEvents();
  }

  static mount(el, opts = {}) {
    const existing = getRegisteredInstance(el, GlassButtonGroup);
    return existing || new GlassButtonGroup(el, opts);
  }

  static getInstance(el) {
    return getRegisteredInstance(el, GlassButtonGroup);
  }

  static create(opts = {}) {
    if (!hasDom()) throw new Error('GlassButtonGroup.create() requires a DOM environment.');
    const el = document.createElement('div');
    el.className = 'glg-btn-group';
    el.dataset.glgComponent = 'button-group';
    if (opts.id) el.id = opts.id;
    if (opts.className) el.className += ` ${opts.className}`;

    if (opts.mode === 'split') {
      const primary = document.createElement('button');
      primary.type = 'button';
      primary.className = 'glg-btn';
      if (opts.primaryIcon) primary.appendChild(createIconEl(opts.primaryIcon));
      const lbl = document.createElement('span');
      lbl.textContent = opts.primaryLabel || 'Save';
      primary.appendChild(lbl);

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'glg-btn glg-btn-icon';
      trigger.setAttribute('aria-haspopup', 'menu');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.setAttribute('aria-label', opts.menuLabel || 'More options');
      trigger.appendChild(createIconEl('keyboard_arrow_down'));

      el.append(primary, trigger);
    } else if (Array.isArray(opts.items)) {
      opts.items.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = item.label ? 'glg-btn' : 'glg-btn glg-btn-icon';
        if (item.value !== undefined) btn.dataset.value = String(item.value);
        if (item.ariaLabel) btn.setAttribute('aria-label', item.ariaLabel);
        if (item.disabled) btn.disabled = true;
        if (opts.selection !== 'none') {
          btn.setAttribute('aria-pressed', String(Boolean(item.pressed ?? idx === 0)));
        }
        if (item.icon) btn.appendChild(createIconEl(item.icon));
        if (item.label) {
          const span = document.createElement('span');
          span.textContent = String(item.label);
          btn.appendChild(span);
        }
        el.appendChild(btn);
      });
    }

    return new GlassButtonGroup(el, opts);
  }

  _applyStructure(opts) {
    const cl = this.el.classList;
    cl.add('glg-btn-group');
    cl.toggle('glg-btn-group-split', this.mode === 'split');
    cl.toggle('glg-btn-group-glass', this.variant === 'glass' || this.variant === 'clear');
    cl.toggle('glg-btn-group-vertical', this.orientation === 'vertical');
    this.el.dataset.variant = this.variant;

    if (!this.el.getAttribute('role')) {
      this.el.setAttribute('role', this.mode === 'split' ? 'group' : 'toolbar');
    }
    if (opts.ariaLabel) {
      this.el.setAttribute('aria-label', opts.ariaLabel);
    } else if (!this.el.getAttribute('aria-label') && !this.el.getAttribute('aria-labelledby')) {
      this.el.setAttribute('aria-label', this.mode === 'split' ? 'Split action' : 'Action group');
    }
    this.el.setAttribute('aria-orientation', this.orientation);

    const buttons = this.getButtons();
    buttons.forEach((btn) => {
      if (btn.tagName === 'BUTTON' && !btn.getAttribute('type')) btn.type = 'button';
      btn.classList.add('glg-btn');
      btn.setAttribute('data-glg-ripple', '');
      btn.setAttribute('data-glg-cohesion-item', '');
    });
  }

  _mountEffects() {
    const buttons = this.getButtons();

    if (this.mode === 'split') {
      // Register each split half & link them with subtle SDF cohesion
      buttons.forEach((btn) => {
        if (this.variant === 'clear' || this.variant === 'tinted' || this.variant === 'filled') {
          this._surfaces.push(
            safeRegisterSurface(btn, { variant: this.variant === 'clear' ? 'clear' : 'tinted' })
          );
        }
      });
      if (buttons.length >= 2) {
        this._cleanups.push(safeLinkPair(buttons[0], buttons[1], { k: 14, strength: 0.55, maxDistance: 24 }));
      }
    } else if (this.variant === 'glass' || this.variant === 'clear') {
      this._surfaces.push(safeRegisterSurface(this.el, { variant: 'bar' }));
    }

    // Optical cohesion group for closely spaced buttons (< 6px gap)
    if (this.cohesion) {
      this._cleanups.push(
        safeAttach(attachCohesionGroup, this.el, {
          selector: ':scope > [data-glg-cohesion-item]',
          gapThreshold: 6,
          k: 18,
        })
      );
    }

    // Refractive ripple on each item
    buttons.forEach((btn) => {
      this._cleanups.push(safeAttach(attachGlassRipple, btn));
    });

    // Roving keyboard navigation across group buttons
    this._cleanups.push(
      safeAttach(
        attachRovingTabindex,
        this.el,
        ':scope > .glg-btn:not(:disabled), :scope > button:not(:disabled)',
        { orientation: this.orientation, loop: true }
      )
    );
  }

  _bindEvents() {
    const onClick = (e) => {
      const btn = e.target?.closest?.('.glg-btn, button');
      if (!btn || !this.el.contains(btn) || btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
        return;
      }

      const buttons = this.getButtons();
      const index = buttons.indexOf(btn);
      if (index === -1) return;

      if (this.mode === 'split') {
        if (index === 0) {
          dispatchEventSafe(this.el, 'primaryaction', { button: btn });
        } else {
          const expanded = btn.getAttribute('aria-expanded') !== 'true';
          btn.setAttribute('aria-expanded', String(expanded));
          dispatchEventSafe(this.el, 'menutoggle', { expanded, trigger: btn });
        }
        return;
      }

      if (this.selection === 'single') {
        buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
        dispatchEventSafe(this.el, 'change', {
          index,
          value: this._buttonValue(btn, index),
          values: [this._buttonValue(btn, index)],
          button: btn,
        });
      } else if (this.selection === 'multiple') {
        const next = btn.getAttribute('aria-pressed') !== 'true';
        btn.setAttribute('aria-pressed', String(next));
        dispatchEventSafe(this.el, 'change', {
          index,
          value: this._buttonValue(btn, index),
          pressed: next,
          values: this.getValue(),
          button: btn,
        });
      }
    };

    this.el.addEventListener('click', onClick);
    this._cleanups.push(() => this.el.removeEventListener('click', onClick));
  }

  _buttonValue(btn, idx) {
    return btn.dataset?.value ?? btn.value ?? String(idx);
  }

  getButtons() {
    return Array.from(this.el.querySelectorAll(':scope > .glg-btn, :scope > button'));
  }

  getValue() {
    const buttons = this.getButtons();
    if (this.selection === 'multiple') {
      return buttons
        .map((btn, i) => (btn.getAttribute('aria-pressed') === 'true' ? this._buttonValue(btn, i) : null))
        .filter((v) => v !== null);
    }
    const idx = buttons.findIndex((b) => b.getAttribute('aria-pressed') === 'true');
    return idx >= 0 ? this._buttonValue(buttons[idx], idx) : null;
  }

  setValue(value) {
    const buttons = this.getButtons();
    const wanted = new Set(Array.isArray(value) ? value.map(String) : [String(value)]);
    buttons.forEach((btn, i) => {
      const match = wanted.has(String(this._buttonValue(btn, i))) || wanted.has(String(i));
      btn.setAttribute('aria-pressed', String(match));
    });
    return this;
  }

  setExpanded(expanded) {
    if (this.mode !== 'split') return this;
    const buttons = this.getButtons();
    const trigger = buttons[buttons.length - 1];
    if (trigger) trigger.setAttribute('aria-expanded', String(Boolean(expanded)));
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const fn of this._cleanups) fn();
    this._cleanups.length = 0;
    for (const s of this._surfaces) s.destroy();
    this._surfaces.length = 0;
    unregisterInstance(this.el, GlassButtonGroup, this);
  }
}

// ============================================================================
// 5. GlassLens & GlassTabs (Verb: Travel — Travelling Refractive Lens Tabs)
// ============================================================================

export class GlassLens {
  /**
   * Travelling clear refractive glass lens driven by damped springs + velocity stretch.
   * Stops RAF loop completely upon settle (0% idle CPU/GPU).
   * @param {HTMLElement} el
   * @param {object} [opts]
   */
  constructor(el, opts = {}) {
    if (!el) throw new Error('GlassLens requires a host element.');
    this.el = el;
    this.element = el;
    this._destroyed = false;
    this._rafId = 0;
    this._lastTime = 0;
    this._initialized = false;
    this._baseWidth = 0;

    registerInstance(el, GlassLens, this);

    this.el.classList.add('glg-tabs-lens');
    this.el.setAttribute('aria-hidden', 'true');
    this.el.dataset.glgSpringDriven = 'true';

    this._xSpring = createSpringDriver(0, opts.springPreset || 'spatial');
    this._wSpring = createSpringDriver(0, opts.springPreset || 'spatial');
    this._stretchFactor = opts.stretchFactor ?? 0.00022;
    this._maxStretch = opts.maxStretch ?? 0.14;

    this._surface = safeRegisterSurface(this.el, {
      variant: 'lens',
      refract: 1.15,
      dispersion: 0.35,
    });
  }

  static mount(el, opts = {}) {
    const existing = getRegisteredInstance(el, GlassLens);
    return existing || new GlassLens(el, opts);
  }

  static getInstance(el) {
    return getRegisteredInstance(el, GlassLens);
  }

  static create(opts = {}) {
    if (!hasDom()) throw new Error('GlassLens.create() requires a DOM environment.');
    const el = document.createElement('span');
    el.className = 'glg-tabs-lens';
    el.setAttribute('aria-hidden', 'true');
    if (opts.container) opts.container.prepend(el);
    return new GlassLens(el, opts);
  }

  moveTo(targetEl, { container = this.el.parentElement, immediate = false } = {}) {
    if (!targetEl || !container || this._destroyed) {
      this.hide();
      return this;
    }
    if (
      typeof container.getBoundingClientRect !== 'function' ||
      typeof targetEl.getBoundingClientRect !== 'function'
    ) {
      return this;
    }
    const cRect = container.getBoundingClientRect();
    const tRect = targetEl.getBoundingClientRect();
    if (!tRect.width) return this;
    const x = tRect.left - cRect.left - (container.clientLeft || 0);
    return this.moveToRect(x, tRect.width, { immediate: immediate || !this._initialized });
  }

  moveToRect(x, width, { immediate = false } = {}) {
    if (this._destroyed) return this;
    this.show();

    const reduced = safeReducedMotion();
    if (immediate || reduced || !hasRaf()) {
      this._stopLoop();
      this._xSpring.snap(x);
      this._wSpring.snap(width);
      this._initialized = true;
      this._applyFrame(x, width, 1, 1, true);
      return this;
    }

    this._initialized = true;
    if (this._baseWidth <= 0) {
      this._baseWidth = Math.max(1, this._wSpring.value || width);
      this.el.style.setProperty('--glg-lens-w', `${this._baseWidth.toFixed(2)}px`);
    }
    this._xSpring.setTarget(x);
    this._wSpring.setTarget(width);
    this._startLoop();
    return this;
  }

  _startLoop() {
    if (this._rafId || !hasRaf() || this._destroyed) return;
    this._lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.el.style.willChange = 'transform';
    if (this.el.dataset) this.el.dataset.glgAnimating = 'true';

    const tick = (now) => {
      this._rafId = 0;
      if (this._destroyed) return;
      if (hasDom() && document.hidden) {
        this._lastTime = now;
        this._rafId = requestAnimationFrame(tick);
        return;
      }

      // Allow up to 0.25s dt (coreSpring sub-steps in <= 8ms increments) so glides
      // finish in true wall-clock time even on slow/software-rendered frames.
      const dt = Math.min(Math.max((now - this._lastTime) / 1000, 0.004), 0.25);
      this._lastTime = now;

      const x = this._xSpring.step(dt);
      const w = Math.max(0, this._wSpring.step(dt));
      const speed = Math.abs(this._xSpring.velocity);
      const stretch = clamp(speed * this._stretchFactor, 0, this._maxStretch);
      const sx = 1 + stretch;
      const sy = 1 / Math.sqrt(sx);

      const settled = this._xSpring.isSettled() && this._wSpring.isSettled();
      this._applyFrame(x, w, settled ? 1 : sx, settled ? 1 : sy, settled);

      if (!settled) {
        this._rafId = requestAnimationFrame(tick);
      } else {
        this.el.style.willChange = '';
        if (this.el.dataset) delete this.el.dataset.glgAnimating;
      }
    };

    this._rafId = requestAnimationFrame(tick);
  }

  _stopLoop() {
    if (this._rafId && hasCancelRaf()) {
      cancelAnimationFrame(this._rafId);
    }
    this._rafId = 0;
    this.el.style.willChange = '';
    if (this.el.dataset) delete this.el.dataset.glgAnimating;
  }

  _applyFrame(x, width, sx, sy, commitWidth = true) {
    const safeW = Math.max(0, width);
    if (commitWidth || this._baseWidth <= 0) {
      if (Math.abs(this._baseWidth - safeW) > 0.01) {
        this._baseWidth = safeW;
        this.el.style.setProperty('--glg-lens-w', `${safeW.toFixed(2)}px`);
      }
      this.el.style.setProperty('--glg-lens-x', `${x.toFixed(2)}px`);
      this.el.style.setProperty('--glg-lens-sx', sx.toFixed(4));
      this.el.style.setProperty('--glg-lens-sy', sy.toFixed(4));
    } else {
      // Composite-only flight: emulate width change via scaleX around center-origin
      // so zero layout/ResizeObserver work fires mid-glide; snap exact width on settle.
      const widthRatio = safeW / Math.max(1, this._baseWidth);
      const tx = x + (safeW - this._baseWidth) * 0.5;
      this.el.style.setProperty('--glg-lens-x', `${tx.toFixed(2)}px`);
      this.el.style.setProperty('--glg-lens-sx', (widthRatio * sx).toFixed(4));
      this.el.style.setProperty('--glg-lens-sy', sy.toFixed(4));
    }
    // WebGL2 setStretch expects delta stretch around 0 (0 = rest) and calls requestRender().
    this._surface.setStretch(sx - 1, sy - 1);
  }

  hide() {
    this.el.style.opacity = '0';
    return this;
  }

  show() {
    this.el.style.opacity = '1';
    return this;
  }

  pulse(xOrOpts, maybeY) {
    this._surface.pulse(xOrOpts, maybeY);
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._stopLoop();
    this._surface.destroy();
    this._surface = NOOP_SURFACE;
    unregisterInstance(this.el, GlassLens, this);
  }
}

export class GlassTabs {
  /**
   * @param {HTMLElement} el
   * @param {object} [opts]
   */
  constructor(el, opts = {}) {
    if (!el) throw new Error('GlassTabs requires a host element.');
    this.el = el;
    this.element = el;
    this._destroyed = false;
    this._cleanups = [];
    this._createdLens = false;

    registerInstance(el, GlassTabs, this);

    const ds = el.dataset || {};
    this.variant = opts.variant || ds.variant || (el.classList.contains('glg-tabs-glass') ? 'glass' : 'tonal');
    this.size = opts.size || ds.size || (el.classList.contains('glg-tabs-lg') ? 'lg' : 'md');
    this.activation = opts.activation || ds.activation || 'automatic';
    this._useCoreLens = Boolean(opts.useCoreLens);

    this._applyStructure(opts);
    this._mountLens(opts);
    this._bindEvents();
    this._observeLayout();

    // Ensure exactly one tab is selected and synced immediately
    const initialIdx = this._resolveInitialIndex(opts);
    this.select(initialIdx, { immediate: true, silent: true });
  }

  static mount(el, opts = {}) {
    const existing = getRegisteredInstance(el, GlassTabs);
    return existing || new GlassTabs(el, opts);
  }

  static getInstance(el) {
    return getRegisteredInstance(el, GlassTabs);
  }

  static create(opts = {}) {
    if (!hasDom()) throw new Error('GlassTabs.create() requires a DOM environment.');
    const el = document.createElement('div');
    el.className = 'glg-tabs';
    el.setAttribute('role', 'tablist');
    el.dataset.glgComponent = 'tabs';
    if (opts.id) el.id = opts.id;
    if (opts.className) el.className += ` ${opts.className}`;
    if (opts.ariaLabel) el.setAttribute('aria-label', opts.ariaLabel);

    const items = Array.isArray(opts.tabs) ? opts.tabs : [];
    items.forEach((item, idx) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'glg-tab';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(item.selected ?? idx === (opts.activeIndex ?? 0)));
      if (item.value !== undefined) tab.dataset.value = String(item.value);
      if (item.panelId) tab.setAttribute('aria-controls', item.panelId);
      if (item.disabled) tab.disabled = true;
      if (item.icon) tab.appendChild(createIconEl(item.icon));
      if (item.label) {
        const span = document.createElement('span');
        span.textContent = String(item.label);
        tab.appendChild(span);
      }
      el.appendChild(tab);
    });

    return new GlassTabs(el, opts);
  }

  _applyStructure(opts) {
    this.el.classList.add('glg-tabs');
    this.el.classList.toggle('glg-tabs-glass', this.variant === 'glass' || this.variant === 'clear');
    this.el.classList.toggle('glg-tabs-lg', this.size === 'lg');
    if (!this.el.getAttribute('role')) this.el.setAttribute('role', 'tablist');
    if (opts.ariaLabel) this.el.setAttribute('aria-label', opts.ariaLabel);

    this.getTabs().forEach((tab) => {
      if (tab.tagName === 'BUTTON' && !tab.getAttribute('type')) tab.type = 'button';
      tab.classList.add('glg-tab');
      if (!tab.getAttribute('role')) tab.setAttribute('role', 'tab');
      if (!tab.id) tab.id = safeUid('glg-tab');
      tab.setAttribute('data-glg-ripple', '');
      this._cleanups.push(safeAttach(attachGlassRipple, tab));
    });
  }

  _mountLens(opts) {
    if (this._useCoreLens) {
      this._cleanups.push(safeAttach(attachTravellingLens, this.el));
      const lensEl = this.el.querySelector(':scope > .glg-tabs-lens');
      this.lens = lensEl ? GlassLens.getInstance(lensEl) : null;
      return;
    }

    let lensEl = this.el.querySelector(':scope > .glg-tabs-lens');
    if (!lensEl && hasDom()) {
      lensEl = document.createElement('span');
      lensEl.className = 'glg-tabs-lens';
      lensEl.setAttribute('aria-hidden', 'true');
      this.el.prepend(lensEl);
      this._createdLens = true;
    }
    this.lens = lensEl ? GlassLens.mount(lensEl, opts.lensOptions || {}) : null;
  }

  _resolveInitialIndex(opts) {
    const tabs = this.getTabs();
    if (!tabs.length) return -1;
    if (typeof opts.activeIndex === 'number' && opts.activeIndex >= 0 && opts.activeIndex < tabs.length) {
      return opts.activeIndex;
    }
    if (opts.value !== undefined) {
      const idx = tabs.findIndex((t) => t.dataset?.value === String(opts.value));
      if (idx >= 0) return idx;
    }
    const selectedIdx = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
    return selectedIdx >= 0 ? selectedIdx : 0;
  }

  _bindEvents() {
    const onClick = (e) => {
      const tab = e.target?.closest?.('[role="tab"], .glg-tab');
      if (!tab || !this.el.contains(tab) || tab.disabled || tab.getAttribute('aria-disabled') === 'true') {
        return;
      }
      const idx = this.getTabs().indexOf(tab);
      if (idx >= 0) {
        this.select(idx, { focus: false });
      }
    };

    const onKeyDown = (e) => {
      const tabs = this.getTabs().filter((t) => !t.disabled && t.getAttribute('aria-disabled') !== 'true');
      if (!tabs.length) return;
      const focusedIdx = tabs.indexOf(document.activeElement);
      if (focusedIdx === -1) return;

      const isRtl =
        typeof window !== 'undefined' &&
        typeof window.getComputedStyle === 'function' &&
        window.getComputedStyle(this.el).direction === 'rtl';

      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (focusedIdx + (isRtl ? -1 : 1) + tabs.length) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (focusedIdx + (isRtl ? 1 : -1) + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;
      else if (this.activation === 'manual' && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        const rawIdx = this.getTabs().indexOf(tabs[focusedIdx]);
        this.select(rawIdx, { focus: true });
        return;
      }

      if (nextIdx !== -1) {
        e.preventDefault();
        const targetTab = tabs[nextIdx];
        targetTab.focus();
        if (this.activation === 'automatic') {
          const rawIdx = this.getTabs().indexOf(targetTab);
          this.select(rawIdx, { focus: false });
        }
      }
    };

    this.el.addEventListener('click', onClick);
    if (!this._useCoreLens) {
      this.el.addEventListener('keydown', onKeyDown);
    }
    this._cleanups.push(() => {
      this.el.removeEventListener('click', onClick);
      if (!this._useCoreLens) {
        this.el.removeEventListener('keydown', onKeyDown);
      }
    });
  }

  _observeLayout() {
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => this.sync(true));
      ro.observe(this.el);
      this._cleanups.push(() => ro.disconnect());
    }

    if (typeof MutationObserver === 'function') {
      const mo = new MutationObserver(() => {
        if (!this._internalSync) this.sync(false);
      });
      mo.observe(this.el, {
        subtree: true,
        attributes: true,
        attributeFilter: ['aria-selected'],
      });
      this._cleanups.push(() => mo.disconnect());
    }

    if (hasDom() && document.fonts && typeof document.fonts.ready?.then === 'function') {
      document.fonts.ready.then(() => {
        if (!this._destroyed) this.sync(true);
      });
    }
  }

  getTabs() {
    return Array.from(this.el.querySelectorAll(':scope > [role="tab"], :scope > .glg-tab'));
  }

  getActiveIndex() {
    return this.getTabs().findIndex((t) => t.getAttribute('aria-selected') === 'true');
  }

  getActiveValue() {
    const idx = this.getActiveIndex();
    if (idx < 0) return null;
    const tab = this.getTabs()[idx];
    return tab.dataset?.value ?? tab.textContent?.trim() ?? String(idx);
  }

  select(indexOrValue, { immediate = false, focus = false, silent = false } = {}) {
    const tabs = this.getTabs();
    if (!tabs.length) return this;

    let targetIdx = -1;
    if (typeof indexOrValue === 'number') {
      targetIdx = indexOrValue;
    } else {
      targetIdx = tabs.findIndex(
        (t) => t.dataset?.value === String(indexOrValue) || t.id === String(indexOrValue)
      );
    }
    if (targetIdx < 0 || targetIdx >= tabs.length) return this;

    const targetTab = tabs[targetIdx];
    if (targetTab.disabled || targetTab.getAttribute('aria-disabled') === 'true') return this;

    const previousIndex = this.getActiveIndex();

    this._internalSync = true;
    tabs.forEach((tab, idx) => {
      const active = idx === targetIdx;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;

      const panelId = tab.getAttribute('aria-controls') || tab.dataset?.glgPanel;
      if (panelId && hasDom()) {
        const panel = document.getElementById(panelId);
        if (panel) {
          panel.hidden = !active;
          if (!panel.getAttribute('role')) panel.setAttribute('role', 'tabpanel');
          if (!panel.getAttribute('aria-labelledby') && tab.id) {
            panel.setAttribute('aria-labelledby', tab.id);
          }
        }
      }
    });
    this._internalSync = false;

    if (focus && typeof targetTab.focus === 'function') {
      targetTab.focus();
    }

    this.sync(immediate);
    if (!immediate && this.lens) {
      this.lens.pulse();
    }

    if (!silent && previousIndex !== targetIdx) {
      dispatchEventSafe(this.el, 'change', {
        index: targetIdx,
        previousIndex,
        value: targetTab.dataset?.value ?? targetTab.textContent?.trim() ?? String(targetIdx),
        tab: targetTab,
      });
    }
    return this;
  }

  sync(immediate = false) {
    if (this._destroyed || !this.lens) return this;
    const activeTab = this.getTabs().find((t) => t.getAttribute('aria-selected') === 'true');
    if (activeTab) {
      this.lens.moveTo(activeTab, { container: this.el, immediate });
    } else {
      this.lens.hide();
    }
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const fn of this._cleanups) fn();
    this._cleanups.length = 0;
    if (this.lens) {
      const lensEl = this.lens.el;
      this.lens.destroy();
      if (this._createdLens && lensEl && lensEl.parentNode) {
        lensEl.remove();
      }
      this.lens = null;
    }
    unregisterInstance(this.el, GlassTabs, this);
  }
}

// ============================================================================
// 6. GlassBadge (Verb: Tag — Status Pill, Filter Chip, Numeric Counter)
// ============================================================================

const BADGE_VARIANTS = new Set([
  'tonal',
  'primary',
  'secondary',
  'success',
  'tertiary',
  'warning',
  'error',
  'outlined',
  'clear',
  'glass',
]);

export class GlassBadge {
  /**
   * @param {HTMLElement} el
   * @param {object} [opts]
   */
  constructor(el, opts = {}) {
    if (!el) throw new Error('GlassBadge requires a host element.');
    this.el = el;
    this.element = el;
    this._destroyed = false;
    this._cleanups = [];
    this._surface = NOOP_SURFACE;

    registerInstance(el, GlassBadge, this);

    const ds = el.dataset || {};
    this.shape =
      opts.shape ||
      ds.shape ||
      (el.classList.contains('glg-badge-chip')
        ? 'chip'
        : el.classList.contains('glg-badge-counter')
          ? 'counter'
          : 'pill');
    const rawVariant =
      opts.glass || parseBoolAttr(ds.glass, false)
        ? 'clear'
        : opts.variant || opts.tone || ds.variant || ds.tone || this._inferVariant();
    this.variant = BADGE_VARIANTS.has(rawVariant) ? rawVariant : 'tonal';
    this.selectable =
      opts.selectable !== undefined
        ? Boolean(opts.selectable)
        : el.classList.contains('glg-badge-selectable') ||
          el.hasAttribute('aria-pressed') ||
          parseBoolAttr(ds.selectable, false);
    this.dismissible =
      opts.dismissible !== undefined
        ? Boolean(opts.dismissible)
        : Boolean(el.querySelector('.glg-badge-dismiss')) || parseBoolAttr(ds.dismissible, false);
    this.autoRemove = opts.autoRemove !== undefined ? Boolean(opts.autoRemove) : true;
    this.maxCount = opts.max ?? (ds.max ? Number(ds.max) : 99);

    this._applyStructure(opts);
    this._mountEffects();
    this._bindEvents();

    if (opts.selected !== undefined) {
      this.setSelected(Boolean(opts.selected), { silent: true });
    }
    if (opts.count !== undefined) {
      this.setCount(opts.count);
    }
  }

  static mount(el, opts = {}) {
    const existing = getRegisteredInstance(el, GlassBadge);
    return existing || new GlassBadge(el, opts);
  }

  static getInstance(el) {
    return getRegisteredInstance(el, GlassBadge);
  }

  static create(opts = {}) {
    if (!hasDom()) throw new Error('GlassBadge.create() requires a DOM environment.');
    const isSelectable = Boolean(opts.selectable);
    const el = document.createElement(isSelectable && !opts.dismissible ? 'button' : 'span');
    if (el.tagName === 'BUTTON') el.type = 'button';
    el.className = 'glg-badge';
    el.dataset.glgComponent = 'badge';
    if (opts.id) el.id = opts.id;
    if (opts.className) el.className += ` ${opts.className}`;

    if (opts.dot) {
      const dot = document.createElement('span');
      dot.className = 'glg-badge-dot';
      dot.setAttribute('aria-hidden', 'true');
      el.appendChild(dot);
    }
    if (opts.icon) {
      el.appendChild(createIconEl(opts.icon));
    }
    const labelSpan = document.createElement('span');
    labelSpan.className = 'glg-badge-label';
    if (opts.count !== undefined) {
      labelSpan.textContent = String(opts.count);
    } else if (opts.label != null) {
      labelSpan.textContent = String(opts.label);
    }
    el.appendChild(labelSpan);

    return new GlassBadge(el, opts);
  }

  _inferVariant() {
    const cl = this.el.classList;
    for (const v of BADGE_VARIANTS) {
      if (cl.contains(`glg-badge-${v}`)) return v;
    }
    return 'tonal';
  }

  _applyStructure(opts) {
    const cl = this.el.classList;
    cl.add('glg-badge');
    cl.toggle('glg-badge-chip', this.shape === 'chip');
    cl.toggle('glg-badge-counter', this.shape === 'counter');
    cl.toggle('glg-badge-selectable', this.selectable);

    for (const v of BADGE_VARIANTS) cl.remove(`glg-badge-${v}`);
    if (this.variant !== 'tonal') {
      cl.add(`glg-badge-${this.variant}`);
      if (this.variant === 'clear') cl.add('glg-badge-glass');
    }

    if (this.selectable) {
      if (this.el.tagName !== 'BUTTON') {
        if (!this.el.getAttribute('role')) this.el.setAttribute('role', 'button');
        if (!this.el.hasAttribute('tabindex')) this.el.tabIndex = 0;
      }
      if (!this.el.hasAttribute('aria-pressed')) {
        this.el.setAttribute('aria-pressed', 'false');
      }
      this.el.setAttribute('data-glg-ripple', '');

      // Inject animated leading check slot if not present
      if (!this.el.querySelector('.glg-badge-check') && hasDom()) {
        const checkWrap = document.createElement('span');
        checkWrap.className = 'glg-badge-check';
        checkWrap.setAttribute('aria-hidden', 'true');
        checkWrap.appendChild(createIconEl('check'));
        this.el.prepend(checkWrap);
      }
    }

    if (this.dismissible && !this.el.querySelector('.glg-badge-dismiss') && hasDom()) {
      const labelText = (opts.label || this.el.querySelector('.glg-badge-label')?.textContent || this.el.textContent || 'tag').trim();
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'glg-badge-dismiss';
      btn.setAttribute('aria-label', opts.dismissLabel || `Remove ${labelText}`);
      btn.appendChild(createIconEl('close'));
      this.el.appendChild(btn);
    }
  }

  _mountEffects() {
    if (this.variant === 'clear' || this.variant === 'glass') {
      this._surface = safeRegisterSurface(this.el, {
        variant: 'clear',
        refract: 0.72,
      });
    }
    if (this.selectable) {
      this._cleanups.push(safeAttach(attachGlassRipple, this.el));
      this._cleanups.push(
        safeAttach(attachFluidPhysics, this.el, {
          pull: true,
          swell: true,
          press: true,
          morphRadius: true,
          ripple: false,
          strength: 0.65,
          surfaceHandle: this._surface.id ? this._surface : undefined,
        })
      );
    }
  }

  _bindEvents() {
    if (this.selectable) {
      const onClick = (e) => {
        if (e.target?.closest?.('.glg-badge-dismiss')) return;
        this.toggle();
      };
      const onKeyDown = (e) => {
        if (this.el.tagName === 'BUTTON') return;
        if (e.target?.closest?.('.glg-badge-dismiss')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.toggle();
        }
      };
      this.el.addEventListener('click', onClick);
      this.el.addEventListener('keydown', onKeyDown);
      this._cleanups.push(() => {
        this.el.removeEventListener('click', onClick);
        this.el.removeEventListener('keydown', onKeyDown);
      });
    }

    const dismissBtn = this.el.querySelector('.glg-badge-dismiss');
    if (dismissBtn) {
      const onDismissClick = (e) => {
        e.stopPropagation();
        this.dismiss();
      };
      dismissBtn.addEventListener('click', onDismissClick);
      this._cleanups.push(() => dismissBtn.removeEventListener('click', onDismissClick));
    }
  }

  isSelected() {
    return this.el.getAttribute('aria-pressed') === 'true';
  }

  setSelected(selected, { silent = false } = {}) {
    if (!this.selectable) return this;
    const val = Boolean(selected);
    this.el.setAttribute('aria-pressed', String(val));
    this._surface.pulse();
    if (!silent) {
      dispatchEventSafe(this.el, 'change', { selected: val });
    }
    return this;
  }

  toggle() {
    return this.setSelected(!this.isSelected());
  }

  setCount(n) {
    const num = Number(n);
    const display = Number.isFinite(num) && this.maxCount && num > this.maxCount ? `${this.maxCount}+` : String(n);
    const target = this.el.querySelector('.glg-badge-label') || this.el;
    target.textContent = display;
    return this;
  }

  setLabel(text) {
    const target = this.el.querySelector('.glg-badge-label') || this.el;
    target.textContent = String(text);
    return this;
  }

  setVariant(variant) {
    if (!BADGE_VARIANTS.has(variant)) return this;
    this.variant = variant;
    for (const v of BADGE_VARIANTS) this.el.classList.remove(`glg-badge-${v}`);
    if (variant !== 'tonal') {
      this.el.classList.add(`glg-badge-${variant}`);
      if (variant === 'clear') this.el.classList.add('glg-badge-glass');
    }
    this._surface.destroy();
    this._surface =
      variant === 'clear' || variant === 'glass'
        ? safeRegisterSurface(this.el, { variant: 'clear', refract: 0.72 })
        : NOOP_SURFACE;
    return this;
  }

  dismiss() {
    if (this._destroyed) return false;
    const allowed = dispatchEventSafe(this.el, 'dismiss', { badge: this }, true);
    if (!allowed) return false;

    const labelText = (this.el.querySelector('.glg-badge-label')?.textContent || this.el.textContent || 'item').trim();
    safeAnnounce(`Removed ${labelText}`, 'polite');
    this.el.dataset.dismissing = 'true';

    if (this.autoRemove) {
      const delay = safeReducedMotion() ? 0 : 180;
      setTimeout(() => {
        const node = this.el;
        this.destroy();
        if (node.parentNode) node.remove();
      }, delay);
    }
    return true;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const fn of this._cleanups) fn();
    this._cleanups.length = 0;
    this._surface.destroy();
    this._surface = NOOP_SURFACE;
    unregisterInstance(this.el, GlassBadge, this);
  }
}

// ============================================================================
// 7. GlassSlideToConfirm (Verb: Confirm — High-Stakes Drag-to-Confirm Track)
// ============================================================================

export class GlassSlideToConfirm {
  /**
   * @param {HTMLElement} el
   * @param {object} [opts]
   */
  constructor(el, opts = {}) {
    if (!el) throw new Error('GlassSlideToConfirm requires a host element.');
    this.el = el;
    this.element = el;
    this._destroyed = false;
    this._cleanups = [];
    this._rafId = 0;
    this._lastTime = 0;
    this._dragging = false;
    this._confirmed = false;
    this._progress = 0;
    this._pointerId = null;
    this._dragStartX = 0;
    this._dragStartProgress = 0;
    this._lastMoveX = 0;
    this._lastMoveTime = 0;
    this._thumbSurface = NOOP_SURFACE;
    this._trackSurface = NOOP_SURFACE;

    registerInstance(el, GlassSlideToConfirm, this);

    const ds = el.dataset || {};
    const existingLabelEl = el.querySelector('.glg-slide-label');
    const plainHostText = !existingLabelEl ? extractDirectLabelText(el) : '';
    if (plainHostText && !existingLabelEl && !el.querySelector('.glg-slide-thumb')) {
      el.textContent = '';
    }
    this.label = opts.label || ds.label || existingLabelEl?.textContent?.trim() || plainHostText || 'Slide to confirm';
    this.confirmedLabel =
      opts.confirmedLabel ||
      ds.confirmedLabel ||
      el.querySelector('.glg-slide-confirmed-label')?.textContent?.trim() ||
      'Confirmed';
    this.icon = opts.icon || ds.icon || 'arrow_forward';
    this.confirmedIcon = opts.confirmedIcon || ds.confirmedIcon || 'check';
    this.threshold = clamp(
      opts.threshold !== undefined ? Number(opts.threshold) : ds.threshold ? Number(ds.threshold) : 0.85,
      0.5,
      0.98
    );
    this.destructive =
      opts.destructive !== undefined
        ? Boolean(opts.destructive)
        : el.classList.contains('glg-slide-confirm-destructive') || parseBoolAttr(ds.destructive, false);
    this.glass =
      opts.glass !== undefined
        ? Boolean(opts.glass)
        : el.classList.contains('glg-slide-confirm-glass') || parseBoolAttr(ds.glass, false);
    this.haptic = opts.haptic !== undefined ? Boolean(opts.haptic) : true;
    this.onConfirm = typeof opts.onConfirm === 'function' ? opts.onConfirm : null;

    this._spring = createSpringDriver(0, 'snap');

    this._buildDOM();
    if (opts.disabled !== undefined) this.setDisabled(Boolean(opts.disabled));
    this._mountEffects();
    this._bindEvents();
    this._applyProgress(0, 1, 1);
  }

  static mount(el, opts = {}) {
    const existing = getRegisteredInstance(el, GlassSlideToConfirm);
    return existing || new GlassSlideToConfirm(el, opts);
  }

  static getInstance(el) {
    return getRegisteredInstance(el, GlassSlideToConfirm);
  }

  static create(opts = {}) {
    if (!hasDom()) throw new Error('GlassSlideToConfirm.create() requires a DOM environment.');
    const el = document.createElement('div');
    el.className = 'glg-slide-confirm';
    el.dataset.glgComponent = 'slide-to-confirm';
    if (opts.id) el.id = opts.id;
    if (opts.className) el.className += ` ${opts.className}`;
    return new GlassSlideToConfirm(el, opts);
  }

  _buildDOM() {
    const cl = this.el.classList;
    cl.add('glg-slide-confirm');
    cl.toggle('glg-slide-confirm-destructive', this.destructive);
    cl.toggle('glg-slide-confirm-glass', this.glass);

    // Accessible slider contract on the track
    this.el.setAttribute('role', 'slider');
    if (!this.el.hasAttribute('tabindex')) this.el.tabIndex = 0;
    this.el.setAttribute('aria-label', this.el.getAttribute('aria-label') || this.label);
    this.el.setAttribute('aria-valuemin', '0');
    this.el.setAttribute('aria-valuemax', '100');
    this.el.setAttribute('aria-valuenow', '0');
    this.el.setAttribute('aria-valuetext', `${this.label}. Press Enter or right arrow to confirm.`);

    this.fillEl = this.el.querySelector(':scope > .glg-slide-fill');
    if (!this.fillEl && hasDom()) {
      this.fillEl = document.createElement('span');
      this.fillEl.className = 'glg-slide-fill';
      this.fillEl.setAttribute('aria-hidden', 'true');
      this.el.appendChild(this.fillEl);
    }

    this.labelEl = this.el.querySelector(':scope > .glg-slide-label');
    if (!this.labelEl && hasDom()) {
      this.labelEl = document.createElement('span');
      this.labelEl.className = 'glg-slide-label';
      this.labelEl.setAttribute('aria-hidden', 'true');
      this.labelEl.textContent = this.label;
      this.el.appendChild(this.labelEl);
    }

    this.confirmedLabelEl = this.el.querySelector(':scope > .glg-slide-confirmed-label');
    if (!this.confirmedLabelEl && hasDom()) {
      this.confirmedLabelEl = document.createElement('span');
      this.confirmedLabelEl.className = 'glg-slide-confirmed-label';
      this.confirmedLabelEl.setAttribute('aria-hidden', 'true');
      this.confirmedLabelEl.append(createIconEl('check_circle', 'glg-icon-filled'));
      const txt = document.createElement('span');
      txt.textContent = this.confirmedLabel;
      this.confirmedLabelEl.appendChild(txt);
      this.el.appendChild(this.confirmedLabelEl);
    }

    this.thumbEl = this.el.querySelector(':scope > .glg-slide-thumb');
    if (!this.thumbEl && hasDom()) {
      this.thumbEl = document.createElement('span');
      this.thumbEl.className = 'glg-slide-thumb';
      this.thumbEl.setAttribute('aria-hidden', 'true');
      this.thumbEl.setAttribute('data-glg-specular', '');
      this.thumbIconEl = createIconEl(this.icon);
      this.thumbEl.appendChild(this.thumbIconEl);
      this.el.appendChild(this.thumbEl);
    } else if (this.thumbEl) {
      this.thumbIconEl = this.thumbEl.querySelector('.material-symbols-rounded');
      if (!this.thumbIconEl && hasDom()) {
        this.thumbIconEl = createIconEl(this.icon);
        this.thumbEl.appendChild(this.thumbIconEl);
      }
    }
  }

  _mountEffects() {
    if (this.thumbEl) {
      this._thumbSurface = safeRegisterSurface(this.thumbEl, {
        variant: 'lens',
        refract: 1.25,
        dispersion: 0.42,
        blur: 4,
      });
      this._cleanups.push(safeAttach(attachSpecularRim, this.thumbEl));
    }
    if (this.glass) {
      this._trackSurface = safeRegisterSurface(this.el, {
        variant: 'bar',
        refract: 0.65,
      });
    }
  }

  _maxTravel() {
    if (
      !this.thumbEl ||
      typeof this.el.getBoundingClientRect !== 'function' ||
      typeof this.thumbEl.getBoundingClientRect !== 'function'
    ) {
      return 200;
    }
    const trackRect = this.el.getBoundingClientRect();
    const thumbRect = this.thumbEl.getBoundingClientRect();
    const pad = 8; // 4px inline-start + 4px inline-end
    return Math.max(1, trackRect.width - thumbRect.width - pad);
  }

  _bindEvents() {
    const onPointerDown = (e) => {
      if (this._confirmed || this.isDisabled()) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      this._stopLoop();
      this._dragging = true;
      this._pointerId = e.pointerId;
      this._dragStartX = e.clientX;
      this._dragStartProgress = this._progress;
      this._lastMoveX = e.clientX;
      this._lastMoveTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.el.dataset.dragging = 'true';

      try {
        this.el.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore capture failure on synthetic events
      }
      this._thumbSurface.pulse(e.clientX, e.clientY);
      this._applyProgress(this._progress, 1.07, 1.04);
    };

    const onPointerMove = (e) => {
      if (!this._dragging || (this._pointerId !== null && e.pointerId !== this._pointerId)) return;
      const travel = this._maxTravel();
      const dx = e.clientX - this._dragStartX;
      const next = clamp(this._dragStartProgress + dx / travel, 0, 1);

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const dt = Math.max(1, now - this._lastMoveTime);
      const vx = ((e.clientX - this._lastMoveX) / dt) * 1000;
      this._lastMoveX = e.clientX;
      this._lastMoveTime = now;

      const stretch = safeReducedMotion() ? 0 : clamp(Math.abs(vx) * 0.00016, 0, 0.14);
      const sx = 1.06 + stretch;
      const sy = 1.03 - stretch * 0.4;

      this._spring.snap(next);
      this._applyProgress(next, sx, sy);
    };

    const finishDrag = (e) => {
      if (!this._dragging) return;
      if (this._pointerId !== null && e.pointerId !== undefined && e.pointerId !== this._pointerId) return;

      this._dragging = false;
      this._pointerId = null;
      delete this.el.dataset.dragging;

      if (this._progress >= this.threshold) {
        this.confirm('pointer');
      } else {
        this._animateTo(0);
      }
    };

    const onKeyDown = (e) => {
      if (this._confirmed || this.isDisabled()) return;

      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next = clamp(this._progress + 0.18, 0, 1);
        if (next >= this.threshold) {
          this.confirm('keyboard');
        } else {
          this._animateTo(next);
        }
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        this._animateTo(clamp(this._progress - 0.18, 0, 1));
      } else if (e.key === 'Home' || e.key === 'Escape') {
        e.preventDefault();
        this._animateTo(0);
      } else if (e.key === 'End' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.confirm('keyboard');
      }
    };

    this.el.addEventListener('pointerdown', onPointerDown);
    this.el.addEventListener('pointermove', onPointerMove);
    this.el.addEventListener('pointerup', finishDrag);
    this.el.addEventListener('pointercancel', finishDrag);
    this.el.addEventListener('keydown', onKeyDown);

    this._cleanups.push(() => {
      this.el.removeEventListener('pointerdown', onPointerDown);
      this.el.removeEventListener('pointermove', onPointerMove);
      this.el.removeEventListener('pointerup', finishDrag);
      this.el.removeEventListener('pointercancel', finishDrag);
      this.el.removeEventListener('keydown', onKeyDown);
    });

    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => {
        if (!this._destroyed) this._applyProgress(this._progress, 1, 1);
      });
      ro.observe(this.el);
      this._cleanups.push(() => ro.disconnect());
    }
  }

  _animateTo(target, onComplete = null) {
    if (safeReducedMotion() || !hasRaf()) {
      this._stopLoop();
      this._spring.snap(target);
      this._applyProgress(target, 1, 1);
      if (onComplete) onComplete();
      return;
    }

    this._spring.setTarget(target);
    this._stopLoop();
    this._lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const tick = (now) => {
      this._rafId = 0;
      if (this._destroyed) return;
      const dt = Math.min(Math.max((now - this._lastTime) / 1000, 0.004), 0.032);
      this._lastTime = now;

      const val = clamp(this._spring.step(dt), 0, 1);
      const stretch = clamp(Math.abs(this._spring.velocity) * 0.04, 0, 0.12);
      const settled = Math.abs(target - val) < 0.004 && Math.abs(this._spring.velocity) < 0.02;

      this._applyProgress(settled ? target : val, settled ? 1 : 1 + stretch, settled ? 1 : 1 - stretch * 0.35);

      if (!settled) {
        this._rafId = requestAnimationFrame(tick);
      } else if (onComplete) {
        onComplete();
      }
    };

    this._rafId = requestAnimationFrame(tick);
  }

  _stopLoop() {
    if (this._rafId && hasCancelRaf()) cancelAnimationFrame(this._rafId);
    this._rafId = 0;
  }

  _applyProgress(progress, sx = 1, sy = 1) {
    this._progress = clamp(progress, 0, 1);
    const travel = this._maxTravel();
    const xPx = this._progress * travel;
    const pct = Math.round(this._progress * 100);

    this.el.style.setProperty('--glg-slide-progress', this._progress.toFixed(4));
    this.el.style.setProperty('--glg-slide-x', `${xPx.toFixed(2)}px`);
    this.el.style.setProperty('--glg-thumb-sx', sx.toFixed(4));
    this.el.style.setProperty('--glg-thumb-sy', sy.toFixed(4));
    this.el.setAttribute('aria-valuenow', String(pct));
    this.el.setAttribute(
      'aria-valuetext',
      this._confirmed ? this.confirmedLabel : `${pct}% — ${this.label}`
    );

    // WebGL2 setStretch expects delta stretch around 0 (0 = rest)
    this._thumbSurface.setStretch(sx - 1, sy - 1);
    this._thumbSurface.update();
  }

  confirm(source = 'programmatic') {
    if (this._confirmed || this._destroyed) return this;
    this._confirmed = true;
    this.el.dataset.confirmed = 'true';
    if (this.thumbIconEl) this.thumbIconEl.textContent = this.confirmedIcon;

    if (this.haptic && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(18); } catch {}
    }

    this._thumbSurface.pulse();
    this._animateTo(1);
    safeAnnounce(this.confirmedLabel, 'polite');

    if (this.onConfirm) this.onConfirm({ confirmed: true, source, instance: this });
    dispatchEventSafe(this.el, 'confirm', { confirmed: true, source });
    return this;
  }

  reset() {
    if (this._destroyed) return this;
    this._confirmed = false;
    delete this.el.dataset.confirmed;
    if (this.thumbIconEl) this.thumbIconEl.textContent = this.icon;
    this._animateTo(0);
    dispatchEventSafe(this.el, 'reset', { confirmed: false });
    return this;
  }

  isConfirmed() {
    return this._confirmed;
  }

  getProgress() {
    return this._progress;
  }

  isDisabled() {
    return this.el.getAttribute('aria-disabled') === 'true';
  }

  setDisabled(disabled) {
    if (disabled) {
      this.el.setAttribute('aria-disabled', 'true');
      this.el.tabIndex = -1;
    } else {
      this.el.removeAttribute('aria-disabled');
      this.el.tabIndex = 0;
    }
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._stopLoop();
    for (const fn of this._cleanups) fn();
    this._cleanups.length = 0;
    this._thumbSurface.destroy();
    this._trackSurface.destroy();
    this._thumbSurface = NOOP_SURFACE;
    this._trackSurface = NOOP_SURFACE;
    unregisterInstance(this.el, GlassSlideToConfirm, this);
  }
}

// ============================================================================
// 8. GlassCard & TonalCard (Verb: Hold — Strict No Glass-on-Glass Discipline)
// ============================================================================

function populateCardContent(el, opts = {}) {
  if (opts.title || opts.subtitle) {
    const header = document.createElement('div');
    header.className = 'glg-card-header';
    const textWrap = document.createElement('div');
    if (opts.title) {
      const h = document.createElement(opts.headingTag || 'h3');
      h.className = 'glg-card-title';
      h.textContent = String(opts.title);
      textWrap.appendChild(h);
    }
    if (opts.subtitle) {
      const p = document.createElement('p');
      p.className = 'glg-card-subtitle';
      p.textContent = String(opts.subtitle);
      textWrap.appendChild(p);
    }
    header.appendChild(textWrap);
    el.appendChild(header);
  }
  if (opts.body) {
    const body = document.createElement('div');
    body.className = 'glg-card-body';
    if (typeof opts.body === 'string') body.textContent = opts.body;
    else if (typeof Node !== 'undefined' && opts.body instanceof Node) body.appendChild(opts.body);
    el.appendChild(body);
  }
}

export class GlassCard {
  /**
   * Optical refractive card for rich color/media backdrops.
   * Automatically detects nested glass-on-glass and downgrades inner cards to Tonal surface.
   * @param {HTMLElement} el
   * @param {object} [opts]
   */
  constructor(el, opts = {}) {
    if (!el) throw new Error('GlassCard requires a host element.');
    this.el = el;
    this.element = el;
    this._destroyed = false;
    this._cleanups = [];
    this._surface = NOOP_SURFACE;
    this._downgraded = false;

    registerInstance(el, GlassCard, this);

    const ds = el.dataset || {};
    this.variant = opts.variant || ds.variant || (el.classList.contains('glg-glass-card-clear') ? 'clear' : 'frosted');
    this.interactive =
      opts.interactive !== undefined
        ? Boolean(opts.interactive)
        : el.classList.contains('glg-glass-card-interactive') || parseBoolAttr(ds.interactive, false);
    this.specular = opts.specular !== undefined ? Boolean(opts.specular) : parseBoolAttr(ds.specular, true);
    this._onClick = typeof opts.onClick === 'function' ? opts.onClick : null;

    this._applyStructure(opts);
    this._mountEffects();
    this._bindEvents();
  }

  static mount(el, opts = {}) {
    const existing = getRegisteredInstance(el, GlassCard);
    return existing || new GlassCard(el, opts);
  }

  static getInstance(el) {
    return getRegisteredInstance(el, GlassCard);
  }

  static create(opts = {}) {
    if (!hasDom()) throw new Error('GlassCard.create() requires a DOM environment.');
    const el = document.createElement(opts.tag || 'article');
    el.className = 'glg-glass-card';
    el.dataset.glgComponent = 'card';
    if (opts.id) el.id = opts.id;
    if (opts.className) el.className += ` ${opts.className}`;
    populateCardContent(el, opts);
    return new GlassCard(el, opts);
  }

  _isNestedInsideGlass() {
    const parent = this.el.parentElement;
    if (!parent || typeof parent.closest !== 'function') return false;
    return Boolean(
      parent.closest('.glg-glass-card, .glg-glass-overlay, .glg-glass-bar, [data-glg-glass-surface="true"]')
    );
  }

  _applyStructure(opts) {
    this._downgraded = this._isNestedInsideGlass();

    if (this._downgraded) {
      // Never nest glass-on-glass: gracefully downgrade to crisp M3 tonal container
      this.el.classList.add('glg-tonal-card', 'glg-tonal-card-low');
      this.el.dataset.glgGlassDowngraded = 'true';
      this.el.removeAttribute('data-glg-specular');
    } else {
      this.el.classList.add('glg-glass-card');
      this.el.classList.toggle('glg-glass-card-clear', this.variant === 'clear');
      this.el.dataset.glgGlassSurface = 'true';
      if (this.specular) this.el.setAttribute('data-glg-specular', '');
    }

    if (opts.ariaLabel) this.el.setAttribute('aria-label', opts.ariaLabel);
    this.setInteractive(this.interactive);
  }

  _mountEffects() {
    if (!this._downgraded) {
      this._surface = safeRegisterSurface(this.el, {
        variant: this.variant === 'clear' ? 'clear' : 'card',
        refract: this.variant === 'clear' ? 0.92 : 0.52,
        dispersion: this.variant === 'clear' ? 0.25 : 0.08,
      });
      if (this.specular) {
        this._cleanups.push(safeAttach(attachSpecularRim, this.el));
      }
    }

    if (this.interactive) {
      this.el.setAttribute('data-glg-ripple', '');
      this._cleanups.push(safeAttach(attachGlassRipple, this.el));
    }
  }

  _bindEvents() {
    if (!this.interactive && !this._onClick) return;
    const onClick = (e) => {
      if (this.interactive) this._surface.pulse(e.clientX, e.clientY);
      if (this._onClick) this._onClick(e, this);
    };
    const onKeyDown = (e) => {
      if (!this.interactive) return;
      if (this.el.tagName === 'A' || this.el.tagName === 'BUTTON') return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.el.click();
      }
    };
    this.el.addEventListener('click', onClick);
    this.el.addEventListener('keydown', onKeyDown);
    this._cleanups.push(() => {
      this.el.removeEventListener('click', onClick);
      this.el.removeEventListener('keydown', onKeyDown);
    });
  }

  setInteractive(interactive) {
    this.interactive = Boolean(interactive);
    this.el.classList.toggle('glg-glass-card-interactive', this.interactive && !this._downgraded);
    this.el.classList.toggle('glg-tonal-card-interactive', this.interactive && this._downgraded);
    if (this.interactive && this.el.tagName !== 'A' && this.el.tagName !== 'BUTTON') {
      if (!this.el.hasAttribute('tabindex')) this.el.tabIndex = 0;
      if (!this.el.getAttribute('role')) this.el.setAttribute('role', 'button');
    }
    return this;
  }

  setVariant(variant) {
    if (this._downgraded) return this;
    this.variant = variant === 'clear' ? 'clear' : 'frosted';
    this.el.classList.toggle('glg-glass-card-clear', this.variant === 'clear');
    this._surface.update();
    return this;
  }

  pulse(xOrOpts, maybeY) {
    this._surface.pulse(xOrOpts, maybeY);
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const fn of this._cleanups) fn();
    this._cleanups.length = 0;
    this._surface.destroy();
    this._surface = NOOP_SURFACE;
    unregisterInstance(this.el, GlassCard, this);
  }
}

const TONAL_LEVELS = new Set(['lowest', 'low', 'surface', 'high', 'outlined']);

export class TonalCard {
  /**
   * Material 3 tonal surface container for structured app content, tables, metrics, and forms.
   * Never applies optical glass.
   * @param {HTMLElement} el
   * @param {object} [opts]
   */
  constructor(el, opts = {}) {
    if (!el) throw new Error('TonalCard requires a host element.');
    this.el = el;
    this.element = el;
    this._destroyed = false;
    this._cleanups = [];

    registerInstance(el, TonalCard, this);

    const ds = el.dataset || {};
    const requested = opts.level || opts.variant || ds.level || ds.variant || this._inferLevel();
    this.level = TONAL_LEVELS.has(requested) ? requested : 'low';
    this.interactive =
      opts.interactive !== undefined
        ? Boolean(opts.interactive)
        : el.classList.contains('glg-tonal-card-interactive') || parseBoolAttr(ds.interactive, false);
    this._onClick = typeof opts.onClick === 'function' ? opts.onClick : null;

    this._applyStructure(opts);
    this._bindEvents();
  }

  static mount(el, opts = {}) {
    const existing = getRegisteredInstance(el, TonalCard);
    return existing || new TonalCard(el, opts);
  }

  static getInstance(el) {
    return getRegisteredInstance(el, TonalCard);
  }

  static create(opts = {}) {
    if (!hasDom()) throw new Error('TonalCard.create() requires a DOM environment.');
    const el = document.createElement(opts.tag || 'section');
    el.className = 'glg-tonal-card';
    el.dataset.glgComponent = 'tonal-card';
    if (opts.id) el.id = opts.id;
    if (opts.className) el.className += ` ${opts.className}`;
    populateCardContent(el, opts);
    return new TonalCard(el, opts);
  }

  _inferLevel() {
    const cl = this.el.classList;
    for (const lvl of TONAL_LEVELS) {
      if (cl.contains(`glg-tonal-card-${lvl}`)) return lvl;
    }
    return 'low';
  }

  _applyStructure(opts) {
    const cl = this.el.classList;
    cl.add('glg-tonal-card');
    for (const lvl of TONAL_LEVELS) cl.remove(`glg-tonal-card-${lvl}`);
    cl.add(`glg-tonal-card-${this.level}`);
    if (opts.ariaLabel) this.el.setAttribute('aria-label', opts.ariaLabel);
    this.setInteractive(this.interactive);
  }

  _bindEvents() {
    if (this.interactive) {
      this.el.setAttribute('data-glg-ripple', '');
      this._cleanups.push(safeAttach(attachGlassRipple, this.el));
    }
    if (!this.interactive && !this._onClick) return;
    const onClick = (e) => {
      if (this._onClick) this._onClick(e, this);
    };
    const onKeyDown = (e) => {
      if (!this.interactive) return;
      if (this.el.tagName === 'A' || this.el.tagName === 'BUTTON') return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.el.click();
      }
    };
    this.el.addEventListener('click', onClick);
    this.el.addEventListener('keydown', onKeyDown);
    this._cleanups.push(() => {
      this.el.removeEventListener('click', onClick);
      this.el.removeEventListener('keydown', onKeyDown);
    });
  }

  setLevel(level) {
    if (!TONAL_LEVELS.has(level)) return this;
    this.level = level;
    for (const lvl of TONAL_LEVELS) this.el.classList.remove(`glg-tonal-card-${lvl}`);
    this.el.classList.add(`glg-tonal-card-${level}`);
    return this;
  }

  setInteractive(interactive) {
    this.interactive = Boolean(interactive);
    this.el.classList.toggle('glg-tonal-card-interactive', this.interactive);
    if (this.interactive && this.el.tagName !== 'A' && this.el.tagName !== 'BUTTON') {
      if (!this.el.hasAttribute('tabindex')) this.el.tabIndex = 0;
      if (!this.el.getAttribute('role')) this.el.setAttribute('role', 'button');
    }
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const fn of this._cleanups) fn();
    this._cleanups.length = 0;
    unregisterInstance(this.el, TonalCard, this);
  }
}

// ============================================================================
// 9. Auto-Mounter: initActions(root = document)
// ============================================================================

const COMPONENT_REGISTRY = {
  button: GlassButton,
  fab: GlassFAB,
  'action-pill': GlassActionPill,
  'button-group': GlassButtonGroup,
  tabs: GlassTabs,
  lens: GlassLens,
  badge: GlassBadge,
  'slide-to-confirm': GlassSlideToConfirm,
  card: GlassCard,
  'tonal-card': TonalCard,
};

/** Returns the action component mounted on `el`, if any. */
export function getActionInstance(el) {
  const ComponentClass = COMPONENT_REGISTRY[el?.dataset?.glgComponent];
  return ComponentClass ? getRegisteredInstance(el, ComponentClass) : null;
}

/** Mounts the action component declared by `data-glg-component` on `el`, or returns null. */
export function mountAction(el) {
  const ComponentClass = COMPONENT_REGISTRY[el?.dataset?.glgComponent];
  if (!ComponentClass || getRegisteredInstance(el, ComponentClass)) return null;
  try {
    return ComponentClass.mount(el);
  } catch (error) {
    // Isolate per-element errors so one malformed element never breaks the page
    console.warn(`[Google Liquid Glass] Could not mount "${el.dataset.glgComponent}":`, el, error);
    return null;
  }
}

/**
 * Auto-mounts declarative `[data-glg-component="..."]` action & navigation components
 * within `root` and returns a single idempotent `cleanup()` teardown function. Components that are
 * already mounted are left alone and stay owned by whoever mounted them.
 *
 * @param {Document|HTMLElement} [root=document]
 * @returns {() => void}
 */
export function initActions(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') return NOOP;

  const mounted = [];
  const candidates = [];

  if (root.nodeType === 1 && root.dataset?.glgComponent) {
    candidates.push(root);
  }
  root.querySelectorAll('[data-glg-component]').forEach((el) => candidates.push(el));

  for (const el of candidates) {
    const instance = mountAction(el);
    if (instance) mounted.push(instance);
  }

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    for (const instance of mounted) {
      try {
        instance.destroy();
      } catch {
        // Ignore teardown errors
      }
    }
    mounted.length = 0;
  };
}
