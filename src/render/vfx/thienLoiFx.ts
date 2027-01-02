import * as THREE from 'three';
import { THIEN_LOI_CHARGE_TICKS } from '../../sim/skills';
import type { SimEvent, World } from '../../sim/types';

/** 107 Đại Phu F4 Thiên Lôi Chưởng: charging circle around the caster, then one sky bolt per struck hero. */
export const THIEN_LOI_BOLT_POOL = 10;
export const THIEN_LOI_CHARGE_POOL = 2;
export const THIEN_LOI_BOLT_HEIGHT_M = 17;
export const THIEN_LOI_BOLT_SEC = 0.62;
const GROUND_SEC = 0.9;
const REROLL_SEC = 0.065;
const SEGMENTS = 22;

export interface ThienLoiFxHandle {
  readonly group: THREE.Group;
  onStart(ev: Extract<SimEvent, { type: 'thienLoiStart' }>): void;
  onStrike(ev: Extract<SimEvent, { type: 'thienLoiStrike' }>): void;
  update(
    world: World,
    alpha: number,
    deltaSeconds: number,
    isPointVisible: ((x: number, z: number) => boolean) | null,
    groundHeight: ((x: number, z: number) => number) | null,
    resolvePos: (id: number) => { readonly x: number; readonly z: number } | null,
  ): void;
  warmup(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void;
  getActiveCount(): { readonly bolts: number; readonly charges: number };
  clear(): void;
  dispose(): void;
}

/** One strip for the trunk (t 0..1) and three forks; a fork leaves the trunk at `aFork.x` toward angle `aFork.y`. */
function buildBoltGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const fork: number[] = [];
  const index: number[] = [];
  const strips: readonly (readonly [start: number, angle: number, length: number, width: number, segs: number])[] = [
    [0, 0, 0, 1, SEGMENTS],
    [0.3, 0.6, 0.24, 0.5, 8],
    [0.52, 3.5, 0.28, 0.55, 9],
    [0.72, 1.9, 0.2, 0.42, 7],
  ];
  for (const [start, angle, length, width, segs] of strips) {
    const base = pos.length / 3;
    for (let i = 0; i <= segs; i += 1) {
      for (const side of [-1, 1]) {
        pos.push(side, i / segs, width);
        fork.push(start, angle, length);
      }
      if (i < segs) {
        const a = base + i * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aFork', new THREE.Float32BufferAttribute(fork, 3));
  geo.setIndex(index);
  return geo;
}

const BOLT_VERT = /* glsl */ `
attribute vec3 aFork;
uniform float uSeed;
uniform float uHeight;
uniform float uWidth;
varying float vSide;
varying float vAlong;
varying float vFork;
float h1(float n) { return fract(sin(n * 127.1 + uSeed * 311.7) * 43758.5453); }
vec2 jag(float t) {
  float k = t * 11.0;
  float i = floor(k);
  float f = fract(k);
  vec2 a = vec2(h1(i), h1(i + 57.0)) - 0.5;
  vec2 b = vec2(h1(i + 1.0), h1(i + 58.0)) - 0.5;
  vec2 fine = vec2(h1(floor(t * 31.0) + 9.0), h1(floor(t * 31.0) + 77.0)) - 0.5;
  // pinned at the ground so the bolt always ends exactly on the hero
  return (mix(a, b, f) * 0.115 + fine * 0.016) * smoothstep(0.0, 0.14, t);
}
vec3 pathAt(float t) {
  float isFork = step(0.001, aFork.z);
  float trunkT = mix(t, aFork.x, isFork);
  vec2 j = jag(trunkT);
  vec3 p = vec3(j.x, trunkT, j.y);
  float out1 = t * aFork.z * isFork;
  vec2 fj = vec2(h1(floor(t * 7.0) + aFork.y * 13.0), h1(floor(t * 7.0) + aFork.y * 29.0)) - 0.5;
  p += vec3(cos(aFork.y + uSeed * 6.2) * out1, -out1 * 0.75, sin(aFork.y + uSeed * 6.2) * out1);
  p.xz += fj * 0.05 * isFork * t;
  return p * uHeight;
}
void main() {
  float t = position.y;
  vec3 c = pathAt(t);
  vec3 d = pathAt(min(1.0, t + 0.04)) - pathAt(max(0.0, t - 0.04));
  vec4 mv = modelViewMatrix * vec4(c, 1.0);
  vec3 dv = normalize((modelViewMatrix * vec4(d, 0.0)).xyz + vec3(0.0, 1e-4, 0.0));
  vec3 side = normalize(cross(dv, normalize(-mv.xyz)));
  float isFork = step(0.001, aFork.z);
  float w = uWidth * position.z * mix(1.0, 1.0 - t * 0.85, isFork);
  mv.xyz += side * position.x * w;
  vSide = position.x;
  vAlong = t;
  vFork = isFork;
  gl_Position = projectionMatrix * mv;
}
`;

const BOLT_FRAG = /* glsl */ `
uniform float uAlpha;
uniform vec3 uColor;
varying float vSide;
varying float vAlong;
varying float vFork;
void main() {
  float d = abs(vSide);
  float core = smoothstep(0.17, 0.04, d);
  float halo = pow(max(0.0, 1.0 - d), 2.4);
  float top = mix(1.0 - smoothstep(0.78, 1.0, vAlong), 1.0 - vAlong * 0.8, vFork);
  vec3 col = mix(uColor, vec3(1.0), core);
  float a = (core + halo * 0.8) * top * uAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(col * a, a);
}
`;

const GROUND_VERT = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** uMode 0 = impact (flash + cracks + shock ring, uT = 0..1), 1 = charging circle (uT = charge 0..1). */
const GROUND_FRAG = /* glsl */ `
uniform float uT;
uniform float uTime;
uniform float uMode;
uniform float uSeed;
uniform vec3 uColor;
varying vec2 vP;
float h(float n) { return fract(sin(n * 91.7 + uSeed * 17.3) * 43758.5453); }
float ring(float r, float at, float w) { return smoothstep(w, 0.0, abs(r - at)); }
float arcs(float r, float ang, float count, float amp) {
  float k = (ang / 6.2831853 + 0.5) * count;
  float i = floor(k);
  float off = (h(i) - 0.5) * 0.5 + (h(i * 7.0 + floor(r * 9.0)) - 0.5) * amp;
  return smoothstep(0.13, 0.0, abs(fract(k) - 0.5 - off * 0.5) * r);
}
void main() {
  float r = length(vP);
  if (r > 1.0) discard;
  float ang = atan(vP.y, vP.x);
  float a;
  if (uMode < 0.5) {
    float fade = 1.0 - uT;
    float flash = exp(-r * r * 9.0) * fade * fade * 1.3;
    float shock = ring(r, 0.12 + 0.83 * sqrt(uT), 0.1) * fade;
    float crack = arcs(r, ang, 7.0, 0.5) * smoothstep(0.85, 0.15, r) * fade;
    a = flash + shock * 0.85 + crack * 0.9;
  } else {
    float grow = smoothstep(0.0, 0.25, uT);
    float edge = ring(r, 0.9 * grow, 0.05) + ring(r, 0.68 * grow, 0.03) * 0.7;
    float spin = ang + uTime * (1.2 + uT * 2.6);
    float ticks = step(0.72, fract(spin / 6.2831853 * 12.0)) * ring(r, 0.79 * grow, 0.07);
    float flick = arcs(r, ang + floor(uTime * 14.0) * 1.7, 6.0, 0.5) * smoothstep(0.1, 0.35, r) * step(r, 0.9 * grow);
    float fill = (1.0 - smoothstep(0.0, 0.92, r)) * 0.16;
    a = (edge + ticks * 0.85 + flick * (0.18 + uT * 0.7) + fill) * (0.45 + 0.55 * uT);
  }
  a = clamp(a, 0.0, 1.0);
  if (a < 0.01) discard;
  gl_FragColor = vec4(mix(uColor, vec3(1.0), a * a * 0.6) * a, a);
}
`;

interface BoltSlot {
  readonly bolt: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly ground: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  active: boolean;
  age: number;
  reroll: number;
  targetId: number;
  x: number;
  z: number;
}

interface ChargeSlot {
  readonly circle: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly sparks: readonly THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
  active: boolean;
  actor: number;
  startTick: number;
  time: number;
  reroll: number;
}

const BOLT_COLOR = 0x4a9bff;
const CHARGE_RADIUS_M = 2.3;
const IMPACT_RADIUS_M = 2.7;

export function createThienLoiFx(): ThienLoiFxHandle {
  const group = new THREE.Group();
  group.name = 'thienLoiFx';
  const boltGeo = buildBoltGeometry();
  const discGeo = new THREE.CircleGeometry(1, 40);
  discGeo.rotateX(-Math.PI / 2);

  const boltMaterial = (height: number, width: number): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({
      vertexShader: BOLT_VERT,
      fragmentShader: BOLT_FRAG,
      uniforms: {
        uSeed: { value: 0.37 },
        uHeight: { value: height },
        uWidth: { value: width },
        uAlpha: { value: 0 },
        uColor: { value: new THREE.Color(BOLT_COLOR) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      forceSinglePass: true,
    });
  const groundMaterial = (mode: number): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({
      vertexShader: GROUND_VERT,
      fragmentShader: GROUND_FRAG,
      uniforms: {
        uT: { value: 0 },
        uTime: { value: 0 },
        uMode: { value: mode },
        uSeed: { value: 0.37 },
        uColor: { value: new THREE.Color(BOLT_COLOR) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      forceSinglePass: true,
    });
  const addMesh = (geo: THREE.BufferGeometry, mat: THREE.ShaderMaterial, order: number): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> => {
    const m = new THREE.Mesh(geo, mat);
    m.visible = false;
    m.frustumCulled = false;
    m.renderOrder = order;
    group.add(m);
    return m;
  };

  const bolts: BoltSlot[] = Array.from({ length: THIEN_LOI_BOLT_POOL }, () => ({
    bolt: addMesh(boltGeo, boltMaterial(THIEN_LOI_BOLT_HEIGHT_M, 0.72), 32),
    ground: addMesh(discGeo, groundMaterial(0), 31),
    active: false,
    age: 0,
    reroll: 0,
    targetId: -1,
    x: 0,
    z: 0,
  }));
  const charges: ChargeSlot[] = Array.from({ length: THIEN_LOI_CHARGE_POOL }, () => ({
    circle: addMesh(discGeo, groundMaterial(1), 31),
    sparks: [0, 1, 2].map(() => addMesh(boltGeo, boltMaterial(3.1, 0.24), 32)),
    active: false,
    actor: -1,
    startTick: 0,
    time: 0,
    reroll: 0,
  }));

  const hideBolt = (s: BoltSlot): void => {
    s.active = false;
    s.bolt.visible = false;
    s.ground.visible = false;
  };
  const hideCharge = (c: ChargeSlot): void => {
    c.active = false;
    c.circle.visible = false;
    for (const m of c.sparks) m.visible = false;
  };

  return {
    group,
    onStart(ev): void {
      const c = charges.find((s) => s.active && s.actor === ev.actor) ?? charges.find((s) => !s.active) ?? charges[0]!;
      c.active = true;
      c.actor = ev.actor;
      c.startTick = ev.tick;
      c.time = 0;
      c.reroll = 0;
    },
    onStrike(ev): void {
      const c = charges.find((s) => s.active && s.actor === ev.actor);
      if (c) hideCharge(c);
      let s = bolts.find((b) => !b.active);
      if (!s) s = bolts.reduce((a, b) => (b.age > a.age ? b : a));
      s.active = true;
      s.age = 0;
      s.reroll = 0;
      s.targetId = ev.targetId;
      s.x = ev.x;
      s.z = ev.z;
    },
    update(world, alpha, deltaSeconds, isPointVisible, groundHeight, resolvePos): void {
      const dt = Math.max(0, deltaSeconds);
      for (const c of charges) {
        if (!c.active) continue;
        const caster = world.fighters.find((f) => f.id === c.actor);
        const u = (world.tick + alpha - c.startTick) / Math.max(1, THIEN_LOI_CHARGE_TICKS);
        if (!caster || caster.hp <= 0 || caster.cast?.skillId !== 'thienLoi' || u > 1.05 || u < -0.2) {
          hideCharge(c);
          continue;
        }
        c.time += dt;
        c.reroll -= dt;
        const p = resolvePos(c.actor) ?? caster;
        const seen = !isPointVisible || isPointVisible(p.x, p.z);
        const gy = groundHeight ? groundHeight(p.x, p.z) : 0;
        const k = Math.max(0, Math.min(1, u));
        c.circle.visible = seen;
        c.circle.position.set(p.x, gy + 0.07, p.z);
        c.circle.scale.setScalar(CHARGE_RADIUS_M);
        c.circle.material.uniforms.uT!.value = k;
        c.circle.material.uniforms.uTime!.value = c.time;
        const roll = c.reroll <= 0;
        if (roll) c.reroll = REROLL_SEC;
        for (let i = 0; i < c.sparks.length; i += 1) {
          const m = c.sparks[i]!;
          // the crackle thickens: one spark at first, all three near the end
          m.visible = seen && k > 0.06 + i * 0.27;
          if (!m.visible) continue;
          if (roll) {
            const a = Math.random() * Math.PI * 2;
            const r = 0.45 + Math.random() * 1.15;
            m.position.set(p.x + Math.cos(a) * r, gy + 0.05, p.z + Math.sin(a) * r);
            m.material.uniforms.uSeed!.value = Math.random();
            m.material.uniforms.uAlpha!.value = (0.35 + 0.65 * k) * (0.55 + Math.random() * 0.45);
          }
        }
      }
      for (const s of bolts) {
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= GROUND_SEC) {
          hideBolt(s);
          continue;
        }
        const live = s.age < THIEN_LOI_BOLT_SEC ? resolvePos(s.targetId) : null;
        if (live) {
          s.x = live.x;
          s.z = live.z;
        }
        const seen = !isPointVisible || isPointVisible(s.x, s.z);
        const gy = groundHeight ? groundHeight(s.x, s.z) : 0;
        s.ground.visible = seen;
        s.ground.position.set(s.x, gy + 0.08, s.z);
        s.ground.scale.setScalar(IMPACT_RADIUS_M);
        s.ground.material.uniforms.uT!.value = s.age / GROUND_SEC;
        s.bolt.visible = seen && s.age < THIEN_LOI_BOLT_SEC;
        if (!s.bolt.visible) continue;
        s.bolt.position.set(s.x, gy, s.z);
        s.reroll -= dt;
        if (s.reroll <= 0) {
          s.reroll = REROLL_SEC;
          s.bolt.material.uniforms.uSeed!.value = Math.random();
          s.ground.material.uniforms.uSeed!.value = Math.random();
        }
        // full for a moment, one dark blink, a second flash, then out
        const t = s.age / THIEN_LOI_BOLT_SEC;
        s.bolt.material.uniforms.uAlpha!.value = t < 0.34 ? 1 : t < 0.44 ? 0.25 : Math.max(0, 1 - (t - 0.44) / 0.56);
      }
    },
    warmup(renderer, scene, camera): void {
      if (!renderer || !scene || !camera) return;
      const shown = [bolts[0]!.bolt, bolts[0]!.ground];
      for (const m of shown) m.visible = true;
      try {
        renderer.compile(scene, camera);
      } finally {
        for (const m of shown) m.visible = false;
      }
    },
    getActiveCount: () => ({ bolts: bolts.filter((b) => b.active).length, charges: charges.filter((c) => c.active).length }),
    clear(): void {
      bolts.forEach(hideBolt);
      charges.forEach(hideCharge);
    },
    dispose(): void {
      group.removeFromParent();
      boltGeo.dispose();
      discGeo.dispose();
      for (const s of bolts) {
        s.bolt.material.dispose();
        s.ground.material.dispose();
      }
      for (const c of charges) {
        c.circle.material.dispose();
        for (const m of c.sparks) m.material.dispose();
      }
    },
  };
}
