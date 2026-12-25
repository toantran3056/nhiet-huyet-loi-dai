import { markShadowOnly, refreshStillShadows } from '../shadows';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assetUrl } from '../../assetUrl';
import { getMemoryTier, loadGlb } from '../deviceTier';
import { getTextureMaxAnisotropy } from '../texgen';
import type { TamLoFogUniforms } from './tamLoFog';
import { attachTamLoFogToMaterial } from './tamLoFog';
import type { TamLoOcclusionUniforms } from './tamLoOcclusion';
import {
  IMPOSTOR_ELEV_RADS,
  TAM_LO_TREE_IMPOSTOR_DIST,
  TAM_LO_TREE_IMPOSTOR_HYSTERESIS,
  createTreeImpostorMaterial,
  extractCameraYaw,
  impostorAtlasCol,
  pickImpostorElevIndex,
  pickImpostorRyIndex,
  shouldUseTreeImpostor,
  type TamLoTreeImpostorAtlas,
} from './treeImpostors';

/**
 * Task 32: the six Hunyuan-made trees (`public/models/tl-cay-*.glb`, <= 1 500 tris, one mesh + one 512px texture,
 * trunk base at (0,0,0), +Y up) that replace the code-built cones / lobes in the Tam Lo arena and its outer backdrop.
 * Placement data (position, canopy radius, height scale) is unchanged; only the drawn shape differs.
 *
 * Task 51a: offline-baked distance LODs (`public/models/tl-cay-*-xa.glb`: `lod1` ~45%, `lod2` ~30%, each with its
 * own baked 512px WebP atlas and smooth normals sampled from the original surface), conservative occlusion-material
 * split, front-to-back distance bucketing, renderOrder LOD0 < LOD1 < LOD2 < ground, zero-alloc refresh driven by a
 * THREE.LOD node (never skipped when count === 0).
 */
export type TamLoTreeKind = 'thong' | 'thongNon' | 'phongDo' | 'nganHanh' | 'lieu' | 'bui';

export const TAM_LO_TREE_KINDS: readonly TamLoTreeKind[] = ['thong', 'thongNon', 'phongDo', 'nganHanh', 'lieu', 'bui'];

export const TAM_LO_TREE_LOD_RATIOS: readonly number[] = [1, 0.45, 0.3];
export const TAM_LO_TREE_LOD_HYSTERESIS = 0.08;
const OCC_MARGIN = 1.15;
const DIST_BUCKETS = 128; // 1m buckets across 0..127m (127+ in last bucket)
const REFRESH_MOVE_SQ = 0.5 * 0.5;
const REFRESH_COS_ANGLE = Math.cos((0.6 * Math.PI) / 180);
const REFRESH_OCC_UV_EPS = 0.01;
const REFRESH_OCC_DEPTH_EPS = 0.3;
const REFRESH_OCC_RADIUS_EPS = 0.005;
const CULL_PAD_CONST = 1.0;
const CULL_PAD_DIST_RATIO = 0.012;
const RAD_TO_DEG = 180 / Math.PI;

const TREE_URLS: Readonly<Record<TamLoTreeKind, string>> = {
  thong: '/models/tl-cay-thong.glb',
  thongNon: '/models/tl-cay-thong-non.glb',
  phongDo: '/models/tl-cay-phong-do.glb',
  nganHanh: '/models/tl-cay-ngan-hanh.glb',
  lieu: '/models/tl-cay-lieu.glb',
  bui: '/models/tl-cay-bui.glb',
};

const TREE_LOD_URLS: Readonly<Record<TamLoTreeKind, string>> = {
  thong: '/models/tl-cay-thong-xa.glb',
  thongNon: '/models/tl-cay-thong-non-xa.glb',
  phongDo: '/models/tl-cay-phong-do-xa.glb',
  nganHanh: '/models/tl-cay-ngan-hanh-xa.glb',
  lieu: '/models/tl-cay-lieu-xa.glb',
  bui: '/models/tl-cay-bui-xa.glb',
};

export interface TamLoTreeLodLevel {
  readonly geometry: THREE.BufferGeometry;
  readonly map: THREE.Texture;
}

export interface TamLoTreeModel {
  readonly geometry: THREE.BufferGeometry;
  readonly map: THREE.Texture;
  /** Optional offline-baked far levels (`lod1`, `lod2`) from `tl-cay-*-xa.glb`; undefined if missing (draws level 1). */
  readonly lods?: readonly [TamLoTreeLodLevel, TamLoTreeLodLevel];
  /** Horizontal radius containing ~90% of the vertices (stray branches excluded): the "canopy radius" of the unscaled model. */
  readonly crownRadius: number;
  readonly height: number;
}

export type TamLoTreeModels = Readonly<Record<TamLoTreeKind, TamLoTreeModel>>;

export interface TamLoFieldLodThresholds {
  /** Distance (m) where level 2 (index 1) starts. */
  readonly d1: number;
  /** Distance (m) where level 3 (index 2) starts (omit for 2-level fields such as rocks). */
  readonly d2?: number;
}

export function getTamLoTreeLodThresholds(touch: boolean = getMemoryTier() !== 'full'): TamLoFieldLodThresholds {
  return touch ? { d1: 11, d2: 21 } : { d1: 18, d2: 34 };
}

/** Task 52a touch thresholds when impostors take over from 27 m: level 2 from 10 m, level 3 from 17 m. */
export function getTamLoTouchTreeThresholds(): TamLoFieldLodThresholds {
  return { d1: 10, d2: 17 };
}

export function getTamLoRockLodThresholds(touch: boolean = getMemoryTier() !== 'full'): TamLoFieldLodThresholds {
  return touch ? { d1: 16 } : { d1: 28 };
}

/** Distance LOD selector with downward hysteresis so instances hovering at a boundary do not pop. */
export function pickDistanceLod(
  distance: number,
  current: number,
  thresholds: TamLoFieldLodThresholds,
  levels: number,
  hysteresis: number = TAM_LO_TREE_LOD_HYSTERESIS,
): number {
  if (levels <= 1) return 0;
  const down = 1 - hysteresis;
  const d1 = thresholds.d1;
  const d2 = levels >= 3 ? (thresholds.d2 ?? Infinity) : Infinity;
  let level = Math.min(current, levels - 1);
  if (level === 0) {
    if (distance > d2) level = 2;
    else if (distance > d1) level = 1;
  } else if (level === 1) {
    if (distance > d2) level = 2;
    else if (distance < d1 * down) level = 0;
  } else {
    if (distance < d1 * down) level = 0;
    else if (distance < d2 * down) level = 1;
  }
  return Math.min(level, levels - 1);
}

let modelsPromise: Promise<TamLoTreeModels | null> | null = null;

function measureCrownRadius(geo: THREE.BufferGeometry): { crownRadius: number; height: number } {
  const pos = geo.getAttribute('position');
  const radii = new Float32Array(pos.count);
  let maxY = 0;
  for (let i = 0; i < pos.count; i += 1) {
    radii[i] = Math.hypot(pos.getX(i), pos.getZ(i));
    maxY = Math.max(maxY, pos.getY(i));
  }
  radii.sort();
  return { crownRadius: Math.max(0.2, radii[Math.floor(radii.length * 0.9)]!), height: maxY };
}

function extractLodMesh(mesh: THREE.Mesh, anisotropy: number): TamLoTreeLodLevel | null {
  const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial | undefined;
  const map = mat?.map;
  if (!map) return null;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;
  const geometry = mesh.geometry;
  mesh.updateMatrixWorld(true);
  if (!mesh.matrixWorld.equals(new THREE.Matrix4())) geometry.applyMatrix4(mesh.matrixWorld);
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  return { geometry, map };
}

async function loadLodPair(
  loader: GLTFLoader,
  kind: TamLoTreeKind,
  anisotropy: number,
): Promise<readonly [TamLoTreeLodLevel, TamLoTreeLodLevel] | undefined> {
  try {
    const gltf = await loadGlb(loader, assetUrl(TREE_LOD_URLS[kind]));
    let m1: THREE.Mesh | null = null;
    let m2: THREE.Mesh | null = null;
    gltf.scene.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      const label = o.name || o.parent?.name || '';
      if (label === 'lod1' && !m1) m1 = o as THREE.Mesh;
      else if (label === 'lod2' && !m2) m2 = o as THREE.Mesh;
    });
    if (!m1 || !m2) return undefined;
    const l1 = extractLodMesh(m1, anisotropy);
    const l2 = extractLodMesh(m2, anisotropy);
    if (!l1 || !l2) return undefined;
    return [l1, l2];
  } catch {
    return undefined;
  }
}

async function loadOne(loader: GLTFLoader, kind: TamLoTreeKind): Promise<TamLoTreeModel> {
  const anisotropy = Math.min(4, getTextureMaxAnisotropy());
  const gltf = await loadGlb(loader, assetUrl(TREE_URLS[kind]));
  let mesh: THREE.Mesh | null = null;
  gltf.scene.traverse((o) => {
    if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh;
  });
  if (!mesh) throw new Error(`no mesh in ${kind}`);
  const m = mesh as THREE.Mesh;
  const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
  const map = mat.map;
  if (!map) throw new Error(`no map in ${kind}`);
  map.anisotropy = anisotropy;
  map.needsUpdate = true;
  const geometry = m.geometry;
  m.updateMatrixWorld(true);
  if (!m.matrixWorld.equals(new THREE.Matrix4())) geometry.applyMatrix4(m.matrixWorld);
  const lods = await loadLodPair(loader, kind, anisotropy);
  return { geometry, map, lods, ...measureCrownRadius(geometry) };
}

/** Loads (once) all six tree models plus their optional `-xa.glb` far LODs. Resolves `null` if any base model fails. */
export function loadTamLoTreeModels(): Promise<TamLoTreeModels | null> {
  if (modelsPromise) return modelsPromise;
  if (typeof fetch !== 'function' || typeof window === 'undefined') return Promise.resolve(null);
  modelsPromise = (async () => {
    try {
      await MeshoptDecoder.ready;
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      const entries = await Promise.all(TAM_LO_TREE_KINDS.map(async (k) => [k, await loadOne(loader, k)] as const));
      return Object.fromEntries(entries) as TamLoTreeModels;
    } catch {
      modelsPromise = null;
      return null;
    }
  })();
  return modelsPromise;
}

/** One tree to draw. `radius` = wanted canopy radius (m), `heightScale` = the placement's height factor (0.5..1.8). */
export interface TamLoTreeInstance {
  readonly kind: TamLoTreeKind;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly ry: number;
  readonly radius: number;
  readonly heightScale: number;
  /** Multiplies the texture colour (white = unchanged). */
  readonly tint: THREE.Color;
}

/** Deterministic 0..1 hash of a world position. */
export function tamLoTreeHash(x: number, z: number, salt = 0): number {
  const s = Math.sin(x * 12.9898 + z * 78.233 + salt * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

/** Soft per-instance colour variation (+-8% brightness, a slight warm/cool shift) so a forest is not uniform. */
export function tamLoTreeTint(x: number, z: number): THREE.Color {
  const l = 0.92 + tamLoTreeHash(x, z, 1) * 0.16;
  const warm = (tamLoTreeHash(x, z, 2) - 0.5) * 0.06;
  return new THREE.Color(l * (1 + warm), l, l * (1 - warm));
}

export interface TamLoInstancedFieldConfig {
  readonly name: string;
  readonly kinds: readonly string[];
  readonly baseGeometries: readonly THREE.BufferGeometry[];
  /** Solid (non-occluding) materials indexed `[kind][lod]` (clamped to the last entry if shorter than `maxLevels`). */
  readonly solidMaterials: readonly (readonly THREE.Material[])[];
  /** Optional occluding materials indexed `[kind][lod]` (clamped to the last entry if shorter than `maxLevels`). */
  readonly occlusionMaterials?: readonly (readonly THREE.Material[])[];
  readonly occlusionUniforms?: TamLoOcclusionUniforms;
  readonly kindIdx: Uint8Array;
  readonly mats: Float32Array;
  readonly cols: Float32Array;
  readonly spheres: Float32Array;
  readonly thresholds: TamLoFieldLodThresholds;
  readonly hysteresis?: number;
  readonly maxLevels: number;
  /** 'per-kind-shadow': `${name}-${kind}-shadow` per kind; 'single-exact': `${name}` using occlusionMaterials[0][0] (for rocks). */
  readonly casterMode?: 'per-kind-shadow' | 'single-exact';
  /** Externally owned shadow material (not disposed by field.dispose()). */
  readonly shadowMaterial?: THREE.Material;
  /** Pre-built LOD geometries per kind (used synchronously on frame 1; shorter arrays limit that kind to its available levels). */
  readonly initialLods?: readonly (readonly THREE.BufferGeometry[])[];
  /** Optional async LOD builder (called once). Field draws level 0 until it resolves. */
  readonly loadLods?: () => Promise<readonly (readonly THREE.BufferGeometry[])[] | null>;
  /** LOD index swapped onto shadow casters once LODs are ready (-1 keeps LOD 0). Default: 1. */
  readonly shadowLodIndex?: number;
  /** Optional impostor billboard atlas (touch devices only; desktop omits it). */
  readonly impostorAtlas?: TamLoTreeImpostorAtlas;
  readonly impostorDist?: number;
  readonly impostorHysteresis?: number;
  /** Optional fog-of-war uniforms attached to the impostor material (omitted for `outer-meadow-tree`). */
  readonly impostorFogUniforms?: TamLoFogUniforms;
  /** Per-instance `(sxz, sy)` scale pairs (used to size impostor billboards). */
  readonly instanceScales?: Float32Array;
  /** Per-instance world base position `(x, y, z)` triples (used to anchor impostor billboards). */
  readonly instanceBasePos?: Float32Array;
  /** Per-instance Y rotation (rad) (used to pick the nearest impostor rotation cell). */
  readonly instanceRys?: Float32Array;
}

export interface TamLoTreeField {
  readonly group: THREE.Group;
  readonly instanceCount: number;
  /** Number of instances drawn by the last refresh (inside the camera frustum, including impostors). */
  visibleCount(): number;
  /** Re-evaluates frustum culling, distance LOD, impostor selection, occlusion split, and front-to-back order for `camera`. */
  refresh(camera: THREE.Camera): void;
  /** All visible instanced geometry meshes managed by this field (excludes shadow casters and impostor mesh). */
  readonly meshes: readonly THREE.InstancedMesh[];
  /** Single instanced quad mesh for distant impostor trees (undefined when impostors are disabled). */
  readonly impostorMesh?: THREE.InstancedMesh;
  dispose(): void;
}

// Shared scratch objects (zero allocation inside refresh; JS is single-threaded).
const _frustum = new THREE.Frustum();
const _projView = new THREE.Matrix4();
const _tmpV = new THREE.Vector3();
const _sphereScratch = new THREE.Sphere();

function visibleMeshName(fieldName: string, kind: string, singleExact: boolean, lod: number, occ: number): string {
  if (singleExact) {
    return `${fieldName}-lod${lod}${occ ? '-occ' : ''}`;
  }
  const lodSuffix = lod === 0 ? '' : `-lod${lod}`;
  const occSuffix = occ ? '-occ' : '';
  return `${fieldName}-${kind}${lodSuffix}${occSuffix}`;
}

function pickMaterial(matsByLod: readonly THREE.Material[], lod: number): THREE.Material {
  return matsByLod[Math.min(lod, matsByLod.length - 1)]!;
}

/**
 * Reusable zero-alloc instanced field with:
 * - per-instance frustum culling
 * - per-kind distance LOD with downward hysteresis
 * - conservative screen-space occlusion-material split (only potentially-occluding instances use `discard`)
 * - front-to-back distance bucketing inside each mesh + `renderOrder` LOD0 < LOD1 < LOD2 < 1 (`tam-lo-ground`)
 * - `THREE.LOD` hook so `refresh(camera)` always runs in `projectObject` even when every mesh has `count = 0` (`visible = false`).
 */
export function createTamLoInstancedField(cfg: TamLoInstancedFieldConfig): TamLoTreeField {
  const {
    name,
    kinds,
    baseGeometries,
    solidMaterials,
    occlusionMaterials,
    occlusionUniforms,
    kindIdx,
    mats,
    cols,
    spheres,
    thresholds,
    hysteresis = TAM_LO_TREE_LOD_HYSTERESIS,
    maxLevels,
    casterMode = 'per-kind-shadow',
    shadowLodIndex = 1,
    impostorAtlas,
    impostorDist = TAM_LO_TREE_IMPOSTOR_DIST,
    impostorHysteresis = TAM_LO_TREE_IMPOSTOR_HYSTERESIS,
    impostorFogUniforms,
    instanceScales,
    instanceBasePos,
    instanceRys,
  } = cfg;
  const n = kindIdx.length;
  const kindCount = kinds.length;
  const useOcclusion = Boolean(occlusionMaterials && occlusionMaterials.length === kindCount && occlusionUniforms);
  const occVariants = useOcclusion ? 2 : 1;
  const singleExact = casterMode === 'single-exact';
  const useImpostor = Boolean(impostorAtlas && instanceScales && instanceBasePos && instanceRys && n > 0);

  const perKind = new Int32Array(kindCount);
  for (let i = 0; i < n; i += 1) {
    const ki = kindIdx[i]!;
    perKind[ki] = perKind[ki]! + 1;
  }

  const group = new THREE.Group();
  group.name = singleExact ? `${name}-group` : name;

  // Always-visible THREE.LOD driver: Three.js runs lod.update(camera) during projectObject BEFORE testing children's
  // `visible` flags, so meshes with count === 0 stay `visible = false` (0 CPU/GPU draw cost) and reappear on the
  // exact frame the camera turns back toward the field.
  const refreshDriver = new THREE.LOD();
  refreshDriver.name = `${name}-driver`;
  refreshDriver.autoUpdate = true;
  refreshDriver.frustumCulled = false;
  group.add(refreshDriver);

  const slotStride = maxLevels * occVariants;
  const meshes: THREE.InstancedMesh[] = [];
  const counts = new Int32Array(kindCount * slotStride);
  for (let ki = 0; ki < kindCount; ki += 1) {
    const cap = Math.max(1, perKind[ki]!);
    const baseGeo = baseGeometries[ki]!;
    const solidList = solidMaterials[ki]!;
    const occList = useOcclusion ? occlusionMaterials![ki]! : solidList;
    for (let lod = 0; lod < maxLevels; lod += 1) {
      const initGeo = cfg.initialLods?.[ki]?.[lod] ?? baseGeo;
      for (let occ = 0; occ < occVariants; occ += 1) {
        const mat = occ === 1 ? pickMaterial(occList, lod) : pickMaterial(solidList, lod);
        const m = new THREE.InstancedMesh(initGeo, mat, cap);
        m.name = visibleMeshName(name, kinds[ki]!, singleExact, lod, occ);
        m.receiveShadow = true;
        m.castShadow = false;
        m.frustumCulled = false;
        m.count = 0;
        m.visible = false;
        // Strict ordering: LOD0 solid(-6) < LOD0 occ(-5) < LOD1 solid(-4) < LOD1 occ(-3) < LOD2 solid(-2) < LOD2 occ(-1) < ground(1).
        m.renderOrder = -6 + lod * 2 + occ;
        m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        m.instanceColor.setUsage(THREE.DynamicDrawUsage);
        meshes.push(m);
        refreshDriver.add(m);
      }
    }
  }

  // Optional single instanced billboard quad mesh (4 verts) for all distant non-occluding trees of this field.
  let impostorGeo: THREE.PlaneGeometry | null = null;
  let impostorMat: THREE.ShaderMaterial | null = null;
  let impostorMesh: THREE.InstancedMesh | undefined;
  let impSizeAttr: THREE.InstancedBufferAttribute | null = null;
  let impCellAttr: THREE.InstancedBufferAttribute | null = null;
  let impTintAttr: THREE.InstancedBufferAttribute | null = null;
  let impMats: Float32Array | null = null;
  let impSizes: Float32Array | null = null;
  let impCells: Float32Array | null = null;
  let impTints: Float32Array | null = null;
  let prevImpostor: Uint8Array | null = null;
  if (useImpostor && impostorAtlas) {
    impostorGeo = new THREE.PlaneGeometry(1, 1);
    impSizes = new Float32Array(n * 2);
    impCells = new Float32Array(n * 3);
    impTints = new Float32Array(n * 3);
    impSizeAttr = new THREE.InstancedBufferAttribute(impSizes, 2);
    impCellAttr = new THREE.InstancedBufferAttribute(impCells, 3);
    impTintAttr = new THREE.InstancedBufferAttribute(impTints, 3);
    impSizeAttr.setUsage(THREE.DynamicDrawUsage);
    impCellAttr.setUsage(THREE.DynamicDrawUsage);
    impTintAttr.setUsage(THREE.DynamicDrawUsage);
    impostorGeo.setAttribute('aSize', impSizeAttr);
    impostorGeo.setAttribute('aCell', impCellAttr);
    impostorGeo.setAttribute('aTint', impTintAttr);

    impostorMat = createTreeImpostorMaterial(impostorAtlas);
    if (impostorFogUniforms) {
      attachTamLoFogToMaterial(impostorMat, impostorFogUniforms, `${name}-impostor`);
    }
    impostorMesh = new THREE.InstancedMesh(impostorGeo, impostorMat, n);
    impostorMesh.name = `${name}-impostor`;
    impostorMesh.castShadow = false;
    impostorMesh.receiveShadow = false;
    impostorMesh.frustumCulled = false;
    impostorMesh.count = 0;
    impostorMesh.visible = false;
    // After LOD2 occ (-1), before tam-lo-ground (1).
    impostorMesh.renderOrder = 0;
    impostorMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    impMats = impostorMesh.instanceMatrix.array as Float32Array;
    for (let i = 0; i < n; i += 1) {
      const o = i * 16;
      impMats[o] = 1;
      impMats[o + 5] = 1;
      impMats[o + 10] = 1;
      impMats[o + 15] = 1;
    }
    prevImpostor = new Uint8Array(n);
    refreshDriver.add(impostorMesh);
  }

  // Shadow casters: drawn once for the entire map into the still shadow map.
  const casters: THREE.InstancedMesh[] = [];
  const ownedShadowMat = !cfg.shadowMaterial && !singleExact ? new THREE.MeshBasicMaterial() : null;
  if (singleExact) {
    const casterMat = cfg.shadowMaterial ?? occlusionMaterials?.[0]?.[0] ?? solidMaterials[0]![0]!;
    const caster = new THREE.InstancedMesh(baseGeometries[0]!, casterMat, Math.max(1, n));
    caster.name = name;
    caster.count = n;
    const dst = caster.instanceMatrix.array as Float32Array;
    if (n > 0) dst.set(mats);
    caster.instanceMatrix.needsUpdate = true;
    markShadowOnly(caster);
    casters.push(caster);
    group.add(caster);
  } else {
    const casterMat = cfg.shadowMaterial ?? ownedShadowMat!;
    for (let ki = 0; ki < kindCount; ki += 1) {
      const kCount = perKind[ki]!;
      if (kCount === 0) continue;
      const caster = new THREE.InstancedMesh(baseGeometries[ki]!, casterMat, kCount);
      caster.name = `${name}-${kinds[ki]!}-shadow`;
      caster.count = kCount;
      const dst = caster.instanceMatrix.array as Float32Array;
      let cursor = 0;
      for (let i = 0; i < n; i += 1) {
        if (kindIdx[i] !== ki) continue;
        const srcOff = i * 16;
        const dstOff = cursor * 16;
        for (let k = 0; k < 16; k += 1) dst[dstOff + k] = mats[srcOff + k]!;
        cursor += 1;
      }
      caster.instanceMatrix.needsUpdate = true;
      markShadowOnly(caster);
      casters.push(caster);
      group.add(caster);
    }
  }

  // Pre-allocated scratch buffers for zero-alloc per-frame refresh + counting-bucket front-to-back sort.
  const prevLod = new Uint8Array(n);
  const activeLevels = new Uint8Array(kindCount);
  for (let ki = 0; ki < kindCount; ki += 1) {
    const initLen = cfg.initialLods?.[ki]?.length ?? 1;
    activeLevels[ki] = Math.min(maxLevels, Math.max(1, initLen));
  }
  const visIdx = new Int32Array(n);
  const visSlot = new Int16Array(n);
  const visBucket = new Uint8Array(n);
  const sortedIdx = new Int32Array(n);
  const sortedSlot = new Int16Array(n);
  const bucketCounts = new Int32Array(DIST_BUCKETS);
  const bucketCursor = new Int32Array(DIST_BUCKETS);
  const lastProj = new Float64Array(16);

  let lodVersion = cfg.initialLods ? 1 : 0;
  let lastLodVersion = -1;
  let lastAtlasVersion = -1;
  let lastAtlasReady = false;
  let hasRefreshed = false;
  let lastCamX = 0;
  let lastCamY = 0;
  let lastCamZ = 0;
  let lastFwdX = 0;
  let lastFwdY = 0;
  let lastFwdZ = -1;
  let lastUpX = 0;
  let lastUpY = 1;
  let lastUpZ = 0;
  let lastOccActive = 0;
  let lastOccHeroX = 0;
  let lastOccHeroY = 0;
  let lastOccHeroDepth = 0;
  let lastOccRadius = 0;
  let lastOccAspect = 0;
  let visible = 0;
  let disposed = false;

  const applyLods = (lods: readonly (readonly THREE.BufferGeometry[])[]): void => {
    if (disposed) return;
    let changedCaster = false;
    for (let ki = 0; ki < kindCount; ki += 1) {
      const set = lods[ki];
      if (!set || set.length === 0) continue;
      activeLevels[ki] = Math.min(maxLevels, Math.max(1, set.length));
      for (let lod = 0; lod < maxLevels; lod += 1) {
        const g = set[Math.min(lod, set.length - 1)]!;
        for (let occ = 0; occ < occVariants; occ += 1) {
          meshes[ki * slotStride + lod * occVariants + occ]!.geometry = g;
        }
      }
      if (shadowLodIndex >= 0 && set.length > shadowLodIndex) {
        const casterGeo = set[shadowLodIndex]!;
        if (singleExact) {
          const caster = casters[0];
          if (caster && caster.geometry !== casterGeo) {
            caster.geometry = casterGeo;
            changedCaster = true;
          }
        } else {
          const wantName = `${name}-${kinds[ki]!}-shadow`;
          const caster = casters.find((c) => c.name === wantName);
          if (caster && caster.geometry !== casterGeo) {
            caster.geometry = casterGeo;
            changedCaster = true;
          }
        }
      }
    }
    lodVersion += 1;
    if (changedCaster) refreshStillShadows();
  };

  if (cfg.initialLods && shadowLodIndex >= 0) {
    for (let ki = 0; ki < kindCount; ki += 1) {
      const set = cfg.initialLods[ki];
      if (!set || set.length <= shadowLodIndex) continue;
      const casterGeo = set[shadowLodIndex]!;
      if (singleExact) {
        if (casters[0]) casters[0].geometry = casterGeo;
      } else {
        const wantName = `${name}-${kinds[ki]!}-shadow`;
        const caster = casters.find((c) => c.name === wantName);
        if (caster) caster.geometry = casterGeo;
      }
    }
  } else if (cfg.loadLods) {
    void cfg.loadLods().then((built) => {
      if (!built || disposed) return;
      applyLods(built);
    }).catch(() => undefined);
  }

  const refresh = (camera: THREE.Camera): void => {
    camera.updateMatrixWorld();
    const mwe = camera.matrixWorld.elements;
    const camX = mwe[12]!;
    const camY = mwe[13]!;
    const camZ = mwe[14]!;
    if (impostorAtlas) {
      impostorAtlas.setCameraYaw(extractCameraYaw(camera, impostorAtlas.bakeYaw));
    }

    const fwdLen = Math.sqrt(mwe[8]! * mwe[8]! + mwe[9]! * mwe[9]! + mwe[10]! * mwe[10]!) || 1;
    const fwdX = -mwe[8]! / fwdLen;
    const fwdY = -mwe[9]! / fwdLen;
    const fwdZ = -mwe[10]! / fwdLen;
    const upLen = Math.sqrt(mwe[4]! * mwe[4]! + mwe[5]! * mwe[5]! + mwe[6]! * mwe[6]!) || 1;
    const upX = mwe[4]! / upLen;
    const upY = mwe[5]! / upLen;
    const upZ = mwe[6]! / upLen;
    const pe = camera.projectionMatrix.elements;

    const occHeroX = useOcclusion ? occlusionUniforms!.uTamLoOccHeroUv.value.x : 0;
    const occHeroY = useOcclusion ? occlusionUniforms!.uTamLoOccHeroUv.value.y : 0;
    const occHeroDepth = useOcclusion ? occlusionUniforms!.uTamLoOccHeroDepth.value : 0;
    const occRadius = useOcclusion ? occlusionUniforms!.uTamLoOccRadius.value : 0;
    const occAspect = useOcclusion ? occlusionUniforms!.uTamLoOccAspect.value : 1;
    const occActive =
      useOcclusion &&
      occlusionUniforms!.uTamLoOccEnabled.value > 0.5 &&
      occRadius > 1e-4 &&
      occAspect > 0 &&
      Number.isFinite(occHeroDepth)
        ? 1
        : 0;

    const atlasReady = Boolean(useImpostor && impostorAtlas?.isReady());
    const atlasVersion = impostorAtlas ? impostorAtlas.version : -1;

    let same =
      hasRefreshed &&
      lodVersion === lastLodVersion &&
      atlasVersion === lastAtlasVersion &&
      atlasReady === lastAtlasReady &&
      occActive === lastOccActive;
    if (same) {
      const dx = camX - lastCamX;
      const dy = camY - lastCamY;
      const dz = camZ - lastCamZ;
      if (dx * dx + dy * dy + dz * dz > REFRESH_MOVE_SQ) same = false;
    }
    if (same) {
      const fwdDot = fwdX * lastFwdX + fwdY * lastFwdY + fwdZ * lastFwdZ;
      const upDot = upX * lastUpX + upY * lastUpY + upZ * lastUpZ;
      if (fwdDot < REFRESH_COS_ANGLE || upDot < REFRESH_COS_ANGLE) same = false;
    }
    if (same && occActive === 1) {
      const duvX = occHeroX - lastOccHeroX;
      const duvY = occHeroY - lastOccHeroY;
      if (
        duvX * duvX + duvY * duvY > REFRESH_OCC_UV_EPS * REFRESH_OCC_UV_EPS ||
        Math.abs(occHeroDepth - lastOccHeroDepth) > REFRESH_OCC_DEPTH_EPS ||
        Math.abs(occRadius - lastOccRadius) > REFRESH_OCC_RADIUS_EPS ||
        Math.abs(occAspect - lastOccAspect) > 1e-4
      ) {
        same = false;
      }
    }
    if (same) {
      for (let k = 0; k < 16; k += 1) {
        if (pe[k] !== lastProj[k]) {
          same = false;
          break;
        }
      }
    }
    if (same) return;

    hasRefreshed = true;
    lastLodVersion = lodVersion;
    lastAtlasVersion = atlasVersion;
    lastAtlasReady = atlasReady;
    lastCamX = camX;
    lastCamY = camY;
    lastCamZ = camZ;
    lastFwdX = fwdX;
    lastFwdY = fwdY;
    lastFwdZ = fwdZ;
    lastUpX = upX;
    lastUpY = upY;
    lastUpZ = upZ;
    lastOccActive = occActive;
    lastOccHeroX = occHeroX;
    lastOccHeroY = occHeroY;
    lastOccHeroDepth = occHeroDepth;
    lastOccRadius = occRadius;
    lastOccAspect = occAspect;
    for (let k = 0; k < 16; k += 1) lastProj[k] = pe[k]!;

    if (impostorMat && impostorAtlas && atlasReady) {
      impostorMat.uniforms.uAtlas!.value = impostorAtlas.texture;
      impostorMat.uniforms.uBakeYaw!.value = impostorAtlas.bakeYaw;
    }

    _projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const pve = _projView.elements;
    _frustum.setFromProjectionMatrix(_projView);
    const mwi = camera.matrixWorldInverse.elements;
    const camNear = Math.max(0.05, (camera as THREE.PerspectiveCamera).near || 0.1);
    const sx = Math.abs(pe[0]!) * 0.5 * occAspect;
    const sy = Math.abs(pe[5]!) * 0.5;
    const sMax = sx > sy ? sx : sy;
    const occHeroDepthPad = occHeroDepth + REFRESH_OCC_DEPTH_EPS;
    const occRadiusPad = occRadius + REFRESH_OCC_UV_EPS;

    bucketCounts.fill(0);
    let visCount = 0;
    let impCount = 0;
    const bakeYaw = impostorAtlas ? impostorAtlas.bakeYaw : 0;

    for (let i = 0; i < n; i += 1) {
      const sOff = i * 4;
      const cx = spheres[sOff]!;
      const cy = spheres[sOff + 1]!;
      const cz = spheres[sOff + 2]!;
      const r = spheres[sOff + 3]!;
      const ddx = cx - camX;
      const ddy = cy - camY;
      const ddz = cz - camZ;
      const dist = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
      const pad = CULL_PAD_CONST + dist * CULL_PAD_DIST_RATIO;
      const rCull = r + pad;
      _tmpV.set(cx, cy, cz);
      if (!_frustum.intersectsSphere(_sphereScratch.set(_tmpV, rCull))) continue;

      const ki = kindIdx[i]!;
      let occ = 0;
      if (occActive === 1) {
        const vx = mwi[0]! * cx + mwi[4]! * cy + mwi[8]! * cz + mwi[12]!;
        const vy = mwi[1]! * cx + mwi[5]! * cy + mwi[9]! * cz + mwi[13]!;
        const vz = mwi[2]! * cx + mwi[6]! * cy + mwi[10]! * cz + mwi[14]!;
        const depth = -vz;
        const dMin = depth - rCull;
        if (dMin < occHeroDepthPad) {
          if (dMin <= camNear) {
            occ = 1;
          } else {
            const w = pve[3]! * cx + pve[7]! * cy + pve[11]! * cz + pve[15]!;
            if (w <= 0.001) {
              occ = 1;
            } else {
              const uvX = ((pve[0]! * cx + pve[4]! * cy + pve[8]! * cz + pve[12]!) / w) * 0.5 + 0.5;
              const uvY = ((pve[1]! * cx + pve[5]! * cy + pve[9]! * cz + pve[13]!) / w) * 0.5 + 0.5;
              const occDist = Math.hypot((uvX - occHeroX) * occAspect, uvY - occHeroY);
              // Exact conservative upper bound for off-axis perspective projection of padded sphere `rCull`.
              const shiftX = ((Math.abs(vx) * rCull) / (depth * dMin)) * sx;
              const shiftY = ((Math.abs(vy) * rCull) / (depth * dMin)) * sy;
              const screenR = (rCull / dMin) * sMax + Math.hypot(shiftX, shiftY);
              if (occDist <= (occRadiusPad + screenR) * OCC_MARGIN) {
                occ = 1;
              }
            }
          }
        }
      }

      if (
        useImpostor &&
        prevImpostor &&
        impostorAtlas &&
        impMats &&
        impSizes &&
        impCells &&
        impTints &&
        instanceBasePos &&
        instanceScales &&
        instanceRys &&
        shouldUseTreeImpostor(dist, prevImpostor[i] === 1, occ === 1, atlasReady, impostorDist, impostorHysteresis)
      ) {
        prevImpostor[i] = 1;
        prevLod[i] = 2;
        const bx = instanceBasePos[i * 3]!;
        const by = instanceBasePos[i * 3 + 1]!;
        const bz = instanceBasePos[i * 3 + 2]!;
        const sxz = instanceScales[i * 2]!;
        const syScale = instanceScales[i * 2 + 1]!;
        const toCamX = camX - bx;
        const toCamY = camY - cy;
        const toCamZ = camZ - bz;
        const d3 = Math.sqrt(toCamX * toCamX + toCamY * toCamY + toCamZ * toCamZ) || 1;
        const elevDeg = Math.asin(Math.max(-1, Math.min(1, toCamY / d3))) * RAD_TO_DEG;
        const elevIdx = pickImpostorElevIndex(elevDeg);
        const viewYaw = toCamX * toCamX + toCamZ * toCamZ > 1e-4 ? Math.atan2(toCamX, toCamZ) : bakeYaw;
        const ryIdx = pickImpostorRyIndex(instanceRys[i]!, viewYaw, bakeYaw);
        const frame = impostorAtlas.getFrame(ki, elevIdx);

        const mOff = impCount * 16;
        impMats[mOff + 12] = bx;
        impMats[mOff + 13] = by + frame.centerY * syScale;
        impMats[mOff + 14] = bz;

        const szOff = impCount * 2;
        impSizes[szOff] = frame.halfW * 2 * sxz;
        impSizes[szOff + 1] = frame.halfH * 2 * syScale;

        const clOff = impCount * 3;
        impCells[clOff] = impostorAtlasCol(elevIdx, ryIdx);
        impCells[clOff + 1] = ki;
        impCells[clOff + 2] = IMPOSTOR_ELEV_RADS[elevIdx];

        const tSrc = i * 3;
        impTints[clOff] = cols[tSrc]!;
        impTints[clOff + 1] = cols[tSrc + 1]!;
        impTints[clOff + 2] = cols[tSrc + 2]!;
        impCount += 1;
        continue;
      }

      const prevGeoLod = prevImpostor && prevImpostor[i] === 1 ? 2 : prevLod[i]!;
      if (prevImpostor) prevImpostor[i] = 0;
      const lod = pickDistanceLod(dist, prevGeoLod, thresholds, activeLevels[ki]!, hysteresis);
      prevLod[i] = lod;

      const bucket = dist >= DIST_BUCKETS - 1 ? DIST_BUCKETS - 1 : dist <= 0 ? 0 : dist | 0;
      visIdx[visCount] = i;
      visSlot[visCount] = ki * slotStride + lod * occVariants + occ;
      visBucket[visCount] = bucket;
      bucketCounts[bucket] = bucketCounts[bucket]! + 1;
      visCount += 1;
    }

    // Counting-bucket scatter in ascending camera-distance order (O(N + B), zero allocations).
    let running = 0;
    for (let b = 0; b < DIST_BUCKETS; b += 1) {
      bucketCursor[b] = running;
      running += bucketCounts[b]!;
    }
    for (let k = 0; k < visCount; k += 1) {
      const b = visBucket[k]!;
      const dst = bucketCursor[b]!;
      bucketCursor[b] = dst + 1;
      sortedIdx[dst] = visIdx[k]!;
      sortedSlot[dst] = visSlot[k]!;
    }

    counts.fill(0);
    for (let k = 0; k < visCount; k += 1) {
      const slot = sortedSlot[k]!;
      const i = sortedIdx[k]!;
      const c = counts[slot]!;
      counts[slot] = c + 1;
      const mesh = meshes[slot]!;
      const mDst = mesh.instanceMatrix.array as Float32Array;
      const mBaseDst = c * 16;
      const mBaseSrc = i * 16;
      mDst[mBaseDst] = mats[mBaseSrc]!;
      mDst[mBaseDst + 1] = mats[mBaseSrc + 1]!;
      mDst[mBaseDst + 2] = mats[mBaseSrc + 2]!;
      mDst[mBaseDst + 3] = mats[mBaseSrc + 3]!;
      mDst[mBaseDst + 4] = mats[mBaseSrc + 4]!;
      mDst[mBaseDst + 5] = mats[mBaseSrc + 5]!;
      mDst[mBaseDst + 6] = mats[mBaseSrc + 6]!;
      mDst[mBaseDst + 7] = mats[mBaseSrc + 7]!;
      mDst[mBaseDst + 8] = mats[mBaseSrc + 8]!;
      mDst[mBaseDst + 9] = mats[mBaseSrc + 9]!;
      mDst[mBaseDst + 10] = mats[mBaseSrc + 10]!;
      mDst[mBaseDst + 11] = mats[mBaseSrc + 11]!;
      mDst[mBaseDst + 12] = mats[mBaseSrc + 12]!;
      mDst[mBaseDst + 13] = mats[mBaseSrc + 13]!;
      mDst[mBaseDst + 14] = mats[mBaseSrc + 14]!;
      mDst[mBaseDst + 15] = mats[mBaseSrc + 15]!;
      const cDst = mesh.instanceColor!.array as Float32Array;
      const cBaseDst = c * 3;
      const cBaseSrc = i * 3;
      cDst[cBaseDst] = cols[cBaseSrc]!;
      cDst[cBaseDst + 1] = cols[cBaseSrc + 1]!;
      cDst[cBaseDst + 2] = cols[cBaseSrc + 2]!;
    }

    visible = visCount + impCount;
    for (let slot = 0; slot < meshes.length; slot += 1) {
      const mesh = meshes[slot]!;
      const c = counts[slot]!;
      mesh.count = c;
      if (c === 0) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, c * 16);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.clearUpdateRanges();
      mesh.instanceColor!.addUpdateRange(0, c * 3);
      mesh.instanceColor!.needsUpdate = true;
    }

    if (impostorMesh && impSizeAttr && impCellAttr && impTintAttr) {
      impostorMesh.count = impCount;
      if (impCount === 0) {
        impostorMesh.visible = false;
      } else {
        impostorMesh.visible = true;
        impostorMesh.instanceMatrix.clearUpdateRanges();
        impostorMesh.instanceMatrix.addUpdateRange(0, impCount * 16);
        impostorMesh.instanceMatrix.needsUpdate = true;
        impSizeAttr.clearUpdateRanges();
        impSizeAttr.addUpdateRange(0, impCount * 2);
        impSizeAttr.needsUpdate = true;
        impCellAttr.clearUpdateRanges();
        impCellAttr.addUpdateRange(0, impCount * 3);
        impCellAttr.needsUpdate = true;
        impTintAttr.clearUpdateRanges();
        impTintAttr.addUpdateRange(0, impCount * 3);
        impTintAttr.needsUpdate = true;
      }
    }
  };

  // Skip shadow/ortho/cube cameras so the live shadow pass never clobbers the main camera's frustum-packed buffers.
  refreshDriver.update = (camera: THREE.Camera): void => {
    if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
    refresh(camera);
  };

  return {
    group,
    instanceCount: n,
    visibleCount: () => visible,
    refresh,
    meshes,
    impostorMesh,
    dispose(): void {
      disposed = true;
      for (const m of meshes) m.dispose();
      for (const m of casters) m.dispose();
      impostorMesh?.dispose();
      impostorGeo?.dispose();
      impostorMat?.dispose();
      ownedShadowMat?.dispose();
    },
  };
}

export type TamLoTreeMaterialInput = THREE.Material | readonly THREE.Material[];

export interface TamLoTreeFieldOptions {
  /** Identical materials WITH `attachTamLoOcclusionToMaterial` (per kind, or per kind per LOD). Omit when occlusion is unused. */
  readonly occlusionMaterials?: Readonly<Record<TamLoTreeKind, TamLoTreeMaterialInput>>;
  /** Live occlusion uniforms (must be provided with `occlusionMaterials`). */
  readonly occlusionUniforms?: TamLoOcclusionUniforms;
  /** Optional externally owned shadow-only material (not disposed by field.dispose()). */
  readonly shadowMaterial?: THREE.Material;
  /** Optional distance LOD threshold override. */
  readonly thresholds?: TamLoFieldLodThresholds;
  /** Optional pre-built LOD geometries per kind (overrides `model.lods`; used synchronously). */
  readonly initialLods?: Readonly<Record<TamLoTreeKind, readonly THREE.BufferGeometry[]>>;
  /** Optional async LOD loader override (`null` disables async loading). */
  readonly loadLods?: (() => Promise<Readonly<Record<TamLoTreeKind, readonly THREE.BufferGeometry[]>> | null>) | null;
  /** Optional impostor billboard atlas for distant non-occluding trees. */
  readonly impostorAtlas?: TamLoTreeImpostorAtlas;
  readonly impostorDist?: number;
  readonly impostorHysteresis?: number;
  /** Optional fog-of-war uniforms attached to the impostor material (omitted for `outer-meadow-tree`). */
  readonly impostorFogUniforms?: TamLoFogUniforms;
}

function toMaterialList(input: TamLoTreeMaterialInput): readonly THREE.Material[] {
  return Array.isArray(input) ? input : [input as THREE.Material];
}

/**
 * All trees of one place as LOD-split, front-to-back ordered InstancedMeshes per model (with optional occlusion split).
 */
export function createTamLoTreeField(
  models: TamLoTreeModels,
  trees: readonly TamLoTreeInstance[],
  materials: Readonly<Record<TamLoTreeKind, TamLoTreeMaterialInput>>,
  name: string,
  options?: TamLoTreeFieldOptions,
): TamLoTreeField {
  const n = trees.length;
  const kindIdx = new Uint8Array(n);
  const mats = new Float32Array(n * 16);
  const cols = new Float32Array(n * 3);
  const spheres = new Float32Array(n * 4);
  const instanceScales = options?.impostorAtlas ? new Float32Array(n * 2) : undefined;
  const instanceBasePos = options?.impostorAtlas ? new Float32Array(n * 3) : undefined;
  const instanceRys = options?.impostorAtlas ? new Float32Array(n) : undefined;
  const dummy = new THREE.Object3D();

  for (let i = 0; i < n; i += 1) {
    const t = trees[i]!;
    const ki = TAM_LO_TREE_KINDS.indexOf(t.kind);
    kindIdx[i] = ki;
    const model = models[t.kind];
    const sxz = t.radius / model.crownRadius;
    const sy = sxz * Math.max(0.8, Math.min(1.25, Math.sqrt(t.heightScale)));
    if (instanceScales && instanceBasePos && instanceRys) {
      instanceScales[i * 2] = sxz;
      instanceScales[i * 2 + 1] = sy;
      instanceBasePos[i * 3] = t.x;
      instanceBasePos[i * 3 + 1] = t.y;
      instanceBasePos[i * 3 + 2] = t.z;
      instanceRys[i] = t.ry;
    }
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, t.ry, 0);
    dummy.scale.set(sxz, sy, sxz);
    dummy.updateMatrix();
    dummy.matrix.toArray(mats, i * 16);
    cols[i * 3] = t.tint.r;
    cols[i * 3 + 1] = t.tint.g;
    cols[i * 3 + 2] = t.tint.b;
    if (!model.geometry.boundingSphere) model.geometry.computeBoundingSphere();
    const bs = model.geometry.boundingSphere!;
    _tmpV.copy(bs.center).applyMatrix4(dummy.matrix);
    spheres[i * 4] = _tmpV.x;
    spheres[i * 4 + 1] = _tmpV.y;
    spheres[i * 4 + 2] = _tmpV.z;
    spheres[i * 4 + 3] = bs.radius * Math.max(sxz, sy) * 1.05;
  }

  const baseGeometries = TAM_LO_TREE_KINDS.map((k) => models[k].geometry);
  const solidMaterials = TAM_LO_TREE_KINDS.map((k) => toMaterialList(materials[k]));
  const occlusionMaterials = options?.occlusionMaterials
    ? TAM_LO_TREE_KINDS.map((k) => toMaterialList(options.occlusionMaterials![k]))
    : undefined;
  const initialLods = options?.initialLods
    ? TAM_LO_TREE_KINDS.map((k) => options.initialLods![k])
    : options?.loadLods
      ? undefined
      : TAM_LO_TREE_KINDS.map((k) => {
          const model = models[k];
          return model.lods ? [model.geometry, model.lods[0].geometry, model.lods[1].geometry] : [model.geometry];
        });
  const loadLods =
    options?.loadLods
      ? async () => {
          const built = await options.loadLods!();
          return built ? TAM_LO_TREE_KINDS.map((k) => built[k]) : null;
        }
      : undefined;

  return createTamLoInstancedField({
    name,
    kinds: TAM_LO_TREE_KINDS,
    baseGeometries,
    solidMaterials,
    occlusionMaterials,
    occlusionUniforms: options?.occlusionUniforms,
    kindIdx,
    mats,
    cols,
    spheres,
    thresholds: options?.thresholds ?? getTamLoTreeLodThresholds(),
    hysteresis: TAM_LO_TREE_LOD_HYSTERESIS,
    maxLevels: TAM_LO_TREE_LOD_RATIOS.length,
    casterMode: 'per-kind-shadow',
    shadowMaterial: options?.shadowMaterial,
    initialLods,
    loadLods,
    shadowLodIndex: 1,
    impostorAtlas: options?.impostorAtlas,
    impostorDist: options?.impostorDist,
    impostorHysteresis: options?.impostorHysteresis,
    impostorFogUniforms: options?.impostorFogUniforms,
    instanceScales,
    instanceBasePos,
    instanceRys,
  });
}
