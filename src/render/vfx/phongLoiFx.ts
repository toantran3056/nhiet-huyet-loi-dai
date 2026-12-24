import * as THREE from 'three';
import { OutputShaderMaterial } from '../directOutput';
import { DEFAULT_GAME_SPEED } from '../../sim/config';
import { SHARED_VFX_INTENSITY_UNIFORM } from './shaders';

/**
 * Phong Lôi (Thương Khách F1) VFX, 16z: rebuilt from the authored reference (ani skill/f1thietthuong/mo_ta.md):
 * fire spears + blue-violet star orbs rain onto a ring around the target, a thin gold floor ring spreads, a big
 * red rayed disc appears, beige dust puffs pile up (additive -> white-hot slab at the climax), then a low grey
 * ring wall and three pink fire craters remain and die out one by one. Everything additive, no textures.
 *
 * Reference clock `u` (real seconds of the 1.17 s reference, 1 unit = REF_SCALE m):
 *   0.00..0.35  build-up, stretched over commit -> hit (span ~0.6 game s)
 *   0.35        climax = the slam hit
 *   0.35..1.17  played after the hit at real speed (game seconds = u * TS)
 * The rain runs on its own (unwarped) game-time schedule so falls keep a natural speed.
 * Pooled: at most PHONG_LOI_FX_MAX concurrent effects (oldest replaced), four instanced draw calls total.
 */

export const PHONG_LOI_FX_MAX = 6;
export const PHONG_LOI_MAX_SPEARS = 10;
export const PHONG_LOI_MAX_ORBS = 8;
export const PHONG_LOI_PUFFS = 56;

/** Reference units -> metres (reference width 80 -> 7.2 m, height 29 -> 2.6 m). */
const S = 0.09;
const TS = DEFAULT_GAME_SPEED;

const CRATERS = 3;
const JETS_PER_CRATER = 4;
const GROUND_PER_FX = 2 + CRATERS; // gold ring, red disc, crater rims
const STREAK_PER_FX = PHONG_LOI_MAX_SPEARS + PHONG_LOI_MAX_ORBS + CRATERS * JETS_PER_CRATER;
const WALL_PER_FX = 2 + CRATERS; // outer/inner grey ring walls, faint crater sleeves

const U_HIT = 0.35;
const U_END = 1.17;
const END_AFTER_HIT = (U_END - U_HIT) * TS;
const RAIN_AFTER_HIT = (0.9 - U_HIT) * TS;
const FALL_SPEAR = 0.16 * TS;
const FALL_ORB = 0.24 * TS;
const SINK_SPEAR = 0.09 * TS;
const ORB_FLASH = 0.12 * TS;
const CANCEL_FADE = 0.3 * TS;
const SEAL_TIMEOUT = 0.25; // hit never arrived: start fading this long after the expected hit

const RAIN_RADIUS = 11 * S;
const ORB_TOP = 28 * S;
const SPEAR_TOP = 16 * S;
const SPEAR_LEN = 13 * S;
const GOLD_R = 25 * S;
const RED_R = 40 * S;
const SMOKE_R = 28 * S;
const SMOKE_H = 10 * S;
const WALL_R = 40 * S;
const CRATER_DIST = 11 * S;
const CRATER_R = 5 * S;

const K_SPEAR = 0;
const K_ORB = 1;
const K_GOLD = 3;
const K_RED = 4;
const K_RIM = 6;
const K_FLARE = 8;
const K_JET = 9;
const K_WALL = 10;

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
  setGroundHeightFn?(fn: ((x: number, z: number) => number) | null): void;
  /** Commit: start (or replace oldest) the effect. `spanSeconds` = commit->hit in vfx seconds. */
  start(owner: number, x: number, z: number, spanSeconds: number, multiplier: number, secondary: boolean): void;
  /** Follow a moving target while the cast is in flight (shifts unlanded rain with the target). */
  track(owner: number, x: number, z: number): void;
  /** Slam hit: climax + aftermath. Creates a climax-only effect when no commit was seen. */
  hit(owner: number, x: number, z: number, multiplier: number, secondary: boolean): void;
  /** The cast was evaded / aborted: stop the rain and fade everything out. */
  cancel(owner: number): void;
  update(dt: number): void;
  activeCount(): number;
  /** Number of spear/orb/jet streaks drawn last frame (for tests). */
  streakCount(): number;
  /** Number of dust puff billboards drawn last frame (for tests). */
  puffCount(): number;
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

interface Puff {
  born: number; // u
  die: number; // u at which fully gone
  ang: number;
  rad: number;
  h: number;
  size: number;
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
  fadeAge: number; // < 0 while not fading (cancel / timeout before the hit)
  cancelled: boolean;
  climaxOnly: boolean;
  craterSparked: boolean[];
  craterAng: number[];
  jetSeed: number[];
  rain: RainItem[];
  puffs: Puff[];
}

export function createPhongLoiFx(sink: PhongLoiParticleSink): PhongLoiFx {
  const group = new THREE.Group();
  group.name = 'vfx-phong-loi';
  let groundHeightFn: ((x: number, z: number) => number) | null = null;
  const groundY = (x: number, z: number): number => (groundHeightFn ? groundHeightFn(x, z) : 0);

  let rng = 0x5eed1234;
  const rand = (): number => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  const groundCap = PHONG_LOI_FX_MAX * GROUND_PER_FX;
  const streakCap = PHONG_LOI_FX_MAX * STREAK_PER_FX;
  const wallCap = PHONG_LOI_FX_MAX * WALL_PER_FX;
  const puffCap = PHONG_LOI_FX_MAX * PHONG_LOI_PUFFS;

  // Ground: horizontal 2x2 quad (scaled by radius). Streak: two crossed vertical quads, y 0..1 (0 = head).
  // Wall: open cylinder r=1, y 0..1. Puff: camera-facing 1x1 billboard.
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
  const wallGeo = new THREE.CylinderGeometry(1, 1, 1, 56, 1, true);
  wallGeo.translate(0, 0.5, 0);
  const puffGeo = new THREE.PlaneGeometry(1, 1);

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
  const wAttrs = makeAttrs(wallGeo, wallCap);
  const pAttrs = makeAttrs(puffGeo, puffCap);

  const mat = new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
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
float hash(float n) { return fract(sin(n) * 43758.5453); }
// aParams = (progress 0..1, kind, opacity, seed)
void main() {
  float prog = vParams.x;
  float kind = vParams.y;
  float op = vParams.z;
  float seed = vParams.w;
  if (op <= 0.002) discard;
  vec2 p = clamp(vUv, 0.0, 1.0) * 2.0 - 1.0;
  float v = clamp(vUv.y, 0.0, 1.0); // pow(1 - v) must never see v > 1 (NaN lines at quad edges)
  vec3 col = vColor;
  float a = 0.0;
  if (kind < 0.5) {
    // fire spear: white-hot tip, orange flame body, yellow tail
    float core = exp(-p.x * p.x * 30.0);
    float w = mix(0.45, 1.0, smoothstep(0.0, 0.3, v));
    float body = exp(-p.x * p.x / (w * w) * 3.2) * (1.0 - p.x * p.x);
    col = mix(vColor, vec3(1.0, 0.86, 0.35), smoothstep(0.35, 1.0, v));
    col = mix(col, vec3(1.0), core * (1.0 - v));
    a = (body * 0.95 + core * 1.0) * pow(1.0 - v, 0.9) * smoothstep(0.0, 0.06, v) * smoothstep(1.0, 0.85, v);
  } else if (kind < 1.5) {
    // blue-violet orb with a 4-point star flare and a faint trail above
    vec2 q = vec2(p.x, v * 3.0 - 0.9);
    float d2 = dot(q, q);
    float blob = exp(-d2 * 5.0);
    float core = exp(-d2 * 30.0);
    float star = (exp(-abs(q.y) * 38.0) * exp(-abs(q.x) * 2.6) + exp(-abs(q.x) * 38.0) * exp(-abs(q.y) * 2.2)) * (1.0 - abs(p.x)) * smoothstep(1.0, 0.85, v);
    float trail = exp(-p.x * p.x * 18.0) * exp(-max(q.y, 0.0) * 0.9) * step(0.0, q.y) * 0.35;
    col = mix(vColor, vec3(1.0), min(1.0, core * 1.2 + star * 0.35));
    a = blob * 0.85 + core * 0.8 + star * 0.75 + trail;
  } else if (kind < 3.5) {
    // gold floor ring: three thin streaky concentric rings
    float r = length(p);
    if (r > 1.0) discard;
    float ang = atan(p.y, p.x);
    float streak = 0.65 + 0.35 * sin(ang * 23.0 + seed * 3.0 + r * 9.0);
    float r1 = smoothstep(0.05, 0.0, abs(r - 0.94));
    float r2 = smoothstep(0.04, 0.0, abs(r - 0.84)) * 0.7;
    float r3 = smoothstep(0.035, 0.0, abs(r - 0.70)) * 0.45;
    a = (r1 + r2 + r3) * streak + smoothstep(0.95, 0.5, r) * 0.04;
    col = mix(vColor, vec3(1.0, 0.95, 0.7), r1 * 0.35);
  } else if (kind < 4.5) {
    // red rayed disc: dense radial rays strongest on an outer band
    float r = length(p);
    if (r > 1.0) discard;
    float ang = atan(p.y, p.x);
    float ray = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(ang * 48.0 + seed + sin(ang * 7.0 + seed) * 2.0), 2.0);
    float band = smoothstep(0.45, 0.82, r) * smoothstep(1.0, 0.9, r);
    float rim = smoothstep(0.05, 0.0, abs(r - 0.92));
    a = band * ray * 0.75 + rim * 0.5 + smoothstep(0.8, 0.0, r) * 0.06;
    col = mix(vColor, vec3(1.0, 0.35, 0.3), rim * 0.4);
  } else if (kind < 7.5) {
    // crater rim: bright pink ring, white edge, dark middle
    float r = length(p);
    if (r > 1.0) discard;
    float ring = smoothstep(0.22, 0.0, abs(r - 0.72));
    float edge = smoothstep(0.06, 0.0, abs(r - 0.72));
    a = ring * 0.8 + edge * 0.5 + smoothstep(1.0, 0.75, r) * smoothstep(0.4, 0.75, r) * 0.2;
    col = mix(vColor, vec3(1.0, 0.92, 0.95), edge);
  } else if (kind < 8.5) {
    // orb landing flare
    vec2 d = vec2(p.x, (v - 0.3) * 2.4);
    float dd = dot(d, d);
    float star = exp(-abs(d.y) * 30.0) * exp(-abs(d.x) * 1.6) * (1.0 - abs(p.x));
    a = exp(-dd * 4.0) + star * 0.8;
    col = mix(vColor, vec3(1.0), exp(-dd * 14.0));
  } else if (kind < 9.5) {
    // crater flame spike: sharp tapering tongue, white edges
    float w = max(0.03, 0.8 * pow(1.0 - v, 1.3));
    float x = p.x / w;
    float body = exp(-x * x * 2.0);
    float edge = exp(-pow(abs(x) - 0.75, 2.0) * 18.0) * 0.5;
    a = (body + edge) * pow(1.0 - v, 0.6) * smoothstep(0.0, 0.05, v);
    col = mix(vColor, vec3(1.0, 0.9, 0.92), clamp(edge * 1.4 + exp(-x * x * 10.0) * 0.3 * (1.0 - v), 0.0, 1.0));
  } else {
    // low ring wall: bright at the base and the top lip, streaky around
    float ang = vUv.x * 6.2832;
    float streak = 0.75 + 0.25 * sin(ang * 31.0 + seed * 5.0) * sin(ang * 7.0 - seed);
    float base = pow(1.0 - v, 2.2);
    float lip = smoothstep(0.12, 0.0, abs(v - 0.88)) * 0.45;
    a = (base * 0.7 + lip) * streak * smoothstep(1.0, 0.94, v);
  }
  a *= op * uVfxIntensity;
  if (a <= 0.004) discard;
  // additive: let stacked/boosted layers go past alpha 1 by brightening the colour instead
  gl_FragColor = vec4(col * max(1.0, a), min(a, 1.0));
}`,
  });

  const puffMat = new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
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
  mat4 im = mat4(1.0);
  #ifdef USE_INSTANCING
    im = instanceMatrix;
  #endif
  vec4 c = modelViewMatrix * im * vec4(0.0, 0.0, 0.0, 1.0);
  float sz = length(im[0].xyz);
  c.xy += position.xy * sz;
  gl_Position = projectionMatrix * c;
}`,
    fragmentShader: /* glsl */ `
uniform float uVfxIntensity;
varying vec2 vUv;
varying vec4 vParams;
varying vec3 vColor;
// aParams = (spin, unused, opacity, seed): soft wispy dust puff
void main() {
  float op = vParams.z;
  float seed = vParams.w;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0 || op <= 0.002) discard;
  float c = cos(vParams.x), s = sin(vParams.x);
  vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  float n = sin(q.x * 5.3 + seed * 11.0) * sin(q.y * 4.1 - seed * 7.0)
          + 0.5 * sin(q.x * 11.0 - q.y * 9.0 + seed * 3.0);
  float a = smoothstep(1.0, 0.15, r) * (0.62 + 0.38 * n);
  a = max(0.0, a) * op * uVfxIntensity;
  if (a <= 0.004) discard;
  gl_FragColor = vec4(vColor * max(1.0, a), min(a, 1.0));
}`,
  });

  const mkMesh = (geo: THREE.BufferGeometry, m: THREE.Material, cap: number, name: string): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(geo, m, cap);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.layers.set(2);
    mesh.count = 0;
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  };
  const groundMesh = mkMesh(groundGeo, mat, groundCap, 'vfx-phongloi-ground');
  const wallMesh = mkMesh(wallGeo, mat, wallCap, 'vfx-phongloi-walls');
  const puffMesh = mkMesh(puffGeo, puffMat, puffCap, 'vfx-phongloi-puffs');
  const streakMesh = mkMesh(streakGeo, mat, streakCap, 'vfx-phongloi-streaks');

  const slots: FxSlot[] = [];
  for (let i = 0; i < PHONG_LOI_FX_MAX; i += 1) {
    const rain: RainItem[] = [];
    for (let k = 0; k < PHONG_LOI_MAX_SPEARS + PHONG_LOI_MAX_ORBS; k += 1) {
      rain.push({ orb: k >= PHONG_LOI_MAX_SPEARS, active: false, landed: false, land: 0, x: 0, z: 0, seed: 0 });
    }
    const puffs: Puff[] = [];
    for (let k = 0; k < PHONG_LOI_PUFFS; k += 1) puffs.push({ born: 0, die: 0, ang: 0, rad: 0, h: 0, size: 0, seed: 0 });
    slots.push({
      active: false, owner: -1, x: 0, z: 0, age: 0, span: 0.6, big: false, secondary: true,
      hit: false, hitAge: 0, fadeAge: -1, cancelled: false, climaxOnly: false,
      craterSparked: [false, false, false], craterAng: [0, 0, 0],
      jetSeed: new Array<number>(CRATERS * JETS_PER_CRATER).fill(0), rain, puffs,
    });
  }

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3();
  const _e = new THREE.Euler();
  let gOut = 0;
  let sOut = 0;
  let wOut = 0;
  let pOut = 0;
  let lastStreaks = 0;
  let lastPuffs = 0;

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
    s.fadeAge = -1;
    s.cancelled = false;
    s.climaxOnly = false;
    for (let c = 0; c < CRATERS; c += 1) {
      s.craterSparked[c] = false;
      s.craterAng[c] = (c / CRATERS) * Math.PI * 2 + rand() * 0.8;
    }
    for (let j = 0; j < s.jetSeed.length; j += 1) s.jetSeed[j] = rand();
    for (const r of s.rain) r.active = false;
    for (const p of s.puffs) {
      // Most puffs appear 0.20..0.35 (before/at the climax), a few late ones keep the cloud alive.
      p.born = 0.2 + rand() * 0.15 + (rand() < 0.2 ? 0.1 + rand() * 0.15 : 0);
      p.die = rand() < 0.25 ? 0.95 + rand() * 0.15 : 0.72 + rand() * 0.18;
      p.ang = rand() * Math.PI * 2;
      p.rad = SMOKE_R * (0.05 + 0.95 * Math.pow(rand(), 0.8));
      p.h = SMOKE_H * (0.15 + 0.85 * rand()) * (1 - 0.5 * (p.rad / SMOKE_R));
      p.size = (1.0 + rand() * 0.9) * (1.25 - 0.45 * (p.rad / SMOKE_R));
      p.seed = rand() * 6.28;
    }
  };

  const smooth = (a: number, b: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  /** 0 before a, up to 1 at b, held until c, down to 0 at d. */
  const env = (u: number, a: number, b: number, c: number, d: number): number =>
    smooth(a, b, u) * (1 - smooth(c, d, u));
  const easeOut = (t: number): number => {
    const k = Math.min(1, Math.max(0, t));
    return 1 - (1 - k) * (1 - k);
  };

  const put = (
    mesh: THREE.InstancedMesh, attrs: ReturnType<typeof makeAttrs>, idx: number,
    prog: number, kind: number, opacity: number, seed: number, r: number, g: number, b: number
  ): void => {
    mesh.setMatrixAt(idx, _m);
    const o = idx * 4;
    attrs.params[o] = prog;
    attrs.params[o + 1] = kind;
    attrs.params[o + 2] = opacity;
    attrs.params[o + 3] = seed;
    const c = idx * 3;
    attrs.col[c] = r;
    attrs.col[c + 1] = g;
    attrs.col[c + 2] = b;
  };

  const putGround = (
    kind: number, x: number, y: number, z: number, radius: number,
    prog: number, opacity: number, seed: number, r: number, g: number, b: number
  ): void => {
    if (opacity <= 0.003 || gOut >= groundCap) return;
    _p.set(x, y + groundY(x, z), z);
    _q.identity();
    _s.set(radius, 1, radius);
    _m.compose(_p, _q, _s);
    put(groundMesh, gAttrs, gOut, prog, kind, opacity, seed, r, g, b);
    gOut += 1;
  };

  const putWall = (
    x: number, z: number, radius: number, height: number, opacity: number, seed: number, r: number, g: number, b: number
  ): void => {
    if (opacity <= 0.003 || wOut >= wallCap) return;
    _p.set(x, groundY(x, z) + 0.01, z);
    _q.identity();
    _s.set(radius, height, radius);
    _m.compose(_p, _q, _s);
    put(wallMesh, wAttrs, wOut, 0, K_WALL, opacity, seed, r, g, b);
    wOut += 1;
  };

  const putPuff = (
    x: number, y: number, z: number, size: number, spin: number, opacity: number, seed: number,
    r: number, g: number, b: number
  ): void => {
    if (opacity <= 0.003 || pOut >= puffCap) return;
    _p.set(x, y + groundY(x, z), z);
    _q.identity();
    _s.set(size, size, size);
    _m.compose(_p, _q, _s);
    put(puffMesh, pAttrs, pOut, spin, 0, opacity, seed, r, g, b);
    pOut += 1;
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
    put(streakMesh, sAttrs, sOut, prog, kind, opacity, seed, r, g, b);
    sOut += 1;
  };

  const impactSparks = (x: number, z: number, orb: boolean, secondary: boolean): void => {
    const n = secondary ? 3 : 1;
    for (let i = 0; i < n; i += 1) {
      const ang = rand() * Math.PI * 2;
      const sp = 1.4 + rand() * 1.8;
      sink.spark(
        x, groundY(x, z) + 0.08, z, Math.cos(ang) * sp, 1.6 + rand() * 1.4, Math.sin(ang) * sp,
        0.25 + rand() * 0.15, 0.13 + rand() * 0.07,
        orb ? 0.6 : 2.6, orb ? 0.55 : 1.5, orb ? 2.6 : 0.3, 0.9
      );
    }
  };

  const hitEmit = (s: FxSlot): void => {
    // A few dust puffs that drift upward out of the slab + red-orange sparks.
    const puffs = s.secondary ? 6 : 0;
    for (let i = 0; i < puffs; i += 1) {
      const ang = (i / puffs) * Math.PI * 2 + rand() * 0.5;
      const sp = 1.8 + rand() * 1.2;
      sink.puff(
        s.x + Math.cos(ang) * 0.5, groundY(s.x, s.z) + 0.2 + rand() * 0.3, s.z + Math.sin(ang) * 0.5,
        Math.cos(ang) * sp, 0.6 + rand() * 0.5, Math.sin(ang) * sp,
        0.6 + rand() * 0.2, 0.5, 1.0, 0.85, 0.78, 0.66, 0.18
      );
    }
    const sparks = s.secondary ? 8 : 4;
    for (let i = 0; i < sparks; i += 1) {
      const ang = rand() * Math.PI * 2;
      const sp = 2.5 + rand() * 2.5;
      sink.spark(
        s.x, groundY(s.x, s.z) + 0.15, s.z, Math.cos(ang) * sp, 2.0 + rand() * 2.0, Math.sin(ang) * sp,
        0.3 + rand() * 0.2, 0.2 + rand() * 0.1, 2.6, 0.7, 0.35, 0.9
      );
    }
  };

  /** Reference-clock position of a slot (see header). */
  const refU = (s: FxSlot): number => {
    if (s.hit) return U_HIT + s.hitAge / TS;
    return U_HIT * Math.min(1, s.age / Math.max(0.05, s.span));
  };

  const drawRain = (s: FxSlot): void => {
    if (s.cancelled) return;
    const age = s.age;
    for (let k = 0; k < s.rain.length; k += 1) {
      const it = s.rain[k]!;
      if (!it.active) continue;
      const fallT = it.orb ? FALL_ORB : FALL_SPEAR;
      const f = (age - (it.land - fallT)) / fallT;
      if (f < 0) continue;
      if (!it.landed && f >= 1) {
        it.landed = true;
        impactSparks(it.x, it.z, it.orb, s.secondary);
      }
      const itemGy = groundY(it.x, it.z);
      if (!it.orb) {
        // Spear: plunges head-first, sticks in the ground, sinks and vanishes.
        const after = (age - it.land) / SINK_SPEAR;
        if (after > 1) continue;
        const fall = Math.min(1, f);
        const y = itemGy + (after > 0 ? -0.25 * after * SPEAR_LEN : SPEAR_TOP * (1 - fall * fall));
        const op = after > 0 ? 1 - after : Math.min(1, f * 6);
        putStreak(K_SPEAR, it.x, y, it.z, 1.1, SPEAR_LEN, 0, 0, 0, 0, 1.7 * op, it.seed, 1.0, 0.6, 0.125);
      } else if (f < 1) {
        // Orb: drops from high up with its star flare.
        const y = itemGy + 0.05 + (ORB_TOP - 0.05) * (1 - f * f) - 0.45;
        const tw = 0.85 + 0.15 * Math.sin(age * 40 + it.seed * 3);
        putStreak(K_ORB, it.x, y, it.z, 1.0, 1.5, it.seed, 0, 0, 0, 1.8 * Math.min(1, f * 5) * tw, it.seed, 0.29, 0.25, 1.0);
      } else {
        const t = (age - it.land) / ORB_FLASH;
        if (t < 1) putStreak(K_FLARE, it.x, itemGy, it.z, 1.3, 0.9, it.seed, 0, 0, t, 1.8 * (1 - t), it.seed, 0.35, 0.3, 1.0);
      }
    }
  };

  const drawSlot = (s: FxSlot): void => {
    const u = refU(s);
    const hx = s.x;
    const hz = s.z;
    const big = s.big ? 1.12 : 1;
    // Fade multiplier for a cast that never reached its hit.
    const gf = !s.hit && s.fadeAge >= 0 ? 1 - smooth(0, CANCEL_FADE, s.fadeAge) : 1;

    drawRain(s);

    // 1. Gold floor ring: flickers on at 0.07, spreads to ~50 wide by the climax, gone by 0.83.
    if (!s.climaxOnly) {
      const gOp = env(u, 0.07, 0.16, 0.62, 0.83) * gf;
      const gr = (0.25 + (GOLD_R - 0.25) * easeOut((u - 0.07) / 0.2) + 0.15 * Math.max(0, u - U_HIT)) * big;
      putGround(K_GOLD, hx, 0.03, hz, gr, 0, 1.7 * gOp * (0.9 + 0.1 * Math.sin(s.age * 25)), s.owner * 0.7, 0.94, 0.75, 0.125);
    }

    // 2. Red rayed disc: widest layer (~80), shows just before the climax, out by 0.90.
    {
      const rOp = env(u, 0.22, 0.32, 0.72, 0.9) * gf;
      const rr = RED_R * (0.7 + 0.3 * easeOut((u - 0.22) / 0.15)) * big;
      putGround(K_RED, hx, 0.045, hz, rr, 0, 1.0 * rOp, 1.7 + s.owner * 0.3, 0.75, 0.094, 0.094);
    }

    if (!s.secondary) return;

    // 3. Beige dust: puffs spread from the centre and pile up additively into a flat white-hot slab.
    for (let i = 0; i < s.puffs.length; i += 1) {
      const p = s.puffs[i]!;
      if (u < p.born || u > p.die) continue;
      const t = u - p.born;
      const out = easeOut(t / 0.3);
      const op = smooth(0, 0.05, t) * (1 - smooth(p.die - 0.25, p.die, u)) * gf;
      const rad = p.rad * (0.25 + 0.75 * out) * big;
      const x = hx + Math.cos(p.ang + t * 0.4) * rad;
      const z = hz + Math.sin(p.ang + t * 0.4) * rad;
      const y = 0.15 + p.h * out;
      putPuff(x, y, z, p.size * (0.6 + 0.5 * out) * big, p.seed + t * 1.5, 1.15 * op, p.seed, 0.85, 0.78, 0.66);
    }

    // 4. Low grey-white ring walls (~80 wide): faint from 0.33, clearest 0.75..1.1.
    {
      const wOp = (0.25 * env(u, 0.33, 0.45, 0.6, 0.75) + env(u, 0.6, 0.78, 1.0, 1.17)) * gf;
      putWall(hx, hz, WALL_R * big, 0.42, 1.6 * wOp, 0.3, 0.75, 0.78, 0.72);
      putWall(hx, hz, WALL_R * 0.62 * big, 0.5, 1.2 * wOp, 2.1, 0.75, 0.78, 0.72);
    }

    // 5. Three fire craters ~11 out: dim under the dust, strongest 0.8..1.13, going out one by one.
    if (!s.hit) return;
    for (let c = 0; c < CRATERS; c += 1) {
      const end = 0.98 + c * 0.075;
      const on = 0.27 + c * 0.04;
      if (u < on || u > end) continue;
      const ang = s.craterAng[c]!;
      const cx = hx + Math.cos(ang) * CRATER_DIST * big;
      const cz = hz + Math.sin(ang) * CRATER_DIST * big;
      const craterGy = groundY(cx, cz);
      if (!s.craterSparked[c] && u > 0.78) {
        s.craterSparked[c] = true;
        for (let i = 0; i < 4; i += 1) {
          sink.spark(
            cx + (rand() - 0.5) * 0.2, craterGy + 0.1, cz + (rand() - 0.5) * 0.2,
            (rand() - 0.5) * 0.9, 2.6 + rand() * 1.8, (rand() - 0.5) * 0.9,
            0.3 + rand() * 0.15, 0.15, 2.6, 0.35, 0.5, 0.95
          );
        }
      }
      const lvl = (0.3 + 0.7 * smooth(0.68, 0.8, u)) * smooth(on, on + 0.06, u) * (1 - smooth(end - 0.12, end, u));
      putGround(K_RIM, cx, 0.05, cz, CRATER_R * 1.4, 0, 1.5 * lvl, c, 1.0, 0.25, 0.38);
      putWall(cx, cz, CRATER_R, 0.75, 0.25 * lvl, c * 1.3, 0.9, 0.5, 0.55);
      for (let j = 0; j < JETS_PER_CRATER; j += 1) {
        const js = s.jetSeed[c * JETS_PER_CRATER + j]!;
        const yaw = js * 6.283 + c;
        const flick = 0.55 + 0.45 * Math.abs(Math.sin(s.age * (18 + js * 14) + js * 9));
        const len = (0.55 + 0.7 * js) * flick * (0.5 + 0.5 * lvl);
        const jx = cx + Math.cos(yaw) * CRATER_R * 0.6;
        const jz = cz + Math.sin(yaw) * CRATER_R * 0.6;
        putStreak(K_JET, jx, groundY(jx, jz) + 0.02, jz, 0.4, len, yaw, 0, 0.25 + 0.3 * js, 0, 1.7 * lvl, js, 1.0, 0.25, 0.38);
      }
    }
  };

  const flag = (mesh: THREE.InstancedMesh, attrs: ReturnType<typeof makeAttrs>, n: number): void => {
    mesh.count = n;
    mesh.visible = n > 0;
    if (n > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      attrs.pa.needsUpdate = true;
      attrs.ca.needsUpdate = true;
    }
  };

  return {
    group,
    setGroundHeightFn(fn): void {
      groundHeightFn = fn;
    },
    start(owner, x, z, spanSeconds, multiplier, secondary): void {
      // A repeated commit by the same owner replaces its own previous effect.
      let s: FxSlot | undefined;
      for (const c of slots) if (c.active && c.owner === owner) s = c;
      s ??= alloc();
      reset(s, owner, x, z);
      s.span = Math.max(FALL_SPEAR + 0.05, spanSeconds);
      s.big = multiplier > 1;
      s.secondary = secondary;
      // Rain: first orb at 0.07, spears from 0.13, keeps falling until 0.90 (past the hit), 1-3 in the air.
      const rainEnd = s.span + RAIN_AFTER_HIT;
      const spears = secondary ? Math.min(PHONG_LOI_MAX_SPEARS, s.big ? 10 : 7) : 2;
      const orbs = secondary ? Math.min(PHONG_LOI_MAX_ORBS, s.big ? 8 : 6) : 0;
      const sched = (first: number, idx0: number, n: number, orb: boolean, fall: number): void => {
        const from = first + fall;
        const to = rainEnd;
        const step = (to - from) / Math.max(1, n);
        for (let i = 0; i < n; i += 1) {
          const it = s!.rain[idx0 + i]!;
          it.orb = orb;
          it.active = true;
          it.landed = false;
          it.land = from + step * (i + (i === 0 ? 0 : 0.15 + 0.7 * rand()));
          const ang = rand() * Math.PI * 2;
          const rad = RAIN_RADIUS * (0.6 + 0.7 * rand());
          it.x = x + Math.cos(ang) * rad;
          it.z = z + Math.sin(ang) * rad;
          it.seed = rand() * 6.28;
        }
      };
      sched(0.13 * TS, 0, spears, false, FALL_SPEAR);
      sched(0.07 * TS, PHONG_LOI_MAX_SPEARS, orbs, true, FALL_ORB);
    },
    track(owner, x, z): void {
      for (const s of slots) {
        if (!s.active || s.owner !== owner || s.hit || s.cancelled) continue;
        const dx = x - s.x;
        const dz = z - s.z;
        if (dx === 0 && dz === 0) return;
        s.x = x;
        s.z = z;
        for (const r of s.rain) {
          if (r.active && !r.landed) {
            r.x += dx;
            r.z += dz;
          }
        }
        return;
      }
    },
    hit(owner, x, z, multiplier, secondary): void {
      let s: FxSlot | undefined;
      for (const c of slots) if (c.active && c.owner === owner && !c.hit && !c.cancelled) s = c;
      if (!s) {
        s = alloc();
        reset(s, owner, x, z);
        s.secondary = secondary;
        s.climaxOnly = true; // no commit seen: no gold ring, no rain
      } else {
        s.x = x;
        s.z = z;
      }
      s.big = multiplier > 1 || s.big;
      s.hit = true;
      s.hitAge = 0;
      s.fadeAge = -1;
      hitEmit(s);
    },
    cancel(owner): void {
      for (const s of slots) {
        if (s.active && s.owner === owner && !s.hit && !s.cancelled) {
          s.cancelled = true;
          if (s.fadeAge < 0) s.fadeAge = 0;
        }
      }
    },
    update(dt): void {
      const d = Math.max(0, dt);
      gOut = 0;
      sOut = 0;
      wOut = 0;
      pOut = 0;
      for (const s of slots) {
        if (!s.active) continue;
        s.age += d;
        if (s.hit) s.hitAge += d;
        else if (s.fadeAge >= 0) s.fadeAge += d;
        else if (s.age > s.span + SEAL_TIMEOUT) s.fadeAge = 0;
        const done = s.hit ? s.hitAge > END_AFTER_HIT : s.fadeAge > CANCEL_FADE;
        if (done) {
          s.active = false;
          continue;
        }
        drawSlot(s);
      }
      flag(groundMesh, gAttrs, gOut);
      flag(streakMesh, sAttrs, sOut);
      flag(wallMesh, wAttrs, wOut);
      flag(puffMesh, pAttrs, pOut);
      lastStreaks = sOut;
      lastPuffs = pOut;
    },
    activeCount(): number {
      let n = 0;
      for (const s of slots) if (s.active) n += 1;
      return n;
    },
    streakCount(): number {
      return lastStreaks;
    },
    puffCount(): number {
      return lastPuffs;
    },
    clear(): void {
      for (const s of slots) {
        s.active = false;
        for (const r of s.rain) r.active = false;
      }
      groundMesh.count = 0;
      streakMesh.count = 0;
      wallMesh.count = 0;
      puffMesh.count = 0;
      groundMesh.visible = false;
      streakMesh.visible = false;
      wallMesh.visible = false;
      puffMesh.visible = false;
      lastStreaks = 0;
      lastPuffs = 0;
    },
    dispose(): void {
      groundGeo.dispose();
      streakGeo.dispose();
      wallGeo.dispose();
      puffGeo.dispose();
      mat.dispose();
      puffMat.dispose();
      groundMesh.dispose();
      streakMesh.dispose();
      wallMesh.dispose();
      puffMesh.dispose();
      group.removeFromParent();
    },
  };
}
