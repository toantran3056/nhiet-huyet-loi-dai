import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  TAM_LO_CAMERA_LIMITS,
  computeCameraGroundFrustumMetrics,
  createOrbitCamera,
} from '../camera';
import { createMatchInput, selectNextEnemyTarget } from '../input';
import { createMatchPresenter, type FighterPoseSample } from '../presenter';
import { createTamLoArena } from '../../render/arena/tamLoArena';
import { createTamLoEntities } from '../../render/arena/tamLoEntities';
import {
  TAM_LO_FOG_GRID_SIZE,
  fillTamLoFogField,
} from '../../render/arena/tamLoFog';
import {
  createBackWeaponArray,
  createCharacterAnimController,
  createCharacterRig,
  createLongNguyetKich,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../../render';
import { createCombatOverlayState, syncNametagPoolState } from '../../render/vfx/combatOverlay';
import { createTamLoMinimap } from '../../ui';
import {
  createTamLoWorld,
  recomputeTamLoVision,
  TAM_LO_BUSHES,
  TAM_LO_HERO_VISION_RADIUS,
  TAM_LO_MINION_ID_BASE,
} from '../../sim';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import type { ArenaTextureSet } from '../../render/materials';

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

function makeStubArenaTextures(): ArenaTextureSet {
  const tex = () => {
    const t = new THREE.DataTexture(new Uint8Array([180, 180, 180, 255]), 1, 1);
    t.needsUpdate = true;
    return t as unknown as THREE.CanvasTexture;
  };
  const bundle = (key: ArenaTextureSet['stone']['key']) => ({
    key,
    map: tex(),
    normalMap: tex(),
    aoMap: tex(),
    emissiveMap: tex(),
  });
  return {
    stone: bundle('courtyard'),
    medallion: bundle('medallion'),
    roofTile: bundle('roofTile'),
    eaveTile: bundle('eaveTile'),
    plaster: bundle('plaster'),
    crimsonColumn: bundle('crimsonColumn'),
    crimsonLacquer: bundle('crimsonLacquer'),
    wood: bundle('wood'),
    window: bundle('window'),
    door: bundle('door'),
    awning: bundle('awning'),
    banner: bundle('banner'),
    carvedStone: bundle('stone'),
    bronze: bundle('bronze'),
    plaque: bundle('plaque'),
    lantern: bundle('lantern'),
    pine: bundle('pine'),
    snow: bundle('snow'),
    dispose: () => undefined,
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

describe('16ah Tam Lộ fog render, unit hiding, minimap fog & camera locks', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it('tamLoFog marks home vision, darkens fog & unoccupied bushes, and lights occupied bushes; arena builds 18 bushes', () => {
    const restoreDom = installDomStub();
    cleanups.push(restoreDom);

    const world = createTamLoWorld({ seed: 11 });
    world.phase = 'fighting';
    const bush = TAM_LO_BUSHES[0]!;
    const hero0 = world.fighters[0]!;
    hero0.x = bush.circles[0]!.x - 8;
    hero0.z = bush.circles[0]!.z;
    recomputeTamLoVision(world);

    const field = new Uint8Array(TAM_LO_FOG_GRID_SIZE * TAM_LO_FOG_GRID_SIZE);
    fillTamLoFogField(world, 0, field, TAM_LO_FOG_GRID_SIZE);

    const sampleAt = (wx: number, wz: number): number => {
      const gx = Math.min(TAM_LO_FOG_GRID_SIZE - 1, Math.max(0, Math.floor(((wx + 80) / 160) * TAM_LO_FOG_GRID_SIZE)));
      const gz = Math.min(TAM_LO_FOG_GRID_SIZE - 1, Math.max(0, Math.floor(((wz + 80) / 160) * TAM_LO_FOG_GRID_SIZE)));
      return field[gz * TAM_LO_FOG_GRID_SIZE + gx]!;
    };

    expect(sampleAt(-74, -74)).toBe(255); // home fountain lit
    expect(sampleAt(66, 66)).toBe(0); // enemy base in fog
    expect(sampleAt(bush.circles[0]!.x, bush.circles[0]!.z)).toBe(0); // bush unoccupied -> dark

    hero0.x = bush.circles[0]!.x;
    hero0.z = bush.circles[0]!.z;
    fillTamLoFogField(world, 0, field, TAM_LO_FOG_GRID_SIZE);
    expect(sampleAt(bush.circles[0]!.x, bush.circles[0]!.z)).toBe(255); // hero in bush -> bush lit!

    const arena = createTamLoArena(makeStubArenaTextures(), new THREE.Vector3(1, 2, 1));
    cleanups.push(() => arena.dispose());
    expect(arena.group.getObjectByName('tam-lo-bushes-solid')).toBeDefined();
    expect(arena.group.getObjectByName('tam-lo-bushes-faded')).toBeDefined();
  });

  it('hides invisible enemy minions & heroes (plus nametags), keeps ally translucent in bush, and updates minimap visibility', () => {
    const restoreDom = installDomStub();
    cleanups.push(restoreDom);

    const world = createTamLoWorld({ seed: 22 });
    world.phase = 'fighting';
    const hero0 = world.fighters[0]!;
    const hero5 = world.fighters[5]!;
    const bush = TAM_LO_BUSHES[0]!;

    hero0.x = 0;
    hero0.z = 0;
    hero5.x = 40;
    hero5.z = 40; // out of team 0 vision

    const visibleEnemyMinion = createTamLoMinion(TAM_LO_MINION_ID_BASE + 1, 'melee', 'mid', 1, 4, 4, 0, 0);
    const hiddenEnemyMinion = createTamLoMinion(TAM_LO_MINION_ID_BASE + 2, 'ranged', 'mid', 1, 50, 50, 0, 0);
    world.minions.push(visibleEnemyMinion, hiddenEnemyMinion);
    recomputeTamLoVision(world);

    const scene = new THREE.Scene();
    const arena = createTamLoArena(makeStubArenaTextures(), new THREE.Vector3(1, 2, 1));
    scene.add(arena.group);
    cleanups.push(() => arena.dispose());

    const tamLoEntities = createTamLoEntities(scene, world, { localPlayerId: 0, skipAssetFetch: true });
    cleanups.push(() => tamLoEntities.dispose());

    const models = world.fighters.map((f) => createMiniModel(f.teamId === 0 ? 'azure' : 'crimson'));
    const ctrls = models.map((m) => createCharacterAnimController(m));
    const presenter = createMatchPresenter(models, ctrls, world.fighters, {
      scene,
      localPlayerId: 0,
      tamLoEntities,
      skipTamLoAssetFetch: true,
    });
    cleanups.push(() => {
      presenter.dispose();
      ctrls.forEach((c) => c.dispose());
      models.forEach((m) => m.dispose());
    });

    const poses: FighterPoseSample[] = world.fighters.map((f) => ({ x: f.x, z: f.z, facing: f.facing }));
    const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 380);
    cam.position.set(-14, 18, 0);
    cam.lookAt(0, 0.85, 0);
    cam.updateMatrixWorld();

    presenter.update(world, poses, poses, 1, 1 / 60, cam);

    const entGroup = scene.getObjectByName('tam-lo-entities')!;
    const visMinionNode = entGroup.getObjectByName(`tam-lo-minion-${visibleEnemyMinion.id}`);
    const hidMinionNode = entGroup.getObjectByName(`tam-lo-minion-${hiddenEnemyMinion.id}`);
    expect(visMinionNode?.visible).toBe(true);
    expect(hidMinionNode?.visible).toBe(false);
    expect(models[5]!.group.visible).toBe(false); // enemy hero outside vision is hidden!

    // Nametag sync hides enemy hero 5 outside vision
    const overlayState = createCombatOverlayState(10, 10, 0);
    syncNametagPoolState(overlayState, world, (id) => presenter.getVisualPos(id), 0, null);
    expect(overlayState.nametags[5]!.active).toBe(false);

    // Minimap skips hidden enemy hero & hidden enemy minion
    const minimap = createTamLoMinimap({ localPlayerId: 0 });
    cleanups.push(() => minimap.dispose());
    minimap.update(world);
    expect(minimap.canvas.dataset.visibleMinions).toBe('1');
    expect(minimap.canvas.dataset.visibleEnemies).toBe('0');

    // Move hero0 into bush 0 -> local hero becomes translucent (< 1 opacity) and bush switches to faded mesh
    hero0.x = bush.circles[0]!.x;
    hero0.z = bush.circles[0]!.z;
    recomputeTamLoVision(world);
    const bushPoses: FighterPoseSample[] = world.fighters.map((f) => ({ x: f.x, z: f.z, facing: f.facing }));
    presenter.update(world, bushPoses, bushPoses, 1, 1 / 60, cam);
    const fadedMesh = arena.group.getObjectByName('tam-lo-bushes-faded') as THREE.InstancedMesh;
    expect(fadedMesh.count).toBeGreaterThan(0);
    const localBodyMat = (models[0]!.group.getObjectByName('mini-body') as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(localBodyMat.transparent).toBe(true);
    expect(localBodyMat.opacity).toBeLessThan(0.95);

    // Move hero5 next to hero0 in same bush -> enemy appears on minimap, 3D model, and nametag
    hero5.x = bush.circles[1]!.x;
    hero5.z = bush.circles[1]!.z;
    recomputeTamLoVision(world);
    minimap.update(world);
    expect(minimap.canvas.dataset.visibleEnemies).toBe('1');
    presenter.update(world, bushPoses, bushPoses, 1, 1 / 60, cam);
    expect(models[5]!.group.visible).toBe(true);
    syncNametagPoolState(overlayState, world, (id) => presenter.getVisualPos(id), 0, null);
    expect(overlayState.nametags[5]!.active).toBe(true);
  });

  it('16aj: towers keep a fixed model and show a team-colored range ring; recall shows channel VFX and clears on cancel', () => {
    const world = createTamLoWorld({ seed: 23 });
    world.phase = 'fighting';
    const hero0 = world.fighters[0]!;
    hero0.x = -20;
    hero0.z = -20;
    recomputeTamLoVision(world);
    const scene = new THREE.Scene();
    const ents = createTamLoEntities(scene, world, { localPlayerId: 0, skipAssetFetch: true });
    cleanups.push(() => ents.dispose());
    const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 380);
    cam.position.set(-30, 25, -20);
    cam.lookAt(-20, 0, -20);
    cam.updateMatrixWorld();
    const focus = new THREE.Vector3(-20, 0.85, -20);

    const tower = world.structures.find((st) => st.structureKind === 'tower')!;
    const initialFacing = tower.facing;
    tower.facing = initialFacing + 1.3; // sim facing changes must NOT rotate the rendered model
    ents.sync(world, 1 / 60, 1, cam, focus);
    const entGroup = scene.getObjectByName('tam-lo-entities')!;
    const root = entGroup.getObjectByName(`tam-lo-struct-${tower.id}`)!;
    expect(root.children[0]!.rotation.y).toBeCloseTo(initialFacing, 6);
    const ring = root.children[2] as THREE.Mesh;
    expect(ring.visible).toBe(true);
    expect(ring.scale.x).toBeGreaterThanOrEqual(11.5);

    // Recall channel: aura appears while channeling, disappears immediately when cancelled.
    expect(entGroup.getObjectByName('tam-lo-recall-fx')).toBeUndefined();
    hero0.recallTicks = 100;
    ents.sync(world, 1 / 60, 1.1, cam, focus);
    expect(entGroup.getObjectByName('tam-lo-recall-fx')).toBeDefined();
    hero0.recallTicks = 0;
    ents.sync(world, 1 / 60, 1.2, cam, focus);
    expect(entGroup.getObjectByName('tam-lo-recall-fx')).toBeUndefined();
  });

  it('rejects invisible Q/click picks, snaps camera to hero on Space, clamps Tam Lộ pitch/zoom with free yaw and checks 1280x720 frustum', () => {
    const restoreDom = installDomStub();
    cleanups.push(restoreDom);

    const world = createTamLoWorld({ seed: 33 });
    world.phase = 'fighting';
    const hero0 = world.fighters[0]!;
    const hero5 = world.fighters[5]!;
    hero0.x = 0;
    hero0.z = 0;
    hero5.x = 60;
    hero5.z = 60;
    recomputeTamLoVision(world);

    expect(selectNextEnemyTarget(world, 0)?.id).not.toBe(5);

    const dom = new StubEl('canvas');
    const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 380);
    const orbit = createOrbitCamera(cam, dom as unknown as HTMLElement, {
      yaw: -Math.PI / 2,
      pitchDeg: TAM_LO_CAMERA_LIMITS.defaultPitchDeg,
      distance: TAM_LO_CAMERA_LIMITS.defaultDistance,
      target: { x: 0, y: 0.85, z: 0 },
      minPitchDeg: TAM_LO_CAMERA_LIMITS.minPitchDeg,
      maxPitchDeg: TAM_LO_CAMERA_LIMITS.maxPitchDeg,
      minDistance: TAM_LO_CAMERA_LIMITS.minDistance,
      maxDistance: TAM_LO_CAMERA_LIMITS.maxDistance,
      colliders: [],
    });
    cleanups.push(() => orbit.dispose());

    // 16aj: pitch [25, 75], distance [12, 30] (default 22), yaw is FREE (not locked)
    expect(TAM_LO_CAMERA_LIMITS.minPitchDeg).toBe(25);
    expect(TAM_LO_CAMERA_LIMITS.maxPitchDeg).toBe(75);
    expect(TAM_LO_CAMERA_LIMITS.minDistance).toBe(12);
    expect(TAM_LO_CAMERA_LIMITS.maxDistance).toBe(30);
    expect(TAM_LO_CAMERA_LIMITS.defaultDistance).toBe(22);
    orbit.setPose(1.2, 10, 5);
    expect(orbit.getPose().pitchDeg).toBe(25);
    expect(orbit.getPose().distance).toBe(12);
    expect(orbit.getPose().yaw).toBeCloseTo(1.2, 6);

    orbit.setPose(-2.0, 85, 60);
    expect(orbit.getPose().pitchDeg).toBe(75);
    expect(orbit.getPose().distance).toBe(30);
    expect(orbit.getPose().yaw).toBeCloseTo(-2.0, 6);

    // Measure ground frustum intersection at max distance 30m (default 56 deg pitch, 1280x720)
    orbit.setPose(-Math.PI / 2, TAM_LO_CAMERA_LIMITS.defaultPitchDeg, TAM_LO_CAMERA_LIMITS.maxDistance);
    const frustumAtMax = computeCameraGroundFrustumMetrics(cam, 0, 0, 1280, 720);
    expect(frustumAtMax.nearWidthM).toBeGreaterThan(TAM_LO_HERO_VISION_RADIUS * 2 - 2);
    expect(frustumAtMax.depthM).toBeLessThan(52); // 16aj: max zoom 30m
    console.info('[tamLo camera frustum 1280x720 @ maxDist=30m, pitch=56deg]', frustumAtMax);

    // Space centers camera on local hero
    let centered = 0;
    const input = createMatchInput({
      domElement: dom as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => world,
      getFighterRenderPos: (id) => {
        const f = world.fighters.find((x) => x.id === id);
        return f ? { x: f.x, z: f.z } : { x: 0, z: 0 };
      },
      onCenterCamera: () => {
        centered += 1;
        orbit.setTarget(hero0.x, 0.85, hero0.z, true);
      },
    });
    cleanups.push(() => input.dispose());

    orbit.setTarget(25, 0.85, -18, true);
    (globalThis.window as unknown as StubTarget).dispatch('keydown', { code: 'Space', key: ' ', repeat: false });
    expect(centered).toBe(1);
    expect(orbit.getTarget().x).toBeCloseTo(hero0.x, 4);
    expect(orbit.getTarget().z).toBeCloseTo(hero0.z, 4);
  });
});
