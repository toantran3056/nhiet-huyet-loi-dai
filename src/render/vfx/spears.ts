import * as THREE from 'three';
import { getVfxIntensity, onVfxIntensityChange } from '../../game/fxSettings';

/**
 * Proc spear VFX (Thương Khách: Nhất Điểm Ngũ Thành / Ngũ Tinh Thương).
 * The 4 back spears detach, streak into the sky with glowing trails, turn tip-down, then dive along a
 * curved path so that they land exactly at the damage moment (`landSeconds` after launch). Impact = flash +
 * shockwave ring + sparks; the spear stays stuck in the ground briefly, then fades. All meshes are pooled.
 */

const SLOT_COUNT = 12;
const IMPACT_COUNT = 10;
const SPARKS_PER_IMPACT = 10;
const TRAIL_POINTS = 16;
const STUCK_SECONDS = 0.55;
const FADE_SECONDS = 0.3;
export const SPEAR_MODEL_SCALE = 0.85; // 1/2 of original 1.7
export const SPEAR_APEX_HEIGHT_MULT = 1.5; // 13b: half of 13a's 3x apex
const SPEAR_SCALE = SPEAR_MODEL_SCALE;
const GRAVITY = 9;

type SpearState = 'idle' | 'flight' | 'stuck' | 'fade';

export interface SpearTarget {
  readonly x: number;
  readonly z: number;
}

interface SpearSlot {
  readonly obj: THREE.Group;
  readonly shaftMat: THREE.MeshStandardMaterial;
  readonly goldMat: THREE.MeshStandardMaterial;
  readonly glowMat: THREE.MeshBasicMaterial;
  readonly trailMat: THREE.MeshBasicMaterial;
  readonly trail: THREE.Mesh;
  readonly trailPos: Float32Array;
  readonly hist: Float32Array;
  readonly trailPosAttr: THREE.BufferAttribute;
  readonly trailColAttr: THREE.BufferAttribute;
  readonly color: THREE.Color;
  state: SpearState;
  age: number;
  delay: number;
  tRise: number;
  tTurn: number;
  tDive: number;
  hasTarget: boolean;
  big: boolean;
  owner: number;
  accent: number;
  readonly from: THREE.Vector3;
  readonly apex: THREE.Vector3;
  readonly ctrl: THREE.Vector3;
  readonly to: THREE.Vector3;
  readonly qEnd: THREE.Quaternion;
  readonly qDive: THREE.Quaternion;
  alpha: number;
}

interface Impact {
  readonly flash: THREE.Mesh;
  readonly ring: THREE.Mesh;
  readonly pillar: THREE.Mesh;
  readonly flashMat: THREE.MeshBasicMaterial;
  readonly ringMat: THREE.MeshBasicMaterial;
  readonly pillarMat: THREE.MeshBasicMaterial;
  readonly sparks: THREE.Mesh[];
  readonly sparkMat: THREE.MeshBasicMaterial;
  readonly vel: Float32Array;
  baseFlashOp: number;
  baseRingOp: number;
  basePillarOp: number;
  baseSparkOp: number;
  active: boolean;
  age: number;
  scale: number;
}

export interface SpearVfx {
  readonly group: THREE.Group;
  setGroundHeightFn?(fn: ((x: number, z: number) => number) | null): void;
  /**
   * Launch the caster's spears. They land `landSeconds` from now. Spear k dives onto targets[k] (or onto
   * targets[0] when `converge`); spears without a target fly up and fade.
   */
  launch(
    owner: number,
    x: number,
    z: number,
    facingRad: number,
    count: number,
    colorHex: number,
    accentHex: number,
    landSeconds: number,
    targets: readonly SpearTarget[],
    converge: boolean
  ): void;
  update(dt: number): void;
  activeCount(): number;
  clear(): void;
  dispose(): void;
}

const SPARK_DIRS = (() => {
  const a = new Float32Array(SPARKS_PER_IMPACT * 3);
  for (let i = 0; i < SPARKS_PER_IMPACT; i += 1) {
    const ang = (i / SPARKS_PER_IMPACT) * Math.PI * 2 + (i % 2) * 0.3;
    const sp = 2.2 + (i % 3) * 1.1;
    a[i * 3] = Math.cos(ang) * sp;
    a[i * 3 + 1] = 2.5 + (i % 4) * 0.9;
    a[i * 3 + 2] = Math.sin(ang) * sp;
  }
  return a;
})();

export function createSpearVfx(): SpearVfx {
  let intensity = getVfxIntensity();
  const group = new THREE.Group();
  group.name = 'vfx-spears';
  let groundHeightFn: ((x: number, z: number) => number) | null = null;
  const groundY = (x: number, z: number): number => (groundHeightFn ? groundHeightFn(x, z) : 0);
  const geos: THREE.BufferGeometry[] = [];
  const keep = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };

  // --- Spear model: tip at origin, body extends along -Y (like the back spears: red lacquer shaft, gold leaf blade).
  const bladeProfile = [
    [0.0, 0.0],
    [0.014, -0.05],
    [0.05, -0.15],
    [0.07, -0.26],
    [0.052, -0.37],
    [0.022, -0.44],
    [0.03, -0.47],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const bladeGeo = keep(new THREE.LatheGeometry(bladeProfile, 14));
  const shaftGeo = keep(new THREE.CylinderGeometry(0.03, 0.03, 1.1, 8));
  const collarGeo = keep(new THREE.CylinderGeometry(0.048, 0.04, 0.07, 8));
  const bandGeo = keep(new THREE.CylinderGeometry(0.04, 0.04, 0.05, 8));
  const capGeo = keep(new THREE.SphereGeometry(0.045, 8, 6));
  const tasselGeo = keep(new THREE.ConeGeometry(0.05, 0.34, 6));
  const glowGeo = keep(new THREE.CylinderGeometry(0.1, 0.1, 1.9, 8, 1, true));
  glowGeo.translate(0, -0.85, 0);

  // --- Trail ribbon indices (two crossed ribbons).
  const trailIdx: number[] = [];
  for (let r = 0; r < 2; r += 1) {
    for (let i = 0; i < TRAIL_POINTS - 1; i += 1) {
      const a = (r * TRAIL_POINTS + i) * 2;
      const b = a + 2;
      trailIdx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }

  const slots: SpearSlot[] = [];
  const tipMat = (): THREE.MeshBasicMaterial =>
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      toneMapped: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, forceSinglePass: true,
    });

  for (let i = 0; i < SLOT_COUNT; i += 1) {
    const shaftMat = new THREE.MeshStandardMaterial({
      color: 0x9a1d1d,
      roughness: 0.35,
      metalness: 0.2,
      emissive: 0x4a0808,
      transparent: true,
      opacity: intensity,
      depthWrite: false,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xf2c14e,
      roughness: 0.25,
      metalness: 0.85,
      emissive: 0x7a5410,
      transparent: true,
      opacity: intensity,
      depthWrite: false,
    });
    const glowMat = tipMat();
    glowMat.opacity = 0.12 * intensity;
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: intensity,
      toneMapped: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, forceSinglePass: true,
    });

    const obj = new THREE.Group();
    const model = new THREE.Group();
    model.scale.setScalar(SPEAR_SCALE);
    const blade = new THREE.Mesh(bladeGeo, goldMat);
    blade.scale.z = 0.32;
    const collar = new THREE.Mesh(collarGeo, goldMat);
    collar.position.y = -0.5;
    const shaft = new THREE.Mesh(shaftGeo, shaftMat);
    shaft.position.y = -0.5 - 0.035 - 0.55;
    const band1 = new THREE.Mesh(bandGeo, goldMat);
    band1.position.y = -0.95;
    const band2 = new THREE.Mesh(bandGeo, goldMat);
    band2.position.y = -1.3;
    const cap = new THREE.Mesh(capGeo, goldMat);
    cap.position.y = -1.67;
    const tassel = new THREE.Mesh(tasselGeo, glowMat);
    tassel.rotation.x = Math.PI;
    tassel.position.y = -1.85;
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.scale.set(1.1, 1, 1.1);
    model.add(blade, collar, shaft, band1, band2, cap, tassel, glow);
    obj.add(model);
    obj.visible = false;

    const trailGeo = new THREE.BufferGeometry();
    const trailPos = new Float32Array(TRAIL_POINTS * 4 * 3);
    const trailCol = new Float32Array(TRAIL_POINTS * 4 * 3);
    const trailPosAttr = new THREE.BufferAttribute(trailPos, 3);
    const trailColAttr = new THREE.BufferAttribute(trailCol, 3);
    trailPosAttr.setUsage(THREE.DynamicDrawUsage);
    trailColAttr.setUsage(THREE.DynamicDrawUsage);
    trailGeo.setAttribute('position', trailPosAttr);
    trailGeo.setAttribute('color', trailColAttr);
    trailGeo.setIndex(trailIdx);
    geos.push(trailGeo);
    const trail = new THREE.Mesh(trailGeo, trailMat);
    trail.frustumCulled = false;
    trail.visible = false;
    trail.renderOrder = 6;

    group.add(obj, trail);
    slots.push({
      obj,
      shaftMat,
      goldMat,
      glowMat,
      trailMat,
      trail,
      trailPos,
      hist: new Float32Array(TRAIL_POINTS * 3),
      trailPosAttr,
      trailColAttr,
      color: new THREE.Color(),
      state: 'idle',
      age: 0,
      delay: 0,
      tRise: 0.2,
      tTurn: 0.1,
      tDive: 0.3,
      hasTarget: false,
      big: false,
      owner: -1,
      accent: 0xffffff,
      from: new THREE.Vector3(),
      apex: new THREE.Vector3(),
      ctrl: new THREE.Vector3(),
      to: new THREE.Vector3(),
      qEnd: new THREE.Quaternion(),
      qDive: new THREE.Quaternion(),
      alpha: 1,
    });
  }

  // --- Impact pool.
  const flashGeo = keep(new THREE.SphereGeometry(0.5, 12, 8));
  const ringGeo = keep(new THREE.RingGeometry(0.82, 1, 40));
  ringGeo.rotateX(-Math.PI / 2);
  const pillarGeo = keep(new THREE.CylinderGeometry(0.35, 0.5, 1, 12, 1, true));
  pillarGeo.translate(0, 0.5, 0);
  const sparkGeo = keep(new THREE.BoxGeometry(0.035, 0.035, 0.28));
  const impacts: Impact[] = [];
  for (let i = 0; i < IMPACT_COUNT; i += 1) {
    const flashMat = tipMat();
    const ringMat = tipMat();
    const pillarMat = tipMat();
    const sparkMat = tipMat();
    const flash = new THREE.Mesh(flashGeo, flashMat);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    const pillar = new THREE.Mesh(pillarGeo, pillarMat);
    flash.visible = ring.visible = pillar.visible = false;
    group.add(flash, ring, pillar);
    const sparks: THREE.Mesh[] = [];
    for (let k = 0; k < SPARKS_PER_IMPACT; k += 1) {
      const m = new THREE.Mesh(sparkGeo, sparkMat);
      m.visible = false;
      group.add(m);
      sparks.push(m);
    }
    impacts.push({
      flash,
      ring,
      pillar,
      flashMat,
      ringMat,
      pillarMat,
      sparks,
      sparkMat,
      vel: new Float32Array(SPARKS_PER_IMPACT * 3),
      baseFlashOp: 0,
      baseRingOp: 0,
      basePillarOp: 0,
      baseSparkOp: 0,
      active: false,
      age: 0,
      scale: 1,
    });
  }

  const up = new THREE.Vector3(0, 1, 0);
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const v3 = new THREE.Vector3();
  const v4 = new THREE.Vector3();
  const col = new THREE.Color();

  function bezier(out: THREE.Vector3, a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, u: number): THREE.Vector3 {
    const iu = 1 - u;
    return out.set(
      iu * iu * a.x + 2 * iu * u * c.x + u * u * b.x,
      iu * iu * a.y + 2 * iu * u * c.y + u * u * b.y,
      iu * iu * a.z + 2 * iu * u * c.z + u * u * b.z
    );
  }

  function spawnImpact(x: number, z: number, scale: number, slot: SpearSlot): void {
    let im: Impact | undefined;
    for (const c of impacts) {
      if (!c.active) {
        im = c;
        break;
      }
    }
    if (!im) im = impacts[0]!;
    im.active = true;
    im.age = 0;
    im.scale = scale;
    im.baseFlashOp = 1;
    im.baseRingOp = 0.95;
    im.basePillarOp = 0.55;
    im.baseSparkOp = 1;
    im.flashMat.opacity = im.baseFlashOp * intensity;
    im.ringMat.opacity = im.baseRingOp * intensity;
    im.pillarMat.opacity = im.basePillarOp * intensity;
    im.sparkMat.opacity = im.baseSparkOp * intensity;
    col.copy(slot.color);
    im.ringMat.color.copy(col);
    im.pillarMat.color.copy(col);
    im.flashMat.color.setHex(slot.accent);
    im.sparkMat.color.setHex(slot.accent);
    const gy = groundY(x, z);
    im.flash.position.set(x, gy + 0.35, z);
    im.ring.position.set(x, gy + 0.05, z);
    im.pillar.position.set(x, gy, z);
    im.flash.visible = im.ring.visible = im.pillar.visible = true;
    for (let k = 0; k < SPARKS_PER_IMPACT; k += 1) {
      const m = im.sparks[k]!;
      m.position.set(x, gy + 0.12, z);
      m.visible = true;
      im.vel[k * 3] = SPARK_DIRS[k * 3]! * scale;
      im.vel[k * 3 + 1] = SPARK_DIRS[k * 3 + 1]! * (0.8 + scale * 0.3);
      im.vel[k * 3 + 2] = SPARK_DIRS[k * 3 + 2]! * scale;
    }
  }

  function updateImpact(im: Impact, dt: number): void {
    im.age += dt;
    const a = im.age;
    const s = im.scale;
    const dur = 0.7;
    if (a >= dur) {
      im.active = false;
      im.flash.visible = im.ring.visible = im.pillar.visible = false;
      for (const m of im.sparks) m.visible = false;
      return;
    }
    const f = Math.max(0, 1 - a / 0.18);
    im.baseFlashOp = f;
    im.flashMat.opacity = f * intensity;
    im.flash.scale.setScalar((0.5 + (1 - f) * 1.2) * s * 1.3);
    const ru = Math.min(1, a / 0.45);
    im.ring.scale.setScalar((0.3 + ru * 2.6) * s);
    im.baseRingOp = (1 - ru) * 0.95;
    im.ringMat.opacity = im.baseRingOp * intensity;
    const pu = Math.min(1, a / 0.3);
    im.pillar.scale.set(s * (1 - pu * 0.5), 3.2 * s * (0.4 + pu * 0.6), s * (1 - pu * 0.5));
    im.basePillarOp = (1 - pu) * 0.55;
    im.pillarMat.opacity = im.basePillarOp * intensity;
    im.baseSparkOp = Math.max(0, 1 - a / dur);
    im.sparkMat.opacity = im.baseSparkOp * intensity;
    for (let k = 0; k < SPARKS_PER_IMPACT; k += 1) {
      const m = im.sparks[k]!;
      const vy = im.vel[k * 3 + 1]! - GRAVITY * dt;
      im.vel[k * 3 + 1] = vy;
      m.position.x += im.vel[k * 3]! * dt;
      m.position.y = Math.max(groundY(m.position.x, m.position.z) + 0.02, m.position.y + vy * dt);
      m.position.z += im.vel[k * 3 + 2]! * dt;
      v1.set(im.vel[k * 3]!, vy, im.vel[k * 3 + 2]!);
      if (v1.lengthSq() > 1e-6) m.quaternion.setFromUnitVectors(v2.set(0, 0, 1), v1.normalize());
    }
  }

  function pushTrail(s: SpearSlot, p: THREE.Vector3): void {
    const h = s.hist;
    h.copyWithin(3, 0, (TRAIL_POINTS - 1) * 3);
    h[0] = p.x;
    h[1] = p.y;
    h[2] = p.z;
  }

  function writeTrail(s: SpearSlot, width: number, intensity: number): void {
    const h = s.hist;
    const pos = s.trailPos;
    const colArr = s.trailColAttr.array as Float32Array;
    for (let i = 0; i < TRAIL_POINTS; i += 1) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(TRAIL_POINTS - 1, i + 1);
      v1.set(h[i0 * 3]! - h[i1 * 3]!, h[i0 * 3 + 1]! - h[i1 * 3 + 1]!, h[i0 * 3 + 2]! - h[i1 * 3 + 2]!);
      if (v1.lengthSq() < 1e-8) v1.set(0, 1, 0);
      v1.normalize();
      v2.crossVectors(v1, Math.abs(v1.y) > 0.95 ? v4.set(1, 0, 0) : up).normalize();
      v3.crossVectors(v1, v2).normalize();
      const fade = 1 - i / (TRAIL_POINTS - 1);
      const w = width * (0.15 + 0.85 * fade);
      const c = intensity * fade * fade;
      for (let r = 0; r < 2; r += 1) {
        const ax = r === 0 ? v2 : v3;
        for (let side = 0; side < 2; side += 1) {
          const sg = side === 0 ? 1 : -1;
          const vi = ((r * TRAIL_POINTS + i) * 2 + side) * 3;
          pos[vi] = h[i * 3]! + ax.x * w * sg;
          pos[vi + 1] = h[i * 3 + 1]! + ax.y * w * sg;
          pos[vi + 2] = h[i * 3 + 2]! + ax.z * w * sg;
          colArr[vi] = s.color.r * c;
          colArr[vi + 1] = s.color.g * c;
          colArr[vi + 2] = s.color.b * c;
        }
      }
    }
    s.trailPosAttr.needsUpdate = true;
    s.trailColAttr.needsUpdate = true;
  }

  function setAlpha(s: SpearSlot, a: number): void {
    s.alpha = a;
    s.shaftMat.opacity = a * intensity;
    s.goldMat.opacity = a * intensity;
    s.glowMat.opacity = 0.12 * a * intensity;
    s.trailMat.opacity = intensity;
  }

  const unsubIntensity = onVfxIntensityChange((next) => {
    intensity = next;
    for (const s of slots) setAlpha(s, s.alpha);
    for (const im of impacts) {
      if (!im.active) continue;
      im.flashMat.opacity = im.baseFlashOp * intensity;
      im.ringMat.opacity = im.baseRingOp * intensity;
      im.pillarMat.opacity = im.basePillarOp * intensity;
      im.sparkMat.opacity = im.baseSparkOp * intensity;
    }
  });

  function release(s: SpearSlot): void {
    s.state = 'idle';
    s.obj.visible = false;
    s.trail.visible = false;
    s.owner = -1;
  }

  return {
    group,
    setGroundHeightFn(fn): void {
      groundHeightFn = fn;
    },
    launch(owner, x, z, facingRad, count, colorHex, accentHex, landSeconds, targets, converge): void {
      const fx = Math.sin(facingRad);
      const fz = Math.cos(facingRad);
      const sx = fz;
      const sz = -fx;
      const land = Math.max(0.1, landSeconds);
      let placed = 0;
      for (const s of slots) {
        if (placed >= count) break;
        if (s.state !== 'idle') continue;
        const k = placed;
        const t = count > 1 ? k / (count - 1) - 0.5 : 0; // -0.5..0.5
        s.owner = owner;
        s.state = 'flight';
        s.age = 0;
        s.color.setHex(colorHex);
        s.accent = accentHex;
        s.glowMat.color.copy(s.color);
        setAlpha(s, 1);
        s.delay = k * 0.025;
        const remain = land - s.delay;
        s.tRise = remain * 0.34;
        s.tTurn = remain * 0.2;
        s.tDive = remain * 0.46;
        const gy = groundY(x, z);
        s.from.set(x - fx * 0.42 + sx * t * 0.7, gy + 2.1, z - fz * 0.42 + sz * t * 0.7);
        const hgt = gy + (3.8 - Math.abs(t) * 0.8 + (k % 2) * 0.3) * SPEAR_APEX_HEIGHT_MULT;
        s.apex.set(x - fx * 0.2 + sx * t * 3.2, hgt, z - fz * 0.2 + sz * t * 3.2);
        const target = converge ? targets[0] : targets[k];
        s.hasTarget = target !== undefined;
        s.big = converge && k === 0;
        if (target) {
          // Converging spears land in a tight cluster; others land on the target's feet.
          const ang = converge ? (k / count) * Math.PI * 2 : 0;
          const rad = converge ? 0.28 : 0;
          const tx = target.x + Math.cos(ang) * rad;
          const tz = target.z + Math.sin(ang) * rad;
          const tGy = groundY(tx, tz);
          s.to.set(tx, tGy - 0.04, tz);
          s.ctrl.set(
            s.apex.x + (s.to.x - s.apex.x) * 0.15 + sx * t * 0.8,
            tGy + (s.apex.y - tGy) * 0.62,
            s.apex.z + (s.to.z - s.apex.z) * 0.15 + sz * t * 0.8
          );
          // Tangent at the start of the dive (apex -> ctrl).
          v1.subVectors(s.ctrl, s.apex).normalize();
          s.qDive.setFromUnitVectors(up, v1);
          v1.subVectors(s.to, s.ctrl).normalize();
          s.qEnd.setFromUnitVectors(up, v1);
        } else {
          s.to.copy(s.apex);
        }
        s.obj.position.copy(s.from);
        s.obj.quaternion.identity();
        s.obj.visible = true;
        s.trail.visible = true;
        for (let i = 0; i < TRAIL_POINTS; i += 1) {
          s.hist[i * 3] = s.from.x;
          s.hist[i * 3 + 1] = s.from.y;
          s.hist[i * 3 + 2] = s.from.z;
        }
        placed += 1;
      }
    },
    update(dt): void {
      for (const im of impacts) if (im.active) updateImpact(im, dt);
      for (const s of slots) {
        if (s.state === 'idle') continue;
        s.age += dt;
        if (s.state === 'flight') {
          const a = s.age - s.delay;
          if (a <= 0) {
            // Still on the caster's back.
            s.obj.position.copy(s.from);
            s.obj.quaternion.identity();
            continue;
          }
          if (a < s.tRise) {
            const u = a / s.tRise;
            const e = 1 - (1 - u) * (1 - u) * (1 - u);
            s.obj.position.lerpVectors(s.from, s.apex, e);
            s.obj.quaternion.identity();
          } else if (a < s.tRise + s.tTurn) {
            const u = (a - s.tRise) / s.tTurn;
            const e = u * u * (3 - 2 * u);
            s.obj.position.copy(s.apex);
            s.obj.position.y += 0.18 * Math.sin(u * Math.PI * 0.5);
            if (s.hasTarget) {
              s.obj.quaternion.identity().slerp(s.qDive, e);
            } else {
              s.obj.quaternion.identity();
            }
          } else if (s.hasTarget) {
            const u = Math.min(1, (a - s.tRise - s.tTurn) / s.tDive);
            const e = Math.pow(u, 1.7);
            bezier(s.obj.position, s.apex, s.ctrl, s.to, e);
            const e2 = Math.min(1, e + 0.02);
            bezier(v1, s.apex, s.ctrl, s.to, e2);
            v1.sub(s.obj.position);
            if (v1.lengthSq() > 1e-8) {
              s.obj.quaternion.setFromUnitVectors(up, v1.normalize());
            }
            if (u >= 1) {
              s.obj.position.copy(s.to);
              s.obj.quaternion.copy(s.qEnd);
              s.state = 'stuck';
              s.age = 0;
              spawnImpact(s.to.x, s.to.z, s.big ? 1.9 : 1, s);
              if (s.big) spawnImpact(s.to.x, s.to.z, 1.2, s);
            }
          } else {
            // No target: keep rising a little and fade.
            s.state = 'fade';
            s.age = 0;
          }
        } else if (s.state === 'stuck') {
          if (s.age > STUCK_SECONDS) {
            s.state = 'fade';
            s.age = 0;
          }
        } else {
          const u = Math.min(1, s.age / FADE_SECONDS);
          setAlpha(s, 1 - u);
          if (!s.hasTarget) s.obj.position.y += dt * 4;
          if (u >= 1) {
            release(s);
            continue;
          }
        }
        pushTrail(s, s.obj.position);
        const live = s.state === 'flight' ? 1 : s.state === 'stuck' ? Math.max(0, 1 - s.age / 0.2) : 0;
        writeTrail(s, 0.08, live * s.alpha * 1.6);
      }
    },
    activeCount(): number {
      let n = 0;
      for (const s of slots) if (s.state !== 'idle') n += 1;
      for (const im of impacts) if (im.active) n += 1;
      return n;
    },
    clear(): void {
      for (const s of slots) release(s);
      for (const im of impacts) {
        im.active = false;
        im.flash.visible = im.ring.visible = im.pillar.visible = false;
        for (const m of im.sparks) m.visible = false;
      }
    },
    dispose(): void {
      unsubIntensity();
      for (const g of geos) g.dispose();
      for (const s of slots) {
        s.shaftMat.dispose();
        s.goldMat.dispose();
        s.glowMat.dispose();
        s.trailMat.dispose();
      }
      for (const im of impacts) {
        im.flashMat.dispose();
        im.ringMat.dispose();
        im.pillarMat.dispose();
        im.sparkMat.dispose();
      }
      group.removeFromParent();
    },
  };
}
