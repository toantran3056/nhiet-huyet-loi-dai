import * as THREE from 'three';
import { DEFAULT_CONFIG, SIM_TICK_RATE } from '../../sim/config';
import { BACH_PHONG_F1_SKILL, BACH_PHONG_F2_SKILL, CHUONG_SKILL, DAO_PHAP_SKILL, GIAI_DOC_SKILL, NORMAL_SKILL, PHONG_LOI_SKILL, SUY_NHUOC_SKILL, THAN_CHUONG_SKILL } from '../../sim/skills';
import type { CharacterModelHandle } from './model';
import {
  GRIP_LEFT_LOCAL_Y,
  GRIP_RIGHT_LOCAL_Y,
  attachLeftWeaponToMocapLeftHand,
  attachWeaponToMocapRightHandAndSolveLeftIK,
  measureHandGripMetrics,
  solveArmTwoBoneIK,
  solveTwoHandWeaponIK,
  type BoneName,
  type CharacterRig,
  type HandGripMetrics,
} from './rig';
import {
  BLADE_EDGE_LOCAL,
  WEAPON_BLADE_BASE_LOCAL_Y,
  WEAPON_TIP_LOCAL_Y,
} from './weapon';

export const HIT_MARKERS = {
  normal: NORMAL_SKILL.hits.map((h) => h.tick),
  phongLoi: PHONG_LOI_SKILL.hits.map((h) => h.tick),
} as const;

export type CharacterAnimName =
  | 'idle'
  | 'run'
  | 'normal'
  | 'phongLoi'
  | 'hit'
  | 'death'
  | 'victory'
  | 'kiemPhap'
  | 'lienTien'
  | 'nhatKichA'
  | 'nhatKichB'
  | 'nhatKichC'
  | 'nhatKichD'
  | 'baoDoc'
  | 'quyenLienA'
  | 'quyenLienB'
  | 'luotNinja'
  | 'chuong'
  | 'daoNormalA'
  | 'daoNormalB'
  | 'daoPhap'
  | 'thienMaQuangHuyet'
  | 'thanChuong'
  | 'suyNhuoc'
  | 'giaiDoc'
  | 'longNham'
  | 'bangPhien'
  | 'bachPhongF1'
  | 'bachPhongF2';

/** Skill animations of the 9n/11a/15b characters: mocap arms are kept (weapon follows the mocap hand when armed). */
export const CHARACTER_SKILL_ANIMS: readonly CharacterAnimName[] = [
  'kiemPhap',
  'lienTien',
  'nhatKichA',
  'nhatKichB',
  'nhatKichC',
  'nhatKichD',
  'baoDoc',
  'quyenLienA',
  'quyenLienB',
  'chuong',
  'daoNormalA',
  'daoNormalB',
  'daoPhap',
  'thanChuong',
  'suyNhuoc',
  'giaiDoc',
  'bachPhongF1',
  'bachPhongF2',
  'longNham',
  'bangPhien',
];

/** 16v: Phong Lôi clip length (ticks), longer than the cast so hits stay on the same frames. */
export const PHONG_LOI_CLIP_TICKS = 150;

export const ANIM_TICK_LENGTHS: Record<CharacterAnimName, number> = {
  idle: 120,
  run: 18,
  normal: NORMAL_SKILL.duration,
  // 16v: the clip keeps its original 2.5s body motion; the 1.6s cast plays it at native speed and cuts the tail.
  phongLoi: PHONG_LOI_CLIP_TICKS,
  hit: DEFAULT_CONFIG.hitReactTicks,
  death: 54,
  victory: 220,
  kiemPhap: Math.round(1.8 * 60),
  lienTien: 120,
  nhatKichA: 42,
  nhatKichB: 42,
  nhatKichC: 42,
  nhatKichD: 42,
  baoDoc: 60,
  quyenLienA: 55,
  quyenLienB: 55,
  luotNinja: 6,
  chuong: CHUONG_SKILL.duration,
  daoNormalA: 60,
  daoNormalB: 60,
  daoPhap: DAO_PHAP_SKILL.duration,
  thienMaQuangHuyet: 96,
  thanChuong: THAN_CHUONG_SKILL.duration,
  suyNhuoc: SUY_NHUOC_SKILL.duration,
  giaiDoc: GIAI_DOC_SKILL.duration,
  longNham: 180,
  bangPhien: 180,
  bachPhongF1: BACH_PHONG_F1_SKILL.duration,
  bachPhongF2: BACH_PHONG_F2_SKILL.duration,
};

/**
 * Tunable additive posture constants applied over Mixamo clips to keep Thương Khách upright,
 * broad-shouldered, proud-chinned, and athletically grounded (`dáng oai`).
 */
export const HEROIC_POSTURE = {
  hipsDrop: 0.014,
  kneeFlexRad: 0.12,
  spineRx: -0.09,
  chestRx: -0.11,
  neckRx: 0.03,
  headRx: 0.03,
  shoulderRetract: 0.11,
  shoulderLift: 0.04,
  elbowFlare: 0.12,
} as const;

/** Extra upright posture compensation applied exclusively to Mixamo `idle` (leaves `normal` untouched). */
const IDLE_POSTURE_EXTRA = {
  spineRx: -0.16,
  spineRz: -0.025,
  chestRx: -0.20,
  chestRz: -0.015,
  neckRx: 0.02,
  neckRz: 0.015,
  headRx: 0.34,
  headRz: -0.015,
} as const;

export const DEFAULT_SKILL_TARGET_DISTANCE = 2.8;
export const MIN_SKILL_TARGET_DISTANCE = 1.2;
export const MAX_SKILL_TARGET_DISTANCE = 3.2;

export function clampSkillTargetDistance(distance?: number): number {
  if (typeof distance !== 'number' || !Number.isFinite(distance)) {
    return DEFAULT_SKILL_TARGET_DISTANCE;
  }
  return Math.max(MIN_SKILL_TARGET_DISTANCE, Math.min(MAX_SKILL_TARGET_DISTANCE, distance));
}

/**
 * 9u Kiếm khách F1 (kiemPhap) visual-only dash: forward through the target to DASH_PAST m behind it, hold, then back.
 * Pure function of (cast tick, caster→target distance), so it works online and never lingers after a cancel.
 */
export const KIEM_PHAP_DASH_PAST = 1.0;
const KIEM_PHAP_OUT: readonly [number, number] = [20, 32];
const KIEM_PHAP_BACK: readonly [number, number] = [51, 70];
export function kiemPhapDashOffset(tick: number, targetDist: number): number {
  const far = Math.max(0, targetDist) + KIEM_PHAP_DASH_PAST;
  const ease = (a: number, b: number): number => {
    const u = Math.max(0, Math.min(1, (tick - a) / (b - a)));
    return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  };
  return far * (ease(KIEM_PHAP_OUT[0], KIEM_PHAP_OUT[1]) - ease(KIEM_PHAP_BACK[0], KIEM_PHAP_BACK[1]));
}
/** True while the character is in one of the two fast dashes (afterimage trail window). */
export function isKiemPhapDashing(tick: number): boolean {
  return (tick >= KIEM_PHAP_OUT[0] && tick <= KIEM_PHAP_OUT[1]) || (tick >= KIEM_PHAP_BACK[0] && tick <= KIEM_PHAP_BACK[1]);
}

/**
 * 11a Đao khách F2 (Thiên Mã Quang Huyết) visual-only parabolic jump (~1.65m height across ticks 15..82)
 * + subtle forward lunge toward target, instantly returning to 0 on cancel/cut. Sim never moves.
 */
export const THIEN_MA_JUMP_HEIGHT = 1.65;
export function thienMaVisualOffset(
  tick: number,
  targetDist: number
): { readonly y: number; readonly z: number } {
  const t = Math.max(0, Math.min(96, tick));
  let y = 0;
  if (t > 15 && t < 82) {
    const u = (t - 15) / (82 - 15);
    y = THIEN_MA_JUMP_HEIGHT * 4 * u * (1 - u);
  }
  const maxZ = Math.min(1.4, Math.max(0, targetDist - 0.9));
  let z = 0;
  if (t > 15 && t < 86) {
    if (t <= 58) {
      const u = (t - 15) / (58 - 15);
      z = maxZ * (u * u * (3 - 2 * u));
    } else if (t <= 66) {
      z = maxZ;
    } else {
      const u = (t - 66) / (86 - 66);
      z = maxZ * (1 - u * u * (3 - 2 * u));
    }
  }
  return { y, z };
}

export const CUT_OFFSET_RECOVERY_TICKS = 4;

export type PhongLoiSourceClipName =
  | 'stance_charge'
  | 'dash_stab'
  | 'spin_slash'
  | 'low_sweep'
  | 'jump_attack'
  | 'back_flip';

export interface ParsedRetargetedClipBundle {
  readonly clip: THREE.AnimationClip;
  readonly mocapHandRFromHips?: readonly number[];
  readonly mocapHandLFromHips?: readonly number[];
  readonly fps: number;
}

export interface CreateAnimControllerOptions {
  /** Optional retargeted clips (e.g. from Mixamo JSON); auto-populated from `model.defaultOverrideClips`. */
  overrideClips?: Partial<Record<CharacterAnimName, THREE.AnimationClip>>;
  /** Optional retargeted Mixamo sub-clips used to assemble `phongLoi`. */
  phongLoiSourceClips?: Partial<Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle>>;
  /** When true, ignores `model.defaultOverrideClips` and uses pure procedural fallback clips. */
  useProceduralFallback?: boolean;
  /** Models built the same way (one minion / monster kind) share their clips instead of solving them again for each body. */
  sharedClipsKey?: string;
}

const sharedClipCache = new Map<string, { defaults: Record<CharacterAnimName, THREE.AnimationClip>; phongLoi?: THREE.AnimationClip }>();

export interface CharacterAnimController {
  readonly currentAnim: CharacterAnimName;
  readonly currentTick: number;
  readonly isPaused: boolean;
  getTickLength(name?: CharacterAnimName): number;
  /** Visual-only root offset of the current anim/tick (x right, y jump height, z forward in the character frame). */
  getVisualOffset(): { readonly x: number; readonly y: number; readonly z: number };
  setSkillTarget(distance?: number): void;
  play(name: CharacterAnimName, startTick?: number): void;
  /** Off = nobody can see it: clips keep running but the pose is not fitted. Returns true when it was just switched on again. */
  setPosed(on: boolean): boolean;
  setTick(tick: number): void;
  setPaused(paused: boolean): void;
  cut(nextAnim?: 'idle' | 'run'): void;
  update(deltaSeconds: number): void;
  setOverrideClip(name: CharacterAnimName, clip: THREE.AnimationClip | null): void;
  /** 16f: swaps the `run` clip for the model's Kinh Công sprint clip (true) or back to the normal run clip (false). */
  setKinhCongRun(on: boolean): void;
  measureGrip(): HandGripMetrics;
  dispose(): void;
}

const LOOP_ANIMS = new Set<CharacterAnimName>(['idle', 'run']);

/** Extra data carried by character-specific retargeted clips (set by the model loader). */
export interface CharClipUserData {
  /** Own mocap clip: keep arm tracks, skip the spear-oriented heroic posture layer. */
  keepArms?: boolean;
  /** Visual-only root offset per sim tick in the character's facing frame (z = forward, x = right). */
  rootOffset?: { readonly x: readonly number[]; readonly z: readonly number[] };
  /**
   * Held-weapon direction per sim tick in the character's facing frame (+Z forward): x/y/z = grip -> blade tip,
   * ex/ey/ez = across the blade. Replaces the left-hand -> right-hand shaft line for clips whose source turns the
   * weapon inside the hand (tools/ani-weapon-track.py).
   */
  weaponDir?: WeaponDirTrack;
}

export interface WeaponDirTrack {
  readonly x: readonly number[];
  readonly y: readonly number[];
  readonly z: readonly number[];
  readonly ex: readonly number[];
  readonly ey: readonly number[];
  readonly ez: readonly number[];
}

export function getClipUserData(clip: THREE.AnimationClip): CharClipUserData {
  return (clip as unknown as { userData?: CharClipUserData }).userData ?? {};
}

export function setClipUserData(clip: THREE.AnimationClip, data: CharClipUserData): void {
  (clip as unknown as { userData?: CharClipUserData }).userData = data;
}

function clipKeepsArms(name: CharacterAnimName, clip: THREE.AnimationClip): boolean {
  return name === 'normal' || CHARACTER_SKILL_ANIMS.includes(name) || getClipUserData(clip).keepArms === true;
}

const ARM_AND_WEAPON_BONES = new Set<string>([
  'shoulder_L',
  'upperArm_L',
  'forearm_L',
  'hand_L',
  'shoulder_R',
  'upperArm_R',
  'forearm_R',
  'hand_R',
  'weapon',
  'weapon_tassel_1',
  'weapon_tassel_2',
]);

type BonePoseEuler = Partial<
  Record<
    BoneName,
    {
      rx?: number;
      ry?: number;
      rz?: number;
      px?: number;
      py?: number;
      pz?: number;
    }
  >
>;

interface KeyframePose {
  tick: number;
  pose: BonePoseEuler;
  quats?: Partial<Record<BoneName, THREE.Quaternion>>;
}

interface WeaponHoldSpec {
  readonly gripRightChest: THREE.Vector3;
  readonly shaftDir: THREE.Vector3;
  readonly edgeHint: THREE.Vector3;
  readonly inHipsYawSpace?: boolean;
  readonly inChestSpace?: boolean;
  readonly inCharacterSpace?: boolean;
  readonly gripSlide?: number;
}

const _wY = new THREE.Vector3();
const _wEdge = new THREE.Vector3();
const _wX = new THREE.Vector3();
const _wZ = new THREE.Vector3();
const _wMat = new THREE.Matrix4();

/**
 * Computes a weapon world quaternion whose `+Y` shaft aligns with `shaftDir` and whose
 * `BLADE_EDGE_LOCAL` (`(-1, 0, 0)`) aligns with `edgeHint` (orthogonalized to `shaftDir`).
 */
export function computeWeaponWorldQuatFromShaftAndEdge(
  shaftDir: THREE.Vector3,
  edgeHint: THREE.Vector3,
  outQuat = new THREE.Quaternion()
): THREE.Quaternion {
  _wY.copy(shaftDir).normalize();
  _wEdge.copy(edgeHint).addScaledVector(_wY, -edgeHint.dot(_wY));
  if (_wEdge.lengthSq() < 1e-6) {
    _wEdge.set(0, 0, 1).addScaledVector(_wY, -_wY.z);
    if (_wEdge.lengthSq() < 1e-6) {
      _wEdge.set(1, 0, 0).addScaledVector(_wY, -_wY.x);
    }
  }
  _wEdge.normalize();

  // BLADE_EDGE_LOCAL is (-1, 0, 0), so local +X = -edgeWorld * sign
  if (BLADE_EDGE_LOCAL.x < 0) {
    _wX.copy(_wEdge).negate();
  } else {
    _wX.copy(_wEdge);
  }
  _wZ.crossVectors(_wX, _wY).normalize();
  _wX.crossVectors(_wY, _wZ).normalize();
  _wMat.makeBasis(_wX, _wY, _wZ);
  return outQuat.setFromRotationMatrix(_wMat);
}

/** Chest-space fist targets for hands that hold nothing (+X = left, +Z = forward). */
const GUARD_FIST_L = new THREE.Vector3(0.17, -0.12, 0.32);
const GUARD_FIST_R = new THREE.Vector3(-0.17, -0.12, 0.34);
const GUARD_OFFHAND_L = new THREE.Vector3(0.20, -0.22, 0.14);
const _guardPos = new THREE.Vector3();
const _guardQuat = new THREE.Quaternion();
const _guardTarget = new THREE.Vector3();
const _guardAxis = new THREE.Vector3();
const _guardPoleL = new THREE.Vector3(0.55, -0.6, -0.4);
const _guardPoleR = new THREE.Vector3(-0.55, -0.6, -0.4);

function solveGuardArm(
  rig: CharacterRig,
  modelRoot: THREE.Object3D,
  side: 'L' | 'R',
  chestOffset: THREE.Vector3
): void {
  rig.boneMap.chest.getWorldPosition(_guardPos);
  rig.boneMap.chest.getWorldQuaternion(_guardQuat);
  _guardTarget.copy(chestOffset).applyQuaternion(_guardQuat).add(_guardPos);
  _guardAxis.set(0, 1, 0).applyQuaternion(_guardQuat);
  solveArmTwoBoneIK(
    rig,
    modelRoot,
    side,
    _guardTarget,
    _guardAxis,
    side === 'L' ? _guardPoleL : _guardPoleR,
    undefined,
    true
  );
}

const SOLVED_ARM_WEAPON_BONES: readonly BoneName[] = [
  'shoulder_R',
  'upperArm_R',
  'forearm_R',
  'hand_R',
  'shoulder_L',
  'upperArm_L',
  'forearm_L',
  'hand_L',
  'weapon',
];

function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

function smoothstep01(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function smootherstep01(t: number): number {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function easeOutCubic(t: number): number {
  const x = 1 - clamp01(t);
  return 1 - x * x * x;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeInOutQuad(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) * 0.5;
}

const PHONG_LOI_BONES: readonly BoneName[] = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'thigh_L',
  'shin_L',
  'foot_L',
  'thigh_R',
  'shin_R',
  'foot_R',
];

interface PhongLoiIdleBaseline {
  readonly hipsPos: THREE.Vector3;
  readonly boneQuats: Partial<Record<BoneName, THREE.Quaternion>>;
  readonly weaponSpec: WeaponHoldSpec;
}

const _sqTmpQ0 = new THREE.Quaternion();
const _sqTmpQ1 = new THREE.Quaternion();
const _sqTmpQInv = new THREE.Quaternion();
const _sqTmpP = new THREE.Quaternion();
const _sqTmpQ = new THREE.Quaternion();
const _sqTmpLog = new THREE.Vector3();
const _sqTmpDPrev = new THREE.Vector3();
const _sqTmpDNext = new THREE.Vector3();
const _sqTmpVel = new THREE.Vector3();
const _sqTmpExp = new THREE.Quaternion();

function quatLog(q: THREE.Quaternion, out = new THREE.Vector3()): THREE.Vector3 {
  let x = q.x;
  let y = q.y;
  let z = q.z;
  let w = q.w;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  w = Math.max(-1, Math.min(1, w));
  const sinA = Math.sqrt(Math.max(0, 1 - w * w));
  if (sinA < 1e-6) {
    return out.set(x, y, z);
  }
  const halfAngle = Math.atan2(sinA, w);
  const scale = halfAngle / sinA;
  return out.set(x * scale, y * scale, z * scale);
}

function quatExp(v: THREE.Vector3, out = new THREE.Quaternion()): THREE.Quaternion {
  const a = v.length();
  if (a < 1e-6) {
    return out.set(v.x, v.y, v.z, 1).normalize();
  }
  const s = Math.sin(a) / a;
  return out.set(v.x * s, v.y * s, v.z * s, Math.cos(a)).normalize();
}

interface SquadTrack {
  readonly times: number[];
  readonly quats: THREE.Quaternion[];
  readonly a: THREE.Quaternion[];
  readonly b: THREE.Quaternion[];
}

function buildSquadTrack(keys: ReadonlyArray<{ tick: number; quat: THREE.Quaternion }>): SquadTrack {
  const n = keys.length;
  const times = keys.map((k) => k.tick);
  const quats = keys.map((k) => k.quat.clone().normalize());
  for (let i = 1; i < n; i++) {
    const q = quats[i]!;
    if (quats[i - 1]!.dot(q) < 0) {
      q.set(-q.x, -q.y, -q.z, -q.w);
    }
  }

  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0 || i === n - 1) {
      tangents.push(new THREE.Vector3());
      continue;
    }
    const dtPrev = Math.max(1e-4, times[i]! - times[i - 1]!);
    const dtNext = Math.max(1e-4, times[i + 1]! - times[i]!);

    _sqTmpQInv.copy(quats[i - 1]!).invert();
    _sqTmpQ0.multiplyQuaternions(_sqTmpQInv, quats[i]!);
    quatLog(_sqTmpQ0, _sqTmpDPrev);

    _sqTmpQInv.copy(quats[i]!).invert();
    _sqTmpQ1.multiplyQuaternions(_sqTmpQInv, quats[i + 1]!);
    quatLog(_sqTmpQ1, _sqTmpDNext);

    // Zero slope when entering or leaving a stationary hold so holds never bow or overshoot
    if (_sqTmpDPrev.lengthSq() < 1e-8 || _sqTmpDNext.lengthSq() < 1e-8) {
      tangents.push(new THREE.Vector3());
      continue;
    }

    _sqTmpDPrev.divideScalar(dtPrev);
    _sqTmpDNext.divideScalar(dtNext);

    // Bessel / time-weighted tangent for non-uniform key spacing
    const v = new THREE.Vector3()
      .addScaledVector(_sqTmpDPrev, dtNext)
      .addScaledVector(_sqTmpDNext, dtPrev)
      .divideScalar(dtPrev + dtNext);
    tangents.push(v);
  }

  const a: THREE.Quaternion[] = [];
  const b: THREE.Quaternion[] = [];
  for (let i = 0; i < n - 1; i++) {
    const h = Math.max(1e-4, times[i + 1]! - times[i]!);
    const qi = quats[i]!;
    const qNext = quats[i + 1]!;
    _sqTmpQInv.copy(qi).invert();
    _sqTmpQ0.multiplyQuaternions(_sqTmpQInv, qNext);
    quatLog(_sqTmpQ0, _sqTmpLog);

    if (_sqTmpLog.lengthSq() < 1e-8) {
      a.push(qi.clone());
      b.push(qNext.clone());
      continue;
    }

    _sqTmpVel.copy(tangents[i]!).multiplyScalar(h).sub(_sqTmpLog).multiplyScalar(0.5);
    if (_sqTmpVel.length() > 0.45) _sqTmpVel.setLength(0.45);
    quatExp(_sqTmpVel, _sqTmpExp);
    const ai = qi.clone().multiply(_sqTmpExp);

    _sqTmpVel.copy(_sqTmpLog).addScaledVector(tangents[i + 1]!, -h).multiplyScalar(0.5);
    if (_sqTmpVel.length() > 0.45) _sqTmpVel.setLength(0.45);
    quatExp(_sqTmpVel, _sqTmpExp);
    const bi = qNext.clone().multiply(_sqTmpExp);
    if (ai.dot(bi) < 0) bi.set(-bi.x, -bi.y, -bi.z, -bi.w);
    a.push(ai);
    b.push(bi);
  }

  return { times, quats, a, b };
}

function evalSquadTrack(track: SquadTrack, t: number, out = new THREE.Quaternion()): THREE.Quaternion {
  const { times, quats, a, b } = track;
  const n = times.length;
  if (t <= times[0]!) return out.copy(quats[0]!);
  if (t >= times[n - 1]!) return out.copy(quats[n - 1]!);

  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    if (t <= times[i + 1]!) {
      idx = i;
      break;
    }
  }
  const h = Math.max(1e-5, times[idx + 1]! - times[idx]!);
  const u = clamp01((t - times[idx]!) / h);
  _sqTmpP.slerpQuaternions(quats[idx]!, quats[idx + 1]!, u);
  _sqTmpQ.slerpQuaternions(a[idx]!, b[idx]!, u);
  return out.slerpQuaternions(_sqTmpP, _sqTmpQ, 2 * u * (1 - u));
}

function evalHermiteScalar(
  t: number,
  t0: number,
  t1: number,
  v0: number,
  v1: number,
  m0: number,
  m1: number
): number {
  const h = Math.max(1e-5, t1 - t0);
  const u = clamp01((t - t0) / h);
  const u2 = u * u;
  const u3 = u2 * u;
  return (
    (2 * u3 - 3 * u2 + 1) * v0 +
    (u3 - 2 * u2 + u) * (h * m0) +
    (-2 * u3 + 3 * u2) * v1 +
    (u3 - u2) * (h * m1)
  );
}

interface ScalarKey {
  readonly tick: number;
  readonly value: number;
  readonly m?: number;
}

function evalHermiteKeyList(keys: ReadonlyArray<ScalarKey>, t: number): number {
  const n = keys.length;
  if (t <= keys[0]!.tick) return keys[0]!.value;
  if (t >= keys[n - 1]!.tick) return keys[n - 1]!.value;
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    if (t <= keys[i + 1]!.tick) {
      idx = i;
      break;
    }
  }
  const k0 = keys[idx]!;
  const k1 = keys[idx + 1]!;
  const m0 = k0.m ?? 0;
  const m1 = k1.m ?? 0;
  return evalHermiteScalar(t, k0.tick, k1.tick, k0.value, k1.value, m0, m1);
}

function computeCatmullRomScalarTangents(
  times: readonly number[],
  values: readonly number[]
): number[] {
  const n = times.length;
  const tangents: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0 || i === n - 1) {
      tangents.push(0);
      continue;
    }
    const dtPrev = Math.max(1e-4, times[i]! - times[i - 1]!);
    const dtNext = Math.max(1e-4, times[i + 1]! - times[i]!);
    const dvPrev = values[i]! - values[i - 1]!;
    const dvNext = values[i + 1]! - values[i]!;
    if (Math.abs(dvPrev) < 1e-6 || Math.abs(dvNext) < 1e-6) {
      tangents.push(0);
      continue;
    }
    const dPrev = dvPrev / dtPrev;
    const dNext = dvNext / dtNext;
    tangents.push((dPrev * dtNext + dNext * dtPrev) / (dtPrev + dtNext));
  }
  return tangents;
}

function evalSplineVec3(
  times: readonly number[],
  xs: readonly number[],
  ys: readonly number[],
  zs: readonly number[],
  tx: readonly number[],
  ty: readonly number[],
  tz: readonly number[],
  t: number,
  out = new THREE.Vector3()
): THREE.Vector3 {
  const n = times.length;
  if (t <= times[0]!) return out.set(xs[0]!, ys[0]!, zs[0]!);
  if (t >= times[n - 1]!) return out.set(xs[n - 1]!, ys[n - 1]!, zs[n - 1]!);
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    if (t <= times[i + 1]!) {
      idx = i;
      break;
    }
  }
  const t0 = times[idx]!;
  const t1 = times[idx + 1]!;
  return out.set(
    evalHermiteScalar(t, t0, t1, xs[idx]!, xs[idx + 1]!, tx[idx]!, tx[idx + 1]!),
    evalHermiteScalar(t, t0, t1, ys[idx]!, ys[idx + 1]!, ty[idx]!, ty[idx + 1]!),
    evalHermiteScalar(t, t0, t1, zs[idx]!, zs[idx + 1]!, tz[idx]!, tz[idx + 1]!)
  );
}

/**
 * Strong ease-in dash profile: ~1 tick coil (`<= 0.008`), rapid high-speed burst across P,
 * `~0.6%` (`2.5–3cm`) overshoot near arrival, and clean settle to `1.000` at `tEnd`.
 */
function evalDashProgress(
  t: number,
  tStart: number,
  tCoilEnd: number,
  tPeak: number,
  tEnd: number,
  power: number,
  overshootAmp = 0.006
): number {
  if (t <= tStart) return 0;
  if (t >= tEnd) return 1;
  if (t <= tCoilEnd) {
    const s = (t - tStart) / Math.max(1e-4, tCoilEnd - tStart);
    return 0.006 * s * s;
  }
  if (t <= tPeak) {
    const s = (t - tCoilEnd) / Math.max(1e-4, tPeak - tCoilEnd);
    return 0.006 + (1 + overshootAmp - 0.006) * Math.pow(s, power);
  }
  const s = (t - tPeak) / Math.max(1e-4, tEnd - tPeak);
  return 1 + overshootAmp * (1 - smoothstep01(s));
}

function evalPhongLoiHipsAndYaw(
  t: number,
  D: number,
  idleHipsPos: THREE.Vector3
): { x: number; y: number; z: number; ry: number } {
  const ox = idleHipsPos.x;
  const oy = idleHipsPos.y;
  const oz = idleHipsPos.z;

  const ax = -1.0;
  const az = D + 2.2;
  const bx = 1.2;
  const bz = D - 2.2;
  const cx = -1.3;
  const cz = D + 1.8;
  const ex = 1.4;
  const ez = D - 1.6;
  const fx = -1.2;
  const fz = D - 0.6;
  const jx = 0.0;
  const jz = D - 0.7;

  const yaw1 = Math.atan2(ax - ox, az - oz); // ~ -0.20 rad
  const yaw2 = Math.atan2(bx - ax, bz - az); // ~ +2.68 rad
  const yaw3 = Math.PI * 2 + Math.atan2(cx - bx, cz - bz); // ~ +5.72 rad
  const yaw4Start = yaw3;
  const x48 = lerpNum(cx, ex, evalDashProgress(48, 43.3, 44.5, 48.75, 49.05, 1.5, 0.006));
  const z48 = lerpNum(cz, ez, evalDashProgress(48, 43.3, 44.5, 48.75, 49.05, 1.5, 0.006));
  let yaw4At48 = Math.atan2(-x48, D - z48);
  while (yaw4At48 < yaw4Start + Math.PI) yaw4At48 += Math.PI * 2;
  const yaw4End = yaw4Start + Math.PI * 2;
  const rawYaw5 = Math.atan2(fx - ex, fz - ez);
  let yaw5 = rawYaw5;
  while (yaw5 < yaw4End - Math.PI) yaw5 += Math.PI * 2;
  while (yaw5 > yaw4End + Math.PI) yaw5 -= Math.PI * 2;
  const yawJump = Math.PI * 4; // clean facing +Z toward P

  // C1-smooth hips yaw curve: peaks at t=24.5 (L1), 32.5 (L2), 38.5 (L3), 45.4 (L4), NO spin after tick 66!
  const ryKeys: ScalarKey[] = [
    { tick: 0, value: 0.24, m: 0 },
    { tick: 18, value: 0.38, m: 0 },
    { tick: 21.0, value: 0.34, m: -0.05 },
    { tick: 24.5, value: 0.06, m: -0.22 },
    { tick: 27.5, value: yaw1, m: 0 },
    { tick: 31.0, value: yaw1, m: 0 },
    { tick: 32.7, value: 0.5 * (yaw1 + yaw2), m: (yaw2 - yaw1) * 0.45 },
    { tick: 34.5, value: yaw2, m: 0 },
    { tick: 37.0, value: yaw2, m: 0 },
    { tick: 38.7, value: 0.5 * (yaw2 + yaw3), m: (yaw3 - yaw2) * 0.45 },
    { tick: 40.5, value: yaw3, m: 0 },
    { tick: 42.8, value: yaw3, m: 0 },
    { tick: 45.5, value: 0.5 * (yaw3 + yaw4At48), m: (yaw4At48 - yaw3) * 0.28 },
    { tick: 48.0, value: yaw4At48, m: 0.12 },
    { tick: 50.5, value: yaw5, m: 0 },
    { tick: 55.2, value: yaw5, m: 0 },
    { tick: 60.0, value: yawJump, m: 0 },
    { tick: 150.0, value: yawJump, m: 0 },
  ];
  const ry = evalHermiteKeyList(ryKeys, t);

  let x = ox;
  let z = oz;

  if (t < 24) {
    x = ox;
    z = oz;
  } else if (t < 33) {
    const u = evalDashProgress(t, 24.0, 25.5, 30.8, 31.15, 3.0, 0.006);
    const curveIn = 0.36 * Math.sin(Math.PI * clamp01(u));
    x = lerpNum(ox, ax, u) + curveIn;
    z = lerpNum(oz, az, u);
  } else if (t < 39) {
    const u = evalDashProgress(t, 33.0, 34.0, 36.8, 37.15, 1.8, 0.006);
    x = lerpNum(ax, bx, u);
    z = lerpNum(az, bz, u);
  } else if (t < 43.3) {
    const u = evalDashProgress(t, 39.0, 40.0, 42.8, 43.1, 1.8, 0.006);
    x = lerpNum(bx, cx, u);
    z = lerpNum(bz, cz, u);
  } else if (t < 49.3) {
    const u = evalDashProgress(t, 43.3, 44.5, 48.75, 49.05, 1.5, 0.006);
    x = lerpNum(cx, ex, u);
    z = lerpNum(cz, ez, u);
  } else if (t < 55.2) {
    const u = evalDashProgress(t, 49.3, 50.5, 54.75, 55.05, 1.7, 0.006);
    x = lerpNum(ex, fx, u);
    z = lerpNum(ez, fz, u);
  } else if (t < 62.0) {
    const u = easeOutCubic((t - 55.2) / 5.5);
    x = lerpNum(fx, jx, u);
    z = lerpNum(fz, jz, u);
  } else if (t < 84.0) {
    // Slam & planted hold at J, plus halberd extraction prep (82..84)
    x = jx;
    z = jz;
  } else if (t < 101.0) {
    // Athletic back-hop return (84..100 main flight, soft settle by 101) -> (ox, oz), facing P
    const u = easeInOutQuad((t - 84.0) / 16.0);
    x = lerpNum(jx, ox, u);
    z = lerpNum(jz, oz, u);
  } else {
    // Stand up smoothly at origin (ox, oz), zero offset from tick 125..150
    x = ox;
    z = oz;
  }

  // Vertical trajectory `y` relative to `oy` (idle hips height ~0.735m)
  let y = oy;
  if (t < 6) {
    y = lerpNum(oy, oy - 0.30, smoothstep01(t / 6));
  } else if (t < 20) {
    y = oy - 0.30;
  } else if (t < 24) {
    y = lerpNum(oy - 0.30, oy - 0.35, smoothstep01((t - 20) / 4));
  } else if (t < 31) {
    y = lerpNum(oy - 0.35, oy - 0.24, smoothstep01((t - 24) / 7));
  } else if (t < 34) {
    y = oy - 0.24;
  } else if (t < 37) {
    y = lerpNum(oy - 0.24, oy - 0.22, smoothstep01((t - 34) / 3));
  } else if (t < 40) {
    y = oy - 0.22;
  } else if (t < 44) {
    y = lerpNum(oy - 0.22, oy - 0.20, smoothstep01((t - 40) / 3));
  } else if (t < 49) {
    y = lerpNum(oy - 0.20, oy - 0.22, smoothstep01((t - 44) / 5));
  } else if (t < 52) {
    y = lerpNum(oy - 0.22, oy - 0.50, smoothstep01((t - 49.5) / 2.5));
  } else if (t < 55.2) {
    y = oy - 0.50;
  } else if (t < 61.2) {
    const s = (t - 55.2) / 6.0;
    const arc = 1 - Math.pow(1 - s, 2.2);
    y = lerpNum(oy - 0.50, oy + 1.66, arc);
  } else if (t < 66.0) {
    const s = (t - 61.2) / 4.8;
    y = lerpNum(oy + 1.66, oy - 0.06, Math.pow(s, 1.85));
  } else if (t < 82.0) {
    let tremor = 0;
    if (t >= 66.2 && t <= 69.0) {
      tremor = Math.abs(Math.sin((t - 66.2) * Math.PI * 1.4)) * 0.015 * (1 - (t - 66.2) / 2.8);
    }
    y = oy - 0.06 + tremor;
  } else if (t < 85.0) {
    // Pull halberd free and coil slightly before hopping back
    y = lerpNum(oy - 0.06, oy - 0.14, smoothstep01((t - 82.0) / 3.0));
  } else if (t < 100.0) {
    // Back-hop arc (~0.52m high), body stays upright facing P
    const s = (t - 85.0) / 15.0;
    const base = lerpNum(oy - 0.14, oy - 0.12, s);
    y = base + Math.sin(s * Math.PI) * 0.52;
  } else if (t < 105.0) {
    // Soft landing knee absorption
    y = lerpNum(oy - 0.12, oy - 0.15, Math.sin(((t - 100.0) / 5.0) * Math.PI) * 0.5 + 0.5 * ((t - 100.0) / 5.0));
  } else if (t < 125.0) {
    // Stand up smoothly to exact idle height by tick 125
    y = lerpNum(oy - 0.135, oy, smoothstep01((t - 105.0) / 20.0));
  } else {
    y = oy;
  }

  return { x, y, z, ry };
}

interface PhongLoiChestKey {
  readonly tick: number;
  readonly pitch: number; // world forward lean (+rx)
  readonly yaw: number;   // world unwrapped yaw (rad)
  readonly roll: number;  // world side tilt (+rz)
}

interface PhongLoiLegsKey {
  readonly tick: number;
  readonly hipsRx: number;
  readonly hipsRz: number;
  readonly thighL: [number, number, number];
  readonly shinLRx: number;
  readonly footLRx: number;
  readonly footLRz: number;
  readonly thighR: [number, number, number];
  readonly shinRRx: number;
  readonly footRRx: number;
  readonly footRRz: number;
}

interface PhongLoiWeaponKey {
  readonly tick: number;
  readonly gripRightChest: [number, number, number];
  readonly shaftDir: [number, number, number];
  readonly edgeHint: [number, number, number];
  readonly gripSlide: number;
}

interface PhongLoiSplineSet {
  readonly chestWorldTrack: SquadTrack;
  readonly hipsTiltTrack: SquadTrack;
  readonly thighLTrack: SquadTrack;
  readonly shinLTrack: SquadTrack;
  readonly footLTrack: SquadTrack;
  readonly thighRTrack: SquadTrack;
  readonly shinRTrack: SquadTrack;
  readonly footRTrack: SquadTrack;
  readonly weaponHipsQuatTrack: SquadTrack;
  readonly weaponTimes: number[];
  readonly gripX: number[];
  readonly gripY: number[];
  readonly gripZ: number[];
  readonly gripTx: number[];
  readonly gripTy: number[];
  readonly gripTz: number[];
  readonly slideVals: number[];
  readonly slideTangents: number[];
}

const phongLoiSplineCache = new Map<string, PhongLoiSplineSet>();

function getPhongLoiSplineSet(D: number): PhongLoiSplineSet {
  const cacheKey = D.toFixed(3);
  const cached = phongLoiSplineCache.get(cacheKey);
  if (cached) return cached;

  const ox = 0;
  const oz = 0;
  const ax = -1.0;
  const az = D + 2.2;
  const bx = 1.2;
  const bz = D - 2.2;
  const cx = -1.3;
  const cz = D + 1.8;
  const ex = 1.4;
  const ez = D - 1.6;
  const fx = -1.2;
  const fz = D - 0.6;

  const yaw1 = Math.atan2(ax - ox, az - oz);
  const yaw2 = Math.atan2(bx - ax, bz - az);
  const yaw3 = Math.PI * 2 + Math.atan2(cx - bx, cz - bz);
  const yaw4Start = yaw3;
  const x48 = lerpNum(cx, ex, evalDashProgress(48, 43.3, 44.5, 48.75, 49.05, 1.5, 0.006));
  const z48 = lerpNum(cz, ez, evalDashProgress(48, 43.3, 44.5, 48.75, 49.05, 1.5, 0.006));
  let yaw4At48 = Math.atan2(-x48, D - z48);
  while (yaw4At48 < yaw4Start + Math.PI) yaw4At48 += Math.PI * 2;
  const yaw4End = yaw4Start + Math.PI * 2;
  let yaw5 = Math.atan2(fx - ex, fz - ez);
  while (yaw5 < yaw4End - Math.PI) yaw5 += Math.PI * 2;
  while (yaw5 > yaw4End + Math.PI) yaw5 -= Math.PI * 2;
  const yawJump = Math.PI * 4;

  // 1. World-space chest orientation keys (SQUAD spline):
  //    Peaks lag hips by 1-2 ticks on dashes 1-4; unimodal velocity in every [hit_i, hit_{i+1}]!
  const chestKeys: PhongLoiChestKey[] = [
    { tick: 0, pitch: 0.02, yaw: 0.13, roll: 0.0 },
    { tick: 6, pitch: 0.22, yaw: 0.24, roll: -0.04 },
    { tick: 20, pitch: 0.28, yaw: 0.52, roll: -0.06 },
    // Dash 1 windup coil (twist >= +25 deg relative to hips turning toward yaw1)
    { tick: 24, pitch: 0.34, yaw: 0.68, roll: -0.08 },
    // Whip through Dash 1 (peak chest omega at t=26, after hips peak at t=24)
    { tick: 26.8, pitch: 0.56, yaw: yaw1 - 0.02, roll: 0.04 },
    { tick: 30.0, pitch: 0.72, yaw: yaw1 - 0.18, roll: 0.04 },
    // Stop A pivot lag -> chest coils -45 deg behind hips, then whips peaking at t=34 (hips @ 32)
    { tick: 32.5, pitch: 0.52, yaw: yaw1 + 0.55, roll: -0.08 },
    { tick: 34.4, pitch: 0.60, yaw: 0.5 * (yaw1 + yaw2) + 0.35, roll: 0.06 },
    { tick: 36.0, pitch: 0.72, yaw: yaw2 + 0.14, roll: 0.04 },
    // Stop B pivot lag -> chest coils -45 deg behind hips, then whips peaking at t=40 (hips @ 38)
    { tick: 38.5, pitch: 0.36, yaw: yaw2 + 0.65, roll: -0.14 },
    { tick: 40.2, pitch: 0.48, yaw: 0.5 * (yaw2 + yaw3) + 0.25, roll: 0.14 },
    { tick: 42.0, pitch: 0.50, yaw: yaw3 + 0.08, roll: 0.06 },
    // Dash 4 360° spin: chest lags behind hips (hips peaks at 45, chest peaks at 46..47)
    // Intermediate key at 45.8 guarantees < 110 deg step on S^3 so spin never wraps backwards
    { tick: 44.2, pitch: 0.32, yaw: yaw3 + 1.25, roll: -0.10 },
    { tick: 45.8, pitch: 0.28, yaw: yaw3 + 2.85, roll: -0.12 },
    { tick: 47.0, pitch: 0.30, yaw: yaw3 + 4.55, roll: -0.10 },
    { tick: 48.0, pitch: 0.36, yaw: yaw4At48 - 0.32, roll: -0.06 },
    // Dash 5 low skim: decelerates 48->50 into +41 deg coil, accelerates 50->54 through Hit 54
    { tick: 50.0, pitch: 0.56, yaw: yaw5 + 0.72, roll: -0.16 },
    { tick: 52.5, pitch: 0.82, yaw: yaw5 + 0.22, roll: 0.04 },
    { tick: 54.0, pitch: 0.76, yaw: yaw5 - 0.50, roll: 0.16 },
    // Smooth leap 54->60 monotonically decelerating into apex arch at 60..62
    { tick: 60.0, pitch: -0.64, yaw: yawJump, roll: 0.0 },
    { tick: 61.8, pitch: -0.68, yaw: yawJump, roll: 0.0 },
    { tick: 64.2, pitch: -0.24, yaw: yawJump + 0.02, roll: 0.0 },
    { tick: 66.0, pitch: 0.78, yaw: yawJump + 0.04, roll: 0.0 },
    // Slight slam follow-through at 67.0 so slam accelerates right up to t=66
    { tick: 67.2, pitch: 0.89, yaw: yawJump + 0.04, roll: 0.0 },
    { tick: 69.5, pitch: 0.84, yaw: yawJump + 0.04, roll: 0.0 },
    { tick: 82.0, pitch: 0.84, yaw: yawJump + 0.04, roll: 0.0 },
    // Pull halberd & back-hop facing P (NO spin!)
    { tick: 86.0, pitch: 0.38, yaw: yawJump - 0.06, roll: -0.04 },
    { tick: 93.0, pitch: 0.22, yaw: yawJump - 0.04, roll: 0.0 },
    { tick: 100.0, pitch: 0.28, yaw: yawJump + 0.02, roll: 0.0 },
    { tick: 112.0, pitch: 0.12, yaw: yawJump + 0.06, roll: 0.0 },
    { tick: 125.0, pitch: 0.02, yaw: yawJump + 0.13, roll: 0.0 },
    { tick: 150.0, pitch: 0.02, yaw: yawJump + 0.13, roll: 0.0 },
  ];

  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const chestTrackInputs: Array<{ tick: number; quat: THREE.Quaternion }> = [];
  for (const k of chestKeys) {
    tmpEuler.set(k.pitch, k.yaw, k.roll, 'YXZ');
    const q = new THREE.Quaternion().setFromEuler(tmpEuler);
    if (k.tick === 60.0 && chestTrackInputs.length > 0) {
      const prev = chestTrackInputs[chestTrackInputs.length - 1]!;
      const qTarget = q.clone();
      if (prev.quat.dot(qTarget) < 0) qTarget.set(-qTarget.x, -qTarget.y, -qTarget.z, -qTarget.w);
      // Exact geodesic deceleration knots along q54 -> q60 so each step <= 60 deg and monotonically slows
      chestTrackInputs.push(
        { tick: 55.5, quat: prev.quat.clone().slerp(qTarget, 0.44) },
        { tick: 57.2, quat: prev.quat.clone().slerp(qTarget, 0.78) }
      );
    }
    chestTrackInputs.push({ tick: k.tick, quat: q });
  }
  const chestWorldTrack = buildSquadTrack(chestTrackInputs);

  // 2. Dynamic footwork & hips pelvic tilt keys (SQUAD per joint)
  const legKeys: PhongLoiLegsKey[] = [
    {
      tick: 0,
      hipsRx: 0.03,
      hipsRz: 0,
      thighL: [-0.14, 0.08, 0.10],
      shinLRx: 0.24,
      footLRx: -0.10,
      footLRz: 0,
      thighR: [0.08, -0.08, -0.10],
      shinRRx: 0.18,
      footRRx: -0.18,
      footRRz: 0,
    },
    {
      tick: 6,
      hipsRx: 0.14,
      hipsRz: 0,
      thighL: [-0.94, 0.26, 0.46],
      shinLRx: 1.48,
      footLRx: -0.56,
      footLRz: -0.16,
      thighR: [-0.94, -0.26, -0.46],
      shinRRx: 1.48,
      footRRx: -0.56,
      footRRz: 0.16,
    },
    {
      tick: 20,
      hipsRx: 0.18,
      hipsRz: -0.04,
      thighL: [-0.98, 0.28, 0.48],
      shinLRx: 1.54,
      footLRx: -0.58,
      footLRz: -0.16,
      thighR: [-0.96, -0.26, -0.46],
      shinRRx: 1.50,
      footRRx: -0.56,
      footRRz: 0.16,
    },
    // 24: Launch prep — weight pushes off right toes, left knee drives forward
    {
      tick: 24,
      hipsRx: 0.34,
      hipsRz: 0.05,
      thighL: [-1.10, 0.14, 0.26],
      shinLRx: 1.62,
      footLRx: -0.42,
      footLRz: -0.08,
      thighR: [0.34, -0.14, -0.20],
      shinRRx: 0.56,
      footRRx: 0.24,
      footRRz: 0.08,
    },
    // 27: Mid-dash 1 stride (front leg cycling forward, back leg pushing on tiptoe)
    {
      tick: 27,
      hipsRx: 0.42,
      hipsRz: 0.02,
      thighL: [-0.88, 0.10, 0.14],
      shinLRx: 0.96,
      footLRx: 0.10,
      footLRz: 0,
      thighR: [0.76, -0.10, -0.12],
      shinRRx: 0.22,
      footRRx: 0.32,
      footRRz: 0,
    },
    // 30: Hit 1 plant — front L knee <= 110°, back R straight >= 155°, back heel lifted
    {
      tick: 30,
      hipsRx: 0.44,
      hipsRz: 0,
      thighL: [-1.24, 0.08, 0.10],
      shinLRx: 1.40,
      footLRx: -0.18,
      footLRz: 0,
      thighR: [0.90, -0.08, -0.10],
      shinRRx: 0.02,
      footRRx: 0.28,
      footRRz: 0,
    },
    // 32: Stop A 180° pivot — weight transfer + kiễng mũi chân on pivot foot
    {
      tick: 32,
      hipsRx: 0.26,
      hipsRz: -0.06,
      thighL: [-0.72, 0.20, 0.26],
      shinLRx: 1.14,
      footLRx: 0.34,
      footLRz: 0,
      thighR: [-0.46, -0.18, -0.24],
      shinRRx: 0.92,
      footRRx: -0.30,
      footRRz: 0,
    },
    // 33.8: Mid-dash 2 stride (switching lead to R leg!)
    {
      tick: 33.8,
      hipsRx: 0.34,
      hipsRz: 0.04,
      thighL: [0.46, 0.14, 0.20],
      shinLRx: 0.48,
      footLRx: 0.28,
      footLRz: 0,
      thighR: [-0.94, -0.14, -0.20],
      shinRRx: 1.24,
      footRRx: 0.08,
      footRRz: 0,
    },
    // 36: Hit 2 plant — front R knee <= 110°, back L straight >= 155°
    {
      tick: 36,
      hipsRx: 0.44,
      hipsRz: 0,
      thighL: [0.90, 0.08, 0.10],
      shinLRx: 0.02,
      footLRx: 0.28,
      footLRz: 0,
      thighR: [-1.24, -0.08, -0.10],
      shinRRx: 1.40,
      footRRx: -0.18,
      footRRz: 0,
    },
    // 38: Stop B 180° pivot — tiptoe pivot switching back to L lead
    {
      tick: 38,
      hipsRx: 0.24,
      hipsRz: 0.06,
      thighL: [-0.48, 0.18, 0.24],
      shinLRx: 0.96,
      footLRx: -0.28,
      footLRz: 0,
      thighR: [-0.70, -0.20, -0.24],
      shinRRx: 1.10,
      footRRx: 0.36,
      footRRz: 0,
    },
    // 40: Dash 3 drive
    {
      tick: 40,
      hipsRx: 0.30,
      hipsRz: -0.04,
      thighL: [-1.05, 0.12, 0.18],
      shinLRx: 1.32,
      footLRx: -0.18,
      footLRz: 0,
      thighR: [0.62, -0.12, -0.18],
      shinRRx: 0.28,
      footRRx: 0.24,
      footRRz: 0,
    },
    // 42: Hit 3 diagonal cleave plant
    {
      tick: 42,
      hipsRx: 0.36,
      hipsRz: 0,
      thighL: [-1.12, 0.12, 0.16],
      shinLRx: 1.28,
      footLRx: -0.20,
      footLRz: 0,
      thighR: [0.76, -0.12, -0.16],
      shinRRx: 0.18,
      footRRx: 0.20,
      footRRz: 0,
    },
    // 45.4: Dash 4 spin — tiptoe pivot + sweeping step
    {
      tick: 45.4,
      hipsRx: 0.20,
      hipsRz: -0.08,
      thighL: [-0.74, 0.22, 0.28],
      shinLRx: 1.12,
      footLRx: 0.38,
      footLRz: 0,
      thighR: [-0.34, -0.22, -0.30],
      shinRRx: 0.72,
      footRRx: 0.28,
      footRRz: 0,
    },
    // 48: Hit 4 spin sweep finish
    {
      tick: 48,
      hipsRx: 0.22,
      hipsRz: 0.04,
      thighL: [-0.66, 0.18, 0.30],
      shinLRx: 1.02,
      footLRx: -0.32,
      footLRz: 0,
      thighR: [-0.52, -0.18, -0.30],
      shinRRx: 0.92,
      footRRx: -0.28,
      footRRz: 0,
    },
    // 51.5: Dash 5 dropping into ultra-low skim
    {
      tick: 51.5,
      hipsRx: 0.44,
      hipsRz: -0.10,
      thighL: [-0.78, 0.24, 0.44],
      shinLRx: 1.16,
      footLRx: -0.22,
      footLRz: -0.12,
      thighR: [0.18, -0.22, -0.42],
      shinRRx: 0.62,
      footRRx: 0.16,
      footRRz: 0.12,
    },
    // 54: Hit 5 low skim across P
    {
      tick: 54,
      hipsRx: 0.74,
      hipsRz: -0.14,
      thighL: [-0.42, 0.22, 0.62],
      shinLRx: 0.56,
      footLRx: -0.12,
      footLRz: 0,
      thighR: [0.38, -0.22, -0.58],
      shinRRx: 0.44,
      footRRx: 0.14,
      footRRz: 0,
    },
    // 55.2: Low split touch at F before leap
    {
      tick: 55.2,
      hipsRx: 0.38,
      hipsRz: 0,
      thighL: [-0.92, 0.34, 0.78],
      shinLRx: 1.05,
      footLRx: -0.18,
      footLRz: -0.22,
      thighR: [-0.52, -0.34, -0.82],
      shinRRx: 0.92,
      footRRx: -0.14,
      footRRz: 0.22,
    },
    // 58.2: Launch climb
    {
      tick: 58.2,
      hipsRx: -0.12,
      hipsRz: 0,
      thighL: [-0.88, 0.10, 0.16],
      shinLRx: 1.38,
      footLRx: 0.26,
      footLRz: 0,
      thighR: [-0.48, -0.10, -0.16],
      shinRRx: 1.22,
      footRRx: 0.28,
      footRRz: 0,
    },
    // 61.5: Peak leap knee tuck
    {
      tick: 61.5,
      hipsRx: -0.22,
      hipsRz: 0,
      thighL: [-1.04, 0.10, 0.16],
      shinLRx: 1.54,
      footLRx: 0.30,
      footLRz: 0,
      thighR: [-0.56, -0.10, -0.16],
      shinRRx: 1.32,
      footRRx: 0.32,
      footRRz: 0,
    },
    // 64.0: Descending drive
    {
      tick: 64.0,
      hipsRx: 0.08,
      hipsRz: 0,
      thighL: [-0.88, 0.12, 0.18],
      shinLRx: 1.32,
      footLRx: 0.06,
      footLRz: 0,
      thighR: [-0.32, -0.12, -0.18],
      shinRRx: 1.02,
      footRRx: 0.10,
      footRRz: 0,
    },
    // 66.0: Slam impact crouch
    {
      tick: 66.0,
      hipsRx: 0.26,
      hipsRz: 0,
      thighL: [-0.94, 0.16, 0.22],
      shinLRx: 1.36,
      footLRx: -0.34,
      footLRz: 0,
      thighR: [0.22, -0.16, -0.22],
      shinRRx: 0.88,
      footRRx: -0.16,
      footRRz: 0,
    },
    // 68.5..82.0: Planted hold
    {
      tick: 68.5,
      hipsRx: 0.28,
      hipsRz: 0,
      thighL: [-0.96, 0.16, 0.22],
      shinLRx: 1.38,
      footLRx: -0.34,
      footLRz: 0,
      thighR: [0.22, -0.16, -0.22],
      shinRRx: 0.90,
      footRRx: -0.16,
      footRRz: 0,
    },
    {
      tick: 82.0,
      hipsRx: 0.28,
      hipsRz: 0,
      thighL: [-0.96, 0.16, 0.22],
      shinLRx: 1.38,
      footLRx: -0.34,
      footLRz: 0,
      thighR: [0.22, -0.16, -0.22],
      shinRRx: 0.90,
      footRRx: -0.16,
      footRRz: 0,
    },
    // 86.0: Pull halberd out & push off backward
    {
      tick: 86.0,
      hipsRx: 0.14,
      hipsRz: 0,
      thighL: [-0.74, 0.12, 0.16],
      shinLRx: 1.18,
      footLRx: 0.18,
      footLRz: 0,
      thighR: [-0.46, -0.12, -0.16],
      shinRRx: 0.96,
      footRRx: 0.20,
      footRRz: 0,
    },
    // 93.0: Mid back-hop tuck (facing P)
    {
      tick: 93.0,
      hipsRx: 0.06,
      hipsRz: 0,
      thighL: [-0.66, 0.10, 0.14],
      shinLRx: 1.06,
      footLRx: 0.22,
      footLRz: 0,
      thighR: [-0.44, -0.10, -0.14],
      shinRRx: 0.88,
      footRRx: 0.24,
      footRRz: 0,
    },
    // 100.5: Landing absorption at origin
    {
      tick: 100.5,
      hipsRx: 0.14,
      hipsRz: 0,
      thighL: [-0.56, 0.12, 0.14],
      shinLRx: 0.98,
      footLRx: -0.34,
      footLRz: 0,
      thighR: [0.14, -0.12, -0.14],
      shinRRx: 0.56,
      footRRx: -0.24,
      footRRz: 0,
    },
    // 112.0: Rising to guard
    {
      tick: 112.0,
      hipsRx: 0.06,
      hipsRz: 0,
      thighL: [-0.28, 0.10, 0.12],
      shinLRx: 0.48,
      footLRx: -0.20,
      footLRz: 0,
      thighR: [0.12, -0.10, -0.12],
      shinRRx: 0.32,
      footRRx: -0.18,
      footRRz: 0,
    },
    // 125..150: Exact idle guard settle
    {
      tick: 125.0,
      hipsRx: 0.03,
      hipsRz: 0,
      thighL: [-0.14, 0.08, 0.10],
      shinLRx: 0.24,
      footLRx: -0.10,
      footLRz: 0,
      thighR: [0.08, -0.08, -0.10],
      shinRRx: 0.18,
      footRRx: -0.18,
      footRRz: 0,
    },
    {
      tick: 150.0,
      hipsRx: 0.03,
      hipsRz: 0,
      thighL: [-0.14, 0.08, 0.10],
      shinLRx: 0.24,
      footLRx: -0.10,
      footLRz: 0,
      thighR: [0.08, -0.08, -0.10],
      shinRRx: 0.18,
      footRRx: -0.18,
      footRRz: 0,
    },
  ];

  const makeQuatTrack = (fn: (k: PhongLoiLegsKey) => [number, number, number]) =>
    buildSquadTrack(
      legKeys.map((k) => {
        const [rx, ry, rz] = fn(k);
        tmpEuler.set(rx, ry, rz, 'YXZ');
        return { tick: k.tick, quat: new THREE.Quaternion().setFromEuler(tmpEuler) };
      })
    );

  // 3. Weapon choreography keys (evaluated in hipsYawSpace via SQUAD + cubic grip slide!)
  //    Each dash pulls halberd back behind shoulder on windup, then swings >= 60 deg in [hit-4, hit]
  //    through P while sliding hands along shaft on extended thrusts.
  const weaponKeys: PhongLoiWeaponKey[] = [
    { tick: 0, gripRightChest: [-0.15, 0.06, 0.25], shaftDir: [-0.68, 0.56, 0.47], edgeHint: [-0.38, 0.0, 0.92], gripSlide: 0 },
    { tick: 6, gripRightChest: [-0.12, -0.02, 0.26], shaftDir: [-0.72, 0.12, 0.68], edgeHint: [-0.55, -0.20, 0.81], gripSlide: 0 },
    { tick: 20, gripRightChest: [-0.16, 0.04, 0.16], shaftDir: [-0.78, 0.24, 0.58], edgeHint: [-0.55, -0.20, 0.81], gripSlide: 0 },
    // Hit 30 windup (24..26): pull halberd back behind right shoulder, tip pointing rear-right
    { tick: 24, gripRightChest: [-0.18, 0.12, -0.04], shaftDir: [-0.76, 0.34, -0.55], edgeHint: [-0.55, -0.35, 0.76], gripSlide: -0.04 },
    { tick: 26, gripRightChest: [-0.16, 0.10, 0.04], shaftDir: [-0.82, 0.22, -0.53], edgeHint: [-0.50, -0.45, 0.74], gripSlide: -0.02 },
    { tick: 28.2, gripRightChest: [-0.08, 0.05, 0.30], shaftDir: [-0.18, 0.04, 0.98], edgeHint: [-0.78, -0.52, -0.30], gripSlide: 0.14 },
    // Hit 30 thrust through P: >= 120 deg arc in [26..30], rear hand slides toward pommel
    { tick: 30, gripRightChest: [-0.04, 0.03, 0.45], shaftDir: [0.22, 0.02, 0.975], edgeHint: [-0.80, -0.58, 0.16], gripSlide: 0.22 },
    { tick: 31.0, gripRightChest: [-0.04, 0.03, 0.46], shaftDir: [0.26, 0.06, 0.96], edgeHint: [-0.80, -0.58, 0.18], gripSlide: 0.24 },
    // Hit 36 windup (32..33.5): retract & coil halberd behind shoulder during Stop A pivot
    { tick: 32.5, gripRightChest: [-0.16, 0.12, 0.04], shaftDir: [-0.80, 0.28, -0.53], edgeHint: [-0.45, -0.45, 0.77], gripSlide: 0.0 },
    { tick: 34.4, gripRightChest: [-0.08, 0.05, 0.30], shaftDir: [0.24, 0.04, 0.97], edgeHint: [-0.78, -0.55, 0.18], gripSlide: 0.14 },
    // Hit 36 thrust through P
    { tick: 36, gripRightChest: [-0.04, 0.03, 0.45], shaftDir: [0.14, 0.02, 0.99], edgeHint: [-0.78, -0.62, 0.10], gripSlide: 0.22 },
    { tick: 37.0, gripRightChest: [-0.05, 0.04, 0.44], shaftDir: [0.06, 0.08, 0.995], edgeHint: [-0.78, -0.62, 0.05], gripSlide: 0.23 },
    // Hit 42 windup (38..39): raise halberd high behind right shoulder for overhead diagonal cleave
    { tick: 38.5, gripRightChest: [-0.14, 0.28, 0.02], shaftDir: [-0.42, 0.74, -0.52], edgeHint: [-0.65, 0.48, 0.59], gripSlide: 0.0 },
    { tick: 41.0, gripRightChest: [-0.04, 0.06, 0.36], shaftDir: [0.02, -0.06, 0.998], edgeHint: [-0.65, -0.76, 0.0], gripSlide: 0.12 },
    // Hit 42 diagonal cleave through P
    { tick: 42.2, gripRightChest: [0.0, -0.02, 0.34], shaftDir: [0.30, -0.18, 0.94], edgeHint: [0.58, -0.78, -0.24], gripSlide: 0.12 },
    // Hit 48 spin windup (44): draw halberd sideways-rear so left hand stays comfortably in reach
    { tick: 43.2, gripRightChest: [-0.12, 0.02, 0.16], shaftDir: [-0.88, 0.24, -0.41], edgeHint: [-0.45, -0.35, 0.82], gripSlide: 0.04 },
    { tick: 44.2, gripRightChest: [-0.14, 0.02, 0.12], shaftDir: [-0.76, 0.22, -0.61], edgeHint: [-0.60, -0.15, 0.79], gripSlide: 0.0 },
    { tick: 46.2, gripRightChest: [-0.08, -0.04, 0.26], shaftDir: [-0.84, 0.08, 0.54], edgeHint: [0.54, 0.0, 0.84], gripSlide: 0.08 },
    // Hit 48 spin sweep through P
    { tick: 48.0, gripRightChest: [-0.02, -0.05, 0.40], shaftDir: [0.02, 0.04, 0.999], edgeHint: [0.99, 0.0, -0.02], gripSlide: 0.14 },
    // Hit 54 windup (50): coil halberd back behind right hip, then sweep horizontally across P at 54
    { tick: 50.0, gripRightChest: [-0.08, 0.04, 0.14], shaftDir: [-0.74, 0.22, -0.63], edgeHint: [-0.60, 0.10, 0.79], gripSlide: 0.0 },
    { tick: 52.0, gripRightChest: [0.06, 0.02, 0.32], shaftDir: [0.16, 0.10, 0.98], edgeHint: [0.96, 0.08, -0.26], gripSlide: 0.06 },
    // Hit 54 low skim: (0.80, 0.06, -0.60) in yaw5 space aims straight through P=(0, D) in world!
    { tick: 54.0, gripRightChest: [0.18, 0.02, 0.26], shaftDir: [0.80, 0.06, -0.60], edgeHint: [0.60, 0.05, 0.80], gripSlide: 0.08 },
    { tick: 55.2, gripRightChest: [-0.08, 0.14, 0.04], shaftDir: [-0.36, 0.60, -0.71], edgeHint: [-0.65, 0.40, 0.64], gripSlide: 0.0 },
    { tick: 56.5, gripRightChest: [-0.06, 0.22, 0.12], shaftDir: [-0.12, 0.92, -0.37], edgeHint: [-0.25, 0.37, 0.90], gripSlide: 0.0 },
    // Leap & overhead slam (58.5..66.0)
    { tick: 58.5, gripRightChest: [-0.04, 0.34, 0.20], shaftDir: [-0.04, 0.88, 0.47], edgeHint: [0.0, -0.47, 0.88], gripSlide: 0.0 },
    { tick: 61.5, gripRightChest: [-0.04, 0.44, 0.06], shaftDir: [-0.02, 0.94, -0.34], edgeHint: [0.0, 0.34, 0.94], gripSlide: -0.08 },
    { tick: 64.0, gripRightChest: [-0.04, 0.34, 0.28], shaftDir: [0.0, 0.38, 0.92], edgeHint: [0.0, -0.92, 0.38], gripSlide: -0.20 },
    // Hit 66 planted slam
    { tick: 66.0, gripRightChest: [-0.04, 0.17, 0.22], shaftDir: [0.0, -0.915, 0.404], edgeHint: [0.0, -0.404, -0.915], gripSlide: -0.27 },
    { tick: 68.5, gripRightChest: [-0.04, 0.17, 0.22], shaftDir: [0.0, -0.915, 0.404], edgeHint: [0.0, -0.404, -0.915], gripSlide: -0.27 },
    { tick: 82.0, gripRightChest: [-0.04, 0.17, 0.22], shaftDir: [0.0, -0.915, 0.404], edgeHint: [0.0, -0.404, -0.915], gripSlide: -0.27 },
    // 82..125: Pull halberd cleanly up & back-hop to guard facing P (NO flourish spin!)
    { tick: 86.0, gripRightChest: [-0.10, 0.08, 0.26], shaftDir: [-0.32, 0.28, 0.90], edgeHint: [-0.45, -0.30, 0.84], gripSlide: -0.04 },
    { tick: 93.0, gripRightChest: [-0.13, 0.06, 0.26], shaftDir: [-0.56, 0.52, 0.64], edgeHint: [-0.40, -0.08, 0.91], gripSlide: 0.0 },
    { tick: 101.0, gripRightChest: [-0.14, 0.05, 0.25], shaftDir: [-0.64, 0.54, 0.54], edgeHint: [-0.38, 0.0, 0.92], gripSlide: 0.0 },
    { tick: 125.0, gripRightChest: [-0.15, 0.06, 0.25], shaftDir: [-0.68, 0.56, 0.47], edgeHint: [-0.38, 0.0, 0.92], gripSlide: 0.0 },
    { tick: 150.0, gripRightChest: [-0.15, 0.06, 0.25], shaftDir: [-0.68, 0.56, 0.47], edgeHint: [-0.38, 0.0, 0.92], gripSlide: 0.0 },
  ];

  const tmpShaft = new THREE.Vector3();
  const tmpEdge = new THREE.Vector3();
  const weaponHipsQuatTrack = buildSquadTrack(
    weaponKeys.map((k) => {
      tmpShaft.set(k.shaftDir[0], k.shaftDir[1], k.shaftDir[2]).normalize();
      tmpEdge.set(k.edgeHint[0], k.edgeHint[1], k.edgeHint[2]).normalize();
      return {
        tick: k.tick,
        quat: computeWeaponWorldQuatFromShaftAndEdge(tmpShaft, tmpEdge),
      };
    })
  );

  const weaponTimes = weaponKeys.map((k) => k.tick);
  const gripX = weaponKeys.map((k) => k.gripRightChest[0]);
  const gripY = weaponKeys.map((k) => k.gripRightChest[1]);
  const gripZ = weaponKeys.map((k) => k.gripRightChest[2]);
  const slideVals = weaponKeys.map((k) => k.gripSlide);

  const set: PhongLoiSplineSet = {
    chestWorldTrack,
    hipsTiltTrack: makeQuatTrack((k) => [k.hipsRx, 0, k.hipsRz]),
    thighLTrack: makeQuatTrack((k) => k.thighL),
    shinLTrack: makeQuatTrack((k) => [k.shinLRx, 0, 0]),
    footLTrack: makeQuatTrack((k) => [k.footLRx, 0, k.footLRz]),
    thighRTrack: makeQuatTrack((k) => k.thighR),
    shinRTrack: makeQuatTrack((k) => [k.shinRRx, 0, 0]),
    footRTrack: makeQuatTrack((k) => [k.footRRx, 0, k.footRRz]),
    weaponHipsQuatTrack,
    weaponTimes,
    gripX,
    gripY,
    gripZ,
    gripTx: computeCatmullRomScalarTangents(weaponTimes, gripX),
    gripTy: computeCatmullRomScalarTangents(weaponTimes, gripY),
    gripTz: computeCatmullRomScalarTangents(weaponTimes, gripZ),
    slideVals,
    slideTangents: computeCatmullRomScalarTangents(weaponTimes, slideVals),
  };
  phongLoiSplineCache.set(cacheKey, set);
  return set;
}

const _plHipsYawQ = new THREE.Quaternion();
const _plHipsTiltQ = new THREE.Quaternion();
const _plHipsWorldQ = new THREE.Quaternion();
const _plChestWorldQ = new THREE.Quaternion();
const _plChestInvQ = new THREE.Quaternion();
const _plSpineWorldQ = new THREE.Quaternion();
const _plRelTorsoQ = new THREE.Quaternion();
const _plWeaponQ = new THREE.Quaternion();
const _plYawAxis = new THREE.Vector3(0, 1, 0);
const _plToTarget = new THREE.Vector3();
const _plEuler = new THREE.Euler(0, 0, 0, 'YXZ');

/**
 * Evaluates the smooth SQUAD-interpolated `phongLoi` choreography at tick `0..150`
 * for target distance `D` (`P = (0, D)` in local character space), featuring:
 * - Overlapping hips -> spine -> chest -> arms/weapon action & real torso twist
 * - 3D arcing weapon strikes & grip sliding along shaft
 * - Head look-at tracking P within +-60 deg yaw relative to chest
 * - Clean back-hop recovery (no redundant final spin after tick 66)
 */
function evaluatePhongLoiAtTick(
  tick: number,
  targetDist: number,
  idleBaseline: PhongLoiIdleBaseline
): {
  hipsPos: THREE.Vector3;
  boneQuats: Partial<Record<BoneName, THREE.Quaternion>>;
  spec: WeaponHoldSpec;
  gripSlide: number;
  hipsRy: number;
} {
  const t = Math.max(0, Math.min(ANIM_TICK_LENGTHS.phongLoi, tick));
  const D = clampSkillTargetDistance(targetDist);
  const splines = getPhongLoiSplineSet(D);
  const posYaw = evalPhongLoiHipsAndYaw(t, D, idleBaseline.hipsPos);

  // Hips orientation = yaw(ry) * pelvic tilt(rx, rz)
  _plHipsYawQ.setFromAxisAngle(_plYawAxis, posYaw.ry);
  evalSquadTrack(splines.hipsTiltTrack, t, _plHipsTiltQ);
  _plHipsWorldQ.multiplyQuaternions(_plHipsYawQ, _plHipsTiltQ);

  // Subtle chest impact tremor on ticks 66.2..69.0
  let tremorRx = 0;
  if (t >= 66.2 && t <= 69.0) {
    tremorRx = Math.sin((t - 66.2) * Math.PI * 2.8) * 0.04 * (1 - (t - 66.2) / 2.8);
  }

  // World-space chest orientation (SQUAD spline) -> split cleanly across spine (~46%) & chest (~54%)
  evalSquadTrack(splines.chestWorldTrack, t, _plChestWorldQ);
  if (tremorRx !== 0) {
    _plEuler.set(tremorRx, 0, 0, 'YXZ');
    _plChestWorldQ.multiply(new THREE.Quaternion().setFromEuler(_plEuler));
  }
  _plRelTorsoQ.copy(_plHipsWorldQ).invert().multiply(_plChestWorldQ);
  const spineLocalQ = new THREE.Quaternion().slerp(_plRelTorsoQ, 0.46);
  const chestLocalQ = spineLocalQ.clone().invert().multiply(_plRelTorsoQ);

  // World-space Head Look-At toward P = (0, 1.32, D), clamped to +-60 deg yaw vs chest
  // and fading smoothly when turning back-to-P during spin so there is never a branch cut snap.
  let neckLocalQ = new THREE.Quaternion();
  let headLocalQ = new THREE.Quaternion();
  const lookWeight = t < 5 ? smoothstep01(t / 5) : t > 118 ? 1 - smoothstep01((t - 118) / 17) : 1;
  if (lookWeight > 0) {
    // Approximate head world Y ~ hips.y + 0.50m
    _plToTarget.set(-posYaw.x, 1.32 - (posYaw.y + 0.50), D - posYaw.z);
    if (_plToTarget.lengthSq() > 1e-4) {
      _plChestInvQ.copy(_plChestWorldQ).invert();
      _plToTarget.applyQuaternion(_plChestInvQ).normalize();
      const rawYaw = Math.atan2(_plToTarget.x, _plToTarget.z);
      const absYaw = Math.abs(rawYaw);
      const maxYaw = Math.PI * 0.28; // strictly inside +-60 deg under combined pitch/roll
      const behindFade = absYaw <= 2.0 ? 1 : 1 - smoothstep01((absYaw - 2.0) / (Math.PI - 2.0));
      const clampedYaw = Math.max(-maxYaw, Math.min(maxYaw, rawYaw)) * behindFade * lookWeight;
      const horizLen = Math.hypot(_plToTarget.x, _plToTarget.z);
      const rawPitch = -Math.atan2(_plToTarget.y, Math.max(0.08, horizLen));
      const clampedPitch = Math.max(-0.55, Math.min(0.45, rawPitch)) * behindFade * lookWeight;

      _plEuler.set(clampedPitch * 0.38, clampedYaw * 0.38, 0, 'YXZ');
      neckLocalQ.setFromEuler(_plEuler);
      _plEuler.set(clampedPitch * 0.62, clampedYaw * 0.62, 0, 'YXZ');
      headLocalQ.setFromEuler(_plEuler);
    }
  }

  const boneQuats: Partial<Record<BoneName, THREE.Quaternion>> = {
    hips: _plHipsWorldQ.clone(),
    spine: spineLocalQ,
    chest: chestLocalQ,
    neck: neckLocalQ,
    head: headLocalQ,
    thigh_L: evalSquadTrack(splines.thighLTrack, t, new THREE.Quaternion()),
    shin_L: evalSquadTrack(splines.shinLTrack, t, new THREE.Quaternion()),
    foot_L: evalSquadTrack(splines.footLTrack, t, new THREE.Quaternion()),
    thigh_R: evalSquadTrack(splines.thighRTrack, t, new THREE.Quaternion()),
    shin_R: evalSquadTrack(splines.shinRTrack, t, new THREE.Quaternion()),
    foot_R: evalSquadTrack(splines.footRTrack, t, new THREE.Quaternion()),
  };

  // Blend smoothly from/to exact active idle baseline at ticks 0..5 and 125..150
  let idleBlendWeight = 0;
  if (t < 5) {
    idleBlendWeight = 1 - smoothstep01(t / 5);
  } else if (t > 125) {
    idleBlendWeight = smoothstep01((t - 125) / 25);
  }

  // Weapon orientation from SQUAD spline in hipsYawSpace
  evalSquadTrack(splines.weaponHipsQuatTrack, t, _plWeaponQ);
  const shaftDir = new THREE.Vector3(0, 1, 0).applyQuaternion(_plWeaponQ).normalize();
  const edgeHint = BLADE_EDGE_LOCAL.clone().applyQuaternion(_plWeaponQ).normalize();
  const gripRightChest = evalSplineVec3(
    splines.weaponTimes,
    splines.gripX,
    splines.gripY,
    splines.gripZ,
    splines.gripTx,
    splines.gripTy,
    splines.gripTz,
    t
  );
  const gripSlideRaw = (() => {
    const times = splines.weaponTimes;
    const vals = splines.slideVals;
    const tang = splines.slideTangents;
    if (t <= times[0]!) return vals[0]!;
    if (t >= times[times.length - 1]!) return vals[vals.length - 1]!;
    let idx = 0;
    for (let i = 0; i < times.length - 1; i++) {
      if (t <= times[i + 1]!) {
        idx = i;
        break;
      }
    }
    return evalHermiteScalar(t, times[idx]!, times[idx + 1]!, vals[idx]!, vals[idx + 1]!, tang[idx]!, tang[idx + 1]!);
  })();

  if (idleBlendWeight > 0) {
    gripRightChest.lerp(idleBaseline.weaponSpec.gripRightChest, idleBlendWeight);
    shaftDir.lerp(idleBaseline.weaponSpec.shaftDir, idleBlendWeight).normalize();
    edgeHint.lerp(idleBaseline.weaponSpec.edgeHint, idleBlendWeight).normalize();
  }

  // Unused local variable suppression check: _plSpineWorldQ reserved for future spline split
  void _plSpineWorldQ;

  return {
    hipsPos: new THREE.Vector3(posYaw.x, posYaw.y, posYaw.z),
    boneQuats,
    spec: {
      gripRightChest,
      shaftDir,
      edgeHint,
      inHipsYawSpace: t > 4.0 && t < 138.0,
      gripSlide: gripSlideRaw * (1 - idleBlendWeight),
    },
    gripSlide: gripSlideRaw * (1 - idleBlendWeight),
    hipsRy: posYaw.ry,
  };
}

export interface PhongLoiWarpSegment {
  readonly id: string;
  readonly source: PhongLoiSourceClipName | 'idle';
  readonly tickStart: number;
  readonly tickEnd: number;
  readonly blendHalfTicks: number;
  readonly mirror: boolean;
  readonly yawMode: 'fixedAnchor' | 'cancelSpin';
  readonly anchorFrame: number;
  readonly warpKeys: ReadonlyArray<readonly [number, number]>; // [tick, sourceFrame]
  readonly verticalBoostKeys: ReadonlyArray<readonly [number, number]>; // [tick, deltaY]
  readonly handRWeight: number;
}

function getPhongLoiHipsAndTorsoYaws(
  t: number,
  D: number,
  idleHipsPos: THREE.Vector3
): { x: number; y: number; z: number; ry: number; torsoRy: number } {
  const ox = idleHipsPos.x;
  const oz = idleHipsPos.z;
  const ax = -1.0;
  const az = D + 2.2;
  const bx = 1.2;
  const bz = D - 2.2;
  const cx = -1.3;
  const cz = D + 1.8;
  const ex = 1.4;
  const ez = D - 1.6;
  const fx = -1.2;
  const fz = D - 0.6;

  const yaw1 = Math.atan2(ax - ox, az - oz);
  const yaw2 = Math.atan2(bx - ax, bz - az);
  const yaw3 = Math.PI * 2 + Math.atan2(cx - bx, cz - bz);
  const yaw4Start = yaw3;
  const x48 = lerpNum(cx, ex, evalDashProgress(48, 43.3, 44.5, 48.75, 49.05, 1.5, 0.006));
  const z48 = lerpNum(cz, ez, evalDashProgress(48, 43.3, 44.5, 48.75, 49.05, 1.5, 0.006));
  let yaw4At48 = Math.atan2(-x48, D - z48);
  while (yaw4At48 < yaw4Start + Math.PI) yaw4At48 += Math.PI * 2;
  const yaw4End = yaw4Start + Math.PI * 2;
  let yaw5 = Math.atan2(fx - ex, fz - ez);
  while (yaw5 < yaw4End - Math.PI) yaw5 += Math.PI * 2;
  while (yaw5 > yaw4End + Math.PI) yaw5 -= Math.PI * 2;
  const yawJump = Math.PI * 4;

  // Inertial chest yaw trails hips zigzag pivots by ~1.8-2.0 ticks with smooth C1 acceleration
  const torsoKeys: ScalarKey[] = [
    { tick: 0, value: 0.24, m: 0 },
    { tick: 21.0, value: 0.48, m: 0.04 },
    { tick: 25.0, value: 0.56, m: -0.04 },
    { tick: 26.8, value: 0.5 * (0.56 + yaw1), m: (yaw1 - 0.56) * 0.65 },
    { tick: 29.0, value: yaw1, m: 0 },
    { tick: 32.0, value: yaw1 + 0.14, m: 0.18 },
    { tick: 34.4, value: 0.5 * (yaw1 + yaw2), m: (yaw2 - yaw1) * 0.48 },
    { tick: 36.2, value: yaw2, m: 0 },
    { tick: 38.0, value: yaw2 + 0.14, m: 0.18 },
    { tick: 40.3, value: 0.5 * (yaw2 + yaw3), m: (yaw3 - yaw2) * 0.48 },
    { tick: 42.2, value: yaw3, m: 0.02 },
    { tick: 43.4, value: yaw3 + 0.28, m: 0.36 },
    { tick: 45.2, value: yaw3 + 1.62, m: 0.98 },
    { tick: 47.0, value: yaw3 + 3.28, m: 1.02 },
    { tick: 48.2, value: lerpNum(yaw4At48, yaw5, 0.42), m: 1.38 },
    { tick: 49.6, value: lerpNum(yaw4At48, yaw5, 0.90), m: 0.34 },
    { tick: 51.2, value: yaw5 + 0.06, m: -0.02 },
    { tick: 54.0, value: yaw5 - 0.04, m: -0.14 },
    { tick: 55.2, value: yawJump - 0.18, m: 0.25 },
    { tick: 57.5, value: yawJump, m: 0 },
    { tick: 150.0, value: yawJump, m: 0 },
  ];

  const base = evalPhongLoiHipsAndYaw(t, D, idleHipsPos);
  return {
    ...base,
    torsoRy: evalHermiteKeyList(torsoKeys, t),
  };
}

export const PHONG_LOI_TIME_WARP_TABLE: readonly PhongLoiWarpSegment[] = [
  {
    id: 'charge',
    source: 'stance_charge',
    tickStart: 0,
    tickEnd: 24,
    blendHalfTicks: 1.8,
    mirror: false,
    yawMode: 'fixedAnchor',
    anchorFrame: 40,
    warpKeys: [
      [0, 34],
      [6, 37],
      [15, 42],
      [21, 45],
      [24, 47],
      [26, 48],
    ],
    verticalBoostKeys: [
      [0, 0],
      [6, -0.22],
      [20, -0.24],
      [24, -0.24],
      [26, -0.20],
    ],
    handRWeight: 0,
  },
  {
    id: 'dash1',
    source: 'dash_stab',
    tickStart: 24,
    tickEnd: 32,
    blendHalfTicks: 1.8,
    mirror: false,
    yawMode: 'fixedAnchor',
    anchorFrame: 22,
    warpKeys: [
      [22, 6],
      [24, 8],
      [27.2, 13],
      [28.9, 17],
      [30.0, 23],
      [31.5, 25],
      [34.0, 27],
    ],
    verticalBoostKeys: [
      [22, -0.22],
      [24, -0.18],
      [30, -0.16],
      [34, -0.16],
    ],
    handRWeight: 0.72,
  },
  {
    id: 'dash2_mirror',
    source: 'dash_stab',
    tickStart: 32,
    tickEnd: 38,
    blendHalfTicks: 1.6,
    mirror: true,
    yawMode: 'fixedAnchor',
    anchorFrame: 22,
    warpKeys: [
      [30, 6],
      [32, 9],
      [34.0, 14],
      [35.0, 17],
      [36.0, 23],
      [37.2, 25],
      [40.0, 28],
    ],
    verticalBoostKeys: [
      [30, -0.16],
      [36, -0.14],
      [40, -0.14],
    ],
    handRWeight: 0.72,
  },
  {
    id: 'dash3_alt',
    source: 'dash_stab',
    tickStart: 38,
    tickEnd: 43,
    blendHalfTicks: 1.6,
    mirror: false,
    yawMode: 'fixedAnchor',
    anchorFrame: 22,
    warpKeys: [
      [36, 10],
      [38.5, 13],
      [40.6, 17],
      [42.0, 23],
      [43.0, 28],
      [45.0, 32],
    ],
    verticalBoostKeys: [
      [36, -0.14],
      [42, -0.14],
      [45, -0.14],
    ],
    handRWeight: 0.65,
  },
  {
    id: 'dash4_spin',
    source: 'spin_slash',
    tickStart: 43,
    tickEnd: 49,
    blendHalfTicks: 0.45,
    mirror: false,
    yawMode: 'cancelSpin',
    anchorFrame: 4,
    warpKeys: [
      [42.2, 3.5],
      [43.0, 5.0],
      [44.6, 11.5],
      [47.0, 22.0],
      [48.2, 26.2],
      [49.0, 27.6],
      [50.5, 29.0],
    ],
    verticalBoostKeys: [
      [41, -0.14],
      [44, -0.18],
      [49, -0.22],
      [51, -0.28],
    ],
    handRWeight: 0.25,
  },
  {
    id: 'dash5_low',
    source: 'low_sweep',
    tickStart: 49,
    tickEnd: 55,
    blendHalfTicks: 0.55,
    mirror: false,
    yawMode: 'cancelSpin',
    anchorFrame: 14,
    warpKeys: [
      [47.5, 8],
      [49.0, 10],
      [51.0, 14],
      [53.4, 19],
      [54.2, 22],
      [55.2, 26],
      [57.0, 29],
    ],
    verticalBoostKeys: [
      [47, -0.20],
      [49.5, -0.30],
      [52.5, -0.40],
      [54.2, -0.40],
      [56.5, -0.32],
    ],
    handRWeight: 0.45,
  },
  {
    id: 'jump_slam',
    source: 'jump_attack',
    tickStart: 55,
    tickEnd: 66,
    blendHalfTicks: 1.0,
    mirror: false,
    yawMode: 'fixedAnchor',
    anchorFrame: 30,
    warpKeys: [
      [53.2, 17.5],
      [54.5, 22.0],
      [57.2, 26.5],
      [60.8, 30.0],
      [63.5, 39.5],
      [65.3, 46.5],
      [66.0, 50.0],
      [68.0, 52.0],
    ],
    verticalBoostKeys: [
      [53, -0.34],
      [55.2, -0.22],
      [58.5, 0.34],
      [61.0, 0.62],
      [64.0, 0.32],
      [66.0, 0.20],
      [68.0, 0.20],
    ],
    handRWeight: 0.0,
  },
  {
    id: 'slam_hold',
    source: 'jump_attack',
    tickStart: 66,
    tickEnd: 82,
    blendHalfTicks: 0.5,
    mirror: false,
    yawMode: 'fixedAnchor',
    anchorFrame: 56,
    warpKeys: [
      [65, 49],
      [66.0, 50],
      [74.0, 60],
      [82.0, 67],
      [84.0, 69],
    ],
    verticalBoostKeys: [
      [65, 0.20],
      [66, 0.20],
      [74, 0.20],
      [82, 0.18],
      [84, 0.06],
    ],
    handRWeight: 0,
  },
  {
    id: 'back_flip',
    source: 'back_flip',
    tickStart: 82,
    tickEnd: 100,
    blendHalfTicks: 1.8,
    mirror: false,
    yawMode: 'fixedAnchor',
    anchorFrame: 34,
    warpKeys: [
      [80, 22],
      [82.0, 25],
      [85.5, 32],
      [92.5, 47],
      [99.0, 55],
      [100.0, 57],
      [102.0, 60],
    ],
    verticalBoostKeys: [
      [80, 0.06],
      [84.0, 0.04],
      [92.5, 0.34],
      [99.5, 0.02],
      [102.0, 0.0],
    ],
    handRWeight: 0,
  },
  {
    id: 'recover_idle',
    source: 'back_flip',
    tickStart: 100,
    tickEnd: 125,
    blendHalfTicks: 0.5,
    mirror: false,
    yawMode: 'fixedAnchor',
    anchorFrame: 85,
    warpKeys: [
      [99, 55],
      [100.0, 57],
      [105.0, 66],
      [115.0, 82],
      [125.0, 90],
    ],
    verticalBoostKeys: [
      [99, 0.02],
      [100, 0.0],
      [125, 0.0],
    ],
    handRWeight: 0,
  },
  {
    id: 'idle_end',
    source: 'idle',
    tickStart: 125,
    tickEnd: 150,
    blendHalfTicks: 3.0,
    mirror: false,
    yawMode: 'fixedAnchor',
    anchorFrame: 0,
    warpKeys: [
      [122, 0],
      [150, 0],
    ],
    verticalBoostKeys: [
      [122, 0.0],
      [150, 0.0],
    ],
    handRWeight: 0,
  },
];

interface CompiledSourceClip {
  readonly frameCount: number;
  readonly duration: number;
  readonly hipsPos: THREE.Vector3[];
  readonly boneQuats: Record<BoneName, THREE.Quaternion[]>;
  readonly hipsYawUnwrapped: number[];
  readonly mocapHandRFromHips: THREE.Vector3[];
}

const compiledSourceClipCache = new WeakMap<THREE.AnimationClip, CompiledSourceClip>();

function getCompiledSourceClip(bundle: ParsedRetargetedClipBundle): CompiledSourceClip {
  const cached = compiledSourceClipCache.get(bundle.clip);
  if (cached) return cached;

  const tracksByName = new Map<string, THREE.KeyframeTrack>();
  for (const tr of bundle.clip.tracks) {
    tracksByName.set(tr.name, tr);
  }
  const hipsPosTrack = tracksByName.get('hips.position');
  const hipsQuatTrack = tracksByName.get('hips.quaternion');
  const frameCount = Math.max(
    2,
    hipsPosTrack?.times.length ?? hipsQuatTrack?.times.length ?? 2
  );

  const hipsPos: THREE.Vector3[] = [];
  for (let f = 0; f < frameCount; f++) {
    if (hipsPosTrack && f * 3 + 2 < hipsPosTrack.values.length) {
      hipsPos.push(
        new THREE.Vector3(
          hipsPosTrack.values[f * 3]!,
          hipsPosTrack.values[f * 3 + 1]!,
          hipsPosTrack.values[f * 3 + 2]!
        )
      );
    } else {
      hipsPos.push(new THREE.Vector3(0, 0.735, 0));
    }
  }

  const boneQuats = {} as Record<BoneName, THREE.Quaternion[]>;
  for (const bName of PHONG_LOI_BONES) {
    const arr: THREE.Quaternion[] = [];
    const tr = tracksByName.get(`${bName}.quaternion`);
    for (let f = 0; f < frameCount; f++) {
      if (tr && f * 4 + 3 < tr.values.length) {
        arr.push(
          new THREE.Quaternion(
            tr.values[f * 4]!,
            tr.values[f * 4 + 1]!,
            tr.values[f * 4 + 2]!,
            tr.values[f * 4 + 3]!
          ).normalize()
        );
      } else {
        arr.push(new THREE.Quaternion());
      }
    }
    boneQuats[bName] = arr;
  }

  // Unwrap Mixamo hips heading yaw smoothly across frames so spin_slash / low_sweep never jump +-PI
  const hipsYawUnwrapped: number[] = [];
  const tmpFwd = new THREE.Vector3();
  let prevYaw = 0;
  for (let f = 0; f < frameCount; f++) {
    tmpFwd.set(0, 0, 1).applyQuaternion(boneQuats.hips[f]!);
    let y = Math.atan2(tmpFwd.x, tmpFwd.z);
    if (f > 0) {
      while (y - prevYaw > Math.PI) y -= Math.PI * 2;
      while (y - prevYaw < -Math.PI) y += Math.PI * 2;
    }
    prevYaw = y;
    hipsYawUnwrapped.push(y);
  }

  const mocapHandRFromHips: THREE.Vector3[] = [];
  const rawHandR = bundle.mocapHandRFromHips;
  for (let f = 0; f < frameCount; f++) {
    if (rawHandR && f * 3 + 2 < rawHandR.length) {
      mocapHandRFromHips.push(
        new THREE.Vector3(rawHandR[f * 3]!, rawHandR[f * 3 + 1]!, rawHandR[f * 3 + 2]!)
      );
    } else {
      mocapHandRFromHips.push(new THREE.Vector3(-0.12, 0.15, 0.25));
    }
  }

  const compiled: CompiledSourceClip = {
    frameCount,
    duration: bundle.clip.duration,
    hipsPos,
    boneQuats,
    hipsYawUnwrapped,
    mocapHandRFromHips,
  };
  compiledSourceClipCache.set(bundle.clip, compiled);
  return compiled;
}

function evalPiecewiseKeyTable(keys: ReadonlyArray<readonly [number, number]>, tick: number): number {
  if (tick <= keys[0]![0]) return keys[0]![1];
  const last = keys[keys.length - 1]!;
  if (tick >= last[0]) return last[1];
  const times = keys.map((k) => k[0]);
  const vals = keys.map((k) => k[1]);
  const tangents = computeCatmullRomScalarTangents(times, vals);
  for (let i = 0; i < keys.length - 1; i++) {
    const t0 = times[i]!;
    const t1 = times[i + 1]!;
    if (tick <= t1) {
      return evalHermiteScalar(tick, t0, t1, vals[i]!, vals[i + 1]!, tangents[i]!, tangents[i + 1]!);
    }
  }
  return last[1];
}

function mirrorBoneNameForLR(bName: BoneName): BoneName {
  switch (bName) {
    case 'thigh_L':
      return 'thigh_R';
    case 'thigh_R':
      return 'thigh_L';
    case 'shin_L':
      return 'shin_R';
    case 'shin_R':
      return 'shin_L';
    case 'foot_L':
      return 'foot_R';
    case 'foot_R':
      return 'foot_L';
    default:
      return bName;
  }
}

interface SampledSegmentPose {
  hipsPos: THREE.Vector3;
  boneQuats: Record<BoneName, THREE.Quaternion>;
  handRRelHipsYaw: THREE.Vector3;
}

function sampleSegmentPoseAtTick(
  seg: PhongLoiWarpSegment,
  tick: number,
  targetHipsRy: number,
  sourceClips: Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle>,
  idleBaseline: PhongLoiIdleBaseline
): SampledSegmentPose {
  const boneQuats = {} as Record<BoneName, THREE.Quaternion>;
  if (seg.source === 'idle') {
    for (const bName of PHONG_LOI_BONES) {
      boneQuats[bName] = (idleBaseline.boneQuats[bName] ?? new THREE.Quaternion()).clone();
    }
    return {
      hipsPos: idleBaseline.hipsPos.clone(),
      boneQuats,
      handRRelHipsYaw: idleBaseline.weaponSpec.gripRightChest.clone(),
    };
  }

  const compiled = getCompiledSourceClip(sourceClips[seg.source]);
  const fRaw = evalPiecewiseKeyTable(seg.warpKeys, tick);
  const fClamped = Math.max(0, Math.min(compiled.frameCount - 1, fRaw));
  const f0 = Math.floor(fClamped);
  const f1 = Math.min(compiled.frameCount - 1, f0 + 1);
  const frac = fClamped - f0;

  const hipsPos = compiled.hipsPos[f0]!.clone().lerp(compiled.hipsPos[f1]!, frac);
  if (seg.mirror) {
    hipsPos.x = -hipsPos.x;
  }
  hipsPos.y += evalPiecewiseKeyTable(seg.verticalBoostKeys, tick);

  for (const bName of PHONG_LOI_BONES) {
    const srcName = seg.mirror ? mirrorBoneNameForLR(bName) : bName;
    const q0 = compiled.boneQuats[srcName]![f0]!;
    const q1 = compiled.boneQuats[srcName]![f1]!.clone();
    if (q0.dot(q1) < 0) {
      q1.set(-q1.x, -q1.y, -q1.z, -q1.w);
    }
    const q = q0.clone().slerp(q1, frac).normalize();
    if (seg.mirror) {
      q.set(q.x, -q.y, -q.z, q.w).normalize();
    }
    boneQuats[bName] = q;
  }

  let clipYaw = compiled.hipsYawUnwrapped[Math.min(compiled.frameCount - 1, Math.max(0, seg.anchorFrame))]!;
  if (seg.yawMode === 'cancelSpin') {
    clipYaw = lerpNum(compiled.hipsYawUnwrapped[f0]!, compiled.hipsYawUnwrapped[f1]!, frac);
  }
  if (seg.mirror) {
    clipYaw = -clipYaw;
  }

  const alignYawQ = new THREE.Quaternion().setFromAxisAngle(_plYawAxis, targetHipsRy - clipYaw);
  boneQuats.hips.premultiply(alignYawQ).normalize();

  // Extract hand_R relative to hips in target yaw space (`hipsYawSpace`)
  const h0 = compiled.mocapHandRFromHips[f0]!;
  const h1 = compiled.mocapHandRFromHips[f1]!;
  const handR = h0.clone().lerp(h1, frac);
  if (seg.mirror) {
    handR.x = -handR.x;
  }
  const undoClipYawQ = new THREE.Quaternion().setFromAxisAngle(_plYawAxis, -clipYaw);
  handR.applyQuaternion(undoClipYawQ);

  return {
    hipsPos,
    boneQuats,
    handRRelHipsYaw: handR,
  };
}

function hasAllPhongLoiSourceClips(
  clips?: Partial<Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle>>
): clips is Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle> {
  if (!clips) return false;
  return Boolean(
    clips.stance_charge &&
      clips.dash_stab &&
      clips.spin_slash &&
      clips.low_sweep &&
      clips.jump_attack &&
      clips.back_flip
  );
}

function evaluateMocapPhongLoiPoseAtTick(
  tick: number,
  targetDist: number,
  idleBaseline: PhongLoiIdleBaseline,
  sourceClips: Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle>
): {
  hipsPos: THREE.Vector3;
  boneQuats: Record<BoneName, THREE.Quaternion>;
  handRRelHipsYaw: THREE.Vector3;
  handRWeight: number;
} {
  const t = Math.max(0, Math.min(ANIM_TICK_LENGTHS.phongLoi, tick));
  const D = clampSkillTargetDistance(targetDist);
  const posYaw = getPhongLoiHipsAndTorsoYaws(t, D, idleBaseline.hipsPos);

  let segIdx = PHONG_LOI_TIME_WARP_TABLE.length - 1;
  for (let i = 0; i < PHONG_LOI_TIME_WARP_TABLE.length; i++) {
    const s = PHONG_LOI_TIME_WARP_TABLE[i]!;
    if (t >= s.tickStart && t <= s.tickEnd) {
      segIdx = i;
      break;
    }
  }

  const seg = PHONG_LOI_TIME_WARP_TABLE[segIdx]!;
  let pose = sampleSegmentPoseAtTick(seg, t, posYaw.ry, sourceClips, idleBaseline);
  let handRWeight = seg.handRWeight;

  // Check if t lies inside a transition crossfade window with left or right neighbor
  if (segIdx > 0) {
    const prevSeg = PHONG_LOI_TIME_WARP_TABLE[segIdx - 1]!;
    const halfW = Math.max(seg.blendHalfTicks, prevSeg.blendHalfTicks);
    const boundary = seg.tickStart;
    if (t < boundary + halfW) {
      const alpha = smootherstep01((t - (boundary - halfW)) / (2 * halfW));
      const prevPose = sampleSegmentPoseAtTick(prevSeg, t, posYaw.ry, sourceClips, idleBaseline);
      pose = blendSegmentPoses(prevPose, pose, alpha);
      handRWeight = lerpNum(prevSeg.handRWeight, handRWeight, alpha);
    }
  }
  if (segIdx < PHONG_LOI_TIME_WARP_TABLE.length - 1) {
    const nextSeg = PHONG_LOI_TIME_WARP_TABLE[segIdx + 1]!;
    const halfW = Math.max(seg.blendHalfTicks, nextSeg.blendHalfTicks);
    const boundary = seg.tickEnd;
    if (t > boundary - halfW) {
      const alpha = smootherstep01((t - (boundary - halfW)) / (2 * halfW));
      const nextPose = sampleSegmentPoseAtTick(nextSeg, t, posYaw.ry, sourceClips, idleBaseline);
      pose = blendSegmentPoses(pose, nextPose, alpha);
      handRWeight = lerpNum(handRWeight, nextSeg.handRWeight, alpha);
    }
  }

  // Remove flip-recovery yaw discontinuity; keep backflip world-Y twist tight and steady
  // Calm minor lateral hip drift in 70..125 using smooth upright pre-flip heading reference
  if (t >= 70 && t <= 105) {
    const qH = pose.boneQuats.hips;
    const wFlipY =
      t < 75 ? smoothstep01((t - 70) / 5) : t > 100 ? 1 - smoothstep01((t - 100) / 5) : 1;
    // Measure lateral deviation around XZ ground forward before pitching upside down (0,0,1) vs (1,0,0) right-axis
    const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(qH);
    const desiredRight = new THREE.Vector3(1, 0, 0).applyAxisAngle(_plYawAxis, posYaw.ry);
    const errYaw = Math.atan2(
      desiredRight.z * rightVec.x - desiredRight.x * rightVec.z,
      desiredRight.x * rightVec.x + desiredRight.z * rightVec.z
    );
    const qCorrect = new THREE.Quaternion().setFromAxisAngle(_plYawAxis, errYaw * 0.85 * wFlipY);
    qH.premultiply(qCorrect).normalize();
  }

  // Apply inertial upper-torso lag around world Y (`torsoRy - ry`) across zigzag dashes 1-4
  const lagYaw = posYaw.torsoRy - posYaw.ry;
  if (Math.abs(lagYaw) > 1e-4) {
    const qHipsInv = pose.boneQuats.hips.clone().invert();
    const qWorldLagSpine = new THREE.Quaternion().setFromAxisAngle(_plYawAxis, lagYaw * 0.44);
    const qLocalLagSpine = qHipsInv.clone().multiply(qWorldLagSpine).multiply(pose.boneQuats.hips);
    pose.boneQuats.spine.premultiply(qLocalLagSpine).normalize();

    const qSpineWorld = pose.boneQuats.hips.clone().multiply(pose.boneQuats.spine);
    const qSpineInv = qSpineWorld.clone().invert();
    const qWorldLagChest = new THREE.Quaternion().setFromAxisAngle(_plYawAxis, lagYaw * 0.56);
    const qLocalLagChest = qSpineInv.clone().multiply(qWorldLagChest).multiply(qSpineWorld);
    pose.boneQuats.chest.premultiply(qLocalLagChest).normalize();
  }

  // Subtle aggressive forward lunge pitch on Dash 1-2 thrust strikes (t=24..43) so lean >= 26 deg
  if (t >= 23 && t <= 43) {
    const wDash =
      t < 26
        ? smoothstep01((t - 23) / 3)
        : t > 38
          ? 1 - smoothstep01((t - 38) / 5)
          : 1;
    const qPitchLean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.08 * wDash);
    pose.boneQuats.spine.multiply(qPitchLean).normalize();
    pose.boneQuats.chest.multiply(qPitchLean).normalize();
  }

  // Keep horizontal XZ from evalPhongLoiHipsAndYaw, Y from compensated mocap + boost
  pose.hipsPos.x = posYaw.x;
  pose.hipsPos.z = posYaw.z;
  return {
    hipsPos: pose.hipsPos,
    boneQuats: pose.boneQuats,
    handRRelHipsYaw: pose.handRRelHipsYaw,
    handRWeight,
  };
}

function blendSegmentPoses(
  a: SampledSegmentPose,
  b: SampledSegmentPose,
  alpha: number
): SampledSegmentPose {
  const hipsPos = a.hipsPos.clone().lerp(b.hipsPos, alpha);
  const handRRelHipsYaw = a.handRRelHipsYaw.clone().lerp(b.handRRelHipsYaw, alpha);
  const boneQuats = {} as Record<BoneName, THREE.Quaternion>;
  for (const bName of PHONG_LOI_BONES) {
    const qa = a.boneQuats[bName];
    const qb = b.boneQuats[bName].clone();
    if (qa.dot(qb) < 0) {
      qb.set(-qb.x, -qb.y, -qb.z, -qb.w);
    }
    boneQuats[bName] = qa.clone().slerp(qb, alpha).normalize();
  }
  return { hipsPos, boneQuats, handRRelHipsYaw };
}

function buildPhongLoiClipFromMocap(
  model: CharacterModelHandle,
  targetDist: number,
  idleBaseline: PhongLoiIdleBaseline,
  sourceClips: Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle>
): THREE.AnimationClip {
  const totalTicks = ANIM_TICK_LENGTHS.phongLoi;
  const duration = totalTicks / SIM_TICK_RATE;
  const times: number[] = [];
  const hipsPosArr: number[] = [];
  const quatArrays: Record<BoneName, number[]> = {} as Record<BoneName, number[]>;
  const prevQuats: Record<BoneName, THREE.Quaternion> = {} as Record<BoneName, THREE.Quaternion>;

  for (const bName of PHONG_LOI_BONES) {
    quatArrays[bName] = [];
    prevQuats[bName] = new THREE.Quaternion();
  }

  // Remove sagittal-plane out-of-plane yaw wobble in 70..124 while leaving full pitch & idle align intact
  const hipsQuatsRaw: THREE.Quaternion[] = [];
  for (let tick = 0; tick <= totalTicks; tick++) {
    times.push(tick / SIM_TICK_RATE);
    const ev = evaluateMocapPhongLoiPoseAtTick(tick, targetDist, idleBaseline, sourceClips);
    let hipY = ev.hipsPos.y;
    let idleBlend = 0;
    if (tick < 5) {
      idleBlend = 1 - smoothstep01(tick / 5);
    } else if (tick >= 102) {
      idleBlend = smoothstep01((tick - 102) / 23);
    }
    if (idleBlend > 0) {
      hipY = lerpNum(hipY, idleBaseline.hipsPos.y, idleBlend);
    }
    hipsPosArr.push(ev.hipsPos.x, hipY, ev.hipsPos.z);

    for (const bName of PHONG_LOI_BONES) {
      const q = ev.boneQuats[bName].clone();
      if (idleBlend > 0 && idleBaseline.boneQuats[bName]) {
        const targetIdle = idleBaseline.boneQuats[bName]!.clone();
        if (q.dot(targetIdle) < 0) {
          targetIdle.set(-targetIdle.x, -targetIdle.y, -targetIdle.z, -targetIdle.w);
        }
        q.slerp(targetIdle, idleBlend).normalize();
      }
      if (bName === 'hips') {
        hipsQuatsRaw.push(q);
      } else {
        if (tick > 0 && prevQuats[bName].dot(q) < 0) {
          q.set(-q.x, -q.y, -q.z, -q.w);
        }
        prevQuats[bName].copy(q);
        quatArrays[bName].push(q.x, q.y, q.z, q.w);
      }
    }
  }

  // Smoothly damp incremental world-Y wobble across backflip & recovery (ticks 70..125)
  // while converging smoothly to exact idleBaseline.hips quaternion at tick 125.
  const qInv = new THREE.Quaternion();
  const dq = new THREE.Quaternion();
  const qYawFix = new THREE.Quaternion();
  let cumRemovedYaw = 0;
  for (let tick = 0; tick <= totalTicks; tick++) {
    const q = hipsQuatsRaw[tick]!.clone();
    if (tick >= 71 && tick <= 125) {
      qInv.copy(hipsQuatsRaw[tick - 1]!).invert();
      dq.multiplyQuaternions(hipsQuatsRaw[tick]!, qInv);
      let dy = 2 * Math.atan2(dq.y, dq.w);
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      // Keep 8% of slow real movement before 105, and ease remainder cleanly into idle by 125
      const cancelFrac = tick <= 105 ? 0.92 : 0.92 * (1 - smoothstep01((tick - 105) / 20));
      cumRemovedYaw += -dy * cancelFrac;
      const decayToIdle = tick <= 105 ? 1 : 1 - smoothstep01((tick - 105) / 20);
      qYawFix.setFromAxisAngle(_plYawAxis, cumRemovedYaw * decayToIdle);
      q.premultiply(qYawFix).normalize();
    }
    if (tick > 0 && prevQuats.hips.dot(q) < 0) {
      q.set(-q.x, -q.y, -q.z, -q.w);
    }
    prevQuats.hips.copy(q);
    quatArrays.hips.push(q.x, q.y, q.z, q.w);
  }

  const tracks: THREE.KeyframeTrack[] = [
    new THREE.VectorKeyframeTrack('hips.position', times, hipsPosArr),
  ];
  for (const bName of PHONG_LOI_BONES) {
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bName}.quaternion`, times, quatArrays[bName]));
  }
  return new THREE.AnimationClip('phongLoi', duration, tracks);
}

function buildPhongLoiClip(
  model: CharacterModelHandle,
  targetDist: number,
  idleBaseline: PhongLoiIdleBaseline
): THREE.AnimationClip {
  const totalTicks = ANIM_TICK_LENGTHS.phongLoi;
  const duration = totalTicks / SIM_TICK_RATE;
  const times: number[] = [];
  const hipsPosArr: number[] = [];
  const quatArrays: Record<BoneName, number[]> = {} as Record<BoneName, number[]>;
  const prevQuats: Record<BoneName, THREE.Quaternion> = {} as Record<BoneName, THREE.Quaternion>;

  for (const bName of PHONG_LOI_BONES) {
    quatArrays[bName] = [];
    prevQuats[bName] = new THREE.Quaternion();
  }

  const localQ = new THREE.Quaternion();
  for (let tick = 0; tick <= totalTicks; tick++) {
    times.push(tick / SIM_TICK_RATE);
    const ev = evaluatePhongLoiAtTick(tick, targetDist, idleBaseline);
    hipsPosArr.push(ev.hipsPos.x, ev.hipsPos.y, ev.hipsPos.z);

    let idleBlend = 0;
    if (tick < 5) {
      idleBlend = 1 - smoothstep01(tick / 5);
    } else if (tick > 125) {
      idleBlend = smoothstep01((tick - 125) / 25);
    }

    for (const bName of PHONG_LOI_BONES) {
      const restQ = model.rig.restPose[bName].quaternion;
      localQ.copy(restQ).multiply(ev.boneQuats[bName]!);
      if (idleBlend > 0 && idleBaseline.boneQuats[bName]) {
        const targetIdleQ = idleBaseline.boneQuats[bName]!;
        const qAligned = localQ.dot(targetIdleQ) < 0 ? localQ.clone().set(-localQ.x, -localQ.y, -localQ.z, -localQ.w) : localQ;
        // Preserve multi-turn yaw continuity by aligning targetIdleQ's hemisphere at end of spin
        const targetAligned = targetIdleQ.clone();
        if (qAligned.dot(targetAligned) < 0) {
          targetAligned.set(-targetAligned.x, -targetAligned.y, -targetAligned.z, -targetAligned.w);
        }
        qAligned.slerp(targetAligned, idleBlend);
        localQ.copy(qAligned);
      }

      if (tick > 0 && prevQuats[bName].dot(localQ) < 0) {
        localQ.set(-localQ.x, -localQ.y, -localQ.z, -localQ.w);
      }
      prevQuats[bName].copy(localQ);
      quatArrays[bName].push(localQ.x, localQ.y, localQ.z, localQ.w);
    }
  }

  const tracks: THREE.KeyframeTrack[] = [
    new THREE.VectorKeyframeTrack('hips.position', times, hipsPosArr),
  ];
  for (const bName of PHONG_LOI_BONES) {
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bName}.quaternion`, times, quatArrays[bName]));
  }
  return new THREE.AnimationClip('phongLoi', duration, tracks);
}

function adaptHipY(rawPy: number, restHipY: number): number {
  const HIP_REF_Y = 0.88;
  const deltaY = rawPy - HIP_REF_Y;
  const scaleDown = restHipY / HIP_REF_Y;
  return restHipY + (deltaY < 0 ? deltaY * scaleDown : deltaY);
}

function solveKeyframeWeaponAndArms(
  model: CharacterModelHandle,
  bodyPose: BonePoseEuler,
  spec: WeaponHoldSpec,
  solveLeft = true
): KeyframePose['quats'] {
  const rig = model.rig;
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const tmpQuat = new THREE.Quaternion();

  // Reset entire skeleton to rest pose first
  for (const name of Object.keys(rig.boneMap) as BoneName[]) {
    const bone = rig.boneMap[name];
    const rp = rig.restPose[name];
    bone.position.copy(rp.position);
    bone.quaternion.copy(rp.quaternion);
    bone.scale.copy(rp.scale);
  }

  // Apply body/leg pose relative to rest pose
  for (const [bName, p] of Object.entries(bodyPose) as Array<
    [BoneName, NonNullable<BonePoseEuler[BoneName]>]
  >) {
    const bone = rig.boneMap[bName];
    const rp = rig.restPose[bName];
    if (!bone || !rp) continue;
    tmpEuler.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0, 'YXZ');
    tmpQuat.setFromEuler(tmpEuler);
    bone.quaternion.copy(rp.quaternion).multiply(tmpQuat);
    if (p.px !== undefined) bone.position.x = p.px;
    if (p.py !== undefined) {
      bone.position.y = bName === 'hips' ? adaptHipY(p.py, rp.position.y) : p.py;
    }
    if (p.pz !== undefined) bone.position.z = p.pz;
  }

  model.group.updateMatrixWorld(true);

  const chest = rig.boneMap.chest;
  const chestPos = new THREE.Vector3();
  const chestQuat = new THREE.Quaternion();
  chest.getWorldPosition(chestPos);
  chest.getWorldQuaternion(chestQuat);

  const gripRightWorld = new THREE.Vector3();
  const shaftDirWorld = spec.shaftDir.clone().normalize();
  const edgeHintWorld = spec.edgeHint.clone().normalize();

  if (spec.inChestSpace) {
    gripRightWorld.copy(spec.gripRightChest).applyQuaternion(chestQuat).add(chestPos);
    shaftDirWorld.applyQuaternion(chestQuat).normalize();
    edgeHintWorld.applyQuaternion(chestQuat).normalize();
  } else if (spec.inHipsYawSpace) {
    const hipsYawQ = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      bodyPose.hips?.ry ?? 0
    );
    gripRightWorld.copy(spec.gripRightChest).applyQuaternion(hipsYawQ).add(chestPos);
    shaftDirWorld.applyQuaternion(hipsYawQ).normalize();
    edgeHintWorld.applyQuaternion(hipsYawQ).normalize();
  } else {
    gripRightWorld.copy(spec.gripRightChest).applyQuaternion(chestQuat).add(chestPos);
  }

  const gripRightY = GRIP_RIGHT_LOCAL_Y - (spec.gripSlide ?? 0);
  const gripLeftY = GRIP_LEFT_LOCAL_Y - (spec.gripSlide ?? 0);

  const weaponQuatWorld = computeWeaponWorldQuatFromShaftAndEdge(shaftDirWorld, edgeHintWorld);
  const weaponPosWorld = gripRightWorld
    .clone()
    .sub(new THREE.Vector3(0, gripRightY, 0).applyQuaternion(weaponQuatWorld));

  solveTwoHandWeaponIK(
    rig,
    model.group,
    weaponPosWorld,
    weaponQuatWorld,
    gripRightY,
    gripLeftY,
    undefined,
    undefined,
    undefined,
    undefined,
    solveLeft
  );

  // Record exact local rotations relative to restPose (note weapon is stored as exact local quat)
  const quats: Partial<Record<BoneName, THREE.Quaternion>> = {};
  for (const bName of SOLVED_ARM_WEAPON_BONES) {
    quats[bName] = rig.boneMap[bName].quaternion.clone();
  }
  return quats;
}

/**
 * Shared idle stance: heroic upright martial guard (`thế thủ`), halberd held diagonally in front
 * with both hands (`0.45m` apart) and sharp edge (`BLADE_EDGE_LOCAL = -X`) facing forward/outward.
 */
function buildIdlePoseData(
  phaseRad: number,
  model: CharacterModelHandle
): { pose: BonePoseEuler; quats: KeyframePose['quats'] } {
  const breath = Math.sin(phaseRad);
  const sway = Math.cos(phaseRad * 0.5);
  const pose: BonePoseEuler = {
    hips: { py: 0.865 + breath * 0.006, ry: 0.24 + sway * 0.015, rx: 0.02 },
    spine: { rx: -0.02 + breath * 0.008, ry: -0.05 },
    chest: { rx: -0.02 + breath * 0.008, ry: -0.06 },
    neck: { rx: -0.03 },
    head: { rx: 0.02 - breath * 0.008, ry: -0.12 + sway * 0.012 },

    thigh_L: { rx: -0.12, rz: 0.10, ry: 0.08 },
    shin_L: { rx: 0.22 },
    foot_L: { rx: -0.10 },

    thigh_R: { rx: 0.08, rz: -0.10, ry: -0.08 },
    shin_R: { rx: 0.16 },
    foot_R: { rx: -0.18 },
  };
  const quats = solveKeyframeWeaponAndArms(model, pose, {
    gripRightChest: new THREE.Vector3(-0.15, 0.06 + breath * 0.005, 0.25),
    shaftDir: new THREE.Vector3(-0.68, 0.56, 0.47).normalize(),
    edgeHint: new THREE.Vector3(-0.38, 0.0, 0.92).normalize(),
  });
  return { pose, quats };
}

/**
 * Generates an `AnimationClip` from tick-indexed pose keyframes, supporting both
 * Euler-authored body/leg bones and exact IK-solved arm/weapon quaternions with sign continuity.
 */
function buildClipFromKeyframes(
  name: CharacterAnimName,
  totalTicks: number,
  frames: KeyframePose[],
  model: CharacterModelHandle
): THREE.AnimationClip {
  const duration = totalTicks / SIM_TICK_RATE;
  const boneNames = new Set<BoneName>();
  for (const f of frames) {
    for (const k of Object.keys(f.pose) as BoneName[]) {
      boneNames.add(k);
    }
    if (f.quats) {
      for (const k of Object.keys(f.quats) as BoneName[]) {
        boneNames.add(k);
      }
    }
  }

  const tracks: THREE.KeyframeTrack[] = [];
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const tmpQuat = new THREE.Quaternion();
  const baseQuat = new THREE.Quaternion();
  const prevQuat = new THREE.Quaternion();

  for (const bName of boneNames) {
    const rest = model.rig.restPose[bName];
    const times: number[] = [];
    const quats: number[] = [];
    const hasPos = frames.some((f) => {
      const p = f.pose[bName];
      return p && (p.px !== undefined || p.py !== undefined || p.pz !== undefined);
    });
    const positions: number[] = [];

    for (let idx = 0; idx < frames.length; idx++) {
      const f = frames[idx]!;
      const t = f.tick / SIM_TICK_RATE;
      times.push(t);
      const p = f.pose[bName];
      const exactQ = f.quats?.[bName];

      if (exactQ) {
        baseQuat.copy(exactQ);
      } else {
        tmpEuler.set(p?.rx ?? 0, p?.ry ?? 0, p?.rz ?? 0, 'YXZ');
        tmpQuat.setFromEuler(tmpEuler);
        baseQuat.copy(rest.quaternion).multiply(tmpQuat);
      }

      // Enforce shortest-arc quaternion continuity between adjacent keyframes
      if (idx > 0 && prevQuat.dot(baseQuat) < 0) {
        baseQuat.set(-baseQuat.x, -baseQuat.y, -baseQuat.z, -baseQuat.w);
      }
      prevQuat.copy(baseQuat);
      quats.push(baseQuat.x, baseQuat.y, baseQuat.z, baseQuat.w);

      if (hasPos) {
        let py = p?.py ?? rest.position.y;
        if (bName === 'hips' && p?.py !== undefined) {
          py = adaptHipY(p.py, rest.position.y);
        }
        positions.push(
          p?.px ?? rest.position.x,
          py,
          p?.pz ?? rest.position.z
        );
      }
    }

    tracks.push(new THREE.QuaternionKeyframeTrack(`${bName}.quaternion`, times, quats));
    if (hasPos) {
      tracks.push(new THREE.VectorKeyframeTrack(`${bName}.position`, times, positions));
    }
  }

  return new THREE.AnimationClip(name, duration, tracks);
}

function restoreRigToRestPose(model: CharacterModelHandle): void {
  for (const name of Object.keys(model.rig.boneMap) as BoneName[]) {
    const bone = model.rig.boneMap[name];
    const rp = model.rig.restPose[name];
    bone.position.copy(rp.position);
    bone.quaternion.copy(rp.quaternion);
    bone.scale.copy(rp.scale);
  }
  model.group.updateMatrixWorld(true);
}

function createAllCharacterClips(
  model: CharacterModelHandle
): Record<CharacterAnimName, THREE.AnimationClip> {
  const buildFrame = (
    tick: number,
    pose: BonePoseEuler,
    weaponSpec: WeaponHoldSpec,
    solveLeft = true
  ): KeyframePose => ({
    tick,
    pose,
    quats: solveKeyframeWeaponAndArms(model, pose, weaponSpec, solveLeft),
  });

  // 1. IDLE (120 ticks, seamless loop)
  const idleFrames: KeyframePose[] = [];
  for (let tick = 0; tick <= 120; tick += 15) {
    const phase = (tick / 120) * Math.PI * 2;
    const { pose, quats } = buildIdlePoseData(phase, model);
    idleFrames.push({ tick, pose, quats });
  }
  const idle0Data = buildIdlePoseData(0, model);
  const idle0: KeyframePose = { tick: 0, pose: idle0Data.pose, quats: idle0Data.quats };

  // 2. RUN (two-handed forward sprint carry with sharp edge forward/outward)
  const runFrames: KeyframePose[] = [];
  const runSteps = 12;
  for (let i = 0; i <= runSteps; i++) {
    const tick = (i / runSteps) * ANIM_TICK_LENGTHS.run;
    const phase = (i / runSteps) * Math.PI * 2;
    const stride = Math.sin(phase);
    const liftL = Math.max(0, Math.cos(phase));
    const liftR = Math.max(0, -Math.cos(phase));
    const bob = Math.abs(Math.sin(phase)) * 0.05;

    runFrames.push(
      buildFrame(
        tick,
        {
          hips: {
            py: 0.795 + bob,
            rx: 0.22,
            ry: 0.16 - stride * 0.12,
            rz: stride * 0.03,
          },
          spine: { rx: 0.12, ry: stride * 0.08 },
          chest: { rx: 0.09, ry: stride * 0.08 },
          neck: { rx: -0.12 },
          head: { rx: -0.24, ry: -0.14 - stride * 0.04 },

          thigh_L: { rx: -stride * 0.62 - liftL * 0.14, rz: 0.06 },
          shin_L: { rx: 0.20 + liftL * 0.92 },
          foot_L: { rx: -0.10 + stride * 0.20 },

          thigh_R: { rx: stride * 0.62 - liftR * 0.14, rz: -0.06 },
          shin_R: { rx: 0.20 + liftR * 0.92 },
          foot_R: { rx: -0.10 - stride * 0.20 },
        },
        {
          gripRightChest: new THREE.Vector3(-0.16, -0.04 + bob * 0.2, 0.25),
          shaftDir: new THREE.Vector3(-0.62, 0.56, 0.55 + stride * 0.04),
          edgeHint: new THREE.Vector3(-0.42, 0.0, 0.91),
        }
      )
    );
  }

  // 3. NORMAL (60 ticks, hit at tick 24)
  const normalFrames: KeyframePose[] = [
    { tick: 0, pose: idle0.pose, quats: idle0.quats },
    buildFrame(
      12,
      {
        hips: { py: 0.80, pz: -0.05, ry: 0.06, rx: 0.10 },
        spine: { rx: 0.08, ry: -0.12 },
        chest: { rx: 0.08, ry: -0.16 },
        head: { ry: 0.16, rx: -0.10 },
        thigh_L: { rx: -0.32, rz: 0.14 },
        shin_L: { rx: 0.52 },
        thigh_R: { rx: 0.34, rz: -0.14 },
        shin_R: { rx: 0.46 },
      },
      {
        gripRightChest: new THREE.Vector3(-0.18, -0.02, 0.18),
        shaftDir: new THREE.Vector3(-0.54, 0.48, 0.69),
        edgeHint: new THREE.Vector3(-0.55, -0.25, 0.79),
      }
    ),
    buildFrame(
      24, // Commit & Thrust Hit!
      {
        hips: { py: 0.74, pz: 0.24, ry: 0.58, rx: 0.16 },
        spine: { rx: 0.14, ry: 0.06 },
        chest: { rx: 0.14, ry: 0.08 },
        head: { ry: -0.62, rx: -0.20 },
        thigh_L: { rx: -0.54, rz: 0.12 },
        shin_L: { rx: 0.72 },
        foot_L: { rx: -0.15 },
        thigh_R: { rx: 0.50, rz: -0.14 },
        shin_R: { rx: 0.32 },
        foot_R: { rx: 0.18 },
      },
      {
        gripRightChest: new THREE.Vector3(-0.08, -0.06, 0.30),
        shaftDir: new THREE.Vector3(-0.04, 0.08, 0.99),
        edgeHint: new THREE.Vector3(-0.75, -0.65, 0.0),
      }
    ),
    buildFrame(
      38,
      {
        hips: { py: 0.80, pz: 0.14, ry: 0.72, rx: 0.10 },
        spine: { rx: 0.08, ry: 0.12 },
        chest: { rx: 0.06, ry: 0.16 },
        head: { ry: -0.82, rx: -0.12 },
        thigh_L: { rx: -0.40, rz: 0.12 },
        shin_L: { rx: 0.52 },
        thigh_R: { rx: 0.32, rz: -0.12 },
        shin_R: { rx: 0.30 },
      },
      {
        gripRightChest: new THREE.Vector3(-0.06, -0.04, 0.26),
        shaftDir: new THREE.Vector3(0.32, 0.26, 0.91),
        edgeHint: new THREE.Vector3(0.85, -0.35, -0.30),
      }
    ),
    { tick: 60, pose: idle0.pose, quats: idle0.quats },
  ];

  // 4. PHONG LOI (150 ticks, piecewise-eased wuxia choreography, hits at 30, 48, 66 after 16d; choreography still has its 6 stabs)
  const fallbackIdleBaseline: PhongLoiIdleBaseline = {
    hipsPos: new THREE.Vector3(
      model.rig.restPose.hips.position.x,
      adaptHipY(0.865, model.rig.restPose.hips.position.y),
      model.rig.restPose.hips.position.z
    ),
    boneQuats: {},
    weaponSpec: {
      gripRightChest: new THREE.Vector3(-0.15, 0.06, 0.25),
      shaftDir: new THREE.Vector3(-0.68, 0.56, 0.47).normalize(),
      edgeHint: new THREE.Vector3(-0.38, 0.0, 0.92).normalize(),
    },
  };
  const phongLoiClip = buildPhongLoiClip(model, DEFAULT_SKILL_TARGET_DISTANCE, fallbackIdleBaseline);

  // 5. HIT (12 ticks = 0.20s)
  const hitFrames: KeyframePose[] = [
    { tick: 0, pose: idle0.pose, quats: idle0.quats },
    buildFrame(
      4,
      {
        hips: { py: 0.82, pz: -0.09, rx: -0.10, ry: 0.28 },
        spine: { rx: -0.12 },
        chest: { rx: -0.14, ry: 0.10 },
        head: { rx: -0.16, ry: -0.16 },
        thigh_L: { rx: -0.24, rz: 0.12 },
        shin_L: { rx: 0.36 },
        thigh_R: { rx: 0.20, rz: -0.12 },
        shin_R: { rx: 0.32 },
      },
      {
        gripRightChest: new THREE.Vector3(-0.16, 0.02, 0.24),
        shaftDir: new THREE.Vector3(-0.68, 0.70, 0.22),
        edgeHint: new THREE.Vector3(-0.35, 0.0, 0.94),
      }
    ),
    { tick: 12, pose: idle0.pose, quats: idle0.quats },
  ];

  // 6. DEATH (54 ticks: soft collapse keeping two hands on shaft, edge away from body)
  const deathFrames: KeyframePose[] = [
    { tick: 0, pose: idle0.pose, quats: idle0.quats },
    buildFrame(
      18,
      {
        hips: { py: 0.56, pz: -0.05, rx: 0.22, ry: 0.22 },
        spine: { rx: 0.22 },
        chest: { rx: 0.20 },
        head: { rx: 0.22 },
        thigh_L: { rx: -0.68, rz: 0.14 },
        shin_L: { rx: 1.25 },
        thigh_R: { rx: -0.58, rz: -0.14 },
        shin_R: { rx: 1.15 },
      },
      {
        gripRightChest: new THREE.Vector3(-0.16, 0.0, 0.24),
        shaftDir: new THREE.Vector3(-0.64, 0.54, 0.54),
        edgeHint: new THREE.Vector3(-0.4, 0.0, 0.92),
        inChestSpace: true,
      }
    ),
    buildFrame(
      42,
      {
        hips: { py: 0.22, pz: 0.08, rx: 1.16, ry: 0.24, rz: 0.22 },
        spine: { rx: 0.16 },
        chest: { rx: 0.14 },
        head: { rx: 0.16, ry: -0.22 },
        thigh_L: { rx: -0.25, rz: 0.18 },
        shin_L: { rx: 0.45 },
        thigh_R: { rx: -0.15, rz: -0.16 },
        shin_R: { rx: 0.35 },
      },
      {
        gripRightChest: new THREE.Vector3(-0.16, 0.02, 0.24),
        shaftDir: new THREE.Vector3(-0.68, 0.68, 0.27),
        edgeHint: new THREE.Vector3(-0.35, 0.0, 0.94),
        inChestSpace: true,
      }
    ),
    buildFrame(
      54,
      {
        hips: { py: 0.20, pz: 0.10, rx: 1.22, ry: 0.26, rz: 0.26 },
        spine: { rx: 0.14 },
        chest: { rx: 0.12 },
        head: { rx: 0.14, ry: -0.24 },
        thigh_L: { rx: -0.22, rz: 0.20 },
        shin_L: { rx: 0.40 },
        thigh_R: { rx: -0.12, rz: -0.18 },
        shin_R: { rx: 0.32 },
      },
      {
        gripRightChest: new THREE.Vector3(-0.16, 0.02, 0.24),
        shaftDir: new THREE.Vector3(-0.68, 0.68, 0.27),
        edgeHint: new THREE.Vector3(-0.35, 0.0, 0.94),
        inChestSpace: true,
      }
    ),
  ];

  // 7. VICTORY (90 ticks: celebratory spin + upright diagonal planted salute)
  const victoryPlanted = buildFrame(
    42,
    {
      hips: { py: 0.87, ry: Math.PI * 2.0 + 0.18, rx: -0.02 },
      spine: { rx: -0.03, ry: -0.04 },
      chest: { rx: -0.03, ry: -0.05 },
      head: { rx: -0.04, ry: -0.10, rz: 0.02 },
      thigh_L: { rx: -0.10, rz: 0.10 },
      shin_L: { rx: 0.14 },
      thigh_R: { rx: 0.06, rz: -0.10 },
      shin_R: { rx: 0.12 },
    },
    {
      gripRightChest: new THREE.Vector3(-0.16, 0.04, 0.25),
      shaftDir: new THREE.Vector3(-0.42, 0.88, 0.22),
      edgeHint: new THREE.Vector3(-0.35, 0.0, 0.94),
    }
  );

  const victoryFrames: KeyframePose[] = [
    { tick: 0, pose: idle0.pose, quats: idle0.quats },
    buildFrame(
      20,
      {
        hips: { py: 0.92, ry: Math.PI, rx: -0.04 },
        spine: { rx: 0.04 },
        chest: { rx: 0.04 },
        head: { rx: -0.04 },
        thigh_L: { rx: -0.14, rz: 0.10 },
        shin_L: { rx: 0.28 },
        thigh_R: { rx: 0.14, rz: -0.10 },
        shin_R: { rx: 0.28 },
      },
      {
        gripRightChest: new THREE.Vector3(-0.16, 0.02, 0.25),
        shaftDir: new THREE.Vector3(-0.62, 0.72, 0.31),
        edgeHint: new THREE.Vector3(-0.35, 0.0, 0.94),
        inHipsYawSpace: true,
      }
    ),
    victoryPlanted,
    { tick: ANIM_TICK_LENGTHS.victory, pose: victoryPlanted.pose, quats: victoryPlanted.quats },
  ];

  // 8. THIEN MA QUANG HUYET (Đao Khách F2, 96 ticks: crouch windup -> 1.65m leap -> tick 58 cleave -> follow -> land -> guard)
  const thienMaFrames: KeyframePose[] = [
    { tick: 0, pose: idle0.pose, quats: idle0.quats },
    buildFrame(
      15,
      {
        hips: { py: 0.68, pz: -0.08, rx: 0.22, ry: -0.55 },
        spine: { rx: 0.14, ry: -0.22 },
        chest: { rx: 0.16, ry: -0.32 },
        head: { rx: -0.18, ry: 0.50 },
        thigh_L: { rx: -0.62, rz: 0.16 },
        shin_L: { rx: 1.05 },
        foot_L: { rx: -0.35 },
        thigh_R: { rx: 0.22, rz: -0.14 },
        shin_R: { rx: 0.92 },
        foot_R: { rx: -0.20 },
        upperArm_L: { rx: -0.42, rz: -0.35 },
        forearm_L: { rx: -0.55 },
      },
      {
        gripRightChest: new THREE.Vector3(-0.28, -0.22, -0.10),
        shaftDir: new THREE.Vector3(-0.34, -0.15, -0.93).normalize(),
        edgeHint: new THREE.Vector3(-0.90, -0.30, 0.30).normalize(),
      },
      false
    ),
    buildFrame(
      46, // Parabolic apex ~1.65m (ticks 45-48): dao raised overhead, left arm spread out, right knee tucked
      {
        hips: { py: 0.90, pz: 0.0, rx: -0.16, ry: -0.25 },
        spine: { rx: -0.12, ry: -0.10 },
        chest: { rx: -0.18, ry: -0.14 },
        head: { rx: 0.24, ry: 0.35 },
        thigh_L: { rx: 0.20, rz: 0.14 },
        shin_L: { rx: 0.35 },
        foot_L: { rx: 0.25 },
        thigh_R: { rx: -1.15, rz: -0.12 },
        shin_R: { rx: 1.65 },
        foot_R: { rx: 0.32 },
        upperArm_L: { rx: -0.18, ry: 0.25, rz: -1.15 },
        forearm_L: { rx: -0.22 },
      },
      {
        gripRightChest: new THREE.Vector3(-0.12, 0.38, -0.06),
        shaftDir: new THREE.Vector3(-0.08, 0.62, -0.78).normalize(),
        edgeHint: new THREE.Vector3(0.0, 0.78, 0.62).normalize(),
      },
      false
    ),
    buildFrame(
      58, // Hit! Strong overhead cleave down in front, torso bent forward, left leg swept back
      {
        hips: { py: 0.84, pz: 0.08, rx: 0.40, ry: 0.28 },
        spine: { rx: 0.22, ry: 0.10 },
        chest: { rx: 0.24, ry: 0.12 },
        head: { rx: -0.34, ry: -0.35 },
        thigh_L: { rx: 0.86, rz: 0.12 },
        shin_L: { rx: 0.40 },
        foot_L: { rx: 0.22 },
        thigh_R: { rx: -0.72, rz: -0.12 },
        shin_R: { rx: 1.05 },
        foot_R: { rx: -0.15 },
        upperArm_L: { rx: 0.32, rz: -0.88 },
        forearm_L: { rx: -0.28 },
      },
      {
        gripRightChest: new THREE.Vector3(0.02, -0.14, 0.35),
        shaftDir: new THREE.Vector3(-0.06, -0.68, 0.73).normalize(),
        edgeHint: new THREE.Vector3(0.0, -0.73, -0.68).normalize(),
      },
      false
    ),
    buildFrame(
      66, // Follow-through hold
      {
        hips: { py: 0.80, pz: 0.08, rx: 0.42, ry: 0.30 },
        spine: { rx: 0.22, ry: 0.10 },
        chest: { rx: 0.24, ry: 0.12 },
        head: { rx: -0.34, ry: -0.35 },
        thigh_L: { rx: 0.82, rz: 0.12 },
        shin_L: { rx: 0.46 },
        foot_L: { rx: 0.18 },
        thigh_R: { rx: -0.68, rz: -0.12 },
        shin_R: { rx: 1.08 },
        foot_R: { rx: -0.18 },
        upperArm_L: { rx: 0.28, rz: -0.82 },
        forearm_L: { rx: -0.28 },
      },
      {
        gripRightChest: new THREE.Vector3(0.02, -0.18, 0.34),
        shaftDir: new THREE.Vector3(-0.06, -0.72, 0.69).normalize(),
        edgeHint: new THREE.Vector3(0.0, -0.69, -0.72).normalize(),
      },
      false
    ),
    buildFrame(
      82, // Land with bent knees
      {
        hips: { py: 0.66, pz: 0.04, rx: 0.24, ry: 0.16 },
        spine: { rx: 0.12, ry: 0.04 },
        chest: { rx: 0.10, ry: 0.04 },
        head: { rx: -0.18, ry: -0.16 },
        thigh_L: { rx: -0.58, rz: 0.14 },
        shin_L: { rx: 1.15 },
        foot_L: { rx: -0.34 },
        thigh_R: { rx: -0.44, rz: -0.14 },
        shin_R: { rx: 1.05 },
        foot_R: { rx: -0.28 },
        upperArm_L: { rx: -0.18, rz: -0.45 },
        forearm_L: { rx: -0.50 },
      },
      {
        gripRightChest: new THREE.Vector3(-0.08, -0.10, 0.28),
        shaftDir: new THREE.Vector3(-0.28, -0.10, 0.95).normalize(),
        edgeHint: new THREE.Vector3(-0.35, -0.90, -0.10).normalize(),
      },
      false
    ),
    { tick: 96, pose: idle0.pose, quats: idle0.quats },
  ];

  const normalClip = buildClipFromKeyframes('normal', ANIM_TICK_LENGTHS.normal, normalFrames, model);
  const clips: Record<CharacterAnimName, THREE.AnimationClip> = {
    idle: buildClipFromKeyframes('idle', ANIM_TICK_LENGTHS.idle, idleFrames, model),
    run: buildClipFromKeyframes('run', ANIM_TICK_LENGTHS.run, runFrames, model),
    normal: normalClip,
    phongLoi: phongLoiClip,
    hit: buildClipFromKeyframes('hit', ANIM_TICK_LENGTHS.hit, hitFrames, model),
    death: buildClipFromKeyframes('death', ANIM_TICK_LENGTHS.death, deathFrames, model),
    victory: buildClipFromKeyframes('victory', ANIM_TICK_LENGTHS.victory, victoryFrames, model),
    // 9n/11a mocap skill anims fall back to a copy of normal until their override GLTF/JSON loads; F2 uses keyframed clip.
    kiemPhap: normalClip.clone(),
    lienTien: normalClip.clone(),
    nhatKichA: normalClip.clone(),
    nhatKichB: normalClip.clone(),
    nhatKichC: normalClip.clone(),
    nhatKichD: normalClip.clone(),
    baoDoc: normalClip.clone(),
    quyenLienA: normalClip.clone(),
    quyenLienB: normalClip.clone(),
    luotNinja: normalClip.clone(),
    chuong: normalClip.clone(),
    daoNormalA: normalClip.clone(),
    daoNormalB: normalClip.clone(),
    daoPhap: normalClip.clone(),
    thanChuong: normalClip.clone(),
    suyNhuoc: normalClip.clone(),
    giaiDoc: normalClip.clone(),
    bachPhongF1: normalClip.clone(),
    bachPhongF2: normalClip.clone(),
    longNham: normalClip.clone(),
    bangPhien: normalClip.clone(),
    thienMaQuangHuyet: buildClipFromKeyframes(
      'thienMaQuangHuyet',
      ANIM_TICK_LENGTHS.thienMaQuangHuyet,
      thienMaFrames,
      model
    ),
  };

  restoreRigToRestPose(model);
  return clips;
}

/**
 * Strips upper-body arm & weapon tracks from a retargeted mocap clip so the clip animates
 * body (`hips`, `spine`, `chest`, `neck`, `head`) and legs (`thigh`, `shin`, `foot`) while
 * the weapon hold layer + 2-hand IK controls both arms & the halberd.
 */
export function stripArmTracksForWeaponLayer(clip: THREE.AnimationClip): THREE.AnimationClip {
  const filteredTracks = clip.tracks.filter((track) => {
    const boneName = track.name.split('.')[0] ?? '';
    return !ARM_AND_WEAPON_BONES.has(boneName);
  });
  return new THREE.AnimationClip(clip.name, clip.duration, filteredTracks);
}

export function parseRetargetedClipBundle(
  json: Record<string, unknown>,
  stripArmTracks = true
): ParsedRetargetedClipBundle {
  const clipData = ('clip' in json && json.clip ? json.clip : json) as THREE.AnimationClipJSON;
  const parsed = THREE.AnimationClip.parse(clipData);
  const clip = stripArmTracks ? stripArmTracksForWeaponLayer(parsed) : parsed;
  const meta = ('meta' in json && json.meta && typeof json.meta === 'object'
    ? json.meta
    : {}) as Record<string, unknown>;
  return {
    clip,
    mocapHandRFromHips: Array.isArray(meta.mocapHandRFromHips)
      ? (meta.mocapHandRFromHips as number[])
      : undefined,
    mocapHandLFromHips: Array.isArray(meta.mocapHandLFromHips)
      ? (meta.mocapHandLFromHips as number[])
      : undefined,
    fps: typeof meta.fps === 'number' ? meta.fps : 30,
  };
}

/**
 * Parses a retargeted clip JSON (produced by `tools/retarget-mixamo.mjs`) into a Three.js
 * `AnimationClip`, stripping arm/weapon tracks by default so the weapon hold IK layer applies cleanly.
 */
export function parseRetargetedClipJson(
  json: Record<string, unknown>,
  stripArmTracks = true
): THREE.AnimationClip {
  return parseRetargetedClipBundle(json, stripArmTracks).clip;
}

/** Scales every keyframe track time in `clip` linearly to match `targetDurationSec` (without editing asset JSONs). */
export function rescaleClipDuration(clip: THREE.AnimationClip, targetDurationSec: number): THREE.AnimationClip {
  if (clip.duration <= 0 || targetDurationSec <= 0 || Math.abs(clip.duration - targetDurationSec) < 1e-6) {
    return clip;
  }
  const scale = targetDurationSec / clip.duration;
  for (const track of clip.tracks) {
    const times = track.times;
    for (let i = 0; i < times.length; i += 1) {
      times[i] = times[i]! * scale;
    }
  }
  clip.duration = targetDurationSec;
  return clip;
}

interface ExtendedWeaponHoldSpec extends WeaponHoldSpec {
  readonly inCharacterSpace?: boolean;
}

/** Weapon hold poses layered on top of body+legs Mixamo clips so the halberd complements mocap. */
function getWeaponHoldSpecForAnim(anim: CharacterAnimName): ExtendedWeaponHoldSpec {
  switch (anim) {
    case 'run':
      return {
        gripRightChest: new THREE.Vector3(-0.12, -0.02, 0.30),
        shaftDir: new THREE.Vector3(-0.62, 0.46, 0.63).normalize(),
        edgeHint: new THREE.Vector3(-0.42, 0.0, 0.91).normalize(),
        inCharacterSpace: true,
      };
    case 'victory':
      return {
        gripRightChest: new THREE.Vector3(-0.12, 0.19, 0.22),
        shaftDir: new THREE.Vector3(-0.30, 0.92, 0.24).normalize(),
        edgeHint: new THREE.Vector3(-0.35, 0.0, 0.94),
        inCharacterSpace: true,
      };
    case 'death':
      return {
        gripRightChest: new THREE.Vector3(-0.16, 0.02, 0.24),
        shaftDir: new THREE.Vector3(-0.68, 0.68, 0.27),
        edgeHint: new THREE.Vector3(-0.35, 0.0, 0.94),
        inChestSpace: true,
      };
    default:
      // Idle: halberd diagonally across front of body, blade tip tilted up-forward, shoulders balanced
      return {
        gripRightChest: new THREE.Vector3(-0.15, 0.06, 0.25),
        shaftDir: new THREE.Vector3(-0.68, 0.56, 0.47).normalize(),
        edgeHint: new THREE.Vector3(-0.38, 0.0, 0.92).normalize(),
        inCharacterSpace: true,
      };
  }
}

interface SpringChannel {
  readonly name: BoneName;
  readonly bone: THREE.Bone;
  readonly parentBone: THREE.Bone;
  readonly restQuat: THREE.Quaternion;
  readonly stiffness: number;
  readonly damping: number;
  readonly inertiaGain: number;
  readonly gravityDrop: number;
  readonly breezePhase: number;
  readonly maxAngle: number;
  readonly minAngleX: number;
  readonly maxAngleX: number;
  angleX: number;
  angleZ: number;
  velX: number;
  velZ: number;
  prevParentPos: THREE.Vector3;
  localVel: THREE.Vector3;
  hasPrev: boolean;
}

const _springPos = new THREE.Vector3();
const _springScale = new THREE.Vector3();

/**
 * Secondary damped spring motion system for hair ribbons, skirt flaps, short cape, and weapon tassel.
 * Fixed-substepped so dynamic stiffness and damping stay identical from 30 FPS to 144 FPS.
 */
class SecondarySpringRig {
  private readonly channels: SpringChannel[] = [];
  private readonly thighL: THREE.Bone;
  private readonly thighR: THREE.Bone;
  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpWorldVel = new THREE.Vector3();
  private readonly tmpGravLocal = new THREE.Vector3();
  private readonly tmpInvQuat = new THREE.Quaternion();
  private readonly tmpParentWorldQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpQuat = new THREE.Quaternion();
  private simTime = 0;

  constructor(model: CharacterModelHandle) {
    const bm = model.rig.boneMap;
    this.thighL = bm.thigh_L;
    this.thighR = bm.thigh_R;

    const add = (
      boneName: BoneName,
      parentName: BoneName,
      stiffness: number,
      damping: number,
      inertiaGain: number,
      gravityDrop: number,
      breezePhase: number,
      maxAngle: number,
      minAngleX = -maxAngle,
      maxAngleX = maxAngle
    ) => {
      this.channels.push({
        name: boneName,
        bone: bm[boneName],
        parentBone: bm[parentName],
        restQuat: model.rig.restPose[boneName].quaternion.clone(),
        stiffness,
        damping,
        inertiaGain,
        gravityDrop,
        breezePhase,
        maxAngle,
        minAngleX,
        maxAngleX,
        angleX: 0,
        angleZ: 0,
        velX: 0,
        velZ: 0,
        prevParentPos: new THREE.Vector3(),
        localVel: new THREE.Vector3(),
        hasPrev: false,
      });
    };

    // Hair ribbons (trail behind/outward; clamped so they never clip forward into shoulders)
    add('hair_ribbon_L_1', 'head', 110, 12, 0.16, -0.02, 0.0, 0.36, -0.03, 0.36);
    add('hair_ribbon_L_2', 'hair_ribbon_L_1', 80, 10, 0.22, -0.02, 0.85, 0.45, -0.04, 0.45);
    add('hair_ribbon_L_3', 'hair_ribbon_L_2', 64, 8.5, 0.28, -0.01, 1.70, 0.52, -0.05, 0.52);

    add('hair_ribbon_R_1', 'head', 110, 12, 0.16, -0.02, 0.45, 0.36, -0.03, 0.36);
    add('hair_ribbon_R_2', 'hair_ribbon_R_1', 80, 10, 0.22, -0.02, 1.30, 0.45, -0.04, 0.45);
    add('hair_ribbon_R_3', 'hair_ribbon_R_2', 64, 8.5, 0.28, -0.01, 2.15, 0.52, -0.05, 0.52);

    // Skirt flaps (flare outward when legs stride forward/back, never collapse inward into legs)
    add('skirt_front', 'hips', 160, 15, 0.14, 0.02, 0.3, 0.45, -0.45, 0.02);
    add('skirt_back', 'hips', 150, 14, 0.16, -0.02, 1.1, 0.45, -0.02, 0.45);

    // Short cape
    add('cape_1', 'chest', 110, 12, 0.16, -0.02, 0.6, 0.35, -0.02, 0.35);
    add('cape_2', 'cape_1', 85, 10, 0.20, -0.02, 1.5, 0.45, -0.02, 0.45);

    // Back 4-halberd fan rack (stiff spring, only sways backward slightly without touching hair)
    add('back_weapons', 'chest', 280, 22, 0.035, 0.0, 0.4, 0.04, -0.01, 0.04);

    // Weapon red tassel (hangs downward under world gravity & whips crisply with thrusts)
    add('weapon_tassel_1', 'weapon', 190, 18, 0.24, 0.02, 0.2, 1.58);
    add('weapon_tassel_2', 'weapon_tassel_1', 120, 14, 0.28, 0.02, 1.0, 0.85);
  }

  reset(): void {
    for (const ch of this.channels) {
      ch.angleX = 0;
      ch.angleZ = 0;
      ch.velX = 0;
      ch.velZ = 0;
      ch.localVel.set(0, 0, 0);
      ch.hasPrev = false;
    }
    this.applyOnly();
  }

  /** The model's world matrices must be up to date. */
  step(deltaSeconds: number, ampScale = 1.0): void {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.05);
    if (dt <= 1e-6) {
      this.applyOnly();
      return;
    }

    this.tmpEuler.setFromQuaternion(this.thighL.quaternion, 'YXZ');
    const thighRxL = this.tmpEuler.x;
    this.tmpEuler.setFromQuaternion(this.thighR.quaternion, 'YXZ');
    const thighRxR = this.tmpEuler.x;
    const minForwardThigh = Math.min(0, thighRxL, thighRxR);
    const maxBackThigh = Math.max(0, thighRxL, thighRxR);

    for (const ch of this.channels) {
      this.tmpWorldPos.setFromMatrixPosition(ch.bone.matrixWorld);
      if (!ch.hasPrev) {
        ch.prevParentPos.copy(this.tmpWorldPos);
        ch.hasPrev = true;
      }
      this.tmpWorldVel
        .subVectors(this.tmpWorldPos, ch.prevParentPos)
        .divideScalar(dt);
      ch.prevParentPos.copy(this.tmpWorldPos);

      ch.parentBone.matrixWorld.decompose(_springPos, this.tmpParentWorldQuat, _springScale);
      this.tmpInvQuat.copy(this.tmpParentWorldQuat).invert();
      ch.localVel.copy(this.tmpWorldVel).applyQuaternion(this.tmpInvQuat);

      if (ch.name === 'weapon_tassel_1') {
        this.tmpGravLocal.set(0, -1, 0).applyQuaternion(this.tmpInvQuat);
      }
    }

    const gravTasselX = Math.atan2(-this.tmpGravLocal.z, Math.max(0.15, -this.tmpGravLocal.y));
    const gravTasselZ = Math.atan2(this.tmpGravLocal.x, Math.max(0.15, -this.tmpGravLocal.y));

    const subSteps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const subDt = dt / subSteps;
    const boost = Math.max(1.0, ampScale);

    for (let s = 0; s < subSteps; s++) {
      this.simTime += subDt;
      for (const ch of this.channels) {
        const gain = ch.inertiaGain * boost;
        const breezeBoost = 1 + (boost - 1) * 0.65;
        const limitBoost = ch.name === 'back_weapons' ? 1.0 : 1 + (boost - 1) * 0.48;

        const breezeX =
          (Math.sin(this.simTime * 2.4 + ch.breezePhase) * 0.045 +
            Math.sin(this.simTime * 4.8 + ch.breezePhase * 1.7) * 0.015) *
          breezeBoost;
        const breezeZ =
          (Math.cos(this.simTime * 1.9 + ch.breezePhase) * 0.03 + 0.02) * breezeBoost;

        let rawTargetX =
          -ch.localVel.z * gain +
          ch.localVel.y * (gain * 0.4) -
          breezeZ -
          ch.gravityDrop;
        let rawTargetZ = ch.localVel.x * gain + breezeX;
        if (ch.name === 'skirt_front') {
          rawTargetX = Math.min(rawTargetX, minForwardThigh * 0.48);
        } else if (ch.name === 'skirt_back') {
          rawTargetX = Math.max(rawTargetX, maxBackThigh * 0.48 + breezeZ);
        } else if (ch.name === 'weapon_tassel_1') {
          rawTargetX += gravTasselX;
          rawTargetZ += gravTasselZ;
        }

        const minX = Math.max(-1.58, ch.minAngleX * limitBoost);
        const maxX = Math.min(1.58, ch.maxAngleX * limitBoost);
        const maxZ = Math.min(1.58, ch.maxAngle * limitBoost);

        const targetX = Math.max(minX, Math.min(maxX, rawTargetX));
        const targetZ = Math.max(-maxZ, Math.min(maxZ, rawTargetZ));

        const accX = (targetX - ch.angleX) * ch.stiffness - ch.velX * ch.damping;
        const accZ = (targetZ - ch.angleZ) * ch.stiffness - ch.velZ * ch.damping;

        ch.velX += accX * subDt;
        ch.velZ += accZ * subDt;
        ch.angleX = Math.max(minX, Math.min(maxX, ch.angleX + ch.velX * subDt));
        ch.angleZ = Math.max(-maxZ, Math.min(maxZ, ch.angleZ + ch.velZ * subDt));
      }
    }

    this.applyOnly();
  }

  drives(name: BoneName): boolean {
    return this.channels.some((ch) => ch.name === name);
  }

  /** Brings the matrices of the swinging bones up to date (parents come first in `channels`). */
  refreshMatrices(): void {
    for (const ch of this.channels) {
      ch.bone.updateMatrix();
      ch.bone.matrixWorld.multiplyMatrices(ch.bone.parent!.matrixWorld, ch.bone.matrix);
    }
  }

  private applyOnly(): void {
    for (const ch of this.channels) {
      this.tmpEuler.set(ch.angleX, 0, ch.angleZ, 'YXZ');
      this.tmpQuat.setFromEuler(this.tmpEuler);
      ch.bone.quaternion.copy(ch.restQuat).multiply(this.tmpQuat);
    }
  }
}

const _ikDesiredGripR = new THREE.Vector3();
const _ikDesiredGripL = new THREE.Vector3();
const _ikBowPoint = new THREE.Vector3();
const _ikBowDir = new THREE.Vector3();
const _ikBowTarget = new THREE.Vector3();
const _ikBowInvMount = new THREE.Matrix4();
const _ikBowToMount = new THREE.Matrix4();
const _ikDesiredWeaponPos = new THREE.Vector3();
const _ikDesiredWeaponQuat = new THREE.Quaternion();
const _ikHandRQuat = new THREE.Quaternion();
const _ikLocalGripVec = new THREE.Vector3();
const _ikChestPos = new THREE.Vector3();
const _ikChestQuat = new THREE.Quaternion();
const _ikHipsQuat = new THREE.Quaternion();
const _ikHipsEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _ikShaftDir = new THREE.Vector3();
const _ikEdgeDir = new THREE.Vector3();
const _ikYawAxis = new THREE.Vector3(0, 1, 0);
const _ikYawQuat = new THREE.Quaternion();
/**
 * Forward tick steps up to this size just advance the springs; larger ones re-run the 24-tick spring warm-up
 * (~25x the IK work). 12 keeps slow frames (low FPS, hitches) from snowballing into ever bigger jumps.
 */
const SMALL_FORWARD_STEP_TICKS = 12;

let springWarmupTicks = 24;

/** Ticks of spring-settling lead-in when an animation starts/jumps (24 = reference; Thấp uses fewer). */
export function setSpringWarmupTicks(ticks: number): void {
  springWarmupTicks = Math.max(2, Math.min(24, Math.round(ticks)));
}
const _ikScrP = new THREE.Vector3();
const _ikScrS = new THREE.Vector3();
const _ikModelQuat = new THREE.Quaternion();
const _ikModelInvQuat = new THREE.Quaternion();
const _ikMocapGripL = new THREE.Vector3();
const _ikOutwardFallback = new THREE.Vector3();
const _ikCarryDir = new THREE.Vector3();
/** One-hand sword carry directions in character space (+Z forward, -X = right side): guard ~30deg above horizontal / blade trailing. */
const SWORD_CARRY_IDLE = new THREE.Vector3(-0.15, 0.5, 0.853).normalize();
// 09t: run holds the sword forward/up and slightly outward like idle (never trailing behind); the forearm mocap adds the arm swing.
const SWORD_CARRY_RUN = new THREE.Vector3(-0.3, 0.42, 0.86).normalize();
const SWORD_CARRY_RUN_WEIGHT = 0.72;
const NINJA_CARRY_IDLE_R = new THREE.Vector3(-0.22, 0.36, 0.90).normalize();
const NINJA_CARRY_IDLE_L = new THREE.Vector3(0.22, 0.36, 0.90).normalize();
/** Aligns bow local +Y along hand_L grip tunnel (+Z_hand) and bow front (+Z_bow) forward (-Y_hand). */
const BOW_MOUNT_QUAT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
const CARRY_BLEND_TICKS = 8;
/** Blade keep-out above the floor (m): keeps wide curved blades (e.g. Đại Đao belly) safely above y=0. */
const BLADE_FLOOR_MARGIN = 0.26;
const _ikTipWorld = new THREE.Vector3();
const _ikToChest = new THREE.Vector3();
const _ikPostureEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _ikPostureQuat = new THREE.Quaternion();
const _ikPoleLeftBase = new THREE.Vector3(0.55, -0.60, -0.58);
const _ikPoleRightBase = new THREE.Vector3(-0.55, -0.60, -0.58);
const _ikPoleLeftHeroic = new THREE.Vector3();
const _ikPoleRightHeroic = new THREE.Vector3();
const _ikShoulderLBaseQ = new THREE.Quaternion();
const _ikShoulderRBaseQ = new THREE.Quaternion();
const _ikCutPrevHips = new THREE.Vector3();
const _ikHipsPosTmp = new THREE.Vector3();
const _ikMocapGripRWorld = new THREE.Vector3();

interface AppliedBoneSnapshot {
  bone: THREE.Bone;
  prevQuat: THREE.Quaternion;
}

interface AppliedOverlayState {
  hipsDropY: number;
  cutOffsetVec: THREE.Vector3;
  snapshots: AppliedBoneSnapshot[];
  snapshotCount: number;
}

function createAppliedOverlayState(): AppliedOverlayState {
  return {
    hipsDropY: 0,
    cutOffsetVec: new THREE.Vector3(),
    snapshots: [],
    snapshotCount: 0,
  };
}

function clearAppliedOverlayState(
  model: CharacterModelHandle,
  state: AppliedOverlayState
): void {
  if (state.cutOffsetVec.lengthSq() > 0) {
    model.rig.boneMap.hips.position.sub(state.cutOffsetVec);
    state.cutOffsetVec.set(0, 0, 0);
  }
  if (state.hipsDropY !== 0) {
    model.rig.boneMap.hips.position.y += state.hipsDropY;
    state.hipsDropY = 0;
  }
  for (let i = state.snapshotCount - 1; i >= 0; i--) {
    const entry = state.snapshots[i]!;
    entry.bone.quaternion.copy(entry.prevQuat);
  }
  state.snapshotCount = 0;
}

function saveBoneQuatSnapshot(bone: THREE.Bone, state?: AppliedOverlayState): void {
  if (!state) return;
  let slot = state.snapshots[state.snapshotCount];
  if (!slot) {
    slot = { bone, prevQuat: new THREE.Quaternion() };
    state.snapshots.push(slot);
  } else {
    slot.bone = bone;
  }
  slot.prevQuat.copy(bone.quaternion);
  state.snapshotCount++;
}

function applyAdditiveBoneDelta(
  bone: THREE.Bone,
  rx: number,
  ry: number,
  rz: number,
  state?: AppliedOverlayState
): void {
  saveBoneQuatSnapshot(bone, state);
  _ikPostureEuler.set(rx, ry, rz, 'YXZ');
  _ikPostureQuat.setFromEuler(_ikPostureEuler);
  bone.quaternion.multiply(_ikPostureQuat);
}

const _runChainQ = new THREE.Quaternion();
const _runParentInvQ = new THREE.Quaternion();
const _runTargetW = new THREE.Quaternion();
const _runDesiredDelta = new THREE.Quaternion();
const _runDesiredEuler = new THREE.Euler(0, 0, 0, 'YXZ');

/** Run: upper body twisted toward the character's right to follow the Mixamo hip line (head stays forward). */
const RUN_UPPER_BODY_YAW_DEG = 25;
/** Run: extra forward lean of spine/chest so the torso follows the pelvis tilt (~25 deg in the clip). Head stays level. */
const RUN_UPPER_BODY_EXTRA_LEAN_DEG = 8;
/** Same twist applied to the run weapon hold (grip, shaft, edge) so arms + weapon turn with the chest. */
const _runTwistQ = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(0, 1, 0),
  -THREE.MathUtils.degToRad(RUN_UPPER_BODY_YAW_DEG)
);
const _runHoldQ = new THREE.Quaternion();

/**
 * Stabilizes upper torso (`spine -> chest -> neck -> head`) during Mixamo `run` so the shoulders
 * remain square to the run direction (<= 10 deg yaw swing, <= 8 deg roll swing) with a natural
 * 5-15 deg forward lean while keeping hips vertical bounce and legs completely untouched.
 */
function applyRunUpperBodyStabilization(
  model: CharacterModelHandle,
  runTick: number,
  runTickLen: number,
  restCharWorldQuats: Record<'hips' | 'spine' | 'chest' | 'neck' | 'head', THREE.Quaternion>,
  overlayState?: AppliedOverlayState
): void {
  const bm = model.rig.boneMap;
  const phase = (runTick / Math.max(1, runTickLen)) * Math.PI * 2;
  const swayYaw = Math.sin(phase) * 0.022; // +-1.26 deg -> <= 3 deg peak-to-peak
  const swayRoll = Math.sin(phase) * 0.015; // +-0.86 deg -> <= 2 deg peak-to-peak
  const bobPitch = Math.cos(phase * 2) * 0.010;
  // Negative yaw = turn toward the character's right (facing +Z). Targets are absolute, so the
  // head entry (yaw 0) keeps the gaze on the run direction regardless of the chest twist.
  const twist = -THREE.MathUtils.degToRad(RUN_UPPER_BODY_YAW_DEG);
  const lean = THREE.MathUtils.degToRad(RUN_UPPER_BODY_EXTRA_LEAN_DEG);

  const targets: ReadonlyArray<readonly ['spine' | 'chest' | 'neck' | 'head', number, number, number]> = [
    ['spine', 0.145 + lean + bobPitch, twist * 0.6 + swayYaw * 0.5, swayRoll * 0.4],
    ['chest', 0.165 + lean + bobPitch, twist + swayYaw, swayRoll],
    ['neck', 0.02 + lean * 0.5, twist * 0.4 + swayYaw * 0.3, 0],
    ['head', -0.02, 0, 0],
  ];

  // Start parent chain from Mixamo animated hips quaternion (character-local space)
  _runChainQ.copy(bm.hips.quaternion);

  for (const [bName, rx, ry, rz] of targets) {
    const bone = bm[bName];
    saveBoneQuatSnapshot(bone, overlayState);
    _runDesiredEuler.set(rx, ry, rz, 'YXZ');
    _runDesiredDelta.setFromEuler(_runDesiredEuler);
    _runTargetW.multiplyQuaternions(_runDesiredDelta, restCharWorldQuats[bName]);
    _runParentInvQ.copy(_runChainQ).invert();
    bone.quaternion.multiplyQuaternions(_runParentInvQ, _runTargetW);
    _runChainQ.copy(_runTargetW);
  }
}

/**
 * Applies the tunable `HEROIC_POSTURE` additive adjustment on Mixamo clips (`idle`, `run`, `normal`, `victory`)
 * and outputs heroic retracted clavicle base orientations + flared elbow poles for IK.
 */
function applyHeroicPostureLayer(
  model: CharacterModelHandle,
  anim: CharacterAnimName,
  outShoulderLQ: THREE.Quaternion,
  outShoulderRQ: THREE.Quaternion,
  overlayState?: AppliedOverlayState,
  runContext?: {
    tick: number;
    tickLen: number;
    restCharWorldQuats: Record<'hips' | 'spine' | 'chest' | 'neck' | 'head', THREE.Quaternion>;
  }
): void {
  const rig = model.rig;
  outShoulderLQ.copy(rig.restPose.shoulder_L.quaternion);
  outShoulderRQ.copy(rig.restPose.shoulder_R.quaternion);

  const weight =
    anim === 'idle' || anim === 'victory'
      ? 1.0
      : anim === 'normal'
        ? 0.55
        : anim === 'run'
          ? 0.50
          : 0;
  if (weight <= 0) return;

  const bm = rig.boneMap;
  const hp = HEROIC_POSTURE;

  if (anim === 'run' && runContext) {
    applyRunUpperBodyStabilization(
      model,
      runContext.tick,
      runContext.tickLen,
      runContext.restCharWorldQuats,
      overlayState
    );
  } else {
    const torsoWeight = anim === 'run' ? 1.25 : weight;
    applyAdditiveBoneDelta(bm.spine, hp.spineRx * torsoWeight, 0, 0, overlayState);
    applyAdditiveBoneDelta(bm.chest, hp.chestRx * torsoWeight, 0, 0, overlayState);
    applyAdditiveBoneDelta(bm.neck, hp.neckRx * torsoWeight, 0, 0, overlayState);
    applyAdditiveBoneDelta(bm.head, hp.headRx * torsoWeight, 0, 0, overlayState);

    if (anim === 'idle') {
      const ie = IDLE_POSTURE_EXTRA;
      applyAdditiveBoneDelta(bm.spine, ie.spineRx, 0, ie.spineRz, overlayState);
      applyAdditiveBoneDelta(bm.chest, ie.chestRx, 0, ie.chestRz, overlayState);
      applyAdditiveBoneDelta(bm.neck, ie.neckRx, 0, ie.neckRz, overlayState);
      applyAdditiveBoneDelta(bm.head, ie.headRx, 0, ie.headRz, overlayState);
    }
  }

  if (anim !== 'run') {
    const drop = hp.hipsDrop * weight;
    bm.hips.position.y -= drop;
    if (overlayState) {
      overlayState.hipsDropY += drop;
    }
    const kf = hp.kneeFlexRad * weight;
    applyAdditiveBoneDelta(bm.thigh_L, -kf * 0.5, 0, 0, overlayState);
    applyAdditiveBoneDelta(bm.shin_L, kf, 0, 0, overlayState);
    applyAdditiveBoneDelta(bm.foot_L, -kf * 0.5, 0, 0, overlayState);
    applyAdditiveBoneDelta(bm.thigh_R, -kf * 0.5, 0, 0, overlayState);
    applyAdditiveBoneDelta(bm.shin_R, kf, 0, 0, overlayState);
    applyAdditiveBoneDelta(bm.foot_R, -kf * 0.5, 0, 0, overlayState);
  }

  const shWeight = anim === 'run' ? 0.75 : weight;
  _ikPostureEuler.set(0, hp.shoulderRetract * shWeight, hp.shoulderLift * shWeight, 'YXZ');
  _ikPostureQuat.setFromEuler(_ikPostureEuler);
  outShoulderLQ.multiply(_ikPostureQuat);

  _ikPostureEuler.set(0, -hp.shoulderRetract * shWeight, -hp.shoulderLift * shWeight, 'YXZ');
  _ikPostureQuat.setFromEuler(_ikPostureEuler);
  outShoulderRQ.multiply(_ikPostureQuat);
}

/**
 * Precomputes smooth character-space sharp-edge (`BLADE_EDGE_LOCAL`) direction hints for each tick `0..totalTicks`
 * of a retargeted `normal` attack clip so the blade edge leads the slash velocity during the cut and remains
 * outward/forward away from the torso during guard, windup, and recovery.
 */
function buildNormalEdgeHintTable(
  model: CharacterModelHandle,
  clip: THREE.AnimationClip
): THREE.Vector3[] {
  const totalTicks = Math.max(1, Math.round(clip.duration * SIM_TICK_RATE));
  const rig = model.rig;
  const savedPos = new Map<BoneName, THREE.Vector3>();
  const savedQuat = new Map<BoneName, THREE.Quaternion>();
  for (const name of Object.keys(rig.boneMap) as BoneName[]) {
    savedPos.set(name, rig.boneMap[name].position.clone());
    savedQuat.set(name, rig.boneMap[name].quaternion.clone());
  }

  const tempMixer = new THREE.AnimationMixer(rig.rootBone);
  const action = tempMixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.reset().play();

  model.group.updateMatrixWorld(true);
  model.group.getWorldQuaternion(_ikModelQuat);
  _ikModelInvQuat.copy(_ikModelQuat).invert();

  const tipsLocal: THREE.Vector3[] = [];
  const shaftsLocal: THREE.Vector3[] = [];
  const chestsLocal: THREE.Vector3[] = [];

  const tableOverlay = createAppliedOverlayState();
  for (let t = 0; t <= totalTicks; t++) {
    clearAppliedOverlayState(model, tableOverlay);
    action.time = (t / totalTicks) * clip.duration;
    tempMixer.update(0);
    applyHeroicPostureLayer(model, 'normal', _ikShoulderLBaseQ, _ikShoulderRBaseQ, tableOverlay);
    model.group.updateMatrixWorld(true);

    const pR = rig.handAnchors.R.gripCenterLocal
      .clone()
      .applyMatrix4(rig.boneMap.hand_R.matrixWorld);
    const pL = rig.handAnchors.L.gripCenterLocal
      .clone()
      .applyMatrix4(rig.boneMap.hand_L.matrixWorld);
    const chestW = new THREE.Vector3();
    rig.boneMap.chest.getWorldPosition(chestW);

    const shaftW = pR.clone().sub(pL);
    if (shaftW.lengthSq() < 1e-6) shaftW.set(0, 1, 0);
    shaftW.normalize();
    const tipW = pR.clone().addScaledVector(shaftW, 1.41);

    // Convert to character-root space so table works at any arena facing
    tipsLocal.push(model.group.worldToLocal(tipW.clone()));
    shaftsLocal.push(shaftW.applyQuaternion(_ikModelInvQuat).normalize());
    chestsLocal.push(model.group.worldToLocal(chestW));
  }

  tempMixer.stopAllAction();
  tempMixer.uncacheRoot(rig.rootBone);
  for (const name of Object.keys(rig.boneMap) as BoneName[]) {
    rig.boneMap[name].position.copy(savedPos.get(name)!);
    rig.boneMap[name].quaternion.copy(savedQuat.get(name)!);
  }
  model.group.updateMatrixWorld(true);

  const hints: THREE.Vector3[] = [];
  for (let t = 0; t <= totalTicks; t++) {
    const prev = tipsLocal[Math.max(0, t - 1)]!;
    const next = tipsLocal[Math.min(totalTicks, t + 1)]!;
    const vel = next.clone().sub(prev);
    const dtSpan = t === 0 || t === totalTicks ? 1 / SIM_TICK_RATE : 2 / SIM_TICK_RATE;
    const speed = vel.length() / dtSpan;

    const shaft = shaftsLocal[t]!;
    const tip = tipsLocal[t]!;
    const chest = chestsLocal[t]!;
    const awayFromChest = tip.clone().sub(chest).normalize();
    const outwardBase = new THREE.Vector3(0.45, -0.30, 0.85)
      .addScaledVector(awayFromChest, 0.55)
      .normalize();

    const dir = outwardBase.clone();
    if (speed > 2.0) {
      const velDir = vel.clone().normalize();
      // Active downward-forward slash window: align blade edge squarely with cut velocity
      const activeSlashWeight =
        tip.z > -0.25 && velDir.z > -0.35 ? smoothstep01((speed - 6.0) / 14.0) : 0;
      if (activeSlashWeight > 0) {
        dir.lerp(velDir, activeSlashWeight).normalize();
      }
    }

    // Orthogonalize to shaft and guarantee edge never aims back into torso
    dir.addScaledVector(shaft, -dir.dot(shaft));
    if (dir.lengthSq() < 1e-6) {
      dir.copy(awayFromChest).addScaledVector(shaft, -awayFromChest.dot(shaft));
    }
    dir.normalize();
    if (dir.dot(awayFromChest) < -0.05) {
      dir.negate();
    }
    hints.push(dir);
  }

  return hints;
}

/**
 * Creates a tick-controllable animation controller for "Thương Khách",
 * supporting procedural combat anims, layered retargeted Mixamo body+legs overrides,
 * smooth 0.1s crossfades, 4-tick root offset decay on `cut()`, two-hand 2-bone IK weapon grip,
 * and frame-rate-independent spring physics.
 */
export function createCharacterAnimController(
  model: CharacterModelHandle,
  options: CreateAnimControllerOptions = {}
): CharacterAnimController {
  let shared = options.sharedClipsKey ? sharedClipCache.get(options.sharedClipsKey) : undefined;
  const defaultClips = shared?.defaults ?? createAllCharacterClips(model);
  if (!shared && options.sharedClipsKey) {
    shared = { defaults: defaultClips };
    sharedClipCache.set(options.sharedClipsKey, shared);
  }
  const mixer = new THREE.AnimationMixer(model.rig.rootBone);
  const actions = {} as Record<CharacterAnimName, THREE.AnimationAction>;
  const hasOverride = new Set<CharacterAnimName>();
  const armsKept = new Set<CharacterAnimName>();
  const ownClips = new Set<CharacterAnimName>();
  const rootOffsets = new Map<CharacterAnimName, { readonly x: readonly number[]; readonly z: readonly number[] }>();
  const edgeHints = new Map<CharacterAnimName, THREE.Vector3[]>();
  const weaponDirs = new Map<CharacterAnimName, WeaponDirTrack>();
  const visualOffset = { x: 0, y: 0, z: 0 };

  const registerClipAction = (name: CharacterAnimName, clip: THREE.AnimationClip, isOverride: boolean) => {
    const existing = actions[name];
    if (existing) {
      existing.stop();
      mixer.uncacheAction(existing.getClip(), model.rig.rootBone);
    }
    const action = mixer.clipAction(clip);
    if (LOOP_ANIMS.has(name)) {
      action.setLoop(THREE.LoopRepeat, Infinity);
    } else {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    }
    actions[name] = action;
    if (isOverride) {
      hasOverride.add(name);
      const ud = getClipUserData(clip);
      if (clipKeepsArms(name, clip)) {
        armsKept.add(name);
        edgeHints.set(name, model.gripMode === 'oneHand' || model.gripMode === 'dualHand' || name === 'normal' ? buildNormalEdgeHintTable(model, clip) : []);
      }
      if (ud.keepArms) ownClips.add(name);
      else ownClips.delete(name);
      if (ud.rootOffset) rootOffsets.set(name, ud.rootOffset);
      else rootOffsets.delete(name);
      if (ud.weaponDir && ud.weaponDir.y.length > 0) weaponDirs.set(name, ud.weaponDir);
      else weaponDirs.delete(name);
    } else {
      weaponDirs.delete(name);
      hasOverride.delete(name);
      armsKept.delete(name);
      ownClips.delete(name);
      rootOffsets.delete(name);
      edgeHints.delete(name);
    }
  };

  for (const name of Object.keys(defaultClips) as CharacterAnimName[]) {
    const override =
      options.overrideClips?.[name] ??
      (!options.useProceduralFallback ? model.defaultOverrideClips?.[name] : undefined);
    if (override) {
      const prepared = clipKeepsArms(name, override) ? override : stripArmTracksForWeaponLayer(override);
      registerClipAction(name, prepared, true);
    } else {
      registerClipAction(name, defaultClips[name], false);
    }
  }

  /** Saved normal run clip while the Kinh Công sprint clip is swapped in under the `run` name. */
  let runBase: { clip: THREE.AnimationClip; override: boolean } | null = null;

  const springs = new SecondarySpringRig(model);

  const restCharWorldQuats = (() => {
    const rp = model.rig.restPose;
    const hips = rp.hips.quaternion.clone();
    const spine = hips.clone().multiply(rp.spine.quaternion);
    const chest = spine.clone().multiply(rp.chest.quaternion);
    const neck = chest.clone().multiply(rp.neck.quaternion);
    const head = neck.clone().multiply(rp.head.quaternion);
    return { hips, spine, chest, neck, head };
  })();

  let skillTargetDistance = DEFAULT_SKILL_TARGET_DISTANCE;
  let rawSkillTargetDistance = DEFAULT_SKILL_TARGET_DISTANCE;
  let idleBaseline: PhongLoiIdleBaseline = {
    hipsPos: new THREE.Vector3(
      model.rig.restPose.hips.position.x,
      adaptHipY(0.865, model.rig.restPose.hips.position.y),
      model.rig.restPose.hips.position.z
    ),
    boneQuats: {},
    weaponSpec: getWeaponHoldSpecForAnim('idle'),
  };

  let phongLoiSourceClips = options.phongLoiSourceClips ?? (!options.useProceduralFallback ? model.defaultPhongLoiSourceClips : undefined);
  const getResolvedPhongLoiSources = (): Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle> | null => {
    if (options.useProceduralFallback) return null;
    return hasAllPhongLoiSourceClips(phongLoiSourceClips) ? phongLoiSourceClips : null;
  };

  const refreshIdleBaselineAndPhongLoi = () => {
    const savedPos = new Map<BoneName, THREE.Vector3>();
    const savedQuat = new Map<BoneName, THREE.Quaternion>();
    for (const name of Object.keys(model.rig.boneMap) as BoneName[]) {
      savedPos.set(name, model.rig.boneMap[name].position.clone());
      savedQuat.set(name, model.rig.boneMap[name].quaternion.clone());
    }

    const tempMixer = new THREE.AnimationMixer(model.rig.rootBone);
    const idleAction = tempMixer.clipAction(actions.idle.getClip());
    idleAction.setLoop(THREE.LoopOnce, 1);
    idleAction.reset().play();
    idleAction.time = 0;
    tempMixer.update(0);
    const tempOverlay = createAppliedOverlayState();
    if (hasOverride.has('idle')) {
      applyHeroicPostureLayer(model, 'idle', _ikShoulderLBaseQ, _ikShoulderRBaseQ, tempOverlay);
    }

    const boneQuats: Partial<Record<BoneName, THREE.Quaternion>> = {};
    for (const bName of PHONG_LOI_BONES) {
      boneQuats[bName] = model.rig.boneMap[bName].quaternion.clone();
    }
    idleBaseline = {
      hipsPos: model.rig.boneMap.hips.position.clone(),
      boneQuats,
      weaponSpec: getWeaponHoldSpecForAnim('idle'),
    };

    tempMixer.stopAllAction();
    tempMixer.uncacheRoot(model.rig.rootBone);
    for (const name of Object.keys(model.rig.boneMap) as BoneName[]) {
      model.rig.boneMap[name].position.copy(savedPos.get(name)!);
      model.rig.boneMap[name].quaternion.copy(savedQuat.get(name)!);
    }

    if (!hasOverride.has('phongLoi')) {
      const resolvedSources = getResolvedPhongLoiSources();
      const clip =
        shared?.phongLoi ??
        (resolvedSources
          ? buildPhongLoiClipFromMocap(model, skillTargetDistance, idleBaseline, resolvedSources)
          : buildPhongLoiClip(model, skillTargetDistance, idleBaseline));
      if (shared) shared.phongLoi = clip;
      registerClipAction('phongLoi', clip, false);
    }
  };

  refreshIdleBaselineAndPhongLoi();

  let currentAnim: CharacterAnimName = 'idle';
  let currentTick = 0;
  let isPaused = false;
  let lastExactAnim: CharacterAnimName | null = null;
  let lastExactTick = -1;

  // One-hand sword carry blend: 1 = explicit carry direction (idle/run), 0 = mocap forearm line (attacks).
  let carryW = 1;
  let carryAtExit = 1;
  let bladeLenCache = -1;
  let pommelLenCache = 0;
  const isCarryAnim = (a: CharacterAnimName): boolean =>
    a === 'idle' || (model.gripMode !== 'dualHand' && a === 'run');
  const resolveCarryWeight = (): number => {
    if (isCarryAnim(currentAnim)) {
      carryAtExit = carryW;
      return carryW;
    }
    if (model.gripMode === 'dualHand' && currentAnim === 'run') {
      carryW = 0;
      carryAtExit = 0;
      return 0;
    }
    const t = Math.min(1, Math.max(0, currentTick / CARRY_BLEND_TICKS));
    carryW = carryAtExit * (1 - t * t * (3 - 2 * t));
    return carryW;
  };
  const keepBladeAboveFloor = (gripY: number, dir: THREE.Vector3): void => {
    if (bladeLenCache < 0) {
      const mesh = model.weapon.meshes[0] as unknown as THREE.Mesh | undefined;
      const bb = mesh?.geometry.boundingBox;
      bladeLenCache = (bb?.max.y ?? 0.8) * (mesh?.scale.y ?? 1);
      pommelLenCache = -(bb?.min.y ?? -0.1) * (mesh?.scale.y ?? 1);
    }
    const minY = (BLADE_FLOOR_MARGIN - gripY) / bladeLenCache;
    const maxY = (gripY - BLADE_FLOOR_MARGIN) / Math.max(0.05, pommelLenCache);
    const y = Math.min(Math.max(dir.y, minY), Math.max(minY, maxY));
    if (y === dir.y) return;
    const hl = Math.hypot(dir.x, dir.z);
    const h = Math.sqrt(Math.max(0, 1 - y * y));
    if (hl < 1e-5) dir.set(0, y, h);
    else dir.set((dir.x / hl) * h, y, (dir.z / hl) * h);
  };

  let bowLocalPoints: THREE.Vector3[] | null = null;
  const getBowLocalPoints = (mountL: THREE.Object3D): THREE.Vector3[] => {
    if (bowLocalPoints) return bowLocalPoints;
    const pts: THREE.Vector3[] = [];
    mountL.updateMatrixWorld(true);
    _ikBowInvMount.copy(mountL.matrixWorld).invert();
    mountL.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const pos = mesh.geometry.getAttribute('position');
      if (!pos || pos.count <= 0) return;
      _ikBowToMount.multiplyMatrices(_ikBowInvMount, mesh.matrixWorld);
      const stride = Math.max(1, Math.floor(pos.count / 120));
      let minXi = 0, maxXi = 0, minYi = 0, maxYi = 0, minZi = 0, maxZi = 0;
      for (let i = 0; i < pos.count; i += 1) {
        if (pos.getX(i) < pos.getX(minXi)) minXi = i;
        if (pos.getX(i) > pos.getX(maxXi)) maxXi = i;
        if (pos.getY(i) < pos.getY(minYi)) minYi = i;
        if (pos.getY(i) > pos.getY(maxYi)) maxYi = i;
        if (pos.getZ(i) < pos.getZ(minZi)) minZi = i;
        if (pos.getZ(i) > pos.getZ(maxZi)) maxZi = i;
        if (i % stride === 0) {
          pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(_ikBowToMount));
        }
      }
      for (const ei of [minXi, maxXi, minYi, maxYi, minZi, maxZi]) {
        pts.push(new THREE.Vector3().fromBufferAttribute(pos, ei).applyMatrix4(_ikBowToMount));
      }
    });
    bowLocalPoints = pts;
    return pts;
  };

  const keepBowAboveFloor = (handL: THREE.Object3D, mountL: THREE.Object3D, gripY: number): void => {
    handL.updateMatrixWorld(true);
    mountL.quaternion.copy(BOW_MOUNT_QUAT);
    mountL.updateMatrixWorld(true);
    const pts = getBowLocalPoints(mountL);
    if (pts.length === 0) return;
    const margin = 0.03;
    for (let pass = 0; pass < 2; pass += 1) {
      const me = mountL.matrixWorld.elements;
      let worstY = Infinity;
      let worstIdx = -1;
      for (let i = 0; i < pts.length; i += 1) {
        const p = pts[i]!;
        const wy = me[1]! * p.x + me[5]! * p.y + me[9]! * p.z + me[13]!;
        if (wy < worstY) {
          worstY = wy;
          worstIdx = i;
        }
      }
      if (worstIdx < 0 || worstY >= margin) break;
      const wp = pts[worstIdx]!;
      _ikBowPoint.set(
        me[0]! * wp.x + me[4]! * wp.y + me[8]! * wp.z,
        me[1]! * wp.x + me[5]! * wp.y + me[9]! * wp.z,
        me[2]! * wp.x + me[6]! * wp.y + me[10]! * wp.z
      );
      const len = _ikBowPoint.length();
      if (len < 1e-4) break;
      const targetDy = Math.min(len * 0.99, margin - gripY + 0.005);
      const currHoriz = Math.hypot(_ikBowPoint.x, _ikBowPoint.z);
      const nextHoriz = Math.sqrt(Math.max(0, len * len - targetDy * targetDy));
      _ikBowDir.copy(_ikBowPoint).divideScalar(len);
      if (currHoriz < 1e-4) {
        _ikBowTarget.set(0, targetDy, nextHoriz).divideScalar(len);
      } else {
        const s = nextHoriz / currHoriz;
        _ikBowTarget.set(_ikBowPoint.x * s, targetDy, _ikBowPoint.z * s).divideScalar(len);
      }
      _ikHipsQuat.setFromUnitVectors(_ikBowDir, _ikBowTarget);
      mountL.getWorldQuaternion(_ikDesiredWeaponQuat);
      _ikDesiredWeaponQuat.premultiply(_ikHipsQuat);
      handL.getWorldQuaternion(_ikHandRQuat);
      mountL.quaternion.copy(_ikHandRQuat).invert().multiply(_ikDesiredWeaponQuat);
      mountL.updateMatrixWorld(true);
    }
  };

  const cutRecoveryDurationSec = CUT_OFFSET_RECOVERY_TICKS / SIM_TICK_RATE;
  const cutOffset = new THREE.Vector3();
  let cutRemainingSec = 0;
  const overlayState = createAppliedOverlayState();

  const getClipTickLength = (name: CharacterAnimName): number => {
    const clip = actions[name]?.getClip();
    if (!clip || clip.duration <= 0) return ANIM_TICK_LENGTHS[name];
    return Math.max(1, Math.round(clip.duration * SIM_TICK_RATE));
  };

  const getActiveGripOffsets = (): { rightY: number; leftY: number } => {
    if (currentAnim === 'phongLoi') {
      let slide = evaluatePhongLoiAtTick(currentTick, skillTargetDistance, idleBaseline).gripSlide;
      if (getResolvedPhongLoiSources() && currentTick >= 65 && currentTick <= 85) {
        const wHold =
          currentTick < 66
            ? smoothstep01(currentTick - 65)
            : currentTick > 82
              ? 1 - smoothstep01((currentTick - 82) / 3)
              : 1;
        slide -= 0.16 * wHold;
      }
      return {
        rightY: GRIP_RIGHT_LOCAL_Y - slide,
        leftY: GRIP_LEFT_LOCAL_Y - slide,
      };
    }
    return { rightY: GRIP_RIGHT_LOCAL_Y, leftY: GRIP_LEFT_LOCAL_Y };
  };

  const getSpringAmpScale = (): number => (currentAnim === 'phongLoi' ? 2.15 : 1.0);

  const applyPostureAndCutOffset = (): void => {
    if (hasOverride.has(currentAnim) && !ownClips.has(currentAnim)) {
      applyHeroicPostureLayer(
        model,
        currentAnim,
        _ikShoulderLBaseQ,
        _ikShoulderRBaseQ,
        overlayState,
        currentAnim === 'run'
          ? {
              tick: currentTick,
              tickLen: getClipTickLength('run'),
              restCharWorldQuats,
            }
          : undefined
      );
    } else {
      _ikShoulderLBaseQ.copy(model.rig.restPose.shoulder_L.quaternion);
      _ikShoulderRBaseQ.copy(model.rig.restPose.shoulder_R.quaternion);
    }
    if (cutRemainingSec > 0) {
      const frac = cutRemainingSec / cutRecoveryDurationSec;
      overlayState.cutOffsetVec.copy(cutOffset).multiplyScalar(frac);
      model.rig.boneMap.hips.position.add(overlayState.cutOffsetVec);
    }
  };

  // Matrices are fresh right after the model refresh below, so world reads skip the per-call ancestor walk.
  const applyTwoHandGripIKInner = (): void => {
    const rig = model.rig;
    const { rightY, leftY } = getActiveGripOffsets();
    const solveLeft = (model.gripMode ?? 'twoHand') === 'twoHand';

    if (hasOverride.has(currentAnim) && armsKept.has(currentAnim)) {
      const normalEdgeHints = edgeHints.get(currentAnim) ?? [];
      // Normal Mixamo attack: weapon follows mocap right hand, shaft aims from hand_L -> hand_R mocap,
      // sharp blade edge leads slash velocity, and left arm IK locks cleanly onto GRIP_LEFT
      _ikChestPos.setFromMatrixPosition(rig.boneMap.chest.matrixWorld);
      _ikDesiredGripR.copy(rig.handAnchors.R.gripCenterLocal).applyMatrix4(rig.boneMap.hand_R.matrixWorld);
      _ikMocapGripL.copy(rig.handAnchors.L.gripCenterLocal).applyMatrix4(rig.boneMap.hand_L.matrixWorld);
      _ikShaftDir.subVectors(_ikDesiredGripR, _ikMocapGripL);
      if (_ikShaftDir.lengthSq() < 1e-6) {
        _ikShaftDir.set(0, 0, 1);
      }
      _ikShaftDir.normalize();

      model.group.matrixWorld.decompose(_ikScrP, _ikModelQuat, _ikScrS);
      const wd = weaponDirs.get(currentAnim);
      const ownRightSword = (model.gripMode === 'oneHand' || model.gripMode === 'dualHand') && ownClips.has(currentAnim);
      if (ownRightSword) {
        // Held sword(s) in character's own mocap: attacks keep the mocap forearm line; idle (and Kiếm Khách run) blend
        // into explicit carry directions in character space instead of hanging straight down.
        _ikTipWorld.setFromMatrixPosition(rig.boneMap.forearm_R.matrixWorld);
        _ikShaftDir.subVectors(_ikDesiredGripR, _ikTipWorld).normalize();
        _ikOutwardFallback.set(0, 0, 1).applyQuaternion(_ikModelQuat);
        _ikShaftDir.addScaledVector(_ikOutwardFallback, 0.08).normalize();
        const w = resolveCarryWeight();
        if (w > 0 && (model.gripMode === 'oneHand' || currentAnim === 'idle')) {
          const carryRef =
            model.gripMode === 'dualHand'
              ? NINJA_CARRY_IDLE_R
              : currentAnim === 'run'
                ? SWORD_CARRY_RUN
                : SWORD_CARRY_IDLE;
          _ikCarryDir.copy(carryRef).applyQuaternion(_ikModelQuat);
          const wc = model.gripMode === 'oneHand' && currentAnim === 'run' ? w * SWORD_CARRY_RUN_WEIGHT : w;
          _ikShaftDir.multiplyScalar(1 - wc).addScaledVector(_ikCarryDir, wc).normalize();
        }
        _ikEdgeDir.set(0, 1, 0);
      } else if (wd) {
        // Source weapon bone direction (spins / reverse grips / planted upright with stacked hands).
        const wdMax = wd.y.length - 1;
        const clipLen = Math.max(1, getClipTickLength(currentAnim));
        const f = Math.max(0, Math.min(wdMax, clipLen === wdMax ? currentTick : currentTick * (wdMax / clipLen)));
        const i0 = Math.floor(f);
        const i1 = Math.min(wdMax, i0 + 1);
        const k = f - i0;
        const lerpAt = (a: readonly number[]): number => a[i0]! + (a[i1]! - a[i0]!) * k;
        _ikShaftDir.set(lerpAt(wd.x), lerpAt(wd.y), lerpAt(wd.z)).applyQuaternion(_ikModelQuat).normalize();
        _ikEdgeDir.set(lerpAt(wd.ex), lerpAt(wd.ey), lerpAt(wd.ez)).applyQuaternion(_ikModelQuat).normalize();
      } else if (normalEdgeHints.length > 0) {
        const maxIdx = normalEdgeHints.length - 1;
        const clipLen = Math.max(1, getClipTickLength(currentAnim));
        const mappedTick = clipLen === maxIdx ? currentTick : currentTick * (maxIdx / clipLen);
        const clampedF = Math.max(0, Math.min(maxIdx, mappedTick));
        const i0 = Math.floor(clampedF);
        const i1 = Math.min(maxIdx, i0 + 1);
        _ikEdgeDir
          .copy(normalEdgeHints[i0]!)
          .lerp(normalEdgeHints[i1]!, clampedF - i0)
          .applyQuaternion(_ikModelQuat)
          .normalize();
      } else {
        _ikTipWorld.copy(_ikDesiredGripR).addScaledVector(_ikShaftDir, 1.41);
        _ikToChest.subVectors(_ikChestPos, _ikTipWorld).normalize();
        _ikOutwardFallback.copy(_ikToChest).negate();
        _ikEdgeDir.copy(_ikOutwardFallback);
      }

      if (model.gripMode === 'oneHand' || model.gripMode === 'dualHand') {
        keepBladeAboveFloor(_ikDesiredGripR.y, _ikShaftDir);
      } else if (model.gripMode === 'twoHand' && !wd) {
        // (Source weapon tracks may drive the spear into the ground on purpose, so they skip this.)
        // Clamp spear tip (+1.98m) & pommel (-0.64m) above -0.02m during mocap normal attacks too.
        const reachTip = WEAPON_TIP_LOCAL_Y - rightY;
        const reachPom = -0.64 - rightY;
        const tipFloorMinY = 0.06;
        const lowTip = _ikDesiredGripR.y + _ikShaftDir.y * reachTip;
        const lowPom = _ikDesiredGripR.y + _ikShaftDir.y * reachPom;
        const lowMin = Math.min(lowTip, lowPom);
        if (lowMin < tipFloorMinY) {
          const targetY =
            lowTip < lowPom
              ? (tipFloorMinY - _ikDesiredGripR.y) / Math.max(0.5, reachTip)
              : (tipFloorMinY - _ikDesiredGripR.y) / Math.min(-0.5, reachPom);
          const clampY = Math.max(-0.98, Math.min(0.98, targetY));
          const hl = Math.hypot(_ikShaftDir.x, _ikShaftDir.z);
          const h = Math.sqrt(Math.max(0, 1 - clampY * clampY));
          if (hl < 1e-5) _ikShaftDir.set(0, clampY, h);
          else _ikShaftDir.set((_ikShaftDir.x / hl) * h, clampY, (_ikShaftDir.z / hl) * h);
        }
      }
      computeWeaponWorldQuatFromShaftAndEdge(_ikShaftDir, _ikEdgeDir, _ikDesiredWeaponQuat);
      _ikPoleLeftHeroic.copy(_ikPoleLeftBase).add(new THREE.Vector3(HEROIC_POSTURE.elbowFlare, 0, 0));
      attachWeaponToMocapRightHandAndSolveLeftIK(
        rig,
        model.group,
        _ikDesiredWeaponQuat,
        rightY,
        leftY,
        _ikPoleLeftHeroic,
        _ikShoulderLBaseQ,
        solveLeft,
        true
      );
      return;
    }

    if (currentAnim === 'phongLoi' && !hasOverride.has('phongLoi')) {
      const ev = evaluatePhongLoiAtTick(currentTick, skillTargetDistance, idleBaseline);
      const spec = ev.spec;
      _ikChestPos.setFromMatrixPosition(rig.boneMap.chest.matrixWorld);
      rig.boneMap.chest.matrixWorld.decompose(_ikScrP, _ikChestQuat, _ikScrS);
      model.group.matrixWorld.decompose(_ikScrP, _ikModelQuat, _ikScrS);

      _ikShaftDir.copy(spec.shaftDir).normalize();
      _ikEdgeDir.copy(spec.edgeHint).normalize();

      if (spec.inCharacterSpace) {
        _ikDesiredGripR.copy(spec.gripRightChest).applyQuaternion(_ikModelQuat).add(_ikChestPos);
        _ikShaftDir.applyQuaternion(_ikModelQuat).normalize();
        _ikEdgeDir.applyQuaternion(_ikModelQuat).normalize();
      } else if (spec.inHipsYawSpace) {
        rig.boneMap.hips.matrixWorld.decompose(_ikScrP, _ikHipsQuat, _ikScrS);
        _ikHipsEuler.setFromQuaternion(_ikHipsQuat, 'YXZ');
        _ikYawQuat.setFromAxisAngle(_ikYawAxis, _ikHipsEuler.y);
        _ikDesiredGripR.copy(spec.gripRightChest).applyQuaternion(_ikYawQuat).add(_ikChestPos);
        const resolvedSources = getResolvedPhongLoiSources();
        if (resolvedSources) {
          const mocapEval = evaluateMocapPhongLoiPoseAtTick(
            currentTick,
            skillTargetDistance,
            idleBaseline,
            resolvedSources
          );
          if (mocapEval.handRWeight > 0) {
            _ikHipsPosTmp.setFromMatrixPosition(rig.boneMap.hips.matrixWorld);
            _ikMocapGripRWorld
              .copy(mocapEval.handRRelHipsYaw)
              .applyQuaternion(_ikYawQuat)
              .add(_ikHipsPosTmp);
            _ikDesiredGripR.lerp(_ikMocapGripRWorld, mocapEval.handRWeight * 0.45);
          }
          if (currentTick >= 65 && currentTick <= 85) {
            const wHold =
              currentTick < 66
                ? smoothstep01(currentTick - 65)
                : currentTick > 82
                  ? 1 - smoothstep01((currentTick - 82) / 3)
                  : 1;
            _ikDesiredGripR.y -= 0.08 * wHold;
          }
        }
        // Keep right hand within comfortable two-hand IK reach of chest so left hand locks onto GRIP_LEFT
        const maxReachR = 0.46;
        const toGripRDist = _ikDesiredGripR.distanceTo(_ikChestPos);
        if (toGripRDist > maxReachR) {
          _ikDesiredGripR.sub(_ikChestPos).multiplyScalar(maxReachR / toGripRDist).add(_ikChestPos);
        }
        _ikShaftDir.applyQuaternion(_ikYawQuat).normalize();
        _ikEdgeDir.applyQuaternion(_ikYawQuat).normalize();
      } else {
        _ikDesiredGripR.copy(spec.gripRightChest).applyQuaternion(_ikChestQuat).add(_ikChestPos);
        _ikShaftDir.applyQuaternion(_ikChestQuat).normalize();
        _ikEdgeDir.applyQuaternion(_ikChestQuat).normalize();
      }
      // Enforce blade ground clearance >= +0.16m pre-left-IK so 1.35x spearhead flame wings (~0.16m radial) & pommel stay well above -5cm tolerance
      // Prefer gently raising shaft pitch slightly before lifting grip height too high out of left-arm reach
      const SPEAR_TIP_FLOOR_MIN_Y = 0.16;
      const reachFromGripRToTip = WEAPON_TIP_LOCAL_Y - rightY;
      const reachFromGripRToBase = WEAPON_BLADE_BASE_LOCAL_Y - rightY;
      const reachFromGripRToPommel = -0.64 - rightY;
      let minBladeWorldY = Math.min(
        _ikDesiredGripR.y + _ikShaftDir.y * reachFromGripRToTip,
        _ikDesiredGripR.y + _ikShaftDir.y * reachFromGripRToBase,
        _ikDesiredGripR.y + _ikShaftDir.y * reachFromGripRToPommel
      );
      if (minBladeWorldY < SPEAR_TIP_FLOOR_MIN_Y && _ikShaftDir.y < -0.5) {
        // Slightly tilt steep downward slam angle within reach so 1.35x spearhead wings stay cleanly above floor
        const maxDownY = Math.min(-0.68, (SPEAR_TIP_FLOOR_MIN_Y - _ikDesiredGripR.y) / Math.max(0.5, reachFromGripRToTip));
        if (_ikShaftDir.y < maxDownY) {
          const horiz = Math.hypot(_ikShaftDir.x, _ikShaftDir.z) || 1;
          const newHoriz = Math.sqrt(Math.max(0, 1 - maxDownY * maxDownY));
          _ikShaftDir.x = (_ikShaftDir.x / horiz) * newHoriz;
          _ikShaftDir.z = (_ikShaftDir.z / horiz) * newHoriz;
          _ikShaftDir.y = maxDownY;
        }
        minBladeWorldY = Math.min(
          _ikDesiredGripR.y + _ikShaftDir.y * reachFromGripRToTip,
          _ikDesiredGripR.y + _ikShaftDir.y * reachFromGripRToBase
        );
      }
      if (minBladeWorldY < SPEAR_TIP_FLOOR_MIN_Y) {
        _ikDesiredGripR.y += Math.min(0.28, SPEAR_TIP_FLOOR_MIN_Y - minBladeWorldY);
      }
      computeWeaponWorldQuatFromShaftAndEdge(_ikShaftDir, _ikEdgeDir, _ikDesiredWeaponQuat);
    } else if (hasOverride.has(currentAnim)) {
      // Weapon hold layer on top of Mixamo body+legs clip (idle, run, victory)
      const spec = getWeaponHoldSpecForAnim(currentAnim);
      _ikChestPos.setFromMatrixPosition(rig.boneMap.chest.matrixWorld);
      rig.boneMap.chest.matrixWorld.decompose(_ikScrP, _ikChestQuat, _ikScrS);
      model.group.matrixWorld.decompose(_ikScrP, _ikModelQuat, _ikScrS);

      _ikShaftDir.copy(spec.shaftDir).normalize();
      _ikEdgeDir.copy(spec.edgeHint).normalize();

      if (spec.inCharacterSpace) {
        // Run: hold frame follows the upper-body twist (RUN_UPPER_BODY_YAW_DEG) instead of the root.
        _runHoldQ.copy(_ikModelQuat);
        if (currentAnim === 'run') _runHoldQ.multiply(_runTwistQ);
        _ikDesiredGripR.copy(spec.gripRightChest).applyQuaternion(_runHoldQ).add(_ikChestPos);
        _ikShaftDir.applyQuaternion(_runHoldQ).normalize();
        _ikEdgeDir.applyQuaternion(_runHoldQ).normalize();
      } else if (spec.inChestSpace) {
        _ikDesiredGripR.copy(spec.gripRightChest).applyQuaternion(_ikChestQuat).add(_ikChestPos);
        _ikShaftDir.applyQuaternion(_ikChestQuat).normalize();
        _ikEdgeDir.applyQuaternion(_ikChestQuat).normalize();
      } else if (spec.inHipsYawSpace) {
        _ikDesiredGripR.copy(spec.gripRightChest).applyQuaternion(_ikChestQuat).add(_ikChestPos);
        rig.boneMap.hips.matrixWorld.decompose(_ikScrP, _ikHipsQuat, _ikScrS);
        _ikHipsEuler.setFromQuaternion(_ikHipsQuat, 'YXZ');
        _ikYawQuat.setFromAxisAngle(_ikYawAxis, _ikHipsEuler.y);
        _ikShaftDir.applyQuaternion(_ikYawQuat).normalize();
        _ikEdgeDir.applyQuaternion(_ikYawQuat).normalize();
      } else {
        _ikDesiredGripR.copy(spec.gripRightChest).applyQuaternion(_ikChestQuat).add(_ikChestPos);
      }
      computeWeaponWorldQuatFromShaftAndEdge(_ikShaftDir, _ikEdgeDir, _ikDesiredWeaponQuat);
    } else {
      // Procedural clip: read animated weapon orientation and hand_R grip center before solving IK
      const handR = rig.boneMap.hand_R;
      const weapon = rig.boneMap.weapon;
      handR.matrixWorld.decompose(_ikScrP, _ikHandRQuat, _ikScrS);
      _ikDesiredWeaponQuat.copy(_ikHandRQuat).multiply(weapon.quaternion);
      _ikDesiredGripR.copy(rig.handAnchors.R.gripCenterLocal).applyMatrix4(handR.matrixWorld);
      if (model.gripMode === 'oneHand' || model.gripMode === 'dualHand') {
        _ikShaftDir.set(0, 1, 0).applyQuaternion(_ikDesiredWeaponQuat).normalize();
        const prevY = _ikShaftDir.y;
        keepBladeAboveFloor(_ikDesiredGripR.y, _ikShaftDir);
        if (Math.abs(_ikShaftDir.y - prevY) > 1e-4) {
          _ikTipWorld.set(0, 1, 0).applyQuaternion(_ikDesiredWeaponQuat).normalize();
          _ikHipsQuat.setFromUnitVectors(_ikTipWorld, _ikShaftDir);
          _ikDesiredWeaponQuat.premultiply(_ikHipsQuat);
        }
      }
    }

    _ikLocalGripVec.set(0, rightY, 0).applyQuaternion(_ikDesiredWeaponQuat);
    _ikDesiredWeaponPos.subVectors(_ikDesiredGripR, _ikLocalGripVec);

    if (hasOverride.has(currentAnim)) {
      _ikPoleLeftHeroic.copy(_ikPoleLeftBase).add(new THREE.Vector3(HEROIC_POSTURE.elbowFlare, 0, 0));
      _ikPoleRightHeroic.copy(_ikPoleRightBase).add(new THREE.Vector3(-HEROIC_POSTURE.elbowFlare, 0, 0));
      solveTwoHandWeaponIK(
        rig,
        model.group,
        _ikDesiredWeaponPos,
        _ikDesiredWeaponQuat,
        rightY,
        leftY,
        _ikPoleLeftHeroic,
        _ikPoleRightHeroic,
        _ikShoulderLBaseQ,
        _ikShoulderRBaseQ,
        solveLeft,
        true
      );
    } else {
      solveTwoHandWeaponIK(
        rig,
        model.group,
        _ikDesiredWeaponPos,
        _ikDesiredWeaponQuat,
        rightY,
        leftY,
        undefined,
        undefined,
        undefined,
        undefined,
        solveLeft,
        true
      );
    }
  };

  let mountLCache: THREE.Object3D | undefined;
  const heldMountL = (): THREE.Object3D | undefined =>
    mountLCache?.parent ? mountLCache : (mountLCache = model.rig.boneMap.hand_L.getObjectByName('held-weapon-L-mount'));

  /**
   * Weapon-hold dispatcher: spear = two-hand IK; one-handed weapon = right-hand IK + relaxed guard left arm;
   * unarmed = both arms in a fist guard (mocap arms of the `normal` attack are left untouched).
   */
  const applyTwoHandGripIK = (): void => {
    const mode = model.gripMode ?? 'twoHand';
    const mountL = heldMountL();
    model.group.updateMatrixWorld(true);
    if (mode !== 'none' && mode !== 'oneHandL') applyTwoHandGripIKInner();
    if (mode === 'twoHand') return;
    if (hasOverride.has(currentAnim) && armsKept.has(currentAnim)) {
      if (mode === 'oneHandL' && mountL) {
        _ikDesiredGripL.copy(model.rig.handAnchors.L.gripCenterLocal).applyMatrix4(model.rig.boneMap.hand_L.matrixWorld);
        keepBowAboveFloor(model.rig.boneMap.hand_L, mountL, _ikDesiredGripL.y);
      } else if (mode === 'dualHand' && mountL) {
        const rig = model.rig;
        model.group.matrixWorld.decompose(_ikScrP, _ikModelQuat, _ikScrS);
        _ikDesiredGripL.copy(rig.handAnchors.L.gripCenterLocal).applyMatrix4(rig.boneMap.hand_L.matrixWorld);
        _ikTipWorld.setFromMatrixPosition(rig.boneMap.forearm_L.matrixWorld);
        _ikShaftDir.subVectors(_ikDesiredGripL, _ikTipWorld).normalize();
        _ikOutwardFallback.set(0, 0, 1).applyQuaternion(_ikModelQuat);
        _ikShaftDir.addScaledVector(_ikOutwardFallback, 0.08).normalize();
        const w = resolveCarryWeight();
        if (w > 0) {
          _ikCarryDir.copy(NINJA_CARRY_IDLE_L).applyQuaternion(_ikModelQuat);
          _ikShaftDir.multiplyScalar(1 - w).addScaledVector(_ikCarryDir, w).normalize();
        }
        keepBladeAboveFloor(_ikDesiredGripL.y, _ikShaftDir);
        _ikEdgeDir.set(0, 1, 0);
        computeWeaponWorldQuatFromShaftAndEdge(_ikShaftDir, _ikEdgeDir, _ikDesiredWeaponQuat);
        attachLeftWeaponToMocapLeftHand(rig, model.group, _ikDesiredWeaponQuat, true);
      }
      return;
    }
    if (currentAnim === 'thienMaQuangHuyet') {
      // Keep the authored aerial balance left-arm pose from the keyframed clip.
      return;
    }
    solveGuardArm(
      model.rig,
      model.group,
      'L',
      mode === 'none' || mode === 'oneHandL' || mode === 'dualHand' ? GUARD_FIST_L : GUARD_OFFHAND_L
    );
    if (mode === 'none' || mode === 'oneHandL') solveGuardArm(model.rig, model.group, 'R', GUARD_FIST_R);
    if (mountL) {
      if (mode === 'oneHandL') {
        _ikDesiredGripL.copy(model.rig.handAnchors.L.gripCenterLocal).applyMatrix4(model.rig.boneMap.hand_L.matrixWorld);
        keepBowAboveFloor(model.rig.boneMap.hand_L, mountL, _ikDesiredGripL.y);
      } else if (mode === 'dualHand') {
        model.rig.boneMap.chest.getWorldQuaternion(_guardQuat);
        _guardAxis.set(0, 1, 0).applyQuaternion(_guardQuat);
        _ikEdgeDir.set(0.35, 0, 0.94).applyQuaternion(_guardQuat);
        computeWeaponWorldQuatFromShaftAndEdge(_guardAxis, _ikEdgeDir, _ikDesiredWeaponQuat);
        model.rig.boneMap.hand_L.updateMatrixWorld(true);
        model.rig.boneMap.hand_L.getWorldQuaternion(_ikHandRQuat);
        mountL.quaternion.copy(_ikHandRQuat).invert().multiply(_ikDesiredWeaponQuat);
      }
    }
    model.group.updateMatrixWorld(true);
  };

  // Start immediately in idle
  actions.idle.reset().play();
  mixer.update(0);
  applyPostureAndCutOffset();
  applyTwoHandGripIK();

  const clampTick = (anim: CharacterAnimName, tick: number): number => {
    const len = getClipTickLength(anim);
    if (LOOP_ANIMS.has(anim)) {
      const m = tick % len;
      return m < 0 ? m + len : m;
    }
    return Math.max(0, Math.min(len, tick));
  };

  // Off-screen characters keep their clip and time but no pose: arms, weapon and cloth are fitted again when they come into view.
  let posed = true;
  let skillClipStale = false;

  /** Fits posture, arms and weapon to the sampled clip, then lets hair, cloth and tassels follow for `dt` seconds. */
  const finishPose = (dt: number): void => {
    if (!posed) return;
    applyPostureAndCutOffset();
    applyTwoHandGripIK();
    springs.step(dt, getSpringAmpScale());
    model.group.updateMatrixWorld(true);
  };

  const solvedBones = (Object.keys(model.rig.boneMap) as BoneName[])
    .filter((n) => !springs.drives(n))
    .map((n) => model.rig.boneMap[n] as THREE.Object3D);
  const solvedPose = new Float64Array((solvedBones.length + 1) * 7);
  /** Remembers the solved pose; true when it is the one of the previous call. */
  const poseSettled = (): boolean => {
    let same = true;
    let k = 0;
    const put = (v: number): void => {
      if (!(Math.abs(solvedPose[k]! - v) <= 1e-9)) same = false;
      solvedPose[k++] = v;
    };
    const mountL = heldMountL();
    for (let i = 0; i <= solvedBones.length; i += 1) {
      const b = i < solvedBones.length ? solvedBones[i]! : mountL;
      if (!b) continue;
      const { position: p, quaternion: q } = b;
      put(p.x);
      put(p.y);
      put(p.z);
      put(q.x);
      put(q.y);
      put(q.z);
      put(q.w);
    }
    return same;
  };

  const applyExactTick = (
    anim: CharacterAnimName,
    tick: number,
    forceSpringReset = false
  ): void => {
    cutRemainingSec = 0;
    cutOffset.set(0, 0, 0);

    const clamped = clampTick(anim, tick);
    const tickDelta = clamped - currentTick;
    const isSmallForwardStep =
      !forceSpringReset &&
      lastExactAnim === anim &&
      tickDelta >= 0 &&
      tickDelta <= SMALL_FORWARD_STEP_TICKS;

    currentTick = clamped;
    if (isCarryAnim(anim)) carryW = 1;
    else if (anim === 'run') carryW = 0;
    lastExactAnim = anim;
    lastExactTick = clamped;

    for (const k of Object.keys(actions) as CharacterAnimName[]) {
      const a = actions[k];
      if (k === anim) {
        a.enabled = true;
        a.setEffectiveWeight(1);
        a.setEffectiveTimeScale(1);
        a.paused = false;
        a.time = clamped / SIM_TICK_RATE;
        a.play();
      } else {
        a.stop();
      }
    }

    if (isSmallForwardStep || !posed) {
      clearAppliedOverlayState(model, overlayState);
      mixer.update(0);
      finishPose(tickDelta / SIM_TICK_RATE);
      return;
    }

    springs.reset();
    const leadTicks = springWarmupTicks;
    const clipLen = getClipTickLength(anim);
    const isLoop = LOOP_ANIMS.has(anim);
    const startT = isLoop ? clamped - leadTicks : Math.max(0, clamped - leadTicks);
    const activeAction = actions[anim];
    solvedPose.fill(NaN);
    let prevSample = NaN;
    let settled = false;
    for (let step = 0; step <= leadTicks; step++) {
      const rawSample =
        step === leadTicks ? clamped : startT + (step / leadTicks) * (clamped - startT);
      const sampleTick =
        step === leadTicks
          ? clamped
          : isLoop
            ? ((rawSample % clipLen) + clipLen) % clipLen
            : rawSample;
      if (settled && sampleTick === prevSample) {
        // Same moment of the clip and the arms have stopped moving: only hair and cloth still settle.
        springs.refreshMatrices();
      } else {
        clearAppliedOverlayState(model, overlayState);
        activeAction.time = sampleTick / SIM_TICK_RATE;
        mixer.update(0);
        applyPostureAndCutOffset();
        applyTwoHandGripIK();
        settled = poseSettled() && sampleTick === prevSample;
        prevSample = sampleTick;
      }
      springs.step(1 / 60, getSpringAmpScale());
    }
    model.group.updateMatrixWorld(true);
  };

  return {
    get currentAnim(): CharacterAnimName {
      return currentAnim;
    },
    get currentTick(): number {
      return currentTick;
    },
    get isPaused(): boolean {
      return isPaused;
    },
    getTickLength(name?: CharacterAnimName): number {
      return getClipTickLength(name ?? currentAnim);
    },
    getVisualOffset(): { readonly x: number; readonly y: number; readonly z: number } {
      if (currentAnim === 'kiemPhap') {
        visualOffset.x = 0;
        visualOffset.y = 0;
        visualOffset.z = kiemPhapDashOffset(currentTick, rawSkillTargetDistance);
        return visualOffset;
      }
      if (currentAnim === 'thienMaQuangHuyet') {
        const tm = thienMaVisualOffset(currentTick, rawSkillTargetDistance);
        visualOffset.x = 0;
        visualOffset.y = tm.y;
        visualOffset.z = tm.z;
        return visualOffset;
      }
      const ro = rootOffsets.get(currentAnim);
      if (!ro || ro.z.length === 0) {
        visualOffset.x = 0;
        visualOffset.y = 0;
        visualOffset.z = 0;
        return visualOffset;
      }
      const roMax = ro.z.length - 1;
      const clipLen = Math.max(1, getClipTickLength(currentAnim));
      const f = Math.max(0, Math.min(roMax, clipLen === roMax ? currentTick : currentTick * (roMax / clipLen)));
      const i0 = Math.floor(f);
      const i1 = Math.min(ro.z.length - 1, i0 + 1);
      const k = f - i0;
      visualOffset.y = 0;
      visualOffset.z = ro.z[i0]! + (ro.z[i1]! - ro.z[i0]!) * k;
      visualOffset.x = (ro.x[i0] ?? 0) + ((ro.x[i1] ?? 0) - (ro.x[i0] ?? 0)) * k;
      return visualOffset;
    },
    setSkillTarget(distance?: number): void {
      rawSkillTargetDistance =
        typeof distance === 'number' && Number.isFinite(distance) ? distance : DEFAULT_SKILL_TARGET_DISTANCE;
      const clampedDist = clampSkillTargetDistance(distance);
      if (Math.abs(clampedDist - skillTargetDistance) > 1e-4) {
        skillTargetDistance = clampedDist;
        if (!hasOverride.has('phongLoi')) {
          if (!posed) {
            skillClipStale = true;
            return;
          }
          registerClipAction(
            'phongLoi',
            buildPhongLoiClip(model, skillTargetDistance, idleBaseline),
            false
          );
          if (currentAnim === 'phongLoi') {
            applyExactTick('phongLoi', currentTick, true);
          }
        }
      }
    },
    play(name: CharacterAnimName, startTick?: number): void {
      const prevAnim = currentAnim;
      const nextAction = actions[name];
      currentAnim = name;

      if (startTick !== undefined) {
        applyExactTick(name, startTick, true);
        return;
      }

      lastExactAnim = null;
      lastExactTick = -1;
      currentTick = 0;
      nextAction.reset();
      nextAction.enabled = true;
      nextAction.setEffectiveTimeScale(1);
      nextAction.setEffectiveWeight(1);
      nextAction.paused = false;
      nextAction.play();

      if (prevAnim !== name) {
        const prevAction = actions[prevAnim];
        nextAction.crossFadeFrom(prevAction, 0.1, false);
      }
      clearAppliedOverlayState(model, overlayState);
      mixer.update(0);
      finishPose(0);
    },
    setPosed(on: boolean): boolean {
      if (on === posed) return false;
      posed = on;
      if (!on) return false;
      springs.reset();
      if (skillClipStale) {
        skillClipStale = false;
        clearAppliedOverlayState(model, overlayState);
        registerClipAction('phongLoi', buildPhongLoiClip(model, skillTargetDistance, idleBaseline), false);
        if (currentAnim === 'phongLoi') applyExactTick('phongLoi', currentTick, true);
      }
      return true;
    },
    setTick(tick: number): void {
      const jump = lastExactAnim !== currentAnim || Math.abs(tick - lastExactTick) > SMALL_FORWARD_STEP_TICKS || tick < lastExactTick;
      applyExactTick(currentAnim, tick, jump);
    },
    setPaused(paused: boolean): void {
      isPaused = paused;
    },
    cut(nextAnim: 'idle' | 'run' = 'idle'): void {
      // Snapshot visual hips position before switching so vertical + horizontal root offsets decay over 4 ticks
      _ikCutPrevHips.copy(model.rig.boneMap.hips.position);
      clearAppliedOverlayState(model, overlayState);

      currentAnim = nextAnim;
      currentTick = 0;
      isPaused = false;
      lastExactAnim = null;
      lastExactTick = -1;
      for (const k of Object.keys(actions) as CharacterAnimName[]) {
        if (k === nextAnim) {
          const a = actions[k];
          a.reset();
          a.enabled = true;
          a.setEffectiveWeight(1);
          a.setEffectiveTimeScale(1);
          a.paused = false;
          a.play();
        } else {
          actions[k].stop();
        }
      }
      cutRemainingSec = 0;
      cutOffset.set(0, 0, 0);
      mixer.update(0);
      applyPostureAndCutOffset();
      cutOffset.subVectors(_ikCutPrevHips, model.rig.boneMap.hips.position);
      if (cutOffset.lengthSq() > 1e-8) {
        cutRemainingSec = cutRecoveryDurationSec;
        overlayState.cutOffsetVec.copy(cutOffset);
        model.rig.boneMap.hips.position.add(overlayState.cutOffsetVec);
      } else {
        cutOffset.set(0, 0, 0);
      }

      if (!posed) return;
      applyTwoHandGripIK();
      springs.step(1 / 60, getSpringAmpScale());
      model.group.updateMatrixWorld(true);
    },
    update(deltaSeconds: number): void {
      const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
      if (!isPaused) {
        clearAppliedOverlayState(model, overlayState);
        mixer.update(dt);
        if (cutRemainingSec > 0) {
          cutRemainingSec = Math.max(0, cutRemainingSec - dt);
        }
        const rawTick = actions[currentAnim].time * SIM_TICK_RATE;
        currentTick = clampTick(currentAnim, rawTick);
        if (isCarryAnim(currentAnim)) carryW = Math.min(1, carryW + (dt * SIM_TICK_RATE) / CARRY_BLEND_TICKS);
        finishPose(dt);
      } else {
        clearAppliedOverlayState(model, overlayState);
        mixer.update(0);
        finishPose(0);
      }
    },
    setOverrideClip(name: CharacterAnimName, clip: THREE.AnimationClip | null): void {
      if (name === 'run') runBase = null;
      clearAppliedOverlayState(model, overlayState);
      if (clip) {
        const prepared = clipKeepsArms(name, clip) ? clip : stripArmTracksForWeaponLayer(clip);
        registerClipAction(name, prepared, true);
      } else {
        registerClipAction(name, defaultClips[name], false);
      }
      if (name === 'idle') {
        refreshIdleBaselineAndPhongLoi();
      }
      if (currentAnim === name || (name === 'idle' && currentAnim === 'phongLoi')) {
        applyExactTick(currentAnim, currentTick, true);
      }
    },
    setKinhCongRun(on: boolean): void {
      const kc = model.kinhCongRunClip;
      if (!kc || on === (runBase !== null)) return;
      clearAppliedOverlayState(model, overlayState);
      if (on) {
        runBase = { clip: actions.run.getClip(), override: hasOverride.has('run') };
        registerClipAction('run', clipKeepsArms('run', kc) ? kc : stripArmTracksForWeaponLayer(kc), true);
      } else {
        const base = runBase!;
        runBase = null;
        registerClipAction('run', base.clip, base.override);
      }
      if (currentAnim === 'run') applyExactTick('run', currentTick, true);
    },
    measureGrip(): HandGripMetrics {
      const { rightY, leftY } = getActiveGripOffsets();
      return measureHandGripMetrics(model.rig, model.group, rightY, leftY);
    },
    dispose(): void {
      mixer.stopAllAction();
      mixer.uncacheRoot(model.rig.rootBone);
    },
  };
}
