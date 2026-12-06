import * as THREE from 'three';

/**
 * Simple placeholder VFX for the 9k characters: homing arrows, beam, dash streak and persistent
 * root / poison rings. Pure THREE meshes, no shaders; positions come from callers every frame.
 */
export interface SkillFxHandle {
  readonly group: THREE.Group;
  /** A homing arrow leaves `from` after `delaySec` and reaches the target's chest after `flightSec`. */
  spawnArrow(from: THREE.Vector3, targetId: number, delaySec: number, flightSec: number): void;
  spawnBeam(from: THREE.Vector3, to: THREE.Vector3, durationSec: number): void;
  spawnDashStreak(fromX: number, fromZ: number, toX: number, toZ: number): void;
  /** Persistent per-fighter status rings (call every frame). */
  setStatus(fighterId: number, x: number, z: number, root: boolean, poison: boolean): void;
  update(dt: number, getTargetChest: (id: number) => THREE.Vector3 | null): void;
  dispose(): void;
}

interface Arrow {
  mesh: THREE.Mesh;
  from: THREE.Vector3;
  targetId: number;
  delay: number;
  flight: number;
  t: number;
}
interface Timed {
  obj: THREE.Object3D;
  mat: THREE.Material & { opacity: number };
  age: number;
  life: number;
}

export function createSkillFx(): SkillFxHandle {
  const group = new THREE.Group();
  group.name = 'skill-fx';
  const arrowGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.7, 6);
  arrowGeo.rotateX(Math.PI / 2); // along +Z
  const arrowMat = new THREE.MeshBasicMaterial({ color: 0xffe9a8 });
  const ringGeo = new THREE.RingGeometry(0.75, 0.95, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const arrows: Arrow[] = [];
  const timed: Timed[] = [];
  const rings = new Map<number, { root: THREE.Mesh; poison: THREE.Mesh }>();
  const rootMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
  const poisonMat = new THREE.MeshBasicMaterial({ color: 0x84cc16, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false });
  const _dir = new THREE.Vector3();
  let clock = 0;

  const addTimed = (obj: THREE.Object3D, mat: Timed['mat'], life: number): void => {
    group.add(obj);
    timed.push({ obj, mat, age: 0, life });
  };

  return {
    group,
    spawnArrow(from, targetId, delaySec, flightSec): void {
      const mesh = new THREE.Mesh(arrowGeo, arrowMat);
      mesh.visible = false;
      group.add(mesh);
      arrows.push({ mesh, from: from.clone(), targetId, delay: delaySec, flight: Math.max(0.02, flightSec), t: 0 });
    },
    spawnBeam(from, to, durationSec): void {
      const len = from.distanceTo(to);
      const geo = new THREE.CylinderGeometry(0.22, 0.22, len, 10, 1, true);
      geo.rotateX(Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffb35c, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(from).lerp(to, 0.5);
      mesh.lookAt(to);
      addTimed(mesh, mat, durationSec);
    },
    spawnDashStreak(fromX, fromZ, toX, toZ): void {
      const a = new THREE.Vector3(fromX, 1.0, fromZ);
      const b = new THREE.Vector3(toX, 1.0, toZ);
      const len = Math.max(0.1, a.distanceTo(b));
      const geo = new THREE.BoxGeometry(0.5, 0.05, len);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(a).lerp(b, 0.5);
      mesh.lookAt(b);
      addTimed(mesh, mat, 0.25);
    },
    setStatus(id, x, z, root, poison): void {
      let r = rings.get(id);
      if (!r && !root && !poison) return;
      if (!r) {
        r = { root: new THREE.Mesh(ringGeo, rootMat), poison: new THREE.Mesh(ringGeo, poisonMat) };
        r.root.position.y = 0.04;
        r.poison.position.y = 0.05;
        r.poison.scale.setScalar(1.3);
        group.add(r.root, r.poison);
        rings.set(id, r);
      }
      r.root.visible = root;
      r.poison.visible = poison;
      r.root.position.x = r.poison.position.x = x;
      r.root.position.z = r.poison.position.z = z;
      r.poison.rotation.y = clock * 1.5;
    },
    update(dt, getTargetChest): void {
      clock += dt;
      for (let i = arrows.length - 1; i >= 0; i -= 1) {
        const a = arrows[i]!;
        if (a.delay > 0) {
          a.delay -= dt;
          if (a.delay > 0) continue;
          a.t += -a.delay;
          a.delay = 0;
        } else {
          a.t += dt;
        }
        const tgt = getTargetChest(a.targetId);
        const k = Math.min(1, a.t / a.flight);
        if (!tgt || k >= 1) {
          group.remove(a.mesh);
          arrows.splice(i, 1);
          continue;
        }
        a.mesh.visible = true;
        a.mesh.position.copy(a.from).lerp(tgt, k);
        _dir.copy(tgt).sub(a.mesh.position);
        if (_dir.lengthSq() > 1e-6) a.mesh.lookAt(tgt);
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
          tm.mat.opacity = 0.85 * (1 - tm.age / tm.life);
        }
      }
    },
    dispose(): void {
      group.removeFromParent();
      arrowGeo.dispose();
      arrowMat.dispose();
      ringGeo.dispose();
      rootMat.dispose();
      poisonMat.dispose();
      for (const tm of timed) {
        (tm.obj as THREE.Mesh).geometry?.dispose();
        tm.mat.dispose();
      }
      timed.length = 0;
      arrows.length = 0;
    },
  };
}
