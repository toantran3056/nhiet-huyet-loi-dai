import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createCombatOverlayState, feedCombatOverlayEvents, refreshFogHiddenIds } from '../../render/vfx/combatOverlay';
import { createFireballFx } from '../../render/vfx/fireballs';
import { createSkillFx } from '../../render/vfx/skillFx';
import {
  isTamLoActorIdShownToTeam,
  isTamLoActorShownToTeam,
  isTamLoPointShownToTeam,
  shouldShowTamLoCasterFx,
  shouldShowTamLoGroundFx,
  shouldShowTamLoImpact,
} from '../../render/tamLoFogGate';
import { TAM_LO_BUSHES } from '../../sim/tamLo/mapConfig';
import { isTamLoPointVisibleToTeam } from '../../sim/tamLo/vision';
import { createTamLoWorld, step } from '../../sim/index';
import type { SimEvent, World } from '../../sim/types';

function makeWorld(): World {
  const world = createTamLoWorld({
    seed: 1616,
    config: { balance: 'v1' },
    players: [
      { name: 'A0', characterId: 'cungThu', teamId: 0 },
      { name: 'A1', characterId: 'ninja', teamId: 0 },
      { name: 'B0', characterId: 'cungThu', teamId: 1 },
      { name: 'B1', characterId: 'ninja', teamId: 1 },
    ],
  });
  for (let i = 0; i < 400 && world.phase !== 'fighting'; i += 1) step(world);
  return world;
}

/** Park every fighter far apart so only the intended ones see each other. */
function isolate(world: World): { ally: World['fighters'][number]; enemy: World['fighters'][number] } {
  const ally = world.fighters.find((f) => f.teamId === 0)!;
  const enemy = world.fighters.find((f) => f.teamId === 1)!;
  for (const f of world.fighters) {
    f.visibleMask = 1 << f.teamId;
  }
  world.minions.length = 0;
  ally.x = -74;
  ally.z = -74;
  enemy.x = 70;
  enemy.z = 70;
  return { ally, enemy };
}

describe('16ap isTamLoPointVisibleToTeam', () => {
  it('own fountain visible, far enemy base hidden, and non-tamLo is always visible', () => {
    const world = makeWorld();
    isolate(world);
    expect(isTamLoPointVisibleToTeam(world, -74, -74, 0)).toBe(true);
    expect(isTamLoPointVisibleToTeam(world, 74, 74, 0)).toBe(false);
    const other = { ...world, config: { ...world.config, mode: 'theLucChien' as const } } as World;
    expect(isTamLoPointVisibleToTeam(other, 74, 74, 0)).toBe(true);
  });

  it('a bush point is visible only when the team has a unit inside that bush', () => {
    const world = makeWorld();
    const { ally } = isolate(world);
    const c = TAM_LO_BUSHES[0]!.circles[0]!;
    // Hero 6m away from the bush centre (inside hero vision radius, outside the bush): open ground would be visible, bush is not.
    ally.x = c.x + c.r + 6;
    ally.z = c.z;
    expect(isTamLoPointVisibleToTeam(world, c.x, c.z, 0)).toBe(false);
    ally.x = c.x;
    ally.z = c.z;
    expect(isTamLoPointVisibleToTeam(world, c.x, c.z, 0)).toBe(true);
  });
});

describe('16ap actor / impact / caster gating decisions', () => {
  it('hidden enemy hero is not shown; allies and revealed enemies are', () => {
    const world = makeWorld();
    const { ally, enemy } = isolate(world);
    expect(isTamLoActorShownToTeam(world, ally, 0)).toBe(true);
    expect(isTamLoActorShownToTeam(world, enemy, 0)).toBe(false);
    enemy.visibleMask = 3;
    expect(isTamLoActorShownToTeam(world, enemy, 0)).toBe(true);
  });

  it('impact shows on an ally hit from the fog, but nothing shows on a hidden enemy target', () => {
    const world = makeWorld();
    const { ally, enemy } = isolate(world);
    expect(shouldShowTamLoImpact(world, ally.id, 0)).toBe(true); // attacker hidden, target ally: show hit
    expect(shouldShowTamLoImpact(world, enemy.id, 0)).toBe(false);
    expect(shouldShowTamLoCasterFx(world, enemy.id, 0)).toBe(false);
    expect(shouldShowTamLoCasterFx(world, ally.id, 0)).toBe(true);
    expect(isTamLoActorIdShownToTeam(world, 999999, 0)).toBe(true); // unknown id: legacy behaviour
  });

  it('a hidden enemy minion is gated like a hero', () => {
    const world = makeWorld();
    isolate(world);
    world.minions.push({
      id: 7777, teamId: 1, minionKind: 'melee', x: 60, z: 60, facing: 0, hp: 100, maxHp: 100, visibleMask: 2,
    } as unknown as World['minions'][number]);
    expect(isTamLoActorIdShownToTeam(world, 7777, 0)).toBe(false);
    world.minions[0]!.visibleMask = 3;
    expect(isTamLoActorIdShownToTeam(world, 7777, 0)).toBe(true);
  });

  it('ground effect from a hidden caster shows only when its centre is visible', () => {
    const world = makeWorld();
    const { enemy } = isolate(world);
    expect(shouldShowTamLoGroundFx(world, enemy.id, 70, 70, 0)).toBe(false);
    expect(shouldShowTamLoGroundFx(world, enemy.id, -70, -70, 0)).toBe(true); // centre inside our fountain vision
    expect(isTamLoPointShownToTeam(world, 70, 70, 0)).toBe(false);
  });
});

describe('16ap combat overlay fog gating', () => {
  const hitEv = (actor: number, targetId: number): SimEvent =>
    ({ type: 'hit', tick: 1, actor, targetId, skillId: 'normal', hitIndex: 0, dmg: 50, multiplier: 1, evaded: false } as unknown as SimEvent);

  it('no damage number on a hidden enemy; number on an ally hit from the fog', () => {
    const world = makeWorld();
    const { ally, enemy } = isolate(world);
    const getPos = (id: number) => {
      const f = world.fighters.find((x) => x.id === id)!;
      return { x: f.x, z: f.z };
    };
    const state = createCombatOverlayState(8, 4, ally.id);
    feedCombatOverlayEvents(state, [hitEv(ally.id, enemy.id)], world, getPos);
    expect(state.slots.filter((s) => s.active).length).toBe(0);
    feedCombatOverlayEvents(state, [hitEv(enemy.id, ally.id)], world, getPos);
    expect(state.slots.filter((s) => s.active).length).toBe(1);
  });

  it('refreshFogHiddenIds lists hidden enemies only and clears outside tamLo', () => {
    const world = makeWorld();
    const { ally, enemy } = isolate(world);
    const state = createCombatOverlayState(8, 4, ally.id);
    refreshFogHiddenIds(state, world, 0);
    expect(state.fogHiddenIds.has(enemy.id)).toBe(true);
    expect(state.fogHiddenIds.has(ally.id)).toBe(false);
    enemy.visibleMask = 3;
    refreshFogHiddenIds(state, world, 0);
    expect(state.fogHiddenIds.has(enemy.id)).toBe(false);
    refreshFogHiddenIds(state, { fighters: world.fighters, config: { mode: 'theLucChien' } }, 0);
    expect(state.fogHiddenIds.size).toBe(0);
  });
});

describe('16ap projectile point visibility', () => {
  it('a fireball is hidden while its position is not visible and shown once it is', () => {
    const fb = createFireballFx();
    fb.spawn(new THREE.Vector3(0, 1, 0), 1, 0, 1, 1);
    const tgt = new THREE.Vector3(10, 1, 0);
    fb.update(0.2, undefined, () => tgt, () => {}, () => false);
    const ball = fb.group.children.find((c) => c.visible && c.name !== 'fireball-trail');
    expect(fb.group.children.some((c) => c.visible)).toBe(false);
    void ball;
    fb.update(0.2, undefined, () => tgt, () => {}, () => true);
    expect(fb.group.children.some((c) => c.visible)).toBe(true);
    fb.dispose();
  });

  it('skillFx arrow impact sparks are suppressed at an invisible point', () => {
    const fx = createSkillFx();
    let impacts = 0;
    fx.setImpactHandler(() => {
      impacts += 1;
    });
    const tgt = new THREE.Vector3(2, 1, 0);
    fx.spawnArrow(new THREE.Vector3(0, 1, 0), 1, 0, 0.05, 1);
    fx.update(0.2, () => tgt, () => false);
    expect(impacts).toBe(0);
    fx.spawnArrow(new THREE.Vector3(0, 1, 0), 1, 0, 0.05, 1);
    fx.update(0.2, () => tgt, () => true);
    expect(impacts).toBe(1);
    fx.dispose();
  });
});
