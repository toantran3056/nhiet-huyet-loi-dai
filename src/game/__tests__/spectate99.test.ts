import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_CONFIG, createFlowMachine, type MatchConfig } from '../flow';
import { buildMatchParticipants } from '../match';
import { SPECTATOR_VIEWER_ID, createFullSightView, cycleWatchedFighter } from '../spectate';
import { fillTamLoFogField } from '../../render/arena/tamLoFog';
import { createTamLoWorld, hashWorld } from '../../sim';
import { isActorVisibleToTeam, isStealthedFrom, isTamLoPointVisibleToTeam } from '../../sim/tamLo/vision';

const build = (patch: Partial<MatchConfig>) =>
  buildMatchParticipants({ ...DEFAULT_MATCH_CONFIG, ...patch }, 'A', 'B', 'azure', 'crimson');

describe('99: watching bots only', () => {
  it.each(['solo', 'team', 'theLucChien', 'tamLo'] as const)('%s: a bot plays every fighter, ids stay unique', (mode) => {
    const list = build({ mode, spectate: true, opponentKind: 'dummy', playerTeam: 1 });
    expect(list.every((p) => p.aiDifficulty !== null)).toBe(true);
    expect(list.every((p) => p.init.tier !== undefined && p.init.tier !== 'human')).toBe(true);
    expect(new Set(list.map((p) => p.init.id)).size).toBe(list.length);
    expect(list.length).toBe(build({ mode }).length);
    // Playing is unchanged: exactly one human.
    expect(build({ mode }).filter((p) => p.aiDifficulty === null)).toHaveLength(1);
  });

  it('the choice is kept for a rematch and off by default', () => {
    const flow = createFlowMachine('select');
    expect(flow.config.spectate).toBe(false);
    flow.dispatch({ type: 'ENTER_MATCH', config: { spectate: true } });
    flow.updateConfig({ seed: 5 });
    expect(flow.config.spectate).toBe(true);
  });

  it('the spectator view lifts fog and stealth, follows the live world and leaves the real one alone', () => {
    const world = createTamLoWorld({ seed: 3, players: [] });
    const blue = world.fighters.find((f) => f.teamId === 0)!;
    blue.tangHinhTicks = 100;
    const before = hashWorld(world);
    const view = createFullSightView(world);
    expect(isStealthedFrom(world, blue, 1)).toBe(true);
    expect(isActorVisibleToTeam(world, blue, 1)).toBe(false);
    expect(isTamLoPointVisibleToTeam(world, blue.x, blue.z, 1)).toBe(false);
    expect(isActorVisibleToTeam(view, blue, 1)).toBe(true);
    expect(isTamLoPointVisibleToTeam(view, blue.x, blue.z, 1)).toBe(true);
    const fog = new Uint8Array(32 * 32);
    fillTamLoFogField(view, 0, fog, 32);
    expect(fog.every((v) => v === 255)).toBe(true);
    expect(hashWorld(world)).toBe(before);
    world.tick += 7;
    expect(view.tick).toBe(world.tick);
  });

  it('cycles Blue then Red and wraps around', () => {
    const list = [{ id: 0, teamId: 1 }, { id: 1, teamId: 0 }, { id: 2, teamId: 1 }];
    expect(cycleWatchedFighter(list, null, 1)).toBe(1);
    expect(cycleWatchedFighter(list, 1, 1)).toBe(0);
    expect(cycleWatchedFighter(list, 2, 1)).toBe(1);
    expect(cycleWatchedFighter(list, null, -1)).toBe(2);
    expect(cycleWatchedFighter([], null, 1)).toBeNull();
    expect(SPECTATOR_VIEWER_ID).toBeLessThan(0);
  });
});
