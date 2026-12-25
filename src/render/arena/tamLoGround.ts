import * as THREE from 'three';
import { getMemoryTier } from '../deviceTier';
import { TAM_LO_MASK_TEX_SIZE } from './tamLoTerrainData';

/**
 * The painted ground of Tam Lo. What lies where (grass, forest floor, dirt, flagstones, rock, river bed, bank), the edges,
 * the large-scale wear and the wet shore never change during a match, so they are worked out once into three pictures of the
 * whole map. The ground shader only reads them and lays the fine repeating textures on top.
 */
export interface TamLoGroundMaps {
  /** r grass, g forest floor, b dirt, a rock. */
  readonly a: THREE.Texture;
  /** r flagstones, g bank, b river bed, a which of the two scales of the fine texture shows. */
  readonly b: THREE.Texture;
  /** rgb multiplier of the ground colour, stored / TAM_LO_GROUND_TINT_RANGE. */
  readonly tint: THREE.Texture;
  /** `low` preset: rgb finished colour without the fine texture (square root), a which fine texture: 0 grass, 0.33 dirt, 0.67 river pebbles, 1 flagstones. */
  readonly lite: THREE.Texture;
}

export const TAM_LO_GROUND_TINT_RANGE = 2;

export interface TamLoGroundBaker {
  readonly maps: TamLoGroundMaps;
  /** Draws the maps when `key` differs from the last time (more source pictures arrived). */
  run(renderer: THREE.WebGLRenderer, key: string): void;
  /** The graphics card lost its memory: draw again next time. */
  invalidate(): void;
  dispose(): void;
}

const halfCellUv = (0.5 / TAM_LO_MASK_TEX_SIZE).toFixed(6);
const maxCellUv = (1.0 - 0.5 / TAM_LO_MASK_TEX_SIZE).toFixed(6);

const FRAGMENT = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
layout(location = 0) out vec4 outA;
layout(location = 1) out vec4 outB;
layout(location = 2) out vec4 outTint;
layout(location = 3) out vec4 outLite;
uniform sampler2D uTerrainMaskTex;
uniform sampler2D uTerrainSubTex;
uniform sampler2D uMacroTint;
uniform float uMacroTintReady;
uniform float uTintStrength;
uniform vec3 uDetAvg[7];

float tlHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tlNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(tlHash(i), tlHash(i + vec2(1.0, 0.0)), u.x), mix(tlHash(i + vec2(0.0, 1.0)), tlHash(i + vec2(1.0, 1.0)), u.x), u.y);
}


void main() {
  // The picture is laid out like the masks: u runs along z, v along x.
  vec2 p = vUv.yx * 160.0 - 80.0;
  vec2 artUv = clamp((p.yx + 80.0) / 160.0, vec2(0.0015), vec2(0.9985));
  vec2 gridUv = clamp((p.yx + 80.0) / 160.0, vec2(${halfCellUv}), vec2(${maxCellUv}));

  vec4 rawMask = texture2D(uTerrainMaskTex, gridUv);
  vec4 subW = texture2D(uTerrainSubTex, gridUv);
  vec4 ssMask = smoothstep(vec4(0.30), vec4(0.70), rawMask) + rawMask * 0.03;
  float wSum = max(0.0001, ssMask.r + ssMask.g + ssMask.b + ssMask.a);
  vec4 maskW = ssMask / wSum;

  float forestSub = smoothstep(0.28, 0.72, subW.r);
  float rockShare = smoothstep(0.28, 0.72, subW.g);
  float wDirt = maskW.r;
  float wForest = maskW.g * forestSub;
  float wGrass = maskW.g * (1.0 - forestSub);
  float wWater = maskW.b;
  float wPlaza = maskW.a;

  float shoreM = (0.502 - subW.a) * 6.375; // metres from shoreline, + = dry bank, - = in the water
  float bankN = tlNoise(p * 0.55) * 0.65 + tlNoise(p * 1.9) * 0.35;
  float bandW = mix(0.65, 1.35, bankN);
  float wetBand = 1.0 - smoothstep(bandW * 0.30, bandW, shoreM);
  float damp = 1.0 - smoothstep(bandW, bandW + 1.6, shoreM);
  float underWater = 1.0 - smoothstep(-0.2, 0.25, shoreM);

  // Subtle macro edge break-up so region borders feel painted rather than rigid bands.
  float edgeBreak = (tlNoise(p * 0.42) - 0.5) * 0.16;
  float wBank = clamp((1.0 - smoothstep(0.35, 3.2, shoreM + edgeBreak * 3.0)) * (1.0 - underWater), 0.0, 1.0);
  float wBed = clamp(max(wWater, underWater), 0.0, 1.0);
  float dryK = 1.0 - wBank;
  float wCo = wGrass * dryK * (1.0 - wBed);
  float wRu = wForest * (1.0 - rockShare) * dryK * (1.0 - wBed);
  float wVa = wForest * rockShare * dryK * (1.0 - wBed);
  float wDu = wDirt * dryK * (1.0 - wBed);
  float wDa = wPlaza * (1.0 - wBed);
  float wBo = wBank * (1.0 - wBed) * (1.0 - wPlaza);
  float wSo = wBed * (1.0 - wPlaza * 0.9);


  float wSum7 = max(0.0001, wCo + wRu + wVa + wDu + wDa + wBo + wSo);
  vec4 wA = vec4(wCo, wRu, wDu, wVa) / wSum7;
  vec3 wB = vec3(wDa, wBo, wSo) / wSum7;

  // Two scales of the organic textures take turns, so their repetition does not show.
  float n = tlNoise(p * 0.085) * 0.65 + tlNoise(p * 0.21 + vec2(4.3, 2.1)) * 0.35;
  float macroVar = 0.88 + 0.24 * tlNoise(p * 0.048 + vec2(1.9, 6.7));
  float w1 = tlNoise(p * 0.08);
  float w2 = tlNoise(p * 0.21 + vec2(7.1, 3.4));
  vec3 wear = mix(vec3(0.89, 0.88, 0.86), vec3(1.09, 1.07, 1.02), w1 * 0.65 + w2 * 0.35);
  vec3 tint = mix(vec3(macroVar), wear, wB.x);

  // Wet sand / damp grass along the shore.
  tint *= mix(vec3(1.0), vec3(0.82, 0.85, 0.82), damp * 0.45 * (1.0 - wPlaza));
  tint *= mix(vec3(1.0), vec3(0.76, 0.75, 0.72), wetBand * 0.55 * (1.0 - wPlaza));

  // Low-frequency tint from the blurred map art.
  vec3 regionAvg = uDetAvg[0] * wA.r + uDetAvg[1] * wA.g + uDetAvg[2] * vec3(0.76, 0.78, 0.80) * wA.b + uDetAvg[4] * 0.78 * wA.a
      + uDetAvg[3] * wB.r + uDetAvg[6] * vec3(0.84, 0.84, 0.82) * wB.g + uDetAvg[5] * vec3(0.74, 0.84, 0.82) * wB.b;
  if (uMacroTintReady > 0.5) {
    vec3 ratio = clamp(texture(uMacroTint, artUv).rgb / max(regionAvg, vec3(0.035)), vec3(0.78), vec3(1.26));
    tint *= mix(vec3(1.0), ratio, uTintStrength * (1.0 - 0.70 * max(damp, underWater)) * (1.0 - 0.50 * wPlaza));
  }
  outA = wA;
  outB = vec4(wB, smoothstep(0.32, 0.68, n));
  outTint = vec4(tint / ${TAM_LO_GROUND_TINT_RANGE.toFixed(1)}, 1.0);
  outLite = vec4(sqrt(clamp(regionAvg * tint, 0.0, 1.0)), clamp(wB.r + 0.667 * wB.b + 0.333 * (wA.b + wB.g + wA.a), 0.0, 1.0));
}
`;

export function createTamLoGroundBaker(uniforms: Record<string, THREE.IUniform>): TamLoGroundBaker {
  const size = getMemoryTier() === 'full' ? 2048 : getMemoryTier() === 'mobile' ? 1536 : 1024;
  const target = new THREE.WebGLRenderTarget(size, size, {
    count: 4,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });
  target.textures.forEach((t, i) => (t.name = `tam-lo-ground-map-${i}`));
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: 'out vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: FRAGMENT.replace(/texture2D/g, 'texture'),
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const camera = new THREE.Camera();
  let doneKey = '';

  return {
    maps: { a: target.textures[0]!, b: target.textures[1]!, tint: target.textures[2]!, lite: target.textures[3]! },
    run(renderer, key): void {
      if (key === doneKey) return;
      doneKey = key;
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(quad, camera);
      renderer.setRenderTarget(previous);
    },
    invalidate(): void {
      doneKey = '';
    },
    dispose(): void {
      target.dispose();
      material.dispose();
      quad.geometry.dispose();
    },
  };
}
