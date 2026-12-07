import { SIM_TICK_RATE, SIM_TICK_MS } from './config';

export {
  SIM_TICK_RATE,
  SIM_TICK_MS,
  MAX_FIGHTERS,
  ARENA_PROP_POSITIONS,
  ARENA_OBSTACLES,
  DEFAULT_CONFIG,
  RAGE_CHANCE_BONUS,
  RAGE_DAMAGE_DEALT_MULT,
  RAGE_DAMAGE_TAKEN_MULT,
  RAGE_DURATION_TICKS,
  RAGE_HIT_THRESHOLD,
  resolveConfig,
} from './config';
export { NORMAL_SKILL, PHONG_LOI_SKILL, SKILLS, getSkill, skillTiming, skillBaseTotal } from './skills';
export { CHARACTERS, DEFAULT_CHARACTER_ID, THIET_THUONG, getCharacter, listAvailableCharacters, listAllCharacters, isCharacterSelectable, setUnlockAllCharacters } from './characters';
export { createWorld, step, snapshot, snapshotWorld, restoreWorld, hashWorld } from './world';
export type { CreateWorldOptions, WorldSnapshot } from './world';
export { deterministicAtan2 } from './entity';
export type {
  ActiveCast,
  ArenaObstacle,
  CharacterDef,
  Command,
  FighterInit,
  FighterPhaseState,
  FighterState,
  KepBank,
  KepLostReason,
  MatchPhase,
  PendingHit,
  ProcDef,
  SimConfig,
  SimEvent,
  SkillDef,
  SkillHitDef,
  TeamId,
  World,
} from './types';

export interface SimModuleInfo {
  readonly tickRate: number;
}

export const simInfo: SimModuleInfo = {
  tickRate: SIM_TICK_RATE,
};
