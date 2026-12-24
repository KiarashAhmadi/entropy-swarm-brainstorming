/**
 * Google Liquid Glass — Fluid Physics Engine (Full Fluidity by Default)
 *
 * Implements damped harmonic springs with Material 3 Expressive dual-family curves:
 *  - Spatial springs: lively underdamped motion (position, scale, wobble, shape morph).
 *  - Effects springs: critically damped (zeta = 1.0, zero overshoot) for color/opacity/glow.
 *
 * Default preset: `fluid` (expressive hover swell wobble, rubber-band pointer pull,
 * `< 6px` neighbor cohesion melting, press bloom). Opt-in `calibrated` and `quick` presets
 * automatically throttle amplitude; `prefers-reduced-motion` disables motion automatically.
 *
 * Shared RAF scheduler guarantees 0 idle RAFs once all springs settle.
 */

import { prefersReducedMotion } from './a11y.js';
import { getOpticalEngine, linkGlassPair } from './webgl-engine.js';

const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

/**
 * Dual-family damped spring presets.
 * Effects springs satisfy damping ≈ 2 * sqrt(stiffness * mass) (zeta = 1.0, zero overshoot).
 */
export const SPRING_PRESETS = Object.freeze({
  fluid: Object.freeze({
    name: 'fluid',
    spatial: Object.freeze({ stiffness: 320, damping: 20, mass: 1, precision: 0.001 }),
    spatialFast: Object.freeze({ stiffness: 460, damping: 24, mass: 1, precision: 0.001 }),
    spatialSlow: Object.freeze({ stiffness: 210, damping: 18, mass: 1, precision: 0.001 }),
    effects: Object.freeze({ stiffness: 380, damping: 39.0, mass: 1, precision: 0.002 }),
    effectsFast: Object.freeze({ stiffness: 620, damping: 49.8, mass: 1, precision: 0.002 }),
    effectsSlow: Object.freeze({ stiffness: 240, damping: 31.0, mass: 1, precision: 0.002 }),
    physics: Object.freeze({
      hoverSwell: 1.032,
      wobbleImpulse: 1.45,
      pointerPull: 6.5,
      pressScale: 0.945,
      stretchFactor: 0.055,
      cohesionGap: 6,
      cohesionPull: 3.2,
    }),
  }),
  calibrated: Object.freeze({
    name: 'calibrated',
    spatial: Object.freeze({ stiffness: 380, damping: 30, mass: 1, precision: 0.001 }),
    spatialFast: Object.freeze({ stiffness: 520, damping: 36, mass: 1, precision: 0.001 }),
    spatialSlow: Object.freeze({ stiffness: 240, damping: 25, mass: 1, precision: 0.001 }),
    effects: Object.freeze({ stiffness: 420, damping: 41.0, mass: 1, precision: 0.002 }),
    effectsFast: Object.freeze({ stiffness: 660, damping: 51.4, mass: 1, precision: 0.002 }),
    effectsSlow: Object.freeze({ stiffness: 260, damping: 32.2, mass: 1, precision: 0.002 }),
    physics: Object.freeze({
      hoverSwell: 1.012,
      wobbleImpulse: 0.42,
      pointerPull: 2.0,
      pressScale: 0.975,
      stretchFactor: 0.018,
      cohesionGap: 6,
      cohesionPull: 1.2,
    }),
  }),
  quick: Object.freeze({
    name: 'quick',
    spatial: Object.freeze({ stiffness: 680, damping: 48, mass: 1, precision: 0.001 }),
    spatialFast: Object.freeze({ stiffness: 860, damping: 55, mass: 1, precision: 0.001 }),
    spatialSlow: Object.freeze({ stiffness: 440, damping: 40, mass: 1, precision: 0.001 }),
    effects: Object.freeze({ stiffness: 760, damping: 55.1, mass: 1, precision: 0.002 }),
    effectsFast: Object.freeze({ stiffness: 960, damping: 62.0, mass: 1, precision: 0.002 }),
    effectsSlow: Object.freeze({ stiffness: 480, damping: 43.8, mass: 1, precision: 0.002 }),
    physics: Object.freeze({
      hoverSwell: 1.006,
      wobbleImpulse: 0.16,
      pointerPull: 0.8,
      pressScale: 0.985,
      stretchFactor: 0.008,
      cohesionGap: 4,
      cohesionPull: 0.5,
    }),
  }),
});

let currentPreset = 'fluid';
const presetListeners = new Set();

/**
 * Sets the global motion preset (`'fluid'` default, `'calibrated'`, or `'quick'`).
 * @param {'fluid' | 'calibrated' | 'quick'} preset
 * @returns {'fluid' | 'calibrated' | 'quick'}
 */
export function setMotionPreset(preset = 'fluid') {
  const next = Object.prototype.hasOwnProperty.call(SPRING_PRESETS, preset) ? preset : 'fluid';
  currentPreset = next;
  if (isBrowser && document.documentElement) {
    document.documentElement.setAttribute('data-glg-preset', next);
  }
  for (const fn of presetListeners) {
    try {
      fn(next);
    } catch {
      // Isolate subscriber errors
    }
  }
  return next;
}

/**
 * Returns the active global motion preset (`'fluid' | 'calibrated' | 'quick'`).
 */
export function getMotionPreset() {
  return currentPreset;
}

/**
 * Subscribes to global motion preset changes.
 * @param {(preset: string) => void} cb
 */
export function onMotionPresetChange(cb) {
  if (typeof cb === 'function') presetListeners.add(cb);
  return () => presetListeners.delete(cb);
}

// ── Zero-Idle Shared Spring Scheduler ────────────────────────────────────────

const activeDrivers = new Set();
let driverRafId = null;
let lastFrameTime = 0;
let lastWheelTimestamp = -1e9;
let visibilityListenerAttached = false;
let wheelListenerAttached = false;

function ensureGlobalPhysicsListeners() {
  if (!isBrowser) return;
  if (!visibilityListenerAttached) {
    visibilityListenerAttached = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (driverRafId !== null) {
          window.cancelAnimationFrame(driverRafId);
          driverRafId = null;
        }
        lastFrameTime = 0;
      } else if (activeDrivers.size > 0 && driverRafId === null) {
        lastFrameTime = 0;
        driverRafId = window.requestAnimationFrame(runDrivers);
      }
    });
  }
  if (!wheelListenerAttached) {
    wheelListenerAttached = true;
    const markScroll = () => {
      lastWheelTimestamp = typeof performance !== 'undefined' ? performance.now() : Date.now();
    };
    window.addEventListener('wheel', markScroll, { passive: true });
    document.addEventListener('scroll', markScroll, { passive: true, capture: true });
  }
}

function isRecentlyScrolling(windowMs = 120) {
  if (!isBrowser) return false;
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return now - lastWheelTimestamp < windowMs;
}

function runDrivers(now) {
  driverRafId = null;
  if (isBrowser && document.hidden) {
    lastFrameTime = 0;
    return;
  }
  // Cap raw dt at 0.25s (supports software GPUs down to 4 FPS in real wall-clock time while
  // guarding against multi-second tab-switch jumps; createSpring sub-steps in <= 8ms increments).
  const dt = lastFrameTime > 0 ? Math.min(0.25, Math.max(0.001, (now - lastFrameTime) / 1000)) : 1 / 60;
  lastFrameTime = now;

  for (const driver of Array.from(activeDrivers)) {
    const keepGoing = driver(dt, now);
    if (!keepGoing) {
      activeDrivers.delete(driver);
    }
  }

  if (activeDrivers.size > 0 && isBrowser && !document.hidden) {
    driverRafId = window.requestAnimationFrame(runDrivers);
  } else {
    lastFrameTime = 0;
  }
}

function scheduleDriver(fn) {
  activeDrivers.add(fn);
  if (isBrowser) {
    ensureGlobalPhysicsListeners();
    if (driverRafId === null && !document.hidden) {
      lastFrameTime = 0;
      driverRafId = window.requestAnimationFrame(runDrivers);
    }
  }
}

function unscheduleDriver(fn) {
  activeDrivers.delete(fn);
  if (activeDrivers.size === 0 && driverRafId !== null && isBrowser) {
    window.cancelAnimationFrame(driverRafId);
    driverRafId = null;
    lastFrameTime = 0;
  }
}

// ── Damped Harmonic Spring Solver ────────────────────────────────────────────

function resolveSpringConfig(config) {
  if (typeof config === 'string') {
    const family = SPRING_PRESETS[currentPreset][config] || SPRING_PRESETS[currentPreset].spatial;
    return { ...family };
  }
  const base = SPRING_PRESETS[currentPreset].spatial;
  return {
    stiffness: config?.stiffness ?? base.stiffness,
    damping: config?.damping ?? base.damping,
    mass: Math.max(0.05, config?.mass ?? base.mass),
    precision: config?.precision ?? base.precision,
    onUpdate: config?.onUpdate,
    onRest: config?.onRest,
  };
}

/**
 * Creates a damped harmonic spring solver supporting both manual `.step(dt)` stepping
 * and automatic zero-idle RAF scheduling via `.set(target)` / `.impulse(v)`.
 *
 * @param {number} [initial=0]
 * @param {string | { stiffness?: number, damping?: number, mass?: number, precision?: number, onUpdate?: (v: number, vel: number) => void, onRest?: (v: number) => void }} [config]
 */
export function createSpring(initial = 0, config = {}) {
  const cfg = resolveSpringConfig(config);
  let value = Number(initial) || 0;
  let target = value;
  let velocity = 0;
  const listeners = new Set();
  if (typeof cfg.onUpdate === 'function') listeners.add(cfg.onUpdate);

  const emit = () => {
    for (const fn of listeners) {
      fn(value, velocity);
    }
  };

  function step(dtSeconds = 1 / 60) {
    const clampedDt = Math.min(0.25, Math.max(0.0005, dtSeconds));
    // Sub-step in <= 8ms increments so springs stay unconditionally stable at high stiffness
    // AND always settle in true wall-clock time even on slow/software GPUs (~4-15 FPS).
    const steps = Math.max(2, Math.ceil(clampedDt / 0.008));
    const subDt = clampedDt / steps;
    for (let s = 0; s < steps; s += 1) {
      const displacement = value - target;
      const springForce = -cfg.stiffness * displacement;
      const dampingForce = -cfg.damping * velocity;
      const accel = (springForce + dampingForce) / cfg.mass;
      velocity += accel * subDt;
      value += velocity * subDt;
    }

    const settled =
      Math.abs(target - value) <= cfg.precision &&
      Math.abs(velocity) <= cfg.precision * 6;

    if (settled) {
      value = target;
      velocity = 0;
    }

    return { value, velocity, settled };
  }

  const tickDriver = (dt) => {
    const res = step(dt);
    emit();
    if (res.settled) {
      cfg.onRest?.(value);
      return false;
    }
    return true;
  };

  function set(nextTarget, opts = {}) {
    target = Number(nextTarget) || 0;
    const hasAutoListeners = listeners.size > 0 || typeof cfg.onRest === 'function';
    if (opts.immediate || prefersReducedMotion() || (!isBrowser && hasAutoListeners)) {
      value = target;
      velocity = 0;
      unscheduleDriver(tickDriver);
      emit();
      cfg.onRest?.(value);
      return;
    }
    if (isBrowser && hasAutoListeners) {
      scheduleDriver(tickDriver);
    }
  }

  function impulse(deltaVelocity) {
    if (prefersReducedMotion()) return;
    velocity += Number(deltaVelocity) || 0;
    if (isBrowser && (listeners.size > 0 || typeof cfg.onRest === 'function')) {
      scheduleDriver(tickDriver);
    }
  }

  function jump(nextVal) {
    value = Number(nextVal) || 0;
    target = value;
    velocity = 0;
    unscheduleDriver(tickDriver);
    emit();
  }

  return {
    get value() {
      return value;
    },
    get velocity() {
      return velocity;
    },
    get target() {
      return target;
    },
    get() {
      return value;
    },
    set,
    to: set,
    impulse,
    jump,
    snap: jump,
    step,
    isSettled() {
      return Math.abs(target - value) <= cfg.precision && Math.abs(velocity) <= cfg.precision * 6;
    },
    subscribe(fn) {
      if (typeof fn === 'function') listeners.add(fn);
      return () => listeners.delete(fn);
    },
    stop() {
      unscheduleDriver(tickDriver);
    },
    destroy() {
      unscheduleDriver(tickDriver);
      listeners.clear();
    },
  };
}

// ── 1. Refractive Glass Ripple ───────────────────────────────────────────────

const rippleAttachments = new WeakMap(); // el -> { users, detach }

/**
 * Attaches pointer-origin refractive ripple wave (DOM luminous wave + WebGL2 optical pulse).
 * Works on mouse, touch, and keyboard Enter/Space activation. Attaching twice (declarative init plus
 * a component) shares one ripple, which detaches when its last user cleans up.
 * @param {HTMLElement} el
 * @returns {() => void} cleanup
 */
export function attachGlassRipple(el) {
  if (!isBrowser || !el) return () => {};

  const shared = rippleAttachments.get(el) || { users: 0, detach: bindRipple(el) };
  shared.users += 1;
  rippleAttachments.set(el, shared);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    shared.users -= 1;
    if (shared.users > 0) return;
    shared.detach();
    if (rippleAttachments.get(el) === shared) rippleAttachments.delete(el);
  };
}

function bindRipple(el) {

  const spawn = (clientX, clientY) => {
    if (prefersReducedMotion() || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const x = clientX !== null ? clientX - rect.left : rect.width / 2;
    const y = clientY !== null ? clientY - rect.top : rect.height / 2;

    // Trigger WebGL2 optical caustic pulse if registered
    const surfRec = getOpticalEngine().getSurfaceForElement(el);
    if (surfRec?.handle) {
      surfRec.handle.pulse(rect.left + x, rect.top + y);
    }

    const maxDist = Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y));
    const diameter = Math.max(rect.width, rect.height) * 0.5 + maxDist * 2;

    const wave = document.createElement('span');
    wave.className = 'glg-ripple-wave';
    wave.setAttribute('aria-hidden', 'true');
    wave.style.position = 'absolute'; // Inline, so app rules like `button > span` cannot pull it into the layout
    wave.style.left = `${x}px`;
    wave.style.top = `${y}px`;
    wave.style.width = `${diameter}px`;
    wave.style.height = `${diameter}px`;
    el.appendChild(wave);

    wave.addEventListener('animationend', () => wave.remove(), { once: true });
    window.setTimeout(() => wave.remove(), 700);
  };

  const onPointerDown = (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    spawn(e.clientX, e.clientY);
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') spawn(null, null);
  };

  el.addEventListener('pointerdown', onPointerDown);
  el.addEventListener('keydown', onKeyDown);

  return () => {
    el.removeEventListener('pointerdown', onPointerDown);
    el.removeEventListener('keydown', onKeyDown);
  };
}

// ── 2. Cursor-Aimed Specular Rim Highlight ───────────────────────────────────

/**
 * Attaches live cursor-tracking specular rim highlight CSS vars (`--glg-light-x/y`, `--glg-spec-opacity`).
 * @param {HTMLElement} el
 * @returns {() => void} cleanup
 */
export function attachSpecularRim(el) {
  if (!isBrowser || !el) return () => {};

  const onMove = (e) => {
    if (prefersReducedMotion() || e.pointerType !== 'mouse') return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--glg-light-x', `${(e.clientX - rect.left).toFixed(1)}px`);
    el.style.setProperty('--glg-light-y', `${(e.clientY - rect.top).toFixed(1)}px`);
    el.style.setProperty('--glg-spec-opacity', '1');
  };

  const onLeave = () => {
    el.style.setProperty('--glg-spec-opacity', '0');
  };

  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerleave', onLeave);

  return () => {
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerleave', onLeave);
  };
}

// ── 3. Full Fluid Physics Attachment ─────────────────────────────────────────

const fluidAttachments = new WeakMap(); // el -> detach()

/** True when `el` already has a live fluid physics controller. */
export function hasFluidPhysics(el) {
  return fluidAttachments.has(el);
}

/**
 * Attaches fluid spring physics to a glass element:
 *  - Hover swell wobble (out-of-phase X/Y droplet bounce)
 *  - Pointer rubber-band pull & directional optical stretch
 *  - Press bloom, morphing corner radius, and WebGL2 caustic pulse
 *
 * Automatically adapts to `fluid` (default), `calibrated`, and `quick` presets,
 * disables under `prefers-reduced-motion`, and returns to 0% idle RAF when settled.
 * An element has exactly one controller: attaching again replaces the previous one, so two sets of
 * springs never fight over the same transform and corner radius.
 *
 * @param {HTMLElement} el
 * @param {{
 *   pull?: boolean,
 *   swell?: boolean,
 *   press?: boolean,
 *   morphRadius?: boolean,
 *   ripple?: boolean,
 *   strength?: number,
 *   surfaceHandle?: any,
 * }} [opts]
 * @returns {() => void} cleanup
 */
export function attachFluidPhysics(el, opts = {}) {
  if (!isBrowser || !el) return () => {};
  fluidAttachments.get(el)?.();

  const enablePull = opts.pull !== false;
  const enableSwell = opts.swell !== false;
  const enablePress = opts.press !== false;
  const enableMorphRadius = opts.morphRadius !== false;
  const strength = opts.strength ?? 1.0;

  let tx = createSpring(0, SPRING_PRESETS[currentPreset].spatial);
  let ty = createSpring(0, SPRING_PRESETS[currentPreset].spatial);
  let sx = createSpring(1, SPRING_PRESETS[currentPreset].spatialFast);
  let sy = createSpring(1, SPRING_PRESETS[currentPreset].spatialFast);

  let hovered = false;
  let pressed = false;
  let cachedBaseRect = null;
  let originalRadius = null;
  let visibleRadius = 16;
  let animating = false;

  const getSurfaceHandle = () =>
    opts.surfaceHandle || getOpticalEngine().getSurfaceForElement(el)?.handle || null;

  const getTuning = () => SPRING_PRESETS[currentPreset].physics;

  const rebuildSprings = () => {
    const sp = SPRING_PRESETS[currentPreset].spatial;
    const spFast = SPRING_PRESETS[currentPreset].spatialFast;
    const prev = { tx: tx.value, ty: ty.value, sx: sx.value, sy: sy.value };
    tx = createSpring(prev.tx, sp);
    ty = createSpring(prev.ty, sp);
    sx = createSpring(prev.sx, spFast);
    sy = createSpring(prev.sy, spFast);
  };

  const unsubPreset = onMotionPresetChange(rebuildSprings);

  const stepAll = (dt) => {
    const rTx = tx.step(dt);
    const rTy = ty.step(dt);
    const rSx = sx.step(dt);
    const rSy = sy.step(dt);

    const allSettled = rTx.settled && rTy.settled && rSx.settled && rSy.settled;
    const atRest =
      allSettled &&
      Math.abs(rTx.value) < 0.01 &&
      Math.abs(rTy.value) < 0.01 &&
      Math.abs(rSx.value - 1) < 0.001 &&
      Math.abs(rSy.value - 1) < 0.001;

    const surface = getSurfaceHandle();

    if (atRest && !hovered && !pressed) {
      el.style.transform = '';
      el.style.willChange = '';
      if (el.dataset) delete el.dataset.glgAnimating;
      if (surface) surface.setStretch(0, 0);
      else getOpticalEngine().requestRender();
      animating = false;
      return false;
    }

    el.style.transform = `translate3d(${rTx.value.toFixed(2)}px, ${rTy.value.toFixed(2)}px, 0) scale3d(${rSx.value.toFixed(4)}, ${rSy.value.toFixed(4)}, 1)`;
    if (surface) {
      surface.setStretch(rSx.value - 1, rSy.value - 1);
    } else {
      getOpticalEngine().requestRender();
    }

    if (allSettled) {
      el.style.willChange = '';
      if (el.dataset) delete el.dataset.glgAnimating;
      animating = false;
      return false;
    }
    return true;
  };

  const wake = () => {
    if (prefersReducedMotion()) return;
    if (!animating) {
      animating = true;
      el.style.willChange = 'transform';
      if (el.dataset) el.dataset.glgAnimating = 'true';
      scheduleDriver(stepAll);
    }
  };

  let restoreRadiusTimer = 0;

  /**
   * Pill-to-squircle press morph. Pills are declared as 9999px, so a transition from that value
   * looks frozen until its last instant; morph between the radii the eye can actually see instead.
   */
  const applyRadiusMorph = (isPressed) => {
    if (!enableMorphRadius || prefersReducedMotion()) return;
    window.clearTimeout(restoreRadiusTimer);
    const half = Math.min(el.offsetWidth, el.offsetHeight) * 0.5 || 16;
    if (isPressed) {
      if (originalRadius === null) {
        originalRadius = el.style.borderRadius;
        visibleRadius = Math.min(parseFloat(window.getComputedStyle(el).borderTopLeftRadius) || 16, half);
        const transition = el.style.transition;
        el.style.transition = 'none';
        el.style.borderRadius = `${visibleRadius.toFixed(1)}px`;
        void el.offsetWidth; // Commit the visible starting radius before springing away from it
        el.style.transition = transition;
      }
      el.style.borderRadius = `${Math.max(8, visibleRadius * 0.6).toFixed(1)}px`;
    } else if (originalRadius !== null) {
      el.style.borderRadius = `${visibleRadius.toFixed(1)}px`;
      restoreRadiusTimer = window.setTimeout(() => {
        el.style.borderRadius = originalRadius;
        originalRadius = null;
      }, 520);
    }
  };

  const onPointerEnter = (e) => {
    if (prefersReducedMotion() || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
    if (e.pointerType === 'mouse' && isRecentlyScrolling(120)) return;
    hovered = true;
    cachedBaseRect = el.getBoundingClientRect();
    const tune = getTuning();

    if (enableSwell) {
      const swell = 1 + (tune.hoverSwell - 1) * strength;
      sx.set(swell);
      sy.set(swell);
      // Out-of-phase organic droplet wobble impulse
      sx.impulse(tune.wobbleImpulse * 0.36 * strength);
      sy.impulse(-tune.wobbleImpulse * 0.24 * strength);
      wake();
    }
    if (e.pointerType === 'mouse') {
      el.style.setProperty('--glg-spec-opacity', '1');
    }
  };

  const onPointerMove = (e) => {
    if (prefersReducedMotion() || !hovered || el.disabled) return;
    const rect = cachedBaseRect || el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
    const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));

    el.style.setProperty('--glg-light-x', `${(e.clientX - rect.left).toFixed(1)}px`);
    el.style.setProperty('--glg-light-y', `${(e.clientY - rect.top).toFixed(1)}px`);

    if (!enablePull) return;
    const tune = getTuning();
    const pull = tune.pointerPull * strength * (pressed ? 0.55 : 1.0);
    tx.set(nx * pull);
    ty.set(ny * pull);

    if (!pressed) {
      const baseScale = enableSwell ? 1 + (tune.hoverSwell - 1) * strength : 1;
      const stretch = tune.stretchFactor * strength;
      sx.set(baseScale + Math.abs(nx) * stretch - Math.abs(ny) * stretch * 0.45);
      sy.set(baseScale + Math.abs(ny) * stretch - Math.abs(nx) * stretch * 0.45);
    }
    wake();
  };

  const onPointerDown = (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (prefersReducedMotion() || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
    pressed = true;
    const tune = getTuning();

    if (enablePress) {
      const pressScale = 1 - (1 - tune.pressScale) * strength;
      sx.set(pressScale * 1.02);
      sy.set(pressScale * 0.985);
      sx.impulse(tune.wobbleImpulse * 0.2 * strength);
      sy.impulse(-tune.wobbleImpulse * 0.28 * strength);
      applyRadiusMorph(true);
      wake();
    }

    const surface = getSurfaceHandle();
    if (surface) {
      surface.pulse(e.clientX, e.clientY);
    }
  };

  const onPointerUp = () => {
    if (!pressed) return;
    pressed = false;
    applyRadiusMorph(false);
    if (prefersReducedMotion()) return;
    const tune = getTuning();
    const targetScale = hovered && enableSwell ? 1 + (tune.hoverSwell - 1) * strength : 1;
    sx.set(targetScale);
    sy.set(targetScale);
    sx.impulse(tune.wobbleImpulse * 0.32 * strength);
    sy.impulse(tune.wobbleImpulse * 0.28 * strength);
    wake();
  };

  const onPointerLeave = () => {
    hovered = false;
    pressed = false;
    cachedBaseRect = null;
    applyRadiusMorph(false);
    el.style.setProperty('--glg-spec-opacity', '0');

    tx.set(0);
    ty.set(0);
    sx.set(1);
    sy.set(1);
    wake();
  };

  let rippleCleanup = null;
  if (opts.ripple !== false) {
    rippleCleanup = attachGlassRipple(el);
  }

  ensureGlobalPhysicsListeners();
  el.addEventListener('pointerenter', onPointerEnter);
  el.addEventListener('pointermove', onPointerMove);
  el.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp, { passive: true });
  el.addEventListener('pointerleave', onPointerLeave);
  el.addEventListener('pointercancel', onPointerLeave);

  let detached = false;
  const detach = () => {
    if (detached) return;
    detached = true;
    if (fluidAttachments.get(el) === detach) fluidAttachments.delete(el);
    unscheduleDriver(stepAll);
    unsubPreset();
    rippleCleanup?.();
    el.removeEventListener('pointerenter', onPointerEnter);
    el.removeEventListener('pointermove', onPointerMove);
    el.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointerup', onPointerUp);
    el.removeEventListener('pointerleave', onPointerLeave);
    el.removeEventListener('pointercancel', onPointerLeave);
    el.style.transform = '';
    el.style.willChange = '';
    if (el.dataset) delete el.dataset.glgAnimating;
    window.clearTimeout(restoreRadiusTimer);
    if (originalRadius !== null) el.style.borderRadius = originalRadius;
    const surface = getSurfaceHandle();
    if (surface) surface.setStretch(0, 0);
  };
  fluidAttachments.set(el, detach);
  return detach;
}

// ── 4. Cohesion Group (< 6px Neighbor Melting & Elastic Attraction) ──────────

/**
 * Monitors glass items inside `container` (`[data-glg-cohesion-item]` or `opts.selector`),
 * linking pairs whose edge gap is `< 6px` (configurable) via `linkGlassPair` for real
 * SDF smooth-min (`smin`) liquid melting + gentle elastic neighbor attraction.
 *
 * @param {HTMLElement} container
 * @param {{
 *   selector?: string,
 *   gapThreshold?: number,
 *   k?: number,
 *   maxDistance?: number,
 *   elasticAttract?: boolean,
 * }} [opts]
 * @returns {() => void} cleanup
 */
export function attachCohesionGroup(container, opts = {}) {
  if (!isBrowser || !container) return () => {};

  const selector = opts.selector || '[data-glg-cohesion-item]';
  const k = opts.k ?? 22;
  const maxDistance = opts.maxDistance ?? 32;
  const elasticAttract = opts.elasticAttract !== false;
  const activePairs = new Map();
  const elementIds = new WeakMap();
  let nextElementId = 0;
  let items = [];

  const getElementId = (el) => {
    let id = elementIds.get(el);
    if (id === undefined) {
      nextElementId += 1;
      id = nextElementId;
      elementIds.set(el, id);
    }
    return id;
  };

  const getThreshold = () => opts.gapThreshold ?? SPRING_PRESETS[currentPreset].physics.cohesionGap;

  const clearPairs = () => {
    for (const unlink of activePairs.values()) unlink();
    activePairs.clear();
  };

  const measureAndLink = () => {
    items = Array.from(container.querySelectorAll(selector)).filter((el) => !el.hidden);
    const threshold = getThreshold();
    const desired = new Set();

    for (let i = 0; i < items.length; i += 1) {
      const rA = items[i].getBoundingClientRect();
      if (rA.width < 1 || rA.height < 1) continue;
      for (let j = i + 1; j < items.length; j += 1) {
        const rB = items[j].getBoundingClientRect();
        if (rB.width < 1 || rB.height < 1) continue;

        const gapX = Math.max(0, Math.max(rA.left - rB.right, rB.left - rA.right));
        const gapY = Math.max(0, Math.max(rA.top - rB.bottom, rB.top - rA.bottom));
        const gap = Math.hypot(gapX, gapY);

        if (gap <= threshold) {
          const idA = getElementId(items[i]);
          const idB = getElementId(items[j]);
          const key = idA < idB ? `${idA}:${idB}` : `${idB}:${idA}`;
          desired.add(key);
          if (!activePairs.has(key)) {
            activePairs.set(
              key,
              linkGlassPair(items[i], items[j], {
                k,
                maxDistance: Math.max(maxDistance, threshold * 4),
              })
            );
          }
        }
      }
    }

    for (const [key, unlink] of activePairs.entries()) {
      if (!desired.has(key)) {
        unlink();
        activePairs.delete(key);
      }
    }
  };

  // Elastic neighbor lean when hovering/pressing an item inside a tight cohesion group
  const onPointerMove = (e) => {
    if (!elasticAttract || prefersReducedMotion() || items.length < 2) return;
    const target = e.target instanceof Element ? e.target.closest(selector) : null;
    if (!target || !container.contains(target)) return;

    const tRect = target.getBoundingClientRect();
    const tCx = tRect.left + tRect.width * 0.5;
    const tCy = tRect.top + tRect.height * 0.5;
    const pullMag = SPRING_PRESETS[currentPreset].physics.cohesionPull;
    const threshold = getThreshold() * 3;

    for (const item of items) {
      if (item === target) {
        item.style.removeProperty('--glg-cohesion-dx');
        item.style.removeProperty('--glg-cohesion-dy');
        continue;
      }
      const r = item.getBoundingClientRect();
      const gapX = Math.max(0, Math.max(tRect.left - r.right, r.left - tRect.right));
      const gapY = Math.max(0, Math.max(tRect.top - r.bottom, r.top - tRect.bottom));
      const gap = Math.hypot(gapX, gapY);

      if (gap <= threshold) {
        const dx = tCx - (r.left + r.width * 0.5);
        const dy = tCy - (r.top + r.height * 0.5);
        const dist = Math.hypot(dx, dy) || 1;
        const factor = (1 - gap / threshold) * pullMag;
        item.style.setProperty('--glg-cohesion-dx', `${((dx / dist) * factor).toFixed(2)}px`);
        item.style.setProperty('--glg-cohesion-dy', `${((dy / dist) * factor).toFixed(2)}px`);
        item.style.translate = `var(--glg-cohesion-dx, 0px) var(--glg-cohesion-dy, 0px)`;
      } else {
        item.style.translate = '';
      }
    }
    getOpticalEngine().requestRender();
  };

  const onPointerLeave = () => {
    for (const item of items) {
      item.style.removeProperty('--glg-cohesion-dx');
      item.style.removeProperty('--glg-cohesion-dy');
      item.style.translate = '';
    }
    getOpticalEngine().requestRender();
  };

  measureAndLink();

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measureAndLink) : null;
  ro?.observe(container);

  const mo =
    typeof MutationObserver !== 'undefined'
      ? new MutationObserver(measureAndLink)
      : null;
  mo?.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });

  container.addEventListener('pointermove', onPointerMove, { passive: true });
  container.addEventListener('pointerleave', onPointerLeave, { passive: true });

  const cleanup = () => {
    clearPairs();
    onPointerLeave();
    ro?.disconnect();
    mo?.disconnect();
    container.removeEventListener('pointermove', onPointerMove);
    container.removeEventListener('pointerleave', onPointerLeave);
  };
  cleanup.refresh = measureAndLink;
  return cleanup;
}

// ── 5. Damped Horizontal Invalid Shake & Subtle Page Lean ───────────────────

const activeTransientTransforms = new WeakMap();

function beginTransientMotion(el) {
  const existing = activeTransientTransforms.get(el);
  if (existing) {
    unscheduleDriver(existing.driver);
    existing.resolve();
    return existing.base;
  }
  return {
    transform: el.style.transform ?? '',
    position: el.style.position ?? '',
    left: el.style.left ?? '',
    top: el.style.top ?? '',
  };
}

function restoreTransientMotion(el, base) {
  el.style.transform = base.transform;
  el.style.position = base.position;
  el.style.left = base.left;
  el.style.top = base.top;
}

function ensureRelativeWithoutStackingContext(el) {
  if (typeof window.getComputedStyle === 'function') {
    const pos = window.getComputedStyle(el).position;
    if (pos === 'static') {
      // position: relative with z-index: auto does NOT create a stacking context (CSS 2.1),
      // keeping descendant z-index: 2 WebGL2 glass text cleanly above the z-index: 1 canvas.
      el.style.position = 'relative';
    }
  } else if (!el.style.position) {
    el.style.position = 'relative';
  }
}

/**
 * Triggers a damped harmonic horizontal shake (e.g., invalid input feedback).
 * Cancels any in-flight shake/lean on the same element so rapid re-triggers never stick,
 * and avoids CSS `transform` when `el` wraps active WebGL2 surfaces so text is never occluded.
 * Instant no-op under `prefers-reduced-motion`.
 *
 * @param {HTMLElement} el
 * @param {{ amplitude?: number, stiffness?: number, damping?: number }} [opts]
 * @returns {Promise<void>}
 */
export function triggerShake(el, opts = {}) {
  if (!isBrowser || !el || prefersReducedMotion()) return Promise.resolve();

  const base = beginTransientMotion(el);
  const hasWebglDescendant = Boolean(el.querySelector?.('[data-glg-webgl-active="true"]'));
  if (hasWebglDescendant) {
    ensureRelativeWithoutStackingContext(el);
  }

  const amplitude = opts.amplitude ?? 9;
  const spring = createSpring(0, {
    stiffness: opts.stiffness ?? 920,
    damping: opts.damping ?? 18,
    mass: 1,
    precision: 0.08,
  });
  spring.impulse(amplitude * 44);

  return new Promise((resolve) => {
    const entry = { base, driver: null, resolve };
    const driver = (dt) => {
      const res = spring.step(dt);
      if (res.settled) {
        if (activeTransientTransforms.get(el) === entry) {
          activeTransientTransforms.delete(el);
          restoreTransientMotion(el, base);
        }
        getOpticalEngine().requestRender();
        resolve();
        return false;
      }
      if (hasWebglDescendant) {
        el.style.left = `${res.value.toFixed(2)}px`;
      } else {
        el.style.transform = `${base.transform ? `${base.transform} ` : ''}translateX(${res.value.toFixed(2)}px)`;
      }
      getOpticalEngine().requestRender();
      return true;
    };
    entry.driver = driver;
    activeTransientTransforms.set(el, entry);
    scheduleDriver(driver);
  });
}

// ── 6. Subtle Page Lean (Toast Arrival / Edge Bounce) ────────────────────────

/**
 * Triggers a subtle spring-damped lean on a page container (e.g., when a toast arrives).
 * Uses stacking-context-free relative `left`/`top` nudging instead of CSS `transform` so
 * descendant WebGL2 glass surfaces (`z-index: 2`) are NEVER trapped behind the `z-index: 1`
 * WebGL2 overlay canvas. Cancels any in-flight lean/shake cleanly and disables under
 * `prefers-reduced-motion`.
 *
 * @param {HTMLElement | null} [el=document.body]
 * @param {'left' | 'right' | 'up' | 'down'} [dir='right']
 * @param {number} [strength=1]
 * @returns {Promise<void>}
 */
export function triggerPageLean(el = isBrowser ? document.body : null, dir = 'right', strength = 1) {
  if (!isBrowser || !el || prefersReducedMotion()) return Promise.resolve();

  const base = beginTransientMotion(el);
  // Restore any prior transform untouched and nudge via relative left/top (zero stacking context!)
  el.style.transform = base.transform;
  ensureRelativeWithoutStackingContext(el);

  const scale = currentPreset === 'quick' ? 0.35 : currentPreset === 'calibrated' ? 0.55 : 1.0;
  const amp = Math.max(0.1, Math.min(2, strength)) * scale;
  const spring = createSpring(0, {
    stiffness: 260,
    damping: 22,
    mass: 1,
    precision: 0.04,
  });
  spring.impulse(amp * 34);

  const signX = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
  const signY = dir === 'up' ? -1 : dir === 'down' ? 1 : 0;

  return new Promise((resolve) => {
    const entry = { base, driver: null, resolve };
    const driver = (dt) => {
      const res = spring.step(dt);
      if (res.settled) {
        if (activeTransientTransforms.get(el) === entry) {
          activeTransientTransforms.delete(el);
          restoreTransientMotion(el, base);
        }
        getOpticalEngine().requestRender();
        resolve();
        return false;
      }
      if (signX !== 0) el.style.left = `${(signX * res.value * 0.45).toFixed(2)}px`;
      if (signY !== 0) el.style.top = `${(signY * res.value * 0.35).toFixed(2)}px`;
      getOpticalEngine().requestRender();
      return true;
    };
    entry.driver = driver;
    activeTransientTransforms.set(el, entry);
    scheduleDriver(driver);
  });
}

// ── 7. Travelling Refractive Glass Lens (Tabs / Segmented Controls) ──────────

/**
 * Attaches a spring-driven travelling refractive glass lens pill to a tablist / radio group.
 * Supports velocity-proportional liquid stretch, WebGL2 surface tracking, and Arrow/Home/End keys.
 *
 * @param {HTMLElement} container
 * @param {{ optical?: boolean }} [opts]
 * @returns {() => void} cleanup
 */
export function attachTravellingLens(container, opts = {}) {
  if (!isBrowser || !container) return () => {};

  let lens = container.querySelector(':scope > .glg-tabs-lens');
  if (!lens) {
    lens = document.createElement('span');
    lens.className = 'glg-tabs-lens';
    lens.setAttribute('aria-hidden', 'true');
    container.prepend(lens);
  }

  let surfaceHandle = null;
  if (opts.optical !== false) {
    surfaceHandle = getOpticalEngine().registerSurface(lens, { variant: 'lens' });
  }

  const getActive = () =>
    container.querySelector('[aria-selected="true"], [aria-checked="true"], [data-active="true"]');

  let xSpring = createSpring(0, SPRING_PRESETS[currentPreset].spatial);
  let wSpring = createSpring(0, SPRING_PRESETS[currentPreset].spatial);
  let running = false;

  const stepLens = (dt) => {
    const rx = xSpring.step(dt);
    const rw = wSpring.step(dt);

    container.style.setProperty('--glg-lens-x', `${rx.value.toFixed(2)}px`);
    container.style.setProperty('--glg-lens-w', `${Math.max(0, rw.value).toFixed(2)}px`);

    // Subtle liquid horizontal stretch proportional to glide velocity
    if (surfaceHandle && !prefersReducedMotion()) {
      const stretchX = Math.min(0.14, Math.abs(rx.velocity) * 0.00018);
      surfaceHandle.setStretch(stretchX, -stretchX * 0.45);
    }
    getOpticalEngine().requestRender();

    if (rx.settled && rw.settled) {
      lens.style.willChange = '';
      if (lens.dataset) delete lens.dataset.glgAnimating;
      if (surfaceHandle) surfaceHandle.setStretch(0, 0);
      running = false;
      return false;
    }
    return true;
  };

  const sync = (immediate = false) => {
    const active = getActive();
    if (!active) {
      lens.style.opacity = '0';
      return;
    }
    const cRect = container.getBoundingClientRect();
    const aRect = active.getBoundingClientRect();
    const x = aRect.left - cRect.left - container.clientLeft;
    const w = aRect.width;
    lens.style.opacity = '1';

    if (immediate || prefersReducedMotion()) {
      xSpring.jump(x);
      wSpring.jump(w);
      lens.style.transition = 'none';
      container.style.setProperty('--glg-lens-x', `${x.toFixed(2)}px`);
      container.style.setProperty('--glg-lens-w', `${w.toFixed(2)}px`);
      lens.getBoundingClientRect();
      lens.style.transition = '';
      getOpticalEngine().requestRender();
      return;
    }

    // Drive smooth spring glide directly via JS for exact velocity stretch + WebGL sync
    lens.style.transition = 'opacity var(--glg-dur-effects-fast) var(--glg-spring-effects-fast)';
    xSpring.set(x);
    wSpring.set(w);
    if (!running) {
      running = true;
      lens.style.willChange = 'transform';
      if (lens.dataset) lens.dataset.glgAnimating = 'true';
      scheduleDriver(stepLens);
    }
  };

  sync(true);

  const unsubPreset = onMotionPresetChange(() => {
    const sp = SPRING_PRESETS[currentPreset].spatial;
    xSpring = createSpring(xSpring.value, sp);
    wSpring = createSpring(wSpring.value, sp);
  });

  const observer =
    typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => sync(false))
      : null;
  observer?.observe(container, {
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-selected', 'aria-checked', 'data-active'],
  });

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => sync(true)) : null;
  ro?.observe(container);

  const onKeyDown = (e) => {
    const tabs = Array.from(container.querySelectorAll('[role="tab"], [role="radio"]')).filter(
      (t) => !t.disabled && t.getAttribute('aria-disabled') !== 'true'
    );
    if (!tabs.length) return;
    const idx = tabs.indexOf(document.activeElement);
    if (idx === -1) return;

    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;

    if (next !== -1) {
      e.preventDefault();
      tabs[next].focus();
      tabs[next].click();
    }
  };
  container.addEventListener('keydown', onKeyDown);

  return () => {
    unscheduleDriver(stepLens);
    unsubPreset();
    observer?.disconnect();
    ro?.disconnect();
    container.removeEventListener('keydown', onKeyDown);
    lens.style.willChange = '';
    if (lens.dataset) delete lens.dataset.glgAnimating;
    surfaceHandle?.destroy();
  };
}
