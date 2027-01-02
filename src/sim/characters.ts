import { LONG_QUYEN_RANGE_BONUS, TLC_TIER_HP_MULT } from './config';
import type { BalanceId, CharacterDef, FighterTier, OnHitFxDef, ProcDef, SimMatchMode } from './types';

export const DEFAULT_CHARACTER_ID = 'thietThuong';
/** 19a: flat starting max-HP bonus added to every Tam Lộ hero at level 1 (excluded from % level/item scaling). */
export const TAM_LO_START_HP_BONUS = 500;
/** 19a: Cung thủ attackRange override in Tam Lộ (11m -> 8.25m, 98: -> 7.25m). */
export const TAM_LO_CUNG_THU_ATTACK_RANGE = 7.25;

/** Thương Khách procs, all rolled once per Phong Lôi cast (see rollProcs in procs.ts). */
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
  skills: ['nhatKich', 'baoDoc', 'luotNinja', 'tangHinh', 'kinhCong'], passives: ['neChieu'],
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
  skills: ['luot', 'quyenLien', 'chuong', 'cuongKhi', 'kinhCong'], passives: [],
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
  attackRange: 7,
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

/** 16s Tụ Kiếm (redone): each dodge stores 35% of the dodged hit's incoming damage (max 3 dodges, cap 600, kept 480 ticks). */
export const TU_KIEM_MAX = 3;
export const TU_KIEM_STORE_RATIO = 0.35;
export const TU_KIEM_CAP = 600;
export const TU_KIEM_TICKS = 480;

/** 16s v2 common effects. */
export const CAM_DUOC_TICKS = 90;
export const PHA_KHI_TICKS = 180;
/** 23a Tam Lộ: Cấm Dược 3s real (144 ticks), Phá Khí 5s real (240 ticks). */
export const TAM_LO_CAM_DUOC_TICKS = 144;
export const TAM_LO_PHA_KHI_TICKS = 240;
export const PHA_THE_TICKS = 300;
export const PHA_THE_VULN_MULT = 1.15;
export const CHIEN_HON_TICKS = 300;
export const CHIEN_HON_RADIUS = 5;
export const CHIEN_HON_DEALT_MULT = 1.1;
export const CHIEN_HON_TAKEN_MULT = 0.9;
export const NO_TAM_TICKS = 300;
export const NO_TAM_RADIUS = 5;
export const NO_TAM_MAX_ALLIES = 5;
export const NO_TAM_DEALT_MULT = 1.25;
export const NO_TAM_TAKEN_MULT = 0.75;
/** 16s Thương Khách Tụ Lực: +15% base damage dealt for 300 ticks. */
export const TU_LUC_DMG_MULT = 1.15;
/** 16s Ninja Ấn Sát / Chảy Máu. */
export const AN_SAT_MAX = 5;
export const AN_SAT_TICKS = 360;
export const AN_SAT_BURST_PER_MARK = 60;
// 74/90a: Ninja Bạo Độc / Chảy Máu per-tick damage: 40 + 10*marks + 5 per Ninja level above 1.
export const CHAY_MAU_BASE = 40;
export const CHAY_MAU_PER_MARK = 10;
export const CHAY_MAU_PER_LV = 5;
export const CHAY_MAU_TICKS = 300;
export const CHAY_MAU_INTERVAL = 60;
/** 16s/73 Đại Phu v2: Hồi Xuân Trận regen (HP per second) and Giải Độc instant heal (500 + 30/lv). */
export const HOI_XUAN_REGEN_PER_SEC_V2 = 25;
export const GIAI_DOC_HEAL_V2 = 500;
export const GIAI_DOC_HEAL_PER_LV = 30;
/** 16r Bạo Độc v2: poisoned targets take +7% damage while poisoned. */
export const BAO_DOC_V2_VULN_MULT = 1.07;
/** Khiên Khí: 40% of damage goes to the shield first (16s: 35% -> 40%). */
export const SHIELD_ABSORB = 0.4;
const onHit = (...defs: OnHitFxDef[]): readonly OnHitFxDef[] => defs;
const CAM_DUOC_FX: OnHitFxDef = { id: 'camDuoc', chance: 0.06 };
const PHA_KHI_FX: OnHitFxDef = { id: 'phaKhi', chance: 0.1 };
const CHIEN_HON_FX: OnHitFxDef = { id: 'chienHon', chance: 0.1 };
const KHICH_NO_FX: OnHitFxDef = { id: 'khichNo', chance: 0.06 };
const PHA_THE_FX: OnHitFxDef = { id: 'phaThe', chance: 0.12 };

const pxv = (id: string, skillId: string, chance: number, bonusPct: number, extra: Partial<ProcDef> = {}): ProcDef =>
  ({ id, skillId, chance, bonusPct, group: 'independent', ...extra });

export const THIET_THUONG_V2: CharacterDef = {
  ...THIET_THUONG,
  maxHp: 950,
  procs: [
    { id: 'nguTinh', skillId: 'phongLoi', chance: 0.38, group: 'exclusive', bonusPct: 0.2 },
    // 16w: Nhất Điểm folds into the single F1 hit: +300% of base -> 280 x 4 = 1120 in one hit (flat, not kẹp-multiplied).
    { id: 'nhatDiem', skillId: 'phongLoi', chance: 0.27, group: 'exclusive', bonusPct: 3.0 },
    pxv('baoKich', 'phongLoi', 0.33, 0.6),
    pxv('lietPhong', 'phongLoi', 0.25, 0.8, { upgradeOf: 'nguTinh' }),
    // 16s Tụ Lực: +15% base damage for 300 ticks (refreshed), no direct bonus.
    pxv('tuLuc', 'phongLoi', 0.2, 0, { selfBuff: { ticks: 300, dmgPct: 0.15 } }),
  ],
  defenses: [{ id: 'thietBich', chance: 0.2, mult: 0.75 }],
  onHit: onHit(CAM_DUOC_FX, PHA_KHI_FX, CHIEN_HON_FX),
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
  onHit: onHit(CAM_DUOC_FX, PHA_KHI_FX, CHIEN_HON_FX),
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
    rageMaxMult: 1.2,
    rageBurst: 70,
  },
  onHit: onHit(CAM_DUOC_FX, KHICH_NO_FX, PHA_THE_FX),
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
  // 16s: Né Chiêu stores 50% of the dodged cast; each hit taken counts 1.25 toward Nộ; Ấn Sát marks on F1.
  dodge: { mode: 'cast', chance: 0.3, storeMult: 0.5 },
  rage: { hitWeight: 1.25, dealtMult: 1, takenMult: 1 },
  onHit: onHit(CAM_DUOC_FX, KHICH_NO_FX, PHA_THE_FX, { id: 'anSat', chance: 1, skillId: 'nhatKich' }),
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
  onHit: onHit(CAM_DUOC_FX, PHA_KHI_FX, CHIEN_HON_FX),
};

const DAO_KHACH_PROCS_V2 = (skillId: string): readonly ProcDef[] => [
  pxv('daoPhaGiap', skillId, 0.3, 0.3),
  pxv('daoBaoKich', skillId, 0.2, 0.45),
  pxv('chanVu', skillId, 0.15, 0.6),
  // 16s Long Nộ: 4th independent proc, +50% (+75% while in Nộ).
  pxv('longNo', skillId, 0.15, 0.5, { rageBonusPct: 0.75 }),
];

export const DAO_KHACH_V2: CharacterDef = {
  ...DAO_KHACH,
  procs: [...DAO_KHACH_PROCS_V2('daoPhap'), ...DAO_KHACH_PROCS_V2('thienMaQuangHuyet')],
  // 16s Phản Đòn (redone): 28%; Đao khách still takes 50% of the hit and the attacker takes 100% (200% with Phản Chấn).
  reflect: { chance: 0.28, selfTakeMult: 0.5, boost: { id: 'phanChan', chance: 0.2, mult: 2 } },
  onHit: onHit(CAM_DUOC_FX, PHA_KHI_FX, CHIEN_HON_FX),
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
  onHit: onHit(CAM_DUOC_FX, KHICH_NO_FX),
};

/** 16s: Bách Phong is the v1 definition plus Cấm Dược. */
export const BACH_PHONG_V2: CharacterDef = { ...BACH_PHONG, onHit: onHit(CAM_DUOC_FX) };

/** 16r: v2 character table (same ids as `CHARACTERS`). */
export const CHARACTERS_V2: Readonly<Record<string, CharacterDef>> = {
  thietThuong: THIET_THUONG_V2,
  kiemKhach: KIEM_KHACH_V2,
  cungThu: CUNG_THU_V2,
  ninja: NINJA_V2,
  quyenSu: QUYEN_SU_V2,
  daoKhach: DAO_KHACH_V2,
  daiPhu: DAI_PHU_V2,
  bachPhong: BACH_PHONG_V2,
};

function withTamLoOverrides(table: Readonly<Record<string, CharacterDef>>): Readonly<Record<string, CharacterDef>> {
  return {
    ...table,
    thietThuong: {
      ...table.thietThuong!,
      skills: table.thietThuong!.skills.map((s, i) => (i === 1 ? 'longQuyen' : s)),
    },
    kiemKhach: {
      ...table.kiemKhach!,
      skills: table.kiemKhach!.skills.map((s, i) => (i === 1 ? 'thienKiem' : s)),
    },
    cungThu: {
      ...table.cungThu!,
      attackRange: TAM_LO_CUNG_THU_ATTACK_RANGE,
      skills: table.cungThu!.skills.map((s, i) => (i === 1 ? 'xuyenVanTien' : s)),
    },
    daiPhu: {
      ...table.daiPhu!,
      skills: table.daiPhu!.skills.map((s, i) => (i === 3 ? 'thienLoi' : s)),
    },
    bachPhong: {
      ...table.bachPhong!,
      skills: table.bachPhong!.skills.map((s, i) => (i === 2 ? 'cotTran' : s)),
    },
  };
}

/** 23a Tam Lộ stat set: HP / shield / proc rates that differ from TLC and Lôi đài. */
export const TAM_LO_CUNG_THU_MAX_SHIELD = 300;
export const TAM_LO_QUYEN_SU_MAX_HP = 1300;
export const TAM_LO_DAI_PHU_MAX_HP = 1000;
export const TAM_LO_KHOA_CHAN_CHANCE = 0.2;
/** Task 34: Tam Lộ Đao khách Phản Đòn reduction (-4 percentage points vs TLC/Lôi đài). */
export const TAM_LO_DAO_KHACH_REFLECT_DELTA = -0.04;
/** 23a: per-character level-1 HP bonus overrides (default TAM_LO_START_HP_BONUS); Cung thủ 750 + 400 = 1150. */
export const TAM_LO_START_HP_BONUS_BY_CHAR: Readonly<Record<string, number>> = { cungThu: 400 };
/** 23a: Thương Khách proc rates in Tam Lộ. */
export const TAM_LO_THIET_THUONG_PROC_CHANCE: Readonly<Record<string, number>> = { nguTinh: 0.33, nhatDiem: 0.22, baoKich: 0.38 };

function withTamLoStats(table: Readonly<Record<string, CharacterDef>>): Readonly<Record<string, CharacterDef>> {
  const thuong = table.thietThuong!;
  const quyen = table.quyenSu!;
  const dao = table.daoKhach!;
  return {
    ...table,
    thietThuong: {
      ...thuong,
      procs: thuong.procs.map((p) => {
        const c = TAM_LO_THIET_THUONG_PROC_CHANCE[p.id];
        return c === undefined ? p : { ...p, chance: c };
      }),
    },
    // Khiên Khí only exists in the v2 set (v1 Cung thủ has no shield).
    cungThu: table.cungThu!.maxShield !== undefined ? { ...table.cungThu!, maxShield: TAM_LO_CUNG_THU_MAX_SHIELD } : table.cungThu!,
    quyenSu: {
      ...quyen,
      maxHp: TAM_LO_QUYEN_SU_MAX_HP,
      procs: quyen.procs.map((p) => (p.id === 'khoaChan' && p.skillId === 'luot' ? { ...p, chance: TAM_LO_KHOA_CHAN_CHANCE } : p)),
    },
    daoKhach: dao.reflect
      ? {
          ...dao,
          reflect: {
            ...dao.reflect,
            chance: Math.max(0, Math.round((dao.reflect.chance + TAM_LO_DAO_KHACH_REFLECT_DELTA) * 1000) / 1000),
          },
        }
      : dao,
    daiPhu: { ...table.daiPhu!, maxHp: TAM_LO_DAI_PHU_MAX_HP },
  };
}

export const CHARACTERS_TAM_LO: Readonly<Record<string, CharacterDef>> = withTamLoStats(withTamLoOverrides(CHARACTERS));
export const CHARACTERS_V2_TAM_LO: Readonly<Record<string, CharacterDef>> = withTamLoStats(withTamLoOverrides(CHARACTERS_V2));

/** 23a: level-1 flat HP bonus of a hero in Tam Lộ. */
export function tamLoStartHpBonusOf(characterId: string | undefined | null): number {
  const own = characterId ? TAM_LO_START_HP_BONUS_BY_CHAR[characterId] : undefined;
  return own ?? TAM_LO_START_HP_BONUS;
}

/** Character table of a balance set and optional mode ('v1' when omitted). */
export function charactersOf(balance?: BalanceId, mode?: SimMatchMode): Readonly<Record<string, CharacterDef>> {
  if (mode === 'tamLo') return balance === 'v2' ? CHARACTERS_V2_TAM_LO : CHARACTERS_TAM_LO;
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
export function getCharacter(
  characterId: string | undefined | null,
  balance?: BalanceId,
  mode?: SimMatchMode,
): CharacterDef {
  const table = charactersOf(balance, mode);
  if (characterId && Object.prototype.hasOwnProperty.call(table, characterId)) {
    return table[characterId]!;
  }
  return table.thietThuong ?? THIET_THUONG;
}

export function listAvailableCharacters(balance?: BalanceId, mode?: SimMatchMode): CharacterDef[] {
  return Object.values(charactersOf(balance, mode)).filter((c) => c.available);
}

export function listAllCharacters(balance?: BalanceId, mode?: SimMatchMode): CharacterDef[] {
  return Object.values(charactersOf(balance, mode));
}

/** Effective range (m) of `skill` for a fighter: the character's attackRange override, else the skill's own range. */
/** 95: extra reach (m) of Quyền Sư's attacks and dash while F4 Cương Khí lasts. */
export const CUONG_KHI_RANGE_BONUS = 1;

export function effectiveRange(
  fighter: { readonly characterId?: string | null; readonly longQuyenTicks?: number; readonly cuongKhiTicks?: number },
  skill: { readonly range: number; readonly fixedRange?: boolean },
  balance?: BalanceId,
  mode?: SimMatchMode,
): number {
  const bonus =
    skill.range > 0 && fighter.characterId === 'thietThuong' && (fighter.longQuyenTicks ?? 0) > 0
      ? LONG_QUYEN_RANGE_BONUS
      : skill.range > 0 && fighter.characterId === 'quyenSu' && (fighter.cuongKhiTicks ?? 0) > 0
        ? CUONG_KHI_RANGE_BONUS
        : 0;
  if (skill.fixedRange) return skill.range + bonus;
  return (getCharacter(fighter.characterId, balance, mode).attackRange ?? skill.range) + bonus;
}

/** Default starting max HP of a hero for `config` (Tam Lộ adds +500 flat at level 1; TLC scales by tier). */
export function defaultMaxHpOf(
  config: { readonly balance?: BalanceId; readonly mode?: string },
  characterId: string | undefined | null,
  tier: FighterTier | undefined,
): number {
  const baseMaxHp = getCharacter(characterId, config.balance, config.mode as SimMatchMode | undefined).maxHp;
  if (config.mode === 'tamLo') return baseMaxHp + tamLoStartHpBonusOf(getCharacter(characterId, config.balance, 'tamLo').id);
  const hpMult = config.mode === 'theLucChien' && tier !== undefined ? TLC_TIER_HP_MULT[tier] : 1;
  return hpMult === 1 ? baseMaxHp : Math.round(baseMaxHp * hpMult);
}

/** Max shield of a fighter in a match ('v1' / no shield = 0). Scaled by the TLC tier HP multiplier like max HP. */
export function maxShieldOf(
  config: { readonly balance?: BalanceId; readonly mode?: string },
  characterId: string | undefined | null,
  tier: FighterTier | undefined,
  raging = false,
): number {
  const def = getCharacter(characterId, config.balance, config.mode as SimMatchMode | undefined);
  let base = def.maxShield ?? 0;
  if (base <= 0) return 0;
  const hpMult = config.mode === 'theLucChien' && tier !== undefined ? TLC_TIER_HP_MULT[tier] : 1;
  if (raging && def.shield?.rageMaxMult !== undefined) base *= def.shield.rageMaxMult; // 16s: 350 -> 420 in Nộ
  return hpMult === 1 ? Math.round(base) : Math.round(base * hpMult);
}

/** 16s: shield added on entering Nộ (70 x tier HP mult), 0 when the character has none. */
export function rageShieldBurstOf(
  config: { readonly balance?: BalanceId; readonly mode?: string },
  characterId: string | undefined | null,
  tier: FighterTier | undefined,
): number {
  const burst = getCharacter(characterId, config.balance, config.mode as SimMatchMode | undefined).shield?.rageBurst ?? 0;
  if (burst <= 0) return 0;
  const hpMult = config.mode === 'theLucChien' && tier !== undefined ? TLC_TIER_HP_MULT[tier] : 1;
  return Math.round(burst * hpMult);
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
