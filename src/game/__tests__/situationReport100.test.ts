// 100: pause menu "Sao chép tình huống": the text holds heroes, towers, minions and each hard bot's reasons over time.
import { describe, expect, it } from 'vitest';
import { hashWorld, recomputeTamLoVision, step } from '../../sim';
import { createAiController } from '../ai';
import { createSituationRecorder } from '../situationReport';
import { addMinion33, makeWorld33, place33, TPS } from './tamLoAi33.harness';

describe('100: situation report', () => {
  it('lists the moment and the last seconds of bot decisions, without names, and does not touch the match', () => {
    const run = (withReport: boolean): { text: string; hash: unknown } => {
      const w = makeWorld33(9, ['cungThu', 'kiemKhach'], ['daoKhach'], 285, false);
      w.fighters[0]!.name = 'TenNguoiChoi';
      const bots = w.fighters.filter((f) => f.teamId === 0 && f.hp > 0);
      place33(bots[0]!, -6, -6);
      place33(bots[1]!, -8, -4);
      addMinion33(w, 'melee', 'mid', 1, 1, 1);
      w.minions[0]!.id = 5001; // the harness numbers minions across worlds
      recomputeTamLoVision(w);
      const ais = bots.map((f) => ({ id: f.id, ctrl: createAiController('hard', 3 + f.id, f.id) }));
      const rec = createSituationRecorder(ais);
      for (let t = 0; t < 4 * TPS; t += 1) {
        const cmds = ais.flatMap((a) => a.ctrl.nextCommands(w));
        if (withReport) rec.record(w, cmds);
        const ev = step(w, cmds);
        for (const a of ais) a.ctrl.observeEvents?.(ev);
      }
      const text = withReport ? rec.report(w, 9) : '';
      return { text, hash: hashWorld(w) };
    };
    const a = run(true);
    expect(a.hash).toEqual(run(false).hash);
    expect(a.text).toContain('-- TUONG --');
    expect(a.text).toMatch(/#\d+ X cungThu hard/);
    expect(a.text).toContain('-- TRU / NHA --');
    expect(a.text).toMatch(/D mid: #\d+ melee/);
    expect(a.text).toMatch(/(objective|engage|survive):\w+/);
    expect(a.text).toMatch(/\| move\(/);
    expect(a.text).not.toContain('TenNguoiChoi');
    expect(a.text.length).toBeLessThan(40000);
  });
});
