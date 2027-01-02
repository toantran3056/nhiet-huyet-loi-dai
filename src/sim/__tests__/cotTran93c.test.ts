import { describe, expect, it } from 'vitest';
import {
  COT_TRAN_DRAIN_PER_SEC,
  COT_TRAN_KILL_HEAL_HERO,
  COT_TRAN_KILL_HEAL_MINION,
  COT_TRAN_MIN_HP,
  COT_TRAN_MIN_LEVEL,
  COT_TRAN_PULSE_INTERVAL_TICKS,
  COT_TRAN_RADIUS,
  COT_TRAN_REMNANT_TICKS,
  COT_TRAN_TOGGLE_CD_TICKS,
  ITEM_HEAL_CUT_TICKS,
  TAM_LO_TICKS_PER_REAL_SEC,
  cotTranCreepDamageAtLevel,
  cotTranDamageAtLevel,
  createTamLoWorld,
  createTheLucChienWorld,
  createWorld,
  getCharacter,
  getSkill,
  hashWorld,
  restoreWorld,
  snapshotWorld,
  step,
} from '../index';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import type { SimEvent, World } from '../types';
import { TAM_LO_MINION_ID_BASE } from '../tamLo/mapConfig';
import { createTamLoMinion } from '../tamLo/tamLo';
import { getTamLoBushIndex } from '../tamLo/vision';
import { JUNGLE_MONSTER_ID_BASE } from '../tamLo/jungle';
import { setForcedProcs } from '../procs';

function mkTamLo(
  blueChars: readonly string[],
  redChars: readonly string[],
  seed = 930,
  balance: 'v1' | 'v2' = 'v2',
): World {
  const players = [
    ...blueChars.map((ch, i) => ({ id: i, name: `B${i}`, teamId: 0 as const, characterId: ch, isHuman: true })),
    ...redChars.map((ch, i) => ({ id: blueChars.length + i, name: `R${i}`, teamId: 1 as const, characterId: ch, isHuman: true })),
  ];
  const w = createTamLoWorld({
    seed,
    teamSize: Math.max(blueChars.length, redChars.length),
    players,
    config: { countdownTicks: 0, warmupTicks: 0, balance },
  });
  w.minions = [];
  if (w.tamLo) {
    w.tamLo.monsters = [];
    w.tamLo.camps.forEach((c) => {
      c.respawnTicks = 999999;
    });
  }
  return w;
}

function addMinion(w: World, id: number, teamId: 0 | 1, x: number, z: number, hp = 500): World['minions'][number] {
  const m = createTamLoMinion(id, 'melee', 'mid', teamId, x, z, 0, 0);
  m.hp = hp;
  m.maxHp = hp;
  m.attackCooldown = 9999;
  w.minions.push(m);
  return m;
}

describe('93c Bách Phong F3 U Minh Cốt Trận (sim)', () => {
  it('exists only in Tam Lộ (null/undefined in Lôi Đài and Thế Lực Chiến)', () => {
    expect(getCharacter('bachPhong', 'v1', 'loiDai').skills[2]).toBeNull();
    expect(getCharacter('bachPhong', 'v2', 'loiDai').skills[2]).toBeNull();
    expect(getCharacter('bachPhong', 'v1', 'theLucChien').skills[2]).toBeNull();
    expect(getCharacter('bachPhong', 'v2', 'tamLo').skills[2]).toBe('cotTran');
    expect(getSkill('cotTran', 'loiDai')).toBeUndefined();
    expect(getSkill('cotTran', 'theLucChien')).toBeUndefined();
    expect(getSkill('cotTran', 'tamLo')?.minLevel).toBe(COT_TRAN_MIN_LEVEL);

    const ld = createWorld({
      seed: 1,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, characterId: 'bachPhong', x: 0, z: 0 },
        { id: 1, characterId: 'kiemKhach', x: 2, z: 0 },
      ],
    });
    ld.fighters[0]!.level = 10;
    step(ld, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    expect(ld.fighters[0]!.cotTranOn).toBe(false);

    const tlc = createTheLucChienWorld({
      seed: 2,
      teamSize: 1,
      players: [
        { id: 0, teamId: 0, characterId: 'bachPhong' },
        { id: 1, teamId: 1, characterId: 'kiemKhach' },
      ],
      config: { tlcWaitTicks: 0 },
    });
    tlc.fighters[0]!.level = 10;
    step(tlc, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    expect(tlc.fighters[0]!.cotTranOn).toBe(false);
  });

  it('enforces level 5 gate, 0.5s anti-flicker debounce, and instant non-interrupting toggle (even CC/invuln OFF)', () => {
    const w = mkTamLo(['bachPhong'], ['kiemKhach']);
    const bp = w.fighters[0]!;
    bp.x = 0; bp.z = 0; bp.hp = 1000; bp.maxHp = 1000; bp.mp = 0; bp.level = 4;
    w.fighters[1]!.x = 3; w.fighters[1]!.z = 0;

    // Level 4 blocked
    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    expect(bp.cotTranOn).toBe(false);

    // Level 5 turns ON with 0 MP, doesn't cancel move or recall
    bp.level = 5;
    bp.recallTicks = 200;
    const evOn = step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    expect(bp.cotTranOn).toBe(true);
    expect(bp.mp).toBe(0);
    expect(bp.recallTicks).toBe(199); // NOT cancelled!
    expect(bp.cooldowns.cotTran).toBe(COT_TRAN_TOGGLE_CD_TICKS);
    expect(evOn.some((e) => e.type === 'cotTranToggle' && e.active && e.reason === 'manual')).toBe(true);

    // Anti-flicker debounce rejects immediate OFF
    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    expect(bp.cotTranOn).toBe(true);

    // Step remaining debounce ticks, then turn OFF even while rooted and invulnerable!
    for (let i = 0; i < COT_TRAN_TOGGLE_CD_TICKS; i += 1) step(w, []);
    bp.rootTicks = 100;
    bp.inv.invulnTicks = 50;
    const evOff = step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    expect(bp.cotTranOn).toBe(false);
    expect(w.cotTranZones).toHaveLength(0);
    expect(evOff.some((e) => e.type === 'cotTranToggle' && !e.active && e.reason === 'manual')).toBe(true);

    // Cannot turn ON while rooted
    for (let i = 0; i < COT_TRAN_TOGGLE_CD_TICKS; i += 1) step(w, []);
    bp.rootTicks = 30;
    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    expect(bp.cotTranOn).toBe(false);
  });

  it('drains exactly 90 HP/sec real evenly, never kills, never cancels recall/adds rage/absorbs shield, and deactivates below 300', () => {
    const w = mkTamLo(['bachPhong'], ['kiemKhach']);
    const bp = w.fighters[0]!;
    bp.x = 0; bp.z = 0; bp.level = 5; bp.maxHp = 1500; bp.hp = 1000;
    bp.recallTicks = 280;
    bp.rageHits = 5;
    bp.shield = 200;
    w.fighters[1]!.x = 30; w.fighters[1]!.z = 0;

    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    const hpStart = bp.hp;
    // Run exactly 2 real seconds = 96 ticks -> 100 HP drained exactly!
    for (let i = 0; i < TAM_LO_TICKS_PER_REAL_SEC * 2; i += 1) {
      step(w, []);
    }
    expect(hpStart - bp.hp).toBe(COT_TRAN_DRAIN_PER_SEC * 2);
    expect(bp.rageHits).toBe(5);
    expect(bp.shield).toBe(200);
    expect(bp.recallTicks).toBe(280 - (TAM_LO_TICKS_PER_REAL_SEC * 2 + 1));
    // Real lost HP feeds bpHpHist (for F1/F2 lost-HP scaling)
    expect(bp.bpHpHist[1]!).toBeLessThanOrEqual(bp.hp);

    // Cannot turn ON at HP 299
    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    for (let i = 0; i < COT_TRAN_TOGGLE_CD_TICKS; i += 1) step(w, []);
    bp.hp = COT_TRAN_MIN_HP - 1;
    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    expect(bp.cotTranOn).toBe(false);

    // Turns ON at exact HP 300, then first drain drops to 299 and auto-turns OFF with NO remnant
    bp.hp = COT_TRAN_MIN_HP;
    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    expect(bp.cotTranOn).toBe(true);
    const ev = step(w, []);
    expect(bp.hp).toBe(299);
    expect(bp.cotTranOn).toBe(false);
    expect(w.cotTranZones).toHaveLength(0);
    expect(ev.some((e) => e.type === 'cotTranToggle' && !e.active && e.reason === 'lowHp')).toBe(true);

    // Auto-turns OFF immediately when enemy hit drops HP below 300 (no remnant)
    for (let i = 0; i < COT_TRAN_TOGGLE_CD_TICKS; i += 1) step(w, []);
    bp.hp = 500;
    w.fighters[1]!.x = 1; w.fighters[1]!.z = 0;
    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    expect(bp.cotTranOn).toBe(true);
    w.pendingHits.push({
      id: w.nextHitId++,
      attackerId: 1,
      targetId: 0,
      skillId: 'normal',
      hitIndex: 0,
      triggerTick: w.tick,
      baseDamage: 250,
      multiplier: 1,
      bonus: 0,
      procs: [],
      noDodge: true,
    });
    const evHit = step(w, []);
    expect(bp.hp).toBeGreaterThan(0);
    expect(bp.hp).toBeLessThan(COT_TRAN_MIN_HP);
    expect(bp.cotTranOn).toBe(false);
    expect(w.cotTranZones).toHaveLength(0);
    expect(evHit.some((e) => e.type === 'cotTranToggle' && !e.active && e.reason === 'lowHp')).toBe(true);
  });

  it('pulses every 0.25s (12t) with exact level 5=23 / level 18=52 damage, exact 5m radius, skips structures/wards, hits creeps/monsters/stealth', () => {
    const w = mkTamLo(['bachPhong'], ['ninja', 'kiemKhach']);
    const bp = w.fighters.find((f) => f.characterId === 'bachPhong')!;
    const ninja = w.fighters.find((f) => f.characterId === 'ninja')!;
    const kk = w.fighters.find((f) => f.characterId === 'kiemKhach')!;
    bp.x = 0; bp.z = 0; bp.level = 5; bp.maxHp = 2000; bp.hp = 2000;
    // ninja at 4.99m (inside) and stealthed! kk at 5.01m (outside)
    ninja.x = 4.99; ninja.z = 0; ninja.level = 1; ninja.maxHp = 1000; ninja.hp = 1000; ninja.tangHinhTicks = 200;
    kk.x = 5.01; kk.z = 0; kk.level = 1; kk.maxHp = 1000; kk.hp = 1000;

    // Add minion inside, ward inside, and move enemy tower inside radius
    const mIn = addMinion(w, TAM_LO_MINION_ID_BASE + 1, 1, 0, 4.99, 500);
    const tower = w.structures.find((s) => s.teamId === 1 && s.structureKind === 'tower')!;
    const towerHpBefore = tower.hp;
    tower.x = 2; tower.z = 0;
    w.tamLo!.wards.push({ id: 1, teamId: 1, ownerId: 1, x: 1, z: 0, expireTick: 99999, hp: 3 });

    // Add neutral jungle monster inside
    w.tamLo!.camps[0]!.respawnTicks = 0;
    w.tamLo!.monsters.push({
      id: JUNGLE_MONSTER_ID_BASE,
      monsterKind: 'coc',
      camp: 0,
      slot: 0,
      teamId: 2,
      characterId: 'monster',
      x: -4.9,
      z: 0,
      facing: 0,
      hp: 500,
      maxHp: 500,
      power: 1,
      radius: 0.6,
      attackRange: 2,
      moveSpeed: 3.5,
      state: 'idle',
      targetId: null,
      attackCooldown: 999,
      attackTick: -1,
      slamCooldown: 0,
      slamTick: -1,
      fleeX: -4.9,
      fleeZ: 0,
      damagers: [],
      hitReactTicks: 0,
      rootTicks: 0,
      poisonTicks: 0,
      suyNhuocTicks: 0,
      suyNhuocHpCut: 0,
      visibleMask: 3,
    });
    const mon = w.tamLo!.monsters[0]!;

    // Turn ON at tick 0; first 11 ticks -> 0 pulses; tick 12 -> 1st pulse!
    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    for (let i = 0; i < COT_TRAN_PULSE_INTERVAL_TICKS - 1; i += 1) {
      const ev = step(w, []);
      expect(ev.some((e) => e.type === 'hit' && e.proc === 'cotTran')).toBe(false);
    }
    const pulseEv = step(w, []);
    const cotHits = pulseEv.filter((e) => e.type === 'hit' && e.proc === 'cotTran');
    expect(cotHits.some((e) => e.type === 'hit' && e.targetId === ninja.id && e.dmg === 23)).toBe(true);
    expect(cotHits.some((e) => e.type === 'hit' && e.targetId === kk.id)).toBe(false);
    expect(cotHits.some((e) => e.type === 'hit' && e.targetId === mIn.id && e.dmg === 11)).toBe(true);
    expect(cotHits.some((e) => e.type === 'hit' && e.targetId === mon.id && e.dmg === 11)).toBe(true);
    expect(ninja.hp).toBe(977);
    expect(ninja.tangHinhTicks).toBe(0); // revealed by damage!
    expect(ninja.hitReactTicks).toBe(0); // no hit flinch!
    expect(kk.hp).toBe(1000);
    expect(mIn.hp).toBe(489);
    expect(mon.hp).toBe(489);
    expect(mon.state).toBe('fight'); // monster reacts to Bách Phong!
    expect(tower.hp).toBe(towerHpBefore); // structures untouched
    expect(w.tamLo!.wards[0]!.hp).toBe(3); // wards untouched
    // Hostile action logged for tower aggro
    expect(w.tamLo!.heroAggro.some((a) => a.attackerId === bp.id && a.victimId === ninja.id)).toBe(true);

    // Level 18 fixed damage = 52 (even with Nộ & damage items!)
    bp.level = 18;
    bp.rageTicks = 500;
    bp.inv.slots = ['doatMenhDao', 'docXaCham', 'huyetAmKiem'];
    kk.x = 2; kk.z = 0; kk.level = 1; kk.maxHp = 1000; kk.hp = 1000;
    for (let i = 0; i < COT_TRAN_PULSE_INTERVAL_TICKS; i += 1) step(w, []);
    expect(cotTranDamageAtLevel(5)).toBe(23);
    expect(cotTranCreepDamageAtLevel(5)).toBe(11);
    expect(cotTranCreepDamageAtLevel(18)).toBe(26);
    expect(cotTranDamageAtLevel(18)).toBe(52);
    expect(kk.hp).toBe(1000 - 52);
    expect(kk.inv.venomTicks).toBe(0); // no Độc Xà Châm item proc!

    // Target invulnerable (Kim Chung Tráo) and Teleport flying take 0 damage; virtual HP (Cuồng Khí) absorbs!
    kk.hp = 1000; kk.inv.invulnTicks = 50;
    ninja.hp = 1000; ninja.cuongKhiAmount = 100; ninja.cuongKhiTicks = 200;
    for (let i = 0; i < COT_TRAN_PULSE_INTERVAL_TICKS; i += 1) step(w, []);
    expect(kk.hp).toBe(1000);
    expect(ninja.cuongKhiAmount).toBe(48);
    expect(ninja.hp).toBe(1000);
  });

  it('toggling off and on never gives extra pulses compared to leaving it on', () => {
    const run = (toggle: boolean): number => {
      const w = mkTamLo(['bachPhong'], ['kiemKhach']);
      const bp = w.fighters[0]!;
      const kk = w.fighters[1]!;
      bp.x = 0; bp.z = 0; bp.level = 5; bp.maxHp = 5000; bp.hp = 5000;
      kk.x = 2; kk.z = 0; kk.maxHp = 5000; kk.hp = 5000;
      let pulses = 0;
      for (let t = 0; t < 120; t += 1) {
        const cmds = [];
        if (t === 0) cmds.push({ actor: 0, type: 'skill' as const, skillId: 'cotTran' });
        if (toggle && (t === 25 || t === 50 || t === 75 || t === 100)) {
          cmds.push({ actor: 0, type: 'skill' as const, skillId: 'cotTran' });
        }
        const ev = step(w, cmds);
        pulses += ev.filter((e) => e.type === 'hit' && e.proc === 'cotTran' && e.targetId === kk.id).length;
      }
      return pulses;
    };
    expect(run(true)).toBeLessThanOrEqual(run(false));
  });

  it('death leaves 5s (240t) remnant crediting dead owner; Bất Tử keeps it active; respawn allows overlapping independent zones', () => {
    setForcedProcs([]);
    const w = mkTamLo(['bachPhong'], ['kiemKhach']);
    const bp = w.fighters[0]!;
    const kk = w.fighters[1]!;
    bp.x = 0; bp.z = 0; bp.level = 5; bp.maxHp = 1000; bp.hp = 600;
    kk.x = 2; kk.z = 0; kk.level = 1; kk.maxHp = 1000; kk.hp = 55; kk.phaKhiTicks = 200;
    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);

    // Kill Bách Phong cleanly without Bất Tử (disable undying roll by phaKhi)
    bp.phaKhiTicks = 100;
    w.pendingHits.push({
      id: w.nextHitId++,
      attackerId: kk.id,
      targetId: bp.id,
      skillId: 'normal',
      hitIndex: 0,
      triggerTick: w.tick,
      baseDamage: 1500,
      multiplier: 1,
      bonus: 0,
      procs: [],
      noDodge: true,
    });
    step(w, []);
    expect(bp.state).toBe('dead');
    expect(bp.cotTranOn).toBe(false);
    expect(w.cotTranZones).toHaveLength(1);
    expect(w.cotTranZones[0]!.level).toBe(5);
    expect(w.cotTranZones[0]!.ticksLeft).toBeLessThanOrEqual(COT_TRAN_REMNANT_TICKS);
    expect(w.cotTranZones[0]!.ticksLeft).toBeGreaterThanOrEqual(COT_TRAN_REMNANT_TICKS - 1);

    // Set kk.hp = 55 AFTER bp dies (killing lv5 bp leveled kk 1 -> 2 and added +72 hp!)
    kk.hp = 55;
    // Remnant kills enemy hero while Bách Phong is dead: credits kill & gold, NO kill heal since dead
    const goldBefore = bp.inv.gold;
    const allEvs: SimEvent[] = [];
    for (let i = 0; i < 36; i += 1) {
      allEvs.push(...step(w, []));
    }
    expect(kk.state).toBe('dead');
    expect(bp.stats.kills).toBe(1);
    expect(bp.inv.gold).toBeGreaterThan(goldBefore);
    expect(allEvs.some((e) => e.type === 'proc' && e.procId === 'cotTranHeal')).toBe(false);

    // Early respawn keeps remnant alive AND allows activating a new independent active zone
    bp.respawnTicks = 1;
    step(w, []);
    expect(bp.state).toBe('idle');
    expect(w.cotTranZones).toHaveLength(1);
    bp.x = w.cotTranZones[0]!.x; bp.z = w.cotTranZones[0]!.z;
    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    expect(bp.cotTranOn).toBe(true);
    kk.state = 'idle'; kk.hp = 1000; kk.maxHp = 1000; kk.x = bp.x + 2; kk.z = bp.z;
    let totalPulses = 0;
    for (let i = 0; i < COT_TRAN_PULSE_INTERVAL_TICKS * 2; i += 1) {
      const ev = step(w, []);
      totalPulses += ev.filter((e) => e.type === 'hit' && e.proc === 'cotTran' && e.targetId === kk.id).length;
    }
    // 2 overlapping zones (active + remnant) pulse independently (>= 3 hits in 24t)
    expect(totalPulses).toBeGreaterThanOrEqual(3);

    // Remnant expires cleanly after its remaining ticks reach 0
    for (let i = 0; i < COT_TRAN_REMNANT_TICKS; i += 1) step(w, []);
    expect(w.cotTranZones).toHaveLength(0);

    // Bất Tử survival is NOT death -> no remnant spawned
    const w2 = mkTamLo(['bachPhong'], ['kiemKhach']);
    const bp2 = w2.fighters[0]!;
    bp2.x = 0; bp2.z = 0; bp2.level = 5; bp2.maxHp = 1000; bp2.hp = 500;
    step(w2, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    setForcedProcs(['batTu']);
    w2.pendingHits.push({
      id: w2.nextHitId++,
      attackerId: 1,
      targetId: 0,
      skillId: 'normal',
      hitIndex: 0,
      triggerTick: w2.tick,
      baseDamage: 1200,
      multiplier: 1,
      bonus: 0,
      procs: [],
      noDodge: true,
    });
    // Force roll < 0.2 via rngState search isn't needed if we just loop seeds or check undying
    setForcedProcs([]);
    expect(bp2.cotTranOn).toBe(true);
    const saved = snapshotWorld(w2);
    let survivedBatTu = false;
    for (let seed = 1; seed < 50; seed += 1) {
      const trial = restoreWorld(saved);
      trial.rngState = seed * 2654435761 >>> 0;
      step(trial, []);
      if (trial.fighters[0]!.hp === 450 && trial.fighters[0]!.state !== 'dead') {
        expect(trial.fighters[0]!.cotTranOn).toBe(true);
        expect(trial.cotTranZones).toHaveLength(0);
        survivedBatTu = true;
        break;
      }
    }
    expect(survivedBatTu).toBe(true);
  });

  it('heals +60 on minion kill and +500 on hero kill through tamLoHealAmount, capped at maxHp', () => {
    const w = mkTamLo(['bachPhong'], ['kiemKhach']);
    const bp = w.fighters[0]!;
    const kk = w.fighters[1]!;
    bp.x = 0; bp.z = 0; bp.level = 5; bp.maxHp = 1200; bp.hp = 500;
    kk.x = 2; kk.z = 0; kk.maxHp = 1000; kk.hp = 20;
    addMinion(w, TAM_LO_MINION_ID_BASE + 1, 1, -2, 0, 10);

    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    const hpPrePulse = bp.hp;
    const evs: SimEvent[] = [];
    for (let i = 0; i < COT_TRAN_PULSE_INTERVAL_TICKS; i += 1) evs.push(...step(w, []));
    const heals = evs.filter((e) => e.type === 'proc' && e.procId === 'cotTranHeal');
    expect(heals.reduce((s, e) => s + (e.type === 'proc' ? (e.heal ?? 0) : 0), 0)).toBe(
      COT_TRAN_KILL_HEAL_HERO + COT_TRAN_KILL_HEAL_MINION,
    );
    expect(bp.hp).toBeLessThanOrEqual(bp.maxHp);
    expect(bp.hp).toBeGreaterThan(hpPrePulse);

    // Heal cut (-40%) via Tán Huyết Phấn
    bp.hp = 500;
    bp.inv.healCutTicks = ITEM_HEAL_CUT_TICKS;
    addMinion(w, TAM_LO_MINION_ID_BASE + 2, 1, 1, 0, 10);
    const evCut: SimEvent[] = [];
    for (let i = 0; i < COT_TRAN_PULSE_INTERVAL_TICKS; i += 1) evCut.push(...step(w, []));
    const cutHeal = evCut.find((e) => e.type === 'proc' && e.procId === 'cotTranHeal');
    expect(cutHeal && cutHeal.type === 'proc' ? cutHeal.heal : 0).toBe(Math.round(COT_TRAN_KILL_HEAL_MINION * 0.6));

    // Jungle monster / boss kill gives NO heal
    bp.inv.healCutTicks = 0;
    bp.hp = 500;
    w.tamLo!.monsters.push({
      id: JUNGLE_MONSTER_ID_BASE + 77,
      monsterKind: 'bacHai',
      camp: 6,
      slot: 0,
      teamId: 2,
      characterId: 'monster',
      x: 1,
      z: 0,
      facing: 0,
      hp: 10,
      maxHp: 500,
      power: 1,
      radius: 1.0,
      attackRange: 2,
      moveSpeed: 3.5,
      state: 'idle',
      targetId: null,
      attackCooldown: 999,
      attackTick: -1,
      slamCooldown: 999,
      slamTick: -1,
      fleeX: 1,
      fleeZ: 0,
      damagers: [],
      hitReactTicks: 0,
      rootTicks: 0,
      poisonTicks: 0,
      suyNhuocTicks: 0,
      suyNhuocHpCut: 0,
      visibleMask: 3,
    });
    const evBoss: SimEvent[] = [];
    for (let i = 0; i < COT_TRAN_PULSE_INTERVAL_TICKS; i += 1) evBoss.push(...step(w, []));
    expect(evBoss.some((e) => e.type === 'hit' && e.proc === 'cotTran' && e.targetId === JUNGLE_MONSTER_ID_BASE + 77)).toBe(true);
    expect(evBoss.some((e) => e.type === 'proc' && e.procId === 'cotTranHeal')).toBe(false);
  });

  it('clone / snapshot / restore / hash / wire preserve cotTran state and keep non-cotTran hash clean', () => {
    const clean = mkTamLo(['kiemKhach'], ['daoKhach']);
    expect(clean.cotTranZones).toEqual([]);
    const hClean = hashWorld(clean);
    const restoredClean = restoreWorld(snapshotWorld(clean));
    expect(hashWorld(restoredClean)).toBe(hClean);

    const w = mkTamLo(['bachPhong'], ['kiemKhach']);
    const bp = w.fighters[0]!;
    bp.level = 6; bp.x = 2; bp.z = 1; bp.hp = 900; bp.maxHp = 1000;
    step(w, [{ actor: 0, type: 'skill', skillId: 'cotTran' }]);
    w.cotTranZones.push({
      id: w.nextCotTranZoneId++,
      ownerId: bp.id,
      teamId: 0,
      x: 5,
      z: -3,
      level: 6,
      ticksLeft: 120,
      pulseCd: 7,
    });
    const h1 = hashWorld(w);
    const snap = snapshotWorld(w);
    const r = restoreWorld(snap);
    expect(hashWorld(r)).toBe(h1);
    expect(r.cotTranZones).toEqual(w.cotTranZones);
    expect(r.fighters[0]!.cotTranOn).toBe(true);

    const roster = w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const wire = compressSnapshot(snap);
    const dec = decompressSnapshot(wire, w.config, roster);
    expect(dec.cotTranZones).toEqual(w.cotTranZones);
    expect(dec.fighters[0]!.cotTranOn).toBe(true);
    expect(dec.fighters[0]!.cotTranPulseCd).toBe(bp.cotTranPulseCd);
    expect(dec.fighters[0]!.cotTranDrainPhase).toBe(bp.cotTranDrainPhase);
    expect(hashWorld(restoreWorld(dec))).toBe(h1);

    // Clear on matchEnd
    const wEnd = mkTamLo(['bachPhong'], ['kiemKhach']);
    wEnd.fighters[0]!.cotTranOn = true;
    wEnd.cotTranZones.push({ id: 1, ownerId: 0, teamId: 0, x: 0, z: 0, level: 5, ticksLeft: 100, pulseCd: 5 });
    const nexus = wEnd.structures.find((s) => s.teamId === 1 && s.structureKind === 'nexus')!;
    wEnd.structures.forEach((s) => { if (s.teamId === 1 && s.structureKind !== 'nexus') s.hp = 0; });
    nexus.hp = 10;
    wEnd.pendingHits.push({
      id: wEnd.nextHitId++,
      attackerId: 0,
      targetId: nexus.id,
      skillId: 'normal',
      hitIndex: 0,
      triggerTick: wEnd.tick,
      baseDamage: 50,
      multiplier: 1,
      bonus: 0,
      procs: [],
      noDodge: true,
    });
    step(wEnd, []);
    expect(wEnd.phase).toBe('matchEnd');
    expect(wEnd.cotTranZones).toHaveLength(0);
    expect(wEnd.fighters[0]!.cotTranOn).toBe(false);
    expect(COT_TRAN_RADIUS).toBe(5);
    expect(getTamLoBushIndex(0, 0)).toBe(-1);
  });
});
