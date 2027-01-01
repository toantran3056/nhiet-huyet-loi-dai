import { applyTeamColor } from './teamColors';
import { assetUrl } from '../../assetUrl';
import { SIM_TICK_RATE } from '../../sim/config';
import { CHUONG_SKILL, DAO_PHAP_SKILL } from '../../sim/skills';
import * as THREE from 'three';
import { getMeshLods, PROP_LOD_RATIOS, type MeshLodSet } from './lod';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadGlb } from '../deviceTier';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinnedScene } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { getTextureMaxAnisotropy } from '../texgen';
import {
  parseRetargetedClipBundle,
  parseRetargetedClipJson,
  rescaleClipDuration,
  getClipUserData,
  setClipUserData,
  type CharacterAnimName,
  type ParsedRetargetedClipBundle,
  type PhongLoiSourceClipName,
  type WeaponDirTrack,
} from './anims';
import {
  GRIP_RIGHT_LOCAL_Y,
  buildCharacterRigFromSkeleton,
  calibrateHandGripAnchorsFromMesh,
  updateRigShaftRadius,
  type CharacterRig,
} from './rig';
import {
  getCharacterEnvMap,
  getCharacterTextureBundle,
  type CharacterTextureBundle,
  type CharacterVariant,
} from './textures';
import {
  getCharacterModelConfig,
  getGripMode,
  HELD_GRIP_TARGET_RADIUS,
  type CharacterModelConfig,
  type GripMode,
} from './characterModels';
import {
  applyWeaponHeadGemBloom,
  createBackWeaponArray,
  createLongNguyetKich,
  type BackWeaponArrayHandle,
  type LongNguyetKichHandle,
  type WeaponMeshAssets,
  WEAPON_BLADE_BASE_LOCAL_Y,
  WEAPON_HEAD_CENTER_LOCAL_Y,
} from './weapon';

export interface CharacterModelStats {
  readonly drawCalls: number;
  readonly solidDrawCalls: number;
  readonly outlineDrawCalls: number;
  readonly triangles: number;
  readonly solidTriangles: number;
  readonly outlineTriangles: number;
  readonly boneCount: number;
  readonly generationMs: number;
}

/** Weapon-dependent VFX anchors in `weapon` bone local space. */
export interface CharacterWeaponFx {
  /** Blade trail only for characters that hold a weapon. */
  readonly trail: boolean;
  readonly bladeBaseLocalY: number;
  readonly headCenterLocalY: number;
  /** Spear silhouette afterimage ghost (Thương Khách only). */
  readonly spearGhost: boolean;
}

export interface CharacterModelHandle {
  readonly group: THREE.Group;
  /** Defaults (when omitted, e.g. in test doubles): `thietThuong`, `twoHand`, spear FX. */
  readonly characterId?: string;
  readonly gripMode?: GripMode;
  readonly weaponFx?: CharacterWeaponFx;
  readonly variant: CharacterVariant;
  readonly rig: CharacterRig;
  readonly weapon: LongNguyetKichHandle;
  readonly backWeapons: BackWeaponArrayHandle;
  readonly weaponTip: THREE.Object3D;
  readonly defaultOverrideClips?: Partial<Record<CharacterAnimName, THREE.AnimationClip>>;
  /** 16f F5 Kinh Công sprint clip used in place of `run` while the buff is active (optional: missing = plain run). */
  readonly kinhCongRunClip?: THREE.AnimationClip;
  readonly defaultPhongLoiSourceClips?: Partial<
    Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle>
  >;
  readonly stats: CharacterModelStats;
  /** Switches the body mesh's triangle level (0 = full). Optional so test doubles need not implement it. */
  setBodyLod?(level: number): void;
  /** Number of available body LOD levels (1 when simplification is unavailable). */
  readonly bodyLodLevels?: number;
  /** False until the body has been drawn for the first time (its textures reach the GPU then, while the match is still loading). */
  drawnOnce?(): boolean;
  dispose(): void;
}

export interface CreateCharacterModelOptions {
  /** Character registry id (default `thietThuong`); selects body GLB + held weapons. */
  characterId?: string;
  variant?: CharacterVariant;
  glbUrl?: string;
  glbBuffer?: ArrayBuffer;
  weaponHeadUrl?: string;
  weaponHeadBuffer?: ArrayBuffer;
  weaponPommelUrl?: string;
  weaponPommelBuffer?: ArrayBuffer;
  weaponAssets?: WeaponMeshAssets;
  showEdgeDebug?: boolean;
  skipMixamoAnims?: boolean;
}

const DEFAULT_CHARACTER_GLB_URL = assetUrl('/models/thiet-thuong.glb');
const DEFAULT_WEAPON_HEAD_GLB_URL = assetUrl('/models/weapon-head.glb');
const DEFAULT_WEAPON_POMMEL_GLB_URL = assetUrl('/models/weapon-pommel.glb');
const MIXAMO_RUNTIME_CLIPS: ReadonlyArray<
  readonly [Extract<CharacterAnimName, 'idle' | 'run' | 'normal' | 'victory'>, string, boolean]
> = [
  ['idle', assetUrl('/anims/idle.json'), true],
  ['run', assetUrl('/anims/run.json'), true],
  ['normal', assetUrl('/anims/normal.json'), false],
  ['victory', assetUrl('/anims/victory.json'), true],
];
const PHONG_LOI_SOURCE_URLS: ReadonlyArray<readonly [PhongLoiSourceClipName, string]> = [
  ['stance_charge', assetUrl('/anims/stance_charge.json')],
  ['dash_stab', assetUrl('/anims/dash_stab.json')],
  ['spin_slash', assetUrl('/anims/spin_slash.json')],
  ['low_sweep', assetUrl('/anims/low_sweep.json')],
  ['jump_attack', assetUrl('/anims/jump_attack.json')],
  ['back_flip', assetUrl('/anims/back_flip.json')],
];

interface LoadedMixamoClipsResult {
  /** 16f Kinh Công run clip, arms stripped (procedural weapon arms) / arms kept (own-mocap characters). */
  kinhCongStrip?: THREE.AnimationClip;
  kinhCongKeep?: THREE.AnimationClip;
  overrideClips: Partial<Record<CharacterAnimName, THREE.AnimationClip>>;
  phongLoiSourceClips: Partial<Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle>>;
}

const gltfCache = new Map<string, Promise<GLTF>>();
let mixamoClipsPromise: Promise<LoadedMixamoClipsResult> | null = null;

function loadDefaultMixamoClips(): Promise<LoadedMixamoClipsResult> {
  if (typeof fetch !== 'function') {
    return Promise.resolve({ overrideClips: {}, phongLoiSourceClips: {} });
  }
  if (!mixamoClipsPromise) {
    mixamoClipsPromise = (async () => {
      const overrideClips: Partial<Record<CharacterAnimName, THREE.AnimationClip>> = {};
      const phongLoiSourceClips: Partial<
        Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle>
      > = {};
      await Promise.all([
        ...MIXAMO_RUNTIME_CLIPS.map(async ([animName, url, stripArms]) => {
          try {
            const resp = await fetch(url);
            if (!resp.ok) return;
            const json = (await resp.json()) as Record<string, unknown>;
            overrideClips[animName] = parseRetargetedClipJson(json, stripArms);
          } catch {
            // Fall back gracefully to procedural clip if static anim JSON is unavailable
          }
        }),
        ...PHONG_LOI_SOURCE_URLS.map(async ([srcName, url]) => {
          try {
            const resp = await fetch(url);
            if (!resp.ok) return;
            const json = (await resp.json()) as Record<string, unknown>;
            phongLoiSourceClips[srcName] = parseRetargetedClipBundle(json, true);
          } catch {
            // Fall back gracefully if sub-clip is unavailable
          }
        }),
      ]);
      let kinhCongStrip: THREE.AnimationClip | undefined;
      let kinhCongKeep: THREE.AnimationClip | undefined;
      try {
        const resp = await fetch(assetUrl('/anims/kinhCong.json'));
        if (resp.ok) {
          const json = (await resp.json()) as Record<string, unknown>;
          kinhCongStrip = parseRetargetedClipJson(json, true);
          kinhCongKeep = parseRetargetedClipJson(json, false);
          setClipUserData(kinhCongKeep, { keepArms: true });
        }
      } catch {
        // Kinh Công keeps the normal run clip when its asset is unavailable
      }
      return { overrideClips, phongLoiSourceClips, kinhCongStrip, kinhCongKeep };
    })();
  }
  return mixamoClipsPromise;
}

const charClipsCache = new Map<string, Promise<Partial<Record<CharacterAnimName, THREE.AnimationClip>>>>();
const sharedBodyMaterialCache = new Map<string, THREE.MeshStandardMaterial>();

function scaleClipHipsPositionTracks(clip: THREE.AnimationClip, scale: number): void {
  if (Math.abs(scale - 1) < 1e-5) return;
  for (const track of clip.tracks) {
    if (track.name === 'hips.position' || track.name.endsWith('.hips.position')) {
      const vals = track.values;
      for (let i = 0; i < vals.length; i += 1) {
        vals[i] = vals[i]! * scale;
      }
    }
  }
}

/** Character-specific clips (own arms kept); missing files are skipped so shared clips apply. */
function loadCharacterClips(cfg: CharacterModelConfig): Promise<Partial<Record<CharacterAnimName, THREE.AnimationClip>>> {
  if (typeof fetch !== 'function' || cfg.anims.length === 0) return Promise.resolve({});
  let p = charClipsCache.get(cfg.id);
  if (!p) {
    p = (async () => {
      const out: Partial<Record<CharacterAnimName, THREE.AnimationClip>> = {};
      await Promise.all(
        cfg.anims.map(async ([animName, url]) => {
          try {
            const resp = await fetch(url);
            if (!resp.ok) return;
            const json = (await resp.json()) as Record<string, unknown>;
            const parsed = parseRetargetedClipJson(json, false);
            // 16n: one JSON file may back two anim names (Bách Phong F1/F2). The mixer caches actions by clip uuid,
            // so both names would share one action and playing one stops the other; rebuild so each clip has its own uuid.
            const clonedTracks = parsed.tracks.map((tr) => tr.clone());
            const clip = new THREE.AnimationClip(parsed.name, parsed.duration, clonedTracks, parsed.blendMode);
            if (cfg.clipPosScale && cfg.clipPosScale !== 1) {
              scaleClipHipsPositionTracks(clip, cfg.clipPosScale);
            }
            setClipUserData(clip, getClipUserData(parsed));
            if (animName === 'daoPhap') {
              rescaleClipDuration(clip, DAO_PHAP_SKILL.duration / SIM_TICK_RATE);
            } else if (animName === 'chuong') {
              rescaleClipDuration(clip, CHUONG_SKILL.duration / SIM_TICK_RATE);
            }
            const meta = (json.meta ?? {}) as { rootOffset?: { x: number[]; z: number[] }; weaponDir?: WeaponDirTrack };
            setClipUserData(clip, {
              keepArms: true,
              ...(meta.rootOffset ? { rootOffset: meta.rootOffset } : {}),
              ...(meta.weaponDir ? { weaponDir: meta.weaponDir } : {}),
            });
            out[animName] = clip;
          } catch {
            // missing / unreadable clip: shared fallback
          }
        })
      );
      return out;
    })();
    charClipsCache.set(cfg.id, p);
  }
  return p;
}

function countGeoTris(geo: THREE.BufferGeometry): number {
  if (geo.index) return Math.round(geo.index.count / 3);
  const pos = geo.getAttribute('position');
  return pos ? Math.round(pos.count / 3) : 0;
}

async function createConfiguredLoader(): Promise<GLTFLoader> {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

async function loadGltfAsset(
  glbUrl: string,
  glbBuffer?: ArrayBuffer
): Promise<GLTF> {
  if (glbBuffer) {
    const loader = await createConfiguredLoader();
    return loader.parseAsync(glbBuffer, '');
  }
  let cached = gltfCache.get(glbUrl);
  if (!cached) {
    cached = (async () => {
      try {
        const loader = await createConfiguredLoader();
        return await loadGlb(loader, glbUrl);
      } catch (err) {
        gltfCache.delete(glbUrl);
        throw err;
      }
    })();
    gltfCache.set(glbUrl, cached);
  }
  return cached;
}

/** 92: Load a weapon GLB through the shared `gltfCache` and return its uncloned BufferGeometry (no texture duplication). */
export async function loadSharedWeaponGeometry(glbUrl: string): Promise<THREE.BufferGeometry | null> {
  try {
    const gltf = await loadGltfAsset(glbUrl);
    return extractFirstMesh(gltf, glbUrl).geometry;
  } catch {
    return null;
  }
}

function configureStandardPbrMaterial(
  srcMat: THREE.Material,
  textures: CharacterTextureBundle,
  envMapIntensity: number,
  metalnessOverride = 0.72
): THREE.MeshStandardMaterial {
  const mat =
    srcMat instanceof THREE.MeshStandardMaterial
      ? srcMat.clone()
      : new THREE.MeshStandardMaterial();

  const aniso = getTextureMaxAnisotropy();
  for (const tex of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.emissiveMap]) {
    if (tex) {
      tex.anisotropy = aniso;
    }
  }

  mat.envMap = textures.envMap;
  mat.envMapIntensity = envMapIntensity;
  mat.normalScale.set(1.0, 1.0);
  mat.side = THREE.FrontSide;
  if (envMapIntensity > 1.2) {
    mat.metalness = metalnessOverride;
  }
  return mat;
}

const slimGripCache = new Map<string, THREE.BufferGeometry>();

/**
 * Returns `geo` with the handle span `[y0, y1]` (mesh-local) pulled radially toward the blade axis so its
 * world radius (after `scaleXZ`) is about `HELD_GRIP_TARGET_RADIUS`; 1.5cm smooth blend at both ends so the
 * guard and pommel keep their shape. Cached per source geometry + span so every model shares one copy (and its LODs).
 */
function slimGripGeometry(geo: THREE.BufferGeometry, span: readonly [number, number], scaleXZ: number): THREE.BufferGeometry {
  const key = `${geo.uuid}:${span[0]}:${span[1]}:${scaleXZ}`;
  const hit = slimGripCache.get(key);
  if (hit) return hit;
  const out = geo.clone();
  const pos = out.getAttribute('position') as THREE.BufferAttribute;
  const [y0, y1] = span;
  const radii: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y >= y0 && y <= y1) radii.push(Math.hypot(pos.getX(i), pos.getZ(i)));
  }
  if (radii.length < 8) {
    slimGripCache.set(key, geo);
    return geo;
  }
  radii.sort((a, b) => a - b);
  // Outer skin of the handle (the 85th percentile ignores the few wrap/bead vertices that stick out further).
  const handleR = radii[Math.floor(radii.length * 0.85)]! * scaleXZ;
  const k = Math.min(1, HELD_GRIP_TARGET_RADIUS / Math.max(1e-4, handleR));
  if (k >= 0.98) {
    slimGripCache.set(key, geo);
    return geo;
  }
  const blend = 0.015;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const d = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
    if (d >= blend) continue;
    const t = d / blend;
    const w = 1 - t * t * (3 - 2 * t);
    const f = 1 + (k - 1) * w;
    pos.setX(i, pos.getX(i) * f);
    pos.setZ(i, pos.getZ(i) * f);
  }
  pos.needsUpdate = true;
  out.computeBoundingBox();
  out.computeBoundingSphere();
  slimGripCache.set(key, out);
  return out;
}

function extractFirstMesh(gltf: GLTF, label: string): THREE.Mesh {
  let found: THREE.Mesh | null = null;
  gltf.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !found) {
      found = obj;
    }
  });
  if (!found) {
    throw new Error(`Invalid weapon GLB (${label}): missing Mesh.`);
  }
  return found;
}

/**
 * Extracts `WeaponMeshAssets` from loaded head & pommel GLTFs with configured PBR materials.
 */
export function buildWeaponAssetsFromGltfs(
  headGltf: GLTF,
  pommelGltf: GLTF,
  textures: CharacterTextureBundle
): WeaponMeshAssets {
  const headMesh = extractFirstMesh(headGltf, 'weapon-head');
  const pommelMesh = extractFirstMesh(pommelGltf, 'weapon-pommel');

  const srcHeadMat = Array.isArray(headMesh.material)
    ? headMesh.material[0]!
    : headMesh.material;
  const srcPomMat = Array.isArray(pommelMesh.material)
    ? pommelMesh.material[0]!
    : pommelMesh.material;

  const headMaterial = configureStandardPbrMaterial(srcHeadMat, textures, 1.55, 0.94);
  applyWeaponHeadGemBloom(headMaterial);

  return {
    headGeometry: headMesh.geometry,
    headMaterial,
    pommelGeometry: pommelMesh.geometry,
    pommelMaterial: configureStandardPbrMaterial(srcPomMat, textures, 1.60, 0.72),
  };
}

const EMPTY_BACK_WEAPONS = (): BackWeaponArrayHandle => ({
  backGroup: new THREE.Group(),
  meshes: [],
  solidTriangles: 0,
  outlineTriangles: 0,
  dispose(): void {},
});

interface HeldWeaponsBuild {
  readonly weapon: LongNguyetKichHandle;
  readonly fx: CharacterWeaponFx;
  readonly leftGroups: THREE.Group[];
  dispose(): void;
}

/**
 * Builds 0/1/2 hand-held weapons from baked GLBs (origin = grip centre, blade along +Y).
 * The right-hand weapon rides on the `weapon` bone (pinned to the fist by the arm IK at `GRIP_RIGHT_LOCAL_Y`);
 * a left-hand weapon is mounted on `hand_L` at the calibrated fist anchor.
 */
function buildHeldWeapons(
  rig: CharacterRig,
  textures: CharacterTextureBundle,
  cfg: CharacterModelConfig,
  gltfs: readonly (GLTF | null)[],
  variant: CharacterVariant
): HeldWeaponsBuild {
  const weaponGroup = new THREE.Group();
  weaponGroup.name = 'held-weapons';
  rig.boneMap.weapon.add(weaponGroup);
  const weaponTip = new THREE.Object3D();
  weaponTip.name = 'weaponTip';
  weaponGroup.add(weaponTip);

  const meshes: THREE.Object3D[] = [];
  const mats: THREE.MeshStandardMaterial[] = [];
  const leftGroups: THREE.Group[] = [];
  let solidTriangles = 0;
  let headMaterial: THREE.MeshStandardMaterial | null = null;
  let tipY = 0;
  let shaftRadius = 0.0204;
  let hasRight = false;

  cfg.weapons.forEach((wc, i) => {
    const gltf = gltfs[i];
    if (!gltf) return;
    const src = extractFirstMesh(gltf, `weapon-${i}`);
    const mat = configureStandardPbrMaterial(
      Array.isArray(src.material) ? src.material[0]! : src.material,
      textures,
      1.0
    );
    // Cung thủ's bow, Đại Phu's fan, and Boss Lớn's greatsword carry bright team hues.
    if (cfg.id === 'cungThu') applyTeamColor(mat, 'cungThuBow', variant);
    if (cfg.id === 'daiPhu') applyTeamColor(mat, 'daiPhuFan', variant);
    if (cfg.id === 'bossTo') applyTeamColor(mat, 'bossToWeapon', variant);
    mats.push(mat);
    const sc0 = wc.scale ?? [1, 1, 1];
    const geo = wc.gripSlim ? slimGripGeometry(src.geometry, wc.gripSlim, Math.max(sc0[0], sc0[2])) : src.geometry;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `held-weapon-${wc.hand}`;
    if (wc.roll) mesh.rotation.y = wc.roll;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    geo.computeBoundingBox();
    const sc = sc0;
    mesh.scale.set(sc[0], sc[1], sc[2]);
    const maxY = (geo.boundingBox?.max.y ?? 0.8) * sc[1];
    solidTriangles += countGeoTris(geo);
    meshes.push(mesh);
    if (wc.hand === 'R' && !hasRight) {
      hasRight = true;
      headMaterial = mat;
      shaftRadius = wc.gripSlim ? HELD_GRIP_TARGET_RADIUS : wc.gripRadius;
      mesh.position.y = GRIP_RIGHT_LOCAL_Y;
      weaponGroup.add(mesh);
      tipY = GRIP_RIGHT_LOCAL_Y + maxY;
      weaponTip.position.set(0, tipY, 0);
    } else {
      const g = new THREE.Group();
      g.name = 'held-weapon-L-mount';
      g.add(mesh);
      rig.boneMap.hand_L.add(g);
      leftGroups.push(g);
    }
  });

  if (hasRight) updateRigShaftRadius(rig, shaftRadius);
  const handle: LongNguyetKichHandle = {
    weaponGroup,
    weaponTip,
    headMaterial: headMaterial ?? new THREE.MeshStandardMaterial(),
    shaftRadius,
    meshes,
    solidTriangles,
    outlineTriangles: 0,
    dispose(): void {
      for (const m of mats) m.dispose();
      if (!headMaterial) handle.headMaterial.dispose();
    },
  };
  return {
    weapon: handle,
    leftGroups,
    fx: {
      trail: hasRight,
      bladeBaseLocalY: GRIP_RIGHT_LOCAL_Y + 0.25,
      headCenterLocalY: GRIP_RIGHT_LOCAL_Y + tipY * 0.5,
      spearGhost: false,
    },
    dispose: () => handle.dispose(),
  };
}

/**
 * Loads a character's optimized 1.80m GLB body (`EXT_meshopt_compression` + WebP) plus its weapons
 * (config in `characterModels.ts`; only that character's assets are fetched), wires the runtime skeleton
 * into the shared animation rig and applies the Thương Khách variant hue mask.
 * Thương Khách holds the AI-mesh Long Nguyệt Kích with the 4-halberd back fan; others hold 0/1/2 baked weapons.
 */
export async function createCharacterModel(
  options: CreateCharacterModelOptions = {}
): Promise<CharacterModelHandle> {
  const tStart = performance.now();
  const cfg = getCharacterModelConfig(options.characterId);
  const variant: CharacterVariant = options.variant ?? 'azure';
  const glbUrl = options.glbUrl ?? cfg.bodyUrl;
  const weaponHeadUrl = options.weaponHeadUrl ?? DEFAULT_WEAPON_HEAD_GLB_URL;
  const weaponPommelUrl = options.weaponPommelUrl ?? DEFAULT_WEAPON_POMMEL_GLB_URL;
  const spear = cfg.spear;

  const group = new THREE.Group();
  group.name = `${cfg.id}-${variant}`;
  if (cfg.bodyScale && cfg.bodyScale !== 1) group.scale.setScalar(cfg.bodyScale);

  const shouldLoadMixamo = !options.skipMixamoAnims && !options.glbBuffer;
  const [gltf, headGltf, pommelGltf, heldGltfs, mixamoLoaded, charClips] = await Promise.all([
    loadGltfAsset(glbUrl, options.glbBuffer),
    spear && !options.weaponAssets
      ? loadGltfAsset(weaponHeadUrl, options.weaponHeadBuffer)
      : Promise.resolve(null),
    spear && !options.weaponAssets
      ? loadGltfAsset(weaponPommelUrl, options.weaponPommelBuffer)
      : Promise.resolve(null),
    Promise.all(cfg.weapons.map((w) => loadGltfAsset(w.url))),
    shouldLoadMixamo
      ? loadDefaultMixamoClips()
      : Promise.resolve({ overrideClips: {}, phongLoiSourceClips: {} }),
    shouldLoadMixamo ? loadCharacterClips(cfg) : Promise.resolve({}),
  ]);
  const defaultOverrideClips = { ...mixamoLoaded.overrideClips, ...charClips };
  // Characters with their own run mocap (keepArms) get the arms-kept sprint; the spear hero uses the weapon-layer arms.
  const loadedKc: LoadedMixamoClipsResult = mixamoLoaded;
  const kinhCongRunClip = (charClips as Partial<Record<CharacterAnimName, THREE.AnimationClip>>).run
    ? loadedKc.kinhCongKeep
    : loadedKc.kinhCongStrip;
  const defaultPhongLoiSourceClips = mixamoLoaded.phongLoiSourceClips;

  const textures = getCharacterTextureBundle(variant);

  const clonedRoot = cloneSkinnedScene(gltf.scene);
  let bodyMesh: THREE.SkinnedMesh | null = null;
  let rootBone: THREE.Bone | null = null;

  clonedRoot.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && !bodyMesh) {
      bodyMesh = obj;
    }
    if (obj instanceof THREE.Bone && obj.name === 'hips' && !rootBone) {
      rootBone = obj;
    }
  });

  if (!bodyMesh || !rootBone) {
    throw new Error(`Invalid character GLB (${glbUrl}): missing SkinnedMesh or hips root bone.`);
  }

  const skinnedBody = bodyMesh as THREE.SkinnedMesh;
  const hipsBone = rootBone as THREE.Bone;

  const srcMat = Array.isArray(skinnedBody.material) ? skinnedBody.material[0]! : skinnedBody.material;
  const matCacheKey = cfg.sharedMaterial ? `${cfg.id}:${variant}` : '';
  let bodyMat = matCacheKey ? sharedBodyMaterialCache.get(matCacheKey) : undefined;
  const ownsBodyMat = !bodyMat;
  if (!bodyMat) {
    const isMinion = cfg.id === 'minionMelee' || cfg.id === 'minionRanged';
    bodyMat = configureStandardPbrMaterial(srcMat, textures, isMinion ? 1.65 : 0.92);
    if (isMinion) {
      if (variant === 'azure') {
        // 16ah: gently lift near-black cloth while keeping rich dark navy blue clearly recognizable.
        bodyMat.color.setRGB(1.12, 1.18, 1.32);
        if (bodyMat.map) {
          bodyMat.emissive.setHex(0x1f3056);
          bodyMat.emissiveMap = bodyMat.map;
          bodyMat.emissiveIntensity = 0.28;
        }
      } else {
        // 16as: neutral color lift for crimson minions; applyTeamColor recolours only the navy cape/cloth.
        bodyMat.color.setRGB(1.12, 1.12, 1.12);
      }
    }
    applyTeamColor(bodyMat, cfg.id, variant);
    if (matCacheKey) {
      sharedBodyMaterialCache.set(matCacheKey, bodyMat);
    }
  }
  skinnedBody.material = bodyMat;
  skinnedBody.name = 'char-body';
  const allowShadows = cfg.castShadow !== false;
  skinnedBody.castShadow = allowShadows;
  skinnedBody.receiveShadow = allowShadows;
  // Left empty, three.js skins every vertex on the CPU in the first frame that shows the model. The bind pose reaches ~1 m from
  // the hips; the margin covers every pose, leap and dash (up to ~5 m from the root), so nothing is cut at the edge of the picture.
  if (!skinnedBody.geometry.boundingSphere) skinnedBody.geometry.computeBoundingSphere();
  skinnedBody.boundingSphere = skinnedBody.geometry.boundingSphere!.clone();
  skinnedBody.boundingSphere.radius = skinnedBody.boundingSphere.radius * 2 + 4;
  // Drawn once wherever it stands (its textures reach the GPU while loading), from then on only when it is on screen.
  skinnedBody.frustumCulled = false;
  skinnedBody.onAfterRender = () => {
    skinnedBody.frustumCulled = true;
    skinnedBody.onAfterRender = () => undefined;
  };

  group.add(clonedRoot);

  const rig = buildCharacterRigFromSkeleton(skinnedBody.skeleton, hipsBone);

  let weapon: LongNguyetKichHandle;
  let backWeapons: BackWeaponArrayHandle;
  let weaponFx: CharacterWeaponFx;
  let disposeWeapons: () => void;

  if (spear) {
    const ownsWeaponMats = !options.weaponAssets;
    const weaponAssets =
      options.weaponAssets ?? buildWeaponAssetsFromGltfs(headGltf!, pommelGltf!, textures);
    weapon = createLongNguyetKich(rig, textures, weaponAssets, {
      showEdgeDebug: options.showEdgeDebug,
    });
    calibrateHandGripAnchorsFromMesh(rig, skinnedBody, weapon.shaftRadius);
    backWeapons = createBackWeaponArray(rig, textures, weaponAssets, variant);
    weaponFx = {
      trail: true,
      bladeBaseLocalY: WEAPON_BLADE_BASE_LOCAL_Y,
      headCenterLocalY: WEAPON_HEAD_CENTER_LOCAL_Y,
      spearGhost: true,
    };
    disposeWeapons = () => {
      if (ownsWeaponMats) {
        weaponAssets.headMaterial.dispose();
        weaponAssets.pommelMaterial.dispose();
      }
      weapon.dispose();
      backWeapons.dispose();
    };
  } else {
    const held = buildHeldWeapons(rig, textures, cfg, heldGltfs, variant);
    weapon = held.weapon;
    calibrateHandGripAnchorsFromMesh(rig, skinnedBody, weapon.shaftRadius, cfg.weapons.some((w) => w.gripSlim));
    // Left-hand weapons sit at the calibrated left fist anchor.
    for (const g of held.leftGroups) g.position.copy(rig.handAnchors.L.gripCenterLocal);
    backWeapons = EMPTY_BACK_WEAPONS();
    weaponFx = held.fx;
    disposeWeapons = () => held.dispose();
  }

  // Index-only LOD levels (shared per source geometry); the presenter switches them by camera distance.
  const bodyLods = await getMeshLods(skinnedBody.geometry).catch(() => null);
  skinnedBody.userData.lodSet = bodyLods;
  let bodyLodLevel = 0;
  // Heavy weapon meshes (heads, held blades) follow the same distance levels; back-fan heads are tiny so they sit one level lower.
  const propLods: { mesh: THREE.Mesh; set: MeshLodSet; original: THREE.BufferGeometry; bias: number }[] = [];
  if (bodyLods) {
    const found: THREE.Mesh[] = [];
    group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh && m !== skinnedBody && m.geometry.index && m.geometry.index.count >= 7500 && m.layers.mask === 1) found.push(m);
    });
    for (const m of found) {
      const set = await getMeshLods(m.geometry, PROP_LOD_RATIOS).catch(() => null);
      if (set) {
        const bias = m.name === 'back-weapon-heads' ? 1 : 0;
        propLods.push({ mesh: m, set, original: m.geometry, bias });
        m.geometry = set.geometries[Math.min(set.geometries.length - 1, bias)]!;
      }
    }
  }

  const bodyTris = countGeoTris(skinnedBody.geometry);
  const solidTriangles = bodyTris + weapon.solidTriangles + backWeapons.solidTriangles;
  const outlineTriangles = weapon.outlineTriangles + backWeapons.outlineTriangles;

  // 1 body solid + weapon draw calls (+ back array for the spear)
  const solidDrawCalls = 1 + weapon.meshes.length + backWeapons.meshes.length;
  const outlineDrawCalls = 0;

  const generationMs = Math.round((performance.now() - tStart) * 100) / 100;

  const stats: CharacterModelStats = {
    drawCalls: solidDrawCalls + outlineDrawCalls,
    solidDrawCalls,
    outlineDrawCalls,
    triangles: solidTriangles + outlineTriangles,
    solidTriangles,
    outlineTriangles,
    boneCount: rig.bones.length,
    generationMs,
  };

  return {
    group,
    characterId: cfg.id,
    gripMode: getGripMode(cfg),
    weaponFx,
    variant,
    rig,
    weapon,
    backWeapons,
    weaponTip: weapon.weaponTip,
    defaultOverrideClips,
    kinhCongRunClip,
    defaultPhongLoiSourceClips,
    stats,
    bodyLodLevels: bodyLods ? bodyLods.geometries.length : 1,
    drawnOnce: () => skinnedBody.frustumCulled,
    setBodyLod(level: number): void {
      if (!bodyLods) return;
      const l = Math.max(0, Math.min(bodyLods.geometries.length - 1, level | 0));
      if (l === bodyLodLevel) return;
      bodyLodLevel = l;
      skinnedBody.geometry = bodyLods.geometries[l]!;
      for (const p of propLods) p.mesh.geometry = p.set.geometries[Math.min(p.set.geometries.length - 1, l + p.bias)]!;
    },
    dispose(): void {
      for (const p of propLods) p.mesh.geometry = p.original;
      if (ownsBodyMat && !cfg.sharedMaterial) bodyMat.dispose();
      disposeWeapons();
      textures.dispose();
    },
  };
}

const preloadedCharCache = new Map<string, Promise<void>>();

/**
 * Warms the shared default Mixamo clip bundle and character environment map into cache.
 * Safe to call repeatedly and never throws or creates a WebGL context.
 */
export async function preloadDefaultCharacterAnims(): Promise<void> {
  try {
    getCharacterEnvMap();
    await loadDefaultMixamoClips();
  } catch {
    // ignore preload errors
  }
}

/**
 * Preloads a character's body/weapon GLBs, character-specific animation clips, slim-grip geometry,
 * and index-only LOD buffers into the exact module caches used by `createCharacterModel`.
 * Safe to call repeatedly: each character id is only loaded once and errors are swallowed.
 */
export function preloadCharacterAssets(characterId: string): Promise<void> {
  const cfg = getCharacterModelConfig(characterId);
  const existing = preloadedCharCache.get(cfg.id);
  if (existing) return existing;

  const task = (async (): Promise<void> => {
    try {
      getCharacterEnvMap();
      const glbPromises: Array<Promise<GLTF | null>> = [
        loadGltfAsset(cfg.bodyUrl).catch(() => null),
      ];
      if (cfg.spear) {
        glbPromises.push(
          loadGltfAsset(DEFAULT_WEAPON_HEAD_GLB_URL).catch(() => null),
          loadGltfAsset(DEFAULT_WEAPON_POMMEL_GLB_URL).catch(() => null)
        );
      } else {
        for (const w of cfg.weapons) {
          glbPromises.push(loadGltfAsset(w.url).catch(() => null));
        }
      }
      const [gltfs] = await Promise.all([
        Promise.all(glbPromises),
        loadDefaultMixamoClips().catch(() => undefined),
        loadCharacterClips(cfg).catch(() => undefined),
      ]);

      const bodyGltf = gltfs[0];
      if (!bodyGltf && gltfs.every((g) => g === null)) return;

      // Yield before CPU LOD simplification so room UI clicks stay responsive.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));

      if (bodyGltf) {
        let bodyMesh: THREE.SkinnedMesh | null = null;
        bodyGltf.scene.traverse((obj) => {
          if (obj instanceof THREE.SkinnedMesh && !bodyMesh) {
            bodyMesh = obj;
          }
        });
        if (bodyMesh) {
          await getMeshLods((bodyMesh as THREE.SkinnedMesh).geometry).catch(() => null);
        }
      }

      if (cfg.spear) {
        const headGltf = gltfs[1];
        if (headGltf) {
          try {
            const headMesh = extractFirstMesh(headGltf, 'weapon-head');
            if (headMesh.geometry.index && headMesh.geometry.index.count >= 7500) {
              await getMeshLods(headMesh.geometry, PROP_LOD_RATIOS).catch(() => null);
            }
          } catch {
            // ignore invalid weapon asset
          }
        }
      } else {
        for (let i = 0; i < cfg.weapons.length; i += 1) {
          const wc = cfg.weapons[i]!;
          const wGltf = gltfs[1 + i];
          if (!wGltf) continue;
          try {
            const src = extractFirstMesh(wGltf, `weapon-${i}`);
            const sc0 = wc.scale ?? [1, 1, 1];
            const geo = wc.gripSlim
              ? slimGripGeometry(src.geometry, wc.gripSlim, Math.max(sc0[0], sc0[2]))
              : src.geometry;
            if (geo.index && geo.index.count >= 7500) {
              await getMeshLods(geo, PROP_LOD_RATIOS).catch(() => null);
            }
          } catch {
            // ignore invalid weapon asset
          }
        }
      }
    } catch {
      // ignore preload errors
    }
  })();

  preloadedCharCache.set(cfg.id, task);
  return task;
}

export const SPEAR_WEAPON_FX: CharacterWeaponFx = {
  trail: true,
  bladeBaseLocalY: WEAPON_BLADE_BASE_LOCAL_Y,
  headCenterLocalY: WEAPON_HEAD_CENTER_LOCAL_Y,
  spearGhost: true,
};

/** Back-compat alias: Thương Khách unless `options.characterId` says otherwise. */
export const createThietThuongModel = createCharacterModel;
