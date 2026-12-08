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
  /** A homing arrow leaves `from` after `delaySec` and reaches the target's chest after `flightSec`. */
  /** Cung thủ F1 projectile: now a homing fireball (`scale` > 1 for the Hỏa Tiễn proc). */
  spawnArrow(from: THREE.Vector3, targetId: number, delaySec: number, flightSec: number, scale?: number): void;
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
    hoiXuanAura?: boolean
  ): void;
  update(dt: number, getTargetChest: (id: number) => THREE.Vector3 | null): void;
  dispose(): void;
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
  const rings = new Map<
    number,
    {
      root: THREE.Mesh;
      poison: THREE.Mesh;
      suyNhuoc: THREE.Mesh;
      hoiXuanBuff: THREE.Mesh;
      hoiXuanAuraRim: THREE.Mesh;
      hoiXuanAuraFill: THREE.Mesh;
    }
  >();
  const auraRimGeo = new THREE.RingGeometry(HOI_XUAN_RADIUS - 0.14, HOI_XUAN_RADIUS, 64);
  auraRimGeo.rotateX(-Math.PI / 2);
  const auraFillGeo = new THREE.RingGeometry(0.35, HOI_XUAN_RADIUS - 0.14, 64);
  // Hồi Xuân buff marker on allies: thin, faint ring.
  const hoiXuanBuffGeo = new THREE.RingGeometry(0.86, 0.9, 48);
  auraFillGeo.rotateX(-Math.PI / 2);
  const rootMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.8 * intensity, side: THREE.DoubleSide, depthWrite: false });
  const poisonMat = new THREE.MeshBasicMaterial({ color: 0x84cc16, transparent: true, opacity: 0.7 * intensity, side: THREE.DoubleSide, depthWrite: false });
  const suyNhuocMat = new THREE.MeshBasicMaterial({ color: 0xa855f7, transparent: true, opacity: 0.72 * intensity, side: THREE.DoubleSide, depthWrite: false });
  const hoiXuanBuffMat = new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.28 * intensity, side: THREE.DoubleSide, depthWrite: false });
  const hoiXuanAuraRimMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.45 * intensity, side: THREE.DoubleSide, depthWrite: false });
  const hoiXuanAuraFillMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.1 * intensity, side: THREE.DoubleSide, depthWrite: false });
  const unsubIntensity = onVfxIntensityChange((next) => {
    intensity = next;
    arrowMat.opacity = next;
    rootMat.opacity = 0.8 * next;
    poisonMat.opacity = 0.7 * next;
    suyNhuocMat.opacity = 0.72 * next;
    hoiXuanBuffMat.opacity = 0.28 * next;
    hoiXuanAuraRimMat.opacity = 0.45 * next;
    hoiXuanAuraFillMat.opacity = 0.1 * next;
    for (const tm of timed) {
      const p = tm.life > 0 ? Math.min(1, tm.age / tm.life) : 1;
      tm.mat.opacity = tm.baseOpacity * (1 - p) * next;
    }
  });
  const _dir = new THREE.Vector3();
  let clock = 0;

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
    spawnArrow(from, targetId, delaySec, flightSec, scale = 1): void {
      if (fancy) {
        fireballs.spawn(from, targetId, delaySec, flightSec, scale);
        return;
      }
      let mesh = arrowPool.pop();
      if (!mesh) {
        mesh = new THREE.Mesh(arrowGeo, arrowMat);
        group.add(mesh);
      }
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
      for (const r of rings.values()) {
        r.root.visible = false;
        r.poison.visible = false;
        r.suyNhuoc.visible = false;
        r.hoiXuanBuff.visible = false;
        r.hoiXuanAuraRim.visible = false;
        r.hoiXuanAuraFill.visible = false;
      }
    },
    spawnBeam(from, to, durationSec, colorHex = 0xffb35c): void {
      const len = from.distanceTo(to);
      const geo = new THREE.CylinderGeometry(0.22, 0.22, len, 10, 1, true);
      geo.rotateX(Math.PI / 2);
      const baseOpacity = 0.85;
      const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: baseOpacity * intensity, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(from).lerp(to, 0.5);
      mesh.lookAt(to);
      addTimed(mesh, mat, baseOpacity, durationSec);
    },
    spawnAoERing(x, z, radius, colorHex, durationSec): void {
      const rimGeo = new THREE.RingGeometry(Math.max(0.2, radius - 0.25), radius, 56);
      rimGeo.rotateX(-Math.PI / 2);
      const baseOpacity = 0.75;
      const rimMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: baseOpacity * intensity, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(rimGeo, rimMat);
      mesh.position.set(x, 0.08, z);
      addTimed(mesh, rimMat, baseOpacity, durationSec);
    },
    spawnDashStreak(fromX, fromZ, toX, toZ): void {
      const a = new THREE.Vector3(fromX, 1.0, fromZ);
      const b = new THREE.Vector3(toX, 1.0, toZ);
      const len = Math.max(0.1, a.distanceTo(b));
      const geo = new THREE.BoxGeometry(0.5, 0.05, len);
      const baseOpacity = 0.6;
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: baseOpacity * intensity, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(a).lerp(b, 0.5);
      mesh.lookAt(b);
      addTimed(mesh, mat, baseOpacity, 0.25);
    },
    setStatus(id, x, z, root, poison, suyNhuoc = false, hoiXuanBuff = false, hoiXuanAura = false): void {
      let r = rings.get(id);
      if (!r && !root && !poison && !suyNhuoc && !hoiXuanBuff && !hoiXuanAura) return;
      if (!r) {
        r = {
          root: new THREE.Mesh(ringGeo, rootMat),
          poison: new THREE.Mesh(ringGeo, poisonMat),
          suyNhuoc: new THREE.Mesh(ringGeo, suyNhuocMat),
          hoiXuanBuff: new THREE.Mesh(hoiXuanBuffGeo, hoiXuanBuffMat),
          hoiXuanAuraRim: new THREE.Mesh(auraRimGeo, hoiXuanAuraRimMat),
          hoiXuanAuraFill: new THREE.Mesh(auraFillGeo, hoiXuanAuraFillMat),
        };
        r.root.position.y = 0.04;
        r.poison.position.y = 0.05;
        r.poison.scale.setScalar(1.3);
        r.suyNhuoc.position.y = 0.06;
        r.suyNhuoc.scale.setScalar(1.05);
        r.hoiXuanBuff.position.y = 0.035;
        r.hoiXuanAuraRim.position.y = 0.025;
        r.hoiXuanAuraFill.position.y = 0.02;
        group.add(r.root, r.poison, r.suyNhuoc, r.hoiXuanBuff, r.hoiXuanAuraRim, r.hoiXuanAuraFill);
        rings.set(id, r);
      }
      r.root.visible = root;
      r.poison.visible = poison;
      r.suyNhuoc.visible = suyNhuoc;
      r.hoiXuanBuff.visible = hoiXuanBuff;
      r.hoiXuanAuraRim.visible = hoiXuanAura;
      r.hoiXuanAuraFill.visible = hoiXuanAura;
      r.root.position.x = r.poison.position.x = r.suyNhuoc.position.x = r.hoiXuanBuff.position.x = r.hoiXuanAuraRim.position.x = r.hoiXuanAuraFill.position.x = x;
      r.root.position.z = r.poison.position.z = r.suyNhuoc.position.z = r.hoiXuanBuff.position.z = r.hoiXuanAuraRim.position.z = r.hoiXuanAuraFill.position.z = z;
      r.poison.rotation.y = clock * 1.5;
      r.suyNhuoc.rotation.y = -clock * 1.2;
      r.hoiXuanBuff.rotation.y = clock * 0.9;
    },
    update(dt, getTargetChest): void {
      clock += dt;
      if (fancy) fireballs.update(dt, undefined, getTargetChest, (at, sc) => impactHandler?.(at, sc));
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
          if (tgt) impactHandler?.(tgt, a.scale);
          a.mesh.visible = false;
          arrowPool.push(a.mesh);
          arrows.splice(i, 1);
          continue;
        }
        _arrowTgt.copy(a.from).lerp(tgt, k);
        a.mesh.visible = true;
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
      fireballs.dispose();
      arrowGeo.dispose();
      arrowMat.dispose();
      ringGeo.dispose();
      auraRimGeo.dispose();
      auraFillGeo.dispose();
      hoiXuanBuffGeo.dispose();
      rootMat.dispose();
      poisonMat.dispose();
      suyNhuocMat.dispose();
      hoiXuanBuffMat.dispose();
      hoiXuanAuraRimMat.dispose();
      hoiXuanAuraFillMat.dispose();
      for (const tm of timed) {
        (tm.obj as THREE.Mesh).geometry?.dispose();
        tm.mat.dispose();
      }
      timed.length = 0;
    },
  };
}
