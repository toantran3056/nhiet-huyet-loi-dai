import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadGlb } from '../deviceTier';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assetUrl } from '../../assetUrl';
import { t } from '../../i18n';
import { isFighterActive } from '../../sim/entity';
import { JUNGLE_MONSTERS, JUNGLE_SLAM_RADIUS, TAM_LO_JUNGLE_CAMPS } from '../../sim/tamLo/jungle';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { isActorVisibleToTeam, isTamLoPointVisibleToTeam } from '../../sim/tamLo/vision';
import type { JungleMonsterKind, MonsterState, SimEvent, TeamId, World } from '../../sim/types';
import { createCharacterAnimController, type CharacterAnimController } from '../character/anims';
import { getBodyLodThresholds, pickLodLevel } from '../character/lod';
import { createCharacterModel, preloadCharacterAssets, type CharacterModelHandle } from '../character/model';
import { getCharacterEnvMap } from '../character/textures';
import { createBuildQueue, type BuildQueue } from '../buildQueue';
import { tamLoGroundHeight } from './tamLoHeight';

/**
 * 23d Tam Lộ jungle monsters ("quái rừng"): models, animation, HP bars, Bắc hải cung chủ slam, Buff Đỏ burn on heroes.
 * Render-only: reads `world.tamLo.monsters` (sim 23b) and never mutates the sim.
 *
 * - Rigged monsters (Sơn tặc, Viking, Bắc hải cung chủ, Xích tinh ưng, Dị nhân) reuse the hero/boss clip sets through
 *   `createCharacterModel` (SkeletonUtils clone, one shared material per kind). The swing clip is time-warped so its
 *   impact frame lands on the sim damage tick (`attackTick`; the next swing is anticipated from `attackCooldown`).
 * - Static monsters (Cóc, Huyết lang, Thực nhân hoa, Dã miêu) share one geometry/material per kind and move procedurally.
 * - Fog: a monster is drawn only while its spot is visible to the local team. Hidden / far / off-screen monsters skip
 *   their animation update.
 */

type ProcStyle = 'toad' | 'wolf' | 'flower' | 'cat';
type StaticModelKey = 'coc' | 'huyetLang' | 'thucNhanHoa' | 'daMieu';

interface KindVisualSpec {
  /** characterModels.ts id of a rigged monster. */
  readonly skinned?: string;
  /** Shared static model + its procedural motion. */
  readonly staticKey?: StaticModelKey;
  readonly proc?: ProcStyle;
  /** Uniform scale of the body holder (small monsters reuse the big model). */
  readonly scale: number;
  /** Drawn height in metres (HP bar, pick box). */
  readonly height: number;
  /** Half width of the pick box. */
  readonly halfWidth: number;
  /** Clip tick of the weapon impact in the rigged `normal` clip (60 clip ticks per second of clip). */
  readonly impactTick: number;
  readonly hpW: number;
  readonly boss?: boolean;
}

const STATIC_URLS: Readonly<Record<StaticModelKey, string>> = {
  coc: assetUrl('/models/tl-quai-coc.glb'),
  huyetLang: assetUrl('/models/tl-quai-huyet-lang.glb'),
  thucNhanHoa: assetUrl('/models/tl-quai-thuc-nhan-hoa.glb'),
  daMieu: assetUrl('/models/tl-quai-da-mieu.glb'),
};

/** Sizes follow the sim body radius (jungle.ts): big 0.8-1.2m, small 0.4-0.6m. */
export const TAM_LO_JUNGLE_VISUALS: Readonly<Record<JungleMonsterKind, KindVisualSpec>> = {
  coc: { staticKey: 'coc', proc: 'toad', scale: 1, height: 1.3, halfWidth: 0.9, impactTick: 0, hpW: 1.1 },
  sonTac: { skinned: 'jungleSonTac', scale: 1, height: 2.0, halfWidth: 0.6, impactTick: 24, hpW: 1.1 },
  huyetLang: { staticKey: 'huyetLang', proc: 'wolf', scale: 1, height: 1.3, halfWidth: 0.8, impactTick: 0, hpW: 1.0 },
  huyetLangNho: { staticKey: 'huyetLang', proc: 'wolf', scale: 0.7, height: 0.91, halfWidth: 0.55, impactTick: 0, hpW: 0.75 },
  ung: { skinned: 'jungleUng', scale: 1.2, height: 1.44, halfWidth: 0.55, impactTick: 24, hpW: 0.9 },
  ungNho: { skinned: 'jungleUng', scale: 1.2 * 0.6, height: 0.86, halfWidth: 0.4, impactTick: 24, hpW: 0.65 },
  thucNhanHoa: { staticKey: 'thucNhanHoa', proc: 'flower', scale: 1, height: 2.4, halfWidth: 1.0, impactTick: 0, hpW: 1.2 },
  diNhan: { skinned: 'jungleDiNhan', scale: 1, height: 2.2, halfWidth: 0.7, impactTick: 92, hpW: 1.1 },
  diNhanNho: { skinned: 'jungleDiNhanNho', scale: 1, height: 1.3, halfWidth: 0.45, impactTick: 74, hpW: 0.7 },
  bacHai: { skinned: 'jungleBacHai', scale: 1, height: 3.4, halfWidth: 1.1, impactTick: 24, hpW: 2.4, boss: true },
  viking: { skinned: 'jungleViking', scale: 1, height: 3.0, halfWidth: 1.1, impactTick: 24, hpW: 2.4, boss: true },
  daMieu: { staticKey: 'daMieu', proc: 'cat', scale: 1.5, height: 0.9, halfWidth: 0.5, impactTick: 0, hpW: 0.7 },
};

const SKINNED_IDS: readonly string[] = ['jungleSonTac', 'jungleViking', 'jungleBacHai', 'jungleUng', 'jungleDiNhan', 'jungleDiNhanNho'];

// ---- Static model cache ------------------------------------------------------------------------------------------------
const staticTemplates = new Map<StaticModelKey, THREE.Object3D>();
const staticPromises = new Map<StaticModelKey, Promise<THREE.Object3D | null>>();

function loadStaticTemplate(key: StaticModelKey): Promise<THREE.Object3D | null> {
  const hit = staticTemplates.get(key);
  if (hit) return Promise.resolve(hit);
  if (typeof fetch !== 'function') return Promise.resolve(null);
  let p = staticPromises.get(key);
  if (!p) {
    p = (async () => {
      try {
        await MeshoptDecoder.ready;
        const loader = new GLTFLoader();
        loader.setMeshoptDecoder(MeshoptDecoder);
        const gltf = await loadGlb(loader, STATIC_URLS[key]);
        const envMap = getCharacterEnvMap();
        const shared = new Map<THREE.Material, THREE.Material>();
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const src = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material;
          let mat = shared.get(src);
          if (!mat) {
            const std = src instanceof THREE.MeshStandardMaterial ? src : new THREE.MeshStandardMaterial({ color: 0x9ca3af });
            std.envMap = envMap;
            std.envMapIntensity = 0.85;
            std.side = THREE.FrontSide;
            mat = std;
            shared.set(src, mat);
          }
          mesh.material = mat;
          mesh.castShadow = false;
          mesh.receiveShadow = false;
        });
        staticTemplates.set(key, gltf.scene);
        return gltf.scene;
      } catch {
        staticPromises.delete(key);
        return null;
      }
    })();
    staticPromises.set(key, p);
  }
  return p;
}

let preloadPromise: Promise<void> | null = null;

/** Loads every jungle model (static GLBs + rigged bodies and their clips) into the caches the renderer uses. */
export function preloadTamLoJungleModels(): Promise<void> {
  if (!preloadPromise) {
    preloadPromise = Promise.all([
      ...(Object.keys(STATIC_URLS) as StaticModelKey[]).map((k) => loadStaticTemplate(k)),
      ...SKINNED_IDS.map((id) => preloadCharacterAssets(id)),
    ])
      .then(() => undefined)
      .catch(() => {
        preloadPromise = null;
      });
  }
  return preloadPromise;
}

// ---- Swing timing ------------------------------------------------------------------------------------------------------
/** Sim ticks of wind-up before the hit (rigged: the clip's lead-in squeezed into <= 45% of the swing interval). */
export function jungleSwingWindupTicks(kind: JungleMonsterKind): number {
  const spec = TAM_LO_JUNGLE_VISUALS[kind];
  const interval = JUNGLE_MONSTERS[kind].intervalTicks;
  const lead = spec.skinned ? spec.impactTick : 16;
  return Math.max(6, Math.min(lead, Math.round(interval * 0.45)));
}

/**
 * Swing phase of a monster in sim ticks relative to its hit (negative = wind-up, >= 0 = follow-through), or null when it
 * is not swinging. `simNow` = world.tick + sub-tick fraction; `inReach` = the current target is inside the swing reach.
 */
export function jungleSwingPhase(
  m: Pick<MonsterState, 'monsterKind' | 'attackTick' | 'attackCooldown' | 'state'>,
  simNow: number,
  tickFrac: number,
  inReach: boolean,
): number | null {
  const def = JUNGLE_MONSTERS[m.monsterKind];
  if (def.dmg <= 0) return null;
  const windup = jungleSwingWindupTicks(m.monsterKind);
  const recover = Math.max(4, def.intervalTicks - windup);
  if (m.attackTick >= 0) {
    const rel = simNow - m.attackTick;
    if (rel >= 0 && rel < recover) return rel;
  }
  if (m.state === 'fight' && inReach && m.attackCooldown <= windup) {
    return -Math.max(0, m.attackCooldown - tickFrac);
  }
  return null;
}

/** Procedural lunge (metres forward, -0.1..0.3) and "open" factor (0..1, jaw / head peck) for a swing phase. */
export function jungleLungeCurve(rel: number, windup: number, recover: number): { lunge: number; open: number } {
  if (rel < 0) {
    const u = Math.max(0, Math.min(1, 1 + rel / windup));
    if (u < 0.7) {
      const k = u / 0.7;
      return { lunge: -0.1 * Math.sin((k * Math.PI) / 2), open: 0.35 * k };
    }
    const k = (u - 0.7) / 0.3;
    return { lunge: -0.1 + 0.4 * k * k, open: 0.35 + 0.65 * k };
  }
  const k = Math.max(0, Math.min(1, rel / Math.max(1, Math.min(recover, 22))));
  const back = 1 - k;
  return { lunge: 0.3 * back * back, open: back };
}

// ---- Visual records ----------------------------------------------------------------------------------------------------
interface MonsterVisual {
  id: number;
  kind: JungleMonsterKind;
  readonly spec: KindVisualSpec;
  readonly root: THREE.Group;
  readonly bodyHolder: THREE.Group;
  readonly shadow: THREE.Mesh;
  readonly hpGroup: THREE.Group;
  readonly hpFill: THREE.Mesh;
  readonly nameMesh: THREE.Mesh | null;
  readonly telegraph: THREE.Mesh | null;
  readonly telegraphMat: THREE.MeshBasicMaterial | null;
  model: CharacterModelHandle | null;
  lod: number;
  anim: CharacterAnimController | null;
  staticRoot: THREE.Object3D | null;
  parts: { jaw?: THREE.Object3D; head?: THREE.Object3D; budL?: THREE.Object3D; budR?: THREE.Object3D };
  partBase: Map<THREE.Object3D, THREE.Euler>;
  loading: boolean;
  fadeMats: THREE.Material[];
  fadeRestore: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  dying: boolean;
  deathT: number;
  visX: number;
  visY: number;
  visZ: number;
  visFacing: number;
  prevX: number;
  prevZ: number;
  moveHold: number;
  walkPhase: number;
  hitJolt: number;
  slamT: number;
  lastHitReact: number;
  lastSlamTick: number;
  fleeing: boolean;
  ready: Promise<void>;
  /** Used before, back in the pool: goes back to the idle pose when it is first shown. */
  poseReset: boolean;
}

interface SlamWave {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.MeshBasicMaterial;
  age: number;
}

interface BurnFx {
  readonly group: THREE.Group;
  readonly sprites: THREE.Sprite[];
  x: number;
  z: number;
}

export interface TamLoJunglePickBounds {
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

export interface TamLoJungleHandle {
  sync(
    world: World,
    dt: number,
    elapsedSeconds: number,
    camera: THREE.Camera,
    frustum: THREE.Frustum,
    focus: THREE.Vector3,
    localTeamId: TeamId,
  ): void;
  onTickEvents(events: readonly SimEvent[], world: World): void;
  getActorPos(id: number): { readonly x: number; readonly z: number; readonly topY: number } | null;
  getActorPickBounds(id: number): TamLoJunglePickBounds | null;
  getStats(): { readonly tracked: number; readonly visible: number; readonly animated: number };
  /** Builds one model per camp monster into the pools (loading time). */
  prewarm(): Promise<void>;
  dispose(): void;
}

const CULL_DIST_SQ = 60 * 60;
const SKINNED_DEATH_CLIP_SEC = 0.6;
const DEATH_FADE_SEC = 0.45;
const STATIC_DEATH_SEC = 1.0;
const HP_BAR_H = 0.1;
const BOSS_HP_BAR_H = 0.2;
/** Slam warning starts this many sim ticks before the hit (sim exposes `slamCooldown`). */
const SLAM_WARN_TICKS = 48;
const SLAM_WAVE_SEC = 0.5;

function canvasTexture(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  paint(ctx);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createTamLoJungle(
  parent: THREE.Group,
  options: { readonly skipAssetFetch?: boolean; readonly buildQueue?: BuildQueue } = {},
): TamLoJungleHandle {
  const group = new THREE.Group();
  group.name = 'tam-lo-jungle';
  parent.add(group);
  const skipFetch = options.skipAssetFetch === true || typeof fetch !== 'function';
  const owned: { dispose(): void }[] = [];
  const buildQueue = options.buildQueue ?? createBuildQueue();
  let prewarmParked = false;

  const hpBgGeo = new THREE.PlaneGeometry(1, 1);
  const hpFillGeo = new THREE.PlaneGeometry(1, 1);
  hpFillGeo.translate(0.5, 0, 0);
  const hpBgMat = new THREE.MeshBasicMaterial({ color: 0x0b0f17, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
  const hpFillMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
  const bossHpFillMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
  const shadowGeo = new THREE.CircleGeometry(1, 20);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x050806, transparent: true, opacity: 0.34, depthWrite: false });
  const ringTex = canvasTexture(256, 256, (ctx) => {
    const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, 'rgba(255,255,255,0.10)');
    g.addColorStop(0.8, 'rgba(255,255,255,0.22)');
    g.addColorStop(0.92, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.97, 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  });
  const waveTex = canvasTexture(256, 256, (ctx) => {
    const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.15)');
    g.addColorStop(0.9, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  });
  const flameTex = canvasTexture(64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 36, 0, 32, 36, 30);
    g.addColorStop(0, 'rgba(255,250,210,1)');
    g.addColorStop(0.35, 'rgba(255,170,40,0.9)');
    g.addColorStop(0.7, 'rgba(230,60,10,0.45)');
    g.addColorStop(1, 'rgba(120,20,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
  const groundGeo = new THREE.PlaneGeometry(2, 2);
  groundGeo.rotateX(-Math.PI / 2);
  const flameMat = new THREE.SpriteMaterial({
    ...(flameTex ? { map: flameTex } : {}),
    color: 0xff9a3c,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  owned.push(hpBgGeo, hpFillGeo, hpBgMat, hpFillMat, bossHpFillMat, shadowGeo, shadowMat, groundGeo, flameMat);
  for (const tx of [ringTex, waveTex, flameTex]) if (tx) owned.push(tx);

  const active = new Map<number, MonsterVisual>();
  const dying: MonsterVisual[] = [];
  const pools = new Map<JungleMonsterKind, MonsterVisual[]>();
  const slamWaves: SlamWave[] = [];
  const burnFx = new Map<number, BurnFx>();
  let disposed = false;
  let lastTick = -1;
  let tickFrac = 0;
  let animatedCount = 0;

  const makeNameMesh = (kind: JungleMonsterKind): THREE.Mesh | null => {
    const label = t(`tamLo.monster.${kind}`);
    const tex = canvasTexture(512, 72, (ctx) => {
      ctx.font = 'bold 42px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 8;
      ctx.strokeStyle = 'rgba(10,8,4,0.9)';
      ctx.strokeText(label, 256, 38);
      ctx.fillStyle = '#fde68a';
      ctx.fillText(label, 256, 38);
    });
    if (!tex) return null;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    const mesh = new THREE.Mesh(hpBgGeo, mat);
    mesh.scale.set(2.8, 2.8 * (72 / 512), 1);
    mesh.position.y = 0.32;
    mesh.renderOrder = 12;
    owned.push(tex, mat);
    return mesh;
  };

  const createVisual = (m: MonsterState): MonsterVisual => {
    const spec = TAM_LO_JUNGLE_VISUALS[m.monsterKind];
    const root = new THREE.Group();
    root.name = `tam-lo-monster-${m.monsterKind}`;
    const bodyHolder = new THREE.Group();
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.position.y = 0.015;
    shadow.scale.setScalar(Math.max(0.35, m.radius * 0.95));
    const barH = spec.boss ? BOSS_HP_BAR_H : HP_BAR_H;
    const hpGroup = new THREE.Group();
    hpGroup.position.y = spec.height + (spec.boss ? 0.4 : 0.3);
    const bg = new THREE.Mesh(hpBgGeo, hpBgMat);
    bg.scale.set(spec.hpW + 0.08, barH + 0.06, 1);
    bg.renderOrder = 10;
    const hpFill = new THREE.Mesh(hpFillGeo, spec.boss ? bossHpFillMat : hpFillMat);
    hpFill.scale.set(spec.hpW, barH, 1);
    hpFill.position.set(-spec.hpW * 0.5, 0, 0.004);
    hpFill.renderOrder = 11;
    hpGroup.add(bg, hpFill);
    const nameMesh = spec.boss ? makeNameMesh(m.monsterKind) : null;
    if (nameMesh) hpGroup.add(nameMesh);
    let telegraph: THREE.Mesh | null = null;
    let telegraphMat: THREE.MeshBasicMaterial | null = null;
    if (m.monsterKind === 'bacHai') {
      telegraphMat = new THREE.MeshBasicMaterial({
        ...(ringTex ? { map: ringTex } : {}),
        color: 0xff5a3c,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      telegraph = new THREE.Mesh(groundGeo, telegraphMat);
      telegraph.scale.set(JUNGLE_SLAM_RADIUS, 1, JUNGLE_SLAM_RADIUS);
      telegraph.position.y = 0.05;
      telegraph.visible = false;
      telegraph.renderOrder = 2;
      group.add(telegraph);
      owned.push(telegraphMat);
    }
    root.add(bodyHolder, shadow, hpGroup);
    group.add(root);

    const v: MonsterVisual = {
      id: m.id,
      kind: m.monsterKind,
      spec,
      root,
      bodyHolder,
      shadow,
      hpGroup,
      hpFill,
      nameMesh,
      telegraph,
      telegraphMat,
      model: null,
      lod: 0,
      anim: null,
      staticRoot: null,
      parts: {},
      partBase: new Map(),
      loading: false,
      fadeMats: [],
      fadeRestore: new Map(),
      dying: false,
      deathT: 0,
      visX: m.x,
      visY: tamLoGroundHeight(m.x, m.z),
      visZ: m.z,
      visFacing: m.facing,
      prevX: m.x,
      prevZ: m.z,
      moveHold: 0,
      walkPhase: (m.id % 13) * 0.5,
      hitJolt: 0,
      slamT: -1,
      lastHitReact: 0,
      lastSlamTick: m.slamTick,
      fleeing: false,
      ready: Promise.resolve(),
      poseReset: false,
    };

    if (spec.staticKey) {
      const attach = (tpl: THREE.Object3D): void => {
        if (disposed) return;
        const inst = tpl.clone(true);
        inst.traverse((o) => {
          if (o.name === 'jaw') v.parts.jaw = o;
          else if (o.name === 'head') v.parts.head = o;
          else if (o.name === 'bud_L') v.parts.budL = o;
          else if (o.name === 'bud_R') v.parts.budR = o;
        });
        for (const p of [v.parts.jaw, v.parts.head, v.parts.budL, v.parts.budR]) if (p) v.partBase.set(p, p.rotation.clone());
        v.staticRoot = inst;
        v.bodyHolder.add(inst);
        if (v.dying) attachFade(v);
      };
      const tpl = staticTemplates.get(spec.staticKey);
      if (tpl) attach(tpl);
      else if (!skipFetch) {
        v.loading = true;
        v.ready = loadStaticTemplate(spec.staticKey).then((tp) => {
          v.loading = false;
          if (tp) attach(tp);
        });
      }
    } else if (spec.skinned && !skipFetch) {
      v.loading = true;
      const characterId = spec.skinned;
      v.ready = buildQueue.add(async () => {
          const model = await createCharacterModel({ characterId, variant: 'azure' });
          v.loading = false;
          if (disposed) {
            model.dispose();
            return;
          }
          v.model = model;
          v.anim = createCharacterAnimController(model, { sharedClipsKey: characterId });
          v.bodyHolder.add(model.group);
          v.anim.play(v.dying ? 'death' : 'idle', 0);
          if (v.dying) attachFade(v);
        })
        .catch(() => {
          v.loading = false;
        });
    }
    return v;
  };

  const resetVisual = (v: MonsterVisual, m: MonsterState): void => {
    v.id = m.id;
    v.root.name = `tam-lo-monster-${m.id}`;
    v.dying = false;
    v.deathT = 0;
    v.visX = m.x;
    v.visZ = m.z;
    v.visY = tamLoGroundHeight(m.x, m.z);
    v.visFacing = m.facing;
    v.prevX = m.x;
    v.prevZ = m.z;
    v.moveHold = 0;
    v.hitJolt = 0;
    v.slamT = -1;
    v.lastSlamTick = m.slamTick;
    v.lastHitReact = 0;
    v.bodyHolder.position.set(0, 0, 0);
    v.bodyHolder.rotation.set(0, 0, 0);
    v.bodyHolder.scale.setScalar(v.spec.scale);
    v.shadow.visible = true;
    v.hpGroup.visible = false;
    restoreFade(v);
    for (const [p, e] of v.partBase) p.rotation.copy(e);
  };

  const acquire = (m: MonsterState): MonsterVisual => {
    const pool = pools.get(m.monsterKind);
    const v = pool?.pop() ?? createVisual(m);
    if (!v.root.parent) group.add(v.root);
    resetVisual(v, m);
    return v;
  };

  const attachFade = (v: MonsterVisual): void => {
    if (v.fadeMats.length > 0) return;
    const clones = new Map<THREE.Material, THREE.Material>();
    v.bodyHolder.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      v.fadeRestore.set(mesh, mesh.material);
      const src = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material;
      let c = clones.get(src);
      if (!c) {
        c = src.clone();
        if (src.customProgramCacheKey) c.customProgramCacheKey = src.customProgramCacheKey;
        c.onBeforeCompile = src.onBeforeCompile;
        c.transparent = true;
        c.opacity = 1;
        c.needsUpdate = true;
        clones.set(src, c);
        v.fadeMats.push(c);
      }
      mesh.material = c;
    });
  };

  const restoreFade = (v: MonsterVisual): void => {
    if (v.fadeMats.length === 0) return;
    for (const [mesh, mat] of v.fadeRestore) mesh.material = mat;
    v.fadeRestore.clear();
    for (const m of v.fadeMats) m.dispose();
    v.fadeMats.length = 0;
  };

  const setFade = (v: MonsterVisual, a: number): void => {
    for (const m of v.fadeMats) m.opacity = a;
  };

  const enterDeath = (v: MonsterVisual): void => {
    if (v.dying) return;
    v.dying = true;
    v.deathT = 0;
    v.hpGroup.visible = false;
    v.shadow.visible = false;
    if (v.telegraph) v.telegraph.visible = false;
    v.anim?.play('death', 0);
    attachFade(v);
    active.delete(v.id);
    dying.push(v);
  };

  const release = (v: MonsterVisual): void => {
    v.poseReset = true;
    v.root.visible = false;
    restoreFade(v);
    let pool = pools.get(v.kind);
    if (!pool) {
      pool = [];
      pools.set(v.kind, pool);
    }
    if (pool.length < 12) {
      pool.push(v);
      group.remove(v.root);
    }
    else destroyVisual(v);
  };

  const destroyVisual = (v: MonsterVisual): void => {
    restoreFade(v);
    group.remove(v.root);
    if (v.telegraph) group.remove(v.telegraph);
    v.anim?.dispose();
    v.model?.dispose();
  };

  const spawnSlamWave = (x: number, z: number): void => {
    const mat = new THREE.MeshBasicMaterial({
      ...(waveTex ? { map: waveTex } : {}),
      color: 0xbfe9ff,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(groundGeo, mat);
    mesh.position.set(x, tamLoGroundHeight(x, z) + 0.08, z);
    mesh.scale.set(0.5, 1, 0.5);
    mesh.renderOrder = 3;
    group.add(mesh);
    slamWaves.push({ mesh, mat, age: 0 });
  };

  const _invQ = new THREE.Quaternion();
  const _up = new THREE.Vector3(0, 1, 0);
  const _cull = new THREE.Vector3();
  const _cullSphere = new THREE.Sphere();
  const seen = new Set<number>();

  // ---- Procedural motion of the static models ----------------------------------------------------------------------
  const animateStatic = (v: MonsterVisual, m: MonsterState, dt: number, time: number, moving: boolean, swingRel: number | null): void => {
    const style = v.spec.proc ?? 'wolf';
    const s = v.spec.scale;
    let y = 0;
    let pitch = 0;
    let roll = 0;
    let yaw = 0;
    let fwd = 0;
    let sy = 1;
    let sxz = 1;
    let open = 0;
    const fleeing = m.state === 'flee';
    if (moving) {
      const rate = style === 'toad' ? 6.5 : style === 'cat' ? (fleeing ? 22 : 16) : style === 'flower' ? 5 : 12;
      v.walkPhase += dt * rate;
      const ph = v.walkPhase;
      if (style === 'toad') {
        const hop = Math.max(0, Math.sin(ph));
        y = hop * 0.32;
        pitch = -Math.cos(ph) * 0.14 * (hop > 0 ? 1 : 0.3);
        sy = 1 + (hop > 0 ? 0.06 * hop : -0.08 * Math.min(1, -Math.sin(ph)));
        sxz = 1 / Math.sqrt(sy);
      } else if (style === 'wolf' || style === 'cat') {
        const amp = style === 'cat' ? 1.4 : 1;
        y = Math.abs(Math.sin(ph)) * 0.06 * amp;
        pitch = Math.sin(ph * 2) * 0.05 * amp;
        roll = Math.sin(ph) * 0.05 * amp;
        yaw = Math.sin(ph) * (fleeing ? 0.16 : 0.07) * amp;
      } else {
        roll = Math.sin(ph) * 0.08;
        y = Math.abs(Math.sin(ph)) * 0.05;
        yaw = Math.sin(ph * 0.5) * 0.05;
      }
    } else {
      const b = Math.sin(time * 2.1 + v.id * 0.7);
      sy = 1 + 0.022 * b;
      sxz = 1 - 0.01 * b;
      if (style === 'flower') {
        roll = Math.sin(time * 1.3 + v.id) * 0.035;
        pitch = Math.sin(time * 0.9 + v.id) * 0.025;
      }
      if (style === 'cat') yaw = Math.sin(time * 0.8 + v.id) * 0.06;
    }
    if (swingRel !== null) {
      const windup = jungleSwingWindupTicks(m.monsterKind);
      const recover = Math.max(4, JUNGLE_MONSTERS[m.monsterKind].intervalTicks - windup);
      const c = jungleLungeCurve(swingRel, windup, recover);
      fwd += c.lunge;
      open = c.open;
      pitch += (style === 'toad' ? 0.1 : 0.08) * c.lunge * 3;
    }
    if (v.hitJolt > 0) {
      pitch -= 0.12 * v.hitJolt;
      fwd -= 0.06 * v.hitJolt;
      v.hitJolt = Math.max(0, v.hitJolt - dt * 6);
    }
    v.bodyHolder.position.set(0, y * s, fwd);
    v.bodyHolder.rotation.set(pitch, yaw, roll);
    v.bodyHolder.scale.set(s * sxz, s * sy, s * sxz);
    const { jaw, head, budL, budR } = v.parts;
    if (jaw) {
      const b = v.partBase.get(jaw)!;
      jaw.rotation.set(b.x + open * ((12 * Math.PI) / 180) + (moving ? 0 : Math.max(0, Math.sin(time * 0.7 + v.id)) * 0.03), b.y, b.z);
    }
    if (head) {
      const b = v.partBase.get(head)!;
      const sway = Math.sin(time * 1.6 + v.id) * 0.06;
      head.rotation.set(b.x + open * 0.55 + sway * 0.5, b.y + sway, b.z);
    }
    if (budL) {
      const b = v.partBase.get(budL)!;
      budL.rotation.set(b.x, b.y - open * 0.8 + Math.sin(time * 2.3 + v.id) * 0.08, b.z + Math.sin(time * 1.7) * 0.05);
    }
    if (budR) {
      const b = v.partBase.get(budR)!;
      budR.rotation.set(b.x, b.y + open * 0.8 - Math.sin(time * 2.1 + v.id) * 0.08, b.z - Math.sin(time * 1.9) * 0.05);
    }
  };

  const animateSkinned = (v: MonsterVisual, m: MonsterState, dt: number, moving: boolean, swingRel: number | null): void => {
    const anim = v.anim;
    if (!anim) return;
    if (swingRel !== null) {
      const windup = jungleSwingWindupTicks(m.monsterKind);
      const rate = v.spec.impactTick / windup;
      const len = Math.max(1, anim.getTickLength('normal'));
      const tick = Math.max(0, Math.min(len - 1, v.spec.impactTick + swingRel * rate));
      if (anim.currentAnim !== 'normal') anim.play('normal', tick);
      else anim.setTick(tick);
    } else {
      const want = moving ? 'run' : 'idle';
      if (anim.currentAnim !== want) anim.play(want);
      anim.update(dt);
    }
    let pitch = 0;
    let y = 0;
    if (v.hitJolt > 0) {
      pitch -= 0.07 * v.hitJolt;
      v.hitJolt = Math.max(0, v.hitJolt - dt * 6);
    }
    if (v.slamT >= 0) {
      // Bắc hải cung chủ stomp: crouch then a short heavy drop on the slam tick.
      const k = v.slamT / 0.45;
      if (k >= 1) v.slamT = -1;
      else {
        y = -0.25 * Math.sin(k * Math.PI);
        pitch += 0.12 * Math.sin(k * Math.PI);
        v.slamT += dt;
      }
    }
    v.bodyHolder.position.set(0, y, 0);
    v.bodyHolder.rotation.set(pitch, 0, 0);
  };

  const targetInReach = (w: World, m: MonsterState): boolean => {
    if (m.targetId === null) return false;
    const f = w.fighters.find((x) => x.id === m.targetId);
    if (!f || !isFighterActive(f)) return false;
    return Math.hypot(f.x - m.x, f.z - m.z) <= m.attackRange + m.radius + 0.05;
  };

  const syncBurn = (w: World, dt: number, time: number, localTeamId: TeamId): void => {
    for (const f of w.fighters) {
      const burning = (f.inv?.burnTicks ?? 0) > 0 && isFighterActive(f);
      const shown = burning && (f.teamId === localTeamId || isActorVisibleToTeam(w, f, localTeamId));
      let fx = burnFx.get(f.id);
      if (!shown) {
        if (fx) fx.group.visible = false;
        continue;
      }
      if (!fx) {
        const g = new THREE.Group();
        const sprites: THREE.Sprite[] = [];
        for (let i = 0; i < 10; i += 1) {
          const sp = new THREE.Sprite(flameMat);
          g.add(sp);
          sprites.push(sp);
        }
        group.add(g);
        fx = { group: g, sprites, x: f.x, z: f.z };
        burnFx.set(f.id, fx);
      }
      if (!fx.group.visible || Math.hypot(f.x - fx.x, f.z - fx.z) > 3) {
        fx.x = f.x;
        fx.z = f.z;
      }
      const k = 1 - Math.exp(-dt * 20);
      fx.x += (f.x - fx.x) * k;
      fx.z += (f.z - fx.z) * k;
      fx.group.visible = true;
      fx.group.position.set(fx.x, tamLoGroundHeight(fx.x, fx.z), fx.z);
      for (let i = 0; i < fx.sprites.length; i += 1) {
        const sp = fx.sprites[i]!;
        const ph = (time * 1.6 + i / fx.sprites.length) % 1;
        const ang = i * 2.39 + time * 1.3;
        const r = 0.32 + 0.12 * Math.sin(i * 1.7 + time * 3);
        sp.position.set(Math.cos(ang) * r, 0.25 + ph * 1.6, Math.sin(ang) * r);
        const sc = (0.85 - ph * 0.5) * (0.85 + 0.15 * Math.sin(time * 17 + i));
        sp.scale.set(sc, sc * 1.3, 1);
      }
    }
    for (const [id, fx] of burnFx) {
      if (!w.fighters.some((f) => f.id === id)) {
        group.remove(fx.group);
        burnFx.delete(id);
      }
    }
  };

  return {
    sync(w, dt, time, camera, frustum, focus, localTeamId): void {
      if (disposed) return;
      if (prewarmParked && dt > 0) {
        prewarmParked = false; // shaders are compiled: pooled models leave the scene until a camp needs them
        for (const list of pools.values()) for (const v of list) group.remove(v.root);
      }
      if (w.tick !== lastTick) {
        lastTick = w.tick;
        tickFrac = 0;
      } else {
        tickFrac = Math.min(0.999, tickFrac + dt * TAM_LO_TICKS_PER_REAL_SEC);
      }
      const simNow = w.tick + tickFrac;
      animatedCount = 0;
      seen.clear();
      const monsters = w.tamLo?.monsters ?? [];
      for (const m of monsters) {
        if (m.hp <= 0) continue;
        seen.add(m.id);
        let v = active.get(m.id);
        if (!v) {
          v = acquire(m);
          active.set(m.id, v);
        }
        // Smoothed pose (sim moves in 1-tick steps).
        const jump = Math.hypot(m.x - v.visX, m.z - v.visZ);
        if (jump > 3) {
          v.visX = m.x;
          v.visZ = m.z;
          v.visY = tamLoGroundHeight(m.x, m.z);
          v.visFacing = m.facing;
        } else {
          const kp = 1 - Math.exp(-dt * 22);
          v.visX += (m.x - v.visX) * kp;
          v.visZ += (m.z - v.visZ) * kp;
          v.visY += (tamLoGroundHeight(v.visX, v.visZ) - v.visY) * (1 - Math.exp(-dt * 28));
          let da = m.facing - v.visFacing;
          da -= Math.PI * 2 * Math.round(da / (Math.PI * 2));
          v.visFacing += da * (1 - Math.exp(-dt * 10));
        }
        v.root.position.set(v.visX, v.visY, v.visZ);
        v.root.rotation.y = v.visFacing;
        if (v.telegraph) v.telegraph.position.set(v.visX, v.visY + 0.05, v.visZ);

        // 27: the sim fog mask (bush / open vision, or the monster is swinging at one of our heroes), like minions.
        const shownByFog = isActorVisibleToTeam(w, m, localTeamId);
        const dxF = m.x - focus.x;
        const dzF = m.z - focus.z;
        _cull.set(m.x, v.visY + v.spec.height * 0.5, m.z);
        const onScreen = dxF * dxF + dzF * dzF <= CULL_DIST_SQ && frustum.intersectsSphere(_cullSphere.set(_cull, v.spec.height * 0.6 + 0.5));
        if (m.hitReactTicks > v.lastHitReact) v.hitJolt = 1;
        v.lastHitReact = m.hitReactTicks;
        if (m.slamTick !== v.lastSlamTick) {
          v.lastSlamTick = m.slamTick;
          if (m.slamTick >= 0) v.slamT = 0;
        }
        if (!shownByFog) {
          v.root.visible = false;
          if (v.telegraph) v.telegraph.visible = false;
          v.prevX = m.x;
          v.prevZ = m.z;
          continue;
        }
        if (!v.root.visible) {
          v.root.visible = true;
          v.root.updateMatrixWorld(true); // hidden models keep old matrices; the animation below reads them
        }
        if (v.poseReset) {
          v.poseReset = false;
          v.anim?.play('idle', 0);
        }
        if (Math.hypot(m.x - v.prevX, m.z - v.prevZ) > 0.002) v.moveHold = 0.22;
        else v.moveHold = Math.max(0, v.moveHold - dt);
        v.prevX = m.x;
        v.prevZ = m.z;
        const moving = v.moveHold > 0;

        // HP bar: shown while hurt or fighting; always for the G / H bosses.
        const ratio = Math.max(0.01, Math.min(1, m.hp / Math.max(1, m.maxHp)));
        v.hpGroup.visible = v.spec.boss === true || m.hp < m.maxHp || m.state === 'fight';
        if (v.hpGroup.visible) {
          v.hpFill.scale.x = v.spec.hpW * ratio;
          _invQ.setFromAxisAngle(_up, -v.visFacing);
          v.hpGroup.quaternion.copy(_invQ).multiply(camera.quaternion);
        }

        // Slam warning ring (sim exposes the ticks left before the next slam).
        if (v.telegraph && v.telegraphMat) {
          const warn = m.state === 'fight' && m.targetId !== null && m.slamCooldown > 0 && m.slamCooldown <= SLAM_WARN_TICKS;
          v.telegraph.visible = warn;
          if (warn) {
            const u = 1 - (m.slamCooldown - tickFrac) / SLAM_WARN_TICKS;
            v.telegraphMat.opacity = 0.25 + 0.6 * u + 0.1 * Math.sin(time * 18);
            const r = JUNGLE_SLAM_RADIUS * (0.35 + 0.65 * Math.min(1, u * 1.15));
            v.telegraph.scale.set(r, 1, r);
          }
        }

        if (!onScreen) continue;
        animatedCount += 1;
        // Same distance levels as the heroes: a boss has 53k triangles up close.
        if (v.model?.setBodyLod) {
          v.lod = pickLodLevel(camera.position.distanceTo(_cull), v.lod, getBodyLodThresholds(), v.model.bodyLodLevels ?? 1);
          v.model.setBodyLod(v.lod);
        }
        const swingRel = jungleSwingPhase(m, simNow, tickFrac, targetInReach(w, m));
        if (v.spec.staticKey) animateStatic(v, m, dt, time, moving, swingRel);
        else animateSkinned(v, m, dt, moving, swingRel);
      }
      for (const [id, v] of active) if (!seen.has(id)) enterDeath(v);

      for (let i = dying.length - 1; i >= 0; i -= 1) {
        const v = dying[i]!;
        v.deathT += dt;
        if (!isTamLoPointVisibleToTeam(w, v.prevX, v.prevZ, localTeamId)) v.root.visible = false;
        if (v.spec.staticKey) {
          const k = Math.min(1, v.deathT / 0.45);
          const e = 1 - (1 - k) * (1 - k);
          const s = v.spec.scale;
          v.bodyHolder.rotation.set(-0.15 * e, 0, (v.kind === 'thucNhanHoa' ? 0.5 : 1.35) * e);
          v.bodyHolder.position.set(0, -Math.max(0, (v.deathT - 0.3) / 0.7) * 0.45 * v.spec.height, 0);
          v.bodyHolder.scale.setScalar(s);
          setFade(v, Math.max(0, 1 - Math.max(0, v.deathT - 0.35) / (STATIC_DEATH_SEC - 0.35)));
          if (v.deathT >= STATIC_DEATH_SEC) {
            dying.splice(i, 1);
            release(v);
          }
        } else {
          v.anim?.update(dt);
          if (v.deathT >= SKINNED_DEATH_CLIP_SEC) {
            const u = Math.min(1, (v.deathT - SKINNED_DEATH_CLIP_SEC) / DEATH_FADE_SEC);
            setFade(v, 1 - u);
            if (u >= 1) {
              dying.splice(i, 1);
              release(v);
            }
          }
        }
      }

      for (let i = slamWaves.length - 1; i >= 0; i -= 1) {
        const s = slamWaves[i]!;
        s.age += dt;
        const u = Math.min(1, s.age / SLAM_WAVE_SEC);
        const r = 0.5 + (JUNGLE_SLAM_RADIUS - 0.5) * (1 - (1 - u) * (1 - u));
        s.mesh.scale.set(r, 1, r);
        s.mat.opacity = 0.95 * (1 - u);
        if (u >= 1) {
          group.remove(s.mesh);
          s.mat.dispose();
          slamWaves.splice(i, 1);
        }
      }

      syncBurn(w, dt, time, localTeamId);
    },

    onTickEvents(events, w): void {
      if (disposed) return;
      for (const ev of events) {
        if (ev.type === 'proc' && ev.procId === 'jungleSlam') {
          const m = w.tamLo?.monsters.find((x) => x.id === ev.actor);
          const v = active.get(ev.actor);
          if (m) {
            spawnSlamWave(v ? v.visX : m.x, v ? v.visZ : m.z);
            if (v) {
              v.slamT = 0;
              v.lastSlamTick = m.slamTick;
            }
          }
        } else if (ev.type === 'hit') {
          const v = active.get(ev.targetId);
          if (v) v.hitJolt = 1;
        } else if (ev.type === 'death') {
          const v = active.get(ev.actor);
          if (v) enterDeath(v);
        }
      }
    },

    getActorPos(id) {
      const v = active.get(id) ?? dying.find((d) => d.id === id);
      if (!v) return null;
      return { x: v.root.position.x, z: v.root.position.z, topY: v.root.position.y + v.spec.height + 0.15 };
    },

    getActorPickBounds(id) {
      const v = active.get(id);
      if (!v || v.dying) return null;
      const x = v.root.position.x;
      const z = v.root.position.z;
      const gy = v.root.position.y;
      const r = v.spec.halfWidth;
      return { x, z, yOffset: gy, minX: x - r, maxX: x + r, minY: gy, maxY: gy + v.spec.height, minZ: z - r, maxZ: z + r };
    },

    getStats() {
      let visible = 0;
      for (const v of active.values()) if (v.root.visible) visible += 1;
      return { tracked: active.size + dying.length, visible, animated: animatedCount };
    },

    async prewarm(): Promise<void> {
      if (skipFetch) return;
      const jobs: Promise<unknown>[] = [];
      for (const camp of TAM_LO_JUNGLE_CAMPS) {
        for (const { kind } of camp.slots) {
          const v = createVisual({ id: 0, monsterKind: kind, x: 0, z: 0, facing: 0, radius: JUNGLE_MONSTERS[kind].radius, slamTick: -1 } as MonsterState);
          v.root.visible = false;
          const pool = pools.get(kind);
          if (pool) pool.push(v);
          else pools.set(kind, [v]);
          jobs.push(v.ready);
        }
      }
      await Promise.all(jobs);
      prewarmParked = true;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const v of active.values()) destroyVisual(v);
      for (const v of dying) destroyVisual(v);
      for (const list of pools.values()) for (const v of list) destroyVisual(v);
      active.clear();
      dying.length = 0;
      pools.clear();
      for (const s of slamWaves) s.mat.dispose();
      slamWaves.length = 0;
      for (const fx of burnFx.values()) group.remove(fx.group);
      burnFx.clear();
      for (const d of owned) d.dispose();
      parent.remove(group);
    },
  };
}
