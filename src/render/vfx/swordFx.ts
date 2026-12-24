import * as THREE from 'three';
import { OutputShaderMaterial } from '../directOutput';
import { onVfxIntensityChange } from '../../game/fxSettings';
import {
  SHARED_VFX_INTENSITY_UNIFORM,
  createScreenFlashMaterial,
  syncSharedVfxIntensityUniform,
} from './shaders';

/**
 * Kiếm khách F1 (Kiếm Pháp) VFX, all pooled: sword-qi glow along the blade while casting, a crescent qi arc per hit
 * (3rd one bigger + a short ground slash mark), kẹp-cancel spark bursts and a Bạo Kiếm screen flash.
 * Driven by the presenter from sim events / sim cast state only (no local input), ~700 triangles total.
 */

const MAX_OWNERS = 10;
const ARC_POOL = 8;
const GROUND_POOL = 3;
const SPARK_POOL = 96;
const ARC_SEGMENTS = 24;
const ARC_HALF_ANGLE = 1.1;
const ARC_THICKNESS = 0.58;
const ARC_SWEEP_SECONDS = 0.09;
const ARC_LIFE_SECONDS = 0.34;
const GROUND_LIFE_SECONDS = 0.8;
const FLASH_SECONDS = 0.2;

/** Unit crescent in the XY plane: chord along X, convex side toward +Y; uv.x along the arc, uv.y 0 inner .. 1 outer. */
function createCrescentGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= ARC_SEGMENTS; i += 1) {
    const u = i / ARC_SEGMENTS;
    const a = ARC_HALF_ANGLE * (2 * u - 1);
    const w = ARC_THICKNESS * Math.pow(Math.sin(Math.PI * u), 0.75);
    const rOut = 1;
    const rIn = 1 - w;
    // Centre the chord on the origin: shift down by the mean sagitta so the mesh pivot sits mid-slash.
    const yShift = -Math.cos(ARC_HALF_ANGLE * 0.5) * 0.8;
    pos.push(Math.sin(a) * rIn, Math.cos(a) * rIn + yShift, 0, Math.sin(a) * rOut, Math.cos(a) * rOut + yShift, 0);
    uv.push(u, 0, u, 1);
    if (i < ARC_SEGMENTS) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function createArcMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uAge: { value: 0 },
      uSweep: { value: ARC_SWEEP_SECONDS },
      uLife: { value: ARC_LIFE_SECONDS },
      uGold: { value: 0 },
      uBright: { value: 1 },
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform float uAge;
uniform float uSweep;
uniform float uLife;
uniform float uGold;
uniform float uBright;
uniform float uVfxIntensity;
varying vec2 vUv;
void main() {
  float head = clamp(uAge / uSweep, 0.0, 1.0) * 1.35;
  float shown = smoothstep(head, head - 0.35, vUv.x);
  float fade = 1.0 - smoothstep(uSweep * 0.6, uLife, uAge);
  // Bright core near the outer (leading) edge, soft glow toward the inner edge.
  float core = smoothstep(0.35, 0.92, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
  float glow = pow(vUv.y, 1.6);
  float ends = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
  vec3 edgeIce = vec3(0.25, 1.05, 1.9);
  vec3 coreIce = vec3(2.4, 2.7, 3.0);
  vec3 edgeGold = vec3(2.1, 0.45, 0.10);
  vec3 coreGold = vec3(3.0, 2.2, 0.9);
  vec3 edge = mix(edgeIce, edgeGold, uGold);
  vec3 coreC = mix(coreIce, coreGold, uGold);
  vec3 col = mix(edge, coreC, core);
  float a = (0.25 * glow + 0.85 * core) * shown * fade * ends * uBright;
  if (a <= 0.003) discard;
  gl_FragColor = vec4(col * uVfxIntensity, a);
}`,
  });
}

function createGlowMaterial(): THREE.ShaderMaterial {
  return new OutputShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      uLevel: { value: 0 },
      uTime: { value: 0 },
      uGold: { value: 0 },
      uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM,
    },
    vertexShader: /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: /* glsl */ `
uniform float uLevel;
uniform float uTime;
uniform float uGold;
uniform float uVfxIntensity;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
void main() {
  float fres = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 1.4);
  float flow = 0.55 + 0.45 * sin(vUv.y * 16.0 - uTime * 20.0);
  float tip = smoothstep(0.0, 0.12, vUv.y) * (0.6 + 0.4 * smoothstep(0.55, 1.0, vUv.y));
  vec3 ice = mix(vec3(0.3, 1.2, 2.0), vec3(2.2, 2.6, 3.0), fres);
  vec3 gold = mix(vec3(2.0, 0.5, 0.1), vec3(3.0, 2.0, 0.8), fres);
  vec3 col = mix(ice, gold, uGold);
  float a = uLevel * (0.30 + 0.70 * flow) * (0.35 + 0.65 * fres) * tip;
  if (a <= 0.003) discard;
  gl_FragColor = vec4(col * uVfxIntensity, a * 0.9);
}`,
  });
}

interface ArcSlot {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  life: number;
  driftX: number;
  driftZ: number;
  baseScale: number;
}

interface GlowSlot {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  level: number;
  target: number;
  goldTarget: number;
}

export interface SwordVfx {
  readonly group: THREE.Group;
  setGroundHeightFn?(fn: ((x: number, z: number) => number) | null): void;
  /** Call every frame while owner `idx` casts: blade glow follows base->tip, `level` 0..1 (decays itself once calls stop). */
  setGlow(idx: number, level: number, base: THREE.Vector3, tip: THREE.Vector3, gold: boolean): void;
  /**
   * Crescent qi arc at (x,y,z). (fx,fz) = unit attack direction, `swingRad` = swing angle in the plane facing the attacker
   * (0 = left-to-right horizontal, positive = rising to the right). `ground` adds the fading ground slash mark.
   */
  slash(
    x: number,
    y: number,
    z: number,
    fx: number,
    fz: number,
    swingRad: number,
    scale: number,
    gold: boolean,
    bright: number,
    ground: boolean,
    vertical?: boolean
  ): void;
  sparks(at: THREE.Vector3, count: number, gold: boolean): void;
  /** Bright star-shaped glint (billboard) at a point, e.g. on a fist / blade at the moment of a hit. */
  glint(at: THREE.Vector3, size: number, gold: boolean): void;
  /** Brief fullscreen additive flash (Bạo Kiếm impact). */
  flash(intensity: number, gold: boolean): void;
  update(dt: number, camera?: THREE.Camera): void;
  clear(): void;
  dispose(): void;
}

const _right = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Vector3();
const _b = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _axis = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _col = new THREE.Color();

export function createSwordVfx(maxOwners: number = MAX_OWNERS): SwordVfx {
  const ownerCount = Math.max(MAX_OWNERS, maxOwners);
  const initialIntensity = syncSharedVfxIntensityUniform();
  const group = new THREE.Group();
  group.name = 'vfx-sword';
  let groundHeightFn: ((x: number, z: number) => number) | null = null;
  const crescent = createCrescentGeometry();

  const arcs: ArcSlot[] = [];
  for (let i = 0; i < ARC_POOL; i += 1) {
    const mat = createArcMaterial();
    const mesh = new THREE.Mesh(crescent, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 20;
    group.add(mesh);
    arcs.push({ mesh, mat, active: false, age: 0, life: ARC_LIFE_SECONDS, driftX: 0, driftZ: 0, baseScale: 1 });
  }
  const grounds: ArcSlot[] = [];
  for (let i = 0; i < GROUND_POOL; i += 1) {
    const mat = createArcMaterial();
    const mesh = new THREE.Mesh(crescent, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 8;
    group.add(mesh);
    grounds.push({ mesh, mat, active: false, age: 0, life: GROUND_LIFE_SECONDS, driftX: 0, driftZ: 0, baseScale: 1 });
  }
  let arcCursor = 0;
  let groundCursor = 0;
  const allocSlot = (pool: ArcSlot[], cursor: number): number => {
    for (let i = 0; i < pool.length; i += 1) if (!pool[i]!.active) return i;
    return cursor % pool.length;
  };

  // Blade glow: slim open cylinder from y=0 (blade base) to y=1 (tip), scaled to the blade length each frame.
  const glowGeo = new THREE.CylinderGeometry(0.075, 0.05, 1, 6, 1, true);
  glowGeo.translate(0, 0.5, 0);
  const glows: GlowSlot[] = [];
  for (let i = 0; i < ownerCount; i += 1) {
    const mat = createGlowMaterial();
    const mesh = new THREE.Mesh(glowGeo, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 21;
    group.add(mesh);
    glows.push({ mesh, mat, level: 0, target: 0, goldTarget: 0 });
  }
  let glowTime = 0;

  // Sparks: one Points draw, pooled particles.
  const sparkPos = new Float32Array(SPARK_POOL * 3);
  const sparkCol = new Float32Array(SPARK_POOL * 3);
  const sparkVel = new Float32Array(SPARK_POOL * 3);
  const sparkAge = new Float32Array(SPARK_POOL).fill(-1);
  const sparkLife = new Float32Array(SPARK_POOL);
  const sparkBase = new Float32Array(SPARK_POOL * 3);
  const sparkCol0 = new Float32Array(SPARK_POOL * 3);
  for (let i = 0; i < SPARK_POOL; i += 1) sparkPos[i * 3 + 1] = -50;
  const sparkGeo = new THREE.BufferGeometry();
  const sparkPosAttr = new THREE.BufferAttribute(sparkPos, 3);
  const sparkColAttr = new THREE.BufferAttribute(sparkCol, 3);
  sparkGeo.setAttribute('position', sparkPosAttr);
  sparkGeo.setAttribute('color', sparkColAttr);
  const sparkMat = new THREE.PointsMaterial({
    size: 0.11,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    opacity: initialIntensity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const unsubIntensity = onVfxIntensityChange((next) => {
    sparkMat.opacity = next;
  });
  const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
  sparkPoints.frustumCulled = false;
  sparkPoints.renderOrder = 22;
  sparkPoints.visible = false;
  group.add(sparkPoints);
  // Glints: pooled additive billboard quads with a 4-point star flare.
  const GLINT_POOL = 8;
  const GLINT_LIFE = 0.24;
  const glintGeo = new THREE.PlaneGeometry(1, 1);
  const glints: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; age: number; size: number; active: boolean }[] = [];
  for (let i = 0; i < GLINT_POOL; i += 1) {
    const mat = new OutputShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uAge: { value: 0 }, uGold: { value: 0 }, uVfxIntensity: SHARED_VFX_INTENSITY_UNIFORM },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv - 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform float uAge; uniform float uGold; uniform float uVfxIntensity; varying vec2 vUv;
void main(){
  vec2 p = vUv * 2.0;
  float r = length(p);
  float star = exp(-abs(p.x) * 14.0) * exp(-abs(p.y) * 2.4) + exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.4);
  float core = exp(-r * 5.0);
  float a = (star * 0.9 + core * 1.2) * (1.0 - uAge) * (1.0 - uAge);
  if (a < 0.004) discard;
  vec3 c = mix(vec3(1.2, 2.2, 3.0), vec3(3.0, 1.6, 0.5), uGold);
  gl_FragColor = vec4(c * uVfxIntensity, a);
}`,
    });
    const mesh = new THREE.Mesh(glintGeo, mat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 30;
    group.add(mesh);
    glints.push({ mesh, mat, age: 0, size: 1, active: false });
  }
  let glintCursor = 0;
  let sparkCursor = 0;
  let sparkSeed = 12345;
  const rnd = (): number => {
    sparkSeed = (sparkSeed * 1664525 + 1013904223) >>> 0;
    return sparkSeed / 4294967296;
  };

  // Screen flash.
  const flashMat = createScreenFlashMaterial();
  const flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), flashMat);
  flashMesh.name = 'vfx-sword-screen-flash';
  flashMesh.frustumCulled = false;
  flashMesh.renderOrder = 998;
  flashMesh.visible = false;
  group.add(flashMesh);
  let flashAge = FLASH_SECONDS;
  let flashPeak = 0;

  const placeArc = (
    slot: ArcSlot,
    ground: boolean,
    vertical: boolean,
    x: number,
    y: number,
    z: number,
    swing: number,
    sc: number
  ): void => {
    _fwd.set(_fwdX, 0, _fwdZ);
    _right.set(-_fwdZ, 0, _fwdX);
    if (ground) {
      // Flat crescent lying on the floor, chord along the attack direction, bulging to the side.
      _c.copy(_fwd);
      _b.copy(_right).negate();
      _z.copy(_up);
    } else if (vertical) {
      // Vertical overhead cleave plane slicing downward along the attack direction.
      _c.copy(_up).negate();
      _b.copy(_fwd);
      _z.crossVectors(_c, _b);
    } else {
      const cs = Math.cos(swing);
      const sn = Math.sin(swing);
      _c.copy(_right).multiplyScalar(cs).addScaledVector(_up, sn);
      _b.copy(_right).multiplyScalar(-sn).addScaledVector(_up, cs);
      _z.crossVectors(_c, _b);
    }
    _m.makeBasis(_c, _b, _z);
    slot.mesh.quaternion.setFromRotationMatrix(_m);
    slot.mesh.position.set(x, y, z);
    slot.baseScale = sc;
    slot.mesh.scale.set(sc, ground ? sc * 0.35 : sc, sc);
  };
  let _fwdX = 0;
  let _fwdZ = 1;

  return {
    group,
    setGroundHeightFn(fn): void {
      groundHeightFn = fn;
    },
    setGlow(idx, level, base, tip, gold): void {
      const g = glows[idx];
      if (!g) return;
      g.target = Math.max(g.target, level);
      g.goldTarget = gold ? 1 : 0;
      _axis.subVectors(tip, base);
      const len = _axis.length();
      if (len < 1e-4) return;
      _axis.multiplyScalar(1 / len);
      g.mesh.position.copy(base);
      _q.setFromUnitVectors(_up, _axis);
      g.mesh.quaternion.copy(_q);
      g.mesh.scale.set(1, len, 1);
    },
    slash(x, y, z, fx, fz, swingRad, scale, gold, bright, ground, vertical = false): void {
      const l = Math.hypot(fx, fz) || 1;
      _fwdX = fx / l;
      _fwdZ = fz / l;
      const i = allocSlot(arcs, arcCursor);
      arcCursor = i + 1;
      const s = arcs[i]!;
      placeArc(s, false, vertical, x, y, z, swingRad, scale);
      s.active = true;
      s.age = 0;
      s.life = ground ? ARC_LIFE_SECONDS * 1.35 : ARC_LIFE_SECONDS;
      s.driftX = _fwdX * 0.7;
      s.driftZ = _fwdZ * 0.7;
      s.mat.uniforms.uGold!.value = gold ? 1 : 0;
      s.mat.uniforms.uBright!.value = bright;
      s.mat.uniforms.uLife!.value = s.life;
      s.mat.uniforms.uAge!.value = 0;
      s.mesh.visible = true;
      if (ground) {
        const gi = allocSlot(grounds, groundCursor);
        groundCursor = gi + 1;
        const gs = grounds[gi]!;
        const gx = x + _fwdX * 0.9;
        const gz = z + _fwdZ * 0.9;
        const gy = (groundHeightFn ? groundHeightFn(gx, gz) : 0) + 0.04;
        placeArc(gs, true, false, gx, gy, gz, 0, scale * 1.15);
        gs.active = true;
        gs.age = 0;
        gs.driftX = 0;
        gs.driftZ = 0;
        gs.mat.uniforms.uGold!.value = gold ? 1 : 0;
        gs.mat.uniforms.uBright!.value = bright * 0.8;
        gs.mat.uniforms.uSweep!.value = 0.14;
        gs.mat.uniforms.uLife!.value = GROUND_LIFE_SECONDS;
        gs.mat.uniforms.uAge!.value = 0;
        gs.mesh.visible = true;
      }
    },
    sparks(at, count, gold): void {
      for (let n = 0; n < count; n += 1) {
        const i = sparkCursor % SPARK_POOL;
        sparkCursor += 1;
        sparkAge[i] = 0;
        sparkLife[i] = 0.35 + rnd() * 0.3;
        const a = rnd() * Math.PI * 2;
        const e = (rnd() - 0.3) * 1.4;
        const sp = 2.0 + rnd() * 3.2;
        sparkBase[i * 3] = at.x;
        sparkBase[i * 3 + 1] = at.y;
        sparkBase[i * 3 + 2] = at.z;
        sparkVel[i * 3] = Math.cos(a) * Math.cos(e) * sp;
        sparkVel[i * 3 + 1] = Math.sin(e) * sp + 1.0;
        sparkVel[i * 3 + 2] = Math.sin(a) * Math.cos(e) * sp;
        _col.setHex(gold ? (rnd() < 0.5 ? 0xffb347 : 0xff5a2a) : rnd() < 0.5 ? 0x7df3ff : 0xffffff);
        sparkCol0[i * 3] = _col.r * 2;
        sparkCol0[i * 3 + 1] = _col.g * 2;
        sparkCol0[i * 3 + 2] = _col.b * 2;
      }
    },
    glint(at, size, gold): void {
      const g = glints.find((x) => !x.active) ?? glints[glintCursor++ % GLINT_POOL]!;
      g.active = true;
      g.age = 0;
      g.size = size;
      g.mesh.position.copy(at);
      g.mat.uniforms.uGold!.value = gold ? 1 : 0;
      g.mesh.visible = true;
    },
    flash(intensity, gold): void {
      flashAge = 0;
      flashPeak = intensity;
      (flashMat.uniforms.uColor!.value as THREE.Color).setHex(gold ? 0xffc27a : 0xcceeff);
    },
    update(dt, camera): void {
      glowTime += dt;
      for (const g of glints) {
        if (!g.active) continue;
        g.age += dt;
        if (g.age >= GLINT_LIFE) {
          g.active = false;
          g.mesh.visible = false;
          continue;
        }
        const p = g.age / GLINT_LIFE;
        g.mat.uniforms.uAge!.value = p;
        g.mesh.scale.setScalar(g.size * (0.6 + 0.7 * p));
        if (camera) g.mesh.quaternion.copy(camera.quaternion);
      }
      for (const g of glows) {
        if (g.target > g.level) g.level = g.target;
        else g.level = Math.max(g.target, g.level - dt * 7);
        g.target = 0;
        const u = g.mat.uniforms;
        u.uLevel!.value = g.level * 1.15;
        u.uTime!.value = glowTime;
        u.uGold!.value += (g.goldTarget - (u.uGold!.value as number)) * Math.min(1, dt * 10);
        g.mesh.visible = g.level > 0.01;
      }
      for (const pool of [arcs, grounds]) {
        for (const s of pool) {
          if (!s.active) continue;
          s.age += dt;
          if (s.age >= s.life) {
            s.active = false;
            s.mesh.visible = false;
            continue;
          }
          s.mat.uniforms.uAge!.value = s.age;
          if (pool === arcs) {
            s.mesh.position.x += s.driftX * dt;
            s.mesh.position.z += s.driftZ * dt;
            const k = 1 + 0.16 * Math.min(1, s.age / s.life);
            s.mesh.scale.setScalar(s.baseScale * k);
          }
        }
      }
      let any = false;
      for (let i = 0; i < SPARK_POOL; i += 1) {
        const age = sparkAge[i]!;
        if (age < 0) continue;
        const t = age + dt;
        if (t >= sparkLife[i]!) {
          sparkAge[i] = -1;
          sparkPos[i * 3 + 1] = -50;
          continue;
        }
        sparkAge[i] = t;
        any = true;
        sparkPos[i * 3] = sparkBase[i * 3]! + sparkVel[i * 3]! * t;
        sparkPos[i * 3 + 1] = sparkBase[i * 3 + 1]! + sparkVel[i * 3 + 1]! * t - 5 * t * t;
        sparkPos[i * 3 + 2] = sparkBase[i * 3 + 2]! + sparkVel[i * 3 + 2]! * t;
      }
      sparkPosAttr.needsUpdate = true;
      // Fade colours (additive) by remaining life.
      for (let i = 0; i < SPARK_POOL; i += 1) {
        const age = sparkAge[i]!;
        if (age < 0) continue;
        const f = 1 - age / sparkLife[i]!;
        sparkCol[i * 3] = sparkCol0[i * 3]! * f;
        sparkCol[i * 3 + 1] = sparkCol0[i * 3 + 1]! * f;
        sparkCol[i * 3 + 2] = sparkCol0[i * 3 + 2]! * f;
      }
      sparkColAttr.needsUpdate = true;
      sparkPoints.visible = any;

      if (flashAge < FLASH_SECONDS) {
        flashAge += dt;
        const p = Math.min(1, flashAge / FLASH_SECONDS);
        flashMat.uniforms.uAlpha!.value = flashPeak * (1 - p) * (1 - p);
        flashMesh.visible = true;
      } else if (flashMesh.visible) {
        flashMat.uniforms.uAlpha!.value = 0;
        flashMesh.visible = false;
      }
    },
    clear(): void {
      for (const pool of [arcs, grounds]) {
        for (const s of pool) {
          s.active = false;
          s.mesh.visible = false;
        }
      }
      for (const g of glows) {
        g.level = 0;
        g.target = 0;
        g.mesh.visible = false;
      }
      sparkAge.fill(-1);
      for (let i = 0; i < SPARK_POOL; i += 1) sparkPos[i * 3 + 1] = -50;
      sparkPosAttr.needsUpdate = true;
      sparkPoints.visible = false;
      for (const g of glints) {
        g.active = false;
        g.mesh.visible = false;
      }
      flashAge = FLASH_SECONDS;
      flashMat.uniforms.uAlpha!.value = 0;
      flashMesh.visible = false;
    },
    dispose(): void {
      unsubIntensity();
      crescent.dispose();
      glowGeo.dispose();
      glintGeo.dispose();
      for (const g of glints) g.mat.dispose();
      sparkGeo.dispose();
      sparkMat.dispose();
      flashMat.dispose();
      flashMesh.geometry.dispose();
      for (const s of arcs) s.mat.dispose();
      for (const s of grounds) s.mat.dispose();
      for (const g of glows) g.mat.dispose();
    },
  };
}
