/**
 * Google Liquid Glass (GLG) — Phase 2B: Inputs & Controls Vanilla Kit
 * Zero-dependency ES module implementing 6 verbs across 7 component classes:
 *   1. Flip          — GlassSwitch   (magnifying refractive lens knob + drag-to-toggle)
 *   2. Tick          — GlassCheckbox (morphing rounded-square + SVG stroke + press bloom)
 *   3. Slide         — GlassSlider   (magnifying clear glass lens thumb + floating bubble)
 *   4. Slide / Count — GlassCounter  (< 6px cohesive glass buttons + rolling tabular-nums)
 *   5. Type          — GlassInput    (M3 outlined/filled + budding droplet clear + shake)
 *   6. Search        — GlassSearch   (56px glass pill + budding scope & quick-result layer)
 *   7. Roll          — GlassDateReel (momentum scroll-wheel + central magnifying lens bar)
 *   + initInputs(root = document)
 *
 * Every class supports:
 *   new GlassX(el, opts)
 *   GlassX.mount(el, opts)
 *   GlassX.create(opts)
 *   instance.destroy()
 */

import {
  registerGlassSurface,
  linkGlassPair,
  attachFluidPhysics,
  attachCohesionGroup,
  attachGlassRipple,
  createSpring,
  SPRING_PRESETS,
  triggerShake,
  attachRovingTabindex,
  attachDismissable,
  prefersReducedMotion,
  prefersReducedTransparency,
  announce,
  uid,
} from '../core/index.js';

/* ==========================================================================
   Shared Internal Utilities & Core Engine Adapters
   ========================================================================== */

const INSTANCE_MAP = new WeakMap();

const isBrowser = () => typeof window !== 'undefined' && typeof document !== 'undefined';

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function parseBool(val, fallback = false) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'boolean') return val;
  const s = String(val).trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true;
  if (s === 'false' || s === '0' || s === 'no' || s === 'off') return false;
  return fallback;
}

function parseNum(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function parseJsonAttr(val, fallback = null) {
  if (!val) return fallback;
  if (typeof val !== 'string') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function getStepPrecision(step) {
  const s = String(step);
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : s.length - dot - 1;
}

function roundToStep(value, min, step) {
  if (!step || step <= 0) return value;
  const steps = Math.round((value - min) / step);
  const precision = getStepPrecision(step);
  return Number((min + steps * step).toFixed(precision));
}

function resolveElement(target, className) {
  const el =
    typeof target === 'string' && isBrowser() ? document.querySelector(target) : target;
  if (!el || typeof el !== 'object' || !('nodeType' in el)) {
    throw new TypeError(`${className}: expected a valid DOM Element or selector.`);
  }
  return el;
}

function safeUid(prefix) {
  try {
    if (typeof uid === 'function') return uid(prefix);
  } catch {
    // fallback below
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function isReducedMotion() {
  try {
    if (typeof prefersReducedMotion === 'function') return Boolean(prefersReducedMotion());
  } catch {
    // fallback below
  }
  return (
    isBrowser() &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function isReducedTransparency() {
  try {
    if (typeof prefersReducedTransparency === 'function') {
      return Boolean(prefersReducedTransparency());
    }
  } catch {
    // fallback below
  }
  return (
    isBrowser() &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-transparency: reduce)').matches
  );
}

function safeAnnounce(message, politeness = 'polite') {
  if (!message) return;
  try {
    if (typeof announce === 'function') announce(message, politeness);
  } catch {
    // no-op in non-DOM environments
  }
}

function safeRegisterSurface(el, opts = {}) {
  if (!el || typeof registerGlassSurface !== 'function') return null;
  try {
    return registerGlassSurface(el, opts) || null;
  } catch {
    return null;
  }
}

function safeLinkPair(elA, elB, opts = {}) {
  if (!elA || !elB || typeof linkGlassPair !== 'function') return () => {};
  try {
    const unlink = linkGlassPair(elA, elB, opts);
    return typeof unlink === 'function' ? unlink : () => {};
  } catch {
    return () => {};
  }
}

function safeFluidPhysics(el, opts = {}) {
  if (!el || typeof attachFluidPhysics !== 'function') return () => {};
  try {
    const cleanup = attachFluidPhysics(el, opts);
    return typeof cleanup === 'function' ? cleanup : () => {};
  } catch {
    return () => {};
  }
}

function safeCohesionGroup(container, opts = {}) {
  if (!container || typeof attachCohesionGroup !== 'function') return () => {};
  try {
    const cleanup = attachCohesionGroup(container, opts);
    return typeof cleanup === 'function' ? cleanup : () => {};
  } catch {
    return () => {};
  }
}

function safeGlassRipple(el) {
  if (!el || typeof attachGlassRipple !== 'function') return () => {};
  try {
    const cleanup = attachGlassRipple(el);
    return typeof cleanup === 'function' ? cleanup : () => {};
  } catch {
    return () => {};
  }
}

function safeRovingTabindex(container, selector, opts = {}) {
  if (!container || typeof attachRovingTabindex !== 'function') return () => {};
  try {
    const cleanup = attachRovingTabindex(container, selector, opts);
    return typeof cleanup === 'function' ? cleanup : () => {};
  } catch {
    return () => {};
  }
}

function safeDismissable(el, onDismiss, opts = {}) {
  if (!el || typeof attachDismissable !== 'function') return () => {};
  try {
    const cleanup = attachDismissable(el, onDismiss, opts);
    return typeof cleanup === 'function' ? cleanup : () => {};
  } catch {
    return () => {};
  }
}

function safeTriggerShake(el, opts = {}) {
  if (!el || isReducedMotion()) return;
  try {
    if (typeof triggerShake === 'function') {
      triggerShake(el, opts);
      return;
    }
  } catch {
    // fallback below
  }
  if (typeof el.animate === 'function') {
    const amp = opts.amplitude ?? 8;
    el.animate(
      [
        { transform: 'translateX(0)' },
        { transform: `translateX(${-amp}px)` },
        { transform: `translateX(${amp * 0.85}px)` },
        { transform: `translateX(${-amp * 0.55}px)` },
        { transform: `translateX(${amp * 0.3}px)` },
        { transform: 'translateX(0)' },
      ],
      { duration: opts.duration ?? 400, easing: 'ease-out' }
    );
  }
}

function resolveSpringConfig(kind = 'spatialFast') {
  const defaults = {
    spatialFast: { stiffness: 680, damping: 32, mass: 1 },
    spatialDefault: { stiffness: 380, damping: 28, mass: 1 },
    spatialSlow: { stiffness: 220, damping: 24, mass: 1 },
    effectsFast: { stiffness: 900, damping: 60, mass: 1 },
  };
  const fallback = defaults[kind] || defaults.spatialFast;
  if (!SPRING_PRESETS || typeof SPRING_PRESETS !== 'object') return fallback;

  const candidate =
    SPRING_PRESETS[kind] ||
    SPRING_PRESETS.fluid?.[kind] ||
    SPRING_PRESETS.spatial?.[kind] ||
    (kind === 'spatialFast' ? SPRING_PRESETS.fast || SPRING_PRESETS.snappy : null) ||
    (kind === 'spatialDefault' ? SPRING_PRESETS.default || SPRING_PRESETS.fluid : null);

  if (candidate && typeof candidate === 'object' && typeof candidate.stiffness === 'number') {
    return {
      stiffness: candidate.stiffness,
      damping: candidate.damping ?? fallback.damping,
      mass: candidate.mass ?? 1,
    };
  }
  return fallback;
}

/**
 * Self-stopping damped harmonic spring runner (0% idle RAF).
 * Integrates with core `createSpring` when available while guaranteeing
 * uniform behavior and instant snap under `prefers-reduced-motion`.
 */
function createSpringRunner(initial, presetName, onUpdate, onSettle) {
  const cfg = resolveSpringConfig(presetName);
  let coreSpring = null;
  try {
    if (typeof createSpring === 'function') {
      coreSpring = createSpring(initial, cfg);
    }
  } catch {
    coreSpring = null;
  }

  const state = {
    value: initial,
    velocity: 0,
    target: initial,
    rafId: null,
    lastTime: 0,
    destroyed: false,
  };

  const syncCoreTarget = (t) => {
    if (!coreSpring) return;
    if (typeof coreSpring.setTarget === 'function') coreSpring.setTarget(t);
    else if (typeof coreSpring.to === 'function') coreSpring.to(t);
    else if (typeof coreSpring.set === 'function') coreSpring.set(t);
    else if ('target' in coreSpring) coreSpring.target = t;
  };

  const syncCoreSnap = (v) => {
    if (!coreSpring) return;
    if (typeof coreSpring.snap === 'function') coreSpring.snap(v);
    else if (typeof coreSpring.jump === 'function') coreSpring.jump(v);
    else {
      try {
        if ('value' in coreSpring) coreSpring.value = v;
        if ('velocity' in coreSpring) coreSpring.velocity = 0;
      } catch {
        // ignore read-only getter properties in strict ESM mode
      }
      syncCoreTarget(v);
    }
  };

  const stepPhysics = (dt) => {
    // Use core spring step/update when it exposes numerical stepping
    if (coreSpring && (typeof coreSpring.step === 'function' || typeof coreSpring.update === 'function')) {
      const fn = typeof coreSpring.step === 'function' ? coreSpring.step : coreSpring.update;
      const result = fn.call(coreSpring, dt);
      const nextVal =
        typeof result === 'number'
          ? result
          : result && typeof result === 'object' && typeof result.value === 'number'
            ? result.value
            : typeof coreSpring.get === 'function'
              ? coreSpring.get()
              : typeof coreSpring.value === 'number'
                ? coreSpring.value
                : null;
      if (typeof nextVal === 'number' && Number.isFinite(nextVal)) {
        state.value = nextVal;
        if (result && typeof result === 'object' && typeof result.velocity === 'number') {
          state.velocity = result.velocity;
        } else if (typeof coreSpring.velocity === 'number') {
          state.velocity = coreSpring.velocity;
        }
        return;
      }
    }
    // Semi-implicit Euler damped harmonic oscillator fallback
    const force = -cfg.stiffness * (state.value - state.target);
    const damper = -cfg.damping * state.velocity;
    const accel = (force + damper) / (cfg.mass || 1);
    state.velocity += accel * dt;
    state.value += state.velocity * dt;
  };

  const isDone = () => {
    if (coreSpring && typeof coreSpring.isSettled === 'function') {
      try {
        if (coreSpring.isSettled() && Math.abs(state.value - state.target) < 0.002) return true;
      } catch {
        // fall through
      }
    }
    return Math.abs(state.value - state.target) < 0.0008 && Math.abs(state.velocity) < 0.001;
  };

  const stop = () => {
    if (state.rafId !== null && isBrowser() && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(state.rafId);
    }
    state.rafId = null;
    state.lastTime = 0;
  };

  const tick = (now) => {
    if (state.destroyed) {
      stop();
      return;
    }
    const dt = state.lastTime ? Math.min(0.032, Math.max(0.001, (now - state.lastTime) / 1000)) : 1 / 60;
    state.lastTime = now;

    stepPhysics(dt);

    if (isDone()) {
      state.value = state.target;
      state.velocity = 0;
      syncCoreSnap(state.target);
      stop();
      onUpdate?.(state.value, 0);
      onSettle?.(state.value);
      return;
    }

    onUpdate?.(state.value, state.velocity);
    state.rafId = requestAnimationFrame(tick);
  };

  const start = () => {
    if (state.destroyed || state.rafId !== null) return;
    if (!isBrowser() || typeof requestAnimationFrame !== 'function' || isReducedMotion()) {
      state.value = state.target;
      state.velocity = 0;
      syncCoreSnap(state.target);
      onUpdate?.(state.value, 0);
      onSettle?.(state.value);
      return;
    }
    state.lastTime = 0;
    state.rafId = requestAnimationFrame(tick);
  };

  return {
    get value() {
      return state.value;
    },
    get velocity() {
      return state.velocity;
    },
    get target() {
      return state.target;
    },
    setTarget(nextTarget) {
      state.target = nextTarget;
      syncCoreTarget(nextTarget);
      if (isReducedMotion()) {
        stop();
        state.value = nextTarget;
        state.velocity = 0;
        syncCoreSnap(nextTarget);
        onUpdate?.(state.value, 0);
        onSettle?.(state.value);
        return;
      }
      start();
    },
    snap(nextValue) {
      stop();
      state.value = nextValue;
      state.target = nextValue;
      state.velocity = 0;
      syncCoreSnap(nextValue);
      onUpdate?.(state.value, 0);
    },
    setVelocity(v) {
      state.velocity = v;
      if (coreSpring && typeof coreSpring.impulse === 'function') {
        coreSpring.impulse(v - (coreSpring.velocity || 0));
      }
    },
    stop,
    destroy() {
      state.destroyed = true;
      stop();
      coreSpring?.destroy?.();
    },
  };
}

function createIcon(name, extraClass = '') {
  const span = document.createElement('span');
  span.className = `material-symbols-rounded${extraClass ? ` ${extraClass}` : ''}`;
  span.setAttribute('aria-hidden', 'true');
  span.textContent = name;
  return span;
}

function dispatchCustom(el, type, detail) {
  if (!el || typeof CustomEvent === 'undefined') return;
  el.dispatchEvent(new CustomEvent(type, { bubbles: true, cancelable: false, detail }));
}

function registerInstance(el, instance) {
  const prev = INSTANCE_MAP.get(el);
  if (prev && prev !== instance && typeof prev.destroy === 'function') {
    prev.destroy();
  }
  INSTANCE_MAP.set(el, instance);
}

/* ==========================================================================
   1. GlassSwitch (Verb: Flip)
   Binary switch with magnifying clear refractive glass lens knob
   ========================================================================== */

export class GlassSwitch {
  static mount(el, opts = {}) {
    return new GlassSwitch(resolveElement(el, 'GlassSwitch'), opts);
  }

  static create(opts = {}) {
    const el = document.createElement('div');
    return new GlassSwitch(el, opts);
  }

  constructor(el, opts = {}) {
    this.el = resolveElement(el, 'GlassSwitch');
    this.element = this.el;
    registerInstance(this.el, this);

    this._cleanups = [];
    this._destroyed = false;

    const ds = this.el.dataset || {};
    const existingInput = this.el.querySelector('input[type="checkbox"]');
    const existingRole = this.el.getAttribute('role') === 'switch' ? this.el : null;

    this._opts = {
      checked:
        opts.checked !== undefined
          ? Boolean(opts.checked)
          : existingInput
            ? existingInput.checked
            : parseBool(ds.checked ?? existingRole?.getAttribute('aria-checked'), false),
      disabled:
        opts.disabled !== undefined
          ? Boolean(opts.disabled)
          : existingInput
            ? existingInput.disabled
            : parseBool(ds.disabled ?? this.el.getAttribute('aria-disabled'), false),
      label: opts.label ?? ds.label ?? '',
      description: opts.description ?? ds.description ?? '',
      name: opts.name ?? ds.name ?? existingInput?.name ?? '',
      value: opts.value ?? ds.value ?? existingInput?.value ?? 'on',
      showIcon: opts.showIcon !== undefined ? Boolean(opts.showIcon) : parseBool(ds.showIcon, true),
      id: opts.id ?? ds.id ?? safeUid('glg-switch'),
      onChange: typeof opts.onChange === 'function' ? opts.onChange : null,
    };

    this._checked = this._opts.checked;
    this._disabled = this._opts.disabled;
    this._dragging = false;
    this._pointerActive = false;
    this._dragMoved = false;
    this._dragStartX = 0;
    this._dragStartProgress = 0;
    this._lastDragX = 0;
    this._lastDragTime = 0;
    this._progress = this._checked ? 1 : 0;

    this._buildDOM(existingInput);
    this._bindPhysics();
    this._bindEvents();
    this._syncAttributes();
    this._applyKnobVisual(this._progress, 0);
  }

  _buildDOM(existingInput) {
    this.el.classList.add('glg-switch');
    this.el.dataset.glgComponent = 'switch';

    const existingControl = this.el.querySelector('.glg-switch-control');
    if (existingControl) {
      this._control = existingControl;
      this._track = existingControl.querySelector('.glg-switch-track');
      this._knob = existingControl.querySelector('.glg-switch-knob');
      this._labelGroup = this.el.querySelector('.glg-switch-label-group');
      this._labelEl = this.el.querySelector('.glg-switch-label');
      this._nativeInput = existingInput || null;
      return;
    }

    // Preserve text label if mounted on a simple host element containing plain text
    if (!this._opts.label && !existingInput && this.el.children.length === 0) {
      const txt = this.el.textContent.trim();
      if (txt) this._opts.label = txt;
    }

    this.el.innerHTML = '';

    this._control = document.createElement('button');
    this._control.type = 'button';
    this._control.className = 'glg-switch-control';
    this._control.id = this._opts.id;
    this._control.setAttribute('role', 'switch');

    this._track = document.createElement('span');
    this._track.className = 'glg-switch-track';
    this._track.setAttribute('aria-hidden', 'true');

    this._knob = document.createElement('span');
    this._knob.className = 'glg-switch-knob';
    this._knob.setAttribute('aria-hidden', 'true');

    const icon = createIcon('check', 'glg-switch-knob-icon');
    this._knob.appendChild(icon);

    this._control.appendChild(this._track);
    this._control.appendChild(this._knob);
    this.el.appendChild(this._control);

    if (this._opts.name || existingInput) {
      const inp = existingInput || document.createElement('input');
      inp.type = 'checkbox';
      inp.className = 'glg-sr-only glg-switch-native';
      inp.tabIndex = -1;
      inp.setAttribute('aria-hidden', 'true');
      if (this._opts.name) inp.name = this._opts.name;
      inp.value = this._opts.value;
      inp.checked = this._checked;
      inp.disabled = this._disabled;
      this.el.appendChild(inp);
      this._nativeInput = inp;
    }

    if (this._opts.label || this._opts.description) {
      this._labelGroup = document.createElement('span');
      this._labelGroup.className = 'glg-switch-label-group';

      if (this._opts.label) {
        const labelId = `${this._opts.id}-label`;
        this._labelEl = document.createElement('span');
        this._labelEl.className = 'glg-switch-label';
        this._labelEl.id = labelId;
        this._labelEl.textContent = this._opts.label;
        this._labelGroup.appendChild(this._labelEl);
        this._control.setAttribute('aria-labelledby', labelId);
      }

      if (this._opts.description) {
        const descId = `${this._opts.id}-desc`;
        this._descEl = document.createElement('span');
        this._descEl.className = 'glg-switch-desc';
        this._descEl.id = descId;
        this._descEl.textContent = this._opts.description;
        this._labelGroup.appendChild(this._descEl);
        this._control.setAttribute('aria-describedby', descId);
      }

      this.el.appendChild(this._labelGroup);
    } else if (!this._control.getAttribute('aria-label')) {
      this._control.setAttribute('aria-label', 'Toggle switch');
    }
  }

  _bindPhysics() {
    this._knobSurface = safeRegisterSurface(this._knob, {
      variant: 'lens',
      refract: 1.05,
      dispersion: 0.48,
      blur: 2.0,
      borderRadius: 9999,
    });
    if (this._knobSurface?.destroy) {
      this._cleanups.push(() => this._knobSurface.destroy());
    }

    this._spring = createSpringRunner(
      this._progress,
      'spatialFast',
      (val, vel) => {
        this._progress = val;
        this._applyKnobVisual(val, vel);
      },
      () => {
        this._knobSurface?.setStretch?.(0, 0);
      }
    );
    this._cleanups.push(() => this._spring.destroy());
  }

  _getTravelMetrics() {
    const trackW = this._track?.offsetWidth || 56;
    const isStretched = this._pointerActive || this._dragging;
    const knobW = isStretched ? 34 : this._checked ? 24 : 20;
    const inset = isStretched ? 2 : this._checked ? 4 : 6;
    const minX = inset;
    const maxX = Math.max(minX, trackW - knobW - inset);
    return { minX, maxX, span: Math.max(1, maxX - minX) };
  }

  _applyKnobVisual(progress, velocity = 0) {
    const p = clamp(progress, -0.08, 1.08);
    const { minX, span } = this._getTravelMetrics();
    const x = minX + p * span;

    const speed = Math.abs(velocity);
    const stretchX = isReducedMotion() ? 1 : 1 + Math.min(0.22, speed * 0.035);
    const stretchY = isReducedMotion() ? 1 : 1 - Math.min(0.1, speed * 0.016);

    this.el.style.setProperty('--glg-switch-progress', String(clamp(progress, 0, 1).toFixed(3)));
    this.el.style.setProperty('--glg-knob-x', `${x.toFixed(2)}px`);
    this.el.style.setProperty('--glg-knob-sx', stretchX.toFixed(3));
    this.el.style.setProperty('--glg-knob-sy', stretchY.toFixed(3));

    this._knobSurface?.setStretch?.(stretchX - 1, stretchY - 1);
    this._knobSurface?.update?.();
  }

  _syncAttributes() {
    this.el.dataset.checked = String(this._checked);
    this.el.dataset.disabled = String(this._disabled);
    this.el.dataset.showIcon = String(this._opts.showIcon);
    this._control.setAttribute('aria-checked', String(this._checked));
    this._control.disabled = this._disabled;
    this._control.setAttribute('aria-disabled', String(this._disabled));
    if (this._nativeInput) {
      this._nativeInput.checked = this._checked;
      this._nativeInput.disabled = this._disabled;
    }
  }

  _bindEvents() {
    let handledByPointer = false;
    let pointerClearTimer = null;

    const onPointerDown = (e) => {
      if (this._disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
      this._pointerActive = true;
      this._dragMoved = false;
      this._dragStartX = e.clientX;
      this._dragStartProgress = this._progress;
      this._lastDragX = e.clientX;
      this._lastDragTime = performance.now();

      this.el.dataset.pressed = 'true';
      this._spring.stop();
      this._knobSurface?.pulse?.(e.clientX, e.clientY);
      this._applyKnobVisual(this._progress, 0);

      try {
        this._control.setPointerCapture(e.pointerId);
      } catch {
        // ignore if synthetic event
      }
    };

    const onPointerMove = (e) => {
      if (!this._pointerActive || this._disabled) return;
      const dx = e.clientX - this._dragStartX;
      if (!this._dragMoved && Math.abs(dx) > 4) {
        this._dragMoved = true;
        this._dragging = true;
        this.el.dataset.dragging = 'true';
      }
      if (!this._dragging) return;

      const { span } = this._getTravelMetrics();
      const nextProgress = clamp(this._dragStartProgress + dx / span, 0, 1);

      const now = performance.now();
      const dt = Math.max(1, now - this._lastDragTime) / 1000;
      const vel = (e.clientX - this._lastDragX) / (span * dt);
      this._lastDragX = e.clientX;
      this._lastDragTime = now;

      this._progress = nextProgress;
      this._applyKnobVisual(nextProgress, clamp(vel, -8, 8));
    };

    const finishPointer = (e, cancelled = false) => {
      if (!this._pointerActive) return;
      this._pointerActive = false;
      const wasDragged = this._dragging;
      this._dragging = false;
      delete this.el.dataset.pressed;
      delete this.el.dataset.dragging;

      try {
        if (this._control.hasPointerCapture?.(e.pointerId)) {
          this._control.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }

      if (cancelled) {
        this._spring.snap(this._progress);
        this._spring.setTarget(this._checked ? 1 : 0);
        return;
      }

      // Suppress the immediately following synthesized pointer click so it never double-toggles
      handledByPointer = true;
      if (pointerClearTimer) clearTimeout(pointerClearTimer);
      pointerClearTimer = setTimeout(() => {
        handledByPointer = false;
        pointerClearTimer = null;
      }, 0);

      if (wasDragged) {
        const nextChecked = this._progress >= 0.5;
        this._spring.snap(this._progress);
        this.setChecked(nextChecked, { emit: true });
      } else {
        this.toggle();
      }
    };

    const onPointerUp = (e) => finishPointer(e, false);
    const onPointerCancel = (e) => finishPointer(e, true);

    const onClick = () => {
      if (this._disabled) return;
      if (handledByPointer) {
        handledByPointer = false;
        if (pointerClearTimer) {
          clearTimeout(pointerClearTimer);
          pointerClearTimer = null;
        }
        return;
      }
      this.toggle();
    };

    const onKeyDown = (e) => {
      if (this._disabled) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        this.toggle();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.setChecked(false, { emit: true });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.setChecked(true, { emit: true });
      }
    };

    const onLabelClick = () => {
      if (this._disabled) return;
      this._control.focus();
      this.toggle();
    };

    this._control.addEventListener('pointerdown', onPointerDown);
    this._control.addEventListener('pointermove', onPointerMove);
    this._control.addEventListener('pointerup', onPointerUp);
    this._control.addEventListener('pointercancel', onPointerCancel);
    this._control.addEventListener('click', onClick);
    this._control.addEventListener('keydown', onKeyDown);

    this._cleanups.push(() => {
      if (pointerClearTimer) clearTimeout(pointerClearTimer);
      this._control.removeEventListener('pointerdown', onPointerDown);
      this._control.removeEventListener('pointermove', onPointerMove);
      this._control.removeEventListener('pointerup', onPointerUp);
      this._control.removeEventListener('pointercancel', onPointerCancel);
      this._control.removeEventListener('click', onClick);
      this._control.removeEventListener('keydown', onKeyDown);
    });

    if (this._labelGroup) {
      this._labelGroup.addEventListener('click', onLabelClick);
      this._cleanups.push(() => this._labelGroup.removeEventListener('click', onLabelClick));
    }
  }

  get checked() {
    return this._checked;
  }

  set checked(val) {
    this.setChecked(Boolean(val), { emit: false });
  }

  get disabled() {
    return this._disabled;
  }

  set disabled(val) {
    this.setDisabled(Boolean(val));
  }

  toggle() {
    return this.setChecked(!this._checked, { emit: true });
  }

  setChecked(next, { emit = true } = {}) {
    const val = Boolean(next);
    const changed = val !== this._checked;
    this._checked = val;
    this._syncAttributes();
    this._knobSurface?.pulse?.();
    this._spring.setTarget(val ? 1 : 0);

    if (changed && emit) {
      dispatchCustom(this.el, 'change', { checked: this._checked, value: this._opts.value });
      this._opts.onChange?.(this._checked, this);
    }
    return this;
  }

  setDisabled(disabled) {
    this._disabled = Boolean(disabled);
    this._syncAttributes();
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._cleanups.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore cleanup error
      }
    });
    this._cleanups.length = 0;
    INSTANCE_MAP.delete(this.el);
  }
}

/* ==========================================================================
   2. GlassCheckbox (Verb: Tick)
   Checkable control (checked / indeterminate / unchecked) + SVG stroke + bloom
   ========================================================================== */

export class GlassCheckbox {
  static mount(el, opts = {}) {
    return new GlassCheckbox(resolveElement(el, 'GlassCheckbox'), opts);
  }

  static create(opts = {}) {
    const el = document.createElement('label');
    return new GlassCheckbox(el, opts);
  }

  constructor(el, opts = {}) {
    this.el = resolveElement(el, 'GlassCheckbox');
    this.element = this.el;
    registerInstance(this.el, this);

    this._cleanups = [];
    this._bloomTimer = null;
    this._destroyed = false;

    const ds = this.el.dataset || {};
    const existingInput = this.el.querySelector('input[type="checkbox"]');

    this._opts = {
      checked:
        opts.checked !== undefined
          ? Boolean(opts.checked)
          : existingInput
            ? existingInput.checked
            : parseBool(ds.checked, false),
      indeterminate:
        opts.indeterminate !== undefined
          ? Boolean(opts.indeterminate)
          : existingInput
            ? existingInput.indeterminate
            : parseBool(ds.indeterminate, false),
      disabled:
        opts.disabled !== undefined
          ? Boolean(opts.disabled)
          : existingInput
            ? existingInput.disabled
            : parseBool(ds.disabled, false),
      label: opts.label ?? ds.label ?? '',
      description: opts.description ?? ds.description ?? '',
      name: opts.name ?? ds.name ?? existingInput?.name ?? '',
      value: opts.value ?? ds.value ?? existingInput?.value ?? 'on',
      id: opts.id ?? ds.id ?? existingInput?.id ?? safeUid('glg-checkbox'),
      onChange: typeof opts.onChange === 'function' ? opts.onChange : null,
    };

    this._checked = this._opts.checked;
    this._indeterminate = this._opts.indeterminate;
    this._disabled = this._opts.disabled;

    this._buildDOM(existingInput);
    this._bindPhysics();
    this._bindEvents();
    this._syncState();
  }

  _buildDOM(existingInput) {
    this.el.classList.add('glg-checkbox');
    this.el.dataset.glgComponent = 'checkbox';

    const existingBox = this.el.querySelector('.glg-checkbox-box');
    if (existingBox && existingInput) {
      this._input = existingInput;
      this._control = this.el.querySelector('.glg-checkbox-control') || existingInput.parentElement;
      this._box = existingBox;
      return;
    }

    if (!this._opts.label && !existingInput && this.el.children.length === 0) {
      const txt = this.el.textContent.trim();
      if (txt) this._opts.label = txt;
    }

    this.el.innerHTML = '';

    this._control = document.createElement('span');
    this._control.className = 'glg-checkbox-control';

    this._input = existingInput || document.createElement('input');
    this._input.type = 'checkbox';
    this._input.className = 'glg-checkbox-input';
    this._input.id = this._opts.id;
    if (this._opts.name) this._input.name = this._opts.name;
    this._input.value = this._opts.value;

    this._halo = document.createElement('span');
    this._halo.className = 'glg-checkbox-halo';
    this._halo.setAttribute('aria-hidden', 'true');

    this._box = document.createElement('span');
    this._box.className = 'glg-checkbox-box';
    this._box.setAttribute('aria-hidden', 'true');

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'glg-checkbox-svg');
    svg.setAttribute('viewBox', '0 0 18 18');
    svg.setAttribute('aria-hidden', 'true');

    const checkPath = document.createElementNS(svgNS, 'path');
    checkPath.setAttribute('class', 'glg-checkbox-check');
    checkPath.setAttribute('d', 'M3.5 9.2 L7.2 12.9 L14.5 5.1');

    const indetPath = document.createElementNS(svgNS, 'path');
    indetPath.setAttribute('class', 'glg-checkbox-indet');
    indetPath.setAttribute('d', 'M4 9 L14 9');

    svg.appendChild(checkPath);
    svg.appendChild(indetPath);
    this._box.appendChild(svg);

    this._control.appendChild(this._input);
    this._control.appendChild(this._halo);
    this._control.appendChild(this._box);
    this.el.appendChild(this._control);

    if (this._opts.label || this._opts.description) {
      const group = document.createElement('span');
      group.className = 'glg-checkbox-label-group';

      if (this._opts.label) {
        const labelId = `${this._opts.id}-label`;
        const lbl = document.createElement('span');
        lbl.className = 'glg-checkbox-label';
        lbl.id = labelId;
        lbl.textContent = this._opts.label;
        group.appendChild(lbl);
        this._input.setAttribute('aria-labelledby', labelId);
      }

      if (this._opts.description) {
        const descId = `${this._opts.id}-desc`;
        const desc = document.createElement('span');
        desc.className = 'glg-checkbox-desc';
        desc.id = descId;
        desc.textContent = this._opts.description;
        group.appendChild(desc);
        this._input.setAttribute('aria-describedby', descId);
      }

      this.el.appendChild(group);
    } else if (!this._input.getAttribute('aria-label')) {
      this._input.setAttribute('aria-label', 'Checkbox');
    }
  }

  _bindPhysics() {
    // Register the checkbox box as tinted glass when active so WebGL2 renders crisp primary refraction
    this._boxSurface = safeRegisterSurface(this._box, {
      variant: this._checked || this._indeterminate ? 'tinted' : 'clear',
      refract: 0.72,
      dispersion: 0.25,
      blur: 4.0,
      borderRadius: 5,
    });
    if (this._boxSurface?.destroy) {
      this._cleanups.push(() => this._boxSurface.destroy());
    }
    this._cleanups.push(safeGlassRipple(this._control));
    this._cleanups.push(
      safeFluidPhysics(this._box, {
        strength: 0.55,
        pull: false,
        morphRadius: false,
        ripple: false,
        surfaceHandle: this._boxSurface,
      })
    );
  }

  _triggerBloom() {
    this._boxSurface?.pulse?.();
    if (isReducedMotion()) return;
    delete this.el.dataset.bloom;
    // Force reflow to restart pop animation cleanly
    void this._box.offsetWidth;
    this.el.dataset.bloom = 'true';
    if (this._bloomTimer) clearTimeout(this._bloomTimer);
    this._bloomTimer = setTimeout(() => {
      delete this.el.dataset.bloom;
    }, 360);
  }

  _syncState() {
    this._input.checked = this._checked;
    this._input.indeterminate = this._indeterminate;
    this._input.disabled = this._disabled;

    const ariaChecked = this._indeterminate ? 'mixed' : String(this._checked);
    this._input.setAttribute('aria-checked', ariaChecked);
    this.el.dataset.checked = String(this._checked);
    this.el.dataset.indeterminate = String(this._indeterminate);
    this.el.dataset.disabled = String(this._disabled);
    this._boxSurface?.update?.({
      variant: this._checked || this._indeterminate ? 'tinted' : 'clear',
    });
  }

  _bindEvents() {
    const onNativeChange = (e) => {
      e.stopPropagation();
      if (this._disabled) return;
      this._indeterminate = false;
      this._checked = this._input.checked;
      this._syncState();
      this._triggerBloom();
      dispatchCustom(this.el, 'change', {
        checked: this._checked,
        indeterminate: this._indeterminate,
        value: this._opts.value,
      });
      this._opts.onChange?.(this._checked, this);
    };

    const onHostClick = (e) => {
      // If host is not a <label>, allow clicking text label to toggle the native checkbox
      if (this._disabled || this.el.tagName === 'LABEL') return;
      if (e.target === this._input) return;
      this._input.focus();
      this._input.click();
    };

    const onPointerDown = () => {
      if (!this._disabled) this.el.dataset.pressed = 'true';
    };
    const onPointerRelease = () => {
      delete this.el.dataset.pressed;
    };

    this._input.addEventListener('change', onNativeChange);
    this.el.addEventListener('click', onHostClick);
    this.el.addEventListener('pointerdown', onPointerDown);
    this.el.addEventListener('pointerup', onPointerRelease);
    this.el.addEventListener('pointercancel', onPointerRelease);
    this.el.addEventListener('pointerleave', onPointerRelease);

    this._cleanups.push(() => {
      this._input.removeEventListener('change', onNativeChange);
      this.el.removeEventListener('click', onHostClick);
      this.el.removeEventListener('pointerdown', onPointerDown);
      this.el.removeEventListener('pointerup', onPointerRelease);
      this.el.removeEventListener('pointercancel', onPointerRelease);
      this.el.removeEventListener('pointerleave', onPointerRelease);
    });
  }

  get checked() {
    return this._checked;
  }

  set checked(val) {
    this.setChecked(Boolean(val), { emit: false });
  }

  get indeterminate() {
    return this._indeterminate;
  }

  set indeterminate(val) {
    this.setIndeterminate(Boolean(val), { emit: false });
  }

  get disabled() {
    return this._disabled;
  }

  set disabled(val) {
    this.setDisabled(Boolean(val));
  }

  toggle() {
    return this.setChecked(this._indeterminate ? true : !this._checked, { emit: true });
  }

  setChecked(next, { emit = true } = {}) {
    const val = Boolean(next);
    const changed = val !== this._checked || this._indeterminate;
    this._checked = val;
    this._indeterminate = false;
    this._syncState();
    if (changed) this._triggerBloom();
    if (changed && emit) {
      dispatchCustom(this.el, 'change', {
        checked: this._checked,
        indeterminate: this._indeterminate,
        value: this._opts.value,
      });
      this._opts.onChange?.(this._checked, this);
    }
    return this;
  }

  setIndeterminate(indet, { emit = false } = {}) {
    const val = Boolean(indet);
    const changed = val !== this._indeterminate;
    this._indeterminate = val;
    this._syncState();
    if (changed) this._triggerBloom();
    if (changed && emit) {
      dispatchCustom(this.el, 'change', {
        checked: this._checked,
        indeterminate: this._indeterminate,
        value: this._opts.value,
      });
      this._opts.onChange?.(this._checked, this);
    }
    return this;
  }

  setDisabled(disabled) {
    this._disabled = Boolean(disabled);
    this._syncState();
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    if (this._bloomTimer) clearTimeout(this._bloomTimer);
    this._cleanups.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
    this._cleanups.length = 0;
    INSTANCE_MAP.delete(this.el);
  }
}

/* ==========================================================================
   3. GlassSlider (Verb: Slide)
   Continuous/stepped range slider with magnifying clear glass lens thumb
   ========================================================================== */

export class GlassSlider {
  static mount(el, opts = {}) {
    return new GlassSlider(resolveElement(el, 'GlassSlider'), opts);
  }

  static create(opts = {}) {
    const el = document.createElement('div');
    return new GlassSlider(el, opts);
  }

  constructor(el, opts = {}) {
    this.el = resolveElement(el, 'GlassSlider');
    this.element = this.el;
    registerInstance(this.el, this);

    this._cleanups = [];
    this._destroyed = false;

    const ds = this.el.dataset || {};
    const existingInput = this.el.querySelector('input[type="range"]');

    const min = parseNum(opts.min ?? ds.min ?? existingInput?.min, 0);
    const max = parseNum(opts.max ?? ds.max ?? existingInput?.max, 100);
    const step = Math.max(0.0001, parseNum(opts.step ?? ds.step ?? existingInput?.step, 1));
    const initialVal = parseNum(
      opts.value ?? ds.value ?? existingInput?.value,
      min + (max - min) * 0.5
    );

    this._opts = {
      min,
      max: max > min ? max : min + 100,
      step,
      largeStep: opts.largeStep ?? Math.max(step * 10, (max - min) * 0.1),
      disabled:
        opts.disabled !== undefined
          ? Boolean(opts.disabled)
          : existingInput
            ? existingInput.disabled
            : parseBool(ds.disabled, false),
      label: opts.label ?? ds.label ?? '',
      unit: opts.unit ?? ds.unit ?? '',
      name: opts.name ?? ds.name ?? existingInput?.name ?? '',
      showTicks:
        opts.showTicks !== undefined ? Boolean(opts.showTicks) : parseBool(ds.showTicks, false),
      showValue:
        opts.showValue !== undefined ? Boolean(opts.showValue) : parseBool(ds.showValue, true),
      formatValue:
        typeof opts.formatValue === 'function'
          ? opts.formatValue
          : (v) => (this._opts.unit ? `${v}${this._opts.unit}` : String(v)),
      id: opts.id ?? ds.id ?? safeUid('glg-slider'),
      onInput: typeof opts.onInput === 'function' ? opts.onInput : null,
      onChange: typeof opts.onChange === 'function' ? opts.onChange : null,
    };

    this._disabled = this._opts.disabled;
    this._value = this._normalizeValue(initialVal);
    this._dragging = false;
    this._lastClientX = 0;
    this._lastMoveTime = 0;

    this._buildDOM(existingInput);
    this._bindPhysics();
    this._bindEvents();
    this._syncState(true);
  }

  _normalizeValue(raw) {
    const stepped = roundToStep(raw, this._opts.min, this._opts.step);
    return clamp(stepped, this._opts.min, this._opts.max);
  }

  _valueToPercent(val) {
    const span = this._opts.max - this._opts.min;
    return span > 0 ? clamp((val - this._opts.min) / span, 0, 1) : 0;
  }

  _format(val) {
    return this._opts.formatValue(val);
  }

  _buildDOM(existingInput) {
    this.el.classList.add('glg-slider');
    this.el.dataset.glgComponent = 'slider';
    this.el.innerHTML = '';

    let labelId = '';
    if (this._opts.label || this._opts.showValue) {
      const header = document.createElement('div');
      header.className = 'glg-slider-header';

      if (this._opts.label) {
        labelId = `${this._opts.id}-label`;
        this._labelEl = document.createElement('span');
        this._labelEl.className = 'glg-slider-label';
        this._labelEl.id = labelId;
        this._labelEl.textContent = this._opts.label;
        header.appendChild(this._labelEl);
      }

      if (this._opts.showValue) {
        this._valueEl = document.createElement('span');
        this._valueEl.className = 'glg-slider-value glg-tabular';
        header.appendChild(this._valueEl);
      }

      this.el.appendChild(header);
    }

    this._control = document.createElement('div');
    this._control.className = 'glg-slider-control';

    this._track = document.createElement('div');
    this._track.className = 'glg-slider-track';

    this._fill = document.createElement('div');
    this._fill.className = 'glg-slider-fill';
    this._track.appendChild(this._fill);

    this._ticksWrap = document.createElement('div');
    this._ticksWrap.className = 'glg-slider-ticks';
    this._ticksWrap.setAttribute('aria-hidden', 'true');
    this._track.appendChild(this._ticksWrap);

    this._thumb = document.createElement('div');
    this._thumb.className = 'glg-slider-thumb';
    this._thumb.id = this._opts.id;
    this._thumb.setAttribute('role', 'slider');
    this._thumb.setAttribute('aria-orientation', 'horizontal');
    this._thumb.tabIndex = this._disabled ? -1 : 0;
    if (labelId) {
      this._thumb.setAttribute('aria-labelledby', labelId);
    } else {
      this._thumb.setAttribute('aria-label', this._opts.label || 'Range slider');
    }

    this._thumbCore = document.createElement('span');
    this._thumbCore.className = 'glg-slider-thumb-core';
    this._thumbCore.setAttribute('aria-hidden', 'true');

    this._bubble = document.createElement('span');
    this._bubble.className = 'glg-slider-bubble glg-tabular';
    this._bubble.setAttribute('aria-hidden', 'true');

    this._thumb.appendChild(this._thumbCore);
    this._thumb.appendChild(this._bubble);

    this._control.appendChild(this._track);
    this._control.appendChild(this._thumb);
    this.el.appendChild(this._control);

    if (this._opts.name || existingInput) {
      const inp = existingInput || document.createElement('input');
      inp.type = 'range';
      inp.className = 'glg-sr-only';
      inp.tabIndex = -1;
      inp.setAttribute('aria-hidden', 'true');
      if (this._opts.name) inp.name = this._opts.name;
      inp.min = String(this._opts.min);
      inp.max = String(this._opts.max);
      inp.step = String(this._opts.step);
      inp.value = String(this._value);
      this.el.appendChild(inp);
      this._nativeInput = inp;
    }

    this._renderTicks();
  }

  _renderTicks() {
    if (!this._ticksWrap) return;
    this._ticksWrap.innerHTML = '';
    this._tickEls = [];
    if (!this._opts.showTicks) return;

    const count = Math.floor((this._opts.max - this._opts.min) / this._opts.step);
    if (count < 1 || count > 24) return;

    for (let i = 0; i <= count; i++) {
      const pct = (i / count) * 100;
      const tick = document.createElement('span');
      tick.className = 'glg-slider-tick';
      tick.style.left = `${pct}%`;
      tick.dataset.pct = String(pct / 100);
      this._ticksWrap.appendChild(tick);
      this._tickEls.push(tick);
    }
  }

  _bindPhysics() {
    this._thumbSurface = safeRegisterSurface(this._thumb, {
      variant: 'lens',
      refract: 1.12,
      dispersion: 0.52,
      blur: 2.0,
      borderRadius: 9999,
    });
    if (this._thumbSurface?.destroy) {
      this._cleanups.push(() => this._thumbSurface.destroy());
    }
    this._cleanups.push(
      safeFluidPhysics(this._thumb, {
        strength: 0.45,
        pull: false,
        morphRadius: false,
        ripple: false,
        surfaceHandle: this._thumbSurface,
      })
    );

    const initialPct = this._valueToPercent(this._value);
    this._spring = createSpringRunner(
      initialPct,
      'spatialFast',
      (pct, vel) => this._applyPercentVisual(pct, vel),
      () => {
        this.el.style.setProperty('--glg-slider-tilt', '0deg');
        this.el.style.setProperty('--glg-thumb-sx', '1');
        this.el.style.setProperty('--glg-thumb-sy', '1');
        this._thumbSurface?.setStretch?.(0, 0);
      }
    );
    this._cleanups.push(() => this._spring.destroy());
  }

  _applyPercentVisual(pct, velocity = 0) {
    const clamped = clamp(pct, 0, 1);
    const percentStr = `${(clamped * 100).toFixed(3)}%`;
    this.el.style.setProperty('--glg-slider-percent', percentStr);

    if (!isReducedMotion()) {
      const speed = Math.abs(velocity);
      const sx = 1 + Math.min(0.18, speed * 0.025);
      const sy = 1 - Math.min(0.08, speed * 0.012);
      const tilt = clamp(velocity * -2.2, -10, 10);
      this.el.style.setProperty('--glg-thumb-sx', sx.toFixed(3));
      this.el.style.setProperty('--glg-thumb-sy', sy.toFixed(3));
      this.el.style.setProperty('--glg-slider-tilt', `${tilt.toFixed(2)}deg`);
      this._thumbSurface?.setStretch?.(sx - 1, sy - 1);
    }
    this._thumbSurface?.update?.();

    if (this._tickEls?.length) {
      for (const t of this._tickEls) {
        t.dataset.active = String(Number(t.dataset.pct) <= clamped + 0.0001);
      }
    }
  }

  _syncState(immediate = false) {
    const formatted = this._format(this._value);
    const pct = this._valueToPercent(this._value);

    this.el.dataset.disabled = String(this._disabled);
    this._thumb.tabIndex = this._disabled ? -1 : 0;
    this._thumb.setAttribute('aria-valuemin', String(this._opts.min));
    this._thumb.setAttribute('aria-valuemax', String(this._opts.max));
    this._thumb.setAttribute('aria-valuenow', String(this._value));
    this._thumb.setAttribute('aria-valuetext', formatted);
    this._thumb.setAttribute('aria-disabled', String(this._disabled));

    if (this._valueEl) this._valueEl.textContent = formatted;
    if (this._bubble) this._bubble.textContent = formatted;
    if (this._nativeInput) this._nativeInput.value = String(this._value);

    if (immediate) {
      this._spring.snap(pct);
    } else {
      this._spring.setTarget(pct);
    }
  }

  _clientXToValue(clientX) {
    const rect = this._track.getBoundingClientRect();
    if (!rect.width) return this._value;
    const pct = clamp((clientX - rect.left) / rect.width, 0, 1);
    return this._normalizeValue(this._opts.min + pct * (this._opts.max - this._opts.min));
  }

  _bindEvents() {
    let startValue = this._value;

    const onPointerDown = (e) => {
      if (this._disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      this._thumb.focus();
      this._dragging = true;
      startValue = this._value;
      this._lastClientX = e.clientX;
      this._lastMoveTime = performance.now();
      this.el.dataset.dragging = 'true';
      this._thumbSurface?.pulse?.(e.clientX, e.clientY);

      try {
        this._control.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      const nextVal = this._clientXToValue(e.clientX);
      const changed = nextVal !== this._value;
      this._value = nextVal;
      this._syncState(false);
      if (changed) {
        const detail = {
          value: this._value,
          percent: this._valueToPercent(this._value),
          formatted: this._format(this._value),
        };
        dispatchCustom(this.el, 'input', detail);
        this._opts.onInput?.(this._value, this);
      }
    };

    const onPointerMove = (e) => {
      if (!this._dragging || this._disabled) return;
      const now = performance.now();
      const dt = Math.max(1, now - this._lastMoveTime) / 1000;
      const rect = this._track.getBoundingClientRect();
      const vel = rect.width ? (e.clientX - this._lastClientX) / (rect.width * dt) : 0;
      this._lastClientX = e.clientX;
      this._lastMoveTime = now;

      const nextVal = this._clientXToValue(e.clientX);
      const changed = nextVal !== this._value;
      this._value = nextVal;
      const pct = this._valueToPercent(this._value);

      this._spring.snap(pct);
      this._applyPercentVisual(pct, clamp(vel, -6, 6));

      const formatted = this._format(this._value);
      this._thumb.setAttribute('aria-valuenow', String(this._value));
      this._thumb.setAttribute('aria-valuetext', formatted);
      if (this._valueEl) this._valueEl.textContent = formatted;
      if (this._bubble) this._bubble.textContent = formatted;
      if (this._nativeInput) this._nativeInput.value = String(this._value);

      if (changed) {
        const detail = { value: this._value, percent: pct, formatted };
        dispatchCustom(this.el, 'input', detail);
        this._opts.onInput?.(this._value, this);
      }
    };

    const finishDrag = (e) => {
      if (!this._dragging) return;
      this._dragging = false;
      delete this.el.dataset.dragging;
      this.el.style.setProperty('--glg-slider-tilt', '0deg');
      this.el.style.setProperty('--glg-thumb-sx', '1');
      this.el.style.setProperty('--glg-thumb-sy', '1');
      this._thumbSurface?.setStretch?.(0, 0);

      try {
        if (this._control.hasPointerCapture?.(e.pointerId)) {
          this._control.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }

      if (this._value !== startValue) {
        const detail = {
          value: this._value,
          percent: this._valueToPercent(this._value),
          formatted: this._format(this._value),
        };
        dispatchCustom(this.el, 'change', detail);
        this._opts.onChange?.(this._value, this);
      }
    };

    const onKeyDown = (e) => {
      if (this._disabled) return;
      let next = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        next = this._value + this._opts.step;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        next = this._value - this._opts.step;
      } else if (e.key === 'PageUp') {
        next = this._value + this._opts.largeStep;
      } else if (e.key === 'PageDown') {
        next = this._value - this._opts.largeStep;
      } else if (e.key === 'Home') {
        next = this._opts.min;
      } else if (e.key === 'End') {
        next = this._opts.max;
      }

      if (next !== null) {
        e.preventDefault();
        this.setValue(next, { emit: true });
      }
    };

    this._control.addEventListener('pointerdown', onPointerDown);
    this._control.addEventListener('pointermove', onPointerMove);
    this._control.addEventListener('pointerup', finishDrag);
    this._control.addEventListener('pointercancel', finishDrag);
    this._thumb.addEventListener('keydown', onKeyDown);

    this._cleanups.push(() => {
      this._control.removeEventListener('pointerdown', onPointerDown);
      this._control.removeEventListener('pointermove', onPointerMove);
      this._control.removeEventListener('pointerup', finishDrag);
      this._control.removeEventListener('pointercancel', finishDrag);
      this._thumb.removeEventListener('keydown', onKeyDown);
    });
  }

  get value() {
    return this._value;
  }

  set value(v) {
    this.setValue(v, { emit: false });
  }

  get disabled() {
    return this._disabled;
  }

  set disabled(val) {
    this.setDisabled(Boolean(val));
  }

  setValue(val, { emit = true, immediate = false } = {}) {
    const next = this._normalizeValue(Number(val));
    const changed = next !== this._value;
    this._value = next;
    this._syncState(immediate);

    if (changed && emit) {
      const detail = {
        value: this._value,
        percent: this._valueToPercent(this._value),
        formatted: this._format(this._value),
      };
      dispatchCustom(this.el, 'input', detail);
      dispatchCustom(this.el, 'change', detail);
      this._opts.onInput?.(this._value, this);
      this._opts.onChange?.(this._value, this);
    }
    return this;
  }

  setRange(min, max, step = this._opts.step) {
    this._opts.min = Number(min);
    this._opts.max = Number(max) > this._opts.min ? Number(max) : this._opts.min + 1;
    this._opts.step = Math.max(0.0001, Number(step));
    this._value = this._normalizeValue(this._value);
    if (this._nativeInput) {
      this._nativeInput.min = String(this._opts.min);
      this._nativeInput.max = String(this._opts.max);
      this._nativeInput.step = String(this._opts.step);
    }
    this._renderTicks();
    this._syncState(true);
    return this;
  }

  setDisabled(disabled) {
    this._disabled = Boolean(disabled);
    this._syncState(true);
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._cleanups.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
    this._cleanups.length = 0;
    INSTANCE_MAP.delete(this.el);
  }
}

/* ==========================================================================
   4. GlassCounter (Verb: Slide / Count)
   Stepped numeric stepper with < 6px cohesive glass buttons & hold acceleration
   ========================================================================== */

export class GlassCounter {
  static mount(el, opts = {}) {
    return new GlassCounter(resolveElement(el, 'GlassCounter'), opts);
  }

  static create(opts = {}) {
    const el = document.createElement('div');
    return new GlassCounter(el, opts);
  }

  constructor(el, opts = {}) {
    this.el = resolveElement(el, 'GlassCounter');
    this.element = this.el;
    registerInstance(this.el, this);

    this._cleanups = [];
    this._repeatTimer = null;
    this._bounceTimer = null;
    this._destroyed = false;

    const ds = this.el.dataset || {};
    const min = parseNum(opts.min ?? ds.min, 0);
    const max = parseNum(opts.max ?? ds.max, 99);
    const step = Math.max(0.0001, parseNum(opts.step ?? ds.step, 1));
    const initial = parseNum(opts.value ?? ds.value, min);

    this._opts = {
      min,
      max: max >= min ? max : min,
      step,
      disabled: opts.disabled !== undefined ? Boolean(opts.disabled) : parseBool(ds.disabled, false),
      label: opts.label ?? ds.label ?? '',
      unit: opts.unit ?? ds.unit ?? '',
      name: opts.name ?? ds.name ?? '',
      formatValue: typeof opts.formatValue === 'function' ? opts.formatValue : (v) => String(v),
      id: opts.id ?? ds.id ?? safeUid('glg-counter'),
      onChange: typeof opts.onChange === 'function' ? opts.onChange : null,
    };

    this._disabled = this._opts.disabled;
    this._value = clamp(roundToStep(initial, this._opts.min, this._opts.step), this._opts.min, this._opts.max);

    this._buildDOM();
    this._bindPhysics();
    this._bindEvents();
    this._syncState(0, true);
  }

  _buildDOM() {
    this.el.classList.add('glg-counter');
    this.el.dataset.glgComponent = 'counter';
    this.el.innerHTML = '';

    let labelId = '';
    if (this._opts.label) {
      labelId = `${this._opts.id}-label`;
      const lbl = document.createElement('span');
      lbl.className = 'glg-counter-label';
      lbl.id = labelId;
      lbl.textContent = this._opts.label;
      this.el.appendChild(lbl);
    }

    this._group = document.createElement('div');
    this._group.className = 'glg-counter-group';

    this._decBtn = document.createElement('button');
    this._decBtn.type = 'button';
    this._decBtn.className = 'glg-counter-btn glg-counter-dec';
    this._decBtn.setAttribute('data-glg-cohesion-item', '');
    this._decBtn.setAttribute('aria-label', `Decrease ${this._opts.label || 'value'}`);
    this._decBtn.appendChild(createIcon('remove'));

    this._readout = document.createElement('div');
    this._readout.className = 'glg-counter-readout glg-tabular';
    this._readout.id = this._opts.id;
    this._readout.setAttribute('role', 'spinbutton');
    this._readout.setAttribute('data-glg-cohesion-item', '');
    this._readout.tabIndex = this._disabled ? -1 : 0;
    if (labelId) {
      this._readout.setAttribute('aria-labelledby', labelId);
    } else {
      this._readout.setAttribute('aria-label', 'Counter value');
    }

    this._track = document.createElement('span');
    this._track.className = 'glg-counter-track';

    this._digitEl = document.createElement('span');
    this._digitEl.className = 'glg-counter-digit';
    this._digitEl.textContent = this._opts.formatValue(this._value);
    this._track.appendChild(this._digitEl);
    this._readout.appendChild(this._track);

    if (this._opts.unit) {
      const unitEl = document.createElement('span');
      unitEl.className = 'glg-counter-unit';
      unitEl.textContent = this._opts.unit;
      this._readout.appendChild(unitEl);
    }

    this._incBtn = document.createElement('button');
    this._incBtn.type = 'button';
    this._incBtn.className = 'glg-counter-btn glg-counter-inc';
    this._incBtn.setAttribute('data-glg-cohesion-item', '');
    this._incBtn.setAttribute('aria-label', `Increase ${this._opts.label || 'value'}`);
    this._incBtn.appendChild(createIcon('add'));

    this._group.appendChild(this._decBtn);
    this._group.appendChild(this._readout);
    this._group.appendChild(this._incBtn);
    this.el.appendChild(this._group);

    if (this._opts.name) {
      this._hiddenInput = document.createElement('input');
      this._hiddenInput.type = 'hidden';
      this._hiddenInput.name = this._opts.name;
      this._hiddenInput.value = String(this._value);
      this.el.appendChild(this._hiddenInput);
    }
  }

  _bindPhysics() {
    this._decSurface = safeRegisterSurface(this._decBtn, {
      variant: 'clear',
      refract: 0.82,
      dispersion: 0.32,
      blur: 8.0,
      borderRadius: 9999,
    });
    this._incSurface = safeRegisterSurface(this._incBtn, {
      variant: 'clear',
      refract: 0.82,
      dispersion: 0.32,
      blur: 8.0,
      borderRadius: 9999,
    });
    if (this._decSurface?.destroy) this._cleanups.push(() => this._decSurface.destroy());
    if (this._incSurface?.destroy) this._cleanups.push(() => this._incSurface.destroy());

    // < 6px liquid cohesion melting between buttons & central pill
    this._cleanups.push(
      safeCohesionGroup(this._group, { gapThreshold: 6, k: 22, maxDistance: 28 })
    );
    this._cleanups.push(
      safeFluidPhysics(this._decBtn, {
        strength: 0.72,
        ripple: true,
        surfaceHandle: this._decSurface,
      })
    );
    this._cleanups.push(
      safeFluidPhysics(this._incBtn, {
        strength: 0.72,
        ripple: true,
        surfaceHandle: this._incSurface,
      })
    );
  }

  _rollDigit(formatted, direction) {
    if (!this._track) return;
    if (!direction || isReducedMotion()) {
      this._track.innerHTML = '';
      this._digitEl = document.createElement('span');
      this._digitEl.className = 'glg-counter-digit';
      this._digitEl.textContent = formatted;
      this._track.appendChild(this._digitEl);
      return;
    }

    const oldEl = this._digitEl;
    const nextEl = document.createElement('span');
    nextEl.className = `glg-counter-digit ${
      direction > 0 ? 'glg-counter-digit--enter-up' : 'glg-counter-digit--enter-down'
    }`;
    nextEl.textContent = formatted;
    this._track.appendChild(nextEl);
    this._digitEl = nextEl;

    if (oldEl) {
      oldEl.classList.remove('glg-counter-digit--enter-up', 'glg-counter-digit--enter-down');
      oldEl.classList.add(
        direction > 0 ? 'glg-counter-digit--exit-up' : 'glg-counter-digit--exit-down'
      );
      const cleanupOld = () => oldEl.remove();
      oldEl.addEventListener('animationend', cleanupOld, { once: true });
      setTimeout(cleanupOld, 260);
    }
  }

  _triggerBoundaryBounce(edge) {
    if (edge === 'min') this._decSurface?.pulse?.();
    else this._incSurface?.pulse?.();

    if (isReducedMotion()) return;
    delete this.el.dataset.bounce;
    void this._group.offsetWidth;
    this.el.dataset.bounce = edge;
    if (this._bounceTimer) clearTimeout(this._bounceTimer);
    this._bounceTimer = setTimeout(() => {
      delete this.el.dataset.bounce;
    }, 340);
  }

  _syncState(direction = 0, immediate = false) {
    const formatted = this._opts.formatValue(this._value);
    const valuetext = this._opts.unit ? `${formatted} ${this._opts.unit}` : formatted;

    this.el.dataset.disabled = String(this._disabled);
    this._readout.tabIndex = this._disabled ? -1 : 0;
    this._readout.setAttribute('aria-valuemin', String(this._opts.min));
    this._readout.setAttribute('aria-valuemax', String(this._opts.max));
    this._readout.setAttribute('aria-valuenow', String(this._value));
    this._readout.setAttribute('aria-valuetext', valuetext);
    this._readout.setAttribute('aria-disabled', String(this._disabled));

    const atMin = this._disabled || this._value <= this._opts.min;
    const atMax = this._disabled || this._value >= this._opts.max;
    this._decBtn.setAttribute('aria-disabled', String(atMin));
    this._incBtn.setAttribute('aria-disabled', String(atMax));
    this._decBtn.disabled = this._disabled;
    this._incBtn.disabled = this._disabled;

    if (this._hiddenInput) this._hiddenInput.value = String(this._value);
    this._rollDigit(formatted, immediate ? 0 : direction);
  }

  _stopHold() {
    if (this._repeatTimer) {
      clearTimeout(this._repeatTimer);
      this._repeatTimer = null;
    }
  }

  _startHold(delta) {
    this._stopHold();
    const stepped = this._stepBy(delta);
    if (!stepped) return;

    let delay = 380;
    let count = 0;

    const repeat = () => {
      if (this._destroyed || this._disabled) {
        this._stopHold();
        return;
      }
      const ok = this._stepBy(delta);
      if (!ok) {
        this._stopHold();
        return;
      }
      count += 1;
      delay = count < 4 ? 155 : count < 10 ? 95 : 52;
      this._repeatTimer = setTimeout(repeat, delay);
    };

    this._repeatTimer = setTimeout(repeat, delay);
  }

  _stepBy(delta) {
    if (this._disabled) return false;
    const target = this._value + delta * this._opts.step;
    if (target < this._opts.min - 1e-9 && this._value <= this._opts.min) {
      this._triggerBoundaryBounce('min');
      return false;
    }
    if (target > this._opts.max + 1e-9 && this._value >= this._opts.max) {
      this._triggerBoundaryBounce('max');
      return false;
    }
    const prev = this._value;
    this.setValue(target, { emit: true });
    return this._value !== prev;
  }

  _bindEvents() {
    const bindHoldBtn = (btn, delta) => {
      let handledByPointer = false;

      const onDown = (e) => {
        if (this._disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
        handledByPointer = true;
        this._startHold(delta);
      };
      const onUp = () => {
        this._stopHold();
      };
      const onClick = () => {
        // Keyboard Enter/Space fires click without pointerdown
        if (handledByPointer) {
          handledByPointer = false;
          return;
        }
        this._stepBy(delta);
      };

      btn.addEventListener('pointerdown', onDown);
      btn.addEventListener('pointerup', onUp);
      btn.addEventListener('pointercancel', onUp);
      btn.addEventListener('pointerleave', onUp);
      btn.addEventListener('blur', onUp);
      btn.addEventListener('click', onClick);

      this._cleanups.push(() => {
        btn.removeEventListener('pointerdown', onDown);
        btn.removeEventListener('pointerup', onUp);
        btn.removeEventListener('pointercancel', onUp);
        btn.removeEventListener('pointerleave', onUp);
        btn.removeEventListener('blur', onUp);
        btn.removeEventListener('click', onClick);
      });
    };

    bindHoldBtn(this._decBtn, -1);
    bindHoldBtn(this._incBtn, 1);

    const onSpinKeyDown = (e) => {
      if (this._disabled) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
        e.preventDefault();
        this._stepBy(1);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
        e.preventDefault();
        this._stepBy(-1);
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        this._stepBy(10);
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        this._stepBy(-10);
      } else if (e.key === 'Home') {
        e.preventDefault();
        this.setValue(this._opts.min, { emit: true });
      } else if (e.key === 'End') {
        e.preventDefault();
        this.setValue(this._opts.max, { emit: true });
      }
    };

    this._readout.addEventListener('keydown', onSpinKeyDown);
    this._cleanups.push(() => this._readout.removeEventListener('keydown', onSpinKeyDown));
  }

  get value() {
    return this._value;
  }

  set value(v) {
    this.setValue(v, { emit: false });
  }

  get disabled() {
    return this._disabled;
  }

  set disabled(val) {
    this.setDisabled(Boolean(val));
  }

  increment(steps = 1) {
    this._stepBy(steps);
    return this;
  }

  decrement(steps = 1) {
    this._stepBy(-steps);
    return this;
  }

  setValue(val, { emit = true } = {}) {
    const next = clamp(
      roundToStep(Number(val), this._opts.min, this._opts.step),
      this._opts.min,
      this._opts.max
    );
    const delta = next - this._value;
    if (delta === 0) return this;

    this._value = next;
    this._syncState(delta > 0 ? 1 : -1, false);
    if (delta > 0) this._incSurface?.pulse?.();
    else this._decSurface?.pulse?.();

    if (emit) {
      dispatchCustom(this.el, 'change', { value: this._value, delta });
      this._opts.onChange?.(this._value, this);
    }
    return this;
  }

  setDisabled(disabled) {
    this._disabled = Boolean(disabled);
    this._stopHold();
    this._syncState(0, true);
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._stopHold();
    if (this._bounceTimer) clearTimeout(this._bounceTimer);
    this._cleanups.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
    this._cleanups.length = 0;
    INSTANCE_MAP.delete(this.el);
  }
}

/* ==========================================================================
   5. GlassInput (Verb: Type)
   M3 Outlined/Filled Text Field (48px-56px) + droplet clear + invalid shake
   ========================================================================== */

export class GlassInput {
  static mount(el, opts = {}) {
    return new GlassInput(resolveElement(el, 'GlassInput'), opts);
  }

  static create(opts = {}) {
    const el = document.createElement('div');
    return new GlassInput(el, opts);
  }

  constructor(el, opts = {}) {
    this.el = resolveElement(el, 'GlassInput');
    this.element = this.el;
    registerInstance(this.el, this);

    this._cleanups = [];
    this._unlinkClear = () => {};
    this._destroyed = false;

    const ds = this.el.dataset || {};
    const existingInput = this.el.querySelector('input');

    this._opts = {
      variant: (opts.variant ?? ds.variant ?? 'outlined') === 'filled' ? 'filled' : 'outlined',
      size: (opts.size ?? ds.size ?? 'lg') === 'md' ? 'md' : 'lg',
      type: opts.type ?? ds.type ?? existingInput?.type ?? 'text',
      label: opts.label ?? ds.label ?? '',
      placeholder: opts.placeholder ?? ds.placeholder ?? existingInput?.placeholder ?? '',
      value: opts.value ?? ds.value ?? existingInput?.value ?? '',
      helper: opts.helper ?? ds.helper ?? '',
      error: opts.error ?? ds.error ?? '',
      name: opts.name ?? ds.name ?? existingInput?.name ?? '',
      autocomplete: opts.autocomplete ?? ds.autocomplete ?? existingInput?.autocomplete ?? '',
      leadingIcon: opts.leadingIcon ?? ds.leadingIcon ?? '',
      trailingIcon: opts.trailingIcon ?? ds.trailingIcon ?? '',
      clearable: opts.clearable !== undefined ? Boolean(opts.clearable) : parseBool(ds.clearable, true),
      disabled:
        opts.disabled !== undefined
          ? Boolean(opts.disabled)
          : existingInput
            ? existingInput.disabled
            : parseBool(ds.disabled, false),
      readOnly:
        opts.readOnly !== undefined
          ? Boolean(opts.readOnly)
          : existingInput
            ? existingInput.readOnly
            : parseBool(ds.readonly, false),
      required:
        opts.required !== undefined
          ? Boolean(opts.required)
          : existingInput
            ? existingInput.required
            : parseBool(ds.required, false),
      maxLength: parseNum(opts.maxLength ?? ds.maxlength ?? existingInput?.getAttribute('maxlength'), null),
      id: opts.id ?? ds.id ?? existingInput?.id ?? safeUid('glg-input'),
      onInput: typeof opts.onInput === 'function' ? opts.onInput : null,
      onChange: typeof opts.onChange === 'function' ? opts.onChange : null,
      onClear: typeof opts.onClear === 'function' ? opts.onClear : null,
    };

    this._disabled = this._opts.disabled;
    this._error = this._opts.error || '';
    this._clearVisible = false;

    this._buildDOM(existingInput);
    this._bindPhysics();
    this._bindEvents();
    this._syncState(false);
  }

  _buildDOM(existingInput) {
    this.el.classList.add(
      'glg-input-field',
      `glg-input-field--${this._opts.variant}`,
      `glg-input-field--${this._opts.size}`
    );
    this.el.dataset.glgComponent = 'input';
    if (!this._opts.label) this.el.dataset.noLabel = 'true';

    this.el.innerHTML = '';

    this._shell = document.createElement('div');
    this._shell.className = 'glg-input-shell';

    if (this._opts.leadingIcon) {
      const lead = document.createElement('span');
      lead.className = 'glg-input-leading';
      lead.appendChild(createIcon(this._opts.leadingIcon));
      this._shell.appendChild(lead);
    }

    const wrap = document.createElement('div');
    wrap.className = 'glg-input-control-wrap';

    this._input = existingInput || document.createElement('input');
    this._input.type = this._opts.type;
    this._input.className = 'glg-input-el';
    this._input.id = this._opts.id;
    if (this._opts.name) this._input.name = this._opts.name;
    if (this._opts.placeholder) this._input.placeholder = this._opts.placeholder;
    if (this._opts.autocomplete) this._input.autocomplete = this._opts.autocomplete;
    this._input.value = String(this._opts.value ?? '');
    this._input.disabled = this._disabled;
    this._input.readOnly = this._opts.readOnly;
    this._input.required = this._opts.required;
    if (this._opts.maxLength && this._opts.maxLength > 0) {
      this._input.maxLength = this._opts.maxLength;
    }

    wrap.appendChild(this._input);

    if (this._opts.label) {
      this._labelEl = document.createElement('label');
      this._labelEl.className = 'glg-input-label';
      this._labelEl.htmlFor = this._opts.id;
      this._labelEl.textContent = this._opts.label;
      wrap.appendChild(this._labelEl);
    }

    this._shell.appendChild(wrap);

    if (this._opts.clearable) {
      // Dedicated tiny trailing anchor so SDF droplet budding never alters the tonal shell border
      this._budAnchor = document.createElement('span');
      this._budAnchor.className = 'glg-input-bud-anchor';
      this._budAnchor.setAttribute('aria-hidden', 'true');
      this._shell.appendChild(this._budAnchor);

      this._clearBtn = document.createElement('button');
      this._clearBtn.type = 'button';
      this._clearBtn.className = 'glg-input-clear';
      this._clearBtn.setAttribute('aria-label', `Clear ${this._opts.label || 'input'}`);
      this._clearBtn.tabIndex = -1;
      this._clearBtn.dataset.visible = 'false';
      this._clearBtn.appendChild(createIcon('close'));
      this._shell.appendChild(this._clearBtn);
    }

    if (this._opts.trailingIcon) {
      this._trailingEl = document.createElement('span');
      this._trailingEl.className = 'glg-input-trailing';
      this._trailingEl.appendChild(createIcon(this._opts.trailingIcon));
      this._shell.appendChild(this._trailingEl);
    }

    const indicator = document.createElement('span');
    indicator.className = 'glg-input-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    this._shell.appendChild(indicator);

    this.el.appendChild(this._shell);

    this._supportRow = document.createElement('div');
    this._supportRow.className = 'glg-input-support';

    this._helperId = `${this._opts.id}-support`;
    this._helperEl = document.createElement('span');
    this._helperEl.className = 'glg-input-helper';
    this._helperEl.id = this._helperId;
    this._supportRow.appendChild(this._helperEl);

    if (this._opts.maxLength && this._opts.maxLength > 0) {
      this._countEl = document.createElement('span');
      this._countEl.className = 'glg-input-count glg-tabular';
      this._countEl.setAttribute('aria-live', 'off');
      this._supportRow.appendChild(this._countEl);
    }

    this.el.appendChild(this._supportRow);
  }

  _bindPhysics() {
    if (this._clearBtn) {
      this._clearSurface = safeRegisterSurface(this._clearBtn, {
        variant: 'clear',
        refract: 0.88,
        dispersion: 0.35,
        blur: 6.0,
        borderRadius: 9999,
      });
      if (this._clearSurface?.destroy) {
        this._cleanups.push(() => this._clearSurface.destroy());
      }
      this._cleanups.push(
        safeFluidPhysics(this._clearBtn, {
          strength: 0.65,
          ripple: true,
          surfaceHandle: this._clearSurface,
        })
      );
    }
    this._cleanups.push(() => {
      this._unlinkClear();
      this._unlinkClear = () => {};
    });
  }

  _syncClearDroplet() {
    if (!this._clearBtn) return;
    const shouldShow =
      this._opts.clearable &&
      !this._disabled &&
      !this._opts.readOnly &&
      this._input.value.length > 0;

    if (shouldShow === this._clearVisible) return;
    this._clearVisible = shouldShow;

    this._clearBtn.dataset.visible = String(shouldShow);
    this._clearBtn.tabIndex = shouldShow ? 0 : -1;
    this._clearBtn.setAttribute('aria-hidden', String(!shouldShow));

    if (shouldShow) {
      this._unlinkClear();
      this._unlinkClear = safeLinkPair(this._budAnchor || this._shell, this._clearBtn, {
        k: 18,
        strength: 0.85,
        maxDistance: 44,
      });
      this._clearSurface?.pulse?.();
    } else {
      this._unlinkClear();
      this._unlinkClear = () => {};
    }
  }

  _syncSupportText() {
    const hasError = Boolean(this._error);
    const text = hasError ? this._error : this._opts.helper;

    this._helperEl.innerHTML = '';
    if (hasError) {
      this._helperEl.setAttribute('role', 'alert');
      this._helperEl.appendChild(createIcon('error', 'glg-input-error-icon'));
      const msgSpan = document.createElement('span');
      msgSpan.textContent = text;
      this._helperEl.appendChild(msgSpan);
    } else {
      this._helperEl.removeAttribute('role');
      this._helperEl.textContent = text;
    }

    if (text) {
      this._input.setAttribute('aria-describedby', this._helperId);
    } else {
      this._input.removeAttribute('aria-describedby');
    }

    if (hasError) {
      this.el.dataset.invalid = 'true';
      this._input.setAttribute('aria-invalid', 'true');
    } else {
      delete this.el.dataset.invalid;
      this._input.removeAttribute('aria-invalid');
    }

    if (this._countEl && this._opts.maxLength) {
      this._countEl.textContent = `${this._input.value.length} / ${this._opts.maxLength}`;
    }
  }

  _syncState(updateSupport = true) {
    const val = this._input.value;
    this.el.dataset.populated = String(val.length > 0);
    this.el.dataset.disabled = String(this._disabled);
    this._shell.dataset.disabled = String(this._disabled);
    this._input.disabled = this._disabled;

    this._syncClearDroplet();
    if (updateSupport || this._error || this._opts.helper || this._countEl) {
      this._syncSupportText();
    }
  }

  _bindEvents() {
    const onFocus = () => {
      this.el.dataset.focused = 'true';
    };
    const onBlur = () => {
      delete this.el.dataset.focused;
    };
    const onInput = () => {
      this._syncState(false);
      if (this._countEl && this._opts.maxLength) {
        this._countEl.textContent = `${this._input.value.length} / ${this._opts.maxLength}`;
      }
      dispatchCustom(this.el, 'input', { value: this._input.value });
      this._opts.onInput?.(this._input.value, this);
    };
    const onChange = () => {
      dispatchCustom(this.el, 'change', { value: this._input.value });
      this._opts.onChange?.(this._input.value, this);
    };

    this._input.addEventListener('focus', onFocus);
    this._input.addEventListener('blur', onBlur);
    this._input.addEventListener('input', onInput);
    this._input.addEventListener('change', onChange);

    this._cleanups.push(() => {
      this._input.removeEventListener('focus', onFocus);
      this._input.removeEventListener('blur', onBlur);
      this._input.removeEventListener('input', onInput);
      this._input.removeEventListener('change', onChange);
    });

    if (this._clearBtn) {
      const onClearClick = (e) => {
        e.preventDefault();
        this.clear({ focus: true });
      };
      this._clearBtn.addEventListener('click', onClearClick);
      this._cleanups.push(() => this._clearBtn.removeEventListener('click', onClearClick));
    }
  }

  get value() {
    return this._input.value;
  }

  set value(v) {
    this.setValue(v, { emit: false });
  }

  get error() {
    return this._error;
  }

  get disabled() {
    return this._disabled;
  }

  set disabled(val) {
    this.setDisabled(Boolean(val));
  }

  setValue(v, { emit = true } = {}) {
    const next = v === null || v === undefined ? '' : String(v);
    this._input.value = next;
    this._syncState(true);
    if (emit) {
      dispatchCustom(this.el, 'input', { value: next });
      dispatchCustom(this.el, 'change', { value: next });
      this._opts.onInput?.(next, this);
      this._opts.onChange?.(next, this);
    }
    return this;
  }

  clear({ focus = false } = {}) {
    if (this._disabled || this._opts.readOnly) return this;
    this._input.value = '';
    this._syncState(true);
    dispatchCustom(this.el, 'clear', { value: '' });
    dispatchCustom(this.el, 'input', { value: '' });
    dispatchCustom(this.el, 'change', { value: '' });
    this._opts.onClear?.(this);
    this._opts.onInput?.('', this);
    this._opts.onChange?.('', this);
    safeAnnounce(`${this._opts.label || 'Input'} cleared`, 'polite');
    if (focus) this._input.focus();
    return this;
  }

  setError(msg) {
    this._error = msg ? String(msg) : '';
    this._syncSupportText();
    if (this._error) {
      safeTriggerShake(this._shell, { amplitude: 8, duration: 420 });
      safeAnnounce(this._error, 'assertive');
    }
    return this;
  }

  clearError() {
    return this.setError('');
  }

  focus() {
    this._input.focus();
    return this;
  }

  setDisabled(disabled) {
    this._disabled = Boolean(disabled);
    this._syncState(false);
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._cleanups.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
    this._cleanups.length = 0;
    INSTANCE_MAP.delete(this.el);
  }
}

/* ==========================================================================
   6. GlassSearch (Verb: Search)
   56px elevated frosted glass search pill with budding layer droplets
   ========================================================================== */

export class GlassSearch {
  static mount(el, opts = {}) {
    return new GlassSearch(resolveElement(el, 'GlassSearch'), opts);
  }

  static create(opts = {}) {
    const el = document.createElement('div');
    return new GlassSearch(el, opts);
  }

  constructor(el, opts = {}) {
    this.el = resolveElement(el, 'GlassSearch');
    this.element = this.el;
    registerInstance(this.el, this);

    this._cleanups = [];
    this._unlinkLayer = () => {};
    this._unlinkClear = () => {};
    this._cleanupScopeRoving = () => {};
    this._closeUnlinkTimer = null;
    this._searchReqId = 0;
    this._destroyed = false;

    const ds = this.el.dataset || {};
    const existingInput = this.el.querySelector('input');

    const defaultItems = parseJsonAttr(ds.items, []) || [];
    const defaultScopes = parseJsonAttr(ds.scopes, []) || [];

    this._opts = {
      placeholder:
        opts.placeholder ?? ds.placeholder ?? existingInput?.placeholder ?? 'Search workspace…',
      label: opts.label ?? ds.label ?? existingInput?.getAttribute('aria-label') ?? 'Search',
      value: opts.value ?? ds.value ?? existingInput?.value ?? '',
      items: Array.isArray(opts.items) ? opts.items : defaultItems,
      scopes: Array.isArray(opts.scopes) ? opts.scopes : defaultScopes,
      activeScope: opts.activeScope ?? ds.scope ?? (opts.scopes?.[0]?.id ?? defaultScopes?.[0]?.id ?? 'all'),
      emptyText: opts.emptyText ?? ds.emptyText ?? 'No matching results',
      openOnFocus:
        opts.openOnFocus !== undefined ? Boolean(opts.openOnFocus) : parseBool(ds.openOnFocus, true),
      maxResults: parseNum(opts.maxResults ?? ds.maxResults, 8),
      id: opts.id ?? ds.id ?? safeUid('glg-search'),
      onSearch: typeof opts.onSearch === 'function' ? opts.onSearch : null,
      onSelect: typeof opts.onSelect === 'function' ? opts.onSelect : null,
      onScopeChange: typeof opts.onScopeChange === 'function' ? opts.onScopeChange : null,
    };

    this._open = false;
    this._query = String(this._opts.value ?? '');
    this._activeScope = this._opts.activeScope;
    this._visibleItems = [];
    this._activeIndex = -1;
    this._clearVisible = false;

    this._buildDOM(existingInput);
    this._bindPhysics();
    this._bindEvents();
    this._renderScopes();
    this._refreshResults();
    this._syncClear();
  }

  _buildDOM(existingInput) {
    this.el.classList.add('glg-search-root');
    this.el.dataset.glgComponent = 'search';
    this.el.dataset.open = 'false';

    this._listboxId = `${this._opts.id}-listbox`;

    this.el.innerHTML = '';

    this._pill = document.createElement('div');
    this._pill.className = 'glg-search-pill';
    this._pill.setAttribute('role', 'search');

    this._pill.appendChild(createIcon('search', 'glg-search-icon'));

    this._input = existingInput || document.createElement('input');
    this._input.type = 'search';
    this._input.className = 'glg-search-input';
    this._input.id = this._opts.id;
    this._input.placeholder = this._opts.placeholder;
    this._input.value = this._query;
    this._input.setAttribute('aria-label', this._opts.label);
    this._input.setAttribute('role', 'combobox');
    this._input.setAttribute('aria-autocomplete', 'list');
    this._input.setAttribute('aria-expanded', 'false');
    this._input.setAttribute('aria-controls', this._listboxId);
    this._input.setAttribute('autocomplete', 'off');
    this._pill.appendChild(this._input);

    this._clearBtn = document.createElement('button');
    this._clearBtn.type = 'button';
    this._clearBtn.className = 'glg-search-clear';
    this._clearBtn.setAttribute('aria-label', 'Clear search');
    this._clearBtn.tabIndex = -1;
    this._clearBtn.dataset.visible = 'false';
    this._clearBtn.appendChild(createIcon('close'));
    this._pill.appendChild(this._clearBtn);

    this.el.appendChild(this._pill);

    // Budding droplet layer (scope chips + quick-result listbox)
    this._layer = document.createElement('div');
    this._layer.className = 'glg-search-layer';
    this._layer.setAttribute('aria-hidden', 'true');

    this._scopesEl = document.createElement('div');
    this._scopesEl.className = 'glg-search-scopes';
    this._scopesEl.setAttribute('role', 'group');
    this._scopesEl.setAttribute('aria-label', 'Search filters');
    this._layer.appendChild(this._scopesEl);

    this._resultsEl = document.createElement('ul');
    this._resultsEl.className = 'glg-search-results';
    this._resultsEl.id = this._listboxId;
    this._resultsEl.setAttribute('role', 'listbox');
    this._resultsEl.setAttribute('aria-label', 'Search results');
    this._layer.appendChild(this._resultsEl);

    this.el.appendChild(this._layer);
  }

  _bindPhysics() {
    this._pillSurface = safeRegisterSurface(this._pill, {
      variant: 'bar',
      refract: 0.62,
      dispersion: 0.32,
      blur: 12.0,
      borderRadius: 9999,
    });
    this._layerSurface = safeRegisterSurface(this._layer, {
      variant: 'overlay',
      refract: 0.55,
      dispersion: 0.26,
      blur: 14.0,
      borderRadius: 24,
    });

    if (this._pillSurface?.destroy) this._cleanups.push(() => this._pillSurface.destroy());
    if (this._layerSurface?.destroy) this._cleanups.push(() => this._layerSurface.destroy());

    this._cleanups.push(
      safeFluidPhysics(this._pill, {
        strength: 0.25,
        press: false,
        morphRadius: false,
        ripple: false,
        surfaceHandle: this._pillSurface,
      })
    );
    this._cleanups.push(safeGlassRipple(this._clearBtn));
    this._cleanups.push(
      safeDismissable(
        this.el,
        () => {
          if (this._open) this.close();
        },
        { escape: false, outsideClick: true }
      )
    );
    this._cleanups.push(() => {
      this._unlinkLayer();
      this._unlinkClear();
      this._cleanupScopeRoving();
    });
  }

  _renderScopes() {
    this._cleanupScopeRoving();
    this._scopesEl.innerHTML = '';

    if (!this._opts.scopes || this._opts.scopes.length === 0) {
      this._scopesEl.style.display = 'none';
      return;
    }

    this._scopesEl.style.display = '';
    for (const scope of this._opts.scopes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'glg-search-scope-chip';
      btn.dataset.scopeId = scope.id;
      btn.setAttribute('aria-pressed', String(scope.id === this._activeScope));

      if (scope.icon) btn.appendChild(createIcon(scope.icon));
      const txt = document.createElement('span');
      txt.textContent = scope.label;
      btn.appendChild(txt);

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        this.setScope(scope.id);
        this._input.focus();
      });

      this._scopesEl.appendChild(btn);
    }

    this._cleanupScopeRoving = safeRovingTabindex(
      this._scopesEl,
      '.glg-search-scope-chip',
      { orientation: 'horizontal' }
    );
  }

  _highlightText(container, text, query) {
    const str = String(text ?? '');
    const q = query.trim();
    if (!q) {
      container.textContent = str;
      return;
    }
    const idx = str.toLowerCase().indexOf(q.toLowerCase());
    if (idx === -1) {
      container.textContent = str;
      return;
    }
    if (idx > 0) container.appendChild(document.createTextNode(str.slice(0, idx)));
    const mark = document.createElement('mark');
    mark.className = 'glg-search-mark';
    mark.textContent = str.slice(idx, idx + q.length);
    container.appendChild(mark);
    if (idx + q.length < str.length) {
      container.appendChild(document.createTextNode(str.slice(idx + q.length)));
    }
  }

  async _refreshResults() {
    const reqId = ++this._searchReqId;
    const q = this._query.trim();
    let list = [];

    if (this._opts.onSearch) {
      try {
        const res = await this._opts.onSearch(q, this._activeScope);
        if (reqId !== this._searchReqId || this._destroyed) return;
        list = Array.isArray(res) ? res : [];
      } catch {
        list = [];
      }
    } else {
      const qLower = q.toLowerCase();
      list = (this._opts.items || []).filter((item) => {
        const matchesScope =
          !this._activeScope ||
          this._activeScope === 'all' ||
          !item.scope ||
          item.scope === this._activeScope;
        if (!matchesScope) return false;
        if (!qLower) return true;
        const hay = `${item.label ?? ''} ${item.subtitle ?? ''} ${item.category ?? ''}`.toLowerCase();
        return hay.includes(qLower);
      });
    }

    this._visibleItems = list.slice(0, this._opts.maxResults);
    this._activeIndex = -1;
    this._renderResultsList();
  }

  _renderResultsList() {
    this._resultsEl.innerHTML = '';
    this._input.removeAttribute('aria-activedescendant');

    if (this._visibleItems.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'glg-search-empty';
      empty.setAttribute('role', 'presentation');
      empty.textContent = this._opts.emptyText;
      this._resultsEl.appendChild(empty);
      return;
    }

    this._visibleItems.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = 'glg-search-option';
      li.id = `${this._opts.id}-opt-${index}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      li.dataset.index = String(index);

      if (item.icon) {
        const iconWrap = document.createElement('span');
        iconWrap.className = 'glg-search-option-icon';
        iconWrap.appendChild(createIcon(item.icon));
        li.appendChild(iconWrap);
      }

      const textWrap = document.createElement('span');
      textWrap.className = 'glg-search-option-text';

      const title = document.createElement('span');
      title.className = 'glg-search-option-title';
      this._highlightText(title, item.label ?? item.title ?? '', this._query);
      textWrap.appendChild(title);

      if (item.subtitle) {
        const sub = document.createElement('span');
        sub.className = 'glg-search-option-sub';
        sub.textContent = item.subtitle;
        textWrap.appendChild(sub);
      }
      li.appendChild(textWrap);

      if (item.badge || item.category) {
        const badge = document.createElement('span');
        badge.className = 'glg-search-option-badge';
        badge.textContent = item.badge || item.category;
        li.appendChild(badge);
      }

      li.addEventListener('pointerenter', () => this._setActiveIndex(index, false));
      li.addEventListener('pointerdown', (e) => {
        // Keep focus on input while selecting option
        e.preventDefault();
        this._selectItem(index);
      });

      this._resultsEl.appendChild(li);
    });
  }

  _setActiveIndex(nextIdx, scroll = true) {
    const options = this._resultsEl.querySelectorAll('.glg-search-option');
    if (!options.length) {
      this._activeIndex = -1;
      this._input.removeAttribute('aria-activedescendant');
      return;
    }
    const count = options.length;
    const normalized = ((nextIdx % count) + count) % count;
    this._activeIndex = normalized;

    options.forEach((opt, i) => {
      opt.setAttribute('aria-selected', String(i === normalized));
    });

    const activeEl = options[normalized];
    this._input.setAttribute('aria-activedescendant', activeEl.id);
    if (scroll && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }

  _selectItem(index) {
    const item = this._visibleItems[index];
    if (!item) return;

    this._query = item.label ?? item.title ?? this._query;
    this._input.value = this._query;
    this._syncClear();
    this.close();

    dispatchCustom(this.el, 'select', { item, query: this._query, scope: this._activeScope });
    this._opts.onSelect?.(item, this);
    safeAnnounce(`Selected ${this._query}`, 'polite');
  }

  _syncClear() {
    const visible = this._query.length > 0;
    if (visible === this._clearVisible) return;
    this._clearVisible = visible;
    this._clearBtn.dataset.visible = String(visible);
    this._clearBtn.tabIndex = visible ? 0 : -1;
    this._clearBtn.setAttribute('aria-hidden', String(!visible));
    if (visible) this._pillSurface?.pulse?.();
  }

  _bindEvents() {
    const onFocus = () => {
      if (this._opts.openOnFocus && (this._opts.items.length || this._opts.scopes.length || this._opts.onSearch)) {
        this.open();
      }
    };

    const onInput = () => {
      this._query = this._input.value;
      this._syncClear();
      if (!this._open && (this._opts.items.length || this._opts.scopes.length || this._opts.onSearch)) {
        this.open();
      }
      this._refreshResults();
      dispatchCustom(this.el, 'input', { query: this._query, scope: this._activeScope });
    };

    const onKeyDown = (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!this._open) this.open();
        this._setActiveIndex(this._activeIndex + 1, true);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!this._open) this.open();
        this._setActiveIndex(
          this._activeIndex <= 0 ? this._visibleItems.length - 1 : this._activeIndex - 1,
          true
        );
      } else if (e.key === 'Enter') {
        if (this._open && this._activeIndex >= 0 && this._visibleItems[this._activeIndex]) {
          e.preventDefault();
          this._selectItem(this._activeIndex);
        } else {
          dispatchCustom(this.el, 'search', { query: this._query, scope: this._activeScope });
        }
      } else if (e.key === 'Escape') {
        if (this._open) {
          e.preventDefault();
          this.close();
        } else if (this._query) {
          e.preventDefault();
          this.clear({ focus: true });
        }
      }
    };

    const onClearClick = (e) => {
      e.preventDefault();
      this.clear({ focus: true });
    };

    this._input.addEventListener('focus', onFocus);
    this._input.addEventListener('input', onInput);
    this._input.addEventListener('keydown', onKeyDown);
    this._clearBtn.addEventListener('click', onClearClick);

    this._cleanups.push(() => {
      this._input.removeEventListener('focus', onFocus);
      this._input.removeEventListener('input', onInput);
      this._input.removeEventListener('keydown', onKeyDown);
      this._clearBtn.removeEventListener('click', onClearClick);
    });
  }

  get query() {
    return this._query;
  }

  set query(val) {
    this._query = String(val ?? '');
    this._input.value = this._query;
    this._syncClear();
    this._refreshResults();
  }

  get isOpen() {
    return this._open;
  }

  open() {
    if (this._open) return this;
    this._open = true;
    if (this._closeUnlinkTimer) {
      clearTimeout(this._closeUnlinkTimer);
      this._closeUnlinkTimer = null;
    }

    this.el.dataset.open = 'true';
    this._input.setAttribute('aria-expanded', 'true');
    this._layer.setAttribute('aria-hidden', 'false');

    // Bud the quick-result layer organically from the search pill via SDF pair link
    this._unlinkLayer();
    this._unlinkLayer = safeLinkPair(this._pill, this._layer, {
      k: 24,
      strength: 0.9,
      maxDistance: 64,
    });
    this._pillSurface?.pulse?.();
    this._layerSurface?.update?.();

    this._refreshResults();
    dispatchCustom(this.el, 'open', { query: this._query, scope: this._activeScope });
    return this;
  }

  close() {
    if (!this._open) return this;
    this._open = false;
    this._activeIndex = -1;
    this.el.dataset.open = 'false';
    this._input.setAttribute('aria-expanded', 'false');
    this._input.removeAttribute('aria-activedescendant');
    this._layer.setAttribute('aria-hidden', 'true');

    // Keep liquid neck briefly during retract animation before unlinking
    if (this._closeUnlinkTimer) clearTimeout(this._closeUnlinkTimer);
    this._closeUnlinkTimer = setTimeout(() => {
      this._unlinkLayer();
      this._unlinkLayer = () => {};
    }, isReducedMotion() ? 0 : 320);

    dispatchCustom(this.el, 'close', { query: this._query, scope: this._activeScope });
    return this;
  }

  setItems(items) {
    this._opts.items = Array.isArray(items) ? items : [];
    this._refreshResults();
    return this;
  }

  setScopes(scopes) {
    this._opts.scopes = Array.isArray(scopes) ? scopes : [];
    if (this._opts.scopes.length && !this._opts.scopes.some((s) => s.id === this._activeScope)) {
      this._activeScope = this._opts.scopes[0].id;
    }
    this._renderScopes();
    this._refreshResults();
    return this;
  }

  setScope(scopeId) {
    if (scopeId === this._activeScope) return this;
    this._activeScope = scopeId;
    this._scopesEl.querySelectorAll('.glg-search-scope-chip').forEach((chip) => {
      chip.setAttribute('aria-pressed', String(chip.dataset.scopeId === scopeId));
    });
    this._refreshResults();
    dispatchCustom(this.el, 'scopechange', { scope: scopeId, query: this._query });
    this._opts.onScopeChange?.(scopeId, this);
    return this;
  }

  clear({ focus = false } = {}) {
    this._query = '';
    this._input.value = '';
    this._syncClear();
    this._refreshResults();
    dispatchCustom(this.el, 'input', { query: '', scope: this._activeScope });
    safeAnnounce('Search cleared', 'polite');
    if (focus) this._input.focus();
    return this;
  }

  focus() {
    this._input.focus();
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    if (this._closeUnlinkTimer) clearTimeout(this._closeUnlinkTimer);
    this._cleanups.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
    this._cleanups.length = 0;
    INSTANCE_MAP.delete(this.el);
  }
}

/* ==========================================================================
   7. GlassDateReel (Verb: Roll)
   Momentum scroll-wheel date/time/custom picker with central magnifying lens
   ========================================================================== */

const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export class GlassDateReel {
  static mount(el, opts = {}) {
    return new GlassDateReel(resolveElement(el, 'GlassDateReel'), opts);
  }

  static create(opts = {}) {
    const el = document.createElement('div');
    return new GlassDateReel(el, opts);
  }

  constructor(el, opts = {}) {
    this.el = resolveElement(el, 'GlassDateReel');
    this.element = this.el;
    registerInstance(this.el, this);

    this._cleanups = [];
    this._rafId = null;
    this._lastFrameTime = 0;
    this._destroyed = false;

    const ds = this.el.dataset || {};
    const now = new Date();
    const parsedDate = opts.date
      ? new Date(opts.date)
      : ds.date
        ? new Date(ds.date)
        : now;
    const validDate = Number.isNaN(parsedDate.getTime()) ? now : parsedDate;

    const customCols = opts.columns ?? parseJsonAttr(ds.columns, null);
    const mode = customCols ? 'custom' : opts.mode ?? ds.mode ?? 'date';

    this._opts = {
      mode,
      title: opts.title ?? ds.title ?? (mode === 'time' ? 'Select time' : 'Select date'),
      showHeader:
        opts.showHeader !== undefined ? Boolean(opts.showHeader) : parseBool(ds.showHeader, true),
      minYear: parseNum(opts.minYear ?? ds.minYear, now.getFullYear() - 50),
      maxYear: parseNum(opts.maxYear ?? ds.maxYear, now.getFullYear() + 20),
      hour24: opts.hour24 !== undefined ? Boolean(opts.hour24) : parseBool(ds.hour24, false),
      minuteStep: Math.max(1, parseNum(opts.minuteStep ?? ds.minuteStep, 1)),
      itemHeight: parseNum(opts.itemHeight ?? ds.itemHeight, 40),
      disabled: opts.disabled !== undefined ? Boolean(opts.disabled) : parseBool(ds.disabled, false),
      id: opts.id ?? ds.id ?? safeUid('glg-reel'),
      onChange: typeof opts.onChange === 'function' ? opts.onChange : null,
    };

    this._disabled = this._opts.disabled;
    this._columns = this._buildColumnSpecs(customCols, validDate);

    this._buildDOM();
    this._bindPhysics();
    this._bindEvents();
    this._renderAllColumns();
    this._syncReadout();
  }

  _buildColumnSpecs(customCols, date) {
    if (this._opts.mode === 'custom' && Array.isArray(customCols)) {
      return customCols.map((col, idx) => {
        const items = (col.items || []).map((it) =>
          typeof it === 'object' && it !== null
            ? { value: it.value, label: String(it.label ?? it.value) }
            : { value: it, label: String(it) }
        );
        const startIdx = Math.max(
          0,
          col.value !== undefined ? items.findIndex((x) => x.value === col.value) : 0
        );
        return this._createColState(col.key ?? `col-${idx}`, col.label ?? `Column ${idx + 1}`, items, startIdx);
      });
    }

    if (this._opts.mode === 'time') {
      const hours = this._opts.hour24
        ? Array.from({ length: 24 }, (_, h) => ({ value: h, label: pad2(h) }))
        : Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: pad2(i + 1) }));

      const mins = [];
      for (let m = 0; m < 60; m += this._opts.minuteStep) {
        mins.push({ value: m, label: pad2(m) });
      }

      const h24 = date.getHours();
      const hVal = this._opts.hour24 ? h24 : h24 % 12 || 12;
      const hIdx = Math.max(0, hours.findIndex((x) => x.value === hVal));
      const mIdx = clamp(Math.round(date.getMinutes() / this._opts.minuteStep), 0, mins.length - 1);

      const cols = [
        this._createColState('hour', 'Hour', hours, hIdx),
        this._createColState('minute', 'Minute', mins, mIdx),
      ];

      if (!this._opts.hour24) {
        const periods = [
          { value: 'AM', label: 'AM' },
          { value: 'PM', label: 'PM' },
        ];
        cols.push(this._createColState('period', 'Period', periods, h24 >= 12 ? 1 : 0));
      }
      return cols;
    }

    // Default Date mode: Month / Day / Year
    const yr = clamp(date.getFullYear(), this._opts.minYear, this._opts.maxYear);
    const mo = date.getMonth();
    const maxD = daysInMonth(yr, mo);
    const dy = clamp(date.getDate(), 1, maxD);

    const months = MONTHS_SHORT.map((label, idx) => ({ value: idx, label }));
    const days = Array.from({ length: maxD }, (_, i) => ({ value: i + 1, label: pad2(i + 1) }));
    const years = [];
    for (let y = this._opts.minYear; y <= this._opts.maxYear; y++) {
      years.push({ value: y, label: String(y) });
    }

    return [
      this._createColState('month', 'Month', months, mo),
      this._createColState('day', 'Day', days, dy - 1),
      this._createColState('year', 'Year', years, yr - this._opts.minYear),
    ];
  }

  _createColState(key, label, items, index) {
    const safeIdx = clamp(index, 0, Math.max(0, items.length - 1));
    return {
      key,
      label,
      items,
      index: safeIdx,
      offset: safeIdx,
      target: safeIdx,
      velocity: 0,
      dragging: false,
      animating: false,
      el: null,
      listEl: null,
      itemEls: [],
    };
  }

  _buildDOM() {
    this.el.classList.add('glg-date-reel');
    this.el.dataset.glgComponent = 'date-reel';
    this.el.dataset.disabled = String(this._disabled);
    this.el.style.setProperty('--glg-reel-item-h', `${this._opts.itemHeight}px`);
    this.el.innerHTML = '';

    if (this._opts.showHeader) {
      const header = document.createElement('div');
      header.className = 'glg-reel-header';

      const title = document.createElement('span');
      title.className = 'glg-reel-title';
      title.textContent = this._opts.title;

      this._readoutEl = document.createElement('span');
      this._readoutEl.className = 'glg-reel-readout glg-tabular';

      header.appendChild(title);
      header.appendChild(this._readoutEl);
      this.el.appendChild(header);
    }

    this._viewport = document.createElement('div');
    this._viewport.className = 'glg-reel-viewport';

    this._lens = document.createElement('div');
    this._lens.className = 'glg-reel-lens';
    this._lens.setAttribute('aria-hidden', 'true');

    const fadeTop = document.createElement('div');
    fadeTop.className = 'glg-reel-fade-top';
    fadeTop.setAttribute('aria-hidden', 'true');

    const fadeBottom = document.createElement('div');
    fadeBottom.className = 'glg-reel-fade-bottom';
    fadeBottom.setAttribute('aria-hidden', 'true');

    this._columnsEl = document.createElement('div');
    this._columnsEl.className = 'glg-reel-columns';

    for (const col of this._columns) {
      this._buildColumnDOM(col);
      this._columnsEl.appendChild(col.el);
    }

    this._viewport.appendChild(this._columnsEl);
    this._viewport.appendChild(this._lens);
    this._viewport.appendChild(fadeTop);
    this._viewport.appendChild(fadeBottom);
    this.el.appendChild(this._viewport);
  }

  _buildColumnDOM(col) {
    const colEl = document.createElement('div');
    colEl.className = 'glg-reel-col';
    colEl.setAttribute('role', 'listbox');
    colEl.setAttribute('aria-label', col.label);
    colEl.tabIndex = this._disabled ? -1 : 0;

    const listEl = document.createElement('div');
    listEl.className = 'glg-reel-list';

    col.el = colEl;
    col.listEl = listEl;
    colEl.appendChild(listEl);
    this._populateColumnItems(col);
  }

  _populateColumnItems(col) {
    col.listEl.innerHTML = '';
    col.itemEls = col.items.map((item, idx) => {
      const itemEl = document.createElement('div');
      itemEl.className = 'glg-reel-item glg-tabular';
      itemEl.id = `${this._opts.id}-${col.key}-${idx}`;
      itemEl.setAttribute('role', 'option');
      itemEl.setAttribute('aria-selected', String(idx === col.index));
      itemEl.dataset.index = String(idx);
      itemEl.textContent = item.label;
      col.listEl.appendChild(itemEl);
      return itemEl;
    });
  }

  _bindPhysics() {
    this._lensSurface = safeRegisterSurface(this._lens, {
      variant: 'lens',
      refract: 1.05,
      dispersion: 0.44,
      blur: 1.5,
      borderRadius: 12,
    });
    if (this._lensSurface?.destroy) {
      this._cleanups.push(() => this._lensSurface.destroy());
    }
    this._cleanups.push(() => this._stopLoop());
  }

  _renderColumn(col) {
    const h = this._opts.itemHeight;
    const reduced = isReducedMotion();
    const len = col.itemEls.length;
    const centerIdx = clamp(Math.round(col.offset), 0, Math.max(0, len - 1));

    for (let i = 0; i < len; i++) {
      const el = col.itemEls[i];
      const dist = i - col.offset;
      if (Math.abs(dist) > 3.2) {
        el.style.visibility = 'hidden';
        continue;
      }
      el.style.visibility = 'visible';

      const y = dist * h;
      const closeness = Math.max(0, 1 - Math.abs(dist));
      // Magnifying glass cylinder effect inside the central lens bar
      const scale = reduced ? 1 : 0.88 + 0.18 * closeness;
      const rotX = reduced ? 0 : clamp(-dist * 18, -56, 56);
      const opacity = clamp(1 - Math.abs(dist) * 0.3, 0.18, 1);

      el.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0) rotateX(${rotX.toFixed(1)}deg) scale(${scale.toFixed(3)})`;
      el.style.opacity = opacity.toFixed(3);
      el.setAttribute('aria-selected', String(i === centerIdx));
    }

    const activeEl = col.itemEls[centerIdx];
    if (activeEl) {
      col.el.setAttribute('aria-activedescendant', activeEl.id);
    }
  }

  _renderAllColumns() {
    for (const col of this._columns) {
      this._renderColumn(col);
    }
  }

  _syncDateDaysIfNeeded() {
    if (this._opts.mode !== 'date') return;
    const monthCol = this._columns.find((c) => c.key === 'month');
    const dayCol = this._columns.find((c) => c.key === 'day');
    const yearCol = this._columns.find((c) => c.key === 'year');
    if (!monthCol || !dayCol || !yearCol) return;

    const mo = monthCol.items[monthCol.index]?.value ?? 0;
    const yr = yearCol.items[yearCol.index]?.value ?? new Date().getFullYear();
    const maxD = daysInMonth(yr, mo);

    if (dayCol.items.length === maxD) return;

    dayCol.items = Array.from({ length: maxD }, (_, i) => ({
      value: i + 1,
      label: pad2(i + 1),
    }));
    dayCol.index = clamp(dayCol.index, 0, maxD - 1);
    dayCol.offset = clamp(dayCol.offset, 0, maxD - 1);
    dayCol.target = clamp(dayCol.target, 0, maxD - 1);
    this._populateColumnItems(dayCol);
    this._renderColumn(dayCol);
  }

  _commitColumn(col, nextIndex, { emit = true, snap = false } = {}) {
    const clamped = clamp(Math.round(nextIndex), 0, Math.max(0, col.items.length - 1));
    const changed = clamped !== col.index;
    col.index = clamped;
    col.target = clamped;

    if (snap || isReducedMotion()) {
      col.offset = clamped;
      col.velocity = 0;
      col.animating = false;
      this._renderColumn(col);
    } else {
      col.animating = true;
      this._ensureLoop();
    }

    if (changed) {
      this._syncDateDaysIfNeeded();
      this._syncReadout();
      if (emit) this._emitChange();
    }
  }

  _ensureLoop() {
    if (this._rafId !== null || this._destroyed || !isBrowser() || typeof requestAnimationFrame !== 'function') {
      return;
    }
    this._lastFrameTime = 0;
    this._rafId = requestAnimationFrame((t) => this._tick(t));
  }

  _stopLoop() {
    if (this._rafId !== null && isBrowser() && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
    }
    this._rafId = null;
    this._lastFrameTime = 0;
  }

  _tick(now) {
    if (this._destroyed) {
      this._stopLoop();
      return;
    }

    const dt = this._lastFrameTime
      ? Math.min(0.032, Math.max(0.001, (now - this._lastFrameTime) / 1000))
      : 1 / 60;
    this._lastFrameTime = now;

    let anyActive = false;
    let maxSpeed = 0;

    for (const col of this._columns) {
      if (!col.animating || col.dragging) continue;

      // Damped harmonic spring snap toward col.target
      const stiffness = 210;
      const damping = 24;
      const force = -stiffness * (col.offset - col.target);
      const damper = -damping * col.velocity;
      col.velocity += (force + damper) * dt;
      col.offset += col.velocity * dt;

      const speed = Math.abs(col.velocity);
      maxSpeed = Math.max(maxSpeed, speed);

      if (Math.abs(col.offset - col.target) < 0.002 && speed < 0.01) {
        col.offset = col.target;
        col.velocity = 0;
        col.animating = false;
      } else {
        anyActive = true;
      }

      this._renderColumn(col);
    }

    if (anyActive) {
      const sy = Math.min(0.06, maxSpeed * 0.004);
      this._lensSurface?.setStretch?.(0.005, sy);
      this._lensSurface?.update?.();
      this._rafId = requestAnimationFrame((t) => this._tick(t));
    } else {
      this._lensSurface?.setStretch?.(0, 0);
      this._stopLoop();
    }
  }

  _bindEvents() {
    this._columns.forEach((col, colIndex) => {
      let startY = 0;
      let startOffset = 0;
      let moved = false;
      let samples = [];

      const onPointerDown = (e) => {
        if (this._disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.preventDefault();
        col.el.focus();
        col.dragging = true;
        col.animating = false;
        col.velocity = 0;
        startY = e.clientY;
        startOffset = col.offset;
        moved = false;
        samples = [{ y: e.clientY, t: performance.now() }];

        try {
          col.el.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      };

      const onPointerMove = (e) => {
        if (!col.dragging || this._disabled) return;
        const dy = e.clientY - startY;
        if (Math.abs(dy) > 3) moved = true;

        const maxIdx = Math.max(0, col.items.length - 1);
        let rawOffset = startOffset - dy / this._opts.itemHeight;
        // Elastic rubber-band resistance beyond bounds
        if (rawOffset < 0) rawOffset *= 0.35;
        else if (rawOffset > maxIdx) rawOffset = maxIdx + (rawOffset - maxIdx) * 0.35;

        col.offset = rawOffset;
        this._renderColumn(col);

        const now = performance.now();
        samples.push({ y: e.clientY, t: now });
        if (samples.length > 5) samples.shift();
      };

      const onPointerUp = (e) => {
        if (!col.dragging) return;
        col.dragging = false;

        try {
          if (col.el.hasPointerCapture?.(e.pointerId)) {
            col.el.releasePointerCapture(e.pointerId);
          }
        } catch {
          // ignore
        }

        if (!moved) {
          // Click on a specific visible item springs it into the lens
          const targetItem = e.target?.closest?.('.glg-reel-item');
          if (targetItem && targetItem.dataset.index !== undefined) {
            this._commitColumn(col, Number(targetItem.dataset.index), { emit: true });
            return;
          }
        }

        // Compute flick momentum velocity (items/sec)
        let velItemsPerSec = 0;
        if (samples.length >= 2) {
          const first = samples[0];
          const last = samples[samples.length - 1];
          const dt = Math.max(8, last.t - first.t) / 1000;
          velItemsPerSec = -(last.y - first.y) / (this._opts.itemHeight * dt);
        }

        const projected = col.offset + clamp(velItemsPerSec * 0.16, -6, 6);
        const snapped = clamp(Math.round(projected), 0, Math.max(0, col.items.length - 1));
        col.velocity = clamp(velItemsPerSec * 0.55, -18, 18);
        this._lensSurface?.pulse?.();
        this._commitColumn(col, snapped, { emit: true });
      };

      let wheelAccum = 0;
      const onWheel = (e) => {
        if (this._disabled) return;
        e.preventDefault();
        wheelAccum += e.deltaY;
        const threshold = 28;
        if (Math.abs(wheelAccum) >= threshold) {
          const steps = Math.trunc(wheelAccum / threshold);
          wheelAccum -= steps * threshold;
          this._commitColumn(col, col.index + steps, { emit: true });
        }
      };

      const onKeyDown = (e) => {
        if (this._disabled) return;
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          this._commitColumn(col, col.index - 1, { emit: true });
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          this._commitColumn(col, col.index + 1, { emit: true });
        } else if (e.key === 'PageUp') {
          e.preventDefault();
          this._commitColumn(col, col.index - 5, { emit: true });
        } else if (e.key === 'PageDown') {
          e.preventDefault();
          this._commitColumn(col, col.index + 5, { emit: true });
        } else if (e.key === 'Home') {
          e.preventDefault();
          this._commitColumn(col, 0, { emit: true });
        } else if (e.key === 'End') {
          e.preventDefault();
          this._commitColumn(col, col.items.length - 1, { emit: true });
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          const next = this._columns[(colIndex + 1) % this._columns.length];
          next?.el?.focus();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const prev =
            this._columns[(colIndex - 1 + this._columns.length) % this._columns.length];
          prev?.el?.focus();
        }
      };

      col.el.addEventListener('pointerdown', onPointerDown);
      col.el.addEventListener('pointermove', onPointerMove);
      col.el.addEventListener('pointerup', onPointerUp);
      col.el.addEventListener('pointercancel', onPointerUp);
      col.el.addEventListener('wheel', onWheel, { passive: false });
      col.el.addEventListener('keydown', onKeyDown);

      this._cleanups.push(() => {
        col.el.removeEventListener('pointerdown', onPointerDown);
        col.el.removeEventListener('pointermove', onPointerMove);
        col.el.removeEventListener('pointerup', onPointerUp);
        col.el.removeEventListener('pointercancel', onPointerUp);
        col.el.removeEventListener('wheel', onWheel);
        col.el.removeEventListener('keydown', onKeyDown);
      });
    });
  }

  _getValuesMap() {
    const map = {};
    for (const col of this._columns) {
      map[col.key] = col.items[col.index]?.value;
    }
    return map;
  }

  _formatReadout() {
    const vals = this._getValuesMap();
    if (this._opts.mode === 'date') {
      const mLabel = MONTHS_SHORT[vals.month] ?? MONTHS_SHORT[0];
      return `${mLabel} ${pad2(vals.day ?? 1)}, ${vals.year}`;
    }
    if (this._opts.mode === 'time') {
      const suffix = vals.period ? ` ${vals.period}` : '';
      return `${pad2(vals.hour ?? 0)}:${pad2(vals.minute ?? 0)}${suffix}`;
    }
    return this._columns.map((c) => c.items[c.index]?.label ?? '').join(' · ');
  }

  _syncReadout() {
    if (this._readoutEl) {
      this._readoutEl.textContent = this._formatReadout();
    }
  }

  _emitChange() {
    const values = this._getValuesMap();
    const formatted = this._formatReadout();
    const detail = {
      values,
      formatted,
      ...(this._opts.mode === 'date'
        ? {
            date: this.getDate(),
            year: values.year,
            month: values.month,
            day: values.day,
          }
        : {}),
    };
    dispatchCustom(this.el, 'change', detail);
    this._opts.onChange?.(detail, this);
    safeAnnounce(formatted, 'polite');
  }

  getDate() {
    if (this._opts.mode !== 'date') return null;
    const v = this._getValuesMap();
    return new Date(v.year, v.month, v.day);
  }

  setDate(dateInput, { emit = false, snap = false } = {}) {
    if (this._opts.mode !== 'date') return this;
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(d.getTime())) return this;

    const yr = clamp(d.getFullYear(), this._opts.minYear, this._opts.maxYear);
    const mo = d.getMonth();
    const yearCol = this._columns.find((c) => c.key === 'year');
    const monthCol = this._columns.find((c) => c.key === 'month');
    const dayCol = this._columns.find((c) => c.key === 'day');

    if (yearCol) this._commitColumn(yearCol, yr - this._opts.minYear, { emit: false, snap });
    if (monthCol) this._commitColumn(monthCol, mo, { emit: false, snap });
    this._syncDateDaysIfNeeded();
    if (dayCol) this._commitColumn(dayCol, d.getDate() - 1, { emit: false, snap });

    this._syncReadout();
    if (emit) this._emitChange();
    return this;
  }

  setColumnValue(key, val, { emit = true, snap = false } = {}) {
    const col = this._columns.find((c) => c.key === key);
    if (!col) return this;
    const idx = col.items.findIndex((it) => it.value === val || it.label === String(val));
    if (idx !== -1) this._commitColumn(col, idx, { emit, snap });
    return this;
  }

  get value() {
    return this._opts.mode === 'date' ? this.getDate() : this._getValuesMap();
  }

  set value(v) {
    if (this._opts.mode === 'date') {
      this.setDate(v, { emit: false });
    } else if (v && typeof v === 'object') {
      Object.entries(v).forEach(([k, val]) => this.setColumnValue(k, val, { emit: false }));
    }
  }

  setDisabled(disabled) {
    this._disabled = Boolean(disabled);
    this.el.dataset.disabled = String(this._disabled);
    for (const col of this._columns) {
      col.el.tabIndex = this._disabled ? -1 : 0;
    }
    return this;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._stopLoop();
    this._cleanups.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
    this._cleanups.length = 0;
    INSTANCE_MAP.delete(this.el);
  }
}

/* ==========================================================================
   8. initInputs(root = document)
   Declarative auto-mounter for all Phase 2B input components
   ========================================================================== */

const INPUT_REGISTRY = {
  switch: GlassSwitch,
  checkbox: GlassCheckbox,
  slider: GlassSlider,
  counter: GlassCounter,
  input: GlassInput,
  search: GlassSearch,
  'date-reel': GlassDateReel,
};

const INPUT_SELECTOR = Object.keys(INPUT_REGISTRY)
  .map((k) => `[data-glg-component="${k}"]`)
  .join(', ');

/** Returns the input component mounted on `el`, if any. */
export function getInputInstance(el) {
  return (el && INSTANCE_MAP.get(el)) || null;
}

/** Mounts the input component declared by `data-glg-component` on `el`, or returns null. */
export function mountInput(el) {
  const ComponentClass = INPUT_REGISTRY[el?.dataset?.glgComponent];
  if (!ComponentClass || INSTANCE_MAP.has(el)) return null;
  try {
    return ComponentClass.mount(el);
  } catch (error) {
    console.warn(`[Google Liquid Glass] Could not mount "${el.dataset.glgComponent}":`, el, error);
    return null;
  }
}

export function initInputs(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') {
    return () => {};
  }

  const mounted = [];
  const nodes = Array.from(root.querySelectorAll(INPUT_SELECTOR));
  if (root.matches?.(INPUT_SELECTOR)) nodes.unshift(root);

  nodes.forEach((el) => {
    const instance = mountInput(el);
    if (instance) mounted.push(instance);
  });

  return () => {
    mounted.forEach((inst) => {
      try {
        inst.destroy();
      } catch {
        // ignore
      }
    });
    mounted.length = 0;
  };
}
