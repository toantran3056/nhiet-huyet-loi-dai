// 101: silly behaviour found by tools/bot-scan.mjs: two archers circling each other, bots turning round on one spot,
// skills the sim refuses, and heroes waiting at the rim of Cot Tran while being hit.
import { describe, expect, it } from 'vitest';
import { recomputeTamLoVision, step, type Command } from '../../sim';
import { createAiController } from '../ai';
import { createCotTranReaction, pickTamLoNonHeroAttackSkill } from '../aiTamLo';
import { createMoveSettler, type SettleContext } from '../tamLoSettle';
import { addMinion33, killStructure33, makeWorld33, place33, TPS } from './tamLoAi33.harness';

describe('101: two archers', () => {
  // The worst of 120 random duels with the bots of version 100: 32 to 39 about-turns each, 0 to 8 hits.
  const cases = [
    { seed: 46, dist: 7.917, ang: 6.1314, h1: 0.55, h2: 0.8338, minions: 4, cx: 1.223, cz: -3.019, ult: 0 },
    { seed: 44, dist: 6.3194, ang: 5.692, h1: 0.5932, h2: 0.593, minions: 0, cx: -4.0028, cz: -4.6986, ult: 9999 },
    { seed: 34, dist: 4.8655, ang: 2.8706, h1: 0.7354, h2: 0.4396, minions: 4, cx: 3.9058, cz: 3.8522, ult: 9999 },
    { seed: 46, dist: 5.6235, ang: 4.3121, h1: 0.6321, h2: 0.6068, minions: 0, cx: -2.6855, cz: 3.9884, ult: 9999 },
  ];
  for (const o of cases) {
    it(`do not shake on the spot (seed ${o.seed}, ${o.dist}m apart)`, () => {
      const w = makeWorld33(o.seed, ['cungThu'], ['cungThu'], 800, false);
      const a = w.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
      const b = w.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
      for (const f of [a, b]) {
        f.level = 14;
        f.cooldowns = { xuyenVanTien: o.ult };
      }
      a.hp = a.maxHp * o.h1;
      b.hp = b.maxHp * o.h2;
      const kx = (Math.cos(o.ang) * o.dist) / 2;
      const kz = (Math.sin(o.ang) * o.dist) / 2;
      place33(a, o.cx + kx, o.cz + kz);
      place33(b, o.cx - kx, o.cz - kz);
      for (let i = 0; i < o.minions; i += 1) addMinion33(w, 'melee', 'mid', 0, b.x + 1 + i * 0.5, b.z + 1);
      recomputeTamLoVision(w);
      const ais = [a, b].map((f) => createAiController('hard', 11 + f.id, f.id));
      const turns = [0, 0];
      const head = [
        [0, 0],
        [0, 0],
      ];
      for (let t = 0; t < 10 * TPS && a.hp > 0 && b.hp > 0; t += 1) {
        const from = [a, b].map((f) => [f.x, f.z]);
        const ev = step(w, ais.flatMap((c) => c.nextCommands(w)));
        for (const c of ais) c.observeEvents?.(ev);
        [a, b].forEach((f, i) => {
          const dx = f.x - from[i]![0]!;
          const dz = f.z - from[i]![1]!;
          const l = Math.hypot(dx, dz);
          if (l < 0.01) return;
          if ((dx * head[i]![0]! + dz * head[i]![1]!) / l < -0.35) turns[i]! += 1;
          head[i] = [dx / l, dz / l];
        });
      }
      expect(Math.max(...turns)).toBeLessThanOrEqual(10);
    });
  }
});

describe('101: move settler', () => {
  const setup = () => {
    const w = makeWorld33(3, ['kiemKhach'], ['daoKhach'], 285, false);
    const me = w.fighters[0]!;
    place33(me, 0, 0);
    const ctx: SettleContext = { foe: null, skillId: null, reach: 2, home: { x: -60, z: -60 }, shouldLeave: false };
    const go = (x: number): Command[] => [{ actor: me.id, type: 'move', x, z: 0 }];
    return { w, me, ctx, go };
  };

  it('lets ordinary walking through and stops a bot that turns round again and again', () => {
    const { w, me, ctx, go } = setup();
    const s = createMoveSettler();
    for (let i = 0; i < 100; i += 1) {
      w.tick += 1;
      expect(s.apply(w, me, go(10), () => ctx)).toEqual(go(10));
    }
    const dirs: number[] = [];
    for (let i = 0; i < 90; i += 1) {
      w.tick += 1;
      const out = s.apply(w, me, go(Math.floor(i / 6) % 2 === 0 ? -10 : 10), () => ctx);
      if (s.holding) for (const c of out) if (c.type === 'move') dirs.push(Math.sign(c.x));
    }
    expect(s.holding).toBe(true);
    expect(new Set(dirs).size).toBe(1);
  });

  it('an undecided bot next to an enemy it can beat attacks it', () => {
    const { w, me, ctx, go } = setup();
    const foe = w.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
    place33(foe, 1.5, 0);
    const s = createMoveSettler();
    let skills = 0;
    for (let i = 0; i < 60; i += 1) {
      w.tick += 1;
      const out = s.apply(w, me, go(i % 12 < 6 ? -10 : 10), () => ({ ...ctx, foe, skillId: 'kiemPhap' }));
      if (out.some((c) => c.type === 'skill' && c.skillId === 'kiemPhap')) skills += 1;
    }
    expect(skills).toBeGreaterThan(0);
  });
});

describe('101: orders the sim would refuse', () => {
  it('Thich Khach does not ask for Bao Doc on a wave without a Doc Tan stack', () => {
    const w = makeWorld33(3, ['ninja'], ['daoKhach'], 285, false);
    const me = w.fighters.find((f) => f.characterId === 'ninja' && f.teamId === 0 && f.hp > 0)!;
    me.level = 8;
    me.mp = me.maxMp;
    me.cooldowns = {};
    place33(me, 0, 0);
    for (let i = 0; i < 4; i += 1) addMinion33(w, 'melee', 'mid', 1, 1 + i * 0.3, 0.5);
    recomputeTamLoVision(w);
    const target = w.minions[0]!;
    const opts = { lastStand: false, heroNear: false, aoeMin: 2 };
    me.docTan = 0;
    expect(pickTamLoNonHeroAttackSkill(me, w, target, opts)).not.toBe('baoDoc');
    me.docTan = 1;
    expect(pickTamLoNonHeroAttackSkill(me, w, target, opts)).toBe('baoDoc');
  });
});

describe('101: rim of an enemy Cot Tran', () => {
  const run = (hpFrac: number) => {
    const w = makeWorld33(3, ['kiemKhach'], ['bachPhong'], 285, false);
    const me = w.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    const foe = w.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
    place33(foe, 0, 0);
    place33(me, 5.9, 0);
    w.cotTranZones.push({ id: 1, ownerId: foe.id, teamId: 1, x: 0, z: 0, ticksLeft: 9999 } as unknown as (typeof w.cotTranZones)[number]);
    recomputeTamLoVision(w);
    const r = createCotTranReaction();
    me.hp = me.maxHp * hpFrac;
    const core: Command[] = [{ actor: me.id, type: 'move', x: 1, z: 0 }];
    const outs: (Command[] | null)[] = [];
    for (let i = 0; i < 2 * TPS; i += 1) {
      w.tick += 1;
      me.hp -= me.maxHp * 0.001;
      outs.push(r.plan(w, me, core));
    }
    return { first: outs[0]!, last: outs[outs.length - 1] };
  };

  it('a healthy hero being hit there walks in after about a second, a hurt one backs off', () => {
    const healthy = run(0.95);
    expect(healthy.first).toEqual([expect.objectContaining({ type: 'move', x: 5.9 })]);
    expect(healthy.last).toBeNull();
    const hurt = run(0.4);
    const move = hurt.last?.find((c) => c.type === 'move');
    expect(move?.type === 'move' ? move.x : 0).toBeGreaterThan(8);
  });
});

describe('101: tower rubble', () => {
  it('a hero walks past the rubble of a dead tower instead of freezing beside it', () => {
    const w = makeWorld33(3, ['cungThu'], ['daoKhach'], 285, false);
    killStructure33(w, 209);
    const me = w.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    place33(me, 29.819, 21.968);
    for (let t = 0; t < 2 * TPS; t += 1) step(w, t === 0 ? [{ actor: me.id, type: 'move', x: 39.1, z: 20 }] : []);
    expect(Math.hypot(me.x - 29.819, me.z - 21.968)).toBeGreaterThan(5);
  });
});
