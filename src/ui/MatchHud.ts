import { formatOpponentDisplayName, t, tMode } from '../i18n';
import { BUFF_EYE_RADIUS, BUFF_EYE_SPEED, BUFF_EYE_TICKS } from '../sim/tamLo/jungle';
import { isActorVisibleToTeam } from '../sim/tamLo/vision';
import type { AiDifficulty, MatchMode, OpponentKind, TeamSizeOption } from '../game/flow';
import type { CharacterVariant } from '../render/character';
import { RAGE_DURATION_TICKS, SIM_TICK_RATE, TLC_TIER_POINTS, getGameSpeed, modeTicks, rageHitThresholdOf, ticksPerShownSecond } from '../sim/config';
import { getCharacter, maxShieldOf } from '../sim/characters';
import { COT_TRAN_MIN_HP, CUONG_KHI_DURATION_TICKS, getSkill, NHIET_DAN_MAX, TAM_LO_NHIET_DAN_DECAY_TICKS, DOC_TAN_CHARGE_TICKS, DOC_TAN_MAX, TANG_HINH_DURATION_TICKS } from '../sim/skills';
import { isTouchFirstDevice } from './TouchControls';
import {
  FKEY_SLOTS,
  HP_POTION_ACTION,
  NUM_SLOTS,
  SUB_SKILL_0_ACTION,
  SUB_SKILL_1_ACTION,
  WARD_ACTION,
  getHotbarStore,
  slotLabel,
  swapSlots,
  type HotbarMode,
} from '../game/hotbar';
import { createTamLoItemIcon } from './tamLoItemIcons';
import { createSubSkillIcon } from './TamLoSubSkillPicker';
import { SUB_TP_CHANNEL_TICKS, TAM_LO_SUB_SKILLS } from '../sim/tamLo/subSkills';
import { TAM_LO_POTION_ID, TAM_LO_WARD_ID } from '../sim/tamLo/items';
import type { Command, FighterState, SimEvent, World } from '../sim/types';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../sim/tamLo/mapConfig';
import { createTamLoMinimap, type TamLoMinimapHandle } from './TamLoMinimap';
import { createTamLoBuffBar, type TamLoBuffBarHandle } from './tamLoBuffBar';
import { tamLoRecallProgress } from '../render/tamLoRecallChannel';
import { createTamLoRoster, type TamLoRosterHandle } from './TamLoRoster';
import { createTamLoShop, type TamLoShopHandle } from './TamLoShop';
import { createTamLoFeedTracker, type TamLoFeedRow } from './tamLoKillFeed';
import { buildTamLoFeedRowEl } from './tamLoKillFeedDom';
import {
  resolveTargetPortraitUrl,
  type ObjectPortraitMap,
  type TargetPortraitRef,
} from '../render/portraits/objectPortraitKeys';
import { TAM_LO_MAX_LEVEL, TAM_LO_XP_THRESHOLDS } from '../sim/tamLo/levels';
import {
  compareTlcLeaderboardStats,
  createTlcFactionPanelDom,
  createTlcLeaderboardRowDom,
  syncTlcLeaderboardRowDom,
  type TlcLeaderboardRowData,
  type TlcLeaderboardRowDom,
} from './ScoreboardScreen';
import styles from './styles/ui.module.css';
import { fitCard } from './fitCard';
import {
  attachCloudCorners,
  createHpPotionSvg,
  createKepBoltSvg,
  createLockSvg,
  createSkillIcon,
} from './svgIcons';


// Per-frame HUD updates only touch the DOM when a value really changed (a same-value textContent/className
// write still invalidates layout/style, which dominated the frame time with 10 fighters).
const lastWritten = new WeakMap<object, Map<string, string>>();
function changed(el: object, key: string, value: string): boolean {
  let m = lastWritten.get(el);
  if (!m) {
    m = new Map();
    lastWritten.set(el, m);
  }
  if (m.get(key) === value) return false;
  m.set(key, value);
  return true;
}
function setText(el: Node, value: string): void {
  if (changed(el, '#text', value)) el.textContent = value;
}
function setClass(el: Element, value: string): void {
  if (changed(el, '#class', value)) el.className = value;
}
function setStyle(el: HTMLElement, prop: string, value: string): void {
  if (changed(el, `style.${prop}`, value)) (el.style as unknown as Record<string, string>)[prop] = value;
}
function setData(el: HTMLElement, key: string, value: string): void {
  if (changed(el, `data.${key}`, value)) el.dataset[key] = value;
}

const SPECTATE_ANNOUNCE: Readonly<Record<string, string>> = {
  'tamLo.announce.towerLost': 'spectate.blueTowerLost',
  'tamLo.announce.towerTaken': 'spectate.redTowerLost',
  'tamLo.announce.barracksLost': 'spectate.blueBarracksLost',
  'tamLo.announce.barracksTaken': 'spectate.redBarracksLost',
};

const HP_TRAIL_HOLD_SECONDS = 0.4;
const HP_TRAIL_DECAY_RATE = 0.72; // fraction of maxHp per second after hold
const HINT_FADE_SECONDS = 10.0;

export interface MatchHudOptions {
  readonly playerVariant: CharacterVariant;
  readonly opponentVariant: CharacterVariant;
  readonly localPlayerId?: number;
  /** 99: nobody plays; `localPlayerId` (read live) is the hero being followed. */
  readonly spectate?: boolean;
  readonly playerName?: string;
  readonly opponentKind?: OpponentKind;
  readonly aiDifficulty?: AiDifficulty;
  readonly opponentName?: string;
  readonly mode?: MatchMode;
  readonly teamSize?: TeamSizeOption;
  readonly showControlsHint?: boolean;
  readonly onMinimapMove?: (x: number, z: number) => void;
  /** 28 Tam Lộ: minimap hold-to-pan / dead click-to-look camera point (null = follow the hero again). */
  readonly onMinimapCamera?: (p: { readonly x: number; readonly z: number } | null) => void;
  /** 28 Tam Lộ: current minimap move destination ("+" marker), null when none. */
  readonly getMinimapMoveDest?: () => { readonly x: number; readonly z: number } | null;
  /** 16am Tam Lộ: shop / item commands (buy, sell, useItem) produced by the item bar and shop panel. */
  readonly onCommand?: (cmd: Command) => void;
  /** 24a Tam Lộ: the Mắt canh slot of the item bar was clicked (enter ward targeting). */
  readonly onWardAim?: () => void;
  /** 70 Tam Lộ: sub-skill hotbar slot 0 or 1 clicked. */
  readonly onSubSkill?: (slot: 0 | 1) => void;
  /** 91b Tam Lộ: directional aim skill slot clicked (e.g. Cung Thủ F2 Xuyên Vân Tiễn). */
  readonly onAimSkill?: (skillId: string) => void;
  readonly isArrowAiming?: () => boolean;
  readonly getArrowAim?: () => { readonly dx: number; readonly dz: number } | null;
  readonly onArrowAimMove?: (x: number, z: number) => void;
  readonly onArrowAimConfirm?: (x: number, z: number) => void;
}

export interface MatchHudHandle {
  mount(container: HTMLElement): void;
  setPortraits(playerUrl: string | null, opponentUrl: string | null): void;
  /** Face portrait per fighter id; the target card shows the selected target's own portrait. */
  setFighterPortraits(map: ReadonlyMap<number, string | null>): void;
  /** 18c: minion / structure portraits (rendered from their own models); keys from `objectPortraitKeys`. */
  setObjectPortraits(map: ObjectPortraitMap): void;
  setPaused?(paused: boolean): void;
  showNotice?(text: string, durationSec?: number): void;
  onTickEvents(events: readonly SimEvent[], world: World): void;
  update(
    world: World,
    deltaSeconds: number,
    firstMatchElapsedSeconds: number,
    spectatingName?: string | null,
    spectatedFighterId?: number | null
  ): void;
  unmount(): void;
}

interface FighterHudEls {
  readonly root: HTMLDivElement;
  readonly portraitBox: HTMLDivElement;
  readonly nameEl: HTMLDivElement;
  /** Target card only: second line (character · team). */
  readonly subEl: HTMLDivElement | null;
  readonly hpMainFill: HTMLDivElement;
  readonly hpTrailFill: HTMLDivElement;
  readonly hpText: HTMLSpanElement;
  /** 16r: thin Khiên Khí bar along the bottom edge of the HP bar (hidden when the fighter has no shield). */
  readonly shieldFill: HTMLDivElement;
  /** 91b: pale yellow continuation bar for Quyền Sư F4 Cương Khí Hộ Thân virtual HP. */
  readonly virtualHpFill: HTMLDivElement;
  readonly mpWrap: HTMLDivElement;
  readonly mpMainFill: HTMLDivElement;
  readonly mpText: HTMLSpanElement;
  readonly rageWrap: HTMLDivElement | null;
  readonly rageMainFill: HTMLDivElement | null;
  readonly rageText: HTMLSpanElement | null;
  readonly kepBadge: HTMLDivElement | null;
  readonly kepLabel: HTMLDivElement | null;
  readonly kepSubLabel: HTMLDivElement | null;
  readonly kepTimerFill: HTMLDivElement | null;
  /** 16ak Tam Lộ (player card only): level badge + thin XP bar row, hidden outside Tam Lộ. */
  readonly xpRow: HTMLDivElement | null;
  readonly levelBadge: HTMLSpanElement | null;
  readonly xpFill: HTMLDivElement | null;
  /** 90b Thích Khách (player card only): 5 Độc tán orbs directly under the rage bar; hidden for all other heroes. */
  readonly docTanRow: HTMLDivElement | null;
  readonly docTanOrbs: readonly HTMLDivElement[];
  readonly docTanFills: readonly HTMLDivElement[];
  lastHp: number;
  trailHp: number;
  trailHoldTimer: number;
}

function createFighterHudCard(
  label: string,
  variant: CharacterVariant,
  isOpponent: boolean
): FighterHudEls {
  const root = document.createElement('div');
  setClass(root, `${styles.fighterFrame ?? ''} ${isOpponent ? (styles.fighterFrameRight ?? '') : ''}`);
  setData(root, 'testid', isOpponent ? 'hud-opponent-frame' : 'hud-player-frame');

  const portraitBox = document.createElement('div');
  setClass(portraitBox, `${styles.portraitBox ?? ''} ${variant === 'crimson' ? (styles.portraitCrimson ?? '') : ''}`);
  setData(portraitBox, 'testid', isOpponent ? 'hud-opponent-portrait' : 'hud-player-portrait');
  // 18c: no placeholder icon - the frame stays empty (team border only) until the object's own portrait is ready.

  const barsCol = document.createElement('div');
  setClass(barsCol, styles.barsCol ?? '');

  const nameEl = document.createElement('div');
  setClass(nameEl, styles.fighterName ?? '');
  setData(nameEl, 'testid', isOpponent ? 'hud-opponent-name' : 'hud-player-name');
  setText(nameEl, label);

  // HP Bar with delayed damage trail
  const hpWrap = document.createElement('div');
  setClass(hpWrap, styles.barWrap ?? '');
  const hpTrailFill = document.createElement('div');
  setClass(hpTrailFill, `${styles.hpTrailFill ?? ''} ${isOpponent ? (styles.hpTrailFillRight ?? '') : ''}`);
  setData(hpTrailFill, 'testid', isOpponent ? 'hud-p2-hp-trail' : 'hud-p1-hp-trail');

  const hpMainFill = document.createElement('div');
  setClass(hpMainFill, `${styles.hpMainFill ?? ''} ${isOpponent ? (styles.hpMainFillRight ?? '') : ''}`);
  setData(hpMainFill, 'testid', isOpponent ? 'hud-p2-hp-fill' : 'hud-p1-hp-fill');

  const hpText = document.createElement('span');
  setClass(hpText, styles.barText ?? '');
  setData(hpText, 'testid', isOpponent ? 'hud-p2-hp-text' : 'hud-p1-hp-text');
  setText(hpText, `${t('hud.hp')}: 1000/1000`);
  const virtualHpFill = document.createElement('div');
  setData(virtualHpFill, 'testid', isOpponent ? 'hud-p2-virtual-hp-fill' : 'hud-p1-virtual-hp-fill');
  virtualHpFill.title = t('hud.virtualHp');
  virtualHpFill.style.cssText =
    'position:absolute;top:0;bottom:0;left:0%;width:0%;display:none;pointer-events:none;' +
    'background:linear-gradient(90deg,#fde047 0%,#fef9c3 100%);';
  const shieldFill = document.createElement('div');
  setData(shieldFill, 'testid', isOpponent ? 'hud-p2-shield-fill' : 'hud-p1-shield-fill');
  shieldFill.title = t('hud.shield');
  shieldFill.style.cssText =
    'position:absolute;left:0;bottom:0;height:4px;width:0%;display:none;pointer-events:none;' +
    'background:linear-gradient(90deg,#38bdf8,#e0f2fe);box-shadow:0 0 4px rgba(56,189,248,0.8);';
  hpWrap.append(hpTrailFill, hpMainFill, virtualHpFill, hpText, shieldFill);
  hpWrap.style.position = 'relative';

  // MP Bar
  const mpWrap = document.createElement('div');
  setClass(mpWrap, `${styles.barWrap ?? ''} ${styles.barWrapMp ?? ''}`);
  const mpMainFill = document.createElement('div');
  setClass(mpMainFill, `${styles.mpMainFill ?? ''} ${isOpponent ? (styles.mpMainFillRight ?? '') : ''}`);
  setData(mpMainFill, 'testid', isOpponent ? 'hud-p2-mp-fill' : 'hud-p1-mp-fill');

  const mpText = document.createElement('span');
  setClass(mpText, `${styles.barText ?? ''} ${styles.barTextMp ?? ''}`);
  setData(mpText, 'testid', isOpponent ? 'hud-p2-mp-text' : 'hud-p1-mp-text');
  setText(mpText, `${t('hud.mp')}: 300/300`);
  mpWrap.append(mpMainFill, mpText);

  let subEl: HTMLDivElement | null = null;
  let rageWrap: HTMLDivElement | null = null;
  let rageMainFill: HTMLDivElement | null = null;
  let rageText: HTMLSpanElement | null = null;
  let xpRow: HTMLDivElement | null = null;
  let levelBadge: HTMLSpanElement | null = null;
  let xpFill: HTMLDivElement | null = null;
  let docTanRow: HTMLDivElement | null = null;
  const docTanOrbs: HTMLDivElement[] = [];
  const docTanFills: HTMLDivElement[] = [];
  if (isOpponent) {
    subEl = document.createElement('div');
    setData(subEl, 'testid', 'hud-target-sub');
    subEl.style.cssText = 'font-size:0.68rem;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 3px rgba(0,0,0,0.85);';
    const nameRow = document.createElement('div');
    setClass(nameRow, styles.targetNameRow ?? '');
    nameRow.append(subEl, nameEl);
    barsCol.append(nameRow, hpWrap, mpWrap);
  } else {
    rageWrap = document.createElement('div');
    setClass(rageWrap, `${styles.barWrap ?? ''} ${styles.barWrapRage ?? ''}`);
    setData(rageWrap, 'testid', 'hud-p1-rage-wrap');

    rageMainFill = document.createElement('div');
    setClass(rageMainFill, styles.rageMainFill ?? '');
    setData(rageMainFill, 'testid', 'hud-p1-rage-fill');
    setStyle(rageMainFill, 'width', '0.0%');

    rageText = document.createElement('span');
    setClass(rageText, `${styles.barText ?? ''} ${styles.barTextRage ?? ''}`);
    setData(rageText, 'testid', 'hud-p1-rage-text');
    setText(rageText, t('hud.ragePct', { pct: '0' }));

    rageWrap.append(rageMainFill, rageText);
    xpRow = document.createElement('div');
    setClass(xpRow, styles.tamLoXpRow ?? '');
    setData(xpRow, 'testid', 'hud-tamlo-xp-row');
    setStyle(xpRow, 'display', 'none');
    levelBadge = document.createElement('span');
    setClass(levelBadge, styles.tamLoLevelBadge ?? '');
    setData(levelBadge, 'testid', 'hud-tamlo-level');
    const xpTrack = document.createElement('div');
    setClass(xpTrack, styles.tamLoXpTrack ?? '');
    xpFill = document.createElement('div');
    setClass(xpFill, styles.tamLoXpFill ?? '');
    setData(xpFill, 'testid', 'hud-tamlo-xp-fill');
    xpTrack.appendChild(xpFill);
    xpRow.append(levelBadge, xpTrack);
    docTanRow = document.createElement('div');
    setData(docTanRow, 'testid', 'hud-doc-tan');
    docTanRow.style.cssText = 'display:none;align-items:center;gap:5px;height:0.78rem;margin-top:1px;';
    for (let i = 0; i < DOC_TAN_MAX; i += 1) {
      const orb = document.createElement('div');
      setData(orb, 'testid', `hud-doc-tan-orb-${i}`);
      setData(orb, 'state', 'empty');
      setData(orb, 'flash', '0');
      orb.style.cssText =
        'position:relative;width:11px;height:11px;border-radius:50%;box-sizing:border-box;' +
        'border:1.5px solid rgba(132,204,22,0.42);background:rgba(12,18,10,0.88);overflow:hidden;' +
        'transition:transform 0.12s ease-out;';
      const fill = document.createElement('div');
      fill.style.cssText =
        'position:absolute;left:0;right:0;bottom:0;height:0%;' +
        'background:linear-gradient(180deg,#bef264 0%,#84cc16 55%,#4d7c0f 100%);pointer-events:none;';
      orb.appendChild(fill);
      docTanRow.appendChild(orb);
      docTanOrbs.push(orb);
      docTanFills.push(fill);
    }
    barsCol.append(nameEl, hpWrap, mpWrap, rageWrap, docTanRow, xpRow);
  }
  root.append(portraitBox, barsCol);

  // Kẹp bank badge ONLY on player frame (never show opponent kẹp bank)
  let kepBadge: HTMLDivElement | null = null;
  let kepLabel: HTMLDivElement | null = null;
  let kepSubLabel: HTMLDivElement | null = null;
  let kepTimerFill: HTMLDivElement | null = null;
  if (!isOpponent) {
    kepBadge = document.createElement('div');
    setClass(kepBadge, styles.kepBankBadge ?? '');
    setData(kepBadge, 'testid', 'kep-bank-hud');
    const kepMeta = document.createElement('div');
    setClass(kepMeta, styles.kepBankMeta ?? '');
    kepLabel = document.createElement('div');
    setClass(kepLabel, styles.kepBankLabel ?? '');
    kepSubLabel = document.createElement('div');
    setClass(kepSubLabel, styles.kepBankSubLabel ?? '');
    setData(kepSubLabel, 'testid', 'kep-bank-release-hint');
    const kepTrack = document.createElement('div');
    setClass(kepTrack, styles.kepBankTrack ?? '');
    kepTimerFill = document.createElement('div');
    setClass(kepTimerFill, styles.kepBankFill ?? '');
    kepTrack.appendChild(kepTimerFill);
    kepMeta.append(kepLabel, kepSubLabel, kepTrack);
    kepBadge.append(createKepBoltSvg(), kepMeta);
    root.appendChild(kepBadge);
  }

  return {
    root,
    portraitBox,
    nameEl,
    subEl,
    hpMainFill,
    hpTrailFill,
    hpText,
    shieldFill,
    virtualHpFill,
    mpWrap,
    mpMainFill,
    mpText,
    rageWrap,
    rageMainFill,
    rageText,
    kepBadge,
    kepLabel,
    kepSubLabel,
    kepTimerFill,
    xpRow,
    levelBadge,
    xpFill,
    docTanRow,
    docTanOrbs,
    docTanFills,
    lastHp: 1000,
    trailHp: 1000,
    trailHoldTimer: 0,
  };
}

/**
 * Full Phase 6 Wuxia in-match HUD:
 * - Player portrait + delayed HP trail + MP + Kẹp bank badge
 * - Opponent portrait + delayed HP trail + MP (no Kẹp bank)
 * - Center round gems + round counter
 * - Bottom skill bar (F1 with SVG + circular cooldown sweep + low-MP dim; F2-F5 dimmed; 1 HP potion)
 * - Short controls hint pill fading after 10s
 */
/** Placeholder skill icon: short text label in a ring. */
function createSkillGlyph(label: string): HTMLSpanElement {
  const el = document.createElement('span');
  el.textContent = label.split(' ').map((w) => w[0] ?? '').join('').slice(0, 3);
  el.style.cssText =
    'display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;' +
    'border:1.2px solid #c9a24b;background:rgba(201,162,75,0.18);color:#f3dfa6;font-weight:700;font-size:9px;';
  return el;
}

export function createMatchHud(opts: MatchHudOptions): MatchHudHandle {
  let root: HTMLDivElement | null = null;
  let p1Hud: FighterHudEls | null = null;
  let p2Hud: FighterHudEls | null = null;
  let roundLabelEl: HTMLDivElement | null = null;
  let p1GemsWrap: HTMLDivElement | null = null;
  let p2GemsWrap: HTMLDivElement | null = null;
  let p1GemEls: HTMLDivElement[] = [];
  let p2GemEls: HTMLDivElement[] = [];
  let roundCenterEl: HTMLDivElement | null = null;
  let tlcCenterEl: HTMLDivElement | null = null;
  let tlcBlueScoreEl: HTMLDivElement | null = null;
  let tlcRedScoreEl: HTMLDivElement | null = null;
  let tlcTimerEl: HTMLDivElement | null = null;
  let tlcWaitEl: HTMLDivElement | null = null;
  let tlcRespawnEl: HTMLDivElement | null = null;
  let tlcKillFeedEl: HTMLDivElement | null = null;
  let tamLoMinimap: TamLoMinimapHandle | null = null;
  /** 23d: jungle buff icons under the player card. */
  let tamLoBuffBar: TamLoBuffBarHandle | null = null;
  let tamLoShop: TamLoShopHandle | null = null;
  let tamLoRoster: TamLoRosterHandle | null = null;
  let tamLoDeathEl: HTMLDivElement | null = null;
  let tamLoDeathSecEl: HTMLDivElement | null = null;
  let tamLoAlertEl: HTMLDivElement | null = null;
  let tamLoAlertTimer = 0;
  let noticeEl: HTMLDivElement | null = null;
  let noticeTimer = 0;
  let tangHinhBuffEl: HTMLDivElement | null = null;
  let tangHinhSweepEl: HTMLDivElement | null = null;
  let tangHinhSecEl: HTMLSpanElement | null = null;
  let cuongKhiBuffEl: HTMLDivElement | null = null;
  let cuongKhiSweepEl: HTMLDivElement | null = null;
  let cuongKhiSecEl: HTMLSpanElement | null = null;
  let lastDocTanCount = -1;
  let lastDocTanCharge = -1;
  let lastDocTanChar = '';
  let docTanFlashTimer = 0;
  let docTanFlashFrom = -1;
  let docTanFlashTo = -1;
  let lastDocTanFlashOn = false;
  const nexusAlertLastSec: [number, number] = [-99, -99];
  let tamLoRecallEl: HTMLDivElement | null = null;
  let tamLoRecallTextEl: HTMLDivElement | null = null;
  let tamLoRecallFillEl: HTMLDivElement | null = null;
  let tlcTabBackdrop: HTMLDivElement | null = null;
  let tlcTabCard: HTMLDivElement | null = null;
  let tlcTabHeight = -1;
  let tlcTabTimerEl: HTMLSpanElement | null = null;
  let tlcTabTitleEl: HTMLElement | null = null;
  let tlcTabScoreEls: [HTMLSpanElement | null, HTMLSpanElement | null] = [null, null];
  let tlcTabTbodies: [HTMLTableSectionElement | null, HTMLTableSectionElement | null] = [null, null];
  const tlcTabRows = new Map<number, TlcLeaderboardRowDom>();
  const tlcTabScratch: [
    Array<{ row: TlcLeaderboardRowData; dom: TlcLeaderboardRowDom }>,
    Array<{ row: TlcLeaderboardRowData; dom: TlcLeaderboardRowDom }>,
  ] = [[], []];
  let tlcTabOrderedIds: [number[], number[]] = [[], []];
  let tlcTabOpen = false;
  let tlcTabPaused = false;
  let tlcTabAccumDt = 0;
  let tlcTabLastRefreshMs = -Infinity;
  let tlcTabForceRefresh = false;
  let tlcTabRefreshCount = 0;
  let lastTlcTabTargetId: number | null = null;
  let lastWorldRef: World | null = null;
  interface KillFeedEntry {
    readonly text: string;
    readonly killerTeamId: 0 | 1;
    age: number;
    /** 16ak Tam Lộ rich line (portraits + names); `text` is then only a fallback. */
    readonly row?: TamLoFeedRow;
    fading?: boolean;
  }
  const KILL_FEED_ROW_HOLD_SEC = 6;
  const KILL_FEED_ROW_FADE_SEC = 0.8;
  const tamLoFeedTracker = createTamLoFeedTracker();
  /** Centre-screen announcements (Khai Huyết, Song Sát, ...), shown one at a time for 2s each. */
  const announceQueue: string[] = [];
  let announceTimer = 0;
  let tamLoAnnounceEl: HTMLDivElement | null = null;
  const killFeedEntries: KillFeedEntry[] = [];
  let killFeedDirty = false;

  interface HotSlot {
    id: string;
    el: HTMLDivElement;
    key: HTMLSpanElement;
    count: HTMLSpanElement;
    sweep: HTMLDivElement;
    cd: HTMLSpanElement;
    lock: HTMLDivElement;
    lockText: HTMLSpanElement;
    /** Action currently drawn (undefined = not drawn yet, null = empty). */
    shown: string | null | undefined;
  }
  const hotSlots: HotSlot[] = [];
  const hotbarStore = getHotbarStore();
  let hotCharId: string | null = null;
  let pickedSlot: string | null = null;
  let hoverSlot: string | null = null;
  /** 16r: balance set of the running match (skill tooltips follow it). */
  let hudBalance: 'v1' | 'v2' = 'v1';
  /** 23a: match mode of the running match (Tam Lộ tooltips use their own numbers). */
  let hudMode: string | undefined;
  let tipEl: HTMLDivElement | null = null;
  let tipNameEl: HTMLDivElement | null = null;
  let tipDescEl: HTMLDivElement | null = null;
  let hotbarKeyHandler: ((e: KeyboardEvent) => void) | null = null;

  /** 26b: Tam Lộ keeps its own hotbar layout (Bình Kim Sang + Mắt canh). */
  const hotMode = (): HotbarMode => (opts.mode === 'tamLo' || hudMode === 'tamLo' ? 'tamLo' : undefined);
  const subSkillIdForAction = (a: string): 'flash' | 'ghost' | 'heal' | 'barrier' | 'ignite' | 'exhaust' | 'cleanse' | 'teleport' | null => {
    const idx = a === SUB_SKILL_0_ACTION ? 0 : a === SUB_SKILL_1_ACTION ? 1 : -1;
    if (idx < 0) return null;
    const me = lastWorldRef?.fighters.find((f) => f.id === (opts.localPlayerId ?? 0));
    return me?.subSkills?.slots[idx as 0 | 1] ?? null;
  };
  const actionName = (a: string): string => {
    const subId = subSkillIdForAction(a);
    if (subId) return t(`subSkill.${subId}`);
    return a === WARD_ACTION
      ? t('item.matCanh')
      : a === HP_POTION_ACTION
        ? hotMode() === 'tamLo'
          ? t('item.binhKimSang')
          : t('hud.potionHpTitle')
        : t(`skill.${a}`);
  };
  const actionDesc = (a: string): string => {
    const subId = subSkillIdForAction(a);
    if (subId) {
      const fixKey = a === SUB_SKILL_0_ACTION ? 'F' : 'G';
      return `${t(`subSkill.${subId}.desc`)} (${fixKey})`;
    }
    return a === WARD_ACTION
      ? `${t('item.matCanh.desc')} (${t('tamLo.item.wardKey')})`
      : a === HP_POTION_ACTION && hotMode() === 'tamLo'
        ? t('item.binhKimSang.desc')
        : a === 'kinhCong' && hotCharId === 'daoKhach'
          ? t('skilldesc.kinhCong.daoKhach')
          : tMode(`skilldesc.${a}`, hudBalance, hudMode);
  };
  const refreshTip = (): void => {
    if (!tipEl || !tipNameEl || !tipDescEl) return;
    const a = hoverSlot ? hotbarStore.get(hotCharId, hotMode())[hoverSlot] : null;
    if (!a) {
      setStyle(tipEl, 'display', 'none');
      return;
    }
    setText(tipNameEl, actionName(a));
    setText(tipDescEl, actionDesc(a));
    setStyle(tipEl, 'display', 'block');
  };
  /** 26b: drag-and-drop swap source (pointer pressed on a filled slot). */
  let dragFromSlot: string | null = null;
  let suppressClickUntil = 0;
  const clearHotbarDrag = (): void => {
    dragFromSlot = null;
  };
  const swapHotSlots = (a: string, b: string): void => {
    const mode = hotMode();
    hotbarStore.set(hotCharId, swapSlots(hotbarStore.get(hotCharId, mode), a, b), mode);
  };
  const onHotSlotClick = (id: string): void => {
    if (performance.now() < suppressClickUntil) return;
    const mode = hotMode();
    const layout = hotbarStore.get(hotCharId, mode);
    if (pickedSlot === null) {
      const a = layout[id];
      // 26b/71 Tam Lộ: clicking potion / ward uses it; sub-skills follow normal skill slot pick-and-swap on left click.
      const me = lastWorldRef?.fighters.find((f) => f.id === (opts.localPlayerId ?? 0));
      const slotDef = a ? getSkill(a, mode ?? undefined) : undefined;
      if (slotDef?.minLevel !== undefined && (me?.level ?? 1) < slotDef.minLevel) {
        triggerNotice(t('skill.lockedLevel', { level: slotDef.minLevel }));
        return;
      }
      if (a === 'baoDoc' && me?.characterId === 'ninja' && (me.docTan ?? 0) <= 0) {
        triggerNotice(t('ninja.needDocTan'));
      }
      if (a === 'cotTran' && me && !me.cotTranOn && me.hp < COT_TRAN_MIN_HP) {
        triggerNotice(t('bachPhong.needHp300'));
      }
      if (mode === 'tamLo' && (a === HP_POTION_ACTION || a === WARD_ACTION)) {
        if (a === WARD_ACTION) opts.onWardAim?.();
        else if (me) opts.onCommand?.({ actor: me.id, type: 'useItem', kind: 'potion' });
      } else if (mode === 'tamLo' && a && slotDef && (slotDef.aimSkill || slotDef.heroOnly)) {
        opts.onAimSkill?.(a);
      } else if (a) pickedSlot = id;
    } else if (pickedSlot === id) {
      pickedSlot = null;
    } else {
      swapHotSlots(pickedSlot, id);
      pickedSlot = null;
    }
    refreshTip();
  };

  const triggerNotice = (text: string, durationSec = 2.0): void => {
    if (tamLoAlertEl) {
      setText(tamLoAlertEl, text);
      setStyle(tamLoAlertEl, 'display', 'block');
      tamLoAlertTimer = durationSec;
      return;
    }
    if (!root) return;
    if (!noticeEl) {
      noticeEl = document.createElement('div');
      setClass(noticeEl, styles.tamLoAlertBanner ?? '');
      setData(noticeEl, 'testid', 'hud-notice');
      root.appendChild(noticeEl);
    }
    setText(noticeEl, text);
    setStyle(noticeEl, 'display', 'block');
    noticeTimer = durationSec;
  };

  let comboEl: HTMLDivElement | null = null;
  let comboTextEl: HTMLDivElement | null = null;
  let comboFillEl: HTMLDivElement | null = null;
  let nhietDanEl: HTMLDivElement | null = null;
  let nhietDanTextEl: HTMLDivElement | null = null;
  let nhietDanFillEl: HTMLDivElement | null = null;
  let controlsHintEl: HTMLDivElement | null = null;
  let renderedMajority = 0;

  let blueRosterBox: HTMLDivElement | null = null;
  let redRosterBox: HTMLDivElement | null = null;
  let blueRosterHeader: HTMLDivElement | null = null;
  let redRosterHeader: HTMLDivElement | null = null;
  let blueRosterRowsWrap: HTMLDivElement | null = null;
  let redRosterRowsWrap: HTMLDivElement | null = null;
  let spectatingEl: HTMLDivElement | null = null;
  let freeCamHintEl: HTMLDivElement | null = null;
  /** 99: hero the player card was last filled in for (spectator only). */
  let shownWatchedId = -1;

  interface RosterRowEls {
    readonly root: HTMLDivElement;
    readonly nameEl: HTMLSpanElement;
    readonly hpTextEl: HTMLSpanElement;
    readonly hpFillEl: HTMLDivElement;
  }
  const rosterRows = new Map<number, RosterRowEls>();
  let rosterBuiltCount = -1;

  let cachedPortraitUrls: readonly [string | null, string | null] = [null, null];
  let fighterPortraits: ReadonlyMap<number, string | null> = new Map();
  let objectPortraits: ObjectPortraitMap = new Map();
  /** Fighter id whose portrait is drawn in the target card (-1 = none yet). */
  let shownTargetPortraitId = -1;

  const buildRosterRow = (f: FighterState, isBlue: boolean): RosterRowEls => {
    const row = document.createElement('div');
    setClass(row, styles.teamRosterRow ?? '');
    setData(row, 'testid', `hud-roster-row-${f.id}`);

    const top = document.createElement('div');
    setClass(top, styles.teamRosterRowName ?? '');
    const nameEl = document.createElement('span');
    setClass(nameEl, styles.teamRosterRowNameText ?? '');
    setText(nameEl, f.name);
    const hpTextEl = document.createElement('span');
    setClass(hpTextEl, styles.teamRosterRowHpText ?? '');
    setText(hpTextEl, `${f.hp}`);
    top.append(nameEl, hpTextEl);

    const track = document.createElement('div');
    setClass(track, styles.teamRosterHpTrack ?? '');
    const hpFillEl = document.createElement('div');
    hpFillEl.className = isBlue
      ? (styles.teamRosterHpFillBlue ?? '')
      : (styles.teamRosterHpFillRed ?? '');
    setStyle(hpFillEl, 'width', '100%');
    track.appendChild(hpFillEl);

    row.append(top, track);
    return { root: row, nameEl, hpTextEl, hpFillEl };
  };

  const syncTeamRosters = (
    world: World,
    selectedTargetId: number | null,
    spectatedFighterId: number | null
  ): void => {
    if (!blueRosterBox || !redRosterBox || !blueRosterRowsWrap || !redRosterRowsWrap) return;
    const showTeamRosters =
      world.config.mode !== 'theLucChien' &&
      opts.mode !== 'theLucChien' &&
      world.config.mode !== 'tamLo' &&
      opts.mode !== 'tamLo' &&
      (opts.mode === 'team' || world.fighters.length > 2);
    if (!showTeamRosters) {
      setStyle(blueRosterBox, 'display', 'none');
      setStyle(redRosterBox, 'display', 'none');
      return;
    }
    setStyle(blueRosterBox, 'display', 'flex');
    setStyle(redRosterBox, 'display', 'flex');

    if (rosterBuiltCount !== world.fighters.length) {
      rosterBuiltCount = world.fighters.length;
      rosterRows.clear();
      const bNodes: HTMLDivElement[] = [];
      const rNodes: HTMLDivElement[] = [];
      for (const f of world.fighters) {
        const isBlue = f.teamId === 0;
        const rEls = buildRosterRow(f, isBlue);
        rosterRows.set(f.id, rEls);
        if (isBlue) bNodes.push(rEls.root);
        else rNodes.push(rEls.root);
      }
      blueRosterRowsWrap.replaceChildren(...bNodes);
      redRosterRowsWrap.replaceChildren(...rNodes);
    }

    let blueAlive = 0;
    let blueTotal = 0;
    let redAlive = 0;
    let redTotal = 0;

    for (const f of world.fighters) {
      const dead = f.state === 'dead' || f.hp <= 0;
      if (f.teamId === 0) {
        blueTotal += 1;
        if (!dead) blueAlive += 1;
      } else {
        redTotal += 1;
        if (!dead) redAlive += 1;
      }
      const rEls = rosterRows.get(f.id);
      if (!rEls) continue;
      const pct = dead ? 0 : Math.max(0, Math.min(100, (f.hp / Math.max(1, f.maxHp)) * 100));
      setStyle(rEls.hpFillEl, 'width', `${pct.toFixed(1)}%`);
      setText(rEls.hpTextEl, dead ? 'KO' : String(f.hp));
      const isSelected = f.id === selectedTargetId || f.id === spectatedFighterId;
      setClass(rEls.root, `${styles.teamRosterRow ?? ''} ${dead ? (styles.teamRosterRowDead ?? '') : ''} ${isSelected ? (styles.teamRosterRowSelected ?? '') : ''}`);
      setData(rEls.root, 'dead', dead ? 'true' : 'false');
      setData(rEls.root, 'selected', isSelected ? 'true' : 'false');
    }

    if (blueRosterHeader) {
      setText(blueRosterHeader, `${t('hud.teamBlueTitle')} (${blueAlive}/${blueTotal})`);
    }
    if (redRosterHeader) {
      setText(redRosterHeader, `${t('hud.teamRedTitle')} (${redAlive}/${redTotal})`);
    }
  };

  const applyPortraitToBox = (box: HTMLDivElement, url: string | null): void => {
    if (!url) {
      box.replaceChildren();
      return;
    }
    const img = document.createElement('img');
    setClass(img, styles.portraitImg ?? '');
    img.src = url;
    img.alt = '';
    box.replaceChildren(img);
  };

  const syncGemsLayout = (majority: number): void => {
    if (!p1GemsWrap || !p2GemsWrap || renderedMajority === majority) return;
    renderedMajority = majority;
    p1GemEls = [];
    p2GemEls = [];
    const p1Nodes: HTMLDivElement[] = [];
    const p2Nodes: HTMLDivElement[] = [];
    for (let i = 0; i < majority; i += 1) {
      const g1 = document.createElement('div');
      setClass(g1, styles.roundGem ?? '');
      p1GemEls.push(g1);
      p1Nodes.push(g1);

      const g2 = document.createElement('div');
      setClass(g2, styles.roundGem ?? '');
      p2GemEls.push(g2);
      p2Nodes.push(g2);
    }
    p1GemsWrap.replaceChildren(...p1Nodes);
    p2GemsWrap.replaceChildren(...p2Nodes);
  };

  interface HudCardActor {
    readonly id: number;
    readonly name: string;
    readonly teamId: 0 | 1;
    readonly hp: number;
    readonly maxHp: number;
    readonly mp: number;
    readonly maxMp: number;
    readonly rageHits: number;
    readonly rageTicks: number;
    readonly kepBank: FighterState['kepBank'];
    readonly shield?: number;
    readonly cuongKhiAmount?: number;
    readonly characterId?: string;
    readonly tier?: FighterState['tier'];
  }

  const updateFighterCard = (
    card: FighterHudEls,
    f: HudCardActor,
    world: World,
    dt: number
  ): void => {
    const maxHp = Math.max(1, f.maxHp);
    const maxMp = Math.max(1, f.maxMp);

    if (f.hp > card.trailHp || f.hp > card.lastHp) {
      // Healed or round reset
      card.trailHp = f.hp;
      card.trailHoldTimer = 0;
    } else if (f.hp < card.lastHp) {
      // Damage taken: hold delayed bright trail for 0.4s before decaying
      card.trailHoldTimer = HP_TRAIL_HOLD_SECONDS;
    }
    card.lastHp = f.hp;

    if (card.trailHoldTimer > 0) {
      const nextHold = card.trailHoldTimer - dt;
      if (nextHold >= 0) {
        card.trailHoldTimer = nextHold;
      } else {
        card.trailHoldTimer = 0;
        const overflowDt = -nextHold;
        card.trailHp = Math.max(f.hp, card.trailHp - maxHp * HP_TRAIL_DECAY_RATE * overflowDt);
      }
    } else if (card.trailHp > f.hp) {
      card.trailHp = Math.max(f.hp, card.trailHp - maxHp * HP_TRAIL_DECAY_RATE * dt);
    }

    const ckAmt = Math.max(0, f.cuongKhiAmount ?? 0);
    const totalHpBar = Math.max(maxHp, f.hp + ckAmt);
    const hpPct = Math.max(0, Math.min(100, (f.hp / totalHpBar) * 100));
    const vHpPct = ckAmt > 0 ? Math.max(0, Math.min(100 - hpPct, (ckAmt / totalHpBar) * 100)) : 0;
    const trailPct = Math.max(hpPct, Math.min(100, (card.trailHp / totalHpBar) * 100));
    const mpPct = Math.max(0, Math.min(100, (f.mp / maxMp) * 100));

    const maxShield = f.characterId ? maxShieldOf(world.config, f.characterId, f.tier, (f.rageTicks ?? 0) > 0) : 0;
    if (maxShield > 0) {
      const shieldPct = Math.max(0, Math.min(100, ((f.shield ?? 0) / maxShield) * 100));
      setStyle(card.shieldFill, 'display', 'block');
      setStyle(card.shieldFill, 'width', `${shieldPct.toFixed(1)}%`);
    } else {
      setStyle(card.shieldFill, 'display', 'none');
    }
    if (ckAmt > 0) {
      setStyle(card.virtualHpFill, 'display', 'block');
      setStyle(card.virtualHpFill, 'left', `${hpPct.toFixed(1)}%`);
      setStyle(card.virtualHpFill, 'width', `${vHpPct.toFixed(1)}%`);
      setData(card.virtualHpFill, 'amount', String(Math.round(ckAmt)));
    } else {
      setStyle(card.virtualHpFill, 'display', 'none');
      setData(card.virtualHpFill, 'amount', '0');
    }
    setStyle(card.hpMainFill, 'width', `${hpPct.toFixed(1)}%`);
    setStyle(card.hpTrailFill, 'width', `${trailPct.toFixed(1)}%`);
    setData(card.hpTrailFill, 'trailHp', String(Math.round(card.trailHp)));
    setText(card.hpText, ckAmt > 0 ? `${t('hud.hp')}: ${f.hp}/${f.maxHp} (+${Math.round(ckAmt)})` : `${t('hud.hp')}: ${f.hp}/${f.maxHp}`);

    setStyle(card.mpMainFill, 'width', `${mpPct.toFixed(1)}%`);
    setText(card.mpText, `${t('hud.mp')}: ${f.mp}/${f.maxMp}`);

    if (card.rageWrap && card.rageMainFill && card.rageText) {
      const isRaging = f.rageTicks > 0;
      if (isRaging) {
        const ragePct = Math.max(0, Math.min(100, (f.rageTicks / modeTicks(world.config.mode, RAGE_DURATION_TICKS)) * 100));
        const sec = (Math.ceil((f.rageTicks / ticksPerShownSecond(world.config.mode)) * 10) / 10).toFixed(1);
        setClass(card.rageWrap, `${styles.barWrap ?? ''} ${styles.barWrapRage ?? ''} ${styles.barWrapRageActive ?? ''}`);
        setClass(card.rageMainFill, `${styles.rageMainFill ?? ''} ${styles.rageMainFillActive ?? ''}`);
        setStyle(card.rageMainFill, 'width', `${ragePct.toFixed(1)}%`);
        setText(card.rageText, t('hud.rageActive', { sec }));
        setData(card.rageWrap, 'raging', 'true');
        setData(card.rageWrap, 'rageHits', String(f.rageHits));
        setData(card.rageWrap, 'rageTicks', String(f.rageTicks));
        setData(card.rageWrap, 'ragePct', String(Number(ragePct.toFixed(1))));
      } else {
        const ragePct = Math.max(0, Math.min(100, (f.rageHits / rageHitThresholdOf(world.config.mode)) * 100));
        const pctLabel = String(Number(ragePct.toFixed(1)));
        setClass(card.rageWrap, `${styles.barWrap ?? ''} ${styles.barWrapRage ?? ''}`);
        setClass(card.rageMainFill, styles.rageMainFill ?? '');
        setStyle(card.rageMainFill, 'width', `${ragePct.toFixed(1)}%`);
        setText(card.rageText, t('hud.ragePct', { pct: pctLabel }));
        setData(card.rageWrap, 'raging', 'false');
        setData(card.rageWrap, 'rageHits', String(f.rageHits));
        setData(card.rageWrap, 'rageTicks', '0');
        setData(card.rageWrap, 'ragePct', pctLabel);
      }
    }

    if (card.kepBadge && card.kepLabel && card.kepSubLabel && card.kepTimerFill) {
      if (f.kepBank !== null) {
        const expireTicks = Math.max(1, world.config.kepBankExpireTicks);
        const elapsed = Math.max(0, world.tick - 1 - f.kepBank.lastKepTick);
        const remaining = Math.max(0, expireTicks - elapsed);
        const pct = Math.max(0, Math.min(100, (remaining / expireTicks) * 100));
        const isLow = remaining < world.config.tickRate * 2;
        const mult = f.kepBank.count + 1;
        setStyle(card.kepBadge, 'display', 'flex');
        setText(
          card.kepLabel,
          t('hud.kepBank', {
            count: f.kepBank.count,
          })
        );
        setText(card.kepSubLabel, t('hud.kepReleaseHint', { mult }));
        setStyle(card.kepTimerFill, 'width', `${pct.toFixed(1)}%`);
        setStyle(card.kepTimerFill, 'backgroundColor', isLow ? '#ef4444' : '#f8da7c');
        setClass(card.kepBadge, `${styles.kepBankBadge ?? ''} ${isLow ? (styles.kepBankBlinking ?? '') : ''}`);
        setData(card.kepBadge, 'count', String(f.kepBank.count));
        setData(card.kepBadge, 'multiplier', String(mult));
        setData(card.kepBadge, 'remainingTicks', String(remaining));
        setData(card.kepBadge, 'blinking', isLow ? 'true' : 'false');
      } else {
        setStyle(card.kepBadge, 'display', 'none');
        setClass(card.kepBadge, styles.kepBankBadge ?? '');
        setData(card.kepBadge, 'count', '0');
        setData(card.kepBadge, 'multiplier', '1');
        setData(card.kepBadge, 'remainingTicks', '0');
        setData(card.kepBadge, 'blinking', 'false');
      }
    }
  };

  /** Sim ticks per displayed second of the running mode (108: real seconds in Tam Lộ). */
  let cdTicksPerSecond = SIM_TICK_RATE;
  const updateCooldownOverlay = (
    sweepEl: HTMLDivElement | null,
    textEl: HTMLSpanElement | null,
    remainingTicks: number,
    totalTicks: number
  ): void => {
    if (!sweepEl || !textEl) return;
    if (remainingTicks > 0 && totalTicks > 0) {
      const ratio = Math.max(0, Math.min(1, remainingTicks / totalTicks));
      const deg = (ratio * 360).toFixed(1);
      const sec = (Math.ceil((remainingTicks / cdTicksPerSecond) * 10) / 10).toFixed(1);
      setStyle(sweepEl, 'display', 'flex');
      setStyle(sweepEl, 'background', `conic-gradient(rgba(10, 6, 4, 0.82) ${deg}deg, rgba(10, 6, 4, 0.16) ${deg}deg 360deg)`);
      setText(textEl, `${sec}s`);
    } else {
      setStyle(sweepEl, 'display', 'none');
      setText(textEl, '');
    }
  };

  const resolveTlcSelectedTargetId = (world: World, localId: number): number | null => {
    const p0 = world.fighters.find((f) => f.id === localId);
    if (!p0 || p0.targetId === null) return null;
    const target = world.fighters.find((f) => f.id === p0.targetId);
    if (
      !target ||
      target.teamId === p0.teamId ||
      target.state === 'dead' ||
      target.state === 'respawnHidden' ||
      target.hp <= 0
    ) {
      return null;
    }
    return target.id;
  };

  const ensureTlcTabDom = (): void => {
    if (tlcTabBackdrop || !root) return;
    tlcTabBackdrop = document.createElement('div');
    setClass(tlcTabBackdrop, styles.tlcTabBackdrop ?? '');
    setData(tlcTabBackdrop, 'testid', 'tlc-tab-scoreboard');
    setData(tlcTabBackdrop, 'visible', 'false');
    setData(tlcTabBackdrop, 'refreshCount', '0');
    setStyle(tlcTabBackdrop, 'display', 'none');

    const card = document.createElement('div');
    setClass(card, `${styles.scrollCard ?? ''} ${styles.tlcTabCard ?? ''}`);
    attachCloudCorners(card);

    const topBar = document.createElement('div');
    setClass(topBar, styles.tlcTabTopBar ?? '');
    const titleEl = document.createElement('h2');
    setClass(titleEl, styles.tlcTabTitle ?? '');
    tlcTabTitleEl = titleEl;
    setText(titleEl, t('tlc.liveTitle'));
    tlcTabTimerEl = document.createElement('span');
    setClass(tlcTabTimerEl, styles.tlcTabTimer ?? '');
    setData(tlcTabTimerEl, 'testid', 'tlc-tab-timer');
    setText(tlcTabTimerEl, '09:00');
    const hintEl = document.createElement('span');
    setClass(hintEl, styles.tlcTabHint ?? '');
    setData(hintEl, 'testid', 'tlc-tab-close');
    setText(hintEl, t(isTouchFirstDevice() ? 'touch.scoreClose' : 'tlc.liveHint'));
    topBar.append(titleEl, tlcTabTimerEl, hintEl);

    const grid = document.createElement('div');
    setClass(grid, styles.tlcDualGrid ?? '');
    setData(grid, 'testid', 'tlc-tab-grid');
    if (opts.mode) setData(grid, 'mode', opts.mode);
    for (const team of [0, 1] as const) {
      const panelDom = createTlcFactionPanelDom({
        team,
        panelTestId: team === 0 ? 'tlc-tab-panel-blue' : 'tlc-tab-panel-red',
        scoreTestId: team === 0 ? 'tlc-tab-score-blue' : 'tlc-tab-score-red',
        tableTestId: team === 0 ? 'tlc-tab-table-blue' : 'tlc-tab-table-red',
        tbodyTestId: team === 0 ? 'tlc-tab-tbody-blue' : 'tlc-tab-tbody-red',
        tableClassName: styles.tlcTabTable ?? '',
        wrapClassName: styles.tlcTabWrap ?? '',
        ...(opts.mode === 'tamLo' ? { tierColKey: 'tamLo.level', contribColKey: 'score.colAssists' } : {}),
      });
      tlcTabScoreEls[team] = panelDom.scoreEl;
      tlcTabTbodies[team] = panelDom.tbody;
      grid.appendChild(panelDom.panel);
    }

    card.append(topBar, grid);
    tlcTabCard = card;
    tlcTabBackdrop.appendChild(card);
    root.appendChild(tlcTabBackdrop);
  };

  const ensureTlcTabRows = (world: World): void => {
    ensureTlcTabDom();
    const blueTbody = tlcTabTbodies[0];
    const redTbody = tlcTabTbodies[1];
    if (!blueTbody || !redTbody) return;
    let added = false;
    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      if (!tlcTabRows.has(f.id)) {
        const dom = createTlcLeaderboardRowDom(f.id, 'tlc-tab-row-');
        tlcTabRows.set(f.id, dom);
        added = true;
      }
    }
    if (added && blueTbody.children.length === 0 && redTbody.children.length === 0) {
      const initNodes: [HTMLTableRowElement[], HTMLTableRowElement[]] = [[], []];
      const initIds: [number[], number[]] = [[], []];
      for (let i = 0; i < world.fighters.length; i += 1) {
        const f = world.fighters[i]!;
        initNodes[f.teamId].push(tlcTabRows.get(f.id)!.tr);
        initIds[f.teamId].push(f.id);
      }
      tlcTabOrderedIds = initIds;
      blueTbody.replaceChildren(...initNodes[0]);
      redTbody.replaceChildren(...initNodes[1]);
    }
  };

  const formatTlcClock = (world: World): string => {
    // 16c: show real (wall-clock) time — ticks advance at tickRate × gameSpeed per real second.
    const tickRate = Math.max(1, world.config.tickRate * getGameSpeed());
    if (world.tamLo) {
      const sec = Math.floor(world.tamLo.elapsedTicks / TAM_LO_TICKS_PER_REAL_SEC); // no time limit: count up
      return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
    }
    if (world.phase === 'tlcWait') {
      const totalFightSec = Math.floor(world.config.tlcMatchTicks / tickRate);
      const mm = String(Math.floor(totalFightSec / 60)).padStart(2, '0');
      const ss = String(totalFightSec % 60).padStart(2, '0');
      return `${mm}:${ss}`;
    }
    const remSec = world.phase === 'fighting' ? Math.max(0, Math.ceil(world.phaseTicksLeft / tickRate)) : 0;
    const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
    const ss = String(remSec % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  };

  /** The open board fills the screen of any device; measured again only when its content grew or the screen changed. */
  const fitTlcTab = (force: boolean): void => {
    if (!tlcTabBackdrop || !tlcTabCard) return;
    if (!force && tlcTabCard.scrollHeight === tlcTabHeight) return;
    fitCard(tlcTabBackdrop, tlcTabCard);
    tlcTabHeight = tlcTabCard.scrollHeight;
  };
  const onTlcTabResize = (): void => {
    if (tlcTabOpen) fitTlcTab(true);
  };

  const refreshTlcTabScoreboard = (world: World): void => {
    ensureTlcTabRows(world);
    const blueTbody = tlcTabTbodies[0];
    const redTbody = tlcTabTbodies[1];
    const blueScoreEl = tlcTabScoreEls[0];
    const redScoreEl = tlcTabScoreEls[1];
    if (!blueTbody || !redTbody || !blueScoreEl || !redScoreEl || !tlcTabTimerEl || !tlcTabBackdrop) return;

    const localId = opts.spectate ? -1 : (opts.localPlayerId ?? 0);
    const selectedTargetId = resolveTlcSelectedTargetId(world, localId);
    lastTlcTabTargetId = selectedTargetId;

    setText(blueScoreEl, t('tlc.panelScore', { score: world.scores[0] }));
    setText(redScoreEl, t('tlc.panelScore', { score: world.scores[1] }));
    if (world.tamLo && tlcTabTitleEl) setText(tlcTabTitleEl, t('tamLo.liveTitle'));
    const clock = formatTlcClock(world);
    if (world.phase === 'tlcWait') {
      const waitSec = Math.max(1, Math.ceil(world.phaseTicksLeft / ticksPerShownSecond(world.config.mode)));
      setText(tlcTabTimerEl, `${clock} · ${t('tlc.waitCountdown', { sec: waitSec })}`);
    } else {
      setText(tlcTabTimerEl, clock);
    }

    tlcTabScratch[0].length = 0;
    tlcTabScratch[1].length = 0;
    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      const dom = tlcTabRows.get(f.id)!;
      const row: TlcLeaderboardRowData = {
        id: f.id,
        name: f.name,
        teamId: f.teamId,
        characterId: f.characterId,
        tier: f.tier,
        kills: f.stats.kills,
        deaths: f.stats.deaths,
        damage: f.stats.damage,
        contribution: f.stats.contribution,
        ...(world.config.mode === 'tamLo' ? { level: f.level, goldEarned: f.inv.goldEarned, items: f.inv.slots, assists: f.stats.assists } : {}),
      };
      tlcTabScratch[f.teamId].push({ row, dom });
    }

    for (const team of [0, 1] as const) {
      const list = tlcTabScratch[team];
      const tbody = tlcTabTbodies[team]!;
      list.sort((a, b) => compareTlcLeaderboardStats(a.row, b.row));
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i]!;
        syncTlcLeaderboardRowDom(item.dom, item.row, localId, i + 1, selectedTargetId);
      }

      const prevIds = tlcTabOrderedIds[team];
      let orderChanged = prevIds.length !== list.length;
      if (!orderChanged) {
        for (let i = 0; i < list.length; i += 1) {
          if (prevIds[i] !== list[i]!.row.id) {
            orderChanged = true;
            break;
          }
        }
      }
      if (orderChanged) {
        tlcTabOrderedIds[team] = list.map((item) => item.row.id);
        tbody.replaceChildren(...list.map((item) => item.dom.tr));
      }
    }

    tlcTabRefreshCount += 1;
    setData(tlcTabBackdrop, 'refreshCount', String(tlcTabRefreshCount));
    if (tlcTabOpen) fitTlcTab(false);
  };

  const setTlcTabOpen = (open: boolean): void => {
    if (open) ensureTlcTabDom();
    tlcTabOpen = open;
    if (!tlcTabBackdrop) return;
    if (open) {
      setStyle(tlcTabBackdrop, 'display', 'flex');
      setData(tlcTabBackdrop, 'visible', 'true');
      tlcTabForceRefresh = true;
      tlcTabAccumDt = 0;
      tlcTabHeight = -1;
      if (lastWorldRef) {
        refreshTlcTabScoreboard(lastWorldRef);
        tlcTabForceRefresh = false;
        tlcTabLastRefreshMs = typeof performance !== 'undefined' ? performance.now() : 0;
      }
    } else {
      setStyle(tlcTabBackdrop, 'display', 'none');
      setData(tlcTabBackdrop, 'visible', 'false');
      tlcTabForceRefresh = false;
    }
  };

  return {
    mount(container: HTMLElement): void {
      if (root) return;
      window.addEventListener('resize', onTlcTabResize);
      root = document.createElement('div');
      setClass(root, styles.hudRoot ?? '');
      setData(root, 'testid', 'match-hud');

      // Top Row
      const topRow = document.createElement('div');
      setClass(topRow, styles.hudTopRow ?? '');

      const p1Label =
        opts.playerName ??
        t(opts.playerVariant === 'azure' ? 'hud.fighterAzure' : 'hud.fighterCrimson');
      const p2Label =
        opts.opponentName ??
        formatOpponentDisplayName(
          opts.opponentVariant,
          opts.opponentKind ?? 'ai',
          opts.aiDifficulty ?? 'normal'
        );

      p1Hud = createFighterHudCard(p1Label, opts.playerVariant, false);
      p2Hud = createFighterHudCard(p2Label, opts.opponentVariant, true);
      applyPortraitToBox(p1Hud.portraitBox, cachedPortraitUrls[0]);
      applyPortraitToBox(p2Hud.portraitBox, cachedPortraitUrls[1]);

      const roundCenter = document.createElement('div');
      roundCenterEl = roundCenter;
      setClass(roundCenter, styles.roundCenterPill ?? '');
      setData(roundCenter, 'testid', 'hud-round-pill');
      p1GemsWrap = document.createElement('div');
      setClass(p1GemsWrap, styles.gemsGroup ?? '');
      setData(p1GemsWrap, 'testid', 'hud-p1-gems');
      roundLabelEl = document.createElement('div');
      setClass(roundLabelEl, styles.roundLabel ?? '');
      setData(roundLabelEl, 'testid', 'hud-round-label');
      setText(roundLabelEl, t('hud.round', { round: 1 }));
      p2GemsWrap = document.createElement('div');
      setClass(p2GemsWrap, styles.gemsGroup ?? '');
      setData(p2GemsWrap, 'testid', 'hud-p2-gems');
      roundCenter.append(p1GemsWrap, roundLabelEl, p2GemsWrap);

      tlcCenterEl = document.createElement('div');
      setClass(tlcCenterEl, styles.tlcScorePill ?? '');
      setData(tlcCenterEl, 'testid', 'hud-tlc-pill');
      const startFactionCenter = opts.mode === 'theLucChien' || opts.mode === 'tamLo';
      setStyle(tlcCenterEl, 'display', startFactionCenter ? 'flex' : 'none');
      if (startFactionCenter) {
        setStyle(roundCenter, 'display', 'none');
      }
      tlcBlueScoreEl = document.createElement('div');
      setClass(tlcBlueScoreEl, styles.tlcScoreValBlue ?? '');
      setData(tlcBlueScoreEl, 'testid', 'hud-tlc-score-blue');
      setText(tlcBlueScoreEl, '0');
      const tlcMidCol = document.createElement('div');
      setClass(tlcMidCol, styles.tlcCenterCol ?? '');
      tlcTimerEl = document.createElement('div');
      setClass(tlcTimerEl, styles.tlcTimerText ?? '');
      setData(tlcTimerEl, 'testid', 'hud-tlc-timer');
      setText(tlcTimerEl, opts.mode === 'tamLo' ? '00:00' : '09:00');
      tlcWaitEl = document.createElement('div');
      setClass(tlcWaitEl, styles.tlcWaitText ?? '');
      setData(tlcWaitEl, 'testid', 'hud-tlc-wait');
      setStyle(tlcWaitEl, 'display', 'none');
      tlcMidCol.append(tlcTimerEl, tlcWaitEl);
      tlcRedScoreEl = document.createElement('div');
      setClass(tlcRedScoreEl, styles.tlcScoreValRed ?? '');
      setData(tlcRedScoreEl, 'testid', 'hud-tlc-score-red');
      setText(tlcRedScoreEl, '0');
      tlcCenterEl.append(tlcBlueScoreEl, tlcMidCol, tlcRedScoreEl);

      topRow.append(p1Hud.root, roundCenter, tlcCenterEl, p2Hud.root);

      // Bottom Center Area: Controls hint + Skill Bar
      const bottomArea = document.createElement('div');
      setClass(bottomArea, styles.bottomHudArea ?? '');
      setData(bottomArea, 'testid', 'hud-bottom-area');

      if (opts.showControlsHint !== false) {
        controlsHintEl = document.createElement('div');
        setClass(controlsHintEl, styles.controlsHintPill ?? '');
        setData(controlsHintEl, 'testid', 'hud-controls-hint');
        const hintKey =
          opts.mode === 'tamLo'
            ? 'hud.controlsShortTamLo'
            : opts.mode === 'theLucChien'
              ? 'hud.controlsShortTlc'
              : opts.mode === 'team'
                ? 'hud.controlsShortTeam'
                : 'hud.controlsShort';
        controlsHintEl.textContent = t(hintKey);
        bottomArea.appendChild(controlsHintEl);
      }

      const skillBarWrap = document.createElement('div');
      setClass(skillBarWrap, styles.skillBarWrap ?? '');
      const skillBar = document.createElement('div');
      setClass(skillBar, styles.skillBar ?? '');
      setData(skillBar, 'testid', 'hud-skill-bar');
      // Mouse presses on the hotbar are for arranging only: never let them reach the 3D canvas handlers.
      for (const ev of ['pointerdown', 'pointerup', 'mousedown', 'contextmenu']) {
        skillBarWrap.addEventListener(ev, (e) => {
          if (ev === 'contextmenu') e.preventDefault();
          e.stopPropagation();
        });
      }

      hotSlots.length = 0;
      pickedSlot = null;
      hoverSlot = null;
      const buildRow = (ids: readonly string[]): HTMLDivElement => {
        const row = document.createElement('div');
        setClass(row, styles.skillRow ?? '');
        for (const id of ids) {
          const slot = document.createElement('div');
          setClass(slot, `${styles.skillSlot ?? ''} ${styles.skillSlotEmpty ?? ''}`);
          setData(slot, 'testid', `skill-slot-${id}`);
          const key = document.createElement('span');
          setClass(key, styles.slotKeyTag ?? '');
          setText(key, slotLabel(id));
          const count = document.createElement('span');
          setClass(count, styles.slotCountTag ?? '');
          const sweep = document.createElement('div');
          setClass(sweep, styles.cooldownSweep ?? '');
          const cd = document.createElement('span');
          setClass(cd, styles.cooldownText ?? '');
          sweep.appendChild(cd);
          const lock = document.createElement('div');
          setClass(lock, styles.slotLockOverlay ?? '');
          setData(lock, 'testid', `skill-${id}-lock`);
          setStyle(lock, 'display', 'none');
          const lockIcon = createLockSvg();
          lockIcon.setAttribute('width', '12');
          lockIcon.setAttribute('height', '12');
          const lockText = document.createElement('span');
          setClass(lockText, styles.slotLockLabel ?? '');
          lock.append(lockIcon, lockText);
          slot.addEventListener('click', () => onHotSlotClick(id));
          // 26b: drag-and-drop swap (press on a filled slot, release on another).
          slot.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            dragFromSlot = hotbarStore.get(hotCharId, hotMode())[id] ? id : null;
          });
          slot.addEventListener('pointerup', (e) => {
            const from = dragFromSlot;
            dragFromSlot = null;
            if (e.button !== 0 || from === null || from === id) return;
            swapHotSlots(from, id);
            pickedSlot = null;
            suppressClickUntil = performance.now() + 250;
            refreshTip();
          });
          slot.draggable = false;
          slot.addEventListener('mouseenter', () => {
            hoverSlot = id;
            refreshTip();
          });
          slot.addEventListener('mouseleave', () => {
            if (hoverSlot === id) hoverSlot = null;
            refreshTip();
          });
          slot.append(key);
          row.appendChild(slot);
          hotSlots.push({ id, el: slot, key, count, sweep, cd, lock, lockText, shown: undefined });
        }
        return row;
      };
      skillBar.append(buildRow(FKEY_SLOTS), buildRow(NUM_SLOTS));

      tipEl = document.createElement('div');
      setClass(tipEl, styles.hotbarTip ?? '');
      setData(tipEl, 'testid', 'hotbar-tooltip');
      setStyle(tipEl, 'display', 'none');
      tipNameEl = document.createElement('div');
      setClass(tipNameEl, styles.hotbarTipName ?? '');
      tipDescEl = document.createElement('div');
      tipEl.append(tipNameEl, tipDescEl);

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      setClass(resetBtn, styles.hotbarReset ?? '');
      setData(resetBtn, 'testid', 'hotbar-reset');
      resetBtn.title = t('hud.hotbarResetTitle');
      resetBtn.textContent = t('hud.hotbarReset');
      resetBtn.addEventListener('click', () => {
        hotbarStore.reset(hotCharId, hotMode());
        pickedSlot = null;
        refreshTip();
      });
      skillBarWrap.append(tipEl, skillBar, resetBtn);

      hotbarKeyHandler = (e: KeyboardEvent): void => {
        if (e.key === 'Escape' && pickedSlot !== null) pickedSlot = null;
        const isTlcMode =
          opts.mode === 'theLucChien' ||
          opts.mode === 'tamLo' ||
          lastWorldRef?.config.mode === 'theLucChien' ||
          lastWorldRef?.config.mode === 'tamLo';
        if (isTlcMode && (e.key === 'Tab' || e.code === 'Tab')) {
          e.preventDefault();
          if (e.repeat || tlcTabPaused || lastWorldRef?.phase === 'matchEnd') return;
          setTlcTabOpen(!tlcTabOpen);
        }
      };
      window.addEventListener('keydown', hotbarKeyHandler);
      // 26b: a release outside the bar ends any hotbar drag (the bar itself stops pointerup propagation).
      window.addEventListener('pointerup', clearHotbarDrag);

      // Corner Team Roster Panels (Team Blue left, Team Red right)
      blueRosterBox = document.createElement('div');
      setClass(blueRosterBox, `${styles.teamRosterCorner ?? ''} ${styles.teamRosterLeft ?? ''}`);
      setData(blueRosterBox, 'testid', 'hud-team-blue');
      setStyle(blueRosterBox, 'display', 'none');
      blueRosterHeader = document.createElement('div');
      setClass(blueRosterHeader, `${styles.teamRosterHeader ?? ''} ${styles.teamRosterHeaderBlue ?? ''}`);
      blueRosterRowsWrap = document.createElement('div');
      blueRosterBox.append(blueRosterHeader, blueRosterRowsWrap);

      redRosterBox = document.createElement('div');
      setClass(redRosterBox, `${styles.teamRosterCorner ?? ''} ${styles.teamRosterRight ?? ''}`);
      setData(redRosterBox, 'testid', 'hud-team-red');
      setStyle(redRosterBox, 'display', 'none');
      redRosterHeader = document.createElement('div');
      setClass(redRosterHeader, `${styles.teamRosterHeader ?? ''} ${styles.teamRosterHeaderRed ?? ''}`);
      redRosterRowsWrap = document.createElement('div');
      redRosterBox.append(redRosterHeader, redRosterRowsWrap);

      spectatingEl = document.createElement('div');
      setClass(spectatingEl, styles.spectatingBanner ?? '');
      setData(spectatingEl, 'testid', 'hud-spectating');
      setStyle(spectatingEl, 'display', 'none');

      freeCamHintEl = document.createElement('div');
      setClass(freeCamHintEl, styles.freeCamHintPill ?? '');
      setData(freeCamHintEl, 'testid', 'hud-freecam-hint');
      setText(freeCamHintEl, t('hud.freeCamHint'));
      setStyle(freeCamHintEl, 'display', 'none');

      tlcRespawnEl = document.createElement('div');
      setClass(tlcRespawnEl, styles.tlcRespawnBanner ?? '');
      setData(tlcRespawnEl, 'testid', 'hud-tlc-respawn');
      setStyle(tlcRespawnEl, 'display', 'none');

      tlcKillFeedEl = document.createElement('div');
      setClass(
        tlcKillFeedEl,
        `${styles.tlcKillFeed ?? ''} ${opts.mode === 'tamLo' ? (styles.tamLoKillFeedOffset ?? '') : ''}`
      );
      setData(tlcKillFeedEl, 'testid', 'hud-tlc-kill-feed');
      setStyle(tlcKillFeedEl, 'display', 'none');

      if (opts.mode === 'tamLo') {
        tamLoMinimap = createTamLoMinimap({
          localPlayerId: opts.spectate ? -1 : opts.localPlayerId,
          onMoveTo: opts.onMinimapMove,
          onCameraLook: opts.onMinimapCamera,
          getMoveDest: opts.getMinimapMoveDest,
          isArrowAiming: opts.isArrowAiming,
          getArrowAim: opts.getArrowAim,
          onArrowAimMove: opts.onArrowAimMove,
          onArrowAimConfirm: opts.onArrowAimConfirm,
        });
        // 16an layout: score pill top-right, 2x5 hero cells under it, target frame top-centre.
        setClass(tlcCenterEl, `${styles.tlcScorePill ?? ''} ${styles.tamLoScorePill ?? ''}`);
        setClass(p2Hud.root, `${styles.fighterFrame ?? ''} ${styles.fighterFrameRight ?? ''} ${styles.tamLoTargetFrame ?? ''}`);
        tamLoRoster = createTamLoRoster();
        tamLoDeathEl = document.createElement('div');
        setClass(tamLoDeathEl, styles.tamLoDeathOverlay ?? '');
        setData(tamLoDeathEl, 'testid', 'hud-tamlo-death');
        setStyle(tamLoDeathEl, 'display', 'none');
        const deathLabel = document.createElement('div');
        setClass(deathLabel, styles.tamLoDeathLabel ?? '');
        setText(deathLabel, t('tamLo.death.respawnIn'));
        tamLoDeathSecEl = document.createElement('div');
        setClass(tamLoDeathSecEl, styles.tamLoDeathSeconds ?? '');
        tamLoDeathEl.append(deathLabel, tamLoDeathSecEl);
        tamLoAnnounceEl = document.createElement('div');
        setClass(tamLoAnnounceEl, styles.tamLoAnnounce ?? '');
        setData(tamLoAnnounceEl, 'testid', 'hud-tamlo-announce');
        setStyle(tamLoAnnounceEl, 'display', 'none');
        tamLoAlertEl = document.createElement('div');
        setClass(tamLoAlertEl, styles.tamLoAlertBanner ?? '');
        setData(tamLoAlertEl, 'testid', 'hud-tamlo-alert');
        setStyle(tamLoAlertEl, 'display', 'none');

        tamLoRecallEl = document.createElement('div');
        setClass(tamLoRecallEl, styles.tamLoRecallBar ?? '');
        setData(tamLoRecallEl, 'testid', 'tamlo-recall-bar');
        setStyle(tamLoRecallEl, 'display', 'none');
        tamLoRecallTextEl = document.createElement('div');
        setClass(tamLoRecallTextEl, styles.tamLoRecallText ?? '');
        const recallTrack = document.createElement('div');
        setClass(recallTrack, styles.tamLoRecallTrack ?? '');
        tamLoRecallFillEl = document.createElement('div');
        setClass(tamLoRecallFillEl, styles.tamLoRecallFill ?? '');
        recallTrack.appendChild(tamLoRecallFillEl);
        tamLoRecallEl.append(tamLoRecallTextEl, recallTrack);
      }

      // Quyền sư combo indicator (stack count + expiry timer), shown right above the skill bar.
      comboEl = document.createElement('div');
      setData(comboEl, 'testid', 'hud-combo');
      comboEl.style.cssText = 'display:none;align-self:center;min-width:170px;margin-bottom:6px;padding:4px 14px 6px;border-radius:10px;background:rgba(26,12,4,0.82);border:1.5px solid #fb923c;box-shadow:0 0 14px rgba(251,146,60,0.55);text-align:center;font-weight:800;color:#fdba74;text-shadow:0 1px 3px #000;';
      comboTextEl = document.createElement('div');
      comboTextEl.style.cssText = 'font-size:1.15rem;letter-spacing:0.03em;';
      const comboTrack = document.createElement('div');
      comboTrack.style.cssText = 'height:5px;margin-top:3px;border-radius:99px;background:rgba(0,0,0,0.6);overflow:hidden;';
      comboFillEl = document.createElement('div');
      comboFillEl.style.cssText = 'height:100%;background:linear-gradient(90deg,#f97316,#fde047);';
      comboTrack.appendChild(comboFillEl);
      comboEl.append(comboTextEl, comboTrack);
      bottomArea.appendChild(comboEl);

      // Đao khách Nhiệt đan stack indicator (0..10), matches Quyền sư combo style.
      nhietDanEl = document.createElement('div');
      setData(nhietDanEl, 'testid', 'hud-nhiet-dan');
      nhietDanEl.style.cssText = 'display:none;align-self:center;min-width:170px;margin-bottom:6px;padding:4px 14px 6px;border-radius:10px;background:rgba(36,10,8,0.84);border:1.5px solid #ef4444;box-shadow:0 0 14px rgba(239,68,68,0.5);text-align:center;font-weight:800;color:#fca5a5;text-shadow:0 1px 3px #000;';
      nhietDanTextEl = document.createElement('div');
      nhietDanTextEl.style.cssText = 'font-size:1.1rem;letter-spacing:0.03em;';
      const nhietDanTrack = document.createElement('div');
      nhietDanTrack.style.cssText = 'height:5px;margin-top:3px;border-radius:99px;background:rgba(0,0,0,0.6);overflow:hidden;';
      nhietDanFillEl = document.createElement('div');
      nhietDanFillEl.style.cssText = 'height:100%;background:linear-gradient(90deg,#f59e0b,#ef4444);';
      nhietDanTrack.appendChild(nhietDanFillEl);
      nhietDanEl.append(nhietDanTextEl, nhietDanTrack);
      bottomArea.appendChild(nhietDanEl);
      if (tamLoRecallEl) bottomArea.appendChild(tamLoRecallEl);
      if (opts.mode === 'tamLo' && opts.localPlayerId !== undefined) {
        tamLoShop = createTamLoShop({
          get localPlayerId() {
            return opts.localPlayerId ?? 0;
          },
          onCommand: (cmd) => opts.onCommand?.(cmd),
          onWardAim: () => opts.onWardAim?.(),
        });
        const barRow = document.createElement('div');
        barRow.style.cssText = 'display:flex;align-items:flex-end;gap:8px;';
        barRow.append(skillBarWrap, tamLoShop.barElement);
        bottomArea.appendChild(barRow);
      } else {
        bottomArea.appendChild(skillBarWrap);
      }
      root.append(topRow, blueRosterBox, redRosterBox, spectatingEl, freeCamHintEl, tlcRespawnEl, tlcKillFeedEl, bottomArea);
      if (tamLoMinimap) root.appendChild(tamLoMinimap.element);
      if (tamLoRoster) root.appendChild(tamLoRoster.element);
      if (tamLoDeathEl) root.appendChild(tamLoDeathEl);
      if (tamLoAlertEl) root.appendChild(tamLoAlertEl);
      if (tamLoAnnounceEl) root.appendChild(tamLoAnnounceEl);
      if (tamLoShop) root.appendChild(tamLoShop.panelElement);
      if (opts.mode === 'theLucChien' || opts.mode === 'tamLo') {
        ensureTlcTabDom();
      }
      container.appendChild(root);
    },
    setPaused(paused: boolean): void {
      tlcTabPaused = paused;
      tamLoShop?.setPaused(paused);
      if (paused && tlcTabOpen) {
        setTlcTabOpen(false);
      }
    },
    showNotice(text: string, durationSec = 2.0): void {
      triggerNotice(text, durationSec);
    },
    onTickEvents(events: readonly SimEvent[], world: World): void {
      if (world.config.mode === 'tamLo') {
        const pushFeed = (text: string, killerTeamId: 0 | 1): void => {
          killFeedEntries.unshift({ text, killerTeamId, age: 0 });
          if (killFeedEntries.length > 5) killFeedEntries.length = 5;
          killFeedDirty = true;
        };
        const showBanner = (text: string, dur = 3.0): void => {
          if (tamLoAlertEl) {
            setText(tamLoAlertEl, text);
            setStyle(tamLoAlertEl, 'display', 'block');
            tamLoAlertTimer = dur;
          }
        };
        const elapsedSec = (world.tamLo?.elapsedTicks ?? 0) / TAM_LO_TICKS_PER_REAL_SEC;
        // 16ak: rich kill feed lines + centre announcements (Khai Huyết, Song Sát, ...).
        const localTeam = opts.spectate ? 0 : (world.fighters.find((f) => f.id === (opts.localPlayerId ?? 0))?.teamId ?? 0);
        const upd = tamLoFeedTracker.process(events, world, localTeam);
        for (const row of upd.rows) {
          const rowTeam = row.kind === 'kill' ? row.killerTeam : row.teamId;
          killFeedEntries.unshift({ text: '', killerTeamId: rowTeam, age: 0, row });
          if (killFeedEntries.length > 5) killFeedEntries.length = 5;
          killFeedDirty = true;
        }
        for (const a of upd.announcements) {
          // 99: for a spectator name the side instead of "ours" / "theirs".
          announceQueue.push(t(opts.spectate ? (SPECTATE_ANNOUNCE[a.key] ?? a.key) : a.key));
          if (announceQueue.length > 3) announceQueue.shift();
        }
        for (const ev of events) {
          if (ev.type === 'proc' && ev.procId === 'buffEye') {
            // 27: explain the Dã miêu buff to the team that took it (the floating "Mắt soi sáng" alone was missed).
            const killer = world.fighters.find((f) => f.id === ev.actor);
            if (killer && killer.teamId === localTeam) {
              pushFeed(
                t('tamLo.feed.buffEye', {
                  r: BUFF_EYE_RADIUS,
                  pct: Math.round(BUFF_EYE_SPEED * 100),
                  sec: Math.round(BUFF_EYE_TICKS / TAM_LO_TICKS_PER_REAL_SEC),
                }),
                localTeam === 1 ? 1 : 0,
              );
            }
          }
          if (ev.type === 'hit') {
            const st = world.structures.find((s) => s.id === ev.targetId && s.structureKind === 'nexus');
            if (st && elapsedSec - nexusAlertLastSec[st.teamId] >= 6.0) {
              nexusAlertLastSec[st.teamId] = elapsedSec;
              const teamLabel = t(st.teamId === 0 ? 'tlc.teamBlue' : 'tlc.teamRed');
              const msg = t('tamLo.alert.nexusUnderAttack', { team: teamLabel });
              showBanner(msg, 2.5);
              pushFeed(msg, st.teamId === 0 ? 1 : 0);
            }
          }
        }
        return;
      }
      if (world.config.mode !== 'theLucChien') return;
      for (const ev of events) {
        if (ev.type === 'death' && ev.killerId !== null) {
          const killer = world.fighters.find((f) => f.id === ev.killerId);
          const victim = world.fighters.find((f) => f.id === ev.actor);
          if (!killer || !victim) continue;
          const pts = TLC_TIER_POINTS[victim.tier] ?? 5;
          killFeedEntries.unshift({
            text: t('tlc.killFeed', { killer: killer.name, victim: victim.name, pts }),
            killerTeamId: killer.teamId,
            age: 0,
          });
          if (killFeedEntries.length > 5) {
            killFeedEntries.length = 5;
          }
          killFeedDirty = true;
        } else if (ev.type === 'bossKill' && ev.bossKind === 'small') {
          const killer = ev.killerId !== null ? world.fighters.find((f) => f.id === ev.killerId) : undefined;
          const killerName = killer?.name ?? (ev.killerTeam === 0 ? t('tlc.teamBlue') : t('tlc.teamRed'));
          killFeedEntries.unshift({
            text: t('tlc.killFeedBoss', { killer: killerName, pts: ev.points }),
            killerTeamId: ev.killerTeam,
            age: 0,
          });
          if (killFeedEntries.length > 5) {
            killFeedEntries.length = 5;
          }
          killFeedDirty = true;
        }
      }
    },
    setFighterPortraits(map: ReadonlyMap<number, string | null>): void {
      fighterPortraits = map;
      shownTargetPortraitId = -1;
    },
    setObjectPortraits(map: ObjectPortraitMap): void {
      objectPortraits = map;
      shownTargetPortraitId = -1;
    },
    setPortraits(playerUrl: string | null, opponentUrl: string | null): void {
      cachedPortraitUrls = [playerUrl, opponentUrl];
      if (p1Hud) applyPortraitToBox(p1Hud.portraitBox, playerUrl);
      if (p2Hud) applyPortraitToBox(p2Hud.portraitBox, opponentUrl);
    },
    update(
      world: World,
      deltaSeconds: number,
      firstMatchElapsedSeconds: number,
      spectatingName: string | null = null,
      spectatedFighterId: number | null = null
    ): void {
      if (!root || !p1Hud || !p2Hud) return;
      lastWorldRef = world;
      if (hudBalance !== world.config.balance || hudMode !== world.config.mode) {
        hudBalance = world.config.balance;
        hudMode = world.config.mode;
        refreshTip();
      }
      const dt = Math.max(0, deltaSeconds);
      const localId = opts.localPlayerId ?? 0;
      const p0 = world.fighters.find((f) => f.id === localId) ?? world.fighters[0];
      const isTeam = opts.mode === 'team' || world.fighters.length > 2;
      const isTlc = world.config.mode === 'theLucChien' || opts.mode === 'theLucChien';
      const isTamLo = world.config.mode === 'tamLo' || opts.mode === 'tamLo';
      cdTicksPerSecond = ticksPerShownSecond(world.config.mode);
      const isFactionHud = isTlc || isTamLo;
      if (isTamLo && !tamLoMinimap && root) {
        tamLoMinimap = createTamLoMinimap({
          localPlayerId: opts.spectate ? -1 : opts.localPlayerId,
          onMoveTo: opts.onMinimapMove,
          onCameraLook: opts.onMinimapCamera,
          getMoveDest: opts.getMinimapMoveDest,
          isArrowAiming: opts.isArrowAiming,
          getArrowAim: opts.getArrowAim,
          onArrowAimMove: opts.onArrowAimMove,
          onArrowAimConfirm: opts.onArrowAimConfirm,
        });
        root.appendChild(tamLoMinimap.element);
      }
      if (isTamLo) {
        if (!tamLoBuffBar && p1Hud) {
          tamLoBuffBar = createTamLoBuffBar();
          p1Hud.root.appendChild(tamLoBuffBar.element);
        }
        tamLoBuffBar?.update(p0, p0.state !== 'dead' && p0.state !== 'respawnHidden', {
          balance: world.config.balance,
          fighters: world.fighters,
        });
        tamLoMinimap?.update(world, fighterPortraits);
        tamLoRoster?.update(world, opts.spectate ? (spectatedFighterId ?? -1) : localId, fighterPortraits, opts.spectate ? 0 : undefined);
        tamLoShop?.update(world);
        if (tamLoAnnounceEl) {
          if (announceTimer > 0) announceTimer = Math.max(0, announceTimer - dt);
          if (announceTimer === 0) {
            const next = announceQueue.shift();
            if (next !== undefined) {
              setText(tamLoAnnounceEl, next);
              setStyle(tamLoAnnounceEl, 'display', 'block');
              // Restart the pop-in animation for every new line.
              setClass(tamLoAnnounceEl, styles.tamLoAnnounce ?? '');
              void tamLoAnnounceEl.offsetWidth;
              setClass(tamLoAnnounceEl, `${styles.tamLoAnnounce ?? ''} ${styles.tamLoAnnounceAnim ?? ''}`);
              announceTimer = 2;
            } else {
              setStyle(tamLoAnnounceEl, 'display', 'none');
            }
          }
        }
        if (tamLoAlertEl && tamLoAlertTimer > 0) {
          tamLoAlertTimer = Math.max(0, tamLoAlertTimer - dt);
          if (tamLoAlertTimer === 0) {
            setStyle(tamLoAlertEl, 'display', 'none');
          }
        }
        if (tamLoRecallEl && tamLoRecallTextEl && tamLoRecallFillEl) {
          const tpChTicks = p0.subSkills?.tpChannelTicks ?? 0;
          if (p0.recallTicks > 0 && p0.state !== 'dead' && world.phase === 'fighting') {
            const sec = (p0.recallTicks / TAM_LO_TICKS_PER_REAL_SEC).toFixed(1);
            // 23d: Hàn Băng halves the channel; the bar follows the channel's own length.
            const pct = tamLoRecallProgress(p0) * 100;
            setStyle(tamLoRecallEl, 'display', 'block');
            setText(tamLoRecallTextEl, t('tamLo.recallBar', { sec }));
            setStyle(tamLoRecallFillEl, 'background', '');
            setStyle(tamLoRecallFillEl, 'width', `${pct.toFixed(1)}%`);
          } else if (tpChTicks > 0 && p0.state !== 'dead' && world.phase === 'fighting') {
            // 79: Dịch Chuyển channel bar (orange, 3s) matching Recall B bar style.
            const sec = (tpChTicks / TAM_LO_TICKS_PER_REAL_SEC).toFixed(1);
            const pct = Math.min(100, Math.max(0, (1 - tpChTicks / Math.max(1, SUB_TP_CHANNEL_TICKS)) * 100));
            setStyle(tamLoRecallEl, 'display', 'block');
            setText(tamLoRecallTextEl, t('subSkill.tpChannelBar', { sec }));
            setStyle(tamLoRecallFillEl, 'background', 'linear-gradient(90deg, #ea580c, #fb923c, #fde047)');
            setStyle(tamLoRecallFillEl, 'width', `${pct.toFixed(1)}%`);
          } else {
            setStyle(tamLoRecallEl, 'display', 'none');
          }
        }
      }
      if (noticeEl && noticeTimer > 0) {
        noticeTimer = Math.max(0, noticeTimer - dt);
        if (noticeTimer === 0) {
          setStyle(noticeEl, 'display', 'none');
        }
      }
      if (!isTamLo) {
        const thAlive = p0.tangHinhTicks > 0 && p0.state !== 'dead' && p0.state !== 'respawnHidden';
        if (thAlive) {
          if (!tangHinhBuffEl && p1Hud) {
            tangHinhBuffEl = document.createElement('div');
            setData(tangHinhBuffEl, 'testid', 'hud-tang-hinh-buff');
            tangHinhBuffEl.style.cssText =
              'position:absolute;left:0.4rem;top:calc(100% + 0.35rem);width:30px;height:30px;' +
              'border-radius:6px;border:1.5px solid #4ade80;overflow:hidden;pointer-events:none;z-index:2;' +
              'background:radial-gradient(circle at 35% 30%,#475569ee 0%,#475569aa 55%,#120c08 120%);' +
              'display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.55);';
            const icon = createSkillIcon('tangHinh');
            if (icon) {
              icon.setAttribute('width', '26');
              icon.setAttribute('height', '26');
              tangHinhBuffEl.appendChild(icon);
            }
            tangHinhSweepEl = document.createElement('div');
            tangHinhSweepEl.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
            tangHinhSecEl = document.createElement('span');
            tangHinhSecEl.style.cssText =
              'position:absolute;right:1px;bottom:0;font:800 10px/1.1 "Segoe UI",sans-serif;' +
              'color:#fff;text-shadow:0 1px 2px #000,0 0 3px #000;pointer-events:none;';
            tangHinhBuffEl.append(tangHinhSweepEl, tangHinhSecEl);
            p1Hud.root.appendChild(tangHinhBuffEl);
          }
          if (tangHinhBuffEl && tangHinhSweepEl && tangHinhSecEl) {
            const secVal = p0.tangHinhTicks / ticksPerShownSecond(world.config.mode);
            const secLabel = secVal < 3 ? (Math.ceil(secVal * 10) / 10).toFixed(1) : String(Math.ceil(secVal));
            const elapsedDeg = Math.round((1 - Math.max(0, Math.min(1, p0.tangHinhTicks / modeTicks(world.config.mode, TANG_HINH_DURATION_TICKS)))) * 360);
            setStyle(tangHinhBuffEl, 'display', 'flex');
            setStyle(tangHinhSweepEl, 'background', `conic-gradient(rgba(10,6,4,0.68) ${elapsedDeg}deg,transparent ${elapsedDeg}deg)`);
            setText(tangHinhSecEl, secLabel);
          }
        } else if (tangHinhBuffEl && tangHinhBuffEl.style.display !== 'none') {
          setStyle(tangHinhBuffEl, 'display', 'none');
        }
        const ckAlive = p0.cuongKhiTicks > 0 && p0.state !== 'dead' && p0.state !== 'respawnHidden';
        if (ckAlive) {
          if (!cuongKhiBuffEl && p1Hud) {
            cuongKhiBuffEl = document.createElement('div');
            setData(cuongKhiBuffEl, 'testid', 'hud-cuong-khi-buff');
            cuongKhiBuffEl.style.cssText =
              'position:absolute;left:0.4rem;top:calc(100% + 0.35rem);width:30px;height:30px;' +
              'border-radius:6px;border:1.5px solid #facc15;overflow:hidden;pointer-events:none;z-index:2;' +
              'background:radial-gradient(circle at 35% 30%,#ca8a04ee 0%,#ca8a04aa 55%,#120c08 120%);' +
              'display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.55);';
            const icon = createSkillIcon('cuongKhi');
            if (icon) {
              icon.setAttribute('width', '26');
              icon.setAttribute('height', '26');
              cuongKhiBuffEl.appendChild(icon);
            }
            cuongKhiSweepEl = document.createElement('div');
            cuongKhiSweepEl.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
            cuongKhiSecEl = document.createElement('span');
            cuongKhiSecEl.style.cssText =
              'position:absolute;right:1px;bottom:0;font:800 10px/1.1 "Segoe UI",sans-serif;' +
              'color:#fff;text-shadow:0 1px 2px #000,0 0 3px #000;pointer-events:none;';
            cuongKhiBuffEl.append(cuongKhiSweepEl, cuongKhiSecEl);
            p1Hud.root.appendChild(cuongKhiBuffEl);
          }
          if (cuongKhiBuffEl && cuongKhiSweepEl && cuongKhiSecEl) {
            const secVal = p0.cuongKhiTicks / ticksPerShownSecond(world.config.mode);
            const secLabel = secVal < 3 ? (Math.ceil(secVal * 10) / 10).toFixed(1) : String(Math.ceil(secVal));
            const elapsedDeg = Math.round((1 - Math.max(0, Math.min(1, p0.cuongKhiTicks / modeTicks(world.config.mode, CUONG_KHI_DURATION_TICKS)))) * 360);
            setStyle(cuongKhiBuffEl, 'display', 'flex');
            setStyle(cuongKhiSweepEl, 'background', `conic-gradient(rgba(10,6,4,0.68) ${elapsedDeg}deg,transparent ${elapsedDeg}deg)`);
            setText(cuongKhiSecEl, secLabel);
          }
        } else if (cuongKhiBuffEl && cuongKhiBuffEl.style.display !== 'none') {
          setStyle(cuongKhiBuffEl, 'display', 'none');
        }
      }
      if (isFactionHud) {
        ensureTlcTabRows(world);
        if (controlsHintEl && isTamLo) {
          setText(controlsHintEl, t('hud.controlsShortTamLo'));
        } else if (controlsHintEl && isTlc && opts.mode !== 'theLucChien') {
          setText(controlsHintEl, t('hud.controlsShortTlc'));
        }
        if (world.phase === 'matchEnd' && tlcTabOpen) {
          setTlcTabOpen(false);
        } else if (tlcTabOpen) {
          tlcTabAccumDt += dt;
          const currentTargetId = resolveTlcSelectedTargetId(world, localId);
          if (currentTargetId !== lastTlcTabTargetId) {
            tlcTabForceRefresh = true;
          }
          const nowMs = typeof performance !== 'undefined' ? performance.now() : 0;
          const elapsedRealMs =
            tlcTabLastRefreshMs === -Infinity ? Infinity : nowMs - tlcTabLastRefreshMs;
          if (tlcTabForceRefresh || tlcTabAccumDt >= 0.25 || elapsedRealMs >= 250) {
            refreshTlcTabScoreboard(world);
            tlcTabAccumDt = 0;
            tlcTabLastRefreshMs = nowMs;
            tlcTabForceRefresh = false;
          }
        }
      }
      const selectedTarget =
        p0.targetId !== null ? world.fighters.find((f) => f.id === p0.targetId) : undefined;
      const selectedBoss =
        !selectedTarget && p0.targetId !== null ? world.bosses.find((b) => b.id === p0.targetId) : undefined;
      const selectedMinion =
        isTamLo && !selectedTarget && !selectedBoss && p0.targetId !== null
          ? world.minions.find((m) => m.id === p0.targetId)
          : undefined;
      const selectedStructure =
        isTamLo && !selectedTarget && !selectedBoss && !selectedMinion && p0.targetId !== null
          ? world.structures.find((s) => s.id === p0.targetId)
          : undefined;
      const selectedMonster =
        isTamLo && !selectedTarget && !selectedBoss && !selectedMinion && !selectedStructure && p0.targetId !== null
          ? world.tamLo?.monsters.find((m) => m.id === p0.targetId)
          : undefined;
      // Target card: only while an alive enemy fighter, boss, minion, or structure is selected.
      const targetCardFighter =
        selectedTarget &&
        selectedTarget.teamId !== p0.teamId &&
        selectedTarget.state !== 'dead' &&
        selectedTarget.state !== 'respawnHidden' &&
        selectedTarget.hp > 0 &&
        isActorVisibleToTeam(world, selectedTarget, p0.teamId)
          ? selectedTarget
          : undefined;
      const targetCardBoss =
        selectedBoss &&
        selectedBoss.teamId !== p0.teamId &&
        selectedBoss.state !== 'dead' &&
        selectedBoss.hp > 0
          ? selectedBoss
          : undefined;
      const targetCardNonHero:
        | { readonly id: number; readonly name: string; readonly sub: string; readonly teamId: 0 | 1; readonly hp: number; readonly maxHp: number; readonly portrait: TargetPortraitRef }
        | undefined = targetCardBoss
        ? {
            id: targetCardBoss.id,
            name: targetCardBoss.name,
            sub: `${t(targetCardBoss.kind === 'large' ? 'char.bossTo' : 'char.bossNho')} · ${t(targetCardBoss.teamId === 1 ? 'hud.teamRedTitle' : 'hud.teamBlueTitle')}`,
            teamId: targetCardBoss.teamId,
            hp: targetCardBoss.hp,
            maxHp: targetCardBoss.maxHp,
            portrait: { kind: 'boss', id: targetCardBoss.id },
          }
        : selectedMinion && selectedMinion.teamId !== p0.teamId && selectedMinion.hp > 0
          ? {
              id: selectedMinion.id,
              name: t(`tamLo.minion.${selectedMinion.minionKind}`),
              sub: `${t(`tamLo.lane.${selectedMinion.lane}`)} · ${t(selectedMinion.teamId === 1 ? 'hud.teamRedTitle' : 'hud.teamBlueTitle')}`,
              teamId: selectedMinion.teamId,
              hp: selectedMinion.hp,
              maxHp: selectedMinion.maxHp,
              portrait: { kind: 'minion', minionKind: selectedMinion.minionKind, teamId: selectedMinion.teamId },
            }
          : selectedStructure && selectedStructure.teamId !== p0.teamId && selectedStructure.hp > 0
            ? {
                id: selectedStructure.id,
                name: t(`tamLo.struct.${selectedStructure.tier}`),
                sub: `${selectedStructure.lane === 'base' ? '' : `${t(`tamLo.lane.${selectedStructure.lane}`)} · `}${t(selectedStructure.teamId === 1 ? 'hud.teamRedTitle' : 'hud.teamBlueTitle')}`,
                teamId: selectedStructure.teamId,
                hp: selectedStructure.hp,
                maxHp: selectedStructure.maxHp,
                portrait: { kind: 'structure', tier: selectedStructure.tier, teamId: selectedStructure.teamId },
              }
            : selectedMonster && selectedMonster.hp > 0 && isActorVisibleToTeam(world, selectedMonster, p0.teamId)
              ? {
                  // 23d: neutral jungle monster (team colour: the enemy frame of the local player).
                  id: selectedMonster.id,
                  name: t(`tamLo.monster.${selectedMonster.monsterKind}`),
                  sub: t('tamLo.monster.sub'),
                  teamId: p0.teamId === 0 ? 1 : 0,
                  hp: selectedMonster.hp,
                  maxHp: selectedMonster.maxHp,
                  portrait: { kind: 'monster', monsterKind: selectedMonster.monsterKind },
                }
              : undefined;

      updateFighterCard(p1Hud, p0, world, dt);
      if (p1Hud.docTanRow) {
        if (p0.characterId === 'ninja') {
          const dtCount = Math.max(0, Math.min(DOC_TAN_MAX, p0.docTan ?? 0));
          const dtCharge =
            dtCount >= DOC_TAN_MAX
              ? 0
              : Math.floor(Math.max(0, Math.min(1, (p0.docTanTicks ?? 0) / modeTicks(world.config.mode, DOC_TAN_CHARGE_TICKS))) * 20);
          if (lastDocTanChar === 'ninja' && lastDocTanCount >= 0 && dtCount > lastDocTanCount) {
            docTanFlashTimer = 0.3;
            docTanFlashFrom = lastDocTanCount;
            docTanFlashTo = dtCount - 1;
          } else if (lastDocTanChar !== 'ninja') {
            docTanFlashTimer = 0;
            docTanFlashFrom = -1;
            docTanFlashTo = -1;
          }
          if (docTanFlashTimer > 0) {
            docTanFlashTimer = Math.max(0, docTanFlashTimer - dt);
            if (docTanFlashTimer === 0) {
              docTanFlashFrom = -1;
              docTanFlashTo = -1;
            }
          }
          const flashOn = docTanFlashTimer > 0;
          if (
            lastDocTanChar !== 'ninja' ||
            dtCount !== lastDocTanCount ||
            dtCharge !== lastDocTanCharge ||
            flashOn !== lastDocTanFlashOn
          ) {
            lastDocTanChar = 'ninja';
            lastDocTanCount = dtCount;
            lastDocTanCharge = dtCharge;
            lastDocTanFlashOn = flashOn;
            setStyle(p1Hud.docTanRow, 'display', 'flex');
            setData(p1Hud.docTanRow, 'count', String(dtCount));
            setData(p1Hud.docTanRow, 'charge', String(dtCharge));
            for (let i = 0; i < p1Hud.docTanOrbs.length; i += 1) {
              const orb = p1Hud.docTanOrbs[i]!;
              const fill = p1Hud.docTanFills[i]!;
              const lit = i < dtCount;
              const charging = i === dtCount && dtCount < DOC_TAN_MAX && dtCharge > 0;
              const isFlashing = flashOn && i >= docTanFlashFrom && i <= docTanFlashTo;
              const pct = lit ? 100 : charging ? dtCharge * 5 : 0;
              setData(orb, 'state', lit ? 'full' : charging ? 'charging' : 'empty');
              setData(orb, 'flash', isFlashing ? '1' : '0');
              setStyle(fill, 'height', `${pct}%`);
              setStyle(
                orb,
                'borderColor',
                isFlashing
                  ? '#ecfccb'
                  : lit
                    ? '#bef264'
                    : charging
                      ? 'rgba(163,230,53,0.85)'
                      : 'rgba(132,204,22,0.42)'
              );
              setStyle(
                orb,
                'boxShadow',
                isFlashing
                  ? '0 0 10px #d9f99d, 0 0 4px #84cc16'
                  : lit
                    ? '0 0 6px rgba(132,204,22,0.8)'
                    : 'none'
              );
              setStyle(orb, 'transform', isFlashing ? 'scale(1.28)' : 'scale(1)');
            }
          }
        } else if (lastDocTanChar !== p0.characterId) {
          lastDocTanChar = p0.characterId;
          lastDocTanCount = -1;
          lastDocTanCharge = -1;
          docTanFlashTimer = 0;
          lastDocTanFlashOn = false;
          setStyle(p1Hud.docTanRow, 'display', 'none');
        }
      }
      if (opts.spectate && shownWatchedId !== p0.id && fighterPortraits.size > 0) {
        shownWatchedId = p0.id;
        setText(p1Hud.nameEl, p0.name);
        applyPortraitToBox(p1Hud.portraitBox, fighterPortraits.get(p0.id) ?? null);
      }
      if (p1Hud.xpRow && p1Hud.levelBadge && p1Hud.xpFill) {
        if (isTamLo) {
          const lvl = Math.max(1, Math.min(TAM_LO_MAX_LEVEL, p0.level));
          const floor = TAM_LO_XP_THRESHOLDS[lvl] ?? 0;
          const ceil = lvl >= TAM_LO_MAX_LEVEL ? floor : (TAM_LO_XP_THRESHOLDS[lvl + 1] ?? floor);
          const pct = lvl >= TAM_LO_MAX_LEVEL || ceil <= floor ? 100 : Math.max(0, Math.min(100, ((p0.xp - floor) / (ceil - floor)) * 100));
          setStyle(p1Hud.xpRow, 'display', 'flex');
          setText(p1Hud.levelBadge, t('tamLo.levelShort', { level: lvl }));
          setStyle(p1Hud.xpFill, 'width', `${pct.toFixed(1)}%`);
          p1Hud.xpRow.title = t('tamLo.xpTip', { xp: p0.xp, next: lvl >= TAM_LO_MAX_LEVEL ? p0.xp : ceil });
        } else if (p1Hud.xpRow.style.display !== 'none') {
          setStyle(p1Hud.xpRow, 'display', 'none');
        }
      }
      if (targetCardFighter) {
        setStyle(p2Hud.root, 'visibility', 'visible');
        setData(p2Hud.root, 'targetId', String(targetCardFighter.id));
        const ch = getCharacter(targetCardFighter.characterId);
        const red = targetCardFighter.teamId === 1;
        setText(p2Hud.nameEl, targetCardFighter.name);
        if (p2Hud.subEl) {
          setText(
            p2Hud.subEl,
            `${isTamLo ? `${t('tamLo.levelShort', { level: targetCardFighter.level })} · ` : ''}${t(ch.nameKey)}`
          );
          setStyle(p2Hud.subEl, 'color', red ? '#ff9a8c' : '#8fd3ff');
        }
        if (shownTargetPortraitId !== targetCardFighter.id) {
          shownTargetPortraitId = targetCardFighter.id;
          const url = resolveTargetPortraitUrl({ kind: 'hero', id: targetCardFighter.id }, fighterPortraits, objectPortraits);
          setClass(p2Hud.portraitBox, `${styles.portraitBox ?? ''} ${red ? (styles.portraitCrimson ?? '') : ''}`);
          applyPortraitToBox(p2Hud.portraitBox, url);
        }
        setStyle(p2Hud.mpWrap, 'display', '');
        updateFighterCard(p2Hud, targetCardFighter, world, dt);
      } else if (targetCardNonHero) {
        setStyle(p2Hud.root, 'visibility', 'visible');
        setData(p2Hud.root, 'targetId', String(targetCardNonHero.id));
        const red = targetCardNonHero.teamId === 1;
        setText(p2Hud.nameEl, targetCardNonHero.name);
        if (p2Hud.subEl) {
          setText(p2Hud.subEl, targetCardNonHero.sub);
          setStyle(p2Hud.subEl, 'color', red ? '#ff9a8c' : '#8fd3ff');
        }
        if (shownTargetPortraitId !== targetCardNonHero.id) {
          shownTargetPortraitId = targetCardNonHero.id;
          const url = resolveTargetPortraitUrl(targetCardNonHero.portrait, fighterPortraits, objectPortraits);
          setClass(p2Hud.portraitBox, `${styles.portraitBox ?? ''} ${red ? (styles.portraitCrimson ?? '') : ''}`);
          applyPortraitToBox(p2Hud.portraitBox, url);
        }
        setStyle(p2Hud.mpWrap, 'display', 'none');
        updateFighterCard(
          p2Hud,
          {
            id: targetCardNonHero.id,
            name: targetCardNonHero.name,
            teamId: targetCardNonHero.teamId,
            hp: targetCardNonHero.hp,
            maxHp: targetCardNonHero.maxHp,
            mp: 0,
            maxMp: 1,
            rageHits: 0,
            rageTicks: 0,
            kepBank: null,
          },
          world,
          dt
        );
      } else {
        setStyle(p2Hud.root, 'visibility', 'hidden');
        setData(p2Hud.root, 'targetId', '');
        shownTargetPortraitId = -1;
      }

      syncTeamRosters(world, p0.targetId, spectatedFighterId);
      if (spectatingEl) {
        if (spectatingName) {
          setStyle(spectatingEl, 'display', 'block');
          setText(spectatingEl, t('hud.spectating', { name: spectatingName }));
        } else if (spectatingEl.style.display !== 'none') {
          setStyle(spectatingEl, 'display', 'none');
        }
      }
      if (freeCamHintEl) {
        const showFreeCamHint =
          (p0.state === 'dead' || (p0.hp <= 0 && p0.state !== 'respawnHidden')) &&
          !spectatingName &&
          world.phase !== 'matchEnd';
        setStyle(freeCamHintEl, 'display', showFreeCamHint ? 'block' : 'none');
      }

      if (tlcRespawnEl) {
        const showTlcRespawn =
          isFactionHud &&
          (p0.state === 'dead' || p0.state === 'respawnHidden') &&
          p0.respawnTicks > 0 &&
          world.phase !== 'matchEnd';
        if (showTlcRespawn) {
          const secRate = isTamLo ? TAM_LO_TICKS_PER_REAL_SEC : Math.max(1, world.config.tickRate);
          const sec = Math.max(1, Math.ceil(p0.respawnTicks / secRate));
          if (isTamLo) {
            // 16an: big centre countdown instead of the top banner.
            if (tamLoDeathEl && tamLoDeathSecEl) {
              setText(tamLoDeathSecEl, String(sec));
              setStyle(tamLoDeathEl, 'display', 'block');
            }
            setStyle(tlcRespawnEl, 'display', 'none');
          } else {
            setText(tlcRespawnEl, t('tlc.respawnCountdown', { sec }));
            setStyle(tlcRespawnEl, 'display', 'block');
          }
        } else {
          setStyle(tlcRespawnEl, 'display', 'none');
          if (tamLoDeathEl) setStyle(tamLoDeathEl, 'display', 'none');
        }
      }

      if (tlcKillFeedEl) {
        for (let i = killFeedEntries.length - 1; i >= 0; i -= 1) {
          const entry = killFeedEntries[i]!;
          entry.age += dt;
          if (entry.row) {
            // 16ak: rich lines stay 6s, then fade out over 0.8s.
            if (!entry.fading && entry.age >= KILL_FEED_ROW_HOLD_SEC) {
              entry.fading = true;
              killFeedDirty = true;
            }
            if (entry.age >= KILL_FEED_ROW_HOLD_SEC + KILL_FEED_ROW_FADE_SEC) {
              killFeedEntries.splice(i, 1);
              killFeedDirty = true;
            }
          } else if (entry.age >= 4.5) {
            killFeedEntries.splice(i, 1);
            killFeedDirty = true;
          }
        }
        if (killFeedDirty) {
          killFeedDirty = false;
          if (killFeedEntries.length === 0) {
            setStyle(tlcKillFeedEl, 'display', 'none');
            tlcKillFeedEl.replaceChildren();
          } else {
            const nodes = killFeedEntries.map((entry, idx) => {
              if (entry.row) {
                const rowEl = buildTamLoFeedRowEl(entry.row, { styles, portraits: fighterPortraits, objectPortraits });
                rowEl.dataset.testid = `tamlo-feed-item-${idx}`;
                if (entry.fading) rowEl.className = `${rowEl.className} ${styles.tamLoFeedFading ?? ''}`;
                return rowEl;
              }
              const item = document.createElement('div');
              item.dataset.testid = `tlc-kill-feed-item-${idx}`;
              item.className = `${styles.tlcKillFeedItem ?? ''} ${entry.killerTeamId === 1 ? (styles.tlcKillFeedItemRed ?? '') : ''}`;
              item.textContent = entry.text;
              return item;
            });
            tlcKillFeedEl.replaceChildren(...nodes);
            setStyle(tlcKillFeedEl, 'display', 'flex');
          }
        }
      }

      if (roundCenterEl && tlcCenterEl && tlcBlueScoreEl && tlcRedScoreEl && tlcTimerEl && tlcWaitEl) {
        if (isTamLo) {
          setStyle(roundCenterEl, 'display', 'none');
          setStyle(tlcCenterEl, 'display', 'flex');
          let blueKills = 0;
          let redKills = 0;
          for (const f of world.fighters) {
            if (f.teamId === 0) blueKills += f.stats.kills;
            else redKills += f.stats.kills;
          }
          setText(tlcBlueScoreEl, String(blueKills));
          setText(tlcRedScoreEl, String(redKills));
          const elapsedSec = Math.floor((world.tamLo?.elapsedTicks ?? 0) / TAM_LO_TICKS_PER_REAL_SEC);
          const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
          const ss = String(elapsedSec % 60).padStart(2, '0');
          setText(tlcTimerEl, `${mm}:${ss}`);
          // 16ao: under the clock show the local player's own kills / deaths instead of per-team tower counts.
          const me = world.fighters.find((f) => f.id === opts.localPlayerId) ?? world.fighters[0];
          setText(tlcWaitEl, t('tamLo.kd', { kills: me?.stats.kills ?? 0, deaths: me?.stats.deaths ?? 0 }));
          setStyle(tlcWaitEl, 'display', 'block');
        } else if (isTlc) {
          setStyle(roundCenterEl, 'display', 'none');
          setStyle(tlcCenterEl, 'display', 'flex');
          setText(tlcBlueScoreEl, String(world.scores[0]));
          setText(tlcRedScoreEl, String(world.scores[1]));
          const tickRate = ticksPerShownSecond(world.config.mode);
          if (world.phase === 'tlcWait') {
            const waitSec = Math.max(1, Math.ceil(world.phaseTicksLeft / tickRate));
            setText(tlcTimerEl, formatTlcClock(world));
            setText(tlcWaitEl, t('tlc.waitCountdown', { sec: waitSec }));
            setStyle(tlcWaitEl, 'display', 'block');
          } else {
            setText(tlcTimerEl, formatTlcClock(world));
            setStyle(tlcWaitEl, 'display', 'none');
          }
        } else {
          setStyle(roundCenterEl, 'display', 'flex');
          setStyle(tlcCenterEl, 'display', 'none');
        }
      }

      const majority = Math.floor(world.config.rounds / 2) + 1;
      syncGemsLayout(majority);
      if (roundLabelEl) {
        setText(roundLabelEl, t('hud.round', { round: world.round }));
      }
      const p0TeamScore = world.scores[p0.teamId];
      const oppTeamScore = world.scores[p0.teamId === 0 ? 1 : 0];
      for (let i = 0; i < p1GemEls.length; i += 1) {
        const lit = i < p0TeamScore;
        setClass(p1GemEls[i]!, `${styles.roundGem ?? ''} ${lit ? (styles.roundGemLitP1 ?? '') : ''}`);
        setData(p1GemEls[i]!, 'lit', lit ? 'true' : 'false');
      }
      for (let i = 0; i < p2GemEls.length; i += 1) {
        const lit = i < oppTeamScore;
        setClass(p2GemEls[i]!, `${styles.roundGem ?? ''} ${lit ? (styles.roundGemLitP2 ?? '') : ''}`);
        setData(p2GemEls[i]!, 'lit', lit ? 'true' : 'false');
      }

      // Hotbar: each slot shows its saved action (skill or HP potion) with cooldown / low-MP / count state.
      if (hotCharId !== p0.characterId) {
        hotCharId = p0.characterId;
        pickedSlot = null;
      }
      const hotModeNow = hotMode();
      const isTamLoBar = hotModeNow === 'tamLo';
      const layout = hotbarStore.get(hotCharId, hotModeNow);
      for (const hs of hotSlots) {
        const action = layout[hs.id] ?? null;
        const isPotion = action === HP_POTION_ACTION;
        const isWard = action === WARD_ACTION && isTamLoBar;
        const subSlot: 0 | 1 | null =
          isTamLoBar && action === SUB_SKILL_0_ACTION
            ? 0
            : isTamLoBar && action === SUB_SKILL_1_ACTION
              ? 1
              : null;
        const subId = subSlot !== null ? (p0.subSkills?.slots[subSlot] ?? null) : null;
        const def = action && !isPotion && !isWard && subSlot === null ? getSkill(action, hotModeNow ?? undefined) : undefined;
        const shownKey = subId ? `tamLo:sub:${subId}` : action && isTamLoBar ? `tamLo:${action}` : action;
        if (hs.shown !== shownKey) {
          hs.shown = shownKey;
          hs.el.replaceChildren();
          if (subId) {
            setData(hs.sweep, 'testid', `hotbar-sub${subSlot}-cooldown`);
            hs.el.append(createSubSkillIcon(subId), hs.key, hs.sweep);
          } else if (isWard) {
            // 26b: Mắt canh in the Tam Lộ hotbar (same as J / the item-bar slot).
            setData(hs.sweep, 'testid', 'hotbar-ward-cooldown');
            setData(hs.count, 'testid', 'hotbar-ward-count');
            hs.el.append(createTamLoItemIcon(TAM_LO_WARD_ID, 34), hs.key, hs.count, hs.sweep);
          } else if (isPotion) {
            setData(hs.sweep, 'testid', 'potion-1-cooldown');
            setData(hs.count, 'testid', 'potion-1-count');
            // 26b: Tam Lộ uses the Bình Kim Sang (inventory potions, same as H).
            hs.el.append(isTamLoBar ? createTamLoItemIcon(TAM_LO_POTION_ID, 34) : createHpPotionSvg(), hs.key, hs.count, hs.sweep);
          } else if (def && action) {
            setData(hs.sweep, 'testid', `skill-${hs.id}-cooldown`);
            if (action === 'baoDoc') {
              setData(hs.count, 'testid', `skill-${hs.id}-count`);
              hs.el.append(createSkillIcon(action) ?? createSkillGlyph(t(`skill.${action}`)), hs.key, hs.count, hs.sweep, hs.lock);
            } else {
              hs.el.append(createSkillIcon(action) ?? createSkillGlyph(t(`skill.${action}`)), hs.key, hs.sweep, hs.lock);
            }
          } else {
            hs.el.append(hs.key);
          }
          if (hoverSlot === hs.id) refreshTip();
        }
        const picked = pickedSlot === hs.id ? (styles.skillSlotPicked ?? '') : '';
        if (subSlot !== null && subId && p0.subSkills) {
          const cd = p0.subSkills.cooldowns[subSlot];
          const totalCd = TAM_LO_SUB_SKILLS[subId].cooldownTicks;
          setClass(hs.el, `${styles.skillSlot ?? ''} ${picked}`);
          setData(hs.el, 'cooldownTicks', String(cd));
          updateCooldownOverlay(hs.sweep, hs.cd, cd, totalCd);
        } else if (isWard || (isPotion && isTamLoBar)) {
          const n = isWard ? p0.inv.wards : p0.inv.potions;
          setText(hs.count, String(n));
          const empty = n <= 0 ? (styles.skillSlotEmpty ?? '') : '';
          setClass(hs.el, `${styles.skillSlot ?? ''} ${empty} ${picked}`);
          setData(hs.el, 'empty', n <= 0 ? 'true' : 'false');
          updateCooldownOverlay(hs.sweep, hs.cd, 0, 1);
        } else if (isPotion) {
          setText(hs.count, Number.isFinite(p0.hpPotions) ? String(p0.hpPotions) : '∞');
          const empty = p0.hpPotions <= 0 ? (styles.skillSlotEmpty ?? '') : '';
          setClass(hs.el, `${styles.skillSlot ?? ''} ${empty} ${picked}`);
          updateCooldownOverlay(hs.sweep, hs.cd, p0.hpPotionCd, world.config.potionCooldownTicks);
        } else if (def) {
          const locked = def.minLevel !== undefined && p0.level < def.minLevel;
          const isToggleActive = def.id === 'cotTran' && p0.cotTranOn;
          const cd = p0.cooldowns[def.id] ?? 0;
          const noMp = p0.mp < def.mpCost;
          const noDocTan = def.id === 'baoDoc' && p0.characterId === 'ninja' && (p0.docTan ?? 0) <= 0;
          const lowHpCotTran = def.id === 'cotTran' && !p0.cotTranOn && p0.hp < COT_TRAN_MIN_HP;
          if (def.id === 'baoDoc') {
            setText(hs.count, String(Math.max(0, p0.docTan ?? 0)));
          }
          setClass(
            hs.el,
            `${styles.skillSlot ?? ''} ${locked ? (styles.skillSlotLocked ?? '') : ''} ${isToggleActive ? (styles.skillSlotActive ?? '') : ''} ${!locked && (noMp || noDocTan || lowHpCotTran) ? (styles.skillSlotNoMp ?? '') : ''} ${picked}`
          );
          setData(hs.el, 'active', isToggleActive ? 'true' : 'false');
          setData(hs.el, 'locked', locked ? 'true' : 'false');
          setData(hs.el, 'minLevel', def.minLevel !== undefined ? String(def.minLevel) : '');
          setData(hs.el, 'noMp', noMp ? 'true' : 'false');
          setData(hs.el, 'empty', noDocTan ? 'true' : 'false');
          setData(hs.el, 'cooldownTicks', String(cd));
          if (locked) {
            setStyle(hs.lock, 'display', 'flex');
            setText(hs.lockText, t('skill.lockBadge', { level: def.minLevel! }));
            updateCooldownOverlay(hs.sweep, hs.cd, 0, 1);
          } else {
            setStyle(hs.lock, 'display', 'none');
            updateCooldownOverlay(hs.sweep, hs.cd, cd, def.cooldown);
          }
        } else {
          setData(hs.el, 'active', 'false');
          setData(hs.el, 'locked', 'false');
          setData(hs.el, 'minLevel', '');
          setStyle(hs.lock, 'display', 'none');
          setClass(hs.el, `${styles.skillSlot ?? ''} ${styles.skillSlotEmpty ?? ''}`);
        }
      }

      if (comboEl && comboTextEl && comboFillEl) {
        if (p0.combo > 0 && p0.state !== 'dead') {
          setStyle(comboEl, 'display', 'block');
          setText(comboTextEl, t('combat.combo', { count: p0.combo }) + ` (${Math.ceil(p0.comboTicks / ticksPerShownSecond(world.config.mode))}s)`);
          setStyle(comboFillEl, 'width', `${Math.min(100, (p0.comboTicks / 240) * 100).toFixed(1)}%`);
        } else {
          setStyle(comboEl, 'display', 'none');
        }
      }

      if (nhietDanEl && nhietDanTextEl && nhietDanFillEl) {
        if (p0.nhietDan > 0 || p0.characterId === 'daoKhach') {
          setStyle(nhietDanEl, 'display', 'block');
          if (isTamLo) {
            if (p0.nhietDan > 0) {
              const decayPct = Math.max(0, Math.min(100, (p0.nhietDanDecayTicks / TAM_LO_NHIET_DAN_DECAY_TICKS) * 100));
              const sec = Math.max(1, Math.ceil(p0.nhietDanDecayTicks / TAM_LO_TICKS_PER_REAL_SEC));
              setText(nhietDanTextEl, `${t('combat.nhietDanHud', { count: p0.nhietDan })} (${sec}s)`);
              setStyle(nhietDanFillEl, 'width', `${decayPct.toFixed(1)}%`);
            } else {
              setText(nhietDanTextEl, t('combat.nhietDanHud', { count: 0 }));
              setStyle(nhietDanFillEl, 'width', '0.0%');
            }
          } else {
            setText(nhietDanTextEl, t('combat.nhietDanHud', { count: p0.nhietDan }));
            setStyle(nhietDanFillEl, 'width', `${Math.min(100, (p0.nhietDan / NHIET_DAN_MAX) * 100).toFixed(1)}%`);
          }
        } else {
          setStyle(nhietDanEl, 'display', 'none');
        }
      }

      // Fade controls hint after 10s of first match
      if (controlsHintEl) {
        if (firstMatchElapsedSeconds >= HINT_FADE_SECONDS) {
          setClass(controlsHintEl, `${styles.controlsHintPill ?? ''} ${styles.controlsHintHidden ?? ''}`);
        } else {
          setClass(controlsHintEl, styles.controlsHintPill ?? '');
        }
      }
    },
    unmount(): void {
      root?.remove();
      root = null;
      p1Hud = null;
      p2Hud = null;
      roundCenterEl = null;
      tlcCenterEl = null;
      tlcBlueScoreEl = null;
      tlcRedScoreEl = null;
      tlcTimerEl = null;
      tlcWaitEl = null;
      tlcRespawnEl = null;
      tlcKillFeedEl = null;
      tamLoMinimap?.dispose();
      tamLoMinimap = null;
      tamLoBuffBar?.dispose();
      tamLoBuffBar = null;
      tamLoRoster?.dispose();
      tamLoRoster = null;
      tamLoDeathEl = null;
      tamLoDeathSecEl = null;
      tamLoAlertEl = null;
      tamLoAlertTimer = 0;
      noticeEl = null;
      noticeTimer = 0;
      tangHinhBuffEl = null;
      tangHinhSweepEl = null;
      tangHinhSecEl = null;
      cuongKhiBuffEl = null;
      cuongKhiSweepEl = null;
      cuongKhiSecEl = null;
      lastDocTanCount = -1;
      lastDocTanCharge = -1;
      lastDocTanChar = '';
      docTanFlashTimer = 0;
      docTanFlashFrom = -1;
      docTanFlashTo = -1;
      lastDocTanFlashOn = false;
      tamLoAnnounceEl = null;
      announceQueue.length = 0;
      announceTimer = 0;
      tamLoRecallEl = null;
      tamLoRecallTextEl = null;
      tamLoRecallFillEl = null;
      tamLoShop?.dispose();
      tamLoShop = null;
      tlcTabBackdrop = null;
      tlcTabCard = null;
      window.removeEventListener('resize', onTlcTabResize);
      tlcTabTimerEl = null;
      tlcTabScoreEls = [null, null];
      tlcTabTbodies = [null, null];
      tlcTabRows.clear();
      tlcTabScratch[0].length = 0;
      tlcTabScratch[1].length = 0;
      tlcTabOrderedIds = [[], []];
      tlcTabOpen = false;
      tlcTabPaused = false;
      tlcTabAccumDt = 0;
      tlcTabLastRefreshMs = -Infinity;
      tlcTabForceRefresh = false;
      tlcTabRefreshCount = 0;
      lastTlcTabTargetId = null;
      lastWorldRef = null;
      killFeedEntries.length = 0;
      killFeedDirty = false;
      roundLabelEl = null;
      p1GemsWrap = null;
      p2GemsWrap = null;
      p1GemEls = [];
      p2GemEls = [];
      if (hotbarKeyHandler) window.removeEventListener('keydown', hotbarKeyHandler);
      window.removeEventListener('pointerup', clearHotbarDrag);
      hotbarKeyHandler = null;
      hotSlots.length = 0;
      pickedSlot = null;
      hoverSlot = null;
      hotCharId = null;
      tipEl = null;
      tipNameEl = null;
      tipDescEl = null;
      controlsHintEl = null;
      comboEl = null;
      comboTextEl = null;
      comboFillEl = null;
      nhietDanEl = null;
      nhietDanTextEl = null;
      nhietDanFillEl = null;
      blueRosterBox = null;
      redRosterBox = null;
      blueRosterHeader = null;
      redRosterHeader = null;
      blueRosterRowsWrap = null;
      redRosterRowsWrap = null;
      spectatingEl = null;
      freeCamHintEl = null;
      rosterRows.clear();
      rosterBuiltCount = -1;
      renderedMajority = 0;
    },
  };
}
