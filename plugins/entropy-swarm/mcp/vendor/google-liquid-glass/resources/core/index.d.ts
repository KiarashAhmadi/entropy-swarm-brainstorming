/**
 * Type declarations for the Google Liquid Glass core. The engine itself is plain JavaScript; these
 * let strict TypeScript projects import it without `allowJs` or custom module shims.
 */

export type Cleanup = () => void;
export type OpticalTier = 'webgl2' | 'svg' | 'css' | 'solid';
export type OpticalTierRequest = 'auto' | 'webgl2' | 'svg' | 'css';
export type MotionPreset = 'fluid' | 'calibrated' | 'quick';
export type GlassVariant = 'clear' | 'tinted' | 'card' | 'overlay' | 'bar' | 'lens';
export type GlassTone = 'light' | 'dark';

export interface OpticalConfig {
  refraction: number;
  dispersion: number;
  blur: number;
  specular: number;
  ambientMirror: number;
  ior: number;
  adaptiveTone: boolean;
  maxSurfaces: number;
  powerPreference: 'low-power' | 'default' | 'high-performance';
  pointerWakePad: number;
}

export interface GlassOptions {
  /** Leave at `'auto'`: the engine picks the best tier each browser supports. */
  tier?: OpticalTierRequest;
  /** `'fluid'` by default; `'calibrated'` for dense productivity tools. */
  preset?: MotionPreset;
  /** Brand seed hex or a `GOOGLE_SEED_PRESETS` key. */
  seed?: string;
  optics?: Partial<OpticalConfig>;
  powerPreference?: OpticalConfig['powerPreference'];
  pointerWakePad?: number;
  destroyEngineOnCleanup?: boolean;
  registerSurfaces?: boolean;
  fluidControls?: boolean;
}

export interface GlassPairOptions {
  k?: number;
  strength?: number;
  maxDistance?: number;
}

export interface GlassSurfaceOptions {
  variant?: GlassVariant;
  refract?: number;
  dispersion?: number;
  blur?: number;
  elevation?: number;
  borderRadius?: number;
  tint?: string | number[];
  tone?: GlassTone | 'auto';
  adaptiveTone?: boolean;
  cssOnly?: boolean;
  refractMode?: string;
}

export interface GlassSurfaceHandle {
  id: string;
  update(options?: GlassSurfaceOptions | Record<string, unknown>): void;
  setPair(other: HTMLElement | GlassSurfaceHandle | string | null, options?: GlassPairOptions): void;
  setStretch(x?: number, y?: number): void;
  pulse(
    xOrOptions?: number | { clientX?: number; clientY?: number; x?: number; y?: number; duration?: number },
    y?: number
  ): void;
  setTone(tone: GlassTone | 'auto'): void;
  destroy(): void;
}

export interface EngineStats {
  tier: OpticalTier;
  requestedTier: OpticalTierRequest;
  webglSupported: boolean;
  contextCount: number;
  surfaceCount: number;
  visibleCount: number;
  pairCount: number;
  /** Surfaces the shared canvas could not composite, drawn per element instead. */
  fallbackCount: number;
  isIdle: boolean;
  rafActive: boolean;
  framesRendered: number;
  backdropVersion: number;
  config: OpticalConfig;
}

export interface SpringConfig {
  stiffness?: number;
  damping?: number;
  mass?: number;
  precision?: number;
  onUpdate?: (value: number, velocity: number) => void;
  onRest?: (value: number) => void;
}

export interface Spring {
  readonly value: number;
  readonly velocity: number;
  readonly target: number;
  get(): number;
  set(target: number, options?: { immediate?: boolean }): void;
  to(target: number, options?: { immediate?: boolean }): void;
  impulse(velocity: number): void;
  jump(value: number): void;
  snap(value: number): void;
  step(seconds?: number): { value: number; velocity: number; settled: boolean };
  isSettled(): boolean;
  subscribe(fn: (value: number, velocity: number) => void): Cleanup;
  stop(): void;
  destroy(): void;
}

export interface FluidOptions {
  pull?: boolean;
  swell?: boolean;
  press?: boolean;
  morphRadius?: boolean;
  ripple?: boolean;
  strength?: number;
  surfaceHandle?: GlassSurfaceHandle;
}

export interface CohesionOptions {
  selector?: string;
  gapThreshold?: number;
  k?: number;
  maxDistance?: number;
  elasticAttract?: boolean;
}

export interface BackdropSample {
  luminance: number;
  tone: GlassTone;
  ambientRgb: [number, number, number];
  borderHex: string;
}

export interface BackdropSnapshotter {
  readonly canvas: HTMLCanvasElement | null;
  readonly version: number;
  readonly scale: number;
  capture(): number;
  invalidate(immediate?: boolean): number;
  subscribe(fn: (snapshotter: BackdropSnapshotter) => void): Cleanup;
  sampleElementBackdrop(el: Element): BackdropSample;
  destroy(): void;
  [key: string]: any;
}

export interface GlassScope {
  bind(root: Document | Element | null): void;
  own(el: Element, cleanup: Cleanup): void;
  release(el: Element): void;
  prune(): void;
  destroy(): void;
}

// Startup
export function initGoogleLiquidGlass(root?: Document | HTMLElement | null, options?: GlassOptions): Cleanup;
export function configureGlass(options?: GlassOptions): Cleanup;
export function createGlassScope(options?: Pick<GlassOptions, 'registerSurfaces' | 'fluidControls'>): GlassScope;
export const GLASS_BINDING_SELECTOR: string;

// Accessibility
export function prefersReducedMotion(): boolean;
export function prefersReducedTransparency(): boolean;
export function onPreferenceChange(
  fn: (state: { reducedMotion: boolean; reducedTransparency: boolean; colorScheme: GlassTone }) => void
): Cleanup;
export function createFocusTrap(container: HTMLElement, options?: Record<string, any>): any;
export function attachRovingTabindex(container: HTMLElement, selector: string, options?: Record<string, any>): Cleanup;
export function attachDismissable(el: HTMLElement, onDismiss: (reason?: string) => void, options?: Record<string, any>): Cleanup;
export function announce(message: string, politeness?: 'polite' | 'assertive'): void;
export function uid(prefix?: string): string;

// Color
export const GOOGLE_SEED_PRESETS: Readonly<
  Record<'googleBlue' | 'geminiViolet' | 'emerald' | 'amber' | 'crimson' | 'teal', string>
>;
export function generateM3Palette(seed?: string): any;
export function applyDynamicSeed(seed: string, root?: HTMLElement | null): { palette: any; cleanup: Cleanup };
export function contrastRatio(hexA: string, hexB: string): number;
export function relativeLuminance(hex: string): number;
export function hexToRgb(hex: string): [number, number, number];
export function rgbToHex(r: number, g: number, b: number): string;
export function resolveCssColor(color: string): [number, number, number, number] | null;

// Backdrop
export function createBackdropSnapshotter(options?: Record<string, any>): BackdropSnapshotter;
export function getBackdropSnapshotter(): BackdropSnapshotter;
export function invalidateBackdrop(immediate?: boolean): number;
export function sampleElementBackdrop(el: Element | null): BackdropSample;

// Optical tiers
export function detectOpticalTier(): OpticalTier;
export function setOpticalTier(tier?: OpticalTierRequest): OpticalTier;
export function getOpticalTier(): OpticalTier;
export function getRequestedOpticalTier(): OpticalTierRequest;
export function onOpticalTierChange(fn: (tier: OpticalTier, requested: OpticalTierRequest) => void): Cleanup;
export function applySvgSdfFilter(el: HTMLElement, options?: Record<string, any>): Cleanup;
export function bakeSdfDisplacementPng(
  width: number,
  height: number,
  radius: number,
  options?: Record<string, any>
): { dataUrl: string; width: number; height: number; scale: number } | null;
export function supportsBackdropUrlFilter(): boolean;
export function supportsWebGL2(): boolean;

// Engine
export function getOpticalEngine(): any;
export function registerGlassSurface(el: HTMLElement | null, options?: GlassSurfaceOptions | Record<string, unknown>): GlassSurfaceHandle;
export function linkGlassPair(
  a: HTMLElement | GlassSurfaceHandle | string,
  b: HTMLElement | GlassSurfaceHandle | string,
  options?: GlassPairOptions
): Cleanup;
export function setOpticalConfig(config: Partial<OpticalConfig>): OpticalConfig;
export function getOpticalConfig(): OpticalConfig;
export function getEngineStats(): EngineStats;

// Motion
export const SPRING_PRESETS: Readonly<Record<MotionPreset, any>>;
export function createSpring(initial?: number, config?: string | SpringConfig): Spring;
export function setMotionPreset(preset?: MotionPreset): MotionPreset;
export function getMotionPreset(): MotionPreset;
export function onMotionPresetChange(fn: (preset: MotionPreset) => void): Cleanup;
export function attachFluidPhysics(el: HTMLElement, options?: FluidOptions): Cleanup;
export function hasFluidPhysics(el: Element): boolean;
export function attachCohesionGroup(container: HTMLElement, options?: CohesionOptions): Cleanup & { refresh?: () => void };
export function triggerShake(
  el: HTMLElement,
  options?: { amplitude?: number; stiffness?: number; damping?: number }
): Promise<void>;
export function triggerPageLean(
  el?: HTMLElement | null,
  direction?: 'left' | 'right' | 'up' | 'down',
  strength?: number
): Promise<void>;
export function attachGlassRipple(el: HTMLElement): Cleanup;
export function attachSpecularRim(el: HTMLElement): Cleanup;
export function attachTravellingLens(container: HTMLElement, options?: { optical?: boolean }): Cleanup;
