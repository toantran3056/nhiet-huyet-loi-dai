import { describe, expect, it } from 'vitest';
import {
  buildTamLoRoster,
  createTamLoWorld,
  hashWorld,
  recomputeTamLoVision,
  restoreWorld,
  snapshotWorld,
  step,
  SUB_BARRIER_BASE,
  SUB_HEAL_BASE,
  SUB_IGNITE_BASE,
  SUB_TP_CHANNEL_TICKS,
  SUB_TP_UPGRADE_ELAPSED_TICKS,
  TAM_LO_SUB_SKILLS,
} from '..';
import {
  compressSnapshot,
  decodeCommand,
  decompressSnapshot,
  encodeCommand,
  type WireFighterInit,
} from '../../net/protocol';
import { defaultLayout, resolveHotbarKey, SUB_SKILL_0_ACTION, SUB_SKILL_1_ACTION, swapSlots } from '../../game/hotbar';
import { createAiController } from '../../game/ai';
import type { TamLoSubSkillId } from '../types';

function makeWorld(slots0: [TamLoSubSkillId, TamLoSubSkillId], slots5: [TamLoSubSkillId, TamLoSubSkillId] = ['flash', 'ignite']) {
  const roster = buildTamLoRoster(
    [
      { id: 0, teamId: 0, characterId: 'kiemKhach', name: 'P0', subSkills: slots0 },
      { id: 5, teamId: 1, characterId: 'kiemKhach', name: 'P5', subSkills: slots5 },
    ],
    7001,
  );
  const w = createTamLoWorld({ seed: 7001, roster });
  w.phase = 'fighting';
  w.phaseTicksLeft = 0;
  w.tick = 1000;
  w.tamLo!.elapsedTicks = 1000;
  w.minions.length = 0;
  const f0 = w.fighters.find((f) => f.id === 0)!;
  const f5 = w.fighters.find((f) => f.id === 5)!;
  for (const f of w.fighters) {
    if (f.id !== 0 && f.id !== 5 && f.id !== 1) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  f0.x = 0;
  f0.z = 0;
  f5.x = 5;
  f5.z = 0;
  const ally = w.fighters.find((f) => f.id === 1)!;
  ally.x = -3;
  ally.z = 0;
  recomputeTamLoVision(w);
  return { w, f0, ally, f5 };
}

describe('70: Tam Lo 8 sub-skills (2-of-8 loadout)', () => {
  it('flash jumps up to 7m toward target point and starts 180s cooldown', () => {
    const { w, f0 } = makeWorld(['flash', 'ghost']);
    step(w, [{ actor: 0, type: 'subSkill', slot: 0, x: 10, z: 0 }]);
    expect(f0.x).toBeGreaterThan(6.0);
    expect(f0.x).toBeLessThanOrEqual(7.1);
    expect(f0.subSkills!.cooldowns[0]).toBe(TAM_LO_SUB_SKILLS.flash.cooldownTicks);
  });

  it('ghost boosts move speed for 10s (24% at lv1, 48% at lv18)', () => {
    const { w, f0 } = makeWorld(['ghost', 'flash']);
    step(w, [{ actor: 0, type: 'subSkill', slot: 0 }]);
    expect(f0.subSkills!.ghostTicks).toBeGreaterThan(470);
    expect(f0.subSkills!.cooldowns[0]).toBe(TAM_LO_SUB_SKILLS.ghost.cooldownTicks);
  });

  it('heal restores 600+50/lv HP + speed to self & nearest ally, and halves repeat heal within 35s', () => {
    const { w, f0, ally } = makeWorld(['heal', 'barrier']);
    f0.maxHp = 2000;
    f0.hp = 500;
    ally.maxHp = 2000;
    ally.hp = 500;
    step(w, [{ actor: 0, type: 'subSkill', slot: 0 }]);
    expect(f0.hp).toBe(500 + SUB_HEAL_BASE);
    expect(ally.hp).toBe(500 + SUB_HEAL_BASE);
    expect(f0.subSkills!.healSpeedTicks).toBeGreaterThan(60);
    expect(ally.subSkills!.healSpeedTicks).toBeGreaterThan(60);
    // Repeat heal within 35s is halved
    f0.subSkills!.cooldowns[0] = 0;
    f0.hp = 500;
    step(w, [{ actor: 0, type: 'subSkill', slot: 0 }]);
    expect(f0.hp).toBe(500 + Math.round(SUB_HEAL_BASE * 0.5));
  });

  it('barrier grants 350+40/lv shield for 2.5s and soaks damage before HP', () => {
    const { w, f0, f5 } = makeWorld(['barrier', 'cleanse']);
    const startHp = f0.hp;
    step(w, [{ actor: 0, type: 'subSkill', slot: 0 }]);
    expect(f0.subSkills!.barrierAmount).toBe(SUB_BARRIER_BASE);
    // Enemy hits f0 with normal attack
    f5.x = 1.5;
    f5.z = 0;
    f5.targetId = f0.id;
    step(w, [{ actor: 5, type: 'skill', skillId: 'normal' }]);
    for (let t = 0; t < 40; t += 1) step(w, []);
    expect(f0.subSkills!.barrierAmount).toBeLessThan(SUB_BARRIER_BASE);
    expect(f0.hp).toBe(startHp);
  });

  it('ignite deals 5 pulses of true damage with floating hit events, reveals target, and cuts healing', () => {
    const { w, f5 } = makeWorld(['ignite', 'exhaust']);
    const startHp = f5.hp;
    step(w, [{ actor: 0, type: 'subSkill', slot: 0, targetId: 5 }]);
    expect(f5.inv.healCutTicks).toBeGreaterThan(200);
    expect(f5.revealTicks[0]).toBeGreaterThan(200);
    let pulseCount = 0;
    let totalPulseDmg = 0;
    for (let t = 0; t < 260; t += 1) {
      const evs = step(w, []);
      for (const e of evs) {
        if (e.type === 'hit' && e.proc === 'sub_ignite' && e.targetId === 5) {
          pulseCount += 1;
          totalPulseDmg += e.dmg;
        }
      }
    }
    expect(pulseCount).toBe(5);
    expect(totalPulseDmg).toBe(SUB_IGNITE_BASE);
    expect(f5.hp).toBe(startHp - SUB_IGNITE_BASE);
  });

  it('exhaust slows & reduces damage, and cleanse removes debuffs + grants 75% tenacity for 4s', () => {
    const { w, f0, f5 } = makeWorld(['exhaust', 'ignite'], ['cleanse', 'flash']);
    step(w, [{ actor: 0, type: 'subSkill', slot: 0, targetId: 5 }]);
    step(w, [{ actor: 0, type: 'subSkill', slot: 1, targetId: 5 }]);
    expect(f5.subSkills!.exhaustTicks).toBeGreaterThan(200);
    expect(f5.subSkills!.igniteTicks).toBeGreaterThan(200);
    // Cleanse removes both Ignite and Exhaust and grants 75% tenacity
    step(w, [{ actor: 5, type: 'subSkill', slot: 0 }]);
    expect(f5.subSkills!.exhaustTicks).toBe(0);
    expect(f5.subSkills!.igniteTicks).toBe(0);
    expect(f5.subSkills!.cleanseTenacityTicks).toBeGreaterThan(180);
    // Re-applying Exhaust during tenacity reduces its duration by 75%
    f0.subSkills!.cooldowns[0] = 0;
    step(w, [{ actor: 0, type: 'subSkill', slot: 0, targetId: 5 }]);
    expect(f5.subSkills!.exhaustTicks).toBeLessThanOrEqual(65);
  });

  it('teleport channels 3s, flies unstoppable to allied structure, and grants +50% speed after 10:00', () => {
    const { w, f0 } = makeWorld(['teleport', 'flash']);
    w.tamLo!.elapsedTicks = SUB_TP_UPGRADE_ELAPSED_TICKS + 100;
    const ownTower = w.structures.find((s) => s.teamId === 0 && s.hp > 0 && Math.hypot(s.x - f0.x, s.z - f0.z) > 20)!;
    step(w, [{ actor: 0, type: 'subSkill', slot: 0, targetId: ownTower.id }]);
    expect(f0.subSkills!.tpChannelTicks).toBe(SUB_TP_CHANNEL_TICKS);
    expect(f0.subSkills!.tpUpgraded).toBe(true);
    for (let t = 0; t < SUB_TP_CHANNEL_TICKS + 10; t += 1) step(w, []);
    expect(f0.subSkills!.tpFlying).toBe(true);
    for (let t = 0; t < 45; t += 1) step(w, []);
    expect(f0.subSkills!.tpFlying).toBe(false);
    expect(Math.hypot(f0.x - ownTower.x, f0.z - ownTower.z)).toBeLessThan(3.5);
    expect(f0.subSkills!.tpLandSpeedTicks).toBeGreaterThan(100);
  });

  it('clone, hashWorld, command codec, and snapshot wire round-trip preserve subSkills deterministically', () => {
    const { w } = makeWorld(['flash', 'ignite']);
    step(w, [{ actor: 0, type: 'subSkill', slot: 1, targetId: 5 }]);
    const h1 = hashWorld(w);
    const snap = snapshotWorld(w);
    const restored = restoreWorld(snap);
    expect(hashWorld(restored)).toBe(h1);

    const roster: WireFighterInit[] = w.fighters.map((f) => ({
      id: f.id,
      teamId: f.teamId,
      name: f.name,
      isBot: f.tier !== 'human',
      characterId: f.characterId,
      tier: f.tier,
      subSkills: f.subSkills?.slots,
    }));
    const wire = compressSnapshot(snap, roster);
    const back = decompressSnapshot(wire, w.config, roster);
    expect(hashWorld(restoreWorld(back))).toBe(h1);

    const cmd = { actor: 0, type: 'subSkill' as const, slot: 0 as const, x: 12.3, z: -4.5, targetId: 5 };
    expect(decodeCommand(encodeCommand(cmd))).toEqual(cmd);
  });

  it('hotbar puts sub-skills in F6/F7 (swappable) and supports fixed F/G keys in Tam Lo', () => {
    const layout = defaultLayout('kiemKhach', 'tamLo');
    expect(layout.f6).toBe(SUB_SKILL_0_ACTION);
    expect(layout.f7).toBe(SUB_SKILL_1_ACTION);
    expect(resolveHotbarKey({ key: 'F6' }, layout, 'tamLo')).toEqual({ kind: 'subSkill', slot: 0 });
    expect(resolveHotbarKey({ key: 'F7' }, layout, 'tamLo')).toEqual({ kind: 'subSkill', slot: 1 });
    expect(resolveHotbarKey({ key: 'f', code: 'KeyF' }, layout, 'tamLo')).toEqual({ kind: 'subSkill', slot: 0 });
    expect(resolveHotbarKey({ key: 'g', code: 'KeyG' }, layout, 'tamLo')).toEqual({ kind: 'subSkill', slot: 1 });
    const swapped = swapSlots(layout, 'f6', 'f8');
    expect(resolveHotbarKey({ key: 'F8' }, swapped, 'tamLo')).toEqual({ kind: 'subSkill', slot: 0 });
    // Inert outside Tam Lo
    expect(resolveHotbarKey({ key: 'f', code: 'KeyF' }, layout, undefined)).toBeNull();
  });

  it('AI bot activates Cleanse when rooted in Tam Lo', () => {
    const { w, f0 } = makeWorld(['cleanse', 'flash']);
    f0.tier = 'hard';
    f0.rootTicks = 90;
    const ai = createAiController('hard', 7010, 0);
    const cmds = ai.nextCommands(w);
    expect(cmds.some((c) => c.type === 'subSkill' && c.slot === 0)).toBe(true);
  });
});
