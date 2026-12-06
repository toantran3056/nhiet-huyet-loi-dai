import * as THREE from 'three';

/**
 * Proc spear VFX (Thiết Thương: Nhất Điểm Ngũ Thành / Ngũ Tinh Thương).
 * Spears shoot up from the caster's back, hover, then dive onto their targets.
 */

const POOL_SIZE = 12;
const RISE_SECONDS = 0.26;
const DIVE_SECONDS = 0.11;
const HOVER_TIMEOUT_SECONDS = 1.3;
const FADE_SECONDS = 0.25;
const HOVER_HEIGHT = 3.6;
const SPEAR_LEN = 1.7;

type SpearState = 'idle' | 'rise' | 'hover' | 'dive' | 'fade';

interface SpearSlot {
  readonly obj: THREE.Group;
  readonly mat: THREE.MeshBasicMaterial;
  state: SpearState;
  age: number;
  owner: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
}

export interface SpearVfx {
  readonly group: THREE.Group;
  /** Spawn `count` spears at the caster's back that rise and hover above the caster. */
  hover(owner: number, x: number, z: number, facingRad: number, count: number, colorHex: number): void;
  /** Send hovering spears of `owner` diving onto (x, y, z). `all` = every hovering spear, else just one. */
  dive(owner: number, x: number, y: number, z: number, all: boolean): void;
  update(dt: number): void;
  activeCount(): number;
  clear(): void;
  dispose(): void;
}

export function createSpearVfx(): SpearVfx {
  const group = new THREE.Group();
  group.name = 'vfx-spears';
  const shaftGeo = new THREE.CylinderGeometry(0.03, 0.03, SPEAR_LEN * 0.8, 6);
  const tipGeo = new THREE.ConeGeometry(0.09, SPEAR_LEN * 0.22, 6);
  const glowGeo = new THREE.CylinderGeometry(0.1, 0.1, SPEAR_LEN, 6, 1, true);
  const slots: SpearSlot[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const tmp = new THREE.Vector3();
  const dirV = new THREE.Vector3();

  for (let i = 0; i < POOL_SIZE; i += 1) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      toneMapped: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const obj = new THREE.Group();
    // Local +Y is the spear tip direction.
    const shaft = new THREE.Mesh(shaftGeo, mat);
    shaft.position.y = -SPEAR_LEN * 0.1;
    const tip = new THREE.Mesh(tipGeo, mat);
    tip.position.y = SPEAR_LEN * 0.4 + SPEAR_LEN * 0.11 - SPEAR_LEN * 0.1;
    const glow = new THREE.Mesh(glowGeo, mat);
    glow.scale.set(1.6, 1, 1.6);
    obj.add(shaft, tip, glow);
    obj.visible = false;
    group.add(obj);
    slots.push({
      obj,
      mat,
      state: 'idle',
      age: 0,
      owner: -1,
      from: new THREE.Vector3(),
      to: new THREE.Vector3(),
    });
  }

  function orient(s: SpearSlot, dx: number, dy: number, dz: number): void {
    dirV.set(dx, dy, dz);
    if (dirV.lengthSq() < 1e-8) return;
    s.obj.quaternion.setFromUnitVectors(up, dirV.normalize());
  }

  return {
    group,
    hover(owner, x, z, facingRad, count, colorHex): void {
      const fx = Math.sin(facingRad);
      const fz = Math.cos(facingRad);
      const sx = fz; // lateral axis
      const sz = -fx;
      let placed = 0;
      for (const s of slots) {
        if (placed >= count) break;
        if (s.state !== 'idle') continue;
        const t = count > 1 ? placed / (count - 1) - 0.5 : 0; // -0.5..0.5
        s.owner = owner;
        s.state = 'rise';
        s.age = 0;
        s.mat.color.setHex(colorHex);
        s.mat.opacity = 1;
        // Start at the caster's back (behind, chest height), hover above in a fan.
        s.from.set(x - fx * 0.45, 1.3, z - fz * 0.45);
        s.to.set(x - fx * 0.3 + sx * t * 2.4, HOVER_HEIGHT + Math.abs(t) * -0.5, z - fz * 0.3 + sz * t * 2.4);
        s.obj.position.copy(s.from);
        orient(s, 0, 1, 0);
        s.obj.visible = true;
        placed += 1;
      }
    },
    dive(owner, x, y, z, all): void {
      for (const s of slots) {
        if (s.owner !== owner || (s.state !== 'hover' && s.state !== 'rise')) continue;
        s.from.copy(s.obj.position);
        // Slight lateral scatter so simultaneous spears are distinguishable.
        const jitter = all ? (s.obj.position.x * 7.13 + s.obj.position.z * 3.7) % 1 : 0;
        s.to.set(x + (jitter - 0.5) * 0.5, y, z + (jitter - 0.5) * 0.3);
        s.state = 'dive';
        s.age = 0;
        if (!all) return;
      }
    },
    update(dt): void {
      for (const s of slots) {
        if (s.state === 'idle') continue;
        s.age += dt;
        if (s.state === 'rise') {
          const u = Math.min(1, s.age / RISE_SECONDS);
          const e = 1 - (1 - u) * (1 - u);
          s.obj.position.lerpVectors(s.from, s.to, e);
          orient(s, 0, 1, 0);
          if (u >= 1) {
            s.state = 'hover';
            s.age = 0;
          }
        } else if (s.state === 'hover') {
          s.obj.position.y = s.to.y + Math.sin(s.age * 14) * 0.04;
          if (s.age > HOVER_TIMEOUT_SECONDS) {
            s.state = 'fade';
            s.age = 0;
          }
        } else if (s.state === 'dive') {
          const u = Math.min(1, s.age / DIVE_SECONDS);
          s.obj.position.lerpVectors(s.from, s.to, u * u);
          tmp.subVectors(s.to, s.from);
          orient(s, tmp.x, tmp.y, tmp.z);
          // Tip leads: after orientation, tip points along travel direction (local +Y).
          if (u >= 1) {
            s.state = 'fade';
            s.age = 0;
          }
        } else if (s.state === 'fade') {
          const u = Math.min(1, s.age / FADE_SECONDS);
          s.mat.opacity = 1 - u;
          if (u >= 1) {
            s.state = 'idle';
            s.obj.visible = false;
            s.owner = -1;
          }
        }
      }
    },
    activeCount(): number {
      let n = 0;
      for (const s of slots) if (s.state !== 'idle') n += 1;
      return n;
    },
    clear(): void {
      for (const s of slots) {
        s.state = 'idle';
        s.obj.visible = false;
        s.owner = -1;
      }
    },
    dispose(): void {
      shaftGeo.dispose();
      tipGeo.dispose();
      glowGeo.dispose();
      for (const s of slots) s.mat.dispose();
      group.removeFromParent();
    },
  };
}
