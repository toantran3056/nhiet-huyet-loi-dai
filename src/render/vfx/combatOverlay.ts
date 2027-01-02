import * as THREE from 'three';
import { t, tProc } from '../../i18n';
import { maxShieldOf } from '../../sim/characters';
import { modeTicks, ticksPerShownSecond } from '../../sim/config';
import { DOC_TAN_CHARGE_TICKS, DOC_TAN_MAX } from '../../sim/skills';
import { isActorVisibleToTeam } from '../../sim/tamLo/vision';
import { isTamLoWardTargetId } from '../../sim/tamLo/wards';
import { isTamLoActorShownToTeam, shouldShowTamLoGroundFx, shouldShowTamLoImpact } from '../tamLoFogGate';
import { tamLoGroundHeight } from '../arena/tamLoHeight';
import type { SimEvent, World } from '../../sim/types';
import styles from '../../ui/styles/ui.module.css';
import { TEAM_BAR_GRADIENT, pickTeamBarColor } from '../teamColors';

export const COMBAT_POPUP_POOL_SIZE = 40;
export const NAMETAG_POOL_SIZE = 10;
export const NAMETAG_BASE_HP_BAR_PX = 68;
export const NAMETAG_HP_KNEE = 1800; // 1:1 slope up to 1800 HP, 0.5x slope above 1800 HP
export const NAMETAG_HP_REF_MAX = 4000; // 4000 HP maps to 108px
export const NAMETAG_HP_REF_PX = 108;

/**
 * 83/89: Overhead hero HP bar width with piecewise linear scaling:
 * - 1:1 linear rate up to 1800 HP;
 * - 50% rate per HP above 1800 HP;
 * - calibrated so 4000 HP = 108px (giving ~43px at 1150 HP, ~63px at 1700 HP, ~67px at 1800 HP).
 */
export function computeHeroHpBarWidthPx(maxHp: number): number {
  const safeMaxHp = Math.max(1, maxHp);
  const effHp = Math.min(safeMaxHp, NAMETAG_HP_KNEE) + 0.5 * Math.max(0, safeMaxHp - NAMETAG_HP_KNEE);
  const refEffHp = NAMETAG_HP_KNEE + 0.5 * (NAMETAG_HP_REF_MAX - NAMETAG_HP_KNEE); // 2900
  const raw = (effHp / refEffHp) * NAMETAG_HP_REF_PX;
  return Math.round(Math.max(32, Math.min(180, raw)));
}
export const DEFAULT_FIGHTER_HEAD_TOP_Y = 1.80;
export const NAMETAG_HEAD_OFFSET_M = 0.35;
export const NAMETAG_WORLD_Y = DEFAULT_FIGHTER_HEAD_TOP_Y + NAMETAG_HEAD_OFFSET_M;
export const DAMAGE_START_WORLD_Y = 2.65;
export const NAMETAG_MIN_FONT_PX = 6;
export const NAMETAG_MAX_FONT_PX = 9;
export const NAMETAG_FAR_HIDE_DIST_M = 26;
export const NAMETAG_NEARBY_ALLY_DIST_M = 12;

export const POPUP_PRIORITY_NORMAL = 1;
export const POPUP_PRIORITY_PROC = 2;
export const POPUP_PRIORITY_RELEASE = 3;

export const BASE_DAMAGE_FONT_PX = 24;
export const MAX_RELEASE_FONT_SCALE = 2.2;
export const TLC_DAMAGE_FONT_SCALE = 0.5;
export const TLC_EFFECT_FONT_SCALE = 0.6;

export const DAMAGE_POPUP_DURATION = 0.9;
export const RELEASE_HIT_POPUP_DURATION = 1.15;
export const KEP_POPUP_DURATION = 0.75;
export const PROC_POPUP_DURATION = 1.1;
/** Floating proc-text colours by proc id (generic: add new characters' procs here). */
export const PROC_COLORS: Readonly<Record<string, string>> = {
  // 24b Tam Lộ jungle buffs (same tints as the status icons).
  buffBlue: '#60a5fa',
  buffRed: '#f87171',
  buffIce: '#67e8f9',
  buffViking: '#fbbf24',
  buffEye: '#c4b5fd',
  nguTinh: '#38bdf8',
  nhatDiem: '#e879f9',
  baoKich: '#fde047',
  baoKiem: '#fb7185',
  xaTien: '#86efac',
  baoTien: '#fde047',
  hoaTien: '#fb923c',
  ninjaBaoKich: '#fde047',
  khoaChan: '#7dd3fc',
  noChuong: '#f472b6',
  noKich: '#f43f5e',
  daoBaoKich: '#fde047',
  daoPhaGiap: '#fb923c',
  daoChanVu: '#ef4444',
  daiChanVu: '#38bdf8',
  daiBaoKich: '#fde047',
  quyenChanVu: '#ef4444',
  bachPhongChanVu: '#4ade80',
  batTu: '#fbbf24',
  bachPhongSelfCut: '#f87171',
  amAnhSatKich: '#c084fc',
  hutMau: '#4ade80',
  // 16r: balance v2 abilities
  lietPhong: '#22d3ee',
  thietBich: '#94a3b8',
  chanVu: '#ef4444',
  phanChan: '#fb7185',
  kiemKhi: '#a5b4fc',
  tuKiem: '#fde68a',
  hoThe: '#94a3b8',
  taiSinh: '#fbbf24',
  khiNo: '#f43f5e',
  khienKhi: '#60a5fa',
  hoiKhien: '#38bdf8',
  hoiHuyet: '#4ade80',
  uatKhi: '#f97316',
  quanChien: '#facc15',
  cuongTien: '#86efac',
  loiTien: '#67e8f9',
  huyetTien: '#f87171',
  khacChe: '#c4b5fd',
  dieuThu: '#fde047',
  songDieu: '#f0abfc',
  aoAnh: '#e2e8f0',
  tinhNo: '#f43f5e',
  lienSat: '#e11d48',
  nhuThan: '#94a3b8',
  hoiKhi: '#4ade80',
  kimThan: '#fbbf24',
  thietCot: '#e2e8f0',
  // 16s
  camDuoc: '#fb7185',
  phaKhi: '#a78bfa',
  chienHon: '#f59e0b',
  khichNo: '#fb923c',
  phaThe: '#f472b6',
  tuLuc: '#fcd34d',
  anSat: '#e11d48',
  longNo: '#ef4444',
  chayMau: '#dc2626',
  giaiDoc: '#4ade80',
  recall: '#38bdf8',
};
export const KEP_LOST_POPUP_DURATION = 0.8;
export const ROUND_BANNER_DURATION = 2.0;

// 3-column staggered cascade (>=142px across columns, >=75px vertical on same column after 3 pushes)

export type CombatPopupKind =
  | 'damage'
  | 'proc'
  | 'evade'
  | 'heal'
  | 'kep'
  | 'release'
  | 'kepLost'
  | 'whiff';

export type FighterPosResolver = (actorId: number) => {
  readonly x: number;
  readonly z: number;
  readonly topY?: number;
};

export interface CombatPopupSlotState {
  active: boolean;
  age: number;
  duration: number;
  kind: CombatPopupKind;
  priority: number;
  targetId: number | null;
  text: string;
  critPrefix: string;
  badgeText: string;
  multiplier: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  riseMeters: number;
  offsetPxX: number;
  stackPushPxY: number;
  fontSizePx: number;
  color: string;
  strokeCss: string;
  textShadow: string;
  /** 16t: 0 = normal; 1 = effect name of the local player (×1.5); 2 = local player damage/HP number (×2, drawn on top). */
  ownEmphasis: number;
}

export interface NametagSlotState {
  active: boolean;
  fighterId: number;
  name: string;
  isAlly: boolean;
  teamId?: 0 | 1;
  isBoss?: boolean;
  alwaysShowHp?: boolean;
  isSelected: boolean;
  isHovered: boolean;
  hpRatio: number;
  /** 83: Fighter maxHp used to scale overhead HP bar width proportionally. */
  maxHp: number;
  /** 16r v2: Khiên Khí fill 0..1 (0 = no shield). */
  shieldRatio?: number;
  /** 91b: Quyền Sư F4 Cương Khí Hộ Thân virtual HP continuation fill 0..1 (relative to max(maxHp, hp + ck)). */
  virtualHpRatio?: number;
  /** Quyền sư combo stack (0 = none) and seconds until it expires. */
  combo: number;
  comboSeconds: number;
  suyNhuoc?: boolean;
  hoiXuan?: boolean;
  /** 16s v2 debuff bits shown like Suy Nhược: 1 Cấm Dược, 2 Phá Khí, 4 Phá Thể, 8 Chảy Máu (0 = none). */
  fxBits?: number;
  /** 16ak Tam Lộ hero level shown in a small box before the name (0/undefined = hidden). */
  level?: number;
  /** Task 34: Tam Lộ Đao khách Nhiệt đan orbs (0..6) drawn directly below HP bar; undefined = hidden. */
  nhietDan?: number;
  /** 90b: Local Thích Khách Độc tán pellets (0..5) drawn directly below HP bar; undefined = hidden. */
  docTan?: number;
  /** 90b: Charge progress toward next Độc tán pellet quantized to 0..20 (1/20 steps); undefined = hidden. */
  docTanCharge?: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  screenX: number;
  screenY: number;
  fontSizePx: number;
  depth: number;
  distToLocal: number;
  visibleOnScreen: boolean;
}

export interface NametagHitRect {
  readonly fighterId: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly depth: number;
}

export interface CombatBannerState {
  visible: boolean;
  age: number;
  duration: number;
  title: string;
  subtitle: string;
  accentColor: string;
}

export interface CotTranDmgAggEntry {
  sum: number;
  elapsedSec: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  actor: number;
  isTlc: boolean;
}

export interface CombatOverlayState {
  readonly localPlayerId: number;
  viewerPlayerId: number;
  readonly slots: readonly CombatPopupSlotState[];
  readonly nametags: readonly NametagSlotState[];
  readonly banner: CombatBannerState;
  readonly targetStackSeq: Record<number, number>;
  /** 16ap Tam Lộ: ids of enemy fighters/minions currently hidden in the fog; popups targeting them are not drawn (refreshed every frame). */
  readonly fogHiddenIds: Set<number>;
  /** 93c: per-target aggregated U Minh Cốt Trận damage flushed every ~0.5s real (or on death). */
  readonly cotTranAgg: Map<number, CotTranDmgAggEntry>;
  isTamLoMode: boolean;
  kepCombo: number;
  lastKepTick: number;
  lastKepText: string;
  lastReleaseText: string;
  lastProcText: string;
  visualRngState: number;
  scatterSeq: number;
}

export interface CombatOverlayHandle {
  onTickEvents(
    events: readonly SimEvent[],
    world: Pick<World, 'fighters'> & { readonly config?: Pick<World['config'], 'mode'>; readonly bosses?: World['bosses'] },
    getFighterPos: FighterPosResolver
  ): void;
  syncNametags(
    world: Pick<World, 'fighters'> & { readonly bosses?: World['bosses'] } & Partial<Pick<World, 'minions' | 'structures' | 'config'>>,
    getFighterPos: FighterPosResolver,
    playerId?: number,
    hoveredFighterId?: number | null
  ): void;
  getOpponentNametagRects(): readonly NametagHitRect[];
  update(camera: THREE.Camera, deltaSeconds: number, viewportWidth?: number, viewportHeight?: number): void;
  getActiveCount(): number;
  dispose(): void;
}

function createEmptySlot(): CombatPopupSlotState {
  return {
    active: false,
    age: 0,
    duration: DAMAGE_POPUP_DURATION,
    kind: 'damage',
    priority: POPUP_PRIORITY_NORMAL,
    targetId: null,
    text: '',
    critPrefix: '',
    badgeText: '',
    multiplier: 1,
    worldX: 0,
    worldY: 0,
    worldZ: 0,
    riseMeters: 0.65,
    offsetPxX: 0,
    stackPushPxY: 0,
    fontSizePx: BASE_DAMAGE_FONT_PX,
    color: '#ff6b2b',
    strokeCss: '3px #140804',
    textShadow: '',
    ownEmphasis: 0,
  };
}

function createEmptyNametagSlot(): NametagSlotState {
  return {
    active: false,
    fighterId: -1,
    name: '',
    isAlly: false,
    teamId: 0,
    isBoss: false,
    alwaysShowHp: false,
    isSelected: false,
    isHovered: false,
    hpRatio: 1,
    maxHp: NAMETAG_HP_KNEE,
    combo: 0,
    comboSeconds: 0,
    suyNhuoc: false,
    hoiXuan: false,
    worldX: 0,
    worldY: NAMETAG_WORLD_Y,
    worldZ: 0,
    screenX: 0,
    screenY: 0,
    fontSizePx: NAMETAG_MIN_FONT_PX,
    depth: 0,
    distToLocal: 0,
    visibleOnScreen: false,
  };
}

/**
 * Pure simulation-free combat overlay state manager.
 * Keeps fixed-capacity pools for popup numbers (40) and overhead nametags (10, 5v5-ready),
 * and uses a dedicated visual PRNG so match simulation RNG is never perturbed.
 */
export function createCombatOverlayState(
  poolSize: number = COMBAT_POPUP_POOL_SIZE,
  nametagPoolSize: number = NAMETAG_POOL_SIZE,
  localPlayerId: number = 0
): CombatOverlayState {
  const slots: CombatPopupSlotState[] = [];
  for (let i = 0; i < poolSize; i += 1) {
    slots.push(createEmptySlot());
  }
  const nametags: NametagSlotState[] = [];
  for (let i = 0; i < nametagPoolSize; i += 1) {
    nametags.push(createEmptyNametagSlot());
  }
  return {
    localPlayerId,
    viewerPlayerId: localPlayerId,
    slots,
    nametags,
    banner: {
      visible: false,
      age: 0,
      duration: ROUND_BANNER_DURATION,
      title: '',
      subtitle: '',
      accentColor: '#fde047',
    },
    targetStackSeq: {},
    fogHiddenIds: new Set<number>(),
    cotTranAgg: new Map<number, CotTranDmgAggEntry>(),
    isTamLoMode: false,
    kepCombo: 0,
    lastKepTick: -9999,
    lastKepText: '',
    lastReleaseText: '',
    lastProcText: '',
    visualRngState: 0x9e3779b9,
    scatterSeq: 0,
  };
}

/**
 * Overhead nametag font size in screen pixels. Constant regardless of camera distance/zoom (09t): equals the old
 * far-camera (default 22 m) size, so the default view looks unchanged. The argument is kept for API compatibility.
 */
export function computeNametagFontSizePx(_distanceMeters?: number): number {
  return NAMETAG_MIN_FONT_PX;
}

function isStackablePopup(kind: CombatPopupKind): boolean {
  return (
    kind === 'damage' ||
    kind === 'proc' ||
    kind === 'release' ||
    kind === 'evade' ||
    kind === 'heal'
  );
}

function allocateSlot(state: CombatOverlayState, incomingPriority: number): CombatPopupSlotState {
  let victimIdx = 0;
  let lowestPrio = Infinity;
  let oldestProgress = -1;

  for (let i = 0; i < state.slots.length; i += 1) {
    const s = state.slots[i]!;
    if (!s.active) {
      return s;
    }
    const progress = s.duration > 0 ? s.age / s.duration : 1;
    if (s.priority < lowestPrio || (s.priority === lowestPrio && progress > oldestProgress)) {
      lowestPrio = s.priority;
      oldestProgress = progress;
      victimIdx = i;
    }
  }

  // Only preserve higher-priority active slots ahead of lower-priority ones
  void incomingPriority;
  return state.slots[victimIdx]!;
}

function stackPopupOnTarget(
  state: CombatOverlayState,
  targetId: number,
  newSlot: CombatPopupSlotState,
  isTlc: boolean = false
): void {
  let hasActiveForTarget = false;
  for (const s of state.slots) {
    if (s.active && s !== newSlot && s.targetId === targetId && isStackablePopup(s.kind)) {
      hasActiveForTarget = true;
      break;
    }
  }
  if (!hasActiveForTarget) {
    state.targetStackSeq[targetId] = 0;
  }

  const seq = state.targetStackSeq[targetId] ?? 0;
  // Proc texts of one cast stack straight up above the caster (no sideways spread), one text height apart.
  newSlot.offsetPxX = 0; // 13b: every popup stays centered straight above the fighter
  state.targetStackSeq[targetId] = seq + 1;
  newSlot.stackPushPxY = 0;

  for (const existing of state.slots) {
    if (!existing.active || existing === newSlot || existing.targetId !== targetId) continue;
    if (!isStackablePopup(existing.kind)) continue;

    const maxFont = Math.max(existing.fontSizePx, newSlot.fontSizePx);
    const baseStep = isTlc
      ? Math.max(11, Math.round(maxFont * 0.72))
      : Math.max(20, Math.round(maxFont * 0.54));
    const critPad = existing.critPrefix || newSlot.critPrefix ? (isTlc ? 2 : 3) : 0;
    const stepPx =
      existing.kind === 'proc' && newSlot.kind === 'proc'
        ? Math.round(maxFont * 1.15)
        : baseStep + critPad;
    // Priority on same tick: release > proc > normal keeps higher priority at prominent base slot
    if (newSlot.priority < existing.priority && existing.age < 0.02) {
      newSlot.stackPushPxY = Math.max(newSlot.stackPushPxY, existing.stackPushPxY + stepPx);
    } else {
      existing.stackPushPxY += stepPx;
    }
  }
}

const DARK_OUTLINE_SHADOW =
  '-2px 0 2px #140804, 2px 0 2px #140804, 0 -2px 2px #140804, 0 2px 2px #140804, 0 2px 6px rgba(0,0,0,0.85)';

const PROC_OUTLINE_SHADOW =
  '-2px 0 3px #1c1002, 2px 0 3px #1c1002, 0 -2px 3px #1c1002, 0 2px 3px #1c1002, 0 3px 8px rgba(0,0,0,0.9)';

const KEP_OUTLINE_SHADOW =
  '-2px 0 2px #1a1200, 2px 0 2px #1a1200, 0 -2px 2px #1a1200, 0 2px 2px #1a1200, 0 0 10px rgba(254, 240, 138, 0.65)';

const RELEASE_OUTLINE_SHADOW =
  '-3px 0 3px #991b1b, 3px 0 3px #991b1b, 0 -3px 3px #991b1b, 0 3px 3px #991b1b, 0 0 18px rgba(251, 146, 60, 0.9)';

// 14g: Crisp thin 1px outline shadows for smaller TLC popups (zero thick stroke blur).
const TLC_DARK_OUTLINE_SHADOW =
  '-1px 0 1px #140804, 1px 0 1px #140804, 0 -1px 1px #140804, 0 1px 1px #140804, 0 1px 2px rgba(0,0,0,0.94)';

const TLC_HEAL_OUTLINE_SHADOW =
  '-1px 0 1px #052e16, 1px 0 1px #052e16, 0 -1px 1px #052e16, 0 1px 1px #052e16, 0 1px 2px rgba(0,0,0,0.94)';

const TLC_KEP_OUTLINE_SHADOW =
  '-1px 0 1px #1a1200, 1px 0 1px #1a1200, 0 -1px 1px #1a1200, 0 1px 1px #1a1200, 0 0 5px rgba(254, 240, 138, 0.5)';

const TLC_RELEASE_OUTLINE_SHADOW =
  '-1px 0 1px #7f1d1d, 1px 0 1px #7f1d1d, 0 -1px 1px #7f1d1d, 0 1px 1px #7f1d1d, 0 0 6px rgba(251, 146, 60, 0.78)';

type PopupStyleKind = 'dark' | 'proc' | 'kep' | 'kepLost' | 'heal' | 'release';

// 16t: local player id and the current event actor, set by feedCombatOverlayEvents for applyPopupTypography.
let popupLocalId = -1;
let popupEventActor = -1;
export const OWN_EFFECT_FONT_SCALE = 1.5;
export const OWN_NUMBER_FONT_SCALE = 2;

/** 16t: marks popups caused by or shown over the local player and returns the font multiplier. */
function applyOwnEmphasis(slot: CombatPopupSlotState, isNumberPopup: boolean): number {
  const own = popupLocalId >= 0 && (popupEventActor === popupLocalId || slot.targetId === popupLocalId);
  slot.ownEmphasis = own ? (isNumberPopup ? 2 : 1) : 0;
  return own ? (isNumberPopup ? OWN_NUMBER_FONT_SCALE : OWN_EFFECT_FONT_SCALE) : 1;
}

function applyPopupTypography(
  slot: CombatPopupSlotState,
  baseFontPx: number,
  isNumberPopup: boolean,
  isTlc: boolean,
  styleKind: PopupStyleKind
): void {
  baseFontPx *= applyOwnEmphasis(slot, isNumberPopup);
  if (!isTlc) {
    slot.fontSizePx = baseFontPx;
    switch (styleKind) {
      case 'release':
        slot.strokeCss = '3.5px #991b1b';
        slot.textShadow = RELEASE_OUTLINE_SHADOW;
        break;
      case 'proc':
        slot.strokeCss = '3px #140804';
        slot.textShadow = PROC_OUTLINE_SHADOW;
        break;
      case 'kep':
        slot.strokeCss = '3px #1a1200';
        slot.textShadow = KEP_OUTLINE_SHADOW;
        break;
      case 'kepLost':
        slot.strokeCss = '2.5px #0f172a';
        slot.textShadow = DARK_OUTLINE_SHADOW;
        break;
      case 'heal':
        slot.strokeCss = '3px #052e16';
        slot.textShadow = DARK_OUTLINE_SHADOW;
        break;
      case 'dark':
      default:
        slot.strokeCss = '3px #140804';
        slot.textShadow = DARK_OUTLINE_SHADOW;
        break;
    }
    return;
  }

  const scale = isNumberPopup ? TLC_DAMAGE_FONT_SCALE : TLC_EFFECT_FONT_SCALE;
  slot.fontSizePx = Math.round(baseFontPx * scale * 10) / 10;
  slot.riseMeters = Math.round(slot.riseMeters * 0.8 * 100) / 100;
  slot.strokeCss = '0px';
  switch (styleKind) {
    case 'release':
      slot.textShadow = TLC_RELEASE_OUTLINE_SHADOW;
      break;
    case 'kep':
      slot.textShadow = TLC_KEP_OUTLINE_SHADOW;
      break;
    case 'heal':
      slot.textShadow = TLC_HEAL_OUTLINE_SHADOW;
      break;
    case 'proc':
    case 'kepLost':
    case 'dark':
    default:
      slot.textShadow = TLC_DARK_OUTLINE_SHADOW;
      break;
  }
}

const NAMETAG_OUTLINE_SHADOW = '0 1px 1px rgba(0, 0, 0, 0.96)';

const NAMETAG_SELECTED_SHADOW =
  '0 1px 1px #140602, 0 0 4px rgba(254, 240, 138, 0.75)';

const NAMETAG_SELECTED_FRAME_SHADOW =
  '0 0 0 1px rgba(18, 6, 2, 0.9), 0 0 8px 2px rgba(251, 146, 60, 0.92), 0 0 14px 3px rgba(253, 224, 71, 0.55)';

const NAMETAG_HOVER_SHADOW =
  '0 1px 1px #140602, 0 0 4px rgba(254, 240, 138, 0.85)';

const NAMETAG_ALLY_TEXT_COLOR = '#e4f4ff';
const NAMETAG_ENEMY_TEXT_COLOR = '#ffe4e1';
const NAMETAG_SELECTED_TEXT_COLOR = '#fff3c4';
const NAMETAG_HOVER_TEXT_COLOR = '#fff7d6';

const NAMETAG_ALLY_PILL_BG = 'rgba(10, 26, 46, 0.72)';
const NAMETAG_ENEMY_PILL_BG = 'rgba(42, 12, 14, 0.72)';
const NAMETAG_SELECTED_PILL_BG = 'rgba(24, 10, 4, 0.84)';
const NAMETAG_HOVER_PILL_BG = 'rgba(48, 22, 8, 0.80)';

/**
 * Computes screen-space hit rectangle for a `translate(-50%, -100%)` nametag anchored at `(screenX, screenY)`.
 */
export function computeNametagScreenRect(
  fighterId: number,
  screenX: number,
  screenY: number,
  fontSizePx: number,
  name: string,
  showHpBar: boolean,
  depth: number = 0
): NametagHitRect {
  const estWidth = Math.max(showHpBar ? 70 : 54, Math.ceil(name.length * fontSizePx * 0.62 + 8));
  const estHeight = Math.ceil(fontSizePx * 1.2 + (showHpBar ? 9 : 2));
  const halfW = estWidth * 0.5;
  return {
    fighterId,
    left: screenX - halfW,
    right: screenX + halfW,
    top: screenY - estHeight,
    bottom: screenY,
    depth,
  };
}

function setRoundBanner(
  state: CombatOverlayState,
  winner: number | null,
  localTeamId: number = 0
): void {
  const banner = state.banner;
  banner.visible = true;
  banner.age = 0;
  banner.duration = ROUND_BANNER_DURATION;
  banner.title = t('combat.ko');
  if (winner !== null && state.localPlayerId < 0) {
    // 99: a spectator has no side.
    banner.subtitle = t(winner === 0 ? 'score.winBlue' : 'score.winRed');
    banner.accentColor = winner === 0 ? '#93c5fd' : '#fca5a5';
  } else if (winner === localTeamId) {
    banner.subtitle = t('combat.roundWin');
    banner.accentColor = '#fde047';
  } else if (winner !== null) {
    banner.subtitle = t('combat.roundLose');
    banner.accentColor = '#f87171';
  } else {
    banner.subtitle = t('combat.roundDraw');
    banner.accentColor = '#e2e8f0';
  }
}

/**
 * Synchronizes the pooled nametag state from all fighters (5v5-ready).
 * Dead fighters are hidden; only alive opponents targeted by an alive `playerId` are marked selected.
 */
/** 16ap/90b: rebuild the set of enemy fighter/minion ids hidden by fog or stealth (in all modes). */
export function refreshFogHiddenIds(
  state: CombatOverlayState,
  world: Pick<World, 'fighters'> & { readonly config?: Pick<World['config'], 'mode'> } & Partial<Pick<World, 'minions' | 'structures' | 'bosses'>>,
  localTeamId: number
): void {
  const hidden = state.fogHiddenIds;
  hidden.clear();
  const team = localTeamId === 1 ? 1 : 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== team && !isTamLoActorShownToTeam(world, f, team)) hidden.add(f.id);
  }
  if (world.config?.mode !== 'tamLo') return;
  const minions = world.minions;
  if (minions) {
    for (let i = 0; i < minions.length; i += 1) {
      const m = minions[i]!;
      if (m.teamId !== team && !isTamLoActorShownToTeam(world, m, team)) hidden.add(m.id);
    }
  }
}

export function syncNametagPoolState(
  state: CombatOverlayState,
  world: Pick<World, 'fighters'> & {
    readonly bosses?: World['bosses'];
    readonly config?: Pick<World['config'], 'balance' | 'mode'>;
  } & Partial<Pick<World, 'minions' | 'structures'>>,
  getFighterPos: FighterPosResolver,
  playerId: number = 0,
  hoveredFighterId: number | null = null
): void {
  const localPlayer = world.fighters.find((f) => f.id === playerId);
  const localTeamId = localPlayer?.teamId ?? 0;
  const isTamLo = world.config?.mode === 'tamLo';
  state.isTamLoMode = isTamLo;
  state.viewerPlayerId = playerId;
  refreshFogHiddenIds(state, world, localTeamId);
  const isLocalAlive =
    localPlayer !== undefined && localPlayer.state !== 'dead' && localPlayer.state !== 'respawnHidden' && localPlayer.hp > 0;
  const selectedTargetId = isLocalAlive ? (localPlayer.targetId ?? null) : null;
  const localPos = localPlayer ? getFighterPos(localPlayer.id) : null;
  const bosses = world.bosses ?? [];

  for (let i = 0; i < state.nametags.length; i += 1) {
    const slot = state.nametags[i]!;
    if (i < world.fighters.length) {
      const f = world.fighters[i]!;
      const hiddenInVision =
        f.teamId !== localTeamId &&
        !isActorVisibleToTeam(world, f, localTeamId);
      const hiddenToViewer = (f.state === 'respawnHidden' && f.teamId !== localTeamId) || hiddenInVision;
      if (f.state === 'dead' || (f.hp <= 0 && (isTamLo || f.state !== 'respawnHidden')) || hiddenToViewer) {
        slot.active = false;
        slot.isBoss = false;
        slot.alwaysShowHp = false;
        slot.isSelected = false;
        slot.isHovered = false;
        slot.visibleOnScreen = false;
        slot.nhietDan = undefined;
        slot.docTan = undefined;
        slot.docTanCharge = undefined;
        continue;
      }

      const pos = getFighterPos(f.id);
      const headTopY = pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y;
      const isAlly = f.teamId === localTeamId;
      const isSelected = !isAlly && selectedTargetId === f.id;
      const isHovered = !isAlly && hoveredFighterId === f.id;

      slot.active = true;
      slot.fighterId = f.id;
      slot.name = f.name;
      slot.isAlly = isAlly;
      slot.teamId = f.teamId;
      slot.isBoss = false;
      slot.alwaysShowHp = isTamLo;
      slot.isSelected = isSelected;
      slot.isHovered = isHovered;
      const ckAmt = Math.max(0, f.cuongKhiAmount ?? 0);
      const maxHpVal = Math.max(1, f.maxHp);
      const totalHpBar = Math.max(maxHpVal, f.hp + ckAmt);
      slot.hpRatio = Math.max(0, Math.min(1, f.hp / totalHpBar));
      slot.maxHp = maxHpVal;
      slot.virtualHpRatio = ckAmt > 0 ? Math.max(0, Math.min(1 - slot.hpRatio, ckAmt / totalHpBar)) : 0;
      const maxShield = maxShieldOf(world.config ?? {}, f.characterId, f.tier, f.rageTicks > 0);
      slot.shieldRatio = maxShield > 0 ? Math.max(0, Math.min(1, f.shield / maxShield)) : 0;
      slot.combo = f.combo;
      slot.comboSeconds = f.comboTicks / ticksPerShownSecond(world.config?.mode);
      slot.level = world.config?.mode === 'tamLo' ? f.level : 0;
      slot.nhietDan = isTamLo && f.characterId === 'daoKhach' ? Math.max(0, Math.min(6, f.nhietDan)) : undefined;
      const isLocalNinja = f.id === playerId && f.characterId === 'ninja';
      const clampedDocTan = Math.max(0, Math.min(DOC_TAN_MAX, f.docTan ?? 0));
      slot.docTan = isLocalNinja ? clampedDocTan : undefined;
      slot.docTanCharge = isLocalNinja
        ? clampedDocTan >= DOC_TAN_MAX
          ? 0
          : Math.floor(Math.max(0, Math.min(1, (f.docTanTicks ?? 0) / modeTicks(world.config?.mode, DOC_TAN_CHARGE_TICKS))) * 20)
        : undefined;
      // Status badges only on self and the selected target, to keep crowded TLC fights readable.
      const showStatus = f.id === playerId || isSelected;
      slot.suyNhuoc = showStatus && f.suyNhuocTicks > 0;
      slot.hoiXuan = showStatus && f.hoiXuanTicks > 0;
      slot.fxBits = showStatus
        ? (f.camDuocTicks > 0 ? 1 : 0) | (f.phaKhiTicks > 0 ? 2 : 0) | (f.phaTheTicks > 0 ? 4 : 0) | (f.bleedTicks > 0 ? 8 : 0)
        : 0;
      slot.worldX = pos.x;
      slot.worldY = headTopY + NAMETAG_HEAD_OFFSET_M;
      slot.worldZ = pos.z;
      slot.distToLocal = localPos ? Math.hypot(pos.x - localPos.x, pos.z - localPos.z) : Infinity;
      continue;
    }

    const bi = i - world.fighters.length;
    const b = bosses[bi];
    if (!b || b.state === 'dead' || b.hp <= 0) {
      slot.active = false;
      slot.isBoss = false;
      slot.alwaysShowHp = false;
      slot.isSelected = false;
      slot.isHovered = false;
      slot.visibleOnScreen = false;
      slot.nhietDan = undefined;
      slot.docTan = undefined;
      slot.docTanCharge = undefined;
      continue;
    }

    let pos: { x: number; z: number; topY?: number } | null | undefined = null;
    try {
      pos = getFighterPos(b.id);
    } catch {
      pos = null;
    }
    const bx = pos?.x ?? b.x;
    const bz = pos?.z ?? b.z;
    const headTopY = pos?.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y * (b.kind === 'large' ? 2.0 : 1.5);
    const isAlly = b.teamId === localTeamId;
    slot.active = true;
    slot.fighterId = b.id;
    slot.name = b.name;
    slot.isAlly = isAlly;
    slot.teamId = b.teamId;
    slot.isBoss = true;
    slot.level = 0;
    slot.alwaysShowHp = true;
    slot.isSelected = !isAlly && selectedTargetId === b.id;
    slot.isHovered = !isAlly && hoveredFighterId === b.id;
    slot.hpRatio = Math.max(0, Math.min(1, b.hp / Math.max(1, b.maxHp)));
    slot.maxHp = Math.max(1, b.maxHp);
    slot.shieldRatio = 0;
    slot.virtualHpRatio = 0;
    slot.combo = 0;
    slot.comboSeconds = 0;
    slot.suyNhuoc = b.suyNhuocTicks > 0;
    slot.hoiXuan = false;
    slot.worldX = bx;
    slot.worldY = headTopY + NAMETAG_HEAD_OFFSET_M;
    slot.worldZ = bz;
    slot.distToLocal = localPos ? Math.hypot(bx - localPos.x, bz - localPos.z) : Infinity;
  }
}

/**
 * Feeds deterministic sim events from one fixed tick into the combat popup & banner state.
 */
export function feedCombatOverlayEvents(
  state: CombatOverlayState,
  events: readonly SimEvent[],
  world: Pick<World, 'fighters'> & { readonly config?: Pick<World['config'], 'mode'>; readonly bosses?: World['bosses'] } & Partial<Pick<World, 'minions' | 'structures'>>,
  getFighterPos: FighterPosResolver
): void {
  const localId = state.localPlayerId;
  const localFighter = world.fighters.find((f) => f.id === localId);
  const localTeamId = localFighter?.teamId ?? 0;
  const isTlc = world.config?.mode === 'theLucChien' || world.config?.mode === 'tamLo';
  const isTamLo = world.config?.mode === 'tamLo';
  let cleansedTargets: Set<number> | null = null;
  const isFighterPosId = (id: number): boolean =>
    world.fighters.some((f) => f.id === id) || (world.bosses?.some((b) => b.id === id) ?? false);

  popupLocalId = localId;
  for (const ev of events) {
    const evActor = (ev as { actor?: unknown }).actor;
    popupEventActor = typeof evActor === 'number' ? evActor : -1;
    switch (ev.type) {
      case 'roundStart': {
        state.kepCombo = 0;
        state.lastKepTick = -9999;
        state.lastKepText = '';
        state.lastReleaseText = '';
        state.banner.visible = false;
        state.banner.age = 0;
        state.cotTranAgg.clear();
        for (const k of Object.keys(state.targetStackSeq)) {
          delete state.targetStackSeq[Number(k)];
        }
        break;
      }
      case 'hit': {
        if (isTamLoWardTargetId(ev.targetId)) break; // ward HP pips + flash show the hit instead of floating "1"
        if (isTamLo && ev.actor !== localId && ev.targetId !== localId && (!isFighterPosId(ev.actor) || !isFighterPosId(ev.targetId))) {
          break;
        }
        // 16ap/90b: damage numbers only on shown targets (allies always; hidden enemy heroes/minions never).
        if (!shouldShowTamLoImpact(world, ev.targetId, localTeamId)) {
          break;
        }
        const pos = getFighterPos(ev.targetId);
        const baseY = Math.max(
          DAMAGE_START_WORLD_Y,
          (pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.50
        );
        // 93c: Aggregate U Minh Cốt Trận damage per target over ~0.5s real to avoid screen clutter.
        if (ev.proc === 'cotTran' && !ev.evaded && ev.dmg > 0) {
          const prev = state.cotTranAgg.get(ev.targetId);
          if (prev) {
            prev.sum += ev.dmg;
            prev.worldX = pos.x;
            prev.worldY = baseY;
            prev.worldZ = pos.z;
            prev.actor = ev.actor;
            prev.isTlc = isTlc;
          } else {
            state.cotTranAgg.set(ev.targetId, {
              sum: ev.dmg,
              elapsedSec: 0,
              worldX: pos.x,
              worldY: baseY,
              worldZ: pos.z,
              actor: ev.actor,
              isTlc,
            });
          }
          break;
        }
        const isReleaseHit = !ev.evaded && ev.multiplier > 1;
        const priority = isReleaseHit ? POPUP_PRIORITY_RELEASE : POPUP_PRIORITY_NORMAL;

        const slot = allocateSlot(state, priority);
        slot.active = true;
        slot.age = 0;
        slot.priority = priority;
        slot.targetId = ev.targetId;
        slot.multiplier = ev.multiplier;
        slot.worldX = pos.x;
        slot.worldZ = pos.z;
        slot.strokeCss = '3px #140804';
        state.scatterSeq += 1;

        if (ev.evaded) {
          slot.kind = 'evade';
          slot.duration = 0.75;
          slot.worldY = baseY;
          slot.riseMeters = 0.52;
          slot.color = '#cbd5e1';
          slot.critPrefix = '';
          slot.badgeText = '';
          slot.text = t('combat.evade');
          applyPopupTypography(slot, 19, false, isTlc, 'dark');
        } else if (isReleaseHit) {
          const multScale = Math.min(
            MAX_RELEASE_FONT_SCALE,
            1.35 + (ev.multiplier - 2) * 0.17
          );
          const baseReleaseSize = Math.min(
            BASE_DAMAGE_FONT_PX * MAX_RELEASE_FONT_SCALE,
            Math.round(BASE_DAMAGE_FONT_PX * multScale * 10) / 10
          );
          slot.kind = 'release';
          slot.duration = RELEASE_HIT_POPUP_DURATION;
          slot.worldY = baseY;
          slot.riseMeters = 0.22;
          slot.color = '#ffb020';
          slot.critPrefix = '';
          slot.badgeText = `×${ev.multiplier}`;
          slot.text = String(ev.dmg);
          state.lastReleaseText = `${ev.dmg} ×${ev.multiplier}`;
          applyPopupTypography(slot, baseReleaseSize, true, isTlc, 'release');
        } else {
          const isCrit = ev.crit === true;
          const dotColor =
            ev.proc === 'docXaCham'
              ? '#4ade80'
              : ev.proc === 'chayMau'
                ? '#fb7185'
                : ev.proc === 'buffRed' || ev.proc === 'sub_ignite'
                  ? '#fb923c'
                  : null;
          slot.kind = 'damage';
          slot.duration = DAMAGE_POPUP_DURATION;
          slot.worldY = baseY;
          slot.riseMeters = isCrit ? 0.70 : 0.55;
          slot.color = dotColor ?? (isCrit ? '#fde047' : ev.actor === localId ? '#ff6b2b' : '#f87171');
          slot.critPrefix = isCrit ? t('combat.crit') : '';
          slot.badgeText = '';
          slot.text = String(ev.dmg);
          applyPopupTypography(slot, isCrit ? BASE_DAMAGE_FONT_PX * 1.25 : BASE_DAMAGE_FONT_PX, true, isTlc, 'dark');
        }

        stackPopupOnTarget(state, ev.targetId, slot, isTlc);
        break;
      }
      case 'bossSkill': {
        if (isTamLo && !shouldShowTamLoGroundFx(world, ev.bossId, ev.x, ev.z, localTeamId)) break;
        let pos: { x: number; z: number; topY?: number } | null | undefined = null;
        try {
          pos = getFighterPos(ev.bossId);
        } catch {
          pos = null;
        }
        const bx = pos?.x ?? ev.x;
        const bz = pos?.z ?? ev.z;
        const baseY = ev.bossKind === 'large' ? 2.45 : 2.15;
        const slot = allocateSlot(state, POPUP_PRIORITY_RELEASE);
        slot.active = true;
        slot.age = 0;
        slot.duration = PROC_POPUP_DURATION * 1.2;
        slot.kind = 'proc';
        slot.priority = POPUP_PRIORITY_RELEASE;
        slot.targetId = ev.bossId;
        slot.multiplier = 1;
        slot.worldX = bx;
        slot.worldY = baseY;
        slot.worldZ = bz;
        slot.riseMeters = 0.6;
        slot.color = ev.skillId === 'longNham' ? '#fb923c' : '#7dd3fc';
        slot.critPrefix = '';
        slot.badgeText = '';
        slot.text = t(ev.skillId === 'longNham' ? 'combat.longNham' : 'combat.bangPhien');
        applyPopupTypography(slot, 30, true, isTlc, 'proc');
        stackPopupOnTarget(state, ev.bossId, slot, isTlc);
        break;
      }
      case 'levelUp': {
        // 16ak Tam Lộ: "Lên cấp N" floats above the local hero only (the light pillar is shown for everyone visible).
        if (!isTamLo || ev.actor !== localId) break;
        const pos = getFighterPos(ev.actor);
        const baseY = Math.max(
          DAMAGE_START_WORLD_Y,
          (pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.9
        );
        const slot = allocateSlot(state, POPUP_PRIORITY_RELEASE);
        slot.active = true;
        slot.age = 0;
        slot.duration = PROC_POPUP_DURATION * 1.4;
        slot.kind = 'proc';
        slot.priority = POPUP_PRIORITY_RELEASE;
        slot.targetId = ev.actor;
        slot.multiplier = 1;
        slot.worldX = pos.x;
        slot.worldY = baseY;
        slot.worldZ = pos.z;
        slot.riseMeters = 0.9;
        slot.color = '#fde047';
        slot.critPrefix = '';
        slot.badgeText = '';
        slot.text = t('tamLo.levelUp', { level: ev.level });
        applyPopupTypography(slot, 34, true, isTlc, 'proc');
        stackPopupOnTarget(state, ev.actor, slot, isTlc);
        break;
      }
      case 'gold': {
        // 16am Tam Lộ: "+N" in gold floats above the victim, only for the hero that got paid (the local player).
        if (!isTamLo || ev.actor !== localId) break;
        const slot = allocateSlot(state, POPUP_PRIORITY_PROC);
        slot.active = true;
        slot.age = 0;
        slot.duration = PROC_POPUP_DURATION * 1.2;
        slot.kind = 'proc';
        slot.priority = POPUP_PRIORITY_PROC;
        slot.targetId = -1;
        slot.multiplier = 1;
        slot.worldX = ev.x;
        slot.worldY = (isTamLo ? tamLoGroundHeight(ev.x, ev.z) : 0) + DAMAGE_START_WORLD_Y + 1.3;
        slot.worldZ = ev.z;
        slot.riseMeters = 0.9;
        slot.color = '#facc15';
        slot.critPrefix = '';
        slot.badgeText = '';
        slot.text = `+${ev.amount}`;
        applyPopupTypography(slot, 26, true, isTlc, 'proc');
        break;
      }
      case 'combo':
      case 'nhietDan':
      case 'kepDodge':
      case 'proc': {
        // 16an: shop buy/sell procs are silent (no floating text). 28: a hit on a Mắt canh too (its HP pips drop instead).
        if (ev.type === 'proc' && (ev.procId === 'itemBuy' || ev.procId === 'itemSell' || ev.procId === 'wardHit')) break;
        // 93c: U Minh Cốt Trận kill heal floats only the green "+60" / "+500" number (no big skill name banner).
        if (ev.type === 'proc' && ev.procId === 'cotTranHeal') {
          if ((ev.heal ?? 0) > 0 && shouldShowTamLoImpact(world, ev.actor, localTeamId)) {
            const pos = getFighterPos(ev.actor);
            const baseY = Math.max(
              DAMAGE_START_WORLD_Y,
              (pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.5
            );
            const healSlot = allocateSlot(state, POPUP_PRIORITY_NORMAL);
            healSlot.active = true;
            healSlot.age = 0;
            healSlot.duration = DAMAGE_POPUP_DURATION;
            healSlot.kind = 'heal';
            healSlot.priority = POPUP_PRIORITY_NORMAL;
            healSlot.targetId = ev.actor;
            healSlot.multiplier = 1;
            healSlot.worldX = pos.x;
            healSlot.worldY = baseY;
            healSlot.worldZ = pos.z;
            healSlot.riseMeters = 0.65;
            healSlot.color = '#4ade80';
            healSlot.critPrefix = '';
            healSlot.badgeText = '';
            healSlot.text = `+${ev.heal}`;
            applyPopupTypography(healSlot, BASE_DAMAGE_FONT_PX, true, isTlc, 'heal');
            stackPopupOnTarget(state, ev.actor, healSlot, isTlc);
          }
          break;
        }
        // 24b: a proc id without a locale name shows nothing (never the raw `proc.<id>` key).
        if (ev.type === 'proc' && !tProc(ev.procId)) break;
        if (!shouldShowTamLoImpact(world, ev.actor, localTeamId)) {
          break;
        }
        // Generic character-proc / stack text floating above the CASTER's head.
        const pos = getFighterPos(ev.actor);
        const baseY = Math.max(
          DAMAGE_START_WORLD_Y,
          (pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.5
        );
        const slot = allocateSlot(state, POPUP_PRIORITY_PROC);
        slot.active = true;
        slot.age = 0;
        slot.duration = ev.type === 'nhietDan' ? 0.8 : PROC_POPUP_DURATION;
        slot.kind = 'proc';
        slot.priority = POPUP_PRIORITY_PROC;
        slot.targetId = ev.actor;
        slot.multiplier = 1;
        slot.worldX = pos.x;
        slot.worldY = baseY;
        slot.worldZ = pos.z;
        slot.riseMeters = 0.6;
        slot.color =
          ev.type === 'proc'
            ? (PROC_COLORS[ev.procId] ?? '#fde047')
            : ev.type === 'combo'
              ? '#fb923c'
              : ev.type === 'nhietDan'
                ? '#f59e0b'
                : '#cbd5e1';
        slot.critPrefix = '';
        slot.badgeText = '';
        slot.text =
          ev.type === 'proc'
            ? tProc(ev.procId)
            : ev.type === 'combo'
              ? t('combat.combo', { count: ev.count })
              : ev.type === 'nhietDan'
                ? t('combat.nhietDan', { count: ev.count })
                : t('combat.evade');
        if (ev.type === 'proc') state.lastProcText = slot.text;
        applyPopupTypography(slot, ev.type === 'nhietDan' ? 21 : 30, false, isTlc, 'proc');
        stackPopupOnTarget(state, ev.actor, slot, isTlc);

        if (
          ev.type === 'proc' &&
          (ev.procId === 'hutMau' || ev.procId === 'chayMau' || (ev.heal !== undefined && ev.heal > 0))
        ) {
          if (ev.heal !== undefined && ev.heal > 0) {
            const healSlot = allocateSlot(state, POPUP_PRIORITY_NORMAL);
            healSlot.active = true;
            healSlot.age = 0;
            healSlot.duration = DAMAGE_POPUP_DURATION;
            healSlot.kind = 'heal';
            healSlot.priority = POPUP_PRIORITY_NORMAL;
            healSlot.targetId = ev.actor;
            healSlot.multiplier = 1;
            healSlot.worldX = pos.x;
            healSlot.worldY = baseY;
            healSlot.worldZ = pos.z;
            healSlot.riseMeters = 0.65;
            healSlot.color = '#4ade80';
            healSlot.critPrefix = '';
            healSlot.badgeText = '';
            healSlot.text = `+${ev.heal}`;
            applyPopupTypography(healSlot, BASE_DAMAGE_FONT_PX, true, isTlc, 'heal');
            stackPopupOnTarget(state, ev.actor, healSlot, isTlc);
          }
          if (ev.dmg !== undefined && ev.dmg > 0) {
            const tgtPos = getFighterPos(ev.targetId);
            const tgtY = Math.max(
              DAMAGE_START_WORLD_Y,
              (tgtPos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.5
            );
            const dmgSlot = allocateSlot(state, POPUP_PRIORITY_NORMAL);
            dmgSlot.active = true;
            dmgSlot.age = 0;
            dmgSlot.duration = DAMAGE_POPUP_DURATION;
            dmgSlot.kind = 'damage';
            dmgSlot.priority = POPUP_PRIORITY_NORMAL;
            dmgSlot.targetId = ev.targetId;
            dmgSlot.multiplier = 1;
            dmgSlot.worldX = tgtPos.x;
            dmgSlot.worldY = tgtY;
            dmgSlot.worldZ = tgtPos.z;
            dmgSlot.riseMeters = 0.55;
            dmgSlot.color =
              ev.procId === 'chayMau' ? '#fb7185' : ev.actor === localId ? '#4ade80' : '#f87171';
            dmgSlot.critPrefix = '';
            dmgSlot.badgeText = '';
            dmgSlot.text = String(ev.dmg);
            applyPopupTypography(dmgSlot, BASE_DAMAGE_FONT_PX, true, isTlc, 'dark');
            stackPopupOnTarget(state, ev.targetId, dmgSlot, isTlc);
          }
        }
        break;
      }
      case 'reflect': {
        if (!shouldShowTamLoImpact(world, ev.actor, localTeamId)) break;
        const actorPos = getFighterPos(ev.actor);
        const actorY = Math.max(
          DAMAGE_START_WORLD_Y,
          (actorPos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.5
        );
        const reflectSlot = allocateSlot(state, POPUP_PRIORITY_PROC);
        reflectSlot.active = true;
        reflectSlot.age = 0;
        reflectSlot.duration = PROC_POPUP_DURATION;
        reflectSlot.kind = 'proc';
        reflectSlot.priority = POPUP_PRIORITY_PROC;
        reflectSlot.targetId = ev.actor;
        reflectSlot.multiplier = 1;
        reflectSlot.worldX = actorPos.x;
        reflectSlot.worldY = actorY;
        reflectSlot.worldZ = actorPos.z;
        reflectSlot.riseMeters = 0.6;
        reflectSlot.color = '#fde047';
        reflectSlot.critPrefix = '';
        reflectSlot.badgeText = '';
        reflectSlot.text = t('combat.reflect');
        applyPopupTypography(reflectSlot, 27, false, isTlc, 'proc');
        stackPopupOnTarget(state, ev.actor, reflectSlot, isTlc);

        if (ev.dmg > 0) {
          const atkPos = getFighterPos(ev.attackerId);
          const atkY = Math.max(
            DAMAGE_START_WORLD_Y,
            (atkPos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.5
          );
          const dmgSlot = allocateSlot(state, POPUP_PRIORITY_NORMAL);
          dmgSlot.active = true;
          dmgSlot.age = 0;
          dmgSlot.duration = DAMAGE_POPUP_DURATION;
          dmgSlot.kind = 'damage';
          dmgSlot.priority = POPUP_PRIORITY_NORMAL;
          dmgSlot.targetId = ev.attackerId;
          dmgSlot.multiplier = 1;
          dmgSlot.worldX = atkPos.x;
          dmgSlot.worldY = atkY;
          dmgSlot.worldZ = atkPos.z;
          dmgSlot.riseMeters = 0.55;
          dmgSlot.color = '#fb923c';
          dmgSlot.critPrefix = '';
          dmgSlot.badgeText = '';
          dmgSlot.text = String(ev.dmg);
          applyPopupTypography(dmgSlot, BASE_DAMAGE_FONT_PX, true, isTlc, 'dark');
          stackPopupOnTarget(state, ev.attackerId, dmgSlot, isTlc);
        }
        break;
      }
      case 'status': {
        if (ev.status === 'poison' || ev.status === 'suyNhuoc' || ev.status === 'stagger') {
          if (!shouldShowTamLoImpact(world, ev.targetId, localTeamId)) break;
          const pos = getFighterPos(ev.targetId);
          const baseY = Math.max(
            DAMAGE_START_WORLD_Y,
            (pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.5
          );
          const slot = allocateSlot(state, POPUP_PRIORITY_PROC);
          slot.active = true;
          slot.age = 0;
          slot.duration = PROC_POPUP_DURATION;
          slot.kind = 'proc';
          slot.priority = POPUP_PRIORITY_PROC;
          slot.targetId = ev.targetId;
          slot.multiplier = 1;
          slot.worldX = pos.x;
          slot.worldY = baseY;
          slot.worldZ = pos.z;
          slot.riseMeters = 0.6;
          slot.color = ev.status === 'poison' ? '#84cc16' : ev.status === 'stagger' ? '#fbbf24' : '#c084fc';
          slot.critPrefix = '';
          slot.badgeText = '';
          slot.text = t(ev.status === 'poison' ? 'status.poison' : ev.status === 'stagger' ? 'status.stagger' : 'status.suyNhuoc');
          applyPopupTypography(slot, 24, false, isTlc, 'proc');
          stackPopupOnTarget(state, ev.targetId, slot, isTlc);
        }
        break;
      }
      case 'cleanse': {
        if (!shouldShowTamLoImpact(world, ev.targetId, localTeamId)) break;
        if (!cleansedTargets) cleansedTargets = new Set<number>();
        if (cleansedTargets.has(ev.targetId)) break;
        cleansedTargets.add(ev.targetId);
        const pos = getFighterPos(ev.targetId);
        const baseY = Math.max(
          DAMAGE_START_WORLD_Y,
          (pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.55
        );
        const slot = allocateSlot(state, POPUP_PRIORITY_PROC);
        slot.active = true;
        slot.age = 0;
        slot.duration = PROC_POPUP_DURATION;
        slot.kind = 'proc';
        slot.priority = POPUP_PRIORITY_PROC;
        slot.targetId = ev.targetId;
        slot.multiplier = 1;
        slot.worldX = pos.x;
        slot.worldY = baseY;
        slot.worldZ = pos.z;
        slot.riseMeters = 0.65;
        slot.color = '#4ade80';
        slot.critPrefix = '';
        slot.badgeText = '';
        slot.text = t('combat.giaiDoc');
        applyPopupTypography(slot, 25, false, isTlc, 'proc');
        stackPopupOnTarget(state, ev.targetId, slot, isTlc);
        break;
      }
      case 'rageStart': {
        if (!shouldShowTamLoImpact(world, ev.actor, localTeamId)) break;
        const pos = getFighterPos(ev.actor);
        const baseY = Math.max(
          DAMAGE_START_WORLD_Y,
          (pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.5
        );
        const slot = allocateSlot(state, POPUP_PRIORITY_PROC);
        slot.active = true;
        slot.age = 0;
        slot.duration = PROC_POPUP_DURATION;
        slot.kind = 'proc';
        slot.priority = POPUP_PRIORITY_PROC;
        slot.targetId = ev.actor;
        slot.multiplier = 1;
        slot.worldX = pos.x;
        slot.worldY = baseY;
        slot.worldZ = pos.z;
        slot.riseMeters = 0.65;
        slot.color = '#ff4d2e';
        slot.critPrefix = '';
        slot.badgeText = '';
        slot.text = t('combat.rageStart');
        applyPopupTypography(slot, 30, false, isTlc, 'proc');
        stackPopupOnTarget(state, ev.actor, slot, isTlc);
        break;
      }
      case 'tocKichStart': {
        if (!shouldShowTamLoImpact(world, ev.actor, localTeamId)) break;
        const pos = getFighterPos(ev.actor);
        const baseY = Math.max(
          DAMAGE_START_WORLD_Y,
          (pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.35
        );
        const slot = allocateSlot(state, POPUP_PRIORITY_PROC);
        slot.active = true;
        slot.age = 0;
        slot.duration = PROC_POPUP_DURATION;
        slot.kind = 'proc';
        slot.priority = POPUP_PRIORITY_PROC;
        slot.targetId = ev.actor;
        slot.multiplier = 1;
        slot.worldX = pos.x;
        slot.worldY = baseY;
        slot.worldZ = pos.z;
        slot.riseMeters = 0.65;
        slot.color = '#38bdf8';
        slot.critPrefix = '';
        slot.badgeText = '';
        slot.text = t('combat.tocKich');
        applyPopupTypography(slot, 28, false, isTlc, 'proc');
        stackPopupOnTarget(state, ev.actor, slot, isTlc);
        break;
      }
      case 'potion':
        // No floating "+N" heal text (manual or auto drinks).
        break;
      case 'kep': {
        if (ev.actor === localId) {
          state.kepCombo = ev.count;
          state.lastKepTick = ev.tick;
          const label = t('combat.kepCombo', { count: ev.count });
          state.lastKepText = label;

          const pos = getFighterPos(ev.actor);
          const slot = allocateSlot(state, POPUP_PRIORITY_NORMAL);
          slot.active = true;
          slot.age = 0;
          slot.duration = KEP_POPUP_DURATION;
          slot.kind = 'kep';
          slot.priority = POPUP_PRIORITY_NORMAL;
          slot.targetId = null;
          slot.multiplier = 1;
          slot.worldX = pos.x;
          slot.worldY = Math.max(DAMAGE_START_WORLD_Y, (pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.50) + 0.05;
          slot.worldZ = pos.z;
          slot.riseMeters = 0.45;
          slot.offsetPxX = 0;
          slot.stackPushPxY = 0;
          slot.color = '#fef08a';
          slot.critPrefix = '';
          slot.badgeText = '';
          slot.text = label;
          applyPopupTypography(slot, 27, false, isTlc, 'kep');
        }
        break;
      }
      case 'kepRelease': {
        if (ev.actor === localId) {
          state.kepCombo = 0;
          state.lastKepText = '';
        }
        state.lastReleaseText = `×${ev.multiplier}`;
        break;
      }
      case 'kepLost': {
        if (ev.actor === localId) {
          state.kepCombo = 0;
          state.lastKepText = '';
          const pos = getFighterPos(ev.actor);
          const slot = allocateSlot(state, POPUP_PRIORITY_NORMAL);
          slot.active = true;
          slot.age = 0;
          slot.duration = KEP_LOST_POPUP_DURATION;
          slot.kind = 'kepLost';
          slot.priority = POPUP_PRIORITY_NORMAL;
          slot.targetId = null;
          slot.multiplier = 1;
          slot.worldX = pos.x;
          const baseY = Math.max(DAMAGE_START_WORLD_Y, (pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.50);
          slot.worldY = ev.reason === 'switch' ? baseY - 0.06 : baseY;
          slot.worldZ = pos.z;
          slot.riseMeters = 0.38;
          slot.offsetPxX = 0;
          slot.stackPushPxY = 0;
          slot.color = '#94a3b8';
          slot.critPrefix = '';
          slot.badgeText = '';
          slot.text = t('combat.kepLost');
          applyPopupTypography(slot, 17, false, isTlc, 'kepLost');
        }
        break;
      }
      case 'whiff': {
        if (ev.actor === localId) {
          const pos = getFighterPos(ev.actor);
          const slot = allocateSlot(state, POPUP_PRIORITY_NORMAL);
          slot.active = true;
          slot.age = 0;
          slot.duration = KEP_POPUP_DURATION;
          slot.kind = 'whiff';
          slot.priority = POPUP_PRIORITY_NORMAL;
          slot.targetId = null;
          slot.multiplier = 1;
          slot.worldX = pos.x;
          slot.worldY = Math.max(DAMAGE_START_WORLD_Y, (pos.topY ?? DEFAULT_FIGHTER_HEAD_TOP_Y) + NAMETAG_HEAD_OFFSET_M + 0.50);
          slot.worldZ = pos.z;
          slot.riseMeters = 0.42;
          slot.offsetPxX = 0;
          slot.stackPushPxY = 0;
          slot.color = '#94a3b8';
          slot.critPrefix = '';
          slot.badgeText = '';
          slot.text = t('combat.whiff');
          applyPopupTypography(slot, 20, false, isTlc, 'dark');
        }
        break;
      }
      case 'death': {
        const agg = state.cotTranAgg.get(ev.actor);
        if (agg) {
          flushCotTranAggEntry(state, ev.actor, agg);
          state.cotTranAgg.delete(ev.actor);
        }
        if (world.config?.mode !== 'theLucChien' && !state.banner.visible) {
          const aliveT0 = world.fighters.some((f) => f.teamId === 0 && f.state !== 'dead' && f.hp > 0);
          const aliveT1 = world.fighters.some((f) => f.teamId === 1 && f.state !== 'dead' && f.hp > 0);
          if (!aliveT0 || !aliveT1) {
            const winTeam = aliveT0 ? 0 : aliveT1 ? 1 : null;
            setRoundBanner(state, winTeam, localTeamId);
          }
        }
        break;
      }
      case 'tlcEnd': {
        setRoundBanner(state, ev.winnerTeam, localTeamId);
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
        setRoundBanner(state, winTeam, localTeamId);
        break;
      }
    }
  }
}

const COT_TRAN_AGG_FLUSH_SEC = 0.5;

function flushCotTranAggEntry(
  state: CombatOverlayState,
  targetId: number,
  agg: CotTranDmgAggEntry,
): void {
  if (agg.sum <= 0) return;
  const prevLocal = popupLocalId;
  const prevActor = popupEventActor;
  popupLocalId = state.localPlayerId;
  popupEventActor = agg.actor;
  const slot = allocateSlot(state, POPUP_PRIORITY_NORMAL);
  slot.active = true;
  slot.age = 0;
  slot.duration = DAMAGE_POPUP_DURATION;
  slot.kind = 'damage';
  slot.priority = POPUP_PRIORITY_NORMAL;
  slot.targetId = targetId;
  slot.multiplier = 1;
  slot.worldX = agg.worldX;
  slot.worldY = agg.worldY;
  slot.worldZ = agg.worldZ;
  slot.riseMeters = 0.55;
  slot.color = '#fde047';
  slot.strokeCss = '3px #140804';
  slot.critPrefix = '';
  slot.badgeText = '';
  slot.text = String(agg.sum);
  applyPopupTypography(slot, BASE_DAMAGE_FONT_PX, true, agg.isTlc, 'dark');
  stackPopupOnTarget(state, targetId, slot, agg.isTlc);
  popupLocalId = prevLocal;
  popupEventActor = prevActor;
}

export function advanceCombatOverlayState(state: CombatOverlayState, deltaSeconds: number): void {
  const dt = Math.max(0, deltaSeconds);
  if (state.cotTranAgg.size > 0) {
    for (const [tid, agg] of state.cotTranAgg.entries()) {
      agg.elapsedSec += dt;
      if (agg.elapsedSec >= COT_TRAN_AGG_FLUSH_SEC) {
        flushCotTranAggEntry(state, tid, agg);
        state.cotTranAgg.delete(tid);
      }
    }
  }
  for (let i = 0; i < state.slots.length; i += 1) {
    const slot = state.slots[i]!;
    if (!slot.active) continue;
    slot.age += dt;
    if (slot.age >= slot.duration) {
      slot.active = false;
    }
  }
  if (state.banner.visible) {
    state.banner.age += dt;
    if (state.banner.age >= state.banner.duration) {
      state.banner.visible = false;
    }
  }
}

function evalSlotVisual(slot: CombatPopupSlotState): { riseY: number; scale: number; opacity: number } {
  const tNorm = slot.duration > 0 ? Math.max(0, Math.min(1, slot.age / slot.duration)) : 1;
  const easeOut = 1 - Math.pow(1 - tNorm, 3);
  const riseY = slot.worldY + slot.riseMeters * easeOut;

  let scale = 1.0;
  const peakScale = slot.kind === 'release' ? 1.24 : 1.26;
  if (tNorm < 0.14) {
    scale = 0.68 + (peakScale - 0.68) * (tNorm / 0.14);
  } else if (tNorm < 0.28) {
    scale = peakScale - (peakScale - 1.0) * ((tNorm - 0.14) / 0.14);
  }

  // 13b: rise and fade together from early on.
  const fadeStart = 0.25;
  const opacity =
    tNorm < fadeStart ? 1 : Math.max(0, Math.min(1, 1 - (tNorm - fadeStart) / (1 - fadeStart)));

  return { riseY, scale, opacity };
}

interface PopupSlotDom {
  readonly root: HTMLDivElement;
  readonly prefixEl: HTMLDivElement;
  readonly valueEl: HTMLSpanElement;
  readonly badgeEl: HTMLSpanElement;
}

interface NametagSlotDom {
  lastStaticKey: string;
  lastTransform: string;
  lastOpacity: string;
  lastZIndex: string;
  readonly root: HTMLDivElement;
  readonly nameEl: HTMLDivElement;
  readonly levelEl: HTMLSpanElement;
  readonly hpBarEl: HTMLDivElement;
  readonly hpFillEl: HTMLDivElement;
  readonly virtualHpEl: HTMLDivElement;
  readonly shieldEl: HTMLDivElement;
  readonly nhietDanEl: HTMLDivElement;
  readonly nhietDanDots: readonly HTMLSpanElement[];
  readonly docTanEl: HTMLDivElement;
  readonly docTanDots: readonly HTMLSpanElement[];
  readonly comboEl: HTMLDivElement;
  readonly statusEl: HTMLDivElement;
}

function applyNametagSelectionStyle(
  dom: NametagSlotDom,
  selected: boolean,
  isAlly: boolean = false,
  isHovered: boolean = false
): void {
  const selectedStr = selected ? 'true' : 'false';
  if (dom.root.dataset.selected !== selectedStr) {
    dom.root.dataset.selected = selectedStr;
  }
  if (dom.nameEl.dataset.selected !== selectedStr) {
    dom.nameEl.dataset.selected = selectedStr;
  }
  const targetClass = selected ? (styles.nametagNameSelected ?? 'nametagNameSelected') : '';
  if (dom.nameEl.className !== targetClass) {
    dom.nameEl.className = targetClass;
  }
  if (selected) {
    dom.nameEl.style.border = '1.5px solid #fbbf24';
    dom.nameEl.style.background = NAMETAG_SELECTED_PILL_BG;
    dom.nameEl.style.boxShadow = NAMETAG_SELECTED_FRAME_SHADOW;
  } else {
    dom.nameEl.style.border = '1.5px solid transparent';
    dom.nameEl.style.background = isHovered
      ? NAMETAG_HOVER_PILL_BG
      : isAlly
        ? NAMETAG_ALLY_PILL_BG
        : NAMETAG_ENEMY_PILL_BG;
    dom.nameEl.style.boxShadow = 'none';
  }
}

const TOUCH_POPUP_MIN_PX = 9.5;

/** Phones and tablets: size of the overhead tags and of the flying texts next to their desktop size (small on low screens). */
export function touchOverlayScale(viewportWidth: number, viewportHeight: number): { tag: number; popup: number; maxFontPx: number } {
  const t = Math.max(0, Math.min(1, (Math.min(viewportWidth, viewportHeight) - 430) / 370));
  return { tag: 0.66 + 0.24 * t, popup: 0.52 + 0.28 * t, maxFontPx: 14 + 12 * t };
}

/** Factor for one flying text: smaller on touch screens, never above the cap nor below a readable size. */
export function touchPopupFactor(fontPx: number, viewportWidth: number, viewportHeight: number): number {
  const { popup, maxFontPx } = touchOverlayScale(viewportWidth, viewportHeight);
  return Math.min(1, Math.max(TOUCH_POPUP_MIN_PX, Math.min(maxFontPx, fontPx * popup)) / fontPx);
}

export interface CombatOverlayOptions {
  readonly nametagPoolSize?: number;
  readonly popupPoolSize?: number;
}

/**
 * Mounts a zero-churn pooled DOM overlay for overhead character nametags (10 slots default, 36 for TLC),
 * floating damage numbers (40 slots default), "Kẹp!" / "Xịt" cues, and KO banners.
 */
export function createCombatOverlay(
  parent: HTMLElement,
  localPlayerId: number = 0,
  options: CombatOverlayOptions = {}
): CombatOverlayHandle {
  const popupPoolSize = Math.max(COMBAT_POPUP_POOL_SIZE, options.popupPoolSize ?? COMBAT_POPUP_POOL_SIZE);
  const nametagPoolSize = Math.max(NAMETAG_POOL_SIZE, options.nametagPoolSize ?? NAMETAG_POOL_SIZE);
  const state = createCombatOverlayState(popupPoolSize, nametagPoolSize, localPlayerId);

  const root = document.createElement('div');
  root.dataset.testid = 'combat-overlay';
  root.dataset.poolSize = String(popupPoolSize);
  root.dataset.nametagPoolSize = String(nametagPoolSize);
  root.style.position = 'fixed';
  root.style.inset = '0';
  root.style.overflow = 'hidden';
  root.style.pointerEvents = 'none';
  root.style.userSelect = 'none';
  root.style.zIndex = '25';
  root.style.fontFamily = 'var(--font-body, "Be Vietnam Pro", system-ui, sans-serif)';

  // 1. Nametag Pool (zIndex 1, below popups)
  const nametagPoolEl = document.createElement('div');
  nametagPoolEl.dataset.testid = 'nametag-pool';
  nametagPoolEl.style.position = 'absolute';
  nametagPoolEl.style.inset = '0';
  nametagPoolEl.style.zIndex = '1';
  root.appendChild(nametagPoolEl);

  const nametagNodes: NametagSlotDom[] = [];
  for (let i = 0; i < nametagPoolSize; i += 1) {
    const el = document.createElement('div');
    el.dataset.testid = `nametag-slot-${i}`;
    el.dataset.selected = 'false';
    el.style.position = 'absolute';
    el.style.left = '0';
    el.style.top = '0';
    el.style.display = 'none';
    el.style.flexDirection = 'column';
    el.style.alignItems = 'center';
    el.style.gap = '2px';
    el.style.transformOrigin = '50% 100%';
    el.style.pointerEvents = 'none';
    el.style.opacity = '1';
    el.style.zIndex = '2';

    const nameEl = document.createElement('div');
    nameEl.dataset.testid = 'nametag-name';
    nameEl.dataset.selected = 'false';
    nameEl.style.fontFamily = 'var(--font-body, "Be Vietnam Pro", system-ui, sans-serif)';
    nameEl.style.fontWeight = '400';
    nameEl.style.lineHeight = '1.15';
    nameEl.style.letterSpacing = '0.02em';
    nameEl.style.whiteSpace = 'nowrap';
    nameEl.style.padding = '1px 6px';
    nameEl.style.border = '1.5px solid transparent';
    nameEl.style.borderRadius = '999px';
    nameEl.style.background = NAMETAG_ENEMY_PILL_BG;
    nameEl.style.boxShadow = 'none';
    nameEl.style.webkitTextStroke = '0px';
    nameEl.style.paintOrder = 'normal';
    (nameEl.style as unknown as Record<string, string>).webkitFontSmoothing = 'antialiased';
    nameEl.style.textRendering = 'optimizeSpeed';

    const hpBarEl = document.createElement('div');
    hpBarEl.dataset.testid = 'nametag-hp-bar';
    hpBarEl.style.display = 'none';
    hpBarEl.style.width = '68px';
    hpBarEl.style.height = '5px';
    hpBarEl.style.flexShrink = '0';
    hpBarEl.style.background = 'rgba(10, 12, 16, 0.92)';
    hpBarEl.style.border = '1px solid rgba(8, 10, 14, 0.96)';
    hpBarEl.style.borderRadius = '3px';
    hpBarEl.style.overflow = 'hidden';
    hpBarEl.style.boxShadow = '0 1px 3px rgba(0, 0, 0, 0.85)';

    const hpFillEl = document.createElement('div');
    hpFillEl.dataset.testid = 'nametag-hp-fill';
    hpFillEl.style.height = '100%';
    hpFillEl.style.width = '100%';
    hpFillEl.style.background = 'linear-gradient(90deg, #ef4444 0%, #ff7a6b 100%)';

    hpBarEl.appendChild(hpFillEl);
    hpBarEl.style.position = 'relative';
    const virtualHpEl = document.createElement('div');
    virtualHpEl.dataset.testid = 'nametag-virtual-hp-fill';
    virtualHpEl.style.cssText =
      'position:absolute;top:0;bottom:0;left:0%;width:0%;display:none;pointer-events:none;' +
      'background:linear-gradient(90deg,#fde047 0%,#fef9c3 100%);';
    hpBarEl.appendChild(virtualHpEl);
    const shieldEl = document.createElement('div');
    shieldEl.dataset.testid = 'nametag-shield-fill';
    shieldEl.style.cssText =
      'position:absolute;left:0;bottom:0;height:2px;width:0%;display:none;background:#7dd3fc;pointer-events:none;';
    hpBarEl.appendChild(shieldEl);
    const nhietDanEl = document.createElement('div');
    nhietDanEl.dataset.testid = 'nametag-nhiet-dan';
    nhietDanEl.style.display = 'none';
    nhietDanEl.style.alignItems = 'center';
    nhietDanEl.style.justifyContent = 'center';
    nhietDanEl.style.gap = '3px';
    nhietDanEl.style.marginTop = '1px';
    const nhietDanDots: HTMLSpanElement[] = [];
    for (let d = 0; d < 6; d += 1) {
      const dot = document.createElement('span');
      dot.dataset.testid = `nametag-nhiet-dan-dot-${d}`;
      dot.dataset.lit = '0';
      dot.style.width = '6px';
      dot.style.height = '6px';
      dot.style.borderRadius = '50%';
      dot.style.border = '1px solid rgba(8, 10, 14, 0.96)';
      dot.style.background = 'rgba(15, 18, 24, 0.72)';
      dot.style.boxSizing = 'border-box';
      nhietDanEl.appendChild(dot);
      nhietDanDots.push(dot);
    }
    const docTanEl = document.createElement('div');
    docTanEl.dataset.testid = 'nametag-doc-tan';
    docTanEl.style.display = 'none';
    docTanEl.style.alignItems = 'center';
    docTanEl.style.justifyContent = 'center';
    docTanEl.style.gap = '3px';
    docTanEl.style.marginTop = '1px';
    const docTanDots: HTMLSpanElement[] = [];
    for (let d = 0; d < DOC_TAN_MAX; d += 1) {
      const dot = document.createElement('span');
      dot.dataset.testid = `nametag-doc-tan-dot-${d}`;
      dot.dataset.lit = '0';
      dot.dataset.progress = '0';
      dot.style.width = '6px';
      dot.style.height = '6px';
      dot.style.borderRadius = '50%';
      dot.style.border = '1px solid rgba(20, 32, 14, 0.96)';
      dot.style.background = 'rgba(15, 22, 14, 0.78)';
      dot.style.boxSizing = 'border-box';
      docTanEl.appendChild(dot);
      docTanDots.push(dot);
    }
    const comboEl = document.createElement('div');
    comboEl.dataset.testid = 'nametag-combo';
    comboEl.style.display = 'none';
    comboEl.style.fontFamily = 'var(--font-body, "Be Vietnam Pro", system-ui, sans-serif)';
    comboEl.style.fontWeight = '600';
    comboEl.style.fontSize = '10px';
    comboEl.style.color = '#fb923c';
    comboEl.style.webkitTextStroke = '0px';
    comboEl.style.paintOrder = 'normal';
    comboEl.style.textShadow = NAMETAG_OUTLINE_SHADOW;
    comboEl.style.whiteSpace = 'nowrap';
    const statusEl = document.createElement('div');
    statusEl.dataset.testid = 'nametag-status';
    statusEl.style.display = 'none';
    statusEl.style.fontFamily = 'var(--font-body, "Be Vietnam Pro", system-ui, sans-serif)';
    statusEl.style.fontWeight = '700';
    statusEl.style.fontSize = '10px';
    statusEl.style.lineHeight = '1.1';
    statusEl.style.padding = '1px 5px';
    statusEl.style.borderRadius = '999px';
    statusEl.style.background = 'rgba(12, 14, 22, 0.8)';
    statusEl.style.border = '1px solid rgba(255, 255, 255, 0.18)';
    statusEl.style.textShadow = NAMETAG_OUTLINE_SHADOW;
    statusEl.style.whiteSpace = 'nowrap';
    const levelEl = document.createElement('span');
    levelEl.dataset.testid = 'nametag-level';
    levelEl.style.display = 'none';
    levelEl.style.padding = '0 4px';
    levelEl.style.minWidth = '16px';
    levelEl.style.textAlign = 'center';
    levelEl.style.borderRadius = '4px';
    levelEl.style.border = '1px solid #fbbf24';
    levelEl.style.background = 'rgba(61, 42, 12, 0.92)';
    levelEl.style.color = '#fde68a';
    levelEl.style.fontWeight = '800';
    levelEl.style.lineHeight = '1.15';
    levelEl.style.textShadow = NAMETAG_OUTLINE_SHADOW;
    const nameRowEl = document.createElement('div');
    nameRowEl.style.display = 'flex';
    nameRowEl.style.alignItems = 'center';
    nameRowEl.style.justifyContent = 'center';
    nameRowEl.style.gap = '3px';
    nameRowEl.append(levelEl, nameEl);
    el.append(statusEl, comboEl, nameRowEl, hpBarEl, nhietDanEl, docTanEl);
    nametagPoolEl.appendChild(el);
    nametagNodes.push({
      lastStaticKey: '',
      lastTransform: '',
      lastOpacity: '1',
      lastZIndex: '2',
      root: el,
      nameEl,
      levelEl,
      hpBarEl,
      hpFillEl,
      virtualHpEl,
      shieldEl,
      nhietDanEl,
      nhietDanDots,
      docTanEl,
      docTanDots,
      comboEl,
      statusEl,
    });
  }

  // 2. Floating Damage Popup Pool (zIndex 2, above nametags)
  const popupPoolEl = document.createElement('div');
  popupPoolEl.dataset.testid = 'combat-popup-pool';
  popupPoolEl.style.position = 'absolute';
  popupPoolEl.style.inset = '0';
  popupPoolEl.style.zIndex = '2';
  root.appendChild(popupPoolEl);

  const popupNodes: PopupSlotDom[] = [];
  for (let i = 0; i < popupPoolSize; i += 1) {
    const el = document.createElement('div');
    el.style.position = 'absolute';
    el.style.left = '0';
    el.style.top = '0';
    el.style.display = 'none';
    el.style.fontWeight = '900';
    el.style.lineHeight = '1.05';
    el.style.textAlign = 'center';
    el.style.whiteSpace = 'nowrap';
    el.style.webkitTextStroke = '3px #140804';
    el.style.paintOrder = 'stroke fill';
    el.style.willChange = 'transform, opacity';
    el.style.fontVariantNumeric = 'tabular-nums';

    const prefixEl = document.createElement('div');
    prefixEl.style.fontSize = '14px';
    prefixEl.style.fontWeight = '900';
    prefixEl.style.letterSpacing = '0.04em';
    prefixEl.style.color = '#fde047';
    prefixEl.style.display = 'none';

    const rowEl = document.createElement('div');
    rowEl.style.display = 'inline-flex';
    rowEl.style.alignItems = 'baseline';
    rowEl.style.justifyContent = 'center';
    rowEl.style.gap = '3px';

    const valueEl = document.createElement('span');
    const badgeEl = document.createElement('span');
    badgeEl.style.fontSize = '0.45em';
    badgeEl.style.fontWeight = '900';
    badgeEl.style.color = '#fef08a';
    badgeEl.style.display = 'none';

    rowEl.append(valueEl, badgeEl);
    el.append(prefixEl, rowEl);
    popupPoolEl.appendChild(el);
    popupNodes.push({ root: el, prefixEl, valueEl, badgeEl });
  }

  // 3. Round KO Banner
  const bannerBox = document.createElement('div');
  bannerBox.dataset.testid = 'round-banner';
  bannerBox.style.position = 'absolute';
  bannerBox.style.left = '50%';
  bannerBox.style.top = '19%';
  bannerBox.style.transform = 'translate(-50%, -50%)';
  bannerBox.style.zIndex = '3';
  bannerBox.style.display = 'none';
  bannerBox.style.textAlign = 'center';
  bannerBox.style.padding = '14px 36px';
  bannerBox.style.borderRadius = '14px';
  bannerBox.style.background =
    'radial-gradient(ellipse at center, rgba(12, 16, 28, 0.84) 0%, rgba(12, 16, 28, 0.56) 72%, rgba(12, 16, 28, 0) 100%)';

  const bannerTitle = document.createElement('div');
  bannerTitle.style.fontSize = '52px';
  bannerTitle.style.fontWeight = '900';
  bannerTitle.style.letterSpacing = '0.03em';
  bannerTitle.style.lineHeight = '1.08';
  bannerTitle.style.textShadow =
    '-3px 0 4px #090604, 3px 0 4px #090604, 0 -3px 4px #090604, 0 3px 4px #090604, 0 6px 20px rgba(0,0,0,0.9)';

  const bannerSubtitle = document.createElement('div');
  bannerSubtitle.style.marginTop = '6px';
  bannerSubtitle.style.fontSize = '24px';
  bannerSubtitle.style.fontWeight = '800';
  bannerSubtitle.style.color = '#f8fafc';
  bannerSubtitle.style.textShadow = DARK_OUTLINE_SHADOW;

  bannerBox.append(bannerTitle, bannerSubtitle);
  root.appendChild(bannerBox);
  parent.appendChild(root);

  const projVec = new THREE.Vector3();
  const worldVec = new THREE.Vector3();
  const nametagHitRects: NametagHitRect[] = [];
  const visibleNametagOrder: number[] = [];
  const tagLefts = new Float32Array(nametagPoolSize);
  const tagRights = new Float32Array(nametagPoolSize);
  const tagTops = new Float32Array(nametagPoolSize);
  const tagBottoms = new Float32Array(nametagPoolSize);
  const tagPriorities = new Uint8Array(nametagPoolSize);

  return {
    onTickEvents(events: readonly SimEvent[], world: World, getFighterPos: FighterPosResolver): void {
      feedCombatOverlayEvents(state, events, world, getFighterPos);
    },
    syncNametags(
      world: Pick<World, 'fighters'> & Partial<Pick<World, 'minions' | 'structures' | 'config' | 'bosses'>>,
      getFighterPos: FighterPosResolver,
      playerId: number = 0,
      hoveredFighterId: number | null = null
    ): void {
      syncNametagPoolState(state, world, getFighterPos, playerId, hoveredFighterId);
    },
    getOpponentNametagRects(): readonly NametagHitRect[] {
      nametagHitRects.length = 0;
      for (let i = 0; i < state.nametags.length; i += 1) {
        const tag = state.nametags[i]!;
        const dom = nametagNodes[i]!;
        if (!tag.active || tag.isAlly || !tag.visibleOnScreen) continue;
        if (typeof dom.root.getBoundingClientRect === 'function') {
          const r = dom.root.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            nametagHitRects.push({
              fighterId: tag.fighterId,
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
              depth: tag.depth,
            });
            continue;
          }
        }
        nametagHitRects.push(
          computeNametagScreenRect(
            tag.fighterId,
            tag.screenX,
            tag.screenY,
            tag.fontSizePx,
            tag.name,
            tag.alwaysShowHp === true,
            tag.depth
          )
        );
      }
      return nametagHitRects;
    },
    update(
      camera: THREE.Camera,
      deltaSeconds: number,
      viewportWidth: number = window.innerWidth || 1280,
      viewportHeight: number = window.innerHeight || 720
    ): void {
      advanceCombatOverlayState(state, deltaSeconds);
      const ui = document.documentElement?.classList.contains('touch-ui')
        ? touchOverlayScale(viewportWidth, viewportHeight)
        : null;
      const tagScale = ui?.tag ?? 1;
      const tagScaleCss = !ui ? '' : ` scale(${ui.tag.toFixed(3)})`;

      let activeSlotsCount = 0;
      for (let i = 0; i < state.nametags.length; i += 1) {
        if (state.nametags[i]!.active) activeSlotsCount += 1;
      }

      let nametagVisible = 0;
      visibleNametagOrder.length = 0;
      for (let i = 0; i < state.nametags.length; i += 1) {
        const tag = state.nametags[i]!;
        const dom = nametagNodes[i]!;
        if (!tag.active) {
          tag.visibleOnScreen = false;
          if (dom.root.style.display !== 'none') {
            dom.root.style.display = 'none';
          }
          if (dom.lastStaticKey !== '') {
            dom.lastStaticKey = '';
            dom.root.dataset.hovered = 'false';
            applyNametagSelectionStyle(dom, false, false, false);
          }
          continue;
        }

        worldVec.set(tag.worldX, tag.worldY, tag.worldZ);
        const dist = camera.position.distanceTo(worldVec);
        projVec.copy(worldVec).project(camera);

        const isPriority = tag.fighterId === state.localPlayerId || tag.isSelected || tag.isHovered || tag.isBoss === true;
        const exemptFromFarHide =
          isPriority || (tag.isAlly && tag.distToLocal <= NAMETAG_NEARBY_ALLY_DIST_M);
        const maxBossDist = 62;
        const tooFar =
          tag.isBoss === true
            ? dist > maxBossDist
            : !state.isTamLoMode && activeSlotsCount > 2 && dist > NAMETAG_FAR_HIDE_DIST_M && !exemptFromFarHide;

        if (
          tooFar ||
          projVec.z < -1 ||
          projVec.z > 1 ||
          (state.nametags.length > NAMETAG_POOL_SIZE && (Math.abs(projVec.x) > 1.18 || Math.abs(projVec.y) > 1.18))
        ) {
          tag.visibleOnScreen = false;
          if (dom.root.style.display !== 'none') {
            dom.root.style.display = 'none';
          }
          if (dom.lastStaticKey !== '') {
            dom.lastStaticKey = '';
            dom.root.dataset.hovered = 'false';
            applyNametagSelectionStyle(dom, false, false, false);
          }
          continue;
        }

        nametagVisible += 1;
        const fontSize = computeNametagFontSizePx(dist);
        const screenX = (projVec.x * 0.5 + 0.5) * viewportWidth;
        const screenY = (-projVec.y * 0.5 + 0.5) * viewportHeight;
        const snapX = Math.round(screenX);
        const snapY = Math.round(screenY);

        tag.visibleOnScreen = true;
        tag.screenX = snapX;
        tag.screenY = snapY;
        tag.fontSizePx = fontSize;
        tag.depth = dist;

        const showHp = tag.alwaysShowHp === true;
        const showNd = tag.nhietDan !== undefined;
        const showDt = tag.docTan !== undefined;
        const estW = Math.max(showHp ? 68 : 46, Math.ceil(tag.name.length * fontSize * 0.62 + 14));
        const estH = Math.ceil(fontSize * 1.15 + (showHp ? 14 : 7) + (showNd || showDt ? 8 : 0));
        tagLefts[i] = snapX - estW * 0.5 * tagScale;
        tagRights[i] = snapX + estW * 0.5 * tagScale;
        tagTops[i] = snapY - estH * tagScale;
        tagBottoms[i] = snapY;
        tagPriorities[i] = isPriority ? 1 : 0;
        visibleNametagOrder.push(i);

        if (dom.root.style.display !== 'flex') {
          dom.root.style.display = 'flex';
        }
        const transform = `translate(${snapX}px, ${snapY}px) translate(-50%, -100%)${tagScaleCss}`;
        if (transform !== dom.lastTransform) {
          dom.lastTransform = transform;
          dom.root.style.transform = transform;
        }

        if (showHp) {
          if (dom.hpBarEl.style.display !== 'block') {
            dom.hpBarEl.style.display = 'block';
          }
          // 83: Hero overhead HP bar width scales proportionally to maxHp (boss bars stay default 68px).
          const barWidth = `${tag.isBoss ? NAMETAG_BASE_HP_BAR_PX : computeHeroHpBarWidthPx(tag.maxHp)}px`;
          if (dom.hpBarEl.style.width !== barWidth) {
            dom.hpBarEl.style.width = barWidth;
          }
          const hpFrac = Math.max(0, Math.min(1, tag.hpRatio));
          const hpWidth = `${(hpFrac * 100).toFixed(1)}%`;
          if (dom.hpFillEl.style.width !== hpWidth) {
            dom.hpFillEl.style.width = hpWidth;
          }
          const vHpRatio = tag.virtualHpRatio ?? 0;
          const vHpDisplay = vHpRatio > 0 ? 'block' : 'none';
          if (dom.virtualHpEl.style.display !== vHpDisplay) dom.virtualHpEl.style.display = vHpDisplay;
          if (vHpRatio > 0) {
            const vLeft = `${(hpFrac * 100).toFixed(1)}%`;
            const vWidth = `${(Math.min(1 - hpFrac, vHpRatio) * 100).toFixed(1)}%`;
            if (dom.virtualHpEl.style.left !== vLeft) dom.virtualHpEl.style.left = vLeft;
            if (dom.virtualHpEl.style.width !== vWidth) dom.virtualHpEl.style.width = vWidth;
          }
          const shieldRatio = tag.shieldRatio ?? 0;
          const shieldDisplay = shieldRatio > 0 ? 'block' : 'none';
          if (dom.shieldEl.style.display !== shieldDisplay) dom.shieldEl.style.display = shieldDisplay;
          const shieldWidth = `${(shieldRatio * 100).toFixed(1)}%`;
          if (dom.shieldEl.style.width !== shieldWidth) dom.shieldEl.style.width = shieldWidth;
          const isSelf = !tag.isBoss && tag.fighterId === state.viewerPlayerId;
          const role = isSelf ? 'self' : tag.isAlly ? 'ally' : 'enemy';
          if (dom.hpBarEl.dataset.role !== role) {
            dom.hpBarEl.dataset.role = role;
          }
          // 26b: Tam Lộ colours by faction (Blue = blue, Red = red); other modes stay ally blue / enemy red.
          const hpGrad =
            TEAM_BAR_GRADIENT[
              pickTeamBarColor({
                mode: state.isTamLoMode ? 'tamLo' : undefined,
                teamId: tag.teamId ?? 0,
                isAlly: tag.isAlly,
                isSelf,
              })
            ];
          if (dom.hpFillEl.style.background !== hpGrad) {
            dom.hpFillEl.style.background = hpGrad;
          }
        } else if (dom.hpBarEl.style.display !== 'none') {
          dom.hpBarEl.style.display = 'none';
        }

        // Everything below only changes on events (name/team/target/zoom/combo/status), not per frame.
        const hx = tag.hoiXuan ? 1 : 0;
        const sn = tag.suyNhuoc ? 1 : 0;
        const fxb = tag.fxBits ?? 0;
        const isBoss = tag.isBoss === true;
        const teamFlag = tag.teamId ?? 0;
        const nd = tag.nhietDan ?? -1;
        const dtCount = tag.docTan ?? -1;
        const dtCharge = tag.docTanCharge ?? -1;
        const staticKey = `${tag.fighterId}|${tag.isAlly ? 1 : 0}${tag.isSelected ? 1 : 0}${tag.isHovered ? 1 : 0}${isBoss ? 1 : 0}${teamFlag}|${fontSize}|${tag.name}|${tag.combo}|${hx}${sn}|${fxb}|${tag.level ?? 0}|${nd}|${dtCount}:${dtCharge}`;
        if (staticKey === dom.lastStaticKey) continue;
        dom.lastStaticKey = staticKey;

        if (nd >= 0) {
          dom.nhietDanEl.style.display = 'flex';
          dom.nhietDanEl.dataset.count = String(nd);
          for (let d = 0; d < dom.nhietDanDots.length; d += 1) {
            const dot = dom.nhietDanDots[d]!;
            const lit = d < nd;
            dot.dataset.lit = lit ? '1' : '0';
            dot.style.background = lit
              ? 'radial-gradient(circle at 35% 35%, #fef08a 0%, #f97316 55%, #dc2626 100%)'
              : 'rgba(15, 18, 24, 0.72)';
            dot.style.boxShadow = lit ? '0 0 4px rgba(249, 115, 22, 0.95)' : 'none';
          }
        } else if (dom.nhietDanEl.style.display !== 'none') {
          dom.nhietDanEl.style.display = 'none';
          dom.nhietDanEl.dataset.count = '0';
        }

        if (dtCount >= 0) {
          dom.docTanEl.style.display = 'flex';
          dom.docTanEl.dataset.count = String(dtCount);
          dom.docTanEl.dataset.charge = String(Math.max(0, dtCharge));
          for (let d = 0; d < dom.docTanDots.length; d += 1) {
            const dot = dom.docTanDots[d]!;
            const lit = d < dtCount;
            const charging = d === dtCount && dtCount < DOC_TAN_MAX && dtCharge > 0;
            const pct = charging ? dtCharge * 5 : lit ? 100 : 0;
            dot.dataset.lit = lit ? '1' : '0';
            dot.dataset.progress = String(charging ? dtCharge : lit ? 20 : 0);
            dot.style.background = lit
              ? 'radial-gradient(circle at 35% 35%, #ecfccb 0%, #84cc16 60%, #365314 100%)'
              : charging
                ? `linear-gradient(to top, #84cc16 ${pct}%, rgba(15, 22, 14, 0.78) ${pct}%)`
                : 'rgba(15, 22, 14, 0.78)';
            dot.style.borderColor = lit || charging ? 'rgba(217, 249, 157, 0.95)' : 'rgba(132, 204, 22, 0.45)';
            dot.style.boxShadow = lit ? '0 0 4px rgba(132, 204, 22, 0.9)' : 'none';
          }
        } else if (dom.docTanEl.style.display !== 'none') {
          dom.docTanEl.style.display = 'none';
          dom.docTanEl.dataset.count = '0';
          dom.docTanEl.dataset.charge = '0';
        }

        dom.root.dataset.fighterId = String(tag.fighterId);
        dom.root.dataset.ally = tag.isAlly ? 'true' : 'false';
        dom.root.dataset.boss = isBoss ? 'true' : 'false';
        dom.root.dataset.hovered = tag.isHovered ? 'true' : 'false';
        dom.root.dataset.fontPx = String(fontSize);

        if (hx || sn || fxb) {
          const badges: string[] = [];
          if (hx) badges.push(`+${t('status.hoiXuan')}`);
          if (sn) badges.push(`-${t('status.suyNhuoc')}`);
          if (fxb & 1) badges.push(`-${t('status.camDuoc')}`);
          if (fxb & 2) badges.push(`-${t('status.phaKhi')}`);
          if (fxb & 4) badges.push(`-${t('status.phaThe')}`);
          if (fxb & 8) badges.push(`-${t('status.chayMau')}`);
          const badgeText = badges.join(' · ');
          dom.statusEl.style.display = 'block';
          dom.statusEl.style.color = fxb ? '#fca5a5' : sn && !hx ? '#d8b4fe' : hx && !sn ? '#6ee7b7' : '#fde68a';
          dom.statusEl.style.borderColor = fxb ? 'rgba(248, 113, 113, 0.5)' : sn && !hx ? 'rgba(192, 132, 252, 0.5)' : 'rgba(52, 211, 153, 0.5)';
          if (dom.statusEl.textContent !== badgeText) dom.statusEl.textContent = badgeText;
        } else if (dom.statusEl.style.display !== 'none') {
          dom.statusEl.style.display = 'none';
        }

        if (tag.combo > 0) {
          const ct = t('combat.combo', { count: tag.combo });
          dom.comboEl.style.display = 'block';
          if (dom.comboEl.textContent !== ct) dom.comboEl.textContent = ct;
        } else if (dom.comboEl.style.display !== 'none') {
          dom.comboEl.style.display = 'none';
        }
        if (dom.nameEl.textContent !== tag.name) {
          dom.nameEl.textContent = tag.name;
        }
        if (tag.level !== undefined && tag.level > 0) {
          const lt = String(tag.level);
          if (dom.levelEl.textContent !== lt) dom.levelEl.textContent = lt;
          dom.levelEl.style.display = 'inline-block';
          dom.levelEl.style.fontSize = `${Math.max(9, fontSize - 2)}px`;
        } else if (dom.levelEl.style.display !== 'none') {
          dom.levelEl.style.display = 'none';
        }
        dom.nameEl.style.fontSize = `${isBoss ? fontSize + 2 : fontSize}px`;
        if (tag.isHovered) {
          dom.nameEl.style.color = NAMETAG_HOVER_TEXT_COLOR;
          dom.nameEl.style.textShadow = NAMETAG_HOVER_SHADOW;
        } else if (tag.isSelected) {
          dom.nameEl.style.color = NAMETAG_SELECTED_TEXT_COLOR;
          dom.nameEl.style.textShadow = NAMETAG_SELECTED_SHADOW;
        } else if (isBoss) {
          dom.nameEl.style.color = teamFlag === 0 ? '#7dd3fc' : '#fca5a5';
          dom.nameEl.style.textShadow = NAMETAG_OUTLINE_SHADOW;
        } else if (state.isTamLoMode ? teamFlag === 0 : tag.isAlly) {
          dom.nameEl.style.color = NAMETAG_ALLY_TEXT_COLOR;
          dom.nameEl.style.textShadow = NAMETAG_OUTLINE_SHADOW;
        } else {
          dom.nameEl.style.color = NAMETAG_ENEMY_TEXT_COLOR;
          dom.nameEl.style.textShadow = NAMETAG_OUTLINE_SHADOW;
        }
        dom.nameEl.style.filter = 'none';
        applyNametagSelectionStyle(dom, !tag.isAlly && tag.isSelected, isBoss || state.isTamLoMode ? teamFlag === 0 : tag.isAlly, !tag.isAlly && tag.isHovered);
      }

      if (visibleNametagOrder.length > 1) {
        visibleNametagOrder.sort((a, b) => {
          const pa = tagPriorities[a]!;
          const pb = tagPriorities[b]!;
          if (pa !== pb) return pb - pa;
          return state.nametags[a]!.depth - state.nametags[b]!.depth;
        });
        const overlapPad = 2;
        for (let k = 0; k < visibleNametagOrder.length; k += 1) {
          const idx = visibleNametagOrder[k]!;
          const dom = nametagNodes[idx]!;
          const isPrio = tagPriorities[idx] === 1;
          let overlaps = 0;
          if (!isPrio) {
            const l = tagLefts[idx]! - overlapPad;
            const r = tagRights[idx]! + overlapPad;
            const top = tagTops[idx]! - overlapPad;
            const b = tagBottoms[idx]! + overlapPad;
            for (let m = 0; m < k; m += 1) {
              const prevIdx = visibleNametagOrder[m]!;
              if (
                r > tagLefts[prevIdx]! &&
                l < tagRights[prevIdx]! &&
                b > tagTops[prevIdx]! &&
                top < tagBottoms[prevIdx]!
              ) {
                overlaps += 1;
                if (overlaps >= 2) break;
              }
            }
          }
          const opacityStr = isPrio || overlaps === 0 ? '1' : overlaps === 1 ? '0.55' : '0.22';
          const zIndexStr = isPrio ? '4' : overlaps === 0 ? '2' : '1';
          if (dom.lastOpacity !== opacityStr) {
            dom.lastOpacity = opacityStr;
            dom.root.style.opacity = opacityStr;
          }
          if (dom.lastZIndex !== zIndexStr) {
            dom.lastZIndex = zIndexStr;
            dom.root.style.zIndex = zIndexStr;
          }
        }
      } else if (visibleNametagOrder.length === 1) {
        const idx = visibleNametagOrder[0]!;
        const dom = nametagNodes[idx]!;
        if (dom.lastOpacity !== '1') {
          dom.lastOpacity = '1';
          dom.root.style.opacity = '1';
        }
        const zIndexStr = tagPriorities[idx] === 1 ? '4' : '2';
        if (dom.lastZIndex !== zIndexStr) {
          dom.lastZIndex = zIndexStr;
          dom.root.style.zIndex = zIndexStr;
        }
      }

      let activeCount = 0;
      let damageVisible = 0;
      let kepVisible = 0;
      let releaseVisible = 0;
      let kepLostVisible = 0;

      for (let i = 0; i < state.slots.length; i += 1) {
        const slot = state.slots[i]!;
        const dom = popupNodes[i]!;
        if (!slot.active) {
          if (dom.root.style.display !== 'none') {
            dom.root.style.display = 'none';
          }
          continue;
        }

        if (slot.targetId !== null && state.fogHiddenIds.has(slot.targetId)) {
          // 16ap: the unit this number floats over slipped into the fog (or was never visible): do not draw it.
          if (dom.root.style.display !== 'none') dom.root.style.display = 'none';
          continue;
        }
        activeCount += 1;
        if (slot.kind === 'kep') kepVisible += 1;
        if (slot.kind === 'release') releaseVisible += 1;
        if (slot.kind === 'kepLost') kepLostVisible += 1;
        if (slot.kind === 'damage' || slot.kind === 'proc' || slot.kind === 'heal' || slot.kind === 'release') {
          damageVisible += 1;
        }

        const { riseY, scale, opacity } = evalSlotVisual(slot);
        projVec.set(slot.worldX, riseY, slot.worldZ).project(camera);

        if (
          projVec.z < -1 ||
          projVec.z > 1 ||
          (state.nametags.length > NAMETAG_POOL_SIZE && (Math.abs(projVec.x) > 1.18 || Math.abs(projVec.y) > 1.18))
        ) {
          dom.root.style.display = 'none';
          continue;
        }

        const shakeAmp = slot.kind === 'release' ? Math.max(0, 1 - slot.age / 0.28) : 0;
        const shakeX = shakeAmp > 0 ? Math.sin(slot.age * 84) * 3.5 * shakeAmp : 0;
        const shakeY = shakeAmp > 0 ? Math.cos(slot.age * 102) * 2.5 * shakeAmp : 0;

        const screenX = (projVec.x * 0.5 + 0.5) * viewportWidth + slot.offsetPxX + shakeX;
        const screenY = (-projVec.y * 0.5 + 0.5) * viewportHeight - slot.stackPushPxY + shakeY;

        dom.root.style.display = 'block';
        dom.root.style.zIndex = String(slot.ownEmphasis === 2 ? 100 : slot.ownEmphasis === 1 ? 50 + slot.priority : slot.priority * 4);
        dom.root.dataset.kind = slot.kind;
        dom.root.dataset.multiplier = String(slot.multiplier);
        dom.root.dataset.screenX = screenX.toFixed(1);
        dom.root.dataset.screenY = screenY.toFixed(1);

        if (slot.critPrefix) {
          dom.prefixEl.style.display = 'block';
          if (dom.prefixEl.textContent !== slot.critPrefix) {
            dom.prefixEl.textContent = slot.critPrefix;
          }
        } else if (dom.prefixEl.style.display !== 'none') {
          dom.prefixEl.style.display = 'none';
        }

        if (dom.valueEl.textContent !== slot.text) {
          dom.valueEl.textContent = slot.text;
        }

        if (slot.badgeText) {
          dom.badgeEl.style.display = 'inline';
          if (dom.badgeEl.textContent !== slot.badgeText) {
            dom.badgeEl.textContent = slot.badgeText;
          }
        } else if (dom.badgeEl.style.display !== 'none') {
          dom.badgeEl.style.display = 'none';
        }

        dom.root.style.color = slot.color;
        dom.root.style.fontSize = `${slot.fontSizePx}px`;
        dom.root.style.fontWeight = slot.strokeCss === '0px' ? '800' : '900';
        dom.root.style.webkitTextStroke = slot.strokeCss;
        dom.root.style.paintOrder = slot.strokeCss === '0px' ? 'normal' : 'stroke fill';
        (dom.root.style as unknown as Record<string, string>).webkitFontSmoothing = 'antialiased';
        dom.root.style.textShadow = slot.textShadow;
        dom.root.style.opacity = opacity.toFixed(3);
        dom.root.style.transform = `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0) translate(-50%, -100%) scale(${(ui ? scale * touchPopupFactor(slot.fontSizePx, viewportWidth, viewportHeight) : scale).toFixed(3)})`;
      }

      if (state.banner.visible) {
        const tNorm = state.banner.duration > 0 ? Math.min(1, state.banner.age / state.banner.duration) : 1;
        const popScale = tNorm < 0.12 ? 0.72 + (1.1 - 0.72) * (tNorm / 0.12) : tNorm < 0.24 ? 1.1 - 0.1 * ((tNorm - 0.12) / 0.12) : 1.0;
        const alpha = tNorm > 0.8 ? Math.max(0, 1 - (tNorm - 0.8) / 0.2) : 1.0;
        bannerBox.style.display = 'block';
        bannerBox.style.opacity = alpha.toFixed(3);
        bannerBox.style.transform = `translate(-50%, -50%) scale(${(popScale * (ui?.popup ?? 1)).toFixed(3)})`;
        bannerTitle.style.color = state.banner.accentColor;
        bannerTitle.textContent = state.banner.title;
        bannerSubtitle.textContent = state.banner.subtitle;
      } else if (bannerBox.style.display !== 'none') {
        bannerBox.style.display = 'none';
      }

      root.dataset.nametagVisible = String(nametagVisible);
      root.dataset.activeCount = String(activeCount);
      root.dataset.damageVisible = String(damageVisible);
      root.dataset.kepVisible = String(kepVisible);
      root.dataset.releaseVisible = String(releaseVisible);
      root.dataset.kepLostVisible = String(kepLostVisible);
      root.dataset.kepCombo = String(state.kepCombo);
      root.dataset.lastKepText = state.lastKepText;
      root.dataset.lastReleaseText = state.lastReleaseText;
      root.dataset.lastProcText = state.lastProcText;
      root.dataset.bannerVisible = state.banner.visible ? 'true' : 'false';
      root.dataset.bannerText = state.banner.visible
        ? `${state.banner.title} ${state.banner.subtitle}`
        : '';
    },
    getActiveCount(): number {
      let n = 0;
      for (const slot of state.slots) {
        if (slot.active) n += 1;
      }
      return n;
    },
    dispose(): void {
      root.remove();
    },
  };
}
