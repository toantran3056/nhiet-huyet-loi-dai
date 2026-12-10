import type { CharacterDef, ProcDef } from './types';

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
export function getCharacter(characterId: string | undefined | null): CharacterDef {
  if (characterId && Object.prototype.hasOwnProperty.call(CHARACTERS, characterId)) {
    return CHARACTERS[characterId]!;
  }
  return THIET_THUONG;
}

export function listAvailableCharacters(): CharacterDef[] {
  return Object.values(CHARACTERS).filter((c) => c.available);
}

export function listAllCharacters(): CharacterDef[] {
  return Object.values(CHARACTERS);
}

/** Effective range (m) of `skill` for a fighter: the character's attackRange override, else the skill's own range. */
export function effectiveRange(fighter: { readonly characterId?: string | null }, skill: { readonly range: number; readonly fixedRange?: boolean }): number {
  if (skill.fixedRange) return skill.range;
  return getCharacter(fighter.characterId).attackRange ?? skill.range;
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
