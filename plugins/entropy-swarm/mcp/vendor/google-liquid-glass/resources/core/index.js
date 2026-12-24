/**
 * Google Liquid Glass — Unified Tiered Optical & Fluid Physics Core
 *
 * Zero-dependency ES module barrel exporting:
 *  - Tier 1 Shared WebGL2 SDF Lens Engine (`webgl-engine.js`)
 *  - Live DOM Backdrop Snapshotter + CSS Painter (`backdrop-snapshot.js`, `css-backdrop-paint.js`)
 *  - Tier 2 Dynamic SDF SVG & Tier 3 Calibrated CSS Fallbacks (`svg-sdf-fallback.js`)
 *  - Full Fluid Physics by Default + Springs & Cohesion (`physics.js`)
 *  - Perceptual M3 Dynamic Color Seed Generator (`dynamic-color.js`)
 *  - Shared Zero-Dependency ARIA & Focus Core (`a11y.js`)
 *  - Declarative Auto-Initializer (`initGoogleLiquidGlass`)
 *
 * Building an app? Call `mountGlass()` from `../components/index.js`: it starts this core, mounts the
 * components, and keeps up with DOM that any framework or server renders later.
 */

export {
  prefersReducedMotion,
  prefersReducedTransparency,
  onPreferenceChange,
  createFocusTrap,
  attachRovingTabindex,
  attachDismissable,
  announce,
  uid,
} from './a11y.js';

export {
  GOOGLE_SEED_PRESETS,
  generateM3Palette,
  applyDynamicSeed,
  contrastRatio,
  relativeLuminance,
  hexToRgb,
  rgbToHex,
} from './dynamic-color.js';

export {
  createBackdropSnapshotter,
  getBackdropSnapshotter,
  invalidateBackdrop,
  sampleElementBackdrop,
} from './backdrop-snapshot.js';

export { resolveCssColor } from './css-backdrop-paint.js';

export {
  detectOpticalTier,
  setOpticalTier,
  getOpticalTier,
  getRequestedOpticalTier,
  onOpticalTierChange,
  applySvgSdfFilter,
  bakeSdfDisplacementPng,
  supportsBackdropUrlFilter,
  supportsWebGL2,
} from './svg-sdf-fallback.js';

export {
  getOpticalEngine,
  registerGlassSurface,
  linkGlassPair,
  setOpticalConfig,
  getOpticalConfig,
  getEngineStats,
} from './webgl-engine.js';

export {
  SPRING_PRESETS,
  createSpring,
  setMotionPreset,
  getMotionPreset,
  onMotionPresetChange,
  attachFluidPhysics,
  hasFluidPhysics,
  attachCohesionGroup,
  triggerShake,
  triggerPageLean,
  attachGlassRipple,
  attachSpecularRim,
  attachTravellingLens,
} from './physics.js';

import { applyDynamicSeed } from './dynamic-color.js';
import { invalidateBackdrop } from './backdrop-snapshot.js';
import { setOpticalTier } from './svg-sdf-fallback.js';
import { getOpticalEngine, registerGlassSurface, setOpticalConfig } from './webgl-engine.js';
import {
  attachCohesionGroup,
  attachFluidPhysics,
  attachGlassRipple,
  attachSpecularRim,
  attachTravellingLens,
  hasFluidPhysics,
  setMotionPreset,
} from './physics.js';

const AUTO_SURFACE_SELECTOR = [
  '[data-glg-surface]',
  '[data-glg-refract]',
  '.glg-glass-clear',
  '.glg-glass-tinted',
  '.glg-glass-card',
  '.glg-glass-overlay',
  '.glg-glass-bar',
  '.glg-btn-glass',
  '.glg-fab',
].join(',');

const FLUID_CONTROL_SELECTOR = '.glg-btn-glass, .glg-fab';

/** Everything the core can bind, so callers can skip DOM that contains none of it. */
export const GLASS_BINDING_SELECTOR = [
  AUTO_SURFACE_SELECTOR,
  '[data-glg-fluid]',
  '[data-glg-cohesion]',
  '[data-glg-ripple]',
  '[data-glg-tabs]',
  '[data-glg-specular]',
].join(',');

/** Applies page-wide engine settings. Returns a cleanup for the ones that must be undone. */
export function configureGlass(opts = {}) {
  const cleanups = [];
  const optics = { ...(opts.optics && typeof opts.optics === 'object' ? opts.optics : {}) };
  if (opts.powerPreference !== undefined) optics.powerPreference = opts.powerPreference;
  if (opts.pointerWakePad !== undefined) optics.pointerWakePad = opts.pointerWakePad;
  if (Object.keys(optics).length > 0) setOpticalConfig(optics);

  setOpticalTier(opts.tier || 'auto');
  setMotionPreset(opts.preset || 'fluid');
  if (opts.seed) cleanups.push(applyDynamicSeed(opts.seed).cleanup);
  if (opts.destroyEngineOnCleanup) cleanups.push(() => getOpticalEngine().destroy());
  return () => cleanups.splice(0).forEach((fn) => fn());
}

/**
 * Binds declarative glass primitives and remembers what belongs to which element, so DOM that comes
 * and goes can be bound and torn down piece by piece.
 *
 * `bind(root)` includes `root` itself and skips elements that are already bound or already managed
 * by a component, so calling it repeatedly is safe.
 *
 * @param {{ registerSurfaces?: boolean, fluidControls?: boolean }} [opts]
 */
export function createGlassScope(opts = {}) {
  const cleanups = new Map(); // Element -> Array<() => void>
  const surfaces = new Set();

  const own = (el, fn) => {
    const list = cleanups.get(el);
    if (list) list.push(fn);
    else cleanups.set(el, [fn]);
  };

  const release = (el) => {
    const list = cleanups.get(el);
    if (!list) return;
    cleanups.delete(el);
    surfaces.delete(el);
    for (let i = list.length - 1; i >= 0; i -= 1) {
      try {
        list[i]();
      } catch {
        // Isolate teardown errors
      }
    }
  };

  const bind = (root) => {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const known = new Set(cleanups.keys());
    const each = (selector, fn) => {
      const matches = Array.from(root.querySelectorAll(selector));
      if (root.matches?.(selector)) matches.unshift(root);
      for (const el of matches) if (!known.has(el)) fn(el);
    };
    const engine = getOpticalEngine();
    let registered = 0;

    // 1. Register declarative glass surfaces (guarding against nested glass-on-glass)
    if (opts.registerSurfaces !== false) {
      each(AUTO_SURFACE_SELECTOR, (el) => {
        if (el.getAttribute('data-glg-surface') === 'off' || engine.getSurfaceForElement(el)) return;
        if (!el.hasAttribute('data-glg-allow-nested')) {
          for (let p = el.parentElement; p; p = p.parentElement) if (surfaces.has(p)) return;
        }
        surfaces.add(el);
        registered += 1;
        const handle = registerGlassSurface(el, {
          refractMode: el.getAttribute('data-glg-refract') || undefined,
        });
        own(el, () => handle.destroy());
      });
    }

    // 2. Attach full fluid physics to opted-in or glass control elements
    const fluidBound = new Set();
    each(opts.fluidControls !== false ? `[data-glg-fluid], ${FLUID_CONTROL_SELECTOR}` : '[data-glg-fluid]', (el) => {
      if (el.getAttribute('data-glg-fluid') === 'false' || hasFluidPhysics(el)) return;
      fluidBound.add(el);
      own(el, attachFluidPhysics(el));
    });

    // 3. Attach < 6px neighbor cohesion melting groups
    each('[data-glg-cohesion]', (el) => own(el, attachCohesionGroup(el)));

    // 4. Attach refractive ripples (fluid physics already brings its own)
    each('[data-glg-ripple]', (el) => {
      if (!fluidBound.has(el)) own(el, attachGlassRipple(el));
    });

    // 5. Attach travelling glass lens tabs
    each('[data-glg-tabs]', (el) => own(el, attachTravellingLens(el)));

    // 6. Attach cursor specular rim highlights
    each('[data-glg-specular]', (el) => {
      if (!fluidBound.has(el)) own(el, attachSpecularRim(el));
    });

    if (registered > 0) invalidateBackdrop(false);
  };

  return {
    bind,
    own,
    release,
    /** Tears down everything bound to elements that have left the document. */
    prune() {
      for (const el of Array.from(cleanups.keys())) if (!el.isConnected) release(el);
    },
    destroy() {
      for (const el of Array.from(cleanups.keys()).reverse()) release(el);
    },
  };
}

/**
 * Auto-initializes the Google Liquid Glass optical engine, motion preset, optional dynamic
 * color seed, and all declarative interactive primitives currently under `root`.
 *
 * Elements rendered later are not picked up; `mountGlass()` in `../components/index.js` handles both.
 * Returns an idempotent teardown function safe for SPA unmounts and React StrictMode.
 *
 * @param {Document | HTMLElement} [root=document]
 * @param {{
 *   tier?: 'auto' | 'webgl2' | 'svg' | 'css',
 *   preset?: 'fluid' | 'calibrated' | 'quick',
 *   seed?: string,
 *   optics?: Record<string, any>,
 *   powerPreference?: 'low-power' | 'default' | 'high-performance',
 *   pointerWakePad?: number,
 *   destroyEngineOnCleanup?: boolean,
 *   registerSurfaces?: boolean,
 *   fluidControls?: boolean,
 * }} [opts]
 * @returns {() => void} cleanup function
 */
export function initGoogleLiquidGlass(
  root = typeof document !== 'undefined' ? document : null,
  opts = {}
) {
  const stopConfig = configureGlass(opts);
  const scope = createGlassScope(opts);
  scope.bind(root);

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    scope.destroy();
    stopConfig();
  };
}
