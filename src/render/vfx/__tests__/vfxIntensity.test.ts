import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  DEFAULT_VFX_INTENSITY,
  MAX_VFX_INTENSITY,
  MIN_VFX_INTENSITY,
  VFX_INTENSITY_STORAGE_KEY,
  clampVfxIntensity,
  getVfxIntensity,
  loadVfxIntensity,
  setSecondaryFxEnabled,
  setVfxIntensity,
} from '../../../game/fxSettings';
import { createSettingsStore } from '../../../game/settings';
import { t } from '../../../i18n';
import { createSettingsModal, createUiAudioController } from '../../../ui';
import { createAudioEngine } from '../../../audio';
import {
  createCharacterRig,
  createBackWeaponArray,
  createLongNguyetKich,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../../character';
import { createAfterimagePool } from '../afterimage';
import { createFireballFx } from '../fireballs';
import { SHARED_VFX_INTENSITY_UNIFORM } from '../shaders';
import { createSkillFx } from '../skillFx';
import { createSpearVfx } from '../spears';
import { createSwordVfx } from '../swordFx';
import { ThienMaDragonFxPool } from '../thienMaDragonFx';
import { createVfxSystem } from '../vfxSystem';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
    removeItem(k: string) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  };
}

function createMockCharacterModel(): { model: CharacterModelHandle; dispose: () => void } {
  const rig = createCharacterRig();
  const texData = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  texData.needsUpdate = true;
  const textures: CharacterTextureBundle = {
    envMap: texData,
    dispose: () => texData.dispose(),
  };

  const headGeo = new THREE.ConeGeometry(0.03, 1.13, 6);
  const pomGeo = new THREE.ConeGeometry(0.03, 0.3, 6);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const pomMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const assets: WeaponMeshAssets = {
    headGeometry: headGeo,
    headMaterial: headMat,
    pommelGeometry: pomGeo,
    pommelMaterial: pomMat,
  };

  const weapon = createLongNguyetKich(rig, textures, assets);
  const backWeapons = createBackWeaponArray(rig, textures, assets, 'azure');
  const group = new THREE.Group();
  group.add(rig.rootBone);
  const bodyMesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(0.3, 1.0, 0.3), new THREE.MeshStandardMaterial());
  bodyMesh.name = 'char-body';
  bodyMesh.bind(rig.skeleton, new THREE.Matrix4());
  group.add(bodyMesh);

  const model: CharacterModelHandle = {
    group,
    variant: 'azure',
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
    },
  };

  return { model, dispose: () => model.dispose() };
}

class StubDomElement {
  readonly tagName: string;
  readonly style: Record<string, string> = {};
  readonly dataset: Record<string, string> = {};
  readonly attributes: Record<string, string> = {};
  readonly children: StubDomElement[] = [];
  readonly listeners = new Map<string, Set<() => void>>();
  parentNode: StubDomElement | null = null;
  className = '';
  textContent = '';
  type = '';
  min = '';
  max = '';
  step = '';
  value = '';
  checked = false;

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }
  setAttribute(name: string, val: string): void {
    this.attributes[name] = val;
  }
  addEventListener(type: string, fn: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: () => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatchEvent(ev: { type: string }): boolean {
    for (const fn of [...(this.listeners.get(ev.type) ?? [])]) fn();
    return true;
  }
  appendChild(child: StubDomElement): StubDomElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes: StubDomElement[]): void {
    for (const n of nodes) this.appendChild(n);
  }
  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  querySelector(selector: string): StubDomElement | null {
    const m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    if (!m) return null;
    const visit = (node: StubDomElement): StubDomElement | null => {
      if (node.dataset.testid === m[1]) return node;
      for (const ch of node.children) {
        const hit = visit(ch);
        if (hit) return hit;
      }
      return null;
    };
    return visit(this);
  }
}

describe('13e VFX intensity & transparency', () => {
  const origLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const origDocDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');

  afterEach(() => {
    if (origLocalStorageDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', origLocalStorageDescriptor);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    if (origDocDescriptor) {
      Object.defineProperty(globalThis, 'document', origDocDescriptor);
    } else {
      delete (globalThis as { document?: unknown }).document;
    }
    setSecondaryFxEnabled(true);
    setVfxIntensity(DEFAULT_VFX_INTENSITY);
  });

  it('defaults to 0.5, persists to localStorage, and clamps values to 0.2..1.0', () => {
    const mem = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: mem,
      configurable: true,
      writable: true,
    });

    expect(DEFAULT_VFX_INTENSITY).toBe(0.5);
    expect(getVfxIntensity()).toBe(0.5);
    expect(loadVfxIntensity(mem)).toBe(0.5);

    expect(clampVfxIntensity(0.05)).toBe(MIN_VFX_INTENSITY);
    expect(clampVfxIntensity(-3)).toBe(MIN_VFX_INTENSITY);
    expect(clampVfxIntensity(1.8)).toBe(MAX_VFX_INTENSITY);
    expect(clampVfxIntensity(Number.NaN)).toBe(DEFAULT_VFX_INTENSITY);

    setVfxIntensity(0.8);
    expect(mem.getItem(VFX_INTENSITY_STORAGE_KEY)).toBe('0.8');
    expect(getVfxIntensity()).toBe(0.8);
    expect(loadVfxIntensity(mem)).toBe(0.8);

    setVfxIntensity(0.01);
    expect(mem.getItem(VFX_INTENSITY_STORAGE_KEY)).toBe('0.2');
    expect(getVfxIntensity()).toBe(0.2);

    setVfxIntensity(2.5);
    expect(mem.getItem(VFX_INTENSITY_STORAGE_KEY)).toBe('1');
    expect(getVfxIntensity()).toBe(1.0);

    // Out-of-range or corrupt persisted localStorage values clamp cleanly on read
    mem.setItem(VFX_INTENSITY_STORAGE_KEY, '0.05');
    expect(loadVfxIntensity(mem)).toBe(0.2);
    expect(getVfxIntensity()).toBe(0.2);

    mem.setItem(VFX_INTENSITY_STORAGE_KEY, '1.75');
    expect(loadVfxIntensity(mem)).toBe(1.0);
    expect(getVfxIntensity()).toBe(1.0);

    mem.setItem(VFX_INTENSITY_STORAGE_KEY, 'invalid');
    expect(loadVfxIntensity(mem)).toBe(0.5);
    expect(getVfxIntensity()).toBe(0.5);
  });

  it('halves opacity/uniform across rings, spears, dragon F2, poison mist, sword, and fireball at 0.5 vs 1.0', () => {
    const vfx = createVfxSystem();
    const spears = createSpearVfx();
    const dragonParent = new THREE.Group();
    const dragon = new ThienMaDragonFxPool(dragonParent);
    const sword = createSwordVfx();
    const fireballs = createFireballFx();
    const skillFx = createSkillFx();
    const afterimages = createAfterimagePool();
    const { model, dispose: disposeModel } = createMockCharacterModel();

    // Activate representative effects of every category
    vfx.triggerKepRelease(0, 0);
    vfx.triggerWhirlwind(1, 0);
    vfx.triggerLightning(2, 0, true);
    vfx.triggerGroundCracks(0, 1);
    vfx.triggerBaoDocMist(0, 0, 2.8, 1.0);
    vfx.triggerThienMaQuangHuyet(0, 0, 5, 0, 2);
    vfx.pushBladeTrailSample(0, new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 2, 0));
    vfx.pushBladeTrailSample(0, new THREE.Vector3(1, 1, 0), new THREE.Vector3(1, 2, 0));
    vfx.pushDashRibbonSample(0, new THREE.Vector3(0, 1, 0));
    vfx.pushDashRibbonSample(0, new THREE.Vector3(1, 1, 0));
    vfx.spawnDashStreak(0, 1, 0, 0, 0, 1, 2);
    vfx.update(0.05);

    spears.launch(0, 0, 0, 0, 4, 0x7dd3fc, 0xffffff, 0.2, [{ x: 3, z: 0 }], false);
    spears.update(0.25); // lands and spawns impact

    dragon.trigger(0, 0, 6, 0, 1, 2, true);
    dragon.update(0.05);

    sword.setGlow(0, 1, new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 2, 0), true);
    sword.slash(0, 1, 0, 0, 1, 0, 1.2, true, 1.0, true);
    sword.sparks(new THREE.Vector3(0, 1, 0), 12, true);
    sword.glint(new THREE.Vector3(0, 1, 0), 1, true);
    sword.flash(0.2, true);
    sword.update(0.016);

    fireballs.spawn(new THREE.Vector3(0, 1, 0), 1, 0, 0.2, 1.5);
    fireballs.update(0.05, undefined, () => new THREE.Vector3(3, 1, 0), () => {});

    skillFx.setStatus(1, 2, 0, true, true);
    skillFx.spawnBeam(new THREE.Vector3(0, 1, 0), new THREE.Vector3(3, 1, 0), 0.5);
    skillFx.spawnDashStreak(0, 0, 2, 0);
    skillFx.update(0.05, () => new THREE.Vector3(3, 1, 0));

    afterimages.spawn(0, model, 0.3);

    // Collect materials by category
    const ringMat = (vfx.group.getObjectByName('vfx-rings') as THREE.Mesh).material as THREE.ShaderMaterial;
    const pillarMat = (vfx.group.getObjectByName('vfx-pillars') as THREE.Mesh).material as THREE.ShaderMaterial;
    const baguaMat = (vfx.group.getObjectByName('vfx-bagua-seals') as THREE.Mesh).material as THREE.ShaderMaterial;
    const wwMat = (vfx.group.getObjectByName('vfx-whirlwinds') as THREE.Mesh).material as THREE.ShaderMaterial;
    const boltMat = (vfx.group.getObjectByName('vfx-lightning-bolts') as THREE.Mesh).material as THREE.ShaderMaterial;
    const crackMat = (vfx.group.getObjectByName('vfx-ground-cracks') as THREE.Mesh).material as THREE.ShaderMaterial;
    const mistMat = (vfx.group.getObjectByName('vfx-poison-mist') as THREE.Mesh).material as THREE.ShaderMaterial;
    const partMat = (vfx.group.getObjectByName('vfx-particles') as THREE.Points).material as THREE.ShaderMaterial;
    const streakMat = (vfx.group.getObjectByName('vfx-dash-streaks') as THREE.Mesh).material as THREE.ShaderMaterial;
    const bladeMat = (vfx.group.getObjectByName('vfx-blade-trail-0') as THREE.Mesh).material as THREE.ShaderMaterial;
    const ribbonMat = (vfx.group.getObjectByName('vfx-dash-ribbon-0') as THREE.Mesh).material as THREE.ShaderMaterial;
    const spikeMat = (vfx.group.getObjectByName('vfx-ground-spikes') as THREE.Mesh).material as THREE.MeshBasicMaterial;

    const afterimageMats: THREE.ShaderMaterial[] = [];
    afterimages.group.traverse((obj) => {
      if ((obj as THREE.Mesh).material instanceof THREE.ShaderMaterial) {
        afterimageMats.push((obj as THREE.Mesh).material as THREE.ShaderMaterial);
      }
    });

    const swordShaderMats: THREE.ShaderMaterial[] = [];
    let swordSparkMat: THREE.PointsMaterial | null = null;
    sword.group.traverse((obj) => {
      const mat = (obj as THREE.Mesh).material;
      if (mat instanceof THREE.ShaderMaterial) swordShaderMats.push(mat);
      if (mat instanceof THREE.PointsMaterial) swordSparkMat = mat;
    });

    const fireballShaderMats: THREE.ShaderMaterial[] = [];
    fireballs.group.traverse((obj) => {
      const mat = (obj as THREE.Mesh).material;
      if (mat instanceof THREE.ShaderMaterial) fireballShaderMats.push(mat);
    });

    const dragonGroup = dragonParent.children[0] as THREE.Group;
    const dragonBodyMat = (dragonGroup.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial;
    const dragonHeadMat = (dragonGroup.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial;
    const dragonSparkMat = (dragonGroup.children[2] as THREE.Points).material as THREE.PointsMaterial;

    // 3D models that previously wrote depth or were opaque must be transparent + depthWrite: false
    expect(dragonBodyMat.transparent).toBe(true);
    expect(dragonBodyMat.depthWrite).toBe(false);
    expect(dragonHeadMat.transparent).toBe(true);
    expect(dragonHeadMat.depthWrite).toBe(false);

    const spearMats: THREE.Material[] = [];
    spears.group.traverse((obj) => {
      const m = (obj as THREE.Mesh).material;
      if (m instanceof THREE.Material) spearMats.push(m);
    });
    expect(spearMats.length).toBeGreaterThan(0);
    for (const m of spearMats) {
      expect(m.transparent).toBe(true);
      expect(m.depthWrite).toBe(false);
    }

    // All custom shaders share the exact same uVfxIntensity uniform object
    const allShaderMats = [
      ringMat,
      pillarMat,
      baguaMat,
      wwMat,
      boltMat,
      crackMat,
      mistMat,
      partMat,
      streakMat,
      bladeMat,
      ribbonMat,
      ...afterimageMats,
      ...swordShaderMats,
      ...fireballShaderMats,
    ];
    for (const sm of allShaderMats) {
      expect(sm.uniforms.uVfxIntensity).toBe(SHARED_VFX_INTENSITY_UNIFORM);
      expect(sm.fragmentShader).toContain('uVfxIntensity');
    }

    // Snapshot opacities/uniforms at 1.0
    setVfxIntensity(1.0);
    const spearRootGroup = spears.group.children[0] as THREE.Group;
    const spearModelGroup = spearRootGroup.children[0] as THREE.Group;
    const spearHeadMat = (spearModelGroup.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const spearShaftMat = (spearModelGroup.children[2] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const spearTrailMat = (spears.group.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial;
    const spearImpactRingMat = (spears.group.children.find(
      (c) => c instanceof THREE.Mesh && c.geometry instanceof THREE.RingGeometry
    ) as THREE.Mesh).material as THREE.MeshBasicMaterial;

    const skillMats: THREE.MeshBasicMaterial[] = [];
    skillFx.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshBasicMaterial) {
        skillMats.push(obj.material);
      }
    });

    const snapAt1 = {
      ringUniform: ringMat.uniforms.uVfxIntensity!.value as number,
      mistUniform: mistMat.uniforms.uVfxIntensity!.value as number,
      swordUniform: swordShaderMats[0]!.uniforms.uVfxIntensity!.value as number,
      fireballUniform: fireballShaderMats[0]!.uniforms.uVfxIntensity!.value as number,
      spikeOp: spikeMat.opacity,
      swordSparkOp: swordSparkMat!.opacity,
      spearHeadOp: spearHeadMat.opacity,
      spearShaftOp: spearShaftMat.opacity,
      spearTrailOp: spearTrailMat.opacity,
      spearImpactRingOp: spearImpactRingMat.opacity,
      dragonBodyOp: dragonBodyMat.opacity,
      dragonHeadOp: dragonHeadMat.opacity,
      dragonSparkOp: dragonSparkMat.opacity,
      skillOps: skillMats.map((m) => m.opacity),
    };
    expect(snapAt1.ringUniform).toBe(1.0);
    expect(snapAt1.spearHeadOp).toBeCloseTo(1.0, 5);
    expect(snapAt1.dragonBodyOp).toBeCloseTo(1.0, 5);
    expect(snapAt1.dragonHeadOp).toBeCloseTo(1.0, 5);
    expect(snapAt1.spikeOp).toBeCloseTo(0.9, 5);
    expect(snapAt1.swordSparkOp).toBeCloseTo(1.0, 5);

    // Check secondaryFx=false arrow fallback transparency & intensity scaling
    setSecondaryFxEnabled(false);
    skillFx.spawnArrow(new THREE.Vector3(0, 1, 0), 1, 0, 0.2, 1.0);
    const arrowMesh = skillFx.group.children.find(
      (c) => c instanceof THREE.Mesh && c.geometry instanceof THREE.ConeGeometry
    ) as THREE.Mesh | undefined;
    expect(arrowMesh).toBeDefined();
    const arrowMat = arrowMesh!.material as THREE.MeshBasicMaterial;
    expect(arrowMat.transparent).toBe(true);
    expect(arrowMat.depthWrite).toBe(false);
    expect(arrowMat.opacity).toBeCloseTo(1.0, 5);
    setSecondaryFxEnabled(true);

    // Switch live to 0.5 while all effects are active (without calling update) -> exact half
    setVfxIntensity(0.5);
    expect(ringMat.uniforms.uVfxIntensity!.value).toBeCloseTo(snapAt1.ringUniform * 0.5, 6);
    expect(mistMat.uniforms.uVfxIntensity!.value).toBeCloseTo(snapAt1.mistUniform * 0.5, 6);
    expect(swordShaderMats[0]!.uniforms.uVfxIntensity!.value).toBeCloseTo(snapAt1.swordUniform * 0.5, 6);
    expect(fireballShaderMats[0]!.uniforms.uVfxIntensity!.value).toBeCloseTo(snapAt1.fireballUniform * 0.5, 6);
    expect(spikeMat.opacity).toBeCloseTo(snapAt1.spikeOp * 0.5, 6);
    expect(swordSparkMat!.opacity).toBeCloseTo(snapAt1.swordSparkOp * 0.5, 6);
    expect(spearHeadMat.opacity).toBeCloseTo(snapAt1.spearHeadOp * 0.5, 6);
    expect(spearShaftMat.opacity).toBeCloseTo(snapAt1.spearShaftOp * 0.5, 6);
    expect(spearTrailMat.opacity).toBeCloseTo(snapAt1.spearTrailOp * 0.5, 6);
    expect(spearImpactRingMat.opacity).toBeCloseTo(snapAt1.spearImpactRingOp * 0.5, 6);
    expect(dragonBodyMat.opacity).toBeCloseTo(snapAt1.dragonBodyOp * 0.5, 6);
    expect(dragonHeadMat.opacity).toBeCloseTo(snapAt1.dragonHeadOp * 0.5, 6);
    expect(dragonSparkMat.opacity).toBeCloseTo(snapAt1.dragonSparkOp * 0.5, 6);
    expect(arrowMat.opacity).toBeCloseTo(0.5, 6);
    skillMats.forEach((m, idx) => {
      expect(m.opacity).toBeCloseTo(snapAt1.skillOps[idx]! * 0.5, 6);
    });

    // Advance several frames at 0.5 -> animated opacities do NOT compound down toward 0
    for (let k = 0; k < 5; k += 1) {
      dragon.update(0.016);
      spears.update(0.016);
      skillFx.update(0.016, () => new THREE.Vector3(3, 1, 0));
    }
    expect(dragonBodyMat.opacity).toBeCloseTo(0.5, 6);
    expect(dragonHeadMat.opacity).toBeCloseTo(0.5, 6);
    expect(spearHeadMat.opacity).toBeCloseTo(0.5, 6);

    // Live change again while effects are active (0.25 -> 0.85) without recreating materials
    const prevRingVer = ringMat.version;
    const prevDragonMatRef = dragonBodyMat;
    setVfxIntensity(0.85);
    expect(SHARED_VFX_INTENSITY_UNIFORM.value).toBeCloseTo(0.85, 6);
    expect(ringMat.version).toBe(prevRingVer);
    expect(dragonBodyMat).toBe(prevDragonMatRef);
    expect(dragonBodyMat.opacity).toBeCloseTo(0.85, 6);
    expect(spearHeadMat.opacity).toBeCloseTo(0.85, 6);
    expect(spikeMat.opacity).toBeCloseTo(0.9 * 0.85, 6);

    afterimages.dispose();
    skillFx.dispose();
    fireballs.dispose();
    sword.dispose();
    dragon.dispose();
    spears.dispose();
    vfx.dispose();
    disposeModel();
  });

  it('mounts the "Độ đậm hiệu ứng" slider (20%-100%, step 5%) in SettingsModal and applies live to localStorage & shaders', () => {
    const mem = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: mem,
      configurable: true,
      writable: true,
    });
    const docStub = new StubDomElement('document') as unknown as Document & {
      createElement: (tag: string) => StubDomElement;
      createElementNS: (_ns: string, tag: string) => StubDomElement;
      createTextNode: (text: string) => StubDomElement;
    };
    (docStub as unknown as { createElement: (tag: string) => StubDomElement }).createElement = (tag: string) =>
      new StubDomElement(tag);
    (docStub as unknown as { createElementNS: (_ns: string, tag: string) => StubDomElement }).createElementNS = (
      _ns: string,
      tag: string
    ) => new StubDomElement(tag);
    (docStub as unknown as { createTextNode: (text: string) => StubDomElement }).createTextNode = (text: string) => {
      const n = new StubDomElement('#text');
      n.textContent = text;
      return n;
    };
    Object.defineProperty(globalThis, 'document', {
      value: docStub,
      configurable: true,
      writable: true,
    });

    const mockParam = () => ({
      value: 1,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    });
    const audio = createAudioEngine({
      createContext: () =>
        ({
          state: 'running',
          currentTime: 0,
          sampleRate: 44100,
          destination: {},
          resume: vi.fn(async () => {}),
          close: vi.fn(async () => {}),
          createGain: vi.fn(() => ({ gain: mockParam(), connect: vi.fn() })),
          createDynamicsCompressor: vi.fn(() => ({
            threshold: mockParam(),
            knee: mockParam(),
            ratio: mockParam(),
            attack: mockParam(),
            release: mockParam(),
            connect: vi.fn(),
          })),
          createOscillator: vi.fn(() => ({
            type: 'sine',
            frequency: mockParam(),
            connect: vi.fn(),
            start: vi.fn(),
            stop: vi.fn(),
          })),
          createBufferSource: vi.fn(() => ({
            buffer: null,
            loop: false,
            connect: vi.fn(),
            disconnect: vi.fn(),
            start: vi.fn(),
            stop: vi.fn(),
          })),
          createBiquadFilter: vi.fn(() => ({
            type: 'lowpass',
            frequency: mockParam(),
            Q: mockParam(),
            connect: vi.fn(),
          })),
          createBuffer: vi.fn((c: number, len: number, sr: number) => ({
            numberOfChannels: c,
            length: len,
            sampleRate: sr,
            duration: len / sr,
            getChannelData: () => new Float32Array(len),
          })),
          decodeAudioData: vi.fn(async () => null),
        }) as unknown as AudioContext,
      storage: mem,
      fetcher: vi.fn(async () => new Response(null, { status: 404 })),
    });
    const settingsStore = createSettingsStore(mem);
    const uiAudio = createUiAudioController(audio, settingsStore);
    const container = new StubDomElement('div');
    const modal = createSettingsModal({
      settingsStore,
      uiAudio,
      onClose: () => {},
    });
    modal.mount(container as unknown as HTMLElement);

    const slider = container.querySelector('[data-testid="slider-vfx-intensity"]');
    expect(slider).not.toBeNull();
    expect(slider!.min).toBe('20');
    expect(slider!.max).toBe('100');
    expect(slider!.step).toBe('5');
    expect(slider!.value).toBe('50');

    const row = slider!.parentNode!;
    expect(row.children[0]!.textContent).toBe('Độ đậm hiệu ứng');
    expect(t('settings.vfxIntensity')).toBe('Độ đậm hiệu ứng');
    expect(row.children[2]!.textContent).toBe('50%');

    // Drag slider to 75%
    slider!.value = '75';
    slider!.dispatchEvent({ type: 'input' });
    expect(row.children[2]!.textContent).toBe('75%');
    expect(getVfxIntensity()).toBe(0.75);
    expect(mem.getItem(VFX_INTENSITY_STORAGE_KEY)).toBe('0.75');
    expect(SHARED_VFX_INTENSITY_UNIFORM.value).toBe(0.75);

    modal.unmount();
    uiAudio.dispose();
    audio.dispose();
  });
});
