import * as THREE from 'three';
import { getSharedAudioEngine, type AudioEngineHandle, type SfxKind } from '../audio';
import { SIM_TICK_RATE } from '../sim/config';
import { NGU_TINH_MAX_TARGETS, NGU_TINH_RADIUS, SPEAR_FLIGHT_TICKS } from '../sim/procs';
import {
  DAO_PHAP_SPLASH_PROC,
  DAO_PHAP_SPLASH_RADIUS,
  THIEN_KIEM_CHARGE_TICKS,
  THIEN_KIEM_DURATION,
  THIEN_LOI_CHARGE_TICKS,
  THIEN_LOI_RECOVERY_TICKS,
  XUYEN_VAN_TIEN_CHARGE_TICKS,
  XUYEN_VAN_TIEN_DURATION,
  getSkill,
  getSkillFor,
  giaiDocRadiusOf,
  hoiXuanRadiusOf,
  kepWindowOf,
  suyNhuocRadiusOf,
} from '../sim/skills';
import { createVisualActionClock } from './visualActionClock';
import { getSecondaryFxEnabled } from './fxSettings';
import { pAdd, pNow } from './perfProbe';
import { getBodyLodThresholds, pickLodLevel } from '../render/character/lod';
import { isBossActive, isBossActor } from '../sim/boss';
import { findAnyCombatTarget, isActorActive } from '../sim/entity';
import { isFighterActor, isMinionActor, isStructureActor } from '../sim/tamLo/tamLo';
import {
  getTamLoBushIndex,
  isActorVisibleToTeam,
  isFullSightView,
  isActorVisibleWithoutStealth,
  isStealthedFrom,
  isTamLoFighterBodyVisibleToTeam,
  isTamLoPointVisibleToTeam,
} from '../sim/tamLo/vision';
import { findTamLoWardByTargetId, isTamLoWardTargetId, tamLoWardTargetId } from '../sim/tamLo/wards';
import {
  shouldShowTamLoCasterAtPoint,
  shouldShowTamLoCasterFx,
  shouldShowTamLoGroundFx,
  shouldShowTamLoTargetAtPoint,
} from '../render/tamLoFogGate';
import type { BossState, FighterState, SimEvent, World } from '../sim/types';
import type { TamLoSceneEnv } from '../render/arena/tamLoArena';
import { createTamLoEntities, type TamLoEntitiesHandle } from '../render/arena/tamLoEntities';
import { tamLoGroundHeight } from '../render/arena/tamLoHeight';
import {
  ANIM_TICK_LENGTHS,
  isKiemPhapDashing,
  type CharacterAnimController,
  type CharacterAnimName,
  type CharacterModelHandle,
  SPEAR_WEAPON_FX,
} from '../render/character';
import { createVfxSystem, type VfxStatsSnapshot, type VfxSystemHandle } from '../render/vfx';
import { createSkillFx } from '../render/vfx/skillFx';
import { createBigArrowFx, type BigArrowAimRender } from '../render/vfx/bigArrowFx';
import { createLongQuyenFx } from '../render/vfx/longQuyenFx';
import { createSkySwordFx } from '../render/vfx/skySwordFx';
import { createThienLoiFx } from '../render/vfx/thienLoiFx';
import { createCotTranFx } from '../render/vfx/cotTranFx';
import { createStealthGhost, STEALTH_GHOST_ALPHA } from '../render/character/stealthGhost';
import { TAM_LO_HERO_VISION_RADIUS } from '../sim/tamLo/mapConfig';
import { createLocomotionState, pickLocomotionClip, type LocomotionState } from '../render/character/locomotion';

export interface ActorPos2D {
  readonly x: number;
  readonly z: number;
}

/**
 * Resolves an actor's 2D world position from visual state, Tam Lộ entity position, live sim actor,
 * or an optional cached last-known position. Returns `null` when none exists (never falls back to (0, 0)).
 */
export function resolveActorPos(
  world: World,
  id: number,
  visualPos?: ActorPos2D | null,
  tamLoPos?: ActorPos2D | null,
  cachedPos?: ActorPos2D | null
): ActorPos2D | null {
  if (visualPos) return { x: visualPos.x, z: visualPos.z };
  if (tamLoPos) return { x: tamLoPos.x, z: tamLoPos.z };
  const actor = findAnyCombatTarget(world, id);
  if (actor) return { x: actor.x, z: actor.z };
  const ward = findTamLoWardByTargetId(world, id);
  if (ward) return { x: ward.x, z: ward.z };
  if (cachedPos) return { x: cachedPos.x, z: cachedPos.z };
  return null;
}

export interface FighterPoseSample {
  x: number;
  z: number;
  facing: number;
}

export interface FighterPickBounds {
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

/** 93a Quyền Sư F4 Cuồng Khí smooth visual scale (1.0 -> 1.5 over 0.25s). */
export const CUONG_KHI_MODEL_SCALE = 1.5;
export const CUONG_KHI_SCALE_TRANSITION_SEC = 0.25;

/** 93a Resolve Tam Lộ audio listener XZ position (self when fighting/dead; camera look-at when matchEnd; null outside Tam Lộ). */
export function getTamLoAudioListenerPoint(
  world: Pick<World, 'config' | 'phase' | 'fighters'>,
  localPlayerId: number,
  localVisualPos?: ActorPos2D | null,
  cameraTarget?: ActorPos2D | null,
): ActorPos2D | null {
  if (world.config.mode !== 'tamLo') return null;
  if (world.phase === 'matchEnd' || isFullSightView(world)) {
    if (cameraTarget) return cameraTarget;
    const f = world.fighters.find((item) => item.id === localPlayerId) ?? world.fighters[0];
    return f ? { x: f.x, z: f.z } : null;
  }
  if (localVisualPos) return localVisualPos;
  const f = world.fighters.find((item) => item.id === localPlayerId) ?? world.fighters[0];
  return f ? { x: f.x, z: f.z } : null;
}

/** 93a True when a positional sound at `(x, z)` is audible in the current mode (Tam Lộ = <= 16m from listener, or involves local player). */
export function isTamLoSoundAudible(
  world: Pick<World, 'config' | 'phase' | 'fighters'>,
  localPlayerId: number,
  x: number,
  z: number,
  opts?: {
    readonly involvesLocal?: boolean;
    readonly localVisualPos?: ActorPos2D | null;
    readonly cameraTarget?: ActorPos2D | null;
  },
): boolean {
  if (world.config.mode !== 'tamLo') return true;
  if (opts?.involvesLocal) return true;
  const lp = getTamLoAudioListenerPoint(world, localPlayerId, opts?.localVisualPos, opts?.cameraTarget);
  if (!lp) return true;
  return Math.hypot(x - lp.x, z - lp.z) <= TAM_LO_HERO_VISION_RADIUS + 1e-6;
}

export interface MatchPresenterOptions {
  readonly scene?: THREE.Object3D;
  readonly vfx?: VfxSystemHandle;
  readonly audio?: AudioEngineHandle;
  readonly localPlayerId?: number;
  /** 93a: camera look-at point for matchEnd audio listener in Tam Lộ. */
  readonly getCameraTarget?: () => ActorPos2D | null;
  /** When it returns true (Thấp quality), remote fighters animate at half rate to save CPU. */
  readonly animLod?: () => boolean;
  readonly bossModels?: readonly CharacterModelHandle[];
  readonly bossControllers?: readonly CharacterAnimController[];
  readonly initialBosses?: readonly BossState[];
  readonly tamLoEntities?: TamLoEntitiesHandle;
  readonly skipTamLoAssetFetch?: boolean;
}

interface MaterialEmissiveSnapshot {
  readonly material: THREE.MeshStandardMaterial;
  readonly baseColorHex: number;
  readonly baseIntensity: number;
}

interface FighterVisualState {
  bodyLod: number;
  readonly idx: number;
  readonly id: number;
  readonly baseBodyScale: number;
  cuongKhiScaleMult: number;
  readonly model: CharacterModelHandle;
  readonly controller: CharacterAnimController;
  readonly materials: MaterialEmissiveSnapshot[];
  readonly alphaMaterials: THREE.Material[];
  readonly weaponHeadSnap: MaterialEmissiveSnapshot;
  renderX: number;
  renderY: number;
  renderZ: number;
  renderFacing: number;
  smoothErrX: number;
  smoothErrZ: number;
  smoothErrTimer: number;
  smoothErrDuration: number;
  /** Visual-only jump/forward offset (m) of skill choreography (sim position stays authoritative). */
  visOffsetY: number;
  visOffsetZ: number;
  visDashActive: boolean;
  /** Arrows already released in the current Cung thủ F1 cast. */
  arrowsFired: number;
  flashTimer: number;
  deadSeconds: number;
  deadAlpha: number;
  shadowEnabled: boolean;
  flashDuration: number;
  flashColorHex: number;
  flashIntensity: number;
  knockbackTimer: number;
  knockbackDirX: number;
  knockbackDirZ: number;
  inVictory: boolean;
  inKepWindow: boolean;
  wasInKepWindow: boolean;
  isCut: boolean;
  lastSkillTick: number;
  activeDashSeg: number;
  dashStreakSpawnedSeg: number;
  dashStopDustSeg: number;
  dashDistSinceGhost: number;
  dashGhostCount: number;
  slamWhooshTriggered: boolean;
  whirlwindTriggered: boolean;
  heavyWhooshIdx: number;
  landSlamTriggered: boolean;
  jumpLandDustTriggered: boolean;
  hurtVoiceCd: number;
  hasPrevTip: boolean;
  prevTipPos: THREE.Vector3;
  hasPrevHips: boolean;
  prevHipsPos: THREE.Vector3;
  hasPrevFootL: boolean;
  prevFootLY: number;
  prevFootLDy: number;
  footLCd: number;
  hasPrevFootR: boolean;
  prevFootRY: number;
  prevFootRDy: number;
  footRCd: number;
  /** 21b: run/idle hysteresis (keeps the run clip through short idle gaps of hopping bots). */
  readonly loco: LocomotionState;
  /** 21b: rendered body speed this frame (m/s). */
  renderSpeed: number;
}

export interface MatchPresenterHandle {
  onTickEvents(events: readonly SimEvent[], world: World): void;
  update(
    world: World,
    prevPoses: readonly FighterPoseSample[],
    currPoses: readonly FighterPoseSample[],
    alpha: number,
    deltaSeconds: number,
    camera?: THREE.Camera,
    prevBossPoses?: readonly FighterPoseSample[],
    currBossPoses?: readonly FighterPoseSample[]
  ): void;
  getRenderPos(fighterId: number): { readonly x: number; readonly z: number };
  /** Like getRenderPos but includes the visual-only skill offset (Cung thủ backflip, Kiếm khách lunge): where the model really is. */
  getVisualPos(fighterId: number): { readonly x: number; readonly z: number };
  getFighterPickBounds(fighterId: number): FighterPickBounds;
  getHeadTopY(fighterId: number): number;
  getFighterScale?(fighterId: number): number;
  getCurrentAnim(fighterId: number): CharacterAnimName;
  /** Debug: current clip, its tick and the left-thigh local rotation (a moving leg proves the clip really plays). */
  getAnimDebug(fighterId: number): { readonly anim: CharacterAnimName; readonly tick: number; readonly thighL: readonly number[] } | null;
  isKepWindowActive(fighterId: number): boolean;
  setHoveredTarget(fighterId: number | null): void;
  setArrowAim?(aim: { readonly dx: number; readonly dz: number } | null): void;
  preloadBigArrow?(): Promise<void>;
  warmupBigArrow?(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void;
  preloadSkySword?(): Promise<void>;
  warmupSkySword?(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void;
  warmupThienLoi?(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void;
  warmupLongQuyen?(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void;
  warmupCotTran?(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void;
  applyPositionCorrection(fighterId: number, dx: number, dz: number, durationSec?: number): void;
  getVfxStats(): VfxStatsSnapshot;
  dispose(): void;
}

const HIT_FLASH_SECONDS = 0.14;
const HIT_FLASH_COLOR = 0xffd2a6;
const HIT_FLASH_INTENSITY = 0.42;
const RELEASE_FLASH_SECONDS = 0.18;
const RELEASE_FLASH_COLOR = 0xffffff;
const RELEASE_FLASH_INTENSITY = 0.55;
const KEP_WINDOW_COLOR = 0xa8ecff;
const KEP_WINDOW_BASE_INTENSITY = 1.45;
const KEP_WINDOW_PEAK_BOOST = 0.55;
const HOVER_GLOW_COLOR = 0xffd98a;
const HOVER_GLOW_INTENSITY = 0.16;
const BODY_BONE_PAD_XZ = 0.20;
const BODY_MIN_HALF_XZ = 0.48;
const PICK_BODY_BONES = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'shoulder_L',
  'upperArm_L',
  'forearm_L',
  'hand_L',
  'shoulder_R',
  'upperArm_R',
  'forearm_R',
  'hand_R',
  'thigh_L',
  'shin_L',
  'foot_L',
  'thigh_R',
  'shin_R',
  'foot_R',
  'back_weapons',
] as const;
const HIT_KNOCKBACK_SECONDS = 12 / SIM_TICK_RATE;
const HIT_KNOCKBACK_DIST = 0.18;
const FACING_DAMPING = 38; // ~98% convergence within 0.10s

const BLADE_TRAIL_SPEED_THRESHOLD = 8.0; // m/s required to emit golden-orange blade trail
const DASH_AFTERIMAGE_SPEED_THRESHOLD = 10.0; // m/s hips speed during Phong Lôi dashes
const DASH_AFTERIMAGE_STEP_METERS = 0.72;
const DASH_AFTERIMAGE_MAX_PER_DASH = 6;
const FOOT_CONTACT_MAX_Y = 0.22;
const FOOT_STEP_COOLDOWN_SEC = 0.20;
const HURT_VOICE_COOLDOWN_SEC = 0.60;
// MMO0331 clip (16y): sweep ~tick 6, overhead swing ~tick 16, spear driven into the ground at tick 28.
const PHONG_LOI_HEAVY_WHOOSH_TICKS: readonly number[] = [6, 16];
const PHONG_LOI_PLANT_TICK = 28;

const PHONG_LOI_DASH_WINDOWS: ReadonlyArray<{
  readonly id: number;
  readonly startTick: number;
  readonly endTick: number;
}> = [
  { id: 1, startTick: 24.5, endTick: 31.2 },
  { id: 2, startTick: 33.0, endTick: 37.2 },
  { id: 3, startTick: 39.0, endTick: 43.1 },
  { id: 4, startTick: 43.5, endTick: 49.1 },
  { id: 5, startTick: 49.4, endTick: 55.2 },
];

function shortestAngleDiff(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function collectHeroMaterials(
  root: THREE.Object3D,
  excludeMat: THREE.MeshStandardMaterial
): { standard: MaterialEmissiveSnapshot[]; alpha: THREE.Material[] } {
  const seenStd = new Set<THREE.MeshStandardMaterial>([excludeMat]);
  const seenAlpha = new Set<THREE.Material>([excludeMat]);
  const standard: MaterialEmissiveSnapshot[] = [];
  const alpha: THREE.Material[] = [];
  root.traverse((obj) => {
    if (obj.name === 'blade-edge-debug' || obj.parent?.name === 'blade-edge-debug') return;
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        if (!seenAlpha.has(m) && m instanceof THREE.Material) {
          seenAlpha.add(m);
          alpha.push(m);
        }
        if (m instanceof THREE.MeshStandardMaterial && !seenStd.has(m)) {
          seenStd.add(m);
          standard.push({
            material: m,
            baseColorHex: m.emissive.getHex(),
            baseIntensity: m.emissiveIntensity,
          });
        }
      }
    }
  });
  return { standard, alpha };
}

function applyMaterialAlpha(mat: THREE.Material, alpha: number): void {
  const wantTransparent = alpha < 1;
  if (mat.transparent !== wantTransparent) {
    mat.transparent = wantTransparent;
    // Three.js compiles `#define OPAQUE` (`diffuseColor.a = 1.0`) when `transparent === false`
    // and ignores `.transparent` toggles until `material.version` bumps (`needsUpdate = true`).
    mat.needsUpdate = true;
  }
  mat.opacity = alpha;
}

function applyVisualAlpha(v: FighterVisualState, alpha: number): void {
  v.deadAlpha = alpha;
  for (const mat of v.alphaMaterials) {
    applyMaterialAlpha(mat, alpha);
  }
  applyMaterialAlpha(v.weaponHeadSnap.material, alpha);
  v.model.group.visible = alpha > 0;
}

/** Defeated fighters stay visible this long (seconds) before fading out. */
export const DEAD_HIDE_DELAY_SEC = 3;
export const DEAD_FADE_SEC = 0.4;
/** 16ak Tam Lộ: a fallen hero lies at full opacity this long, then stays slightly dimmed until it respawns at the fountain. */
export const TAM_LO_CORPSE_DIM_AFTER_SEC = 1.5;
export const TAM_LO_CORPSE_DIM_ALPHA = 0.6;
/** 16an: opacity of the local hero / an ally standing in a bush (their weapon follows through `weaponHeadSnap`). */
export const TAM_LO_ALLY_IN_BUSH_ALPHA = 0.45;
/** Model opacity for a fighter dead for `secondsDead` (1 = fully visible, 0 = hidden). */
export function deadFadeAlpha(secondsDead: number): number {
  if (secondsDead <= DEAD_HIDE_DELAY_SEC) return 1;
  if (secondsDead >= DEAD_HIDE_DELAY_SEC + DEAD_FADE_SEC) return 0;
  return Math.max(0, 1 - (secondsDead - DEAD_HIDE_DELAY_SEC) / DEAD_FADE_SEC);
}

function applyFlashToMaterials(
  snapshots: readonly MaterialEmissiveSnapshot[],
  intensity01: number,
  colorHex: number = HIT_FLASH_COLOR,
  maxBoost: number = HIT_FLASH_INTENSITY
): void {
  for (const snap of snapshots) {
    if (intensity01 > 0.001) {
      snap.material.emissive.setHex(colorHex);
      snap.material.emissiveIntensity = snap.baseIntensity + intensity01 * maxBoost;
    } else {
      snap.material.emissive.setHex(snap.baseColorHex);
      snap.material.emissiveIntensity = snap.baseIntensity;
    }
  }
}

function applyHoverGlowToMaterials(
  snapshots: readonly MaterialEmissiveSnapshot[],
  colorHex: number,
  intensity: number
): void {
  for (const snap of snapshots) {
    const baseEff = snap.baseColorHex === 0 ? 0 : snap.baseIntensity;
    snap.material.emissive.setHex(colorHex);
    snap.material.emissiveIntensity = baseEff + intensity;
  }
}

function applyFlashToSingleMaterial(
  snap: MaterialEmissiveSnapshot,
  intensity01: number,
  colorHex: number,
  maxBoost: number
): void {
  if (intensity01 > 0.001) {
    snap.material.emissive.setHex(colorHex);
    snap.material.emissiveIntensity = snap.baseIntensity + intensity01 * maxBoost;
  } else {
    snap.material.emissive.setHex(snap.baseColorHex);
    snap.material.emissiveIntensity = snap.baseIntensity;
  }
}

function applyHoverGlowToSingleMaterial(
  snap: MaterialEmissiveSnapshot,
  colorHex: number,
  intensity: number
): void {
  const baseEff = snap.baseColorHex === 0 ? 0 : snap.baseIntensity;
  snap.material.emissive.setHex(colorHex);
  snap.material.emissiveIntensity = baseEff + intensity;
}

const SKILL_ANIMS: Readonly<Record<string, CharacterAnimName>> = {
  phongLoi: 'phongLoi',
  kiemPhap: 'kiemPhap',
  thienKiem: 'kiemPhap',
  lienTien: 'lienTien',
  xuyenVanTien: 'lienTien',
  baoDoc: 'baoDoc',
  chuong: 'chuong',
  daoPhap: 'daoPhap',
  thienMaQuangHuyet: 'thienMaQuangHuyet',
  thanChuong: 'thanChuong',
  thienLoi: 'giaiDoc',
  suyNhuoc: 'suyNhuoc',
  giaiDoc: 'giaiDoc',
  bachPhongF1: 'bachPhongF1',
  bachPhongF2: 'bachPhongF2',
};

function skillToAnim(fighter: { readonly characterId?: string | null } | undefined, skillId: string, variant = 0): CharacterAnimName {
  const animId = (fighter ? getSkillFor(fighter, skillId) : getSkill(skillId))?.variants?.[variant]?.animId;
  if (animId) return animId as CharacterAnimName;
  return SKILL_ANIMS[skillId] ?? 'normal';
}

/** Cung thủ F1 arrow release ticks (= sim 0.50 / 0.70 / 0.90 s, matches the lienTien clip's draw/release cycles). */
const LIEN_TIEN_RELEASE_TICKS: readonly number[] = [30, 42, 54];
/** Closest a visual-only forward lunge may get to the target (m). */
const VISUAL_LUNGE_MIN_GAP = 0.9;

function findDashWindow(tick: number): { readonly id: number; readonly startTick: number; readonly endTick: number } | null {
  for (const w of PHONG_LOI_DASH_WINDOWS) {
    if (tick >= w.startTick && tick <= w.endTick) {
      return w;
    }
  }
  return null;
}

export function computeKepWindowActive(f: FighterState, world: World): boolean {
  if (f.cast === null || f.state === 'dead') return false;
  const castSkill = getSkillFor(f, f.cast.skillId, f.cast.targetId, Boolean(f.cast.tocKich), world.config.mode);
  if (!castSkill || !castSkill.canKep || f.cast.committed) return false;
  const windowStart = Math.max(0, castSkill.commitTick - kepWindowOf(castSkill, world.config));
  return f.cast.tick >= windowStart && f.cast.tick < castSkill.commitTick;
}

/**
 * Kẹp audio feedback (kẹp success, whiff, lost, window cue) only plays for the local player;
 * AI and other online players stay silent while all other combat/world SFX play normally.
 */
export function shouldPlayKepSfx(kind: SfxKind, actorId: number, localPlayerId: number): boolean {
  if (kind === 'kep' || kind === 'whiff' || kind === 'kep_lost' || kind === 'kep_window') {
    return actorId === localPlayerId;
  }
  return true;
}

/**
 * Pick up to `NGU_TINH_MAX_TARGETS` alive enemies within `NGU_TINH_RADIUS` of the caster,
 * strictly excluding the caster and the primary target (so Ngũ Tinh never shoots the main target).
 */
export function pickNguTinhVfxTargets(
  world: World,
  actorId: number,
  mainTargetId: number,
  resolvePos?: (id: number) => { x: number; z: number } | null
): { x: number; z: number }[] {
  const caster = world.fighters.find((f) => f.id === actorId);
  if (!caster) return [];
  const cands: { x: number; z: number; d: number; id: number }[] = [];
  for (const f of world.fighters) {
    if (f.id === actorId || f.id === mainTargetId || f.teamId === caster.teamId) continue;
    if (f.state === 'dead' || f.hp <= 0) continue;
    const d = Math.hypot(f.x - caster.x, f.z - caster.z);
    if (d <= NGU_TINH_RADIUS + 1e-9) {
      const pos = resolvePos?.(f.id);
      cands.push({ x: pos ? pos.x : f.x, z: pos ? pos.z : f.z, d, id: f.id });
    }
  }
  cands.sort((p, q) => (Math.abs(p.d - q.d) > 1e-9 ? p.d - q.d : p.id - q.id));
  return cands.slice(0, NGU_TINH_MAX_TARGETS).map(({ x, z }) => ({ x, z }));
}

/**
 * Synchronizes both 3D character models, smooth interpolated transforms, ≤0.1s facing turns,
 * exact skill tick scrubbing, instant `cut()` cancels, hit flinch + flash, pooled 3D VFX,
 * and synthesized WebAudio cues.
 */
export function createMatchPresenter(
  models: readonly CharacterModelHandle[],
  controllers: readonly CharacterAnimController[],
  initialFighters: readonly FighterState[],
  options: MatchPresenterOptions = {}
): MatchPresenterHandle {
  const ownsVfx = !options.vfx;
  const vfx = options.vfx ?? createVfxSystem({ maxActors: Math.max(10, models.length) });
  const audio = options.audio ?? getSharedAudioEngine();
  const skillFx = createSkillFx();
  let tamLoEntities: TamLoEntitiesHandle | null = options.tamLoEntities ?? null;
  let ownsTamLoEntities = false;
  let tamLoElapsedSec = 0;
  let fallbackTamLoCamera: THREE.PerspectiveCamera | null = null;
  let lastGroundModeIsTamLo = false;
  let cachedTamLoEnv: TamLoSceneEnv | null = null;
  const _tamLoFocus = new THREE.Vector3();
  const _viewFrustum = new THREE.Frustum();
  const _viewProj = new THREE.Matrix4();
  const _shadowSphere = new THREE.Sphere();
  const _viewSphere = new THREE.Sphere();
  const _occHeroPos = new THREE.Vector3();

  const resolveTamLoEnv = (): TamLoSceneEnv | null => {
    if (cachedTamLoEnv) return cachedTamLoEnv;
    const arenaObj = options.scene?.getObjectByName('tam-lo-arena');
    const env = arenaObj?.userData?.tamLoEnv as TamLoSceneEnv | undefined;
    if (env) cachedTamLoEnv = env;
    return cachedTamLoEnv;
  };

  const syncGroundHeightMode = (isTamLo: boolean, world?: World): void => {
    if (isTamLo === lastGroundModeIsTamLo) return;
    lastGroundModeIsTamLo = isTamLo;
    const fn = isTamLo ? tamLoGroundHeight : null;
    vfx.setGroundHeightFn?.(fn);
    skillFx.setGroundHeightFn?.(fn);
    for (const v of visuals) {
      const f = world?.fighters.find((item) => item.id === v.id);
      if (f) {
        v.renderX = f.x;
        v.renderZ = f.z;
      }
      v.renderY = isTamLo ? tamLoGroundHeight(v.renderX, v.renderZ) : 0;
      v.model.group.position.set(v.renderX, v.renderY, v.renderZ);
    }
    for (const bv of bossVisuals) {
      const b = world?.bosses.find((item) => item.id === bv.id);
      if (b) {
        bv.renderX = b.x;
        bv.renderZ = b.z;
      }
      bv.renderY = isTamLo ? tamLoGroundHeight(bv.renderX, bv.renderZ) : 0;
      bv.model.group.position.set(bv.renderX, bv.renderY, bv.renderZ);
    }
  };
  skillFx.setImpactHandler((at, sc) => {
    vfx.triggerSwordSparks(at, Math.round(14 * sc), true);
    vfx.triggerGlint(at, 0.9 * sc, true);
  });
  const _fxChest = new THREE.Vector3();
  const _fxFrom = new THREE.Vector3();
  const localPlayerId = options.localPlayerId ?? 0;
  const bigArrowFx = createBigArrowFx();
  const longQuyenFx = createLongQuyenFx();
  const skySwordFx = createSkySwordFx();
  const thienLoiFx = createThienLoiFx();
  const cotTranFx = createCotTranFx();
  let arrowAimDir: { readonly dx: number; readonly dz: number } | null = null;
  const getCameraTarget = options.getCameraTarget ?? ((): ActorPos2D | null => null);

  const animLodActive = options.animLod ?? ((): boolean => false);
  let frameSerial = 0;
  const visualClock = createVisualActionClock();
  const lodPendingDt: number[] = [];
  const pickCache = new Map<number, { frame: number; bounds: FighterPickBounds }>();

  let sceneAttached = false;
  let warmedUp = false;
  const ensureSceneAttachment = (): void => {
    if (!sceneAttached && models.length > 0) {
      const targetParent = options.scene ?? models[0]!.group.parent;
      if (targetParent) {
        targetParent.add(vfx.group);
        targetParent.add(skillFx.group);
        targetParent.add(bigArrowFx.group);
        targetParent.add(longQuyenFx.group);
        targetParent.add(skySwordFx.group);
        targetParent.add(thienLoiFx.group);
        targetParent.add(cotTranFx.group);
        sceneAttached = true;
      }
    }
    if (sceneAttached && !warmedUp) {
      vfx.warmup(models);
      warmedUp = true;
    }
  };
  ensureSceneAttachment();

  const makeVisualFrom = (
    idx: number,
    actor: { readonly id: number; readonly x: number; readonly z: number; readonly facing: number },
    model: CharacterModelHandle,
    controller: CharacterAnimController
  ): FighterVisualState => {
    const headMat = model.weapon.headMaterial;
    const { standard: bodyMaterials, alpha: alphaMaterials } = collectHeroMaterials(model.group, headMat);
    return {
      idx,
      id: actor.id,
      baseBodyScale: model.group.scale.y || 1,
      cuongKhiScaleMult: 1,
      model,
      controller,
      materials: bodyMaterials,
      alphaMaterials,
      weaponHeadSnap: {
        material: headMat,
        baseColorHex: headMat.emissive.getHex(),
        baseIntensity: headMat.emissiveIntensity,
      },
      renderX: actor.x,
      renderY: 0,
      renderZ: actor.z,
      renderFacing: actor.facing,
      smoothErrX: 0,
      smoothErrZ: 0,
      smoothErrTimer: 0,
      smoothErrDuration: 0.1,
      visOffsetY: 0,
      visOffsetZ: 0,
      visDashActive: false,
      arrowsFired: 0,
      flashTimer: 0,
      deadSeconds: 0,
      deadAlpha: 1,
      shadowEnabled: true,
      flashDuration: HIT_FLASH_SECONDS,
      flashColorHex: HIT_FLASH_COLOR,
      flashIntensity: HIT_FLASH_INTENSITY,
      knockbackTimer: 0,
      knockbackDirX: 0,
      knockbackDirZ: 0,
      inVictory: false,
      inKepWindow: false,
      wasInKepWindow: false,
      isCut: false,
      lastSkillTick: 0,
      activeDashSeg: -1,
      dashStreakSpawnedSeg: -1,
      dashStopDustSeg: 0,
      dashDistSinceGhost: 0,
      dashGhostCount: 0,
      slamWhooshTriggered: false,
      whirlwindTriggered: false,
      heavyWhooshIdx: 0,
      landSlamTriggered: false,
      jumpLandDustTriggered: false,
      hurtVoiceCd: 0,
      hasPrevTip: false,
      prevTipPos: new THREE.Vector3(),
      hasPrevHips: false,
      prevHipsPos: new THREE.Vector3(),
      hasPrevFootL: false,
      prevFootLY: 0,
      prevFootLDy: 0,
      footLCd: 0,
      hasPrevFootR: false,
      bodyLod: 0,
      prevFootRY: 0,
      prevFootRDy: 0,
      footRCd: 0,
      loco: createLocomotionState(),
      renderSpeed: 0,
    };
  };

  const visuals: FighterVisualState[] = [];
  const bossVisuals: FighterVisualState[] = [];
  const visualById = new Map<number, FighterVisualState>();
  const count = Math.min(models.length, controllers.length, initialFighters.length);
  for (let i = 0; i < count; i += 1) {
    const vis = makeVisualFrom(i, initialFighters[i]!, models[i]!, controllers[i]!);
    visuals.push(vis);
    visualById.set(vis.id, vis);
  }

  const initBosses = options.initialBosses ?? [];
  const bossModels = options.bossModels ?? [];
  const bossControllers = options.bossControllers ?? [];
  const bossCount = Math.min(initBosses.length, bossModels.length, bossControllers.length);
  for (let i = 0; i < bossCount; i += 1) {
    const vis = makeVisualFrom(count + i, initBosses[i]!, bossModels[i]!, bossControllers[i]!);
    bossVisuals.push(vis);
    visualById.set(vis.id, vis);
    vis.model.group.position.set(vis.renderX, 0, vis.renderZ);
    vis.model.group.rotation.y = vis.renderFacing;
  }

  const stealthGhost = createStealthGhost();
  // Scratch vectors (zero per-frame allocations)
  const _bladeBaseLocal = new THREE.Vector3();
  const _weaponHeadLocal = new THREE.Vector3();
  const _bladeBaseWorld = new THREE.Vector3();
  const slotCap = Math.max(10, count + bossCount);
  // Kiếm khách F1 VFX state per visual slot: smoothed blade-tip velocity (swing direction), blade mid point, Bạo Kiếm proc flag.
  const swordVel = Array.from({ length: slotCap }, () => new THREE.Vector3());
  const swordMid = Array.from({ length: slotCap }, () => new THREE.Vector3());
  const swordProc: boolean[] = new Array<boolean>(slotCap).fill(false);
  const _swordRaw = new THREE.Vector3();
  const fireProc: boolean[] = new Array<boolean>(slotCap).fill(false);
  const daoProc: boolean[] = new Array<boolean>(slotCap).fill(false);
  const ninjaShadowProc: boolean[] = new Array<boolean>(slotCap).fill(false);
  const thienMaCastStacks: number[] = new Array<number>(slotCap).fill(0);
  const ghostCd: number[] = new Array<number>(slotCap).fill(0);
  const _glintPos = new THREE.Vector3();
  const SWORD_DEFAULT_SWING = [-0.6, 0.35, -1.4];
  const _tipWorld = new THREE.Vector3();
  const _hipsWorld = new THREE.Vector3();
  const _chestWorld = new THREE.Vector3();
  const _weaponHeadWorld = new THREE.Vector3();
  const _footPos = new THREE.Vector3();
  const _headPos = new THREE.Vector3();
  const _bonePos = new THREE.Vector3();
  const _dashDir = new THREE.Vector3();

  const findVisual = (id: number): FighterVisualState | undefined => visualById.get(id);
  const lastKnownActorPos = new Map<number, ActorPos2D>();
  const phongLoiTargetByActor = new Map<number, { targetId: number; pos: ActorPos2D }>();
  const getVisualPos2D = (id: number): ActorPos2D | null => {
    const v = findVisual(id);
    return v ? { x: v.renderX, z: v.renderZ } : null;
  };
  const resolveLiveActorPos = (world: World, id: number): ActorPos2D | null =>
    resolveActorPos(world, id, getVisualPos2D(id), tamLoEntities?.getActorPos(id), null);
  const resolveTrackedActorPos = (world: World, id: number, phongLoiActorId?: number): ActorPos2D | null => {
    const pl = phongLoiActorId !== undefined ? phongLoiTargetByActor.get(phongLoiActorId) : undefined;
    const cached = (pl && pl.targetId === id ? pl.pos : undefined) ?? lastKnownActorPos.get(id) ?? null;
    return resolveActorPos(world, id, getVisualPos2D(id), tamLoEntities?.getActorPos(id), cached);
  };
  const recordMinionPositions = (world: World): void => {
    for (const m of world.minions) {
      if (m.hp > 0) {
        lastKnownActorPos.set(m.id, { x: m.x, z: m.z });
      }
    }
    if (world.tamLo) {
      for (const mon of world.tamLo.monsters) {
        if (mon.hp > 0) lastKnownActorPos.set(mon.id, { x: mon.x, z: mon.z });
      }
      // 75: Record live ward positions so skill VFX still renders on the killing hit after the ward is removed.
      for (const w of world.tamLo.wards) {
        if (w.hp > 0) lastKnownActorPos.set(tamLoWardTargetId(w), { x: w.x, z: w.z });
      }
    }
    if (lastKnownActorPos.size > 256) {
      const keep = new Set<number>();
      for (const m of world.minions) keep.add(m.id);
      if (world.tamLo) {
        for (const mon of world.tamLo.monsters) keep.add(mon.id);
        for (const w of world.tamLo.wards) keep.add(tamLoWardTargetId(w));
      }
      for (const h of world.pendingHits) keep.add(h.targetId);
      for (const pl of phongLoiTargetByActor.values()) keep.add(pl.targetId);
      for (const id of lastKnownActorPos.keys()) {
        if (!keep.has(id)) lastKnownActorPos.delete(id);
      }
    }
  };

  const resetSkillVfxTracking = (v: FighterVisualState): void => {
    v.isCut = false;
    v.arrowsFired = 0;
    v.lastSkillTick = 0;
    v.activeDashSeg = -1;
    v.dashStreakSpawnedSeg = -1;
    v.dashStopDustSeg = 0;
    v.dashDistSinceGhost = 0;
    v.dashGhostCount = 0;
    v.slamWhooshTriggered = false;
    v.whirlwindTriggered = false;
    v.heavyWhooshIdx = 0;
    v.landSlamTriggered = false;
    v.jumpLandDustTriggered = false;
    v.hasPrevTip = false;
    v.hasPrevHips = false;
  };

  const triggerKepWindowCue = (v: FighterVisualState, fighter: FighterState): void => {
    v.model.group.updateMatrixWorld(true);
    _weaponHeadLocal.set(0, (v.model.weaponFx ?? SPEAR_WEAPON_FX).headCenterLocalY, 0);
    _weaponHeadWorld.copy(_weaponHeadLocal).applyMatrix4(v.model.rig.boneMap.weapon.matrixWorld);
    vfx.triggerKepWindowRing(
      _weaponHeadWorld.x,
      _weaponHeadWorld.y,
      _weaponHeadWorld.z,
      v.model.rig.boneMap.weapon
    );
    if (shouldPlayKepSfx('kep_window', fighter.id, localPlayerId)) {
      audio.playSfx('kep_window');
    }
  };

  const syncKepWindowSignal = (v: FighterVisualState, fighter: FighterState, world: World): void => {
    const active = computeKepWindowActive(fighter, world);
    v.inKepWindow = active;
    if (active && !v.wasInKepWindow) {
      v.wasInKepWindow = true;
      // 84/90b: Never spawn kẹp window rings for enemies hidden in Tam Lộ fog or Tàng Hình stealth.
      const viewerTeam = world.fighters.find((item) => item.id === localPlayerId)?.teamId ?? 0;
      if (shouldShowTamLoCasterFx(world, fighter.id, viewerTeam)) {
        triggerKepWindowCue(v, fighter);
      }
    } else if (!active) {
      v.wasInKepWindow = false;
    }
  };

  const applyHitReaction = (
    actorId: number,
    targetId: number,
    world: World,
    flashDuration: number,
    flashColorHex: number,
    flashIntensity: number,
    preserveWhiteFlash: boolean
  ): { dirX: number; dirZ: number } => {
    const targetVis = findVisual(targetId);
    const targetActor = findAnyCombatTarget(world, targetId);
    const atkActor = findAnyCombatTarget(world, actorId);
    if (!targetVis || !targetActor) return { dirX: 0, dirZ: 1 };

    if (
      !preserveWhiteFlash ||
      targetVis.flashColorHex !== RELEASE_FLASH_COLOR ||
      targetVis.flashTimer <= 0.02
    ) {
      targetVis.flashDuration = flashDuration;
      targetVis.flashTimer = flashDuration;
      targetVis.flashColorHex = flashColorHex;
      targetVis.flashIntensity = flashIntensity;
    }

    let dirX = -Math.sin(targetActor.facing);
    let dirZ = -Math.cos(targetActor.facing);
    if (atkActor) {
      const dx = targetActor.x - atkActor.x;
      const dz = targetActor.z - atkActor.z;
      const d = Math.hypot(dx, dz);
      if (d > 1e-5) {
        dirX = dx / d;
        dirZ = dz / d;
      }
      if (!isBossActor(targetActor) && isFighterActor(targetActor)) {
        targetVis.knockbackDirX = dirX;
        targetVis.knockbackDirZ = dirZ;
        targetVis.knockbackTimer = HIT_KNOCKBACK_SECONDS;
      }
    }
    if (
      !isBossActor(targetActor) &&
      isFighterActor(targetActor) &&
      targetActor.state !== 'dead' &&
      targetActor.cast === null &&
      targetActor.state === 'idle' &&
      !targetVis.inVictory
    ) {
      targetVis.controller.play('hit', 0);
    }
    return { dirX, dirZ };
  };

  for (let i = 0; i < visuals.length; i += 1) {
    const v = visuals[i]!;
    v.model.group.position.set(v.renderX, 0, v.renderZ);
    v.model.group.rotation.y = v.renderFacing;
  }

  const fogHiddenPrev: boolean[] = [];
  let lastKoSfxTick = -1;
  let lastFireSfxTick = -10;
  let hoveredTargetId: number | null = null;

  return {
    onTickEvents(events: readonly SimEvent[], world: World): void {
      ensureSceneAttachment();
      const isTamLoMode = world.config.mode === 'tamLo';
      syncGroundHeightMode(isTamLoMode, world);
      // 16as: capture live positions of actors referenced by events BEFORE tamLoEntities.onTickEvents moves dying minions.
      for (const ev of events) {
        if ('actor' in ev && typeof ev.actor === 'number') {
          const pos = resolveLiveActorPos(world, ev.actor);
          if (pos) lastKnownActorPos.set(ev.actor, pos);
        }
        if ('targetId' in ev && typeof ev.targetId === 'number') {
          const pos = resolveLiveActorPos(world, ev.targetId);
          if (pos) lastKnownActorPos.set(ev.targetId, pos);
        }
      }
      for (const [casterId, entry] of phongLoiTargetByActor) {
        const live = resolveLiveActorPos(world, entry.targetId);
        if (live) {
          entry.pos = live;
        } else {
          const last = lastKnownActorPos.get(entry.targetId);
          if (last) entry.pos = last;
        }
        void casterId;
      }
      if (!tamLoEntities && world.config.mode === 'tamLo' && options.scene instanceof THREE.Scene) {
        tamLoEntities = createTamLoEntities(options.scene, world, {
          localPlayerId,
          skipAssetFetch: options.skipTamLoAssetFetch ?? typeof fetch !== 'function',
        });
        ownsTamLoEntities = true;
      }
      tamLoEntities?.onTickEvents(events, world);

      const localFighter = world.fighters.find((f) => f.id === localPlayerId);
      const localTeam = localFighter?.teamId ?? 0;
      // 16ap: fog gates. Caster-bound cues need the caster shown; impacts need the target shown (allies are always shown).
      const casterShown = (id: number): boolean => shouldShowTamLoCasterFx(world, id, localTeam);
      const localVisForAudio = findVisual(localPlayerId);
      const localAudioPos = localVisForAudio ? { x: localVisForAudio.renderX, z: localVisForAudio.renderZ } : null;
      const audibleAt = (x: number, z: number, involvesLocal = false): boolean =>
        isTamLoSoundAudible(world, localPlayerId, x, z, {
          involvesLocal,
          localVisualPos: localAudioPos,
          cameraTarget: getCameraTarget(),
        });
      const audibleActor = (actorId: number, involvesLocal = false): boolean => {
        if (involvesLocal) return true;
        const p = resolveTrackedActorPos(world, actorId);
        return p !== null && audibleAt(p.x, p.z, false);
      };
      let thienLoiSfxTick = -1;
      let daoSplashKeys: Set<string> | null = null;
      let daoMainHitKeys: Set<string> | null = null;

      for (const ev of events) {
        switch (ev.type) {
          case 'roundStart': {
            vfx.resetRound();
            skillFx.clearFx();
            longQuyenFx.clear();
            skySwordFx.clear();
            thienLoiFx.clear();
            cotTranFx.clear();
            lastKnownActorPos.clear();
            phongLoiTargetByActor.clear();
            lastKoSfxTick = -1;
            lastFireSfxTick = -10;
            for (let i = 0; i < visuals.length; i += 1) {
              const v = visuals[i]!;
              const f = world.fighters.find((item) => item.id === v.id) ?? world.fighters[i];
              if (!f) continue;
              v.inVictory = false;
              v.inKepWindow = false;
              v.wasInKepWindow = false;
              v.flashTimer = 0;
              v.knockbackTimer = 0;
              v.hurtVoiceCd = 0;
              v.visOffsetY = 0;
              v.visOffsetZ = 0;
              v.visDashActive = false;
              v.renderX = f.x;
              v.renderY = isTamLoMode ? tamLoGroundHeight(f.x, f.z) : 0;
              v.renderZ = f.z;
              v.renderFacing = f.facing;
              v.smoothErrX = 0;
              v.smoothErrZ = 0;
              v.smoothErrTimer = 0;
              v.hasPrevFootL = false;
              v.hasPrevFootR = false;
              resetSkillVfxTracking(v);
              applyFlashToMaterials(v.materials, 0);
              applyFlashToSingleMaterial(v.weaponHeadSnap, 0, HIT_FLASH_COLOR, 0);
              v.controller.cut('idle');
            }
            break;
          }
          case 'commit': {
            const caster = world.fighters.find((f) => f.id === ev.actor);
            const cv = findVisual(ev.actor);
            if (ev.skillId === 'phongLoi') {
              // 16y/16as: fire-spear rain at the target from commit until the slam hit; skip if no known position or unseen in fog.
              const pend = world.pendingHits.find((h) => h.attackerId === ev.actor && h.skillId === 'phongLoi');
              const wardTarget = !pend ? findTamLoWardByTargetId(world, ev.targetId) : null;
              const targetPos = pend || wardTarget ? resolveTrackedActorPos(world, ev.targetId, ev.actor) : null;
              if (targetPos && shouldShowTamLoTargetAtPoint(world, ev.targetId, targetPos.x, targetPos.z, localTeam)) {
                const plSkill = getSkill(ev.skillId, world.config.mode);
                const spanTicks = pend
                  ? Math.max(1, pend.triggerTick - ev.tick)
                  : Math.max(1, ((plSkill?.hits[plSkill.hits.length - 1]?.tick ?? plSkill?.commitTick ?? 30) - (plSkill?.commitTick ?? 30)));
                vfx.triggerPhongLoiRain(
                  ev.actor,
                  targetPos.x,
                  targetPos.z,
                  spanTicks / SIM_TICK_RATE,
                  pend ? pend.multiplier : 1
                );
              }
            }
            if (caster && cv && (ev.skillId === 'chuong' || ev.skillId === 'thanChuong')) {
              const casterVisible = isActorVisibleToTeam(world, caster, localTeam);
              if (casterVisible) {
                _fxFrom.set(cv.renderX, cv.renderY + 1.3, cv.renderZ);
                const tv = findVisual(ev.targetId);
                const ward = !tv ? findTamLoWardByTargetId(world, ev.targetId) : null;
                if (tv) {
                  // lienTien arrows are released from the animated hands at the clip's release ticks (see anim sync).
                  _fxChest.set(tv.renderX, tv.renderY + 1.2 * tv.model.group.scale.y, tv.renderZ);
                  skillFx.spawnBeam(_fxFrom, _fxChest, 0.35, ev.skillId === 'thanChuong' ? 0x2dd4bf : 0xffb35c);
                } else if (ward) {
                  _fxChest.set(ward.x, (isTamLoMode ? tamLoGroundHeight(ward.x, ward.z) : 0) + 0.9, ward.z);
                  skillFx.spawnBeam(_fxFrom, _fxChest, 0.35, ev.skillId === 'thanChuong' ? 0x2dd4bf : 0xffb35c);
                } else {
                  // 73/75: Render F1 Thần Chưởng / Chưởng beam on minions, jungle monsters, structures, and just-killed wards.
                  const tPos = resolveTrackedActorPos(world, ev.targetId, ev.actor);
                  if (tPos) {
                    const tActor = findAnyCombatTarget(world, ev.targetId);
                    const yOff = tActor && isStructureActor(tActor) ? 2.4 : 0.95;
                    _fxChest.set(tPos.x, (isTamLoMode ? tamLoGroundHeight(tPos.x, tPos.z) : 0) + yOff, tPos.z);
                    skillFx.spawnBeam(_fxFrom, _fxChest, 0.35, ev.skillId === 'thanChuong' ? 0x2dd4bf : 0xffb35c);
                  }
                }
              }
            } else if (cv && ev.skillId === 'suyNhuoc' && casterShown(ev.actor)) {
              skillFx.spawnAoERing(cv.renderX, cv.renderZ, suyNhuocRadiusOf(world.config.mode), 0xa855f7, 0.55);
            } else if (cv && ev.skillId === 'giaiDoc' && casterShown(ev.actor)) {
              skillFx.spawnAoERing(cv.renderX, cv.renderZ, giaiDocRadiusOf(world.config.mode), 0x22c55e, 0.6);
            }
            break;
          }
          case 'dash': {
            const cv = findVisual(ev.actor);
            if (cv && casterShown(ev.actor)) skillFx.spawnDashStreak(ev.fromX, ev.fromZ, cv.renderX, cv.renderZ);
            break;
          }
          case 'castStart': {
            if (ev.skillId === 'phongLoi') {
              const targetPos = resolveTrackedActorPos(world, ev.targetId);
              if (targetPos) {
                phongLoiTargetByActor.set(ev.actor, { targetId: ev.targetId, pos: targetPos });
              } else {
                phongLoiTargetByActor.delete(ev.actor);
              }
            }
            const v = findVisual(ev.actor);
            if (v) {
              if (v.idx < swordProc.length) {
                swordProc[v.idx] = false;
                fireProc[v.idx] = false;
                daoProc[v.idx] = false;
                ninjaShadowProc[v.idx] = false;
                swordVel[v.idx]!.set(0, 0, 0);
              }
              v.inVictory = false;
              resetSkillVfxTracking(v);
              const caster = world.fighters.find((item) => item.id === ev.actor);
              if (caster) {
                if (ev.skillId === 'thienMaQuangHuyet' && v.idx < thienMaCastStacks.length) {
                  thienMaCastStacks[v.idx] = caster.nhietDan;
                }
                const target = findAnyCombatTarget(world, ev.targetId);
                if (target) {
                  v.controller.setSkillTarget(
                    Math.hypot(target.x - caster.x, target.z - caster.z)
                  );
                }
                const casterVis = isActorVisibleToTeam(world, caster, localTeam);
                v.controller.play(skillToAnim(caster, ev.skillId, caster?.cast?.variant ?? 0), 0);
                if (ev.skillId === 'baoDoc' && casterVis) {
                  const skill = getSkillFor(caster, ev.skillId);
                  const radius = skill?.effect?.type === 'poison' ? skill.effect.radius : 2.8;
                  const durationSec = (skill?.duration ?? ANIM_TICK_LENGTHS.baoDoc) / SIM_TICK_RATE;
                  vfx.triggerBaoDocMist(caster.x, caster.z, radius, durationSec);
                }
                if (casterVis && audibleAt(caster.x, caster.z, ev.actor === localPlayerId)) {
                  audio.playSfx(ev.skillId === 'phongLoi' || ev.skillId === 'thienMaQuangHuyet' ? 'attack_voice' : 'whoosh_light');
                }
              } else {
                const animName: CharacterAnimName =
                  ev.skillId === 'longNham'
                    ? 'longNham'
                    : ev.skillId === 'bangPhien'
                      ? 'bangPhien'
                      : 'normal';
                v.controller.play(animName, 0);
                if (casterShown(ev.actor) && audibleActor(ev.actor, ev.actor === localPlayerId)) {
                  audio.playSfx(animName === 'normal' ? 'whoosh_light' : 'attack_voice');
                }
              }
            }
            break;
          }
          case 'kep': {
            phongLoiTargetByActor.delete(ev.actor);
            const v = findVisual(ev.actor);
            const f = world.fighters.find((item) => item.id === ev.actor);
            if (v) {
              v.inKepWindow = false;
              v.wasInKepWindow = false;
              v.isCut = true;
              vfx.clearActorAttackVfx(v.idx);
              if (casterShown(ev.actor)) vfx.triggerKepSparkles(f ? f.x : v.renderX, f ? f.z : v.renderZ);
              if (f?.characterId === 'kiemKhach' && v.idx < swordMid.length && casterShown(ev.actor)) {
                vfx.triggerSwordSparks(swordMid[v.idx]!, 16, false);
              }
              const nextAnim: 'idle' | 'run' =
                f && (f.state === 'move' || f.state === 'chase') ? 'run' : 'idle';
              v.controller.cut(nextAnim);
            }
            if (shouldPlayKepSfx('kep', ev.actor, localPlayerId)) {
              audio.playSfx('kep');
            }
            break;
          }
          case 'cancel': {
            phongLoiTargetByActor.delete(ev.actor);
            const v = findVisual(ev.actor);
            const f = world.fighters.find((item) => item.id === ev.actor);
            if (v) {
              v.inKepWindow = false;
              v.wasInKepWindow = false;
              v.isCut = true;
              vfx.clearActorAttackVfx(v.idx);
              const nextAnim: 'idle' | 'run' =
                f && (f.state === 'move' || f.state === 'chase') ? 'run' : 'idle';
              v.controller.cut(nextAnim);
            }
            break;
          }
          case 'whiff': {
            phongLoiTargetByActor.delete(ev.actor);
            const v = findVisual(ev.actor);
            const f = world.fighters.find((item) => item.id === ev.actor);
            if (v) {
              v.inKepWindow = false;
              v.wasInKepWindow = false;
              v.isCut = true;
              vfx.clearActorAttackVfx(v.idx);
              const nextAnim: 'idle' | 'run' =
                f && (f.state === 'move' || f.state === 'chase') ? 'run' : 'idle';
              v.controller.cut(nextAnim);
            }
            if (shouldPlayKepSfx('whiff', ev.actor, localPlayerId)) {
              audio.playSfx('whiff');
            }
            break;
          }
          case 'kepLost': {
            if (shouldPlayKepSfx('kep_lost', ev.actor, localPlayerId)) {
              audio.playSfx('kep_lost');
            }
            break;
          }
          case 'kepRelease': {
            applyHitReaction(
              ev.actor,
              ev.targetId,
              world,
              RELEASE_FLASH_SECONDS,
              RELEASE_FLASH_COLOR,
              RELEASE_FLASH_INTENSITY,
              false
            );
            const targetPos = resolveTrackedActorPos(world, ev.targetId);
            if (!targetPos) {
              break;
            }
            if (!shouldShowTamLoTargetAtPoint(world, ev.targetId, targetPos.x, targetPos.z, localTeam)) {
              break;
            }
            vfx.triggerKepRelease(targetPos.x, targetPos.z);
            vfx.triggerLightning(targetPos.x, targetPos.z, true);
            if (audibleAt(targetPos.x, targetPos.z, ev.actor === localPlayerId || ev.targetId === localPlayerId)) {
              audio.playSfx('kep_release');
              audio.playSfx('fx_lightning');
            }
            break;
          }
          case 'hit': {
            if (ev.evaded) {
              if (ev.skillId === 'phongLoi') {
                vfx.cancelPhongLoiFx(ev.actor);
                phongLoiTargetByActor.delete(ev.actor);
              }
              break;
            }
            // 59: Poison / bleed / burn / cotTran DoT ticks show floating numbers in combatOverlay without physical hit sparks or hit-react.
            if (ev.proc === 'docXaCham' || ev.proc === 'chayMau' || ev.proc === 'buffRed' || ev.proc === 'sub_ignite' || ev.proc === 'cotTran') {
              break;
            }
            const actorIsNonHero =
              world.config.mode === 'tamLo' &&
              !world.fighters.some((f) => f.id === ev.actor) &&
              !world.bosses.some((b) => b.id === ev.actor);
            const targetIsNonHero =
              world.config.mode === 'tamLo' &&
              !isTamLoWardTargetId(ev.targetId) &&
              !world.fighters.some((f) => f.id === ev.targetId) &&
              !world.bosses.some((b) => b.id === ev.targetId);
            if (
              world.config.mode === 'tamLo' &&
              actorIsNonHero &&
              targetIsNonHero &&
              ev.actor !== localPlayerId &&
              ev.targetId !== localPlayerId
            ) {
              break;
            }
            const skill = getSkill(ev.skillId);
            const isSlam66 = ev.skillId === 'phongLoi' && skill !== undefined && ev.hitIndex === skill.hits.length - 1;
            const targetPos = resolveTrackedActorPos(
              world,
              ev.targetId,
              ev.skillId === 'phongLoi' ? ev.actor : undefined
            );
            if (isSlam66) {
              phongLoiTargetByActor.delete(ev.actor);
            }
            if (!targetPos) {
              break;
            }
            if (!shouldShowTamLoTargetAtPoint(world, ev.targetId, targetPos.x, targetPos.z, localTeam)) {
              break;
            }
            const isReleaseLastHit =
              ev.multiplier > 1 &&
              skill !== undefined &&
              ev.hitIndex === skill.hits.length - 1;
            const { dirX, dirZ } = isReleaseLastHit
              ? applyHitReaction(
                  ev.actor,
                  ev.targetId,
                  world,
                  RELEASE_FLASH_SECONDS * 1.15,
                  RELEASE_FLASH_COLOR,
                  RELEASE_FLASH_INTENSITY * 1.35,
                  false
                )
              : applyHitReaction(
                  ev.actor,
                  ev.targetId,
                  world,
                  HIT_FLASH_SECONDS,
                  HIT_FLASH_COLOR,
                  HIT_FLASH_INTENSITY,
                  true
                );
            const targetVis = findVisual(ev.targetId);
            const targetActor = findAnyCombatTarget(world, ev.targetId);
            const hitCasterShown = casterShown(ev.actor);
            const tx = targetPos.x;
            const tz = targetPos.z;
            const tgtGroundY = isTamLoMode ? tamLoGroundHeight(tx, tz) : 0;
            const ty = targetVis
              ? targetVis.renderY + 1.16 * targetVis.model.group.scale.y
              : tgtGroundY +
                (targetActor && isStructureActor(targetActor)
                  ? 2.4
                  : targetActor && isMinionActor(targetActor)
                    ? 0.95
                    : 1.16);
            const hitInvolvesLocal = ev.actor === localPlayerId || ev.targetId === localPlayerId;
            const hitAudible = audibleAt(tx, tz, hitInvolvesLocal);
            vfx.triggerHit(tx, ty, tz, dirX, dirZ, isReleaseLastHit);
            if (ev.skillId === 'phongLoi') {
              vfx.triggerHitFire(tx, tgtGroundY + 1.16, tz, dirX, dirZ);
              if (hitAudible && ev.tick - lastFireSfxTick >= 6) {
                lastFireSfxTick = ev.tick;
                audio.playSfx('fx_fire');
              }
            }

            if (isSlam66) {
              vfx.triggerSlam66(tx, tz);
              vfx.triggerPhongLoiBlast(ev.actor, tx, tz, ev.multiplier);
              vfx.triggerLightning(tx, tz, true);
              if (ev.multiplier >= 3) {
                vfx.triggerGroundCracks(tx, tz);
              }
              if (hitAudible) {
                audio.playSfx('slam');
                audio.playSfx('fx_lightning');
              }
            }
            if (isReleaseLastHit) {
              vfx.triggerReleaseLastHitFlash(tx, tz);
            }
            if (ev.skillId === 'nhatKich' && getSecondaryFxEnabled() && hitCasterShown) {
              // Glint on both fists (will sit on the short swords once they exist) + a few sparks.
              const nv = findVisual(ev.actor);
              if (nv) {
                const isShadowProc = nv.idx < ninjaShadowProc.length && ninjaShadowProc[nv.idx] === true;
                nv.model.group.updateMatrixWorld(true);
                const rg = nv.model.rig;
                for (const side of ['R', 'L'] as const) {
                  const hand = side === 'R' ? rg.boneMap.hand_R : rg.boneMap.hand_L;
                  _glintPos.copy(rg.handAnchors[side].gripCenterLocal).applyMatrix4(hand.matrixWorld);
                  vfx.triggerGlint(_glintPos, isShadowProc ? 1.05 : 0.75, isShadowProc);
                  vfx.triggerSwordSparks(_glintPos, isShadowProc ? 10 : 6, isShadowProc);
                }
                if (isShadowProc) vfx.spawnAfterimage(nv.idx, nv.model, 0.35);
              }
            }
            if (!getSecondaryFxEnabled()) {
              // secondary effects off: no quyền sư ground cracks
            } else if (ev.skillId === 'quyenLien') {
              vfx.triggerGroundCracks(tx, tz, 0.45 + 0.55 * Math.min(1, Math.max(0, (ev.dmg - 75) / 125)));
            } else if (ev.skillId === 'chuong') {
              vfx.triggerGroundCracks(tx, tz, 1.0 + 0.75 * Math.min(1.6, Math.max(0, ev.dmg / 250 - 1)));
            }
            let isDaoSplash = false;
            let daoSplashFirst = false;
            if (ev.skillId === 'kiemPhap') {
              const cv = findVisual(ev.actor);
              const si = cv ? cv.idx : -1;
              const gold = si >= 0 && swordProc[si] === true;
              const last = ev.hitIndex >= 2;
              // Kẹp release (multiplier = bank + 1) makes every arc bigger and brighter; Bạo Kiếm turns them gold-red and larger.
              const bank = Math.min(4, Math.max(0, ev.multiplier - 1));
              const scale = (last ? 1.5 : 1.05) * (1 + 0.22 * bank) * (gold ? 1.3 : 1);
              const bright = (1 + 0.18 * bank) * (gold ? 1.15 : 1);
              let swing = SWORD_DEFAULT_SWING[Math.min(2, ev.hitIndex)]!;
              if (si >= 0) {
                const vel = swordVel[si]!;
                const vr = vel.x * -dirZ + vel.z * dirX;
                if (Math.hypot(vr, vel.y) > 2.5) swing = Math.atan2(vel.y, vr);
              }
              vfx.triggerSwordSlash(
                tx - dirX * 0.15,
                (targetVis ? targetVis.renderY : tgtGroundY) + 1.15,
                tz - dirZ * 0.15,
                dirX,
                dirZ,
                swing,
                scale,
                gold,
                bright,
                last
              );
              if (gold) {
                const involvesLocal = ev.actor === localPlayerId || ev.targetId === localPlayerId;
                vfx.triggerSwordFlash(involvesLocal ? (last ? 0.2 : 0.13) : 0.05, true);
              }
            } else if (ev.skillId === 'daoPhap') {
              const cv = findVisual(ev.actor);
              const si = cv ? cv.idx : -1;
              const isProc = si >= 0 && daoProc[si] === true;
              const daoKey = `${ev.tick}:${ev.actor}`;
              if (ev.proc === DAO_PHAP_SPLASH_PROC) {
                isDaoSplash = true;
                if (!daoSplashKeys) daoSplashKeys = new Set();
                if (!daoSplashKeys.has(daoKey)) {
                  daoSplashKeys.add(daoKey);
                  daoSplashFirst = true;
                  const casterPos = resolveTrackedActorPos(world, ev.actor);
                  if (
                    casterPos &&
                    shouldShowTamLoCasterAtPoint(world, ev.actor, casterPos.x, casterPos.z, localTeam)
                  ) {
                    vfx.triggerDaoSplashRing(casterPos.x, casterPos.z, DAO_PHAP_SPLASH_RADIUS, isProc);
                  }
                }
              } else {
                if (!daoMainHitKeys) daoMainHitKeys = new Set();
                daoMainHitKeys.add(daoKey);
                vfx.triggerDaoSlash(
                  tx - dirX * 0.15,
                  (targetVis ? targetVis.renderY : tgtGroundY) + 1.15,
                  tz - dirZ * 0.15,
                  dirX,
                  dirZ,
                  ev.hitIndex,
                  isProc
                );
              }
            } else if (ev.skillId === 'thienMaQuangHuyet') {
              const cv = findVisual(ev.actor);
              const casterPos = resolveTrackedActorPos(world, ev.actor);
              const stacks = cv && cv.idx < thienMaCastStacks.length ? thienMaCastStacks[cv.idx]! : 0;
              if (
                casterPos &&
                shouldShowTamLoCasterAtPoint(world, ev.actor, casterPos.x, casterPos.z, localTeam)
              ) {
                vfx.triggerThienMaQuangHuyet(casterPos.x, casterPos.z, tx, tz, stacks);
              }
              if (hitAudible) audio.playSfx('slam');
            }
            if (hitAudible && (!isDaoSplash || (daoSplashFirst && !daoMainHitKeys?.has(`${ev.tick}:${ev.actor}`)))) {
              audio.playSfx(
                (ev.proc && !isDaoSplash) || isReleaseLastHit
                  ? 'hit_crit'
                  : 'hit'
              );
            }
            if (
              hitAudible &&
              targetVis &&
              targetActor &&
              isActorActive(targetActor) &&
              targetVis.hurtVoiceCd <= 0
            ) {
              audio.playSfx('hurt_voice');
              targetVis.hurtVoiceCd = HURT_VOICE_COOLDOWN_SEC;
            }
            break;
          }
          case 'proc': {
            if (ev.procId === 'hoaTien') {
              const pv = findVisual(ev.actor);
              if (pv && pv.idx < fireProc.length) fireProc[pv.idx] = true;
            }
            if (ev.procId === 'baoKiem') {
              const pv = findVisual(ev.actor);
              if (pv && pv.idx < swordProc.length) swordProc[pv.idx] = true;
            }
            if (ev.procId === 'daoBaoKich' || ev.procId === 'daoPhaGiap' || ev.procId === 'daoChanVu') {
              const pv = findVisual(ev.actor);
              if (pv && pv.idx < daoProc.length) daoProc[pv.idx] = true;
            }
            if (ev.procId === 'amAnhSatKich') {
              const pv = findVisual(ev.actor);
              if (pv && pv.idx < ninjaShadowProc.length) ninjaShadowProc[pv.idx] = true;
            }
            if (ev.procId === 'hutMau') {
              const hPos = resolveTrackedActorPos(world, ev.actor);
              if (hPos && shouldShowTamLoCasterAtPoint(world, ev.actor, hPos.x, hPos.z, localTeam)) {
                vfx.triggerHealAura(hPos.x, hPos.z);
                if (audibleAt(hPos.x, hPos.z, ev.actor === localPlayerId)) audio.playSfx('potion');
              }
              if (ev.dmg && ev.dmg > 0) {
                applyHitReaction(ev.actor, ev.targetId, world, HIT_FLASH_SECONDS, 0x4ade80, HIT_FLASH_INTENSITY, true);
                const tPos = resolveTrackedActorPos(world, ev.targetId);
                if (
                  tPos &&
                  shouldShowTamLoTargetAtPoint(world, ev.targetId, tPos.x, tPos.z, localTeam) &&
                  audibleAt(tPos.x, tPos.z, ev.actor === localPlayerId || ev.targetId === localPlayerId)
                ) {
                  audio.playSfx('hit_crit');
                }
              }
            }
            // Spears for Nhất Điểm Ngũ Thành / Ngũ Tinh Thương: launch at commit, touch at SPEAR_FLIGHT_TICKS (shared with sim).
            if (ev.procId === 'nguTinh' || ev.procId === 'nhatDiem') {
              const casterPos = resolveTrackedActorPos(world, ev.actor);
              if (
                casterPos &&
                shouldShowTamLoCasterAtPoint(world, ev.actor, casterPos.x, casterPos.z, localTeam)
              ) {
                const casterVis = findVisual(ev.actor);
                const casterFighter = world.fighters.find((f) => f.id === ev.actor);
                const posOf = (id: number): { x: number; z: number } | null => resolveTrackedActorPos(world, id);
                const mainPos = posOf(ev.targetId);
                const targets =
                  ev.procId === 'nguTinh'
                    ? pickNguTinhVfxTargets(world, ev.actor, ev.targetId, posOf)
                    : mainPos
                      ? [mainPos]
                      : [];
                vfx.triggerSpearLaunch(
                  ev.actor,
                  casterPos.x,
                  casterPos.z,
                  casterVis ? casterVis.renderFacing : casterFighter?.facing ?? 0,
                  4,
                  ev.procId === 'nguTinh' ? 0x7dd3fc : 0xc084fc,
                  ev.procId === 'nguTinh' ? 0xffffff : 0xffd36b,
                  SPEAR_FLIGHT_TICKS / SIM_TICK_RATE,
                  targets,
                  ev.procId === 'nhatDiem'
                );
              }
            }
            break;
          }
          case 'nhietDan':
            break;
          case 'tangHinhStart': {
            const f = world.fighters.find((item) => item.id === ev.actor);
            if (f) {
              const tv = findVisual(ev.actor);
              if (tv && isStealthedFrom(world, f, localTeam)) {
                vfx.clearActorAttackVfx(tv.idx);
              }
              if (isActorVisibleWithoutStealth(world, f, localTeam)) {
                vfx.triggerStealthSmoke?.(tv ? tv.renderX : f.x, tv ? tv.renderZ : f.z);
              }
            }
            break;
          }
          case 'tangHinhEnd': {
            const f = world.fighters.find((item) => item.id === ev.actor);
            if (f && isActorVisibleWithoutStealth(world, f, localTeam)) {
              const tv = findVisual(ev.actor);
              vfx.triggerStealthSmoke?.(tv ? tv.renderX : f.x, tv ? tv.renderZ : f.z);
            }
            break;
          }
          case 'arrowSpread': {
            const caster = world.fighters.find((f) => f.id === ev.actor);
            const cv = findVisual(ev.actor);
            const casterVis = caster !== undefined && isActorVisibleToTeam(world, caster, localTeam);
            for (const tid of ev.targetIds) {
              const tPos = resolveTrackedActorPos(world, tid, ev.actor);
              if (!tPos) continue;
              const targetVis = shouldShowTamLoTargetAtPoint(world, tid, tPos.x, tPos.z, localTeam);
              if (!casterVis && !targetVis) continue;
              if (cv && casterVis) {
                const bm = cv.model.rig.boneMap;
                bm.hand_L.getWorldPosition(_fxFrom);
                bm.hand_R.getWorldPosition(_fxChest);
                _fxFrom.lerp(_fxChest, 0.5);
              } else if (caster) {
                _fxFrom.set(caster.x, (isTamLoMode ? tamLoGroundHeight(caster.x, caster.z) : 0) + 1.25, caster.z);
              } else {
                continue;
              }
              const pend = world.pendingHits.find((h) => h.attackerId === ev.actor && h.targetId === tid && h.proc === 'arrowSpread');
              const flightSec = pend ? Math.max(0.03, (pend.triggerTick - ev.tick) / SIM_TICK_RATE) : 0.1;
              skillFx.spawnArrow(_fxFrom, tid, 0, flightSec, 1.0, 0.52);
            }
            break;
          }
          case 'longQuyenStart': {
            if (casterShown(ev.actor) && audibleActor(ev.actor, ev.actor === localPlayerId)) {
              audio.playSfx('whoosh_heavy');
            }
            break;
          }
          case 'cotTranToggle': {
            if (ev.reason !== 'death' && casterShown(ev.actor) && audibleActor(ev.actor, ev.actor === localPlayerId)) {
              audio.playSfx(ev.active ? 'fx_fire' : 'ui_hover');
            }
            break;
          }
          case 'bigArrowFire': {
            if (
              (!isTamLoMode || isTamLoPointVisibleToTeam(world, ev.x, ev.z, localTeam)) &&
              audibleAt(ev.x, ev.z, ev.actor === localPlayerId)
            ) {
              audio.playSfx('whoosh_heavy');
            }
            break;
          }
          case 'bigArrowHit': {
            const involvesLocal = ev.actor === localPlayerId || ev.targetId === localPlayerId;
            if (!isTamLoMode || isTamLoPointVisibleToTeam(world, ev.x, ev.z, localTeam)) {
              const hy = (isTamLoMode ? tamLoGroundHeight(ev.x, ev.z) : 0) + 1.05;
              vfx.triggerIceBurst?.(ev.x, hy, ev.z);
              if (audibleAt(ev.x, ev.z, involvesLocal)) audio.playSfx('hit_crit');
            } else if (involvesLocal) {
              audio.playSfx('hit_crit');
            }
            break;
          }
          case 'thienLoiStart': {
            thienLoiFx.onStart(ev);
            const involvesLocal = ev.actor === localPlayerId;
            if (casterShown(ev.actor) && audibleActor(ev.actor, involvesLocal)) audio.playSfx('whoosh_heavy');
            break;
          }
          case 'thienLoiStrike': {
            thienLoiFx.onStrike(ev);
            // heard once per cast (not once per bolt): by the caster, by whoever is struck, and near a visible bolt
            const involvesLocal = ev.actor === localPlayerId || ev.targetId === localPlayerId;
            const shown = !isTamLoMode || isTamLoPointVisibleToTeam(world, ev.x, ev.z, localTeam);
            if (thienLoiSfxTick !== ev.tick && (involvesLocal || (shown && audibleAt(ev.x, ev.z, false)))) {
              thienLoiSfxTick = ev.tick;
              audio.playSfx('fx_lightning');
              audio.playSfx('slam');
            }
            break;
          }
          case 'skySwordStart': {
            skySwordFx.onStart(ev, world);
            const tPos = resolveTrackedActorPos(world, ev.targetId);
            const involvesLocal = ev.actor === localPlayerId || ev.targetId === localPlayerId;
            if (
              (!isTamLoMode || (tPos && isTamLoPointVisibleToTeam(world, tPos.x, tPos.z, localTeam))) &&
              (involvesLocal || (tPos !== null && audibleAt(tPos.x, tPos.z, false)))
            ) {
              audio.playSfx('whoosh_heavy');
            }
            break;
          }
          case 'skySwordLand': {
            skySwordFx.onLand(ev, world);
            const involvesLocal = ev.actor === localPlayerId || ev.targetId === localPlayerId;
            if (!isTamLoMode || isTamLoPointVisibleToTeam(world, ev.x, ev.z, localTeam)) {
              vfx.triggerSkySwordImpact?.(ev.x, ev.z);
              if (audibleAt(ev.x, ev.z, involvesLocal)) audio.playSfx('slam');
            } else if (involvesLocal) {
              audio.playSfx('slam');
            }
            break;
          }
          case 'reflect': {
            const rPos = resolveTrackedActorPos(world, ev.actor);
            const reflectShown =
              rPos !== null && shouldShowTamLoCasterAtPoint(world, ev.actor, rPos.x, rPos.z, localTeam);
            if (reflectShown && rPos) vfx.triggerReflect(rPos.x, rPos.z);
            if (ev.dmg > 0) {
              applyHitReaction(ev.actor, ev.attackerId, world, HIT_FLASH_SECONDS, 0xfbbf24, HIT_FLASH_INTENSITY, true);
            }
            if (reflectShown && rPos && audibleAt(rPos.x, rPos.z, ev.actor === localPlayerId || ev.attackerId === localPlayerId)) {
              audio.playSfx('hit_crit');
            }
            break;
          }
          case 'potion': {
            if (ev.kind === 'hp' && !ev.auto) {
              const aPos = resolveTrackedActorPos(world, ev.actor);
              if (aPos && shouldShowTamLoCasterAtPoint(world, ev.actor, aPos.x, aPos.z, localTeam)) {
                vfx.triggerHealAura(aPos.x, aPos.z);
                if (audibleAt(aPos.x, aPos.z, ev.actor === localPlayerId)) audio.playSfx('potion');
              }
            }
            break;
          }
          case 'rageStart': {
            const rPos = resolveTrackedActorPos(world, ev.actor);
            if (rPos) {
              vfx.setFighterRage(
                ev.actor,
                rPos.x,
                rPos.z,
                shouldShowTamLoCasterAtPoint(world, ev.actor, rPos.x, rPos.z, localTeam)
              );
            }
            break;
          }
          case 'rageEnd': {
            vfx.setFighterRage(ev.actor, 0, 0, false);
            vfx.setFighterTeamAura(ev.actor, 0, 0, 0, 'human', 0, false);
            break;
          }
          case 'tocKichStart': {
            const tv = findVisual(ev.actor);
            const tf = world.fighters.find((f) => f.id === ev.actor);
            const tPos = resolveTrackedActorPos(world, ev.actor);
            if (tPos) {
              const tfacing = tv ? tv.renderFacing : tf?.facing ?? 0;
              vfx.setFighterTocKich(
                ev.actor,
                tPos.x,
                tPos.z,
                tfacing,
                shouldShowTamLoCasterAtPoint(world, ev.actor, tPos.x, tPos.z, localTeam)
              );
            }
            break;
          }
          case 'tocKichEnd': {
            vfx.setFighterTocKich(ev.actor, 0, 0, 0, false);
            break;
          }
          case 'bossSkill': {
            if (!shouldShowTamLoGroundFx(world, ev.bossId, ev.x, ev.z, localTeam)) break;
            const bossAudible = audibleAt(ev.x, ev.z, false);
            if (ev.skillId === 'longNham') {
              vfx.triggerLongNham(ev.x, ev.z);
              if (bossAudible) {
                audio.playSfx('slam');
                audio.playSfx('fx_fire');
              }
            } else {
              vfx.triggerBangPhien(ev.x, ev.z, 10);
              if (bossAudible) audio.playSfx('fx_lightning');
            }
            break;
          }
          case 'bossKill': {
            vfx.setFighterTeamAura(ev.bossId, 0, 0, ev.teamId, 'hard', 0, false);
            const v = findVisual(ev.bossId);
            const bPos = resolveTrackedActorPos(world, ev.bossId);
            const bossShown = bPos !== null && shouldShowTamLoGroundFx(world, ev.bossId, bPos.x, bPos.z, localTeam);
            if (bossShown && bPos) vfx.triggerDeathDissolve(bPos.x, bPos.z);
            if (v) {
              v.inVictory = false;
              v.controller.play('death', 0);
            }
            if (bossShown && bPos && audibleAt(bPos.x, bPos.z, false)) audio.playSfx('death_voice');
            break;
          }
          case 'bossRespawn': {
            const v = findVisual(ev.bossId);
            const b = world.bosses.find((item) => item.id === ev.bossId);
            if (v && b) {
              v.deadSeconds = 0;
              applyVisualAlpha(v, 1);
              v.renderX = b.x;
              v.renderZ = b.z;
              v.renderFacing = b.facing;
              v.controller.play('idle', 0);
            }
            break;
          }
          case 'death': {
            phongLoiTargetByActor.delete(ev.actor);
            const v = findVisual(ev.actor);
            const f = world.fighters.find((item) => item.id === ev.actor);
            vfx.setFighterRage(ev.actor, 0, 0, false);
            vfx.setFighterTocKich(ev.actor, 0, 0, 0, false);
            vfx.setFighterTeamAura(ev.actor, 0, 0, 0, 'human', 0, false);
            if (v) {
              v.inVictory = false;
              v.inKepWindow = false;
              v.wasInKepWindow = false;
              v.isCut = true;
              vfx.clearActorAttackVfx(v.idx);
              if (casterShown(ev.actor)) vfx.triggerDeathDissolve(f ? f.x : v.renderX, f ? f.z : v.renderZ);
              v.controller.play('death', 0);
            }
            if (world.config.mode !== 'theLucChien' && world.config.mode !== 'tamLo') {
              audio.playSfx('death_voice');
              if (lastKoSfxTick !== ev.tick) {
                lastKoSfxTick = ev.tick;
                audio.playSfx('ko');
              }
            } else if (f && (ev.actor === localPlayerId || (ev.killerId === localPlayerId && casterShown(ev.actor)))) {
              audio.playSfx('death_voice');
            } else if (f && casterShown(ev.actor) && audibleAt(f.x, f.z, false)) {
              audio.playSfx('death_voice');
            }
            break;
          }
          case 'tlcEnd': {
            const winTeam = ev.winnerTeam;
            if (winTeam !== null) {
              audio.playSfx(winTeam === localTeam || isFullSightView(world) ? 'round_win' : 'round_lose');
              for (const f of world.fighters) {
                if (f.teamId === winTeam && f.state !== 'dead' && f.state !== 'respawnHidden') {
                  const winnerVis = findVisual(f.id);
                  if (winnerVis && !winnerVis.inVictory) {
                    winnerVis.inVictory = true;
                    winnerVis.controller.play('victory', 0);
                  }
                }
              }
            }
            break;
          }
          case 'roundEnd': {
            const winTeam =
              ev.winnerTeam !== undefined
                ? ev.winnerTeam
                : ev.winner !== null
                  ? (world.fighters.find((f) => f.id === ev.winner)?.teamId ??
                    (ev.winner === 0 || ev.winner === 1 ? ev.winner : null))
                  : null;
            if (winTeam !== null) {
              audio.playSfx(winTeam === localTeam || isFullSightView(world) ? 'round_win' : 'round_lose');
              for (const f of world.fighters) {
                if (f.teamId === winTeam && f.state !== 'dead') {
                  const winnerVis = findVisual(f.id);
                  if (winnerVis && !winnerVis.inVictory) {
                    winnerVis.inVictory = true;
                    winnerVis.controller.play('victory', 0);
                  }
                }
              }
              if (lastKoSfxTick !== ev.tick) {
                lastKoSfxTick = ev.tick;
                audio.playSfx('ko');
              }
            }
            break;
          }
          case 'matchEnd': {
            const winTeam =
              ev.winnerTeam !== undefined
                ? ev.winnerTeam
                : ev.winner !== null
                  ? (world.fighters.find((f) => f.id === ev.winner)?.teamId ??
                    (ev.winner === 0 || ev.winner === 1 ? ev.winner : null))
                  : null;
            if (winTeam !== null) {
              for (const f of world.fighters) {
                if (f.teamId === winTeam && f.state !== 'dead') {
                  const winnerVis = findVisual(f.id);
                  if (winnerVis && !winnerVis.inVictory) {
                    winnerVis.inVictory = true;
                    winnerVis.controller.play('victory', 0);
                  }
                }
              }
              if (lastKoSfxTick !== ev.tick) {
                lastKoSfxTick = ev.tick;
                audio.playSfx('ko');
              }
            }
            break;
          }
        }
      }

      // Immediately signal kẹp window opening within the same sim tick (latency <= 1 frame)
      for (let i = 0; i < visuals.length; i += 1) {
        const v = visuals[i]!;
        const f = world.fighters.find((item) => item.id === v.id) ?? world.fighters[i];
        if (f) {
          syncKepWindowSignal(v, f, world);
        }
      }
      recordMinionPositions(world);
    },

    update(
      world: World,
      prevPoses: readonly FighterPoseSample[],
      currPoses: readonly FighterPoseSample[],
      alpha: number,
      deltaSeconds: number,
      camera?: THREE.Camera,
      prevBossPoses?: readonly FighterPoseSample[],
      currBossPoses?: readonly FighterPoseSample[]
    ): void {
      ensureSceneAttachment();
      const isTamLoMode = world.config.mode === 'tamLo';
      syncGroundHeightMode(isTamLoMode, world);
      frameSerial += 1;
      const lodOn = animLodActive();
      const isTlcMode = world.config.mode === 'theLucChien';
      const localFighter = world.fighters.find((item) => item.id === localPlayerId);
      const localTeamId = localFighter?.teamId ?? 0;
      const localVisForAudio = findVisual(localPlayerId);
      const localAudioPos = localVisForAudio ? { x: localVisForAudio.renderX, z: localVisForAudio.renderZ } : null;
      const audibleAt = (x: number, z: number, involvesLocal = false): boolean =>
        isTamLoSoundAudible(world, localPlayerId, x, z, {
          involvesLocal,
          localVisualPos: localAudioPos,
          cameraTarget: getCameraTarget(),
        });

      const dt = Math.max(0, deltaSeconds);
      const turnAlpha = 1 - Math.exp(-FACING_DAMPING * dt);
      const cullOffscreen = (isTamLoMode || isTlcMode) && camera !== undefined;
      if (cullOffscreen) {
        camera.updateMatrixWorld();
        _viewFrustum.setFromProjectionMatrix(_viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      }

      for (let i = 0; i < visuals.length; i += 1) {
        const v = visuals[i]!;
        const f = world.fighters[i];
        const prev = prevPoses[i];
        const curr = currPoses[i];
        const camDist = camera
          ? Math.hypot(
              camera.position.x - v.renderX,
              camera.position.y - 1,
              camera.position.z - v.renderZ
            )
          : 0;
        if (camera && v.model.setBodyLod) {
          v.bodyLod = pickLodLevel(camDist, v.bodyLod, getBodyLodThresholds(), v.model.bodyLodLevels ?? 1);
          v.model.setBodyLod(v.bodyLod);
        }
        if (!f || !prev || !curr) continue;

        if (v.hurtVoiceCd > 0) {
          v.hurtVoiceCd = Math.max(0, v.hurtVoiceCd - dt);
        }

        const baseX = prev.x + (curr.x - prev.x) * alpha;
        const baseZ = prev.z + (curr.z - prev.z) * alpha;

        if (v.smoothErrTimer > 0) {
          v.smoothErrTimer = Math.max(0, v.smoothErrTimer - dt);
        }
        const smoothFrac =
          v.smoothErrTimer > 0 && v.smoothErrDuration > 0 ? v.smoothErrTimer / v.smoothErrDuration : 0;
        const smoothedX = baseX + v.smoothErrX * smoothFrac;
        const smoothedZ = baseZ + v.smoothErrZ * smoothFrac;

        let kbOffsetX = 0;
        let kbOffsetZ = 0;
        if (v.knockbackTimer > 0) {
          v.knockbackTimer = Math.max(0, v.knockbackTimer - dt);
          const frac = 1 - v.knockbackTimer / HIT_KNOCKBACK_SECONDS;
          const impulse = Math.sin(frac * Math.PI) * HIT_KNOCKBACK_DIST;
          kbOffsetX = v.knockbackDirX * impulse;
          kbOffsetZ = v.knockbackDirZ * impulse;
        }

        const stepDist = Math.hypot(smoothedX - v.renderX, smoothedZ - v.renderZ);
        v.renderSpeed = stepDist <= 1.5 && dt > 1e-4 ? stepDist / dt : 0;
        v.renderX = smoothedX;
        v.renderZ = smoothedZ;
        const targetGroundY = isTamLoMode ? tamLoGroundHeight(smoothedX + kbOffsetX, smoothedZ + kbOffsetZ) : 0;
        if (stepDist > 1.5) {
          v.renderY = targetGroundY;
        } else {
          const yBlend = 1 - Math.exp(-dt * 28);
          v.renderY += (targetGroundY - v.renderY) * yBlend;
        }

        // Smooth facing: face target when casting, else follow sim movement facing
        let desiredFacing = curr.facing;
        if (f.cast !== null) {
          const target = findAnyCombatTarget(world, f.cast!.targetId);
          if (target) {
            const dx = target.x - f.x;
            const dz = target.z - f.z;
            if (Math.hypot(dx, dz) > 1e-5) {
              desiredFacing = Math.atan2(dx, dz);
            }
          }
        }
        v.renderFacing += shortestAngleDiff(v.renderFacing, desiredFacing) * turnAlpha;

        v.model.group.position.set(smoothedX + kbOffsetX, v.renderY, smoothedZ + kbOffsetZ);
        v.model.group.rotation.y = v.renderFacing;
        // 93a Quyền Sư F4 Cuồng Khí: smoothly grow to 1.5x over ~0.25s and shrink back when F4 ends (95: not when its virtual HP breaks) or on death.
        const wantGiant =
          f.characterId === 'quyenSu' &&
          f.cuongKhiTicks > 0 &&
          f.state !== 'dead' &&
          f.state !== 'respawnHidden' &&
          f.hp > 0;
        const targetMult = wantGiant ? CUONG_KHI_MODEL_SCALE : 1;
        if (Math.abs(v.cuongKhiScaleMult - targetMult) > 1e-4) {
          const maxDelta = ((CUONG_KHI_MODEL_SCALE - 1) * dt) / CUONG_KHI_SCALE_TRANSITION_SEC;
          if (v.cuongKhiScaleMult < targetMult) v.cuongKhiScaleMult = Math.min(targetMult, v.cuongKhiScaleMult + maxDelta);
          else v.cuongKhiScaleMult = Math.max(targetMult, v.cuongKhiScaleMult - maxDelta);
          v.model.group.scale.setScalar(v.baseBodyScale * v.cuongKhiScaleMult);
        }

        // Defeated fighters fade out 3s after death (render-only); during TLC respawnHidden,
        // allies see translucent (~0.35) ghost at rally X while opponents see nothing.
        // 16ah Tam Lộ / 90b stealth (all modes): hide fogged or stealthed enemies completely; make visible allies in a bush or stealth translucent.
        const isRespawnHidden = f.state === 'respawnHidden';
        const isAllyToLocal = f.teamId === localTeamId;
        const isSelfOrAllyStealthed = (isAllyToLocal || isFullSightView(world)) && f.tangHinhTicks > 0 && world.phase !== 'matchEnd';
        // 16ak: a dead enemy has no vision mask (the sim clears it), so test its corpse position instead of the mask.
        const fogHidden = !isAllyToLocal && !isTamLoFighterBodyVisibleToTeam(world, f, localTeamId);
        {
          // 95: an enemy in Tàng Hình that we would otherwise see is a barely visible ghost: no ring, shadow, name or effect.
          const enemyGhost =
            fogHidden && isStealthedFrom(world, f, localTeamId) && isActorVisibleWithoutStealth(world, f, localTeamId);
          stealthGhost.set(v.model.group, enemyGhost);
          let a: number;
          if (enemyGhost) {
            v.deadSeconds = 0;
            a = STEALTH_GHOST_ALPHA;
          } else if (fogHidden) {
            v.deadSeconds = f.state === 'dead' ? v.deadSeconds + dt : 0;
            a = 0;
          } else if (isRespawnHidden) {
            v.deadSeconds = 0;
            a = isAllyToLocal ? 0.35 : 0;
          } else {
            v.deadSeconds = f.state === 'dead' ? v.deadSeconds + dt : 0;
            // 16ak root cause of 'other fighters vanish on death': the 3.4s fade (built for Lôi đài / TLC) hid every corpse long before
            // the 5-15s Tam Lộ respawn, and dead enemies were also culled by the fog mask. Tam Lộ corpses now lie there until respawn.
            a =
              isTamLoMode && f.state === 'dead'
                ? v.deadSeconds > TAM_LO_CORPSE_DIM_AFTER_SEC
                  ? TAM_LO_CORPSE_DIM_ALPHA
                  : 1
                : deadFadeAlpha(v.deadSeconds);
            if (
              isAllyToLocal &&
              f.hp > 0 &&
              f.state !== 'dead' &&
              (isSelfOrAllyStealthed || (isTamLoMode && getTamLoBushIndex(f.x, f.z) >= 0))
            ) {
              a = Math.min(a, TAM_LO_ALLY_IN_BUSH_ALPHA); // 16an/90b: body + weapon 0.45 so allies see they are hidden
            }
          }
          if (a !== v.deadAlpha) {
            applyVisualAlpha(v, a);
          }
          const wantShadow =
            !isRespawnHidden &&
            !fogHidden &&
            a > 0.5 &&
            (!isTlcMode || f.id === localPlayerId || camDist <= 16) &&
            (!cullOffscreen || _viewFrustum.intersectsSphere(_shadowSphere.set(v.model.group.position, 6)));
          if (wantShadow !== v.shadowEnabled) {
            v.shadowEnabled = wantShadow;
            v.model.group.traverse((obj) => {
              if ((obj as THREE.Mesh).isMesh) {
                (obj as THREE.Mesh).castShadow = wantShadow;
              }
            });
          }
        }

        // Temporary hit / release flash decay, or subtle hover highlight on aimed opponent
        let flash01 = 0;
        const isHovered = hoveredTargetId === f.id && f.state !== 'dead' && !isRespawnHidden && !fogHidden;
        if (v.flashTimer > 0) {
          v.flashTimer = Math.max(0, v.flashTimer - dt);
          flash01 = v.flashDuration > 0 ? v.flashTimer / v.flashDuration : 0;
          applyFlashToMaterials(v.materials, flash01, v.flashColorHex, v.flashIntensity);
        } else if (isHovered) {
          applyHoverGlowToMaterials(v.materials, HOVER_GLOW_COLOR, HOVER_GLOW_INTENSITY);
        } else {
          applyFlashToMaterials(v.materials, 0);
        }

        // Weapon head emissive flash + rising-edge ring during kẹp window [commit - kepWindowTicks, commit - 1]
        syncKepWindowSignal(v, f, world);
        const castSkill = f.cast !== null ? getSkillFor(f, f.cast.skillId, f.cast.targetId, Boolean(f.cast.tocKich), world.config.mode) : undefined;
        const windowStart =
          castSkill !== undefined
            ? Math.max(0, castSkill.commitTick - kepWindowOf(castSkill, world.config))
            : 0;

        if (v.inKepWindow && castSkill && f.cast) {
          const winLen = Math.max(1, castSkill.commitTick - windowStart);
          const winProgress = Math.max(
            0,
            Math.min(1, (f.cast.tick + alpha - windowStart) / winLen)
          );
          const boost =
            KEP_WINDOW_BASE_INTENSITY + KEP_WINDOW_PEAK_BOOST * Math.sin(winProgress * Math.PI);
          applyFlashToSingleMaterial(v.weaponHeadSnap, 1, KEP_WINDOW_COLOR, boost);
        } else if (flash01 > 0.001) {
          applyFlashToSingleMaterial(v.weaponHeadSnap, flash01, v.flashColorHex, v.flashIntensity);
        } else if (isHovered) {
          applyHoverGlowToSingleMaterial(v.weaponHeadSnap, HOVER_GLOW_COLOR, HOVER_GLOW_INTENSITY);
        } else {
          applyFlashToSingleMaterial(v.weaponHeadSnap, 0, HIT_FLASH_COLOR, 0);
        }

        // Animation state synchronization
        // Out of the picture (8 m around covers shadows, leaps and dashes) or invisible in the fog: no pose, no drawing.
        const onScreen = !cullOffscreen || _viewFrustum.intersectsSphere(_viewSphere.set(v.model.group.position, 8));
        const reappeared = v.controller.setPosed(onScreen && v.deadAlpha > 0);
        v.model.group.visible = v.deadAlpha > 0 && (onScreen || v.model.drawnOnce?.() === false);
        let activeSkillTick = -1;
        if (f.cast === null) visualClock.update(f.id, null, 0, 0, true);
        // Thấp / TLC distant LOD: remote fighters drop the back-weapon fan (4 draw calls each).
        v.model.backWeapons.backGroup.visible =
          f.id === localPlayerId || (!lodOn && (!isTlcMode || camDist <= 16));
        const tlcFarSkip =
          isTlcMode &&
          f.id !== localPlayerId &&
          f.state !== 'dead' &&
          (v.deadAlpha <= 0 ||
            isRespawnHidden ||
            (camDist > 40
              ? (frameSerial + i) % 6 !== 0
              : camDist > 26
                ? ((frameSerial + i) & 3) !== 0
                : camDist > 14
                  ? ((frameSerial + i) & 1) === 1
                  : false));
        const lodSkip =
          !reappeared &&
          (tlcFarSkip || (lodOn && f.id !== localPlayerId && f.state !== 'dead' && ((frameSerial + i) & 1) === 1));
        const animDt = dt + (lodPendingDt[i] ?? 0);
        const _pa = pNow();
        if (lodSkip) {
          lodPendingDt[i] = animDt;
        } else if (f.state === 'dead') {
          lodPendingDt[i] = 0;
          if (v.controller.currentAnim !== 'death') {
            v.controller.play('death', 0);
          }
          v.controller.update(animDt);
        } else if (v.inVictory) {
          if (v.controller.currentAnim !== 'victory') {
            v.controller.play('victory', 0);
          }
          v.controller.update(animDt);
        } else if (f.cast !== null) {
          v.loco.runLinger = 0;
          const skillAnim = skillToAnim(f, f.cast.skillId, f.cast.variant);
          const skillTick = visualClock.update(
            f.id,
            f.cast.skillId,
            f.cast.tick + alpha,
            dt * SIM_TICK_RATE,
            f.id !== localPlayerId
          );
          activeSkillTick = skillTick;
          // 16v/33a: Phong Lôi (clip 150t, cast 72t) & Liên Tiễn (clip 120t, cast 94t) play at native speed so release/hit frames stay put.
          // 91b: Xuyên Vân Tiễn reuses Cung Thủ's lienTien draw/release pose mapped across charge (0..21 -> 0..30) and follow-through (21..33 -> 30..45).
          const castDur = skillAnim === 'phongLoi' || skillAnim === 'lienTien'
            ? v.controller.getTickLength(skillAnim)
            : Math.max(1, castSkill?.duration ?? v.controller.getTickLength(skillAnim));
          const clipLen = v.controller.getTickLength(skillAnim);
          const animTick =
            f.cast.skillId === 'xuyenVanTien'
              ? skillTick <= XUYEN_VAN_TIEN_CHARGE_TICKS
                ? (skillTick / Math.max(1, XUYEN_VAN_TIEN_CHARGE_TICKS)) * 30
                : 30 + ((skillTick - XUYEN_VAN_TIEN_CHARGE_TICKS) / Math.max(1, XUYEN_VAN_TIEN_DURATION - XUYEN_VAN_TIEN_CHARGE_TICKS)) * 15
              : f.cast.skillId === 'thienLoi'
                ? skillTick <= THIEN_LOI_CHARGE_TICKS
                  ? Math.min(1, skillTick / (THIEN_LOI_CHARGE_TICKS * 0.35)) * clipLen * 0.42 + Math.sin(skillTick * 0.55) * clipLen * 0.008
                  : clipLen * (0.42 + 0.5 * Math.min(1, (skillTick - THIEN_LOI_CHARGE_TICKS) / THIEN_LOI_RECOVERY_TICKS))
              : f.cast.skillId === 'thienKiem'
                ? skillTick <= THIEN_KIEM_CHARGE_TICKS
                  ? (skillTick / Math.max(1, THIEN_KIEM_CHARGE_TICKS)) * 24
                  : 24 + ((skillTick - THIEN_KIEM_CHARGE_TICKS) / Math.max(1, THIEN_KIEM_DURATION - THIEN_KIEM_CHARGE_TICKS)) * 18
                : castDur !== clipLen
                  ? (skillTick * clipLen) / castDur
                  : skillTick;
          if (v.controller.currentAnim !== skillAnim) {
            const target = findAnyCombatTarget(world, f.cast!.targetId);
            if (target) {
              v.controller.setSkillTarget(Math.hypot(target.x - f.x, target.z - f.z));
            }
            v.isCut = false;
            v.controller.play(skillAnim, animTick);
          } else {
            v.controller.setTick(animTick);
          }
        } else if (
          pickLocomotionClip(v.loco, f.state === 'move' || f.state === 'chase', v.renderSpeed, v.controller.currentAnim, animDt) === 'run'
        ) {
          // 21b: also through short idle gaps (hopping bots) so the run clip keeps its phase instead of restarting.
          // 16f: Kinh Công swaps the run clip for the sprint clip (same 'run' state, so arms/weapon handling is unchanged).
          v.controller.setKinhCongRun(f.kinhCongTicks > 0);
          if (v.controller.currentAnim !== 'run') {
            v.controller.play('run');
          }
          v.controller.update(animDt);
          if (f.kinhCongTicks > 0 && !tlcFarSkip && !fogHidden) {
            vfx.emitKinhCongDust(f.id, v.renderX, v.renderZ, v.renderFacing, animDt);
          }
        } else {
          if (
            v.controller.currentAnim === 'hit' &&
            v.controller.currentTick < ANIM_TICK_LENGTHS.hit - 0.1
          ) {
            v.controller.update(animDt);
          } else {
            if (v.controller.currentAnim !== 'idle') {
              v.controller.play('idle');
            }
            v.controller.update(animDt);
          }
        }
        pAdd('presenter.anim(controller)', _pa);
        if (!lodSkip) lodPendingDt[i] = 0;

        // Visual-only skill choreography offset (Kiếm khách lunge, Cung thủ backflip + glide, Đao khách F2 leap).
        {
          const isThienKiem = f.cast?.skillId === 'thienKiem';
          const off = v.controller.getVisualOffset();
          let tgtZ = f.state === 'dead' || isThienKiem ? 0 : off.z;
          const exactOff =
            (f.cast?.skillId === 'kiemPhap' || isThienKiem || v.controller.currentAnim === 'thienMaQuangHuyet') &&
            f.cast !== null &&
            f.state !== 'dead';
          if (!exactOff && tgtZ > 0 && f.cast !== null) {
            const tf = findAnyCombatTarget(world, f.cast!.targetId);
            if (tf) tgtZ = Math.min(tgtZ, Math.max(0, Math.hypot(tf.x - f.x, tf.z - f.z) - VISUAL_LUNGE_MIN_GAP));
          }
          const maxStep = 10 * Math.max(dt, 1 / 60);
          if (exactOff || v.visDashActive) {
            // Pure function of cast tick, so follow it exactly and snap to 0 immediately on cancel/interrupt.
            v.visOffsetZ = tgtZ;
            v.visOffsetY = exactOff && !isThienKiem ? off.y : 0;
            v.visDashActive = exactOff;
          } else {
            v.visOffsetZ += Math.max(-maxStep, Math.min(maxStep, tgtZ - v.visOffsetZ));
            v.visOffsetY = 0;
          }
          if (Math.abs(v.visOffsetY) > 1e-4) {
            v.model.group.position.y += v.visOffsetY;
          }
          if (Math.abs(v.visOffsetZ) > 1e-4) {
            v.model.group.position.x += Math.sin(v.renderFacing) * v.visOffsetZ;
            v.model.group.position.z += Math.cos(v.renderFacing) * v.visOffsetZ;
          }
          if (Math.abs(v.visOffsetY) > 1e-4 || Math.abs(v.visOffsetZ) > 1e-4) {
            v.model.group.updateMatrixWorld(true);
          }
        }

        // Cung thủ F1: each arrow leaves the hands at its release tick of the choreography.
        // 84: Only spawn arrows from fog when the target is visible to the local team (never leak arrows in dark jungle).
        if (f.cast !== null && f.cast.skillId === 'lienTien' && activeSkillTick >= 0 && !v.isCut && f.state !== 'dead') {
          while (v.arrowsFired < LIEN_TIEN_RELEASE_TICKS.length && activeSkillTick >= LIEN_TIEN_RELEASE_TICKS[v.arrowsFired]!) {
            let showArrow = !fogHidden;
            if (!showArrow) {
              const tPos = resolveLiveActorPos(world, f.cast.targetId);
              if (tPos && shouldShowTamLoTargetAtPoint(world, f.cast.targetId, tPos.x, tPos.z, localTeamId)) {
                showArrow = true;
              }
            }
            if (showArrow) {
              if (fogHidden) {
                _fxFrom.set(v.renderX, v.renderY + 1.25, v.renderZ);
              } else {
                const bm = v.model.rig.boneMap;
                bm.hand_L.getWorldPosition(_fxFrom);
                bm.hand_R.getWorldPosition(_fxChest);
                _fxFrom.lerp(_fxChest, 0.5);
              }
              skillFx.spawnArrow(_fxFrom, f.cast.targetId, 0, 0.1, fireProc[v.idx] === true ? 2.0 : 1.35);
              if (!fogHidden && audibleAt(v.renderX, v.renderZ, f.id === localPlayerId)) audio.playSfx('whoosh_light');
            }
            v.arrowsFired += 1;
          }
        }

        // ===================================================================
        // Per-frame animation-driven VFX & Audio
        // ===================================================================
        const skipFarFx = isTlcMode && f.id !== localPlayerId && camDist > 22;
        const isActuallyAttacking =
          f.cast !== null && f.state !== 'dead' && !isRespawnHidden && !fogHidden && !v.isCut && !skipFarFx;
        // 16ap: an enemy that slips into the fog mid-attack drops its blade trail / dash ribbon at once (they fade out in a blink).
        if (fogHidden && !(fogHiddenPrev[v.idx] ?? false)) vfx.clearActorAttackVfx(v.idx);
        fogHiddenPrev[v.idx] = fogHidden;
        if (isActuallyAttacking && activeSkillTick >= 0) {
          v.model.group.updateMatrixWorld(true);
          const weaponBone = v.model.rig.boneMap.weapon;
          const hipsBone = v.model.rig.boneMap.hips;
          const chestBone = v.model.rig.boneMap.chest;

          // 1. Blade trail (activated strictly when spear tip world speed > 8 m/s)
          v.model.weaponTip.getWorldPosition(_tipWorld);
          const fx = v.model.weaponFx ?? SPEAR_WEAPON_FX;
          _bladeBaseLocal.set(0, fx.bladeBaseLocalY, 0);
          _bladeBaseWorld.copy(_bladeBaseLocal).applyMatrix4(weaponBone.matrixWorld);

          if (fx.trail && v.hasPrevTip && dt > 1e-5) {
            const tipSpeed = v.prevTipPos.distanceTo(_tipWorld) / dt;
            if (tipSpeed > BLADE_TRAIL_SPEED_THRESHOLD) {
              vfx.pushBladeTrailSample(v.idx, _bladeBaseWorld, _tipWorld);
            }
          }
          if (
            v.idx < ghostCd.length &&
            ((f.characterId === 'ninja' && f.cast!.skillId === 'nhatKich') ||
              (f.characterId === 'quyenSu' && (f.cast!.skillId === 'quyenLien' || f.cast!.skillId === 'chuong')))
          ) {
            ghostCd[v.idx] = ghostCd[v.idx]! - dt;
            if (ghostCd[v.idx]! <= 0) {
              ghostCd[v.idx] = 0.05;
              vfx.spawnAfterimage(v.idx, v.model, 0.3);
            }
          }
          if (
            f.cast!.skillId === 'kiemPhap' &&
            v.idx < ghostCd.length &&
            getSecondaryFxEnabled() &&
            isKiemPhapDashing(activeSkillTick)
          ) {
            ghostCd[v.idx] = ghostCd[v.idx]! - dt;
            if (ghostCd[v.idx]! <= 0) {
              ghostCd[v.idx] = 0.04;
              vfx.spawnAfterimage(v.idx, v.model, 0.25);
            }
          }
          if (f.cast!.skillId === 'kiemPhap' && v.idx < swordProc.length) {
            const si = v.idx;
            if (v.hasPrevTip && dt > 1e-5) {
              _swordRaw.subVectors(_tipWorld, v.prevTipPos).multiplyScalar(1 / dt);
              swordVel[si]!.lerp(_swordRaw, 0.45);
            }
            swordMid[si]!.lerpVectors(_bladeBaseWorld, _tipWorld, 0.55);
            // Glow ramps up over the wind-up (hit 1 at tick 30), holds through hit 3 (tick 51) and fades out.
            const rise = Math.min(1, activeSkillTick / 26);
            const fall = Math.min(1, Math.max(0, (activeSkillTick - 54) / 16));
            const level = rise * rise * (3 - 2 * rise) * (1 - fall * fall * (3 - 2 * fall));
            vfx.setSwordGlow(si, level, _bladeBaseWorld, _tipWorld, swordProc[si] === true);
          }
          v.prevTipPos.copy(_tipWorld);
          v.hasPrevTip = true;

          // 2. Phong Lôi dashes (afterimages, dash streak, torso ribbon, dash stops & jump landing dust)
          if (f.cast!.skillId === 'phongLoi') {
            const prevSkillTick = v.lastSkillTick;
            hipsBone.getWorldPosition(_hipsWorld);

            while (
              v.heavyWhooshIdx < PHONG_LOI_HEAVY_WHOOSH_TICKS.length &&
              activeSkillTick >= PHONG_LOI_HEAVY_WHOOSH_TICKS[v.heavyWhooshIdx]!
            ) {
              if (audibleAt(v.renderX, v.renderZ, f.id === localPlayerId)) audio.playSfx('whoosh_heavy');
              v.heavyWhooshIdx += 1;
            }

            if (!v.whirlwindTriggered && activeSkillTick >= PHONG_LOI_PLANT_TICK && activeSkillTick <= PHONG_LOI_PLANT_TICK + 6) {
              v.whirlwindTriggered = true;
              vfx.triggerWhirlwind(_hipsWorld.x, _hipsWorld.z, hipsBone);
              if (audibleAt(_hipsWorld.x, _hipsWorld.z, f.id === localPlayerId)) audio.playSfx('fx_whirlwind');
            }
            if (!v.landSlamTriggered && activeSkillTick >= PHONG_LOI_PLANT_TICK) {
              v.landSlamTriggered = true;
              if (audibleAt(_hipsWorld.x, _hipsWorld.z, f.id === localPlayerId)) audio.playSfx('land');
            }

            const dashWin = findDashWindow(activeSkillTick);
            if (dashWin) {
              if (v.activeDashSeg !== dashWin.id) {
                v.activeDashSeg = dashWin.id;
                v.dashDistSinceGhost = 0;
                v.dashGhostCount = 0;
                // Trigger dash sound for dashes 1..5
                if (dashWin.id >= 1 && audibleAt(v.renderX, v.renderZ, f.id === localPlayerId)) {
                  audio.playSfx('dash');
                }
              }

              if (v.hasPrevHips && dt > 1e-5) {
                const hipsDisp = v.prevHipsPos.distanceTo(_hipsWorld);
                const hipsSpeed = hipsDisp / dt;

                if (hipsSpeed > DASH_AFTERIMAGE_SPEED_THRESHOLD) {
                  chestBone.getWorldPosition(_chestWorld);
                  vfx.pushDashRibbonSample(v.idx, _chestWorld, 0.28);

                  if (v.dashStreakSpawnedSeg !== dashWin.id && hipsSpeed > 20) {
                    v.dashStreakSpawnedSeg = dashWin.id;
                    _dashDir.subVectors(_hipsWorld, v.prevHipsPos).normalize();
                    vfx.spawnDashStreak(
                      _chestWorld.x - _dashDir.x * 0.85,
                      _chestWorld.y,
                      _chestWorld.z - _dashDir.z * 0.85,
                      _dashDir.x,
                      _dashDir.y * 0.3,
                      _dashDir.z,
                      2.9
                    );
                  }

                  // Sub-sample along very fast 60Hz ticks (e.g. 133 m/s -> ~2.2m/tick) so 4-6 afterimages always span the dash
                  const tickSpan = activeSkillTick - prevSkillTick;
                  if (
                    hipsDisp > 0.95 &&
                    tickSpan > 0.05 &&
                    tickSpan <= 2.5 &&
                    v.dashGhostCount < DASH_AFTERIMAGE_MAX_PER_DASH
                  ) {
                    const steps = Math.min(3, Math.floor(hipsDisp / DASH_AFTERIMAGE_STEP_METERS));
                    for (let s = 1; s <= steps; s += 1) {
                      if (v.dashGhostCount >= DASH_AFTERIMAGE_MAX_PER_DASH) break;
                      const subT = prevSkillTick + (tickSpan * s) / (steps + 1);
                      v.controller.setTick(subT);
                      v.model.group.updateMatrixWorld(true);
                      v.model.rig.boneMap.chest.getWorldPosition(_chestWorld);
                      vfx.pushDashRibbonSample(v.idx, _chestWorld, 0.28);
                      vfx.spawnAfterimage(v.idx, v.model);
                      v.dashGhostCount += 1;
                    }
                    // Restore exact current frame tick monotonically
                    v.controller.setTick(activeSkillTick);
                    v.model.group.updateMatrixWorld(true);
                    hipsBone.getWorldPosition(_hipsWorld);
                    v.dashDistSinceGhost = 0;
                  } else {
                    v.dashDistSinceGhost += hipsDisp;
                    if (
                      v.dashDistSinceGhost >= DASH_AFTERIMAGE_STEP_METERS &&
                      v.dashGhostCount < DASH_AFTERIMAGE_MAX_PER_DASH
                    ) {
                      v.dashDistSinceGhost = 0;
                      v.dashGhostCount += 1;
                      vfx.spawnAfterimage(v.idx, v.model);
                    }
                  }
                }
              }
            } else {
              // Dash stop snow dust at A(31.2), B(37.2), C(43.1), E(49.1), F(55.2)
              for (const w of PHONG_LOI_DASH_WINDOWS) {
                if (
                  prevSkillTick < w.endTick &&
                  activeSkillTick >= w.endTick &&
                  v.dashStopDustSeg < w.id
                ) {
                  v.dashStopDustSeg = w.id;
                  vfx.triggerLandingDust(_hipsWorld.x, _hipsWorld.z, 7);
                }
              }
              if (!v.slamWhooshTriggered && prevSkillTick < 61.5 && activeSkillTick >= 61.5) {
                v.slamWhooshTriggered = true;
              }
              if (!v.jumpLandDustTriggered && activeSkillTick >= 100.0) {
                v.jumpLandDustTriggered = true;
                vfx.triggerLandingDust(_hipsWorld.x, _hipsWorld.z, 10);
                if (audibleAt(_hipsWorld.x, _hipsWorld.z, f.id === localPlayerId)) audio.playSfx('land');
              }
            }

            v.prevHipsPos.copy(_hipsWorld);
            v.hasPrevHips = true;
            v.lastSkillTick = activeSkillTick;
          }
        } else {
          v.hasPrevTip = false;
          v.hasPrevHips = false;
        }

        // 3. Running footsteps (bone-synced snow footprints + small dust + soft snow crunch)
        if (v.footLCd > 0) v.footLCd = Math.max(0, v.footLCd - dt);
        if (v.footRCd > 0) v.footRCd = Math.max(0, v.footRCd - dt);

        if (v.controller.currentAnim === 'run' && f.state !== 'dead' && !isRespawnHidden && !skipFarFx && !fogHidden) {
          v.model.rig.boneMap.foot_L.getWorldPosition(_footPos);
          if (v.hasPrevFootL) {
            const dyL = _footPos.y - v.prevFootLY;
            if (
              v.prevFootLDy < -0.001 &&
              dyL >= -0.001 &&
              _footPos.y - v.renderY < FOOT_CONTACT_MAX_Y &&
              v.footLCd <= 0
            ) {
              vfx.triggerFootstep(_footPos.x, _footPos.z, v.renderFacing);
              if (audibleAt(_footPos.x, _footPos.z, f.id === localPlayerId)) audio.playSfx('footstep');
              v.footLCd = FOOT_STEP_COOLDOWN_SEC;
            }
            v.prevFootLDy = dyL;
          }
          v.prevFootLY = _footPos.y;
          v.hasPrevFootL = true;

          v.model.rig.boneMap.foot_R.getWorldPosition(_footPos);
          if (v.hasPrevFootR) {
            const dyR = _footPos.y - v.prevFootRY;
            if (
              v.prevFootRDy < -0.001 &&
              dyR >= -0.001 &&
              _footPos.y - v.renderY < FOOT_CONTACT_MAX_Y &&
              v.footRCd <= 0
            ) {
              vfx.triggerFootstep(_footPos.x, _footPos.z, v.renderFacing);
              if (audibleAt(_footPos.x, _footPos.z, f.id === localPlayerId)) audio.playSfx('footstep');
              v.footRCd = FOOT_STEP_COOLDOWN_SEC;
            }
            v.prevFootRDy = dyR;
          }
          v.prevFootRY = _footPos.y;
          v.hasPrevFootR = true;
        } else {
          v.hasPrevFootL = false;
          v.hasPrevFootR = false;
        }
      }

      for (const f of world.fighters) {
        if (f.cast !== null && f.cast.skillId === 'phongLoi') {
          const liveTarget = resolveLiveActorPos(world, f.cast.targetId);
          if (liveTarget) {
            lastKnownActorPos.set(f.cast.targetId, liveTarget);
            phongLoiTargetByActor.set(f.id, { targetId: f.cast.targetId, pos: liveTarget });
            if (
              f.cast.committed &&
              shouldShowTamLoTargetAtPoint(world, f.cast.targetId, liveTarget.x, liveTarget.z, localTeamId)
            ) {
              vfx.trackPhongLoiFx?.(f.id, liveTarget.x, liveTarget.z);
            }
          }
        }
        const v = findVisual(f.id);
        if (v) {
          const isRespawnHidden = f.state === 'respawnHidden';
          const fogHidden = f.teamId !== localTeamId && !isTamLoFighterBodyVisibleToTeam(world, f, localTeamId);
          const aliveVis = f.state !== 'dead' && !isRespawnHidden && !fogHidden;
          const isSelfOrAllyStealthed = (f.teamId === localTeamId || isFullSightView(world)) && f.tangHinhTicks > 0 && world.phase !== 'matchEnd';
          const bushVfxAlpha = isTamLoMode || isSelfOrAllyStealthed ? v.deadAlpha : 1;
          if (f.characterId === 'bachPhong') {
            const bpSkill = f.cast !== null && aliveVis ? getSkillFor(f, f.cast.skillId) : undefined;
            const bpOn = bpSkill !== undefined && (f.cast!.skillId === 'bachPhongF1' || f.cast!.skillId === 'bachPhongF2');
            skillFx.setBachPhongCast(
              f.id,
              bpOn,
              bpOn ? (f.cast!.tick + alpha) / Math.max(1, bpSkill!.commitTick) : 0,
              bpOn ? f.cast!.targetId : -1,
              bpOn && f.cast!.skillId === 'bachPhongF2',
              v.renderX,
              v.renderZ,
              bushVfxAlpha
            );
          }
          skillFx.setStatus(
            f.id,
            v.renderX,
            v.renderZ,
            f.rootTicks > 0 && aliveVis,
            f.poisonTicks > 0 && aliveVis,
            f.suyNhuocTicks > 0 && aliveVis,
            f.hoiXuanTicks > 0 && aliveVis,
            // Aura area only for the local player's own Đại phu.
            f.characterId === 'daiPhu' && f.id === localPlayerId && aliveVis && f.hp > 0,
            bushVfxAlpha,
            hoiXuanRadiusOf(world.config.mode),
            f.cuongKhiAmount > 0 && f.cuongKhiTicks > 0 && aliveVis && f.hp > 0,
            v.cuongKhiScaleMult
          );
          longQuyenFx.setFighter(
            f.id,
            f.characterId === 'thietThuong' && f.longQuyenTicks > 0 && aliveVis && f.hp > 0,
            v.renderX,
            v.renderY,
            v.renderZ,
            bushVfxAlpha
          );
          vfx.setFighterRage(f.id, v.renderX, v.renderZ, f.rageTicks > 0 && aliveVis && f.hp > 0, bushVfxAlpha);
          vfx.setFighterTocKich(
            f.id,
            v.renderX,
            v.renderZ,
            v.renderFacing,
            f.characterId === 'ninja' && (f.tocKichActive || f.rageTicks > 0) && aliveVis && f.hp > 0,
            bushVfxAlpha
          );
          if (isTlcMode || isTamLoMode) {
            const hiddenToViewer = (isRespawnHidden && f.teamId !== localTeamId) || fogHidden;
            const auraVisible = !hiddenToViewer && f.state !== 'dead' && (f.hp > 0 || isRespawnHidden);
            const auraOpacity = isRespawnHidden || isTamLoMode || isSelfOrAllyStealthed ? v.deadAlpha : 1;
            vfx.setFighterTeamAura(
              f.id,
              v.model.group.position.x,
              v.model.group.position.z,
              f.teamId,
              f.tier,
              auraOpacity,
              auraVisible,
              v.cuongKhiScaleMult
            );
          } else {
            vfx.setFighterTeamAura(f.id, 0, 0, f.teamId, f.tier, 0, false);
          }
        }
      }
      // Sync TLC Bosses
      for (let i = 0; i < bossVisuals.length; i += 1) {
        const v = bossVisuals[i]!;
        const b = world.bosses[i];
        if (!b) continue;
        const pPrev = prevBossPoses?.[i];
        const pCurr = currBossPoses?.[i];
        const bx = pPrev && pCurr ? pPrev.x + (pCurr.x - pPrev.x) * alpha : b.x;
        const bz = pPrev && pCurr ? pPrev.z + (pCurr.z - pPrev.z) * alpha : b.z;
        const bf = pCurr ? pCurr.facing : b.facing;

        v.renderX = bx;
        v.renderY = isTamLoMode ? tamLoGroundHeight(bx, bz) : 0;
        v.renderZ = bz;
        v.renderFacing += shortestAngleDiff(v.renderFacing, bf) * turnAlpha;
        v.model.group.position.set(bx, v.renderY, bz);
        v.model.group.rotation.y = v.renderFacing;

        const isDead = b.state === 'dead' || !isBossActive(b);
        v.deadSeconds = isDead ? v.deadSeconds + dt : 0;
        const deadFade = deadFadeAlpha(v.deadSeconds);
        if (deadFade !== v.deadAlpha) {
          applyVisualAlpha(v, deadFade);
        }

        const bossOnScreen = !cullOffscreen || _viewFrustum.intersectsSphere(_viewSphere.set(v.model.group.position, 9));
        v.controller.setPosed(bossOnScreen && v.deadAlpha > 0);
        v.model.group.visible = v.deadAlpha > 0 && (bossOnScreen || v.model.drawnOnce?.() === false);
        if (camera && v.model.setBodyLod) {
          // Bosses are twice as tall as heroes, so they keep their detail for twice the distance.
          const d = Math.hypot(camera.position.x - bx, camera.position.y - 1, camera.position.z - bz) / Math.max(1, v.model.group.scale.y);
          v.bodyLod = pickLodLevel(d, v.bodyLod, getBodyLodThresholds(), v.model.bodyLodLevels ?? 1);
          v.model.setBodyLod(v.bodyLod);
        }

        const isHovered = hoveredTargetId === b.id && !isDead;
        let flash01 = 0;
        if (v.flashTimer > 0) {
          v.flashTimer = Math.max(0, v.flashTimer - dt);
          flash01 = v.flashDuration > 0 ? v.flashTimer / v.flashDuration : 0;
          applyFlashToMaterials(v.materials, flash01, v.flashColorHex, v.flashIntensity);
        } else if (isHovered) {
          applyHoverGlowToMaterials(v.materials, HOVER_GLOW_COLOR, HOVER_GLOW_INTENSITY);
        } else {
          applyFlashToMaterials(v.materials, 0);
        }
        applyFlashToSingleMaterial(
          v.weaponHeadSnap,
          flash01 > 0.001 ? flash01 : isHovered ? 1 : 0,
          flash01 > 0.001 ? v.flashColorHex : HOVER_GLOW_COLOR,
          flash01 > 0.001 ? v.flashIntensity : isHovered ? HOVER_GLOW_INTENSITY : 0
        );

        if (isDead) {
          if (v.controller.currentAnim !== 'death') v.controller.play('death', 0);
          v.controller.update(dt);
        } else if (b.state === 'skill') {
          const animName: CharacterAnimName = b.kind === 'large' ? 'longNham' : 'bangPhien';
          const tickAt = b.actionTick + alpha;
          if (v.controller.currentAnim !== animName) v.controller.play(animName, tickAt);
          else v.controller.setTick(tickAt);
        } else if (b.state === 'attack') {
          const tickAt = b.actionTick + alpha;
          if (v.controller.currentAnim !== 'normal') v.controller.play('normal', tickAt);
          else v.controller.setTick(tickAt);
        } else if (b.state === 'move') {
          if (v.controller.currentAnim !== 'run') v.controller.play('run');
          v.controller.update(dt);
        } else {
          if (v.controller.currentAnim !== 'idle') v.controller.play('idle');
          v.controller.update(dt);
        }

        vfx.setFighterTeamAura(
          b.id,
          bx,
          bz,
          b.teamId,
          b.kind === 'large' ? 'superHard' : 'hard',
          1,
          !isDead && isTlcMode,
          b.kind === 'large' ? 2.0 : 1.5
        );
      }

      const tamLoEnv = isTamLoMode ? resolveTamLoEnv() : null;
      if (isTamLoMode) {
        if (!tamLoEntities && options.scene instanceof THREE.Scene) {
          tamLoEntities = createTamLoEntities(options.scene, world, {
            localPlayerId,
            skipAssetFetch: options.skipTamLoAssetFetch ?? typeof fetch !== 'function',
          });
          ownsTamLoEntities = true;
        }
        const localVis = findVisual(localPlayerId) ?? visuals[0];
        if (tamLoEntities) {
          tamLoElapsedSec += dt;
          if (localVis) {
            _tamLoFocus.set(localVis.renderX, localVis.renderY + 0.85, localVis.renderZ);
          } else if (localFighter) {
            _tamLoFocus.set(localFighter.x, tamLoGroundHeight(localFighter.x, localFighter.z) + 0.85, localFighter.z);
          }
          let syncCam = camera;
          if (!syncCam) {
            if (!fallbackTamLoCamera) {
              fallbackTamLoCamera = new THREE.PerspectiveCamera(56, 1, 0.2, 380);
            }
            fallbackTamLoCamera.position.set(_tamLoFocus.x, 18, _tamLoFocus.z + 18);
            fallbackTamLoCamera.lookAt(_tamLoFocus);
            fallbackTamLoCamera.updateMatrixWorld();
            syncCam = fallbackTamLoCamera;
          }
          tamLoEntities.sync(world, dt, tamLoElapsedSec, syncCam, _tamLoFocus);
        }
        const occAlive =
          Boolean(localVis && localFighter) &&
          localFighter!.hp > 0 &&
          localFighter!.state !== 'dead' &&
          localFighter!.state !== 'respawnHidden';
        const occPos = localVis
          ? _occHeroPos.set(localVis.renderX, localVis.renderY + 0.95, localVis.renderZ)
          : null;
        tamLoEnv?.updateOcclusion?.(occPos, occAlive, camera ?? null, dt);
      } else {
        tamLoEnv?.updateOcclusion?.(null, false, null, dt);
      }

      const _ps = pNow();
      recordMinionPositions(world);
      const localVisNow = findVisual(localPlayerId);
      const arrowAimRender: BigArrowAimRender | null =
        isTamLoMode && arrowAimDir && localVisNow && localFighter && localFighter.state !== 'dead' && localFighter.state !== 'respawnHidden' && localFighter.hp > 0
          ? { dx: arrowAimDir.dx, dz: arrowAimDir.dz, fromX: localVisNow.renderX, fromZ: localVisNow.renderZ, teamId: localTeamId }
          : null;
      bigArrowFx.update(
        world,
        alpha,
        dt,
        camera,
        isTamLoMode ? (x, z) => isTamLoPointVisibleToTeam(world, x, z, localTeamId) : null,
        isTamLoMode ? tamLoGroundHeight : null,
        arrowAimRender,
        (tx, ty, tz, dx, dz, team) => vfx.triggerIceTrail?.(tx, ty, tz, dx, dz, team),
        cullOffscreen ? _viewFrustum : null
      );
      longQuyenFx.update(dt);
      cotTranFx.update(
        world,
        dt,
        localTeamId,
        camera,
        isTamLoMode ? tamLoGroundHeight : null,
        (id) => {
          const fv = findVisual(id);
          return fv ? { x: fv.renderX, z: fv.renderZ } : null;
        },
        cullOffscreen ? _viewFrustum : null
      );
      skySwordFx.update(
        world,
        alpha,
        dt,
        camera,
        isTamLoMode ? (x, z) => isTamLoPointVisibleToTeam(world, x, z, localTeamId) : null,
        isTamLoMode ? tamLoGroundHeight : null,
        (id) => resolveTrackedActorPos(world, id),
        cullOffscreen ? _viewFrustum : null
      );
      thienLoiFx.update(
        world,
        alpha,
        dt,
        isTamLoMode ? (x, z) => isTamLoPointVisibleToTeam(world, x, z, localTeamId) : null,
        isTamLoMode ? tamLoGroundHeight : null,
        (id) => {
          const fv = findVisual(id);
          return fv ? { x: fv.renderX, z: fv.renderZ } : null;
        }
      );
      // 108: violet ring under every unit weakened by Đại Phu F2 (heroes have theirs in setStatus).
      skillFx.beginWeakened();
      for (const m of world.minions) {
        if (m.suyNhuocTicks <= 0 || m.hp <= 0 || !isActorVisibleToTeam(world, m, localTeamId)) continue;
        const p = tamLoEntities?.getActorPos(m.id) ?? m;
        skillFx.addWeakened(p.x, p.z, m.minionKind === 'siege' ? 1.25 : m.minionKind === 'brute' ? 1.1 : 0.85);
      }
      for (const m of world.tamLo?.monsters ?? []) {
        if (m.suyNhuocTicks <= 0 || m.hp <= 0 || !isTamLoPointVisibleToTeam(world, m.x, m.z, localTeamId)) continue;
        const p = tamLoEntities?.getActorPos(m.id) ?? m;
        skillFx.addWeakened(p.x, p.z, m.radius + 0.4);
      }
      for (const b of world.bosses) {
        if (b.suyNhuocTicks <= 0 || b.hp <= 0) continue;
        const bv = findVisual(b.id);
        skillFx.addWeakened(bv?.renderX ?? b.x, bv?.renderZ ?? b.z, 1.8);
      }
      skillFx.update(dt, (id) => {
        const v = findVisual(id);
        if (v) return _fxChest.set(v.renderX, v.renderY + 1.2 * v.model.group.scale.y, v.renderZ);
        const tPos = tamLoEntities?.getActorPos(id);
        return tPos ? _fxChest.set(tPos.x, Math.min(2.2, tPos.topY * 0.5), tPos.z) : null;
      }, isTamLoMode ? (x, z) => isTamLoPointVisibleToTeam(world, x, z, localTeamId) : null);
      pAdd('skillFx.update', _ps);
      const _pv = pNow();
      vfx.update(dt, camera);
      pAdd('vfx.update', _pv);
    },

    getVisualPos(fighterId: number): { readonly x: number; readonly z: number } {
      const v = findVisual(fighterId);
      if (v) {
        return { x: v.renderX + Math.sin(v.renderFacing) * v.visOffsetZ, z: v.renderZ + Math.cos(v.renderFacing) * v.visOffsetZ };
      }
      const tPos = tamLoEntities?.getActorPos(fighterId) ?? lastKnownActorPos.get(fighterId);
      return tPos ? { x: tPos.x, z: tPos.z } : { x: 0, z: 0 };
    },

    getRenderPos(fighterId: number): { readonly x: number; readonly z: number } {
      const v = findVisual(fighterId);
      if (v) return { x: v.renderX, z: v.renderZ };
      const tPos = tamLoEntities?.getActorPos(fighterId) ?? lastKnownActorPos.get(fighterId);
      return tPos ? { x: tPos.x, z: tPos.z } : { x: 0, z: 0 };
    },

    getFighterPickBounds(fighterId: number): FighterPickBounds {
      const cached = pickCache.get(fighterId);
      if (cached && cached.frame === frameSerial) return cached.bounds;
      const v = findVisual(fighterId);
      if (!v) {
        const tBounds = tamLoEntities?.getActorPickBounds(fighterId);
        if (tBounds) {
          pickCache.set(fighterId, { frame: frameSerial, bounds: tBounds });
          return tBounds;
        }
        return {
          x: 0,
          z: 0,
          yOffset: 0,
          minX: -BODY_MIN_HALF_XZ,
          maxX: BODY_MIN_HALF_XZ,
          minY: 0,
          maxY: 1.85,
          minZ: -BODY_MIN_HALF_XZ,
          maxZ: BODY_MIN_HALF_XZ,
        };
      }
      v.model.group.updateMatrixWorld(true);
      const bm = v.model.rig.boneMap;

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;

      for (const boneName of PICK_BODY_BONES) {
        _bonePos.setFromMatrixPosition(bm[boneName].matrixWorld);
        if (_bonePos.x < minX) minX = _bonePos.x;
        if (_bonePos.x > maxX) maxX = _bonePos.x;
        if (_bonePos.y < minY) minY = _bonePos.y;
        if (_bonePos.y > maxY) maxY = _bonePos.y;
        if (_bonePos.z < minZ) minZ = _bonePos.z;
        if (_bonePos.z > maxZ) maxZ = _bonePos.z;
      }

      _bonePos.setFromMatrixPosition(bm.hips.matrixWorld);
      const hipsX = _bonePos.x;
      const hipsZ = _bonePos.z;

      _bonePos.setFromMatrixPosition(bm.chest.matrixWorld);
      const centerX = (hipsX + _bonePos.x) * 0.5;
      const centerZ = (hipsZ + _bonePos.z) * 0.5;

      _bonePos.setFromMatrixPosition(bm.head.matrixWorld);
      const headY = _bonePos.y;

      _bonePos.setFromMatrixPosition(bm.foot_L.matrixWorld);
      const footLY = _bonePos.y;
      _bonePos.setFromMatrixPosition(bm.foot_R.matrixWorld);
      const footRY = _bonePos.y;
      const footMinY = Math.min(footLY, footRY);

      const sc = Math.max(1, v.model.group.scale.y);
      const padXZ = BODY_BONE_PAD_XZ * sc;
      const minHalfXZ = BODY_MIN_HALF_XZ * sc;
      const bounds: FighterPickBounds = {
        x: centerX,
        z: centerZ,
        yOffset: Math.max(0, footMinY - 0.12 * sc),
        minX: Math.min(minX - padXZ, centerX - minHalfXZ),
        maxX: Math.max(maxX + padXZ, centerX + minHalfXZ),
        minY: Math.max(0, Math.min(minY - 0.08 * sc, footMinY - 0.08 * sc)),
        maxY: Math.max(maxY + 0.22 * sc, headY + 0.60 * sc),
        minZ: Math.min(minZ - padXZ, centerZ - minHalfXZ),
        maxZ: Math.max(maxZ + padXZ, centerZ + minHalfXZ),
      };
      pickCache.set(fighterId, { frame: frameSerial, bounds });
      return bounds;
    },

    getHeadTopY(fighterId: number): number {
      const v = findVisual(fighterId);
      if (!v) {
        const tPos = tamLoEntities?.getActorPos(fighterId);
        return tPos ? tPos.topY : 1.80;
      }
      v.model.rig.boneMap.head.getWorldPosition(_headPos);
      return Math.max(v.renderY + 1.80, _headPos.y + 0.41 * v.model.group.scale.y);
    },

    getFighterScale(fighterId: number): number {
      const v = findVisual(fighterId);
      return v ? v.cuongKhiScaleMult : 1;
    },

    getCurrentAnim(fighterId: number): CharacterAnimName {
      const v = findVisual(fighterId);
      return v ? v.controller.currentAnim : 'idle';
    },

    getAnimDebug(fighterId: number) {
      const v = findVisual(fighterId);
      if (!v) return null;
      const bone = (v.model.rig.boneMap as Record<string, THREE.Object3D | undefined>).thigh_L;
      const q = bone ? bone.quaternion : null;
      return {
        anim: v.controller.currentAnim,
        tick: v.controller.currentTick,
        thighL: q ? [q.x, q.y, q.z, q.w] : [],
      };
    },

    isKepWindowActive(fighterId: number): boolean {
      const v = findVisual(fighterId);
      return v ? v.inKepWindow : false;
    },

    setHoveredTarget(fighterId: number | null): void {
      hoveredTargetId = fighterId;
    },

    setArrowAim(aim: { readonly dx: number; readonly dz: number } | null): void {
      arrowAimDir = aim ? { dx: aim.dx, dz: aim.dz } : null;
    },

    preloadBigArrow(): Promise<void> {
      return bigArrowFx.preload();
    },

    warmupBigArrow(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void {
      bigArrowFx.warmup(renderer, scene, camera);
    },

    preloadSkySword(): Promise<void> {
      return skySwordFx.preload();
    },

    warmupSkySword(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void {
      skySwordFx.warmup(renderer, scene, camera);
    },

    warmupThienLoi(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void {
      thienLoiFx.warmup(renderer, scene, camera);
    },

    warmupLongQuyen(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void {
      longQuyenFx.warmup(renderer, scene, camera);
    },

    warmupCotTran(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void {
      cotTranFx.warmup(renderer, scene, camera);
    },

    applyPositionCorrection(fighterId: number, dx: number, dz: number, durationSec = 0.1): void {
      const v = findVisual(fighterId);
      if (!v) return;
      const curFrac =
        v.smoothErrTimer > 0 && v.smoothErrDuration > 0 ? v.smoothErrTimer / v.smoothErrDuration : 0;
      v.smoothErrX = v.smoothErrX * curFrac + dx;
      v.smoothErrZ = v.smoothErrZ * curFrac + dz;
      v.smoothErrDuration = Math.max(0.01, durationSec);
      v.smoothErrTimer = v.smoothErrDuration;
    },

    getVfxStats(): VfxStatsSnapshot {
      return vfx.getStats();
    },

    dispose(): void {
      if (ownsTamLoEntities && tamLoEntities) {
        tamLoEntities.dispose();
        tamLoEntities = null;
      }
      bigArrowFx.dispose();
      longQuyenFx.dispose();
      skySwordFx.dispose();
      thienLoiFx.dispose();
      cotTranFx.dispose();
      stealthGhost.dispose();
      skillFx.dispose();
      if (ownsVfx) {
        vfx.dispose();
      }
      for (const v of visuals) {
        applyFlashToMaterials(v.materials, 0);
        applyFlashToSingleMaterial(v.weaponHeadSnap, 0, HIT_FLASH_COLOR, 0);
        v.controller.dispose();
        v.model.dispose();
      }
      for (const v of bossVisuals) {
        applyFlashToMaterials(v.materials, 0);
        applyFlashToSingleMaterial(v.weaponHeadSnap, 0, HIT_FLASH_COLOR, 0);
        v.controller.dispose();
        v.model.dispose();
      }
    },
  };
}
