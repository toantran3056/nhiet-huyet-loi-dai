import { describe, expect, it } from 'vitest';
import {
  BASE_DAMAGE_FONT_PX,
  COMBAT_POPUP_POOL_SIZE,
  DAMAGE_START_WORLD_Y,
  MAX_RELEASE_FONT_SCALE,
  NAMETAG_MAX_FONT_PX,
  NAMETAG_MIN_FONT_PX,
  NAMETAG_POOL_SIZE,
  NAMETAG_WORLD_Y,
  POPUP_PRIORITY_CRIT,
  POPUP_PRIORITY_NORMAL,
  POPUP_PRIORITY_RELEASE,
  advanceCombatOverlayState,
  computeNametagFontSizePx,
  createCombatOverlayState,
  feedCombatOverlayEvents,
  syncNametagPoolState,
} from '../../render/vfx';
import { createWorld, step } from '../../sim';
import type { Command, SimEvent } from '../../sim/types';
import { computeOpponentCommands } from '../ai';
import { FIXED_DT, MAX_STEPS_PER_FRAME, createFixedStepAccumulator } from '../match';
import { SCRIPT_DURATION_TICKS, createScriptRunner } from '../scripts';

describe('Game Loop, Dummy AI, and Kep/Chay Scripts', () => {
  it('FixedStepAccumulator caps steps at 5 per frame and preserves sub-tick alpha', () => {
    const acc = createFixedStepAccumulator(FIXED_DT, MAX_STEPS_PER_FRAME);

    let steps = 0;
    const alphaHalf = acc.advance(FIXED_DT * 0.5, () => {
      steps += 1;
    });
    expect(steps).toBe(0);
    expect(alphaHalf).toBeCloseTo(0.5, 4);

    // Tab hidden for 10 seconds -> capped strictly at 5 steps, never fast-forwards whole match
    steps = 0;
    const alphaClamped = acc.advance(10.0, () => {
      steps += 1;
    });
    expect(steps).toBe(MAX_STEPS_PER_FRAME);
    expect(alphaClamped).toBeLessThan(1);

    acc.reset();
    expect(acc.accumulator).toBe(0);
  });

  it('dummy AI stands still without potions by default, and drinks HP potion optimally in dummy-pot mode', () => {
    const world = createWorld({
      seed: 1,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, x: -5, z: 0 },
        { id: 1, x: 5, z: 0, hp: 500 },
      ],
    });
    // Default dummy never drinks potions so players can KO it in test/practice
    expect(computeOpponentCommands(world, 1, 'dummy')).toEqual([]);

    // Explicit ?dummy=pot mode drinks HP potion optimally when missing >= 200 HP
    world.fighters[1].hp = 850;
    expect(computeOpponentCommands(world, 1, 'dummy-pot')).toEqual([]);

    world.fighters[1].hp = 800;
    expect(computeOpponentCommands(world, 1, 'dummy-pot')).toEqual([
      { actor: 1, type: 'potion', kind: 'hp' },
    ]);
  });

  it('20s script=kep KOs default dummy via 4-stack per-hit release while script=chay cannot KO dummy-pot', () => {
    const runScriptSim = (mode: 'kep' | 'chay', opponentMode: 'dummy' | 'dummy-pot') => {
      const world = createWorld({
        seed: 7,
        config: { countdownTicks: 0 },
        fighters: [{ id: 0 }, { id: 1 }],
      });
      const runner = createScriptRunner(mode);
      let totalDmg = 0;
      let kepCount = 0;
      let releaseCount = 0;
      let releaseHitCount = 0;
      let whiffCount = 0;
      let deathCount = 0;
      let firstDeathTick = -1;
      let moveAfterKepTicks = 0;

      for (let i = 0; i < SCRIPT_DURATION_TICKS; i += 1) {
        const cmds: Command[] = [
          ...runner.nextCommands(world, 0),
          ...computeOpponentCommands(world, 1, opponentMode),
        ];
        const events = step(world, cmds);
        for (const ev of events) {
          if (ev.type === 'hit' && ev.actor === 0) {
            totalDmg += ev.dmg;
            if (ev.multiplier > 1) releaseHitCount += 1;
          }
          if (ev.type === 'kepRelease' && ev.actor === 0) {
            releaseCount += 1;
          }
          if (ev.type === 'kep' && ev.actor === 0) {
            kepCount += 1;
            if (world.fighters[0].state === 'move') {
              moveAfterKepTicks += 1;
            }
          }
          if (ev.type === 'whiff' && ev.actor === 0) whiffCount += 1;
          if (ev.type === 'death' && ev.actor === 1) {
            deathCount += 1;
            if (firstDeathTick < 0) firstDeathTick = ev.tick;
          }
        }
      }

      return {
        runner,
        world,
        totalDmg,
        kepCount,
        releaseCount,
        releaseHitCount,
        whiffCount,
        deathCount,
        firstDeathTick,
        moveAfterKepTicks,
      };
    };

    const kepPot = runScriptSim('kep', 'dummy-pot');
    const chayPot = runScriptSim('chay', 'dummy-pot');
    const kepNoPot = runScriptSim('kep', 'dummy');

    console.log(
      `[Script 20s seed=7] kep(pot): dmg=${kepPot.totalDmg}, kep=${kepPot.kepCount}, rel=${kepPot.releaseCount}, relHits=${kepPot.releaseHitCount}, KO=${kepPot.firstDeathTick} | ` +
        `chay(pot): dmg=${chayPot.totalDmg}, deaths=${chayPot.deathCount} | kep(no-pot): firstKO=${kepNoPot.firstDeathTick}, deaths=${kepNoPot.deathCount}`
    );

    expect(kepPot.runner.done).toBe(true);
    expect(chayPot.runner.done).toBe(true);
    expect(kepPot.kepCount).toBeGreaterThanOrEqual(8);
    expect(kepPot.releaseCount).toBeGreaterThanOrEqual(2);
    expect(kepPot.releaseHitCount).toBe(kepPot.releaseCount * 6);
    expect(kepPot.moveAfterKepTicks).toBe(kepPot.kepCount);
    expect(kepPot.whiffCount).toBe(0);

    expect(chayPot.kepCount).toBe(0);
    expect(chayPot.whiffCount).toBe(0);
    expect(chayPot.deathCount).toBe(0); // chay cannot KO dummy-pot in 20s

    expect(kepNoPot.deathCount).toBe(2);
    expect(kepNoPot.firstDeathTick).toBeGreaterThan(0);
    expect(kepNoPot.world.phase).toBe('matchEnd');
  });

  it('combatOverlay pools <= 40 popups, stacks without overlap, enforces priority, and renders 5v5-ready nametags', () => {
    const world = createWorld({
      seed: 11,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, name: 'Thiết Thương', x: 0, z: 0 },
        { id: 1, name: 'Đối Thủ', x: 2, z: 0 },
      ],
    });
    const initialRngState = world.rngState;
    const state = createCombatOverlayState(COMBAT_POPUP_POOL_SIZE, NAMETAG_POOL_SIZE);
    const getPos = (id: number) => (id === 0 ? { x: 0, z: 0, topY: 1.8 } : { x: 2, z: 0, topY: 1.8 });

    expect(state.slots.length).toBe(40);
    expect(state.nametags.length).toBe(10);

    // 1. Nametag sync: ally vs opponent colors, hover state, selected HP bar, dead hidden, distance font clamp 12-18px
    world.fighters[0].targetId = 1;
    syncNametagPoolState(state, world, getPos, 0, 1);
    expect(state.nametags[0]).toMatchObject({
      active: true,
      fighterId: 0,
      name: 'Thiết Thương',
      isAlly: true,
      isSelected: false,
      isHovered: false,
      worldY: NAMETAG_WORLD_Y,
    });
    expect(state.nametags[1]).toMatchObject({
      active: true,
      fighterId: 1,
      name: 'Đối Thủ',
      isAlly: false,
      isSelected: true,
      isHovered: true,
      worldY: NAMETAG_WORLD_Y,
    });
    syncNametagPoolState(state, world, getPos, 0, 0); // hovering ally id=0 never sets isHovered
    expect(state.nametags[0]!.isHovered).toBe(false);
    expect(state.nametags[1]!.isHovered).toBe(false);
    expect(DAMAGE_START_WORLD_Y).toBeGreaterThan(NAMETAG_WORLD_Y);
    expect(computeNametagFontSizePx(1.0)).toBe(NAMETAG_MAX_FONT_PX);
    expect(computeNametagFontSizePx(2.5)).toBe(NAMETAG_MAX_FONT_PX);
    expect(computeNametagFontSizePx(14.5)).toBeGreaterThanOrEqual(NAMETAG_MIN_FONT_PX);
    expect(computeNametagFontSizePx(14.5)).toBeLessThanOrEqual(NAMETAG_MAX_FONT_PX);
    expect(computeNametagFontSizePx(22.0)).toBe(NAMETAG_MIN_FONT_PX);
    expect(computeNametagFontSizePx(50.0)).toBe(NAMETAG_MIN_FONT_PX);

    world.fighters[1].state = 'dead';
    world.fighters[1].hp = 0;
    syncNametagPoolState(state, world, getPos, 0);
    expect(state.nametags[1]!.active).toBe(false);
    world.fighters[1].state = 'idle';
    world.fighters[1].hp = 1000;

    // 1b. Team nametags mark all teammates as isAlly=true and opponents as isAlly=false
    const teamWorld = createWorld({
      seed: 1,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, name: 'Thiết Thương' },
        { id: 1, teamId: 0, name: 'Đồng đội' },
        { id: 2, teamId: 1, name: 'Địch 1' },
      ],
    });
    teamWorld.fighters[0].targetId = 2;
    syncNametagPoolState(state, teamWorld, () => ({ x: 0, z: 0, topY: 1.8 }), 0);
    expect(state.nametags[0]!.isAlly).toBe(true);
    expect(state.nametags[1]!.isAlly).toBe(true);
    expect(state.nametags[2]!.isAlly).toBe(false);
    expect(state.nametags[2]!.isSelected).toBe(true);

    // 2. Feed 65 hit events (including normal, crit, and release) -> fixed pool <= 40, RNG untouched
    const burst: SimEvent[] = [];
    for (let i = 0; i < 65; i += 1) {
      burst.push({
        type: 'hit',
        tick: i,
        actor: 0,
        targetId: 1,
        skillId: 'phongLoi',
        dmg: 40 + i,
        crit: i === 1,
        evaded: false,
        hitIndex: i % 6,
        multiplier: i === 2 ? 5 : 1,
      });
    }
    feedCombatOverlayEvents(state, burst, world, getPos);
    expect(state.slots.length).toBe(40);
    expect(world.rngState).toBe(initialRngState);
    // Release (prio 3) and crit (prio 2) were preserved ahead of older normal hits during eviction
    expect(state.slots.some((s) => s.active && s.priority === POPUP_PRIORITY_RELEASE)).toBe(true);
    expect(state.slots.some((s) => s.active && s.priority === POPUP_PRIORITY_CRIT)).toBe(true);

    const normalSlot = state.slots.find((s) => s.active && s.kind === 'damage');
    const critSlot = state.slots.find((s) => s.active && s.kind === 'crit');
    expect(normalSlot).toBeDefined();
    expect(critSlot).toBeDefined();
    expect(critSlot!.fontSizePx / normalSlot!.fontSizePx).toBeGreaterThanOrEqual(1.4);
    expect(critSlot!.critPrefix).toContain('Bạo kích');
    expect(normalSlot!.priority).toBe(POPUP_PRIORITY_NORMAL);

    // Clear pool by advancing > 1.2s
    advanceCombatOverlayState(state, 1.3);
    expect(state.slots.every((s) => !s.active)).toBe(true);

    // 3. Kep displays "Kẹp ×N" for N=1..3; whiff shows "Xịt" without zeroing combo
    feedCombatOverlayEvents(
      state,
      [
        { type: 'kep', tick: 100, actor: 0, targetId: 1, count: 1 },
        { type: 'kep', tick: 150, actor: 0, targetId: 1, count: 2 },
        { type: 'kep', tick: 210, actor: 0, targetId: 1, count: 3 },
      ],
      world,
      getPos
    );
    expect(state.kepCombo).toBe(3);
    expect(state.lastKepText).toBe('Kẹp ×3');

    feedCombatOverlayEvents(
      state,
      [{ type: 'whiff', tick: 220, actor: 0, skillId: 'phongLoi' }],
      world,
      getPos
    );
    expect(state.kepCombo).toBe(3);
    expect(state.slots.some((s) => s.active && s.kind === 'whiff' && s.text === 'Xịt')).toBe(true);

    // Whiff while holding a kepBank emits both whiff and kepLost(whiff): shows both "Xịt" and "Mất kẹp"
    feedCombatOverlayEvents(
      state,
      [
        { type: 'whiff', tick: 225, actor: 0, skillId: 'phongLoi' },
        { type: 'kepLost', tick: 225, actor: 0, targetId: 1, reason: 'whiff' },
      ],
      world,
      getPos
    );
    expect(state.kepCombo).toBe(0);
    expect(state.slots.some((s) => s.active && s.kind === 'whiff' && s.text === 'Xịt')).toBe(true);
    expect(state.slots.some((s) => s.active && s.kind === 'kepLost' && s.text === 'Mất kẹp')).toBe(true);

    advanceCombatOverlayState(state, 1.0);

    // 4. Per-hit release numbers (6 hits x5): golden-orange, <= 2.2x size, "×5" badge, pushed & staggered with ZERO overlap
    feedCombatOverlayEvents(
      state,
      [{ type: 'kepRelease', tick: 250, actor: 0, targetId: 1, count: 4, multiplier: 5 }],
      world,
      getPos
    );
    expect(state.kepCombo).toBe(0);

    const hitTicks = [250, 256, 262, 268, 274, 286];
    for (let i = 0; i < hitTicks.length; i += 1) {
      feedCombatOverlayEvents(
        state,
        [
          {
            type: 'hit',
            tick: hitTicks[i]!,
            actor: 0,
            targetId: 1,
            skillId: 'phongLoi',
            dmg: i === 5 ? 400 : 200,
            crit: false,
            evaded: false,
            hitIndex: i,
            multiplier: 5,
          },
        ],
        world,
        getPos
      );
      advanceCombatOverlayState(state, 0.1);
    }

    const releaseSlots = state.slots.filter((s) => s.active && s.kind === 'release');
    expect(releaseSlots).toHaveLength(6);
    for (const s of releaseSlots) {
      expect(s.badgeText).toBe('×5');
      expect(s.fontSizePx).toBeGreaterThan(BASE_DAMAGE_FONT_PX);
      expect(s.fontSizePx).toBeLessThanOrEqual(BASE_DAMAGE_FONT_PX * MAX_RELEASE_FONT_SCALE);
      expect(s.worldY).toBeGreaterThan(NAMETAG_WORLD_Y);
    }
    // Every older slot was pushed strictly higher than newer ones (distinct stackPushPxY values)
    const stackYs = new Set(releaseSlots.map((s) => s.stackPushPxY));
    expect(stackYs.size).toBe(6);
    const stackXs = new Set(releaseSlots.map((s) => s.offsetPxX));
    expect(stackXs.size).toBeGreaterThanOrEqual(4);

    // 5. kepLost, heal, and KO banner
    feedCombatOverlayEvents(
      state,
      [{ type: 'kepLost', tick: 290, actor: 0, targetId: 1, reason: 'expire' }],
      world,
      getPos
    );
    expect(state.slots.some((s) => s.active && s.kind === 'kepLost' && s.text === 'Mất kẹp')).toBe(true);

    feedCombatOverlayEvents(
      state,
      [
        { type: 'potion', tick: 295, actor: 1, kind: 'hp', amount: 200 },
        { type: 'roundEnd', tick: 300, round: 1, winner: 0 },
      ],
      world,
      getPos
    );
    expect(state.slots.some((s) => s.active && s.kind === 'heal' && s.text === '+200')).toBe(true);
    expect(state.banner.visible).toBe(true);
    expect(state.banner.title).toBe('Hạ gục!');
    expect(state.banner.subtitle).toBe('Thắng hiệp');
    advanceCombatOverlayState(state, 2.05);
    expect(state.banner.visible).toBe(false);
  });
});
