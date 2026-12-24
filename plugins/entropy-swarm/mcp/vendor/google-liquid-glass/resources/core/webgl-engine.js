/**
 * Google Liquid Glass — Tier 1 Shared WebGL2 SDF Lens Engine
 *
 * Architecture guarantees:
 *  - Zero external dependencies.
 *  - Exactly ONE shared fixed overlay <canvas> + ONE WebGL2 context across the document.
 *  - Strict 0% idle GPU / 0 idle RAF: sleeps immediately when all interactions/springs settle,
 *    waking strictly on demand (pointer, scroll, resize, mutation, theme/seed change, requestRender).
 *  - Lenses stay glued to their elements: any scroll pane, DOM edit, transition, animation, late
 *    image, or font that moves glass is followed until it stops, and lenses clip to scroll panes.
 *  - Never breaks a control: surfaces the shared canvas cannot composite correctly (trapped in a low
 *    stacking context, hidden by an opaque layer, or floating above other glass) fall back
 *    individually to Tier 2/3 instead of losing their label or fill.
 *  - Single-pass GLSL ES 3.00 fragment shader via std140 UBO supporting up to 48 visible surfaces
 *    with viewport culling, exact rounded-box SDF, Snell refraction of live DOM backdrop texture,
 *    clean-center / vibrant-rim chromatic dispersion, Fresnel grazing speculars + pointer light,
 *    ambient neighbor color mirroring, real SDF smooth-min (smin) liquid droplet/neck morphing,
 *    and WCAG-safe adaptive light/dark tone flags.
 */

import { prefersReducedMotion, prefersReducedTransparency, onPreferenceChange, uid } from './a11y.js';
import { getBackdropSnapshotter } from './backdrop-snapshot.js';
import { resolveCssColor } from './css-backdrop-paint.js';
import {
  applySvgSdfFilter,
  getCachedWebGL2Support,
  getOpticalTier,
  getRequestedOpticalTier,
  onOpticalTierChange,
  setCachedWebGL2Support,
  setOpticalTier,
  supportsWebGL2,
} from './svg-sdf-fallback.js';

const isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

const MAX_SURFACES = 48;
const MAX_PAIRS = 16;
// UBO layout: 7 vec4 arrays of 48 + 1 vec4 array of 16 = 352 vec4s = 1408 floats = 5632 bytes
const UBO_FLOAT_COUNT = (MAX_SURFACES * 7 + MAX_PAIRS) * 4;
const NO_CLIP = 1e5;

// Default stacking of the shared canvas (`--glg-canvas-z`) and of lifted glass (`--glg-surface-z`)
const CANVAS_Z = 1;
const SURFACE_Z = 2;

// Layout probes: frames that only compare positions, drawing nothing unless glass really moved
const PROBE_FRAMES = 2; // after a DOM change
const PROBE_FRAMES_MOVING = 8; // after movement was seen
const PROBE_LIMIT_MS = 1600; // longest wait for a running transition to start moving something

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const warned = new WeakSet();
function warnOnce(el, message) {
  if (warned.has(el)) return;
  warned.add(el);
  console.warn(`[Google Liquid Glass] ${message}`, el);
}

// ── GLSL ES 3.00 Shaders ─────────────────────────────────────────────────────

const VERTEX_SHADER_SRC = `#version 300 es
out vec2 vUv;
void main() {
  // Fullscreen triangle via gl_VertexID (zero VBO allocations)
  vec2 pos = vec2(
    float((gl_VertexID & 1) << 2) - 1.0,
    float((gl_VertexID & 2) << 1) - 1.0
  );
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uBackdrop;
uniform vec2 uViewport;      // CSS px (width, height)
uniform vec2 uBackdropSize;  // CSS px (width, height + 2 * overscanY)
uniform float uOverscanY;    // CSS px
uniform vec2 uScrollDelta;   // CSS px (currentScroll - capturedScroll)
uniform vec2 uPointer;       // CSS px (clientX, clientY), negative if inactive
uniform vec4 uGlobalOptics;  // (refraction, dispersion, specular, ambientMirror)
uniform vec4 uGlobalExtra;   // (blurScale, ior, timeSec, pointerActive)
uniform int uSurfaceCount;
uniform int uPairCount;

layout(std140) uniform SurfaceBlock {
  vec4 uRect[${MAX_SURFACES}];     // (cx, cy, halfW, halfH)
  vec4 uParams[${MAX_SURFACES}];   // (radius, refractStrength, dispersion, blurPx)
  vec4 uTint[${MAX_SURFACES}];     // (r, g, b, alpha)
  vec4 uAmbient[${MAX_SURFACES}];  // (ambR, ambG, ambB, toneFlag: 0=light, 1=dark)
  vec4 uInteract[${MAX_SURFACES}]; // (stretchX, stretchY, pulseProgress, pointerMix)
  vec4 uPulsePos[${MAX_SURFACES}]; // (pulseX, pulseY, elevationPx, opacity)
  vec4 uClip[${MAX_SURFACES}];     // (left, top, right, bottom) of the enclosing scroll panes
  vec4 uPairs[${MAX_PAIRS}];       // (idxA, idxB, smoothK, bridgeAlpha)
};

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

// Polynomial smooth-min returning (blendedDistance, blendFactor h in [0..1])
vec2 sminPoly(float a, float b, float k) {
  float kk = max(k, 0.001);
  float h = max(kk - abs(a - b), 0.0) / kk;
  float m = h * h * 0.5;
  float s = m * kk * 0.5;
  return (a < b) ? vec2(a - s, m) : vec2(b - s, 1.0 - m);
}

float evalSurfaceSdf(vec2 pos, int idx) {
  vec4 rc = uRect[idx];
  vec4 pr = uParams[idx];
  vec4 inter = uInteract[idx];
  vec2 local = pos - rc.xy;
  // Subtle anisotropic rubber-band stretch around center
  vec2 invStretch = vec2(1.0 / max(0.75, 1.0 + inter.x), 1.0 / max(0.75, 1.0 + inter.y));
  local *= invStretch;
  float r = min(pr.x, min(rc.z, rc.w));
  return sdRoundedBox(local, rc.zw, r);
}

// Converts CSS pixel viewport coordinate -> backdrop texture UV (respecting overscan + scroll delta)
vec2 cssToBackdropUv(vec2 cssPos) {
  float bx = clamp(cssPos.x + uScrollDelta.x, 0.0, uBackdropSize.x);
  float by = clamp(cssPos.y + uOverscanY + uScrollDelta.y, 0.0, uBackdropSize.y);
  return vec2(bx / max(1.0, uBackdropSize.x), 1.0 - (by / max(1.0, uBackdropSize.y)));
}

vec3 sampleBackdrop(vec2 uv, float lod) {
  return textureLod(uBackdrop, clamp(uv, 0.001, 0.999), lod).rgb;
}

// Frosted optical sample: 9 Vogel disc taps over prefiltered mip levels. Each tap already averages
// the area between its neighbors, so thin backdrop lines melt smoothly instead of ghosting.
vec3 sampleBlurredBackdrop(vec2 uv, float blurPx) {
  float texelsPerPx = float(textureSize(uBackdrop, 0).x) / max(1.0, uBackdropSize.x);
  float lod = clamp(log2(max(1.0, blurPx * texelsPerPx * 0.8)), 0.0, 5.0);
  if (blurPx < 0.6) return sampleBackdrop(uv, 0.0);
  vec2 r = blurPx / max(vec2(1.0), uBackdropSize);
  vec3 acc = sampleBackdrop(uv, lod) * 0.22;
  acc += sampleBackdrop(uv + r * vec2( 0.35,  0.00), lod) * 0.0975;
  acc += sampleBackdrop(uv + r * vec2(-0.35,  0.00), lod) * 0.0975;
  acc += sampleBackdrop(uv + r * vec2( 0.00,  0.35), lod) * 0.0975;
  acc += sampleBackdrop(uv + r * vec2( 0.00, -0.35), lod) * 0.0975;
  acc += sampleBackdrop(uv + r * vec2( 0.72,  0.52), lod) * 0.0975;
  acc += sampleBackdrop(uv + r * vec2(-0.72,  0.52), lod) * 0.0975;
  acc += sampleBackdrop(uv + r * vec2( 0.72, -0.52), lod) * 0.0975;
  acc += sampleBackdrop(uv + r * vec2(-0.72, -0.52), lod) * 0.0975;
  return acc;
}

bool outsideClip(vec2 pos, int idx) {
  vec4 c = uClip[idx];
  return pos.x < c.x || pos.y < c.y || pos.x > c.z || pos.y > c.w;
}

vec3 adjustSaturation(vec3 col, float sat) {
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  return clamp(mix(vec3(luma), col, sat), 0.0, 1.0);
}

const vec3 SHADOW_RGB = vec3(0.04, 0.07, 0.13);

float contactShadow(float d, float elevation, float toneDark) {
  float spread = 4.5 + elevation * 1.15;
  return exp(-(d * d) / (spread * spread * 0.55)) * mix(0.13, 0.2, toneDark) * smoothstep(14.0, 0.0, d);
}

// Shades one glass surface (or smin-bridged pair) at a pixel. Returns straight-alpha color.
vec4 shadeGlass(vec2 pos, int winA, int winB, float winMix, float winK, float dMin, float aa) {
  // Blend surface properties cleanly across smin liquid bridges
  vec4 rc = uRect[winA];
  vec4 pr = uParams[winA];
  vec4 tint = uTint[winA];
  vec4 amb = uAmbient[winA];
  vec4 inter = uInteract[winA];
  vec4 ppos = uPulsePos[winA];

  if (winB >= 0) {
    rc = mix(rc, uRect[winB], winMix);
    pr = mix(pr, uParams[winB], winMix);
    tint = mix(tint, uTint[winB], winMix);
    amb = mix(amb, uAmbient[winB], winMix);
    inter = mix(inter, uInteract[winB], winMix);
    ppos = mix(ppos, uPulsePos[winB], winMix);
  }

  float toneDark = amb.w;
  float elevation = max(1.0, ppos.z);
  float opacity = ppos.w;

  // Soft calibrated contact + elevation drop shadow outside the glass edge
  float shadowDist = dMin;
  if (dMin > -1.0) {
    vec2 shadowPos = pos - vec2(0.0, elevation * 0.42);
    float dSh = evalSurfaceSdf(shadowPos, winA);
    if (winB >= 0) {
      dSh = sminPoly(dSh, evalSurfaceSdf(shadowPos, winB), winK).x;
    }
    shadowDist = max(0.0, dSh);
  }
  float shadowAlpha = contactShadow(shadowDist, elevation, toneDark);

  if (dMin > 1.2) {
    return vec4(SHADOW_RGB, shadowAlpha * opacity);
  }

  // 3. Compute accurate 2D SDF outward gradient (works seamlessly over smin liquid necks)
  const float eps = 1.0;
  float dx;
  float dy;
  if (winB >= 0) {
    dx = sminPoly(evalSurfaceSdf(pos + vec2(eps, 0.0), winA), evalSurfaceSdf(pos + vec2(eps, 0.0), winB), winK).x - dMin;
    dy = sminPoly(evalSurfaceSdf(pos + vec2(0.0, eps), winA), evalSurfaceSdf(pos + vec2(0.0, eps), winB), winK).x - dMin;
  } else {
    dx = evalSurfaceSdf(pos + vec2(eps, 0.0), winA) - dMin;
    dy = evalSurfaceSdf(pos + vec2(0.0, eps), winA) - dMin;
  }
  vec2 grad = normalize(vec2(dx, dy) + vec2(1e-5));

  // 4. Optical Convex Bevel Profile (Steep lens curvature at rim, flat distortion-free center!)
  float depth = max(0.0, -dMin);
  float minHalf = min(rc.z, rc.w);
  float bevelW = clamp(minHalf * 0.52, 7.0, 24.0);
  float t = clamp(depth / bevelW, 0.0, 1.0); // 0 = rim edge, 1 = flat readable interior
  float invT = 1.0 - t;
  float domeZ = sqrt(max(0.04, 1.0 - invT * invT));
  float slope = invT / max(domeZ, 0.24); // strictly 0.0 inside flat text region!

  float refractPower = pr.y * uGlobalOptics.x;
  vec2 normalXY = grad * slope * refractPower * 0.92;

  // Refractive press caustic ripple wave
  float causticGlow = 0.0;
  float pulseProg = inter.z;
  if (pulseProg > 0.001 && pulseProg < 0.999) {
    vec2 fromPulse = pos - ppos.xy;
    float pDist = length(fromPulse);
    float maxR = length(rc.zw) * 2.1 + 16.0;
    float ringR = pulseProg * maxR;
    float band = exp(-pow((pDist - ringR) / 14.0, 2.0));
    float fade = (1.0 - pulseProg) * smoothstep(0.0, 0.08, pulseProg);
    vec2 pDir = fromPulse / max(1.0, pDist);
    normalXY += pDir * band * fade * 0.42;
    causticGlow = band * fade * 0.26;
  }

  vec3 N = normalize(vec3(normalXY, 1.0));

  // 5. Snell's Law Optical Refraction + Rim-Only Chromatic Dispersion
  float ior = max(1.05, uGlobalExtra.y);
  vec3 refractedRay = refract(vec3(0.0, 0.0, -1.0), N, 1.0 / ior);
  float opticalThickness = 26.0 * (0.45 + 0.55 * refractPower);
  vec2 offsetCss = refractedRay.xy * opticalThickness;

  // Rim dispersion strictly vanishes at center (invT -> 0) so UI typography stays 100% legible
  float rimFactor = pow(invT, 2.15);
  float dispStrength = pr.z * uGlobalOptics.y * rimFactor * 0.36;

  // Frost calms the flat center under text; the curved rim stays clear so bent lines read crisply
  float effBlur = pr.w * uGlobalExtra.x * mix(0.4, 1.0, smoothstep(0.0, 0.85, t));
  vec2 uvG = cssToBackdropUv(pos + offsetCss);
  vec3 refrCol;
  if (dispStrength > 0.003) {
    vec2 uvR = cssToBackdropUv(pos + offsetCss * (1.0 - dispStrength));
    vec2 uvB = cssToBackdropUv(pos + offsetCss * (1.0 + dispStrength));
    float cR = sampleBlurredBackdrop(uvR, effBlur * 0.85).r;
    float cG = sampleBlurredBackdrop(uvG, effBlur).g;
    float cB = sampleBlurredBackdrop(uvB, effBlur * 0.85).b;
    refrCol = vec3(cR, cG, cB);
  } else {
    refrCol = sampleBlurredBackdrop(uvG, effBlur);
  }
  refrCol = adjustSaturation(refrCol, 1.24);

  // 6. Ambient Neighbor Color Mirroring along the Grazing Fresnel Rim
  float fresnel = pow(1.0 - clamp(N.z, 0.0, 1.0), 2.5);
  vec2 neighborUv = cssToBackdropUv(pos + grad * 10.0);
  vec3 neighborCol = sampleBackdrop(neighborUv, 2.0);
  vec3 mirrorCol = mix(amb.rgb, neighborCol, 0.62);
  float mirrorWeight = fresnel * uGlobalOptics.w * 0.46;
  vec3 glassCol = mix(refrCol, adjustSaturation(mirrorCol, 1.32), mirrorWeight);

  // 7. Adaptive Light / Dark Tonal Surface Tint (preserves M3 contrast under DOM text)
  vec3 tinted = mix(glassCol, tint.rgb, clamp(tint.a, 0.0, 0.92));

  // 8. Fresnel Grazing Speculars + Key Light + Live Pointer Light Tracking
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 keyLight = normalize(vec3(-0.32, -0.68, 0.66));
  vec3 keyHalf = normalize(keyLight + viewDir);
  float keySpec = pow(max(dot(N, keyHalf), 0.0), 34.0) * (0.28 + 0.72 * rimFactor);

  // Top-edge luminous rim catchlight (iconic physical glass bevel)
  float topRim = smoothstep(2.6, 0.0, depth) * clamp(-grad.y * 0.68 + 0.36, 0.0, 1.0);
  float bottomRim = smoothstep(2.2, 0.0, depth) * clamp(grad.y * 0.55 + 0.2, 0.0, 1.0);

  float ptrSpec = 0.0;
  float ptrSheen = 0.0;
  if (uGlobalExtra.w > 0.5 && uPointer.x >= 0.0) {
    vec2 toPtr = uPointer - pos;
    float ptrDist = length(toPtr);
    float proximity = exp(-ptrDist / 160.0);
    vec3 ptrLight = normalize(vec3(toPtr / max(24.0, ptrDist), 0.72));
    vec3 ptrHalf = normalize(ptrLight + viewDir);
    ptrSpec = pow(max(dot(N, ptrHalf), 0.0), 28.0) * proximity * (0.45 + 0.55 * inter.w);
    ptrSheen = exp(-ptrDist / 110.0) * 0.14 * (0.35 + 0.65 * inter.w);
  }

  float specScale = uGlobalOptics.z;
  vec3 specColor = mix(vec3(1.0, 1.0, 1.0), vec3(0.84, 0.92, 1.0), toneDark);
  vec3 finalCol = tinted;
  finalCol += specColor * (keySpec * 0.48 + ptrSpec * 0.52 + ptrSheen + causticGlow) * specScale;
  finalCol += specColor * topRim * mix(0.68, 0.34, toneDark) * specScale;
  finalCol += mix(amb.rgb, specColor, 0.45) * bottomRim * mix(0.18, 0.22, toneDark);

  // Subtle crisp 1px outer glass edge hairline for optical definition
  float edgeLine = smoothstep(max(0.8, 1.35 * aa), 0.0, abs(dMin));
  vec3 hairlineCol = mix(vec3(1.0), vec3(0.78, 0.88, 1.0), toneDark);
  finalCol = mix(finalCol, hairlineCol, edgeLine * mix(0.32, 0.22, toneDark));

  // Anti-aliased SDF boundary coverage + seamless blend into soft contact shadow outside
  float coverage = smoothstep(0.75 * aa, -0.75 * aa, dMin);
  vec3 outRgb = mix(SHADOW_RGB, clamp(finalCol, 0.0, 1.0), coverage);
  float outAlpha = max(coverage, shadowAlpha * (1.0 - coverage)) * opacity;
  return vec4(outRgb, outAlpha);
}

const float EDGE = 0.9; // outermost distance still touched by a surface's antialiased edge

void main() {
  if (uSurfaceCount <= 0) discard;

  // CSS pixel space: origin top-left, Y downward
  vec2 pos = vec2(vUv.x * uViewport.x, (1.0 - vUv.y) * uViewport.y);
  float aa = max(0.25, fwidth(pos.x)); // one device pixel in CSS px, for crisp edges at any DPR

  float dMin = 1e6;
  int winA = -1;
  int winB = -1;
  float winMix = 0.0;
  float winK = 0.0;
  int under = -1;         // glass directly beneath the winner (a button's card), for clean edges
  float dUnder = 1e6;
  float castShadow = 0.0; // contact shadow that nested glass drops onto the winner

  // 1. Evaluate individual glass surfaces with fast padded AABB culling. Surfaces arrive in paint
  //    order, so a control nested inside a glass card draws over the card instead of losing to it.
  for (int i = 0; i < ${MAX_SURFACES}; i++) {
    if (i >= uSurfaceCount) break;
    vec4 rc = uRect[i];
    vec2 diff = abs(pos - rc.xy);
    if (diff.x > rc.z + 28.0 || diff.y > rc.w + 28.0 || outsideClip(pos, i)) continue;
    float d = evalSurfaceSdf(pos, i);
    if (d <= EDGE || (dMin > EDGE && d < dMin)) {
      if (d <= EDGE && dMin <= EDGE) {
        under = winA;
        dUnder = dMin;
      }
      dMin = d;
      winA = i;
      winB = -1;
      winMix = 0.0;
      castShadow = 0.0;
    } else if (dMin <= EDGE) {
      castShadow = max(castShadow, contactShadow(d, max(1.0, uPulsePos[i].z), uAmbient[i].w) * uPulsePos[i].w);
    }
  }

  // 2. Evaluate linked smooth-min (smin) liquid droplet / neck pairs. A pair the winner belongs to
  //    comes first (the deepest one, so chained segments melt into one body); otherwise a neck may
  //    still span open space or the glass painted beneath it.
  int pairA = -1;
  int pairB = -1;
  float pairD = 1e6;
  float pairMix = 0.0;
  float pairK = 0.0;
  bool pairMember = false;
  for (int p = 0; p < ${MAX_PAIRS}; p++) {
    if (p >= uPairCount) break;
    vec4 pair = uPairs[p];
    int ia = int(pair.x + 0.5);
    int ib = int(pair.y + 0.5);
    float k = pair.z * pair.w;
    if (ia < 0 || ib < 0 || ia >= uSurfaceCount || ib >= uSurfaceCount || k < 0.5) continue;
    if (outsideClip(pos, ia) && outsideClip(pos, ib)) continue;

    vec4 ra = uRect[ia];
    vec4 rb = uRect[ib];
    float pad = k + 26.0;
    vec2 bMin = min(ra.xy - ra.zw, rb.xy - rb.zw) - vec2(pad);
    vec2 bMax = max(ra.xy + ra.zw, rb.xy + rb.zw) + vec2(pad);
    if (pos.x < bMin.x || pos.x > bMax.x || pos.y < bMin.y || pos.y > bMax.y) continue;

    float da = evalSurfaceSdf(pos, ia);
    float db = evalSurfaceSdf(pos, ib);
    vec2 sm = sminPoly(da, db, k);
    bool member = winA == ia || winA == ib;
    if (sm.x > EDGE ? dMin <= EDGE : !(dMin > EDGE || member || max(ia, ib) > winA)) continue;
    if ((member && !pairMember) || (member == pairMember && sm.x < pairD)) {
      pairA = ia;
      pairB = ib;
      pairD = sm.x;
      pairMix = sm.y;
      pairK = k;
      pairMember = member;
    }
  }
  if (pairA >= 0 && (dMin <= EDGE || pairD < dMin)) {
    if (dMin <= EDGE && !pairMember) {
      under = winA;
      dUnder = dMin;
    }
    dMin = pairD;
    winA = pairA;
    winB = pairB;
    winMix = pairMix;
    winK = pairK;
    castShadow = 0.0;
  }

  if (winA < 0 || dMin > 16.0) discard;

  // Composite front to back: the winner, then whatever glass shows through its antialiased edge
  vec4 acc = vec4(0.0);
  for (int layer = 0; layer < 2; layer++) {
    vec4 c = shadeGlass(pos, winA, winB, winMix, winK, dMin, aa);
    if (layer == 0) c.rgb = mix(c.rgb, SHADOW_RGB, castShadow);
    acc += vec4(c.rgb * c.a, c.a) * (1.0 - acc.a);
    if (under < 0 || acc.a > 0.995) break;
    winA = under;
    winB = -1;
    winMix = 0.0;
    winK = 0.0;
    dMin = dUnder;
    under = -1;
  }
  if (acc.a < 0.003) discard;
  fragColor = vec4(acc.rgb / acc.a, acc.a);
}
`;

// ── Variant Optical Presets ──────────────────────────────────────────────────

const VARIANT_PRESETS = {
  clear: {
    refract: 0.95,
    dispersion: 0.65,
    blur: 6.5,
    elevation: 4,
    lightTint: [1.0, 1.0, 1.0, 0.24],
    darkTint: [0.13, 0.16, 0.22, 0.34],
  },
  lens: {
    refract: 1.15,
    dispersion: 0.78,
    blur: 4.5,
    elevation: 5,
    lightTint: [1.0, 1.0, 1.0, 0.18],
    darkTint: [0.16, 0.21, 0.29, 0.28],
  },
  tinted: {
    refract: 0.75,
    dispersion: 0.35,
    blur: 8.0,
    elevation: 3,
    lightTint: [0.043, 0.341, 0.816, 0.78],
    darkTint: [0.659, 0.78, 0.98, 0.78],
  },
  card: {
    refract: 0.68,
    dispersion: 0.42,
    blur: 11.0,
    elevation: 4,
    lightTint: [0.99, 0.995, 1.0, 0.46],
    darkTint: [0.13, 0.16, 0.21, 0.56],
  },
  overlay: {
    refract: 0.55,
    dispersion: 0.28,
    blur: 14.0,
    elevation: 8,
    lightTint: [0.95, 0.97, 0.99, 0.64],
    darkTint: [0.13, 0.16, 0.22, 0.68],
  },
  bar: {
    refract: 0.62,
    dispersion: 0.34,
    blur: 12.0,
    elevation: 3,
    lightTint: [0.96, 0.975, 1.0, 0.56],
    darkTint: [0.1, 0.13, 0.18, 0.62],
  },
};

function inferVariant(el, optsVariant) {
  if (optsVariant && VARIANT_PRESETS[optsVariant]) return optsVariant;
  if (!el || !el.classList) return 'clear';
  const attr = el.getAttribute?.('data-glg-surface');
  if (attr && VARIANT_PRESETS[attr]) return attr;
  if (el.classList.contains('glg-tabs-lens')) return 'lens';
  if (
    el.classList.contains('glg-glass-tinted') ||
    el.classList.contains('glg-btn-tinted') ||
    el.classList.contains('glg-btn-filled') ||
    el.classList.contains('glg-btn-tonal') ||
    el.classList.contains('glg-btn-error') ||
    el.classList.contains('glg-action-pill') ||
    el.classList.contains('glg-fab')
  ) {
    return 'tinted';
  }
  if (el.classList.contains('glg-glass-overlay')) return 'overlay';
  if (el.classList.contains('glg-glass-bar')) return 'bar';
  if (el.classList.contains('glg-glass-card')) return 'card';
  return 'clear';
}

/** Parses any CSS color (including oklch brand tokens) to normalized `[r, g, b, a]`. */
function parseTint(str) {
  const c = resolveCssColor(str);
  return c ? [c[0] / 255, c[1] / 255, c[2] / 255, c[3]] : null;
}

function resolveTintedFill(el, cs) {
  const cl = el?.classList;
  const candidates = [
    cs.getPropertyValue('--glg-tint').trim(),
    cs.getPropertyValue('--glg-pill-tint').trim(),
    cs.getPropertyValue('--glg-btn-tint-bg').trim(),
  ];
  if (cl) {
    if (cl.contains('glg-btn-error')) {
      candidates.push(cs.getPropertyValue('--md-sys-color-error').trim());
    } else if (cl.contains('glg-btn-tonal')) {
      candidates.push(cs.getPropertyValue('--md-sys-color-secondary-container').trim());
    } else if (cl.contains('glg-fab-tertiary')) {
      candidates.push(cs.getPropertyValue('--md-sys-color-tertiary-container').trim());
    } else if (cl.contains('glg-fab-surface')) {
      candidates.push(cs.getPropertyValue('--md-sys-color-surface-container-high').trim());
    } else if (cl.contains('glg-fab-primary')) {
      candidates.push(cs.getPropertyValue('--md-sys-color-primary').trim());
    } else if (cl.contains('glg-btn-tinted') || cl.contains('glg-fab')) {
      candidates.push(cs.getPropertyValue('--md-sys-color-primary-container').trim());
    }
  }
  candidates.push(cs.getPropertyValue('--md-sys-color-primary').trim());
  for (const raw of candidates) {
    const parsed = parseTint(raw);
    if (parsed && parsed[3] > 0) return [parsed[0], parsed[1], parsed[2], 0.88];
  }
  return null;
}

const isDisabled = (el) => el.disabled === true || el.getAttribute('aria-disabled') === 'true';

function isModalCovered(el) {
  if (!el || !el.closest) return false;
  return Boolean(el.closest('[aria-modal="true"], .glg-dialog-scrim'));
}

const isSet = (v) => Boolean(v) && v !== 'none';

function createsStackingContext(el, cs) {
  if (cs.position === 'fixed' || cs.position === 'sticky') return true;
  if (cs.zIndex !== 'auto') {
    if (cs.position !== 'static') return true;
    const parent = el.parentElement ? window.getComputedStyle(el.parentElement).display : '';
    if (/flex|grid/.test(parent)) return true;
  }
  if (
    parseFloat(cs.opacity) < 1 ||
    isSet(cs.transform) || isSet(cs.translate) || isSet(cs.rotate) || isSet(cs.scale) ||
    isSet(cs.filter) || isSet(cs.backdropFilter) || isSet(cs.perspective) || isSet(cs.clipPath) ||
    isSet(cs.maskImage || cs.webkitMaskImage) ||
    cs.isolation === 'isolate' ||
    (cs.mixBlendMode && cs.mixBlendMode !== 'normal') ||
    /transform|opacity|filter|perspective|translate|rotate|scale|contents/.test(cs.willChange || '') ||
    /paint|layout|strict|content/.test(cs.contain || '') ||
    isSet(cs.viewTransitionName)
  ) {
    return true;
  }
  // An animation of opacity/transform keeps a stacking context for as long as it is in effect,
  // including `animation-fill-mode: both` entrances that finished long ago.
  const animations = typeof el.getAnimations === 'function' ? el.getAnimations() : [];
  return animations.some((a) =>
    a.effect?.getKeyframes?.().some((k) => k.opacity !== undefined || k.transform !== undefined || k.filter !== undefined)
  );
}

const paintsOpaque = (el, cs) =>
  /^(img|canvas|video|svg)$/i.test(el.tagName) ||
  isSet(cs.backgroundImage) ||
  (resolveCssColor(cs.backgroundColor)?.[3] ?? 0) > 0.5;

/** True when an earlier sibling of `branch` (or something inside it) paints over the point. */
function siblingPaintsAt(branch, x, y) {
  const covers = (node) => {
    const r = node.getBoundingClientRect();
    return r.left <= x && r.right >= x && r.top <= y && r.bottom >= y;
  };
  for (let sib = branch.previousElementSibling; sib; sib = sib.previousElementSibling) {
    if (!covers(sib)) continue;
    if (paintsOpaque(sib, window.getComputedStyle(sib))) return true;
    let budget = 40;
    for (const node of sib.querySelectorAll('*')) {
      if ((budget -= 1) < 0) break;
      if (covers(node) && paintsOpaque(node, window.getComputedStyle(node))) return true;
    }
  }
  return false;
}

/**
 * Decides whether the shared canvas can composite glass for `el`, which needs its label above the
 * canvas and nothing opaque between the two.
 *
 *  - `trapped`: an ancestor stacking context sits at or below the canvas, so the lens would cover
 *    the element's own label.
 *  - `hidden`: an elevated ancestor paints an opaque layer over the canvas (e.g. a solid header).
 *  - `elevated`: the element itself floats above other glass (fixed/sticky bars, docks, FABs), so
 *    controls scrolling beneath must be refracted too; only backdrop-filter can sample those.
 *  - `disabled`: Material disabled controls are matte, so their CSS state styling shows instead.
 *
 * @returns {{ mode: 'ok' | 'trapped' | 'hidden' | 'elevated' | 'disabled', culprit?: Element, opacity: number }}
 */
function inspectStacking(el, cs, variant) {
  let opacity = 1;
  if (isDisabled(el)) return { mode: 'disabled', opacity };
  const z = parseInt(cs.zIndex, 10);
  if (variant !== 'lens' && cs.position !== 'static' && z > SURFACE_Z && !el.hasAttribute('data-glg-z-lift')) {
    return { mode: 'elevated', opacity };
  }

  const chain = [];
  let top = null;
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const pcs = window.getComputedStyle(p);
    chain.push([p, pcs]);
    opacity *= parseFloat(pcs.opacity) || 0;
    if (createsStackingContext(p, pcs)) top = { el: p, z: parseInt(pcs.zIndex, 10) || 0, depth: chain.length };
  }
  if (!top) return { mode: 'ok', opacity };
  if (top.z <= CANVAS_Z) return { mode: 'trapped', culprit: top.el, opacity };

  const rect = el.getBoundingClientRect();
  const x = rect.left + rect.width * 0.5;
  const y = rect.top + rect.height * 0.5;
  let branch = el;
  for (const [p, pcs] of chain.slice(0, top.depth)) {
    // A lens-backed ancestor (e.g. a glass card around a button) is drawn by the canvas itself
    const isLens = p.getAttribute('data-glg-webgl-active') === 'true';
    if ((!isLens && paintsOpaque(p, pcs)) || siblingPaintsAt(branch, x, y)) {
      return { mode: 'hidden', culprit: p, opacity };
    }
    branch = p;
  }
  return { mode: 'ok', opacity };
}

/** Ancestors whose overflow clips `el`, following the containing-block chain. */
function clippingAncestors(el, cs) {
  const out = [];
  let position = cs.position;
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    if (position === 'fixed') break;
    const pcs = window.getComputedStyle(p);
    if (position === 'absolute' && pcs.position === 'static' && !isSet(pcs.transform)) continue;
    if (pcs.overflowX !== 'visible' || pcs.overflowY !== 'visible') out.push(p);
    position = pcs.position;
  }
  return out;
}

function describe(el) {
  const id = el.id ? `#${el.id}` : '';
  const cls = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/)[0]}` : '';
  return `<${el.tagName.toLowerCase()}${id || cls}>`;
}

function isDarkDocument() {
  const attr = document.documentElement?.getAttribute('data-theme');
  if (attr === 'dark') return true;
  if (attr === 'light') return false;
  return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
}

/**
 * Merges overlapping axis-aligned bounding boxes into disjoint rects so scissored
 * fullscreen-triangle draws never double-blend overlapping surface margins.
 */
function mergeScissorRects(rects) {
  if (rects.length <= 1) return rects;
  const merged = rects.map((r) => ({ x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 }));
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < merged.length; i += 1) {
      const a = merged[i];
      for (let j = i + 1; j < merged.length; j += 1) {
        const b = merged[j];
        if (a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0) {
          a.x0 = Math.min(a.x0, b.x0);
          a.y0 = Math.min(a.y0, b.y0);
          a.x1 = Math.max(a.x1, b.x1);
          a.y1 = Math.max(a.y1, b.y1);
          merged.splice(j, 1);
          changed = true;
          j -= 1;
        }
      }
    }
  }
  return merged;
}

// ── Shared Singleton Engine ──────────────────────────────────────────────────

class OpticalEngine {
  constructor() {
    this.canvas = null;
    this.gl = null;
    this.program = null;
    this.ubo = null;
    this.uboData = new Float32Array(UBO_FLOAT_COUNT);
    this.backdropTex = null;
    this.uniforms = {};
    this.contextCount = 0;
    this.contextLost = false;
    this.webglReady = false;

    this.surfaces = new Map(); // id -> record
    this.elToSurface = new WeakMap(); // HTMLElement -> record
    this.pairs = new Map(); // pairKey -> { idA, idB, k, maxDistance, strength, ownedIds }

    this.rafId = null;
    this.lastTickTime = 0;
    this.dirty = false;
    this.framesRendered = 0;
    this.lastVisibleCount = 0;
    this.uploadedBackdropVersion = -1;

    this.paintOrder = null; // surfaces sorted in document order; rebuilt when the DOM changes
    this.probeFrames = 0;
    this.probeDeadline = 0;
    this.stackingDirty = false;
    this.refreshQueued = false;
    this.animating = false; // the last frame asked for another one
    this.lastPageScroll = { x: 0, y: 0 };

    this.pointer = { x: -9999, y: -9999, active: false };
    this.lastScrollOrWheelTime = -1e9;
    this.isDestroying = false;
    this.config = {
      refraction: 1.0,
      dispersion: 0.45,
      blur: 1.0,
      specular: 0.85,
      ambientMirror: 0.75,
      ior: 1.48,
      adaptiveTone: true,
      maxSurfaces: MAX_SURFACES,
      powerPreference: 'low-power',
      pointerWakePad: 48,
    };

    this.snapshotter = null;
    this.snapshotterUnsub = null;
    this.cleanups = [];
    this.initialized = false;
  }

  hasAdaptiveBackdropSurface() {
    if (!this.config.adaptiveTone) return false;
    for (const rec of this.surfaces.values()) {
      const isBackdropDriven =
        rec.variant === 'clear' || rec.variant === 'card' || rec.variant === 'bar';
      const adaptive =
        rec.opts.adaptiveTone !== undefined ? rec.opts.adaptiveTone : isBackdropDriven;
      if (adaptive) return true;
    }
    return false;
  }

  getRegisteredSurfaceRects() {
    const rects = [];
    for (const rec of this.surfaces.values()) {
      if (!rec?.el || !rec.el.isConnected) continue;
      if (rec.el.style.opacity === '0') continue;
      const r = rec.el.getBoundingClientRect();
      if (r.width >= 1 && r.height >= 1) {
        // Leave rec.lastRect alone: tick() compares against it to notice that the app moved glass
        rects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
      }
    }
    return rects;
  }

  ensureSnapshotter() {
    if (!isBrowser) return null;
    if (this.snapshotter) return this.snapshotter;
    const tier = getOpticalTier();
    if (tier !== 'webgl2' && !this.hasAdaptiveBackdropSurface()) return null;
    if (this.surfaces.size === 0) return null;
    this.snapshotter = getBackdropSnapshotter();
    this.snapshotter.setSurfaceRectsProvider?.(() => this.getRegisteredSurfaceRects());
    this.snapshotterUnsub = this.snapshotter.subscribe(() => {
      this.refreshAllSamples();
      if (this.surfaces.size > 0) this.requestRender('backdrop');
    });
    return this.snapshotter;
  }

  detachSnapshotter() {
    if (this.snapshotterUnsub) {
      this.snapshotterUnsub();
      this.snapshotterUnsub = null;
    }
    this.snapshotter = null;
  }

  ensureInitialized() {
    if (this.initialized || !isBrowser) return;
    this.initialized = true;

    this.cleanups.push(
      onOpticalTierChange(() => {
        this.syncTierState();
      })
    );

    this.cleanups.push(
      onPreferenceChange(() => {
        setOpticalTier(getRequestedOpticalTier());
        this.syncTierState();
      })
    );

    const onPointerMove = (e) => {
      if (this.surfaces.size === 0 || document.hidden) return;
      if (getOpticalTier() !== 'webgl2') return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - this.lastScrollOrWheelTime < 120) return;
      if (
        e.movementX === 0 &&
        e.movementY === 0 &&
        this.pointer.x === e.clientX &&
        this.pointer.y === e.clientY
      ) {
        return;
      }
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      this.pointer.active = true;

      const pad = Math.max(0, Number(this.config.pointerWakePad) || 0);
      let nearAny = false;
      for (const rec of this.surfaces.values()) {
        const r = rec.lastRect;
        if (!r || r.width < 1 || r.height < 1) continue;
        const inside =
          e.clientX >= r.left - pad &&
          e.clientX <= r.right + pad &&
          e.clientY >= r.top - pad &&
          e.clientY <= r.bottom + pad;
        if (inside) {
          nearAny = true;
          const over =
            e.clientX >= r.left &&
            e.clientX <= r.right &&
            e.clientY >= r.top &&
            e.clientY <= r.bottom;
          rec.pointerMixTarget = over ? 1 : 0.35;
        } else if (rec.pointerMixTarget > 0) {
          rec.pointerMixTarget = 0;
          nearAny = true;
        }
      }
      if (nearAny) this.requestRender('pointer');
    };

    const onPointerLeave = () => {
      this.pointer.active = false;
      this.pointer.x = -9999;
      this.pointer.y = -9999;
      let changed = false;
      for (const rec of this.surfaces.values()) {
        if (rec.pointerMixTarget > 0 || rec.pointerMix > 0.01) {
          rec.pointerMixTarget = 0;
          changed = true;
        }
      }
      if (changed) this.requestRender('pointerleave');
    };

    const onWheel = () => {
      this.lastScrollOrWheelTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    };

    const onScroll = () => {
      this.lastScrollOrWheelTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (this.surfaces.size > 0 && getOpticalTier() === 'webgl2') this.requestRender('scroll');
    };

    const onResize = () => {
      this.resizeCanvas();
      this.invalidateStyleCaches();
      if (this.surfaces.size > 0 && getOpticalTier() === 'webgl2') this.requestRender('resize');
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        this.stopRaf();
      } else if (this.dirty && this.surfaces.size > 0 && getOpticalTier() === 'webgl2') {
        this.requestRender('visible');
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    // Capture phase: scroll events of inner panes do not bubble to the window
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);

    // The app moves things too. Follow DOM edits, transitions, animations, late images, and fonts
    // until everything is still, then go back to sleep.
    const onLayoutMayChange = (e) => this.followLayout(!e || this.holdsGlass(e.target));
    const layoutEvents = ['transitionrun', 'transitionstart', 'transitionend', 'animationstart', 'animationend', 'load', 'toggle'];
    for (const type of layoutEvents) {
      document.addEventListener(type, onLayoutMayChange, { passive: true, capture: true });
    }
    document.fonts?.addEventListener?.('loadingdone', onLayoutMayChange);
    let layoutObserver = null;
    if (typeof MutationObserver !== 'undefined') {
      layoutObserver = new MutationObserver((records) => {
        if (!records.some((r) => r.target !== this.canvas)) return;
        if (records.some((r) => r.type === 'childList')) this.paintOrder = null;
        this.followLayout(records.some((r) => r.type !== 'characterData' && this.holdsGlass(r.target)));
      });
      // Observe from <html> so the watch survives routers that replace <body>
      layoutObserver.observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'open', 'width', 'height', 'dir', 'disabled', 'aria-disabled'],
      });
    }

    this.cleanups.push(() => {
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('wheel', onWheel);
      document.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      for (const type of layoutEvents) {
        document.removeEventListener(type, onLayoutMayChange, { capture: true });
      }
      document.fonts?.removeEventListener?.('loadingdone', onLayoutMayChange);
      layoutObserver?.disconnect();
    });

    this.syncTierState();
  }

  ensureWebGLContext() {
    if (!isBrowser || this.webglReady || this.contextLost) return this.webglReady;
    const cachedSupport = getCachedWebGL2Support();
    if (cachedSupport === false) return false;

    let createdCanvas = false;
    if (!this.canvas) {
      let existing = document.querySelector('canvas[data-glg-engine-canvas]');
      if (!existing) {
        existing = document.createElement('canvas');
        existing.setAttribute('data-glg-engine-canvas', 'true');
        existing.setAttribute('aria-hidden', 'true');
        createdCanvas = true;
      }
      this.canvas = existing;
    }

    const pref = this.config.powerPreference;
    const powerPreference =
      pref === 'high-performance' || pref === 'default' || pref === 'low-power'
        ? pref
        : 'low-power';

    const gl = this.canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference,
    });

    setCachedWebGL2Support(Boolean(gl));
    if (!gl) {
      if (createdCanvas) this.canvas = null;
      return false;
    }
    if (createdCanvas && !this.canvas.isConnected) {
      (document.body || document.documentElement).appendChild(this.canvas);
    }
    this.gl = gl;
    this.contextCount = 1;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh);
        gl.deleteShader(sh);
        throw new Error(`GLG WebGL2 shader compile failed: ${log}`);
      }
      return sh;
    };

    try {
      const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
      const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(`GLG WebGL2 program link failed: ${gl.getProgramInfoLog(prog)}`);
      }
      this.program = prog;

      // Bind std140 UBO block to binding point 0
      const blockIndex = gl.getUniformBlockIndex(prog, 'SurfaceBlock');
      gl.uniformBlockBinding(prog, blockIndex, 0);
      this.ubo = gl.createBuffer();
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.ubo);
      gl.bufferData(gl.UNIFORM_BUFFER, this.uboData.byteLength, gl.DYNAMIC_DRAW);

      this.uniforms = {
        uBackdrop: gl.getUniformLocation(prog, 'uBackdrop'),
        uViewport: gl.getUniformLocation(prog, 'uViewport'),
        uBackdropSize: gl.getUniformLocation(prog, 'uBackdropSize'),
        uOverscanY: gl.getUniformLocation(prog, 'uOverscanY'),
        uScrollDelta: gl.getUniformLocation(prog, 'uScrollDelta'),
        uPointer: gl.getUniformLocation(prog, 'uPointer'),
        uGlobalOptics: gl.getUniformLocation(prog, 'uGlobalOptics'),
        uGlobalExtra: gl.getUniformLocation(prog, 'uGlobalExtra'),
        uSurfaceCount: gl.getUniformLocation(prog, 'uSurfaceCount'),
        uPairCount: gl.getUniformLocation(prog, 'uPairCount'),
      };

      // Shared backdrop texture
      this.backdropTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.backdropTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      // Seed 1×1 neutral texture until first backdrop capture uploads
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([248, 250, 253, 255])
      );
      gl.generateMipmap(gl.TEXTURE_2D);

      const ownedCanvas = this.canvas;
      ownedCanvas.addEventListener('webglcontextlost', (e) => {
        if (this.isDestroying || this.canvas !== ownedCanvas) return;
        e.preventDefault();
        this.contextLost = true;
        this.webglReady = false;
        this.stopRaf();
        this.syncSurfaceDomModes();
      });

      ownedCanvas.addEventListener('webglcontextrestored', () => {
        if (this.isDestroying || this.canvas !== ownedCanvas) return;
        this.contextLost = false;
        this.uploadedBackdropVersion = -1;
        this.ensureWebGLContext();
        this.syncTierState();
      });

      this.resizeCanvas();
      this.webglReady = true;
      return true;
    } catch (error) {
      console.error('[Google Liquid Glass] The WebGL lens failed to start; using the fallback tier.', error);
      this.webglReady = false;
      return false;
    }
  }

  resizeCanvas() {
    if (!isBrowser || !this.canvas) return;
    const vw = Math.max(1, window.innerWidth || 1280);
    const vh = Math.max(1, window.innerHeight || 720);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(vw * dpr);
    const ph = Math.round(vh * dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
      // Size in px, not 100vw/100vh: those differ from the visual viewport while a mobile URL bar shows
      this.canvas.style.width = `${vw}px`;
      this.canvas.style.height = `${vh}px`;
    }
  }

  /** Re-attaches the canvas after a router replaced <body> (Turbo, hx-boost, Astro, …). */
  ensureCanvasAttached() {
    if (this.canvas && !this.canvas.isConnected && document.body) {
      document.body.appendChild(this.canvas);
    }
  }

  /**
   * Checks for a few frames whether the app moved any glass, so lenses never detach from their
   * elements. Costs a handful of layout reads and draws nothing when everything stayed put.
   * @param {boolean} [restyled] whether stacking contexts may have changed as well
   */
  followLayout(restyled = false) {
    if (this.surfaces.size === 0 || getOpticalTier() !== 'webgl2') return;
    this.probeFrames = Math.max(this.probeFrames, PROBE_FRAMES);
    this.probeDeadline = nowMs() + PROBE_LIMIT_MS;
    if (restyled) this.stackingDirty = true;
    this.scheduleTick();
  }

  /**
   * True when `node` wraps a glass surface, so restyling it can change that surface's stacking or
   * clipping. Surfaces restyling themselves (hover, press, ripples) cannot, and stay cheap.
   */
  holdsGlass(node) {
    if (!(node instanceof Node)) return true;
    for (const rec of this.surfaces.values()) {
      if (rec.el !== node && node.contains(rec.el)) return true;
    }
    return false;
  }

  /**
   * Looks for finite transitions and animations still running (endless spinners must not keep us
   * awake) and whether one of them restyles glass directly, e.g. a fade or a radius morph.
   */
  inspectMotion() {
    const motion = { running: false, onGlass: false };
    if (typeof document.getAnimations !== 'function') return motion;
    for (const a of document.getAnimations()) {
      const effect = a.effect;
      if (a.playState !== 'running' || !effect?.target) continue;
      if (!Number.isFinite(Number(effect.getComputedTiming?.().endTime))) continue;
      motion.running = true;
      if (effect.pseudoElement) continue;
      for (const rec of this.surfaces.values()) {
        if (effect.target.contains(rec.el)) {
          motion.onGlass = true;
          return motion;
        }
      }
    }
    return motion;
  }

  /** Surfaces in document (paint) order. */
  getPaintOrder() {
    if (!this.paintOrder) {
      this.paintOrder = Array.from(this.surfaces.values()).sort((a, b) => {
        if (a.el === b.el) return 0;
        return a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
      });
    }
    return this.paintOrder;
  }

  /** Re-checks which surfaces the canvas can composite, switching only those that changed. */
  refreshStacking() {
    this.stackingDirty = false;
    for (const rec of this.surfaces.values()) {
      if (!rec.el?.isConnected || rec.opts.cssOnly || rec.variant === 'overlay') continue;
      const next = inspectStacking(rec.el, window.getComputedStyle(rec.el), rec.variant);
      rec.inheritedOpacity = next.opacity;
      if (next.mode !== rec.stacking.mode) {
        this.applySurfaceDomMode(rec);
        this.dirty = true;
      }
    }
  }

  syncTierState() {
    const tier = getOpticalTier();
    if (tier === 'webgl2' && !prefersReducedTransparency()) {
      const ok = this.ensureWebGLContext();
      if (!ok) {
        setOpticalTier('svg');
        return;
      }
      if (this.canvas) this.canvas.style.display = 'block';
      if (this.surfaces.size > 0) this.ensureSnapshotter();
      this.invalidateStyleCaches();
      this.syncSurfaceDomModes();
      if (this.surfaces.size > 0) this.requestRender('tier-webgl2');
    } else {
      this.stopRaf();
      if (!this.hasAdaptiveBackdropSurface()) {
        this.detachSnapshotter();
      }
      if (this.canvas) {
        this.canvas.style.display = 'none';
        if (this.gl && !this.contextLost) {
          this.gl.disable(this.gl.SCISSOR_TEST);
          this.gl.clearColor(0, 0, 0, 0);
          this.gl.clear(this.gl.COLOR_BUFFER_BIT);
        }
      }
      this.invalidateStyleCaches();
      this.syncSurfaceDomModes();
    }
  }

  applySurfaceDomMode(rec) {
    if (!isBrowser || !rec?.el) return;
    const tier = getOpticalTier();
    const el = rec.el;

    // Tear down any previous SVG filter
    if (rec.svgCleanup) {
      rec.svgCleanup();
      rec.svgCleanup = null;
    }

    // Always strip our own lift attributes before measuring computed position/zIndex so
    // repeated tier switches (e.g. Auto -> WebGL2 -> SVG -> CSS -> Auto) remain 100% idempotent.
    el.removeAttribute('data-glg-static-lift');
    el.removeAttribute('data-glg-z-lift');

    const wantsWebGL =
      tier === 'webgl2' &&
      this.webglReady &&
      !this.contextLost &&
      !prefersReducedTransparency() &&
      !rec.opts.cssOnly &&
      !isModalCovered(el);

    // Overlays keep their own backdrop-filter; every other surface needs a clear view of the canvas
    rec.stacking =
      wantsWebGL && rec.variant !== 'overlay' && el.isConnected
        ? inspectStacking(el, window.getComputedStyle(el), rec.variant)
        : { mode: 'ok', opacity: 1 };
    rec.inheritedOpacity = rec.stacking.opacity;
    const canUseWebGL = wantsWebGL && rec.stacking.mode === 'ok';
    if (rec.stacking.mode === 'ok') el.removeAttribute('data-glg-fallback');
    else el.setAttribute('data-glg-fallback', rec.stacking.mode);

    if (rec.stacking.mode === 'trapped' && !this.inspectMotion().running) {
      warnOnce(
        rec.stacking.culprit,
        `${describe(el)} cannot use the WebGL lens because its ancestor ${describe(rec.stacking.culprit)} creates a stacking context at or below the glass canvas, which would hide the label. Using the per-element fallback. For full optics, remove isolation / transform / opacity / filter / z-index 0-1 (or a finished "both"/"forwards" animation) from that ancestor.`
      );
    }

    if (canUseWebGL) {
      el.setAttribute('data-glg-webgl-active', 'true');
      const cs = window.getComputedStyle(el);
      const pos = cs.position;
      if (pos === 'static') {
        el.setAttribute('data-glg-static-lift', 'true');
      } else {
        const zNum = parseInt(cs.zIndex, 10);
        // Lift positioned glass surfaces whose natural z-index is auto or < 2 so text/icons stay
        // above the z-index: 1 shared WebGL2 canvas (skip decorative lenses like .glg-tabs-lens).
        if (rec.variant !== 'lens' && (cs.zIndex === 'auto' || Number.isNaN(zNum) || zNum < 2)) {
          el.setAttribute('data-glg-z-lift', 'true');
        }
      }
    } else {
      el.removeAttribute('data-glg-webgl-active');
      // Refused by stacking: refract per element instead (lenses and disabled controls stay plain)
      const needsLens = wantsWebGL && rec.variant !== 'lens' && rec.stacking.mode !== 'disabled';
      if ((tier === 'svg' || needsLens) && !prefersReducedTransparency()) {
        rec.svgCleanup = applySvgSdfFilter(el, {
          mode: rec.opts.refractMode || el.getAttribute('data-glg-refract') || 'convex',
          blur: rec.opts.blur ?? VARIANT_PRESETS[rec.variant]?.blur ?? 12,
        });
      }
    }
  }

  syncSurfaceDomModes() {
    for (const rec of this.surfaces.values()) {
      this.applySurfaceDomMode(rec);
    }
  }

  invalidateStyleCaches() {
    for (const rec of this.surfaces.values()) {
      rec.cachedStyle = null;
    }
  }

  readSurfaceStyle(rec) {
    const isDark = rec.tone === 'dark';
    const docTheme = document.documentElement?.getAttribute('data-theme') || '';
    if (
      rec.cachedStyle &&
      rec.cachedStyle.isDark === isDark &&
      rec.cachedStyle.docTheme === docTheme
    ) {
      return rec.cachedStyle;
    }
    const cs = window.getComputedStyle(rec.el);
    const ownOpacity = parseFloat(cs.opacity);
    const hidden = cs.display === 'none' || cs.visibility === 'hidden' || ownOpacity < 0.02;
    const cssRadius = parseFloat(cs.borderTopLeftRadius);
    const radiusIsPercent = /^[\d.]+%/.test(cs.borderTopLeftRadius);
    const preset = VARIANT_PRESETS[rec.variant] || VARIANT_PRESETS.clear;
    let tint = isDark ? preset.darkTint : preset.lightTint;
    if (rec.opts.tint) {
      const parsed = Array.isArray(rec.opts.tint) ? rec.opts.tint : parseTint(rec.opts.tint);
      if (parsed) tint = parsed;
    } else if (rec.variant === 'tinted') {
      const resolved = resolveTintedFill(rec.el, cs);
      if (resolved) tint = resolved;
    }
    const style = {
      isDark,
      docTheme,
      hidden,
      opacity: Number.isFinite(ownOpacity) ? ownOpacity : 1,
      cssRadius: Number.isFinite(cssRadius) ? cssRadius : NaN,
      radiusIsPercent,
      clipChain: rec.variant === 'overlay' ? [] : clippingAncestors(rec.el, cs),
      tint,
    };
    rec.cachedStyle = style;
    return style;
  }

  sampleSurface(rec) {
    if (!isBrowser || !rec?.el) return;
    rec.cachedStyle = null;

    // Adaptive backdrop-luminance tone applies only to translucent backdrop-driven surfaces
    // (clear, card, bar). Semantic tinted/filled/action-pill/FAB buttons, overlays, and lenses
    // preserve their own WCAG-guaranteed M3 container/ink tokens unless explicitly opted in.
    const isBackdropDriven =
      rec.variant === 'clear' || rec.variant === 'card' || rec.variant === 'bar';
    const adaptive =
      rec.opts.adaptiveTone !== undefined
        ? rec.opts.adaptiveTone
        : isBackdropDriven
          ? this.config.adaptiveTone
          : false;

    const isDark = isDarkDocument();
    const tier = getOpticalTier();
    // Skip synchronous getImageData sampling for tinted surfaces without adaptive tone
    // or whenever the snapshotter is dormant (non-WebGL2, non-adaptive).
    const needsAmbientSample =
      adaptive || (tier === 'webgl2' && rec.variant !== 'tinted' && this.config.ambientMirror > 0);
    const snapshotter = needsAmbientSample ? this.ensureSnapshotter() : null;

    if (snapshotter) {
      const sample = snapshotter.sampleElementBackdrop(rec.el);
      rec.ambientRgb = [
        sample.ambientRgb[0] / 255,
        sample.ambientRgb[1] / 255,
        sample.ambientRgb[2] / 255,
      ];
      rec.el.style.setProperty('--glg-ambient-rgb', sample.ambientRgb.join(', '));
      rec.el.style.setProperty('--glg-ambient-border', sample.borderHex);

      this.applyTone(rec, rec.lockedTone || (adaptive ? sample.tone : null), isDark);
      return;
    }

    rec.ambientRgb = isDark ? [0.1, 0.13, 0.18] : [0.95, 0.97, 1.0];
    this.applyTone(rec, rec.lockedTone, isDark);
  }

  /** Sets the ink tone, touching the DOM only when it changes. `null` follows the page theme. */
  applyTone(rec, tone, isDark) {
    rec.tone = tone || (isDark ? 'dark' : 'light');
    const current = rec.el.getAttribute('data-glg-tone');
    if (tone && current !== tone) rec.el.setAttribute('data-glg-tone', tone);
    else if (!tone && current !== null) rec.el.removeAttribute('data-glg-tone');
  }

  refreshAllSamples() {
    for (const rec of this.surfaces.values()) {
      this.sampleSurface(rec);
    }
  }

  /**
   * Takes one snapshot for a whole batch of new surfaces, right after the current task and before
   * the browser paints: glass never appears with an empty backdrop or the wrong ink, and mounting
   * fifty controls costs one capture instead of fifty.
   */
  queueBackdropRefresh() {
    if (this.refreshQueued || !isBrowser) return;
    this.refreshQueued = true;
    queueMicrotask(() => {
      this.refreshQueued = false;
      if (this.isDestroying || this.surfaces.size === 0) return;
      const snapshotter = this.ensureSnapshotter();
      const before = snapshotter?.version;
      snapshotter?.capture();
      if (!snapshotter || snapshotter.version === before) this.refreshAllSamples();
    });
  }

  getSurfaceForElement(el) {
    return el ? this.elToSurface.get(el) || null : null;
  }

  registerSurface(el, opts = {}) {
    if (!el) {
      return {
        id: uid('glg-noop'),
        update() {},
        setPair() {},
        setStretch() {},
        pulse() {},
        setTone() {},
        destroy() {},
      };
    }

    this.ensureInitialized();

    // Reuse existing registration if called twice on same element
    const existing = this.elToSurface.get(el);
    if (existing) {
      existing.handle.update(opts);
      return existing.handle;
    }

    const id = uid('glg-surf');
    const variant = inferVariant(el, opts.variant);
    const rec = {
      id,
      el,
      variant,
      opts: { ...opts },
      lockedTone: opts.tone === 'light' || opts.tone === 'dark' ? opts.tone : null,
      tone: opts.tone === 'dark' ? 'dark' : 'light',
      ambientRgb: [0.95, 0.97, 1.0],
      stretchX: 0,
      stretchY: 0,
      stretchTargetX: 0,
      stretchTargetY: 0,
      pointerMix: 0,
      pointerMixTarget: 0,
      pulseActive: false,
      pulseStart: 0,
      pulseDuration: 560,
      pulseX: 0,
      pulseY: 0,
      lastRect: null,
      cachedStyle: null,
      stacking: { mode: 'ok', opacity: 1 },
      inheritedOpacity: 1,
      svgCleanup: null,
      directPairCleanup: null,
      ro: null,
      handle: null,
    };

    this.surfaces.set(id, rec);
    this.elToSurface.set(el, rec);
    this.paintOrder = null;

    if (isBrowser) {
      if (!el.getAttribute('data-glg-surface') || opts.variant) {
        el.setAttribute('data-glg-surface', variant);
      }
      this.applySurfaceDomMode(rec);
      this.queueBackdropRefresh();

      if (typeof ResizeObserver !== 'undefined') {
        rec.ro = new ResizeObserver(() => {
          rec.cachedStyle = null;
          if (getOpticalTier() === 'webgl2') this.requestRender('surface-resize');
        });
        rec.ro.observe(el);
      }
    }

    const handle = {
      id,
      update: (nextOpts) => {
        rec.cachedStyle = null;
        if (nextOpts && Object.keys(nextOpts).length > 0) {
          Object.assign(rec.opts, nextOpts);
          if (nextOpts.variant) {
            rec.variant = inferVariant(el, nextOpts.variant);
            if (isBrowser) el.setAttribute('data-glg-surface', rec.variant);
          }
          if (nextOpts.tone === 'light' || nextOpts.tone === 'dark') {
            rec.lockedTone = nextOpts.tone;
          } else if (nextOpts.tone === 'auto') {
            rec.lockedTone = null;
          }
          this.applySurfaceDomMode(rec);
          if (this.snapshotter?.version > 0 && !this.refreshQueued) this.sampleSurface(rec);
          else this.queueBackdropRefresh();
        }
        this.requestRender('surface-update');
      },
      setPair: (other, pairOpts = {}) => {
        if (rec.directPairCleanup) {
          rec.directPairCleanup();
          rec.directPairCleanup = null;
        }
        if (other) {
          rec.directPairCleanup = this.linkPair(el, other, pairOpts);
        }
      },
      setStretch: (sx = 0, sy = 0) => {
        rec.stretchTargetX = Math.max(-0.22, Math.min(0.22, Number(sx) || 0));
        rec.stretchTargetY = Math.max(-0.22, Math.min(0.22, Number(sy) || 0));
        this.requestRender('stretch');
      },
      pulse: (xOrOpts, maybeY) => {
        if (prefersReducedMotion()) return;
        const rect = isBrowser ? el.getBoundingClientRect() : { left: 0, top: 0, width: 80, height: 40 };
        let px = rect.left + rect.width * 0.5;
        let py = rect.top + rect.height * 0.5;
        if (typeof xOrOpts === 'number' && typeof maybeY === 'number') {
          px = xOrOpts;
          py = maybeY;
        } else if (xOrOpts && typeof xOrOpts === 'object') {
          if (typeof xOrOpts.clientX === 'number') px = xOrOpts.clientX;
          if (typeof xOrOpts.clientY === 'number') py = xOrOpts.clientY;
          if (typeof xOrOpts.x === 'number') px = xOrOpts.x;
          if (typeof xOrOpts.y === 'number') py = xOrOpts.y;
          if (typeof xOrOpts.duration === 'number') rec.pulseDuration = xOrOpts.duration;
        }
        rec.pulseX = px;
        rec.pulseY = py;
        rec.pulseStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
        rec.pulseActive = true;
        this.requestRender('pulse');
      },
      setTone: (tone) => {
        if (tone === 'light' || tone === 'dark') {
          rec.lockedTone = tone;
          rec.tone = tone;
          if (isBrowser) el.setAttribute('data-glg-tone', tone);
        } else {
          rec.lockedTone = null;
          this.sampleSurface(rec);
        }
        this.requestRender('tone');
      },
      destroy: () => {
        if (!this.surfaces.has(id)) return;
        rec.directPairCleanup?.();
        rec.svgCleanup?.();
        rec.ro?.disconnect();

        // Remove any pairs referencing this surface
        for (const [pkey, p] of this.pairs.entries()) {
          if (p.idA === id || p.idB === id) {
            this.pairs.delete(pkey);
          }
        }

        if (isBrowser) {
          el.removeAttribute('data-glg-webgl-active');
          el.removeAttribute('data-glg-static-lift');
          el.removeAttribute('data-glg-z-lift');
          el.removeAttribute('data-glg-fallback');
        }
        this.surfaces.delete(id);
        this.elToSurface.delete(el);
        this.paintOrder = null;
        this.requestRender('surface-destroy');
      },
    };

    rec.handle = handle;
    this.requestRender('register');
    return handle;
  }

  resolveSurfaceId(target, ownedHandles) {
    if (!target) return null;
    if (typeof target === 'string') return this.surfaces.has(target) ? target : null;
    if (typeof target === 'object' && typeof target.id === 'string' && this.surfaces.has(target.id)) {
      return target.id;
    }
    if (isBrowser && target instanceof Element) {
      const existing = this.elToSurface.get(target);
      if (existing) return existing.id;
      const handle = this.registerSurface(target, { variant: inferVariant(target) });
      ownedHandles.push(handle);
      return handle.id;
    }
    return null;
  }

  linkPair(targetA, targetB, opts = {}) {
    this.ensureInitialized();
    const ownedHandles = [];
    const idA = this.resolveSurfaceId(targetA, ownedHandles);
    const idB = this.resolveSurfaceId(targetB, ownedHandles);
    if (!idA || !idB || idA === idB) {
      ownedHandles.forEach((h) => h.destroy());
      return () => {};
    }

    const pairKey = idA < idB ? `${idA}::${idB}` : `${idB}::${idA}`;
    this.pairs.set(pairKey, {
      idA,
      idB,
      k: opts.k ?? 22,
      strength: opts.strength ?? 1.0,
      maxDistance: opts.maxDistance ?? 56,
    });
    this.requestRender('link-pair');

    let unlinked = false;
    return () => {
      if (unlinked) return;
      unlinked = true;
      this.pairs.delete(pairKey);
      ownedHandles.forEach((h) => h.destroy());
      this.requestRender('unlink-pair');
    };
  }

  setConfig(partial = {}) {
    Object.assign(this.config, partial);
    if ('adaptiveTone' in partial) {
      this.refreshAllSamples();
    }
    if (this.surfaces.size > 0) {
      this.requestRender('config');
    }
    return this.getConfig();
  }

  getConfig() {
    return { ...this.config };
  }

  getStats() {
    // Layout probes only compare positions; they are not rendering work
    const rendering = this.rafId !== null && (this.dirty || this.animating);
    return {
      tier: getOpticalTier(),
      requestedTier: getRequestedOpticalTier(),
      webglSupported: supportsWebGL2(),
      contextCount: this.contextCount,
      surfaceCount: this.surfaces.size,
      visibleCount: this.lastVisibleCount,
      pairCount: this.pairs.size,
      fallbackCount: Array.from(this.surfaces.values()).filter((r) => !/ok|disabled/.test(r.stacking.mode)).length,
      isIdle: !rendering,
      rafActive: rendering,
      framesRendered: this.framesRendered,
      backdropVersion: this.snapshotter ? this.snapshotter.version : 0,
      config: this.getConfig(),
    };
  }

  stopRaf() {
    if (this.rafId !== null && isBrowser) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.lastTickTime = 0;
  }

  requestRender() {
    if (!isBrowser || this.contextLost || this.isDestroying) return;
    if (getOpticalTier() !== 'webgl2' || prefersReducedTransparency()) return;
    if (document.hidden) {
      this.dirty = true;
      return;
    }
    if (!this.webglReady && !this.ensureWebGLContext()) return;

    this.dirty = true;
    this.scheduleTick();
  }

  scheduleTick() {
    if (this.rafId !== null || !this.webglReady || this.contextLost || document.hidden) return;
    this.rafId = window.requestAnimationFrame((now) => this.tick(now));
  }

  uploadBackdropIfNeeded() {
    if (!this.gl || !this.backdropTex) return;
    const snapshotter = this.ensureSnapshotter();
    if (!snapshotter) return;
    const source = snapshotter.getTextureSource();
    if (!source || snapshotter.version === this.uploadedBackdropVersion) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.backdropTex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.generateMipmap(gl.TEXTURE_2D);
      this.uploadedBackdropVersion = snapshotter.version;
    } catch {
      // Ignore cross-origin tainted texture upload gracefully
    }
  }

  tick(now) {
    // Strictly clear rafId first — guarantees 0% idle RAF when settled!
    this.rafId = null;
    if (!this.webglReady || this.contextLost || !this.gl || getOpticalTier() !== 'webgl2') {
      this.lastTickTime = 0;
      return;
    }
    if (document.hidden) {
      this.dirty = true;
      this.lastTickTime = 0;
      return;
    }

    const dt =
      this.lastTickTime > 0
        ? Math.min(0.25, Math.max(0.004, (now - this.lastTickTime) / 1000))
        : 1 / 60;
    this.lastTickTime = now;
    // Frame-rate-independent exponential damping (~220ms settle at both 60fps and low-FPS GPUs)
    const stretchLerp = 1 - Math.exp(-dt * 20);
    const pointerLerp = 1 - Math.exp(-dt * 16);

    const gl = this.gl;
    this.ensureCanvasAttached();
    const motion = this.probeFrames > 0 || now < this.probeDeadline ? this.inspectMotion() : null;
    if (this.stackingDirty) this.refreshStacking();

    const vw = Math.max(1, window.innerWidth || 1280);
    const vh = Math.max(1, window.innerHeight || 720);

    let keepAwake = false;
    const visible = [];
    const idToSlot = new Map();
    const maxCount = Math.min(MAX_SURFACES, this.config.maxSurfaces || MAX_SURFACES);
    const clipCache = new Map(); // scroll pane -> padding box, shared by its surfaces
    const scrollX = window.scrollX || 0;
    const scrollY = window.scrollY || 0;
    const scrolledX = scrollX - this.lastPageScroll.x;
    const scrolledY = scrollY - this.lastPageScroll.y;
    this.lastPageScroll = { x: scrollX, y: scrollY };
    let moved = false;

    for (const rec of this.getPaintOrder()) {
      if (visible.length >= maxCount) break;
      if (!rec.el || !rec.el.isConnected) continue;
      if (rec.el.getAttribute('data-glg-webgl-active') !== 'true') continue;
      if (rec.el.style.opacity === '0' || rec.el.style.display === 'none') {
        rec.lastRect = null;
        continue;
      }

      const rect = rec.el.getBoundingClientRect();
      const prev = rec.lastRect;
      rec.lastRect = rect;
      if (motion?.onGlass) rec.cachedStyle = null;
      if (prev && rec.el.dataset.glgAnimating !== 'true') {
        // Moved relative to both the viewport and the document: the app (not page scroll) moved it
        const dx = rect.left - prev.left;
        const dy = rect.top - prev.top;
        const shiftedX = Math.abs(dx) > 0.1 && Math.abs(dx + scrolledX) > 0.1;
        const shiftedY = Math.abs(dy) > 0.1 && Math.abs(dy + scrolledY) > 0.1;
        const resized = Math.abs(rect.width - prev.width) > 0.1 || Math.abs(rect.height - prev.height) > 0.1;
        if (shiftedX || shiftedY || resized) moved = true;
      }

      // Offscreen viewport & hidden-ancestor culling (display:none returns 0x0)
      if (
        rect.width < 1 ||
        rect.height < 1 ||
        rect.bottom < -36 ||
        rect.top > vh + 36 ||
        rect.right < -36 ||
        rect.left > vw + 36
      ) {
        continue;
      }

      const style = this.readSurfaceStyle(rec);
      const opacity = style.opacity * rec.inheritedOpacity;
      if (style.hidden || opacity < 0.02) continue;

      // Clip to enclosing scroll panes so glass never bleeds over the rest of the app
      const clip = [-NO_CLIP, -NO_CLIP, NO_CLIP, NO_CLIP];
      for (const pane of style.clipChain) {
        let box = clipCache.get(pane);
        if (!box) {
          const r = pane.getBoundingClientRect();
          const left = r.left + pane.clientLeft;
          const top = r.top + pane.clientTop;
          box = [left, top, left + pane.clientWidth, top + pane.clientHeight];
          clipCache.set(pane, box);
        }
        clip[0] = Math.max(clip[0], box[0]);
        clip[1] = Math.max(clip[1], box[1]);
        clip[2] = Math.min(clip[2], box[2]);
        clip[3] = Math.min(clip[3], box[3]);
      }
      if (rect.right < clip[0] || rect.left > clip[2] || rect.bottom < clip[1] || rect.top > clip[3]) continue;

      // Frame-rate-independent smooth damped interpolation for stretch & pointer specular mix
      const dsx = rec.stretchTargetX - rec.stretchX;
      const dsy = rec.stretchTargetY - rec.stretchY;
      if (Math.abs(dsx) > 0.0015 || Math.abs(dsy) > 0.0015) {
        rec.stretchX += dsx * stretchLerp;
        rec.stretchY += dsy * stretchLerp;
        keepAwake = true;
      } else {
        rec.stretchX = rec.stretchTargetX;
        rec.stretchY = rec.stretchTargetY;
      }

      const dpm = rec.pointerMixTarget - rec.pointerMix;
      if (Math.abs(dpm) > 0.008) {
        rec.pointerMix += dpm * pointerLerp;
        keepAwake = true;
      } else {
        rec.pointerMix = rec.pointerMixTarget;
      }

      // Press refractive pulse progression
      let pulseProgress = 0;
      if (rec.pulseActive) {
        pulseProgress = (now - rec.pulseStart) / rec.pulseDuration;
        if (pulseProgress >= 1) {
          rec.pulseActive = false;
          pulseProgress = 0;
        } else {
          keepAwake = true;
        }
      }

      const slot = visible.length;
      idToSlot.set(rec.id, slot);
      visible.push({ rec, rect, style, pulseProgress, clip, opacity });
    }

    this.lastVisibleCount = visible.length;

    // Follow app-driven movement to its end; what the glass covers changed along the way
    if (moved) {
      this.probeFrames = PROBE_FRAMES_MOVING;
      this.probeDeadline = now + PROBE_LIMIT_MS;
      this.snapshotter?.invalidate(false);
    } else if (this.probeFrames > 0) {
      this.probeFrames -= 1;
    }
    const probing = this.probeFrames > 0 || Boolean(motion?.running && now < this.probeDeadline);
    this.animating = keepAwake || Boolean(motion?.onGlass);
    const wake = this.animating || probing;
    const rest = () => {
      if (wake) this.scheduleTick();
      else this.lastTickTime = 0;
    };
    if (!this.dirty && !moved && !keepAwake && !motion?.onGlass) {
      rest();
      return;
    }

    this.resizeCanvas();
    this.uploadBackdropIfNeeded();

    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (visible.length === 0) {
      this.dirty = false;
      this.framesRendered += 1;
      rest();
      return;
    }

    // Pack visible surfaces into std140 UBO buffer & collect padded scissor rects
    const buf = this.uboData;
    const offRect = 0;
    const offParams = MAX_SURFACES * 4;
    const offTint = MAX_SURFACES * 8;
    const offAmbient = MAX_SURFACES * 12;
    const offInteract = MAX_SURFACES * 16;
    const offPulse = MAX_SURFACES * 20;
    const offClip = MAX_SURFACES * 24;
    const offPairs = MAX_SURFACES * 28;
    const scissorRects = [];

    for (let i = 0; i < visible.length; i += 1) {
      const { rec, rect, style, pulseProgress, clip, opacity } = visible[i];
      const preset = VARIANT_PRESETS[rec.variant] || VARIANT_PRESETS.clear;
      const isDark = rec.tone === 'dark';
      const base = i * 4;

      const halfW = rect.width * 0.5;
      const halfH = rect.height * 0.5;
      const cx = rect.left + halfW;
      const cy = rect.top + halfH;
      const radius = Number.isFinite(rec.opts.borderRadius)
        ? rec.opts.borderRadius
        : Number.isFinite(style.cssRadius)
          ? style.radiusIsPercent
            ? (style.cssRadius / 100) * Math.min(rect.width, rect.height)
            : style.cssRadius
          : Math.min(halfW, halfH);

      buf[offRect + base] = cx;
      buf[offRect + base + 1] = cy;
      buf[offRect + base + 2] = halfW;
      buf[offRect + base + 3] = halfH;

      buf[offParams + base] = Math.min(radius, Math.min(halfW, halfH));
      buf[offParams + base + 1] = rec.opts.refract ?? preset.refract;
      buf[offParams + base + 2] = rec.opts.dispersion ?? preset.dispersion;
      buf[offParams + base + 3] = rec.opts.blur ?? preset.blur;

      const tint = style.tint;
      buf[offTint + base] = tint[0];
      buf[offTint + base + 1] = tint[1];
      buf[offTint + base + 2] = tint[2];
      buf[offTint + base + 3] = tint[3];

      buf[offAmbient + base] = rec.ambientRgb[0];
      buf[offAmbient + base + 1] = rec.ambientRgb[1];
      buf[offAmbient + base + 2] = rec.ambientRgb[2];
      buf[offAmbient + base + 3] = isDark ? 1.0 : 0.0;

      buf[offInteract + base] = rec.stretchX;
      buf[offInteract + base + 1] = rec.stretchY;
      buf[offInteract + base + 2] = pulseProgress;
      buf[offInteract + base + 3] = rec.pointerMix;

      const elevation = rec.opts.elevation ?? preset.elevation;
      buf[offPulse + base] = rec.pulseX;
      buf[offPulse + base + 1] = rec.pulseY;
      buf[offPulse + base + 2] = elevation;
      buf[offPulse + base + 3] = opacity;

      buf[offClip + base] = clip[0];
      buf[offClip + base + 1] = clip[1];
      buf[offClip + base + 2] = clip[2];
      buf[offClip + base + 3] = clip[3];

      const padX = halfW * (1 + Math.max(0, rec.stretchX)) + 28;
      const padY = halfH * (1 + Math.max(0, rec.stretchY)) + 28;
      scissorRects.push({ x0: cx - padX, y0: cy - padY, x1: cx + padX, y1: cy + padY });
    }

    // Pack active visible pairs for SDF smooth-min (smin) liquid bridging
    let pairCount = 0;
    for (const pair of this.pairs.values()) {
      if (pairCount >= MAX_PAIRS) break;
      const slotA = idToSlot.get(pair.idA);
      const slotB = idToSlot.get(pair.idB);
      if (slotA === undefined || slotB === undefined) continue;

      const rA = visible[slotA].rect;
      const rB = visible[slotB].rect;
      const gapX = Math.max(0, Math.max(rA.left - rB.right, rB.left - rA.right));
      const gapY = Math.max(0, Math.max(rA.top - rB.bottom, rB.top - rA.bottom));
      const edgeGap = Math.hypot(gapX, gapY);
      const maxD = Math.max(8, pair.maxDistance || 56);
      if (edgeGap > maxD) continue;

      const proximity = 1 - edgeGap / maxD;
      const bridgeAlpha = Math.max(0, Math.min(1, proximity * proximity * (3 - 2 * proximity))) * pair.strength;
      if (bridgeAlpha < 0.02) continue;

      const pbase = offPairs + pairCount * 4;
      buf[pbase] = slotA;
      buf[pbase + 1] = slotB;
      buf[pbase + 2] = pair.k;
      buf[pbase + 3] = bridgeAlpha;
      pairCount += 1;

      const pairPad = pair.k * bridgeAlpha + 28;
      scissorRects.push({
        x0: Math.min(rA.left, rB.left) - pairPad,
        y0: Math.min(rA.top, rB.top) - pairPad,
        x1: Math.max(rA.right, rB.right) + pairPad,
        y1: Math.max(rA.bottom, rB.bottom) + pairPad,
      });
    }

    gl.useProgram(this.program);
    // The canvas starts clear and each pixel is shaded once, so write straight alpha as is.
    // Blending against transparent black would square it, erasing shadows and fraying edges.
    gl.disable(gl.BLEND);

    gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, buf);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.backdropTex);
    gl.uniform1i(this.uniforms.uBackdrop, 0);

    const overscanY = this.snapshotter ? this.snapshotter.overscanY : 160;
    const bdW = this.snapshotter ? this.snapshotter.width : vw;
    const bdH = (this.snapshotter ? this.snapshotter.height : vh) + overscanY * 2;
    const scrollDx = (window.scrollX || 0) - (this.snapshotter ? this.snapshotter.capturedScrollX : 0);
    const scrollDy = (window.scrollY || 0) - (this.snapshotter ? this.snapshotter.capturedScrollY : 0);

    gl.uniform2f(this.uniforms.uViewport, vw, vh);
    gl.uniform2f(this.uniforms.uBackdropSize, bdW, bdH);
    gl.uniform1f(this.uniforms.uOverscanY, overscanY);
    gl.uniform2f(this.uniforms.uScrollDelta, scrollDx, scrollDy);
    gl.uniform2f(this.uniforms.uPointer, this.pointer.x, this.pointer.y);
    gl.uniform4f(
      this.uniforms.uGlobalOptics,
      this.config.refraction,
      this.config.dispersion,
      this.config.specular,
      this.config.ambientMirror
    );
    gl.uniform4f(
      this.uniforms.uGlobalExtra,
      this.config.blur,
      this.config.ior,
      now * 0.001,
      this.pointer.active ? 1.0 : 0.0
    );
    gl.uniform1i(this.uniforms.uSurfaceCount, visible.length);
    gl.uniform1i(this.uniforms.uPairCount, pairCount);

    // Restrict fragment shading to disjoint padded bounding boxes around visible surfaces.
    const merged = mergeScissorRects(scissorRects);
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const scaleX = cw / vw;
    const scaleY = ch / vh;
    let coveredArea = 0;
    for (let i = 0; i < merged.length; i += 1) {
      const r = merged[i];
      const w = Math.max(0, Math.min(vw, r.x1) - Math.max(0, r.x0));
      const h = Math.max(0, Math.min(vh, r.y1) - Math.max(0, r.y0));
      coveredArea += w * h;
    }

    if (coveredArea > vw * vh * 0.7 || merged.length === 0) {
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else {
      gl.enable(gl.SCISSOR_TEST);
      for (let i = 0; i < merged.length; i += 1) {
        const r = merged[i];
        const sx = Math.max(0, Math.floor(r.x0 * scaleX));
        const ex = Math.min(cw, Math.ceil(r.x1 * scaleX));
        const sy = Math.max(0, Math.floor(ch - r.y1 * scaleY));
        const ey = Math.min(ch, Math.ceil(ch - r.y0 * scaleY));
        if (ex > sx && ey > sy) {
          gl.scissor(sx, sy, ex - sx, ey - sy);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
      }
      gl.disable(gl.SCISSOR_TEST);
    }

    this.dirty = false;
    this.framesRendered += 1;

    // Sleep immediately at 0% idle GPU if no active animation/transition remains!
    rest();
  }

  destroy() {
    this.isDestroying = true;
    this.stopRaf();
    for (const rec of Array.from(this.surfaces.values())) {
      rec.handle?.destroy();
    }
    this.stopRaf();
    this.pairs.clear();
    if (this.snapshotterUnsub) {
      this.snapshotterUnsub();
      this.snapshotterUnsub = null;
    }
    if (this.snapshotter) {
      this.snapshotter.destroy();
      this.snapshotter = null;
    }
    this.cleanups.forEach((fn) => fn());
    this.cleanups = [];
    if (this.gl && !this.contextLost) {
      if (this.ubo) this.gl.deleteBuffer(this.ubo);
      if (this.backdropTex) this.gl.deleteTexture(this.backdropTex);
      if (this.program) this.gl.deleteProgram(this.program);
      this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.canvas.remove();
    }
    this.canvas = null;
    this.gl = null;
    this.program = null;
    this.ubo = null;
    this.backdropTex = null;
    this.contextCount = 0;
    this.contextLost = false;
    this.webglReady = false;
    this.uploadedBackdropVersion = -1;
    this.dirty = false;
    this.lastVisibleCount = 0;
    this.initialized = false;
    this.isDestroying = false;
  }
}

let singletonEngine = null;

/**
 * Returns the singleton Tier 1 shared WebGL2 Optical Engine.
 */
export function getOpticalEngine() {
  if (!singletonEngine) {
    singletonEngine = new OpticalEngine();
  }
  return singletonEngine;
}

/**
 * Registers a glass DOM element with the shared optical engine.
 * Automatically handles Tier 1 WebGL2 -> Tier 2 SDF SVG -> Tier 3 CSS -> Solid degradation.
 *
 * @param {HTMLElement} el
 * @param {object} [opts]
 * @returns {{ id: string, update: Function, setPair: Function, setStretch: Function, pulse: Function, setTone: Function, destroy: Function }}
 */
export function registerGlassSurface(el, opts = {}) {
  return getOpticalEngine().registerSurface(el, opts);
}

/**
 * Links two glass elements/surfaces so the WebGL2 SDF shader forms a smooth liquid
 * neck/droplet merge (`smin`) whenever they are close or budding apart.
 *
 * @param {HTMLElement | { id: string } | string} elA
 * @param {HTMLElement | { id: string } | string} elB
 * @param {{ k?: number, strength?: number, maxDistance?: number }} [opts]
 * @returns {() => void} unlink function
 */
export function linkGlassPair(elA, elB, opts = {}) {
  return getOpticalEngine().linkPair(elA, elB, opts);
}

/**
 * Updates global optical shader configuration (refraction, dispersion, blur, specular, ambientMirror, ior, adaptiveTone).
 * @param {Partial<{ refraction: number, dispersion: number, blur: number, specular: number, ambientMirror: number, ior: number, adaptiveTone: boolean, maxSurfaces: number }>} partial
 */
export function setOpticalConfig(partial) {
  return getOpticalEngine().setConfig(partial);
}

/**
 * Returns a snapshot of the global optical configuration.
 */
export function getOpticalConfig() {
  return getOpticalEngine().getConfig();
}

/**
 * Returns live diagnostic stats (tier, contextCount, surfaceCount, visibleCount, isIdle, framesRendered, etc.).
 */
export function getEngineStats() {
  return getOpticalEngine().getStats();
}
