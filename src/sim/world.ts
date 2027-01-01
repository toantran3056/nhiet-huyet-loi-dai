import { cloneBoss, createTlcBosses } from './boss';
import { stepBosses } from './bossStep';
import { getCharacter, listAllCharacters } from './characters';
import {
  advanceCast,
  autoDrinkPotion,
  cloneBigArrow,
  handleAimSkillCommand,
  handleMoveCommand,
  handlePotionCommand,
  handleSkillCommand,
  handleTargetCommand,
  resolvePendingHits,
  stepBigArrows,
  syncTocKichTargets,
  tickDocTan,
  tickFighterTimers,
  tickStealthTimer,
  tickV2Effects,
  trackBachPhongHp,
  tickKepBanks,
  tickTlcRespawn,
  updateFighterAction,
  updateHoiXuanAura,
} from './combat';
import { MAX_FIGHTERS, TLC_MAX_FIGHTERS, TLC_TEAM_SIZE, resolveConfig } from './config';
import {
  clampToArenaBounds,
  clampToWarmupZone,
  computeTlcSpawn,
  createFighter,
  findFighter,
  getArenaBounds,
  isFighterActive,
  normalizeZero,
  resetFighterForRound,
} from './entity';
import { initRngState, nextRandom } from './rng';

/** Vietnamese bot tier labels for Thế Lực Chiến bot names (display only). */
const TLC_TIER_LABEL_VI: Record<string, string> = { superHard: 'Siêu khó', hard: 'Khó', normal: 'Thường', easy: 'Dễ' };
import { TAM_LO_TEAM_SIZE, TAM_LO_VISION_INTERVAL_TICKS } from './tamLo/mapConfig';
import {
  cloneMinion,
  cloneStructure,
  cloneTamLoState,
  computeTamLoSpawn,
  createInitialTamLoState,
  createTamLoStructures,
} from './tamLo/tamLo';
import { handleBuyCommand, handleSellCommand, stepTamLoPassiveIncome } from './tamLo/economy';
import { setTamLoNavStructures } from './tamLo/nav';
import { cloneFighterItems, encodeFighterItems } from './tamLo/items';
import { handleUseItemCommand, tickTamLoItems } from './tamLo/itemsStep';
import { pruneDeadTamLoMonsters, stepTamLoJungle } from './tamLo/jungleStep';
import { handlePlaceWardCommand, stepTamLoWards } from './tamLo/wards';
import { cloneCotTranZone, stepCotTranPulses, tickCotTranDrain } from './tamLo/cotTran';
import {
  cloneSubSkillState,
  encodeSubSkillState,
  handleSubSkillCommand,
  normalizeTamLoSubSkills,
  tickTamLoSubSkills,
} from './tamLo/subSkills';
import { recordTamLoAssistEvents } from './tamLo/levels';
import {
  clearInvisibleTamLoTargets,
  recomputeTamLoVision,
  stepTamLoVisionTimers,
} from './tamLo/vision';
import {
  handleRecallCommand,
  pruneDeadTamLoMinions,
  pruneTamLoHeroAggro,
  stepTamLoFountains,
  stepTamLoMinions,
  stepTamLoStructures,
  stepTamLoWaveSpawn,
  tickTamLoRecall,
  tickTamLoRespawn,
} from './tamLo/tamLoStep';
import type {
  ActiveCast,
  ArenaBounds,
  ArenaObstacle,
  BigArrowState,
  BossState,
  Command,
  CotTranZoneState,
  FighterInit,
  FighterState,
  FighterTier,
  KepBank,
  MatchPhase,
  MinionState,
  PendingHit,
  SimConfig,
  SimEvent,
  StructureState,
  TamLoWorldState,
  TeamId,
  TlcRosterPlayerInput,
  TlcRosterSlot,
  TlcWinReason,
  World,
} from './types';

export interface CreateWorldOptions {
  readonly seed: number;
  readonly config?: Partial<SimConfig>;
  readonly fighters: readonly [FighterInit, FighterInit, ...FighterInit[]];
}

export interface CreateTheLucChienWorldOptions {
  readonly seed: number;
  readonly players?: readonly TlcRosterPlayerInput[];
  readonly roster?: readonly TlcRosterSlot[];
  readonly teamSize?: number;
  readonly config?: Partial<SimConfig>;
}

export interface CreateTamLoWorldOptions {
  readonly seed: number;
  readonly players?: readonly TlcRosterPlayerInput[];
  readonly roster?: readonly TlcRosterSlot[];
  readonly teamSize?: number;
  readonly config?: Partial<SimConfig>;
}

function initialPhase(config: SimConfig): MatchPhase {
  if (config.mode === 'theLucChien') {
    return config.tlcWaitTicks > 0 ? 'tlcWait' : 'fighting';
  }
  if (config.warmupTicks > 0) return 'warmup';
  return config.countdownTicks > 0 ? 'countdown' : 'fighting';
}

function initialPhaseTicks(config: SimConfig): number {
  if (config.mode === 'theLucChien') {
    return config.tlcWaitTicks > 0 ? config.tlcWaitTicks : config.tlcMatchTicks;
  }
  return config.warmupTicks > 0 ? config.warmupTicks : config.countdownTicks;
}

/** Create a deterministic simulation world ready for tick-by-tick stepping. */
export function createWorld(opts: CreateWorldOptions): World {
  const config = resolveConfig(opts.config);
  const maxFighters = config.mode === 'theLucChien' ? TLC_MAX_FIGHTERS : MAX_FIGHTERS;
  if (opts.fighters.length > maxFighters) {
    throw new Error(`Too many fighters (${opts.fighters.length}); maximum is ${maxFighters}`);
  }
  const teamIds: TeamId[] = opts.fighters.map((init, idx) => init.teamId ?? (idx === 0 ? 0 : 1));
  const f0 = createFighter(opts.fighters[0], 0, config, teamIds);
  const f1 = createFighter(opts.fighters[1], 1, config, teamIds);
  const extra = opts.fighters
    .slice(2)
    .map((init, idx) => createFighter(init, idx + 2, config, teamIds));
  const fighters: [FighterState, FighterState, ...FighterState[]] = [f0, f1, ...extra];

  const world: World = {
    tick: 0,
    round: 1,
    phase: initialPhase(config),
    phaseTicksLeft: initialPhaseTicks(config),
    roundStartEmitted: false,
    lastRoundDraw: false,
    scores: [0, 0],
    winner: null,
    winReason: null,
    rngState: initRngState(opts.seed),
    nextHitId: 1,
    config,
    fighters,
    bosses: config.mode === 'theLucChien' ? createTlcBosses() : [],
    structures: config.mode === 'tamLo' ? createTamLoStructures() : [],
    minions: [],
    tamLo: config.mode === 'tamLo' ? createInitialTamLoState() : null,
    pendingHits: [],
    bigArrows: [],
    nextBigArrowId: 1,
    cotTranZones: [],
    nextCotTranZoneId: 1,
  };
  if (config.mode === 'tamLo') {
    recomputeTamLoVision(world);
  }
  return world;
}

/**
 * Pure deterministic Thế Lực Chiến roster builder (`teamSize` 1..18 slots per team, default 18).
 * Follows spec Đội hình rules 1..5: starts from 1/4/8/5, drops easy -> normal -> hard -> superHard
 * when teamSize < 18, then humans replace hard -> normal -> easy -> superHard,
 * >=3 human lead removes superHard from larger team (replaced by hard if <=6, normal if >6, else easy),
 * and bot characters balance across classes with seed-based tie-breaks.
 */
export function buildTheLucChienRoster(
  players: readonly TlcRosterPlayerInput[],
  seed: number,
  teamSize: number = TLC_TEAM_SIZE,
): TlcRosterSlot[] {
  const n = Math.floor(teamSize);
  if (!Number.isFinite(n) || n < 1 || n > TLC_TEAM_SIZE) {
    throw new Error(`Thế Lực Chiến team size must be between 1 and ${TLC_TEAM_SIZE} (got ${teamSize})`);
  }
  const teamPlayers: [TlcRosterPlayerInput[], TlcRosterPlayerInput[]] = [[], []];
  for (const p of players) {
    teamPlayers[p.teamId].push(p);
  }
  if (teamPlayers[0].length > n || teamPlayers[1].length > n) {
    throw new Error(`Thế Lực Chiến allows at most ${n} players per team`);
  }

  const charOrder = listAllCharacters().map((c) => c.id);
  let rng = initRngState(seed);
  const shuffle = <T>(arr: T[]): void => {
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const r = nextRandom(rng);
      rng = r.nextState;
      const j = Math.floor(r.value * (i + 1));
      const tmp = arr[i]!;
      arr[i] = arr[j]!;
      arr[j] = tmp;
    }
  };

  const usedIds = new Set<number>();
  for (const p of players) {
    if (p.id !== undefined) usedIds.add(p.id);
  }
  let nextAutoId = 0;
  const allocId = (): number => {
    while (usedIds.has(nextAutoId)) {
      nextAutoId += 1;
    }
    const id = nextAutoId;
    usedIds.add(id);
    nextAutoId += 1;
    return id;
  };

  const slots: TlcRosterSlot[] = [];
  for (const teamId of [0, 1] as const) {
    const humans = teamPlayers[teamId];
    const oppHumans = teamPlayers[teamId === 0 ? 1 : 0];

    let superHard = 1;
    let hard = 4;
    let normal = 8;
    let easy = 5;

    let drop = TLC_TEAM_SIZE - n;
    const dropEasy = Math.min(easy, drop);
    easy -= dropEasy;
    drop -= dropEasy;
    const dropNormal = Math.min(normal, drop);
    normal -= dropNormal;
    drop -= dropNormal;
    const dropHard = Math.min(hard, drop);
    hard -= dropHard;
    drop -= dropHard;
    const dropSuper = Math.min(superHard, drop);
    superHard -= dropSuper;

    let rem = humans.length;
    const takeHard = Math.min(hard, rem);
    hard -= takeHard;
    rem -= takeHard;
    const takeNormal = Math.min(normal, rem);
    normal -= takeNormal;
    rem -= takeNormal;
    const takeEasy = Math.min(easy, rem);
    easy -= takeEasy;
    rem -= takeEasy;
    const takeSuper = Math.min(superHard, rem);
    superHard -= takeSuper;
    rem -= takeSuper;

    if (humans.length - oppHumans.length >= 3 && superHard > 0) {
      superHard = 0;
      if (humans.length <= 6) {
        hard += 1;
      } else if (normal > 0) {
        normal += 1;
      } else {
        easy += 1;
      }
    }

    const teamCharOrder = [...charOrder];
    shuffle(teamCharOrder);
    const charCounts = new Map<string, number>();
    for (const cid of teamCharOrder) charCounts.set(cid, 0);
    const humanEntries = humans.map((p, idx) => {
      const cid = getCharacter(p.characterId).id;
      charCounts.set(cid, (charCounts.get(cid) ?? 0) + 1);
      return {
        id: p.id !== undefined ? p.id : allocId(),
        name: p.name ?? `Người chơi ${teamId === 0 ? 'X' : 'Đ'}${idx + 1}`,
        characterId: cid,
      };
    });

    const botCount = n - humans.length;
    const botTiers: FighterTier[] = [];
    for (let i = 0; i < superHard; i += 1) botTiers.push('superHard');
    for (let i = 0; i < hard; i += 1) botTiers.push('hard');
    for (let i = 0; i < normal; i += 1) botTiers.push('normal');
    for (let i = 0; i < easy; i += 1) botTiers.push('easy');

    // Break least-used character ties randomly per seed instead of fixed list order.
    const pickSeedTiedLeast = (candidates: readonly string[]): string => {
      let bestCount = Infinity;
      const tied: string[] = [];
      for (const cid of candidates) {
        const cnt = charCounts.get(cid) ?? 0;
        if (cnt < bestCount) {
          bestCount = cnt;
          tied.length = 0;
          tied.push(cid);
        } else if (cnt === bestCount) {
          tied.push(cid);
        }
      }
      const r = nextRandom(rng);
      rng = r.nextState;
      const picked = tied[Math.floor(r.value * tied.length)] ?? tied[0]!;
      charCounts.set(picked, bestCount + 1);
      return picked;
    };

    // Assign elite bots (superHard + hard) distinct classes first while preserving ~3-per-class balance.
    const eliteUsed = new Set<string>();
    const botChars: string[] = [];
    for (let b = 0; b < botCount; b += 1) {
      const tier = botTiers[b]!;
      if (tier === 'superHard' || tier === 'hard') {
        const unused = teamCharOrder.filter((cid) => !eliteUsed.has(cid));
        const chosen = pickSeedTiedLeast(unused.length > 0 ? unused : teamCharOrder);
        eliteUsed.add(chosen);
        botChars.push(chosen);
      } else {
        botChars.push(pickSeedTiedLeast(teamCharOrder));
      }
    }

    const spawnOrder = Array.from({ length: TLC_TEAM_SIZE }, (_, i) => i);
    shuffle(spawnOrder);

    const teamLabel = teamId === 0 ? 'Xanh' : 'Đỏ';
    for (let i = 0; i < humanEntries.length; i += 1) {
      const h = humanEntries[i]!;
      slots.push({
        id: h.id,
        teamId,
        name: h.name,
        characterId: h.characterId,
        tier: 'human',
        isHuman: true,
        spawn: computeTlcSpawn(spawnOrder[i]!, teamId),
      });
    }
    for (let i = 0; i < botCount; i += 1) {
      const tier = botTiers[i]!;
      slots.push({
        id: allocId(),
        teamId,
        name: `${teamLabel} ${TLC_TIER_LABEL_VI[tier] ?? tier} ${i + 1}`,
        characterId: botChars[i]!,
        tier,
        isHuman: false,
        spawn: computeTlcSpawn(spawnOrder[humanEntries.length + i]!, teamId),
      });
    }
  }

  return slots;
}

/** Create a Thế Lực Chiến world from a roster or player list, spawning fighters around X. */
export function createTheLucChienWorld(opts: CreateTheLucChienWorldOptions): World {
  const roster = opts.roster ?? buildTheLucChienRoster(opts.players ?? [], opts.seed, opts.teamSize);
  if (roster.length < 2) {
    throw new Error(`Thế Lực Chiến roster must contain at least 2 slots (got ${roster.length})`);
  }
  const fighters = roster.map((slot) => ({
    id: slot.id,
    teamId: slot.teamId,
    name: slot.name,
    characterId: slot.characterId,
    tier: slot.tier,
    x: slot.spawn.x,
    z: slot.spawn.z,
    facing: slot.spawn.facing,
    ...(slot.subSkills ? { subSkills: slot.subSkills } : {}),
  })) as [FighterInit, FighterInit, ...FighterInit[]];
  return createWorld({
    seed: opts.seed,
    config: { ...opts.config, mode: 'theLucChien' },
    fighters,
  });
}

/**
 * Pure deterministic Tam Lộ Tranh Hùng 5v5 roster builder (`teamSize` 1..5, default 5).
 * Uses the same tier-fill and class-balancing rules as TLC, placing spawns inside team fountains.
 */
export function buildTamLoRoster(
  players: readonly TlcRosterPlayerInput[],
  seed: number,
  teamSize: number = TAM_LO_TEAM_SIZE,
): TlcRosterSlot[] {
  const n = Math.floor(teamSize);
  if (!Number.isFinite(n) || n < 1 || n > TAM_LO_TEAM_SIZE) {
    throw new Error(`Tam Lộ team size must be between 1 and ${TAM_LO_TEAM_SIZE} (got ${teamSize})`);
  }
  const base = buildTheLucChienRoster(players, seed, n);
  const perTeamCount: [number, number] = [0, 0];
  let humanIdx = 0;
  return base.map((slot) => {
    const slotInTeam = perTeamCount[slot.teamId];
    perTeamCount[slot.teamId] = slotInTeam + 1;
    let chosenSub = slot.subSkills;
    if (slot.isHuman && !chosenSub) {
      const p = players.find((pl) => pl.id === slot.id) ?? players[humanIdx];
      humanIdx += 1;
      chosenSub = p?.subSkills;
    }
    return {
      ...slot,
      subSkills: normalizeTamLoSubSkills(chosenSub, slot.characterId),
      spawn: computeTamLoSpawn(slotInTeam, slot.teamId),
    };
  });
}

/** Create a Tam Lộ Tranh Hùng 5v5 world from a roster or player list, spawning teams around their fountains. */
export function createTamLoWorld(opts: CreateTamLoWorldOptions): World {
  const roster = opts.roster ?? buildTamLoRoster(opts.players ?? [], opts.seed, opts.teamSize);
  if (roster.length < 2) {
    throw new Error(`Tam Lộ roster must contain at least 2 slots (got ${roster.length})`);
  }
  const fighters = roster.map((slot) => ({
    id: slot.id,
    teamId: slot.teamId,
    name: slot.name,
    characterId: slot.characterId,
    tier: slot.tier,
    x: slot.spawn.x,
    z: slot.spawn.z,
    facing: slot.spawn.facing,
    ...(slot.subSkills ? { subSkills: slot.subSkills } : {}),
  })) as [FighterInit, FighterInit, ...FighterInit[]];
  return createWorld({
    seed: opts.seed,
    config: { ...opts.config, mode: 'tamLo' },
    fighters,
  });
}

/** Warm-up tick: only 'move' commands are honoured, positions clamped to the team rectangle. */
function stepWarmup(world: World, cmds: readonly Command[], events: SimEvent[]): void {
  if (!world.roundStartEmitted) {
    events.push({ type: 'roundStart', tick: world.tick, round: world.round });
    world.roundStartEmitted = true;
  }
  for (const cmd of cmds) {
    if (cmd.type !== 'move') continue;
    const actor = findFighter(world, cmd.actor);
    if (!actor || actor.state === 'dead') continue;
    const dest = clampToWarmupZone(actor.teamId, cmd.x, cmd.z);
    actor.moveTarget = dest;
    actor.state = 'move';
  }
  for (const fighter of world.fighters) {
    updateFighterAction(world, fighter, events);
    const p = clampToWarmupZone(fighter.teamId, fighter.x, fighter.z);
    fighter.x = p.x;
    fighter.z = p.z;
  }
  world.phaseTicksLeft -= 1;
  if (world.phaseTicksLeft <= 0) {
    world.phase = 'fighting';
    world.phaseTicksLeft = 0;
    for (const fighter of world.fighters) {
      fighter.moveTarget = null;
      if (fighter.state === 'move') fighter.state = 'idle';
    }
  }
  world.tick += 1;
}

/** Thế Lực Chiến wait tick: gates are closed, movement clamped to waiting zone, no attacks/damage. */
function stepTlcWait(world: World, cmds: readonly Command[], events: SimEvent[]): void {
  if (!world.roundStartEmitted) {
    events.push({ type: 'roundStart', tick: world.tick, round: world.round });
    world.roundStartEmitted = true;
  }
  const closedBounds = getArenaBounds(world.config, false);
  for (const cmd of cmds) {
    if (cmd.type !== 'move') continue;
    const actor = findFighter(world, cmd.actor);
    if (!actor || !isFighterActive(actor)) continue;
    actor.moveTarget = clampToArenaBounds(cmd.x, cmd.z, closedBounds);
    actor.state = 'move';
  }
  for (const fighter of world.fighters) {
    updateFighterAction(world, fighter, events);
    tickDocTan(world, fighter, events);
  }
  world.phaseTicksLeft -= 1;
  if (world.phaseTicksLeft <= 0) {
    world.phase = 'fighting';
    world.phaseTicksLeft = world.config.tlcMatchTicks;
    events.push({ type: 'gateOpen', tick: world.tick });
  }
  world.tick += 1;
}

/** Advance simulation by exactly 1 tick, mutating world and returning emitted events. */
export function step(world: World, cmds: readonly Command[] = []): SimEvent[] {
  if (world.phase === 'matchEnd') {
    return [];
  }

  const events: SimEvent[] = [];

  if (world.phase === 'countdown') {
    if (!world.roundStartEmitted) {
      events.push({ type: 'roundStart', tick: world.tick, round: world.round });
      world.roundStartEmitted = true;
    }
    world.phaseTicksLeft -= 1;
    if (world.phaseTicksLeft <= 0) {
      world.phase = 'fighting';
      world.phaseTicksLeft = 0;
    }
    world.tick += 1;
    if (world.config.mode === 'tamLo' && world.tick % TAM_LO_VISION_INTERVAL_TICKS === 0) {
      recomputeTamLoVision(world);
    }
    return events;
  }

  if (world.phase === 'warmup') {
    stepWarmup(world, cmds, events);
    return events;
  }

  if (world.phase === 'tlcWait') {
    stepTlcWait(world, cmds, events);
    return events;
  }

  if (world.phase === 'roundEnd') {
    if (world.phaseTicksLeft > 0) {
      world.phaseTicksLeft -= 1;
    }
    if (world.phaseTicksLeft <= 0) {
      const teamIds = world.fighters.map((f) => f.teamId);
      for (let i = 0; i < world.fighters.length; i += 1) {
        resetFighterForRound(world.fighters[i]!, i, world.config, teamIds);
      }
      world.pendingHits = [];
      world.bigArrows = [];
      world.cotTranZones = [];
      world.nextCotTranZoneId = 1;
      if (!world.lastRoundDraw) {
        world.round += 1;
      }
      world.lastRoundDraw = false;
      world.phase = initialPhase(world.config);
      world.phaseTicksLeft = initialPhaseTicks(world.config);
      world.roundStartEmitted = true;
      events.push({ type: 'roundStart', tick: world.tick, round: world.round });
    }
    world.tick += 1;
    return events;
  }

  if (!world.roundStartEmitted) {
    events.push({ type: 'roundStart', tick: world.tick, round: world.round });
    world.roundStartEmitted = true;
  }

  if (world.config.mode === 'tamLo') {
    // 21c: pathfinding avoids this world's structures (rubble footprint once destroyed).
    setTamLoNavStructures(world.structures);
  }

  if (world.config.mode === 'theLucChien') {
    for (const fighter of world.fighters) {
      tickTlcRespawn(world, fighter, events);
    }
  } else if (world.config.mode === 'tamLo') {
    for (const fighter of world.fighters) {
      tickTamLoRespawn(world, fighter, events);
    }
  }

  syncTocKichTargets(world, events);
  for (const fighter of world.fighters) {
    tickFighterTimers(fighter, world.tick, events, world.config);
    tickStealthTimer(world, fighter, events);
    if (world.config.mode === 'tamLo') {
      tickTamLoRecall(world, fighter, events);
      if (world.phase === 'fighting') {
        tickTamLoItems(world, fighter, events);
        tickTamLoSubSkills(world, fighter, events);
      }
    }
  }
  tickCotTranDrain(world, events);
  for (const fighter of world.fighters) {
    trackBachPhongHp(world, fighter);
  }
  for (const fighter of world.fighters) {
    autoDrinkPotion(world, fighter, events);
  }
  tickKepBanks(world, events);

  const hadBigArrows = world.bigArrows.length > 0;
  stepBigArrows(world, events);

  for (const fighter of world.fighters) {
    advanceCast(world, fighter, events);
  }
  if (world.config.mode === 'tamLo' && (hadBigArrows || world.bigArrows.length > 0)) {
    recomputeTamLoVision(world);
  }

  for (const cmd of cmds) {
    const actor = findFighter(world, cmd.actor);
    if (!actor) {
      continue;
    }
    // 16am Kim Chung Tráo: no moving / attacking / recalling while invulnerable (shop, item use & turning OFF cotTran still work).
    if (
      actor.inv.invulnTicks > 0 &&
      (cmd.type === 'move' ||
        cmd.type === 'target' ||
        cmd.type === 'aimSkill' ||
        cmd.type === 'recall' ||
        (cmd.type === 'skill' && !(cmd.skillId === 'cotTran' && actor.cotTranOn)))
    ) {
      continue;
    }
    switch (cmd.type) {
      case 'potion':
        handlePotionCommand(world, actor, cmd.kind, events);
        break;
      case 'move':
        handleMoveCommand(world, actor, cmd.x, cmd.z, events);
        break;
      case 'target':
        handleTargetCommand(world, actor, cmd.targetId, cmd.autoAttack ?? true, events, cmd.clicked === true);
        break;
      case 'skill':
        handleSkillCommand(world, actor, cmd.skillId, events);
        break;
      case 'aimSkill':
        handleAimSkillCommand(world, actor, cmd.skillId, cmd.x, cmd.z, events);
        break;
      case 'recall':
        handleRecallCommand(world, actor, events);
        break;
      case 'buy':
        handleBuyCommand(world, actor, cmd.itemId, events);
        break;
      case 'sell':
        handleSellCommand(world, actor, cmd.slot, events);
        break;
      case 'useItem':
        handleUseItemCommand(world, actor, cmd.kind, events);
        break;
      case 'placeWard':
        handlePlaceWardCommand(world, actor, cmd.x, cmd.z);
        break;
      case 'subSkill':
        handleSubSkillCommand(world, actor, cmd.slot, events, cmd.x, cmd.z, cmd.targetId);
        break;
    }
  }

  for (const fighter of world.fighters) {
    updateFighterAction(world, fighter, events);
    tickDocTan(world, fighter, events);
  }

  updateHoiXuanAura(world);
  tickV2Effects(world, events);

  stepBosses(world, events);

  if (world.config.mode === 'tamLo') {
    stepTamLoFountains(world, events);
    if (world.phase === 'fighting') stepTamLoPassiveIncome(world);
    stepTamLoWaveSpawn(world);
    stepTamLoMinions(world, events);
    stepTamLoJungle(world, events);
    stepTamLoWards(world);
  }

  resolvePendingHits(world, events);

  if (world.config.mode === 'tamLo') {
    stepCotTranPulses(world, events);
    // 26a: debuffs / CC on enemy heroes and heals / cleanses on allies this tick count toward assists.
    recordTamLoAssistEvents(world, events);
    if (world.phase === 'fighting') {
      pruneDeadTamLoMinions(world);
      pruneDeadTamLoMonsters(world);
      stepTamLoStructures(world, events);
      pruneTamLoHeroAggro(world);
      stepTamLoVisionTimers(world);
      if (world.phase === 'fighting' && world.tamLo) {
        world.tamLo.elapsedTicks += 1;
      }
    }
    world.tick += 1;
    if (world.tick % TAM_LO_VISION_INTERVAL_TICKS === 0) {
      recomputeTamLoVision(world);
    }
    clearInvisibleTamLoTargets(world);
    return events;
  }

  if (world.config.mode === 'theLucChien') {
    if (world.phase === 'fighting') {
      world.phaseTicksLeft -= 1;
      if (world.phaseTicksLeft <= 0) {
        const winnerTeam: TeamId | null =
          world.scores[0] > world.scores[1]
            ? 0
            : world.scores[1] > world.scores[0]
              ? 1
              : null;
        world.winner = winnerTeam;
        world.winReason = 'points';
        world.phase = 'matchEnd';
        world.phaseTicksLeft = 0;
        events.push({
          type: 'tlcEnd',
          tick: world.tick,
          winnerTeam,
          scores: [world.scores[0], world.scores[1]],
        });
      }
    }
    world.tick += 1;
    return events;
  }

  const aliveTeam0 = world.fighters.some((f) => f.teamId === 0 && f.state !== 'dead');
  const aliveTeam1 = world.fighters.some((f) => f.teamId === 1 && f.state !== 'dead');

  if (!aliveTeam0 || !aliveTeam1) {
    if (!aliveTeam0 && !aliveTeam1) {
      events.push({
        type: 'roundEnd',
        tick: world.tick,
        round: world.round,
        winner: null,
        winnerTeam: null,
      });
      world.lastRoundDraw = true;
      world.phase = 'roundEnd';
      world.phaseTicksLeft = world.config.roundEndWaitTicks;
    } else {
      const winningTeam: TeamId = aliveTeam0 ? 0 : 1;
      const isStandard1v1 =
        world.fighters.length === 2 && world.fighters[0].teamId !== world.fighters[1].teamId;
      const winnerId = isStandard1v1
        ? (world.fighters[0].teamId === winningTeam ? world.fighters[0].id : world.fighters[1].id)
        : winningTeam;

      world.scores[winningTeam] += 1;
      events.push({
        type: 'roundEnd',
        tick: world.tick,
        round: world.round,
        winner: winnerId,
        winnerTeam: winningTeam,
      });
      const majority = Math.floor(world.config.rounds / 2) + 1;
      if (world.scores[winningTeam] >= majority) {
        world.winner = winnerId;
        world.phase = 'matchEnd';
        world.phaseTicksLeft = 0;
        events.push({
          type: 'matchEnd',
          tick: world.tick,
          winner: winnerId,
          winnerTeam: winningTeam,
          scores: [world.scores[0], world.scores[1]],
        });
      } else {
        world.lastRoundDraw = false;
        world.phase = 'roundEnd';
        world.phaseTicksLeft = world.config.roundEndWaitTicks;
      }
    }
  }

  world.tick += 1;
  return events;
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && Object.is(value, -0)) {
      return 0;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const entry = obj[key];
    if (entry !== undefined) {
      sorted[key] = canonicalize(entry);
    }
  }
  return sorted;
}

/** Serialize world state to a canonical deterministic JSON string. */
export function snapshot(world: World): string {
  return JSON.stringify(canonicalize(world));
}

export interface WorldSnapshot {
  readonly tick: number;
  readonly round: number;
  readonly phase: MatchPhase;
  readonly phaseTicksLeft: number;
  readonly roundStartEmitted: boolean;
  readonly lastRoundDraw: boolean;
  readonly scores: readonly [number, number];
  readonly winner: number | null;
  readonly winReason: TlcWinReason | null;
  readonly rngState: number;
  readonly nextHitId: number;
  readonly config: SimConfig;
  readonly fighters: readonly [FighterState, FighterState, ...FighterState[]];
  readonly bosses: readonly BossState[];
  readonly structures: readonly StructureState[];
  readonly minions: readonly MinionState[];
  readonly tamLo: TamLoWorldState | null;
  readonly pendingHits: readonly PendingHit[];
  readonly bigArrows: readonly BigArrowState[];
  readonly nextBigArrowId: number;
  readonly cotTranZones: readonly CotTranZoneState[];
  readonly nextCotTranZoneId: number;
}

function clonePoint(pt: { readonly x: number; readonly z: number } | null): { x: number; z: number } | null {
  return pt === null ? null : { x: normalizeZero(pt.x), z: normalizeZero(pt.z) };
}

function cloneCast(cast: ActiveCast | null): ActiveCast | null {
  if (cast === null) return null;
  return {
    skillId: cast.skillId,
    targetId: cast.targetId,
    tick: cast.tick,
    committed: cast.committed,
    procs: [...cast.procs],
    variant: cast.variant,
    ...(cast.tocKich ? { tocKich: true } : {}),
    ...(cast.spread ? { spread: true } : {}),
    ...(cast.aimDx !== undefined && cast.aimDz !== undefined ? { aimDx: cast.aimDx, aimDz: cast.aimDz } : {}),
  };
}

function cloneKepBank(bank: KepBank | null): KepBank | null {
  if (bank === null) return null;
  return {
    targetId: bank.targetId,
    count: bank.count,
    lastKepTick: bank.lastKepTick,
  };
}

function cloneCooldowns(cd: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of Object.keys(cd)) {
    const val = cd[key];
    if (val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

function cloneFighter(f: FighterState): FighterState {
  return {
    id: f.id,
    teamId: f.teamId,
    name: f.name,
    x: normalizeZero(f.x),
    z: normalizeZero(f.z),
    facing: normalizeZero(f.facing),
    hp: f.hp,
    maxHp: f.maxHp,
    mp: f.mp,
    maxMp: f.maxMp,
    moveSpeed: f.moveSpeed,
    characterId: f.characterId,
    tier: f.tier,
    evadeChance: f.evadeChance,
    state: f.state,
    respawnTicks: f.respawnTicks,
    targetId: f.targetId,
    autoAttack: f.autoAttack,
    moveTarget: clonePoint(f.moveTarget),
    rememberedMove: clonePoint(f.rememberedMove),
    chaseSkillId: f.chaseSkillId,
    cast: cloneCast(f.cast),
    kepBank: cloneKepBank(f.kepBank),
    queuedSkillId: f.queuedSkillId,
    queuedAim: f.queuedAim ? { dx: normalizeZero(f.queuedAim.dx), dz: normalizeZero(f.queuedAim.dz) } : null,
    cooldowns: cloneCooldowns(f.cooldowns),
    hpPotions: f.hpPotions,
    mpPotions: f.mpPotions,
    hpPotionCd: f.hpPotionCd,
    mpPotionCd: f.mpPotionCd,
    autoPotionCd: f.autoPotionCd,
    hitReactTicks: f.hitReactTicks,
    stats: { ...f.stats },
    rootTicks: f.rootTicks,
    poisonTicks: f.poisonTicks,
    storedBonus: f.storedBonus,
    storedBonusTicks: f.storedBonusTicks,
    dodgeBuff: f.dodgeBuff,
    combo: f.combo,
    comboTicks: f.comboTicks,
    nhietDan: f.nhietDan,
    nhietDanDecayTicks: f.nhietDanDecayTicks,
    rageHits: f.rageHits,
    rageTicks: f.rageTicks,
    tocKichTargetId: f.tocKichTargetId,
    tocKichElapsedTicks: f.tocKichElapsedTicks,
    tocKichGapTicks: f.tocKichGapTicks,
    tocKichActive: f.tocKichActive,
    suyNhuocTicks: f.suyNhuocTicks,
    suyNhuocHpCut: f.suyNhuocHpCut,
    hoiXuanTicks: f.hoiXuanTicks,
    hoiXuanZoneTicks: f.hoiXuanZoneTicks,
    bossBuffTicks: f.bossBuffTicks,
    kinhCongTicks: f.kinhCongTicks,
    docTan: f.docTan,
    docTanTicks: f.docTanTicks,
    docTanGapTicks: f.docTanGapTicks,
    docTanLastTargetId: f.docTanLastTargetId,
    tangHinhTicks: f.tangHinhTicks,
    clickLockId: f.clickLockId,
    cuongKhiAmount: f.cuongKhiAmount,
    cuongKhiTicks: f.cuongKhiTicks,
    longQuyenTicks: f.longQuyenTicks,
    longQuyenHpBonus: f.longQuyenHpBonus,
    cotTranOn: f.cotTranOn,
    cotTranPulseCd: f.cotTranPulseCd,
    cotTranDrainPhase: f.cotTranDrainPhase,
    bpLowHp: f.bpLowHp,
    bpHpHist: f.bpHpHist.slice(),
    shield: f.shield,
    uatKhi: f.uatKhi,
    tuKiem: f.tuKiem,
    tuKiemAmt: f.tuKiemAmt,
    tuKiemTicks: f.tuKiemTicks,
    camDuocTicks: f.camDuocTicks,
    phaKhiTicks: f.phaKhiTicks,
    phaTheTicks: f.phaTheTicks,
    chienHonTicks: f.chienHonTicks,
    noTamTicks: f.noTamTicks,
    tuLucTicks: f.tuLucTicks,
    bleedTicks: f.bleedTicks,
    bleedDps: f.bleedDps,
    bleedSrc: f.bleedSrc,
    anSat: f.anSat,
    anSatTicks: f.anSatTicks,
    recallTicks: f.recallTicks,
    visibleMask: f.visibleMask,
    revealTicks: [f.revealTicks[0], f.revealTicks[1]],
    level: f.level,
    xp: f.xp,
    inv: cloneFighterItems(f.inv),
    ...(f.subSkills ? { subSkills: cloneSubSkillState(f.subSkills) } : {}),
  };
}

function cloneArenaBounds(bounds?: ArenaBounds): ArenaBounds | undefined {
  if (!bounds) return undefined;
  return {
    rects: bounds.rects.map((r) => ({
      minX: normalizeZero(r.minX),
      maxX: normalizeZero(r.maxX),
      minZ: normalizeZero(r.minZ),
      maxZ: normalizeZero(r.maxZ),
    })),
    walls: bounds.walls.map((w) => ({
      axis: w.axis,
      pos: normalizeZero(w.pos),
      min: normalizeZero(w.min),
      max: normalizeZero(w.max),
      ...(w.gateMin !== undefined ? { gateMin: normalizeZero(w.gateMin) } : {}),
      ...(w.gateMax !== undefined ? { gateMax: normalizeZero(w.gateMax) } : {}),
    })),
    gateOpen: bounds.gateOpen,
  };
}

function cloneConfig(cfg: SimConfig): SimConfig {
  return {
    mode: cfg.mode,
    tickRate: cfg.tickRate,
    maxMp: cfg.maxMp,
    moveSpeed: cfg.moveSpeed,
    arenaHalfSize: cfg.arenaHalfSize,
    ...(cfg.arenaBounds !== undefined ? { arenaBounds: cloneArenaBounds(cfg.arenaBounds) } : {}),
    obstacles: cfg.obstacles, // never changes during a match
    spawnDistance: cfg.spawnDistance,
    hpPotionHeal: cfg.hpPotionHeal,
    mpPotionRestore: cfg.mpPotionRestore,
    potionCooldownTicks: cfg.potionCooldownTicks,
    hpPotionsPerRound: cfg.hpPotionsPerRound,
    mpPotionsPerRound: cfg.mpPotionsPerRound,
    evadeChance: cfg.evadeChance,
    hitReactTicks: cfg.hitReactTicks,
    kepWindowTicks: cfg.kepWindowTicks,
    kepBankExpireTicks: cfg.kepBankExpireTicks,
    countdownTicks: cfg.countdownTicks,
    warmupTicks: cfg.warmupTicks,
    tlcWaitTicks: cfg.tlcWaitTicks,
    tlcMatchTicks: cfg.tlcMatchTicks,
    roundEndWaitTicks: cfg.roundEndWaitTicks,
    rounds: cfg.rounds,
    unlimitedMp: cfg.unlimitedMp,
    balance: cfg.balance === 'v2' ? 'v2' : 'v1',
  };
}

function clonePendingHit(h: PendingHit): PendingHit {
  return {
    id: h.id,
    attackerId: h.attackerId,
    targetId: h.targetId,
    skillId: h.skillId,
    hitIndex: h.hitIndex,
    triggerTick: h.triggerTick,
    baseDamage: h.baseDamage,
    multiplier: h.multiplier,
    bonus: h.bonus,
    procs: [...h.procs],
    ...(h.grantGroupId !== undefined ? { grantGroupId: h.grantGroupId } : {}),
    ...(h.dodgeMult !== undefined ? { dodgeMult: h.dodgeMult } : {}),
    ...(h.hutMauGroupId !== undefined ? { hutMauGroupId: h.hutMauGroupId } : {}),
    ...(h.hutMauSideExcluded !== undefined && h.hutMauSideExcluded.length > 0
      ? { hutMauSideExcluded: [...h.hutMauSideExcluded] }
      : {}),
    ...(h.noDodge ? { noDodge: true } : {}),
    ...(h.nguTinhDodgedIds !== undefined && h.nguTinhDodgedIds.length > 0
      ? { nguTinhDodgedIds: [...h.nguTinhDodgedIds] }
      : {}),
    ...(h.nguTinhPassedIds !== undefined && h.nguTinhPassedIds.length > 0
      ? { nguTinhPassedIds: [...h.nguTinhPassedIds] }
      : {}),
    ...(h.proc !== undefined ? { proc: h.proc } : {}),
    ...(h.nguTinhOnly ? { nguTinhOnly: true } : {}),
    ...(h.fxGroupId !== undefined ? { fxGroupId: h.fxGroupId } : {}),
    ...(h.projX !== undefined ? { projX: h.projX } : {}),
    ...(h.projZ !== undefined ? { projZ: h.projZ } : {}),
    ...(h.preScaledAttacker ? { preScaledAttacker: true } : {}),
  };
}

/**
 * Capture an isolated deep copy of all simulation state in `world`,
 * including RNG state, kẹp banks, queued skills, remembered moves, cooldowns,
 * pending hits, and match/round phase timers.
 */
export function snapshotWorld(world: World): WorldSnapshot {
  const f0 = cloneFighter(world.fighters[0]);
  const f1 = cloneFighter(world.fighters[1]);
  const extra: FighterState[] = [];
  for (let i = 2; i < world.fighters.length; i += 1) {
    extra.push(cloneFighter(world.fighters[i]!));
  }
  return {
    tick: world.tick,
    round: world.round,
    phase: world.phase,
    phaseTicksLeft: world.phaseTicksLeft,
    roundStartEmitted: world.roundStartEmitted,
    lastRoundDraw: world.lastRoundDraw,
    scores: [world.scores[0], world.scores[1]],
    winner: world.winner,
    winReason: world.winReason,
    rngState: world.rngState >>> 0,
    nextHitId: world.nextHitId,
    config: cloneConfig(world.config),
    fighters: [f0, f1, ...extra],
    bosses: world.bosses.map(cloneBoss),
    structures: world.structures.map(cloneStructure),
    minions: world.minions.map(cloneMinion),
    tamLo: cloneTamLoState(world.tamLo),
    pendingHits: world.pendingHits.map(clonePendingHit),
    bigArrows: world.bigArrows.map(cloneBigArrow),
    nextBigArrowId: world.nextBigArrowId,
    cotTranZones: world.cotTranZones.map(cloneCotTranZone),
    nextCotTranZoneId: world.nextCotTranZoneId,
  };
}

/**
 * Restore a mutable `World` from a `WorldSnapshot`.
 * Deep-clones all nested structures so subsequent `step()` calls never mutate `snap`.
 */
export function restoreWorld(snap: WorldSnapshot): World {
  const f0 = cloneFighter(snap.fighters[0]);
  const f1 = cloneFighter(snap.fighters[1]);
  const extra: FighterState[] = [];
  for (let i = 2; i < snap.fighters.length; i += 1) {
    extra.push(cloneFighter(snap.fighters[i]!));
  }
  return {
    tick: snap.tick,
    round: snap.round,
    phase: snap.phase,
    phaseTicksLeft: snap.phaseTicksLeft,
    roundStartEmitted: snap.roundStartEmitted,
    lastRoundDraw: snap.lastRoundDraw,
    scores: [snap.scores[0], snap.scores[1]],
    winner: snap.winner,
    winReason: snap.winReason,
    rngState: snap.rngState >>> 0,
    nextHitId: snap.nextHitId,
    config: cloneConfig(snap.config),
    fighters: [f0, f1, ...extra],
    bosses: snap.bosses.map(cloneBoss),
    structures: snap.structures.map(cloneStructure),
    minions: snap.minions.map(cloneMinion),
    tamLo: cloneTamLoState(snap.tamLo),
    pendingHits: snap.pendingHits.map(clonePendingHit),
    bigArrows: (snap.bigArrows ?? []).map(cloneBigArrow),
    nextBigArrowId: snap.nextBigArrowId ?? 1,
    cotTranZones: (snap.cotTranZones ?? []).map(cloneCotTranZone),
    nextCotTranZoneId: snap.nextCotTranZoneId ?? 1,
  };
}

const HASH_BUF = new ArrayBuffer(8);
const HASH_DV = new DataView(HASH_BUF);

function fnvMixByte(h: number, byte: number): number {
  return Math.imul(h ^ (byte & 0xff), 0x01000193) >>> 0;
}

function fnvMixU32(h: number, val: number): number {
  let x = h;
  x = fnvMixByte(x, val);
  x = fnvMixByte(x, val >>> 8);
  x = fnvMixByte(x, val >>> 16);
  x = fnvMixByte(x, val >>> 24);
  return x;
}

function fnvMixF64(h: number, val: number): number {
  HASH_DV.setFloat64(0, val === 0 ? 0 : val, true);
  let x = fnvMixU32(h, HASH_DV.getUint32(0, true));
  x = fnvMixU32(x, HASH_DV.getUint32(4, true));
  return x;
}

function fnvMixBool(h: number, val: boolean): number {
  return fnvMixByte(h, val ? 1 : 0);
}

function fnvMixStr(h: number, str: string): number {
  let x = fnvMixU32(h, str.length);
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    x = fnvMixByte(x, code);
    x = fnvMixByte(x, code >>> 8);
  }
  return x;
}

function fnvMixNullableF64(h: number, val: number | null): number {
  if (val === null) return fnvMixByte(h, 0);
  return fnvMixF64(fnvMixByte(h, 1), val);
}

function fnvMixNullableStr(h: number, val: string | null): number {
  if (val === null) return fnvMixByte(h, 0);
  return fnvMixStr(fnvMixByte(h, 1), val);
}

function fnvMixPoint(h: number, pt: { readonly x: number; readonly z: number } | null): number {
  if (pt === null) return fnvMixByte(h, 0);
  let x = fnvMixByte(h, 1);
  x = fnvMixF64(x, pt.x);
  x = fnvMixF64(x, pt.z);
  return x;
}

/**
 * Compute a stable unsigned 32-bit FNV-1a hash of the complete deterministic simulation state.
 */
export function hashWorld(world: World): number {
  let h = 0x811c9dc5;

  h = fnvMixU32(h, world.tick);
  h = fnvMixU32(h, world.round);
  h = fnvMixStr(h, world.phase);
  h = fnvMixU32(h, world.phaseTicksLeft);
  h = fnvMixBool(h, world.roundStartEmitted);
  h = fnvMixBool(h, world.lastRoundDraw);
  h = fnvMixU32(h, world.scores[0]);
  h = fnvMixU32(h, world.scores[1]);
  h = fnvMixNullableF64(h, world.winner);
  h = fnvMixNullableStr(h, world.winReason);
  h = fnvMixU32(h, world.rngState >>> 0);
  h = fnvMixU32(h, world.nextHitId);

  const cfg = world.config;
  h = fnvMixStr(h, cfg.mode);
  h = fnvMixF64(h, cfg.tickRate);
  h = fnvMixF64(h, cfg.maxMp);
  h = fnvMixF64(h, cfg.moveSpeed);
  h = fnvMixF64(h, cfg.arenaHalfSize);
  if (cfg.arenaBounds === undefined) {
    h = fnvMixByte(h, 0);
  } else {
    h = fnvMixByte(h, 1);
    h = fnvMixBool(h, cfg.arenaBounds.gateOpen);
    h = fnvMixU32(h, cfg.arenaBounds.rects.length);
    for (const r of cfg.arenaBounds.rects) {
      h = fnvMixF64(h, r.minX);
      h = fnvMixF64(h, r.maxX);
      h = fnvMixF64(h, r.minZ);
      h = fnvMixF64(h, r.maxZ);
    }
    h = fnvMixU32(h, cfg.arenaBounds.walls.length);
    for (const w of cfg.arenaBounds.walls) {
      h = fnvMixStr(h, w.axis);
      h = fnvMixF64(h, w.pos);
      h = fnvMixF64(h, w.min);
      h = fnvMixF64(h, w.max);
      h = fnvMixNullableF64(h, w.gateMin ?? null);
      h = fnvMixNullableF64(h, w.gateMax ?? null);
    }
  }
  h = fnvMixU32(h, cfg.obstacles.length);
  for (const obs of cfg.obstacles) {
    h = fnvMixF64(h, obs.x);
    h = fnvMixF64(h, obs.z);
    h = fnvMixF64(h, obs.r);
  }
  h = fnvMixF64(h, cfg.spawnDistance);
  h = fnvMixF64(h, cfg.hpPotionHeal);
  h = fnvMixF64(h, cfg.mpPotionRestore);
  h = fnvMixF64(h, cfg.potionCooldownTicks);
  h = fnvMixF64(h, cfg.hpPotionsPerRound);
  h = fnvMixF64(h, cfg.mpPotionsPerRound);
  h = fnvMixF64(h, cfg.evadeChance);
  h = fnvMixF64(h, cfg.hitReactTicks);
  h = fnvMixF64(h, cfg.kepWindowTicks);
  h = fnvMixF64(h, cfg.kepBankExpireTicks);
  h = fnvMixF64(h, cfg.countdownTicks);
  h = fnvMixF64(h, cfg.warmupTicks);
  h = fnvMixF64(h, cfg.tlcWaitTicks);
  h = fnvMixF64(h, cfg.tlcMatchTicks);
  h = fnvMixF64(h, cfg.roundEndWaitTicks);
  h = fnvMixF64(h, cfg.rounds);
  h = fnvMixBool(h, cfg.unlimitedMp);
  const v2 = cfg.balance === 'v2';
  if (v2) h = fnvMixStr(h, 'v2');

  h = fnvMixU32(h, world.fighters.length);
  for (const f of world.fighters) {
    h = fnvMixF64(h, f.id);
    h = fnvMixU32(h, f.teamId);
    h = fnvMixStr(h, f.name);
    h = fnvMixF64(h, f.x);
    h = fnvMixF64(h, f.z);
    h = fnvMixF64(h, f.facing);
    h = fnvMixF64(h, f.hp);
    h = fnvMixF64(h, f.maxHp);
    h = fnvMixF64(h, f.mp);
    h = fnvMixF64(h, f.maxMp);
    h = fnvMixF64(h, f.moveSpeed);
    h = fnvMixStr(h, f.characterId);
    h = fnvMixStr(h, f.tier);
    h = fnvMixNullableF64(h, f.evadeChance);
    h = fnvMixStr(h, f.state);
    h = fnvMixU32(h, f.respawnTicks);
    h = fnvMixNullableF64(h, f.targetId);
    h = fnvMixBool(h, f.autoAttack);
    h = fnvMixPoint(h, f.moveTarget);
    h = fnvMixPoint(h, f.rememberedMove);
    h = fnvMixNullableStr(h, f.chaseSkillId);
    if (f.cast === null) {
      h = fnvMixByte(h, 0);
    } else {
      h = fnvMixByte(h, 1);
      h = fnvMixStr(h, f.cast.skillId);
      h = fnvMixF64(h, f.cast.targetId);
      h = fnvMixU32(h, f.cast.tick);
      h = fnvMixBool(h, f.cast.committed);
      h = fnvMixStr(h, f.cast.procs.join(','));
      h = fnvMixU32(h, f.cast.variant);
      h = fnvMixBool(h, f.cast.tocKich === true);
      if (f.cast.spread === true) h = fnvMixBool(h, true);
      if (f.cast.aimDx !== undefined && f.cast.aimDz !== undefined) {
        h = fnvMixF64(h, f.cast.aimDx);
        h = fnvMixF64(h, f.cast.aimDz);
      }
    }
    if (f.kepBank === null) {
      h = fnvMixByte(h, 0);
    } else {
      h = fnvMixByte(h, 1);
      h = fnvMixF64(h, f.kepBank.targetId);
      h = fnvMixU32(h, f.kepBank.count);
      h = fnvMixU32(h, f.kepBank.lastKepTick);
    }
    h = fnvMixNullableStr(h, f.queuedSkillId);
    if (f.queuedAim !== null) {
      h = fnvMixF64(h, f.queuedAim.dx);
      h = fnvMixF64(h, f.queuedAim.dz);
    }
    const cdKeys = Object.keys(f.cooldowns).sort();
    h = fnvMixU32(h, cdKeys.length);
    for (const key of cdKeys) {
      const val = f.cooldowns[key];
      if (val !== undefined) {
        h = fnvMixStr(h, key);
        h = fnvMixF64(h, val);
      }
    }
    h = fnvMixF64(h, f.hpPotions);
    h = fnvMixF64(h, f.mpPotions);
    h = fnvMixF64(h, f.hpPotionCd);
    h = fnvMixF64(h, f.mpPotionCd);
    h = fnvMixF64(h, f.autoPotionCd);
    h = fnvMixF64(h, f.hitReactTicks);
    h = fnvMixF64(h, f.stats.kills);
    h = fnvMixF64(h, f.stats.deaths);
    h = fnvMixF64(h, f.stats.damage);
    h = fnvMixF64(h, f.stats.bestKep);
    h = fnvMixF64(h, f.stats.contribution);
    if (world.config.mode === 'tamLo') h = fnvMixF64(h, f.stats.assists); // 26a
    h = fnvMixF64(h, f.rootTicks);
    h = fnvMixF64(h, f.poisonTicks);
    h = fnvMixF64(h, f.storedBonus);
    h = fnvMixF64(h, f.storedBonusTicks);
    h = fnvMixF64(h, f.dodgeBuff);
    h = fnvMixF64(h, f.combo);
    h = fnvMixF64(h, f.comboTicks);
    h = fnvMixF64(h, f.nhietDan);
    h = fnvMixF64(h, f.rageHits);
    h = fnvMixF64(h, f.rageTicks);
    h = fnvMixNullableF64(h, f.tocKichTargetId);
    h = fnvMixF64(h, f.tocKichElapsedTicks);
    h = fnvMixF64(h, f.tocKichGapTicks);
    h = fnvMixBool(h, f.tocKichActive);
    h = fnvMixU32(h, f.suyNhuocTicks);
    h = fnvMixF64(h, f.suyNhuocHpCut);
    h = fnvMixU32(h, f.hoiXuanTicks);
    h = fnvMixU32(h, f.hoiXuanZoneTicks);
    h = fnvMixU32(h, f.bossBuffTicks);
    h = fnvMixU32(h, f.kinhCongTicks);
    if (
      f.characterId === 'ninja' ||
      f.docTan !== 0 ||
      f.docTanTicks !== 0 ||
      f.docTanGapTicks !== 0 ||
      f.docTanLastTargetId !== null
    ) {
      h = fnvMixU32(h, f.docTan);
      h = fnvMixU32(h, f.docTanTicks);
      h = fnvMixU32(h, f.docTanGapTicks);
      h = fnvMixNullableF64(h, f.docTanLastTargetId);
    }
    if (f.tangHinhTicks !== 0) {
      h = fnvMixU32(h, f.tangHinhTicks);
    }
    if (f.clickLockId !== null) {
      h = fnvMixF64(h, f.clickLockId);
    }
    if (f.cuongKhiAmount !== 0 || f.cuongKhiTicks !== 0) {
      h = fnvMixU32(h, f.cuongKhiAmount);
      h = fnvMixU32(h, f.cuongKhiTicks);
    }
    if (f.longQuyenTicks !== 0 || f.longQuyenHpBonus !== 0) {
      h = fnvMixU32(h, f.longQuyenTicks);
      h = fnvMixU32(h, f.longQuyenHpBonus);
    }
    if (f.cotTranOn || f.cotTranPulseCd !== 0 || f.cotTranDrainPhase !== 0) {
      h = fnvMixBool(h, f.cotTranOn);
      h = fnvMixU32(h, f.cotTranPulseCd);
      h = fnvMixU32(h, f.cotTranDrainPhase);
    }
    h = fnvMixU32(h, f.bpLowHp);
    h = fnvMixU32(h, f.bpHpHist.length);
    for (const v of f.bpHpHist) h = fnvMixU32(h, v);
    if (v2) {
      // 16r: new per-fighter state is only mixed in for the v2 balance set (v1 hashes stay as before).
      h = fnvMixF64(h, f.shield);
      h = fnvMixU32(h, f.uatKhi);
      h = fnvMixU32(h, f.tuKiem);
      // 16s v2 additions (all zero by default).
      h = fnvMixF64(h, f.tuKiemAmt);
      h = fnvMixU32(h, f.tuKiemTicks);
      h = fnvMixU32(h, f.camDuocTicks);
      h = fnvMixU32(h, f.phaKhiTicks);
      h = fnvMixU32(h, f.phaTheTicks);
      h = fnvMixU32(h, f.chienHonTicks);
      h = fnvMixU32(h, f.noTamTicks);
      h = fnvMixU32(h, f.tuLucTicks);
      h = fnvMixU32(h, f.bleedTicks);
      h = fnvMixF64(h, f.bleedDps);
      h = fnvMixF64(h, f.bleedSrc);
      h = fnvMixU32(h, f.anSat);
      h = fnvMixU32(h, f.anSatTicks);
    }
    if (cfg.mode === 'tamLo') {
      h = fnvMixU32(h, f.nhietDanDecayTicks);
      h = fnvMixU32(h, f.recallTicks);
      h = fnvMixU32(h, f.visibleMask);
      h = fnvMixU32(h, f.revealTicks[0]);
      h = fnvMixU32(h, f.revealTicks[1]);
      h = fnvMixU32(h, f.level);
      h = fnvMixU32(h, f.xp);
      for (const v of encodeFighterItems(f.inv)) {
        if (typeof v === 'number') h = fnvMixF64(h, v);
        else {
          h = fnvMixU32(h, v.length);
          for (const id of v) h = fnvMixStr(h, id);
        }
      }
      if (f.subSkills) {
        for (const v of encodeSubSkillState(f.subSkills)) {
          if (typeof v === 'string') h = fnvMixStr(h, v);
          else h = fnvMixF64(h, v);
        }
      }
    }
  }

  h = fnvMixU32(h, world.bosses.length);
  for (const b of world.bosses) {
    h = fnvMixF64(h, b.id);
    h = fnvMixStr(h, b.kind);
    h = fnvMixU32(h, b.teamId);
    h = fnvMixStr(h, b.characterId);
    h = fnvMixStr(h, b.name);
    h = fnvMixF64(h, b.x);
    h = fnvMixF64(h, b.z);
    h = fnvMixF64(h, b.facing);
    h = fnvMixF64(h, b.homeX);
    h = fnvMixF64(h, b.homeZ);
    h = fnvMixF64(h, b.hp);
    h = fnvMixF64(h, b.maxHp);
    h = fnvMixF64(h, b.radius);
    h = fnvMixF64(h, b.moveSpeed);
    h = fnvMixF64(h, b.attackRange);
    h = fnvMixStr(h, b.state);
    h = fnvMixNullableF64(h, b.targetId);
    h = fnvMixU32(h, b.actionTick);
    h = fnvMixBool(h, b.actionDealt);
    h = fnvMixU32(h, b.respawnTicks);
    h = fnvMixU32(h, b.hitReactTicks);
    h = fnvMixBool(h, b.streakActive);
    h = fnvMixU32(h, b.streakElapsed);
    h = fnvMixU32(h, b.streakGap);
    h = fnvMixU32(h, b.attackers.length);
    for (const a of b.attackers) {
      h = fnvMixF64(h, a.id);
      h = fnvMixU32(h, a.lastHitTick);
    }
    h = fnvMixU32(h, b.rootTicks);
    h = fnvMixU32(h, b.poisonTicks);
    h = fnvMixU32(h, b.suyNhuocTicks);
    h = fnvMixF64(h, b.suyNhuocHpCut);
  }

  h = fnvMixU32(h, world.pendingHits.length);
  for (const hit of world.pendingHits) {
    h = fnvMixU32(h, hit.id);
    h = fnvMixF64(h, hit.attackerId);
    h = fnvMixF64(h, hit.targetId);
    h = fnvMixStr(h, hit.skillId);
    h = fnvMixU32(h, hit.hitIndex);
    h = fnvMixU32(h, hit.triggerTick);
    h = fnvMixF64(h, hit.baseDamage);
    h = fnvMixF64(h, hit.multiplier);
    h = fnvMixF64(h, hit.bonus);
    h = fnvMixStr(h, hit.procs.join(','));
    h = fnvMixNullableF64(h, hit.grantGroupId ?? null);
    h = fnvMixNullableF64(h, hit.dodgeMult ?? null);
    h = fnvMixNullableF64(h, hit.hutMauGroupId ?? null);
    const sideEx = hit.hutMauSideExcluded;
    h = fnvMixU32(h, sideEx ? sideEx.length : 0);
    if (sideEx) {
      for (const id of sideEx) h = fnvMixF64(h, id);
    }
    h = fnvMixBool(h, hit.noDodge === true);
    const ngDodged = hit.nguTinhDodgedIds;
    h = fnvMixU32(h, ngDodged ? ngDodged.length : 0);
    if (ngDodged) {
      for (const id of ngDodged) h = fnvMixF64(h, id);
    }
    const ngPassed = hit.nguTinhPassedIds;
    h = fnvMixU32(h, ngPassed ? ngPassed.length : 0);
    if (ngPassed) {
      for (const id of ngPassed) h = fnvMixF64(h, id);
    }
    h = fnvMixNullableStr(h, hit.proc ?? null);
    h = fnvMixBool(h, hit.nguTinhOnly === true);
    if (v2) h = fnvMixNullableF64(h, hit.fxGroupId ?? null); // 16s (v2 only, v1 hashes stay as before)
    if (world.config.mode === 'tamLo') {
      h = fnvMixNullableF64(h, hit.projX ?? null);
      h = fnvMixNullableF64(h, hit.projZ ?? null);
    }
    if (hit.preScaledAttacker === true) {
      h = fnvMixBool(h, true);
    }
  }

  if (cfg.mode === 'tamLo') {
    h = fnvMixU32(h, world.structures.length);
    for (const s of world.structures) {
      h = fnvMixU32(h, s.id);
      h = fnvMixU32(h, s.teamId);
      h = fnvMixStr(h, s.tier);
      h = fnvMixStr(h, s.lane);
      h = fnvMixF64(h, s.x);
      h = fnvMixF64(h, s.z);
      h = fnvMixF64(h, s.facing);
      h = fnvMixF64(h, s.hp);
      h = fnvMixF64(h, s.maxHp);
      h = fnvMixU32(h, s.attackCooldown);
      h = fnvMixNullableF64(h, s.targetId);
      h = fnvMixU32(h, s.heatStacks);
      h = fnvMixU32(h, s.respawnTicks);
      h = fnvMixU32(h, s.hitReactTicks);
    }
    h = fnvMixU32(h, world.minions.length);
    for (const m of world.minions) {
      h = fnvMixU32(h, m.id);
      h = fnvMixStr(h, m.minionKind);
      h = fnvMixStr(h, m.lane);
      h = fnvMixU32(h, m.teamId);
      h = fnvMixF64(h, m.x);
      h = fnvMixF64(h, m.z);
      h = fnvMixF64(h, m.facing);
      h = fnvMixF64(h, m.hp);
      h = fnvMixF64(h, m.maxHp);
      h = fnvMixF64(h, m.dmg);
      h = fnvMixF64(h, m.structureDmgMult);
      h = fnvMixU32(h, m.waypointIndex);
      h = fnvMixNullableF64(h, m.targetId);
      h = fnvMixU32(h, m.attackCooldown);
      h = fnvMixU32(h, m.retargetCooldown);
      h = fnvMixBool(h, m.returning);
      h = fnvMixU32(h, m.hitReactTicks);
      h = fnvMixU32(h, m.rootTicks);
      h = fnvMixU32(h, m.poisonTicks);
      h = fnvMixU32(h, m.suyNhuocTicks);
      h = fnvMixF64(h, m.suyNhuocHpCut);
      if ((m.bleedTicks ?? 0) > 0) {
        h = fnvMixU32(h, m.bleedTicks ?? 0);
        h = fnvMixU32(h, m.bleedDps ?? 0);
        h = fnvMixU32(h, m.bleedSrc ?? 0);
      }
      h = fnvMixU32(h, m.visibleMask ?? 3);
      h = fnvMixU32(h, m.revealTicks?.[0] ?? 0);
      h = fnvMixU32(h, m.revealTicks?.[1] ?? 0);
    }
    if (world.tamLo === null) {
      h = fnvMixByte(h, 0);
    } else {
      h = fnvMixByte(h, 1);
      h = fnvMixU32(h, world.tamLo.elapsedTicks);
      h = fnvMixU32(h, world.tamLo.waveCount);
      h = fnvMixU32(h, world.tamLo.nextMinionId);
      h = fnvMixU32(h, world.tamLo.heroAggro.length);
      for (const a of world.tamLo.heroAggro) {
        h = fnvMixU32(h, a.attackerId);
        h = fnvMixU32(h, a.victimId);
        h = fnvMixU32(h, a.attackerTeam);
        h = fnvMixU32(h, a.tick);
      }
      h = fnvMixU32(h, world.tamLo.assistLog.length);
      for (const a of world.tamLo.assistLog) {
        h = fnvMixU32(h, a.attackerId);
        h = fnvMixU32(h, a.victimId);
        h = fnvMixU32(h, a.attackerTeam);
        h = fnvMixU32(h, a.tick);
      }
      h = fnvMixU32(h, world.tamLo.firstBlood);
      // 23b jungle camps + monsters.
      h = fnvMixU32(h, world.tamLo.nextMonsterId);
      h = fnvMixU32(h, world.tamLo.camps.length);
      for (const c of world.tamLo.camps) {
        h = fnvMixU32(h, c.respawnTicks);
        h = fnvMixU32(h, c.mode);
        h = fnvMixU32(h, c.lastHitTick);
      }
      h = fnvMixU32(h, world.tamLo.monsters.length);
      for (const m of world.tamLo.monsters) {
        h = fnvMixU32(h, m.id);
        h = fnvMixStr(h, m.monsterKind);
        h = fnvMixU32(h, m.camp);
        h = fnvMixU32(h, m.slot);
        h = fnvMixF64(h, m.x);
        h = fnvMixF64(h, m.z);
        h = fnvMixF64(h, m.facing);
        h = fnvMixF64(h, m.hp);
        h = fnvMixF64(h, m.maxHp);
        h = fnvMixF64(h, m.power);
        h = fnvMixStr(h, m.state);
        h = fnvMixNullableF64(h, m.targetId);
        h = fnvMixU32(h, m.attackCooldown);
        h = fnvMixF64(h, m.attackTick);
        h = fnvMixU32(h, m.slamCooldown);
        h = fnvMixF64(h, m.slamTick);
        h = fnvMixF64(h, m.fleeX);
        h = fnvMixF64(h, m.fleeZ);
        h = fnvMixU32(h, m.visibleMask);
        h = fnvMixU32(h, m.damagers.length);
        for (const d of m.damagers) {
          h = fnvMixU32(h, d.id);
          h = fnvMixU32(h, d.tick);
        }
        h = fnvMixU32(h, m.hitReactTicks);
        h = fnvMixU32(h, m.rootTicks);
        h = fnvMixU32(h, m.poisonTicks);
        h = fnvMixU32(h, m.suyNhuocTicks);
        h = fnvMixF64(h, m.suyNhuocHpCut);
        if ((m.bleedTicks ?? 0) > 0) {
          h = fnvMixU32(h, m.bleedTicks ?? 0);
          h = fnvMixU32(h, m.bleedDps ?? 0);
          h = fnvMixU32(h, m.bleedSrc ?? 0);
        }
      }
      // 24a Mắt canh wards.
      h = fnvMixU32(h, world.tamLo.nextWardId);
      h = fnvMixU32(h, world.tamLo.wards.length);
      for (const w of world.tamLo.wards) {
        h = fnvMixU32(h, w.id);
        h = fnvMixU32(h, w.teamId);
        h = fnvMixU32(h, w.ownerId);
        h = fnvMixF64(h, w.x);
        h = fnvMixF64(h, w.z);
        h = fnvMixU32(h, w.expireTick);
        h = fnvMixU32(h, w.hp);
      }
    }
  }

  if (world.bigArrows.length > 0 || world.nextBigArrowId !== 1) {
    h = fnvMixU32(h, world.nextBigArrowId);
    h = fnvMixU32(h, world.bigArrows.length);
    for (const a of world.bigArrows) {
      h = fnvMixU32(h, a.id);
      h = fnvMixF64(h, a.ownerId);
      h = fnvMixU32(h, a.teamId);
      h = fnvMixF64(h, a.x);
      h = fnvMixF64(h, a.z);
      h = fnvMixF64(h, a.dx);
      h = fnvMixF64(h, a.dz);
      h = fnvMixF64(h, a.speed);
      h = fnvMixF64(h, a.baseDamage);
      h = fnvMixF64(h, a.bonus);
      h = fnvMixF64(h, a.atkMult);
      h = fnvMixF64(h, a.spawnX);
      h = fnvMixF64(h, a.spawnZ);
      h = fnvMixU32(h, a.ageTicks);
    }
  }

  if (world.cotTranZones.length > 0 || world.nextCotTranZoneId !== 1) {
    h = fnvMixU32(h, world.nextCotTranZoneId);
    h = fnvMixU32(h, world.cotTranZones.length);
    for (const z of world.cotTranZones) {
      h = fnvMixU32(h, z.id);
      h = fnvMixF64(h, z.ownerId);
      h = fnvMixU32(h, z.teamId);
      h = fnvMixF64(h, z.x);
      h = fnvMixF64(h, z.z);
      h = fnvMixU32(h, z.level);
      h = fnvMixU32(h, z.ticksLeft);
      h = fnvMixU32(h, z.pulseCd);
    }
  }

  return h >>> 0;
}
