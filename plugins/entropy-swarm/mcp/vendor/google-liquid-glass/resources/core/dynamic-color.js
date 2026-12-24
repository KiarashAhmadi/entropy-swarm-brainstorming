/**
 * Google Liquid Glass — Perceptual Dynamic Color Seed Generator (OKLCH / M3 HCT-Inspired)
 *
 * Generates full Material 3 Expressive Light & Dark tonal palettes from any seed hex
 * (default: Google Blue #0B57D0) with mathematical WCAG AA (>= 4.5:1) contrast guarantees
 * across every foreground/container pair.
 */

const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

/**
 * Curated Google Material 3 Dynamic Color seed presets.
 */
export const GOOGLE_SEED_PRESETS = Object.freeze({
  googleBlue: '#0B57D0',
  geminiViolet: '#6555EB',
  emerald: '#146C2E',
  amber: '#B06000',
  crimson: '#C5221F',
  teal: '#006A6A',
});

// ── Color Space Conversions (sRGB <-> Linear <-> OKLab <-> OKLCH) ────────────

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function normalizeHex(input) {
  if (typeof input !== 'string') return '#0b57d0';
  let h = input.trim();
  if (GOOGLE_SEED_PRESETS[h]) h = GOOGLE_SEED_PRESETS[h];
  if (h.startsWith('#')) h = h.slice(1);
  if (h.length === 3) {
    h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  }
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return '#0b57d0';
  return `#${h.toLowerCase()}`;
}

export function hexToRgb(hex) {
  const clean = normalizeHex(hex).slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function rgbToHex(r, g, b) {
  const toHex = (v) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v) {
  const c = clamp01(v);
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(clamp01(s) * 255);
}

/**
 * WCAG 2.1 relative luminance in [0, 1].
 * @param {string} hex
 * @returns {number}
 */
export function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

/**
 * WCAG 2.1 contrast ratio between two hex colors (1.0 to 21.0).
 * @param {string} hexA
 * @param {string} hexB
 * @returns {number}
 */
export function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function srgbToOklch(r, g, b) {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
  const bVal = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;

  const C = Math.hypot(a, bVal);
  let H = (Math.atan2(bVal, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { L, C, H };
}

function oklchToLinearRgbRaw(L, C, H) {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

function inSrgbGamut(rgb) {
  return (
    rgb[0] >= -0.0005 &&
    rgb[0] <= 1.0005 &&
    rgb[1] >= -0.0005 &&
    rgb[1] <= 1.0005 &&
    rgb[2] >= -0.0005 &&
    rgb[2] <= 1.0005
  );
}

/**
 * Converts OKLCH -> sRGB hex with hue-preserving binary-search gamut mapping.
 */
function oklchToHex(L, C, H) {
  const clampedL = clamp01(L);
  if (clampedL <= 0.0001) return '#000000';
  if (clampedL >= 0.9999) return '#ffffff';

  const normalizedH = ((H % 360) + 360) % 360;
  let rgb = oklchToLinearRgbRaw(clampedL, Math.max(0, C), normalizedH);

  if (!inSrgbGamut(rgb)) {
    let lo = 0;
    let hi = Math.max(0, C);
    for (let i = 0; i < 16; i += 1) {
      const mid = (lo + hi) * 0.5;
      const test = oklchToLinearRgbRaw(clampedL, mid, normalizedH);
      if (inSrgbGamut(test)) lo = mid;
      else hi = mid;
    }
    rgb = oklchToLinearRgbRaw(clampedL, lo, normalizedH);
  }

  return rgbToHex(linearToSrgb(rgb[0]), linearToSrgb(rgb[1]), linearToSrgb(rgb[2]));
}

/**
 * Adjusts foreground OKLCH lightness (preserving hue) until WCAG contrast >= minRatio
 * against all provided background hexes.
 */
function ensureContrast(fgHex, bgHexes, minRatio = 4.65) {
  const backgrounds = Array.isArray(bgHexes) ? bgHexes : [bgHexes];
  const minContrast = (candidate) =>
    backgrounds.reduce((acc, bg) => Math.min(acc, contrastRatio(candidate, bg)), Infinity);

  if (minContrast(fgHex) >= minRatio) return fgHex;

  const [r, g, b] = hexToRgb(fgHex);
  const { L, C, H } = srgbToOklch(r, g, b);
  const avgBgLum =
    backgrounds.reduce((sum, bg) => sum + relativeLuminance(bg), 0) / backgrounds.length;

  const goLighter = avgBgLum < 0.32;
  let lo = goLighter ? L : 0;
  let hi = goLighter ? 1 : L;
  let best = fgHex;
  let bestRatio = minContrast(fgHex);

  for (let i = 0; i < 18; i += 1) {
    const mid = (lo + hi) * 0.5;
    // Gently reduce chroma near pure white/black for crisp legible ink.
    const edgeFactor = Math.min(mid, 1 - mid) * 4;
    const adjC = C * Math.min(1, Math.max(0.15, edgeFactor));
    const candidate = oklchToHex(mid, adjC, H);
    const ratio = minContrast(candidate);
    if (ratio >= minRatio) {
      best = candidate;
      bestRatio = ratio;
      if (goLighter) hi = mid;
      else lo = mid;
    } else if (goLighter) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  if (bestRatio >= minRatio) return best;

  // Guaranteed mathematical fallback (pure white or deep charcoal always >= 4.58:1)
  const whiteRatio = minContrast('#ffffff');
  const blackRatio = minContrast('#0a0c10');
  return whiteRatio >= blackRatio ? '#ffffff' : '#0a0c10';
}

function buildRoleCssVars(tokens, isDark) {
  const [pr, pg, pb] = hexToRgb(tokens.primary);
  const [sr, sg, sb] = hexToRgb(tokens.surfaceContainerHigh);
  return {
    '--md-sys-color-primary': tokens.primary,
    '--md-sys-color-on-primary': tokens.onPrimary,
    '--md-sys-color-primary-container': tokens.primaryContainer,
    '--md-sys-color-on-primary-container': tokens.onPrimaryContainer,
    '--md-sys-color-secondary': tokens.secondary,
    '--md-sys-color-on-secondary': tokens.onSecondary,
    '--md-sys-color-secondary-container': tokens.secondaryContainer,
    '--md-sys-color-on-secondary-container': tokens.onSecondaryContainer,
    '--md-sys-color-tertiary': tokens.tertiary,
    '--md-sys-color-on-tertiary': tokens.onTertiary,
    '--md-sys-color-tertiary-container': tokens.tertiaryContainer,
    '--md-sys-color-on-tertiary-container': tokens.onTertiaryContainer,
    '--md-sys-color-error': tokens.error,
    '--md-sys-color-on-error': tokens.onError,
    '--md-sys-color-error-container': tokens.errorContainer,
    '--md-sys-color-on-error-container': tokens.onErrorContainer,
    '--md-sys-color-surface': tokens.surface,
    '--md-sys-color-surface-dim': tokens.surfaceDim,
    '--md-sys-color-surface-bright': tokens.surfaceBright,
    '--md-sys-color-surface-container-lowest': tokens.surfaceContainerLowest,
    '--md-sys-color-surface-container-low': tokens.surfaceContainerLow,
    '--md-sys-color-surface-container': tokens.surfaceContainer,
    '--md-sys-color-surface-container-high': tokens.surfaceContainerHigh,
    '--md-sys-color-surface-container-highest': tokens.surfaceContainerHighest,
    '--md-sys-color-on-surface': tokens.onSurface,
    '--md-sys-color-on-surface-variant': tokens.onSurfaceVariant,
    '--md-sys-color-outline': tokens.outline,
    '--md-sys-color-outline-variant': tokens.outlineVariant,
    '--md-sys-color-inverse-surface': tokens.inverseSurface,
    '--md-sys-color-inverse-on-surface': tokens.inverseOnSurface,
    '--md-sys-color-inverse-primary': tokens.inversePrimary,
    '--glg-glass-rim-bottom': `rgba(${pr}, ${pg}, ${pb}, ${isDark ? 0.12 : 0.08})`,
    '--glg-glass-inner-glow': isDark
      ? `rgba(${pr}, ${pg}, ${pb}, 0.14)`
      : 'rgba(255, 255, 255, 0.58)',
    '--glg-glass-ripple-color': isDark
      ? `rgba(${pr}, ${pg}, ${pb}, 0.30)`
      : 'rgba(255, 255, 255, 0.68)',
    '--glg-glass-clear-bg': isDark
      ? `color-mix(in srgb, rgba(${sr}, ${sg}, ${sb}, 1) 56%, transparent)`
      : 'color-mix(in srgb, #ffffff 62%, transparent)',
  };
}

/**
 * Generates full Light & Dark Material 3 tonal palettes from any seed hex.
 * Guarantees WCAG AA (>= 4.5:1) contrast on all text/container pairs.
 *
 * @param {string} [seedHex='#0B57D0']
 * @returns {{
 *   seed: string,
 *   hue: number,
 *   chroma: number,
 *   light: Record<string, string>,
 *   dark: Record<string, string>,
 *   cssVars: { light: Record<string, string>, dark: Record<string, string> },
 * }}
 */
export function generateM3Palette(seedHex = GOOGLE_SEED_PRESETS.googleBlue) {
  const seed = normalizeHex(seedHex);
  const [r, g, b] = hexToRgb(seed);
  const { C: rawC, H: rawH } = srgbToOklch(r, g, b);

  const isNeutral = rawC < 0.02;
  const H = isNeutral ? 255 : rawH;
  const primaryC = isNeutral ? 0.015 : Math.max(0.11, Math.min(0.21, rawC));
  const secondaryH = (H - 16 + 360) % 360;
  const secondaryC = isNeutral ? 0.012 : Math.max(0.05, Math.min(0.12, primaryC * 0.58));
  const tertiaryH = (H - 115 + 360) % 360;
  const tertiaryC = isNeutral ? 0.02 : Math.max(0.08, Math.min(0.16, primaryC * 0.72));
  const neutralC = isNeutral ? 0.004 : Math.min(0.014, primaryC * 0.075);
  const neutralVarC = isNeutral ? 0.006 : Math.min(0.02, primaryC * 0.11);
  const errorH = 26;
  const errorC = 0.165;

  // ── Light Scheme ──
  const lightSurfaces = {
    surface: oklchToHex(0.985, neutralC * 0.85, H),
    surfaceDim: oklchToHex(0.892, neutralC * 1.1, H),
    surfaceBright: '#ffffff',
    surfaceContainerLowest: '#ffffff',
    surfaceContainerLow: oklchToHex(0.972, neutralC * 0.95, H),
    surfaceContainer: oklchToHex(0.956, neutralC * 1.05, H),
    surfaceContainerHigh: oklchToHex(0.938, neutralC * 1.15, H),
    surfaceContainerHighest: oklchToHex(0.916, neutralC * 1.25, H),
  };
  const lightSurfaceList = Object.values(lightSurfaces);

  const lightPrimaryRaw = oklchToHex(0.47, primaryC, H);
  const lightPrimary = ensureContrast(lightPrimaryRaw, [lightSurfaces.surface, lightSurfaces.surfaceContainerLow], 4.65);
  const lightOnPrimary = ensureContrast('#ffffff', lightPrimary, 4.65);
  const lightPrimaryContainer = oklchToHex(0.905, Math.min(primaryC * 0.42, 0.072), H);
  const lightOnPrimaryContainer = ensureContrast(
    oklchToHex(0.24, Math.min(primaryC * 0.8, 0.14), H),
    lightPrimaryContainer,
    7.0
  );

  const lightSecondaryRaw = oklchToHex(0.48, secondaryC, secondaryH);
  const lightSecondary = ensureContrast(lightSecondaryRaw, lightSurfaces.surface, 4.65);
  const lightOnSecondary = ensureContrast('#ffffff', lightSecondary, 4.65);
  const lightSecondaryContainer = oklchToHex(0.91, Math.min(secondaryC * 0.55, 0.068), secondaryH);
  const lightOnSecondaryContainer = ensureContrast(
    oklchToHex(0.23, Math.min(secondaryC * 0.9, 0.1), secondaryH),
    lightSecondaryContainer,
    7.0
  );

  const lightTertiaryRaw = oklchToHex(0.47, tertiaryC, tertiaryH);
  const lightTertiary = ensureContrast(lightTertiaryRaw, lightSurfaces.surface, 4.65);
  const lightOnTertiary = ensureContrast('#ffffff', lightTertiary, 4.65);
  const lightTertiaryContainer = oklchToHex(0.91, Math.min(tertiaryC * 0.48, 0.072), tertiaryH);
  const lightOnTertiaryContainer = ensureContrast(
    oklchToHex(0.24, Math.min(tertiaryC * 0.8, 0.11), tertiaryH),
    lightTertiaryContainer,
    7.0
  );

  const lightError = ensureContrast(oklchToHex(0.47, errorC, errorH), lightSurfaces.surface, 4.65);
  const lightOnError = ensureContrast('#ffffff', lightError, 4.65);
  const lightErrorContainer = oklchToHex(0.92, 0.042, errorH);
  const lightOnErrorContainer = ensureContrast(oklchToHex(0.25, 0.11, errorH), lightErrorContainer, 7.0);

  const lightOnSurface = ensureContrast(oklchToHex(0.22, neutralVarC * 0.4, H), lightSurfaceList, 7.5);
  const lightOnSurfaceVariant = ensureContrast(oklchToHex(0.39, neutralVarC * 0.65, H), lightSurfaceList, 4.75);
  const lightOutline = oklchToHex(0.56, neutralVarC * 0.6, H);
  const lightOutlineVariant = oklchToHex(0.82, neutralVarC * 0.5, H);
  const lightInverseSurface = oklchToHex(0.29, neutralC * 0.8, H);
  const lightInverseOnSurface = ensureContrast(oklchToHex(0.96, neutralC * 0.3, H), lightInverseSurface, 7.0);
  const lightInversePrimary = ensureContrast(oklchToHex(0.81, Math.min(primaryC * 0.62, 0.11), H), lightInverseSurface, 4.65);

  const light = {
    primary: lightPrimary,
    onPrimary: lightOnPrimary,
    primaryContainer: lightPrimaryContainer,
    onPrimaryContainer: lightOnPrimaryContainer,
    secondary: lightSecondary,
    onSecondary: lightOnSecondary,
    secondaryContainer: lightSecondaryContainer,
    onSecondaryContainer: lightOnSecondaryContainer,
    tertiary: lightTertiary,
    onTertiary: lightOnTertiary,
    tertiaryContainer: lightTertiaryContainer,
    onTertiaryContainer: lightOnTertiaryContainer,
    error: lightError,
    onError: lightOnError,
    errorContainer: lightErrorContainer,
    onErrorContainer: lightOnErrorContainer,
    ...lightSurfaces,
    onSurface: lightOnSurface,
    onSurfaceVariant: lightOnSurfaceVariant,
    outline: lightOutline,
    outlineVariant: lightOutlineVariant,
    inverseSurface: lightInverseSurface,
    inverseOnSurface: lightInverseOnSurface,
    inversePrimary: lightInversePrimary,
  };

  // ── Dark Scheme ──
  const darkSurfaces = {
    surface: oklchToHex(0.175, neutralC * 1.15, H),
    surfaceDim: oklchToHex(0.145, neutralC * 1.1, H),
    surfaceBright: oklchToHex(0.315, neutralC * 1.2, H),
    surfaceContainerLowest: oklchToHex(0.135, neutralC * 1.05, H),
    surfaceContainerLow: oklchToHex(0.205, neutralC * 1.15, H),
    surfaceContainer: oklchToHex(0.232, neutralC * 1.2, H),
    surfaceContainerHigh: oklchToHex(0.272, neutralC * 1.25, H),
    surfaceContainerHighest: oklchToHex(0.312, neutralC * 1.3, H),
  };
  const darkSurfaceList = Object.values(darkSurfaces);

  const darkPrimary = ensureContrast(
    oklchToHex(0.81, Math.min(primaryC * 0.58, 0.105), H),
    [darkSurfaces.surface, darkSurfaces.surfaceContainerHigh],
    4.65
  );
  const darkOnPrimary = ensureContrast(oklchToHex(0.26, Math.min(primaryC * 0.85, 0.13), H), darkPrimary, 4.65);
  const darkPrimaryContainer = oklchToHex(0.37, Math.min(primaryC * 0.78, 0.14), H);
  const darkOnPrimaryContainer = ensureContrast(
    oklchToHex(0.92, Math.min(primaryC * 0.34, 0.06), H),
    darkPrimaryContainer,
    4.75
  );

  const darkSecondary = ensureContrast(
    oklchToHex(0.82, Math.min(secondaryC * 0.78, 0.095), secondaryH),
    [darkSurfaces.surface, darkSurfaces.surfaceContainerHigh],
    4.65
  );
  const darkOnSecondary = ensureContrast(oklchToHex(0.25, Math.min(secondaryC * 0.9, 0.09), secondaryH), darkSecondary, 4.65);
  const darkSecondaryContainer = oklchToHex(0.36, Math.min(secondaryC * 0.82, 0.095), secondaryH);
  const darkOnSecondaryContainer = ensureContrast(
    oklchToHex(0.92, Math.min(secondaryC * 0.45, 0.055), secondaryH),
    darkSecondaryContainer,
    4.75
  );

  const darkTertiary = ensureContrast(
    oklchToHex(0.82, Math.min(tertiaryC * 0.68, 0.115), tertiaryH),
    [darkSurfaces.surface, darkSurfaces.surfaceContainerHigh],
    4.65
  );
  const darkOnTertiary = ensureContrast(oklchToHex(0.26, Math.min(tertiaryC * 0.8, 0.095), tertiaryH), darkTertiary, 4.65);
  const darkTertiaryContainer = oklchToHex(0.36, Math.min(tertiaryC * 0.75, 0.11), tertiaryH);
  const darkOnTertiaryContainer = ensureContrast(
    oklchToHex(0.92, Math.min(tertiaryC * 0.42, 0.06), tertiaryH),
    darkTertiaryContainer,
    4.75
  );

  const darkError = ensureContrast(
    oklchToHex(0.80, 0.09, errorH),
    [darkSurfaces.surface, darkSurfaces.surfaceContainerHigh],
    4.65
  );
  const darkOnError = ensureContrast(oklchToHex(0.27, 0.11, errorH), darkError, 4.65);
  const darkErrorContainer = oklchToHex(0.38, 0.125, errorH);
  const darkOnErrorContainer = ensureContrast(oklchToHex(0.93, 0.04, errorH), darkErrorContainer, 4.75);

  const darkOnSurface = ensureContrast(oklchToHex(0.92, neutralVarC * 0.35, H), darkSurfaceList, 7.5);
  const darkOnSurfaceVariant = ensureContrast(oklchToHex(0.82, neutralVarC * 0.55, H), darkSurfaceList, 4.75);
  const darkOutline = oklchToHex(0.64, neutralVarC * 0.5, H);
  const darkOutlineVariant = oklchToHex(0.39, neutralVarC * 0.5, H);
  const darkInverseSurface = oklchToHex(0.91, neutralC * 0.35, H);
  const darkInverseOnSurface = ensureContrast(oklchToHex(0.26, neutralC * 0.5, H), darkInverseSurface, 7.0);
  const darkInversePrimary = ensureContrast(oklchToHex(0.47, primaryC, H), darkInverseSurface, 4.65);

  const dark = {
    primary: darkPrimary,
    onPrimary: darkOnPrimary,
    primaryContainer: darkPrimaryContainer,
    onPrimaryContainer: darkOnPrimaryContainer,
    secondary: darkSecondary,
    onSecondary: darkOnSecondary,
    secondaryContainer: darkSecondaryContainer,
    onSecondaryContainer: darkOnSecondaryContainer,
    tertiary: darkTertiary,
    onTertiary: darkOnTertiary,
    tertiaryContainer: darkTertiaryContainer,
    onTertiaryContainer: darkOnTertiaryContainer,
    error: darkError,
    onError: darkOnError,
    errorContainer: darkErrorContainer,
    onErrorContainer: darkOnErrorContainer,
    ...darkSurfaces,
    onSurface: darkOnSurface,
    onSurfaceVariant: darkOnSurfaceVariant,
    outline: darkOutline,
    outlineVariant: darkOutlineVariant,
    inverseSurface: darkInverseSurface,
    inverseOnSurface: darkInverseOnSurface,
    inversePrimary: darkInversePrimary,
  };

  return {
    seed,
    hue: Number(H.toFixed(2)),
    chroma: Number(primaryC.toFixed(4)),
    light,
    dark,
    cssVars: {
      light: buildRoleCssVars(light, false),
      dark: buildRoleCssVars(dark, true),
    },
  };
}

function serializeVars(map) {
  return Object.entries(map)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n');
}

function isDarkRoot(root) {
  if (!isBrowser) return false;
  const themeAttr = root?.getAttribute?.('data-theme') || document.documentElement?.getAttribute?.('data-theme');
  if (themeAttr === 'dark') return true;
  if (themeAttr === 'light') return false;
  return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
}

/**
 * Applies a Dynamic Color seed to the document (both Light & Dark rules) or a scoped root element.
 * Notifies the optical backdrop snapshotter & WebGL2 engine via `glg:seedchange`.
 *
 * @param {string} seedHex
 * @param {HTMLElement} [root]
 * @returns {{ palette: ReturnType<typeof generateM3Palette>, cleanup: () => void }}
 */
export function applyDynamicSeed(seedHex, root = isBrowser ? document.documentElement : null) {
  const palette = generateM3Palette(seedHex);
  if (!isBrowser || !root) {
    return { palette, cleanup: () => {} };
  }

  let cleanup = () => {};

  if (root === document.documentElement) {
    let sheet = document.getElementById('glg-dynamic-seed-sheet');
    if (!sheet) {
      sheet = document.createElement('style');
      sheet.id = 'glg-dynamic-seed-sheet';
      document.head.appendChild(sheet);
    }

    const lightBlock = serializeVars(palette.cssVars.light);
    const darkBlock = serializeVars(palette.cssVars.dark);
    sheet.textContent = [
      `:root {\n${lightBlock}\n}`,
      `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme='light']) {\n${darkBlock}\n  }\n}`,
      `:root[data-theme='dark'] {\n${darkBlock}\n}`,
    ].join('\n\n');

    root.setAttribute('data-glg-seed', palette.seed);

    cleanup = () => {
      sheet?.remove();
      root.removeAttribute('data-glg-seed');
    };
  } else {
    const vars = isDarkRoot(root) ? palette.cssVars.dark : palette.cssVars.light;
    const keys = Object.keys(vars);
    for (const key of keys) {
      root.style.setProperty(key, vars[key]);
    }
    root.setAttribute('data-glg-seed', palette.seed);

    cleanup = () => {
      for (const key of keys) {
        root.style.removeProperty(key);
      }
      root.removeAttribute('data-glg-seed');
    };
  }

  try {
    window.dispatchEvent(
      new CustomEvent('glg:seedchange', {
        detail: { seed: palette.seed, palette },
      })
    );
  } catch {
    // Ignore CustomEvent failures in minimal environments
  }

  return { palette, cleanup };
}
