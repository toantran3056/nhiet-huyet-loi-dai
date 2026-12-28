import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setAutoPotionEnabled } from '../combat';
import { getCharacter, listAvailableCharacters } from '../characters';
import { rollProcs, setForcedProcs } from '../procs';
import { PHONG_LOI_SKILL } from '../skills';
import { createWorld, step } from '../world';
import type { Command, SimEvent, World } from '../types';

function mk(seed: number, extra: { id: number; x: number; z: number; teamId?: 0 | 1 }[] = []): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0 },
    fighters: [
      { id: 0, teamId: 0, x: 0, z: 0 },
      { id: 1, teamId: 1, x: 2, z: 0 },
      ...extra.map((e) => ({ id: e.id, teamId: e.teamId ?? (1 as const), x: e.x, z: e.z })),
    ],
  });
}

function run(w: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) out.push(...step(w, cmdsAt(t)));
  return out;
}
const cast = (t: number): Command[] => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []);

const hitsOn = (ev: SimEvent[], id: number) => ev.filter((e) => e.type === 'hit' && e.targetId === id);
const dmgOn = (ev: SimEvent[], id: number) =>
  hitsOn(ev, id).reduce((a, e) => a + (e.type === 'hit' ? e.dmg : 0), 0);

describe('characters', () => {
  it('registry: Thương Khách available, 1000 hp, carried by fighters', () => {
    expect(listAvailableCharacters().map((c) => c.id)).toContain('thietThuong');
    expect(getCharacter('thietThuong').available).toBe(true);
    const w = mk(1);
    expect(w.fighters[0].characterId).toBe('thietThuong');
    expect(w.fighters[0].maxHp).toBe(1000);
  });
});

describe('Thương Khách procs', () => {
  beforeAll(() => {
    setForcedProcs(null);
    setAutoPotionEnabled(true);
  });
  afterAll(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });

  it('roll distribution ~35/23/42 exclusive and ~25% bạo kích; exclusivity holds', () => {
    let ngu = 0;
    let nhat = 0;
    let none = 0;
    let bao = 0;
    const N = 20000;
    for (let seed = 1; seed <= N; seed += 1) {
      const w = mk(seed * 7919);
      const procs = rollProcs(w, w.fighters[0], 'phongLoi');
      const ex = procs.filter((p) => p === 'nguTinh' || p === 'nhatDiem');
      expect(ex.length).toBeLessThanOrEqual(1);
      if (procs.includes('nguTinh')) ngu += 1;
      else if (procs.includes('nhatDiem')) nhat += 1;
      else none += 1;
      if (procs.includes('baoKich')) bao += 1;
    }
    expect(ngu / N).toBeGreaterThan(0.34);
    expect(ngu / N).toBeLessThan(0.36);
    expect(nhat / N).toBeGreaterThan(0.22);
    expect(nhat / N).toBeLessThan(0.24);
    expect(none / N).toBeGreaterThan(0.41);
    expect(none / N).toBeLessThan(0.43);
    expect(bao / N).toBeGreaterThan(0.24);
    expect(bao / N).toBeLessThan(0.26);
  });

  it('is deterministic for the same seed', () => {
    const a = run(mk(42), 100, cast);
    const b = run(mk(42), 100, cast);
    expect(a).toEqual(b);
  });

  it('kẹp-cancelled cast: no proc events, no hits, no damage', () => {
    for (const ids of [['nguTinh', 'baoKich'], ['nhatDiem', 'baoKich']]) {
      setForcedProcs(ids);
      const w = mk(5);
      const ev = run(w, 120, (t) => (t === 0 ? cast(0) : t === 25 ? [{ actor: 0, type: 'move', x: 0.1, z: 0 }] : []));
      expect(ev.some((e) => e.type === 'proc')).toBe(false);
      expect(ev.some((e) => e.type === 'hit')).toBe(false);
      expect(w.fighters[0].kepBank?.count).toBe(1);
    }
    setForcedProcs(null);
  });

  it('Nhất Điểm: +560 flat split over 6 hits; Bạo Kích +224; proc events on caster', () => {
    setForcedProcs(['nhatDiem']);
    let w = mk(1);
    let ev = run(w, 80, cast);
    expect(dmgOn(ev, 1)).toBe(280 + 560);
    expect(ev.filter((e) => e.type === 'proc').map((e) => (e.type === 'proc' ? [e.actor, e.procId] : []))).toEqual([[0, 'nhatDiem']]);
    setForcedProcs(['baoKich']);
    w = mk(1);
    ev = run(w, 80, cast);
    expect(dmgOn(ev, 1)).toBe(280 + 224);
    setForcedProcs(['nhatDiem', 'baoKich']);
    w = mk(1);
    ev = run(w, 80, cast);
    expect(dmgOn(ev, 1)).toBe(280 + 560 + 224);
    setForcedProcs(null);
  });

  it('flat bonuses are NOT multiplied by the kẹp bank (release cast)', () => {
    setForcedProcs([]);
    const w = mk(1);
    w.fighters[1].maxHp = 100000;
    w.fighters[1].hp = 100000;
    // two kẹps (cast+move inside window) then a full cast with Nhất Điểm + Bạo Kích
    const ev: SimEvent[] = [];
    for (let t = 0; t < 400; t += 1) {
      if (t === 280) setForcedProcs(['nhatDiem', 'baoKich']);
      const cmds: Command[] =
        t === 0 || t === 100
          ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]
          : t === 25 || t === 125
            ? [{ actor: 0, type: 'move', x: 0.1, z: 0 }]
            : t === 280
              ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]
              : [];
      ev.push(...step(w, cmds));
    }
    const release = ev.find((e) => e.type === 'kepRelease');
    expect(release && release.type === 'kepRelease' ? release.multiplier : 0).toBe(3);
    expect(dmgOn(ev, 1)).toBe(280 * 3 + 560 + 224);
    setForcedProcs(null);
  });

  it('Ngũ Tinh: up to 4 nearest other enemies within 6m, excludes main/allies/out of range; +224 with Bạo Kích', () => {
    setForcedProcs(['nguTinh', 'baoKich']);
    const w = mk(1, [
      { id: 2, x: 2, z: 1 }, // 1.0 from target, d from caster ~2.24
      { id: 3, x: 2, z: -2 }, // 2.83
      { id: 4, x: -2.5, z: 0 }, // 2.5
      { id: 5, x: 0, z: 3 }, // 3.0
      { id: 6, x: 0, z: -3.4 }, // 3.4 (5th within radius; dropped by cap)
      { id: 7, x: 10, z: 10 }, // out of range
      { id: 8, x: 1, z: 1, teamId: 0 }, // ally
    ]);
    for (const f of w.fighters) {
      f.maxHp = 50000;
      f.hp = 50000;
    }
    const ev = run(w, 80, cast);
    const extraTargets = ev.filter((e) => e.type === 'hit' && e.proc === 'nguTinh').map((e) => (e.type === 'hit' ? e.targetId : -1));
    expect([...new Set(extraTargets)]).toEqual([2, 4, 3, 5]);
    expect(extraTargets.length).toBe(4 * PHONG_LOI_SKILL.hits.length); // mirrored on every hit
    for (const id of extraTargets) expect(dmgOn(ev, id)).toBe(dmgOn(ev, 1)); // identical to the main target, hit for hit
    expect(dmgOn(ev, 1)).toBe(280 + 224); // main: normal Phong Lôi + bạo kích split
    expect(dmgOn(ev, 6) + dmgOn(ev, 7) + dmgOn(ev, 8)).toBe(0);
    expect(w.fighters[0].stats.damage).toBe(280 + 224 + 4 * (280 + 224));
    setForcedProcs(null);
  });

  it('Ngũ Tinh kẹp release: main target takes x3 kẹp damage while side targets only take a single hit (x1, no kẹp multiplier)', () => {
    setForcedProcs([]);
    const w = mk(1, [{ id: 2, x: 2, z: 1 }, { id: 3, x: 2, z: -2 }]);
    for (const f of w.fighters) {
      f.maxHp = 100000;
      f.hp = 100000;
    }
    const ev: SimEvent[] = [];
    for (let t = 0; t < 400; t += 1) {
      if (t === 280) setForcedProcs(['nguTinh', 'baoKich']);
      const cmds: Command[] =
        t === 0 || t === 100 || t === 280
          ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]
          : t === 25 || t === 125
            ? [{ actor: 0, type: 'move', x: 0.1, z: 0 }]
            : [];
      ev.push(...step(w, cmds));
    }
    const rel = ev.find((e) => e.type === 'kepRelease');
    expect(rel && rel.type === 'kepRelease' ? rel.multiplier : 0).toBe(3);
    const mainHits = hitsOn(ev, 1).filter((e) => e.type === 'hit' && e.proc === undefined && e.tick >= 280);
    expect(mainHits.length).toBe(PHONG_LOI_SKILL.hits.length);
    expect(dmgOn(ev, 1)).toBe(280 * 3 + 224);
    for (const id of [2, 3]) {
      const side = hitsOn(ev, id);
      expect(side.length).toBe(PHONG_LOI_SKILL.hits.length);
      expect(dmgOn(ev, id)).toBe(280 + 224);
      side.forEach((e) => {
        expect(e.type === 'hit' ? e.multiplier : 0).toBe(1);
      });
    }
    setForcedProcs(null);
  });

  it('cast start consumes RNG regardless of outcome (kẹp keeps stream deterministic)', () => {
    const w = mk(9);
    const before = w.rngState;
    run(w, 3, cast);
    expect(w.rngState).not.toBe(before);
  });
});

describe('auto potion / MP / crit removal', () => {
  beforeAll(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(true);
  });
  afterAll(() => {
    setAutoPotionEnabled(false);
  });

  it('auto-drinks at most 7 per second (15d); manual key still shares cooldown and can add', () => {
    const w = mk(1);
    w.fighters[1].hp = 1; // hurt target: heals +200 per auto drink
    w.fighters[1].maxHp = 100000;
    w.fighters[1].hp = 1;
    const ev = run(w, 60);
    const drinks = ev.filter((e) => e.type === 'potion' && e.actor === 1);
    expect(drinks.length).toBe(7);
    expect(drinks.every((e) => e.type === 'potion' && e.auto === true)).toBe(true);
    // 15d: auto-drink grid of 7 per 60 ticks (gaps 8/9 ticks)
    const ticks = drinks.map((e) => e.tick);
    expect(ticks[1]! - ticks[0]!).toBeGreaterThanOrEqual(8);

    // Manual & auto share the same 7/8-tick cooldown:
    // 1) Manual drink at full HP (tick 0) starts the shared cooldown and delays auto-drink until tick 7;
    //    subsequent manual spam while hurt cannot exceed the shared 8/s rate.
    const w2 = mk(1);
    w2.fighters[1].maxHp = 100000;
    w2.fighters[1].hp = 100000;
    const ev2 = run(w2, 1, () => [{ actor: 1, type: 'potion', kind: 'hp' }]);
    w2.fighters[1].hp = 1;
    ev2.push(...run(w2, 59, () => [{ actor: 1, type: 'potion', kind: 'hp' }]));
    const all = ev2.filter((e) => e.type === 'potion' && e.actor === 1);
    const manual = all.filter((e) => e.type === 'potion' && !e.auto);
    const autoAfterManual = all.filter((e) => e.type === 'potion' && e.auto === true);
    expect(manual.length).toBe(1);
    expect(manual[0]!.tick).toBe(0);
    expect(autoAfterManual.length).toBe(6);
    expect(autoAfterManual[0]!.tick).toBeGreaterThanOrEqual(7);
    expect(all.length).toBe(7);

    // 2) With auto-potion off, manual drinking every tick is capped at 8/s by the same 7/8-tick cooldown.
    const w3 = mk(1);
    w3.fighters[1].maxHp = 100000;
    w3.fighters[1].hp = 1;
    setAutoPotionEnabled(false);
    let ev3;
    try {
      ev3 = run(w3, 60, () => [{ actor: 1, type: 'potion', kind: 'hp' }]);
    } finally {
      setAutoPotionEnabled(true);
    }
    const manualOnly = ev3.filter((e) => e.type === 'potion' && e.actor === 1 && !e.auto);
    expect(manualOnly.length).toBe(8);
    expect(manualOnly[1]!.tick - manualOnly[0]!.tick).toBeGreaterThanOrEqual(7);
  });

  it('full-hp fighters never drink; potions unlimited; MP never decreases', () => {
    const w = mk(3);
    const ev = run(w, 200, (t) => (t % 60 === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
    expect(ev.some((e) => e.type === 'potion' && e.actor === 0)).toBe(false);
    expect(w.fighters[0].mp).toBe(w.fighters[0].maxMp);
    expect(w.fighters[0].hpPotions).toBe(Infinity);
    expect(w.fighters[0].mpPotions).toBe(Infinity);
  });

  it('crit is gone from sim config/events', () => {
    const w = mk(1);
    expect('critChance' in w.config).toBe(false);
    expect('critMultiplier' in w.config).toBe(false);
    const ev = run(w, 80, cast);
    const hit = ev.find((e) => e.type === 'hit');
    expect(hit && 'crit' in hit).toBe(false);
  });
});

describe('distinct character assignment', () => {
  it('5v5: player + 4 bots and 5 red slots all differ; bot pick avoids used', async () => {
    const { assignDistinctCharacters, pickUnusedCharacter } = await import('../characters');
    const blue = assignDistinctCharacters(['ninja'], ['thietThuong', 'thietThuong', 'thietThuong', 'thietThuong'], 4);
    expect(new Set([...blue, 'ninja']).size).toBe(5);
    const red = assignDistinctCharacters([], ['thietThuong', 'thietThuong', 'thietThuong', 'thietThuong', 'thietThuong'], 5);
    expect(new Set(red).size).toBe(5);
    expect(pickUnusedCharacter(['thietThuong', 'kiemKhach'])).not.toMatch(/^(thietThuong|kiemKhach)$/);
  });
});
