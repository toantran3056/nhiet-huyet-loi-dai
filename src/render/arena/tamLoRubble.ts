import * as THREE from 'three';

/**
 * 105: a destroyed tower / barracks / nexus: a low bed of pale mortar dust with broken white stone, snapped beams, black
 * roof tiles and a little gold. Everything is one vertex-coloured mesh (one draw call, about 3k triangles), in metres.
 *
 * `blockR` is the sim collision radius of the ruin (`tamLoStructureBlockRadius`): every stone high enough to look solid
 * stands inside it, only dust and flat crumbs reach further out.
 */
export const TAM_LO_RUBBLE_DUST_FACTOR = 2.05;
export function buildTamLoRubbleGeometry(blockR: number, seed: number): THREE.BufferGeometry {
  let st = (seed * 7919 + 17) >>> 0;
  const rnd = (): number => {
    st = (Math.imul(st, 1664525) + 1013904223) >>> 0;
    return st / 4294967296;
  };
  const range = (a: number, b: number): number => a + rnd() * (b - a);
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  const v = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const b = new THREE.Vector3();
  const d = new THREE.Vector3();

  const tri = (p: THREE.Vector3, r: THREE.Vector3, s: THREE.Vector3, color: THREE.Color, shade: number): void => {
    const n = b.copy(r).sub(p).cross(d.copy(s).sub(p));
    if (n.lengthSq() < 1e-12) return;
    n.normalize();
    for (const k of [p, r, s]) {
      pos.push(k.x, k.y, k.z);
      nor.push(n.x, n.y, n.z);
      col.push(color.r * shade, color.g * shade, color.b * shade);
    }
  };
  /** Adds a (jittered) solid with one flat shade per face. */
  const solid = (
    geo: THREE.BufferGeometry, x: number, y: number, z: number, sx: number, sy: number, sz: number,
    rx: number, ry: number, rz: number, color: THREE.Color, jitter: number, vary: number,
  ): void => {
    const src = geo.index ? geo.toNonIndexed() : geo;
    const p = src.getAttribute('position');
    m.compose(v.set(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
    const moved = new Map<string, THREE.Vector3>();
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < p.count; i += 1) {
      const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
      let w = moved.get(key);
      if (!w) {
        w = new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i));
        w.multiplyScalar(1 + range(-jitter, jitter));
        w.applyMatrix4(m);
        moved.set(key, w);
      }
      pts.push(w);
    }
    for (let i = 0; i + 2 < pts.length; i += 3) tri(pts[i]!, pts[i + 1]!, pts[i + 2]!, color, range(1 - vary, 1 + vary * 0.4));
    if (src !== geo) src.dispose();
  };

  const wave = [range(0, 6.3), range(0, 6.3), range(0, 6.3)];
  const dustR = blockR * TAM_LO_RUBBLE_DUST_FACTOR;
  const edge = (ang: number): number =>
    dustR * (0.84 + 0.07 * Math.sin(ang * 3 + wave[0]!) + 0.05 * Math.sin(ang * 7 + wave[1]!) + 0.035 * Math.sin(ang * 13 + wave[2]!));
  const bedH = 0.16 + blockR * 0.1;
  const bedAt = (x: number, z: number): number => {
    const t = Math.min(1, Math.hypot(x, z) / edge(Math.atan2(z, x)));
    return 0.015 + bedH * (1 - t * t) * (1 - t * 0.35);
  };

  // dust bed
  const RINGS = 9;
  const SEGS = 40;
  const grid: THREE.Vector3[][] = [];
  for (let r = 0; r <= RINGS; r += 1) {
    const row: THREE.Vector3[] = [];
    for (let s = 0; s < SEGS; s += 1) {
      const ang = (s / SEGS) * Math.PI * 2;
      const rad = edge(ang) * (r / RINGS) * (r === RINGS ? range(0.93, 1.05) : 1);
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      row.push(new THREE.Vector3(x, r === RINGS ? 0.01 : bedAt(x, z) + (r === 0 ? 0 : range(-0.018, 0.03)), z));
    }
    grid.push(row);
  }
  const dustA = new THREE.Color(0xcfc6b8);
  const dustB = new THREE.Color(0xaaa093);
  for (let r = 0; r < RINGS; r += 1) {
    for (let s = 0; s < SEGS; s += 1) {
      const n = (s + 1) % SEGS;
      const k = grid[r]!;
      const o = grid[r + 1]!;
      tri(k[s]!, k[n]!, o[s]!, c.copy(dustA).lerp(dustB, rnd()), range(0.86, 1.04));
      tri(k[n]!, o[n]!, o[s]!, c.copy(dustA).lerp(dustB, rnd()), range(0.86, 1.04));
    }
  }

  const ico = new THREE.IcosahedronGeometry(1, 0);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const dod = new THREE.DodecahedronGeometry(1, 0);
  const tetra = new THREE.TetrahedronGeometry(1, 0);
  const stoneA = new THREE.Color(0xfffdf6);
  const stoneB = new THREE.Color(0xe0dace);
  const stone = (): THREE.Color => c.copy(stoneA).lerp(stoneB, rnd() * rnd());
  const at = (rMax: number, pow = 0.5): { x: number; z: number } => {
    const ang = range(0, Math.PI * 2);
    const r = rMax * Math.pow(rnd(), pow);
    return { x: Math.cos(ang) * r, z: Math.sin(ang) * r };
  };

  // broken blocks: big ones well inside the collision circle
  const big = Math.round(9 + blockR * 7);
  for (let i = 0; i < big; i += 1) {
    const size = range(0.14, 0.23) * (i < 3 ? 1.45 : 1);
    const p = at(Math.max(0.1, blockR - size * 0.9));
    const g = i % 3 === 0 ? box : i % 3 === 1 ? dod : ico;
    const k = g === box ? 1.45 : 1;
    solid(
      g, p.x, bedAt(p.x, p.z) + size * 0.32, p.z, size * k * range(0.9, 1.4), size * k * range(0.6, 0.85), size * k * range(0.8, 1.1),
      range(-0.35, 0.35), range(0, 6.3), range(-0.35, 0.35), stone(), 0.17, 0.13,
    );
  }
  const mid = Math.round(32 + blockR * 22);
  for (let i = 0; i < mid; i += 1) {
    const size = range(0.06, 0.13);
    const p = at(dustR * 0.86);
    solid(
      i % 2 ? ico : box, p.x, bedAt(p.x, p.z) + size * 0.3, p.z, size * range(0.9, 1.5), size * range(0.6, 0.9), size * range(0.8, 1.2),
      range(-0.5, 0.5), range(0, 6.3), range(-0.5, 0.5), stone(), 0.2, 0.14,
    );
  }
  for (let i = 0; i < 70; i += 1) {
    const size = range(0.018, 0.05);
    const p = at(dustR, 0.3);
    solid(tetra, p.x, bedAt(p.x, p.z) + size * 0.3, p.z, size, size * 0.8, size, range(0, 3), range(0, 6.3), range(0, 3), stone(), 0.1, 0.12);
  }

  // snapped beams
  const wood = [0x7d5335, 0x69452d, 0x8f6040];
  for (let i = 0; i < 8; i += 1) {
    const len = range(0.38, 0.72) * (i === 0 ? 1.4 : 1);
    const p = at(blockR * 0.95);
    solid(
      box, p.x, bedAt(p.x, p.z) + 0.13, p.z, len, range(0.05, 0.075), range(0.065, 0.1),
      range(-0.2, 0.2), range(0, 6.3), range(-0.22, 0.22), c.setHex(wood[i % 3]!), 0.05, 0.16,
    );
  }
  // pieces of ribbed black roof tile
  for (let i = 0; i < 8; i += 1) {
    const p = at(blockR);
    const ry = range(0, 6.3);
    const tilt = range(-0.3, 0.3);
    const ribs = 2 + Math.floor(rnd() * 3);
    for (let k = 0; k < ribs; k += 1) {
      const off = (k - (ribs - 1) / 2) * 0.062;
      solid(
        box, p.x + Math.cos(ry) * off, bedAt(p.x, p.z) + 0.15 + (k % 2) * 0.012, p.z - Math.sin(ry) * off, 0.056, 0.04, range(0.17, 0.27),
        tilt, ry, 0, c.setHex(0x3d4147), 0.06, 0.2,
      );
    }
  }
  // brick shards and gold
  for (let i = 0; i < 6; i += 1) {
    const p = at(blockR);
    solid(box, p.x, bedAt(p.x, p.z) + 0.05, p.z, range(0.08, 0.14), 0.04, range(0.07, 0.11), range(-0.3, 0.3), range(0, 6.3), 0, c.setHex(0x6e4a38), 0.15, 0.1);
  }
  for (let i = 0; i < 4; i += 1) {
    const p = at(blockR * 0.85);
    const size = range(0.065, 0.1);
    solid(ico, p.x, bedAt(p.x, p.z) + 0.17, p.z, size * 1.3, size * 0.8, size, range(0, 3), range(0, 6.3), range(0, 3), c.setHex(0xd99a1c), 0.3, 0.3);
  }
  for (const g of [ico, box, dod, tetra]) g.dispose();

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}
