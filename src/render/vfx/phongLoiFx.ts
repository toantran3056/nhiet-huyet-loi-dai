import * as THREE from 'three';
import { DEFAULT_GAME_SPEED } from '../../sim/config';
import { SHARED_VFX_INTENSITY_UNIFORM } from './shaders';

/**
 * Phong Lôi (Thiết Thương F1) "fire spear rain" VFX, 16y. Fully procedural (shader quads, no textures).
 *
 * Timeline (vfx clock = game time; authored "real seconds" are multiplied by TS = game speed 0.8):
 *   commit  -> golden seal ring at the target + a rain of fire spears / lightning orbs until the hit tick
 *   hit     -> red radial blast disc + beige dust ring (+ puffs)
 *   +0.1s.. -> three pink crater jets + a grey low dust ring (afterglow, outlives the cast)
 * All meshes are pooled: at most PHONG_LOI_FX_MAX concurrent effects (oldest is replaced), two instanced
 * draw calls in total, no per-trigger geometry/material allocation.
 */

export const PHONG_LOI_FX_MAX = 6;
export const PHONG_LOI_MAX_SPEARS = 10;
export const PHONG_LOI_MAX_ORBS = 4;

const GROUND_PER_FX = 7; // 0 seal, 1 blast, 2 smoke ring, 3 grey dust ring, 4-6 craters
const STREAK_PER_FX = PHONG_LOI_MAX_SPEARS + PHONG_LOI_MAX_ORBS + PHONG_LOI_MAX_ORBS * 2 + 3; // spears, orbs, arcs, jets

/** Authored real-time seconds -> vfx (game-time) seconds. */
const TS = DEFAULT_GAME_SPEED;

const FALL = 0.18 * TS;
const SEAL_GROW = 0.4 * TS;
const SEAL_FADE = 0.3 * TS;
const SEAL_TIMEOUT = 0.25; // hit never arrived (interrupted): start fading this long after the expected hit
const BLAST_LIFE = 0.7 * TS;
const BLAST_GROW = 0.35 * TS;
const SMOKE_LIFE = 0.6 * TS;
const CRATER_START = [0.1 * TS, 0.25 * TS, 0.4 * TS] as const;
const CRATER_LIFE = 0.35 * TS;
const DUST2_START = 0.1 * TS;
const DUST2_LIFE = 0.7 * TS;
const END_AFTER_HIT = 0.95 * TS;
const ORB_FLASH = 0.14 * TS;

const K_SPEAR = 0;
const K_ORB = 1;
const K_ARC = 2;
const K_SEAL = 3;
const K_BLAST = 4;
const K_SMOKE = 5;
const K_GLOW = 6;
const K_FLARE = 8;
const K_JET = 9;

export interface PhongLoiParticleSink {
  /** Additive-looking sharp spark (particle kind 1). */
  spark(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    duration: number, size: number, r: number, g: number, b: number, alpha: number
  ): void;
  /** Soft dust puff (particle kind 0). */
  puff(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    duration: number, sizeStart: number, sizeEnd: number, r: number, g: number, b: number, alpha: number
  ): void;
}

export interface PhongLoiFx {
  readonly group: THREE.Group;
  /** Commit: start (or replace oldest) the rain. `spanSeconds` = commit->hit in vfx seconds. */
  start(owner: number, x: number, z: number, spanSeconds: number, multiplier: number, secondary: boolean): void;
  /** Hit at the slam tick: blast + dust + afterglow. Creates a blast-only effect when no rain is running. */
  hit(owner: number, x: number, z: number, multiplier: number, secondary: boolean): void;
  /** The cast was evaded / aborted: stop the rain and fade the seal. */
  cancel(owner: number): void;
  update(dt: number): void;
  activeCount(): number;
  /** Number of spear/orb/arc/jet streaks drawn last frame (for tests). */
  streakCount(): number;
  clear(): void;
  dispose(): void;
}

interface RainItem {
  orb: boolean;
  active: boolean;
  landed: boolean;
  land: number; // age at which it touches ground
  x: number;
  z: number;
  seed: number;
}

interface FxSlot {
  active: boolean;
  owner: number;
  x: number;
  z: number;
  age: number;
  span: number;
  big: boolean;
  secondary: boolean;
  hit: boolean;
  hitAge: number;
  sealFadeAge: number; // < 0 while not fading
  cancelled: boolean;
  sealless: boolean;
  craterDone: [boolean, boolean, boolean];
  craterAng: [number, number, number];
  rain: RainItem[];
  rainCount: number;
}

export function createPhongLoiFx(sink: PhongLoiParticleSink): PhongLoiFx {
  const group = new THREE.Group();
  group.name = 'vfx-phong-loi';

  let rng = 0x5eed1234;
  const rand = (): number => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  const groundCap = PHONG_LOI_FX_MAX * GROUND_PER_FX;
  const streakCap = PHONG_LOI_FX_MAX * STREAK_PER_FX;

  // Ground: horizontal 2x2 quad (scaled by radius). Streak: two crossed vertical quads, y 0..1 (0 = head).
  const groundGeo = new THREE.PlaneGeometry(2, 2);
  groundGeo.rotateX(-Math.PI / 2);
  const streakGeo = new THREE.BufferGeometry();
  {
    const pos = new Float32Array([
      -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0,
      0, 0, -0.5, 0, 0, 0.5, 0, 1, 0.5, 0, 1, -0.5,
    ]);
    const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]);
    streakGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    streakGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    streakGeo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  }

  const makeAttrs = (geo: THREE.BufferGeometry, cap: number) => {
    const params = new Float32Array(cap * 4);
    const col = new Float32Array(cap * 3);
    const pa = new THREE.InstancedBufferAttribute(params, 4);
    pa.setUsage(THREE.DynamicDrawUsage);
    const ca = new THREE.InstancedBufferAttribute(col, 3);
    ca.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aParams', pa);
    geo.setAttribute('aColor', ca);
    return { params, col, pa, ca };
  };
  const gAttrs = makeAttrs(groundGeo, groundCap);
  const sAttrs = makeAttrs(streakGeo, streakCap);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM },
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
  vec4 mv = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mv = instanceMatrix * mv;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * mv;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;
// aParams = (progress 0..1, kind, opacity, seed)
void main() {
  float prog = vParams.x;
  float kind = vParams.y;
  float op = vParams.z;
  float seed = vParams.w;
  if (op <= 0.002) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float v = vUv.y;
  vec3 col = vColor;
  float a = 0.0;
  if (kind < 0.5) {
    // fire spear: white core, orange body, gold tail
    float core = exp(-p.x * p.x * 22.0);
    float body = exp(-p.x * p.x * 5.0);
    col = mix(vColor, vec3(1.0, 0.82, 0.3), smoothstep(0.3, 1.0, v));
    col = mix(col, vec3(1.0), core * (1.0 - v) * 0.85);
    a = (body * 0.55 + core * 0.7) * pow(1.0 - v, 1.25) * smoothstep(0.0, 0.05, v);
  } else if (kind < 1.5) {
    // lightning orb: bright head blob + faint violet trail
    vec2 d = vec2(p.x, (v - 0.1) * 2.6);
    float blob = exp(-dot(d, d) * 7.0);
    float core = exp(-dot(d, d) * 28.0);
    float trail = exp(-p.x * p.x * 26.0) * pow(1.0 - v, 2.0) * 0.45;
    col = mix(vColor, vec3(1.0), core);
    a = blob * 0.85 + core * 0.6 + trail;
  } else if (kind < 2.5) {
    // short electric arc
    float j = sin(v * 31.0 + seed * 7.0) * 0.28 + sin(v * 57.0 + seed * 3.0) * 0.12;
    float l = (p.x - j) * 5.5;
    a = exp(-l * l) * smoothstep(0.0, 0.12, v) * smoothstep(1.0, 0.85, v);
    col = mix(vColor, vec3(1.0), 0.55 * exp(-l * l * 4.0));
  } else if (kind < 3.5) {
    // golden seal: thin ring + inner ring + ticks
    float r = length(p);
    if (r > 1.0) discard;
    float ang = atan(p.y, p.x);
    float ring = smoothstep(0.045, 0.0, abs(r - 0.94));
    float inner = smoothstep(0.03, 0.0, abs(r - 0.78)) * 0.55;
    float ticks = smoothstep(0.05, 0.0, abs(r - 0.86)) * step(0.55, 0.5 + 0.5 * cos(ang * 16.0 + seed)) * 0.7;
    float fillg = smoothstep(0.95, 0.2, r) * 0.05;
    a = ring + inner + ticks + fillg;
  } else if (kind < 4.5) {
    // red radial burst disc
    float r = length(p);
    if (r > 1.0) discard;
    float ang = atan(p.y, p.x) + seed;
    float rays = pow(0.5 + 0.5 * cos(ang * 9.0), 3.0) * pow(max(0.0, 1.0 - r), 0.7);
    float rim = smoothstep(0.12, 0.0, abs(r - mix(0.35, 0.97, min(1.0, prog * 1.15))));
    float core = smoothstep(0.55, 0.0, r) * (1.0 - prog);
    a = rays * 0.8 + rim * 0.9 + core * 0.7;
    col = mix(vColor, vec3(1.0, 0.55, 0.3), core * 0.5);
  } else if (kind < 5.5) {
    // soft dusty ring (beige smoke / grey dust)
    float r = length(p);
    if (r > 1.0) discard;
    float ang = atan(p.y, p.x);
    float wob = 0.85 + 0.15 * sin(ang * 7.0 + seed * 5.0) + 0.08 * sin(ang * 13.0 - seed);
    float ring = smoothstep(0.38, 0.0, abs(r - 0.68 * wob));
    a = ring * 0.8;
  } else if (kind < 7.5) {
    // crater glow
    float r = length(p);
    if (r > 1.0) discard;
    a = pow(1.0 - r, 1.8) * 0.9;
  } else if (kind < 8.5) {
    // landing flare (orb)
    vec2 d = vec2(p.x, (v - 0.35) * 2.2);
    a = exp(-dot(d, d) * 4.0);
    col = mix(vColor, vec3(1.0), exp(-dot(d, d) * 14.0));
  } else {
    // crater flame jet: tapering spike
    float w = max(0.04, 0.75 * (1.0 - v));
    float x = p.x / w;
    a = exp(-x * x * 2.2) * pow(1.0 - v, 0.7) * smoothstep(0.0, 0.04, v);
    col = mix(vColor, vec3(1.0, 0.85, 0.8), exp(-x * x * 9.0) * 0.6);
  }
  a *= op * uVfxIntensity;
  if (a <= 0.004) discard;
  gl_FragColor = vec4(col, a);
}`,
  });

  const groundMesh = new THREE.InstancedMesh(groundGeo, mat, groundCap);
  groundMesh.name = 'vfx-phongloi-ground';
  groundMesh.frustumCulled = false;
  groundMesh.layers.set(2);
  groundMesh.count = 0;
  group.add(groundMesh);
  const streakMesh = new THREE.InstancedMesh(streakGeo, mat, streakCap);
  streakMesh.name = 'vfx-phongloi-streaks';
  streakMesh.frustumCulled = false;
  streakMesh.layers.set(2);
  streakMesh.count = 0;
  group.add(streakMesh);

  const slots: FxSlot[] = [];
  for (let i = 0; i < PHONG_LOI_FX_MAX; i += 1) {
    const rain: RainItem[] = [];
    for (let k = 0; k < PHONG_LOI_MAX_SPEARS + PHONG_LOI_MAX_ORBS; k += 1) {
      rain.push({ orb: k >= PHONG_LOI_MAX_SPEARS, active: false, landed: false, land: 0, x: 0, z: 0, seed: 0 });
    }
    slots.push({
      active: false, owner: -1, x: 0, z: 0, age: 0, span: 0.6, big: false, secondary: true,
      hit: false, hitAge: 0, sealFadeAge: -1, cancelled: false, sealless: false,
      craterDone: [false, false, false], craterAng: [0, 0, 0], rain, rainCount: 0,
    });
  }

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3();
  const _e = new THREE.Euler();
  let gOut = 0;
  let sOut = 0;
  let lastStreaks = 0;

  const alloc = (): FxSlot => {
    let oldest = slots[0]!;
    for (const s of slots) {
      if (!s.active) return s;
      if (s.age > oldest.age) oldest = s;
    }
    return oldest;
  };

  const reset = (s: FxSlot, owner: number, x: number, z: number): void => {
    s.active = true;
    s.owner = owner;
    s.x = x;
    s.z = z;
    s.age = 0;
    s.span = 0.6;
    s.big = false;
    s.secondary = true;
    s.hit = false;
    s.hitAge = 0;
    s.sealFadeAge = -1;
    s.cancelled = false;
    s.sealless = false;
    s.craterDone[0] = s.craterDone[1] = s.craterDone[2] = false;
    s.craterAng[0] = s.craterAng[1] = s.craterAng[2] = 0;
    s.rainCount = 0;
    for (const r of s.rain) r.active = false;
  };

  const smooth = (a: number, b: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  const putGround = (
    kind: number, x: number, y: number, z: number, radius: number,
    prog: number, opacity: number, seed: number, r: number, g: number, b: number
  ): void => {
    if (opacity <= 0.003 || gOut >= groundCap) return;
    _p.set(x, y, z);
    _q.identity();
    _s.set(radius, 1, radius);
    _m.compose(_p, _q, _s);
    groundMesh.setMatrixAt(gOut, _m);
    const o = gOut * 4;
    gAttrs.params[o] = prog;
    gAttrs.params[o + 1] = kind;
    gAttrs.params[o + 2] = opacity;
    gAttrs.params[o + 3] = seed;
    const c = gOut * 3;
    gAttrs.col[c] = r;
    gAttrs.col[c + 1] = g;
    gAttrs.col[c + 2] = b;
    gOut += 1;
  };

  const putStreak = (
    kind: number, x: number, y: number, z: number, width: number, length: number,
    yaw: number, tiltX: number, tiltZ: number,
    prog: number, opacity: number, seed: number, r: number, g: number, b: number
  ): void => {
    if (opacity <= 0.003 || sOut >= streakCap) return;
    _p.set(x, y, z);
    _e.set(tiltX, yaw, tiltZ, 'YXZ');
    _q.setFromEuler(_e);
    _s.set(width, length, width);
    _m.compose(_p, _q, _s);
    streakMesh.setMatrixAt(sOut, _m);
    const o = sOut * 4;
    sAttrs.params[o] = prog;
    sAttrs.params[o + 1] = kind;
    sAttrs.params[o + 2] = opacity;
    sAttrs.params[o + 3] = seed;
    const c = sOut * 3;
    sAttrs.col[c] = r;
    sAttrs.col[c + 1] = g;
    sAttrs.col[c + 2] = b;
    sOut += 1;
  };

  const impactSparks = (x: number, z: number, orb: boolean, secondary: boolean): void => {
    const n = secondary ? 3 : 1;
    for (let i = 0; i < n; i += 1) {
      const ang = rand() * Math.PI * 2;
      const sp = 1.6 + rand() * 2.0;
      sink.spark(
        x, 0.08, z, Math.cos(ang) * sp, 1.8 + rand() * 1.6, Math.sin(ang) * sp,
        (0.28 + rand() * 0.18) * TS / 0.8, 0.15 + rand() * 0.08,
        orb ? 0.5 : 2.6, orb ? 0.5 : 1.5, orb ? 2.6 : 0.3, 0.9
      );
    }
  };

  const hitEmit = (s: FxSlot): void => {
    // Beige dust puffs (low alpha, rising <= ~1m) + a few red-orange sparks.
    const puffs = s.secondary ? 12 : 0;
    for (let i = 0; i < puffs; i += 1) {
      const ang = (i / puffs) * Math.PI * 2 + rand() * 0.4;
      const sp = 2.6 + rand() * 1.4;
      sink.puff(
        s.x + Math.cos(ang) * 0.4, 0.1 + rand() * 0.15, s.z + Math.sin(ang) * 0.4,
        Math.cos(ang) * sp, 0.5 + rand() * 0.5, Math.sin(ang) * sp,
        0.55 + rand() * 0.2, 0.5, 1.0, 0.85, 0.78, 0.65, 0.2
      );
    }
    const sparks = s.secondary ? 8 : 4;
    for (let i = 0; i < sparks; i += 1) {
      const ang = rand() * Math.PI * 2;
      const sp = 2.5 + rand() * 2.5;
      sink.spark(
        s.x, 0.15, s.z, Math.cos(ang) * sp, 2.0 + rand() * 2.0, Math.sin(ang) * sp,
        0.3 + rand() * 0.2, 0.2 + rand() * 0.1, 2.6, 0.5, 0.35, 0.9
      );
    }
  };

  const drawSlot = (s: FxSlot): void => {
    const age = s.age;
    const hx = s.x;
    const hz = s.z;

    // 1. Golden seal (commit -> hit, fades after).
    const grow = smooth(0, SEAL_GROW, age);
    let sealOp = (0.5 + 0.1 * Math.sin(age * 18)) * Math.min(1, age / 0.05);
    if (s.sealFadeAge >= 0) sealOp *= 1 - smooth(0, SEAL_FADE, s.sealFadeAge);
    const sealR = 0.4 + (2.2 - 0.4) * (1 - (1 - grow) * (1 - grow)) * (s.big ? 1.1 : 1);
    if (!s.sealless) {
      putGround(K_SEAL, hx, 0.035, hz, sealR, grow, sealOp, age * 1.3, 0.94, 0.75, 0.13);
    }

    // 2. Rain.
    if (!s.cancelled) {
      for (let k = 0; k < s.rain.length; k += 1) {
        const it = s.rain[k]!;
        if (!it.active) continue;
        const start = it.land - FALL;
        const f = (age - start) / FALL;
        if (f < 0) continue;
        if (!it.landed && f >= 1) {
          it.landed = true;
          impactSparks(it.x, it.z, it.orb, s.secondary);
        }
        if (!it.orb) {
          if (f > 1.4) continue;
          const fall = Math.min(1, f);
          const y = 0.1 + 3.2 * (1 - fall * fall);
          const op = f > 1 ? 1 - (f - 1) / 0.4 : 1;
          putStreak(K_SPEAR, it.x, y, it.z, 0.8, 2.4, 0, 0, 0, 0, 0.95 * op, it.seed, 1.0, 0.6, 0.125);
        } else {
          const flashT = (age - it.land) / ORB_FLASH;
          if (f < 1) {
            const y = 0.12 + 3.2 * (1 - f * f);
            putStreak(K_ORB, it.x, y, it.z, 1.1, 1.4, 0, 0, 0, 0, 0.95, it.seed, 0.35, 0.31, 1.0);
            const frame = Math.floor(age * 36);
            for (let a = 0; a < 2; a += 1) {
              putStreak(
                K_ARC, it.x, y, it.z, 0.34, 0.5 + 0.2 * rand(),
                ((frame * 2.399 + a * 3.1 + it.seed) % 6.283), (rand() - 0.5) * 1.8, (rand() - 0.5) * 1.8,
                0, 0.9, it.seed + frame * 0.37 + a, 0.45, 0.4, 1.0
              );
            }
          } else if (flashT < 1) {
            const fade = 1 - flashT;
            putStreak(K_FLARE, it.x, 0.02, it.z, 1.3, 0.9, 0, 0, 0, flashT, 0.95 * fade, it.seed, 0.4, 0.36, 1.0);
            const frame = Math.floor(age * 36);
            for (let a = 0; a < 2; a += 1) {
              putStreak(
                K_ARC, it.x, 0.1, it.z, 0.34, 0.45 + 0.25 * rand(),
                ((frame * 2.399 + a * 3.1 + it.seed) % 6.283), 1.2 + rand() * 0.3, (rand() - 0.5) * 1.2,
                0, 0.85 * fade, it.seed + frame * 0.37 + a, 0.45, 0.4, 1.0
              );
            }
          }
        }
      }
    }

    if (!s.hit) return;
    const h = s.hitAge;
    const mult = s.big ? 1.2 : 1;

    // 3. Red radial blast disc.
    if (h < BLAST_LIFE) {
      const bp = Math.min(1, h / BLAST_GROW);
      const radius = (0.5 + (3.5 - 0.5) * (1 - (1 - bp) * (1 - bp))) * mult;
      const op = 0.9 * (1 - smooth(BLAST_GROW * 0.9, BLAST_LIFE, h));
      putGround(K_BLAST, hx, 0.05, hz, radius, bp, op, 1.7 + s.owner * 0.3, 0.75, 0.094, 0.094);
    }

    if (!s.secondary) return;

    // 4. Beige smoke ring (low opacity so it never becomes a white wall).
    if (h < SMOKE_LIFE) {
      const sp = h / SMOKE_LIFE;
      const radius = 0.6 + (2.5 - 0.6) * (1 - (1 - sp) * (1 - sp));
      putGround(K_SMOKE, hx, 0.18, hz, radius, sp, 0.2 * (1 - smooth(0.2, 1, sp)), 0.7, 0.85, 0.78, 0.65);
    }

    // 5. Afterglow: three pink craters spitting short flame jets, then a low grey dust ring.
    for (let c = 0; c < 3; c += 1) {
      const ct = h - CRATER_START[c]!;
      if (ct < 0 || ct > CRATER_LIFE) continue;
      const ang = s.craterAng[c]!;
      const cx = hx + Math.cos(ang) * 1.0;
      const cz = hz + Math.sin(ang) * 1.0;
      const cp = ct / CRATER_LIFE;
      if (!s.craterDone[c]) {
        s.craterDone[c] = true;
        for (let i = 0; i < 4; i += 1) {
          sink.spark(
            cx + (rand() - 0.5) * 0.2, 0.1, cz + (rand() - 0.5) * 0.2,
            (rand() - 0.5) * 0.9, 3.0 + rand() * 2.0, (rand() - 0.5) * 0.9,
            0.3 + rand() * 0.15, 0.17, 2.6, 0.3, 0.5, 0.95
          );
        }
      }
      putGround(K_GLOW, cx, 0.06, cz, 0.55, cp, 0.85 * (1 - smooth(0.3, 1, cp)), 0, 1.0, 0.25, 0.38);
      const jp = Math.min(1, ct / (CRATER_LIFE * 0.7));
      putStreak(K_JET, cx, 0.02, cz, 0.42, 0.55 + 0.7 * Math.sin(Math.min(1, jp) * Math.PI * 0.5), 0, 0, 0, jp, 0.9 * (1 - jp * jp), 0, 1.0, 0.25, 0.38);
    }
    const dt2 = h - DUST2_START;
    if (dt2 >= 0 && dt2 < DUST2_LIFE) {
      const dp = dt2 / DUST2_LIFE;
      putGround(K_SMOKE, hx, 0.1, hz, 0.5 + 2.5 * (1 - (1 - dp) * (1 - dp)), dp, 0.17 * (1 - smooth(0.3, 1, dp)), 2.9, 0.75, 0.78, 0.72);
    }
  };

  return {
    group,
    start(owner, x, z, spanSeconds, multiplier, secondary): void {
      // A repeated commit by the same owner replaces its own previous effect.
      let s: FxSlot | undefined;
      for (const c of slots) if (c.active && c.owner === owner) s = c;
      s ??= alloc();
      reset(s, owner, x, z);
      s.span = Math.max(FALL + 0.05, spanSeconds);
      s.big = multiplier > 1;
      s.secondary = secondary;
      const spears = secondary
        ? Math.min(PHONG_LOI_MAX_SPEARS, Math.round((5 + Math.floor(rand() * 3)) * (s.big ? 1.5 : 1)))
        : 2;
      const orbs = secondary ? 3 + Math.floor(rand() * 2) : 0;
      const last = s.span - 0.02;
      const slotLen = (last - FALL) / Math.max(1, spears);
      for (let i = 0; i < spears; i += 1) {
        const it = s.rain[i]!;
        it.orb = false;
        it.active = true;
        it.landed = false;
        it.land = FALL + slotLen * (i + 0.35 + 0.45 * rand());
        const ang = rand() * Math.PI * 2;
        const rad = 0.6 + rand() * 1.2;
        it.x = x + Math.cos(ang) * rad;
        it.z = z + Math.sin(ang) * rad;
        it.seed = rand() * 6.28;
      }
      const orbLen = (last - FALL) / Math.max(1, orbs);
      for (let i = 0; i < orbs; i += 1) {
        const it = s.rain[PHONG_LOI_MAX_SPEARS + i]!;
        it.orb = true;
        it.active = true;
        it.landed = false;
        it.land = FALL + orbLen * (i + 0.2 + 0.5 * rand());
        const ang = rand() * Math.PI * 2;
        const rad = 0.6 + rand() * 1.2;
        it.x = x + Math.cos(ang) * rad;
        it.z = z + Math.sin(ang) * rad;
        it.seed = rand() * 6.28;
      }
      s.rainCount = spears + orbs;
    },
    hit(owner, x, z, multiplier, secondary): void {
      let s: FxSlot | undefined;
      for (const c of slots) if (c.active && c.owner === owner && !c.hit && !c.cancelled) s = c;
      if (!s) {
        s = alloc();
        reset(s, owner, x, z);
        s.secondary = secondary;
        s.sealless = true; // blast-only (no commit seen): no seal, no rain
      }
      s.big = multiplier > 1 || s.big;
      s.hit = true;
      s.hitAge = 0;
      s.sealFadeAge = 0;
      for (let c = 0; c < 3; c += 1) s.craterAng[c] = (c / 3) * Math.PI * 2 + rand() * 0.9;
      hitEmit(s);
    },
    cancel(owner): void {
      for (const s of slots) {
        if (s.active && s.owner === owner && !s.hit && !s.cancelled) {
          s.cancelled = true;
          if (s.sealFadeAge < 0) s.sealFadeAge = 0;
        }
      }
    },
    update(dt): void {
      const d = Math.max(0, dt);
      gOut = 0;
      sOut = 0;
      for (const s of slots) {
        if (!s.active) continue;
        s.age += d;
        if (s.hit) s.hitAge += d;
        if (s.sealFadeAge >= 0) s.sealFadeAge += d;
        else if (!s.hit && s.age > s.span + SEAL_TIMEOUT) s.sealFadeAge = 0;
        let done: boolean;
        if (s.hit) done = s.hitAge > END_AFTER_HIT;
        else done = s.sealFadeAge > SEAL_FADE && s.age > s.span;
        if (done) {
          s.active = false;
          continue;
        }
        drawSlot(s);
      }
      groundMesh.count = gOut;
      streakMesh.count = sOut;
      lastStreaks = sOut;
      if (gOut > 0) {
        groundMesh.instanceMatrix.needsUpdate = true;
        gAttrs.pa.needsUpdate = true;
        gAttrs.ca.needsUpdate = true;
      }
      if (sOut > 0) {
        streakMesh.instanceMatrix.needsUpdate = true;
        sAttrs.pa.needsUpdate = true;
        sAttrs.ca.needsUpdate = true;
      }
    },
    activeCount(): number {
      let n = 0;
      for (const s of slots) if (s.active) n += 1;
      return n;
    },
    streakCount(): number {
      return lastStreaks;
    },
    clear(): void {
      for (const s of slots) {
        s.active = false;
        for (const r of s.rain) r.active = false;
      }
      groundMesh.count = 0;
      streakMesh.count = 0;
      lastStreaks = 0;
    },
    dispose(): void {
      groundGeo.dispose();
      streakGeo.dispose();
      mat.dispose();
      groundMesh.dispose();
      streakMesh.dispose();
      group.removeFromParent();
    },
  };
}
