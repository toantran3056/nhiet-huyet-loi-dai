import { t, type I18nParams } from '../i18n';
import {
  AN_SAT_BURST_PER_MARK,
  AN_SAT_MAX,
  AN_SAT_TICKS,
  BAO_DOC_V2_VULN_MULT,
  CHAY_MAU_INTERVAL,
  CHAY_MAU_PER_MARK,
  CHAY_MAU_TICKS,
  CHIEN_HON_DEALT_MULT,
  CHIEN_HON_TAKEN_MULT,
  CHIEN_HON_TICKS,
  HOI_XUAN_REGEN_PER_SEC_V2,
  NO_TAM_DEALT_MULT,
  NO_TAM_TAKEN_MULT,
  NO_TAM_TICKS,
  PHA_THE_TICKS,
  PHA_THE_VULN_MULT,
  SHIELD_ABSORB,
  TAM_LO_CAM_DUOC_TICKS,
  TAM_LO_PHA_KHI_TICKS,
  TU_KIEM_CAP,
  TU_KIEM_MAX,
  TU_KIEM_TICKS,
  charactersOf,
  hoiXuanBonusOf,
  maxShieldOf,
} from '../sim/characters';
import {
  BOSS_BUFF_DEF_MULT,
  BOSS_BUFF_DMG_MULT,
  BOSS_BUFF_DURATION_TICKS,
  BOSS_BUFF_MAX_HP,
  RAGE_CHANCE_BONUS,
  RAGE_DAMAGE_DEALT_MULT,
  RAGE_DAMAGE_TAKEN_MULT,
  RAGE_DURATION_TICKS,
  modeTicks,
  TOC_KICH_BASE_DMG_MULT,
  TOC_KICH_SPEED_MULT,
} from '../sim/config';
import {
  COMBO_EXPIRE_TICKS,
  COMBO_MAX,
  COT_TRAN_DRAIN_PER_SEC,
  COT_TRAN_MIN_HP,
  COT_TRAN_RADIUS,
  CUONG_KHI_DURATION_TICKS,
  CUONG_KHI_SPEED_MULT,
  HOI_XUAN_DEF_MULT,
  HOI_XUAN_DMG_MULT,
  LONG_QUYEN_CHANCE_BONUS,
  LONG_QUYEN_DMG_MULT,
  LONG_QUYEN_DURATION_TICKS,
  LONG_QUYEN_HP_RATIO,
  LONG_QUYEN_RANGE_BONUS,
  NHIET_DAN_MAX,
  NINJA_STORED_TICKS,
  TAM_LO_THIEN_MA_NHIET_DAN_BONUS_PCT,
  TANG_HINH_DURATION_TICKS,
  TANG_HINH_SPEED_MULT,
  THIEN_LOI_SLOW,
  THIEN_LOI_SLOW_TICKS,
  cotTranDamageAtLevel,
  getSkill,
  hoiXuanLingerTicksOf,
  kinhCongDurationOf,
  kinhCongSpeedMultOf,
  rootTicksOf,
} from '../sim/skills';
import {
  BUFF_BLUE_EXTRA_EVERY,
  BUFF_BLUE_TICKS,
  BUFF_EYE_RADIUS,
  BUFF_EYE_SPEED,
  BUFF_EYE_TICKS,
  BUFF_ICE_AURA_RADIUS,
  BUFF_ICE_DMG,
  BUFF_ICE_MINION_STRUCT_DMG,
  BUFF_ICE_MINION_TAKEN,
  BUFF_ICE_RECALL_MULT,
  BUFF_ICE_TICKS,
  BUFF_RED_BURN_PCT_PER_SEC,
  BUFF_RED_BURN_TICKS,
  BUFF_RED_REGEN_CALM_TICKS,
  BUFF_RED_REGEN_PCT_PER_SEC,
  BUFF_RED_SLOW,
  BUFF_RED_SLOW_TICKS,
  BUFF_RED_TICKS,
  BUFF_VIKING_DMG,
  BUFF_VIKING_HP,
  BUFF_VIKING_TICKS,
} from '../sim/tamLo/jungle';
import {
  ITEM_ARMOR_BREAK_MAX,
  ITEM_ARMOR_BREAK_PCT,
  ITEM_ARMOR_BREAK_TICKS,
  ITEM_AURA_PCT_PER_SEC,
  ITEM_AURA_RADIUS,
  ITEM_HEAL_CUT,
  ITEM_HEAL_CUT_TICKS,
  ITEM_INVULN_TICKS,
  ITEM_PHU_SHIELD_TICKS,
  ITEM_REGEN_CALM_TICKS,
  ITEM_REGEN_PCT_PER_SEC,
  ITEM_VENOM_TICKS,
  ITEM_WIND_BONUS,
  ITEM_WIND_IDLE_TICKS,
  POTION_HEAL_PCT,
  POTION_HEAL_TICKS,
  hasTamLoItem,
} from '../sim/tamLo/items';
import { TAM_LO_RECALL_TICKS, TAM_LO_REVEAL_TICKS, TAM_LO_TICKS_PER_REAL_SEC } from '../sim/tamLo/mapConfig';
import type { BalanceId, FighterState } from '../sim/types';

/**
 * 24b Tam Lộ status icons: every timed (or stacking / standing) effect on a hero, built from its FighterState.
 * Pure data (no DOM) so it can be unit-tested; `tamLoBuffBar.ts` renders the list. Every number in a tooltip is read
 * from the constant the sim uses (Tam Lộ values: `getSkill(.., 'tamLo')`, `rootTicksOf('tamLo')`, ...).
 *
 * Sim ticks: 48 ticks = 1 real second in Tam Lộ (60Hz sim at game speed 0.8), so every "s" shown is real seconds.
 */
export type TamLoStatusKind = 'buff' | 'debuff';

/** Icon source: an existing item / skill icon, or a small drawn glyph (`glyph` key of STATUS_GLYPHS) on a tinted tile. */
export type TamLoStatusIcon =
  | { readonly item: string }
  | { readonly skill: string; readonly color: string; readonly glyph: string }
  | { readonly glyph: string; readonly color: string };

export interface TamLoStatusEntry {
  /** Stable key (DOM reuse + tests). */
  readonly key: string;
  readonly kind: TamLoStatusKind;
  /** Remaining sim ticks (0 = no duration: stacks / standing effect). */
  readonly ticks: number;
  /** Full duration in ticks for the clock sweep (0 when `ticks` is 0). */
  readonly total: number;
  /** Stack / point count shown in the corner (omitted when the effect has no stacks). */
  readonly stacks?: number;
  /** Short amount text shown instead of a countdown (shield values). */
  readonly amount?: string;
  readonly icon: TamLoStatusIcon;
  readonly name: string;
  /** Effect text with the real numbers. */
  readonly tip: string;
}

export interface TamLoStatusContext {
  /** Balance set of the match ('v1' default). */
  readonly balance?: BalanceId;
  /** Other fighters (for the Hồi Xuân Ngọc aura of allies); optional. */
  readonly fighters?: readonly FighterState[];
}

const TPS = TAM_LO_TICKS_PER_REAL_SEC;

/** Vietnamese number: up to 2 decimals, comma separator, no trailing zeros. */
export function viNum(v: number): string {
  const r = Math.round(v * 100) / 100;
  return String(r).replace('.', ',');
}
/** Percent of a fraction (0.15 -> "15"). */
const pct = (frac: number): string => viNum(frac * 100);
/** Percent change of a multiplier (1.25 -> "25", 0.75 -> "25"). */
const multPct = (mult: number): string => viNum(Math.abs(mult - 1) * 100);
/** Real seconds of a tick count. */
const secs = (ticks: number): string => viNum(ticks / TPS);

/** Seconds shown on a buff icon (ceil, real seconds). */
export function tamLoBuffSecondsLeft(ticks: number): number {
  return Math.max(0, Math.ceil(ticks / TPS));
}

/** Countdown text: "1:30" from a minute, whole seconds down to 3s, then one decimal ("2.4"). */
export function formatStatusSeconds(ticks: number): string {
  if (ticks <= 0) return '';
  const s = ticks / TPS;
  if (s < 3) return (Math.ceil(s * 10) / 10).toFixed(1);
  const whole = Math.ceil(s);
  return whole >= 60 ? `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}` : String(whole);
}

function tr(key: string, params?: I18nParams): string {
  return t(`tamLo.status.${key}`, params);
}

/**
 * Every effect currently on `f` (empty when dead). Order: debuffs first (most urgent), then buffs; jungle buffs keep
 * their old order (Xanh, Đỏ, Hàn Băng, Viking, Mắt).
 */
export function buildTamLoStatusEffects(f: FighterState, ctx: TamLoStatusContext = {}): TamLoStatusEntry[] {
  const balance = ctx.balance ?? 'v1';
  const v2 = balance === 'v2';
  const inv = f.inv;
  const debuffs: TamLoStatusEntry[] = [];
  const buffs: TamLoStatusEntry[] = [];
  const add = (
    list: TamLoStatusEntry[],
    key: string,
    ticks: number,
    total: number,
    icon: TamLoStatusIcon,
    params?: I18nParams,
    extra?: { stacks?: number; amount?: string },
  ): void => {
    const tk = Math.max(0, ticks);
    list.push({
      key,
      kind: list === debuffs ? 'debuff' : 'buff',
      ticks: tk,
      total: tk > 0 ? Math.max(total, tk) : 0,
      icon,
      name: tr(key),
      tip: tr(`${key}.tip`, params),
      ...(extra?.stacks !== undefined ? { stacks: extra.stacks } : {}),
      ...(extra?.amount !== undefined ? { amount: extra.amount } : {}),
    });
  };
  const debuff = (key: string, ticks: number, total: number, icon: TamLoStatusIcon, params?: I18nParams, extra?: { stacks?: number; amount?: string }): void =>
    add(debuffs, key, ticks, total, icon, params, extra);
  const buff = (key: string, ticks: number, total: number, icon: TamLoStatusIcon, params?: I18nParams, extra?: { stacks?: number; amount?: string }): void =>
    add(buffs, key, ticks, total, icon, params, extra);

  // --- Debuffs (from enemies / monsters) -----------------------------------------------------------------------------
  if (f.rootTicks > 0) debuff('root', f.rootTicks, rootTicksOf('tamLo'), { glyph: 'chain', color: '#7c5a2a' });
  if (f.poisonTicks > 0) {
    const eff = getSkill('baoDoc', 'tamLo')?.effect;
    const poison = eff?.type === 'poison' ? eff : null;
    debuff(
      v2 ? 'poisonV2' : 'poison',
      f.poisonTicks,
      poison?.durationTicks ?? 0,
      { skill: 'baoDoc', glyph: 'skull', color: '#4d7c0f' },
      { cut: poison?.maxHpCut ?? 0, vuln: multPct(BAO_DOC_V2_VULN_MULT) },
    );
  }
  if (f.suyNhuocTicks > 0) {
    const eff = getSkill('suyNhuoc', 'tamLo')?.effect;
    const sn = eff?.type === 'suyNhuoc' ? eff : null;
    debuff(
      'suyNhuoc',
      f.suyNhuocTicks,
      sn?.durationTicks ?? 0,
      { skill: 'suyNhuoc', glyph: 'down', color: '#6d28d9' },
      { dmg: multPct(sn?.dmgMult ?? 1), vuln: multPct(sn?.vulnMult ?? 1), hp: f.suyNhuocHpCut, ratio: pct(sn?.maxHpRatio ?? 0) },
    );
  }
  if (f.camDuocTicks > 0) debuff('camDuoc', f.camDuocTicks, TAM_LO_CAM_DUOC_TICKS, { glyph: 'noPotion', color: '#9f1239' });
  if (f.phaKhiTicks > 0) debuff('phaKhi', f.phaKhiTicks, TAM_LO_PHA_KHI_TICKS, { glyph: 'brokenRing', color: '#475569' });
  if (f.phaTheTicks > 0) debuff('phaThe', f.phaTheTicks, modeTicks('tamLo', PHA_THE_TICKS), { glyph: 'crack', color: '#b45309' }, { pct: multPct(PHA_THE_VULN_MULT) });
  if (f.bleedTicks > 0) {
    debuff('bleed', f.bleedTicks, modeTicks('tamLo', CHAY_MAU_TICKS), { glyph: 'drop', color: '#b91c1c' }, { dmg: f.bleedDps, every: secs(modeTicks('tamLo', CHAY_MAU_INTERVAL)) });
  }
  if (inv.burnTicks > 0) {
    debuff('burn', inv.burnTicks, BUFF_RED_BURN_TICKS, { glyph: 'flame', color: '#ea580c' }, {
      pct: pct(BUFF_RED_BURN_PCT_PER_SEC),
      total: inv.burnTotal,
    });
  }
  if (inv.slowTicks > 0) debuff('slow', inv.slowTicks, BUFF_RED_SLOW_TICKS, { glyph: 'snail', color: '#0369a1' }, { pct: pct(BUFF_RED_SLOW) });
  if (inv.shockTicks > 0) debuff('shock', inv.shockTicks, THIEN_LOI_SLOW_TICKS, { skill: 'thienLoi', glyph: 'snail', color: '#1d4ed8' }, { pct: pct(THIEN_LOI_SLOW) });
  if (inv.venomTicks > 0) debuff('venom', inv.venomTicks, ITEM_VENOM_TICKS, { item: 'docXaCham' }, { dmg: inv.venomTotal, sec: secs(ITEM_VENOM_TICKS) });
  if (inv.healCutTicks > 0) debuff('healCut', inv.healCutTicks, ITEM_HEAL_CUT_TICKS, { item: 'tanHuyetPhan' }, { pct: pct(ITEM_HEAL_CUT) });
  if (inv.abTicks > 0 && inv.abStacks > 0) {
    debuff(
      'armorBreak',
      inv.abTicks,
      ITEM_ARMOR_BREAK_TICKS,
      { item: 'phaGiapChuy' },
      { pct: pct(ITEM_ARMOR_BREAK_PCT * inv.abStacks), per: pct(ITEM_ARMOR_BREAK_PCT), stacks: inv.abStacks, max: ITEM_ARMOR_BREAK_MAX },
      { stacks: inv.abStacks },
    );
  }
  const enemyTeam = f.teamId === 0 ? 1 : 0;
  const revealed = f.revealTicks?.[enemyTeam] ?? 0;
  if (revealed > 0) debuff('revealed', revealed, TAM_LO_REVEAL_TICKS, { glyph: 'eyeOpen', color: '#be123c' });

  // --- Jungle buffs ----------------------------------------------------------------------------------------------------
  if (inv.buffBlue > 0) {
    buff('blue', inv.buffBlue, BUFF_BLUE_TICKS, { glyph: 'jBlue', color: '#2f8fe8' }, { pct: viNum(100 / BUFF_BLUE_EXTRA_EVERY) });
  }
  if (inv.buffRed > 0) {
    buff('red', inv.buffRed, BUFF_RED_TICKS, { glyph: 'jRed', color: '#d6402c' }, {
      burn: pct(BUFF_RED_BURN_PCT_PER_SEC),
      burnSec: secs(BUFF_RED_BURN_TICKS),
      slow: pct(BUFF_RED_SLOW),
      slowSec: secs(BUFF_RED_SLOW_TICKS),
      calm: secs(BUFF_RED_REGEN_CALM_TICKS),
      regen: pct(BUFF_RED_REGEN_PCT_PER_SEC),
    });
  }
  if (inv.buffIce > 0) {
    buff('ice', inv.buffIce, BUFF_ICE_TICKS, { glyph: 'jIce', color: '#38b6d6' }, {
      dmg: pct(BUFF_ICE_DMG),
      r: BUFF_ICE_AURA_RADIUS,
      struct: pct(BUFF_ICE_MINION_STRUCT_DMG),
      taken: pct(BUFF_ICE_MINION_TAKEN),
      recall: pct(1 - BUFF_ICE_RECALL_MULT),
    });
  }
  if (inv.buffViking > 0) {
    buff('viking', inv.buffViking, BUFF_VIKING_TICKS, { glyph: 'jViking', color: '#b7791f' }, {
      hp: pct(BUFF_VIKING_HP),
      hpNow: inv.vikingHp,
      dmg: pct(BUFF_VIKING_DMG),
    });
  }
  const eye = Math.max(inv.eye1, inv.eye2);
  if (eye > 0) buff('eye', eye, BUFF_EYE_TICKS, { glyph: 'jEye', color: '#8b5cf6' }, { r: BUFF_EYE_RADIUS, pct: pct(BUFF_EYE_SPEED) });

  // --- Hero / ally buffs -----------------------------------------------------------------------------------------------
  if (f.rageTicks > 0) {
    buff('rage', f.rageTicks, modeTicks('tamLo', RAGE_DURATION_TICKS), { glyph: 'rage', color: '#dc2626' }, {
      dealt: multPct(RAGE_DAMAGE_DEALT_MULT),
      taken: multPct(RAGE_DAMAGE_TAKEN_MULT),
      chance: pct(RAGE_CHANCE_BONUS),
    });
  }
  if (f.noTamTicks > 0) {
    buff('noTam', f.noTamTicks, modeTicks('tamLo', NO_TAM_TICKS), { glyph: 'rage', color: '#f97316' }, { dealt: multPct(NO_TAM_DEALT_MULT), taken: multPct(NO_TAM_TAKEN_MULT) });
  }
  if (f.chienHonTicks > 0) {
    buff('chienHon', f.chienHonTicks, modeTicks('tamLo', CHIEN_HON_TICKS), { glyph: 'banner', color: '#ca8a04' }, {
      dealt: multPct(CHIEN_HON_DEALT_MULT),
      taken: multPct(CHIEN_HON_TAKEN_MULT),
    });
  }
  if (f.hoiXuanTicks > 0) {
    buff(v2 ? 'hoiXuanV2' : 'hoiXuan', f.hoiXuanTicks, hoiXuanLingerTicksOf('tamLo'), { glyph: 'leaf', color: '#16a34a' }, {
      dmg: multPct(HOI_XUAN_DMG_MULT),
      def: multPct(HOI_XUAN_DEF_MULT),
      hp: hoiXuanBonusOf(balance),
      regen: HOI_XUAN_REGEN_PER_SEC_V2,
      linger: secs(hoiXuanLingerTicksOf('tamLo')),
    });
  }
  if (f.bossBuffTicks > 0) {
    buff('bossBuff', f.bossBuffTicks, BOSS_BUFF_DURATION_TICKS, { glyph: 'crown', color: '#a16207' }, {
      hp: BOSS_BUFF_MAX_HP,
      dmg: multPct(BOSS_BUFF_DMG_MULT),
      def: multPct(BOSS_BUFF_DEF_MULT),
    });
  }
  if (f.kinhCongTicks > 0) {
    buff('kinhCong', f.kinhCongTicks, kinhCongDurationOf(f, 'tamLo'), { skill: 'kinhCong', glyph: 'wing', color: '#0ea5e9' }, { mult: viNum(kinhCongSpeedMultOf(f)) });
  }
  if (f.tangHinhTicks > 0) {
    buff('tangHinh', f.tangHinhTicks, modeTicks('tamLo', TANG_HINH_DURATION_TICKS), { skill: 'tangHinh', glyph: 'wing', color: '#475569' }, { pct: multPct(TANG_HINH_SPEED_MULT) });
  }
  if (f.cuongKhiTicks > 0) {
    buff('cuongKhi', f.cuongKhiTicks, modeTicks('tamLo', CUONG_KHI_DURATION_TICKS), { skill: 'cuongKhi', glyph: 'shield', color: '#ca8a04' }, { amt: Math.round(f.cuongKhiAmount), spd: multPct(CUONG_KHI_SPEED_MULT) });
  }
  if (f.longQuyenTicks > 0) {
    buff('longQuyen', f.longQuyenTicks, modeTicks('tamLo', LONG_QUYEN_DURATION_TICKS), { skill: 'longQuyen', glyph: 'rage', color: '#eab308' }, {
      range: LONG_QUYEN_RANGE_BONUS,
      dmg: multPct(LONG_QUYEN_DMG_MULT),
      hp: pct(LONG_QUYEN_HP_RATIO),
      chance: pct(LONG_QUYEN_CHANCE_BONUS),
    });
  }
  if (f.cotTranOn) {
    buff('cotTran', 0, 0, { skill: 'cotTran', glyph: 'rage', color: '#eab308' }, {
      radius: COT_TRAN_RADIUS,
      drain: COT_TRAN_DRAIN_PER_SEC,
      dmg: cotTranDamageAtLevel(f.level),
      minHp: COT_TRAN_MIN_HP,
    });
  }
  if (f.tuLucTicks > 0) {
    // Tụ Lực only exists in the v2 Thương Khách proc table.
    const proc = charactersOf('v2', 'tamLo').thietThuong?.procs.find((p) => p.id === 'tuLuc')?.selfBuff;
    buff('tuLuc', f.tuLucTicks, modeTicks('tamLo', proc?.ticks ?? 0), { glyph: 'fist', color: '#b45309' }, { pct: pct(proc?.dmgPct ?? 0) });
  }
  if (f.tuKiemTicks > 0 && (f.tuKiem > 0 || f.tuKiemAmt > 0)) {
    buff('tuKiem', f.tuKiemTicks, TU_KIEM_TICKS, { glyph: 'swords', color: '#0891b2' }, {
      amt: Math.round(f.tuKiemAmt),
      n: f.tuKiem,
      max: TU_KIEM_MAX,
      cap: TU_KIEM_CAP,
    }, { stacks: f.tuKiem });
  }
  if (f.anSatTicks > 0 && f.anSat > 0) {
    buff('anSat', f.anSatTicks, AN_SAT_TICKS, { glyph: 'mark', color: '#7e22ce' }, {
      n: f.anSat,
      max: AN_SAT_MAX,
      burst: AN_SAT_BURST_PER_MARK,
      per: CHAY_MAU_PER_MARK,
    }, { stacks: f.anSat });
  }
  if (f.comboTicks > 0 && f.combo > 0) {
    buff('combo', f.comboTicks, COMBO_EXPIRE_TICKS, { glyph: 'fist', color: '#ea580c' }, { n: f.combo, max: COMBO_MAX }, { stacks: f.combo });
  }
  if (f.storedBonusTicks > 0 && f.storedBonus > 0) {
    buff('storedBonus', f.storedBonusTicks, modeTicks('tamLo', NINJA_STORED_TICKS), { glyph: 'mark', color: '#334155' }, { amt: Math.round(f.storedBonus) });
  }
  if (f.tocKichActive || (f.characterId === 'ninja' && f.rageTicks > 0)) {
    buff('tocKich', 0, 0, { glyph: 'wing', color: '#16a34a' }, { spd: viNum(TOC_KICH_SPEED_MULT), dmg: multPct(TOC_KICH_BASE_DMG_MULT) });
  }
  if (f.nhietDan > 0 && f.characterId === 'daoKhach') {
    buff('nhietDan', 0, 0, { glyph: 'flame', color: '#d97706' }, {
      n: f.nhietDan,
      max: NHIET_DAN_MAX,
      pct: pct(TAM_LO_THIEN_MA_NHIET_DAN_BONUS_PCT),
    }, { stacks: f.nhietDan });
  }
  const uat = charactersOf(balance, 'tamLo')[f.characterId]?.uatKhi;
  if (uat && f.uatKhi > 0) {
    buff('uatKhi', 0, 0, { glyph: 'rage', color: '#9333ea' }, { n: f.uatKhi, max: uat.max, pct: pct(uat.bonusPct) }, { stacks: f.uatKhi });
  }
  if (f.shield > 0) {
    const max = maxShieldOf({ balance, mode: 'tamLo' }, f.characterId, f.tier, f.rageTicks > 0);
    buff('shield', 0, 0, { glyph: 'shield', color: '#2563eb' }, { amt: Math.round(f.shield), max, absorb: pct(SHIELD_ABSORB) }, {
      amount: String(Math.round(f.shield)),
    });
  }
  if (f.recallTicks > 0) {
    const total = Math.round(TAM_LO_RECALL_TICKS * (inv.buffIce > 0 ? BUFF_ICE_RECALL_MULT : 1));
    buff('recall', f.recallTicks, total, { glyph: 'home', color: '#0f766e' }, { sec: secs(total) });
  }

  // --- Item effects ----------------------------------------------------------------------------------------------------
  if (inv.invulnTicks > 0) buff('invuln', inv.invulnTicks, ITEM_INVULN_TICKS, { item: 'kimChungTrao' }, { sec: secs(ITEM_INVULN_TICKS) });
  if (inv.phuShieldTicks > 0 && inv.phuShield > 0) {
    buff('phuShield', inv.phuShieldTicks, ITEM_PHU_SHIELD_TICKS, { item: 'hoMenhPhu' }, { amt: Math.round(inv.phuShield) }, {
      amount: String(Math.round(inv.phuShield)),
    });
  }
  if (inv.potionHealTicks > 0) {
    buff('potion', inv.potionHealTicks, POTION_HEAL_TICKS, { item: 'binhKimSang' }, { pct: pct(POTION_HEAL_PCT), sec: secs(POTION_HEAL_TICKS) });
  }
  if (inv.slots.length > 0) {
    if (hasTamLoItem(f, 'longTamGiap') && inv.calmTicks >= ITEM_REGEN_CALM_TICKS) {
      buff('longTamGiap', 0, 0, { item: 'longTamGiap' }, { pct: pct(ITEM_REGEN_PCT_PER_SEC), calm: secs(ITEM_REGEN_CALM_TICKS) });
    }
    if (hasTamLoItem(f, 'phongHanhHai') && inv.idleTicks >= ITEM_WIND_IDLE_TICKS) {
      buff('phongHanhHai', 0, 0, { item: 'phongHanhHai' }, { pct: pct(ITEM_WIND_BONUS), idle: secs(ITEM_WIND_IDLE_TICKS) });
    }
  }
  if (ctx.fighters) {
    const r2 = ITEM_AURA_RADIUS * ITEM_AURA_RADIUS + 1e-9;
    const aura = ctx.fighters.some(
      (o) =>
        o.teamId === f.teamId &&
        o.state !== 'dead' &&
        o.state !== 'respawnHidden' &&
        o.inv.slots.length > 0 &&
        hasTamLoItem(o, 'hoiXuanNgoc') &&
        (o.id === f.id || (o.x - f.x) * (o.x - f.x) + (o.z - f.z) * (o.z - f.z) <= r2),
    );
    if (aura) buff('hoiXuanNgoc', 0, 0, { item: 'hoiXuanNgoc' }, { pct: pct(ITEM_AURA_PCT_PER_SEC), r: ITEM_AURA_RADIUS });
  }
  return [...debuffs, ...buffs];
}
