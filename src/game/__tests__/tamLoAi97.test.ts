// 97: a hard bot that ran back to its own tower shelters there: no dash back out at the archer, no flipping every tick.
import { describe, expect, it } from 'vitest';
import { createAiController } from '../ai';
import { TAM_LO_FOUNTAINS } from '../../sim/tamLo/mapConfig';
import { recomputeTamLoVision, step } from '../../sim';
import type { Command } from '../../sim/types';
import { TPS, clear33, makeWorld33, place33 } from './tamLoAi33.harness';

function run(hero: string, hpFrac: number, seed: number): { dashes: number; flips: number; laps: number } {
  const w = makeWorld33(seed, [hero], ['cungThu'], 221, false);
  for (const f of w.fighters) f.level = 5;
  const me = w.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
  const archer = w.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
  const tw = w.structures
    .filter((s) => s.teamId === 0 && s.structureKind === 'tower' && s.lane === 'mid' && s.hp > 0)
    .sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0]!;
  const home = TAM_LO_FOUNTAINS[0];
  const len = Math.hypot(tw.x - home.x, tw.z - home.z);
  const ux = (tw.x - home.x) / len;
  const uz = (tw.z - home.z) / len;
  place33(me, tw.x + ux * 13 - uz * 4, tw.z + uz * 13 + ux * 4);
  place33(archer, tw.x + ux * 18 - uz * 4, tw.z + uz * 18 + ux * 4);
  me.hp = Math.round(me.maxHp * hpFrac);
  const ai = createAiController('hard', seed * 31, me.id);
  const out = (): number => (me.x - tw.x) * ux + (me.z - tw.z) * uz;
  let flips = 0;
  let dashes = 0;
  let laps = 0;
  let dir = 0;
  let ext = out();
  let regime = '';
  for (let t = 0; t < 8 * TPS && me.hp > 0; t += 1) {
    recomputeTamLoVision(w);
    const cmds: Command[] = ai.nextCommands(w);
    const r = ai.getTamLoBrain!().getHardDebug!().regime;
    if (regime !== '' && r !== regime && (r === 'survive' || regime === 'survive')) flips += 1;
    regime = r;
    if (cmds.some((c) => c.type === 'skill' && (c.skillId === 'luot' || c.skillId === 'luotNinja'))) dashes += 1;
    if (t % 6 === 0 && !archer.cast) {
      // the archer shoots in reach and otherwise follows, staying outside the tower ring
      if (Math.hypot(archer.x - me.x, archer.z - me.z) <= 8) cmds.push({ actor: archer.id, type: 'target', targetId: me.id, autoAttack: true });
      else {
        const a = Math.hypot(me.x - tw.x, me.z - tw.z) || 1;
        const k = Math.max(a + 6, tw.attackRange + 1.5) / a;
        const q = clear33(tw.x + (me.x - tw.x) * k, tw.z + (me.z - tw.z) * k);
        cmds.push({ actor: archer.id, type: 'move', x: q.x, z: q.z });
      }
    }
    step(w, cmds);
    const n = out();
    if ((dir === 1 && n > ext) || (dir === -1 && n < ext)) ext = n;
    else if (Math.abs(n - ext) >= 3) {
      const nd = n > ext ? 1 : -1;
      if (dir !== 0) laps += 1;
      dir = nd;
      ext = n;
    }
  }
  return { dashes, flips, laps };
}

describe('97 hard bots shelter at their own tower', () => {
  for (const hero of ['quyenSu', 'ninja', 'daoKhach', 'kiemKhach', 'bachPhong']) {
    it(`${hero}: chased to the tower by an archer, never runs in and out`, () => {
      for (const hp of [0.3, 0.45, 0.68]) {
        const r = run(hero, hp, 46);
        expect(r.laps, `hp ${hp} laps`).toBeLessThanOrEqual(3);
        expect(r.flips, `hp ${hp} flips`).toBeLessThanOrEqual(6);
        expect(r.dashes, `hp ${hp} dashes`).toBeLessThanOrEqual(2);
      }
    });
  }
});
