import { markShadowOnly } from '../shadows';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadGlb } from '../deviceTier';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assetUrl } from '../../assetUrl';
import { getTextureMaxAnisotropy } from '../texgen';

/**
 * Task 32: the six Hunyuan-made trees (`public/models/tl-cay-*.glb`, <= 1 500 tris, one mesh + one 512px texture,
 * trunk base at (0,0,0), +Y up) that replace the code-built cones / lobes in the Tam Lo arena and its outer backdrop.
 * Placement data (position, canopy radius, height scale) is unchanged; only the drawn shape differs.
 */
export type TamLoTreeKind = 'thong' | 'thongNon' | 'phongDo' | 'nganHanh' | 'lieu' | 'bui';

export const TAM_LO_TREE_KINDS: readonly TamLoTreeKind[] = ['thong', 'thongNon', 'phongDo', 'nganHanh', 'lieu', 'bui'];

const TREE_URLS: Readonly<Record<TamLoTreeKind, string>> = {
  thong: '/models/tl-cay-thong.glb',
  thongNon: '/models/tl-cay-thong-non.glb',
  phongDo: '/models/tl-cay-phong-do.glb',
  nganHanh: '/models/tl-cay-ngan-hanh.glb',
  lieu: '/models/tl-cay-lieu.glb',
  bui: '/models/tl-cay-bui.glb',
};

export interface TamLoTreeModel {
  readonly geometry: THREE.BufferGeometry;
  readonly map: THREE.Texture;
  /** Horizontal radius containing ~90% of the vertices (stray branches excluded): the "canopy radius" of the unscaled model. */
  readonly crownRadius: number;
  readonly height: number;
}

export type TamLoTreeModels = Readonly<Record<TamLoTreeKind, TamLoTreeModel>>;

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

async function loadOne(loader: GLTFLoader, kind: TamLoTreeKind): Promise<TamLoTreeModel> {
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
  map.anisotropy = Math.min(4, getTextureMaxAnisotropy());
  map.needsUpdate = true;
  const geometry = m.geometry;
  m.updateMatrixWorld(true);
  if (!m.matrixWorld.equals(new THREE.Matrix4())) geometry.applyMatrix4(m.matrixWorld);
  return { geometry, map, ...measureCrownRadius(geometry) };
}

/** Loads (once) all six tree models. Resolves `null` when any is missing / not loadable (callers keep the code-built trees). */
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

export interface TamLoTreeField {
  readonly group: THREE.Group;
  readonly instanceCount: number;
  /** Number of instances drawn by the last refresh (inside the camera frustum). */
  visibleCount(): number;
  dispose(): void;
}

const _frustum = new THREE.Frustum();
const _projView = new THREE.Matrix4();
const _tmpV = new THREE.Vector3();
const _sphereScratch = new THREE.Sphere();

/**
 * All trees of one place as one InstancedMesh per model. Every frame (from the first mesh's onBeforeRender, which gets the
 * real camera) only the instances whose bounding sphere is inside the camera frustum are packed into the instance
 * buffers, so off-screen trees cost nothing (a plain InstancedMesh draws every instance whenever its bounding sphere,
 * which covers the whole map, is visible).
 */
export function createTamLoTreeField(
  models: TamLoTreeModels,
  trees: readonly TamLoTreeInstance[],
  materials: Readonly<Record<TamLoTreeKind, THREE.Material>>,
  name: string,
): TamLoTreeField {
  const n = trees.length;
  const kindIdx = new Uint8Array(n);
  const mats = new Float32Array(n * 16);
  const cols = new Float32Array(n * 3);
  const spheres = new Float32Array(n * 4);
  const perKind = new Array<number>(TAM_LO_TREE_KINDS.length).fill(0);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < n; i += 1) {
    const t = trees[i]!;
    const ki = TAM_LO_TREE_KINDS.indexOf(t.kind);
    kindIdx[i] = ki;
    perKind[ki] = perKind[ki]! + 1;
    const model = models[t.kind];
    const sxz = t.radius / model.crownRadius;
    const sy = sxz * Math.max(0.8, Math.min(1.25, Math.sqrt(t.heightScale)));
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

  const group = new THREE.Group();
  group.name = name;
  const meshes: THREE.InstancedMesh[] = [];
  const casters: THREE.InstancedMesh[] = [];
  const shadowOnlyMat = new THREE.MeshBasicMaterial();
  const counts = new Int32Array(TAM_LO_TREE_KINDS.length);
  TAM_LO_TREE_KINDS.forEach((kind, ki) => {
    const cap = Math.max(1, perKind[ki]!);
    const m = new THREE.InstancedMesh(models[kind].geometry, materials[kind], cap);
    m.name = `${name}-${kind}`;
    m.receiveShadow = true;
    m.frustumCulled = false;
    m.count = 0;
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    meshes.push(m);
    group.add(m);
  });

  // The meshes above only hold the trees in the picture; the shadows are drawn once for the whole forest.
  TAM_LO_TREE_KINDS.forEach((kind, ki) => {
    const list: number[] = [];
    for (let i = 0; i < n; i += 1) if (kindIdx[i] === ki) list.push(i);
    if (list.length === 0) return;
    const m = new THREE.InstancedMesh(models[kind].geometry, shadowOnlyMat, list.length);
    m.name = `${name}-${kind}-shadow`;
    list.forEach((i, k) => (m.instanceMatrix.array as Float32Array).set(mats.subarray(i * 16, i * 16 + 16), k * 16));
    markShadowOnly(m);
    casters.push(m);
    group.add(m);
  });

  let visible = 0;
  let lastKey = '';
  const refresh = (camera: THREE.Camera): void => {
    camera.updateMatrixWorld();
    _projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const e = _projView.elements;
    const key = `${e[0]},${e[1]},${e[2]},${e[3]},${e[4]},${e[5]},${e[8]},${e[9]},${e[12]},${e[13]},${e[14]},${e[15]}`;
    if (key === lastKey) return;
    lastKey = key;
    _frustum.setFromProjectionMatrix(_projView);
    counts.fill(0);
    visible = 0;
    for (let i = 0; i < n; i += 1) {
      _tmpV.set(spheres[i * 4]!, spheres[i * 4 + 1]!, spheres[i * 4 + 2]!);
      if (!_frustum.intersectsSphere(_sphereScratch.set(_tmpV, spheres[i * 4 + 3]!))) continue;
      const ki = kindIdx[i]!;
      const c = counts[ki]!;
      counts[ki] = c + 1;
      const mesh = meshes[ki]!;
      (mesh.instanceMatrix.array as Float32Array).set(mats.subarray(i * 16, i * 16 + 16), c * 16);
      (mesh.instanceColor!.array as Float32Array).set(cols.subarray(i * 3, i * 3 + 3), c * 3);
      visible += 1;
    }
    for (let ki = 0; ki < meshes.length; ki += 1) {
      const mesh = meshes[ki]!;
      const c = counts[ki]!;
      mesh.count = c;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, Math.max(1, c) * 16);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.clearUpdateRanges();
      mesh.instanceColor!.addUpdateRange(0, Math.max(1, c) * 3);
      mesh.instanceColor!.needsUpdate = true;
    }
  };
  for (const m of meshes) {
    m.onBeforeRender = (_r, _s, camera) => refresh(camera);
  }

  return {
    group,
    instanceCount: n,
    visibleCount: () => visible,
    dispose(): void {
      for (const m of meshes) m.dispose();
      for (const m of casters) m.dispose();
      shadowOnlyMat.dispose();
    },
  };
}
