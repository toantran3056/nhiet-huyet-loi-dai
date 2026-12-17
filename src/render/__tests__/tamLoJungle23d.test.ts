import { describe, expect, it } from 'vitest';
import { JUNGLE_MONSTERS } from '../../sim/tamLo/jungle';
import { TAM_LO_RECALL_TICKS } from '../../sim/tamLo/mapConfig';
import type { FighterState, JungleMonsterKind, SimEvent, World } from '../../sim/types';
import { createTamLoFeedTracker } from '../../ui/tamLoKillFeed';
import { tamLoBuffSecondsLeft } from '../../ui/tamLoBuffBar';
import { jungleLungeCurve, jungleSwingPhase, jungleSwingWindupTicks, TAM_LO_JUNGLE_VISUALS } from '../arena/tamLoJungle';
import { targetPortraitKey } from '../portraits/objectPortraitKeys';
import { tamLoRecallChannelTotal, tamLoRecallProgress } from '../tamLoRecallChannel';

const KINDS = Object.keys(JUNGLE_MONSTERS) as JungleMonsterKind[];

describe('23d jungle render helpers', () => {
  it('every monster kind has a visual spec sized to its sim body', () => {
    for (const k of KINDS) {
      const v = TAM_LO_JUNGLE_VISUALS[k];
      expect(v.skinned !== undefined || v.staticKey !== undefined).toBe(true);
      expect(v.halfWidth).toBeGreaterThanOrEqual(JUNGLE_MONSTERS[k].radius * 0.5);
      expect(v.height).toBeGreaterThan(0.5);
    }
    expect(TAM_LO_JUNGLE_VISUALS.bacHai.boss && TAM_LO_JUNGLE_VISUALS.viking.boss).toBe(true);
    expect(TAM_LO_JUNGLE_VISUALS.huyetLangNho.scale).toBeCloseTo(0.7 * TAM_LO_JUNGLE_VISUALS.huyetLang.scale);
    expect(TAM_LO_JUNGLE_VISUALS.ungNho.scale).toBeCloseTo(0.6 * TAM_LO_JUNGLE_VISUALS.ung.scale);
  });

  it('the swing lands its impact on the sim damage tick (attackTick) and anticipates the next swing', () => {
    const kind: JungleMonsterKind = 'sonTac';
    const windup = jungleSwingWindupTicks(kind);
    expect(windup).toBeLessThan(JUNGLE_MONSTERS[kind].intervalTicks);
    const base = { monsterKind: kind, state: 'fight' as const };
    // Just after the hit: follow-through phase measured from attackTick.
    expect(jungleSwingPhase({ ...base, attackTick: 100, attackCooldown: 70 }, 100.5, 0.5, true)).toBeCloseTo(0.5);
    // Next hit in 10 ticks, in reach: wind-up (negative phase).
    expect(jungleSwingPhase({ ...base, attackTick: 20, attackCooldown: 10 }, 100, 0, true)).toBe(-10);
    // Out of reach: no anticipation.
    expect(jungleSwingPhase({ ...base, attackTick: 20, attackCooldown: 10 }, 100, 0, false)).toBeNull();
    // Dã miêu never swings.
    expect(jungleSwingPhase({ monsterKind: 'daMieu', state: 'flee', attackTick: -1, attackCooldown: 0 }, 5, 0, true)).toBeNull();
    // Procedural lunge peaks (0.3m forward, fully open) at the impact.
    const hit = jungleLungeCurve(0, 16, 40);
    expect(hit.lunge).toBeCloseTo(0.3);
    expect(hit.open).toBeCloseTo(1);
    expect(jungleLungeCurve(-16, 16, 40).lunge).toBeCloseTo(0);
    expect(jungleLungeCurve(40, 16, 40).lunge).toBeCloseTo(0);
  });

  it('recall progress uses the Hàn Băng-shortened channel length', () => {
    const inv = { buffIce: 100 } as FighterState['inv'];
    const f = { id: 77, recallTicks: Math.round(TAM_LO_RECALL_TICKS / 2), inv };
    expect(tamLoRecallChannelTotal(f)).toBe(Math.round(TAM_LO_RECALL_TICKS / 2));
    expect(tamLoRecallProgress(f)).toBeCloseTo(0);
    f.recallTicks = Math.round(TAM_LO_RECALL_TICKS / 4);
    expect(tamLoRecallProgress(f)).toBeCloseTo(0.5, 1);
    const g = { id: 78, recallTicks: TAM_LO_RECALL_TICKS, inv: { buffIce: 0 } as FighterState['inv'] };
    expect(tamLoRecallChannelTotal(g)).toBe(TAM_LO_RECALL_TICKS);
  });

  it('buff icon seconds round up', () => {
    expect(tamLoBuffSecondsLeft(48)).toBe(1);
    expect(tamLoBuffSecondsLeft(49)).toBe(2);
    expect(tamLoBuffSecondsLeft(0)).toBe(0);
  });

  it('kill feed gets a line when a hero slays G / H, and monster kills are not credited to minions', () => {
    const tracker = createTamLoFeedTracker();
    const hero = { id: 3, name: 'A', teamId: 1 };
    const world = {
      fighters: [hero, { id: 4, name: 'B', teamId: 0 }],
      structures: [],
      minions: [],
      tamLo: { monsters: [{ id: 900013, monsterKind: 'viking' }, { id: 900001, monsterKind: 'coc' }] },
    } as unknown as World;
    tracker.process([], world, 0);
    (world.tamLo as unknown as { monsters: unknown[] }).monsters = [];
    const ev = (actor: number, killerId: number): SimEvent => ({ type: 'death', tick: 10, actor, killerId }) as SimEvent;
    const up = tracker.process([ev(900013, 3), ev(900001, 3)], world, 0);
    expect(up.rows).toHaveLength(1);
    expect(up.rows[0]).toMatchObject({ kind: 'monster', monsterKind: 'viking', teamId: 1, killerId: 3 });
    const killed = tracker.process([ev(4, 900005)], world, 0);
    expect(killed.rows[0]).toMatchObject({ kind: 'kill', killerIcon: 'monster' });
    expect(targetPortraitKey({ kind: 'monster', monsterKind: 'coc' })).toBe('monster:coc');
  });
});
