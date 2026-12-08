import { SIM_TICK_RATE, SIM_TICK_MS } from './config';

export {
  SIM_TICK_RATE,
  SIM_TICK_MS,
  MAX_FIGHTERS,
  TLC_MAX_FIGHTERS,
  TLC_TEAM_SIZE,
  TLC_WAIT_TICKS,
  TLC_MATCH_TICKS,
  TLC_RESPAWN_DEAD_TICKS,
  TLC_RESPAWN_HIDDEN_TICKS,
  TLC_SUPER_HARD_HP_MULT,
  TLC_SUPER_HARD_DMG_MULT,
  TLC_SUPER_HARD_CHANCE_BONUS,
  TLC_TIER_POINTS,
  TLC_FIGHTER_RADIUS,
  TLC_WALL_HALF_THICKNESS,
  TLC_WALL_CLEARANCE,
  TLC_MAIN_RECT,
  TLC_LEFT_WAIT_RECT,
  TLC_RIGHT_WAIT_RECT,
  TLC_GATE_HALF_WIDTH,
  TLC_GATE_PASS_HALF_Z,
  TLC_RALLY_X,
  TLC_LEFT_WAIT_WALK_RECT,
  TLC_MAIN_WALK_RECT,
  TLC_RIGHT_WAIT_WALK_RECT,
  TLC_LEFT_GATE_CORRIDOR_RECT,
  TLC_RIGHT_GATE_CORRIDOR_RECT,
  TLC_CLOSED_RECTS,
  TLC_OPEN_RECTS,
  TLC_RECTS,
  TLC_WALLS,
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
export {
  createWorld,
  createTheLucChienWorld,
  buildTheLucChienRoster,
  step,
  snapshot,
  snapshotWorld,
  restoreWorld,
  hashWorld,
} from './world';
export type { CreateWorldOptions, CreateTheLucChienWorldOptions, WorldSnapshot } from './world';
export { isGateOpen } from './combat';
export {
  deterministicAtan2,
  isFighterActive,
  getArenaBounds,
  clampToArenaBounds,
  traceSegmentInBounds,
  resolvePositionInBounds,
  resolveSegmentInArena,
  computeTlcSpawn,
  getTlcRespawnPoint,
} from './entity';
export type {
  ActiveCast,
  ArenaBounds,
  ArenaObstacle,
  ArenaRect,
  ArenaWall,
  CharacterDef,
  Command,
  FighterInit,
  FighterPhaseState,
  FighterState,
  FighterStats,
  FighterTier,
  KepBank,
  KepLostReason,
  MatchPhase,
  PendingHit,
  ProcDef,
  SimConfig,
  SimEvent,
  SimMatchMode,
  SkillDef,
  SkillHitDef,
  TeamId,
  TlcRosterPlayerInput,
  TlcRosterSlot,
  World,
} from './types';

export interface SimModuleInfo {
  readonly tickRate: number;
}

export const simInfo: SimModuleInfo = {
  tickRate: SIM_TICK_RATE,
};
