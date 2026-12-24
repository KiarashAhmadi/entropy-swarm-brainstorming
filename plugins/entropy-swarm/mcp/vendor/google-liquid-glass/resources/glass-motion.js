/**
 * Google Liquid Glass — Backwards-Compatible Motion & Optical Runtime Shim
 *
 * Re-exports the full Tiered Optical & Fluid Physics Core from `./core/index.js`
 * so existing imports of `resources/glass-motion.js` continue working seamlessly
 * with WebGL2 refraction, Dynamic SDF SVG fallback, fluid physics, Dynamic Color,
 * and shared ARIA primitives.
 */

export * from './core/index.js';
