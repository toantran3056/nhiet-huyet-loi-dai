import * as THREE from 'three';
import { skipHiddenMatrices } from '../matrixUpdate';
import { SIM_TICK_RATE } from '../../sim/config';
import type { FighterTier, TeamId } from '../../sim/types';
import type { CharacterModelHandle } from '../character/model';
import { PALETTE } from '../palette';
import { createSpearVfx, type SpearTarget } from './spears';
import { createPhongLoiFx } from './phongLoiFx';
import { createSwordVfx } from './swordFx';
import {
  getSecondaryFxEnabled,
  getVfxIntensity,
  onSecondaryFxChange,
  onVfxIntensityChange,
} from '../../game/fxSettings';
import {
  AFTERIMAGE_DURATION,
  AFTERIMAGE_POOL_SIZE,
  createAfterimagePool,
} from './afterimage';
import { createRibbonTrail, type RibbonTrailHandle } from './bladeTrail';
import { ThienMaDragonFxPool } from './thienMaDragonFx';
import {
  createBaguaSealMaterial,
  createBladeTrailMaterial,
  createDashRibbonMaterial,
  createDashStreakMaterial,
  createFootprintMaterial,
  createGroundCrackMaterial,
  createLightningBoltMaterial,
  createParticleMaterial,
  createPillarMaterial,
  createPoisonMistMaterial,
  createRageAuraMaterial,
  createRingEffectMaterial,
  createScreenFlashMaterial,
  createTeamAuraMaterial,
  createWhirlwindMaterial,
  syncSharedVfxIntensityUniform,
} from './shaders';

export const VFX_MAX_ACTORS = 10;
export const VFX_PARTICLE_POOL_SIZE = 256;
export const VFX_RING_POOL_SIZE = 24;
export const VFX_PILLAR_POOL_SIZE = 8;
export const VFX_BAGUA_POOL_SIZE = 4;
export const VFX_DASH_STREAK_POOL_SIZE = 12;
export const VFX_FOOTPRINT_POOL_SIZE = 24;
export const VFX_WHIRLWIND_POOL_SIZE = 4;
export const VFX_LIGHTNING_POOL_SIZE = 8;
export const VFX_GROUND_CRACK_POOL_SIZE = 4;
export const VFX_SPIKE_POOL_SIZE = 24;
export const VFX_POISON_MIST_POOL_SIZE = 36;
export const VFX_RAGE_SPRITES_PER_ACTOR = 13;
export const VFX_RAGE_AURA_POOL_SIZE = VFX_MAX_ACTORS * VFX_RAGE_SPRITES_PER_ACTOR;
export const VFX_TOC_KICH_SPRITES_PER_ACTOR = 7;
export const VFX_TOC_KICH_POOL_SIZE = VFX_MAX_ACTORS * VFX_TOC_KICH_SPRITES_PER_ACTOR;
export const VFX_TEAM_AURA_MAX_SPRITES_PER_ACTOR = 9;
export const TEAM_AURA_PARTICLE_LOD_DIST = 18;
export const VFX_AFTERIMAGE_POOL_SIZE = AFTERIMAGE_POOL_SIZE;

export interface TeamAuraTierSpec {
  readonly groundScale: number;
  readonly bodyScaleX: number;
  readonly bodyScaleY: number;
  readonly groundOpacity: number;
  readonly bodyOpacity: number;
  readonly pulsing: boolean;
  readonly emberCount: number;
  readonly emberRiseHeight: number;
}

export const TEAM_AURA_TIER_SPECS: Readonly<Record<FighterTier, TeamAuraTierSpec>> = {
  easy: {
    groundScale: 0.56,
    bodyScaleX: 0.54,
    bodyScaleY: 0.80,
    groundOpacity: 0.48,
    bodyOpacity: 0.24,
    pulsing: false,
    emberCount: 0,
    emberRiseHeight: 0,
  },
  normal: {
    groundScale: 0.80,
    bodyScaleX: 0.76,
    bodyScaleY: 1.08,
    groundOpacity: 0.62,
    bodyOpacity: 0.34,
    pulsing: false,
    emberCount: 0,
    emberRiseHeight: 0,
  },
  hard: {
    groundScale: 1.08,
    bodyScaleX: 1.02,
    bodyScaleY: 1.38,
    groundOpacity: 0.80,
    bodyOpacity: 0.44,
    pulsing: true,
    emberCount: 5,
    emberRiseHeight: 1.55,
  },
  // 14f: players use the super-hard aura size (user request).
  human: {
    groundScale: 1.42,
    bodyScaleX: 1.34,
    bodyScaleY: 1.76,
    groundOpacity: 0.96,
    bodyOpacity: 0.56,
    pulsing: true,
    emberCount: 7,
    emberRiseHeight: 1.85,
  },
  superHard: {
    groundScale: 1.42,
    bodyScaleX: 1.34,
    bodyScaleY: 1.76,
    groundOpacity: 0.96,
    bodyOpacity: 0.56,
    pulsing: true,
    emberCount: 7,
    emberRiseHeight: 1.85,
  },
};

export function getTeamAuraTierSpec(tier: FighterTier): TeamAuraTierSpec {
  return TEAM_AURA_TIER_SPECS[tier];
}

export const BLADE_TRAIL_MAX_AGE_SECONDS = 8 / SIM_TICK_RATE;
export const VFX_CUT_FADE_SECONDS = 3 / SIM_TICK_RATE;

export interface VfxStatsSnapshot {
  readonly activeEffects: number;
  readonly activeParticles: number;
  readonly particles: number;
  readonly afterimages: number;
  readonly rings: number;
  readonly pillars: number;
  readonly baguaSeals: number;
  readonly dashStreaks: number;
  readonly footprints: number;
  readonly whirlwinds: number;
  readonly lightningBolts: number;
  readonly groundCracks: number;
  readonly poisonMists: number;
  readonly rageAuras: number;
  readonly tocKichAuras: number;
  readonly teamAuras: number;
  readonly bladeTrails: number;
  readonly dashRibbons: number;
}

export interface VfxPoolCaps {
  readonly particles: number;
  readonly afterimages: number;
  readonly rings: number;
  readonly pillars: number;
  readonly baguaSeals: number;
  readonly dashStreaks: number;
  readonly footprints: number;
  readonly whirlwinds: number;
  readonly lightningBolts: number;
  readonly groundCracks: number;
  readonly poisonMists: number;
  readonly rageAuras: number;
  readonly tocKichAuras: number;
  readonly teamAuras: number;
  readonly bladeTrails: number;
  readonly dashRibbons: number;
}

export interface VfxSystemHandle {
  readonly group: THREE.Group;
  readonly poolCaps: VfxPoolCaps;
  setGroundHeightFn?(fn: ((x: number, z: number) => number) | null): void;
  warmup(models: readonly CharacterModelHandle[]): void;
  spawnAfterimage(
    actorIdx: number,
    model: CharacterModelHandle,
    durationSeconds?: number
  ): void;
  spawnDashStreak(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    length?: number
  ): void;
  pushDashRibbonSample(actorIdx: number, centerPos: THREE.Vector3, sideHalfWidth?: number): void;
  pushBladeTrailSample(
    actorIdx: number,
    basePos: THREE.Vector3,
    tipPos: THREE.Vector3
  ): void;
  clearActorAttackVfx(actorIdx: number): void;
  triggerHit(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirZ: number,
    crit: boolean
  ): void;
  triggerSpearLaunch(
    owner: number,
    x: number,
    z: number,
    facingRad: number,
    count: number,
    colorHex: number,
    accentHex: number,
    landSeconds: number,
    targets: readonly SpearTarget[],
    converge: boolean
  ): void;
  getActiveSpears(): number;
  /** Kiếm khách F1: blade glow (call every frame while casting), crescent hit arcs, kẹp sparks, Bạo Kiếm flash. */
  setSwordGlow(actorIdx: number, level: number, base: THREE.Vector3, tip: THREE.Vector3, gold: boolean): void;
  triggerSwordSlash(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirZ: number,
    swingRad: number,
    scale: number,
    gold: boolean,
    bright: number,
    ground: boolean
  ): void;
  triggerSwordSparks(at: THREE.Vector3, count: number, gold: boolean): void;
  triggerGlint(at: THREE.Vector3, size: number, gold: boolean): void;
  triggerSwordFlash(intensity: number, gold: boolean): void;
  /** Đao khách F1: light gold blade slash arc + sparks. */
  triggerDaoSlash(x: number, y: number, z: number, dirX: number, dirZ: number, hitIndex: number, procGold: boolean): void;
  /** Đao khách F1 splash: thin 2m horizontal slash wave ring around caster when splash hits land. */
  triggerDaoSplashRing(x: number, z: number, radius?: number, procGold?: boolean): void;
  /** Đao khách F2: gold->blood-red vertical crescent + surging ground energy spike chain (up to 9m) + gated secondary FX. */
  triggerThienMaQuangHuyet(fromX: number, fromZ: number, toX: number, toZ: number, nhietDan: number): void;
  /** Đao khách Phản đòn: brief gold-crimson counter ring & sparks. */
  triggerReflect(x: number, z: number): void;
  triggerHitFire(x: number, y: number, z: number, dirX: number, dirZ: number): void;
  triggerWhirlwind(x: number, z: number, trackObject?: THREE.Object3D): void;
  triggerLightning(x: number, z: number, includeScreenFlash?: boolean): void;
  triggerGroundCracks(x: number, z: number, scale?: number): void;
  triggerKepRelease(x: number, z: number): void;
  /** Boss Lớn Long Nham AoE eruption in the respawn zone. */
  triggerLongNham(x: number, z: number): void;
  /** Boss Nhỏ Băng Phiến 10m frost burst AoE. */
  triggerBangPhien(x: number, z: number, radius?: number): void;
  triggerReleaseLastHitFlash(x: number, z: number): void;
  triggerSlam66(x: number, z: number): void;
  /** 16y Phong Lôi: golden seal + fire-spear/lightning-orb rain from commit until the hit (spanSeconds = commit->hit). */
  triggerPhongLoiRain(owner: number, x: number, z: number, spanSeconds: number, multiplier: number): void;
  /** 16as Phong Lôi: follow a moving target between commit and slam hit. */
  trackPhongLoiFx?(owner: number, x: number, z: number): void;
  /** 16y Phong Lôi hit: red burst disc + beige dust + afterglow craters. */
  triggerPhongLoiBlast(owner: number, x: number, z: number, multiplier: number): void;
  /** 16y Phong Lôi evaded/aborted: stop the rain, fade the seal. */
  cancelPhongLoiFx(owner: number): void;
  getActivePhongLoiFx(): number;
  triggerLandingDust(x: number, z: number, count?: number): void;
  triggerKepSparkles(x: number, z: number): void;
  triggerKepWindowRing(x: number, y: number, z: number, trackWeaponBone?: THREE.Object3D): void;
  triggerHealAura(x: number, z: number): void;
  /** Soft translucent green poison mist AoE spawned at Bạo Độc cast start. */
  triggerBaoDocMist(x: number, z: number, radius: number, durationSeconds: number): void;
  /** 90b: Short wispy grey smoke puff (<= 0.48s) on entering/leaving F4 Tàng Hình; reuses mist & particle pools. */
  triggerStealthSmoke?(x: number, z: number): void;
  /** 91b: Subtle ice particles behind a flying Xuyên Vân Tiễn arrow (reuses particle pool). */
  triggerIceTrail?(x: number, y: number, z: number, dirX: number, dirZ: number, teamId: number): void;
  /** 92: Golden shockwave ring + short bright crack on Thiên Kiếm Giáng impact (reuses existing ring/crack pools). */
  triggerSkySwordImpact?(x: number, z: number): void;
  /** 91b: Short ice crystal burst (<= 0.52s) when Xuyên Vân Tiễn strikes an enemy hero (reuses ring & particle pools). */
  triggerIceBurst?(x: number, y: number, z: number): void;
  /** Persistent red fiery-dust aura following a fighter while Nộ (Rage) is active. */
  setFighterRage(fighterId: number, x: number, z: number, active: boolean, opacityScale?: number): void;
  /** Persistent cool cyan speed-streak aura on Ninja while Tốc Kích is active. */
  setFighterTocKich(fighterId: number, x: number, z: number, facingRad: number, active: boolean, opacityScale?: number): void;
  /** Persistent team & tier dusty aura for Thế Lực Chiến (instanced, LOD + vfxIntensity + secondaryFx aware). */
  setFighterTeamAura(
    fighterId: number,
    x: number,
    z: number,
    teamId: TeamId,
    tier: FighterTier,
    opacityScale: number,
    active: boolean,
    scale?: number
  ): void;
  triggerDeathDissolve(x: number, z: number): void;
  triggerFootstep(x: number, z: number, facingRad: number): void;
  /** 16f Kinh Công: soft brown-grey dust puffs behind both feet while sprinting (call every frame; rate-limited, pooled). */
  emitKinhCongDust(fighterId: number, x: number, z: number, facingRad: number, deltaSeconds: number): void;
  resetRound(): void;
  update(deltaSeconds: number, camera?: THREE.Camera): void;
  getStats(): VfxStatsSnapshot;
  dispose(): void;
}

interface ParticleSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  drag: number;
  sizeStart: number;
  sizeEnd: number;
  r: number;
  g: number;
  b: number;
  alphaMax: number;
  kind: number;
  swirlCx: number;
  swirlCz: number;
  swirlOmega: number;
}

interface RingSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  scaleStart: number;
  scaleEnd: number;
  kind: number;
  billboard: boolean;
  r: number;
  g: number;
  b: number;
  intensity: number;
  seed: number;
  trackWeaponBone: THREE.Object3D | null;
}

interface PillarSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  radiusStart: number;
  radiusEnd: number;
  heightStart: number;
  heightEnd: number;
  kind: number;
  r: number;
  g: number;
  b: number;
  intensity: number;
  seed: number;
}

interface BaguaSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  z: number;
  scaleStart: number;
  scaleEnd: number;
  r: number;
  g: number;
  b: number;
  intensity: number;
  seed: number;
}

interface DashStreakSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  quat: THREE.Quaternion;
  length: number;
  width: number;
}

interface FootprintSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  z: number;
  facingRad: number;
}

interface WhirlwindSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  z: number;
  scaleStart: number;
  scaleEnd: number;
  intensity: number;
  seed: number;
  trackObject: THREE.Object3D | null;
}

interface LightningSlot {
  active: boolean;
  age: number;
  duration: number;
}

interface GroundCrackSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  z: number;
  scale: number;
  yaw: number;
  seed: number;
  intensity: number;
}

interface PoisonMistSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scaleStart: number;
  scaleEnd: number;
  kind: number;
  opacity: number;
  r: number;
  g: number;
  b: number;
  seed: number;
}

const LIGHTNING_SEGMENTS = 14;
const LIGHTNING_VERTS_PER_SLOT = LIGHTNING_SEGMENTS * 2 * 4;
const LIGHTNING_INDICES_PER_SLOT = LIGHTNING_SEGMENTS * 2 * 6;

function computeThreeBeatLightningAlpha(prog: number): number {
  const b1 = Math.exp(-Math.pow((prog - 0.04) / 0.075, 2));
  const b2 = Math.exp(-Math.pow((prog - 0.39) / 0.08, 2)) * 0.94;
  const b3 = Math.exp(-Math.pow((prog - 0.76) / 0.095, 2)) * 0.78;
  return Math.min(1.0, Math.max(b1, b2, b3));
}

const telemetryState = {
  activeEffects: 0,
  activeParticles: 0,
};

export function getVfxDebugTelemetry(): {
  readonly activeEffects: number;
  readonly activeParticles: number;
} {
  return {
    activeEffects: telemetryState.activeEffects,
    activeParticles: telemetryState.activeParticles,
  };
}

export function setVfxDebugTelemetry(activeEffects: number, activeParticles: number): void {
  telemetryState.activeEffects = activeEffects;
  telemetryState.activeParticles = activeParticles;
}

function createCrossedStreakGeometry(): THREE.BufferGeometry {
  // Two crossed planes aligned along +Z from z=0 (tail) to z=1 (dart tip)
  const positions = new Float32Array([
    // Horizontal quad
    -0.5, 0, 0,
    0.5, 0, 0,
    -0.5, 0, 1,
    0.5, 0, 1,
    // Vertical quad
    0, -0.5, 0,
    0, 0.5, 0,
    0, -0.5, 1,
    0, 0.5, 1,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 0, 1, 1, 1,
    0, 0, 1, 0, 0, 1, 1, 1,
  ]);
  const indices = new Uint16Array([
    0, 1, 2, 2, 1, 3,
    4, 5, 6, 6, 5, 7,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/**
 * Purely visual, pooled, zero-per-frame-allocation Three.js VFX engine for HKGHpvp.
 * All geometries and typed arrays are pre-allocated up to fixed pool limits.
 * Uses a dedicated visual PRNG so match simulation RNG is never touched.
 */
export interface VfxSystemOptions {
  readonly maxActors?: number;
}

export function createVfxSystem(options: VfxSystemOptions = {}): VfxSystemHandle {
  const maxActors = Math.max(VFX_MAX_ACTORS, options.maxActors ?? VFX_MAX_ACTORS);
  const ragePoolSize = maxActors * VFX_RAGE_SPRITES_PER_ACTOR;
  const tocKichPoolSize = maxActors * VFX_TOC_KICH_SPRITES_PER_ACTOR;
  const teamAuraPoolSize = maxActors * VFX_TEAM_AURA_MAX_SPRITES_PER_ACTOR;
  const initialVfxIntensity = syncSharedVfxIntensityUniform();
  const group = new THREE.Group();
  group.name = 'vfx-system';
  skipHiddenMatrices(group);
  let groundHeightFn: ((x: number, z: number) => number) | null = null;
  const groundY = (x: number, z: number): number => (groundHeightFn ? groundHeightFn(x, z) : 0);
  const thienMaDragon = new ThienMaDragonFxPool(group);

  let rngState = 0xa3c59b1d;
  const rand = (): number => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  // Scratch objects (reused across frames, zero allocations in update/emitters)
  const _mat4 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _lastCamQuat = new THREE.Quaternion();
  let hasCamQuat = false;
  const _scale = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);
  const _xAxis = new THREE.Vector3(1, 0, 0);
  const _zFwd = new THREE.Vector3(0, 0, 1);
  const _horizRot = new THREE.Quaternion().setFromAxisAngle(_xAxis, -Math.PI / 2);
  const _spikeTiltQuat = new THREE.Quaternion();
  const _dashRibBase = new THREE.Vector3();
  const _dashRibTip = new THREE.Vector3();
  const _lastDashCenter = Array.from({ length: maxActors }, () => new THREE.Vector3());
  const _hasLastDashCenter = Array.from({ length: maxActors }, () => false);
  const _weaponHeadLocal = new THREE.Vector3(0, 1.38, 0);
  const _tmpColor = new THREE.Color();

  // =========================================================================
  // 1. Afterimage Pool (12 SkinnedMesh clones + 1 InstancedMesh weapon)
  // =========================================================================
  const afterimages = createAfterimagePool(VFX_AFTERIMAGE_POOL_SIZE);
  group.add(afterimages.group);
  const spears = createSpearVfx();
  group.add(spears.group);
  const phongLoiFx = createPhongLoiFx({
    spark: (x, y, z, vx, vy, vz, duration, size, r, g, b, alpha) =>
      spawnParticle({ x, y, z, vx, vy, vz, gravity: -6, drag: 1.2, duration, sizeStart: size, sizeEnd: size * 0.25, r, g, b, alphaMax: alpha, kind: 1 }),
    puff: (x, y, z, vx, vy, vz, duration, sizeStart, sizeEnd, r, g, b, alpha) =>
      spawnParticle({ x, y, z, vx, vy, vz, gravity: 0, drag: 3.2, duration, sizeStart, sizeEnd, r, g, b, alphaMax: alpha, kind: 0 }),
  });
  group.add(phongLoiFx.group);
  const sword = createSwordVfx(maxActors);
  group.add(sword.group);
  // "Secondary effects" toggle (09t): afterimages, sword-qi glow/arcs/screen flash are skipped while off (live).
  let secondaryFx = getSecondaryFxEnabled();
  const unsubSecondaryFx = onSecondaryFxChange((on) => {
    secondaryFx = on;
    if (!on) afterimages.clear();
  });

  // =========================================================================
  // 2. Blade Trails & Dash Ribbons (per fighter, up to 10)
  // =========================================================================
  const bladeTrails: RibbonTrailHandle[] = [];
  const dashRibbons: RibbonTrailHandle[] = [];
  for (let i = 0; i < maxActors; i += 1) {
    const bt = createRibbonTrail({
      maxSamples: 28,
      defaultMaxAge: BLADE_TRAIL_MAX_AGE_SECONDS,
      cutDuration: VFX_CUT_FADE_SECONDS,
      material: createBladeTrailMaterial(),
      name: `vfx-blade-trail-${i}`,
    });
    const dr = createRibbonTrail({
      maxSamples: 20,
      defaultMaxAge: 0.22,
      cutDuration: VFX_CUT_FADE_SECONDS,
      material: createDashRibbonMaterial(),
      name: `vfx-dash-ribbon-${i}`,
    });
    bladeTrails.push(bt);
    dashRibbons.push(dr);
    group.add(bt.mesh, dr.mesh);
  }

  // =========================================================================
  // 3. Universal Pooled Particles (1 Points draw call, max 256)
  // =========================================================================
  const pSlots: ParticleSlot[] = [];
  for (let i = 0; i < VFX_PARTICLE_POOL_SIZE; i += 1) {
    pSlots.push({
      active: false,
      age: 0,
      duration: 0.3,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      gravity: 0,
      drag: 0,
      sizeStart: 0.1,
      sizeEnd: 0.05,
      r: 1,
      g: 1,
      b: 1,
      alphaMax: 1,
      kind: 0,
      swirlCx: 0,
      swirlCz: 0,
      swirlOmega: 0,
    });
  }
  const pPosArr = new Float32Array(VFX_PARTICLE_POOL_SIZE * 3);
  const pColArr = new Float32Array(VFX_PARTICLE_POOL_SIZE * 3);
  const pSizeArr = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  const pAlphaArr = new Float32Array(VFX_PARTICLE_POOL_SIZE);
  const pKindArr = new Float32Array(VFX_PARTICLE_POOL_SIZE);

  const pGeo = new THREE.BufferGeometry();
  const pPosAttr = new THREE.BufferAttribute(pPosArr, 3);
  pPosAttr.setUsage(THREE.DynamicDrawUsage);
  const pColAttr = new THREE.BufferAttribute(pColArr, 3);
  pColAttr.setUsage(THREE.DynamicDrawUsage);
  const pSizeAttr = new THREE.BufferAttribute(pSizeArr, 1);
  pSizeAttr.setUsage(THREE.DynamicDrawUsage);
  const pAlphaAttr = new THREE.BufferAttribute(pAlphaArr, 1);
  pAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  const pKindAttr = new THREE.BufferAttribute(pKindArr, 1);
  pKindAttr.setUsage(THREE.DynamicDrawUsage);

  pGeo.setAttribute('position', pPosAttr);
  pGeo.setAttribute('aColor', pColAttr);
  pGeo.setAttribute('aSize', pSizeAttr);
  pGeo.setAttribute('aAlpha', pAlphaAttr);
  pGeo.setAttribute('aKind', pKindAttr);
  pGeo.setDrawRange(0, 0);

  const pMat = createParticleMaterial();
  const pPoints = new THREE.Points(pGeo, pMat);
  pPoints.name = 'vfx-particles';
  pPoints.frustumCulled = false;
  pPoints.renderOrder = 6;
  pPoints.layers.set(2);
  pPoints.visible = false;
  group.add(pPoints);

  const allocParticle = (): ParticleSlot => {
    let oldestIdx = 0;
    let oldestProg = -1;
    for (let i = 0; i < pSlots.length; i += 1) {
      const s = pSlots[i]!;
      if (!s.active) return s;
      const prog = s.duration > 0 ? s.age / s.duration : 1;
      if (prog > oldestProg) {
        oldestProg = prog;
        oldestIdx = i;
      }
    }
    return pSlots[oldestIdx]!;
  };

  // =========================================================================
  // 4. Instanced Rings / Crit Starburst / Shockwaves / Heal Rings (1 DC)
  // =========================================================================
  const rSlots: RingSlot[] = [];
  for (let i = 0; i < VFX_RING_POOL_SIZE; i += 1) {
    rSlots.push({
      active: false,
      age: 0,
      duration: 0.25,
      x: 0,
      y: 0,
      z: 0,
      scaleStart: 0.3,
      scaleEnd: 1.0,
      kind: 0,
      billboard: true,
      r: 1,
      g: 1,
      b: 1,
      intensity: 1,
      seed: 0,
      trackWeaponBone: null,
    });
  }
  const rGeo = new THREE.PlaneGeometry(2, 2);
  const rParamsArr = new Float32Array(VFX_RING_POOL_SIZE * 4);
  const rColArr = new Float32Array(VFX_RING_POOL_SIZE * 3);
  const rParamsAttr = new THREE.InstancedBufferAttribute(rParamsArr, 4);
  rParamsAttr.setUsage(THREE.DynamicDrawUsage);
  const rColAttr = new THREE.InstancedBufferAttribute(rColArr, 3);
  rColAttr.setUsage(THREE.DynamicDrawUsage);
  rGeo.setAttribute('aParams', rParamsAttr);
  rGeo.setAttribute('aColor', rColAttr);

  const rMat = createRingEffectMaterial();
  const rInst = new THREE.InstancedMesh(rGeo, rMat, VFX_RING_POOL_SIZE);
  rInst.name = 'vfx-rings';
  rInst.frustumCulled = false;
  rInst.layers.set(2);
  rInst.count = 0;
  rInst.visible = false;
  rInst.onBeforeRender = (_renderer, _scene, cam) => {
    _lastCamQuat.copy(cam.quaternion);
    hasCamQuat = true;
  };
  group.add(rInst);

  const allocRing = (): RingSlot => {
    let oldestIdx = 0;
    let oldestProg = -1;
    for (let i = 0; i < rSlots.length; i += 1) {
      const s = rSlots[i]!;
      if (!s.active) return s;
      const p = s.duration > 0 ? s.age / s.duration : 1;
      if (p > oldestProg) {
        oldestProg = p;
        oldestIdx = i;
      }
    }
    return rSlots[oldestIdx]!;
  };

  // =========================================================================
  // 5. Instanced Vertical Light Pillars & Heal Aura Cylinders (1 DC)
  // =========================================================================
  const pilSlots: PillarSlot[] = [];
  for (let i = 0; i < VFX_PILLAR_POOL_SIZE; i += 1) {
    pilSlots.push({
      active: false,
      age: 0,
      duration: 0.4,
      x: 0,
      y: 0,
      z: 0,
      radiusStart: 0.4,
      radiusEnd: 0.6,
      heightStart: 3.0,
      heightEnd: 4.0,
      kind: 0,
      r: 1,
      g: 1,
      b: 1,
      intensity: 1,
      seed: 0,
    });
  }
  const pilGeo = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true);
  pilGeo.translate(0, 0.5, 0);
  const pilParamsArr = new Float32Array(VFX_PILLAR_POOL_SIZE * 4);
  const pilColArr = new Float32Array(VFX_PILLAR_POOL_SIZE * 3);
  const pilParamsAttr = new THREE.InstancedBufferAttribute(pilParamsArr, 4);
  pilParamsAttr.setUsage(THREE.DynamicDrawUsage);
  const pilColAttr = new THREE.InstancedBufferAttribute(pilColArr, 3);
  pilColAttr.setUsage(THREE.DynamicDrawUsage);
  pilGeo.setAttribute('aParams', pilParamsAttr);
  pilGeo.setAttribute('aColor', pilColAttr);

  const pilMat = createPillarMaterial();
  const pilInst = new THREE.InstancedMesh(pilGeo, pilMat, VFX_PILLAR_POOL_SIZE);
  pilInst.name = 'vfx-pillars';
  pilInst.frustumCulled = false;
  pilInst.layers.set(2);
  pilInst.count = 0;
  pilInst.visible = false;
  group.add(pilInst);

  const allocPillar = (): PillarSlot => {
    let oldestIdx = 0;
    let oldestProg = -1;
    for (let i = 0; i < pilSlots.length; i += 1) {
      const s = pilSlots[i]!;
      if (!s.active) return s;
      const p = s.duration > 0 ? s.age / s.duration : 1;
      if (p > oldestProg) {
        oldestProg = p;
        oldestIdx = i;
      }
    }
    return pilSlots[oldestIdx]!;
  };

  // =========================================================================
  // 6. Instanced Bagua (Bát Quái) Ground Seals (1 DC)
  // =========================================================================
  const baguaSlots: BaguaSlot[] = [];
  for (let i = 0; i < VFX_BAGUA_POOL_SIZE; i += 1) {
    baguaSlots.push({
      active: false,
      age: 0,
      duration: 0.85,
      x: 0,
      z: 0,
      scaleStart: 0.7,
      scaleEnd: 2.7,
      r: 2.35,
      g: 1.65,
      b: 0.45,
      intensity: 1.15,
      seed: 0,
    });
  }
  const baguaGeo = new THREE.PlaneGeometry(2, 2);
  const baguaParamsArr = new Float32Array(VFX_BAGUA_POOL_SIZE * 4);
  const baguaColArr = new Float32Array(VFX_BAGUA_POOL_SIZE * 3);
  const baguaParamsAttr = new THREE.InstancedBufferAttribute(baguaParamsArr, 4);
  baguaParamsAttr.setUsage(THREE.DynamicDrawUsage);
  const baguaColAttr = new THREE.InstancedBufferAttribute(baguaColArr, 3);
  baguaColAttr.setUsage(THREE.DynamicDrawUsage);
  baguaGeo.setAttribute('aParams', baguaParamsAttr);
  baguaGeo.setAttribute('aColor', baguaColAttr);

  const baguaMat = createBaguaSealMaterial();
  const baguaInst = new THREE.InstancedMesh(baguaGeo, baguaMat, VFX_BAGUA_POOL_SIZE);
  baguaInst.name = 'vfx-bagua-seals';
  baguaInst.frustumCulled = false;
  baguaInst.layers.set(2);
  baguaInst.count = 0;
  baguaInst.visible = false;
  group.add(baguaInst);

  const allocBagua = (): BaguaSlot => {
    let oldestIdx = 0;
    let oldestProg = -1;
    for (let i = 0; i < baguaSlots.length; i += 1) {
      const s = baguaSlots[i]!;
      if (!s.active) return s;
      const p = s.duration > 0 ? s.age / s.duration : 1;
      if (p > oldestProg) {
        oldestProg = p;
        oldestIdx = i;
      }
    }
    return baguaSlots[oldestIdx]!;
  };

  // =========================================================================
  // 7. Instanced Cyan-White Dash Streaks (1 DC)
  // =========================================================================
  const dsSlots: DashStreakSlot[] = [];
  for (let i = 0; i < VFX_DASH_STREAK_POOL_SIZE; i += 1) {
    dsSlots.push({
      active: false,
      age: 0,
      duration: 0.18,
      x: 0,
      y: 0,
      z: 0,
      quat: new THREE.Quaternion(),
      length: 2.6,
      width: 0.6,
    });
  }
  const dsGeo = createCrossedStreakGeometry();
  const dsAlphaArr = new Float32Array(VFX_DASH_STREAK_POOL_SIZE);
  const dsAlphaAttr = new THREE.InstancedBufferAttribute(dsAlphaArr, 1);
  dsAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  dsGeo.setAttribute('aAlpha', dsAlphaAttr);

  const dsMat = createDashStreakMaterial();
  const dsInst = new THREE.InstancedMesh(dsGeo, dsMat, VFX_DASH_STREAK_POOL_SIZE);
  dsInst.name = 'vfx-dash-streaks';
  dsInst.frustumCulled = false;
  dsInst.layers.set(2);
  dsInst.count = 0;
  dsInst.visible = false;
  group.add(dsInst);

  const allocDashStreak = (): DashStreakSlot => {
    let oldestIdx = 0;
    let oldestProg = -1;
    for (let i = 0; i < dsSlots.length; i += 1) {
      const s = dsSlots[i]!;
      if (!s.active) return s;
      const p = s.duration > 0 ? s.age / s.duration : 1;
      if (p > oldestProg) {
        oldestProg = p;
        oldestIdx = i;
      }
    }
    return dsSlots[oldestIdx]!;
  };

  // =========================================================================
  // 8. Instanced Snow Footprints (1 DC, non-HDR, never blooms)
  // =========================================================================
  const fpSlots: FootprintSlot[] = [];
  for (let i = 0; i < VFX_FOOTPRINT_POOL_SIZE; i += 1) {
    fpSlots.push({
      active: false,
      age: 0,
      duration: 1.4,
      x: 0,
      z: 0,
      facingRad: 0,
    });
  }
  const fpGeo = new THREE.PlaneGeometry(0.18, 0.30);
  const fpAlphaArr = new Float32Array(VFX_FOOTPRINT_POOL_SIZE);
  const fpAlphaAttr = new THREE.InstancedBufferAttribute(fpAlphaArr, 1);
  fpAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  fpGeo.setAttribute('aAlpha', fpAlphaAttr);

  const fpMat = createFootprintMaterial();
  const fpInst = new THREE.InstancedMesh(fpGeo, fpMat, VFX_FOOTPRINT_POOL_SIZE);
  fpInst.name = 'vfx-footprints';
  fpInst.frustumCulled = false;
  fpInst.layers.set(2);
  fpInst.count = 0;
  fpInst.visible = false;
  group.add(fpInst);

  const allocFootprint = (): FootprintSlot => {
    let oldestIdx = 0;
    let oldestProg = -1;
    for (let i = 0; i < fpSlots.length; i += 1) {
      const s = fpSlots[i]!;
      if (!s.active) return s;
      const p = s.duration > 0 ? s.age / s.duration : 1;
      if (p > oldestProg) {
        oldestProg = p;
        oldestIdx = i;
      }
    }
    return fpSlots[oldestIdx]!;
  };

  // =========================================================================
  // 9. Instanced Icy Whirlwind Funnel (1 DC, cap 4)
  // =========================================================================
  const wwSlots: WhirlwindSlot[] = [];
  for (let i = 0; i < VFX_WHIRLWIND_POOL_SIZE; i += 1) {
    wwSlots.push({
      active: false,
      age: 0,
      duration: 0.5,
      x: 0,
      z: 0,
      scaleStart: 0.85,
      scaleEnd: 1.35,
      intensity: 1,
      seed: 0,
      trackObject: null,
    });
  }
  const wwGeo = new THREE.CylinderGeometry(1.55, 0.65, 2.75, 28, 10, true);
  wwGeo.translate(0, 1.375, 0);
  const wwParamsArr = new Float32Array(VFX_WHIRLWIND_POOL_SIZE * 4);
  const wwColArr = new Float32Array(VFX_WHIRLWIND_POOL_SIZE * 3);
  const wwParamsAttr = new THREE.InstancedBufferAttribute(wwParamsArr, 4);
  wwParamsAttr.setUsage(THREE.DynamicDrawUsage);
  const wwColAttr = new THREE.InstancedBufferAttribute(wwColArr, 3);
  wwColAttr.setUsage(THREE.DynamicDrawUsage);
  wwGeo.setAttribute('aParams', wwParamsAttr);
  wwGeo.setAttribute('aColor', wwColAttr);
  const wwMat = createWhirlwindMaterial();
  const wwInst = new THREE.InstancedMesh(wwGeo, wwMat, VFX_WHIRLWIND_POOL_SIZE);
  wwInst.name = 'vfx-whirlwinds';
  wwInst.frustumCulled = false;
  wwInst.layers.set(2);
  wwInst.count = 0;
  wwInst.visible = false;
  group.add(wwInst);

  const allocWhirlwind = (): WhirlwindSlot => {
    let oldestIdx = 0;
    let oldestProg = -1;
    for (let i = 0; i < wwSlots.length; i += 1) {
      const s = wwSlots[i]!;
      if (!s.active) return s;
      const p = s.duration > 0 ? s.age / s.duration : 1;
      if (p > oldestProg) {
        oldestProg = p;
        oldestIdx = i;
      }
    }
    return wwSlots[oldestIdx]!;
  };

  // =========================================================================
  // 10. Pooled 3D Zigzag Crossed-Ribbon Lightning Bolts (1 DC, cap 8) + Flash
  // =========================================================================
  const lSlots: LightningSlot[] = [];
  for (let i = 0; i < VFX_LIGHTNING_POOL_SIZE; i += 1) {
    lSlots.push({ active: false, age: 0, duration: 0.36 });
  }
  const lPosArr = new Float32Array(VFX_LIGHTNING_POOL_SIZE * LIGHTNING_VERTS_PER_SLOT * 3);
  const lSlotIndexArr = new Float32Array(VFX_LIGHTNING_POOL_SIZE * LIGHTNING_VERTS_PER_SLOT);
  const lRibbonUvArr = new Float32Array(VFX_LIGHTNING_POOL_SIZE * LIGHTNING_VERTS_PER_SLOT * 2);
  const lIndices = new Uint16Array(VFX_LIGHTNING_POOL_SIZE * LIGHTNING_INDICES_PER_SLOT);
  for (let slotIdx = 0; slotIdx < VFX_LIGHTNING_POOL_SIZE; slotIdx += 1) {
    const vBase = slotIdx * LIGHTNING_VERTS_PER_SLOT;
    const iBase = slotIdx * LIGHTNING_INDICES_PER_SLOT;
    for (let seg = 0; seg < LIGHTNING_SEGMENTS; seg += 1) {
      const u0 = seg / LIGHTNING_SEGMENTS;
      const u1 = (seg + 1) / LIGHTNING_SEGMENTS;
      for (let cross = 0; cross < 2; cross += 1) {
        const sv = vBase + (seg * 2 + cross) * 4;
        const si = iBase + (seg * 2 + cross) * 6;
        lSlotIndexArr[sv] = slotIdx;
        lSlotIndexArr[sv + 1] = slotIdx;
        lSlotIndexArr[sv + 2] = slotIdx;
        lSlotIndexArr[sv + 3] = slotIdx;
        lRibbonUvArr[sv * 2] = -1;
        lRibbonUvArr[sv * 2 + 1] = u0;
        lRibbonUvArr[(sv + 1) * 2] = 1;
        lRibbonUvArr[(sv + 1) * 2 + 1] = u0;
        lRibbonUvArr[(sv + 2) * 2] = -1;
        lRibbonUvArr[(sv + 2) * 2 + 1] = u1;
        lRibbonUvArr[(sv + 3) * 2] = 1;
        lRibbonUvArr[(sv + 3) * 2 + 1] = u1;
        lIndices[si] = sv;
        lIndices[si + 1] = sv + 1;
        lIndices[si + 2] = sv + 2;
        lIndices[si + 3] = sv + 2;
        lIndices[si + 4] = sv + 1;
        lIndices[si + 5] = sv + 3;
      }
    }
  }
  const lGeo = new THREE.BufferGeometry();
  const lPosAttr = new THREE.BufferAttribute(lPosArr, 3);
  lPosAttr.setUsage(THREE.DynamicDrawUsage);
  lGeo.setAttribute('position', lPosAttr);
  lGeo.setAttribute('aSlotIndex', new THREE.BufferAttribute(lSlotIndexArr, 1));
  lGeo.setAttribute('aRibbonUv', new THREE.BufferAttribute(lRibbonUvArr, 2));
  lGeo.setIndex(new THREE.BufferAttribute(lIndices, 1));
  const lMat = createLightningBoltMaterial(VFX_LIGHTNING_POOL_SIZE);
  const lMesh = new THREE.Mesh(lGeo, lMat);
  lMesh.name = 'vfx-lightning-bolts';
  lMesh.frustumCulled = false;
  lMesh.layers.set(2);
  lMesh.visible = false;
  group.add(lMesh);

  let nextLightningCursor = 0;
  const _lPtsX = new Float32Array(LIGHTNING_SEGMENTS + 1);
  const _lPtsY = new Float32Array(LIGHTNING_SEGMENTS + 1);
  const _lPtsZ = new Float32Array(LIGHTNING_SEGMENTS + 1);

  const allocLightningSlotIndex = (): number => {
    for (let i = 0; i < lSlots.length; i += 1) {
      if (!lSlots[i]!.active) return i;
    }
    const idx = nextLightningCursor % VFX_LIGHTNING_POOL_SIZE;
    nextLightningCursor = (nextLightningCursor + 1) % VFX_LIGHTNING_POOL_SIZE;
    return idx;
  };

  let screenFlashAge = 0;
  const screenFlashDuration = 0.34;
  let screenFlashActive = false;
  const flashGeo = new THREE.PlaneGeometry(2, 2);
  const flashMat = createScreenFlashMaterial();
  const flashMesh = new THREE.Mesh(flashGeo, flashMat);
  flashMesh.name = 'vfx-lightning-screen-flash';
  flashMesh.frustumCulled = false;
  flashMesh.renderOrder = 999;
  flashMesh.layers.set(0);
  flashMesh.visible = false;
  group.add(flashMesh);

  // =========================================================================
  // 11. Instanced Golden Ground Cracks (1 DC, cap 4, fades 1.0s)
  // =========================================================================
  const crackSlots: GroundCrackSlot[] = [];
  for (let i = 0; i < VFX_GROUND_CRACK_POOL_SIZE; i += 1) {
    crackSlots.push({
      active: false,
      age: 0,
      duration: 1.0,
      x: 0,
      z: 0,
      scale: 2.5,
      yaw: 0,
      seed: 0,
      intensity: 1,
    });
  }
  const crackGeo = new THREE.PlaneGeometry(2, 2);
  const crackParamsArr = new Float32Array(VFX_GROUND_CRACK_POOL_SIZE * 4);
  const crackColArr = new Float32Array(VFX_GROUND_CRACK_POOL_SIZE * 3);
  const crackParamsAttr = new THREE.InstancedBufferAttribute(crackParamsArr, 4);
  crackParamsAttr.setUsage(THREE.DynamicDrawUsage);
  const crackColAttr = new THREE.InstancedBufferAttribute(crackColArr, 3);
  crackColAttr.setUsage(THREE.DynamicDrawUsage);
  crackGeo.setAttribute('aParams', crackParamsAttr);
  crackGeo.setAttribute('aColor', crackColAttr);
  const crackMat = createGroundCrackMaterial();
  const crackInst = new THREE.InstancedMesh(crackGeo, crackMat, VFX_GROUND_CRACK_POOL_SIZE);
  crackInst.name = 'vfx-ground-cracks';
  crackInst.frustumCulled = false;
  crackInst.layers.set(2);
  crackInst.count = 0;
  crackInst.visible = false;
  group.add(crackInst);

  const allocGroundCrack = (): GroundCrackSlot => {
    let oldestIdx = 0;
    let oldestProg = -1;
    for (let i = 0; i < crackSlots.length; i += 1) {
      const s = crackSlots[i]!;
      if (!s.active) return s;
      const p = s.duration > 0 ? s.age / s.duration : 1;
      if (p > oldestProg) {
        oldestProg = p;
        oldestIdx = i;
      }
    }
    return crackSlots[oldestIdx]!;
  };

  // Warmup state (pre-compiles shaders during initial render without counting as active VFX)
  let warmupFrames = 0;
  const hiddenMat = new THREE.Matrix4().compose(
    new THREE.Vector3(0, -100, 0),
    new THREE.Quaternion(),
    new THREE.Vector3(0.0001, 0.0001, 0.0001)
  );

  const spawnParticle = (opts: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    gravity?: number;
    drag?: number;
    duration: number;
    sizeStart: number;
    sizeEnd: number;
    r: number;
    g: number;
    b: number;
    alphaMax?: number;
    kind: number;
    swirlCx?: number;
    swirlCz?: number;
    swirlOmega?: number;
  }): void => {
    const s = allocParticle();
    s.active = true;
    s.age = 0;
    s.duration = Math.max(0.04, opts.duration);
    s.x = opts.x;
    s.y = opts.y;
    s.z = opts.z;
    s.vx = opts.vx;
    s.vy = opts.vy;
    s.vz = opts.vz;
    s.gravity = opts.gravity ?? 0;
    s.drag = opts.drag ?? 1.5;
    s.sizeStart = opts.sizeStart;
    s.sizeEnd = opts.sizeEnd;
    s.r = opts.r;
    s.g = opts.g;
    s.b = opts.b;
    s.alphaMax = opts.alphaMax ?? 1.0;
    s.kind = opts.kind;
    s.swirlCx = opts.swirlCx ?? 0;
    s.swirlCz = opts.swirlCz ?? 0;
    s.swirlOmega = opts.swirlOmega ?? 0;
  };

  const spawnSnowDust = (x: number, y: number, z: number, count: number, speedScale = 1): void => {
    _tmpColor.setHex(PALETTE.snowTint);
    const r = _tmpColor.r * 0.92;
    const g = _tmpColor.g * 0.94;
    const b = _tmpColor.b * 0.98;
    for (let i = 0; i < count; i += 1) {
      const ang = rand() * Math.PI * 2;
      const spd = (0.7 + rand() * 1.4) * speedScale;
      spawnParticle({
        x: x + Math.cos(ang) * (0.08 + rand() * 0.14),
        y: y + 0.05 + rand() * 0.08,
        z: z + Math.sin(ang) * (0.08 + rand() * 0.14),
        vx: Math.cos(ang) * spd,
        vy: (0.45 + rand() * 0.85) * speedScale,
        vz: Math.sin(ang) * spd,
        gravity: 2.2,
        drag: 3.8,
        duration: 0.28 + rand() * 0.16,
        sizeStart: 0.24 + rand() * 0.14,
        sizeEnd: 0.44 + rand() * 0.18,
        r,
        g,
        b,
        alphaMax: 0.62,
        kind: 0,
      });
    }
  };

  // 16f Kinh Công sprint dust: per-fighter emission accumulators (index = fighter id), no per-frame allocation.
  const KINH_CONG_DUST_RATE_PER_FOOT = 7; // puffs / second / foot at full intensity
  const kinhCongDustAcc: number[] = [];
  const emitKinhCongPuff = (x: number, z: number, fwdX: number, fwdZ: number, side: number): void => {
    _tmpColor.setHex(0x8a7f72);
    const sx = -fwdZ * side; // lateral axis (perpendicular to facing)
    const sz = fwdX * side;
    const back = 0.5 + rand() * 0.5;
    const out = 0.12 + rand() * 0.22;
    spawnParticle({
      x: x - fwdX * 0.25 + sx * 0.16,
      y: groundY(x, z) + 0.07 + rand() * 0.06,
      z: z - fwdZ * 0.25 + sz * 0.16,
      vx: -fwdX * back + sx * out,
      vy: 0.12 + rand() * 0.16,
      vz: -fwdZ * back + sz * out,
      gravity: 0,
      drag: 2.4,
      duration: 0.6 + rand() * 0.4,
      sizeStart: 0.3 + rand() * 0.12,
      sizeEnd: 0.85 + rand() * 0.3,
      r: _tmpColor.r,
      g: _tmpColor.g,
      b: _tmpColor.b,
      alphaMax: 0.58,
      kind: 0,
    });
  };

  // =========================================================================
  // 12. Pooled Ground Energy Spikes for Đao Khách F2 (1 DC, no shadows)
  // =========================================================================
  interface SpikeSlot {
    active: boolean;
    age: number;
    delay: number;
    duration: number;
    x: number;
    z: number;
    radius: number;
    height: number;
    yaw: number;
    tilt: number;
  }
  const spikeSlots: SpikeSlot[] = [];
  for (let i = 0; i < VFX_SPIKE_POOL_SIZE; i += 1) {
    spikeSlots.push({ active: false, age: 0, delay: 0, duration: 0.45, x: 0, z: 0, radius: 0.22, height: 1.0, yaw: 0, tilt: 0.15 });
  }
  const spikeGeo = new THREE.ConeGeometry(1, 1, 5, 1);
  spikeGeo.translate(0, 0.5, 0);
  {
    const sPos = spikeGeo.getAttribute('position');
    const cols = new Float32Array(sPos.count * 3);
    for (let i = 0; i < sPos.count; i += 1) {
      const py = sPos.getY(i); // 0 base (bright gold) -> 1 tip (blood red)
      cols[i * 3 + 0] = 2.6 - 0.5 * py;
      cols[i * 3 + 1] = 1.8 * (1 - py * 0.88);
      cols[i * 3 + 2] = 0.22 * (1 - py);
    }
    spikeGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  }
  const spikeMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.9 * initialVfxIntensity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const unsubVfxIntensity = onVfxIntensityChange((next) => {
    spikeMat.opacity = 0.9 * next;
  });
  const spikeInst = new THREE.InstancedMesh(spikeGeo, spikeMat, VFX_SPIKE_POOL_SIZE);
  spikeInst.name = 'vfx-ground-spikes';
  spikeInst.frustumCulled = false;
  spikeInst.castShadow = false;
  spikeInst.receiveShadow = false;
  spikeInst.layers.set(2);
  spikeInst.count = 0;
  spikeInst.visible = false;
  group.add(spikeInst);
  let spikeCursor = 0;
  const allocSpike = (): SpikeSlot => {
    for (let i = 0; i < spikeSlots.length; i += 1) {
      const idx = (spikeCursor + i) % spikeSlots.length;
      if (!spikeSlots[idx]!.active) {
        spikeCursor = idx + 1;
        return spikeSlots[idx]!;
      }
    }
    const slot = spikeSlots[spikeCursor % spikeSlots.length]!;
    spikeCursor += 1;
    return slot;
  };

  // =========================================================================
  // 13. Pooled Translucent Poison Mist Sprites for Bạo Độc (1 DC, cap 36)
  // =========================================================================
  const mistSlots: PoisonMistSlot[] = [];
  for (let i = 0; i < VFX_POISON_MIST_POOL_SIZE; i += 1) {
    mistSlots.push({
      active: false,
      age: 0,
      duration: 1.0,
      x: 0,
      y: 0.04,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      scaleStart: 1,
      scaleEnd: 1,
      kind: 0,
      opacity: 0.4,
      r: 0.3,
      g: 0.82,
      b: 0.32,
      seed: 0,
    });
  }
  const mistGeo = new THREE.PlaneGeometry(2, 2);
  const mistParamsArr = new Float32Array(VFX_POISON_MIST_POOL_SIZE * 4);
  const mistColArr = new Float32Array(VFX_POISON_MIST_POOL_SIZE * 3);
  const mistParamsAttr = new THREE.InstancedBufferAttribute(mistParamsArr, 4);
  mistParamsAttr.setUsage(THREE.DynamicDrawUsage);
  const mistColAttr = new THREE.InstancedBufferAttribute(mistColArr, 3);
  mistColAttr.setUsage(THREE.DynamicDrawUsage);
  mistGeo.setAttribute('aParams', mistParamsAttr);
  mistGeo.setAttribute('aColor', mistColAttr);
  const mistMat = createPoisonMistMaterial();
  const mistInst = new THREE.InstancedMesh(mistGeo, mistMat, VFX_POISON_MIST_POOL_SIZE);
  mistInst.name = 'vfx-poison-mist';
  mistInst.frustumCulled = false;
  mistInst.layers.set(2);
  mistInst.count = 0;
  mistInst.visible = false;
  mistInst.renderOrder = 5;
  group.add(mistInst);
  const allocMist = (): PoisonMistSlot => {
    let oldestIdx = 0;
    let oldestProg = -1;
    for (let i = 0; i < mistSlots.length; i += 1) {
      const s = mistSlots[i]!;
      if (!s.active) return s;
      const p = s.duration > 0 ? s.age / s.duration : 1;
      if (p > oldestProg) {
        oldestProg = p;
        oldestIdx = i;
      }
    }
    return mistSlots[oldestIdx]!;
  };

  // =========================================================================
  // 14. Pooled Red Fire-Dust Aura for 13l Rage (Nộ) (1 DC, cap 10 fighters)
  // =========================================================================
  interface RageActorSlot {
    active: boolean;
    fighterId: number;
    x: number;
    z: number;
    opacityScale: number;
    clock: number;
    seed: number;
  }
  const rageSlots: RageActorSlot[] = [];
  for (let i = 0; i < maxActors; i += 1) {
    rageSlots.push({ active: false, fighterId: -1, x: 0, z: 0, opacityScale: 1, clock: 0, seed: 0 });
  }
  const rageGeo = new THREE.PlaneGeometry(2, 2);
  const rageParamsArr = new Float32Array(ragePoolSize * 4);
  const rageColArr = new Float32Array(ragePoolSize * 3);
  const rageParamsAttr = new THREE.InstancedBufferAttribute(rageParamsArr, 4);
  rageParamsAttr.setUsage(THREE.DynamicDrawUsage);
  const rageColAttr = new THREE.InstancedBufferAttribute(rageColArr, 3);
  rageColAttr.setUsage(THREE.DynamicDrawUsage);
  rageGeo.setAttribute('aParams', rageParamsAttr);
  rageGeo.setAttribute('aColor', rageColAttr);
  const rageMat = createRageAuraMaterial();
  const rageInst = new THREE.InstancedMesh(rageGeo, rageMat, ragePoolSize);
  rageInst.name = 'vfx-rage-aura';
  rageInst.frustumCulled = false;
  rageInst.layers.set(2);
  rageInst.count = 0;
  rageInst.visible = false;
  rageInst.renderOrder = 5;
  group.add(rageInst);

  // =========================================================================
  // 14b. Pooled Cyan Speed-Streak Aura for Ninja Tốc Kích (14h)
  // =========================================================================
  interface TocKichActorSlot {
    active: boolean;
    fighterId: number;
    x: number;
    z: number;
    facing: number;
    opacityScale: number;
    clock: number;
    seed: number;
  }
  const tocKichSlots: TocKichActorSlot[] = [];
  for (let i = 0; i < maxActors; i += 1) {
    tocKichSlots.push({ active: false, fighterId: -1, x: 0, z: 0, facing: 0, opacityScale: 1, clock: 0, seed: 0 });
  }
  const tocKichGeo = new THREE.PlaneGeometry(2, 2);
  const tocKichParamsArr = new Float32Array(tocKichPoolSize * 4);
  const tocKichColArr = new Float32Array(tocKichPoolSize * 3);
  const tocKichParamsAttr = new THREE.InstancedBufferAttribute(tocKichParamsArr, 4);
  tocKichParamsAttr.setUsage(THREE.DynamicDrawUsage);
  const tocKichColAttr = new THREE.InstancedBufferAttribute(tocKichColArr, 3);
  tocKichColAttr.setUsage(THREE.DynamicDrawUsage);
  tocKichGeo.setAttribute('aParams', tocKichParamsAttr);
  tocKichGeo.setAttribute('aColor', tocKichColAttr);
  const tocKichMat = createRageAuraMaterial();
  const tocKichInst = new THREE.InstancedMesh(tocKichGeo, tocKichMat, tocKichPoolSize);
  tocKichInst.name = 'vfx-toc-kich';
  tocKichInst.frustumCulled = false;
  tocKichInst.layers.set(2);
  tocKichInst.count = 0;
  tocKichInst.visible = false;
  tocKichInst.renderOrder = 5;
  group.add(tocKichInst);

  // =========================================================================
  // 15. Pooled Team & Tier Aura for Thế Lực Chiến (1 DC, up to maxActors)
  // =========================================================================
  interface TeamAuraActorSlot {
    active: boolean;
    fighterId: number;
    x: number;
    z: number;
    teamId: TeamId;
    tier: FighterTier;
    opacityScale: number;
    scale: number;
    clock: number;
    seed: number;
  }
  const teamAuraSlots: TeamAuraActorSlot[] = [];
  for (let i = 0; i < maxActors; i += 1) {
    teamAuraSlots.push({
      active: false,
      fighterId: -1,
      x: 0,
      z: 0,
      teamId: 0,
      tier: 'normal',
      opacityScale: 1,
      scale: 1,
      clock: 0,
      seed: 0,
    });
  }
  const teamAuraGeo = new THREE.PlaneGeometry(2, 2);
  const teamAuraParamsArr = new Float32Array(teamAuraPoolSize * 4);
  const teamAuraColArr = new Float32Array(teamAuraPoolSize * 3);
  const teamAuraParamsAttr = new THREE.InstancedBufferAttribute(teamAuraParamsArr, 4);
  teamAuraParamsAttr.setUsage(THREE.DynamicDrawUsage);
  const teamAuraColAttr = new THREE.InstancedBufferAttribute(teamAuraColArr, 3);
  teamAuraColAttr.setUsage(THREE.DynamicDrawUsage);
  teamAuraGeo.setAttribute('aParams', teamAuraParamsAttr);
  teamAuraGeo.setAttribute('aColor', teamAuraColAttr);
  const teamAuraMat = createTeamAuraMaterial();
  const teamAuraInst = new THREE.InstancedMesh(teamAuraGeo, teamAuraMat, teamAuraPoolSize);
  teamAuraInst.name = 'vfx-team-aura';
  teamAuraInst.frustumCulled = false;
  teamAuraInst.layers.set(2);
  teamAuraInst.count = 0;
  teamAuraInst.visible = false;
  teamAuraInst.renderOrder = 4;
  group.add(teamAuraInst);
  let lastTeamAuraOut = 0;

  let lastActiveParticles = 0;
  let lastActiveEffects = 0;

  const computeCounts = (): VfxStatsSnapshot => {
    let pCount = 0;
    for (const s of pSlots) if (s.active) pCount += 1;
    let rCount = 0;
    for (const s of rSlots) if (s.active) rCount += 1;
    let pilCount = 0;
    for (const s of pilSlots) if (s.active) pilCount += 1;
    let bagCount = 0;
    for (const s of baguaSlots) if (s.active) bagCount += 1;
    let dsCount = 0;
    for (const s of dsSlots) if (s.active) dsCount += 1;
    let fpCount = 0;
    for (const s of fpSlots) if (s.active) fpCount += 1;
    let wwCount = 0;
    for (const s of wwSlots) if (s.active) wwCount += 1;
    let lCount = 0;
    for (const s of lSlots) if (s.active) lCount += 1;
    let crackCount = 0;
    for (const s of crackSlots) if (s.active) crackCount += 1;
    let spikeCount = 0;
    for (const s of spikeSlots) if (s.active) spikeCount += 1;
    let mistCount = 0;
    for (const s of mistSlots) if (s.active) mistCount += 1;
    let rageCount = 0;
    const rageSpritesPerSlot = secondaryFx ? VFX_RAGE_SPRITES_PER_ACTOR : 1;
    for (const s of rageSlots) if (s.active) rageCount += rageSpritesPerSlot;
    let tocKichCount = 0;
    const tocKichSpritesPerSlot = secondaryFx ? VFX_TOC_KICH_SPRITES_PER_ACTOR : 1;
    for (const s of tocKichSlots) if (s.active) tocKichCount += tocKichSpritesPerSlot;
    const teamAuraCount = lastTeamAuraOut;
    const aftCount = afterimages.getActiveCount();
    let btCount = 0;
    let drCount = 0;
    for (let i = 0; i < bladeTrails.length; i += 1) {
      if (bladeTrails[i]!.isActive()) btCount += 1;
      if (dashRibbons[i]!.isActive()) drCount += 1;
    }
    const activeEffects =
      aftCount +
      rCount +
      pilCount +
      bagCount +
      dsCount +
      fpCount +
      wwCount +
      lCount +
      crackCount +
      spikeCount +
      mistCount +
      rageCount +
      tocKichCount +
      teamAuraCount +
      btCount +
      drCount +
      (pCount > 0 ? 1 : 0);

    lastActiveParticles = pCount;
    lastActiveEffects = activeEffects;
    setVfxDebugTelemetry(activeEffects, pCount);

    return {
      activeEffects,
      activeParticles: pCount,
      particles: pCount,
      afterimages: aftCount,
      rings: rCount,
      pillars: pilCount,
      baguaSeals: bagCount,
      dashStreaks: dsCount,
      footprints: fpCount,
      whirlwinds: wwCount,
      lightningBolts: lCount,
      groundCracks: crackCount,
      poisonMists: mistCount,
      rageAuras: rageCount,
      tocKichAuras: tocKichCount,
      teamAuras: teamAuraCount,
      bladeTrails: btCount,
      dashRibbons: drCount,
    };
  };

  return {
    group,
    poolCaps: {
      particles: VFX_PARTICLE_POOL_SIZE,
      afterimages: VFX_AFTERIMAGE_POOL_SIZE,
      rings: VFX_RING_POOL_SIZE,
      pillars: VFX_PILLAR_POOL_SIZE,
      baguaSeals: VFX_BAGUA_POOL_SIZE,
      dashStreaks: VFX_DASH_STREAK_POOL_SIZE,
      footprints: VFX_FOOTPRINT_POOL_SIZE,
      whirlwinds: VFX_WHIRLWIND_POOL_SIZE,
      lightningBolts: VFX_LIGHTNING_POOL_SIZE,
      groundCracks: VFX_GROUND_CRACK_POOL_SIZE,
      poisonMists: VFX_POISON_MIST_POOL_SIZE,
      rageAuras: ragePoolSize,
      tocKichAuras: tocKichPoolSize,
      teamAuras: teamAuraPoolSize,
      bladeTrails: maxActors,
      dashRibbons: maxActors,
    },
    setGroundHeightFn(fn): void {
      groundHeightFn = fn;
      thienMaDragon.setGroundHeightFn(fn);
      spears.setGroundHeightFn?.(fn);
      phongLoiFx.setGroundHeightFn?.(fn);
      sword.setGroundHeightFn?.(fn);
    },
    warmup(models: readonly CharacterModelHandle[]): void {
      afterimages.warmup(models);
      warmupFrames = 2;
      rInst.setMatrixAt(0, hiddenMat);
      rInst.instanceMatrix.needsUpdate = true;
      rParamsArr[0] = 0;
      rParamsArr[1] = 0;
      rParamsArr[2] = 0;
      rParamsArr[3] = 0;
      rParamsAttr.needsUpdate = true;
      rInst.count = 1;
      rInst.visible = true;

      pilInst.setMatrixAt(0, hiddenMat);
      pilInst.instanceMatrix.needsUpdate = true;
      pilParamsArr[2] = 0;
      pilParamsAttr.needsUpdate = true;
      pilInst.count = 1;
      pilInst.visible = true;

      baguaInst.setMatrixAt(0, hiddenMat);
      baguaInst.instanceMatrix.needsUpdate = true;
      baguaParamsArr[2] = 0;
      baguaParamsAttr.needsUpdate = true;
      baguaInst.count = 1;
      baguaInst.visible = true;

      dsInst.setMatrixAt(0, hiddenMat);
      dsInst.instanceMatrix.needsUpdate = true;
      dsAlphaArr[0] = 0;
      dsAlphaAttr.needsUpdate = true;
      dsInst.count = 1;
      dsInst.visible = true;

      fpInst.setMatrixAt(0, hiddenMat);
      fpInst.instanceMatrix.needsUpdate = true;
      fpAlphaArr[0] = 0;
      fpAlphaAttr.needsUpdate = true;
      fpInst.count = 1;
      fpInst.visible = true;

      wwInst.setMatrixAt(0, hiddenMat);
      wwInst.instanceMatrix.needsUpdate = true;
      wwParamsArr[1] = 0;
      wwParamsAttr.needsUpdate = true;
      wwInst.count = 1;
      wwInst.visible = true;

      crackInst.setMatrixAt(0, hiddenMat);
      crackInst.instanceMatrix.needsUpdate = true;
      crackParamsArr[1] = 0;
      crackParamsAttr.needsUpdate = true;
      crackInst.count = 1;
      crackInst.visible = true;

      spikeInst.setMatrixAt(0, hiddenMat);
      spikeInst.instanceMatrix.needsUpdate = true;
      _tmpColor.setRGB(0, 0, 0);
      spikeInst.setColorAt(0, _tmpColor);
      if (spikeInst.instanceColor) spikeInst.instanceColor.needsUpdate = true;
      spikeInst.count = 1;
      spikeInst.visible = true;

      mistInst.setMatrixAt(0, hiddenMat);
      mistInst.instanceMatrix.needsUpdate = true;
      mistParamsArr[2] = 0;
      mistParamsAttr.needsUpdate = true;
      mistInst.count = 1;
      mistInst.visible = true;

      rageInst.setMatrixAt(0, hiddenMat);
      rageInst.instanceMatrix.needsUpdate = true;
      rageParamsArr[2] = 0;
      rageParamsAttr.needsUpdate = true;
      rageInst.count = 1;
      rageInst.visible = true;

      tocKichInst.setMatrixAt(0, hiddenMat);
      tocKichInst.instanceMatrix.needsUpdate = true;
      tocKichParamsArr[2] = 0;
      tocKichParamsAttr.needsUpdate = true;
      tocKichInst.count = 1;
      tocKichInst.visible = true;

      teamAuraInst.setMatrixAt(0, hiddenMat);
      teamAuraInst.instanceMatrix.needsUpdate = true;
      teamAuraParamsArr[2] = 0;
      teamAuraParamsAttr.needsUpdate = true;
      teamAuraInst.count = 1;
      teamAuraInst.visible = true;

      (lMat.uniforms.uSlotAlpha!.value as number[])[0] = 0;
      lMesh.visible = true;
      flashMat.uniforms.uAlpha!.value = 0;
      flashMesh.visible = true;

      pPosArr[0] = 0;
      pPosArr[1] = -100;
      pPosArr[2] = 0;
      pAlphaArr[0] = 0;
      pSizeArr[0] = 0.01;
      pPosAttr.needsUpdate = true;
      pAlphaAttr.needsUpdate = true;
      pSizeAttr.needsUpdate = true;
      pGeo.setDrawRange(0, 1);
      pPoints.visible = true;
    },
    spawnAfterimage(
      actorIdx: number,
      model: CharacterModelHandle,
      durationSeconds: number = AFTERIMAGE_DURATION
    ): void {
      if (!secondaryFx) return;
      afterimages.spawn(actorIdx, model, durationSeconds);
    },
    spawnDashStreak(
      x: number,
      y: number,
      z: number,
      dirX: number,
      dirY: number,
      dirZ: number,
      length = 2.6
    ): void {
      const slot = allocDashStreak();
      slot.active = true;
      slot.age = 0;
      slot.duration = 0.17;
      slot.x = x;
      slot.y = y;
      slot.z = z;
      _dir.set(dirX, dirY, dirZ);
      if (_dir.lengthSq() < 1e-6) {
        _dir.set(0, 0, 1);
      } else {
        _dir.normalize();
      }
      slot.quat.setFromUnitVectors(_zFwd, _dir);
      slot.length = length;
      slot.width = 0.62;
    },
    pushDashRibbonSample(actorIdx: number, centerPos: THREE.Vector3, sideHalfWidth = 0.28): void {
      if (actorIdx < 0 || actorIdx >= maxActors) return;
      const prev = _lastDashCenter[actorIdx]!;
      let perpX = 0;
      let perpZ = 1;
      if (_hasLastDashCenter[actorIdx]) {
        const dx = centerPos.x - prev.x;
        const dz = centerPos.z - prev.z;
        const len = Math.hypot(dx, dz);
        if (len > 1e-4) {
          perpX = -dz / len;
          perpZ = dx / len;
        }
      }
      prev.copy(centerPos);
      _hasLastDashCenter[actorIdx] = true;

      _dashRibBase.set(
        centerPos.x - perpX * sideHalfWidth,
        centerPos.y - 0.08,
        centerPos.z - perpZ * sideHalfWidth
      );
      _dashRibTip.set(
        centerPos.x + perpX * sideHalfWidth,
        centerPos.y + 0.08,
        centerPos.z + perpZ * sideHalfWidth
      );
      dashRibbons[actorIdx]!.addSample(_dashRibBase, _dashRibTip, 0.20);
    },
    pushBladeTrailSample(
      actorIdx: number,
      basePos: THREE.Vector3,
      tipPos: THREE.Vector3
    ): void {
      if (actorIdx < 0 || actorIdx >= maxActors) return;
      bladeTrails[actorIdx]!.addSample(basePos, tipPos, BLADE_TRAIL_MAX_AGE_SECONDS);
    },
    clearActorAttackVfx(actorIdx: number): void {
      if (actorIdx < 0 || actorIdx >= maxActors) return;
      bladeTrails[actorIdx]!.cutSmoothly(VFX_CUT_FADE_SECONDS);
      dashRibbons[actorIdx]!.cutSmoothly(VFX_CUT_FADE_SECONDS);
      _hasLastDashCenter[actorIdx] = false;
    },
    triggerHit(
      x: number,
      y: number,
      z: number,
      dirX: number,
      dirZ: number,
      crit: boolean
    ): void {
      const impactX = x - dirX * 0.20;
      const impactZ = z - dirZ * 0.20;

      const ring = allocRing();
      ring.active = true;
      ring.age = 0;
      ring.duration = crit ? 0.34 : 0.22;
      ring.x = impactX;
      ring.y = y;
      ring.z = impactZ;
      ring.scaleStart = crit ? 0.36 : 0.22;
      ring.scaleEnd = crit ? 1.48 : 0.78;
      ring.kind = crit ? 1 : 0;
      ring.billboard = true;
      ring.trackWeaponBone = null;
      if (crit) {
        ring.r = 2.75;
        ring.g = 2.15;
        ring.b = 0.65;
        ring.intensity = 1.35;
      } else {
        ring.r = 2.30;
        ring.g = 1.45;
        ring.b = 0.48;
        ring.intensity = 1.05;
      }
      ring.seed = rand() * Math.PI * 2;

      const sparkCount = crit ? 22 : 11;
      for (let i = 0; i < sparkCount; i += 1) {
        const theta = rand() * Math.PI * 2;
        const elev = (rand() - 0.25) * 1.1;
        const spd = (crit ? 3.2 : 2.1) + rand() * (crit ? 3.8 : 2.2);
        spawnParticle({
          x: impactX + (rand() - 0.5) * 0.16,
          y: y + (rand() - 0.5) * 0.20,
          z: impactZ + (rand() - 0.5) * 0.16,
          vx: Math.cos(theta) * spd - dirX * 0.8,
          vy: Math.sin(elev) * spd + 1.1,
          vz: Math.sin(theta) * spd - dirZ * 0.8,
          gravity: 5.2,
          drag: 3.0,
          duration: (crit ? 0.32 : 0.22) + rand() * 0.12,
          sizeStart: crit ? 0.26 : 0.16,
          sizeEnd: 0.04,
          r: crit ? 2.85 : 2.35,
          g: crit ? 2.20 : 1.35,
          b: crit ? 0.60 : 0.38,
          alphaMax: 1.0,
          kind: 1,
        });
      }
    },
    triggerHitFire(x: number, y: number, z: number, dirX: number, dirZ: number): void {
      const dl = Math.hypot(dirX, dirZ) || 1;
      const nx = dirX / dl;
      const nz = dirZ / dl;
      const baseAngle = Math.atan2(nz, nx);
      const impactX = x + nx * 0.24;
      const impactZ = z + nz * 0.24;

      // 1. Directional molten-orange / gold fire sparks bursting along strike direction (~0.4s)
      for (let i = 0; i < 20; i += 1) {
        const spread = (rand() - 0.5) * 1.45;
        const ang = baseAngle + spread;
        const spd = 4.4 + rand() * 4.8;
        const hotYellow = i % 3 === 0;
        spawnParticle({
          x: impactX + (rand() - 0.5) * 0.22,
          y: y + 0.06 + (rand() - 0.5) * 0.22,
          z: impactZ + (rand() - 0.5) * 0.22,
          vx: Math.cos(ang) * spd,
          vy: 1.8 + rand() * 3.0,
          vz: Math.sin(ang) * spd,
          gravity: 5.8,
          drag: 2.3,
          duration: 0.36 + rand() * 0.08,
          sizeStart: 0.36 + rand() * 0.14,
          sizeEnd: 0.06,
          r: hotYellow ? 3.85 : 3.65,
          g: hotYellow ? 1.85 : 0.88,
          b: hotYellow ? 0.16 : 0.07,
          alphaMax: 1.0,
          kind: 1,
        });
      }

      // 2. Glowing embers drifting & falling downward (~0.4s)
      for (let i = 0; i < 8; i += 1) {
        const ang = baseAngle + (rand() - 0.5) * 1.95;
        const spd = 1.6 + rand() * 2.5;
        spawnParticle({
          x: impactX + (rand() - 0.5) * 0.26,
          y: y + 0.12 + (rand() - 0.5) * 0.24,
          z: impactZ + (rand() - 0.5) * 0.26,
          vx: Math.cos(ang) * spd,
          vy: 1.2 + rand() * 1.4,
          vz: Math.sin(ang) * spd,
          gravity: 4.2,
          drag: 1.5,
          duration: 0.38 + rand() * 0.08,
          sizeStart: 0.22 + rand() * 0.08,
          sizeEnd: 0.05,
          r: 3.35,
          g: 0.62,
          b: 0.05,
          alphaMax: 1.0,
          kind: 3,
        });
      }
    },
    triggerWhirlwind(x: number, z: number, trackObject?: THREE.Object3D): void {
      const slot = allocWhirlwind();
      slot.active = true;
      slot.age = 0;
      slot.duration = 0.5;
      slot.x = x;
      slot.z = z;
      slot.scaleStart = 0.78;
      slot.scaleEnd = 1.32;
      slot.intensity = 1.15;
      slot.seed = rand() * Math.PI * 2;
      slot.trackObject = trackObject ?? null;

      // Swirling snow & cyan-white wind crystals spiraling upward around the vortex (~0.5s)
      for (let i = 0; i < 24; i += 1) {
        const ang = (i / 24) * Math.PI * 2 + rand() * 0.35;
        const rad = 0.58 + rand() * 0.68;
        const isSnowflake = i % 3 !== 0;
        spawnParticle({
          x: x + Math.cos(ang) * rad,
          y: groundY(x, z) + 0.08 + rand() * 0.55,
          z: z + Math.sin(ang) * rad,
          vx: 0,
          vy: 2.6 + rand() * 2.4,
          vz: 0,
          gravity: -0.4,
          drag: 0.9,
          duration: 0.42 + rand() * 0.12,
          sizeStart: isSnowflake ? 0.22 + rand() * 0.08 : 0.28 + rand() * 0.12,
          sizeEnd: 0.05,
          r: isSnowflake ? 1.55 : 0.88,
          g: isSnowflake ? 2.15 : 1.05,
          b: isSnowflake ? 2.75 : 1.25,
          alphaMax: isSnowflake ? 0.92 : 0.65,
          kind: isSnowflake ? 2 : 0,
          swirlCx: x,
          swirlCz: z,
          swirlOmega: 9.5 + rand() * 4.5,
        });
      }
    },
    triggerLightning(x: number, z: number, includeScreenFlash = true): void {
      const boltCount = 3 + (rand() > 0.5 ? 1 : 0);
      for (let b = 0; b < boltCount; b += 1) {
        const slotIdx = allocLightningSlotIndex();
        const slot = lSlots[slotIdx]!;
        slot.active = true;
        slot.age = 0;
        slot.duration = 0.36;

        const baseAng = (b / boltCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
        const strikeRad = 0.52 + rand() * 0.85;
        const endX = x + Math.cos(baseAng) * strikeRad;
        const endZ = z + Math.sin(baseAng) * strikeRad;
        const topX = endX + (rand() - 0.5) * 1.45;
        const topZ = endZ + (rand() - 0.5) * 1.45;
        const endGy = groundY(endX, endZ);
        const topY = endGy + 6.2 + rand() * 1.4;

        for (let seg = 0; seg <= LIGHTNING_SEGMENTS; seg += 1) {
          const u = seg / LIGHTNING_SEGMENTS;
          const midJitter = seg === 0 || seg === LIGHTNING_SEGMENTS ? 0 : Math.sin(u * Math.PI) * 0.55;
          _lPtsX[seg] = topX + (endX - topX) * u + (rand() - 0.5) * 2.1 * midJitter;
          _lPtsY[seg] = topY * (1 - u) + (endGy + 0.05) * u;
          _lPtsZ[seg] = topZ + (endZ - topZ) * u + (rand() - 0.5) * 2.1 * midJitter;
        }

        const vBase = slotIdx * LIGHTNING_VERTS_PER_SLOT;
        for (let seg = 0; seg < LIGHTNING_SEGMENTS; seg += 1) {
          const u = seg / LIGHTNING_SEGMENTS;
          const halfW = 0.15 * (1 - 0.48 * u);
          const x0 = _lPtsX[seg]!;
          const y0 = _lPtsY[seg]!;
          const z0 = _lPtsZ[seg]!;
          const x1 = _lPtsX[seg + 1]!;
          const y1 = _lPtsY[seg + 1]!;
          const z1 = _lPtsZ[seg + 1]!;
          for (let cross = 0; cross < 2; cross += 1) {
            const ox = cross === 0 ? halfW : 0;
            const oz = cross === 0 ? 0 : halfW;
            const sv = (vBase + (seg * 2 + cross) * 4) * 3;
            lPosArr[sv] = x0 - ox;
            lPosArr[sv + 1] = y0;
            lPosArr[sv + 2] = z0 - oz;
            lPosArr[sv + 3] = x0 + ox;
            lPosArr[sv + 4] = y0;
            lPosArr[sv + 5] = z0 + oz;
            lPosArr[sv + 6] = x1 - ox;
            lPosArr[sv + 7] = y1;
            lPosArr[sv + 8] = z1 - oz;
            lPosArr[sv + 9] = x1 + ox;
            lPosArr[sv + 10] = y1;
            lPosArr[sv + 11] = z1 + oz;
          }
        }
      }
      lPosAttr.needsUpdate = true;
      lMesh.visible = true;

      if (includeScreenFlash) {
        screenFlashAge = 0;
        screenFlashActive = true;
      }
    },
    triggerGroundCracks(x: number, z: number, scale = 1): void {
      const crack = allocGroundCrack();
      crack.active = true;
      crack.age = 0;
      crack.duration = 1.0;
      crack.x = x;
      crack.z = z;
      crack.scale = 2.65 * scale;
      crack.yaw = rand() * Math.PI * 2;
      crack.seed = rand() * Math.PI * 2;
      crack.intensity = 1.15;
    },
    triggerLongNham(x: number, z: number): void {
      const crack = allocGroundCrack();
      crack.active = true;
      crack.age = 0;
      crack.duration = 1.45;
      crack.x = x;
      crack.z = z;
      crack.scale = 8.2;
      crack.yaw = rand() * Math.PI * 2;
      crack.seed = rand() * Math.PI * 2;
      crack.intensity = 1.45;

      for (const [ox, oz] of [[-4.2, -4.5], [4.2, 4.5], [-4.0, 4.8], [4.0, -4.8]] as const) {
        const c = allocGroundCrack();
        c.active = true;
        c.age = 0;
        c.duration = 1.25;
        c.x = x + ox;
        c.z = z + oz;
        c.scale = 4.2;
        c.yaw = rand() * Math.PI * 2;
        c.seed = rand() * Math.PI * 2;
        c.intensity = 1.25;
      }

      const longNhamGy = groundY(x, z);
      const shock = allocRing();
      shock.active = true;
      shock.age = 0;
      shock.duration = 0.72;
      shock.x = x;
      shock.y = longNhamGy + 0.08;
      shock.z = z;
      shock.scaleStart = 1.2;
      shock.scaleEnd = 12.0;
      shock.kind = 2;
      shock.billboard = false;
      shock.trackWeaponBone = null;
      shock.r = 2.95;
      shock.g = 0.85;
      shock.b = 0.22;
      shock.intensity = 1.4;
      shock.seed = rand() * 6.28;

      const magmaPillar = allocPillar();
      magmaPillar.active = true;
      magmaPillar.age = 0;
      magmaPillar.duration = 0.82;
      magmaPillar.x = x;
      magmaPillar.y = longNhamGy + 0.04;
      magmaPillar.z = z;
      magmaPillar.radiusStart = 0.9;
      magmaPillar.radiusEnd = 3.2;
      magmaPillar.heightStart = 7.0;
      magmaPillar.heightEnd = 9.5;
      magmaPillar.kind = 1;
      magmaPillar.r = 2.95;
      magmaPillar.g = 0.92;
      magmaPillar.b = 0.18;
      magmaPillar.intensity = 1.35;
      magmaPillar.seed = rand() * 6.28;

      for (let i = 0; i < 48; i += 1) {
        const ang = rand() * Math.PI * 2;
        const rad = 1.0 + rand() * 8.5;
        const spd = 2.5 + rand() * 5.0;
        const px = x + Math.cos(ang) * rad;
        const pz = z + Math.sin(ang) * rad;
        spawnParticle({
          x: px,
          y: groundY(px, pz) + 0.25 + rand() * 0.8,
          z: pz,
          vx: Math.cos(ang) * spd * 0.55,
          vy: 4.5 + rand() * 6.5,
          vz: Math.sin(ang) * spd * 0.55,
          gravity: 5.5,
          drag: 1.6,
          duration: 0.75 + rand() * 0.55,
          sizeStart: 0.42 + rand() * 0.25,
          sizeEnd: 0.08,
          r: 2.9,
          g: i % 3 === 0 ? 1.85 : 0.78,
          b: 0.15,
          alphaMax: 0.95,
          kind: 1,
        });
      }
      screenFlashAge = 0;
      screenFlashActive = true;
    },
    triggerBangPhien(x: number, z: number, radius = 10): void {
      const bpGy = groundY(x, z);
      const outer = allocRing();
      outer.active = true;
      outer.age = 0;
      outer.duration = 0.65;
      outer.x = x;
      outer.y = bpGy + 0.08;
      outer.z = z;
      outer.scaleStart = 1.0;
      outer.scaleEnd = radius;
      outer.kind = 2;
      outer.billboard = false;
      outer.trackWeaponBone = null;
      outer.r = 0.75;
      outer.g = 2.25;
      outer.b = 2.95;
      outer.intensity = 1.45;
      outer.seed = rand() * 6.28;

      const inner = allocRing();
      inner.active = true;
      inner.age = 0;
      inner.duration = 0.50;
      inner.x = x;
      inner.y = bpGy + 0.35;
      inner.z = z;
      inner.scaleStart = 0.6;
      inner.scaleEnd = radius * 0.72;
      inner.kind = 0;
      inner.billboard = false;
      inner.trackWeaponBone = null;
      inner.r = 1.85;
      inner.g = 2.65;
      inner.b = 2.95;
      inner.intensity = 1.25;
      inner.seed = rand() * 6.28;

      const frostPillar = allocPillar();
      frostPillar.active = true;
      frostPillar.age = 0;
      frostPillar.duration = 0.68;
      frostPillar.x = x;
      frostPillar.y = bpGy + 0.04;
      frostPillar.z = z;
      frostPillar.radiusStart = 0.75;
      frostPillar.radiusEnd = 2.4;
      frostPillar.heightStart = 5.2;
      frostPillar.heightEnd = 7.4;
      frostPillar.kind = 0;
      frostPillar.r = 1.15;
      frostPillar.g = 2.35;
      frostPillar.b = 2.95;
      frostPillar.intensity = 1.25;
      frostPillar.seed = rand() * 6.28;

      for (let i = 0; i < 48; i += 1) {
        const ang = rand() * Math.PI * 2;
        const spd = 4.0 + rand() * 9.5;
        spawnParticle({
          x: x + Math.cos(ang) * (0.4 + rand() * 1.2),
          y: bpGy + 0.3 + rand() * 1.4,
          z: z + Math.sin(ang) * (0.4 + rand() * 1.2),
          vx: Math.cos(ang) * spd,
          vy: 1.5 + rand() * 4.2,
          vz: Math.sin(ang) * spd,
          gravity: 3.2,
          drag: 1.8,
          duration: 0.70 + rand() * 0.45,
          sizeStart: 0.35 + rand() * 0.22,
          sizeEnd: 0.06,
          r: 1.15,
          g: 2.35,
          b: 2.95,
          alphaMax: 0.92,
          kind: 2,
        });
      }
    },
    triggerKepRelease(x: number, z: number): void {
      // 1. Bagua (Bát Quái) ground seal
      const bagua = allocBagua();
      bagua.active = true;
      bagua.age = 0;
      bagua.duration = 0.85;
      bagua.x = x;
      bagua.z = z;
      bagua.scaleStart = 0.85;
      bagua.scaleEnd = 2.85;
      bagua.r = 2.45;
      bagua.g = 1.72;
      bagua.b = 0.42;
      bagua.intensity = 1.25;
      bagua.seed = rand() * Math.PI * 2;

      // 2. Tall layered vertical light pillars (inner white-gold core + outer cyan-gold aura)
      const kepGy = groundY(x, z);
      const corePillar = allocPillar();
      corePillar.active = true;
      corePillar.age = 0;
      corePillar.duration = 0.55;
      corePillar.x = x;
      corePillar.y = kepGy + 0.02;
      corePillar.z = z;
      corePillar.radiusStart = 0.32;
      corePillar.radiusEnd = 0.62;
      corePillar.heightStart = 5.5;
      corePillar.heightEnd = 7.4;
      corePillar.kind = 1;
      corePillar.r = 2.85;
      corePillar.g = 2.35;
      corePillar.b = 1.15;
      corePillar.intensity = 1.15;
      corePillar.seed = rand() * 6.28;

      const auraPillar = allocPillar();
      auraPillar.active = true;
      auraPillar.age = 0;
      auraPillar.duration = 0.62;
      auraPillar.x = x;
      auraPillar.y = kepGy + 0.02;
      auraPillar.z = z;
      auraPillar.radiusStart = 0.65;
      auraPillar.radiusEnd = 1.25;
      auraPillar.heightStart = 4.2;
      auraPillar.heightEnd = 6.2;
      auraPillar.kind = 1;
      auraPillar.r = 1.15;
      auraPillar.g = 2.05;
      auraPillar.b = 2.65;
      auraPillar.intensity = 0.85;
      auraPillar.seed = rand() * 6.28;

      // 3. Expanding golden shock ring
      const shock = allocRing();
      shock.active = true;
      shock.age = 0;
      shock.duration = 0.48;
      shock.x = x;
      shock.y = kepGy + 0.05;
      shock.z = z;
      shock.scaleStart = 0.5;
      shock.scaleEnd = 3.2;
      shock.kind = 2;
      shock.billboard = false;
      shock.trackWeaponBone = null;
      shock.r = 2.55;
      shock.g = 1.85;
      shock.b = 0.60;
      shock.intensity = 1.2;
      shock.seed = rand() * 6.28;

      // 4. Snowflake & blossom petal burst + golden radiance sparks (zero blood)
      for (let i = 0; i < 42; i += 1) {
        const ang = rand() * Math.PI * 2;
        const spd = 2.0 + rand() * 4.2;
        const isPetal = i % 3 === 0;
        const isGoldMote = i % 5 === 0;
        spawnParticle({
          x: x + Math.cos(ang) * (0.15 + rand() * 0.35),
          y: kepGy + 0.35 + rand() * 1.1,
          z: z + Math.sin(ang) * (0.15 + rand() * 0.35),
          vx: Math.cos(ang) * spd,
          vy: 1.8 + rand() * 3.8,
          vz: Math.sin(ang) * spd,
          gravity: isGoldMote ? 1.4 : 2.6,
          drag: 2.3,
          duration: 0.65 + rand() * 0.45,
          sizeStart: isGoldMote ? 0.24 : 0.22 + rand() * 0.14,
          sizeEnd: isGoldMote ? 0.05 : 0.14,
          r: isGoldMote ? 2.65 : isPetal ? 1.0 : 0.92,
          g: isGoldMote ? 2.05 : isPetal ? 0.91 : 0.96,
          b: isGoldMote ? 0.72 : isPetal ? 0.95 : 1.0,
          alphaMax: 0.95,
          kind: isGoldMote ? 3 : 2,
        });
      }
    },
    triggerReleaseLastHitFlash(x: number, z: number): void {
      const relGy = groundY(x, z);
      const flashRing = allocRing();
      flashRing.active = true;
      flashRing.age = 0;
      flashRing.duration = 0.32;
      flashRing.x = x;
      flashRing.y = relGy + 1.18;
      flashRing.z = z;
      flashRing.scaleStart = 0.45;
      flashRing.scaleEnd = 2.15;
      flashRing.kind = 1;
      flashRing.billboard = true;
      flashRing.trackWeaponBone = null;
      flashRing.r = 2.95;
      flashRing.g = 2.55;
      flashRing.b = 1.45;
      flashRing.intensity = 1.5;
      flashRing.seed = rand() * Math.PI * 2;

      const groundFlash = allocRing();
      groundFlash.active = true;
      groundFlash.age = 0;
      groundFlash.duration = 0.36;
      groundFlash.x = x;
      groundFlash.y = relGy + 0.08;
      groundFlash.z = z;
      groundFlash.scaleStart = 0.4;
      groundFlash.scaleEnd = 2.55;
      groundFlash.kind = 2;
      groundFlash.billboard = false;
      groundFlash.trackWeaponBone = null;
      groundFlash.r = 2.85;
      groundFlash.g = 2.35;
      groundFlash.b = 1.25;
      groundFlash.intensity = 1.35;
      groundFlash.seed = rand() * Math.PI * 2;

      for (let i = 0; i < 16; i += 1) {
        const ang = (i / 16) * Math.PI * 2 + rand() * 0.25;
        const spd = 2.6 + rand() * 3.4;
        spawnParticle({
          x: x + Math.cos(ang) * 0.14,
          y: relGy + 0.9 + rand() * 0.55,
          z: z + Math.sin(ang) * 0.14,
          vx: Math.cos(ang) * spd,
          vy: 1.4 + rand() * 2.4,
          vz: Math.sin(ang) * spd,
          gravity: 4.0,
          drag: 2.6,
          duration: 0.28 + rand() * 0.14,
          sizeStart: 0.28,
          sizeEnd: 0.05,
          r: 2.95,
          g: 2.50,
          b: 1.20,
          alphaMax: 1.0,
          kind: 1,
        });
      }
    },
    triggerSlam66(x: number, z: number): void {
      const slamGy = groundY(x, z);
      // 1. Short top-down vertical beam
      const pillar = allocPillar();
      pillar.active = true;
      pillar.age = 0;
      pillar.duration = 0.38;
      pillar.x = x;
      pillar.y = slamGy + 0.02;
      pillar.z = z;
      pillar.radiusStart = 0.28;
      pillar.radiusEnd = 0.56;
      pillar.heightStart = 3.4;
      pillar.heightEnd = 3.6;
      pillar.kind = 0;
      pillar.r = 1.65;
      pillar.g = 2.35;
      pillar.b = 2.95;
      pillar.intensity = 1.15;
      pillar.seed = rand() * 6.28;

      // 2. Expanding circular ground shockwave
      const wave = allocRing();
      wave.active = true;
      wave.age = 0;
      wave.duration = 0.44;
      wave.x = x;
      wave.y = slamGy + 0.06;
      wave.z = z;
      wave.scaleStart = 0.45;
      wave.scaleEnd = 3.15;
      wave.kind = 2;
      wave.billboard = false;
      wave.trackWeaponBone = null;
      wave.r = 1.65;
      wave.g = 2.35;
      wave.b = 3.00;
      wave.intensity = 1.15;
      wave.seed = rand() * 6.28;

      // 3. Snow dust kicked outward & upward
      spawnSnowDust(x, slamGy + 0.04, z, 20, 1.55);
    },
    triggerPhongLoiRain(owner: number, x: number, z: number, spanSeconds: number, multiplier: number): void {
      phongLoiFx.start(owner, x, z, spanSeconds, multiplier, secondaryFx);
    },
    trackPhongLoiFx(owner: number, x: number, z: number): void {
      phongLoiFx.track(owner, x, z);
    },
    triggerPhongLoiBlast(owner: number, x: number, z: number, multiplier: number): void {
      phongLoiFx.hit(owner, x, z, multiplier, secondaryFx);
    },
    cancelPhongLoiFx(owner: number): void {
      phongLoiFx.cancel(owner);
    },
    getActivePhongLoiFx(): number {
      return phongLoiFx.activeCount();
    },
    triggerLandingDust(x: number, z: number, count = 8): void {
      spawnSnowDust(x, groundY(x, z) + 0.02, z, count, 0.95);
    },
    triggerKepSparkles(x: number, z: number): void {
      const spGy = groundY(x, z);
      for (let i = 0; i < 12; i += 1) {
        const ang = (i / 12) * Math.PI * 2 + rand() * 0.4;
        const rad = 0.32 + rand() * 0.32;
        spawnParticle({
          x: x + Math.cos(ang) * rad,
          y: spGy + 0.12 + rand() * 0.25,
          z: z + Math.sin(ang) * rad,
          vx: Math.cos(ang) * 0.35,
          vy: 1.5 + rand() * 1.4,
          vz: Math.sin(ang) * 0.35,
          gravity: -0.2,
          drag: 1.2,
          duration: 0.45 + rand() * 0.22,
          sizeStart: 0.20 + rand() * 0.08,
          sizeEnd: 0.04,
          r: 2.70,
          g: 2.25,
          b: 0.65,
          alphaMax: 1.0,
          kind: 1,
        });
      }
    },
    triggerKepWindowRing(x: number, y: number, z: number, trackWeaponBone?: THREE.Object3D): void {
      const ring = allocRing();
      ring.active = true;
      ring.age = 0;
      ring.duration = 8 / SIM_TICK_RATE; // matches 8-tick kẹp window
      ring.x = x;
      ring.y = y;
      ring.z = z;
      ring.scaleStart = 0.16;
      ring.scaleEnd = 0.56;
      ring.kind = 0;
      ring.billboard = true;
      ring.trackWeaponBone = trackWeaponBone ?? null;
      ring.r = 1.65;
      ring.g = 2.45;
      ring.b = 3.00;
      ring.intensity = 1.25;
      ring.seed = rand() * 6.28;
    },
    triggerHealAura(x: number, z: number): void {
      const healGy = groundY(x, z);
      // Emerald green ground aura ring + ascending spiral cylinder + green particles
      const ring = allocRing();
      ring.active = true;
      ring.age = 0;
      ring.duration = 0.72;
      ring.x = x;
      ring.y = healGy + 0.04;
      ring.z = z;
      ring.scaleStart = 0.62;
      ring.scaleEnd = 1.15;
      ring.kind = 3;
      ring.billboard = false;
      ring.trackWeaponBone = null;
      ring.r = 0.72;
      ring.g = 2.45;
      ring.b = 1.25;
      ring.intensity = 1.0;
      ring.seed = rand() * 6.28;

      const pillar = allocPillar();
      pillar.active = true;
      pillar.age = 0;
      pillar.duration = 0.72;
      pillar.x = x;
      pillar.y = healGy + 0.03;
      pillar.z = z;
      pillar.radiusStart = 0.52;
      pillar.radiusEnd = 0.66;
      pillar.heightStart = 1.35;
      pillar.heightEnd = 1.85;
      pillar.kind = 2;
      pillar.r = 0.65;
      pillar.g = 2.35;
      pillar.b = 1.15;
      pillar.intensity = 0.75;
      pillar.seed = rand() * 6.28;

      for (let i = 0; i < 14; i += 1) {
        const ang = (i / 14) * Math.PI * 2 + rand() * 0.4;
        const rad = 0.28 + rand() * 0.35;
        spawnParticle({
          x: x + Math.cos(ang) * rad,
          y: healGy + 0.08 + rand() * 0.25,
          z: z + Math.sin(ang) * rad,
          vx: Math.cos(ang) * 0.25,
          vy: 1.35 + rand() * 1.1,
          vz: Math.sin(ang) * 0.25,
          gravity: -0.3,
          drag: 1.0,
          duration: 0.58 + rand() * 0.26,
          sizeStart: 0.18 + rand() * 0.08,
          sizeEnd: 0.05,
          r: 0.75,
          g: 2.55,
          b: 1.32,
          alphaMax: 0.95,
          kind: 3,
        });
      }
    },
    triggerBaoDocMist(x: number, z: number, radius: number, durationSeconds: number): void {
      const dur = Math.max(0.05, durationSeconds);
      const mistGy = groundY(x, z);
      // Base 3.5m soft ground mist layer (kept even when secondaryFx is off so the AoE stays readable).
      const ground = allocMist();
      ground.active = true;
      ground.age = 0;
      ground.duration = dur;
      ground.x = x;
      ground.y = mistGy + 0.04;
      ground.z = z;
      ground.vx = 0;
      ground.vy = 0;
      ground.vz = 0;
      ground.scaleStart = radius * 0.72;
      ground.scaleEnd = radius;
      ground.kind = 0;
      ground.opacity = secondaryFx ? 0.38 : 0.32;
      ground.r = 0.32;
      ground.g = 0.80;
      ground.b = 0.30;
      ground.seed = rand() * Math.PI * 2;

      if (!secondaryFx) return;

      // Soft translucent green cloud puffs filling the 3.5m radius
      const puffCount = 10;
      for (let i = 0; i < puffCount; i += 1) {
        const ang = (i / puffCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
        const radialFrac = 0.18 + rand() * 0.64;
        const dist = radius * radialFrac;
        const puff = allocMist();
        puff.active = true;
        puff.age = 0;
        puff.duration = dur;
        puff.x = x + Math.cos(ang) * dist;
        puff.y = groundY(puff.x, puff.z) + 0.35 + rand() * 0.45;
        puff.z = z + Math.sin(ang) * dist;
        puff.vx = Math.cos(ang) * (0.18 + rand() * 0.25);
        puff.vy = 0.15 + rand() * 0.25;
        puff.vz = Math.sin(ang) * (0.18 + rand() * 0.25);
        puff.scaleStart = 0.95 + rand() * 0.45;
        puff.scaleEnd = 1.45 + rand() * 0.55;
        puff.kind = 1;
        puff.opacity = 0.26 + rand() * 0.10;
        puff.r = 0.38 + rand() * 0.12;
        puff.g = 0.84 + rand() * 0.10;
        puff.b = 0.26 + rand() * 0.12;
        puff.seed = rand() * Math.PI * 2;
      }

      // Soft green dust motes rising inside the cloud, finishing before or at `dur`
      for (let i = 0; i < 14; i += 1) {
        const ang = rand() * Math.PI * 2;
        const dist = radius * Math.sqrt(rand()) * 0.88;
        const mx = x + Math.cos(ang) * dist;
        const mz = z + Math.sin(ang) * dist;
        spawnParticle({
          x: mx,
          y: groundY(mx, mz) + 0.12 + rand() * 0.65,
          z: mz,
          vx: Math.cos(ang) * (0.2 + rand() * 0.35),
          vy: 0.25 + rand() * 0.45,
          vz: Math.sin(ang) * (0.2 + rand() * 0.35),
          gravity: -0.05,
          drag: 1.5,
          duration: dur * (0.68 + rand() * 0.32),
          sizeStart: 0.42 + rand() * 0.24,
          sizeEnd: 0.68 + rand() * 0.28,
          r: 0.44,
          g: 0.86,
          b: 0.30,
          alphaMax: 0.45,
          kind: 0,
        });
      }
    },
    triggerStealthSmoke(x: number, z: number): void {
      const gy = groundY(x, z);
      const puffCount = secondaryFx ? 5 : 3;
      for (let i = 0; i < puffCount; i += 1) {
        const ang = (i / puffCount) * Math.PI * 2 + (rand() - 0.5) * 0.6;
        const dist = 0.15 + rand() * 0.38;
        const puff = allocMist();
        puff.active = true;
        puff.age = 0;
        puff.duration = 0.36 + rand() * 0.11; // strictly <= 0.47s (spec: <= 0.5s)
        puff.x = x + Math.cos(ang) * dist;
        puff.y = gy + 0.42 + rand() * 0.55;
        puff.z = z + Math.sin(ang) * dist;
        puff.vx = Math.cos(ang) * (0.45 + rand() * 0.35);
        puff.vy = 0.38 + rand() * 0.28;
        puff.vz = Math.sin(ang) * (0.45 + rand() * 0.35);
        puff.scaleStart = 0.48 + rand() * 0.2;
        puff.scaleEnd = 0.98 + rand() * 0.3;
        puff.kind = 1;
        puff.opacity = 0.34 + rand() * 0.08;
        puff.r = 0.64 + rand() * 0.12;
        puff.g = 0.69 + rand() * 0.12;
        puff.b = 0.78 + rand() * 0.1;
        puff.seed = rand() * Math.PI * 2;
      }
      if (!secondaryFx) return;
      for (let i = 0; i < 6; i += 1) {
        const ang = rand() * Math.PI * 2;
        const dist = 0.1 + rand() * 0.45;
        spawnParticle({
          x: x + Math.cos(ang) * dist,
          y: gy + 0.25 + rand() * 0.75,
          z: z + Math.sin(ang) * dist,
          vx: Math.cos(ang) * (0.5 + rand() * 0.55),
          vy: 0.3 + rand() * 0.45,
          vz: Math.sin(ang) * (0.5 + rand() * 0.55),
          gravity: -0.08,
          drag: 2.8,
          duration: 0.28 + rand() * 0.16,
          sizeStart: 0.26 + rand() * 0.14,
          sizeEnd: 0.52 + rand() * 0.2,
          r: 0.72,
          g: 0.76,
          b: 0.84,
          alphaMax: 0.42,
          kind: 0,
        });
      }
    },
    triggerIceTrail(x: number, y: number, z: number, dirX: number, dirZ: number, teamId: number): void {
      const count = secondaryFx ? 2 : 1;
      for (let i = 0; i < count; i += 1) {
        const px = -dirZ * (rand() - 0.5) * 0.55;
        const pz = dirX * (rand() - 0.5) * 0.55;
        spawnParticle({
          x: x + px,
          y: y + (rand() - 0.5) * 0.35,
          z: z + pz,
          vx: -dirX * (0.6 + rand() * 0.7) + (rand() - 0.5) * 0.4,
          vy: (rand() - 0.4) * 0.35,
          vz: -dirZ * (0.6 + rand() * 0.7) + (rand() - 0.5) * 0.4,
          gravity: -0.05,
          drag: 3.0,
          duration: 0.22 + rand() * 0.14,
          sizeStart: 0.22 + rand() * 0.1,
          sizeEnd: 0.04,
          r: teamId === 1 ? 2.35 : 0.3,
          g: teamId === 1 ? 0.45 : 0.9,
          b: teamId === 1 ? 0.35 : 2.45,
          alphaMax: 0.55,
          kind: 1,
        });
      }
    },
    triggerSkySwordImpact(x: number, z: number): void {
      const crack = allocGroundCrack();
      crack.active = true;
      crack.age = 0;
      crack.duration = 0.72;
      crack.x = x;
      crack.z = z;
      crack.scale = 3.2;
      crack.yaw = rand() * Math.PI * 2;
      crack.seed = rand() * Math.PI * 2;
      crack.intensity = 1.45;

      const r = allocRing();
      r.active = true;
      r.age = 0;
      r.duration = 0.48;
      r.x = x;
      r.y = groundY(x, z) + 0.08;
      r.z = z;
      r.scaleStart = 0.55;
      r.scaleEnd = 3.8;
      r.kind = 2;
      r.billboard = false;
      r.trackWeaponBone = null;
      r.r = 2.85;
      r.g = 2.05;
      r.b = 0.48;
      r.intensity = 1.4;
      r.seed = rand() * Math.PI * 2;
    },
    triggerIceBurst(x: number, y: number, z: number): void {
      const r = allocRing();
      r.active = true;
      r.age = 0;
      r.duration = 0.42;
      r.x = x;
      r.y = y;
      r.z = z;
      r.scaleStart = 0.35;
      r.scaleEnd = 2.05;
      r.kind = 1;
      r.billboard = true;
      r.trackWeaponBone = null;
      r.r = 0.55;
      r.g = 1.9;
      r.b = 2.65;
      r.intensity = 1.25;
      r.seed = rand() * Math.PI * 2;
      const count = secondaryFx ? 16 : 8;
      for (let i = 0; i < count; i += 1) {
        const ang = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.35;
        const spd = 2.4 + rand() * 3.4;
        spawnParticle({
          x,
          y: y + (rand() - 0.5) * 0.35,
          z,
          vx: Math.cos(ang) * spd,
          vy: 0.9 + rand() * 2.1,
          vz: Math.sin(ang) * spd,
          gravity: 4.5,
          drag: 2.2,
          duration: 0.32 + rand() * 0.2,
          sizeStart: 0.28 + rand() * 0.14,
          sizeEnd: 0.04,
          r: 0.58 + rand() * 0.25,
          g: 1.85 + rand() * 0.35,
          b: 2.75,
          alphaMax: 0.92,
          kind: 1,
        });
      }
    },
    setFighterRage(fighterId: number, x: number, z: number, active: boolean, opacityScale = 1): void {
      let match: RageActorSlot | undefined;
      let free: RageActorSlot | undefined;
      for (const s of rageSlots) {
        if (s.fighterId === fighterId) {
          match = s;
          break;
        }
        if (!s.active && !free) {
          free = s;
        }
      }
      if (!active) {
        if (match) {
          match.active = false;
          match.fighterId = -1;
        }
        return;
      }
      const slot = match ?? free ?? rageSlots[0]!;
      const activating = !slot.active || slot.fighterId !== fighterId;
      slot.active = true;
      slot.fighterId = fighterId;
      slot.x = x;
      slot.z = z;
      slot.opacityScale = Math.max(0, Math.min(1, opacityScale));
      if (activating) {
        slot.clock = 0;
        slot.seed = (fighterId + 1) * 1.618;
        if (secondaryFx) {
          for (let i = 0; i < 12; i += 1) {
            const ang = (i / 12) * Math.PI * 2 + rand() * 0.35;
            const rad = 0.28 + rand() * 0.36;
            spawnParticle({
              x: x + Math.cos(ang) * rad,
              y: groundY(x, z) + 0.18 + rand() * 0.9,
              z: z + Math.sin(ang) * rad,
              vx: Math.cos(ang) * (0.5 + rand() * 0.8),
              vy: 1.0 + rand() * 1.4,
              vz: Math.sin(ang) * (0.5 + rand() * 0.8),
              gravity: -0.25,
              drag: 1.8,
              duration: 0.45 + rand() * 0.25,
              sizeStart: 0.24 + rand() * 0.1,
              sizeEnd: 0.05,
              r: 1.35,
              g: 0.22 + rand() * 0.2,
              b: 0.06,
              alphaMax: 0.75,
              kind: 0,
            });
          }
        }
      }
    },
    setFighterTocKich(fighterId: number, x: number, z: number, facingRad: number, active: boolean, opacityScale = 1): void {
      let match: TocKichActorSlot | undefined;
      let free: TocKichActorSlot | undefined;
      for (const s of tocKichSlots) {
        if (s.fighterId === fighterId) {
          match = s;
          break;
        }
        if (!s.active && !free) {
          free = s;
        }
      }
      if (!active) {
        if (match) {
          match.active = false;
          match.fighterId = -1;
        }
        return;
      }
      const slot = match ?? free ?? tocKichSlots[0]!;
      const activating = !slot.active || slot.fighterId !== fighterId;
      slot.active = true;
      slot.fighterId = fighterId;
      slot.x = x;
      slot.z = z;
      slot.facing = facingRad;
      slot.opacityScale = Math.max(0, Math.min(1, opacityScale));
      if (activating) {
        slot.clock = 0;
        slot.seed = (fighterId + 1) * 2.236;
      }
    },
    setFighterTeamAura(
      fighterId: number,
      x: number,
      z: number,
      teamId: TeamId,
      tier: FighterTier,
      opacityScale: number,
      active: boolean,
      scale = 1
    ): void {
      let match: TeamAuraActorSlot | undefined;
      let free: TeamAuraActorSlot | undefined;
      for (const s of teamAuraSlots) {
        if (s.fighterId === fighterId) {
          match = s;
          break;
        }
        if (!s.active && !free) {
          free = s;
        }
      }
      const clampedOpacity = Math.max(0, Math.min(1, opacityScale));
      if (!active || clampedOpacity <= 0.001) {
        if (match) {
          match.active = false;
          match.fighterId = -1;
          if (!teamAuraSlots.some((s) => s.active)) lastTeamAuraOut = 0;
        }
        return;
      }
      const slot = match ?? free ?? teamAuraSlots[0]!;
      const activating = !slot.active || slot.fighterId !== fighterId;
      slot.active = true;
      slot.fighterId = fighterId;
      slot.x = x;
      slot.z = z;
      slot.teamId = teamId;
      slot.tier = tier;
      slot.opacityScale = clampedOpacity;
      slot.scale = scale;
      if (activating) {
        slot.clock = 0;
        slot.seed = (fighterId + 1) * 1.37;
      }
    },
    triggerDeathDissolve(x: number, z: number): void {
      const deadGy = groundY(x, z);
      // Gentle non-blood light motes dispersing into the air
      for (let i = 0; i < 22; i += 1) {
        const ang = rand() * Math.PI * 2;
        const rad = rand() * 0.48;
        const isGold = i % 2 === 0;
        spawnParticle({
          x: x + Math.cos(ang) * rad,
          y: deadGy + 0.25 + rand() * 1.1,
          z: z + Math.sin(ang) * rad,
          vx: Math.cos(ang) * (0.25 + rand() * 0.45),
          vy: 0.8 + rand() * 1.1,
          vz: Math.sin(ang) * (0.25 + rand() * 0.45),
          gravity: -0.15,
          drag: 1.4,
          duration: 0.85 + rand() * 0.45,
          sizeStart: 0.18 + rand() * 0.08,
          sizeEnd: 0.04,
          r: isGold ? 2.15 : 1.35,
          g: isGold ? 1.85 : 2.05,
          b: isGold ? 0.95 : 2.55,
          alphaMax: 0.85,
          kind: 3,
        });
      }
    },
    triggerFootstep(x: number, z: number, facingRad: number): void {
      const fp = allocFootprint();
      fp.active = true;
      fp.age = 0;
      fp.duration = 1.4;
      fp.x = x;
      fp.z = z;
      fp.facingRad = facingRad;

      spawnSnowDust(x, groundY(x, z) + 0.01, z, 3, 0.55);
    },
    emitKinhCongDust(fighterId: number, x: number, z: number, facingRad: number, deltaSeconds: number): void {
      if (!secondaryFx || fighterId < 0 || fighterId > 255) return;
      // Scale with the "Độ đậm hiệu ứng" setting (0.2..1.0, default 0.5 -> ~1x).
      const rate = KINH_CONG_DUST_RATE_PER_FOOT * 2 * Math.min(1, getVfxIntensity() * 2);
      while (kinhCongDustAcc.length <= fighterId) kinhCongDustAcc.push(0);
      let acc = (kinhCongDustAcc[fighterId] ?? 0) + Math.min(0.1, Math.max(0, deltaSeconds)) * rate;
      const fwdX = Math.sin(facingRad);
      const fwdZ = Math.cos(facingRad);
      while (acc >= 1) {
        acc -= 1;
        emitKinhCongPuff(x, z, fwdX, fwdZ, rand() < 0.5 ? 1 : -1);
      }
      kinhCongDustAcc[fighterId] = acc;
    },
    triggerSpearLaunch(owner, x, z, facingRad, count, colorHex, accentHex, landSeconds, targets, converge): void {
      spears.launch(owner, x, z, facingRad, count, colorHex, accentHex, landSeconds, targets, converge);
    },
    setSwordGlow(actorIdx, level, base, tip, gold): void {
      if (!secondaryFx) return;
      sword.setGlow(actorIdx, level, base, tip, gold);
    },
    triggerSwordSlash(x, y, z, dirX, dirZ, swingRad, scale, gold, bright, ground): void {
      if (!secondaryFx) return;
      sword.slash(x, y, z, dirX, dirZ, swingRad, scale, gold, bright, ground);
    },
    triggerSwordSparks(at, count, gold): void {
      sword.sparks(at, count, gold);
    },
    triggerGlint(at, size, gold): void {
      sword.glint(at, size, gold);
    },
    triggerSwordFlash(intensity, gold): void {
      if (!secondaryFx) return;
      sword.flash(intensity, gold);
    },
    triggerDaoSlash(x, y, z, dirX, dirZ, hitIndex, procGold): void {
      const swingAngles = [-0.45, 0.55, 1.35];
      const swing = swingAngles[Math.min(2, Math.max(0, hitIndex))]!;
      const scale = (hitIndex >= 2 ? 1.35 : 1.0) * (procGold ? 1.18 : 1.0);
      sword.slash(x, y, z, dirX, dirZ, swing, scale, true, procGold ? 1.15 : 0.9, false);
      if (secondaryFx) {
        _pos.set(x, y, z);
        sword.sparks(_pos, hitIndex >= 2 ? 10 : 6, true);
      }
    },
    triggerDaoSplashRing(x, z, radius = 2, procGold = false): void {
      const r = allocRing();
      r.active = true;
      r.age = 0;
      r.duration = 0.28;
      r.x = x;
      r.y = groundY(x, z) + 0.08;
      r.z = z;
      r.scaleStart = Math.max(0.4, radius * 0.35);
      r.scaleEnd = radius / 0.96;
      r.kind = 4;
      r.billboard = false;
      r.trackWeaponBone = null;
      r.r = procGold ? 2.85 : 2.35;
      r.g = procGold ? 1.85 : 1.45;
      r.b = procGold ? 0.55 : 0.42;
      r.intensity = procGold ? 1.15 : 0.95;
      r.seed = rand() * Math.PI * 2;
    },
    triggerThienMaQuangHuyet(fromX, fromZ, toX, toZ, nhietDan): void {
      const dx = toX - fromX;
      const dz = toZ - fromZ;
      const rawDist = Math.hypot(dx, dz);
      const dist = Math.max(0.8, Math.min(9.2, rawDist));
      const dirX = rawDist > 1e-4 ? dx / rawDist : 0;
      const dirZ = rawDist > 1e-4 ? dz / rawDist : 1;
      const yaw = Math.atan2(dirX, dirZ);
      const scaleBoost = 1 + Math.min(6, Math.max(0, nhietDan)) * 0.058;
      // Energy dragon weaving above the spike chain (11e).
      thienMaDragon.trigger(fromX, fromZ, fromX + dirX * dist, fromZ + dirZ * dist, scaleBoost, nhietDan, secondaryFx);

      // Primary 1: Gold -> blood-red vertical overhead crescent slash
      const tmSlashX = fromX + dirX * Math.min(1.4, dist * 0.45);
      const tmSlashZ = fromZ + dirZ * Math.min(1.4, dist * 0.45);
      sword.slash(
        tmSlashX,
        groundY(tmSlashX, tmSlashZ) + 1.4,
        tmSlashZ,
        dirX,
        dirZ,
        0,
        1.75 * scaleBoost,
        true,
        1.45,
        true,
        true
      );

      // Primary 2: Surging ground energy spike chain from caster's feet all the way to target (up to 9m)
      const spikeCount = Math.min(22, Math.max(7, Math.round(dist * 2.4)));
      for (let i = 0; i < spikeCount; i += 1) {
        const u = spikeCount > 1 ? i / (spikeCount - 1) : 1;
        const s = allocSpike();
        s.active = true;
        s.age = 0;
        s.delay = u * 0.14;
        s.duration = 0.42;
        const jitterSide = (i % 2 === 0 ? 1 : -1) * (0.06 + (rand() - 0.5) * 0.08) * (1 - u * 0.5);
        const reach = u * dist;
        s.x = fromX + dirX * reach - dirZ * jitterSide;
        s.z = fromZ + dirZ * reach + dirX * jitterSide;
        s.radius = (0.16 + 0.14 * u) * scaleBoost;
        s.height = (0.65 + 0.85 * u) * scaleBoost;
        s.yaw = yaw + (rand() - 0.5) * 0.25;
        s.tilt = 0.12 + 0.14 * (1 - u);
      }

      // Primary 3: Impact blood-gold shockwave ring at target
      const endX = fromX + dirX * dist;
      const endZ = fromZ + dirZ * dist;
      const endGy = groundY(endX, endZ);
      const ring = allocRing();
      ring.active = true;
      ring.age = 0;
      ring.duration = 0.46;
      ring.x = endX;
      ring.y = endGy + 0.06;
      ring.z = endZ;
      ring.scaleStart = 0.45;
      ring.scaleEnd = 2.65 * scaleBoost;
      ring.kind = 2;
      ring.billboard = false;
      ring.trackWeaponBone = null;
      ring.r = 2.6;
      ring.g = 0.85;
      ring.b = 0.25;
      ring.intensity = 1.4;
      ring.seed = rand() * Math.PI * 2;

      if (!secondaryFx) return;

      // Secondary: crimson-gold burst core pillar at target, chi mist clouds, and glowing embers
      const pil = allocPillar();
      pil.active = true;
      pil.age = 0;
      pil.duration = 0.36;
      pil.x = endX;
      pil.y = endGy + 0.02;
      pil.z = endZ;
      pil.radiusStart = 0.45;
      pil.radiusEnd = 0.95 * scaleBoost;
      pil.heightStart = 2.8 * scaleBoost;
      pil.heightEnd = 3.8 * scaleBoost;
      pil.r = 2.7;
      pil.g = 1.1;
      pil.b = 0.3;
      pil.intensity = 1.45;
      pil.seed = rand() * Math.PI * 2;

      // Chi clouds along wave
      for (let i = 0; i < 14; i += 1) {
        const u = i / 13;
        const ang = rand() * Math.PI * 2;
        const spd = 0.9 + rand() * 1.8;
        const cx = fromX + dirX * (dist * u) + (rand() - 0.5) * 0.35;
        const cz = fromZ + dirZ * (dist * u) + (rand() - 0.5) * 0.35;
        spawnParticle({
          x: cx,
          y: groundY(cx, cz) + 0.12 + rand() * 0.3,
          z: cz,
          vx: Math.cos(ang) * spd + dirX * 1.4,
          vy: 0.6 + rand() * 1.2,
          vz: Math.sin(ang) * spd + dirZ * 1.4,
          gravity: 0.4,
          drag: 2.2,
          duration: 0.48 + rand() * 0.28,
          sizeStart: 0.32 + rand() * 0.16,
          sizeEnd: 0.55 + rand() * 0.2,
          r: 2.0,
          g: 0.72 + rand() * 0.45,
          b: 0.2,
          alphaMax: 0.65,
          kind: 2,
        });
      }

      // Rising gold-red embers at impact & along spikes
      for (let i = 0; i < 24; i += 1) {
        const ang = rand() * Math.PI * 2;
        const spd = 1.8 + rand() * 3.6;
        const isGold = i % 3 === 0;
        spawnParticle({
          x: endX + Math.cos(ang) * (0.1 + rand() * 0.4),
          y: endGy + 0.15 + rand() * 0.85,
          z: endZ + Math.sin(ang) * (0.1 + rand() * 0.4),
          vx: Math.cos(ang) * spd,
          vy: 1.6 + rand() * 3.4,
          vz: Math.sin(ang) * spd,
          gravity: 3.2,
          drag: 1.9,
          duration: 0.42 + rand() * 0.35,
          sizeStart: 0.18 + rand() * 0.1,
          sizeEnd: 0.04,
          r: isGold ? 2.9 : 2.6,
          g: isGold ? 2.2 : 0.45,
          b: isGold ? 0.55 : 0.22,
          alphaMax: 0.95,
          kind: 3,
        });
      }
      sword.flash(0.14, true);
    },
    triggerReflect(x, z): void {
      const refGy = groundY(x, z);
      const r = allocRing();
      r.active = true;
      r.age = 0;
      r.duration = 0.32;
      r.x = x;
      r.y = refGy + 1.05;
      r.z = z;
      r.scaleStart = 0.25;
      r.scaleEnd = 1.25;
      r.kind = 1;
      r.billboard = true;
      r.trackWeaponBone = null;
      r.r = 2.75;
      r.g = 1.75;
      r.b = 0.45;
      r.intensity = 1.35;
      r.seed = rand() * Math.PI * 2;
      for (let i = 0; i < 10; i += 1) {
        const ang = (i / 10) * Math.PI * 2 + rand() * 0.3;
        const spd = 2.2 + rand() * 2.4;
        spawnParticle({
          x,
          y: refGy + 1.0 + rand() * 0.3,
          z,
          vx: Math.cos(ang) * spd,
          vy: 0.8 + rand() * 1.6,
          vz: Math.sin(ang) * spd,
          gravity: 3.6,
          drag: 2.5,
          duration: 0.28 + rand() * 0.12,
          sizeStart: 0.18,
          sizeEnd: 0.04,
          r: 2.8,
          g: 1.65,
          b: 0.45,
          alphaMax: 0.95,
          kind: 3,
        });
      }
    },
    getActiveSpears(): number {
      return spears.activeCount();
    },
    resetRound(): void {
      spears.clear();
      phongLoiFx.clear();
      sword.clear();
      afterimages.clear();
      for (let i = 0; i < bladeTrails.length; i += 1) {
        bladeTrails[i]!.clear();
        dashRibbons[i]!.clear();
        _hasLastDashCenter[i] = false;
      }
      for (const s of pSlots) s.active = false;
      for (const s of rSlots) {
        s.active = false;
        s.trackWeaponBone = null;
      }
      for (const s of pilSlots) s.active = false;
      for (const s of baguaSlots) s.active = false;
      for (const s of dsSlots) s.active = false;
      for (const s of fpSlots) s.active = false;
      for (const s of wwSlots) {
        s.active = false;
        s.trackObject = null;
      }
      for (const s of lSlots) s.active = false;
      for (const s of crackSlots) s.active = false;
      for (const s of spikeSlots) s.active = false;
      for (const s of mistSlots) s.active = false;
      for (const s of rageSlots) {
        s.active = false;
        s.fighterId = -1;
      }
      for (const s of tocKichSlots) {
        s.active = false;
        s.fighterId = -1;
      }
      for (const s of teamAuraSlots) {
        s.active = false;
        s.fighterId = -1;
      }
      lastTeamAuraOut = 0;
      screenFlashActive = false;
      screenFlashAge = 0;
      pGeo.setDrawRange(0, 0);
      pPoints.visible = false;
      rInst.count = 0;
      rInst.visible = false;
      pilInst.count = 0;
      pilInst.visible = false;
      baguaInst.count = 0;
      baguaInst.visible = false;
      dsInst.count = 0;
      dsInst.visible = false;
      fpInst.count = 0;
      fpInst.visible = false;
      wwInst.count = 0;
      wwInst.visible = false;
      crackInst.count = 0;
      crackInst.visible = false;
      spikeInst.count = 0;
      spikeInst.visible = false;
      mistInst.count = 0;
      mistInst.visible = false;
      rageInst.count = 0;
      rageInst.visible = false;
      tocKichInst.count = 0;
      tocKichInst.visible = false;
      teamAuraInst.count = 0;
      teamAuraInst.visible = false;
      lMesh.visible = false;
      flashMesh.visible = false;
      flashMat.uniforms.uAlpha!.value = 0;
      computeCounts();
    },
    update(deltaSeconds: number, camera?: THREE.Camera): void {
      const dt = Math.max(0, deltaSeconds);
      thienMaDragon.update(dt);
      if (warmupFrames > 0) {
        warmupFrames -= 1;
      }

      afterimages.update(dt);
      spears.update(dt);
      phongLoiFx.update(dt);
      sword.update(dt, camera);
      for (let i = 0; i < bladeTrails.length; i += 1) {
        bladeTrails[i]!.update(dt);
        dashRibbons[i]!.update(dt);
      }

      // Update Particles
      let pOut = 0;
      for (let i = 0; i < pSlots.length; i += 1) {
        const s = pSlots[i]!;
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          continue;
        }
        const damp = Math.exp(-s.drag * dt);
        s.vx *= damp;
        s.vz *= damp;
        s.vy = s.vy * damp - s.gravity * dt;
        s.x += s.vx * dt;
        s.y = Math.max(groundY(s.x, s.z) + 0.01, s.y + s.vy * dt);
        s.z += s.vz * dt;
        if (s.swirlOmega !== 0) {
          const rx = s.x - s.swirlCx;
          const rz = s.z - s.swirlCz;
          const angStep = s.swirlOmega * dt;
          const c = Math.cos(angStep);
          const sn = Math.sin(angStep);
          const shrink = Math.max(0.95, 1 - 0.16 * dt);
          s.x = s.swirlCx + (rx * c - rz * sn) * shrink;
          s.z = s.swirlCz + (rx * sn + rz * c) * shrink;
        }

        const prog = s.age / s.duration;
        const fade = prog < 0.15 ? prog / 0.15 : 1 - (prog - 0.15) / 0.85;
        const size = s.sizeStart + (s.sizeEnd - s.sizeStart) * prog;

        pPosArr[pOut * 3] = s.x;
        pPosArr[pOut * 3 + 1] = s.y;
        pPosArr[pOut * 3 + 2] = s.z;
        pColArr[pOut * 3] = s.r;
        pColArr[pOut * 3 + 1] = s.g;
        pColArr[pOut * 3 + 2] = s.b;
        pSizeArr[pOut] = size;
        pAlphaArr[pOut] = Math.max(0, fade) * s.alphaMax;
        pKindArr[pOut] = s.kind;
        pOut += 1;
      }
      if (pOut > 0) {
        pPosAttr.needsUpdate = true;
        pColAttr.needsUpdate = true;
        pSizeAttr.needsUpdate = true;
        pAlphaAttr.needsUpdate = true;
        pKindAttr.needsUpdate = true;
        pGeo.setDrawRange(0, pOut);
        pPoints.visible = true;
      } else if (warmupFrames === 0) {
        pGeo.setDrawRange(0, 0);
        pPoints.visible = false;
      }

      // Update Rings
      const camQuat = camera
        ? camera.quaternion
        : hasCamQuat
          ? _lastCamQuat
          : _quat.identity();
      let rOut = 0;
      for (let i = 0; i < rSlots.length; i += 1) {
        const s = rSlots[i]!;
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          s.trackWeaponBone = null;
          continue;
        }
        if (s.trackWeaponBone) {
          _pos.copy(_weaponHeadLocal).applyMatrix4(s.trackWeaponBone.matrixWorld);
          s.x = _pos.x;
          s.y = _pos.y;
          s.z = _pos.z;
        }
        const prog = s.age / s.duration;
        const sc = s.scaleStart + (s.scaleEnd - s.scaleStart) * (1 - (1 - prog) * (1 - prog));
        _pos.set(s.x, s.y, s.z);
        _scale.set(sc, sc, sc);
        _mat4.compose(_pos, s.billboard ? camQuat : _horizRot, _scale);
        rInst.setMatrixAt(rOut, _mat4);

        rParamsArr[rOut * 4] = prog;
        rParamsArr[rOut * 4 + 1] = s.kind;
        rParamsArr[rOut * 4 + 2] = s.intensity;
        rParamsArr[rOut * 4 + 3] = s.seed;
        rColArr[rOut * 3] = s.r;
        rColArr[rOut * 3 + 1] = s.g;
        rColArr[rOut * 3 + 2] = s.b;
        rOut += 1;
      }
      if (rOut > 0) {
        rInst.count = rOut;
        rInst.visible = true;
        rInst.instanceMatrix.needsUpdate = true;
        rParamsAttr.needsUpdate = true;
        rColAttr.needsUpdate = true;
      } else if (warmupFrames === 0) {
        rInst.count = 0;
        rInst.visible = false;
      }

      // Update Pillars
      let pilOut = 0;
      _quat.identity();
      for (let i = 0; i < pilSlots.length; i += 1) {
        const s = pilSlots[i]!;
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          continue;
        }
        const prog = s.age / s.duration;
        const rad = s.radiusStart + (s.radiusEnd - s.radiusStart) * prog;
        const h = s.heightStart + (s.heightEnd - s.heightStart) * prog;
        _pos.set(s.x, s.y, s.z);
        _scale.set(rad, h, rad);
        _mat4.compose(_pos, _quat, _scale);
        pilInst.setMatrixAt(pilOut, _mat4);

        pilParamsArr[pilOut * 4] = prog;
        pilParamsArr[pilOut * 4 + 1] = s.kind;
        pilParamsArr[pilOut * 4 + 2] = s.intensity;
        pilParamsArr[pilOut * 4 + 3] = s.seed;
        pilColArr[pilOut * 3] = s.r;
        pilColArr[pilOut * 3 + 1] = s.g;
        pilColArr[pilOut * 3 + 2] = s.b;
        pilOut += 1;
      }
      if (pilOut > 0) {
        pilInst.count = pilOut;
        pilInst.visible = true;
        pilInst.instanceMatrix.needsUpdate = true;
        pilParamsAttr.needsUpdate = true;
        pilColAttr.needsUpdate = true;
      } else if (warmupFrames === 0) {
        pilInst.count = 0;
        pilInst.visible = false;
      }

      // Update Bagua Seals
      let bagOut = 0;
      for (let i = 0; i < baguaSlots.length; i += 1) {
        const s = baguaSlots[i]!;
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          continue;
        }
        const prog = s.age / s.duration;
        const expand = Math.min(1, prog / 0.22);
        const ease = 1 - Math.pow(1 - expand, 3);
        const sc = s.scaleStart + (s.scaleEnd - s.scaleStart) * ease;
        _pos.set(s.x, groundY(s.x, s.z) + 0.032, s.z);
        _scale.set(sc, sc, sc);
        _mat4.compose(_pos, _horizRot, _scale);
        baguaInst.setMatrixAt(bagOut, _mat4);

        baguaParamsArr[bagOut * 4] = prog;
        baguaParamsArr[bagOut * 4 + 1] = 0;
        baguaParamsArr[bagOut * 4 + 2] = s.intensity;
        baguaParamsArr[bagOut * 4 + 3] = s.seed;
        baguaColArr[bagOut * 3] = s.r;
        baguaColArr[bagOut * 3 + 1] = s.g;
        baguaColArr[bagOut * 3 + 2] = s.b;
        bagOut += 1;
      }
      if (bagOut > 0) {
        baguaInst.count = bagOut;
        baguaInst.visible = true;
        baguaInst.instanceMatrix.needsUpdate = true;
        baguaParamsAttr.needsUpdate = true;
        baguaColAttr.needsUpdate = true;
      } else if (warmupFrames === 0) {
        baguaInst.count = 0;
        baguaInst.visible = false;
      }

      // Update Dash Streaks
      let dsOut = 0;
      for (let i = 0; i < dsSlots.length; i += 1) {
        const s = dsSlots[i]!;
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          continue;
        }
        const prog = s.age / s.duration;
        const alpha = (1 - prog) * (1 - prog);
        _pos.set(s.x, s.y, s.z);
        _scale.set(s.width * (1 - prog * 0.35), s.width * (1 - prog * 0.35), s.length);
        _mat4.compose(_pos, s.quat, _scale);
        dsInst.setMatrixAt(dsOut, _mat4);
        dsAlphaArr[dsOut] = alpha;
        dsOut += 1;
      }
      if (dsOut > 0) {
        dsInst.count = dsOut;
        dsInst.visible = true;
        dsInst.instanceMatrix.needsUpdate = true;
        dsAlphaAttr.needsUpdate = true;
      } else if (warmupFrames === 0) {
        dsInst.count = 0;
        dsInst.visible = false;
      }

      // Update Footprints
      let fpOut = 0;
      for (let i = 0; i < fpSlots.length; i += 1) {
        const s = fpSlots[i]!;
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          continue;
        }
        const prog = s.age / s.duration;
        const alpha = 1 - prog * prog;
        _pos.set(s.x, groundY(s.x, s.z) + 0.015, s.z);
        _quat.setFromAxisAngle(_up, s.facingRad).multiply(_horizRot);
        _scale.set(1, 1, 1);
        _mat4.compose(_pos, _quat, _scale);
        fpInst.setMatrixAt(fpOut, _mat4);
        fpAlphaArr[fpOut] = alpha;
        fpOut += 1;
      }
      if (fpOut > 0) {
        fpInst.count = fpOut;
        fpInst.visible = true;
        fpInst.instanceMatrix.needsUpdate = true;
        fpAlphaAttr.needsUpdate = true;
      } else if (warmupFrames === 0) {
        fpInst.count = 0;
        fpInst.visible = false;
      }

      // Update Whirlwinds
      let wwOut = 0;
      for (let i = 0; i < wwSlots.length; i += 1) {
        const s = wwSlots[i]!;
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          s.trackObject = null;
          continue;
        }
        if (s.trackObject && s.age < 0.22) {
          s.trackObject.getWorldPosition(_pos);
          s.x = _pos.x;
          s.z = _pos.z;
        }
        const prog = s.age / s.duration;
        const scXZ = s.scaleStart + (s.scaleEnd - s.scaleStart) * Math.sin(Math.min(1, prog * 1.15) * (Math.PI * 0.5));
        const scY = 0.72 + 0.48 * prog;
        _pos.set(s.x, groundY(s.x, s.z) + 0.02, s.z);
        _quat.setFromAxisAngle(_up, s.seed + prog * 11.0);
        _scale.set(scXZ, scY, scXZ);
        _mat4.compose(_pos, _quat, _scale);
        wwInst.setMatrixAt(wwOut, _mat4);
        wwParamsArr[wwOut * 4] = prog;
        wwParamsArr[wwOut * 4 + 1] = s.intensity;
        wwParamsArr[wwOut * 4 + 2] = s.seed;
        wwParamsArr[wwOut * 4 + 3] = 0;
        wwColArr[wwOut * 3] = 1.25;
        wwColArr[wwOut * 3 + 1] = 2.20;
        wwColArr[wwOut * 3 + 2] = 2.95;
        wwOut += 1;
      }
      if (wwOut > 0) {
        wwInst.count = wwOut;
        wwInst.visible = true;
        wwInst.instanceMatrix.needsUpdate = true;
        wwParamsAttr.needsUpdate = true;
        wwColAttr.needsUpdate = true;
      } else if (warmupFrames === 0) {
        wwInst.count = 0;
        wwInst.visible = false;
      }

      // Update Lightning Bolts + 3-beat subtle Screen Flash
      let anyLightning = false;
      const slotAlphaUniform = lMat.uniforms.uSlotAlpha!.value as number[];
      const slotProgUniform = lMat.uniforms.uSlotProg!.value as number[];
      for (let i = 0; i < lSlots.length; i += 1) {
        const s = lSlots[i]!;
        if (!s.active) {
          slotAlphaUniform[i] = 0;
          slotProgUniform[i] = 1;
          continue;
        }
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          slotAlphaUniform[i] = 0;
          slotProgUniform[i] = 1;
          continue;
        }
        const prog = s.age / s.duration;
        slotAlphaUniform[i] = computeThreeBeatLightningAlpha(prog);
        slotProgUniform[i] = prog;
        anyLightning = true;
      }
      if (warmupFrames === 0) {
        lMesh.visible = anyLightning;
      }

      if (screenFlashActive) {
        screenFlashAge += dt;
        if (screenFlashAge >= screenFlashDuration) {
          screenFlashActive = false;
          flashMat.uniforms.uAlpha!.value = 0;
          if (warmupFrames === 0) flashMesh.visible = false;
        } else {
          const prog = screenFlashAge / screenFlashDuration;
          const pulse = computeThreeBeatLightningAlpha(prog);
          flashMat.uniforms.uAlpha!.value = pulse * 0.085;
          flashMesh.visible = true;
        }
      } else if (warmupFrames === 0) {
        flashMesh.visible = false;
      }

      // Update Golden Ground Cracks (1.0s fade)
      let crackOut = 0;
      for (let i = 0; i < crackSlots.length; i += 1) {
        const s = crackSlots[i]!;
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          continue;
        }
        const prog = s.age / s.duration;
        const expand = Math.min(1, prog / 0.10);
        const sc = s.scale * (0.45 + 0.55 * (1 - Math.pow(1 - expand, 3)));
        _pos.set(s.x, groundY(s.x, s.z) + 0.025, s.z);
        _quat.setFromAxisAngle(_up, s.yaw).multiply(_horizRot);
        _scale.set(sc, sc, sc);
        _mat4.compose(_pos, _quat, _scale);
        crackInst.setMatrixAt(crackOut, _mat4);
        crackParamsArr[crackOut * 4] = prog;
        crackParamsArr[crackOut * 4 + 1] = s.intensity;
        crackParamsArr[crackOut * 4 + 2] = s.seed;
        crackParamsArr[crackOut * 4 + 3] = 0;
        crackColArr[crackOut * 3] = 2.95;
        crackColArr[crackOut * 3 + 1] = 2.05;
        crackColArr[crackOut * 3 + 2] = 0.42;
        crackOut += 1;
      }
      if (crackOut > 0) {
        crackInst.count = crackOut;
        crackInst.visible = true;
        crackInst.instanceMatrix.needsUpdate = true;
        crackParamsAttr.needsUpdate = true;
        crackColAttr.needsUpdate = true;
      } else if (warmupFrames === 0) {
        crackInst.count = 0;
        crackInst.visible = false;
      }

      // Update Đao Khách F2 Ground Energy Spikes (game-time dt, delayed erupt wave -> smooth fade)
      let spikeOut = 0;
      for (let i = 0; i < spikeSlots.length; i += 1) {
        const s = spikeSlots[i]!;
        if (!s.active) continue;
        if (s.delay > 0) {
          s.delay = Math.max(0, s.delay - dt);
          if (s.delay > 0) continue;
        }
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          continue;
        }
        const prog = s.age / s.duration;
        const grow = Math.min(1, prog / 0.16);
        const h = s.height * (0.1 + 0.9 * (1 - Math.pow(1 - grow, 3))) * (1 - Math.max(0, (prog - 0.55) / 0.45));
        const r = s.radius * (1 - 0.35 * prog);
        const fade = prog < 0.15 ? prog / 0.15 : 1 - (prog - 0.15) / 0.85;
        _pos.set(s.x, groundY(s.x, s.z), s.z);
        _quat.setFromAxisAngle(_up, s.yaw);
        // Pitch tip slightly forward along travel ray without heap allocation
        _spikeTiltQuat.setFromAxisAngle(_xAxis, s.tilt);
        _quat.multiply(_spikeTiltQuat);
        _scale.set(r, Math.max(0.02, h), r);
        _mat4.compose(_pos, _quat, _scale);
        spikeInst.setMatrixAt(spikeOut, _mat4);
        _tmpColor.setRGB(fade, fade * (1 - prog * 0.45), fade * 0.5);
        spikeInst.setColorAt(spikeOut, _tmpColor);
        spikeOut += 1;
      }
      if (spikeOut > 0) {
        spikeInst.count = spikeOut;
        spikeInst.visible = true;
        spikeInst.instanceMatrix.needsUpdate = true;
        if (spikeInst.instanceColor) spikeInst.instanceColor.needsUpdate = true;
      } else if (warmupFrames === 0) {
        spikeInst.count = 0;
        spikeInst.visible = false;
      }

      // Update Bạo Độc Poison Mist Pool
      let mistOut = 0;
      for (let i = 0; i < mistSlots.length; i += 1) {
        const s = mistSlots[i]!;
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          continue;
        }
        const prog = s.age / s.duration;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        const ease = 1 - (1 - prog) * (1 - prog);
        const sc = s.scaleStart + (s.scaleEnd - s.scaleStart) * ease;
        _pos.set(s.x, s.y, s.z);
        _scale.set(sc, sc, sc);
        _mat4.compose(_pos, s.kind < 0.5 ? _horizRot : camQuat, _scale);
        mistInst.setMatrixAt(mistOut, _mat4);
        mistParamsArr[mistOut * 4] = prog;
        mistParamsArr[mistOut * 4 + 1] = s.kind;
        mistParamsArr[mistOut * 4 + 2] = s.opacity;
        mistParamsArr[mistOut * 4 + 3] = s.seed;
        mistColArr[mistOut * 3] = s.r;
        mistColArr[mistOut * 3 + 1] = s.g;
        mistColArr[mistOut * 3 + 2] = s.b;
        mistOut += 1;
      }
      if (mistOut > 0) {
        mistInst.count = mistOut;
        mistInst.visible = true;
        mistInst.instanceMatrix.needsUpdate = true;
        mistParamsAttr.needsUpdate = true;
        mistColAttr.needsUpdate = true;
      } else if (warmupFrames === 0) {
        mistInst.count = 0;
        mistInst.visible = false;
      }

      // Update Red Fire-Dust Rage Aura (per active raging fighter, clings to fighter's render pos)
      let rageOut = 0;
      const fireDustCount = VFX_RAGE_SPRITES_PER_ACTOR - 1;
      for (let i = 0; i < rageSlots.length; i += 1) {
        const s = rageSlots[i]!;
        if (!s.active) continue;
        s.clock += dt;

        const rageGy = groundY(s.x, s.z);
        // 0: soft crimson ground rim at feet
        const rimScale = 0.88 + 0.08 * Math.sin(s.clock * 4.5 + s.seed);
        _pos.set(s.x, rageGy + 0.045, s.z);
        _scale.set(rimScale, rimScale, rimScale);
        _mat4.compose(_pos, _horizRot, _scale);
        rageInst.setMatrixAt(rageOut, _mat4);
        rageParamsArr[rageOut * 4] = s.clock;
        rageParamsArr[rageOut * 4 + 1] = 0;
        rageParamsArr[rageOut * 4 + 2] = (secondaryFx ? 0.56 : 0.44) * s.opacityScale;
        rageParamsArr[rageOut * 4 + 3] = s.seed;
        rageColArr[rageOut * 3] = 1.05;
        rageColArr[rageOut * 3 + 1] = 0.16;
        rageColArr[rageOut * 3 + 2] = 0.08;
        rageOut += 1;

        if (!secondaryFx) continue;

        // 1..12: soft orbiting & rising red fire-dust sprites clinging to body
        for (let k = 0; k < fireDustCount; k += 1) {
          const cycleDur = 0.85 + (k % 3) * 0.18;
          const phase = (s.clock / cycleDur + k / fireDustCount) % 1;
          const ang = s.seed + (k / fireDustCount) * Math.PI * 2 + s.clock * (1.8 + (k % 3) * 0.45);
          const rad = 0.42 + 0.16 * Math.sin(k * 2.1 + phase * Math.PI);
          const py = rageGy + 0.18 + phase * 1.48;
          const sc = (0.34 + 0.12 * (k % 2)) * (0.75 + 0.4 * Math.sin(phase * Math.PI));
          _pos.set(s.x + Math.cos(ang) * rad, py, s.z + Math.sin(ang) * rad);
          _scale.set(sc, sc, sc);
          _mat4.compose(_pos, camQuat, _scale);
          rageInst.setMatrixAt(rageOut, _mat4);
          rageParamsArr[rageOut * 4] = phase;
          rageParamsArr[rageOut * 4 + 1] = 1;
          rageParamsArr[rageOut * 4 + 2] = 0.52 * s.opacityScale;
          rageParamsArr[rageOut * 4 + 3] = s.seed + k * 0.7;
          rageColArr[rageOut * 3] = 1.15;
          rageColArr[rageOut * 3 + 1] = 0.14 + 0.22 * (1 - phase);
          rageColArr[rageOut * 3 + 2] = 0.06;
          rageOut += 1;
        }
      }
      if (rageOut > 0) {
        rageInst.count = rageOut;
        rageInst.visible = true;
        rageInst.instanceMatrix.needsUpdate = true;
        rageParamsAttr.needsUpdate = true;
        rageColAttr.needsUpdate = true;
      } else if (warmupFrames === 0) {
        rageInst.count = 0;
        rageInst.visible = false;
      }

      // Update Cool-Cyan Speed-Streak Aura for Ninja Tốc Kích
      let tocKichOut = 0;
      const streakSpriteCount = VFX_TOC_KICH_SPRITES_PER_ACTOR - 1;
      for (let i = 0; i < tocKichSlots.length; i += 1) {
        const s = tocKichSlots[i]!;
        if (!s.active) continue;
        s.clock += dt;

        const tkGy = groundY(s.x, s.z);
        // 0: bright cyan ground speed halo
        const rimScale = 0.78 + 0.08 * Math.sin(s.clock * 7.2 + s.seed);
        _pos.set(s.x, tkGy + 0.055, s.z);
        _scale.set(rimScale, rimScale, rimScale);
        _mat4.compose(_pos, _horizRot, _scale);
        tocKichInst.setMatrixAt(tocKichOut, _mat4);
        tocKichParamsArr[tocKichOut * 4] = s.clock * 1.4;
        tocKichParamsArr[tocKichOut * 4 + 1] = 0;
        tocKichParamsArr[tocKichOut * 4 + 2] = (secondaryFx ? 0.50 : 0.38) * s.opacityScale;
        tocKichParamsArr[tocKichOut * 4 + 3] = s.seed;
        tocKichColArr[tocKichOut * 3] = 0.16;
        tocKichColArr[tocKichOut * 3 + 1] = 0.88;
        tocKichColArr[tocKichOut * 3 + 2] = 1.42;
        tocKichOut += 1;

        if (!secondaryFx) continue;

        // 1..6: swift cyan speed streaks rising around Ninja
        for (let k = 0; k < streakSpriteCount; k += 1) {
          const cycleDur = 0.48 + (k % 3) * 0.08;
          const phase = (s.clock / cycleDur + k / streakSpriteCount) % 1;
          const ang = s.facing + Math.PI + (k / streakSpriteCount) * Math.PI * 2 + s.clock * 4.4;
          const rad = 0.36 + 0.14 * Math.sin(k * 1.9 + phase * Math.PI);
          const py = tkGy + 0.16 + phase * 1.45;
          const sc = 0.24 + 0.10 * Math.sin(phase * Math.PI);
          _pos.set(s.x + Math.cos(ang) * rad, py, s.z + Math.sin(ang) * rad);
          _scale.set(sc * 0.72, sc * 1.45, sc);
          _mat4.compose(_pos, camQuat, _scale);
          tocKichInst.setMatrixAt(tocKichOut, _mat4);
          tocKichParamsArr[tocKichOut * 4] = phase;
          tocKichParamsArr[tocKichOut * 4 + 1] = 1;
          tocKichParamsArr[tocKichOut * 4 + 2] = 0.56 * s.opacityScale;
          tocKichParamsArr[tocKichOut * 4 + 3] = s.seed + k * 0.85;
          tocKichColArr[tocKichOut * 3] = 0.22;
          tocKichColArr[tocKichOut * 3 + 1] = 0.94 + 0.22 * (1 - phase);
          tocKichColArr[tocKichOut * 3 + 2] = 1.48;
          tocKichOut += 1;
        }
      }
      if (tocKichOut > 0) {
        tocKichInst.count = tocKichOut;
        tocKichInst.visible = true;
        tocKichInst.instanceMatrix.needsUpdate = true;
        tocKichParamsAttr.needsUpdate = true;
        tocKichColAttr.needsUpdate = true;
      } else if (warmupFrames === 0) {
        tocKichInst.count = 0;
        tocKichInst.visible = false;
      }

      // Update Team & Tier Aura for Thế Lực Chiến (1 instanced draw call, LOD + secondaryFx + vfxIntensity)
      let teamAuraOut = 0;
      for (let i = 0; i < teamAuraSlots.length; i += 1) {
        const s = teamAuraSlots[i]!;
        if (!s.active || s.opacityScale <= 0.001) continue;
        const spec = TEAM_AURA_TIER_SPECS[s.tier];
        const isBlue = s.teamId === 0;
        const baseR = isBlue ? 0.22 : 1.28;
        const baseG = isBlue ? 0.72 : 0.22;
        const baseB = isBlue ? 1.28 : 0.16;

        const isPulsing = spec.pulsing && secondaryFx;
        if (spec.pulsing) {
          s.clock += dt;
        }
        const pulseWave = isPulsing
          ? 0.5 + 0.5 * (0.65 * Math.sin(s.clock * 4.8 + s.seed) + 0.35 * Math.sin(s.clock * 8.3 + s.seed * 1.7))
          : 0.5;
        const pulseScale = isPulsing ? 0.93 + 0.16 * pulseWave : 1.0;
        const pulseBright = isPulsing ? 0.76 + 0.48 * pulseWave : 1.0;
        const phaseParam = isPulsing ? s.clock : 0;
        const colBoost = isPulsing ? 0.90 + 0.34 * pulseWave : 1.0;

        const auraScale = s.scale;
        const auraGy = groundY(s.x, s.z);
        // 0: Soft dusty ground disc / ring under feet
        const gScale = spec.groundScale * pulseScale * auraScale;
        _pos.set(s.x, auraGy + 0.028, s.z);
        _scale.set(gScale, gScale, gScale);
        _mat4.compose(_pos, _horizRot, _scale);
        teamAuraInst.setMatrixAt(teamAuraOut, _mat4);
        teamAuraParamsArr[teamAuraOut * 4] = phaseParam;
        teamAuraParamsArr[teamAuraOut * 4 + 1] = 0;
        teamAuraParamsArr[teamAuraOut * 4 + 2] = Math.min(1, spec.groundOpacity * pulseBright * s.opacityScale);
        teamAuraParamsArr[teamAuraOut * 4 + 3] = s.seed;
        teamAuraColArr[teamAuraOut * 3] = baseR * colBoost;
        teamAuraColArr[teamAuraOut * 3 + 1] = baseG * colBoost;
        teamAuraColArr[teamAuraOut * 3 + 2] = baseB * colBoost;
        teamAuraOut += 1;

        // 1: Soft dusty halo shroud around torso
        const bScaleX = spec.bodyScaleX * pulseScale * auraScale;
        const bScaleY = spec.bodyScaleY * pulseScale * auraScale;
        _pos.set(s.x, auraGy + 0.92 * auraScale, s.z);
        _scale.set(bScaleX, bScaleY, 1);
        _mat4.compose(_pos, camQuat, _scale);
        teamAuraInst.setMatrixAt(teamAuraOut, _mat4);
        teamAuraParamsArr[teamAuraOut * 4] = phaseParam;
        teamAuraParamsArr[teamAuraOut * 4 + 1] = 1;
        teamAuraParamsArr[teamAuraOut * 4 + 2] = Math.min(
          1,
          spec.bodyOpacity * pulseBright * (secondaryFx ? 1.0 : 0.78) * s.opacityScale
        );
        teamAuraParamsArr[teamAuraOut * 4 + 3] = s.seed;
        teamAuraColArr[teamAuraOut * 3] = baseR * colBoost;
        teamAuraColArr[teamAuraOut * 3 + 1] = baseG * colBoost;
        teamAuraColArr[teamAuraOut * 3 + 2] = baseB * colBoost;
        teamAuraOut += 1;

        // 2: Rising flame sparks (ONLY Hard / SuperHard / Human, gated by secondaryFx and camera LOD distance)
        if (isPulsing && spec.emberCount > 0) {
          const camDist = camera
            ? Math.hypot(camera.position.x - s.x, camera.position.y - (auraGy + 0.9 * auraScale), camera.position.z - s.z)
            : 0;
          if (camDist <= TEAM_AURA_PARTICLE_LOD_DIST * auraScale) {
            const emberR = isBlue ? 0.72 : 2.55;
            const emberG = isBlue ? 1.65 : 0.85;
            const emberB = isBlue ? 2.65 : 0.26;
            for (let k = 0; k < spec.emberCount; k += 1) {
              const cycleDur = 0.82 + (k % 3) * 0.20;
              const phase = (s.clock / cycleDur + k / spec.emberCount) % 1;
              const ang = s.seed + (k / spec.emberCount) * Math.PI * 2 + s.clock * (1.45 + (k % 2) * 0.45);
              const rad = spec.groundScale * auraScale * (0.38 + 0.22 * Math.sin(k * 1.9 + phase * Math.PI));
              const py = auraGy + 0.14 + phase * spec.emberRiseHeight * auraScale;
              const emberScale = (0.20 + 0.08 * (k % 2)) * (0.68 + 0.55 * Math.sin(phase * Math.PI)) * auraScale;
              _pos.set(s.x + Math.cos(ang) * rad, py, s.z + Math.sin(ang) * rad);
              _scale.set(emberScale, emberScale, emberScale);
              _mat4.compose(_pos, camQuat, _scale);
              teamAuraInst.setMatrixAt(teamAuraOut, _mat4);
              teamAuraParamsArr[teamAuraOut * 4] = phase;
              teamAuraParamsArr[teamAuraOut * 4 + 1] = 2;
              teamAuraParamsArr[teamAuraOut * 4 + 2] = Math.min(1, 0.98 * s.opacityScale);
              teamAuraParamsArr[teamAuraOut * 4 + 3] = s.seed + k * 0.61;
              teamAuraColArr[teamAuraOut * 3] = emberR;
              teamAuraColArr[teamAuraOut * 3 + 1] = emberG;
              teamAuraColArr[teamAuraOut * 3 + 2] = emberB;
              teamAuraOut += 1;
            }
          }
        }
      }
      lastTeamAuraOut = teamAuraOut;
      if (teamAuraOut > 0) {
        teamAuraInst.count = teamAuraOut;
        teamAuraInst.visible = true;
        teamAuraInst.instanceMatrix.needsUpdate = true;
        teamAuraParamsAttr.needsUpdate = true;
        teamAuraColAttr.needsUpdate = true;
      } else if (warmupFrames === 0) {
        teamAuraInst.count = 0;
        teamAuraInst.visible = false;
      }

      computeCounts();
    },
    getStats(): VfxStatsSnapshot {
      return computeCounts();
    },
    dispose(): void {
      thienMaDragon.dispose();
      spears.dispose();
      phongLoiFx.dispose();
      sword.dispose();
      unsubSecondaryFx();
      unsubVfxIntensity();
      afterimages.dispose();
      for (let i = 0; i < bladeTrails.length; i += 1) {
        bladeTrails[i]!.dispose();
        dashRibbons[i]!.dispose();
      }
      pGeo.dispose();
      pMat.dispose();
      rGeo.dispose();
      rMat.dispose();
      pilGeo.dispose();
      pilMat.dispose();
      baguaGeo.dispose();
      baguaMat.dispose();
      dsGeo.dispose();
      dsMat.dispose();
      fpGeo.dispose();
      fpMat.dispose();
      wwGeo.dispose();
      wwMat.dispose();
      lGeo.dispose();
      lMat.dispose();
      flashGeo.dispose();
      flashMat.dispose();
      crackGeo.dispose();
      crackMat.dispose();
      spikeGeo.dispose();
      spikeMat.dispose();
      mistGeo.dispose();
      mistMat.dispose();
      rageGeo.dispose();
      rageMat.dispose();
      tocKichGeo.dispose();
      tocKichMat.dispose();
      teamAuraGeo.dispose();
      teamAuraMat.dispose();
      group.removeFromParent();
      if (lastActiveEffects !== 0 || lastActiveParticles !== 0) {
        setVfxDebugTelemetry(0, 0);
      } else {
        setVfxDebugTelemetry(0, 0);
      }
    },
  };
}
