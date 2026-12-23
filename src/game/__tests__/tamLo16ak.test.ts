import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createMatchPresenter, type FighterPoseSample, TAM_LO_CORPSE_DIM_ALPHA } from '../presenter';
import {
  createBackWeaponArray,
  createCharacterAnimController,
  createCharacterRig,
  createLongNguyetKich,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../../render';
import { createTamLoWorld, recomputeTamLoVision, step } from '../../sim';
import { finalizeFighterDeath } from '../../sim/combat';
import { recordTamLoAssist } from '../../sim/tamLo/levels';
import type { SimEvent, World } from '../../sim/types';
import {
  TAM_LO_MULTIKILL_WINDOW_TICKS,
  createTamLoFeedTracker,
} from '../../ui/tamLoKillFeed';

class StubTarget {
  listeners = new Map<string, Set<(e: unknown) => void>>();
  location = { search: '', href: 'http://localhost/' };
  addEventListener(type: string, fn: (e: unknown) => void): void {
    let s = this.listeners.get(type);
    if (!s) {
      s = new Set();
      this.listeners.set(type, s);
    }
    s.add(fn);
  }
  removeEventListener(type: string, fn: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatch(type: string, ev: Record<string, unknown> = {}): void {
    const full = {
      type,
      preventDefault() {},
      stopPropagation() {},
      ...ev,
    };
    for (const fn of this.listeners.get(type) ?? []) {
      fn(full);
    }
  }
}

class StubEl extends StubTarget {
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  children: StubEl[] = [];
  width = 180;
  height = 180;
  rect = { left: 0, top: 0, width: 1280, height: 720 };
  constructor(readonly tagName = 'div') {
    super();
  }
  appendChild(c: StubEl): StubEl {
    this.children.push(c);
    return c;
  }
  remove(): void {}
  getBoundingClientRect() {
    return this.rect;
  }
  getContext() {
    const noop = () => undefined;
    const grad = () => ({ addColorStop: noop });
    return {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: '',
      textBaseline: '',
      globalAlpha: 1,
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: noop,
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
        width: w,
        height: h,
      }),
      clearRect: noop,
      fillRect: noop,
      strokeRect: noop,
      fillText: noop,
      strokeText: noop,
      beginPath: noop,
      closePath: noop,
      moveTo: noop,
      lineTo: noop,
      quadraticCurveTo: noop,
      bezierCurveTo: noop,
      arc: noop,
      rect: noop,
      fill: noop,
      stroke: noop,
      save: noop,
      restore: noop,
      translate: noop,
      rotate: noop,
      scale: noop,
      clip: noop,
      setLineDash: noop,
      drawImage: noop,
      createLinearGradient: grad,
      createRadialGradient: grad,
    };
  }
}

function installDomStub(): () => void {
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevDoc = (globalThis as { document?: unknown }).document;
  const win = new StubTarget();
  const doc = {
    createElement: (tag: string) => new StubEl(tag),
    body: new StubEl('body'),
  };
  (globalThis as { window: unknown }).window = win;
  (globalThis as { document: unknown }).document = doc;
  return () => {
    (globalThis as { window?: unknown }).window = prevWin;
    (globalThis as { document?: unknown }).document = prevDoc;
  };
}


function createMiniModel(variant: 'azure' | 'crimson' = 'azure'): CharacterModelHandle {
  const rig = createCharacterRig();
  const texData = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  texData.needsUpdate = true;
  const textures: CharacterTextureBundle = { envMap: texData, dispose: () => texData.dispose() };
  const headGeo = new THREE.ConeGeometry(0.03, 1.0, 4);
  const pomGeo = new THREE.ConeGeometry(0.03, 0.2, 4);
  const headMat = new THREE.MeshStandardMaterial({ color: variant === 'azure' ? 0x3b82f6 : 0xef4444 });
  const pomMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const assets: WeaponMeshAssets = {
    headGeometry: headGeo,
    headMaterial: headMat,
    pommelGeometry: pomGeo,
    pommelMaterial: pomMat,
  };
  const weapon = createLongNguyetKich(rig, textures, assets);
  const backWeapons = createBackWeaponArray(rig, textures, assets, variant);
  const group = new THREE.Group();
  group.add(rig.rootBone);
  const bodyMesh = new THREE.SkinnedMesh(
    new THREE.BoxGeometry(0.3, 1.0, 0.3),
    new THREE.MeshStandardMaterial({ color: variant === 'azure' ? 0x3b82f6 : 0xef4444 })
  );
  bodyMesh.name = 'mini-body';
  bodyMesh.bind(rig.skeleton, new THREE.Matrix4());
  group.add(bodyMesh);
  return {
    group,
    variant,
    rig,
    weapon,
    backWeapons,
    weaponTip: weapon.weaponTip,
    stats: {
      drawCalls: 9,
      solidDrawCalls: 9,
      outlineDrawCalls: 0,
      triangles: 100,
      solidTriangles: 100,
      outlineTriangles: 0,
      boneCount: rig.bones.length,
      generationMs: 0,
    },
    dispose: () => {
      bodyMesh.geometry.dispose();
      (bodyMesh.material as THREE.Material).dispose();
      weapon.dispose();
      backWeapons.dispose();
      headGeo.dispose();
      pomGeo.dispose();
      headMat.dispose();
      pomMat.dispose();
      textures.dispose();
      rig.skeleton.dispose();
    },
  };
}

function killHero(world: World, victimId: number, killerId: number): SimEvent[] {
  const victim = world.fighters.find((f) => f.id === victimId)!;
  victim.hp = 0;
  const evs: SimEvent[] = [];
  finalizeFighterDeath(world, victim, killerId, evs);
  return evs;
}

describe('16ak Tam Lộ: corpses of other fighters stay until respawn', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  const setup = () => {
    const restoreDom = installDomStub();
    cleanups.push(restoreDom);
    const world = createTamLoWorld({ seed: 33 });
    world.phase = 'fighting';
    const scene = new THREE.Scene();
    const models = world.fighters.map((f) => createMiniModel(f.teamId === 0 ? 'azure' : 'crimson'));
    const ctrls = models.map((m) => createCharacterAnimController(m));
    const presenter = createMatchPresenter(models, ctrls, world.fighters, {
      scene,
      localPlayerId: 0,
      skipTamLoAssetFetch: true,
    });
    cleanups.push(() => {
      presenter.dispose();
      ctrls.forEach((c) => c.dispose());
      models.forEach((m) => m.dispose());
    });
    const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 380);
    cam.position.set(-14, 18, 0);
    cam.lookAt(0, 0.85, 0);
    cam.updateMatrixWorld();
    const run = (seconds: number): void => {
      for (let i = 0; i < Math.round(seconds * 10); i += 1) {
        const poses: FighterPoseSample[] = world.fighters.map((f) => ({ x: f.x, z: f.z, facing: f.facing }));
        presenter.update(world, poses, poses, 1, 0.1, cam);
      }
    };
    return { world, models, ctrls, presenter, run };
  };

  it('a dead teammate and a dead visible enemy play the death clip and lie there (no vanish after 3.4s), then show again on respawn', () => {
    const { world, models, ctrls, presenter, run } = setup();
    const hero0 = world.fighters[0]!;
    const mate = world.fighters[1]!;
    const enemy = world.fighters[5]!;
    hero0.x = 0;
    hero0.z = 0;
    mate.x = 3;
    mate.z = 0;
    enemy.x = 8;
    enemy.z = 0; // inside the hero's vision radius
    recomputeTamLoVision(world);
    run(0.3);
    expect(models[1]!.group.visible).toBe(true);
    expect(models[5]!.group.visible).toBe(true);

    const evs = [...killHero(world, mate.id, enemy.id), ...killHero(world, enemy.id, hero0.id)];
    presenter.onTickEvents(evs, world);
    recomputeTamLoVision(world); // the sim clears a dead unit's visibility mask: the corpse must still be drawn
    run(0.5);
    expect(ctrls[1]!.currentAnim).toBe('death');
    expect(ctrls[5]!.currentAnim).toBe('death');
    expect(models[1]!.group.visible).toBe(true);
    expect(models[5]!.group.visible).toBe(true);

    run(4); // past the old 3.4s fade-out: still lying there, slightly dimmed
    expect(models[1]!.group.visible).toBe(true);
    expect(models[5]!.group.visible).toBe(true);
    const mat = (models[5]!.group.getObjectByName('mini-body') as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
    expect(mat.opacity).toBeCloseTo(TAM_LO_CORPSE_DIM_ALPHA, 5);

    run(6); // 10.5s in total: a Tam Lộ respawn (5-15s) is not over yet
    expect(models[1]!.group.visible).toBe(true);

    // Respawn at the fountain: back to idle, full opacity.
    mate.state = 'idle';
    mate.hp = mate.maxHp;
    run(0.3);
    expect(mat.opacity).toBeCloseTo(TAM_LO_CORPSE_DIM_ALPHA, 5); // enemy corpse unchanged
    const mateMat = (models[1]!.group.getObjectByName('mini-body') as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
    expect(mateMat.opacity).toBe(1);
    expect(ctrls[1]!.currentAnim).not.toBe('death');
  });

  it('48: a hero outside the picture is not drawn nor posed, and comes back with a full pose', () => {
    const { world, models, ctrls, run } = setup();
    const mate = world.fighters[1]!;
    const rightArm = (): number[] => models[1]!.rig.boneMap.upperArm_R.quaternion.toArray();
    mate.x = 3;
    mate.z = 0;
    run(0.5);
    expect(models[1]!.group.visible).toBe(true);
    const seen = rightArm();

    mate.x = -60; // far behind the camera
    run(0.5);
    expect(models[1]!.group.visible).toBe(false);
    expect(ctrls[1]!.setPosed(false)).toBe(false); // already off
    const time = ctrls[1]!.currentTick;
    run(0.3);
    expect(ctrls[1]!.currentTick).not.toBe(time); // the clip keeps running

    mate.x = 3;
    run(0.5);
    expect(models[1]!.group.visible).toBe(true);
    rightArm().forEach((v, k) => expect(Math.abs(v - seen[k]!)).toBeLessThan(0.2));
  });

  it('a dead enemy lying outside the team vision is not drawn', () => {
    const { world, models, presenter, run } = setup();
    const hero0 = world.fighters[0]!;
    const enemy = world.fighters[5]!;
    hero0.x = 0;
    hero0.z = 0;
    enemy.x = 40;
    enemy.z = 40;
    recomputeTamLoVision(world);
    presenter.onTickEvents(killHero(world, enemy.id, 6), world);
    recomputeTamLoVision(world);
    run(0.5);
    expect(models[5]!.group.visible).toBe(false);
  });
});

describe('16ak Tam Lộ kill feed + announcements', () => {
  const mkWorld = (): World => {
    const world = createTamLoWorld({ seed: 44 });
    world.phase = 'fighting';
    return world;
  };
  const death = (tick: number, actor: number, killerId: number | null, assists?: number[]): SimEvent => ({
    type: 'death',
    tick,
    actor,
    killerId,
    ...(assists ? { assists } : {}),
  });
  const keys = (u: { announcements: { key: string }[] }): string[] => u.announcements.map((a) => a.key);

  it('adds a row with the right killer / victim / assist count and Khai Huyết on the first hero kill only', () => {
    const world = mkWorld();
    const tr = createTamLoFeedTracker();
    const a = tr.process([death(100, 5, 0, [1, 2])], world, 0);
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0]).toMatchObject({
      kind: 'kill',
      killerId: 0,
      killerIcon: 'hero',
      killerName: world.fighters[0]!.name,
      killerTeam: 0,
      victimId: 5,
      victimName: world.fighters[5]!.name,
      victimTeam: 1,
      assists: 2,
    });
    expect(keys(a)).toEqual(['tamLo.announce.firstBlood']);
    const b = tr.process([death(5000, 6, 1)], world, 0);
    expect(keys(b)).not.toContain('tamLo.announce.firstBlood');
  });

  it('Song / Tam / Tứ / Ngũ Sát chain within 10s and reset after the window or the killer dying', () => {
    const world = mkWorld();
    const tr = createTamLoFeedTracker();
    const names: string[][] = [];
    let t0 = 1000;
    for (let i = 0; i < 5; i += 1) {
      names.push(keys(tr.process([death(t0 + i * 200, 5 + i, 0)], world, 0)));
    }
    expect(names[0]).toEqual(['tamLo.announce.firstBlood']);
    expect(names[1]).toEqual(['tamLo.announce.multi2']);
    expect(names[2]).toEqual(['tamLo.announce.multi3', 'tamLo.announce.streak3']);
    expect(names[3]).toEqual(['tamLo.announce.multi4']);
    expect(names[4]).toEqual(['tamLo.announce.multi5', 'tamLo.announce.streak5']);
    // 10s+ later: a fresh chain (no multi-kill text), streak keeps counting.
    t0 += 4 * 200 + TAM_LO_MULTIKILL_WINDOW_TICKS + 1;
    expect(keys(tr.process([death(t0, 5, 0)], world, 0))).toEqual([]);
    // 8-kill streak on the 8th hero kill (kills 6, 7 above... this is #6; #7 within window = Song Sát; #8 -> streak8).
    expect(keys(tr.process([death(t0 + 100, 6, 0)], world, 0))).toEqual(['tamLo.announce.multi2']);
    expect(keys(tr.process([death(t0 + 200, 7, 0)], world, 0))).toEqual(['tamLo.announce.multi3', 'tamLo.announce.streak8']);
  });

  it('Chặn Đứng Chuỗi Hạ when a hero with >= 3 kills is killed by an enemy hero; streak resets when killed', () => {
    const world = mkWorld();
    const tr = createTamLoFeedTracker();
    for (let i = 0; i < 3; i += 1) tr.process([death(100 + i * 1000, 5 + i, 0)], world, 0);
    const u = tr.process([death(9000, 0, 6)], world, 0);
    expect(keys(u)).toEqual(['tamLo.announce.shutdown']);
    // Hero 0 died: the next kill is a plain kill again (streak 1).
    expect(keys(tr.process([death(20000, 7, 0)], world, 0))).toEqual([]);
  });

  it('tower / minion killers show "Tháp canh" / "Lính" rows without crediting a hero', () => {
    const world = mkWorld();
    const tr = createTamLoFeedTracker();
    const tower = world.structures.find((s) => s.teamId === 1 && s.structureKind === 'tower')!;
    const u = tr.process([death(10, 0, tower.id), death(11, 1, 1234)], world, 0);
    expect(u.rows[0]).toMatchObject({ kind: 'kill', killerIcon: 'tower', killerTeam: 1, victimId: 0, assists: 0 });
    expect(u.rows[1]).toMatchObject({ kind: 'kill', killerIcon: 'minion', killerTeam: 1, victimId: 1 });
    expect(u.announcements).toEqual([]);
  });

  it('structure rows and tower announcements depend on the local team', () => {
    const world = mkWorld();
    const tr = createTamLoFeedTracker();
    const enemyTower = world.structures.find((s) => s.teamId === 1 && s.structureKind === 'tower' && s.tier === 'outer' && s.lane === 'top')!;
    const ownTower = world.structures.find((s) => s.teamId === 0 && s.structureKind === 'tower')!;
    const nexus = world.structures.find((s) => s.structureKind === 'nexus')!;
    const u = tr.process([death(1, enemyTower.id, 0), death(2, ownTower.id, 5), death(3, nexus.id, 0)], world, 0);
    expect(u.rows).toEqual([
      { kind: 'structure', teamId: 0, structureTier: 'outer', lane: 'top', structureKey: 'structure:outer:1' },
      { kind: 'structure', teamId: 1, structureTier: ownTower.tier, lane: ownTower.lane, structureKey: `structure:${ownTower.tier}:0` },
    ]);
    expect(keys(u)).toEqual(['tamLo.announce.towerTaken', 'tamLo.announce.towerLost']);
  });

  it('a real sim kill carries assists into the feed row', () => {
    const world = mkWorld();
    const victim = world.fighters[5]!;
    const killer = world.fighters[0]!;
    const helper = world.fighters[1]!;
    for (const f of [killer, helper]) {
      f.x = victim.x + 2;
      f.z = victim.z;
    }
    recordTamLoAssist(world, helper, victim);
    step(world);
    const evs = killHero(world, victim.id, killer.id);
    const death0 = evs.find((e) => e.type === 'death');
    expect(death0 && death0.type === 'death' ? death0.assists : null).toEqual([helper.id]);
    const u = createTamLoFeedTracker().process(evs, world, 0);
    expect(u.rows[0]).toMatchObject({ kind: 'kill', killerId: killer.id, victimId: victim.id, assists: 1 });
    expect(killer.level).toBeGreaterThanOrEqual(1);
    expect(killer.xp).toBeGreaterThan(0);
  });
});
