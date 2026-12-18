import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import {
  DEFAULT_MATCH_CONFIG,
  createFlowMachine,
} from '../flow';
import {
  buildMatchParticipants,
  createMatchPreloader,
} from '../match';
import { createAiController } from '../ai';
import { createMatchInput, selectNextEnemyTarget } from '../input';
import { createMatchPresenter, type FighterPoseSample } from '../presenter';
import {
  BONE_NAMES,
  createBackWeaponArray,
  createCharacterAnimController,
  createCharacterRig,
  createLongNguyetKich,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../../render';
import { createTamLoArena } from '../../render/arena/tamLoArena';
import type { ArenaTextureSet } from '../../render/materials';
import {
  createMatchHud,
  createResultScreen,
  createSelectScreen,
  minimapPxToWorld,
  worldToMinimapPx,
  type UiAudioController,
} from '../../ui';
import {
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_OBSTACLES,
  TAM_LO_RECALL_TICKS,
  createTamLoWorld,
  isMinionActive,
  isStructureInvulnerable,
  step,
} from '../../sim';
import { TAM_LO_FIRST_WAVE_TICKS } from '../../sim/tamLo/mapConfig';
import type { Command, SimEvent } from '../../sim/types';

class StubEventTarget {
  listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  location = { search: '', href: 'http://localhost/' };
  addEventListener(type: string, fn: EventListenerOrEventListenerObject): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: EventListenerOrEventListenerObject): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatch(type: string, ev: Record<string, unknown> = {}) {
    const full = {
      type,
      target: this,
      defaultPrevented: false,
      stopPropagation() {},
      preventDefault() {
        full.defaultPrevented = true;
      },
      ...ev,
    };
    for (const fn of this.listeners.get(type) ?? []) {
      if (typeof fn === 'function') fn(full as unknown as Event);
      else fn.handleEvent(full as unknown as Event);
    }
    return full;
  }
}

class StubEl extends StubEventTarget {
  tagName: string;
  children: StubEl[] = [];
  parentNode: StubEl | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  className = '';
  textContent = '';
  title = '';
  disabled = false;
  type = '';
  value = '';
  src = '';
  alt = '';
  colSpan = 1;
  width = 180;
  height = 180;
  rect = { left: 0, top: 0, width: 1280, height: 720 };

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }
  getContext(_kind: string) {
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
  appendChild(child: StubEl): StubEl {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes: Array<StubEl | string>): void {
    for (const n of nodes) {
      if (typeof n !== 'string') this.appendChild(n);
    }
  }
  replaceChildren(...nodes: Array<StubEl | string>): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  removeChild(child: StubEl): StubEl {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  remove(): void {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }
  getBoundingClientRect() {
    return this.rect;
  }
  querySelectorAll(): StubEl[] {
    return [];
  }
  closest() {
    return null;
  }
}

function findByTestId(root: StubEl, id: string): StubEl | null {
  if (root.dataset.testid === id) return root;
  for (const ch of root.children) {
    const found = findByTestId(ch, id);
    if (found) return found;
  }
  return null;
}

function installDomStub() {
  const win = new StubEventTarget();
  const body = new StubEl('body');
  const doc = {
    body,
    createElement: (tag: string) => new StubEl(tag),
    createElementNS: (_ns: string, tag: string) => new StubEl(tag),
  };
  const g = globalThis as Record<string, unknown>;
  const origWin = g.window;
  const origDoc = g.document;
  g.window = win;
  g.document = doc;
  return {
    win,
    body,
    restore: () => {
      g.window = origWin;
      g.document = origDoc;
    },
  };
}

function makeStubAudio(): UiAudioController {
  return {
    unlockAndSync: () => undefined,
    syncVolumes: () => undefined,
    playClick: () => undefined,
    playHover: () => undefined,
    playCountdownStep: () => undefined,
    dispose: () => undefined,
  };
}

function makeStubTextures(): ArenaTextureSet {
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

describe('16ag Tam Lộ Tranh Hùng — models, render, HUD/minimap, input & offline flow', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it('kiểm chứng 5 file public/models/tl-*.glb đạt trần tam giác, đúng chiều cao và đủ 33 xương lính', async () => {
    const fsMod = (await import('node' + ':fs')) as {
      existsSync(p: string): boolean;
      statSync(p: string): { size: number };
    };
    const urlMod = (await import('node' + ':url')) as { fileURLToPath(u: URL): string };
    await MeshoptDecoder.ready;
    const io = new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

    const specs = [
      { file: 'public/models/tl-thap.glb', maxTris: 15000, height: 7.0, skinned: false },
      { file: 'public/models/tl-tong-dan.glb', maxTris: 25000, height: 10.0, skinned: false },
      { file: 'public/models/tl-xe-cong-thanh.glb', maxTris: 8000, height: 1.8, skinned: false },
      { file: 'public/models/tl-linh-can.glb', maxTris: 5000, height: 1.5, skinned: true },
      { file: 'public/models/tl-linh-xa.glb', maxTris: 5000, height: 1.5, skinned: true },
    ];

    let totalBytes = 0;
    for (const spec of specs) {
      const absPath = urlMod.fileURLToPath(new URL(`../../../${spec.file}`, import.meta.url));
      expect(fsMod.existsSync(absPath)).toBe(true);
      totalBytes += fsMod.statSync(absPath).size;

      const doc = await io.read(absPath);
      const root = doc.getRoot();
      const prim = root.listMeshes()[0]!.listPrimitives()[0]!;
      const tris = prim.getIndices()!.getCount() / 3;
      expect(tris).toBeGreaterThan(100);
      expect(tris).toBeLessThanOrEqual(spec.maxTris);

      const pos = prim.getAttribute('POSITION')!.getArray();
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 1; i < pos.length; i += 3) {
        if (pos[i]! < minY) minY = pos[i]!;
        if (pos[i]! > maxY) maxY = pos[i]!;
      }
      expect(minY).toBeGreaterThanOrEqual(-0.02);
      expect(minY).toBeLessThanOrEqual(0.02);
      // 16aj: seam-preserving simplify can shave a thin finial off the top (≤2% of the height).
      expect(maxY - minY).toBeGreaterThan(spec.height * 0.975);
      expect(maxY - minY).toBeLessThan(spec.height + 0.06);

      const skins = root.listSkins();
      if (spec.skinned) {
        expect(skins.length).toBe(1);
        const jointNames = skins[0]!.listJoints().map((j) => j.getName());
        expect(jointNames.length).toBe(BONE_NAMES.length);
        for (const expectedBone of BONE_NAMES) {
          expect(jointNames).toContain(expectedBone);
        }
      } else {
        expect(skins.length).toBe(0);
      }
    }

    expect(totalBytes).toBeLessThan(3.2 * 1024 * 1024);
  });

  it('tạo scene Tam Lộ + presenter trong môi trường test (công trình, lính, đạn tháp, vật cản)', () => {
    const dom = installDomStub();
    cleanups.push(dom.restore);
    const tex = makeStubTextures();
    const arena = createTamLoArena(tex, new THREE.Vector3(0.4, 0.8, 0.3));
    cleanups.push(() => {
      arena.dispose();
      tex.dispose();
    });
    expect(arena.group.name).toBe('tam-lo-arena');
    expect(TAM_LO_OBSTACLES.length).toBe(0);
    arena.update(1.5);

    const world = createTamLoWorld({ seed: 11 });
    expect(world.structures.length).toBe(20);
    const scene = new THREE.Scene();
    scene.add(arena.group);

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

    const poses: FighterPoseSample[] = world.fighters.map((f) => ({
      x: f.x,
      z: f.z,
      facing: f.facing,
    }));
    const cam = new THREE.PerspectiveCamera(56, 1.6, 0.2, 380);
    cam.position.set(0, 35, 35);
    cam.lookAt(0, 0, 0);

    // Cho sim chạy tới đợt lính đầu tiên (0:20 real) + bắn 1 phát đạn tháp
    world.phase = 'fighting';
    if (world.tamLo) world.tamLo.elapsedTicks = TAM_LO_FIRST_WAVE_TICKS - 2;
    for (let t = 0; t < 10; t += 1) {
      const evs = step(world, []);
      if (t === 5) {
        evs.push({
          type: 'hit',
          tick: world.tick,
          actor: 207,
          targetId: 0,
          skillId: 'towerShot',
          dmg: 95,
          evaded: false,
          hitIndex: 0,
          multiplier: 1,
        });
      }
      presenter.onTickEvents(evs, world);
    }
    const afterPoses: FighterPoseSample[] = world.fighters.map((f) => ({
      x: f.x,
      z: f.z,
      facing: f.facing,
    }));
    presenter.update(world, poses, afterPoses, 1, 0.05, cam);

    const entitiesGroup = scene.getObjectByName('tam-lo-entities');
    expect(entitiesGroup).toBeDefined();
    expect(world.minions.filter((m) => isMinionActive(m)).length).toBeGreaterThanOrEqual(18);
    expect(presenter.getHeadTopY(200)).toBeGreaterThan(5.0); // 16ao: tower 25% smaller (5.25 + 0.5)
    const towerBounds = presenter.getFighterPickBounds(200);
    expect(towerBounds.maxY).toBeCloseTo(5.25, 9);
  });

  it('HUD & minimap hiển thị đồng hồ/tỉ số/số tháp/thanh B về thành và click minimap di chuyển không lỗi', () => {
    const dom = installDomStub();
    cleanups.push(dom.restore);

    const world = createTamLoWorld({ seed: 22 });
    const moveTargets: Array<{ x: number; z: number }> = [];
    const hud = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      localPlayerId: 0,
      mode: 'tamLo',
      onMinimapMove: (x, z) => moveTargets.push({ x, z }),
    });
    hud.mount(dom.body as unknown as HTMLElement);
    cleanups.push(() => hud.unmount());

    // Bắt đầu ở pha fighting với 1 mạng hạ và người chơi đang vận công về thành
    world.phase = 'fighting';
    world.fighters[0]!.stats.kills = 2;
    world.fighters[0]!.recallTicks = TAM_LO_RECALL_TICKS;
    if (world.tamLo) world.tamLo.elapsedTicks = 48 * 65;

    const events: SimEvent[] = [
      { type: 'death', tick: world.tick, actor: 207, killerId: 0 },
      { type: 'hit', tick: world.tick, actor: 0, targetId: 213, skillId: 'phongLoi', dmg: 120, evaded: false, hitIndex: 0, multiplier: 1 },
    ];
    hud.onTickEvents(events, world);
    hud.update(world, 0.1, 5);

    const timerEl = findByTestId(dom.body, 'hud-tlc-timer');
    const blueScoreEl = findByTestId(dom.body, 'hud-tlc-score-blue');
    const towerEl = findByTestId(dom.body, 'hud-tlc-wait');
    const recallEl = findByTestId(dom.body, 'tamlo-recall-bar');
    const alertEl = findByTestId(dom.body, 'hud-tamlo-alert');
    const minimapCanvas = findByTestId(dom.body, 'tamlo-minimap-canvas');

    expect(timerEl?.textContent).toBe('01:05');
    expect(blueScoreEl?.textContent).toBe('2');
    expect(towerEl?.textContent).toContain('Hạ 2 · Bị hạ 0'); // 16ao: personal K / D under the clock
    expect(recallEl?.style.display).toBe('block');
    expect(alertEl?.style.display).toBe('block');

    // Khi sim huỷ recall -> thanh về thành ẩn đi
    world.fighters[0]!.recallTicks = 0;
    hud.update(world, 0.1, 6);
    expect(recallEl?.style.display).toBe('none');

    // Kiểm tra ánh xạ toạ độ minimap & click để di chuyển
    const pxCenter = worldToMinimapPx(0, 0);
    expect(pxCenter.px).toBeCloseTo(135, 2); // 16ao: minimap is 270px
    expect(pxCenter.py).toBeCloseTo(135, 2);
    const back = minimapPxToWorld(pxCenter.px, pxCenter.py);
    expect(back.x).toBeCloseTo(0, 2);
    expect(back.z).toBeCloseTo(0, 2);

    expect(minimapCanvas).not.toBeNull();
    (minimapCanvas as unknown as StubEl).rect = { left: 0, top: 0, width: 270, height: 270 };
    minimapCanvas!.dispatch('pointerdown', { button: 0, clientX: 67.5, clientY: 202.5 });
    expect(moveTargets.length).toBe(0); // 28: the move order fires on a quick release (< 200ms), not on press
    minimapCanvas!.dispatch('pointerup', { button: 0, clientX: 67.5, clientY: 202.5 });
    expect(moveTargets.length).toBe(1);
    expect(moveTargets[0]!.x).toBeGreaterThan(-TAM_LO_ARENA_HALF_SIZE);
    expect(moveTargets[0]!.z).toBeLessThan(0);

    // Màn kết thúc dùng lại Scoreboard/ResultScreen
    const resultScreen = createResultScreen({
      summary: {
        winner: 0,
        winnerTeam: 0,
        winReason: 'nexus',
        scores: [5, 3],
        roundsPlayed: 1,
        playerVariant: 'azure',
        opponentVariant: 'crimson',
        mode: 'tamLo',
        stats: [
          { totalDamage: 2400, kepCount: 3, maxRelease: 650, whiffCount: 0, hpPotionsUsed: 0 },
          { totalDamage: 1800, kepCount: 1, maxRelease: 400, whiffCount: 0, hpPotionsUsed: 0 },
        ],
        participants: world.fighters.map((f) => ({
          id: f.id,
          name: f.name,
          teamId: f.teamId,
          kills: f.stats.kills,
          deaths: f.stats.deaths,
          damage: f.stats.damage,
          bestKep: f.stats.bestKep,
          characterId: f.characterId,
          tier: f.tier,
        })),
        localFighterId: 0,
      },
      uiAudio: makeStubAudio(),
      onRematch: () => undefined,
      onExitToSelect: () => undefined,
    });
    resultScreen.mount(dom.body as unknown as HTMLElement);
    cleanups.push(() => resultScreen.unmount());
    expect(findByTestId(dom.body, 'result-difficulty')?.textContent).toContain('Tam Lộ Tranh Hùng');
  });

  it('phím B gửi lệnh recall, công trình bất tử hiện con trỏ cấm và SelectScreen/AI/preloader chạy ổn', async () => {
    const dom = installDomStub();
    cleanups.push(dom.restore);

    const world = createTamLoWorld({ seed: 33 });
    world.phase = 'fighting';
    const canvas = new StubEl('canvas');
    canvas.rect = { left: 0, top: 0, width: 1280, height: 720 };
    const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 380);

    // Đặt tháp trong bất tử (id 209 ở gần tâm) trước mặt camera để kiểm tra hover cấm
    const invStruct = world.structures.find((s) => s.teamId === 1 && isStructureInvulnerable(world, s))!;
    cam.position.set(invStruct.x, 12, invStruct.z + 18);
    cam.lookAt(invStruct.x, 3.5, invStruct.z);
    cam.updateMatrixWorld();

    const input = createMatchInput({
      domElement: canvas as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => world,
      getFighterRenderPos: (id) => {
        const s = world.structures.find((st) => st.id === id);
        if (s) return { x: s.x, z: s.z };
        const f = world.fighters.find((ff) => ff.id === id);
        return f ? { x: f.x, z: f.z } : { x: 0, z: 0 };
      },
      getFighterPickBounds: (id) => {
        const s = world.structures.find((st) => st.id === id);
        if (s) {
          return {
            x: s.x,
            z: s.z,
            yOffset: 0,
            minX: s.x - s.radius,
            maxX: s.x + s.radius,
            minY: 0,
            maxY: 7,
            minZ: s.z - s.radius,
            maxZ: s.z + s.radius,
          };
        }
        return { x: 0, z: 0, yOffset: 0, minX: -0.5, maxX: 0.5, minY: 0, maxY: 1.8, minZ: -0.5, maxZ: 0.5 };
      },
    });
    cleanups.push(() => input.dispose());

    // Phím B gửi recall
    dom.win.dispatch('keydown', { code: 'KeyB', key: 'b', repeat: false });
    const cmdsAfterB = input.pollTickCommands(world.tick);
    expect(cmdsAfterB.some((c) => c.type === 'recall' && c.actor === 0)).toBe(true);

    // Hover ngay giữa màn hình chiếu trúng công trình bất tử -> cursor 'not-allowed', không nhắm được
    dom.win.dispatch('pointermove', { target: canvas, clientX: 640, clientY: 360, buttons: 0 });
    expect(canvas.style.cursor).toBe('not-allowed');
    expect(input.getHoveredTargetId()).toBeNull();
    // Click chuột phải vào công trình bất tử cũng không sinh lệnh target
    canvas.dispatch('pointerdown', { button: 2, clientX: 640, clientY: 360, timeStamp: 100 });
    dom.win.dispatch('pointerup', { button: 2, clientX: 640, clientY: 360, timeStamp: 140 });
    expect(input.pollTickCommands(world.tick).some((c) => c.type === 'target')).toBe(false);

    // Q target cycling tìm được trụ ngoài địch đang không bất tử (id 207) khi đứng trong 15m (16ao)
    const qPlayer = world.fighters.find((f) => f.id === 0)!;
    const qTower = world.structures.find((st) => st.id === 207)!;
    const qOldX = qPlayer.x;
    const qOldZ = qPlayer.z;
    qPlayer.x = qTower.x;
    qPlayer.z = qTower.z - 10;
    const nextEnemy = selectNextEnemyTarget(world, 0);
    qPlayer.x = qOldX;
    qPlayer.z = qOldZ;
    expect(nextEnemy).not.toBeNull();

    // Preloader + SelectScreen + Flow + AI 5v5 chạy không lỗi qua 350 tick
    const preloadedModes: string[] = [];
    let preloadedTamLoAssets = false;
    const preloader = createMatchPreloader({
      loader: {
        preloadDefaultAnims: async () => undefined,
        preloadCharacter: async () => undefined,
        preloadTexture: () => undefined,
        preloadArena: (m) => {
          preloadedModes.push(m);
        },
        preloadTamLo: async () => {
          preloadedTamLoAssets = true;
        },
      },
      scheduleIdle: (cb) => {
        cb();
        return () => undefined;
      },
    });
    preloader.schedule({ mode: 'tamLo', characterIds: ['thietThuong'] });
    await preloader.whenIdle();
    expect(preloadedModes).toContain('tamLo');
    expect(preloadedTamLoAssets).toBe(true);

    const flow = createFlowMachine('select');
    const select = createSelectScreen({
      initialConfig: DEFAULT_MATCH_CONFIG,
      uiAudio: makeStubAudio(),
      onConfigChange: (c) => flow.updateConfig(c),
      onPreviewSkill: () => undefined,
      onBack: () => undefined,
      onEnterMatch: (c) => flow.updateConfig(c),
    });
    select.mount(dom.body as unknown as HTMLElement);
    cleanups.push(() => select.unmount());
    const tamLoBtn = findByTestId(dom.body, 'mode-tam-lo');
    expect(tamLoBtn).not.toBeNull();
    tamLoBtn!.dispatch('click');
    expect(flow.config.mode).toBe('tamLo');

    const participants = buildMatchParticipants(
      { ...DEFAULT_MATCH_CONFIG, mode: 'tamLo', aiDifficulty: 'hard' },
      'Ban',
      'May',
      'azure',
      'crimson'
    );
    expect(participants.length).toBe(10);
    expect(participants.filter((p) => p.init.teamId === 0).length).toBe(5);
    expect(participants.filter((p) => p.init.teamId === 1).length).toBe(5);

    const aiWorld = createTamLoWorld({ seed: 44 });
    const ctrls = aiWorld.fighters.map((f) => createAiController('normal', 100 + f.id, f.id));
    for (let t = 0; t < 350; t += 1) {
      const cmds: Command[] = [];
      if (aiWorld.phase === 'fighting') {
        for (let i = 0; i < aiWorld.fighters.length; i += 1) {
          cmds.push(...ctrls[i]!.nextCommands(aiWorld));
        }
      }
      step(aiWorld, cmds);
    }
    expect(aiWorld.fighters.some((f) => Math.hypot(f.x - -66, f.z - -66) > 5)).toBe(true);
  });
});
