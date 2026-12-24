import * as THREE from 'three';
import { OutputShaderMaterial } from '../directOutput';

export interface SnowSystemHandle {
  points: THREE.Points;
  update(elapsedSeconds: number, focus: THREE.Vector3): void;
  dispose(): void;
}

const SNOW_COUNT = 2200;
const SPAN_X = 48;
const SPAN_Y = 22;
const SPAN_Z = 48;

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Infinite-wrapping falling snow particle system (Points <= 3000, GPU-animated).
 */
export function createFallingSnow(): SnowSystemHandle {
  const rng = makeSeededRng(88421);

  const positions = new Float32Array(SNOW_COUNT * 3);
  const params = new Float32Array(SNOW_COUNT * 3); // speedScale, sizeScale, phase

  for (let i = 0; i < SNOW_COUNT; i++) {
    positions[i * 3] = rng() * SPAN_X;
    positions[i * 3 + 1] = rng() * SPAN_Y;
    positions[i * 3 + 2] = rng() * SPAN_Z;

    params[i * 3] = 0.75 + rng() * 0.65; // fall speed multiplier
    params[i * 3 + 1] = 0.7 + rng() * 0.9; // flake size multiplier
    params[i * 3 + 2] = rng() * Math.PI * 2; // sway phase
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aParam', new THREE.BufferAttribute(params, 3));

  const timeUniform = { value: 0 };
  const centerUniform = { value: new THREE.Vector3(0, 0, 0) };

  const material = new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: timeUniform,
      uCenter: centerUniform,
      uSpan: { value: new THREE.Vector3(SPAN_X, SPAN_Y, SPAN_Z) },
    },
    vertexShader: /* glsl */ `
attribute vec3 aParam;
uniform float uTime;
uniform vec3 uCenter;
uniform vec3 uSpan;
varying float vAlpha;

void main() {
  float speedMul = aParam.x;
  float sizeMul = aParam.y;
  float phase = aParam.z;

  // Gentle diagonal winter breeze
  float rawX = position.x + uTime * 0.72 * speedMul + sin(uTime * 0.95 + phase) * 0.55;
  float rawY = position.y - uTime * 1.45 * speedMul;
  float rawZ = position.z + uTime * 0.35 * speedMul + cos(uTime * 0.8 + phase * 1.3) * 0.55;

  vec3 halfSpan = uSpan * 0.5;
  float wx = uCenter.x - halfSpan.x + mod(rawX - (uCenter.x - halfSpan.x), uSpan.x);
  float wz = uCenter.z - halfSpan.z + mod(rawZ - (uCenter.z - halfSpan.z), uSpan.z);
  float wy = mod(rawY, uSpan.y);

  // Smooth fade near top spawn & ground landing + outer horizontal rim
  float edgeFadeX = 1.0 - smoothstep(halfSpan.x * 0.75, halfSpan.x, abs(wx - uCenter.x));
  float edgeFadeZ = 1.0 - smoothstep(halfSpan.z * 0.75, halfSpan.z, abs(wz - uCenter.z));
  float topFade = 1.0 - smoothstep(uSpan.y - 3.0, uSpan.y, wy);
  float botFade = smoothstep(0.15, 1.35, wy);

  vAlpha = edgeFadeX * edgeFadeZ * topFade * botFade * 0.78;

  vec4 mvPosition = modelViewMatrix * vec4(wx, wy, wz, 1.0);
  float dist = max(1.5, -mvPosition.z);
  gl_PointSize = clamp((62.0 * sizeMul) / dist, 1.8, 9.0);
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: /* glsl */ `
varying float vAlpha;

void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  if (r > 1.0) discard;

  float soft = smoothstep(1.0, 0.22, r);
  gl_FragColor = vec4(0.95, 0.98, 1.0, soft * vAlpha);
}`,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'falling-snow';
  points.frustumCulled = false;
  points.layers.set(2);

  return {
    points,
    update(elapsedSeconds: number, focus: THREE.Vector3): void {
      timeUniform.value = elapsedSeconds;
      centerUniform.value.copy(focus);
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
