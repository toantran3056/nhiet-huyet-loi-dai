import {
  advanceCast,
  autoDrinkPotion,
  handleMoveCommand,
  handlePotionCommand,
  handleSkillCommand,
  handleTargetCommand,
  resolvePendingHits,
  tickFighterTimers,
  tickKepBanks,
  updateFighterAction,
} from './combat';
import { MAX_FIGHTERS, resolveConfig } from './config';
import { clampToWarmupZone, createFighter, findFighter, normalizeZero, resetFighterForRound } from './entity';
import { initRngState } from './rng';
import type {
  ActiveCast,
  ArenaObstacle,
  Command,
  FighterInit,
  FighterState,
  KepBank,
  MatchPhase,
  PendingHit,
  SimConfig,
  SimEvent,
  TeamId,
  World,
} from './types';

export interface CreateWorldOptions {
  readonly seed: number;
  readonly config?: Partial<SimConfig>;
  readonly fighters: readonly [FighterInit, FighterInit, ...FighterInit[]];
}

function initialPhase(config: SimConfig): MatchPhase {
  if (config.warmupTicks > 0) return 'warmup';
  return config.countdownTicks > 0 ? 'countdown' : 'fighting';
}

function initialPhaseTicks(config: SimConfig): number {
  return config.warmupTicks > 0 ? config.warmupTicks : config.countdownTicks;
}

/** Create a deterministic simulation world ready for tick-by-tick stepping. */
export function createWorld(opts: CreateWorldOptions): World {
  if (opts.fighters.length > MAX_FIGHTERS) {
    throw new Error(`Too many fighters (${opts.fighters.length}); maximum is ${MAX_FIGHTERS}`);
  }
  const config = resolveConfig(opts.config);
  const teamIds: TeamId[] = opts.fighters.map((init, idx) => init.teamId ?? (idx === 0 ? 0 : 1));
  const f0 = createFighter(opts.fighters[0], 0, config, teamIds);
  const f1 = createFighter(opts.fighters[1], 1, config, teamIds);
  const extra = opts.fighters
    .slice(2)
    .map((init, idx) => createFighter(init, idx + 2, config, teamIds));
  const fighters: [FighterState, FighterState, ...FighterState[]] = [f0, f1, ...extra];

  return {
    tick: 0,
    round: 1,
    phase: initialPhase(config),
    phaseTicksLeft: initialPhaseTicks(config),
    roundStartEmitted: false,
    lastRoundDraw: false,
    scores: [0, 0],
    winner: null,
    rngState: initRngState(opts.seed),
    nextHitId: 1,
    config,
    fighters,
    pendingHits: [],
  };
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

/** Advance simulation by exactly 1 tick, mutating world and returning emitted events. */
export function step(world: World, cmds: readonly Command[]): SimEvent[] {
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
    return events;
  }

  if (world.phase === 'warmup') {
    stepWarmup(world, cmds, events);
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

  for (const fighter of world.fighters) {
    tickFighterTimers(fighter, world.tick, events);
  }
  for (const fighter of world.fighters) {
    autoDrinkPotion(world, fighter, events);
  }
  tickKepBanks(world, events);

  for (const fighter of world.fighters) {
    advanceCast(world, fighter, events);
  }

  for (const cmd of cmds) {
    const actor = findFighter(world, cmd.actor);
    if (!actor) {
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
        handleTargetCommand(world, actor, cmd.targetId, cmd.autoAttack ?? true);
        break;
      case 'skill':
        handleSkillCommand(world, actor, cmd.skillId, events);
        break;
    }
  }

  for (const fighter of world.fighters) {
    updateFighterAction(world, fighter, events);
  }

  resolvePendingHits(world, events);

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
  readonly rngState: number;
  readonly nextHitId: number;
  readonly config: SimConfig;
  readonly fighters: readonly [FighterState, FighterState, ...FighterState[]];
  readonly pendingHits: readonly PendingHit[];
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
    evadeChance: f.evadeChance,
    state: f.state,
    targetId: f.targetId,
    autoAttack: f.autoAttack,
    moveTarget: clonePoint(f.moveTarget),
    rememberedMove: clonePoint(f.rememberedMove),
    chaseSkillId: f.chaseSkillId,
    cast: cloneCast(f.cast),
    kepBank: cloneKepBank(f.kepBank),
    queuedSkillId: f.queuedSkillId,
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
    rageHits: f.rageHits,
    rageTicks: f.rageTicks,
  };
}

function cloneObstacle(obs: ArenaObstacle): ArenaObstacle {
  return {
    x: normalizeZero(obs.x),
    z: normalizeZero(obs.z),
    r: normalizeZero(obs.r),
  };
}

function cloneConfig(cfg: SimConfig): SimConfig {
  return {
    tickRate: cfg.tickRate,
    maxMp: cfg.maxMp,
    moveSpeed: cfg.moveSpeed,
    arenaHalfSize: cfg.arenaHalfSize,
    obstacles: cfg.obstacles.map(cloneObstacle),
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
    roundEndWaitTicks: cfg.roundEndWaitTicks,
    rounds: cfg.rounds,
    unlimitedMp: cfg.unlimitedMp,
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
    ...(h.dodgeChance !== undefined ? { dodgeChance: h.dodgeChance } : {}),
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
    rngState: world.rngState >>> 0,
    nextHitId: world.nextHitId,
    config: cloneConfig(world.config),
    fighters: [f0, f1, ...extra],
    pendingHits: world.pendingHits.map(clonePendingHit),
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
    rngState: snap.rngState >>> 0,
    nextHitId: snap.nextHitId,
    config: cloneConfig(snap.config),
    fighters: [f0, f1, ...extra],
    pendingHits: snap.pendingHits.map(clonePendingHit),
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
  h = fnvMixU32(h, world.rngState >>> 0);
  h = fnvMixU32(h, world.nextHitId);

  const cfg = world.config;
  h = fnvMixF64(h, cfg.tickRate);
  h = fnvMixF64(h, cfg.maxMp);
  h = fnvMixF64(h, cfg.moveSpeed);
  h = fnvMixF64(h, cfg.arenaHalfSize);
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
  h = fnvMixF64(h, cfg.roundEndWaitTicks);
  h = fnvMixF64(h, cfg.rounds);
  h = fnvMixBool(h, cfg.unlimitedMp);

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
    h = fnvMixNullableF64(h, f.evadeChance);
    h = fnvMixStr(h, f.state);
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
    h = fnvMixNullableF64(h, hit.dodgeChance ?? null);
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
  }

  return h >>> 0;
}
