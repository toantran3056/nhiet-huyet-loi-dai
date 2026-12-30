import * as THREE from 'three';
import { skipHiddenMatrices } from '../matrixUpdate';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getMemoryTier, loadGlb } from '../deviceTier';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assetUrl } from '../../assetUrl';
import { SIM_TICK_RATE } from '../../sim/config';
import { bossExtraRadius, findAnyCombatTarget, isFighterActive } from '../../sim/entity';
import { TAM_LO_BRUTE_SCALE, TAM_LO_MELEE_PER_WAVE, TAM_LO_RANGED_PER_WAVE } from '../../sim/tamLo/mapConfig';
import {
  TAM_LO_MINION_ATTACK_INTERVAL_TICKS,
} from '../../sim/tamLo/balance';
import {
  isMinionActive,
  isStructureActive,
} from '../../sim/tamLo/tamLo';
import { getTamLoBushIndex, isActorVisibleToTeam, isTamLoPointVisibleToTeam } from '../../sim/tamLo/vision';
import type { MinionKind, MinionState, SimEvent, StructureState, TeamId, World } from '../../sim/types';
import type { TamLoSceneEnv } from './tamLoArena';
import { attachTamLoFogToMaterial } from './tamLoFog';
import { markStillShadow, refreshStillShadows } from '../shadows';
import { tamLoGroundHeight } from './tamLoHeight';
import { getMeshLods } from '../character/lod';
import {
  createCharacterAnimController,
  type CharacterAnimController,
} from '../character/anims';
import {
  createCharacterModel,
  preloadCharacterAssets,
  type CharacterModelHandle,
} from '../character/model';
import { getCharacterEnvMap } from '../character/textures';
import { isMinionInIceAura } from '../../sim/tamLo/jungleStep';
import { createBuildQueue } from '../buildQueue';
import { tamLoRecallProgress } from '../tamLoRecallChannel';
import { SUB_TP_CHANNEL_TICKS } from '../../sim/tamLo/subSkills';
import { createTamLoJungle, preloadTamLoJungleModels } from './tamLoJungle';
import { createTamLoWardsRender, type TamLoWardAim } from './tamLoWards';
import { pickTeamBarColor } from '../teamColors';

export interface TamLoPickBounds {
  readonly x: number;
  readonly z: number;
  readonly yOffset: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface TamLoEntitiesOptions {
  readonly localPlayerId?: number;
  readonly skipAssetFetch?: boolean;
}

export interface TamLoEntitiesStats {
  readonly structureCount: number;
  readonly visibleMinions: number;
  readonly totalTrackedMinions: number;
  readonly activeProjectiles: number;
}

export interface TamLoEntitiesHandle {
  sync(
    world: World,
    deltaSeconds: number,
    elapsedSeconds: number,
    camera: THREE.Camera,
    focus: THREE.Vector3
  ): void;
  onTickEvents(events: readonly SimEvent[], world: World): void;
  getActorPos(actorId: number): { readonly x: number; readonly z: number; readonly topY: number } | null;
  getActorPickBounds(actorId: number): TamLoPickBounds | null;
  getStats(): TamLoEntitiesStats;
  /** 24a: Mắt canh targeting preview under the cursor (null = not aiming). */
  setWardAim(aim: TamLoWardAim | null): void;
  /** Builds the first minion wave and every jungle monster during loading, so their arrival does not freeze the match. */
  prewarm(): Promise<void>;
  dispose(): void;
}

interface StaticGlbAsset {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.MeshStandardMaterial;
  /** Drawn from `STRUCTURE_FAR_M` on (touch devices only). */
  readonly far: THREE.BufferGeometry | null;
}

type StaticModelKey = 'tower' | 'nexus' | 'siege';

const STATIC_MODEL_URLS: Readonly<Record<StaticModelKey, string>> = {
  tower: assetUrl('/models/tl-thap.glb'),
  nexus: assetUrl('/models/tl-tong-dan.glb'),
  siege: assetUrl('/models/tl-xe-cong-thanh.glb'),
};

const staticAssetCache = new Map<StaticModelKey, StaticGlbAsset>();
const staticAssetPromises = new Map<StaticModelKey, Promise<StaticGlbAsset | null>>();
let preloadAllPromise: Promise<void> | null = null;

async function loadStaticGlb(key: StaticModelKey): Promise<StaticGlbAsset | null> {
  const cached = staticAssetCache.get(key);
  if (cached) return cached;
  if (typeof fetch !== 'function') return null;

  let pending = staticAssetPromises.get(key);
  if (!pending) {
    pending = (async () => {
      try {
        await MeshoptDecoder.ready;
        const loader = new GLTFLoader();
        loader.setMeshoptDecoder(MeshoptDecoder);
        const gltf = await loadGlb(loader, STATIC_MODEL_URLS[key]);
        let foundMesh: THREE.Mesh | null = null;
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh && !foundMesh) foundMesh = obj;
        });
        if (!foundMesh) return null;
        const mesh = foundMesh as THREE.Mesh;
        const srcMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const mat =
          srcMat instanceof THREE.MeshStandardMaterial
            ? srcMat.clone()
            : new THREE.MeshStandardMaterial({ color: 0xd1d5db });
        mat.envMap = getCharacterEnvMap();
        mat.envMapIntensity = 0.85;
        mat.side = THREE.FrontSide;
        // Phones / tablets: a building fills a small part of a small screen; 40% of the triangles look the same there.
        const light = getMemoryTier() === 'full' || key === 'siege' ? null : await getMeshLods(mesh.geometry, [1, 0.4, 0.12]).catch(() => null);
        const asset: StaticGlbAsset = { geometry: light?.geometries[1] ?? mesh.geometry, far: light?.geometries[2] ?? null, material: mat };
        staticAssetCache.set(key, asset);
        return asset;
      } catch {
        return null;
      }
    })();
    staticAssetPromises.set(key, pending);
  }
  return pending;
}

/**
 * Tải trước toàn bộ 5 mô hình `tl-*` (3 mô hình tĩnh + 2 mô hình lính có xương & clip chuyển động).
 * Gọi khi chuẩn bị vào trận Tam Lộ Tranh Hùng hoặc trong background preloader.
 */
export function preloadTamLoModels(): Promise<void> {
  if (!preloadAllPromise) {
    preloadAllPromise = Promise.all([
      loadStaticGlb('tower'),
      loadStaticGlb('nexus'),
      loadStaticGlb('siege'),
      preloadCharacterAssets('minionMelee'),
      preloadCharacterAssets('minionRanged'),
      // 23d: jungle monsters (static GLBs + rigged bodies / clips) load with the rest of the Tam Lộ models.
      preloadTamLoJungleModels(),
    ])
      .then(() => undefined)
      .catch(() => {
        preloadAllPromise = null;
      });
  }
  return preloadAllPromise;
}

/**
 * 16an: the minion rigs (auto-built in tools/optimize-tamlo.mjs, identity rest rotations) reuse the hero run mocap, whose
 * pelvis/spine pitch is authored for the hero skeleton: on the minions it leans the torso 36 deg (melee) / 60 deg (ranged).
 * After the mixer ran, keep only a fraction of the torso rotation so the body stays upright while the legs still step.
 */
const MINION_RUN_TORSO_KEEP = 0.22;
const MINION_TORSO_BONES = ['hips', 'spine', 'chest', 'neck', 'head'] as const;
const _identityQ = new THREE.Quaternion();
function straightenMinionTorso(model: CharacterModelHandle, anim: string): void {
  if (anim !== 'run') return;
  for (const name of MINION_TORSO_BONES) {
    const bone = model.rig.boneMap[name];
    if (bone) bone.quaternion.slerp(_identityQ, 1 - MINION_RUN_TORSO_KEEP);
  }
}

const MINION_CULL_DIST_SQ = 56 * 56;

/**
 * 29: centre of the distance cull = the ground point the camera looks at (minimap pan / death look-around move the
 * camera away from the hero; culling around the hero hid every minion/monster at the panned spot).
 * Ray from the camera along its view direction hits the plane y = planeY; falls back to `fallback` when the camera
 * looks (nearly) level or the hit is absurdly far.
 */
const _cullDir = new THREE.Vector3();
const _cullOrigin = new THREE.Vector3();

export function resolveTamLoCullCenter(
  camera: THREE.Camera,
  fallback: THREE.Vector3,
  out: THREE.Vector3
): THREE.Vector3 {
  camera.getWorldPosition(_cullOrigin);
  camera.getWorldDirection(_cullDir);
  if (_cullDir.y < -0.08) {
    const t = (fallback.y - _cullOrigin.y) / _cullDir.y;
    if (t > 0 && t < 400) {
      out.set(_cullOrigin.x + _cullDir.x * t, fallback.y, _cullOrigin.z + _cullDir.z * t);
      return out;
    }
  }
  return out.copy(fallback);
}
const STRUCTURE_PROJECTILE_DURATION = 0.20;
const MINION_DEATH_CLIP_SEC = 0.55;
const MINION_DEATH_FADE_SEC = 0.42;

/** 16ao: every tower / Tổng đàn / barracks is drawn and collides 25% smaller than in 16an. */
const STRUCTURE_SCALE = 0.75;

/** Rubble rock radius (DodecahedronGeometry) before the per-chunk and group scale. */
export const TAM_LO_RUBBLE_ROCK_RADIUS = 0.55;
/** Camera distance (m) from which phones and tablets draw a building with its fewest triangles. */
const STRUCTURE_FAR_M = 34;
/** Scale of the rubble group (same as the structure model scale). */
export const TAM_LO_RUBBLE_GROUP_SCALE = STRUCTURE_SCALE;

/**
 * 21c: rubble chunk transforms (group-local, group scaled by TAM_LO_RUBBLE_GROUP_SCALE). Its ground footprint
 * matches the sim collision of a destroyed structure, `tamLoStructureBlockRadius` (test: tamLo21c).
 */
export function tamLoRubbleChunkLayout(radiusM: number): {
  x: number; y: number; z: number; sx: number; sy: number; sz: number; rx: number; ry: number; rz: number;
}[] {
  const out = [];
  for (let k = 0; k < 5; k += 1) {
    const ang = (k / 5) * Math.PI * 2;
    const dist = k === 0 ? 0 : (radiusM / STRUCTURE_SCALE) * 0.52;
    out.push({
      x: Math.cos(ang) * dist, y: 0.25, z: Math.sin(ang) * dist,
      sx: 1.1 - k * 0.08, sy: 0.65 + (k % 2) * 0.25, sz: 1.0,
      rx: k * 0.4, ry: ang, rz: k * 0.2,
    });
  }
  return out;
}
const STRUCTURE_TOP_LIFT = 0.55 * STRUCTURE_SCALE;

interface StructureVisual {
  readonly id: number;
  readonly teamId: TeamId;
  readonly kind: StructureState['structureKind'];
  readonly heightM: number;
  readonly radiusM: number;
  /** Uniform model scale (barracks = Tổng đàn model at 0.5). */
  readonly modelScale: number;
  readonly hpBarW: number;
  readonly root: THREE.Group;
  readonly modelHolder: THREE.Group;
  modelMesh: THREE.Mesh;
  readonly accentCrystal: THREE.Mesh;
  readonly teamRing: THREE.Mesh;
  readonly rangeRing: THREE.Mesh;
  readonly rubbleGroup: THREE.Group;
  readonly hpGroup: THREE.Group;
  readonly hpFill: THREE.Mesh;
  usesFallbackMesh: boolean;
  destroyed: boolean;
  sinkProgress: number;
}

interface MinionVisual {
  id: number;
  kind: MinionKind;
  teamId: TeamId;
  readonly root: THREE.Group;
  readonly bodyHolder: THREE.Group;
  readonly ringMesh: THREE.Mesh;
  readonly shadowDisc: THREE.Mesh;
  readonly hpGroup: THREE.Group;
  readonly hpFill: THREE.Mesh;
  charModel: CharacterModelHandle | null;
  anim: CharacterAnimController | null;
  staticMesh: THREE.Mesh | null;
  loadingModel: boolean;
  ready: Promise<void>;
  fadingMat: THREE.Material | null;
  fadingMeshes: THREE.Mesh[];
  dying: boolean;
  deathTimer: number;
  prevX: number;
  prevZ: number;
  walkPhase: number;
  attackRecoil: number;
  /** 16an: smoothed on-screen pose (the sim moves in 1-tick steps; several frames see no new tick). */
  visX: number;
  visY: number;
  visZ: number;
  visFacing: number;
  /** Seconds the minion still counts as 'moving' after its last sim step (keeps run from flickering to idle). */
  moveHold: number;
  /** 23d: faint frost ring while an allied Hàn Băng holder stands within 10m (created on first use). */
  iceRing: THREE.Mesh | null;
  /** Used before, back in the pool: goes back to the idle pose when it is first shown (a whole wave at once would stall the frame). */
  poseReset: boolean;
}

interface TowerProjectile {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.MeshBasicMaterial;
  readonly startX: number;
  readonly startY: number;
  readonly startZ: number;
  readonly targetId: number;
  lastTargetX: number;
  lastTargetY: number;
  lastTargetZ: number;
  age: number;
  readonly duration: number;
}

interface DustPuff {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  duration: number;
}

/**
 * Quản lý & render công trình (14 Tháp/Tổng đàn), đạn & tia ngắm tháp, và 70+ lính Tam Lộ Tranh Hùng.
 */
function makeCanvasTexture(
  w: number,
  h: number,
  paint: (ctx: CanvasRenderingContext2D) => void
): THREE.CanvasTexture | undefined {
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  paint(ctx);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Clones a minion material for per-unit death fade while preserving custom shader hooks
 * (`onBeforeCompile` and `customProgramCacheKey`) that `THREE.Material.clone()` drops.
 */
export function cloneMaterialForMinionFade(src: THREE.Material, initialOpacity = 1): THREE.Material {
  const clone = src.clone();
  if (src.customProgramCacheKey) {
    clone.customProgramCacheKey = src.customProgramCacheKey;
  }
  clone.onBeforeCompile = src.onBeforeCompile;
  clone.transparent = true;
  clone.opacity = initialOpacity;
  clone.needsUpdate = true;
  return clone;
}

export function createTamLoEntities(
  scene: THREE.Scene,
  world: World,
  options: TamLoEntitiesOptions = {}
): TamLoEntitiesHandle {
  const group = new THREE.Group();
  group.name = 'tam-lo-entities';
  skipHiddenMatrices(group);
  scene.add(group);

  const localPlayerId = options.localPlayerId ?? 0;
  const skipAssetFetch = options.skipAssetFetch === true;
  const ownedDisposables: Array<{ dispose(): void }> = [];
  const buildQueue = createBuildQueue();
  let prewarmParked = false;
  /** In the scene only while loading, so that their shaders are ready. */
  const warmupOnly: THREE.Object3D[] = [];

  // Shared geometry / materials for lightweight UI & culling overhead
  const hpBgGeo = new THREE.PlaneGeometry(1.0, 1.0);
  const hpFillGeo = new THREE.PlaneGeometry(1.0, 1.0);
  hpFillGeo.translate(0.5, 0, 0); // Neo trái để scale.x co giãn thanh máu từ trái sang phải
  const hpBgMat = new THREE.MeshBasicMaterial({
    color: 0x0b0f17,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: THREE.DoubleSide, forceSinglePass: true,
  });
  const blueStructHpMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true, // drawn after the ground, which would paint over it
    depthWrite: false,
    side: THREE.DoubleSide, forceSinglePass: true,
  });
  const redStructHpMat = new THREE.MeshBasicMaterial({
    color: 0xf87171,
    transparent: true, // drawn after the ground, which would paint over it
    depthWrite: false,
    side: THREE.DoubleSide, forceSinglePass: true,
  });
  // 26b: minion HP bars follow the faction (Blue team = blue, Red team = red), not ally/enemy.
  const minionHpMat = (teamId: TeamId): THREE.MeshBasicMaterial =>
    pickTeamBarColor({ mode: 'tamLo', teamId, isAlly: false }) === 'red' ? redStructHpMat : blueStructHpMat;

  const blueRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.84,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
  });
  const redRingMat = new THREE.MeshBasicMaterial({
    color: 0xf87171,
    transparent: true,
    opacity: 0.84,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
  });
  // 16aj: faint ground ring showing each tower's attack range (soft edge, low opacity, under units).
  const rangeTex = makeCanvasTexture(256, 256, (ctx) => {
    const grad = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,255,255,0.03)');
    grad.addColorStop(0.86, 'rgba(255,255,255,0.07)');
    grad.addColorStop(0.93, 'rgba(255,255,255,0.5)');
    grad.addColorStop(0.97, 'rgba(255,255,255,0.28)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  });
  const makeRangeMat = (hex: number): THREE.MeshBasicMaterial =>
    new THREE.MeshBasicMaterial({
      color: hex,
      ...(rangeTex ? { map: rangeTex } : {}),
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
  const blueRangeMat = makeRangeMat(0x38bdf8);
  const redRangeMat = makeRangeMat(0xf87171);
  const rangeRingGeo = new THREE.PlaneGeometry(2, 2);
  rangeRingGeo.rotateX(-Math.PI / 2);
  const blueCrystalMat = new THREE.MeshBasicMaterial({
    color: 0x60a5fa,
    transparent: true,
    opacity: 0.92,
  });
  const redCrystalMat = new THREE.MeshBasicMaterial({
    color: 0xf87171,
    transparent: true,
    opacity: 0.92,
  });
  const minionRingGeo = new THREE.RingGeometry(0.42, 0.53, 16);
  minionRingGeo.rotateX(-Math.PI / 2);
  // 23d: Hàn Băng aura marker under lane minions (soft icy ring).
  const iceRingGeo = new THREE.RingGeometry(0.5, 0.72, 24);
  iceRingGeo.rotateX(-Math.PI / 2);
  const iceRingMat = new THREE.MeshBasicMaterial({
    color: 0x9be7ff,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const shadowDiscGeo = new THREE.CircleGeometry(0.45, 12);
  shadowDiscGeo.rotateX(-Math.PI / 2);
  const shadowDiscMat = new THREE.MeshBasicMaterial({
    color: 0x050806,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });

  // Fallback geometries when GLB assets aren't cached (e.g. headless unit tests)
  const fallbackTowerGeo = new THREE.CylinderGeometry(0.75, 1.35, 7.0, 10);
  fallbackTowerGeo.translate(0, 3.5, 0);
  const fallbackNexusGeo = new THREE.CylinderGeometry(1.15, 2.25, 10.0, 12);
  fallbackNexusGeo.translate(0, 5.0, 0);
  const fallbackSiegeGeo = new THREE.BoxGeometry(0.95, 1.4, 1.5);
  fallbackSiegeGeo.translate(0, 0.7, 0);
  const fallbackMinionGeo = new THREE.CapsuleGeometry(0.28, 0.9, 4, 8);
  fallbackMinionGeo.translate(0, 0.73, 0);
  const fallbackStructMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.7 });
  const fallbackMinionBlueMat = new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.65 });
  const fallbackMinionRedMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.65 });
  const fallbackSiegeMat = new THREE.MeshStandardMaterial({ color: 0x854d0e, roughness: 0.7 });

  const structCrystalGeo = new THREE.OctahedronGeometry(0.42, 0);
  const towerRingGeo = new THREE.RingGeometry(1.85, 2.2, 28);
  towerRingGeo.rotateX(-Math.PI / 2);
  const nexusRingGeo = new THREE.RingGeometry(2.65, 3.1, 36);
  nexusRingGeo.rotateX(-Math.PI / 2);
  const rubbleRockGeo = new THREE.DodecahedronGeometry(TAM_LO_RUBBLE_ROCK_RADIUS, 0);
  const rubbleMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.9 });
  const projSphereGeo = new THREE.SphereGeometry(0.30, 10, 8);
  const dustGeo = new THREE.DodecahedronGeometry(0.35, 0);

  // Red target laser beam (từ tháp địch đang nhắm tới người chơi)
  const beamGeo = new THREE.CylinderGeometry(0.036, 0.036, 1, 6);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xff2244,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
  });
  const towerTargetBeam = new THREE.Mesh(beamGeo, beamMat);
  towerTargetBeam.name = 'tam-lo-tower-beam';
  towerTargetBeam.visible = false;
  towerTargetBeam.frustumCulled = false;
  group.add(towerTargetBeam);

  ownedDisposables.push(
    hpBgGeo,
    hpFillGeo,
    hpBgMat,
    blueStructHpMat,
    redStructHpMat,
    blueRingMat,
    redRingMat,
    blueRangeMat,
    redRangeMat,
    ...(rangeTex ? [rangeTex] : []),
    rangeRingGeo,
    blueCrystalMat,
    redCrystalMat,
    minionRingGeo,
    iceRingGeo,
    iceRingMat,
    shadowDiscGeo,
    shadowDiscMat,
    fallbackTowerGeo,
    fallbackNexusGeo,
    fallbackSiegeGeo,
    fallbackMinionGeo,
    fallbackStructMat,
    fallbackMinionBlueMat,
    fallbackMinionRedMat,
    fallbackSiegeMat,
    structCrystalGeo,
    towerRingGeo,
    nexusRingGeo,
    rubbleRockGeo,
    rubbleMat,
    projSphereGeo,
    dustGeo,
    beamGeo,
    beamMat
  );

  // Build 14 StructureVisuals
  const structureVisuals = new Map<number, StructureVisual>();

  // Bind Tam Lộ fog-of-war shader lazily from tam-lo-arena so enemy structures darken smoothly in fog.
  const structMatCache = new Map<StaticModelKey, THREE.MeshStandardMaterial>();
  let fogBound = false;
  const resolveTamLoEnv = (): TamLoSceneEnv | undefined => {
    const arenaObj = scene.getObjectByName('tam-lo-arena');
    return arenaObj?.userData?.tamLoEnv as TamLoSceneEnv | undefined;
  };
  const ensureFogAttached = (): TamLoSceneEnv | undefined => {
    const env = resolveTamLoEnv();
    if (!env) return undefined;
    if (!fogBound) {
      fogBound = true;
      attachTamLoFogToMaterial(fallbackStructMat, env.fogUniforms, 'struct-fallback');
      attachTamLoFogToMaterial(rubbleMat, env.fogUniforms, 'struct-rubble');
      attachTamLoFogToMaterial(blueCrystalMat, env.fogUniforms, 'struct-crystal-b');
      attachTamLoFogToMaterial(redCrystalMat, env.fogUniforms, 'struct-crystal-r');
      attachTamLoFogToMaterial(blueRingMat, env.fogUniforms, 'struct-ring-b');
      attachTamLoFogToMaterial(redRingMat, env.fogUniforms, 'struct-ring-r');
      attachTamLoFogToMaterial(blueRangeMat, env.fogUniforms, 'struct-range-b');
      attachTamLoFogToMaterial(redRangeMat, env.fogUniforms, 'struct-range-r');
    }
    return env;
  };
  const getFoggedStructMat = (key: StaticModelKey, baseMat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    let m = structMatCache.get(key);
    if (!m) {
      m = baseMat.clone();
      ownedDisposables.push(m);
      structMatCache.set(key, m);
    }
    const env = ensureFogAttached();
    if (env) {
      attachTamLoFogToMaterial(m, env.fogUniforms, `struct-${key}`);
    }
    return m;
  };
  ensureFogAttached();

  const buildHpBar = (
    width: number,
    height: number,
    y: number,
    fillMat: THREE.Material
  ): { hpGroup: THREE.Group; hpFill: THREE.Mesh } => {
    const hpGroup = new THREE.Group();
    hpGroup.position.y = y;
    const bg = new THREE.Mesh(hpBgGeo, hpBgMat);
    bg.scale.set(width + 0.08, height + 0.06, 1);
    bg.renderOrder = 10;
    const hpFill = new THREE.Mesh(hpFillGeo, fillMat);
    hpFill.scale.set(width, height, 1);
    hpFill.position.set(-width * 0.5, 0, 0.004);
    hpFill.renderOrder = 11;
    hpGroup.add(bg, hpFill);
    return { hpGroup, hpFill };
  };

  const applyStaticMeshAsset = (mesh: THREE.Mesh, key: StaticModelKey): boolean => {
    const asset = staticAssetCache.get(key);
    if (!asset) return false;
    mesh.geometry = asset.geometry;
    mesh.material = key === 'siege' ? asset.material : getFoggedStructMat(key, asset.material);
    return true;
  };

  for (const s of world.structures) {
    const isNexus = s.structureKind === 'nexus';
    const isBarracks = s.structureKind === 'barracks';
    const useNexusModel = isNexus || isBarracks;
    const modelScale = (isBarracks ? 0.5 : 1) * STRUCTURE_SCALE;
    const heightM = (isNexus ? 10.0 : isBarracks ? 5.0 : 7.0) * STRUCTURE_SCALE;
    const radiusM = s.radius;
    const root = new THREE.Group();
    root.name = `tam-lo-struct-${s.id}`;
    root.position.set(s.x, tamLoGroundHeight(s.x, s.z), s.z);

    const modelHolder = new THREE.Group();
    modelHolder.rotation.y = s.facing;
    modelHolder.scale.setScalar(modelScale);
    const key: StaticModelKey = useNexusModel ? 'nexus' : 'tower';
    const cached = staticAssetCache.get(key);
    const modelMesh = new THREE.Mesh(
      cached ? cached.geometry : useNexusModel ? fallbackNexusGeo : fallbackTowerGeo,
      cached ? getFoggedStructMat(key, cached.material) : fallbackStructMat
    );
    modelMesh.castShadow = true;
    markStillShadow(modelMesh);
    modelMesh.receiveShadow = true;
    modelHolder.add(modelMesh);

    // Đèn/tinh thể đội nhỏ nổi trên đỉnh công trình để nhận diện phe mà không tô lại texture
    const accentCrystal = new THREE.Mesh(
      structCrystalGeo,
      s.teamId === 0 ? blueCrystalMat : redCrystalMat
    );
    accentCrystal.position.set(0, (heightM + STRUCTURE_TOP_LIFT) / modelScale, 0);
    accentCrystal.scale.setScalar(isBarracks ? 1.4 : 1);
    modelHolder.add(accentCrystal);

    const teamRing = new THREE.Mesh(
      useNexusModel ? nexusRingGeo : towerRingGeo,
      s.teamId === 0 ? blueRingMat : redRingMat
    );
    teamRing.position.y = 0.04;
    teamRing.scale.setScalar(modelScale);

    const rangeR = s.attackRange + bossExtraRadius(s);
    const rangeRing = new THREE.Mesh(rangeRingGeo, s.teamId === 0 ? blueRangeMat : redRangeMat);
    rangeRing.scale.set(rangeR, 1, rangeR);
    rangeRing.position.y = 0.02;
    rangeRing.renderOrder = -1;
    rangeRing.frustumCulled = false;
    rangeRing.visible = !isBarracks; // barracks never shoot -> no range ring

    // Đống đổ nát đơn giản khi công trình bị phá
    const rubbleGroup = new THREE.Group();
    rubbleGroup.scale.setScalar(STRUCTURE_SCALE);
    rubbleGroup.visible = s.hp <= 0;
    for (const c of tamLoRubbleChunkLayout(radiusM)) {
      const chunk = new THREE.Mesh(rubbleRockGeo, rubbleMat);
      chunk.position.set(c.x, c.y, c.z);
      chunk.scale.set(c.sx, c.sy, c.sz);
      chunk.rotation.set(c.rx, c.ry, c.rz);
      rubbleGroup.add(chunk);
    }

    const hpBarW = (isNexus ? 3.6 : isBarracks ? 2.2 : 2.6) * STRUCTURE_SCALE;
    const { hpGroup, hpFill } = buildHpBar(
      hpBarW,
      (isNexus ? 0.34 : 0.26) * STRUCTURE_SCALE,
      heightM + 1.45 * STRUCTURE_SCALE,
      s.teamId === 0 ? blueStructHpMat : redStructHpMat
    );

    root.add(modelHolder, teamRing, rangeRing, rubbleGroup, hpGroup);
    group.add(root);

    structureVisuals.set(s.id, {
      id: s.id,
      teamId: s.teamId,
      kind: s.structureKind,
      heightM,
      radiusM,
      modelScale,
      hpBarW,
      root,
      modelHolder,
      modelMesh,
      accentCrystal,
      teamRing,
      rangeRing,
      rubbleGroup,
      hpGroup,
      hpFill,
      usesFallbackMesh: !cached,
      destroyed: s.hp <= 0,
      sinkProgress: s.hp <= 0 ? 1 : 0,
    });
  }

  // Minion pools & tracking
  const activeMinions = new Map<number, MinionVisual>();
  const dyingMinions: MinionVisual[] = [];
  const makeKindPools = (): Record<MinionKind, MinionVisual[]> => ({
    melee: [],
    brute: [],
    ranged: [],
    siege: [],
  });
  const freePools: Record<TeamId, Record<MinionKind, MinionVisual[]>> = {
    0: makeKindPools(),
    1: makeKindPools(),
  };

  let siegeStaticUpgradeDone = staticAssetCache.has('siege');
  let staticLoadStarted = false;
  const triggerStaticLoadIfNeeded = () => {
    if (skipAssetFetch || staticLoadStarted) return;
    staticLoadStarted = true;
    void preloadTamLoModels().then(() => {
      if (disposed) return;
      for (const sv of structureVisuals.values()) {
        if (sv.usesFallbackMesh) {
          const ok = applyStaticMeshAsset(sv.modelMesh, sv.kind === 'tower' ? 'tower' : 'nexus');
          if (ok) sv.usesFallbackMesh = false;
        }
      }
      const siegeAsset = staticAssetCache.get('siege');
      if (siegeAsset && !siegeStaticUpgradeDone) {
        siegeStaticUpgradeDone = true;
        const upgradeSiege = (mv: MinionVisual) => {
          if (mv.kind === 'siege' && mv.staticMesh) {
            mv.staticMesh.geometry = siegeAsset.geometry;
            mv.staticMesh.material = siegeAsset.material;
          }
        };
        activeMinions.forEach(upgradeSiege);
        dyingMinions.forEach(upgradeSiege);
        freePools[0].siege.forEach(upgradeSiege);
        freePools[1].siege.forEach(upgradeSiege);
      }
    });
  };
  triggerStaticLoadIfNeeded();

  const createMinionSlot = (m: MinionState): MinionVisual => {
    const root = new THREE.Group();
    root.name = `tam-lo-minion-${m.minionKind}`;
    const bodyHolder = new THREE.Group();
    const ringMesh = new THREE.Mesh(
      minionRingGeo,
      m.teamId === 0 ? blueRingMat : redRingMat
    );
    ringMesh.position.y = 0.025;
    const shadowDisc = new THREE.Mesh(shadowDiscGeo, shadowDiscMat);
    shadowDisc.position.y = 0.014;
    const hpW = m.minionKind === 'siege' ? 1.1 : m.minionKind === 'brute' ? 1.0 : 0.78;
    const hpY = m.minionKind === 'siege' ? 2.1 : m.minionKind === 'brute' ? 2.25 : 1.72;
    if (m.minionKind === 'brute') {
      ringMesh.scale.setScalar(TAM_LO_BRUTE_SCALE);
      shadowDisc.scale.setScalar(TAM_LO_BRUTE_SCALE);
    }
    const { hpGroup, hpFill } = buildHpBar(
      hpW,
      0.10,
      hpY,
      minionHpMat(m.teamId)
    );
    root.add(bodyHolder, ringMesh, shadowDisc, hpGroup);

    const slot: MinionVisual = {
      id: m.id,
      kind: m.minionKind,
      teamId: m.teamId,
      root,
      bodyHolder,
      ringMesh,
      shadowDisc,
      hpGroup,
      hpFill,
      charModel: null,
      anim: null,
      staticMesh: null,
      loadingModel: false,
      ready: Promise.resolve(),
      fadingMat: null,
      fadingMeshes: [],
      dying: false,
      deathTimer: 0,
      prevX: m.x,
      prevZ: m.z,
      walkPhase: (m.id % 17) * 0.4,
      attackRecoil: 0,
      visX: m.x,
      visY: tamLoGroundHeight(m.x, m.z),
      visZ: m.z,
      visFacing: m.facing,
      moveHold: 0,
      iceRing: null,
      poseReset: false,
    };

    if (m.minionKind === 'siege') {
      const siegeAsset = staticAssetCache.get('siege');
      const siegeMesh = new THREE.Mesh(
        siegeAsset ? siegeAsset.geometry : fallbackSiegeGeo,
        siegeAsset ? siegeAsset.material : fallbackSiegeMat
      );
      siegeMesh.castShadow = false;
      siegeMesh.receiveShadow = false;
      bodyHolder.add(siegeMesh);
      slot.staticMesh = siegeMesh;
      if (!siegeAsset) triggerStaticLoadIfNeeded();
    } else {
      const fallbackMesh = new THREE.Mesh(
        fallbackMinionGeo,
        m.teamId === 0 ? fallbackMinionBlueMat : fallbackMinionRedMat
      );
      fallbackMesh.castShadow = false;
      fallbackMesh.receiveShadow = false;
      bodyHolder.add(fallbackMesh);
      slot.staticMesh = fallbackMesh;

      if (!skipAssetFetch && typeof fetch === 'function') {
        slot.loadingModel = true;
        const charId = m.minionKind === 'ranged' ? 'minionRanged' : 'minionMelee';
        const variant = m.teamId === 0 ? 'azure' : 'crimson';
        slot.ready = buildQueue.add(async () => {
            const charModel = await createCharacterModel({ characterId: charId, variant });
            if (disposed) {
              charModel.dispose();
              return;
            }
            const anim = createCharacterAnimController(charModel, { sharedClipsKey: charId });
            slot.charModel = charModel;
            slot.anim = anim;
            if (slot.staticMesh) {
              bodyHolder.remove(slot.staticMesh);
              slot.staticMesh = null;
            }
            bodyHolder.add(charModel.group);
            anim.play(slot.dying ? 'death' : 'idle', 0);
            if (slot.dying) {
              const curAlpha = slot.fadingMat ? slot.fadingMat.opacity : 1;
              restoreSlotSharedMaterial(slot);
              attachFadingMaterial(slot, curAlpha);
            }
            slot.loadingModel = false;
          })
          .catch(() => {
            slot.loadingModel = false;
          });
      }
    }

    group.add(root);
    return slot;
  };

  const acquireMinionSlot = (m: MinionState): MinionVisual => {
    const pool = freePools[m.teamId][m.minionKind];
    let slot = pool.pop();
    if (!slot) {
      slot = createMinionSlot(m);
    }
    if (!slot.root.parent) group.add(slot.root);
    slot.id = m.id;
    slot.root.name = `tam-lo-minion-${m.id}`;
    slot.teamId = m.teamId;
    slot.dying = false;
    slot.deathTimer = 0;
    slot.prevX = m.x;
    slot.prevZ = m.z;
    slot.attackRecoil = 0;
    slot.visX = m.x;
    slot.visY = tamLoGroundHeight(m.x, m.z);
    slot.visZ = m.z;
    slot.visFacing = m.facing;
    slot.moveHold = 0;
    slot.bodyHolder.position.set(0, 0, 0);
    slot.bodyHolder.rotation.set(0, 0, 0);
    slot.bodyHolder.scale.setScalar(m.minionKind === 'brute' ? TAM_LO_BRUTE_SCALE : 1);
    slot.ringMesh.material = m.teamId === 0 ? blueRingMat : redRingMat;
    slot.ringMesh.visible = true;
    slot.shadowDisc.visible = true;
    slot.hpGroup.visible = true;
    slot.hpFill.material = minionHpMat(m.teamId);
    slot.root.position.set(m.x, slot.visY, m.z);
    slot.root.rotation.y = m.facing;
    slot.root.visible = true;
    restoreSlotSharedMaterial(slot);
    return slot;
  };

  const restoreSlotSharedMaterial = (slot: MinionVisual): void => {
    if (slot.fadingMat) {
      if (slot.staticMesh && slot.fadingMeshes.includes(slot.staticMesh)) {
        const asset = staticAssetCache.get('siege');
        slot.staticMesh.material =
          slot.kind === 'siege'
            ? (asset?.material ?? fallbackSiegeMat)
            : slot.teamId === 0
              ? fallbackMinionBlueMat
              : fallbackMinionRedMat;
      } else if (slot.charModel) {
        const sharedBase = slot.charModel.group.userData._sharedMat as THREE.Material | undefined;
        if (sharedBase) {
          for (const m of slot.fadingMeshes) m.material = sharedBase;
        }
      }
      slot.fadingMat.dispose();
      slot.fadingMat = null;
      slot.fadingMeshes.length = 0;
    }
  };

  const attachFadingMaterial = (slot: MinionVisual, initialOpacity = 1): void => {
    const meshesToFade: THREE.Mesh[] = [];
    slot.bodyHolder.traverse((obj) => {
      if (obj instanceof THREE.Mesh) meshesToFade.push(obj);
    });
    if (meshesToFade.length === 0) return;
    const srcMat = meshesToFade[0]!.material;
    const singleSrc = Array.isArray(srcMat) ? srcMat[0] : srcMat;
    if (!singleSrc) return;
    if (slot.charModel && !slot.charModel.group.userData._sharedMat) {
      slot.charModel.group.userData._sharedMat = singleSrc;
    }
    const clone = cloneMaterialForMinionFade(singleSrc, initialOpacity);
    for (const m of meshesToFade) m.material = clone;
    slot.fadingMat = clone;
    slot.fadingMeshes = meshesToFade;
  };

  const enterMinionDeath = (slot: MinionVisual): void => {
    if (slot.dying) return;
    slot.dying = true;
    slot.deathTimer = 0;
    slot.hpGroup.visible = false;
    slot.ringMesh.visible = false;
    slot.shadowDisc.visible = false;
    if (slot.iceRing) slot.iceRing.visible = false;
    if (slot.anim) {
      slot.anim.play('death', 0);
    }
    // Sao chép vật liệu tạm chỉ cho cá thể đang chết để làm mờ dần mà không làm mờ 70+ lính đang sống
    attachFadingMaterial(slot, 1);
    activeMinions.delete(slot.id);
    dyingMinions.push(slot);
  };

  // Tower projectiles & destruction dust
  const projectiles: TowerProjectile[] = [];
  const dustPuffs: DustPuff[] = [];

  const spawnTowerProjectile = (tower: StructureVisual, world: World, targetId: number): void => {
    const tgt = findAnyCombatTarget(world, targetId);
    const tx = tgt?.x ?? tower.root.position.x;
    const tz = tgt?.z ?? tower.root.position.z;
    const mat = new THREE.MeshBasicMaterial({
      color: tower.teamId === 0 ? 0x60a5fa : 0xff5a36,
      transparent: true,
      opacity: 0.95,
    });
    const mesh = new THREE.Mesh(projSphereGeo, mat);
    const startY = tower.root.position.y + tower.heightM + STRUCTURE_TOP_LIFT; // top crystal
    mesh.position.set(tower.root.position.x, startY, tower.root.position.z);
    group.add(mesh);
    projectiles.push({
      mesh,
      mat,
      startX: tower.root.position.x,
      startY,
      startZ: tower.root.position.z,
      targetId,
      lastTargetX: tx,
      lastTargetY: tamLoGroundHeight(tx, tz) + 1.0,
      lastTargetZ: tz,
      age: 0,
      duration: STRUCTURE_PROJECTILE_DURATION,
    });
  };

  const spawnStructureDust = (x: number, z: number, radius: number): void => {
    const gy = tamLoGroundHeight(x, z);
    for (let i = 0; i < 8; i += 1) {
      const ang = (i / 8) * Math.PI * 2;
      const mat = new THREE.MeshBasicMaterial({
        color: 0xd6d3d1,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(dustGeo, mat);
      mesh.position.set(x + Math.cos(ang) * radius * 0.6, gy + 0.45, z + Math.sin(ang) * radius * 0.6);
      mesh.scale.setScalar(1.2 + (i % 3) * 0.4);
      group.add(mesh);
      dustPuffs.push({
        mesh,
        mat,
        vx: Math.cos(ang) * 2.2,
        vy: 1.6 + (i % 2) * 0.7,
        vz: Math.sin(ang) * 2.2,
        age: 0,
        duration: 0.75,
      });
    }
  };

  const _frustum = new THREE.Frustum();
  /** Phones / tablets: only structures near the view cast a shadow (all of them together are ~2/3 of the shadow map's triangles). */
  const _projScreen = new THREE.Matrix4();
  const _cullPt = new THREE.Vector3();
  const _cullCenter = new THREE.Vector3();
  const _beamStart = new THREE.Vector3();
  const _beamEnd = new THREE.Vector3();
  const _beamDir = new THREE.Vector3();
  const _beamUp = new THREE.Vector3(0, 1, 0);
  const _invRootQuat = new THREE.Quaternion();
  // ---- 16aj: Recall (B) channel VFX: ground aura + light column + rising particles; flash on teleport ----
  const recallDiscTex = makeCanvasTexture(128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.28)');
    g.addColorStop(0.82, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.92, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  });
  const recallColTex = makeCanvasTexture(4, 64, (ctx) => {
    const g = ctx.createLinearGradient(0, 64, 0, 0);
    g.addColorStop(0, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 64);
  });
  const recallDotTex = makeCanvasTexture(32, 32, (ctx) => {
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.4, 'rgba(255,255,255,0.6)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
  });
  const recallDiscGeo = new THREE.PlaneGeometry(2, 2);
  recallDiscGeo.rotateX(-Math.PI / 2);
  const recallColGeo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true);
  recallColGeo.translate(0, 0.5, 0);
  ownedDisposables.push(
    ...[recallDiscTex, recallColTex, recallDotTex].filter((t): t is THREE.CanvasTexture => !!t),
    recallDiscGeo,
    recallColGeo
  );

  const RECALL_PARTICLES = 16;
  const RECALL_COLORS: Readonly<Record<TeamId, number>> = { 0: 0x7dd3fc, 1: 0xfda4af } as Readonly<Record<TeamId, number>>;

  interface RecallFx {
    readonly group: THREE.Group;
    readonly disc: THREE.Mesh;
    readonly column: THREE.Mesh;
    readonly points: THREE.Points;
    readonly discMat: THREE.MeshBasicMaterial;
    readonly colMat: THREE.MeshBasicMaterial;
    readonly dotMat: THREE.PointsMaterial;
    readonly pointGeo: THREE.BufferGeometry;
    readonly seeds: Float32Array;
  }
  const recallFx = new Map<number, RecallFx>();
  const tpSrcFx = new Map<number, RecallFx>();
  const tpDstFx = new Map<number, RecallFx>();
  const TP_RING_HEX = 0xf97316;

  interface RecallFlash {
    readonly group: THREE.Group;
    readonly disc: THREE.Mesh;
    readonly column: THREE.Mesh;
    readonly discMat: THREE.MeshBasicMaterial;
    readonly colMat: THREE.MeshBasicMaterial;
    age: number;
    /** 16ak: level-up flash follows its hero and lasts longer than the recall flash. */
    readonly followId?: number;
    readonly durSec?: number;
    /** 16ap: owner team, so an enemy flash is hidden whenever its spot is outside the local team's vision. */
    readonly teamId: TeamId;
  }
  const recallFlashes: RecallFlash[] = [];
  const RECALL_FLASH_SEC = 0.55;

  const makeRecallMat = (tex: THREE.Texture | undefined, hex: number): THREE.MeshBasicMaterial =>
    new THREE.MeshBasicMaterial({
      ...(tex ? { map: tex } : {}),
      color: hex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, forceSinglePass: true,
    });

  const createRecallFx = (teamId: TeamId, seedId: number, colorOverride?: number): RecallFx => {
    const hex = colorOverride ?? RECALL_COLORS[teamId];
    const groupFx = new THREE.Group();
    groupFx.name = 'tam-lo-recall-fx';
    const discMat = makeRecallMat(recallDiscTex, hex);
    const colMat = makeRecallMat(recallColTex, hex);
    const disc = new THREE.Mesh(recallDiscGeo, discMat);
    disc.position.y = 0.06;
    disc.renderOrder = 2;
    const column = new THREE.Mesh(recallColGeo, colMat);
    column.renderOrder = 3;
    const pointGeo = new THREE.BufferGeometry();
    pointGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RECALL_PARTICLES * 3), 3));
    const dotMat = new THREE.PointsMaterial({
      ...(recallDotTex ? { map: recallDotTex } : {}),
      color: hex,
      size: 0.34,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    const points = new THREE.Points(pointGeo, dotMat);
    points.frustumCulled = false;
    points.renderOrder = 4;
    groupFx.add(disc, column, points);
    group.add(groupFx);
    const seeds = new Float32Array(RECALL_PARTICLES * 3);
    for (let i = 0; i < RECALL_PARTICLES; i += 1) {
      // Deterministic per-fighter phases (no Math.random: golden-ratio sequence).
      seeds[i * 3] = ((i * 0.618034 + seedId * 0.37) % 1) * Math.PI * 2; // angle
      seeds[i * 3 + 1] = (i * 0.381966 + seedId * 0.11) % 1; // phase
      seeds[i * 3 + 2] = 0.55 + ((i * 0.7548 + seedId * 0.29) % 1) * 0.75; // radius
    }
    return { group: groupFx, disc, column, points, discMat, colMat, dotMat, pointGeo, seeds };
  };

  const disposeRecallFx = (fx: RecallFx): void => {
    group.remove(fx.group);
    fx.discMat.dispose();
    fx.colMat.dispose();
    fx.dotMat.dispose();
    fx.pointGeo.dispose();
  };

  const spawnRecallFlash = (x: number, z: number, teamId: TeamId, levelUpOf?: number): void => {
    const hex = levelUpOf !== undefined ? 0xfde047 : RECALL_COLORS[teamId];
    const groupFl = new THREE.Group();
    groupFl.position.set(x, tamLoGroundHeight(x, z), z);
    const discMat = makeRecallMat(recallDiscTex, hex);
    const colMat = makeRecallMat(recallColTex, hex);
    const disc = new THREE.Mesh(recallDiscGeo, discMat);
    disc.position.y = 0.07;
    disc.renderOrder = 2;
    const column = new THREE.Mesh(recallColGeo, colMat);
    column.renderOrder = 3;
    groupFl.add(disc, column);
    group.add(groupFl);
    recallFlashes.push({
      group: groupFl,
      disc,
      column,
      discMat,
      colMat,
      age: 0,
      teamId,
      ...(levelUpOf !== undefined ? { followId: levelUpOf, durSec: 1.0 } : {}),
    });
  };

  const syncRecallFx = (w: World, localTeamId: TeamId, dt: number, elapsedSeconds: number): void => {
    for (const f of w.fighters) {
      const channeling = f.recallTicks > 0 && isFighterActive(f);
      const visible = channeling && (f.teamId === localTeamId || isActorVisibleToTeam(w, f, localTeamId));
      let fx = recallFx.get(f.id);
      if (!visible) {
        if (fx) {
          disposeRecallFx(fx);
          recallFx.delete(f.id);
        }
        continue;
      }
      if (!fx) {
        fx = createRecallFx(f.teamId, f.id);
        recallFx.set(f.id, fx);
      }
      // 23d: Hàn Băng shortens the channel; progress uses the channel's own length.
      const prog = tamLoRecallProgress(f);
      const inAllyBush = f.teamId === localTeamId && getTamLoBushIndex(f.x, f.z) >= 0;
      const bushScale = inAllyBush ? 0.45 : 1;
      const fade = (0.28 + 0.72 * prog) * bushScale;
      fx.group.position.set(f.x, tamLoGroundHeight(f.x, f.z), f.z);
      const pulse = 0.88 + 0.12 * Math.sin(elapsedSeconds * 7 + f.id);
      fx.disc.scale.set(1.35 * pulse, 1, 1.35 * pulse);
      fx.disc.rotation.y = elapsedSeconds * 0.9;
      fx.discMat.opacity = 0.9 * fade;
      const colR = 1.05 - prog * 0.25;
      fx.column.scale.set(colR, 1.4 + prog * 3.4, colR);
      fx.colMat.opacity = (0.75 * prog + 0.12) * fade;
      fx.dotMat.opacity = Math.min(1, (0.28 + 0.72 * prog) * 1.1) * bushScale;
      const pos = fx.pointGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < RECALL_PARTICLES; i += 1) {
        const ang = fx.seeds[i * 3]! + elapsedSeconds * 1.6;
        const phase = (fx.seeds[i * 3 + 1]! + elapsedSeconds * 0.55) % 1;
        const rad = fx.seeds[i * 3 + 2]! * (1 - phase * 0.45);
        pos.setXYZ(i, Math.cos(ang) * rad, 0.1 + phase * 3.6, Math.sin(ang) * rad);
      }
      pos.needsUpdate = true;
    }
    for (const [id, fx] of recallFx) {
      if (!w.fighters.some((f) => f.id === id)) {
        disposeRecallFx(fx);
        recallFx.delete(id);
      }
    }
    // 79: Dịch Chuyển orange channel rings at BOTH caster and destination.
    const updateTpRing = (
      map: Map<number, RecallFx>,
      id: number,
      teamId: TeamId,
      seedOffset: number,
      visible: boolean,
      x: number,
      z: number,
      prog: number,
    ): void => {
      let fx = map.get(id);
      if (!visible) {
        if (fx) {
          disposeRecallFx(fx);
          map.delete(id);
        }
        return;
      }
      if (!fx) {
        fx = createRecallFx(teamId, id + seedOffset, TP_RING_HEX);
        map.set(id, fx);
      }
      const fade = 0.35 + 0.65 * prog;
      fx.group.position.set(x, tamLoGroundHeight(x, z), z);
      const pulse = 0.88 + 0.12 * Math.sin(elapsedSeconds * 7 + id + seedOffset);
      fx.disc.scale.set(1.35 * pulse, 1, 1.35 * pulse);
      fx.disc.rotation.y = elapsedSeconds * 0.9;
      fx.discMat.opacity = 0.92 * fade;
      const colR = 1.05 - prog * 0.25;
      fx.column.scale.set(colR, 1.4 + prog * 3.4, colR);
      fx.colMat.opacity = (0.78 * prog + 0.14) * fade;
      fx.dotMat.opacity = Math.min(1, (0.32 + 0.68 * prog) * 1.1);
      const pos = fx.pointGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < RECALL_PARTICLES; i += 1) {
        const ang = fx.seeds[i * 3]! + elapsedSeconds * 1.6;
        const phase = (fx.seeds[i * 3 + 1]! + elapsedSeconds * 0.55) % 1;
        const rad = fx.seeds[i * 3 + 2]! * (1 - phase * 0.45);
        pos.setXYZ(i, Math.cos(ang) * rad, 0.1 + phase * 3.6, Math.sin(ang) * rad);
      }
      pos.needsUpdate = true;
    };
    for (const f of w.fighters) {
      const sub = f.subSkills;
      const tpActive = Boolean(sub && sub.tpChannelTicks > 0 && isFighterActive(f));
      const prog = tpActive && sub ? Math.min(1, Math.max(0, 1 - sub.tpChannelTicks / Math.max(1, SUB_TP_CHANNEL_TICKS))) : 0;
      const srcVis = tpActive && (f.teamId === localTeamId || isActorVisibleToTeam(w, f, localTeamId));
      const dstX = sub?.tpTargetX ?? f.x;
      const dstZ = sub?.tpTargetZ ?? f.z;
      const dstVis = tpActive && (f.teamId === localTeamId || isTamLoPointVisibleToTeam(w, dstX, dstZ, localTeamId));
      updateTpRing(tpSrcFx, f.id, f.teamId, 100, srcVis, f.x, f.z, prog);
      updateTpRing(tpDstFx, f.id, f.teamId, 200, dstVis, dstX, dstZ, prog);
    }
    for (const [id, fx] of tpSrcFx) {
      if (!w.fighters.some((f) => f.id === id)) {
        disposeRecallFx(fx);
        tpSrcFx.delete(id);
      }
    }
    for (const [id, fx] of tpDstFx) {
      if (!w.fighters.some((f) => f.id === id)) {
        disposeRecallFx(fx);
        tpDstFx.delete(id);
      }
    }
    for (let i = recallFlashes.length - 1; i >= 0; i -= 1) {
      const fl = recallFlashes[i]!;
      fl.age += dt;
      if (fl.followId !== undefined) {
        const hero = w.fighters.find((f) => f.id === fl.followId);
        if (hero) fl.group.position.set(hero.x, tamLoGroundHeight(hero.x, hero.z), hero.z);
      }
      fl.group.visible = fl.teamId === localTeamId || isTamLoPointVisibleToTeam(w, fl.group.position.x, fl.group.position.z, localTeamId);
      const t = fl.age / (fl.durSec ?? RECALL_FLASH_SEC);
      if (t >= 1) {
        group.remove(fl.group);
        fl.discMat.dispose();
        fl.colMat.dispose();
        recallFlashes.splice(i, 1);
        continue;
      }
      const a = 1 - t;
      fl.disc.scale.set(1.4 + t * 2.4, 1, 1.4 + t * 2.4);
      fl.discMat.opacity = a;
      const cr = 1.0 * (1 - t * 0.6);
      fl.column.scale.set(cr, 2.0 + t * 5.5, cr);
      fl.colMat.opacity = a * 0.95;
    }
  };

  const seenAliveIds = new Set<number>();
  let disposed = false;
  // 23d: jungle monsters (models, anims, HP bars, slam / burn effects).
  const jungle = createTamLoJungle(group, { skipAssetFetch, buildQueue });
  // 24a: Mắt canh wards + targeting preview.
  const wardsRender = createTamLoWardsRender(group);

  return {
    sync(
      w: World,
      deltaSeconds: number,
      elapsedSeconds: number,
      camera: THREE.Camera,
      focus: THREE.Vector3
    ): void {
      if (disposed) return;
      const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
      const localFighter = w.fighters.find((f) => f.id === localPlayerId) ?? w.fighters[0];
      const localTeamId: TeamId = localFighter?.teamId ?? 0;

      // Sync Tam Lộ 2D fog-of-war texture & active stealth bush translucency
      const tamLoEnv = ensureFogAttached();
      if (tamLoEnv) {
        for (const [k, m] of structMatCache.entries()) {
          attachTamLoFogToMaterial(m, tamLoEnv.fogUniforms, `struct-${k}`);
        }
        const localBushIdx =
          localFighter && localFighter.hp > 0 && localFighter.state !== 'dead' && localFighter.state !== 'respawnHidden'
            ? getTamLoBushIndex(localFighter.x, localFighter.z)
            : -1;
        tamLoEnv.syncVision(w, localTeamId, localBushIdx, dt);
      }

      if (prewarmParked && dt > 0) {
        // They stayed in the scene for the shader warm-up; from now on only models in use are part of it.
        prewarmParked = false;
        for (const o of warmupOnly) group.remove(o);
        warmupOnly.length = 0;
        for (const team of Object.values(freePools)) for (const list of Object.values(team)) for (const slot of list) group.remove(slot.root);
      }
      camera.updateMatrixWorld();
      _projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_projScreen);
      // 29: cull around where the camera looks, not around the hero (minimap pan / dead look-around).
      const cullCenter = resolveTamLoCullCenter(camera, focus, _cullCenter);

      // 1. Sync 14 công trình (khiên bất tử, thanh máu, lún khi bị phá) + tia đỏ nhắm người chơi
      let activeBeamTower: StructureState | null = null;
      for (const s of w.structures) {
        const sv = structureVisuals.get(s.id);
        if (!sv) continue;
        // 16aj: model stays fixed as placed (no rotation toward targets); shots come from the top crystal.
        const alive = isStructureActive(s);
        if (alive === sv.destroyed) refreshStillShadows();
        if (alive) {
          sv.destroyed = false;
          sv.sinkProgress = 0;
          sv.modelHolder.visible = true;
          sv.modelHolder.position.y = 0;
          sv.rubbleGroup.visible = false;
          sv.teamRing.visible = true;
          sv.rangeRing.visible = sv.kind !== 'barracks';
          sv.accentCrystal.position.y = (sv.heightM + STRUCTURE_TOP_LIFT + Math.sin(elapsedSeconds * 3.0 + s.id) * 0.14) / sv.modelScale;
          sv.hpGroup.visible = true;
          sv.hpGroup.quaternion.copy(camera.quaternion);
          const asset = staticAssetCache.get(sv.kind === 'tower' ? 'tower' : 'nexus');
          if (asset?.far && (sv.modelMesh.geometry === asset.geometry || sv.modelMesh.geometry === asset.far)) {
            const isFar = sv.modelMesh.geometry === asset.far;
            const d = camera.position.distanceTo(sv.root.position);
            if (isFar ? d < STRUCTURE_FAR_M * 0.93 : d > STRUCTURE_FAR_M) sv.modelMesh.geometry = isFar ? asset.geometry : asset.far;
          }
          const ratio = Math.max(0.001, Math.min(1, s.hp / Math.max(1, s.maxHp)));
          sv.hpFill.scale.x = sv.hpBarW * ratio;

          if (s.teamId !== localTeamId && s.targetId === localPlayerId && localFighter && localFighter.hp > 0) {
            activeBeamTower = s;
          }
        } else {
          sv.destroyed = true;
          sv.hpGroup.visible = false;
          sv.teamRing.visible = false;
          sv.rangeRing.visible = false;
          sv.rubbleGroup.visible = true;
          if (sv.sinkProgress < 1) {
            sv.sinkProgress = Math.min(1, sv.sinkProgress + dt * 1.6);
            sv.modelHolder.position.y = -sv.sinkProgress * sv.heightM * 1.05;
            sv.modelHolder.visible = sv.sinkProgress < 1;
            if (!sv.modelHolder.visible) refreshStillShadows();
          } else {
            sv.modelHolder.visible = false;
          }
        }
      }

      if (activeBeamTower && localFighter) {
        const towerY = tamLoGroundHeight(activeBeamTower.x, activeBeamTower.z);
        _beamStart.set(
          activeBeamTower.x,
          towerY + ((activeBeamTower.structureKind === 'nexus' ? 10.0 : 7.0) * STRUCTURE_SCALE) + STRUCTURE_TOP_LIFT,
          activeBeamTower.z
        );
        _beamEnd.set(localFighter.x, tamLoGroundHeight(localFighter.x, localFighter.z) + 1.05, localFighter.z);
        _beamDir.subVectors(_beamEnd, _beamStart);
        const len = _beamDir.length();
        if (len > 0.05) {
          towerTargetBeam.visible = true;
          towerTargetBeam.position.copy(_beamStart).addScaledVector(_beamDir, 0.5);
          towerTargetBeam.scale.set(1, len, 1);
          towerTargetBeam.quaternion.setFromUnitVectors(_beamUp, _beamDir.normalize());
          beamMat.opacity = 0.72 + Math.sin(elapsedSeconds * 16) * 0.22;
        } else {
          towerTargetBeam.visible = false;
        }
      } else {
        towerTargetBeam.visible = false;
      }

      syncRecallFx(w, localTeamId, dt, elapsedSeconds);

      // 2. Sync đạn tháp bay
      for (let i = projectiles.length - 1; i >= 0; i -= 1) {
        const p = projectiles[i]!;
        p.age += dt;
        const tgt = findAnyCombatTarget(w, p.targetId);
        if (tgt) {
          p.lastTargetX = tgt.x;
          p.lastTargetY = tamLoGroundHeight(tgt.x, tgt.z) + 1.0;
          p.lastTargetZ = tgt.z;
        }
        const t = Math.min(1, p.age / p.duration);
        const arcY = Math.sin(t * Math.PI) * 0.65;
        p.mesh.position.set(
          p.startX + (p.lastTargetX - p.startX) * t,
          p.startY + (p.lastTargetY - p.startY) * t + arcY,
          p.startZ + (p.lastTargetZ - p.startZ) * t
        );
        // 16ap: a tower shot is drawn only while its current position is visible (own-team shots are always inside own vision).
        p.mesh.visible = isTamLoPointVisibleToTeam(w, p.mesh.position.x, p.mesh.position.z, localTeamId);
        if (t >= 1) {
          group.remove(p.mesh);
          p.mat.dispose();
          projectiles.splice(i, 1);
        }
      }

      // 3. Sync khói bụi phá huỷ
      for (let i = dustPuffs.length - 1; i >= 0; i -= 1) {
        const d = dustPuffs[i]!;
        d.age += dt;
        const u = Math.min(1, d.age / d.duration);
        d.mesh.position.x += d.vx * dt;
        d.mesh.position.y += d.vy * dt;
        d.mesh.position.z += d.vz * dt;
        d.vy = Math.max(-1.0, d.vy - 2.6 * dt);
        d.mat.opacity = 0.72 * (1 - u);
        if (u >= 1) {
          group.remove(d.mesh);
          d.mat.dispose();
          dustPuffs.splice(i, 1);
        }
      }

      // 4. Sync 70+ lính đang sống với culling ngoài camera/khoảng cách
      seenAliveIds.clear();
      for (const m of w.minions) {
        if (!isMinionActive(m)) continue;
        seenAliveIds.add(m.id);
        let mv = activeMinions.get(m.id);
        if (!mv) {
          mv = acquireMinionSlot(m);
          activeMinions.set(m.id, mv);
        }

        const simVisible = m.teamId === localTeamId || isActorVisibleToTeam(w, m, localTeamId);
        const dxF = m.x - cullCenter.x;
        const dzF = m.z - cullCenter.z;
        const inDist = dxF * dxF + dzF * dzF <= MINION_CULL_DIST_SQ;
        _cullPt.set(m.x, mv.visY + 0.9, m.z);
        const visible = simVisible && inDist && _frustum.containsPoint(_cullPt);

        // 16an: ease the drawn pose toward the sim pose (sim steps once per tick; frames between ticks used to look idle/snap).
        {
          const jump = Math.hypot(m.x - mv.visX, m.z - mv.visZ);
          if (jump > 3) {
            mv.visX = m.x;
            mv.visZ = m.z;
            mv.visY = tamLoGroundHeight(m.x, m.z);
            mv.visFacing = m.facing;
          } else {
            const kp = 1 - Math.exp(-dt * 22);
            mv.visX += (m.x - mv.visX) * kp;
            mv.visZ += (m.z - mv.visZ) * kp;
            const targetY = tamLoGroundHeight(mv.visX, mv.visZ);
            const ky = 1 - Math.exp(-dt * 28);
            mv.visY += (targetY - mv.visY) * ky;
            let da = m.facing - mv.visFacing;
            da -= Math.PI * 2 * Math.round(da / (Math.PI * 2));
            mv.visFacing += da * (1 - Math.exp(-dt * 12));
          }
        }
        mv.root.position.set(mv.visX, mv.visY, mv.visZ);
        mv.root.rotation.y = mv.visFacing;

        if (!visible) {
          mv.root.visible = false;
          mv.prevX = m.x;
          mv.prevZ = m.z;
          continue;
        }

        if (!mv.root.visible) {
          mv.root.visible = true;
          mv.root.updateMatrixWorld(true); // hidden models keep old matrices; the arm fitting below reads them
        }
        if (mv.poseReset) {
          mv.poseReset = false;
          mv.anim?.play('idle', 0);
        }
        if (Math.hypot(m.x - mv.prevX, m.z - mv.prevZ) > 0.002) mv.moveHold = 0.22;
        else mv.moveHold = Math.max(0, mv.moveHold - dt);
        const moved = mv.moveHold > 0;
        mv.prevX = m.x;
        mv.prevZ = m.z;

        const ratio = Math.max(0.01, Math.min(1, m.hp / Math.max(1, m.maxHp)));
        const barW = m.minionKind === 'siege' ? 1.1 : m.minionKind === 'brute' ? 1.0 : 0.78;
        mv.hpFill.scale.x = barW * ratio;
        _invRootQuat.setFromAxisAngle(_beamUp, -mv.visFacing);
        mv.hpGroup.quaternion.copy(_invRootQuat).multiply(camera.quaternion);

        // 23d: Hàn Băng aura (allied holder within 10m): faint pulsing frost ring under the minion.
        const iced = isMinionInIceAura(w, m);
        if (iced && !mv.iceRing) {
          mv.iceRing = new THREE.Mesh(iceRingGeo, iceRingMat);
          mv.iceRing.position.y = 0.03;
          mv.iceRing.renderOrder = 1;
          mv.root.add(mv.iceRing);
        }
        if (mv.iceRing) {
          mv.iceRing.visible = iced;
          if (iced) mv.iceRing.scale.setScalar((mv.kind === 'brute' ? TAM_LO_BRUTE_SCALE : mv.kind === 'siege' ? 1.4 : 1) * (1 + 0.06 * Math.sin(elapsedSeconds * 4 + mv.id)));
        }

        const isAttacking = m.attackCooldown > TAM_LO_MINION_ATTACK_INTERVAL_TICKS - 18;
        if (mv.kind === 'siege') {
          if (moved) {
            mv.walkPhase += dt * 11;
            mv.bodyHolder.position.y = Math.abs(Math.sin(mv.walkPhase)) * 0.06;
            mv.bodyHolder.rotation.z = Math.sin(mv.walkPhase) * 0.045;
          } else {
            mv.bodyHolder.position.y = 0;
            mv.bodyHolder.rotation.z = 0;
          }
          if (isAttacking) {
            const p = (TAM_LO_MINION_ATTACK_INTERVAL_TICKS - m.attackCooldown) / 18;
            mv.bodyHolder.position.z = Math.sin(p * Math.PI) * 0.34;
          } else {
            mv.bodyHolder.position.z = 0;
          }
        } else if (mv.anim) {
          const desired = isAttacking ? 'normal' : moved ? 'run' : 'idle';
          if (mv.anim.currentAnim !== desired) {
            mv.anim.play(desired, 0.06);
          }
          mv.anim.update(dt);
          if (mv.charModel) straightenMinionTorso(mv.charModel, mv.anim.currentAnim);
        }
      }

      for (const [id, mv] of activeMinions.entries()) {
        if (!seenAliveIds.has(id)) {
          enterMinionDeath(mv);
        }
      }

      jungle.sync(w, dt, elapsedSeconds, camera, _frustum, cullCenter, localTeamId);
      wardsRender.sync(
        w,
        localTeamId,
        localFighter && isFighterActive(localFighter) ? { x: localFighter.x, z: localFighter.z } : null,
        elapsedSeconds,
      );

      // 5. Cập nhật lính đang chạy clip chết rồi mờ dần
      for (let i = dyingMinions.length - 1; i >= 0; i -= 1) {
        const dv = dyingMinions[i]!;
        if (dv.teamId !== localTeamId) {
          // 16ap: hide dying enemy minions (corpse + death clip) the moment their spot leaves the local team's vision
          // (open ground as well as bushes; the old check only covered bushes).
          if (!isTamLoPointVisibleToTeam(w, dv.prevX, dv.prevZ, localTeamId)) {
            dv.root.visible = false;
          }
        }
        dv.deathTimer += dt;
        if (dv.anim) {
          dv.anim.update(dt);
        } else if (dv.kind === 'siege') {
          const tilt = Math.min(1, dv.deathTimer / 0.35);
          dv.bodyHolder.rotation.x = tilt * 0.28;
        }
        if (dv.deathTimer >= MINION_DEATH_CLIP_SEC) {
          const fadeU = Math.min(1, (dv.deathTimer - MINION_DEATH_CLIP_SEC) / MINION_DEATH_FADE_SEC);
          if (dv.fadingMat) {
            dv.fadingMat.opacity = Math.max(0, 1 - fadeU);
          }
          if (fadeU >= 1) {
            dv.root.visible = false;
            restoreSlotSharedMaterial(dv);
            dyingMinions.splice(i, 1);
            const teamPool = freePools[dv.teamId][dv.kind];
            if (teamPool.length < 48) {
              dv.poseReset = true;
              teamPool.push(dv);
              group.remove(dv.root); // pooled models cost nothing per frame outside the scene
            } else {
              group.remove(dv.root);
              if (dv.anim) dv.anim.dispose();
              if (dv.charModel) dv.charModel.dispose();
            }
          }
        }
      }
    },

    onTickEvents(events: readonly SimEvent[], w: World): void {
      if (disposed) return;
      jungle.onTickEvents(events, w);
      for (const ev of events) {
        if (ev.type === 'hit' && ev.skillId === 'towerShot') {
          const sv = structureVisuals.get(ev.actor);
          if (sv && !sv.destroyed) {
            spawnTowerProjectile(sv, w, ev.targetId);
          }
        } else if (ev.type === 'proc' && ev.procId === 'recall') {
          // Teleport completed: flash at departure (last channel position) and at the fountain arrival.
          const lf = w.fighters.find((f) => f.id === localPlayerId) ?? w.fighters[0];
          const lt: TeamId = lf?.teamId ?? 0;
          const fx = recallFx.get(ev.actor);
          if (fx) spawnRecallFlash(fx.group.position.x, fx.group.position.z, w.fighters.find((f) => f.id === ev.actor)?.teamId ?? lt);
          const caster = w.fighters.find((f) => f.id === ev.actor);
          if (caster && (caster.teamId === lt || isActorVisibleToTeam(w, caster, lt))) {
            spawnRecallFlash(caster.x, caster.z, caster.teamId);
          }
        } else if (ev.type === 'levelUp') {
          // 16ak: short golden light pillar + ring under every visible hero that levels up.
          const lf = w.fighters.find((f) => f.id === localPlayerId) ?? w.fighters[0];
          const lvTeam: TeamId = lf?.teamId ?? 0;
          const hero = w.fighters.find((f) => f.id === ev.actor);
          if (hero && (hero.teamId === lvTeam || isActorVisibleToTeam(w, hero, lvTeam))) {
            spawnRecallFlash(hero.x, hero.z, hero.teamId, hero.id);
          }
        } else if (ev.type === 'death') {
          const sv = structureVisuals.get(ev.actor);
          if (sv && !sv.destroyed) {
            sv.destroyed = true;
            const dustTeam: TeamId = (w.fighters.find((f) => f.id === localPlayerId) ?? w.fighters[0])?.teamId ?? 0;
            if (sv.teamId === dustTeam || isTamLoPointVisibleToTeam(w, sv.root.position.x, sv.root.position.z, dustTeam)) {
              spawnStructureDust(sv.root.position.x, sv.root.position.z, sv.radiusM);
            }
          }
          const mv = activeMinions.get(ev.actor);
          if (mv) {
            enterMinionDeath(mv);
          }
        }
      }
    },

    getActorPos(actorId: number): { readonly x: number; readonly z: number; readonly topY: number } | null {
      const sv = structureVisuals.get(actorId);
      if (sv) {
        return {
          x: sv.root.position.x,
          z: sv.root.position.z,
          topY: sv.root.position.y + sv.heightM + 0.5,
        };
      }
      const mv = activeMinions.get(actorId) ?? dyingMinions.find((d) => d.id === actorId);
      if (mv) {
        return {
          x: mv.root.position.x,
          z: mv.root.position.z,
          topY: mv.root.position.y + (mv.kind === 'siege' ? 2.0 : mv.kind === 'brute' ? 2.1 : 1.65),
        };
      }
      return jungle.getActorPos(actorId);
    },

    getActorPickBounds(actorId: number): TamLoPickBounds | null {
      const sv = structureVisuals.get(actorId);
      if (sv && !sv.destroyed) {
        const x = sv.root.position.x;
        const gy = sv.root.position.y;
        const z = sv.root.position.z;
        const r = sv.radiusM;
        return {
          x,
          z,
          yOffset: gy,
          minX: x - r,
          maxX: x + r,
          minY: gy,
          maxY: gy + sv.heightM,
          minZ: z - r,
          maxZ: z + r,
        };
      }
      const mv = activeMinions.get(actorId);
      if (mv && !mv.dying) {
        const x = mv.root.position.x;
        const gy = mv.root.position.y;
        const z = mv.root.position.z;
        const r = mv.kind === 'siege' ? 0.72 : mv.kind === 'brute' ? 0.6 : 0.45;
        const h = mv.kind === 'siege' ? 1.85 : mv.kind === 'brute' ? 2.0 : 1.55;
        return {
          x,
          z,
          yOffset: gy,
          minX: x - r,
          maxX: x + r,
          minY: gy,
          maxY: gy + h,
          minZ: z - r,
          maxZ: z + r,
        };
      }
      return jungle.getActorPickBounds(actorId);
    },

    setWardAim(aim: TamLoWardAim | null): void {
      wardsRender.setAim(aim);
    },
    getStats(): TamLoEntitiesStats {
      let visibleMinions = 0;
      activeMinions.forEach((mv) => {
        if (mv.root.visible) visibleMinions += 1;
      });
      return {
        structureCount: structureVisuals.size,
        visibleMinions,
        totalTrackedMinions: activeMinions.size + dyingMinions.length,
        activeProjectiles: projectiles.length,
      };
    },

    async prewarm(): Promise<void> {
      if (skipAssetFetch || typeof fetch !== 'function') return;
      // The siege engine's own material must be there too, or its shader is built in the middle of the match.
      const jobs: Promise<unknown>[] = [jungle.prewarm(), preloadTamLoModels()];
      for (const teamId of [0, 1] as const) {
        for (const [minionKind, perLane] of [['melee', TAM_LO_MELEE_PER_WAVE], ['ranged', TAM_LO_RANGED_PER_WAVE], ['siege', 1]] as const) {
          for (let i = 0; i < perLane * 3; i += 1) {
            const slot = createMinionSlot({ id: i, minionKind, teamId, x: 0, z: 0, facing: 0 } as MinionState);
            slot.root.visible = false;
            freePools[teamId][minionKind].push(slot);
            jobs.push(slot.ready);
          }
        }
      }
      // Stand-in shown for a moment when a wave needs more models than were built ahead.
      for (const mat of [fallbackMinionBlueMat, fallbackMinionRedMat]) {
        const standIn = new THREE.Mesh(fallbackMinionGeo, mat);
        standIn.name = 'tam-lo-minion-stand-in';
        standIn.visible = false;
        warmupOnly.push(standIn);
        group.add(standIn);
      }
      await Promise.all(jobs);
      buildQueue.spread = true;
      prewarmParked = true;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const p of projectiles) p.mat.dispose();
      projectiles.length = 0;
      for (const d of dustPuffs) d.mat.dispose();
      dustPuffs.length = 0;
      for (const fx of recallFx.values()) disposeRecallFx(fx);
      recallFx.clear();
      for (const fx of tpSrcFx.values()) disposeRecallFx(fx);
      tpSrcFx.clear();
      for (const fx of tpDstFx.values()) disposeRecallFx(fx);
      tpDstFx.clear();
      for (const fl of recallFlashes) {
        group.remove(fl.group);
        fl.discMat.dispose();
        fl.colMat.dispose();
      }
      recallFlashes.length = 0;
      const disposeSlot = (mv: MinionVisual) => {
        restoreSlotSharedMaterial(mv);
        if (mv.anim) mv.anim.dispose();
        if (mv.charModel) mv.charModel.dispose();
      };
      activeMinions.forEach(disposeSlot);
      activeMinions.clear();
      dyingMinions.forEach(disposeSlot);
      dyingMinions.length = 0;
      for (const teamPool of Object.values(freePools)) {
        for (const list of Object.values(teamPool)) {
          list.forEach(disposeSlot);
          list.length = 0;
        }
      }
      jungle.dispose();
      wardsRender.dispose();
      for (const d of ownedDisposables) d.dispose();
      scene.remove(group);
    },
  };
}

export { SIM_TICK_RATE };
