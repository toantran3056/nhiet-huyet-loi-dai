import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createAiController, type AiController } from '../ai';
import { createTamLoAiBrain, type TamLoAiBrain } from '../aiTamLo';
import {
  isTamLoRetreatClear,
  pickTamLoStealLurkSpot,
  shouldStartTamLoSteal,
  shouldStrikeTamLoSteal,
  TAM_LO_CAMP_H,
  tamLoStealRetreatPoint,
} from '../aiTamLoJungle';
import type { AiDifficulty } from '../flow';
import { pickTamLoEnemyWard, TAM_LO_WARD_PICK_RADIUS } from '../input';
import { TAM_LO_CAMERA_LIMITS, CAMERA_LIMITS } from '../camera';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import { buildTamLoRoster, createTamLoWorld, findFighter, hashWorld, recomputeTamLoVision, restoreWorld, snapshotWorld, step } from '../../sim';
import { BUFF_EYE_TICKS, JUNGLE_CAMP_I1, TAM_LO_JUNGLE_CAMPS, sec } from '../../sim/tamLo/jungle';
import { TAM_LO_HERO_VISION_RADIUS, TAM_LO_TICKS_PER_REAL_SEC, TAM_LO_VISION_INTERVAL_TICKS, type TamLoPoint } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../../sim/tamLo/nav';
import { getTamLoBushIndex, isActorVisibleToTeam, isTamLoMonsterVisibleNow } from '../../sim/tamLo/vision';
import { isTamLoWardGroundOk, tamLoWardTargetId } from '../../sim/tamLo/wards';
import { tamLoEyeBuffAlpha, tamLoTeamEyeTicks } from '../../render/arena/tamLoEyeBuff';
import { tamLoGroundHeight } from '../../render/arena/tamLoHeight';
import type { Command, FighterState, MonsterState, SimEvent, World } from '../../sim/types';

// 27: hand-built (<= 15s sim) checks: jungle monsters in the fog, enemy-ward picking with a real camera ray, the bots'
// last-hit steal, the Dã miêu buff markers. No AI-vs-AI.

const TPS = TAM_LO_TICKS_PER_REAL_SEC; // 48

/** Fighting world; only the fighters in `chars` stay alive (ids 0-4 Blue, 5-9 Red). Camps closed unless opened. */
function makeWorld(seed: number, chars: Readonly<Record<number, string>>, elapsed = 4000): World {
  const roster = buildTamLoRoster([], seed).map((slot) => (chars[slot.id] ? { ...slot, characterId: chars[slot.id]! } : slot));
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = elapsed;
  world.tamLo!.elapsedTicks = elapsed;
  world.minions.length = 0;
  for (const c of world.tamLo!.camps) c.respawnTicks = 1e9;
  const keep = new Set(Object.keys(chars).map(Number));
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.inv.gold = 0;
    if (!keep.has(f.id)) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  return world;
}

function place(f: FighterState, x: number, z: number, hpFrac = 1): void {
  f.x = x;
  f.z = z;
  f.hp = Math.round(f.maxHp * hpFrac);
  f.mp = f.maxMp;
  f.state = 'idle';
  f.moveTarget = null;
  f.targetId = null;
  f.autoAttack = false;
}

/** Nearest body-clear point to (x, z) outside bushes (ward ground too). */
function clearNear(x: number, z: number): TamLoPoint {
  for (let r = 0; r <= 8; r += 0.5) {
    for (let k = 0; k < 16; k += 1) {
      const a = (k * Math.PI) / 8;
      const px = Math.round((x + Math.cos(a) * r) * 10) / 10;
      const pz = Math.round((z + Math.sin(a) * r) * 10) / 10;
      if (isTamLoBodyClearAt(px, pz) && getTamLoBushIndex(px, pz) < 0 && isTamLoWardGroundOk(px, pz)) return { x: px, z: pz };
    }
  }
  throw new Error(`no clear point near ${x},${z}`);
}

const CAMP = (name: string): number => TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === name);

/** Open camp `idx` now (spawned on the next step). */
function openCamp(world: World, idx: number): MonsterState {
  world.tamLo!.camps[idx]!.respawnTicks = 1;
  step(world);
  const m = world.tamLo!.monsters.find((o) => o.camp === idx);
  if (!m) throw new Error(`camp ${idx} did not spawn`);
  return m;
}

describe('27 jungle monsters follow the fog', () => {
  it('a hero targeting Sơn tặc loses the target within 15 ticks once it walks out of sight; a monster hitting us stays seen', () => {
    const world = makeWorld(2701, { 0: 'kiemKhach' });
    const hero = findFighter(world, 0)!;
    const b = CAMP('B1');
    const c = TAM_LO_JUNGLE_CAMPS[b]!;
    const p = clearNear(c.x + 5, c.z);
    place(hero, p.x, p.z);
    const m = openCamp(world, b);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, m, 0)).toBe(true);
    step(world, [{ actor: hero.id, type: 'target', targetId: m.id, autoAttack: false }]);
    expect(hero.targetId).toBe(m.id);
    // teleport the hero far out of sight (> 16m hero vision; no allied unit / ward / tower sees the camp)
    const far = clearNear(c.x + 30, c.z + 22);
    hero.x = far.x;
    hero.z = far.z;
    let lostAt = -1;
    for (let i = 1; i <= 15; i += 1) {
      step(world);
      if (hero.targetId === null) {
        lostAt = i;
        break;
      }
    }
    expect(lostAt).toBeGreaterThan(0);
    expect(lostAt).toBeLessThanOrEqual(15);
    expect(isActorVisibleToTeam(world, m, 0)).toBe(false);
    expect(isActorVisibleToTeam(world, m, 1)).toBe(false);
    // the target command on a fogged monster is refused
    step(world, [{ actor: hero.id, type: 'target', targetId: m.id, autoAttack: true }]);
    expect(hero.targetId).toBeNull();
    // the monster swinging at our hero is seen even though we have no vision at its spot
    m.targetId = hero.id;
    expect(isTamLoMonsterVisibleNow(world, m, 0)).toBe(true);
    expect(isTamLoMonsterVisibleNow(world, m, 1)).toBe(false);
    recomputeTamLoVision(world);
    expect(m.visibleMask).toBe(1);
  });

  it('a lit Dã miêu den (eye buff) and an allied ward reveal monsters there', () => {
    const world = makeWorld(2702, { 0: 'kiemKhach', 5: 'kiemKhach' });
    const hero = findFighter(world, 0)!;
    place(hero, -60, -60);
    const red = findFighter(world, 5)!;
    place(red, 60, 60);
    const m = openCamp(world, JUNGLE_CAMP_I1);
    recomputeTamLoVision(world);
    expect(m.visibleMask & 1).toBe(0);
    hero.inv.eye1 = BUFF_EYE_TICKS;
    recomputeTamLoVision(world);
    expect(m.visibleMask & 1).toBe(1);
    expect(m.visibleMask & 2).toBe(0);
  });

  it('visibleMask survives clone / wire / hash', () => {
    const world = makeWorld(2703, { 0: 'kiemKhach' });
    const hero = findFighter(world, 0)!;
    const c = TAM_LO_JUNGLE_CAMPS[CAMP('B1')]!;
    const p = clearNear(c.x + 4, c.z);
    place(hero, p.x, p.z);
    const m = openCamp(world, CAMP('B1'));
    recomputeTamLoVision(world);
    expect(m.visibleMask).toBe(1);
    const snap = snapshotWorld(world);
    const roster = world.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const wire = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
    const restored = restoreWorld(decompressSnapshot(wire, world.config, roster));
    expect(restored.tamLo!.monsters.find((o) => o.id === m.id)!.visibleMask).toBe(1);
    expect(hashWorld(restored)).toBe(hashWorld(world));
    expect(restoreWorld(snap).tamLo!.monsters.find((o) => o.id === m.id)!.visibleMask).toBe(1);
    const h0 = hashWorld(world);
    m.visibleMask = 3;
    expect(hashWorld(world)).not.toBe(h0);
  });
});

describe('27 enemy ward pick (real camera ray)', () => {
  /** Camera as the match sets it up (Tam Lộ default pose, blue yaw) looking at (tx, tz). */
  function defaultCamera(tx: number, tz: number, pitchDeg: number = TAM_LO_CAMERA_LIMITS.defaultPitchDeg): THREE.PerspectiveCamera {
    const cam = new THREE.PerspectiveCamera(56, 1600 / 900, 0.2, 540);
    const yaw = -Math.PI / 2;
    const pr = THREE.MathUtils.degToRad(pitchDeg);
    const d = TAM_LO_CAMERA_LIMITS.defaultDistance;
    const ty = CAMERA_LIMITS.lowTargetY;
    cam.position.set(tx + d * Math.cos(pr) * Math.sin(yaw), ty + d * Math.sin(pr), tz + d * Math.cos(pr) * Math.cos(yaw));
    cam.lookAt(tx, ty, tz);
    cam.updateMatrixWorld();
    return cam;
  }
  function rayAt(cam: THREE.PerspectiveCamera, x: number, y: number, z: number, dxPx = 0, dyPx = 0): THREE.Ray {
    const v = new THREE.Vector3(x, y, z).project(cam);
    const ndc = new THREE.Vector2(v.x + (dxPx / 1600) * 2, v.y - (dyPx / 900) * 2);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, cam);
    return rc.ray.clone();
  }

  function wardWorld(): { world: World; wardId: number; wx: number; wz: number } {
    const world = makeWorld(2711, { 0: 'kiemKhach', 5: 'kiemKhach' });
    const hero = findFighter(world, 0)!;
    place(hero, -29, -11.5);
    const red = findFighter(world, 5)!;
    place(red, 60, 60);
    const w = clearNear(-33, -9);
    world.tamLo!.wards.push({ id: 7, teamId: 1, ownerId: red.id, x: w.x, z: w.z, expireTick: world.tick + 45 * TPS, hp: 3 });
    recomputeTamLoVision(world);
    return { world, wardId: tamLoWardTargetId({ id: 7 }), wx: w.x, wz: w.z };
  }

  it('the ray through any part of the drawn ward (base, eye, HP pips) picks it at several camera pitches', () => {
    expect(TAM_LO_WARD_PICK_RADIUS).toBeGreaterThanOrEqual(1.2);
    const { world, wardId, wx, wz } = wardWorld();
    const gy = tamLoGroundHeight(wx, wz);
    for (const pitch of [35, 45, TAM_LO_CAMERA_LIMITS.defaultPitchDeg, 70]) {
      const cam = defaultCamera(-29, -11.5, pitch);
      for (const h of [0.1, 0.6, 1.15, 1.85]) {
        expect(pickTamLoEnemyWard(world, 0, rayAt(cam, wx, gy + h, wz))).toBe(wardId);
      }
      // a few pixels beside the body still picks it; far away does not
      expect(pickTamLoEnemyWard(world, 0, rayAt(cam, wx, gy + 1.0, wz, 12, 0))).toBe(wardId);
      expect(pickTamLoEnemyWard(world, 0, rayAt(cam, wx, gy + 1.0, wz, 220, 0))).toBeNull();
    }
    // own team never picks its own ward; a ward out of the team's vision is not pickable
    const cam = defaultCamera(-29, -11.5);
    expect(pickTamLoEnemyWard(world, 1, rayAt(cam, wx, gy + 1, wz))).toBeNull();
    const hero = findFighter(world, 0)!;
    hero.x = 60;
    hero.z = -70;
    recomputeTamLoVision(world);
    expect(pickTamLoEnemyWard(world, 0, rayAt(cam, wx, gy + 1, wz))).toBeNull();
  });

  it('a picked ward target is accepted by the sim and three hits break it', () => {
    const { world, wardId } = wardWorld();
    const hero = findFighter(world, 0)!;
    step(world, [{ actor: hero.id, type: 'target', targetId: wardId, autoAttack: true }]);
    expect(hero.targetId).toBe(wardId);
    let hits = 0;
    for (let i = 0; i < 12 * TPS && world.tamLo!.wards.length > 0; i += 1) {
      const ev = step(world);
      hits += ev.filter((e) => e.type === 'proc' && e.procId === 'wardHit').length;
    }
    expect(world.tamLo!.wards.length).toBe(0);
    expect(hits).toBe(3);
  });
});

describe('27 bot last-hit steal (rình cướp)', () => {
  function brainFor(diff: AiDifficulty, seed: number, actorId: number): TamLoAiBrain {
    const base: AiController = createAiController(diff, seed, actorId);
    return createTamLoAiBrain({ difficulty: diff, actorId, seed, execCombat: (obs) => base.nextCommandsFromObs(obs), resetCombatState: () => {} });
  }

  /**
   * Viking (H) up at 18% HP, three Red heroes hitting it, our lone bot (Blue ninja) 13m away on our side. `blockHome`
   * puts a fourth Red hero on the bot's way home (no safe retreat).
   */
  function vikingSteal(diff: AiDifficulty, blockHome: boolean, botChar = 'ninja'): {
    world: World;
    brain: TamLoAiBrain;
    bot: FighterState;
    phases: Set<string>;
    botKilled: boolean;
    attacked: boolean;
    endDistFromPit: number;
    retreatDist0: number;
  } {
    const world = makeWorld(2721, { 1: botChar, 5: 'kiemKhach', 6: 'thietThuong', 7: 'quyenSu', 8: 'daoKhach' });
    const bot = findFighter(world, 1)!;
    const h = TAM_LO_JUNGLE_CAMPS[TAM_LO_CAMP_H]!;
    const m = openCamp(world, TAM_LO_CAMP_H);
    m.hp = Math.round(m.maxHp * 0.18);
    const home = tamLoStealRetreatPoint(world, { teamId: 0, x: h.x, z: h.z });
    const dx = home.x - h.x;
    const dz = home.z - h.z;
    const dl = Math.hypot(dx, dz);
    const bp = clearNear(h.x + (dx / dl) * 12.5, h.z + (dz / dl) * 12.5);
    place(bot, bp.x, bp.z);
    const reds = [5, 6, 7].map((id) => findFighter(world, id)!);
    reds.forEach((r, i) => {
      const a = Math.atan2(dz, dx) + Math.PI + (i - 1) * 0.9;
      const p = clearNear(h.x + Math.cos(a) * 2.5, h.z + Math.sin(a) * 2.5);
      place(r, p.x, p.z);
      r.inv.gold = 0;
    });
    const blocker = findFighter(world, 8)!;
    if (blockHome) {
      const p = clearNear(bp.x + (dx / dl) * 9, bp.z + (dz / dl) * 9);
      place(blocker, p.x, p.z);
    } else {
      blocker.hp = 0;
      blocker.state = 'dead';
      blocker.respawnTicks = 1e9;
    }
    recomputeTamLoVision(world);
    const brain = brainFor(diff, 2721, 1);
    const phases = new Set<string>();
    let botKilled = false;
    let attacked = false;
    const retreatDist0 = Math.hypot(home.x - bot.x, home.z - bot.z);
    for (let t = 0; t < 14 * TPS; t += 1) {
      const extra: Command[] = [];
      for (const r of reds) {
        if (r.hp > 0 && world.tamLo!.monsters.some((o) => o.id === m.id)) {
          if (r.targetId !== m.id || !r.autoAttack) extra.push({ actor: r.id, type: 'target', targetId: m.id, autoAttack: true });
        }
      }
      if (blockHome && blocker.hp > 0 && blocker.state === 'idle') extra.push({ actor: blocker.id, type: 'move', x: blocker.x, z: blocker.z });
      const cmds = brain.nextCommands(world);
      if (cmds.some((c) => c.type === 'target' && c.targetId === m.id)) attacked = true;
      const ev: SimEvent[] = step(world, [...extra, ...cmds]);
      brain.observeEvents(ev);
      for (const e of ev) if (e.type === 'death' && e.actor === m.id && e.killerId === bot.id) botKilled = true;
      phases.add(brain.getStealDebug!().phase);
      if (!world.tamLo!.monsters.some((o) => o.id === m.id) && t > 0 && phases.has('flee') && brain.getStealDebug!().phase === 'none') break;
    }
    return { world, brain, bot, phases, botKilled, attacked, endDistFromPit: Math.hypot(bot.x - h.x, bot.z - h.z), retreatDist0 };
  }

  it('(a) hard: 3 Red heroes on Viking, our lone bot lurks, takes the last hit and runs home', () => {
    const r = vikingSteal('hard', false);
    const dbg = r.brain.getStealDebug!();
    console.log(`27-steal-a phases=${[...r.phases].join(',')} killed=${r.botKilled} reason=${dbg.reason} endDist=${r.endDistFromPit.toFixed(1)}`);
    expect(r.phases.has('lurk')).toBe(true);
    expect(r.phases.has('strike')).toBe(true);
    expect(r.botKilled).toBe(true);
    expect(dbg.stolen.length).toBe(1);
    expect(r.phases.has('flee')).toBe(true);
    // ran away from the pit afterwards
    expect(r.endDistFromPit).toBeGreaterThan(14);
  });

  it('(b) no safe way home (an enemy on the path): the bot never dives in', () => {
    const r = vikingSteal('hard', true);
    expect(r.phases.has('strike')).toBe(false);
    expect(r.botKilled).toBe(false);
    expect(r.attacked).toBe(false);
  });

  it('(c) easy never steals', () => {
    const r = vikingSteal('easy', false);
    expect(r.phases.has('lurk')).toBe(false);
    expect(r.phases.has('strike')).toBe(false);
    expect(r.botKilled).toBe(false);
  });

  it('pure rules: outnumbered + healthy + clear way home; strike on HP at arrival; lurk ring', () => {
    const base = { enemiesNear: 3, alliesReach: 1, selfHpFrac: 0.8, distToMonster: 12, retreatClear: true };
    expect(shouldStartTamLoSteal(base)).toBe(true);
    expect(shouldStartTamLoSteal({ ...base, enemiesNear: 1 })).toBe(false); // a fair fight: contest normally
    expect(shouldStartTamLoSteal({ ...base, selfHpFrac: 0.3 })).toBe(false);
    expect(shouldStartTamLoSteal({ ...base, retreatClear: false })).toBe(false);
    expect(shouldStartTamLoSteal({ ...base, distToMonster: 15 })).toBe(false);
    expect(shouldStrikeTamLoSteal(1000, 10, 50, 600)).toBe(true); // 1000 - 500 <= 600
    expect(shouldStrikeTamLoSteal(1000, 2, 50, 600)).toBe(false);
    expect(isTamLoRetreatClear(0, 0, { x: 30, z: 0 }, [{ x: -5, z: 0 }])).toBe(true);
    expect(isTamLoRetreatClear(0, 0, { x: 30, z: 0 }, [{ x: 10, z: 2 }])).toBe(false);
    const spot = pickTamLoStealLurkSpot(0, -20, { x: 0, z: -35 }, { x: 0, z: -60 }, [], TAM_LO_HERO_VISION_RADIUS, () => true)!;
    const d = Math.hypot(spot.x - 0, spot.z + 20);
    expect(d).toBeGreaterThanOrEqual(8 - 1e-6);
    expect(d).toBeLessThanOrEqual(11 + 1e-6);
    expect(spot.z).toBeLessThan(-20); // home side
  });
});

describe('27 Dã miêu buff markers', () => {
  it('own team only, fading over the last 5s', () => {
    const world = makeWorld(2731, { 0: 'kiemKhach', 5: 'kiemKhach' });
    findFighter(world, 0)!.inv.eye1 = BUFF_EYE_TICKS;
    expect(tamLoTeamEyeTicks(world, 0, 1)).toBe(BUFF_EYE_TICKS);
    expect(tamLoTeamEyeTicks(world, 1, 1)).toBe(0);
    expect(tamLoTeamEyeTicks(world, 0, 2)).toBe(0);
    expect(tamLoEyeBuffAlpha(BUFF_EYE_TICKS)).toBe(1);
    expect(tamLoEyeBuffAlpha(sec(5))).toBeCloseTo(1, 5);
    expect(tamLoEyeBuffAlpha(sec(2.5))).toBeCloseTo(0.5, 2);
    expect(tamLoEyeBuffAlpha(0)).toBe(0);
    expect(TAM_LO_VISION_INTERVAL_TICKS).toBeLessThanOrEqual(15);
  });
});
