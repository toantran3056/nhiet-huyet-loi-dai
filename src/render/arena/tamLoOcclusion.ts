import * as THREE from 'three';

export const TAM_LO_OCC_RADIUS = 0.11;
export const TAM_LO_OCC_SOFT_EDGE_RATIO = 0.30;
export const TAM_LO_OCC_MIN_COVERAGE = 0.30;
export const TAM_LO_OCC_LERP_SEC = 0.15;

export interface TamLoOcclusionUniforms {
  readonly uTamLoOccEnabled: { value: number };
  readonly uTamLoOccHeroUv: { value: THREE.Vector2 };
  readonly uTamLoOccHeroDepth: { value: number };
  readonly uTamLoOccRadius: { value: number };
  readonly uTamLoOccAspect: { value: number };
}

export interface TamLoOcclusionState {
  radius: number;
}

export interface TamLoOcclusionUpdateInput {
  readonly heroPos: { readonly x: number; readonly y: number; readonly z: number } | null;
  readonly isAlive: boolean;
  readonly camera: THREE.Camera | null;
  readonly dt?: number;
  /** Optional override to smoothly fade radius down to 0 without cutting enabled abruptly. */
  readonly active?: boolean;
  /** Optional viewport aspect fallback when camera is not a PerspectiveCamera. */
  readonly aspect?: number;
}

export interface TamLoOcclusionController {
  readonly uniforms: TamLoOcclusionUniforms;
  readonly state: TamLoOcclusionState;
  update(input: TamLoOcclusionUpdateInput): void;
  reset(): void;
}

const _occWorldVec = new THREE.Vector3();
const _occViewVec = new THREE.Vector3();
const _occNdcVec = new THREE.Vector3();

export function createTamLoOcclusionUniforms(): TamLoOcclusionUniforms {
  return {
    uTamLoOccEnabled: { value: 0 },
    uTamLoOccHeroUv: { value: new THREE.Vector2(0.5, 0.5) },
    uTamLoOccHeroDepth: { value: 0 },
    uTamLoOccRadius: { value: 0 },
    uTamLoOccAspect: { value: 16 / 9 },
  };
}

/**
 * Pure/zero-alloc uniform updater for the Tam Lộ camera-to-hero occlusion dither fade.
 * Turns the effect off immediately when hero is dead or absent, and lerps screen-space radius
 * smoothly over ~150ms otherwise to avoid visual popping/flickering.
 */
export function updateTamLoOcclusionUniforms(
  uniforms: TamLoOcclusionUniforms,
  state: TamLoOcclusionState,
  input: TamLoOcclusionUpdateInput,
): void {
  const { heroPos, isAlive, camera } = input;
  if (!isAlive || !heroPos || !camera) {
    state.radius = 0;
    uniforms.uTamLoOccRadius.value = 0;
    uniforms.uTamLoOccEnabled.value = 0;
    return;
  }

  // Ensure camera matrices reflect any camera.position update made this frame
  camera.updateMatrixWorld();
  _occWorldVec.set(heroPos.x, heroPos.y, heroPos.z);
  _occViewVec.copy(_occWorldVec).applyMatrix4(camera.matrixWorldInverse);
  const heroDepth = -_occViewVec.z;
  if (!Number.isFinite(heroDepth) || heroDepth <= 0.2) {
    state.radius = 0;
    uniforms.uTamLoOccRadius.value = 0;
    uniforms.uTamLoOccEnabled.value = 0;
    return;
  }

  _occNdcVec.copy(_occWorldVec).project(camera);
  if (
    !Number.isFinite(_occNdcVec.x) ||
    !Number.isFinite(_occNdcVec.y) ||
    !Number.isFinite(_occNdcVec.z)
  ) {
    state.radius = 0;
    uniforms.uTamLoOccRadius.value = 0;
    uniforms.uTamLoOccEnabled.value = 0;
    return;
  }

  const targetRadius = input.active === false ? 0 : TAM_LO_OCC_RADIUS;
  const dt = input.dt === undefined ? TAM_LO_OCC_LERP_SEC : Math.max(0, input.dt);
  const maxStep = (TAM_LO_OCC_RADIUS / TAM_LO_OCC_LERP_SEC) * dt;
  const diff = targetRadius - state.radius;
  if (Math.abs(diff) <= maxStep) {
    state.radius = targetRadius;
  } else {
    state.radius += Math.sign(diff) * maxStep;
  }

  const camAspect = (camera as THREE.PerspectiveCamera).aspect;
  const resolvedAspect =
    typeof camAspect === 'number' && Number.isFinite(camAspect) && camAspect > 0
      ? camAspect
      : input.aspect && input.aspect > 0
        ? input.aspect
        : 16 / 9;

  uniforms.uTamLoOccHeroUv.value.set(_occNdcVec.x * 0.5 + 0.5, _occNdcVec.y * 0.5 + 0.5);
  uniforms.uTamLoOccHeroDepth.value = heroDepth;
  uniforms.uTamLoOccRadius.value = state.radius;
  uniforms.uTamLoOccAspect.value = resolvedAspect;
  uniforms.uTamLoOccEnabled.value = state.radius > 1e-4 ? 1 : 0;
}

export function createTamLoOcclusionController(): TamLoOcclusionController {
  const uniforms = createTamLoOcclusionUniforms();
  const state: TamLoOcclusionState = { radius: 0 };
  return {
    uniforms,
    state,
    update(input: TamLoOcclusionUpdateInput): void {
      updateTamLoOcclusionUniforms(uniforms, state, input);
    },
    reset(): void {
      state.radius = 0;
      uniforms.uTamLoOccRadius.value = 0;
      uniforms.uTamLoOccEnabled.value = 0;
    },
  };
}

/**
 * Injects screen-space Bayer 4x4 dither occlusion cutout around the player's hero
 * into any Three.js material shader (compatible with InstancedMesh and tamLoFog).
 */
export function patchTamLoOcclusionShader(
  shader: { vertexShader: string; fragmentShader: string; uniforms: Record<string, THREE.IUniform> },
  occUniforms: TamLoOcclusionUniforms,
): void {
  shader.uniforms.uTamLoOccEnabled = occUniforms.uTamLoOccEnabled;
  shader.uniforms.uTamLoOccHeroUv = occUniforms.uTamLoOccHeroUv;
  shader.uniforms.uTamLoOccHeroDepth = occUniforms.uTamLoOccHeroDepth;
  shader.uniforms.uTamLoOccRadius = occUniforms.uTamLoOccRadius;
  shader.uniforms.uTamLoOccAspect = occUniforms.uTamLoOccAspect;

  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      '#include <common>\nvarying float vTamLoOccViewZ;\nvarying vec4 vTamLoOccClipPos;',
    )
    .replace(
      '#include <project_vertex>',
      /* glsl */ `
#include <project_vertex>
vTamLoOccViewZ = -mvPosition.z;
vTamLoOccClipPos = gl_Position;
`,
    );

  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      /* glsl */ `
#include <common>
uniform float uTamLoOccEnabled;
uniform vec2 uTamLoOccHeroUv;
uniform float uTamLoOccHeroDepth;
uniform float uTamLoOccRadius;
uniform float uTamLoOccAspect;
varying float vTamLoOccViewZ;
varying vec4 vTamLoOccClipPos;

float tamLoBayer4x4(vec2 fragCoord) {
  float x = floor(mod(fragCoord.x, 4.0));
  float y = floor(mod(fragCoord.y, 4.0));
  float x0 = mod(x, 2.0);
  float y0 = mod(y, 2.0);
  float x1 = floor(x * 0.5);
  float y1 = floor(y * 0.5);
  float b0 = 2.0 * mod(x0 + y0, 2.0) + y0;
  float b1 = 2.0 * mod(x1 + y1, 2.0) + y1;
  return (4.0 * b0 + b1 + 0.5) / 16.0;
}
`,
    )
    .replace(
      '#include <clipping_planes_fragment>',
      /* glsl */ `
#include <clipping_planes_fragment>
if (uTamLoOccEnabled > 0.5 && vTamLoOccClipPos.w > 0.001) {
  vec2 occUv = (vTamLoOccClipPos.xy / vTamLoOccClipPos.w) * 0.5 + 0.5;
  float occDist = length(vec2((occUv.x - uTamLoOccHeroUv.x) * uTamLoOccAspect, occUv.y - uTamLoOccHeroUv.y));
  if (occDist < uTamLoOccRadius) {
    float occNear = 1.0 - smoothstep(uTamLoOccHeroDepth - 0.30, uTamLoOccHeroDepth - 0.08, vTamLoOccViewZ);
    if (occNear > 0.001) {
      float occEdge = 1.0 - smoothstep(uTamLoOccRadius * ${1 - TAM_LO_OCC_SOFT_EDGE_RATIO}, uTamLoOccRadius, occDist);
      float occKeep = 1.0 - ${(1 - TAM_LO_OCC_MIN_COVERAGE).toFixed(2)} * occEdge * occNear;
      if (occKeep <= tamLoBayer4x4(gl_FragCoord.xy)) {
        discard;
      }
    }
  }
}
`,
    );
}

/**
 * Safely composes Tam Lộ occlusion dither onto any Three.js Material without overwriting
 * existing `onBeforeCompile` callbacks (such as toon gradients or tamLoFog).
 */
export function attachTamLoOcclusionToMaterial(
  mat: THREE.Material,
  occUniforms: TamLoOcclusionUniforms,
  cacheTag: string,
): void {
  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|tamLoOcc:${cacheTag}`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile?.call(mat, shader, renderer);
    patchTamLoOcclusionShader(shader, occUniforms);
  };
  mat.userData._tamLoOcclusionAttached = true;
}
