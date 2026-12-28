import { describe, expect, it } from 'vitest';
import { buildTamLoRoster, createTamLoWorld, createWorld, recomputeTamLoVision, step } from '../index';
import { CHUONG_COMBO_BONUS, CHUONG_SKILL, COMBO_EXPIRE_TICKS, QUYEN_LIEN_SKILL } from '../skills';
import { setForcedProcs } from '../procs';
import { tamLoWardTargetId } from '../tamLo/wards';
import type { Command, SimEvent, World } from '../types';

function mk(dist: number): World {
  return createWorld({
    seed: 7,
    config: { countdownTicks: 0, warmupTicks: 0 },
    fighters: [
      { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0 },
      { id: 1, teamId: 1, characterId: 'thietThuong', x: dist, z: 0 },
    ],
  } as never);
}

function run(w: World, n: number, cmds: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < n; t += 1) out.push(...step(w, cmds(t)));
  return out;
}

describe('16c Quyền sư', () => {
  it('F3 Chưởng 76 ticks, F2/F3 uninterruptible', () => {
    expect(CHUONG_SKILL.duration).toBe(76);
    expect(CHUONG_SKILL.commitTick).toBe(25);
    expect(CHUONG_SKILL.uninterruptible).toBe(true);
    expect(QUYEN_LIEN_SKILL.uninterruptible).toBe(true);
    const w = mk(1.2);
    const ev = run(w, 60, (t) =>
      t === 1 ? [{ actor: 0, type: 'skill', skillId: 'quyenLien' }] : t === 6 ? [{ actor: 0, type: 'move', x: -3, z: 0 }] : [],
    );
    expect(ev.filter((e) => e.type === 'cancel')).toHaveLength(0);
    expect(ev.filter((e) => e.type === 'hit' && e.actor === 0).length).toBeGreaterThan(0);
  });

  it("16e: F1 Lướt drops a moving target's click (no pin) and the Quyền sư does not auto-attack after", () => {
    const w = mk(6);
    // Quyền sư has an auto-attack target selected beforehand.
    w.fighters[0]!.targetId = 1;
    w.fighters[0]!.autoAttack = true;
    const ev = run(w, 4, (t) => (t === 1 ? [{ actor: 1, type: 'move', x: 20, z: 0 }, { actor: 0, type: 'skill', skillId: 'luot' }] : []));
    expect(ev.some((e) => e.type === 'status' && e.status === 'stagger')).toBe(true);
    const tgt = w.fighters[1]!;
    expect(tgt.moveTarget).toBeNull();
    expect(tgt.rootTicks).toBe(0);
    const x0 = tgt.x;
    // A new click moves again right away.
    run(w, 3, (t) => (t === 0 ? [{ actor: 1, type: 'move', x: 20, z: 0 }] : []));
    expect(w.fighters[1]!.x).toBeGreaterThan(x0);
    // No normal attack from the Quyền sư after the dash.
    const after = run(w, 60);
    expect(after.some((e) => e.type === 'castStart' && e.actor === 0)).toBe(false);
    expect(w.fighters[0]!.cast).toBeNull();
  });

  it('16e: Lướt on an idle target emits no stagger', () => {
    const w = mk(6);
    const ev = run(w, 10, (t) => (t === 1 ? [{ actor: 0, type: 'skill', skillId: 'luot' }] : []));
    expect(ev.some((e) => e.type === 'status' && e.status === 'stagger')).toBe(false);
  });
});

describe('16e Quyền Liên bonus', () => {
  const total = (tier?: 'easy' | 'normal' | 'hard') => {
    const w = createWorld({
      seed: 3,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 1.2, z: 0, ...(tier ? { tier } : {}) },
      ],
    } as never);
    setForcedProcs([]);
    const ev = run(w, 60, (t) => (t === 1 ? [{ actor: 0, type: 'skill', skillId: 'quyenLien' }] : []));
    setForcedProcs(null);
    return ev.filter((e) => e.type === 'hit' && e.actor === 0).reduce((a, e) => a + (e as { dmg: number }).dmg, 0);
  };
  it('combo 1: 150 + 50 vs human/hard, 150 + 120 vs normal/easy bots', () => {
    expect(total()).toBe(200);
    expect(total('hard')).toBe(200);
    expect(total('normal')).toBe(270);
    expect(total('easy')).toBe(270);
  });
});

describe('16i Lướt refreshes combo timer', () => {
  it('keeps the stack, resets comboTicks to COMBO_EXPIRE_TICKS; no combo -> stays 0', () => {
    const w = mk(6);
    w.fighters[0]!.combo = 3;
    w.fighters[0]!.comboTicks = 20;
    run(w, 3, (t) => (t === 1 ? [{ actor: 0, type: 'skill', skillId: 'luot' }] : []));
    expect(w.fighters[0]!.combo).toBe(3);
    expect(w.fighters[0]!.comboTicks).toBeGreaterThan(COMBO_EXPIRE_TICKS - 5);
    const w2 = mk(6);
    run(w2, 3, (t) => (t === 1 ? [{ actor: 0, type: 'skill', skillId: 'luot' }] : []));
    expect(w2.fighters[0]!.combo).toBe(0);
  });
});

describe('54 Quyền sư builds & spends combo on any targetable object (structures, minions, monsters, wards)', () => {
  function mkTamLo(seed: number): World {
    const roster = buildTamLoRoster([], seed).map((s) => (s.id === 0 ? { ...s, characterId: 'quyenSu' } : s));
    const w = createTamLoWorld({ seed, roster });
    w.phase = 'fighting';
    w.phaseTicksLeft = 0;
    w.minions.length = 0;
    for (const f of w.fighters) {
      if (f.id !== 0) {
        f.hp = 0;
        f.state = 'dead';
        f.respawnTicks = 1e9;
      }
    }
    return w;
  }

  it('builds combo on a Tam Lộ structure with F2, refreshes with F1, and spends with F3 for full combo bonus', () => {
    const w = mkTamLo(5401);
    setForcedProcs([]);
    const qs = w.fighters[0]!;
    qs.maxHp = 50000;
    qs.hp = 50000;
    const enemyOuter = w.structures.find((s) => s.teamId === 1 && s.tier === 'outer')!;
    qs.x = enemyOuter.x - enemyOuter.radius - 0.9;
    qs.z = enemyOuter.z;
    qs.targetId = enemyOuter.id;
    recomputeTamLoVision(w);

    // 1st F2 on structure -> combo 1 (200 dmg)
    const hp0 = enemyOuter.hp;
    run(w, 60, (t) => (t === 0 ? [{ actor: qs.id, type: 'skill', skillId: 'quyenLien' }] : []));
    expect(qs.combo).toBe(1);
    expect(hp0 - enemyOuter.hp).toBe(200);

    // 2nd F2 on structure -> combo 2 (250 dmg)
    const hp1 = enemyOuter.hp;
    run(w, 60, (t) => (t === 0 ? [{ actor: qs.id, type: 'skill', skillId: 'quyenLien' }] : []));
    expect(qs.combo).toBe(2);
    expect(hp1 - enemyOuter.hp).toBe(250);

    // F1 Lướt on structure refreshes combo timer
    qs.comboTicks = 30;
    run(w, 10, (t) => (t === 0 ? [{ actor: qs.id, type: 'skill', skillId: 'luot' }] : []));
    expect(qs.combo).toBe(2);
    expect(qs.comboTicks).toBeGreaterThan(COMBO_EXPIRE_TICKS - 15);

    // F3 Chưởng on structure -> spends combo 2 (+80% => base * 1.8) and resets combo to 0
    const hp2 = enemyOuter.hp;
    const chuongBase = CHUONG_SKILL.hits.reduce((sum, h) => sum + h.damage, 0);
    run(w, 80, (t) => (t === 0 ? [{ actor: qs.id, type: 'skill', skillId: 'chuong' }] : []));
    expect(qs.combo).toBe(0);
    expect(hp2 - enemyOuter.hp).toBe(Math.round(chuongBase * (1 + CHUONG_COMBO_BONUS[2]!)));
    setForcedProcs(null);
  });

  it('builds and spends combo on enemy wards', () => {
    const w = mkTamLo(5402);
    setForcedProcs([]);
    const qs = w.fighters[0]!;
    qs.x = 0;
    qs.z = 0;
    w.tamLo!.wards.push({
      id: 99,
      teamId: 1,
      ownerId: 5,
      x: 1.0,
      z: 0,
      hp: 3,
      expireTick: w.tick + 3000,
    });
    recomputeTamLoVision(w);
    qs.targetId = tamLoWardTargetId(w.tamLo!.wards[0]!);

    run(w, 60, (t) => (t === 0 ? [{ actor: qs.id, type: 'skill', skillId: 'quyenLien' }] : []));
    expect(qs.combo).toBe(1);

    run(w, 80, (t) => (t === 0 ? [{ actor: qs.id, type: 'skill', skillId: 'chuong' }] : []));
    expect(qs.combo).toBe(0);
    setForcedProcs(null);
  });
});
