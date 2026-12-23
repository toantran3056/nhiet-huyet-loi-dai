import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';

/**
 * Index-only LOD for skinned bodies. Vertices / skin weights are shared by every level (only the index buffer is
 * simplified), so skinning stays exact. Each level is its own BufferGeometry object so fighters that share the same
 * source geometry (cloned scenes) can sit on different levels at the same time.
 */
export const BODY_LOD_RATIOS: readonly number[] = [1, 0.4, 0.18, 0.08];

export const PROP_LOD_RATIOS: readonly number[] = [1, 0.3, 0.1];

export interface MeshLodSet {
  readonly geometries: readonly THREE.BufferGeometry[];
}

const cache = new WeakMap<THREE.BufferGeometry, MeshLodSet>();
let simplifierReady: Promise<void> | null = null;

export function ensureSimplifierReady(): Promise<void> {
  if (!simplifierReady) {
    simplifierReady = MeshoptSimplifier.ready.catch(() => undefined);
  }
  return simplifierReady;
}

function levelGeometry(source: THREE.BufferGeometry, index: Uint32Array | Uint16Array): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const name of Object.keys(source.attributes)) g.setAttribute(name, source.attributes[name]!);
  g.setIndex(new THREE.BufferAttribute(index, 1));
  for (const grp of source.groups) g.addGroup(grp.start, grp.count, grp.materialIndex);
  if (source.boundingSphere) g.boundingSphere = source.boundingSphere.clone();
  if (source.boundingBox) g.boundingBox = source.boundingBox.clone();
  return g;
}

/** Builds (once per source geometry) simplified index levels; level 0 is the untouched source. Returns null if unsupported. */
export async function getMeshLods(
  source: THREE.BufferGeometry,
  ratios: readonly number[] = BODY_LOD_RATIOS
): Promise<MeshLodSet | null> {
  const hit = cache.get(source);
  if (hit) return hit;
  await ensureSimplifierReady();
  const again = cache.get(source);
  if (again) return again;
  if (!MeshoptSimplifier.supported || !source.index) return null;

  const pos = source.getAttribute('position') as THREE.BufferAttribute;
  const nrm = source.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const uv = source.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const sw = source.getAttribute('skinWeight') as THREE.BufferAttribute | undefined;
  const count = pos.count;
  const positions = new Float32Array(count * 3);
  // attributes: normal(3) + uv(2) + skinWeight(4)
  const AS = 9;
  const attrs = new Float32Array(count * AS);
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = pos.getX(i);
    positions[i * 3 + 1] = pos.getY(i);
    positions[i * 3 + 2] = pos.getZ(i);
    if (nrm) {
      attrs[i * AS] = nrm.getX(i);
      attrs[i * AS + 1] = nrm.getY(i);
      attrs[i * AS + 2] = nrm.getZ(i);
    }
    if (uv) {
      attrs[i * AS + 3] = uv.getX(i);
      attrs[i * AS + 4] = uv.getY(i);
    }
    if (sw) {
      attrs[i * AS + 5] = sw.getX(i);
      attrs[i * AS + 6] = sw.getY(i);
      attrs[i * AS + 7] = sw.getZ(i);
      attrs[i * AS + 8] = sw.getW(i);
    }
  }
  const baseIdx = Uint32Array.from(source.index.array as ArrayLike<number>);
  const weights = [0.5, 0.5, 0.5, 1, 1, 0.3, 0.3, 0.3, 0.3];

  const geometries: THREE.BufferGeometry[] = [source];
  let prev: Uint32Array = baseIdx;
  for (let l = 1; l < ratios.length; l += 1) {
    const target = Math.max(3 * 12, Math.floor((baseIdx.length * ratios[l]!) / 3) * 3);
    const [out] = MeshoptSimplifier.simplifyWithAttributes(
      // The farthest level starts from the one before it: a fraction of the work while the match loads.
      l >= 3 ? prev : baseIdx,
      positions,
      3,
      attrs,
      AS,
      weights,
      null,
      target,
      0.05,
      ['Permissive']
    );
    prev = out;
    const arr = count > 65535 ? out : Uint16Array.from(out);
    geometries.push(levelGeometry(source, arr));
  }
  const set: MeshLodSet = { geometries };
  cache.set(source, set);
  return set;
}

export interface LodThresholds {
  /** Camera distance (m) at which level 1 / level 2 / level 3 start (no level 3 when `d3` is missing). */
  readonly d1: number;
  readonly d2: number;
  readonly d3?: number;
}

/** Distance LOD with hysteresis so fighters hovering at a threshold do not pop. */
export function pickLodLevel(distance: number, current: number, t: LodThresholds, levels: number): number {
  const h = 0.9;
  let level = current;
  const up = (d: number): boolean => distance > d;
  const down = (d: number): boolean => distance < d * h;
  if (level === 0 && up(t.d1)) level = 1;
  else if (level >= 1 && down(t.d1)) level = 0;
  if (level === 1 && up(t.d2)) level = 2;
  else if (level >= 2 && down(t.d2)) level = 1;
  const d3 = t.d3 ?? Infinity;
  if (level === 2 && up(d3)) level = 3;
  else if (level === 3 && !(distance >= d3 * h)) level = 2;
  return Math.min(level, levels - 1);
}

let activeThresholds: LodThresholds = { d1: 5, d2: 12 };
/** Per-preset distance thresholds (lower presets simplify nearer). */
export function setBodyLodThresholds(t: LodThresholds): void {
  activeThresholds = t;
}
export function getBodyLodThresholds(): LodThresholds {
  return activeThresholds;
}
