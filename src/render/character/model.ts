import { assetUrl } from '../../assetUrl';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinnedScene } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { getTextureMaxAnisotropy } from '../texgen';
import {
  parseRetargetedClipBundle,
  parseRetargetedClipJson,
  type CharacterAnimName,
  type ParsedRetargetedClipBundle,
  type PhongLoiSourceClipName,
} from './anims';
import {
  buildCharacterRigFromSkeleton,
  calibrateHandGripAnchorsFromMesh,
  type CharacterRig,
} from './rig';
import {
  getCharacterTextureBundle,
  type CharacterTextureBundle,
  type CharacterVariant,
} from './textures';
import {
  applyWeaponHeadGemBloom,
  createBackWeaponArray,
  createLongNguyetKich,
  type BackWeaponArrayHandle,
  type LongNguyetKichHandle,
  type WeaponMeshAssets,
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

export interface CharacterModelHandle {
  readonly group: THREE.Group;
  readonly variant: CharacterVariant;
  readonly rig: CharacterRig;
  readonly weapon: LongNguyetKichHandle;
  readonly backWeapons: BackWeaponArrayHandle;
  readonly weaponTip: THREE.Object3D;
  readonly defaultOverrideClips?: Partial<Record<CharacterAnimName, THREE.AnimationClip>>;
  readonly defaultPhongLoiSourceClips?: Partial<
    Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle>
  >;
  readonly stats: CharacterModelStats;
  dispose(): void;
}

export interface CreateCharacterModelOptions {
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
      return { overrideClips, phongLoiSourceClips };
    })();
  }
  return mixamoClipsPromise;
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
      const loader = await createConfiguredLoader();
      return loader.loadAsync(glbUrl);
    })();
    gltfCache.set(glbUrl, cached);
  }
  return cached;
}

/**
 * Patches a `MeshStandardMaterial` so indigo/blue-violet armor & cloth (`hue ~200..315 deg`)
 * shifts cleanly to deep crimson (`đỏ thẫm`), preserving gold trims, ivory cloth, skin, hair, and red ribbons.
 */
function applyCrimsonHueMaskShader(mat: THREE.MeshStandardMaterial): void {
  mat.customProgramCacheKey = () => 'hkgh-thiet-thuong-crimson-v1';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      /* glsl */ `
#include <map_fragment>
{
  vec3 srgb = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(1.0 / 2.2));
  float cMax = max(srgb.r, max(srgb.g, srgb.b));
  float cMin = min(srgb.r, min(srgb.g, srgb.b));
  float cDelta = cMax - cMin;
  float hue = 0.0;
  if (cDelta > 1e-4) {
    if (cMax == srgb.r) {
      hue = mod((srgb.g - srgb.b) / cDelta, 6.0);
    } else if (cMax == srgb.g) {
      hue = (srgb.b - srgb.r) / cDelta + 2.0;
    } else {
      hue = (srgb.r - srgb.g) / cDelta + 4.0;
    }
    hue /= 6.0;
    if (hue < 0.0) hue += 1.0;
  }
  float sat = cMax > 1e-4 ? cDelta / cMax : 0.0;
  float hMask = smoothstep(0.55, 0.63, hue) * (1.0 - smoothstep(0.84, 0.91, hue));
  float sMask = smoothstep(0.14, 0.27, sat);
  float vMask = smoothstep(0.04, 0.12, cMax);
  float bMask = smoothstep(1.02, 1.12, srgb.b / max(srgb.g, 0.001));
  float indigoMask = hMask * sMask * vMask * bMask;
  if (indigoMask > 0.001) {
    float targetSat = clamp(sat * 1.48, 0.56, 0.86);
    float targetVal = clamp(cMax * 0.98, 0.0, 1.0);
    vec3 crimSrgb = vec3(
      targetVal,
      targetVal * (1.0 - targetSat),
      targetVal * (1.0 - targetSat * 0.89)
    );
    vec3 crimLin = pow(max(crimSrgb, vec3(0.0)), vec3(2.2));
    diffuseColor.rgb = mix(diffuseColor.rgb, crimLin, indigoMask);
  }
}`
    );
  };
  mat.needsUpdate = true;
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

/**
 * Loads the optimized 1.80m "Thiết Thương" (`char.thuong`) GLB mesh (`EXT_meshopt_compression` + WebP),
 * wires the runtime skeleton into the shared animation/weapon rig, applies variant hue masking,
 * and attaches the AI-mesh Long Nguyệt Kích & 4-halberd back fan array.
 */
export async function createThietThuongModel(
  options: CreateCharacterModelOptions = {}
): Promise<CharacterModelHandle> {
  const tStart = performance.now();
  const variant: CharacterVariant = options.variant ?? 'azure';
  const glbUrl = options.glbUrl ?? DEFAULT_CHARACTER_GLB_URL;
  const weaponHeadUrl = options.weaponHeadUrl ?? DEFAULT_WEAPON_HEAD_GLB_URL;
  const weaponPommelUrl = options.weaponPommelUrl ?? DEFAULT_WEAPON_POMMEL_GLB_URL;

  const group = new THREE.Group();
  group.name = `thiet-thuong-${variant}`;

  const shouldLoadMixamo = !options.skipMixamoAnims && !options.glbBuffer;
  const [gltf, headGltf, pommelGltf, mixamoLoaded] = await Promise.all([
    loadGltfAsset(glbUrl, options.glbBuffer),
    options.weaponAssets
      ? Promise.resolve(null)
      : loadGltfAsset(weaponHeadUrl, options.weaponHeadBuffer),
    options.weaponAssets
      ? Promise.resolve(null)
      : loadGltfAsset(weaponPommelUrl, options.weaponPommelBuffer),
    shouldLoadMixamo
      ? loadDefaultMixamoClips()
      : Promise.resolve({ overrideClips: {}, phongLoiSourceClips: {} }),
  ]);
  const defaultOverrideClips = mixamoLoaded.overrideClips;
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

  const bodyMat = configureStandardPbrMaterial(
    Array.isArray(skinnedBody.material) ? skinnedBody.material[0]! : skinnedBody.material,
    textures,
    0.92
  );
  if (variant === 'crimson') {
    applyCrimsonHueMaskShader(bodyMat);
  }
  skinnedBody.material = bodyMat;
  skinnedBody.name = 'char-body';
  skinnedBody.castShadow = true;
  skinnedBody.receiveShadow = true;
  skinnedBody.frustumCulled = false;

  group.add(clonedRoot);

  const rig = buildCharacterRigFromSkeleton(skinnedBody.skeleton, hipsBone);

  const ownsWeaponMats = !options.weaponAssets;
  const weaponAssets =
    options.weaponAssets ?? buildWeaponAssetsFromGltfs(headGltf!, pommelGltf!, textures);

  const weapon = createLongNguyetKich(rig, textures, weaponAssets, {
    showEdgeDebug: options.showEdgeDebug,
  });
  calibrateHandGripAnchorsFromMesh(rig, skinnedBody, weapon.shaftRadius);
  const backWeapons = createBackWeaponArray(rig, textures, weaponAssets, variant);

  const bodyTris = countGeoTris(skinnedBody.geometry);
  const solidTriangles = bodyTris + weapon.solidTriangles + backWeapons.solidTriangles;
  const outlineTriangles = weapon.outlineTriangles + backWeapons.outlineTriangles;

  // 1 body solid + 4 main weapon solid + 4 back array solid = 9 draw calls (+8 weapon draw calls over body)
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
    variant,
    rig,
    weapon,
    backWeapons,
    weaponTip: weapon.weaponTip,
    defaultOverrideClips,
    defaultPhongLoiSourceClips,
    stats,
    dispose(): void {
      bodyMat.dispose();
      if (ownsWeaponMats) {
        weaponAssets.headMaterial.dispose();
        weaponAssets.pommelMaterial.dispose();
      }
      weapon.dispose();
      backWeapons.dispose();
      textures.dispose();
    },
  };
}
