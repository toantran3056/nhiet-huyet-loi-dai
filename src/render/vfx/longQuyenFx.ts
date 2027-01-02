import * as THREE from 'three';

/** Max concurrent Kim Long Quyển golden tornado FX instances kept in the pool (2 draw calls each). */
export const LONG_QUYEN_POOL_SIZE = 10;
export const LONG_QUYEN_HEIGHT_M = 3.0;
export const LONG_QUYEN_BOTTOM_RADIUS_M = 1.1;
export const LONG_QUYEN_TOP_RADIUS_M = 1.7;
export const LONG_QUYEN_BREATH_PERIOD_SEC = 1.6;
export const LONG_QUYEN_BREATH_MIN = 0.175;
export const LONG_QUYEN_BREATH_MAX = 0.595;
export const LONG_QUYEN_OUTER_SPIN = 2.2;
export const LONG_QUYEN_INNER_SPIN = -3.1;

export interface LongQuyenFxHandle {
  readonly group: THREE.Group;
  warmup(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void;
  setFighter(
    fighterId: number,
    active: boolean,
    x: number,
    y: number,
    z: number,
    opacityScale?: number,
  ): void;
  update(deltaSeconds: number): void;
  getActiveCount(): number;
  clear(): void;
  dispose(): void;
}

const TORNADO_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPos;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mv.xyz;
  vNormalView = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mv;
}
`;

// Lightweight Mali-G68 friendly procedural swirl ribbons (no texture fetches, no loops).
const TORNADO_FRAG = /* glsl */ `
uniform float uTime;
uniform float uBreath;
uniform float uAlpha;
uniform float uStrands;
uniform float uTwist;
uniform float uSpeed;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPos;
void main() {
  float h = vUv.y;
  float phaseA = (vUv.x * uStrands + h * uTwist - uTime * uSpeed) * 6.2831853;
  float phaseB = (vUv.x * (uStrands + 1.0) + h * (uTwist * 1.45) - uTime * (uSpeed * 1.35) + 1.7) * 6.2831853;
  float bandA = smoothstep(0.32, 0.92, 0.5 + 0.5 * sin(phaseA));
  float bandB = smoothstep(0.55, 0.98, 0.5 + 0.5 * sin(phaseB)) * 0.72;
  float swirl = clamp(bandA + bandB, 0.0, 1.0);

  // Soft bottom entry and early top fade so the hero's face & overhead HP bar remain clear.
  float vFade = smoothstep(0.0, 0.14, h) * (1.0 - smoothstep(0.56, 1.0, h));
  float rimSoft = pow(clamp(abs(dot(normalize(vNormalView), normalize(vViewPos))), 0.0, 1.0), 0.35);
  float alpha = swirl * vFade * rimSoft * uBreath * uAlpha;
  if (alpha < 0.01) discard;

  vec3 col = mix(uColorA, uColorB, clamp(h * 0.85 + bandB * 0.35, 0.0, 1.0));
  gl_FragColor = vec4(col * (0.9 + 0.35 * swirl), alpha);
}
`;

/** Breathing opacity oscillating smoothly between 0.175 and 0.595 (95: 30% fainter so the hero stays readable) with period 1.6s. */
export function longQuyenBreathAt(elapsedSec: number): number {
  const mid = (LONG_QUYEN_BREATH_MIN + LONG_QUYEN_BREATH_MAX) * 0.5;
  const amp = (LONG_QUYEN_BREATH_MAX - LONG_QUYEN_BREATH_MIN) * 0.5;
  return mid + amp * Math.sin((elapsedSec * Math.PI * 2) / LONG_QUYEN_BREATH_PERIOD_SEC);
}

interface TornadoSlot {
  fighterId: number;
  active: boolean;
  root: THREE.Group;
  outer: THREE.Mesh;
  inner: THREE.Mesh;
  outerMat: THREE.ShaderMaterial;
  innerMat: THREE.ShaderMaterial;
}

export function createLongQuyenFx(): LongQuyenFxHandle {
  const group = new THREE.Group();
  group.name = 'vfx-long-quyen';

  const outerGeo = new THREE.CylinderGeometry(
    LONG_QUYEN_TOP_RADIUS_M,
    LONG_QUYEN_BOTTOM_RADIUS_M,
    LONG_QUYEN_HEIGHT_M,
    28,
    1,
    true,
  );
  outerGeo.translate(0, LONG_QUYEN_HEIGHT_M * 0.5 + 0.05, 0);

  const innerGeo = new THREE.CylinderGeometry(
    LONG_QUYEN_TOP_RADIUS_M * 0.85,
    LONG_QUYEN_BOTTOM_RADIUS_M * 0.86,
    LONG_QUYEN_HEIGHT_M * 0.94,
    24,
    1,
    true,
  );
  innerGeo.translate(0, LONG_QUYEN_HEIGHT_M * 0.47 + 0.05, 0);

  const makeMat = (
    strands: number,
    twist: number,
    speed: number,
    colorA: number,
    colorB: number,
  ): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({
      vertexShader: TORNADO_VERT,
      fragmentShader: TORNADO_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uBreath: { value: longQuyenBreathAt(0) },
        uAlpha: { value: 1 },
        uStrands: { value: strands },
        uTwist: { value: twist },
        uSpeed: { value: speed },
        uColorA: { value: new THREE.Color(colorA) },
        uColorB: { value: new THREE.Color(colorB) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

  const slots: TornadoSlot[] = [];
  const byFighter = new Map<number, TornadoSlot>();
  for (let i = 0; i < LONG_QUYEN_POOL_SIZE; i += 1) {
    const root = new THREE.Group();
    root.visible = false;
    const outerMat = makeMat(3.0, 1.35, 0.55, 0xf59e0b, 0xfef08a);
    const innerMat = makeMat(2.0, -1.65, 0.72, 0xd97706, 0xfde68a);
    const outer = new THREE.Mesh(outerGeo, outerMat);
    const inner = new THREE.Mesh(innerGeo, innerMat);
    outer.castShadow = false;
    outer.receiveShadow = false;
    inner.castShadow = false;
    inner.receiveShadow = false;
    outer.renderOrder = 14;
    inner.renderOrder = 13;
    root.add(inner, outer);
    group.add(root);
    slots.push({ fighterId: -1, active: false, root, outer, inner, outerMat, innerMat });
  }

  let elapsed = 0;

  const allocSlot = (fighterId: number): TornadoSlot | null => {
    const existing = byFighter.get(fighterId);
    if (existing) return existing;
    const free = slots.find((s) => !s.active);
    if (!free) return null;
    free.fighterId = fighterId;
    free.active = true;
    byFighter.set(fighterId, free);
    return free;
  };

  const releaseSlot = (fighterId: number): void => {
    const s = byFighter.get(fighterId);
    if (!s) return;
    s.active = false;
    s.fighterId = -1;
    s.root.visible = false;
    byFighter.delete(fighterId);
  };

  return {
    group,
    warmup(renderer, scene, camera): void {
      if (!renderer || !scene || !camera) return;
      try {
        const s = slots[0]!;
        const prevVis = s.root.visible;
        s.root.visible = true;
        renderer.compile(scene, camera);
        s.root.visible = prevVis;
      } catch {
        // Ignore headless compile stubs in tests.
      }
    },
    setFighter(fighterId, active, x, y, z, opacityScale = 1): void {
      if (!active || opacityScale <= 0.01) {
        releaseSlot(fighterId);
        return;
      }
      const s = allocSlot(fighterId);
      if (!s) return;
      s.root.position.set(x, y, z);
      s.root.visible = true;
      s.outerMat.uniforms.uAlpha!.value = Math.max(0, Math.min(1, opacityScale));
      s.innerMat.uniforms.uAlpha!.value = Math.max(0, Math.min(1, opacityScale));
    },
    update(deltaSeconds): void {
      const dt = Math.max(0, deltaSeconds);
      elapsed += dt;
      const breath = longQuyenBreathAt(elapsed);
      for (const s of byFighter.values()) {
        s.outer.rotation.y += LONG_QUYEN_OUTER_SPIN * dt;
        s.inner.rotation.y += LONG_QUYEN_INNER_SPIN * dt;
        s.outerMat.uniforms.uTime!.value = elapsed;
        s.innerMat.uniforms.uTime!.value = elapsed;
        s.outerMat.uniforms.uBreath!.value = breath;
        s.innerMat.uniforms.uBreath!.value = breath;
      }
    },
    getActiveCount(): number {
      return byFighter.size;
    },
    clear(): void {
      for (const s of slots) {
        s.active = false;
        s.fighterId = -1;
        s.root.visible = false;
      }
      byFighter.clear();
    },
    dispose(): void {
      group.removeFromParent();
      byFighter.clear();
      for (const s of slots) {
        s.outerMat.dispose();
        s.innerMat.dispose();
      }
      slots.length = 0;
      outerGeo.dispose();
      innerGeo.dispose();
    },
  };
}
