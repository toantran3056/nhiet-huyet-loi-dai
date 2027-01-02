import * as THREE from 'three';
import { createFireballFx } from './fireballs';
import { syncSharedVfxIntensityUniform } from './shaders';
import { HOI_XUAN_RADIUS } from '../../sim/skills';
import {
  getSecondaryFxEnabled,
  getVfxIntensity,
  onSecondaryFxChange,
  onVfxIntensityChange,
} from '../../game/fxSettings';

/**
 * Simple placeholder VFX for the 9k characters: homing arrows, beam, dash streak and persistent
 * root / poison rings. Pure THREE meshes, no shaders; positions come from callers every frame.
 */
export interface SkillFxHandle {
  readonly group: THREE.Group;
  setGroundHeightFn?(fn: ((x: number, z: number) => number) | null): void;
  /** A homing arrow leaves `from` after `delaySec` and reaches the target's chest after `flightSec`. */
  /** Cung thủ F1 projectile: now a homing fireball (`scale` > 1 for the Hỏa Tiễn proc, `alphaScale` < 1 for spread arrows). */
  spawnArrow(from: THREE.Vector3, targetId: number, delaySec: number, flightSec: number, scale?: number, alphaScale?: number): void;
  /** Called when a fireball lands (spark burst etc.). */
  setImpactHandler(fn: ((at: THREE.Vector3, scale: number) => void) | null): void;
  clearFx(): void;
  spawnBeam(from: THREE.Vector3, to: THREE.Vector3, durationSec: number, colorHex?: number): void;
  spawnAoERing(x: number, z: number, radius: number, colorHex: number, durationSec: number): void;
  spawnDashStreak(fromX: number, fromZ: number, toX: number, toZ: number): void;
  /** Persistent per-fighter status rings (call every frame). */
  setStatus(
    fighterId: number,
    x: number,
    z: number,
    root: boolean,
    poison: boolean,
    suyNhuoc?: boolean,
    hoiXuanBuff?: boolean,
    hoiXuanAura?: boolean,
    opacityScale?: number,
    /** 23a: Hồi Xuân Trận aura radius (m) of the match mode (default HOI_XUAN_RADIUS = 4m; Tam Lộ 6m). */
    auraRadius?: number,
    /** 91b: Quyền Sư F4 Cương Khí Hộ Thân thin golden ring around the hero. */
    cuongKhi?: boolean,
    /** 93a: smooth visual scale multiplier for Cương Khí giant form. */
    cuongKhiScale?: number
  ): void;
  /**
   * 108: faint violet ring under every minion, monster and boss weakened by Suy Nhược (one draw call for all of them).
   * Call `beginWeakened()` once per frame, then `addWeakened` per visible unit.
   */
  beginWeakened(): void;
  addWeakened(x: number, z: number, radius: number): void;
  /**
   * 16l Bách Phong F1/F2 (call every frame per caster; `progress` = cast tick / hit tick, 1 = embers land):
   * aura around the caster + 6 embers rising from the ground around the feet, then shooting into the target's chest.
   * Green for F1, red for F2. Inactive calls hide the effect.
   */
  setBachPhongCast(fighterId: number, active: boolean, progress: number, targetId: number, red: boolean, x: number, z: number, opacityScale?: number): void;
  /**
   * `isPointVisible` (optional, Tam Lộ fog of war): projectiles are drawn only while their current position is visible and
   * impact sparks only where the impact is visible. Omitted/null = always visible (other modes).
   */
  update(dt: number, getTargetChest: (id: number) => THREE.Vector3 | null, isPointVisible?: ((x: number, z: number) => boolean) | null): void;
  dispose(): void;
}

const BP_EMBERS = 6;
/** Fraction of the cast-to-hit time the embers spend rising before they shoot at the target. */
const BP_RISE_FRAC = 0.55;
interface BachPhongFx {
  aura: THREE.Mesh;
  embers: THREE.Mesh[];
  auraMat: THREE.MeshBasicMaterial;
  emberMat: THREE.MeshBasicMaterial;
  active: boolean;
  progress: number;
  targetId: number;
  red: boolean;
  x: number;
  z: number;
  opacityScale: number;
}

interface Arrow {
  mesh: THREE.Mesh;
  scale: number;
  from: THREE.Vector3;
  targetId: number;
  delay: number;
  flight: number;
  t: number;
}
interface Timed {
  obj: THREE.Object3D;
  mat: THREE.Material & { opacity: number };
  baseOpacity: number;
  age: number;
  life: number;
}

export function createSkillFx(): SkillFxHandle {
  let groundHeightFn: ((x: number, z: number) => number) | null = null;
  const groundY = (x: number, z: number): number => (groundHeightFn ? groundHeightFn(x, z) : 0);
  syncSharedVfxIntensityUniform();
  let intensity = getVfxIntensity();
  const group = new THREE.Group();
  group.name = 'skill-fx';
  const fireballs = createFireballFx();
  group.add(fireballs.group);
  let impactHandler: ((at: THREE.Vector3, scale: number) => void) | null = null;
  const ringGeo = new THREE.RingGeometry(0.75, 0.95, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const arrows: Arrow[] = [];
  // Secondary FX off: fireballs fall back to these plain homing arrows (one shared geometry/material, pooled meshes).
  let fancy = getSecondaryFxEnabled();
  const arrowGeo = new THREE.ConeGeometry(0.035, 0.7, 6);
  arrowGeo.rotateX(Math.PI / 2);
  const arrowMat = new THREE.MeshBasicMaterial({
    color: 0xe8d8b0,
    transparent: true,
    opacity: intensity,
    depthWrite: false,
  });
  const spreadArrowMat = new THREE.MeshBasicMaterial({
    color: 0xe8d8b0,
    transparent: true,
    opacity: 0.55 * intensity,
    depthWrite: false,
  });
  const arrowPool: THREE.Mesh[] = [];
  const _arrowTgt = new THREE.Vector3();
  const unsubFx = onSecondaryFxChange((on) => {
    fancy = on;
    if (!on) fireballs.clear();
    else {
      for (const a of arrows) { a.mesh.visible = false; arrowPool.push(a.mesh); }
      arrows.length = 0;
    }
  });
  const timed: Timed[] = [];
  interface FighterRingSet {
    root: THREE.Mesh;
    poison: THREE.Mesh;
    suyNhuoc: THREE.Mesh;
    hoiXuanBuff: THREE.Mesh;
    hoiXuanAuraRim: THREE.Mesh;
    hoiXuanAuraFill: THREE.Mesh;
    cuongKhi: THREE.Mesh;
    ownMats: THREE.MeshBasicMaterial[] | null;
    opacityScale: number;
  }
  const rings = new Map<number, FighterRingSet>();
  const WEAKENED_MAX = 64;
  let weakened: THREE.InstancedMesh | null = null;
  const _weakMat = new THREE.Matrix4();
  const auraRimGeo = new THREE.RingGeometry(HOI_XUAN_RADIUS - 0.14, HOI_XUAN_RADIUS, 64);
  auraRimGeo.rotateX(-Math.PI / 2);
  const auraFillGeo = new THREE.RingGeometry(0.35, HOI_XUAN_RADIUS - 0.14, 64);
  // Hồi Xuân buff marker on allies: thin, faint ring.
  const hoiXuanBuffGeo = new THREE.RingGeometry(0.86, 0.9, 48);
  auraFillGeo.rotateX(-Math.PI / 2);
  const cuongKhiGeo = new THREE.RingGeometry(0.92, 0.98, 48);
  cuongKhiGeo.rotateX(-Math.PI / 2);
  const rootMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.8 * intensity, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false });
  const poisonMat = new THREE.MeshBasicMaterial({ color: 0x84cc16, transparent: true, opacity: 0.7 * intensity, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false });
  const suyNhuocMat = new THREE.MeshBasicMaterial({ color: 0xa855f7, transparent: true, opacity: 0.5 * intensity, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false });
  const hoiXuanBuffMat = new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.28 * intensity, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false });
  const hoiXuanAuraRimMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.45 * intensity, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false });
  const hoiXuanAuraFillMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.1 * intensity, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false });
  const cuongKhiMat = new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.68 * intensity, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false });
  const STATUS_BASE_OPACITY = [0.8, 0.7, 0.5, 0.28, 0.45, 0.1, 0.68] as const;
  const syncRingOwnOpacities = (r: FighterRingSet): void => {
    if (!r.ownMats) return;
    for (let i = 0; i < r.ownMats.length; i += 1) {
      r.ownMats[i]!.opacity = STATUS_BASE_OPACITY[i]! * intensity * r.opacityScale;
    }
  };
  const unsubIntensity = onVfxIntensityChange((next) => {
    intensity = next;
    arrowMat.opacity = next;
    spreadArrowMat.opacity = 0.55 * next;
    rootMat.opacity = 0.8 * next;
    poisonMat.opacity = 0.7 * next;
    suyNhuocMat.opacity = 0.5 * next;
    hoiXuanBuffMat.opacity = 0.28 * next;
    hoiXuanAuraRimMat.opacity = 0.45 * next;
    hoiXuanAuraFillMat.opacity = 0.1 * next;
    cuongKhiMat.opacity = 0.68 * next;
    for (const r of rings.values()) syncRingOwnOpacities(r);
    for (const tm of timed) {
      const p = tm.life > 0 ? Math.min(1, tm.age / tm.life) : 1;
      tm.mat.opacity = tm.baseOpacity * (1 - p) * next;
    }
  });
  const _dir = new THREE.Vector3();
  let clock = 0;

  // 16l Bách Phong: one pooled aura + ember set per caster, created on first cast (shared geometry, 2 materials each).
  const bpAuraGeo = new THREE.CylinderGeometry(0.85, 0.6, 2.1, 20, 1, true);
  const bpEmberGeo = new THREE.SphereGeometry(0.09, 8, 6);
  const bpFx = new Map<number, BachPhongFx>();
  const _bpA = new THREE.Vector3();
  const _bpB = new THREE.Vector3();
  const _bpC = new THREE.Vector3();
  const BP_GREEN = 0x4ade80;
  const BP_RED = 0xef4444;
  const bpHide = (b: BachPhongFx): void => {
    b.aura.visible = false;
    for (const e of b.embers) e.visible = false;
  };
  const bpEnsure = (id: number): BachPhongFx => {
    let b = bpFx.get(id);
    if (b) return b;
    const auraMat = new THREE.MeshBasicMaterial({ color: BP_GREEN, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.AdditiveBlending });
    const emberMat = new THREE.MeshBasicMaterial({ color: BP_GREEN, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    const aura = new THREE.Mesh(bpAuraGeo, auraMat);
    aura.visible = false;
    group.add(aura);
    const embers: THREE.Mesh[] = [];
    for (let i = 0; i < BP_EMBERS; i += 1) {
      const m = new THREE.Mesh(bpEmberGeo, emberMat);
      m.visible = false;
      group.add(m);
      embers.push(m);
    }
    b = { aura, embers, auraMat, emberMat, active: false, progress: 0, targetId: -1, red: false, x: 0, z: 0, opacityScale: 1 };
    bpFx.set(id, b);
    return b;
  };

  const addTimed = (
    obj: THREE.Object3D,
    mat: Timed['mat'],
    baseOpacity: number,
    life: number,
  ): void => {
    group.add(obj);
    timed.push({ obj, mat, baseOpacity, age: 0, life });
  };

  return {
    group,
    setGroundHeightFn(fn): void {
      groundHeightFn = fn;
    },
    spawnArrow(from, targetId, delaySec, flightSec, scale = 1, alphaScale = 1): void {
      if (fancy) {
        fireballs.spawn(from, targetId, delaySec, flightSec, scale, alphaScale);
        return;
      }
      let mesh = arrowPool.pop();
      if (!mesh) {
        mesh = new THREE.Mesh(arrowGeo, arrowMat);
        group.add(mesh);
      }
      mesh.material = alphaScale < 0.99 ? spreadArrowMat : arrowMat;
      mesh.visible = false;
      arrows.push({ mesh, scale, from: from.clone(), targetId, delay: delaySec, flight: Math.max(0.03, flightSec), t: 0 });
    },
    setImpactHandler(fn): void {
      impactHandler = fn;
    },
    clearFx(): void {
      fireballs.clear();
      for (const a of arrows) { a.mesh.visible = false; arrowPool.push(a.mesh); }
      arrows.length = 0;
      for (const tm of timed) {
        group.remove(tm.obj);
        (tm.obj as THREE.Mesh).geometry?.dispose();
        tm.mat.dispose();
      }
      timed.length = 0;
      for (const b of bpFx.values()) {
        b.active = false;
        bpHide(b);
      }
      for (const r of rings.values()) {
        r.root.visible = false;
        r.poison.visible = false;
        r.suyNhuoc.visible = false;
        r.hoiXuanBuff.visible = false;
        r.hoiXuanAuraRim.visible = false;
        r.hoiXuanAuraFill.visible = false;
        r.cuongKhi.visible = false;
      }
    },
    spawnBeam(from, to, durationSec, colorHex = 0xffb35c): void {
      const len = from.distanceTo(to);
      const geo = new THREE.CylinderGeometry(0.22, 0.22, len, 10, 1, true);
      geo.rotateX(Math.PI / 2);
      const baseOpacity = 0.85;
      const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: baseOpacity * intensity, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(from).lerp(to, 0.5);
      mesh.lookAt(to);
      addTimed(mesh, mat, baseOpacity, durationSec);
    },
    spawnAoERing(x, z, radius, colorHex, durationSec): void {
      const rimGeo = new THREE.RingGeometry(Math.max(0.2, radius - 0.25), radius, 56);
      rimGeo.rotateX(-Math.PI / 2);
      const baseOpacity = 0.75;
      const rimMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: baseOpacity * intensity, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
      const mesh = new THREE.Mesh(rimGeo, rimMat);
      mesh.position.set(x, groundY(x, z) + 0.08, z);
      addTimed(mesh, rimMat, baseOpacity, durationSec);
    },
    spawnDashStreak(fromX, fromZ, toX, toZ): void {
      const a = new THREE.Vector3(fromX, groundY(fromX, fromZ) + 1.0, fromZ);
      const b = new THREE.Vector3(toX, groundY(toX, toZ) + 1.0, toZ);
      const len = Math.max(0.1, a.distanceTo(b));
      const geo = new THREE.BoxGeometry(0.5, 0.05, len);
      const baseOpacity = 0.6;
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: baseOpacity * intensity, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(a).lerp(b, 0.5);
      mesh.lookAt(b);
      addTimed(mesh, mat, baseOpacity, 0.25);
    },
    setBachPhongCast(id, active, progress, targetId, red, x, z, opacityScale = 1): void {
      let b = bpFx.get(id);
      if (!b) {
        if (!active) return;
        b = bpEnsure(id);
      }
      b.active = active;
      b.progress = progress;
      b.targetId = targetId;
      b.red = red;
      b.x = x;
      b.z = z;
      b.opacityScale = Math.max(0, Math.min(1, opacityScale));
      if (!active) bpHide(b);
    },
    setStatus(id, x, z, root, poison, suyNhuoc = false, hoiXuanBuff = false, hoiXuanAura = false, opacityScale = 1, auraRadius = HOI_XUAN_RADIUS, cuongKhi = false, cuongKhiScale = 1): void {
      let r = rings.get(id);
      if (!r && !root && !poison && !suyNhuoc && !hoiXuanBuff && !hoiXuanAura && !cuongKhi) return;
      if (!r) {
        r = {
          root: new THREE.Mesh(ringGeo, rootMat),
          poison: new THREE.Mesh(ringGeo, poisonMat),
          suyNhuoc: new THREE.Mesh(ringGeo, suyNhuocMat),
          hoiXuanBuff: new THREE.Mesh(hoiXuanBuffGeo, hoiXuanBuffMat),
          hoiXuanAuraRim: new THREE.Mesh(auraRimGeo, hoiXuanAuraRimMat),
          hoiXuanAuraFill: new THREE.Mesh(auraFillGeo, hoiXuanAuraFillMat),
          cuongKhi: new THREE.Mesh(cuongKhiGeo, cuongKhiMat),
          ownMats: null,
          opacityScale: 1,
        };
        r.root.position.y = 0.04;
        r.poison.position.y = 0.05;
        r.poison.scale.setScalar(1.3);
        r.suyNhuoc.position.y = 0.06;
        r.suyNhuoc.scale.setScalar(1.05);
        r.hoiXuanBuff.position.y = 0.035;
        r.hoiXuanAuraRim.position.y = 0.025;
        r.hoiXuanAuraFill.position.y = 0.02;
        r.cuongKhi.position.y = 0.95;
        group.add(r.root, r.poison, r.suyNhuoc, r.hoiXuanBuff, r.hoiXuanAuraRim, r.hoiXuanAuraFill, r.cuongKhi);
        rings.set(id, r);
      }
      const nextScale = Math.max(0, Math.min(1, opacityScale));
      if (nextScale < 0.999 && !r.ownMats) {
        r.ownMats = [
          rootMat.clone(),
          poisonMat.clone(),
          suyNhuocMat.clone(),
          hoiXuanBuffMat.clone(),
          hoiXuanAuraRimMat.clone(),
          hoiXuanAuraFillMat.clone(),
          cuongKhiMat.clone(),
        ];
        r.root.material = r.ownMats[0]!;
        r.poison.material = r.ownMats[1]!;
        r.suyNhuoc.material = r.ownMats[2]!;
        r.hoiXuanBuff.material = r.ownMats[3]!;
        r.hoiXuanAuraRim.material = r.ownMats[4]!;
        r.hoiXuanAuraFill.material = r.ownMats[5]!;
        r.cuongKhi.material = r.ownMats[6]!;
      }
      if (r.opacityScale !== nextScale) {
        r.opacityScale = nextScale;
        syncRingOwnOpacities(r);
      }
      r.root.visible = root;
      r.poison.visible = poison;
      r.suyNhuoc.visible = suyNhuoc;
      r.hoiXuanBuff.visible = hoiXuanBuff;
      r.hoiXuanAuraRim.visible = hoiXuanAura;
      r.hoiXuanAuraFill.visible = hoiXuanAura;
      r.cuongKhi.visible = cuongKhi;
      if (hoiXuanAura) {
        const auraScale = auraRadius > 0 ? auraRadius / HOI_XUAN_RADIUS : 1;
        r.hoiXuanAuraRim.scale.set(auraScale, 1, auraScale);
        r.hoiXuanAuraFill.scale.set(auraScale, 1, auraScale);
      }
      r.root.position.x = r.poison.position.x = r.suyNhuoc.position.x = r.hoiXuanBuff.position.x = r.hoiXuanAuraRim.position.x = r.hoiXuanAuraFill.position.x = r.cuongKhi.position.x = x;
      r.root.position.z = r.poison.position.z = r.suyNhuoc.position.z = r.hoiXuanBuff.position.z = r.hoiXuanAuraRim.position.z = r.hoiXuanAuraFill.position.z = r.cuongKhi.position.z = z;
      const gy = groundY(x, z);
      r.root.position.y = gy + 0.04;
      r.poison.position.y = gy + 0.05;
      r.suyNhuoc.position.y = gy + 0.06;
      r.hoiXuanBuff.position.y = gy + 0.035;
      r.hoiXuanAuraRim.position.y = gy + 0.025;
      r.hoiXuanAuraFill.position.y = gy + 0.02;
      const ckSc = Math.max(1, cuongKhiScale);
      r.cuongKhi.position.y = gy + 0.92 * ckSc;
      r.cuongKhi.scale.setScalar(ckSc);
      r.cuongKhi.rotation.y = clock * 1.4;
      r.poison.rotation.y = clock * 1.5;
      r.suyNhuoc.rotation.y = -clock * 1.2;
      r.hoiXuanBuff.rotation.y = clock * 0.9;
    },
    beginWeakened(): void {
      if (weakened) {
        weakened.count = 0;
        weakened.visible = false;
      }
    },
    addWeakened(x, z, radius): void {
      if (!weakened) {
        weakened = new THREE.InstancedMesh(ringGeo, suyNhuocMat, WEAKENED_MAX);
        weakened.name = 'weakened-rings';
        weakened.frustumCulled = false;
        weakened.count = 0;
        group.add(weakened);
      }
      if (weakened.count >= WEAKENED_MAX) return;
      const s = radius / 0.95;
      _weakMat.makeScale(s, 1, s).setPosition(x, groundY(x, z) + 0.06, z);
      weakened.setMatrixAt(weakened.count, _weakMat);
      weakened.count += 1;
      weakened.visible = true;
      weakened.instanceMatrix.needsUpdate = true;
    },
    update(dt, getTargetChest, isPointVisible): void {
      clock += dt;
      if (fancy) fireballs.update(dt, undefined, getTargetChest, (at, sc) => impactHandler?.(at, sc), isPointVisible);
      for (const b of bpFx.values()) {
        if (!b.active) continue;
        const p = b.progress;
        const color = b.red ? BP_RED : BP_GREEN;
        b.auraMat.color.setHex(color);
        b.emberMat.color.setHex(color);
        // Aura: fades in while charging, holds, then fades out shortly after the hit.
        const auraA = p < 0.15 ? p / 0.15 : p <= 1 ? 1 : Math.max(0, 1 - (p - 1) / 0.45);
        b.auraMat.opacity = 0.32 * auraA * intensity * b.opacityScale;
        b.aura.visible = auraA > 0.01;
        const bGy = groundY(b.x, b.z);
        b.aura.position.set(b.x, bGy + 1.05, b.z);
        b.aura.rotation.y = clock * 2.2;
        b.aura.scale.setScalar(1 + 0.06 * Math.sin(clock * 9));
        const tgt = fancy && p < 1 ? getTargetChest(b.targetId) : null;
        if (!tgt) {
          for (const e of b.embers) e.visible = false;
          if (p >= 1.45) b.active = false;
          continue;
        }
        b.emberMat.opacity = 0.95 * intensity * b.opacityScale;
        for (let i = 0; i < b.embers.length; i += 1) {
          const e = b.embers[i]!;
          const ang = (i * Math.PI * 2) / BP_EMBERS + p * 2.4;
          const peakY = bGy + 1.5 + 0.14 * (i % 3);
          const ox = Math.cos(ang) * 0.75;
          const oz = Math.sin(ang) * 0.75;
          if (p < BP_RISE_FRAC) {
            const u = p / BP_RISE_FRAC;
            const rise = 1 - (1 - u) * (1 - u);
            e.position.set(b.x + ox, bGy + 0.08 + (1.5 + 0.14 * (i % 3) - 0.08) * rise, b.z + oz);
            e.scale.setScalar(0.7 + 0.5 * u);
          } else {
            const v = Math.min(1, (p - BP_RISE_FRAC) / (1 - BP_RISE_FRAC));
            _bpA.set(b.x + ox, peakY, b.z + oz);
            _bpB.copy(tgt);
            const k = v * v;
            _bpC.copy(_bpA).lerp(_bpB, k);
            e.position.copy(_bpC);
            e.lookAt(_bpB);
            e.scale.set(1.1, 1.1, 1.1 + 2.2 * Math.min(1, v * 2));
          }
          e.visible = true;
        }
      }
      for (let i = arrows.length - 1; i >= 0; i -= 1) {
        const a = arrows[i]!;
        if (a.delay > 0) {
          a.delay -= dt;
          if (a.delay > 0) continue;
          a.t = -a.delay;
        } else a.t += dt;
        const tgt = getTargetChest(a.targetId);
        const k = tgt ? Math.min(1, a.t / a.flight) : 1;
        if (!tgt || k >= 1) {
          if (tgt && (!isPointVisible || isPointVisible(tgt.x, tgt.z))) impactHandler?.(tgt, a.scale);
          a.mesh.visible = false;
          arrowPool.push(a.mesh);
          arrows.splice(i, 1);
          continue;
        }
        _arrowTgt.copy(a.from).lerp(tgt, k);
        a.mesh.visible = !isPointVisible || isPointVisible(_arrowTgt.x, _arrowTgt.z);
        a.mesh.position.copy(_arrowTgt);
        a.mesh.lookAt(tgt);
        a.mesh.scale.setScalar(Math.max(1, a.scale * 0.8));
      }
      for (let i = timed.length - 1; i >= 0; i -= 1) {
        const tm = timed[i]!;
        tm.age += dt;
        if (tm.age >= tm.life) {
          group.remove(tm.obj);
          (tm.obj as THREE.Mesh).geometry?.dispose();
          tm.mat.dispose();
          timed.splice(i, 1);
        } else {
          const p = tm.age / tm.life;
          tm.mat.opacity = tm.baseOpacity * (1 - p) * intensity;
        }
      }
    },
    dispose(): void {
      group.removeFromParent();
      unsubFx();
      unsubIntensity();
      weakened?.dispose();
      fireballs.dispose();
      arrowGeo.dispose();
      arrowMat.dispose();
      spreadArrowMat.dispose();
      ringGeo.dispose();
      auraRimGeo.dispose();
      auraFillGeo.dispose();
      hoiXuanBuffGeo.dispose();
      cuongKhiGeo.dispose();
      rootMat.dispose();
      poisonMat.dispose();
      suyNhuocMat.dispose();
      hoiXuanBuffMat.dispose();
      hoiXuanAuraRimMat.dispose();
      hoiXuanAuraFillMat.dispose();
      cuongKhiMat.dispose();
      for (const r of rings.values()) {
        if (r.ownMats) {
          for (const m of r.ownMats) m.dispose();
        }
      }
      rings.clear();
      for (const b of bpFx.values()) {
        b.auraMat.dispose();
        b.emberMat.dispose();
      }
      bpFx.clear();
      bpAuraGeo.dispose();
      bpEmberGeo.dispose();
      for (const tm of timed) {
        (tm.obj as THREE.Mesh).geometry?.dispose();
        tm.mat.dispose();
      }
      timed.length = 0;
    },
  };
}
