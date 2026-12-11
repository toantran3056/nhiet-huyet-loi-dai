import { TLC_TIER_HP_MULT } from './config';
import type { BalanceId, CharacterDef, FighterTier, ProcDef } from './types';

export const DEFAULT_CHARACTER_ID = 'thietThuong';

/** Thiết Thương procs, all rolled once per Phong Lôi cast (see rollProcs in procs.ts). */
export const THIET_THUONG_PROCS: readonly ProcDef[] = [
  { id: 'nguTinh', skillId: 'phongLoi', chance: 0.35, group: 'exclusive' },
  { id: 'nhatDiem', skillId: 'phongLoi', chance: 0.23, group: 'exclusive' },
  { id: 'baoKich', skillId: 'phongLoi', chance: 0.25, group: 'independent' },
];

export const THIET_THUONG: CharacterDef = {
  id: 'thietThuong',
  nameKey: 'char.thietThuong',
  maxHp: 1000,
  attackRange: 2.2,
  /** Skill ids for slots F1..F5 (null = empty slot). */
  skills: ['phongLoi', null, null, null, 'kinhCong'],
  passives: [],
  procs: THIET_THUONG_PROCS,
  available: true,
};

const px = (id: string, skillId: string, chance: number, bonusPct: number): ProcDef =>
  ({ id, skillId, chance, bonusPct, group: 'independent' });

export const KIEM_KHACH: CharacterDef = {
  id: 'kiemKhach', nameKey: 'char.kiemKhach', maxHp: 900, attackRange: 1.3,
  skills: ['kiemPhap', null, null, null, 'kinhCong'], passives: ['ne', 'hutMau'],
  procs: [px('baoKiem', 'kiemPhap', 0.3, 2.5)],
  dodge: { mode: 'hit', chance: 0.4 },
  lifesteal: { chance: 0.2, damageMult: 2 },
  available: true,
};

export const CUNG_THU: CharacterDef = {
  id: 'cungThu', nameKey: 'char.cungThu', maxHp: 850, attackRange: 11,
  skills: ['lienTien', null, null, null, 'kinhCong'], passives: [],
  procs: [px('xaTien', 'lienTien', 0.2, 0.35), px('baoTien', 'lienTien', 0.5, 0.9), px('hoaTien', 'lienTien', 0.35, 0.65)],
  available: true,
};

export const NINJA: CharacterDef = {
  id: 'ninja', nameKey: 'char.ninja', maxHp: 800, attackRange: 1.3,
  skills: ['nhatKich', 'baoDoc', 'luotNinja', null, 'kinhCong'], passives: ['neChieu'],
  normal: { duration: 30, commitTick: 12, hits: [{ tick: 12, damage: 50 }] },
  autoRepeatF1: true,
  procs: [
    px('ninjaBaoKich', 'nhatKich', 0.15, 2.0),
    px('noKich', 'nhatKich', 0.2, 2.0),
    { id: 'amAnhSatKich', skillId: 'nhatKich', chance: 0.2, group: 'independent' },
  ],
  dodge: { mode: 'cast', chance: 0.3 }, available: true,
};

export const QUYEN_SU: CharacterDef = {
  id: 'quyenSu', nameKey: 'char.quyenSu', maxHp: 1100, attackRange: 1.3,
  skills: ['luot', 'quyenLien', 'chuong', null, 'kinhCong'], passives: [],
  procs: [
    { id: 'khoaChan', skillId: 'luot', chance: 0.15, group: 'independent', status: 'root' },
    px('noChuong', 'quyenLien', 0.35, 1.0),
    px('noChuong', 'chuong', 0.35, 1.0),
    px('quyenChanVu', 'chuong', 0.35, 2.0),
  ],
  available: true,
};

const DAO_KHACH_PROCS = (skillId: string): readonly ProcDef[] => [
  px('daoBaoKich', skillId, 0.15, 0.45),
  px('daoPhaGiap', skillId, 0.3, 0.3),
  px('daoChanVu', skillId, 0.05, 1.25),
];

export const DAO_KHACH: CharacterDef = {
  id: 'daoKhach',
  nameKey: 'char.daoKhach',
  maxHp: 1200,
  attackRange: 1.3,
  normal: {
    duration: 60,
    commitTick: 24,
    hits: [{ tick: 24, damage: 50 }],
    variants: [
      { animId: 'daoNormalA', commitTick: 24, hits: [{ tick: 24, damage: 50 }] },
      { animId: 'daoNormalB', commitTick: 24, hits: [{ tick: 24, damage: 50 }] },
    ],
  },
  skills: ['daoPhap', 'thienMaQuangHuyet', null, null, 'kinhCong'],
  passives: ['phanDon'],
  procs: [...DAO_KHACH_PROCS('daoPhap'), ...DAO_KHACH_PROCS('thienMaQuangHuyet')],
  reflect: { chance: 0.3 },
  available: true,
};

export const DAI_PHU: CharacterDef = {
  id: 'daiPhu',
  nameKey: 'char.daiPhu',
  maxHp: 900,
  attackRange: 6,
  skills: ['thanChuong', 'suyNhuoc', 'giaiDoc', null, 'kinhCong'],
  passives: ['hoiXuanTran'],
  procs: [
    px('daiChanVu', 'thanChuong', 0.2, 3.0),
    px('daiBaoKich', 'thanChuong', 0.35, 0.3),
  ],
  available: true,
};

/** 16l Bách Phong: HP gambler. F1 = 300 + HP lost, F2 = pay 400 HP then 250 + HP lost; 25% cast dodge, 20% Bất tử, 30% Chân Vũ. */
export const BACH_PHONG: CharacterDef = {
  id: 'bachPhong',
  nameKey: 'char.bachPhong',
  maxHp: 850,
  attackRange: 6,
  skills: ['bachPhongF1', 'bachPhongF2', null, null, 'kinhCong'],
  passives: ['batTu'],
  procs: [
    px('bachPhongChanVu', 'bachPhongF1', 0.3, 1.0),
    px('bachPhongChanVu', 'bachPhongF2', 0.3, 1.0),
  ],
  dodge: { mode: 'cast', chance: 0.25 },
  undying: { chance: 0.2, hp: 450 },
  autoRepeatF1: true,
  normalIsF1: true,
  available: true,
};

/** Registry of all characters; add new characters here (set `available: true` until playable). */
export const CHARACTERS: Readonly<Record<string, CharacterDef>> = {
  thietThuong: THIET_THUONG,
  kiemKhach: KIEM_KHACH,
  cungThu: CUNG_THU,
  ninja: NINJA,
  quyenSu: QUYEN_SU,
  daoKhach: DAO_KHACH,
  daiPhu: DAI_PHU,
  bachPhong: BACH_PHONG,
};


// ---------------------------------------------------------------------------------------------------------------------
// 16r: balance set "v2" ("Mới (thử nghiệm)"). Every v2 character is the v1 definition with the overrides below; the sim
// picks the table from `world.config.balance` (no module-level state). Bách Phong is identical in both sets.
// ---------------------------------------------------------------------------------------------------------------------

/** 16r Hồi Xuân Trận max-HP bonus per balance set. */
export const HOI_XUAN_MAX_HP_BONUS_V1 = 50;
export const HOI_XUAN_MAX_HP_BONUS_V2 = 80;
export function hoiXuanBonusOf(balance: BalanceId | undefined): number {
  return balance === 'v2' ? HOI_XUAN_MAX_HP_BONUS_V2 : HOI_XUAN_MAX_HP_BONUS_V1;
}

/** 16r v2 per-skill base damage overrides (single-hit skills). Đại phu Thần Chưởng 175 -> 200. */
export const SKILL_BASE_DAMAGE_V2: Readonly<Record<string, number>> = { thanChuong: 200 };

/** 16r Tụ Kiếm: +25% per stack (max 3) on the next landed cast. */
export const TU_KIEM_MAX = 3;
export const TU_KIEM_BONUS_PCT = 0.25;
/** 16r Bạo Độc v2: poisoned targets take +7% damage while poisoned. */
export const BAO_DOC_V2_VULN_MULT = 1.07;
/** Khiên Khí: 35% of damage goes to the shield first. */
export const SHIELD_ABSORB = 0.35;

const pxv = (id: string, skillId: string, chance: number, bonusPct: number, extra: Partial<ProcDef> = {}): ProcDef =>
  ({ id, skillId, chance, bonusPct, group: 'independent', ...extra });

export const THIET_THUONG_V2: CharacterDef = {
  ...THIET_THUONG,
  maxHp: 950,
  procs: [
    { id: 'nguTinh', skillId: 'phongLoi', chance: 0.35, group: 'exclusive', bonusPct: 0.2 },
    { id: 'nhatDiem', skillId: 'phongLoi', chance: 0.25, group: 'exclusive', spearBonusPct: 1.0 },
    pxv('baoKich', 'phongLoi', 0.25, 0.6),
    pxv('lietPhong', 'phongLoi', 0.25, 0.8, { upgradeOf: 'nguTinh' }),
  ],
  defenses: [{ id: 'thietBich', chance: 0.2, mult: 0.75 }],
};

const { lifesteal: _kiemLifestealV1, ...KIEM_KHACH_BASE } = KIEM_KHACH;
void _kiemLifestealV1;
export const KIEM_KHACH_V2: CharacterDef = {
  ...KIEM_KHACH_BASE,
  maxHp: 950,
  procs: [pxv('baoKiem', 'kiemPhap', 0.3, 1.2), pxv('kiemKhi', 'kiemPhap', 0.2, 0.35)],
  dodge: { mode: 'hit', chance: 0.4, reward: 'tuKiem' },
  defenses: [{ id: 'hoThe', chance: 0.25, mult: 0.5 }],
  leech: { chance: 0.25, ratio: 0.5 },
  undying: { chance: 0.15, hp: 100, procId: 'taiSinh' },
  rageGain: { id: 'khiNo', chance: 0.2, hits: 2 },
};

export const CUNG_THU_V2: CharacterDef = {
  ...CUNG_THU,
  maxHp: 750,
  maxShield: 350,
  shield: {
    id: 'khienKhi',
    absorb: SHIELD_ABSORB,
    regenPerSec: 25,
    rageRegenMult: 1.2,
    refill: { id: 'hoiKhien', chance: 0.2, belowFrac: 0.5 },
  },
  procs: [
    pxv('cuongTien', 'lienTien', 0.35, 0.4),
    pxv('loiTien', 'lienTien', 0.25, 0.4),
    { id: 'huyetTien', skillId: 'lienTien', chance: 0.2, group: 'independent', maxHpPct: 0.2 },
    pxv('khacChe', 'lienTien', 0.2, 0.2, { vsChar: 'kiemKhach' }),
  ],
  defenses: [{ id: 'khacChe', chance: 0.2, mult: 0.85, vsChar: 'daoKhach' }],
  healOnHit: [{ id: 'hoiHuyet', chance: 0.2, ratio: 0.5, maxHeal: 300, belowHpFrac: 0.5 }],
  uatKhi: { id: 'uatKhi', chance: 0.4, max: 3, bonusPct: 0.4 },
  quanChien: { id: 'quanChien', radius: 7, perEnemy: 0.06, maxEnemies: 5 },
};

export const NINJA_V2: CharacterDef = {
  ...NINJA,
  maxHp: 850,
  procs: [
    { id: 'noKich', skillId: 'nhatKich', chance: 0.18, bonusPct: 2.0, group: 'exclusive' },
    { id: 'ninjaBaoKich', skillId: 'nhatKich', chance: 0.22, bonusPct: 1.0, group: 'exclusive' },
    { id: 'amAnhSatKich', skillId: 'nhatKich', chance: 0.25, group: 'exclusive' },
    pxv('lienSat', 'nhatKich', 0.25, 2.0, { upgradeOf: 'ninjaBaoKich' }),
  ],
  defenses: [{ id: 'nhuThan', chance: 0.2, mult: 0.7 }],
  healOnHit: [{ id: 'hoiKhi', chance: 0.15, ratio: 0.2 }],
};

export const QUYEN_SU_V2: CharacterDef = {
  ...QUYEN_SU,
  maxHp: 1150,
  procs: [
    { id: 'khoaChan', skillId: 'luot', chance: 0.15, group: 'independent', status: 'root' },
    pxv('noChuong', 'quyenLien', 0.35, 0.3, { rageBonusPct: 0.6 }),
    pxv('noChuong', 'chuong', 0.35, 0.3, { rageBonusPct: 0.6, highChance: 0.55 }),
    pxv('chanVu', 'quyenLien', 0.3, 0.45, { needCombo: 1 }),
    pxv('chanVu', 'chuong', 0.35, 1.0),
  ],
  dodgePunish: { id: 'khoaChan', chance: 0.35, rootTicks: 120 },
  defenses: [
    { id: 'thietCot', chance: 0.15, mult: 0 },
    { id: 'kimThan', chance: 0.25, mult: 0.7, minDmgHpFrac: 0.5 },
    { id: 'hoThe', chance: 0.15, mult: 0.8 },
  ],
  rage: { hitWeight: 1.5, dealtMult: 1.1, takenMult: 0.9 },
};

const DAO_KHACH_PROCS_V2 = (skillId: string): readonly ProcDef[] => [
  pxv('daoPhaGiap', skillId, 0.3, 0.3),
  pxv('daoBaoKich', skillId, 0.2, 0.45),
  pxv('chanVu', skillId, 0.15, 0.6),
];

export const DAO_KHACH_V2: CharacterDef = {
  ...DAO_KHACH,
  procs: [...DAO_KHACH_PROCS_V2('daoPhap'), ...DAO_KHACH_PROCS_V2('thienMaQuangHuyet')],
  reflect: { chance: 0.25, boost: { id: 'phanChan', chance: 0.2, mult: 2 } },
};

export const DAI_PHU_V2: CharacterDef = {
  ...DAI_PHU,
  procs: [
    pxv('daiChanVu', 'thanChuong', 0.2, 2.0),
    pxv('dieuThu', 'thanChuong', 0.3, 0.35),
    pxv('songDieu', 'thanChuong', 0.25, 0.7, { upgradeOf: 'dieuThu' }),
  ],
  dodge: { mode: 'hit', chance: 0.15, reward: 'none', procId: 'aoAnh' },
  rageOnHit: { id: 'tinhNo', chance: 0.08 },
};

/** 16r: v2 character table (same ids as `CHARACTERS`). */
export const CHARACTERS_V2: Readonly<Record<string, CharacterDef>> = {
  thietThuong: THIET_THUONG_V2,
  kiemKhach: KIEM_KHACH_V2,
  cungThu: CUNG_THU_V2,
  ninja: NINJA_V2,
  quyenSu: QUYEN_SU_V2,
  daoKhach: DAO_KHACH_V2,
  daiPhu: DAI_PHU_V2,
  bachPhong: BACH_PHONG,
};

/** Character table of a balance set ('v1' when omitted). */
export function charactersOf(balance?: BalanceId): Readonly<Record<string, CharacterDef>> {
  return balance === 'v2' ? CHARACTERS_V2 : CHARACTERS;
}

/** Dev-only (`?unlockAll=1`, offline): treat locked characters as playable. */
let unlockAll = false;
export function setUnlockAllCharacters(on: boolean): void {
  unlockAll = on;
}
export function isCharacterSelectable(id: string): boolean {
  const c = CHARACTERS[id];
  return !!c && (c.available || unlockAll);
}

/** Look up a character; unknown ids fall back to the default character. */
export function getCharacter(characterId: string | undefined | null, balance?: BalanceId): CharacterDef {
  const table = charactersOf(balance);
  if (characterId && Object.prototype.hasOwnProperty.call(table, characterId)) {
    return table[characterId]!;
  }
  return table.thietThuong ?? THIET_THUONG;
}

export function listAvailableCharacters(balance?: BalanceId): CharacterDef[] {
  return Object.values(charactersOf(balance)).filter((c) => c.available);
}

export function listAllCharacters(balance?: BalanceId): CharacterDef[] {
  return Object.values(charactersOf(balance));
}

/** Effective range (m) of `skill` for a fighter: the character's attackRange override, else the skill's own range. */
export function effectiveRange(
  fighter: { readonly characterId?: string | null },
  skill: { readonly range: number; readonly fixedRange?: boolean },
  balance?: BalanceId,
): number {
  if (skill.fixedRange) return skill.range;
  return getCharacter(fighter.characterId, balance).attackRange ?? skill.range;
}

/** Max shield of a fighter in a match ('v1' / no shield = 0). Scaled by the TLC tier HP multiplier like max HP. */
export function maxShieldOf(
  config: { readonly balance?: BalanceId; readonly mode?: string },
  characterId: string | undefined | null,
  tier: FighterTier | undefined,
): number {
  const base = getCharacter(characterId, config.balance).maxShield ?? 0;
  if (base <= 0) return 0;
  const hpMult = config.mode === 'theLucChien' && tier !== undefined ? TLC_TIER_HP_MULT[tier] : 1;
  return hpMult === 1 ? base : Math.round(base * hpMult);
}

/** First selectable character not in `used`; when all are used, the least-used one (ties by registry order). */
export function pickUnusedCharacter(used: readonly string[]): string {
  let best = DEFAULT_CHARACTER_ID;
  let bestCount = Infinity;
  for (const id of Object.keys(CHARACTERS)) {
    if (!isCharacterSelectable(id)) continue;
    const n = used.filter((u) => u === id).length;
    if (n < bestCount) {
      best = id;
      bestCount = n;
    }
  }
  return best;
}

/**
 * Make the first `count` entries of a team distinct as far as possible. `reserved` are characters already taken on the
 * team (e.g. the player). Earlier slots keep their pick unless it clashes (or is not selectable); returns a new array.
 */
export function assignDistinctCharacters(reserved: readonly string[], chars: readonly string[], count: number): string[] {
  const out = [...chars];
  const used = [...reserved];
  for (let i = 0; i < count; i += 1) {
    const cur = out[i];
    const pick = cur !== undefined && isCharacterSelectable(cur) && !used.includes(cur) ? cur : pickUnusedCharacter(used);
    out[i] = pick;
    used.push(pick);
  }
  return out;
}
