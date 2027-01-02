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

describe('102: bots facing a Bach Phong whose U Minh Cot Tran is already on', () => {
  // He hits their barracks alone. Without the zone they killed him in 8s; with it, nobody dared to touch him for 12s.
  const firstHit = (foesCh: string[], zone: boolean, hpFrac: number): number => {
    const w = makeWorld33(3, ['bachPhong'], foesCh, 940, true);
    for (const id of [209, 210]) killStructure33(w, id);
    const me = w.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    const foes = w.fighters.filter((f) => f.teamId === 1 && f.hp > 0);
    for (const f of [me, ...foes]) {
      f.level = 13;
      f.maxHp = f.hp = 2300;
    }
    me.hp = Math.round(me.maxHp * hpFrac);
    place33(me, 49.3, 50.7);
    const at = [[35.5, 54.4], [54.9, 37.6], [39, 38]] as const;
    foes.forEach((f, i) => place33(f, at[i]![0], at[i]![1]));
    const brains = foes.map((f) => createAiController('hard', 21 + f.id, f.id));
    recomputeTamLoVision(w);
    for (let t = 0; t < 8 * TPS; t += 1) {
      const cmds: Command[] = brains.flatMap((b, i) => (foes[i]!.hp > 0 ? b.nextCommands(w) : []));
      if (zone && t === 0) cmds.push({ actor: me.id, type: 'skill', skillId: 'cotTran' });
      if (t === 2) cmds.push({ actor: me.id, type: 'target', targetId: 218, autoAttack: true });
      const ev = step(w, cmds);
      if (ev.some((e) => e.type === 'hit' && e.targetId === me.id && foes.some((f) => f.id === e.actor))) return t / TPS;
    }
    return Infinity;
  };
  for (const foes of [['ninja', 'kiemKhach', 'daiPhu'], ['cungThu', 'kiemKhach'], ['daoKhach', 'daiPhu']]) {
    it(`${foes.join(' + ')} attack him within 4s`, () => {
      expect(firstHit(foes, true, 1)).toBeLessThan(4);
    });
  }
  it('a lone healthy defender goes for a worn-down raider, zone or not', () => {
    expect(firstHit(['quyenSu'], true, 0.63)).toBeLessThan(4);
    expect(firstHit(['quyenSu'], false, 0.63)).toBeLessThan(4);
  });
});

describe('103: Bach Phong F1 and F2', () => {
  for (const skillId of ['bachPhongF1', 'bachPhongF2']) {
    it(`${skillId}: a move order during the windup neither cancels nor banks a kep, and the blow lands`, () => {
      for (const at of [5, 30]) {
        const w = makeWorld33(3, ['bachPhong'], ['thietThuong'], 285, true);
        const me = w.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
        const foe = w.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
        place33(me, 0, 0);
        place33(foe, 3, 0);
        recomputeTamLoVision(w);
        const kinds: string[] = [];
        for (let t = 0; t < 60; t += 1) {
          const cmds: Command[] = [];
          if (t === 0) cmds.push({ actor: me.id, type: 'target', targetId: foe.id }, { actor: me.id, type: 'skill', skillId });
          if (t === at) cmds.push({ actor: me.id, type: 'move', x: -8, z: 0 });
          for (const e of step(w, cmds)) if ('actor' in e && e.actor === me.id) kinds.push(e.type);
        }
        expect(kinds).toContain('hit');
        expect(kinds).not.toContain('cancel');
        expect(me.kepBank).toBeNull();
      }
    });
  }
});

describe('104: the nexus decides the match', () => {
  // Rebuilt from a copied situation: a human hits the red nexus with four allies, five healthy red heroes around.
  // Before, nobody hit him for 13s or more, and his allies left after 5 blows on the nexus.
  it('red heroes attack the raider at once, and blue heroes stay on the nexus until it falls', () => {
    const w = makeWorld33(3, ['bachPhong', 'daiPhu', 'cungThu', 'thietThuong', 'quyenSu'], ['quyenSu', 'daiPhu', 'cungThu', 'thietThuong', 'kiemKhach'], 1340, true);
    for (const id of [209, 210, 212, 218, 219]) killStructure33(w, id);
    const blue = w.fighters.filter((f) => f.teamId === 0);
    const red = w.fighters.filter((f) => f.teamId === 1);
    const at = [
      [60.4, 65.9], [61.9, 59.4], [59.9, 59.6], [62.1, 62], [54.1, 51.6],
      [73.9, 73.8], [69.5, 47.6], [69.2, 47.2], [68.9, 22.8], [68.6, 27.9],
    ] as const;
    [...blue, ...red].forEach((f, i) => {
      f.level = 14;
      f.maxHp = f.hp = 2700;
      place33(f, at[i]![0], at[i]![1]);
    });
    const nexus = w.structures.find((s) => s.id === 213)!;
    nexus.hp = Math.round(nexus.maxHp * 0.3);
    const bots = [...blue.slice(1), ...red].map((f) => ({ f, c: createAiController('hard', 21 + f.id, f.id) }));
    recomputeTamLoVision(w);
    let firstHit = Infinity;
    let allyBlows = 0;
    for (let t = 0; t < 16 * TPS && nexus.hp > 0; t += 1) {
      const cmds: Command[] = bots.flatMap((b) => (b.f.hp > 0 ? b.c.nextCommands(w) : []));
      if (t % TPS === 3) cmds.push({ actor: blue[0]!.id, type: 'target', targetId: 213, autoAttack: true });
      for (const e of step(w, cmds)) {
        if (e.type !== 'hit') continue;
        if (e.targetId === blue[0]!.id && red.some((f) => f.id === e.actor)) firstHit = Math.min(firstHit, t / TPS);
        if (e.targetId === 213 && blue.slice(1).some((f) => f.id === e.actor)) allyBlows += 1;
      }
    }
    expect(firstHit).toBeLessThan(5);
    expect(allyBlows).toBeGreaterThanOrEqual(12);
    expect(nexus.hp).toBe(0);
  });

  it('a hero on a barracks that is about to fall keeps hitting it when one enemy shows up', () => {
    const w = makeWorld33(3, ['bachPhong', 'thietThuong'], ['quyenSu'], 940, true);
    for (const id of [209, 210]) killStructure33(w, id);
    const [human, bot] = w.fighters.filter((f) => f.teamId === 0 && f.hp > 0);
    const foe = w.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
    for (const f of [human!, bot!, foe]) {
      f.level = 13;
      f.maxHp = f.hp = 2500;
    }
    place33(human!, 49.3, 50.7);
    place33(bot!, 49.5, 47.1);
    place33(foe, 37.6, 53.1);
    const st = w.structures.find((s) => s.id === 218)!;
    st.hp = Math.round(st.maxHp * 0.15);
    const c = createAiController('hard', 5, bot!.id);
    recomputeTamLoVision(w);
    for (let t = 0; t < 10 * TPS && st.hp > 0; t += 1) {
      const cmds = c.nextCommands(w);
      if (t === 2) cmds.push({ actor: human!.id, type: 'target', targetId: 218, autoAttack: true });
      step(w, cmds);
    }
    expect(st.hp).toBe(0);
  });
});
