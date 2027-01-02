import type { CharacterVariant } from '../render/character';
import { DEFAULT_CHARACTER_ID, isCharacterSelectable } from '../sim/characters';
import { TLC_TEAM_SIZE } from '../sim/config';
import type { FighterTier, TamLoSubSkillId } from '../sim/types';

export type ScreenState = 'title' | 'select' | 'loading' | 'match' | 'paused' | 'result';

export type CharacterId = 'thuong';
export type OpponentKind = 'ai' | 'dummy';
export type AiDifficulty = 'easy' | 'normal' | 'hard';
export type MatchRoundOption = 1 | 3 | 5;
export type MatchMode = 'solo' | 'team' | 'theLucChien' | 'tamLo';
export type TeamSizeOption = 1 | 2 | 3 | 4 | 5;

export interface MatchConfig {
  readonly characterId: CharacterId;
  /** Sim character of the local player (default Thương Khách). */
  readonly playerCharacter?: string;
  /** 70 Tam Lộ: 2 chosen sub-skills for the local player. */
  readonly playerSubSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId];
  /** Sim character of the 1v1 opponent / bots (default: bots cycle through selectable characters). */
  readonly opponentCharacter?: string;
  readonly playerVariant: CharacterVariant;
  readonly rounds: MatchRoundOption;
  readonly opponentKind: OpponentKind;
  readonly aiDifficulty: AiDifficulty;
  readonly opponentPotions: boolean;
  readonly seed: number;
  readonly mode: MatchMode;
  readonly playerTeam: 0 | 1;
  readonly teamSize: TeamSizeOption;
  /** Per-team fighter count in Thế Lực Chiến (1..18, default 18). */
  readonly tlcTeamSize?: number;
  readonly blueAiDifficulties: readonly AiDifficulty[];
  readonly redAiDifficulties: readonly AiDifficulty[];
  /** Sim character per blue bot slot (slots 2..N, so 4 entries) and per red slot (5 entries). */
  readonly blueBotCharacters: readonly string[];
  readonly redBotCharacters: readonly string[];
  /** 99 offline: bots play every fighter and the player only watches. */
  readonly spectate?: boolean;
}

export interface FighterMatchStats {
  readonly totalDamage: number;
  readonly kepCount: number;
  readonly maxRelease: number;
  readonly whiffCount: number;
  readonly hpPotionsUsed: number;
}

/** One scoreboard row (from deterministic per-fighter sim counters). */
export interface ParticipantStat {
  readonly id: number;
  readonly name: string;
  readonly teamId: 0 | 1;
  readonly kills: number;
  readonly deaths: number;
  readonly damage: number;
  readonly bestKep: number;
  readonly characterId?: string;
  readonly tier?: FighterTier;
  readonly contribution?: number;
  /** 16ak Tam Lộ final level. */
  readonly level?: number;
  /** 16am Tam Lộ: final item ids and total gold earned. */
  readonly items?: readonly string[];
  readonly goldEarned?: number;
  /** 26a Tam Lộ hero-kill assists. */
  readonly assists?: number;
}

export interface MatchResultSummary {
  readonly winner: number | null;
  readonly scores: readonly [number, number];
  readonly roundsPlayed: number;
  readonly playerVariant: CharacterVariant;
  readonly opponentVariant: CharacterVariant;
  readonly opponentKind?: OpponentKind;
  readonly aiDifficulty?: AiDifficulty;
  readonly opponentPotions?: boolean;
  readonly mode?: MatchMode;
  readonly teamSize?: TeamSizeOption;
  readonly stats: readonly [FighterMatchStats, FighterMatchStats];
  /** All fighters (bots included) with whole-match sim counters. */
  readonly participants?: readonly ParticipantStat[];
  /** -1: nobody (a watched bot match). */
  readonly localFighterId?: number;
  /** Team that won the match (by round score), null on a tie. */
  readonly winnerTeam?: 0 | 1 | null;
  /** Thế Lực Chiến / Tam Lộ victory reason. */
  readonly winReason?: 'bossLarge' | 'points' | 'nexus' | null;
}

export type FlowEvent =
  | { readonly type: 'START_FROM_TITLE' }
  | { readonly type: 'QUICK_START'; readonly config?: Partial<MatchConfig> }
  | { readonly type: 'ENTER_MATCH'; readonly config?: Partial<MatchConfig> }
  | { readonly type: 'LOAD_COMPLETE' }
  | { readonly type: 'LOAD_ABORT' }
  | { readonly type: 'PAUSE' }
  | { readonly type: 'RESUME' }
  | { readonly type: 'RESTART' }
  | { readonly type: 'MATCH_END'; readonly result: MatchResultSummary }
  | { readonly type: 'EXIT_TO_SELECT' }
  | { readonly type: 'EXIT_TO_TITLE' };

export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  characterId: 'thuong',
  playerVariant: 'azure',
  rounds: 3,
  opponentKind: 'ai',
  aiDifficulty: 'normal',
  opponentPotions: false,
  seed: 7,
  mode: 'solo',
  playerTeam: 0,
  teamSize: 5,
  tlcTeamSize: TLC_TEAM_SIZE,
  blueAiDifficulties: ['normal', 'normal', 'normal', 'normal'],
  redAiDifficulties: ['normal', 'normal', 'normal', 'normal', 'normal'],
  playerCharacter: 'thietThuong',
  opponentCharacter: 'thietThuong',
  blueBotCharacters: ['thietThuong', 'thietThuong', 'thietThuong', 'thietThuong'],
  redBotCharacters: ['thietThuong', 'thietThuong', 'thietThuong', 'thietThuong', 'thietThuong'],
};

export interface FlowSnapshot {
  readonly state: ScreenState;
  readonly config: MatchConfig;
  readonly lastResult: MatchResultSummary | null;
}

export type FlowListener = (snapshot: FlowSnapshot, prevState: ScreenState) => void;

export interface FlowMachine {
  readonly state: ScreenState;
  readonly config: MatchConfig;
  readonly lastResult: MatchResultSummary | null;
  getSnapshot(): FlowSnapshot;
  updateConfig(partial: Partial<MatchConfig>): void;
  dispatch(event: FlowEvent): boolean;
  subscribe(listener: FlowListener): () => void;
}

export function getOpponentVariant(playerVariant: CharacterVariant): CharacterVariant {
  return playerVariant === 'azure' ? 'crimson' : 'azure';
}

let offlineSeedNonce = 0;

/**
 * Generates a fresh non-zero deterministic-safe match seed for offline play using `crypto` + `Date.now()`.
 * Online matches continue to use the server-authoritative seed sent to all clients.
 */
export function generateOfflineMatchSeed(): number {
  offlineSeedNonce = (offlineSeedNonce + 1) >>> 0;
  let rand = 0;
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    rand = buf[0] ?? 0;
  } else {
    rand = Math.floor(Math.random() * 0x7fffffff);
  }
  const timeMix = Date.now() >>> 0;
  const mixed = ((rand ^ timeMix ^ Math.imul(offlineSeedNonce, 0x9e3779b1)) >>> 0) & 0x7fffffff;
  return mixed === 0 ? 1 : mixed;
}

/** Parses `?ai=easy|normal|hard` query parameter if valid. */
export function parseAiDifficultyParam(params: URLSearchParams): AiDifficulty | null {
  const raw = params.get('ai');
  if (raw === 'easy' || raw === 'normal' || raw === 'hard') return raw;
  return null;
}

function normalizeDifficultyList(
  incoming: readonly AiDifficulty[] | undefined,
  fallback: readonly AiDifficulty[],
  len: number
): AiDifficulty[] {
  const out: AiDifficulty[] = [];
  for (let i = 0; i < len; i += 1) {
    const val = incoming?.[i] ?? fallback[i] ?? 'normal';
    out.push(val === 'easy' || val === 'hard' ? val : 'normal');
  }
  return out;
}

function pickCharacter(id: string | undefined): string {
  return id !== undefined && isCharacterSelectable(id) ? id : DEFAULT_CHARACTER_ID;
}

function normalizeCharacterList(
  incoming: readonly string[] | undefined,
  fallback: readonly string[],
  len: number
): string[] {
  const out: string[] = [];
  for (let i = 0; i < len; i += 1) {
    const raw = incoming?.[i] ?? fallback[i];
    out.push(raw !== undefined && isCharacterSelectable(raw) ? raw : DEFAULT_CHARACTER_ID);
  }
  return out;
}

function mergeMatchConfig(base: MatchConfig, partial?: Partial<MatchConfig>): MatchConfig {
  if (!partial) return base;
  const roundsRaw = partial.rounds ?? base.rounds;
  const rounds: MatchRoundOption = roundsRaw === 1 || roundsRaw === 5 ? roundsRaw : 3;
  const sizeRaw = partial.teamSize ?? base.teamSize;
  const teamSize: TeamSizeOption =
    sizeRaw === 1 || sizeRaw === 2 || sizeRaw === 3 || sizeRaw === 4 || sizeRaw === 5
      ? sizeRaw
      : 5;
  const mode: MatchMode =
    partial.mode === 'theLucChien'
      ? 'theLucChien'
      : partial.mode === 'tamLo'
        ? 'tamLo'
        : partial.mode === 'team'
          ? 'team'
          : partial.mode === 'solo'
            ? 'solo'
            : base.mode;
  const playerTeam: 0 | 1 = partial.playerTeam === 1 ? 1 : partial.playerTeam === 0 ? 0 : base.playerTeam;
  const rawTlcSize = partial.tlcTeamSize ?? base.tlcTeamSize ?? TLC_TEAM_SIZE;
  const tlcTeamSize =
    Number.isFinite(rawTlcSize)
      ? Math.max(1, Math.min(TLC_TEAM_SIZE, Math.round(rawTlcSize)))
      : TLC_TEAM_SIZE;
  return {
    characterId: partial.characterId ?? base.characterId,
    playerCharacter: pickCharacter(partial.playerCharacter ?? base.playerCharacter),
    playerSubSkills: partial.playerSubSkills ?? base.playerSubSkills,
    opponentCharacter: pickCharacter(partial.opponentCharacter ?? base.opponentCharacter),
    playerVariant: partial.playerVariant ?? base.playerVariant,
    rounds,
    opponentKind: partial.opponentKind ?? base.opponentKind,
    aiDifficulty: partial.aiDifficulty ?? base.aiDifficulty,
    opponentPotions: partial.opponentPotions ?? base.opponentPotions,
    seed: partial.seed ?? base.seed,
    mode,
    playerTeam,
    teamSize,
    tlcTeamSize,
    blueAiDifficulties: normalizeDifficultyList(partial.blueAiDifficulties, base.blueAiDifficulties, 4),
    redAiDifficulties: normalizeDifficultyList(partial.redAiDifficulties, base.redAiDifficulties, 5),
    blueBotCharacters: normalizeCharacterList(partial.blueBotCharacters, base.blueBotCharacters, 4),
    redBotCharacters: normalizeCharacterList(partial.redBotCharacters, base.redBotCharacters, 5),
    spectate: partial.spectate ?? base.spectate ?? false,
  };
}

/**
 * Pure deterministic screen flow state machine:
 * `title -> select -> loading -> match <-> paused -> result -> (loading | select)`
 */
export function createFlowMachine(
  initialState: ScreenState = 'title',
  initialConfig: Partial<MatchConfig> = {}
): FlowMachine {
  let state: ScreenState = initialState;
  let config: MatchConfig = mergeMatchConfig(DEFAULT_MATCH_CONFIG, initialConfig);
  let lastResult: MatchResultSummary | null = null;
  const listeners = new Set<FlowListener>();

  const notify = (prevState: ScreenState): void => {
    const snap: FlowSnapshot = { state, config, lastResult };
    for (const fn of listeners) {
      fn(snap, prevState);
    }
  };

  return {
    get state(): ScreenState {
      return state;
    },
    get config(): MatchConfig {
      return config;
    },
    get lastResult(): MatchResultSummary | null {
      return lastResult;
    },
    getSnapshot(): FlowSnapshot {
      return { state, config, lastResult };
    },
    updateConfig(partial: Partial<MatchConfig>): void {
      config = mergeMatchConfig(config, partial);
    },
    dispatch(event: FlowEvent): boolean {
      const prev = state;
      switch (event.type) {
        case 'START_FROM_TITLE':
          if (state !== 'title') return false;
          state = 'select';
          break;
        case 'QUICK_START':
          if (state !== 'title' && state !== 'select') return false;
          config = mergeMatchConfig(config, event.config);
          lastResult = null;
          state = 'loading';
          break;
        case 'ENTER_MATCH':
          if (state !== 'select') return false;
          config = mergeMatchConfig(config, event.config);
          lastResult = null;
          state = 'loading';
          break;
        case 'LOAD_COMPLETE':
          if (state !== 'loading') return false;
          state = 'match';
          break;
        case 'LOAD_ABORT':
          if (state !== 'loading') return false;
          state = 'select';
          break;
        case 'PAUSE':
          if (state !== 'match') return false;
          state = 'paused';
          break;
        case 'RESUME':
          if (state !== 'paused') return false;
          state = 'match';
          break;
        case 'RESTART':
          if (state !== 'paused' && state !== 'result') return false;
          lastResult = null;
          state = 'loading';
          break;
        case 'MATCH_END':
          if (state !== 'match' && state !== 'paused') return false;
          lastResult = event.result;
          state = 'result';
          break;
        case 'EXIT_TO_SELECT':
          if (state !== 'paused' && state !== 'result' && state !== 'loading') return false;
          state = 'select';
          break;
        case 'EXIT_TO_TITLE':
          if (state !== 'select' && state !== 'paused' && state !== 'result') return false;
          state = 'title';
          break;
      }

      notify(prev);
      return true;
    },
    subscribe(listener: FlowListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
