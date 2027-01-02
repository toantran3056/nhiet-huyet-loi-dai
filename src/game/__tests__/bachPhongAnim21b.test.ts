import { afterEach, describe, expect, it } from 'vitest';
import { buildTamLoRoster, createTamLoWorld, findFighter, step } from '../../sim';
import { setForcedProcs } from '../../sim/procs';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../../sim/tamLo/nav';
import type { Command, FighterState, SimEvent, World } from '../../sim/types';
import { createLocomotionState, pickLocomotionClip, RUN_LINGER_SEC } from '../../render/character/locomotion';

// 21b: Bách Phong "frozen pose sliding". The presenter's base-clip choice (dead > cast > run/idle via
// pickLocomotionClip) is replayed per sim tick here: after every skill / state the run clip must be on within 0.2s
// of the fighter moving, and hop-walking (move, 1-tick idle, move ...) must not restart the run clip each hop.

const TPS = TAM_LO_TICKS_PER_REAL_SEC; // 48
const DT = 1 / TPS;
const MAX_RUN_DELAY_TICKS = Math.floor(0.2 * TPS); // 9

type Clip = 'death' | 'cast' | 'run' | 'idle';

interface Tracker {
  clip: Clip;
  runStarts: number;
  moveSince: number;
  worstDelay: number;
  lastX: number;
  lastZ: number;
  readonly loco: ReturnType<typeof createLocomotionState>;
}

function makeTracker(f: FighterState): Tracker {
  return { clip: 'idle', runStarts: 0, moveSince: -1, worstDelay: 0, lastX: f.x, lastZ: f.z, loco: createLocomotionState() };
}

/** Same branch order as presenter.update for a fighter (no victory in these scenarios). */
function trackClip(tr: Tracker, f: FighterState, tick: number): void {
  const speed = Math.hypot(f.x - tr.lastX, f.z - tr.lastZ) / DT;
  tr.lastX = f.x;
  tr.lastZ = f.z;
  let next: Clip;
  if (f.state === 'dead') next = 'death';
  else if (f.cast !== null) {
    tr.loco.runLinger = 0;
    next = 'cast';
  } else {
    next = pickLocomotionClip(tr.loco, f.state === 'move' || f.state === 'chase', speed, tr.clip === 'run' ? 'run' : 'idle', DT);
  }
  if (next === 'run' && tr.clip !== 'run') tr.runStarts += 1;
  tr.clip = next;
  if (f.state === 'move') {
    if (tr.moveSince < 0) tr.moveSince = tick;
    if (next !== 'run') tr.worstDelay = Math.max(tr.worstDelay, tick - tr.moveSince + 1);
  } else {
    tr.moveSince = -1;
  }
}

function makeWorld(seed: number): { world: World; bp: FighterState; foe: FighterState } {
  const roster = buildTamLoRoster([], seed).map((slot) =>
    slot.id === 2 ? { ...slot, characterId: 'bachPhong' } : slot.id === 7 ? { ...slot, characterId: 'kiemKhach' } : slot,
  );
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.minions.length = 0;
  for (const f of world.fighters) {
    f.cooldowns = {};
    if (f.id !== 2 && f.id !== 7) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  const bp = findFighter(world, 2)!;
  const foe = findFighter(world, 7)!;
  // open ground near the map centre
  let sx = 0;
  let sz = 0;
  for (let r = 0; r < 20 && !isTamLoBodyClearAt(sx, sz); r += 1) {
    sx = r;
    sz = -r;
  }
  bp.x = sx;
  bp.z = sz;
  foe.x = sx + 3;
  foe.z = sz;
  for (const f of [bp, foe]) {
    f.state = 'idle';
    f.moveTarget = null;
    f.visibleMask = 3;
  }
  return { world, bp, foe };
}

function run(world: World, tr: Tracker, bp: FighterState, ticks: number, cmds: (t: number) => Command[] = () => []): SimEvent[] {
  const all: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) {
    const ev = step(world, cmds(t));
    all.push(...ev);
    trackClip(tr, bp, world.tick);
  }
  return all;
}

afterEach(() => setForcedProcs(null));

describe('21b Bách Phong run clip after skills / states', () => {
  it('run clip is on within 0.2s of moving after F1, a move ordered mid-cast, F2, Chân Vũ, Kinh Công and Bất tử', () => {
    const { world, bp, foe } = makeWorld(2150);
    const tr = makeTracker(bp);
    const away = (dx: number): Command => ({ actor: bp.id, type: 'move', x: bp.x + dx, z: bp.z + 0.5 });

    // plain run
    run(world, tr, bp, 30, (t) => (t === 0 ? [away(-6)] : []));
    // F1 (normal) full cast, then move
    run(world, tr, bp, 130, (t) => (t === 0 ? [{ actor: bp.id, type: 'target', targetId: foe.id, autoAttack: true }] : []));
    run(world, tr, bp, 40, (t) => (t === 0 ? [away(-6)] : []));
    // 103: a move ordered during startup is kept until the cast ends
    run(world, tr, bp, 8, (t) => (t === 0 ? [{ actor: bp.id, type: 'target', targetId: foe.id, autoAttack: true }] : []));
    run(world, tr, bp, 30, (t) => (t === 0 ? [away(5)] : []));
    run(world, tr, bp, 33, (t) => (t === 0 ? [{ actor: bp.id, type: 'target', targetId: foe.id, autoAttack: true }] : []));
    run(world, tr, bp, 30, (t) => (t === 0 ? [away(-5)] : []));
    // F2 with forced Chân Vũ proc, then move
    setForcedProcs(['bachPhongChanVu']);
    bp.hp = bp.maxHp;
    const evF2 = run(world, tr, bp, 130, (t) =>
      t === 0
        ? [
            { actor: bp.id, type: 'target', targetId: foe.id, autoAttack: false },
            { actor: bp.id, type: 'skill', skillId: 'bachPhongF2' },
          ]
        : [],
    );
    setForcedProcs(null);
    expect(evF2.some((e) => e.type === 'castStart' && e.actor === bp.id && e.skillId === 'bachPhongF2')).toBe(true);
    run(world, tr, bp, 40, (t) => (t === 0 ? [away(6)] : []));
    // Kinh Công then move
    run(world, tr, bp, 40, (t) => (t === 0 ? [{ actor: bp.id, type: 'skill', skillId: 'kinhCong' }, away(-8)] : []));
    expect(bp.kinhCongTicks).toBeGreaterThan(0);

    console.log(`21b-anim runStarts=${tr.runStarts} worstDelay=${tr.worstDelay}t`);
    expect(tr.worstDelay).toBeLessThanOrEqual(MAX_RUN_DELAY_TICKS);
  });

  it('Bất tử (survived lethal hit) then move: run clip within 0.2s', () => {
    let found = false;
    for (let seed = 2160; seed < 2220 && !found; seed += 1) {
      const { world, bp, foe } = makeWorld(seed);
      const tr = makeTracker(bp);
      bp.hp = 1;
      foe.targetId = bp.id;
      foe.autoAttack = true;
      const ev = run(world, tr, bp, 120);
      if (bp.state === 'dead' || !ev.some((e) => e.type === 'proc' && e.actor === bp.id && e.procId === 'batTu')) continue;
      found = true;
      foe.targetId = null;
      foe.autoAttack = false;
      run(world, tr, bp, 40, (t) => (t === 0 ? [{ actor: bp.id, type: 'move', x: bp.x - 6, z: bp.z }] : []));
      expect(tr.worstDelay).toBeLessThanOrEqual(MAX_RUN_DELAY_TICKS);
    }
    expect(found).toBe(true);
  });

  it('hop-walking (short moves with 1-2 tick idle gaps) keeps one continuous run clip', () => {
    const { world, bp } = makeWorld(2170);
    const tr = makeTracker(bp);
    let dir = 1;
    run(world, tr, bp, 4 * TPS, (t) => {
      // a fresh 0.7m hop every 7 ticks: arrives in ~5 ticks, then idles 1-2 ticks (the pattern seen on bots)
      if (t % 7 !== 0) return [];
      if (t % 70 === 0) dir = -dir;
      return [{ actor: bp.id, type: 'move', x: bp.x + 0.7 * dir, z: bp.z }];
    });
    console.log(`21b-hop runStarts=${tr.runStarts} linger=${RUN_LINGER_SEC}s`);
    expect(tr.runStarts).toBeLessThanOrEqual(1);
    expect(tr.worstDelay).toBeLessThanOrEqual(MAX_RUN_DELAY_TICKS);
  });
});
