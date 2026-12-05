import { SIM_TICK_RATE } from '../sim/config';
import type { FighterInit } from '../sim/types';
import { createWorld, step } from '../sim/world';
import { createAiController, type AiController } from './ai';
import type { AiDifficulty } from './flow';

export interface AiSimPairResult {
  readonly label: string;
  readonly p1Level: AiDifficulty;
  readonly p2Level: AiDifficulty;
  readonly matches: number;
  readonly p1Wins: number;
  readonly p2Wins: number;
  readonly draws: number;
  readonly p1WinRate: number;
  readonly p2WinRate: number;
  readonly totalRounds: number;
  readonly avgRoundDurationSec: number;
  readonly maxRoundDurationSec: number;
  readonly p1KepTotal: number;
  readonly p2KepTotal: number;
  readonly p1KepAttempts: number;
  readonly p2KepAttempts: number;
  readonly p1KepHitRate: number;
  readonly p2KepHitRate: number;
  readonly p1WhiffTotal: number;
  readonly p2WhiffTotal: number;
  readonly timedOutMatches: number;
  readonly timedOutRounds: number;
}

export interface RunAiMatchOptions {
  readonly p1Level: AiDifficulty;
  readonly p2Level: AiDifficulty;
  readonly matchCount: number;
  readonly baseSeed?: number;
  readonly swapAiSeeds?: boolean;
  readonly label?: string;
  readonly maxTicksPerMatch?: number;
  readonly maxTicksPerRound?: number;
}

/**
 * Runs headless Bo3 AI-vs-AI simulations using pure `src/sim` (zero rendering)
 * and aggregates win rates, round duration, kẹp counts, kẹp accuracy, and whiff counts.
 */
export function runAiPairSimulation(opts: RunAiMatchOptions): AiSimPairResult {
  const {
    p1Level,
    p2Level,
    matchCount,
    baseSeed = 1337,
    swapAiSeeds = false,
    label = `${p1Level} vs ${p2Level}`,
    maxTicksPerMatch = SIM_TICK_RATE * 60 * 12,
    maxTicksPerRound = Infinity,
  } = opts;

  let p1Wins = 0;
  let p2Wins = 0;
  let draws = 0;
  let totalRounds = 0;
  let totalRoundTicks = 0;
  let maxRoundTicks = 0;
  let p1KepTotal = 0;
  let p2KepTotal = 0;
  let p1KepAttempts = 0;
  let p2KepAttempts = 0;
  let p1WhiffTotal = 0;
  let p2WhiffTotal = 0;
  let timedOutMatches = 0;
  let timedOutRounds = 0;

  for (let m = 0; m < matchCount; m += 1) {
    const simSeed = baseSeed + m * 101;
    const aiSeed0 = baseSeed + m * 1009 + (swapAiSeeds ? 7919 : 0);
    const aiSeed1 = baseSeed + m * 1009 + (swapAiSeeds ? 0 : 7919);

    const world = createWorld({
      seed: simSeed,
      config: {
        countdownTicks: 0,
        roundEndWaitTicks: 1,
        rounds: 3,
      },
      fighters: [{ id: 0 }, { id: 1 }],
    });

    const ai0 = createAiController(p1Level, aiSeed0, 0);
    const ai1 = createAiController(p2Level, aiSeed1, 1);

    let fightTicksThisRound = 0;
    let ticks = 0;
    let roundTimedOut = false;

    while (world.phase !== 'matchEnd' && ticks < maxTicksPerMatch) {
      ticks += 1;
      const cmds = [...ai0.nextCommands(world), ...ai1.nextCommands(world)];
      const wasFighting = world.phase === 'fighting';
      const events = step(world, cmds);
      ai0.observeEvents?.(events);
      ai1.observeEvents?.(events);
      if (wasFighting) {
        fightTicksThisRound += 1;
      }
      for (const ev of events) {
        if (ev.type === 'kep') {
          if (ev.actor === 0) p1KepTotal += 1;
          else if (ev.actor === 1) p2KepTotal += 1;
        } else if (ev.type === 'whiff') {
          if (ev.actor === 0) p1WhiffTotal += 1;
          else if (ev.actor === 1) p2WhiffTotal += 1;
        } else if (ev.type === 'roundEnd') {
          totalRounds += 1;
          totalRoundTicks += fightTicksThisRound;
          maxRoundTicks = Math.max(maxRoundTicks, fightTicksThisRound);
          fightTicksThisRound = 0;
        }
      }
      if (world.phase === 'fighting' && fightTicksThisRound >= maxTicksPerRound) {
        roundTimedOut = true;
        timedOutRounds += 1;
        totalRounds += 1;
        totalRoundTicks += fightTicksThisRound;
        maxRoundTicks = Math.max(maxRoundTicks, fightTicksThisRound);
        break;
      }
    }

    if (world.phase !== 'matchEnd' || roundTimedOut) {
      timedOutMatches += 1;
      if (world.scores[0] > world.scores[1]) p1Wins += 1;
      else if (world.scores[1] > world.scores[0]) p2Wins += 1;
      else draws += 1;
    } else if (world.winner === 0) {
      p1Wins += 1;
    } else if (world.winner === 1) {
      p2Wins += 1;
    } else {
      draws += 1;
    }

    p1KepAttempts += ai0.getMetrics().kepAttempts;
    p2KepAttempts += ai1.getMetrics().kepAttempts;
  }

  return {
    label,
    p1Level,
    p2Level,
    matches: matchCount,
    p1Wins,
    p2Wins,
    draws,
    p1WinRate: matchCount > 0 ? p1Wins / matchCount : 0,
    p2WinRate: matchCount > 0 ? p2Wins / matchCount : 0,
    totalRounds,
    avgRoundDurationSec: totalRounds > 0 ? totalRoundTicks / totalRounds / SIM_TICK_RATE : 0,
    maxRoundDurationSec: maxRoundTicks / SIM_TICK_RATE,
    p1KepTotal,
    p2KepTotal,
    p1KepAttempts,
    p2KepAttempts,
    p1KepHitRate: p1KepAttempts > 0 ? p1KepTotal / p1KepAttempts : 0,
    p2KepHitRate: p2KepAttempts > 0 ? p2KepTotal / p2KepAttempts : 0,
    p1WhiffTotal,
    p2WhiffTotal,
    timedOutMatches,
    timedOutRounds,
  };
}

export interface RunTeamAiMatchOptions {
  readonly team0Levels: readonly AiDifficulty[];
  readonly team1Levels: readonly AiDifficulty[];
  readonly matchCount: number;
  readonly baseSeed?: number;
  readonly rounds?: 1 | 3 | 5;
  readonly label?: string;
  readonly maxTicksPerMatch?: number;
  readonly maxTicksPerRound?: number;
}

export interface TeamAiSimResult {
  readonly label: string;
  readonly teamSize: number;
  readonly matches: number;
  readonly team0Wins: number;
  readonly team1Wins: number;
  readonly draws: number;
  readonly team0WinRate: number;
  readonly team1WinRate: number;
  readonly totalRounds: number;
  readonly avgRoundDurationSec: number;
  readonly maxRoundDurationSec: number;
  readonly team0KepTotal: number;
  readonly team1KepTotal: number;
  readonly team0KepAttempts: number;
  readonly team1KepAttempts: number;
  readonly team0KepHitRate: number;
  readonly team1KepHitRate: number;
  readonly timedOutMatches: number;
  readonly timedOutRounds: number;
}

/**
 * Runs headless NvN team AI-vs-AI simulations using pure `src/sim` (zero rendering).
 */
export function runTeamAiSimulation(opts: RunTeamAiMatchOptions): TeamAiSimResult {
  const {
    team0Levels,
    team1Levels,
    matchCount,
    baseSeed = 20261205,
    rounds = 3,
    label = `${team0Levels.length}v${team1Levels.length}`,
    maxTicksPerMatch = SIM_TICK_RATE * 60 * 12,
    maxTicksPerRound = Infinity,
  } = opts;

  let team0Wins = 0;
  let team1Wins = 0;
  let draws = 0;
  let totalRounds = 0;
  let totalRoundTicks = 0;
  let maxRoundTicks = 0;
  let team0KepTotal = 0;
  let team1KepTotal = 0;
  let team0KepAttempts = 0;
  let team1KepAttempts = 0;
  let timedOutMatches = 0;
  let timedOutRounds = 0;

  for (let m = 0; m < matchCount; m += 1) {
    const simSeed = baseSeed + m * 101;
    const fighters: FighterInit[] = [];
    const team0Controllers: AiController[] = [];
    const team1Controllers: AiController[] = [];

    for (let i = 0; i < team0Levels.length; i += 1) {
      const id = i;
      fighters.push({ id, teamId: 0 });
      team0Controllers.push(createAiController(team0Levels[i]!, baseSeed + m * 1009 + id * 313, id));
    }
    for (let j = 0; j < team1Levels.length; j += 1) {
      const id = team0Levels.length + j;
      fighters.push({ id, teamId: 1 });
      team1Controllers.push(
        createAiController(team1Levels[j]!, baseSeed + m * 1009 + 7919 + id * 313, id)
      );
    }

    const world = createWorld({
      seed: simSeed,
      config: {
        countdownTicks: 0,
        roundEndWaitTicks: 1,
        rounds,
      },
      fighters: fighters as [FighterInit, FighterInit, ...FighterInit[]],
    });

    const allControllers = [...team0Controllers, ...team1Controllers];
    const team0Ids = new Set(team0Controllers.map((c) => c.actorId));

    let fightTicksThisRound = 0;
    let ticks = 0;
    let roundTimedOut = false;

    while (world.phase !== 'matchEnd' && ticks < maxTicksPerMatch) {
      ticks += 1;
      const cmds = allControllers.flatMap((c) => c.nextCommands(world));
      const wasFighting = world.phase === 'fighting';
      const events = step(world, cmds);
      for (const c of allControllers) {
        c.observeEvents?.(events);
      }
      if (wasFighting) {
        fightTicksThisRound += 1;
      }
      for (const ev of events) {
        if (ev.type === 'kep') {
          if (team0Ids.has(ev.actor)) team0KepTotal += 1;
          else team1KepTotal += 1;
        } else if (ev.type === 'roundEnd') {
          totalRounds += 1;
          totalRoundTicks += fightTicksThisRound;
          maxRoundTicks = Math.max(maxRoundTicks, fightTicksThisRound);
          fightTicksThisRound = 0;
        }
      }
      if (world.phase === 'fighting' && fightTicksThisRound >= maxTicksPerRound) {
        roundTimedOut = true;
        timedOutRounds += 1;
        totalRounds += 1;
        totalRoundTicks += fightTicksThisRound;
        maxRoundTicks = Math.max(maxRoundTicks, fightTicksThisRound);
        break;
      }
    }

    if (world.phase !== 'matchEnd' || roundTimedOut) {
      timedOutMatches += 1;
      if (world.scores[0] > world.scores[1]) team0Wins += 1;
      else if (world.scores[1] > world.scores[0]) team1Wins += 1;
      else draws += 1;
    } else if (world.winner === 0) {
      team0Wins += 1;
    } else if (world.winner === 1) {
      team1Wins += 1;
    } else {
      draws += 1;
    }

    for (const c of team0Controllers) team0KepAttempts += c.getMetrics().kepAttempts;
    for (const c of team1Controllers) team1KepAttempts += c.getMetrics().kepAttempts;
  }

  return {
    label,
    teamSize: team0Levels.length,
    matches: matchCount,
    team0Wins,
    team1Wins,
    draws,
    team0WinRate: matchCount > 0 ? team0Wins / matchCount : 0,
    team1WinRate: matchCount > 0 ? team1Wins / matchCount : 0,
    totalRounds,
    avgRoundDurationSec: totalRounds > 0 ? totalRoundTicks / totalRounds / SIM_TICK_RATE : 0,
    maxRoundDurationSec: maxRoundTicks / SIM_TICK_RATE,
    team0KepTotal,
    team1KepTotal,
    team0KepAttempts,
    team1KepAttempts,
    team0KepHitRate: team0KepAttempts > 0 ? team0KepTotal / team0KepAttempts : 0,
    team1KepHitRate: team1KepAttempts > 0 ? team1KepTotal / team1KepAttempts : 0,
    timedOutMatches,
    timedOutRounds,
  };
}
