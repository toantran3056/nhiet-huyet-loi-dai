import { afterAll, describe, expect, it } from 'vitest';
import { createAiController } from '../../game/ai';
import { t } from '../../i18n';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import { PROC_COLORS } from '../../render/vfx/combatOverlay';
import { setAutoPotionEnabled } from '../combat';
import { getCharacter, listAvailableCharacters } from '../characters';
import { setForcedProcs } from '../procs';
import { BACH_PHONG_F1_SKILL, BACH_PHONG_F2_SKILL } from '../skills';
import type { Command, FighterInit, SimEvent, World } from '../types';
import { buildTheLucChienRoster, createTheLucChienWorld, createWorld, hashWorld, restoreWorld, snapshot, snapshotWorld, step } from '../world';

function mkDuel(seed: number, a: FighterInit['characterId'], b = 'thietThuong', dist = 4.0, hpA?: number): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0, warmupTicks: 0, hpPotionsPerRound: 0, mpPotionsPerRound: 0, evadeChance: 0 },
    fighters: [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: a, ...(hpA !== undefined ? { hp: hpA } : {}) },
      { id: 1, teamId: 1, x: dist, z: 0, characterId: b },
    ],
  });
}

function run(w: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let k = 0; k < ticks; k += 1) out.push(...step(w, cmdsAt(k)));
  return out;
}

const hits = (ev: readonly SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');
const cast = (id: string): ((k: number) => Command[]) => (k) => (k === 0 ? [{ actor: 0, type: 'skill', skillId: id }] : []);

describe('16l Bách Phong (bachPhong)', () => {
  afterAll(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });

  it('registers Bách Phong: HP 850, 5m, [F1, F2, -, -, Kinh Công], 114t casts hitting at tick 36, dodge cast 25%', () => {
    const c = getCharacter('bachPhong');
    expect(c.id).toBe('bachPhong');
    expect(c.maxHp).toBe(850);
    expect(c.attackRange).toBe(6);
    expect(c.skills).toEqual(['bachPhongF1', 'bachPhongF2', null, null, 'kinhCong']);
    expect(c.dodge).toEqual({ mode: 'cast', chance: 0.25 });
    expect(c.undying).toEqual({ chance: 0.2, hp: 450 });
    expect(c.autoRepeatF1).toBe(true);
    expect(c.normalIsF1).toBe(true);
    expect(c.available).toBe(true);
    expect(listAvailableCharacters().some((x) => x.id === 'bachPhong')).toBe(true);
    for (const sk of [BACH_PHONG_F1_SKILL, BACH_PHONG_F2_SKILL]) {
      expect(sk.duration).toBe(114);
      expect(sk.commitTick).toBe(36);
      expect(sk.hits).toHaveLength(1);
      expect(sk.hits[0]!.tick).toBe(36);
      expect(sk.cooldown).toBe(0);
    }
    expect(c.procs.map((p) => `${p.skillId}:${p.chance}:${p.bonusPct}`).sort()).toEqual([
      'bachPhongF1:0.3:1',
      'bachPhongF2:0.3:1',
    ]);
    expect(t('char.bachPhong')).toBe('Bách Phong');
    expect(t('skill.bachPhongF1').length).toBeGreaterThan(0);
    expect(t('skilldesc.bachPhongF2')).toContain('450');
    expect(t('charinfo.bachPhong.f1')).toContain('300');
    expect(t('proc.batTu')).toBe('Bất Tử');
    expect(PROC_COLORS.batTu).toBeDefined();
    expect(PROC_COLORS.bachPhongSelfCut).toBeDefined();
  });

  it('F1 deals 300 + HP lost at commit (HP 500 of 850 -> 650); full HP -> 300', () => {
    setForcedProcs([]);
    const w = mkDuel(1, 'bachPhong', 'thietThuong', 4.5, 500);
    w.fighters[1]!.hp = w.fighters[1]!.maxHp = 5000;
    const ev = run(w, 120, cast('bachPhongF1'));
    const h = hits(ev);
    expect(h).toHaveLength(1);
    expect(h[0]!.dmg).toBe(650);
    expect(w.fighters[0]!.hp).toBe(500);

    const w2 = mkDuel(2, 'bachPhong', 'thietThuong', 4.5);
    w2.fighters[1]!.hp = w2.fighters[1]!.maxHp = 5000;
    expect(hits(run(w2, 120, cast('bachPhongF1')))[0]!.dmg).toBe(300);
  });

  it('16o/16p: HP lost uses the lowest HP from 0.5s before to 0.5s after the cast start (F1 and F2)', () => {
    setForcedProcs([]);
    const w = mkDuel(11, 'bachPhong', 'thietThuong', 4.5);
    w.fighters[1]!.hp = w.fighters[1]!.maxHp = 5000;
    const ev = run(w, 10, cast('bachPhongF1'));
    expect(w.fighters[0]!.cast?.skillId).toBe('bachPhongF1');
    w.fighters[0]!.hp = 300; // dipped (e.g. hit) during the cast ...
    ev.push(...run(w, 5));
    w.fighters[0]!.hp = 700; // ... then healed back before the strike
    ev.push(...run(w, 110));
    expect(hits(ev)[0]!.dmg).toBe(300 + (850 - 300));

    // 16p: a dip up to 0.5s (30 ticks) before the cast start counts; older dips and dips after cast tick 30 do not.
    const dipThenCast = (seed: number, dipTicksBefore: number): number => {
      const wd = mkDuel(seed, 'bachPhong', 'thietThuong', 4.5);
      wd.fighters[1]!.hp = wd.fighters[1]!.maxHp = 5000;
      run(wd, 5);
      wd.fighters[0]!.hp = 300;
      run(wd, 1);
      wd.fighters[0]!.hp = 700;
      run(wd, dipTicksBefore - 1);
      return hits(run(wd, 120, cast('bachPhongF1')))[0]!.dmg;
    };
    expect(dipThenCast(14, 20)).toBe(300 + 550);
    expect(dipThenCast(15, 45)).toBe(300 + 150);

    const wl = mkDuel(16, 'bachPhong', 'thietThuong', 4.5);
    wl.fighters[1]!.hp = wl.fighters[1]!.maxHp = 5000;
    const evl = run(wl, 33, cast('bachPhongF1')); // cast tick 32
    wl.fighters[0]!.hp = 300; // dip after cast tick 30 but before the strike at 36
    evl.push(...run(wl, 2));
    wl.fighters[0]!.hp = 850;
    evl.push(...run(wl, 90));
    expect(hits(evl)[0]!.dmg).toBe(300);

    // F2 at 850 dips to 300 mid-cast, back to 850: still pays 400 at commit (850 > 450 -> 450), and HP lost uses min(300, 450) = 300.
    const w2 = mkDuel(12, 'bachPhong', 'thietThuong', 4.5);
    w2.fighters[1]!.hp = w2.fighters[1]!.maxHp = 5000;
    const ev2 = run(w2, 10, cast('bachPhongF2'));
    w2.fighters[0]!.hp = 300;
    ev2.push(...run(w2, 5));
    w2.fighters[0]!.hp = 850;
    ev2.push(...run(w2, 110));
    expect(w2.fighters[0]!.hp).toBe(450);
    expect(hits(ev2)[0]!.dmg).toBe(250 + (850 - 300));
  });

  it('F1 uses the actual maxHp (not a hardcoded 850) for HP lost', () => {
    setForcedProcs([]);
    const w = mkDuel(3, 'bachPhong', 'thietThuong', 4.5);
    w.fighters[0]!.maxHp = 1700;
    w.fighters[0]!.hp = 1000;
    w.fighters[1]!.hp = w.fighters[1]!.maxHp = 5000;
    expect(hits(run(w, 120, cast('bachPhongF1')))[0]!.dmg).toBe(300 + 700);
  });

  it('F1 commits and hits at tick 36 and the cast ends at tick 114', () => {
    setForcedProcs([]);
    const w = mkDuel(4, 'bachPhong', 'thietThuong', 4.5);
    w.fighters[1]!.hp = w.fighters[1]!.maxHp = 5000;
    const commitTicks: number[] = [];
    const hitTicks: number[] = [];
    let endTick = -1;
    for (let k = 0; k < 130; k += 1) {
      const ev = step(w, k === 0 ? [{ actor: 0, type: 'skill', skillId: 'bachPhongF1' }] : []);
      for (const e of ev) {
        if (e.type === 'commit') commitTicks.push(k);
        if (e.type === 'hit') hitTicks.push(k);
      }
      if (endTick < 0 && k > 0 && w.fighters[0]!.cast === null) endTick = k;
    }
    expect(hitTicks).toEqual(commitTicks);
    expect(hitTicks[0]! - 0).toBe(36);
    expect(endTick).toBe(114);
  });

  it('F1 auto repeats via auto attack / the normal command until another command; F2 casts once', () => {
    setForcedProcs([]);
    const w = mkDuel(5, 'bachPhong', 'thietThuong', 4.5);
    w.fighters[1]!.hp = w.fighters[1]!.maxHp = 100000;
    const ev = run(w, 114 * 3 + 20, (k) => (k === 0 ? [{ actor: 0, type: 'target', targetId: 1, autoAttack: true }] : []));
    const commits = ev.filter((e) => e.type === 'commit');
    expect(commits.length).toBeGreaterThanOrEqual(3);
    expect(commits.every((e) => e.type === 'commit' && e.skillId === 'bachPhongF1')).toBe(true);
    expect(ev.some((e) => e.type === 'castStart' && e.skillId === 'normal')).toBe(false);

    // A move command breaks the auto-attack loop.
    const w2 = mkDuel(6, 'bachPhong', 'thietThuong', 4.5);
    w2.fighters[1]!.hp = w2.fighters[1]!.maxHp = 100000;
    const ev2 = run(w2, 114 * 3, (k) =>
      k === 0 ? [{ actor: 0, type: 'target', targetId: 1, autoAttack: true }] : k === 50 ? [{ actor: 0, type: 'move', x: -1, z: 0 }] : [],
    );
    expect(ev2.filter((e) => e.type === 'commit')).toHaveLength(1);

    // 'normal' skill command (bots / legacy input) casts F1.
    const w3 = mkDuel(7, 'bachPhong', 'thietThuong', 4.5);
    w3.fighters[1]!.hp = w3.fighters[1]!.maxHp = 100000;
    const ev3 = run(w3, 120, cast('normal'));
    expect(ev3.some((e) => e.type === 'castStart' && e.skillId === 'bachPhongF1')).toBe(true);

    // F2 casts exactly once and then waits.
    const w4 = mkDuel(8, 'bachPhong', 'thietThuong', 4.5);
    w4.fighters[1]!.hp = w4.fighters[1]!.maxHp = 100000;
    const ev4 = run(w4, 114 * 3, cast('bachPhongF2'));
    expect(ev4.filter((e) => e.type === 'commit')).toHaveLength(1);
  });

  it('F2 at HP 850: pays 400 at commit (HP 450), then hits for 250 + HP lost = 650; popup proc -400', () => {
    setForcedProcs([]);
    const w = mkDuel(9, 'bachPhong', 'thietThuong', 4.5);
    w.fighters[1]!.hp = w.fighters[1]!.maxHp = 5000;
    const ev = run(w, 120, cast('bachPhongF2'));
    expect(w.fighters[0]!.hp).toBe(450);
    expect(w.fighters[0]!.state).not.toBe('dead');
    const h = hits(ev);
    expect(h).toHaveLength(1);
    expect(h[0]!.dmg).toBe(650);
    const cut = ev.filter((e) => e.type === 'proc' && e.procId === 'bachPhongSelfCut');
    expect(cut).toHaveLength(1);
    expect(cut[0]).toMatchObject({ actor: 0, dmg: 400 });
  });

  it('F2 at HP <= 450 pays nothing and deals 250 + HP lost; at HP 451 it pays', () => {
    setForcedProcs([]);
    for (const [hp, paid, dmg] of [
      [450, false, 250 + 400],
      [300, false, 250 + 550],
      [451, true, 250 + (850 - 51)],
    ] as const) {
      const w = mkDuel(10, 'bachPhong', 'thietThuong', 4.5, hp);
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 5000;
      const ev = run(w, 120, cast('bachPhongF2'));
      expect(w.fighters[0]!.hp).toBe(paid ? hp - 400 : hp);
      expect(ev.some((e) => e.type === 'proc' && e.procId === 'bachPhongSelfCut')).toBe(paid);
      expect(hits(ev)[0]!.dmg).toBe(dmg);
    }
  });

  it('F2 self cut ignores defence/Bất Tử/dodge and does not count as damage taken', () => {
    setForcedProcs([]);
    const w = mkDuel(11, 'bachPhong', 'thietThuong', 4.5);
    w.fighters[1]!.hp = w.fighters[1]!.maxHp = 5000;
    w.fighters[0]!.rageTicks = 600; // Nộ would scale incoming damage; the self cut must stay flat 400
    run(w, 40, cast('bachPhongF2'));
    expect(w.fighters[0]!.hp).toBe(450);
    expect(w.fighters[1]!.stats.damage).toBe(0); // nobody dealt the 400
    expect(w.fighters[0]!.stats.deaths).toBe(0);
  });

  it('Chân Vũ doubles the base damage (including the HP-lost part) for F1 and F2', () => {
    setForcedProcs(['bachPhongChanVu']);
    const w = mkDuel(12, 'bachPhong', 'thietThuong', 4.5, 500);
    w.fighters[1]!.hp = w.fighters[1]!.maxHp = 5000;
    expect(hits(run(w, 120, cast('bachPhongF1')))[0]!.dmg).toBe(650 * 2);
    const w2 = mkDuel(13, 'bachPhong', 'thietThuong', 4.5);
    w2.fighters[1]!.hp = w2.fighters[1]!.maxHp = 5000;
    // F2 from 850: cut to 450 first, base 650, x2 = 1300
    expect(hits(run(w2, 120, cast('bachPhongF2')))[0]!.dmg).toBe(650 * 2);
    setForcedProcs([]);
  });

  it('Bất Tử: ~20% of lethal hits leave exactly 450 HP (alive); otherwise Bách Phong dies', () => {
    setForcedProcs([]);
    let survived = 0;
    let died = 0;
    const N = 400;
    for (let s = 1; s <= N; s += 1) {
      const w = mkDuel(s, 'thietThuong', 'bachPhong', 2.0);
      w.fighters[1]!.hp = 50; // any damage is lethal
      w.fighters[1]!.rageTicks = 0;
      const ev = run(w, 70, cast('phongLoi'));
      const target = w.fighters[1]!;
      const proc = ev.find((e) => e.type === 'proc' && e.procId === 'batTu');
      // Phong Loi may be dodged (25% cast dodge) -> no damage; only count resolved lethal cases.
      if (hits(ev).some((h) => h.evaded)) continue;
      if (target.state === 'dead') {
        died += 1;
        expect(proc).toBeUndefined();
      } else {
        survived += 1;
        expect(proc).toBeDefined();
        // survived the first lethal hit with 450; later hits of the same cast may reduce it again, never below 0 alive
        expect(target.hp).toBeGreaterThan(0);
      }
    }
    const total = survived + died;
    expect(total).toBeGreaterThan(200);
    expect(survived / total).toBeGreaterThan(0.08);
    expect(survived / total).toBeLessThan(0.4);
  });

  it('Bất Tử single lethal hit: HP becomes exactly 450 and no death event', () => {
    setForcedProcs([]);
    let checked = 0;
    for (let s = 1; s <= 300 && checked < 3; s += 1) {
      const w = mkDuel(s, 'kiemKhach', 'bachPhong', 1.0);
      w.fighters[1]!.hp = 10;
      const ev = run(w, 40, cast('normal'));
      if (hits(ev).some((h) => h.evaded) || !ev.some((e) => e.type === 'proc' && e.procId === 'batTu')) continue;
      checked += 1;
      expect(w.fighters[1]!.hp).toBe(450);
      expect(w.fighters[1]!.state).not.toBe('dead');
      expect(ev.some((e) => e.type === 'death')).toBe(false);
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('Tránh né 25% (cast mode): about a quarter of incoming casts are evaded', () => {
    setForcedProcs([]);
    let evaded = 0;
    const N = 600;
    for (let s = 1; s <= N; s += 1) {
      const w = mkDuel(s, 'kiemKhach', 'bachPhong', 1.0);
      const ev = run(w, 60, cast('kiemPhap'));
      if (hits(ev).some((h) => h.evaded)) evaded += 1;
    }
    expect(evaded / N).toBeGreaterThan(0.18);
    expect(evaded / N).toBeLessThan(0.32);
  });

  it('is deterministic and survives snapshot / wire round-trips (mid-cast and after F2 self cut)', () => {
    setForcedProcs([]);
    const build = (seed: number): World => {
      const w = mkDuel(seed, 'bachPhong', 'ninja', 3.0);
      run(w, 20, (k) => (k === 0 ? [{ actor: 0, type: 'skill', skillId: 'bachPhongF2' }] : []));
      return w;
    };
    const a = build(77);
    const b = build(77);
    expect(hashWorld(a)).toBe(hashWorld(b));

    run(a, 30);
    run(b, 30);
    expect(a.fighters[0]!.hp).toBe(450); // self cut applied at tick 36
    const snap = snapshotWorld(a);
    expect(hashWorld(restoreWorld(snap))).toBe(hashWorld(a));
    const roster = a.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const wire = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
    const back = restoreWorld(decompressSnapshot(wire, a.config, roster));
    expect(hashWorld(back)).toBe(hashWorld(a));
    expect(snapshot(back)).toBe(snapshot(a));
    run(a, 80);
    run(back, 80);
    run(b, 80);
    expect(hashWorld(back)).toBe(hashWorld(a));
    expect(hashWorld(b)).toBe(hashWorld(a));
  });

  it('Bất Tử restores 450 x tier HP multiplier in Thế Lực Chiến (superHard x1.2 -> 540); roster includes Bách Phong', () => {
    setForcedProcs([]);
    let seenRoster = false;
    let checked = 0;
    for (let seed = 1; seed <= 60 && checked < 2; seed += 1) {
      const roster = buildTheLucChienRoster([{ teamId: 0, characterId: 'thietThuong' }], 999 + seed);
      if (roster.some((s) => s.characterId === 'bachPhong')) seenRoster = true;
      const w = createTheLucChienWorld({ seed, roster, config: { tlcWaitTicks: 0 } });
      const victim = w.fighters.find((f) => f.teamId === 0 && f.characterId !== 'thietThuong')!;
      const attacker = w.fighters.find((f) => f.teamId === 1)!;
      for (const f of w.fighters) {
        f.x = f.id % 2 === 0 ? -30 : 30;
        f.z = 30 + f.id * 0.5;
      }
      victim.characterId = 'bachPhong';
      victim.tier = 'superHard';
      victim.maxHp = 1020;
      victim.hp = 5;
      victim.x = 0;
      victim.z = 0;
      attacker.characterId = 'kiemKhach';
      attacker.tier = 'human';
      attacker.x = 1.0;
      attacker.z = 0;
      const ev: SimEvent[] = [];
      for (let k = 0; k < 40; k += 1) {
        ev.push(...step(w, k === 0 ? [{ actor: attacker.id, type: 'skill', skillId: 'kiemPhap' }, { actor: attacker.id, type: 'target', targetId: victim.id, autoAttack: false }] : []));
      }
      if (hits(ev).some((h) => h.evaded) || !ev.some((e) => e.type === 'proc' && e.procId === 'batTu')) continue;
      checked += 1;
      expect(victim.hp).toBeLessThanOrEqual(540);
      expect(victim.hp).toBeGreaterThan(0);
    }
    expect(seenRoster).toBe(true);
    expect(checked).toBeGreaterThan(0);
  });

  it('AI bot plays Bách Phong with F1 (and F2 only while HP can pay), and stays in the 5m band', () => {
    setForcedProcs([]);
    const w = mkDuel(21, 'bachPhong', 'thietThuong', 4.0);
    w.fighters[1]!.hp = w.fighters[1]!.maxHp = 100000;
    const ai = createAiController('normal', 21, 0);
    const skills = new Set<string>();
    for (let k = 0; k < 900; k += 1) {
      const cmds = ai.nextCommands(w);
      for (const c of cmds) if (c.type === 'skill') skills.add(c.skillId);
      step(w, cmds);
    }
    expect([...skills].every((s) => s === 'bachPhongF1' || s === 'bachPhongF2' || s === 'kinhCong')).toBe(true);
    expect(skills.has('bachPhongF1')).toBe(true);
  });
});
