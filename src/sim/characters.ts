import type { CharacterDef, ProcDef } from './types';

export const DEFAULT_CHARACTER_ID = 'thietThuong';

/** Thiết Thương procs, all rolled once per Phong Lôi cast (see rollProcs in procs.ts). */
export const THIET_THUONG_PROCS: readonly ProcDef[] = [
  { id: 'nguTinh', skillId: 'phongLoi', chance: 0.2, group: 'exclusive' },
  { id: 'nhatDiem', skillId: 'phongLoi', chance: 0.25, group: 'exclusive' },
  { id: 'baoKich', skillId: 'phongLoi', chance: 0.35, group: 'independent' },
];

export const THIET_THUONG: CharacterDef = {
  id: 'thietThuong',
  nameKey: 'char.thietThuong',
  maxHp: 1000,
  /** Skill ids for slots F1..F5 (null = empty slot). */
  skills: ['phongLoi', null, null, null, null],
  passives: [],
  procs: THIET_THUONG_PROCS,
  available: true,
};

/** Registry of all characters; add new characters here (set `available: false` until playable). */
export const CHARACTERS: Readonly<Record<string, CharacterDef>> = {
  thietThuong: THIET_THUONG,
};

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
