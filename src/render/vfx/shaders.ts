import * as THREE from 'three';
import { OutputShaderMaterial } from '../directOutput';
import { getVfxIntensity, onVfxIntensityChange } from '../../game/fxSettings';

/** Single shared uniform object mutated in-place when `vfxIntensity` changes so every ShaderMaterial updates without shader recompilation. */
export const SHARED_VFX_INTENSITY_UNIFORM: { value: number } = {
  value: getVfxIntensity(),
};

onVfxIntensityChange((intensity) => {
  SHARED_VFX_INTENSITY_UNIFORM.value = intensity;
});

/** Re-synchronizes the shared shader uniform with persisted/current `vfxIntensity` settings. */
export function syncSharedVfxIntensityUniform(): number {
  const v = getVfxIntensity();
  SHARED_VFX_INTENSITY_UNIFORM.value = v;
  return v;
}

/**
 * Translucent ice-cyan/white Fresnel silhouette shader for skinned dash afterimages.
 * Placed on layer 2 with HDR rim luminance (> 1.4) so rims selectively bloom while
 * keeping body silhouettes light and readable.
 */
export function createAfterimageMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.FrontSide,
    uniforms: {
      uAlpha: { value: 1.0 },
      uCoreColor: { value: new THREE.Color(0x32b8ff) },
      uRimColor: { value: new THREE.Vector3(1.60, 2.35, 3.10) },
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
#include <skinning_pars_vertex>
varying vec3 vViewNormal;
varying vec3 vViewPos;
varying float vHeightFade;

void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>

  #include <begin_vertex>
  #include <skinning_vertex>

  vViewNormal = normalize(normalMatrix * objectNormal);
  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  vViewPos = -mvPosition.xyz;
  vHeightFade = smoothstep(0.0, 0.45, transformed.y);
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: /* glsl */ `
uniform float uAlpha;
uniform vec3 uCoreColor;
uniform vec3 uRimColor;
uniform float uVfxIntensity;
varying vec3 vViewNormal;
varying vec3 vViewPos;
varying float vHeightFade;

void main() {
  vec3 N = normalize(vViewNormal);
  vec3 V = normalize(vViewPos);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 1.65);
  vec3 col = mix(uCoreColor * 0.95, uRimColor, fresnel);
  float alpha = uAlpha * (0.44 + 0.56 * fresnel) * mix(0.68, 1.0, vHeightFade) * uVfxIntensity;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}`,
  });
}

/**
 * Non-skinned cyan-white energy material for instanced afterimage halberd silhouettes.
 */
export function createAfterimageWeaponMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute float aAlpha;
varying float vAlpha;
varying vec3 vViewNormal;
varying vec3 vViewPos;

void main() {
  vAlpha = aAlpha;
  vec4 mvPos = vec4(position, 1.0);
  vec3 norm = normal;
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
    norm = mat3(instanceMatrix) * norm;
  #endif
  mvPos = modelViewMatrix * mvPos;
  vViewNormal = normalize(normalMatrix * norm);
  vViewPos = -mvPos.xyz;
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying float vAlpha;
varying vec3 vViewNormal;
varying vec3 vViewPos;

void main() {
  if (vAlpha < 0.004) discard;
  vec3 N = normalize(vViewNormal);
  vec3 V = normalize(vViewPos);
  float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1.4);
  vec3 col = mix(vec3(0.28, 0.78, 1.15), vec3(1.65, 2.40, 3.05), rim);
  float a = vAlpha * (0.50 + 0.50 * rim) * uVfxIntensity;
  if (a < 0.004) discard;
  gl_FragColor = vec4(col, a);
}`,
  });
}

/**
 * Golden-orange additive blade trail shader (base -> tip along v, age along u).
 * Leading edge near the spear tip exceeds bloom luminance threshold (1.40) for crisp wuxia glow.
 */
export function createBladeTrailMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uCutAlpha: { value: 1.0 },
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute float aAge;
varying vec2 vUv;
varying float vAge;

void main() {
  vUv = uv;
  vAge = aAge;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform float uCutAlpha;
uniform float uVfxIntensity;
varying vec2 vUv;
varying float vAge;

void main() {
  float life = clamp(1.0 - vAge, 0.0, 1.0);
  if (life <= 0.002 || uCutAlpha <= 0.002) discard;

  // vUv.y = 0 at blade base, 1 at spear tip
  float bladeGrad = smoothstep(0.0, 0.35, vUv.y);
  float tipHighlight = smoothstep(0.70, 1.0, vUv.y);

  vec3 tailCol = vec3(1.25, 0.28, 0.05);
  vec3 midCol = vec3(2.20, 0.92, 0.16);
  vec3 coreCol = vec3(2.90, 2.40, 1.15);

  vec3 col = mix(tailCol, midCol, pow(life, 0.65));
  col = mix(col, coreCol, pow(life, 1.8) * (0.45 + 0.55 * tipHighlight));

  float edgeSoft = smoothstep(0.0, 0.15, vUv.y) * smoothstep(1.0, 0.93, vUv.y * 0.94);
  float alpha = pow(life, 1.45) * (0.35 + 0.65 * bladeGrad) * edgeSoft * uCutAlpha * 0.85;
  gl_FragColor = vec4(col * uVfxIntensity, alpha);
}`,
  });
}

/**
 * Ice-cyan & white dash ribbon shader trailing behind the torso during high-speed Phong Lôi dashes.
 */
export function createDashRibbonMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uCutAlpha: { value: 1.0 },
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute float aAge;
varying vec2 vUv;
varying float vAge;

void main() {
  vUv = uv;
  vAge = aAge;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform float uCutAlpha;
uniform float uVfxIntensity;
varying vec2 vUv;
varying float vAge;

void main() {
  float life = clamp(1.0 - vAge, 0.0, 1.0);
  if (life <= 0.002 || uCutAlpha <= 0.002) discard;

  float centerMask = 1.0 - abs(vUv.y * 2.0 - 1.0);
  float beam = pow(clamp(centerMask, 0.0, 1.0), 1.45);
  vec3 outerCol = vec3(0.45, 1.25, 2.15);
  vec3 coreCol = vec3(1.85, 2.45, 3.00);
  vec3 col = mix(outerCol, coreCol, beam * pow(life, 1.2));

  float alpha = pow(life, 1.35) * beam * uCutAlpha * 0.72;
  gl_FragColor = vec4(col * uVfxIntensity, alpha);
}`,
  });
}

/**
 * Pointed cyan-white spearhead dash streak shader for InstancedMesh crossed-quads.
 */
export function createDashStreakMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute float aAlpha;
varying vec2 vUv;
varying float vAlpha;

void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vec4 mvPos = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
  #endif
  mvPos = modelViewMatrix * mvPos;
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vUv;
varying float vAlpha;

void main() {
  if (vAlpha <= 0.004) discard;
  // vUv.y = 0 at tail, 1 at leading dart tip
  float y = vUv.y;
  float widthLimit = mix(0.05, 0.96, pow(y, 0.65)) * (1.0 - smoothstep(0.75, 1.0, y));
  float dx = abs(vUv.x - 0.5) * 2.0;
  float shape = smoothstep(max(0.02, widthLimit), 0.0, dx);
  float tailFade = smoothstep(0.0, 0.30, y);
  float core = smoothstep(0.38, 0.0, dx) * smoothstep(0.25, 0.92, y);

  vec3 col = mix(vec3(0.55, 1.45, 2.40), vec3(2.20, 2.75, 3.10), core);
  float a = shape * tailFade * vAlpha * 0.88;
  if (a <= 0.004) discard;
  gl_FragColor = vec4(col * uVfxIntensity, a);
}`,
  });
}

/**
 * Universal pooled particle shader supporting 4 distinct procedural shapes via aKind:
 * 0 = soft snow dust puff (LDR <= 0.95, does NOT bloom)
 * 1 = sharp 4-point spark / glint (HDR, blooms)
 * 2 = 6-petal snowflake / blossom petal (crisp wuxia crystal)
 * 3 = soft glowing chi orb (HDR, blooms)
 */
export function createParticleMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uViewportScale: { value: 420.0 },
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
attribute float aKind;
uniform float uViewportScale;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;

void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vKind = aKind;
  if (aAlpha <= 0.002) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  float dist = max(1.2, -mvPos.z);
  gl_PointSize = clamp((aSize * uViewportScale) / dist, 2.0, 56.0);
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec3 vColor;
varying float vAlpha;
varying float vKind;

void main() {
  if (vAlpha <= 0.002) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float mask = 0.0;
  if (vKind < 0.5) {
    // 0: Soft snow dust puff (subtle non-blooming mist)
    mask = smoothstep(1.0, 0.15, r);
    mask *= mask;
  } else if (vKind < 1.5) {
    // 1: Sharp spark / 4-point glint
    float star = max(
      exp(-abs(p.x) * 7.5) * (1.0 - abs(p.y)),
      exp(-abs(p.y) * 7.5) * (1.0 - abs(p.x))
    );
    float core = smoothstep(0.65, 0.0, r);
    mask = clamp(core * 0.7 + star * 0.85, 0.0, 1.0);
  } else if (vKind < 2.5) {
    // 2: 6-petal snowflake / blossom crystal
    float ang = atan(p.y, p.x);
    float petals = 0.55 + 0.45 * cos(ang * 6.0);
    float edge = smoothstep(petals, petals * 0.38, r);
    float center = smoothstep(0.32, 0.0, r);
    mask = clamp(edge * 0.85 + center * 0.4, 0.0, 1.0);
  } else {
    // 3: Glowing orb mote
    mask = pow(1.0 - r, 1.75);
  }

  float a = mask * vAlpha * uVfxIntensity;
  if (a <= 0.004) discard;
  gl_FragColor = vec4(vColor, a);
}`,
  });
}

/**
 * Instanced expanding ring / crit starburst / shockwave / heal ring shader.
 * aParams = vec4(progress 0..1, kind 0..3, intensity, seed).
 */
export function createRingEffectMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute vec4 aParams;
attribute vec3 aColor;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  vUv = uv;
  vParams = aParams;
  vColor = aColor;
  vec4 mvPos = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
  #endif
  mvPos = modelViewMatrix * mvPos;
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  float prog = vParams.x;
  float kind = vParams.y;
  float intensity = vParams.z;
  float seed = vParams.w;
  if (intensity <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float ang = atan(p.y, p.x) + seed;
  float alpha = 0.0;

  if (kind < 0.5) {
    // 0: Crisp thin ring (hit flash & kep-window tip ring)
    float ringR = mix(0.28, 0.90, prog);
    float width = mix(0.11, 0.045, prog);
    float ring = smoothstep(width, 0.0, abs(r - ringR));
    alpha = ring * (1.0 - smoothstep(0.45, 1.0, prog)) * 0.82;
  } else if (kind < 1.5) {
    // 1: Crit golden starburst + double shock ring
    float ringR = mix(0.22, 0.92, prog);
    float ring = smoothstep(0.09, 0.0, abs(r - ringR));
    float innerRing = smoothstep(0.06, 0.0, abs(r - ringR * 0.62));
    float rays = pow(max(abs(cos(ang * 2.0)), abs(sin(ang * 2.0))), 10.0) * (1.0 - r);
    float core = smoothstep(0.32, 0.0, r) * (1.0 - prog);
    alpha = (ring + innerRing * 0.6 + rays * 0.9 + core) * (1.0 - smoothstep(0.5, 1.0, prog)) * 0.84;
  } else if (kind < 2.5) {
    // 2: Slam 66 ground shockwave
    float waveR = mix(0.18, 0.94, pow(prog, 0.68));
    float wave = smoothstep(0.13, 0.0, abs(r - waveR));
    float trailWave = smoothstep(0.16, 0.0, abs(r - waveR * 0.70)) * 0.55;
    float radialStreak = 0.82 + 0.18 * sin(ang * 12.0);
    alpha = (wave + trailWave) * radialStreak * (1.0 - smoothstep(0.45, 1.0, prog));
  } else if (kind < 3.5) {
    // 3: Healing emerald lotus aura ring
    float ringR = mix(0.42, 0.90, prog);
    float ring = smoothstep(0.14, 0.0, abs(r - ringR));
    float innerGlow = smoothstep(0.80, 0.12, r) * 0.45;
    float petalMod = 0.80 + 0.20 * sin(ang * 6.0 + prog * 4.0);
    alpha = (ring * petalMod + innerGlow) * sin(prog * 3.14159);
  } else {
    // 4: Thin 2m blade slash wave ring (Đao khách F1 splash)
    float waveR = mix(0.32, 0.96, pow(prog, 0.55));
    float width = mix(0.055, 0.024, prog);
    float ring = smoothstep(width, 0.0, abs(r - waveR));
    float sheen = 0.72 + 0.28 * sin(ang * 4.0 + prog * 6.0);
    alpha = ring * sheen * (1.0 - smoothstep(0.35, 1.0, prog)) * 0.78;
  }

  alpha = clamp(alpha * intensity, 0.0, 1.0);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(vColor * uVfxIntensity, alpha);
}`,
  });
}

/**
 * Vertical light pillar / ascending aura cylinder shader for Slam 66, KepRelease, and Potion heal.
 * aParams = vec4(progress 0..1, kind 0..2, intensity, seed).
 */
export function createPillarMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute vec4 aParams;
attribute vec3 aColor;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;
varying vec3 vViewNormal;
varying vec3 vViewPos;

void main() {
  vUv = uv;
  vParams = aParams;
  vColor = aColor;
  vec4 mvPos = vec4(position, 1.0);
  vec3 norm = normal;
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
    norm = mat3(instanceMatrix) * norm;
  #endif
  mvPos = modelViewMatrix * mvPos;
  vViewNormal = normalize(normalMatrix * norm);
  vViewPos = -mvPos.xyz;
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;
varying vec3 vViewNormal;
varying vec3 vViewPos;

void main() {
  float prog = vParams.x;
  float kind = vParams.y;
  float intensity = vParams.z;
  float seed = vParams.w;
  if (intensity <= 0.002) discard;

  vec3 N = normalize(vViewNormal);
  vec3 V = normalize(vViewPos);
  float centerFacing = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 0.75);

  float verticalFade = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
  float streaks = 0.65 + 0.35 * sin(vUv.x * 25.1327 + seed - prog * 8.0);

  float env = 1.0;
  if (kind < 0.5) {
    // 0: Top-down Slam 66 beam (snaps down quickly, fades over 0.38s)
    float sweep = smoothstep(1.0, 0.0, vUv.y - (1.0 - prog * 3.5));
    env = sweep * (1.0 - smoothstep(0.25, 1.0, prog));
  } else if (kind < 1.5) {
    // 1: Grand KepRelease sky pillar
    env = sin(min(1.0, prog * 4.0) * 1.5708) * (1.0 - smoothstep(0.35, 1.0, prog));
  } else {
    // 2: Rising emerald heal aura spirals
    float spiral = 0.5 + 0.5 * sin(vUv.x * 18.8495 + vUv.y * 8.0 - prog * 14.0);
    streaks = mix(0.4, 1.2, spiral);
    env = sin(prog * 3.14159);
    verticalFade = smoothstep(0.0, 0.10, vUv.y) * smoothstep(1.0, 0.18, vUv.y);
  }

  float alpha = clamp(centerFacing * verticalFade * streaks * env * intensity * 0.78, 0.0, 1.0);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(vColor * uVfxIntensity, alpha);
}`,
  });
}

/**
 * Procedural GLSL Bagua (Bát Quái) ground seal shader for `kepRelease`.
 * Renders Taiji center, octagon frame, all 8 solid/broken trigram bars, and expanding outer rune ring.
 */
export function createBaguaSealMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute vec4 aParams;
attribute vec3 aColor;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  vUv = uv;
  vParams = aParams;
  vColor = aColor;
  vec4 mvPos = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
  #endif
  mvPos = modelViewMatrix * mvPos;
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

const float PI = 3.14159265;

void main() {
  float prog = vParams.x;
  float intensity = vParams.z;
  float seed = vParams.w;
  if (intensity <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float rot = seed + prog * 1.15;
  float ang = atan(p.y, p.x);
  float angRot = ang + rot;
  float angOuter = ang - rot * 0.7;

  // Inner circle + Taiji swirl glow
  float innerRing = smoothstep(0.028, 0.0, abs(r - 0.23));
  float taijiSwirl = smoothstep(0.22, 0.0, r) * (0.45 + 0.55 * sin(angRot * 2.0 + r * 14.0));

  // Octagonal border ring around Taiji
  float sectorStep = PI * 0.25;
  float octLocal = mod(angRot + sectorStep * 0.5, sectorStep) - sectorStep * 0.5;
  float octDist = r * cos(octLocal);
  float octRing = smoothstep(0.022, 0.0, abs(octDist - 0.30));

  // 8 Trigrams (Bát Quái): 3 bars per octant, encoding bits 0..7
  float sectorIdx = floor(mod(angRot + sectorStep * 0.5, PI * 2.0) / sectorStep);
  float barArc = smoothstep(0.30, 0.24, abs(octLocal));
  float yinGap = smoothstep(0.04, 0.07, abs(octLocal));

  float b0 = smoothstep(0.021, 0.0, abs(r - 0.40));
  float b1 = smoothstep(0.021, 0.0, abs(r - 0.48));
  float b2 = smoothstep(0.021, 0.0, abs(r - 0.56));

  int bits = int(sectorIdx);
  float solid0 = mod(float(bits), 2.0) >= 0.5 ? 1.0 : yinGap;
  float solid1 = mod(floor(float(bits) / 2.0), 2.0) >= 0.5 ? 1.0 : yinGap;
  float solid2 = mod(floor(float(bits) / 4.0), 2.0) >= 0.5 ? 1.0 : yinGap;

  float trigrams = barArc * (b0 * solid0 + b1 * solid1 + b2 * solid2);

  // Outer rotating rune frame & cardinal flares
  float outerRing1 = smoothstep(0.026, 0.0, abs(r - 0.68));
  float outerRing2 = smoothstep(0.018, 0.0, abs(r - 0.76));
  float ticks = smoothstep(0.035, 0.0, abs(r - 0.72)) * pow(max(0.0, sin(angOuter * 16.0)), 6.0);
  float shock = smoothstep(0.06, 0.0, abs(r - mix(0.25, 0.96, pow(prog, 0.65)))) * (1.0 - prog);

  float env = smoothstep(0.0, 0.08, prog) * (1.0 - smoothstep(0.62, 1.0, prog));
  float goldPattern = innerRing + octRing + trigrams * 1.25 + outerRing1 + outerRing2 + ticks + shock * 0.8;
  float cyanEnergy = taijiSwirl * 0.7 + smoothstep(0.66, 0.34, r) * 0.18;

  vec3 goldCol = vColor;
  vec3 cyanCol = vec3(0.95, 2.05, 2.55);

  vec3 finalCol = goldCol * goldPattern + cyanCol * cyanEnergy;
  float alpha = clamp((goldPattern + cyanEnergy) * env * intensity, 0.0, 1.5);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(finalCol * env * intensity * uVfxIntensity, alpha);
}`,
  });
}

/**
 * Subtle snow footprint depression decal shader (non-HDR, never blooms).
 */
export function createFootprintMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {},
    vertexShader: /* glsl */ `
attribute float aAlpha;
varying vec2 vUv;
varying float vAlpha;

void main() {
  vUv = uv;
  vAlpha = aAlpha;
  vec4 mvPos = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
  #endif
  mvPos = modelViewMatrix * mvPos;
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
varying vec2 vUv;
varying float vAlpha;

void main() {
  if (vAlpha <= 0.004) discard;
  vec2 p = vUv * 2.0 - 1.0;
  // Slightly tapered boot-sole silhouette
  p.x /= mix(0.75, 1.0, smoothstep(-0.7, 0.6, p.y));
  float d = length(vec2(p.x * 1.25, p.y));
  float printMask = smoothstep(0.95, 0.35, d);
  float a = printMask * vAlpha * 0.36;
  if (a <= 0.004) discard;
  // Soft cool blue-slate snow indentation shadow (LDR < 0.8, no bloom)
  gl_FragColor = vec4(0.56, 0.67, 0.80, a);
}`,
  });
}

/**
 * Procedural icy white-cyan helical wind vortex shader for `phongLoi` Dash 4 spin slash.
 */
export function createWhirlwindMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute vec4 aParams;
attribute vec3 aColor;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;
varying vec3 vViewNormal;
varying vec3 vViewPos;

void main() {
  vUv = uv;
  vParams = aParams;
  vColor = aColor;
  vec3 pos = position;
  float prog = aParams.x;
  float seed = aParams.z;
  float twistAng = pos.y * 2.4 - prog * 18.0 + seed;
  float c = cos(twistAng);
  float s = sin(twistAng);
  float wobble = 1.0 + 0.09 * sin(pos.y * 5.0 - prog * 16.0);
  pos.xz = mat2(c, -s, s, c) * pos.xz * wobble;

  vec4 mvPos = vec4(pos, 1.0);
  vec3 norm = normal;
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
    norm = mat3(instanceMatrix) * norm;
  #endif
  mvPos = modelViewMatrix * mvPos;
  vViewNormal = normalize(normalMatrix * norm);
  vViewPos = -mvPos.xyz;
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;
varying vec3 vViewNormal;
varying vec3 vViewPos;

void main() {
  float prog = vParams.x;
  float intensity = vParams.y;
  float seed = vParams.z;
  if (intensity <= 0.002) discard;

  vec3 N = normalize(vViewNormal);
  vec3 V = normalize(vViewPos);
  float facing = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 0.55);

  float theta = vUv.x * 6.2831853;
  float s1 = pow(max(0.0, sin(theta * 3.0 - vUv.y * 16.0 - prog * 28.0 + seed)), 2.8);
  float s2 = pow(max(0.0, sin(theta * 5.0 - vUv.y * 23.0 - prog * 36.0 + seed * 1.7)), 3.5);
  float bands = s1 * 0.85 + s2 * 0.70 + 0.14;

  float vFade = smoothstep(0.0, 0.15, vUv.y) * smoothstep(1.0, 0.22, vUv.y);
  float env = smoothstep(0.0, 0.12, prog) * (1.0 - smoothstep(0.55, 1.0, prog));

  vec3 coreCol = mix(vColor, vec3(2.15, 2.75, 3.15), s1 * 0.55);
  float alpha = clamp(facing * vFade * bands * env * intensity * 0.85, 0.0, 1.2);
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(coreCol * uVfxIntensity, alpha);
}`,
  });
}

/**
 * Pooled HDR zigzag lightning bolt ribbon shader with a 3-beat electric flicker envelope.
 */
export function createLightningBoltMaterial(slotCount = 8): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uSlotAlpha: { value: new Array(slotCount).fill(0) },
      uSlotProg: { value: new Array(slotCount).fill(0) },
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute float aSlotIndex;
attribute vec2 aRibbonUv;
uniform float uSlotAlpha[8];
uniform float uSlotProg[8];
varying vec2 vRibbonUv;
varying float vAlpha;
varying float vProg;

void main() {
  int idx = int(clamp(aSlotIndex + 0.5, 0.0, 7.0));
  vRibbonUv = aRibbonUv;
  vAlpha = uSlotAlpha[idx];
  vProg = uSlotProg[idx];
  if (vAlpha <= 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vRibbonUv;
varying float vAlpha;
varying float vProg;

void main() {
  if (vAlpha <= 0.004) discard;
  float crossDist = abs(vRibbonUv.x);
  float core = smoothstep(0.45, 0.0, crossDist);
  float halo = pow(clamp(1.0 - crossDist, 0.0, 1.0), 1.75);
  float tipFade = smoothstep(0.0, 0.05, vRibbonUv.y) * smoothstep(1.0, 0.92, vRibbonUv.y);

  vec3 haloCol = vec3(0.65, 1.85, 3.30);
  vec3 coreCol = vec3(2.85, 3.25, 3.90);
  vec3 col = mix(haloCol, coreCol, core);

  float a = (halo * 0.72 + core * 0.95) * tipFade * vAlpha;
  if (a <= 0.004) discard;
  gl_FragColor = vec4(col * uVfxIntensity, clamp(a, 0.0, 1.4));
}`,
  });
}

/**
 * Very subtle fullscreen clip-space electric flash overlay active briefly on lightning strikes.
 */
export function createScreenFlashMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uAlpha: { value: 0.0 },
      uColor: { value: new THREE.Color(0xcceeff) },
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform float uAlpha;
uniform vec3 uColor;
uniform float uVfxIntensity;
void main() {
  if (uAlpha <= 0.001) discard;
  gl_FragColor = vec4(uColor * uAlpha * uVfxIntensity, uAlpha);
}`,
  });
}

/**
 * Glowing golden radiating ground fracture decal shader (fades over 1.0s).
 */
export function createGroundCrackMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute vec4 aParams;
attribute vec3 aColor;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  vUv = uv;
  vParams = aParams;
  vColor = aColor;
  vec4 mvPos = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
  #endif
  mvPos = modelViewMatrix * mvPos;
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  float prog = vParams.x;
  float intensity = vParams.y;
  float seed = vParams.z;
  if (intensity <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 0.98) discard;

  float ang = atan(p.y, p.x) + seed;
  // Jagged multi-ray fracture field (7 main cracks + secondary forks)
  float sectors = 7.0;
  float sectorId = floor((ang + 3.14159265) / (6.2831853 / sectors));
  float localAng = mod(ang + 3.14159265, 6.2831853 / sectors) - (3.14159265 / sectors);
  float zig = 0.065 * sin(r * 19.0 + sectorId * 3.1 + seed) + 0.032 * cos(r * 37.0 - seed);
  float distMain = abs(localAng * max(0.08, r) - zig * r);

  float forkAng = abs(localAng - sign(localAng) * 0.22 * smoothstep(0.28, 0.78, r)) * r;
  float crackMain = smoothstep(0.042, 0.005, distMain);
  float crackFork = smoothstep(0.026, 0.004, forkAng) * smoothstep(0.24, 0.55, r);
  float coreImpact = smoothstep(0.22, 0.0, r) * 0.85;

  float radialLimit = mix(0.18, 0.98, smoothstep(0.0, 0.10, prog));
  float radialMask = smoothstep(radialLimit, radialLimit - 0.16, r);
  float fadeEnv = smoothstep(0.0, 0.05, prog) * (1.0 - smoothstep(0.18, 1.0, prog));

  float crack = clamp(crackMain + crackFork * 0.8 + coreImpact, 0.0, 1.0) * radialMask;
  if (crack <= 0.01) discard;

  vec3 outerScorch = vec3(0.32, 0.18, 0.05);
  vec3 goldGlow = vColor * mix(1.0, 1.45, coreImpact);
  vec3 col = mix(outerScorch, goldGlow, smoothstep(0.15, 0.72, crack));
  float alpha = crack * fadeEnv * intensity * uVfxIntensity;
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(col * (0.4 + 0.9 * fadeEnv), clamp(alpha, 0.0, 1.0));
}`,
  });
}

/**
 * Pooled soft translucent green mist/dust shader for Ninja Bạo Độc 3.5m AoE.
 * aParams = vec4(progress 0..1, kind 0=ground/1=puff, maxOpacity, seed).
 */
export function createPoisonMistMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute vec4 aParams;
attribute vec3 aColor;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  vUv = uv;
  vParams = aParams;
  vColor = aColor;
  vec4 mvPos = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
  #endif
  mvPos = modelViewMatrix * mvPos;
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  float prog = vParams.x;
  float kind = vParams.y;
  float maxOpacity = vParams.z;
  float seed = vParams.w;
  if (maxOpacity <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float env = smoothstep(0.0, 0.15, prog) * (1.0 - smoothstep(0.32, 1.0, prog));
  float mask = 0.0;
  if (kind < 0.5) {
    float ang = atan(p.y, p.x) + seed;
    float swirl = 0.88 + 0.12 * sin(ang * 3.0 + r * 5.0 - prog * 3.5) * cos(ang * 5.0 - r * 3.0 + prog * 2.5);
    float radial = smoothstep(1.0, 0.22, r / swirl);
    float wisp = 0.68 + 0.32 * sin(p.x * 4.2 + seed + prog * 2.6) * cos(p.y * 4.2 - seed - prog * 2.2);
    mask = radial * wisp;
  } else {
    float radial = smoothstep(1.0, 0.08, r);
    radial *= radial;
    float wisp = 0.78 + 0.22 * sin(p.x * 3.4 + seed) * cos(p.y * 3.4 - seed + prog * 2.0);
    mask = radial * wisp;
  }

  float a = clamp(mask * env * maxOpacity * uVfxIntensity, 0.0, 1.0);
  if (a <= 0.004) discard;
  gl_FragColor = vec4(vColor, a);
}`,
  });
}

/**
 * Pooled soft red fiery dust & ground rim shader for 13l Rage (Nộ) state.
 * aParams = vec4(phase, kind 0=groundRim/1=fireDust, maxOpacity, seed).
 */
export function createRageAuraMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute vec4 aParams;
attribute vec3 aColor;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  vUv = uv;
  vParams = aParams;
  vColor = aColor;
  vec4 mvPos = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
  #endif
  mvPos = modelViewMatrix * mvPos;
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  float phase = vParams.x;
  float kind = vParams.y;
  float maxOpacity = vParams.z;
  float seed = vParams.w;
  if (maxOpacity <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float mask = 0.0;
  if (kind < 0.5) {
    float ang = atan(p.y, p.x) + seed;
    float shimmer = 0.78 + 0.22 * sin(ang * 5.0 - phase * 4.2) * cos(ang * 3.0 + phase * 3.1);
    float ring = smoothstep(0.24, 0.0, abs(r - 0.68)) * shimmer;
    float inner = smoothstep(0.82, 0.15, r) * 0.25;
    mask = ring + inner;
  } else {
    float life = sin(clamp(phase, 0.0, 1.0) * 3.14159265);
    float radial = smoothstep(1.0, 0.06, r);
    radial = pow(radial, 1.65);
    float wisp = 0.72 + 0.28 * sin(p.x * 4.0 + seed + phase * 5.0) * cos(p.y * 4.0 - seed - phase * 4.0);
    mask = radial * wisp * life;
  }

  float a = clamp(mask * maxOpacity * uVfxIntensity, 0.0, 1.0);
  if (a <= 0.004) discard;
  gl_FragColor = vec4(vColor, a);
}`,
  });
}

/**
 * Pooled team & tier aura shader for Thế Lực Chiến:
 * aParams = vec4(phase, kind 0=groundDisc / 1=bodyShroud / 2=risingEmber, maxOpacity, seed).
 */
export function createTeamAuraMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
attribute vec4 aParams;
attribute vec3 aColor;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  vUv = uv;
  vParams = aParams;
  vColor = aColor;
  vec4 mvPos = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPos = instanceMatrix * mvPos;
  #endif
  mvPos = modelViewMatrix * mvPos;
  gl_Position = projectionMatrix * mvPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;

void main() {
  float phase = vParams.x;
  float kind = vParams.y;
  float maxOpacity = vParams.z;
  float seed = vParams.w;
  if (maxOpacity <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float mask = 0.0;
  if (kind < 0.5) {
    // 0: Soft dusty ground disc + swirling outer mist ring
    float ang = atan(p.y, p.x) + seed;
    float swirl = 0.80 + 0.20 * sin(ang * 4.0 + r * 3.5 - phase * 2.4) * cos(ang * 3.0 - phase * 1.8);
    float disc = smoothstep(0.96, 0.14, r) * 0.36;
    float haloRing = smoothstep(0.28, 0.0, abs(r - 0.64)) * 0.78 * swirl;
    float outerEdge = smoothstep(1.0, 0.72, r);
    mask = (disc + haloRing) * outerEdge;
  } else if (kind < 1.5) {
    // 1: Soft dusty body halo shroud around torso
    float softFall = pow(smoothstep(1.0, 0.06, r), 1.65);
    float rimAura = smoothstep(0.92, 0.48, r) * smoothstep(0.08, 0.52, r);
    float wisp = 0.84 + 0.16 * sin(p.y * 4.5 - phase * 4.2 + seed) * cos(p.x * 3.8 + seed);
    mask = (softFall * 0.62 + rimAura * 0.42) * wisp;
  } else {
    // 2: Rising ember / fire spark mote
    float life = sin(clamp(phase, 0.0, 1.0) * 3.14159265);
    float core = smoothstep(0.45, 0.0, r);
    float halo = pow(smoothstep(1.0, 0.05, r), 1.9);
    mask = clamp(halo * 0.65 + core * 0.75, 0.0, 1.0) * life;
  }

  float a = clamp(mask * maxOpacity * uVfxIntensity, 0.0, 1.0);
  if (a <= 0.004) discard;
  gl_FragColor = vec4(vColor, a);
}`,
  });
}
