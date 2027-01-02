import { describe, expect, it } from 'vitest';
import { buildTamLoRoster, createTamLoWorld, recomputeTamLoVision, step, type Command } from '../../sim';
import { TAM_LO_JUNGLE_CAMPS } from '../../sim/tamLo/jungle';
import { TAM_LO_CAMP_H } from '../aiTamLoJungle';
import { createAiController } from '../ai';

describe('61: Hard AI squad fighting a boss reacts to an enemy hero harassing them instead of ignoring it', () => {
  it('with 3 hard bots on Viking (80% HP) and 1 enemy attacking them, at least 2 bots peel to fight the enemy while up to 1 keeps hitting the boss', () => {
    const roster = buildTamLoRoster([], 6101).map((s) => ({ ...s, tier: 'hard' as const }));
    const w = createTamLoWorld({ seed: 6101, roster });
    w.phase = 'fighting';
    w.phaseTicksLeft = 0;
    const campH = TAM_LO_JUNGLE_CAMPS[TAM_LO_CAMP_H]!;
    w.tick = campH.spawnTicks + 200;
    w.tamLo!.elapsedTicks = campH.spawnTicks + 200;
    w.minions.length = 0;
    // Step twice so Viking spawns cleanly (respawnTicks counts down 1 -> 0)
    w.tamLo!.camps[TAM_LO_CAMP_H]!.respawnTicks = 1;
    step(w, []);
    step(w, []);
    const boss = w.tamLo!.monsters.find((m) => m.camp === TAM_LO_CAMP_H && m.hp > 0)!;
    expect(boss).toBeDefined();
    boss.hp = Math.round(boss.maxHp * 0.8);
    w.tamLo!.camps[TAM_LO_CAMP_H]!.mode = 1;

    const blue = w.fighters.filter((f) => f.teamId === 0);
    const red = w.fighters.filter((f) => f.teamId === 1);
    for (const f of w.fighters) {
      if (![blue[0]!.id, blue[1]!.id, blue[2]!.id, red[0]!.id].includes(f.id)) {
        f.hp = 0;
        f.state = 'dead';
        f.respawnTicks = 1e9;
      }
    }
    blue[0]!.x = boss.x - 2.0;
    blue[0]!.z = boss.z;
    blue[0]!.targetId = boss.id;
    blue[1]!.x = boss.x - 2.5;
    blue[1]!.z = boss.z + 1.5;
    blue[1]!.targetId = boss.id;
    blue[2]!.x = boss.x - 2.5;
    blue[2]!.z = boss.z - 1.5;
    blue[2]!.targetId = boss.id;
    boss.damagers = [
      { id: blue[0]!.id, tick: w.tick },
      { id: blue[1]!.id, tick: w.tick },
      { id: blue[2]!.id, tick: w.tick },
    ];

    // Enemy hero stands right beside the pit attacking blue[2]
    const harasser = red[0]!;
    harasser.x = boss.x - 5.5;
    harasser.z = boss.z - 2.0;
    harasser.maxHp = harasser.hp = 5000;
    harasser.targetId = blue[2]!.id;
    recomputeTamLoVision(w);

    const ais = [blue[0]!, blue[1]!, blue[2]!].map((b) => createAiController('hard', 6101 + b.id, b.id));
    const targetedEnemy = new Set<number>();
    const targetedBoss = new Set<number>();

    // 100: 2s, the first answer is a skill now (Phong Lôi lands after 66 ticks), not a quick basic attack
    for (let t = 0; t < 96; t += 1) {
      const cmds: Command[] = [
        { actor: harasser.id, type: 'target', targetId: blue[2]!.id, autoAttack: true },
      ];
      for (const ai of ais) {
        const c = ai.nextCommands(w);
        for (const cmd of c) {
          if (cmd.type === 'target' && cmd.targetId === harasser.id) targetedEnemy.add(cmd.actor);
          if (cmd.type === 'target' && cmd.targetId === boss.id) targetedBoss.add(cmd.actor);
        }
        cmds.push(...c);
      }
      step(w, cmds);
      for (const b of [blue[0]!, blue[1]!, blue[2]!]) {
        if (b.targetId === harasser.id) targetedEnemy.add(b.id);
        if (b.targetId === boss.id) targetedBoss.add(b.id);
      }
    }

    // Majority of the squad (at least 2 of 3, including the attacked bot) turned onto the enemy harasser
    expect(targetedEnemy.size).toBeGreaterThanOrEqual(2);
    expect(targetedEnemy.has(blue[2]!.id)).toBe(true);
    expect(harasser.hp).toBeLessThan(5000);
    // And the non-targeted closest bot was able to keep hitting the boss
    expect(targetedBoss.size).toBeGreaterThanOrEqual(1);
  });
});
