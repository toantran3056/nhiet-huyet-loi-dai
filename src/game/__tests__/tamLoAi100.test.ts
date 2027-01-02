// 100: hard bots no longer stand idle next to a wave / an exposed hero just outside the enemy tower ring, and spend their
// free F1 instead of basic attacks; big arrow coloured by team.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { recomputeTamLoVision, step, type FighterState, type World } from '../../sim';
import { createBigArrowFx } from '../../render/vfx/bigArrowFx';
import { createAiController } from '../ai';
import { assignTamLoTeamRoles, dropCastNudges, preferTamLoSpamF1 } from '../aiTamLo';
import { addMinion33, makeWorld33, place33, runScenario33, TPS } from './tamLoAi33.harness';

const POOL = ['thietThuong', 'kiemKhach', 'cungThu', 'ninja', 'quyenSu', 'daoKhach', 'daiPhu', 'bachPhong'];

/** World whose first blue heroes are `heroes`, the first one holding the top lane; the other three wait at mid. */
function topLaneWorld(heroes: readonly string[]): { w: World; blue: FighterState[]; red: FighterState } {
  const pool = POOL.filter((c) => !heroes.includes(c));
  for (let k = 0; k < 60; k += 1) {
    const a = k % pool.length;
    const rest = [...pool.slice(a), ...pool.slice(0, a)];
    if (k >= pool.length) rest.reverse();
    const w = makeWorld33(5, [...heroes, ...rest].slice(0, 5), ['daiPhu'], 285, false);
    const blue = w.fighters.filter((f) => f.teamId === 0);
    if (assignTamLoTeamRoles(w, 0).roles.get(blue[0]!.id) !== 'top') continue;
    blue.slice(heroes.length).forEach((f, i) => {
      f.level = 2;
      f.hp = f.maxHp;
      f.state = 'idle';
      f.respawnTicks = 0;
      place33(f, -20 + i * 3, -20);
    });
    return { w, blue: blue.slice(0, heroes.length), red: w.fighters.find((f) => f.teamId === 1 && f.hp > 0)! };
  }
  throw new Error('no roster gives ' + heroes[0] + ' the top lane');
}

describe('100: hard bots near the enemy tower ring', () => {
  for (const hero of ['thietThuong', 'quyenSu']) {
    it(`${hero} at 70% HP hits the wave in front of it (outside the tower ring) within 4s and keeps at it`, () => {
      const { w, blue, red } = topLaneWorld([hero]);
      const me = blue[0]!;
      red.hp = 0;
      red.state = 'dead';
      red.respawnTicks = 1e9;
      me.level = 5;
      me.hp = me.maxHp * 0.7;
      place33(me, -33, 64);
      for (let i = 0; i < 4; i += 1) addMinion33(w, i < 2 ? 'melee' : 'ranged', 'top', 1, -23 + i, 63 + i * 1.3);
      for (let i = 0; i < 2; i += 1) addMinion33(w, 'melee', 'top', 0, -25 - i * 1.2, 65 + i);
      recomputeTamLoVision(w);
      const tr = runScenario33({ world: w, driven: [me.id], humanId: -1, ticks: 9 * TPS }, 5, false).traces.get(me.id)!;
      expect(tr.minionHits[0] ?? Infinity).toBeLessThan(4 * TPS);
      expect(tr.minionHits.length).toBeGreaterThanOrEqual(3);
    });
  }

  it('Thương Khách + Cung Thủ attack a lone Đại Phu standing 13m from its tower, without basic attacks', () => {
    const { w, blue, red } = topLaneWorld(['thietThuong', 'cungThu']);
    const [spear, archer] = blue as [FighterState, FighterState];
    spear.level = 5;
    archer.level = 4;
    red.level = 2;
    for (const f of [spear, archer, red]) f.hp = f.maxHp;
    spear.hp = spear.maxHp * 0.7;
    place33(spear, -30, 64);
    place33(archer, -33, 66);
    place33(red, -22, 63);
    for (let i = 0; i < 5; i += 1) addMinion33(w, 'melee', 'top', 0, -26 - i * 1.2, 65 + (i % 2));
    recomputeTamLoVision(w);
    const ais = [spear, archer].map((f) => createAiController('hard', 7 + f.id, f.id));
    let firstHit = Infinity;
    let normals = 0;
    for (let t = 0; t < 8 * TPS && red.hp > 0; t += 1) {
      const ev = step(w, ais.flatMap((a) => a.nextCommands(w)));
      for (const a of ais) a.observeEvents?.(ev);
      for (const e of ev) {
        if (e.type !== 'hit' || (e.actor !== spear.id && e.actor !== archer.id)) continue;
        if (e.targetId === red.id) firstHit = Math.min(firstHit, t);
        if (e.skillId === 'normal') normals += 1;
      }
    }
    expect(firstHit).toBeLessThan(5 * TPS);
    expect(normals).toBe(0);
  });
});

describe('100: F1 instead of basic attacks', () => {
  it('swaps a basic attack for the F1 when ready, waits when it is nearly back, keeps it otherwise', () => {
    const w = makeWorld33(3, ['thietThuong', 'kiemKhach'], ['daoKhach'], 285, false);
    const spear = w.fighters.find((f) => f.characterId === 'thietThuong')!;
    const sword = w.fighters.find((f) => f.characterId === 'kiemKhach')!;
    const normal = { actor: spear.id, type: 'skill', skillId: 'normal' } as const;
    spear.mp = spear.maxMp;
    spear.cooldowns = {};
    expect(preferTamLoSpamF1(spear, [normal])).toEqual([{ ...normal, skillId: 'phongLoi' }]);
    spear.cooldowns = { phongLoi: 21 };
    expect(preferTamLoSpamF1(spear, [normal])).toEqual([]);
    spear.cooldowns = { phongLoi: 45 };
    expect(preferTamLoSpamF1(spear, [normal])).toEqual([normal]);
    spear.cooldowns = {};
    spear.mp = 5;
    expect(preferTamLoSpamF1(spear, [normal])).toEqual([normal]);
    const other = { ...normal, actor: sword.id };
    expect(preferTamLoSpamF1(sword, [other])).toEqual([other]);
  });
});

describe('100: attacks are not cancelled by tiny steps', () => {
  it('a 0.3m move is dropped during a cast, a real move is kept, and both are kept when not casting', () => {
    const w = makeWorld33(3, ['cungThu'], ['daoKhach'], 285, false);
    const me = w.fighters[0]!;
    const nudge = { actor: me.id, type: 'move', x: me.x + 0.3, z: me.z } as const;
    const walk = { actor: me.id, type: 'move', x: me.x + 3, z: me.z } as const;
    expect(dropCastNudges(me, [nudge, walk])).toEqual([nudge, walk]);
    me.cast = { skillId: 'lienTien', targetId: 1, tick: 2, committed: false, procs: [], variant: 0 };
    expect(dropCastNudges(me, [nudge, walk])).toEqual([walk]);
  });
});

describe('100: big arrow colour by team', () => {
  it('blue and red arrows use different materials', () => {
    const w = makeWorld33(3, ['cungThu'], ['cungThu'], 285, false);
    const base = { ownerId: 0, x: 0, z: 0, dx: 1, dz: 0, speed: 14, baseDamage: 1, bonus: 0, atkMult: 1, spawnX: 0, spawnZ: 0, ageTicks: 20 };
    w.bigArrows = [
      { ...base, id: 1, teamId: 0 },
      { ...base, id: 2, teamId: 1, z: 5 },
      { ...base, id: 3, teamId: 0, z: 9 },
    ];
    const fx = createBigArrowFx();
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(-10, 15, 0);
    fx.update(w, 1, 0.016, cam, null, null, null);
    const mats = fx.group.children
      .filter((c): c is THREE.Mesh => c instanceof THREE.Mesh && c.visible && c.geometry instanceof THREE.PlaneGeometry)
      .sort((a, b) => a.position.z - b.position.z)
      .map((m) => m.material);
    expect(mats).toHaveLength(3);
    expect(mats[0]).toBe(mats[2]);
    expect(mats[0]).not.toBe(mats[1]);
    fx.dispose();
  });
});
