import { isTouchFirstDevice } from '../ui/TouchControls';
import { guardViewport, screenBox } from '../ui/viewportGuard';
import * as THREE from 'three';
import type { SimMatchMode } from '../sim/types';
import { PALETTE } from './palette';
import {
  createArenaTextures,
  createOutlineMesh,
  createSurfaceMaterial,
  type SurfaceMaterialKind,
  type SurfaceMaterialOptions,
} from './materials';
import { setSpringWarmupTicks } from './character/anims';
import { setArmIkPasses } from './character/rig';
import { setBodyLodThresholds } from './character/lod';
import { createSnowCitadelArena, type SnowCitadelArenaHandle } from './arena';
import { mergeNormalized, transformGeometry } from './arena/geometryUtils';
import {
  dropToMinimalTier,
  getMemoryTier,
  getRememberedAutoPreset,
  hadGraphicsLoss,
  rememberAutoPreset,
  rememberGraphicsLoss,
} from './deviceTier';
import { createAdaptiveQuality, type QualitySetting } from './adaptiveQuality';
import { getQualityPixelRatio, setupLightingAndPost, type RenderQuality } from './post';

import {
  ARENA_TEXTURE_KEYS,
  getSurfaceTextures,
  getTextureMemoryBreakdown,
  hasSurfaceTextures,
  setTextureMaxAnisotropy,
  type TextureKey,
} from './texgen';

export { createSurfaceMaterial, type SurfaceMaterialKind, type SurfaceMaterialOptions };
export { ARENA_TEXTURE_KEYS, getSurfaceTextures, getTextureMemoryBreakdown, hasSurfaceTextures, type TextureKey };
export type { QualitySetting, RenderQuality };
export { getQualityPixelRatio };
export * from './character';
export * from './vfx';
export {
  createTamLoEntities,
  preloadTamLoModels,
  type TamLoEntitiesHandle,
  type TamLoEntitiesOptions,
  type TamLoEntitiesStats,
  type TamLoPickBounds,
} from './arena/tamLoEntities';

export interface ArenaSceneOptions {
  /** Phones / tablets: the graphics context was taken away (true) or came back (false). */
  onGraphicsLost?: (lost: boolean) => void;
  /** Preserves the WebGL drawing buffer so 2D filmstrip canvases can copy rendered frames reliably. */
  preserveDrawingBuffer?: boolean;
  /** Initial canvas pixel dimensions; defaults to `window.innerWidth x window.innerHeight`. */
  initialWidth?: number;
  initialHeight?: number;
  /** Optional explicit DPR cap / override. */
  pixelRatio?: number;
  /** Disables automatic resize tracking when the scene renders offscreen tiles of fixed size. */
  disableAutoResize?: boolean;
  /** Graphics preset: `high` SSAO + 3072 shadow, `medium` 1536 shadow, `low` no shadow/SSAO/bloom + 0.75 render scale; `auto` follows the frame rate. */
  quality?: QualitySetting;
  /** Arena geometry layout (`'loiDai'` default or `'theLucChien'`). */
  arenaMode?: SimMatchMode;
}

export interface ArenaSceneHandle {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly domElement: HTMLCanvasElement;
  setSize(width: number, height: number, pixelRatio?: number): void;
  setQuality(quality: QualitySetting): void;
  setArenaMode(mode: SimMatchMode): void;
  preloadArenaMode?(mode: SimMatchMode): void;
  getArenaMode(): SimMatchMode;
  setTlcGatesOpen(open: boolean, instant?: boolean): void;
  setTlcGateElapsed(realSecondsSinceOpen: number | null): void;
  /** Preset in use right now ('auto' resolves to one of the three). */
  getQuality(): RenderQuality;
  getShadowMapSize(): number;
  isSsaoEnabled(): boolean;
  compile(targetCamera?: THREE.Camera): void;
  update(deltaSeconds: number, cameraFocus?: THREE.Vector3): void;
  getDrawCalls(): number;
  getTriangles(): number;
  dispose(): void;
}

export interface ScaleMarkerHandle {
  group: THREE.Group;
  dispose(): void;
}

/**
 * Creates a clean 1.70m character-scale gauge post (0.0m to 1.70m)
 * with subtle 0.5m, 1.0m, and 1.70m measurement rings.
 */
export function createCharacterScaleMarker(accentColor: number = PALETTE.jadeMarker): ScaleMarkerHandle {
  const group = new THREE.Group();

  const baseGeo = new THREE.CylinderGeometry(0.24, 0.28, 0.12, 14);
  transformGeometry(baseGeo, { y: 0.06 });

  const shaftGeo = new THREE.CylinderGeometry(0.085, 0.105, 1.48, 14);
  transformGeometry(shaftGeo, { y: 0.12 + 0.74 });

  const bodyGeo = mergeNormalized([baseGeo, shaftGeo]);
  baseGeo.dispose();
  shaftGeo.dispose();

  const ring05 = new THREE.TorusGeometry(0.105, 0.018, 8, 16);
  transformGeometry(ring05, { y: 0.5, rx: Math.PI / 2 });
  const ring10 = new THREE.TorusGeometry(0.102, 0.018, 8, 16);
  transformGeometry(ring10, { y: 1.0, rx: Math.PI / 2 });
  const collarTop = new THREE.CylinderGeometry(0.115, 0.095, 0.05, 14);
  transformGeometry(collarTop, { y: 1.595 });
  const topCap = new THREE.SphereGeometry(0.08, 12, 10);
  // Sphere radius 0.08 centered at 1.62 -> exact top at y = 1.70m
  transformGeometry(topCap, { y: 1.62 });

  const goldGeo = mergeNormalized([ring05, ring10, collarTop, topCap]);
  ring05.dispose();
  ring10.dispose();
  collarTop.dispose();
  topCap.dispose();

  const bodyMat = createSurfaceMaterial('lacquer', { color: accentColor, rimStrength: 0.28 });
  const goldMat = createSurfaceMaterial('metal', {
    color: PALETTE.gold,
    rimColor: PALETTE.goldBright,
    rimStrength: 0.35,
  });

  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  const bodyOutline = createOutlineMesh(bodyMesh, { thickness: 0.01 });

  const goldMesh = new THREE.Mesh(goldGeo, goldMat);
  goldMesh.castShadow = true;

  group.add(bodyMesh, bodyOutline, goldMesh);

  return {
    group,
    dispose(): void {
      bodyGeo.dispose();
      bodyMat.dispose();
      bodyOutline.geometry.dispose();
      (bodyOutline.material as THREE.Material).dispose();
      goldGeo.dispose();
      goldMat.dispose();
    },
  };
}

/**
 * Initializes the WebGL renderer, camera, lighting, post-processing pipeline,
 * and the procedural "Quảng Trường Tuyết Thành" arena.
 */
const AUTO_START = { full: 'high', mobile: 'medium', minimal: 'low' } as const;

export function createArenaScene(
  container: HTMLElement,
  options: ArenaSceneOptions = {}
): ArenaSceneHandle {
  const scene = new THREE.Scene();

  const width = Math.max(1, Math.round(options.initialWidth ?? (window.innerWidth || 1)));
  const height = Math.max(1, Math.round(options.initialHeight ?? (window.innerHeight || 1)));
  const camera = new THREE.PerspectiveCamera(56, width / height, 0.2, 540);

  const renderer = new THREE.WebGLRenderer({
    powerPreference: 'high-performance',
    antialias: false,
    stencil: false,
    preserveDrawingBuffer: Boolean(options.preserveDrawingBuffer),
  });
  let currentSetting: QualitySetting = options.quality ?? 'high';
  const adaptive = createAdaptiveQuality(currentSetting, hadGraphicsLoss() ? 'low' : (getRememberedAutoPreset() ?? AUTO_START[getMemoryTier()]));
  renderer.setPixelRatio(options.pixelRatio ?? getQualityPixelRatio(adaptive.preset, window.devicePixelRatio || 1));
  renderer.setSize(width, height);
  renderer.domElement.style.display = 'block';
  container.appendChild(renderer.domElement);

  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
  setTextureMaxAnisotropy(maxAnisotropy);

  const post = setupLightingAndPost(renderer, scene, camera, adaptive.preset);
  const applyCharacterQuality = (q: RenderQuality): void => {
    setArmIkPasses(q === 'low' ? 4 : 8);
    setSpringWarmupTicks(q === 'low' ? 6 : 24);
    setBodyLodThresholds(q === 'low' ? { d1: 4, d2: 9.5, d3: 17 } : q === 'medium' ? { d1: 5.5, d2: 13, d3: 21 } : { d1: 6.5, d2: 16 });
  };
  applyCharacterQuality(adaptive.preset);
  // Tam Lo ground detail texture layer: skipped on the 'low' quality preset.
  const applyArenaDetailQuality = (root: THREE.Object3D, q: RenderQuality): void => {
    root.traverse((o) => {
      const env = o.userData?.tamLoEnv as { setDetailLayer?: (on: boolean) => void } | undefined;
      env?.setDetailLayer?.(q !== 'low');
    });
  };
  const sharedArenaTextures = createArenaTextures();
  let currentArenaMode: SimMatchMode = options.arenaMode ?? 'loiDai';
  post.setArenaMode(currentArenaMode);
  const arenaCache = new Map<SimMatchMode, SnowCitadelArenaHandle>();
  let arena = createSnowCitadelArena(post.sunDirection, currentArenaMode, sharedArenaTextures);
  arenaCache.set(currentArenaMode, arena);
  scene.add(arena.group);
  applyArenaDetailQuality(arena.group, adaptive.preset);
  // The root scene is never transformed; skipping its per-frame matrix flag stops the whole static arena from being recomputed.
  scene.matrixAutoUpdate = false;

  const bufSize = new THREE.Vector2();
  const syncDiagDataset = (): void => {
    renderer.getDrawingBufferSize(bufSize);
    const mem = getTextureMemoryBreakdown();
    const ds = renderer.domElement.dataset;
    ds.drawingBuffer = `${bufSize.x}x${bufSize.y}`;
    ds.pixelRatio = String(renderer.getPixelRatio());
    ds.maxAnisotropy = String(maxAnisotropy);
    ds.texMemMb = mem.totalMB.toFixed(2);
    ds.quality = post.getQuality();
    ds.ssao = String(post.isSsaoEnabled());
    ds.shadowSize = String(post.getShadowMapSize());
  };
  syncDiagDataset();

  // Fixed presets keep their own resolution; only 'auto' follows the frame rate. Off under automation (headless perf / shot
  // scripts), with explicit pixel ratios and offscreen tiles.
  const adaptiveAllowed =
    !options.disableAutoResize && options.pixelRatio === undefined && !(typeof navigator !== 'undefined' && navigator.webdriver);
  const applyPreset = (q: RenderQuality): void => {
    if (q === post.getQuality()) return;
    post.setQuality(q);
    applyCharacterQuality(q);
    applyArenaDetailQuality(scene, q);
  };
  let lastFrameMs = 0;
  const stepAdaptive = (): void => {
    // Real frame time: the callers clamp their delta, which would make a throttled (covered) window look like a slow machine.
    const now = performance.now();
    const dt = lastFrameMs > 0 ? (now - lastFrameMs) / 1000 : 0;
    lastFrameMs = now;
    if (!adaptiveAllowed || !adaptive.step(dt)) return;
    if (adaptive.preset !== post.getQuality() && adaptive.preset !== 'high') rememberAutoPreset(adaptive.preset);
    applyPreset(adaptive.preset);
    fitWindow();
  };

  let elapsedSeconds = 0;
  const defaultFocus = new THREE.Vector3(0, 0, 0);

  const setSize = (nextWidthRaw: number, nextHeightRaw: number, pixelRatioOverride?: number): void => {
    const nextWidth = Math.max(1, Math.round(nextWidthRaw));
    const nextHeight = Math.max(1, Math.round(nextHeightRaw));
    camera.aspect = nextWidth / nextHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(
      pixelRatioOverride ??
        options.pixelRatio ??
        getQualityPixelRatio(post.getQuality(), window.devicePixelRatio || 1) * adaptive.scale
    );
    renderer.setSize(nextWidth, nextHeight);
    post.setSize(nextWidth, nextHeight);
    syncDiagDataset();
  };

  // `innerWidth` is wrong while the browser magnifies the page and right after some rotations; the HUD's own area is not.
  const fitWindow = (): void => {
    const box = screenBox();
    setSize(box.width, box.height);
  };

  const handleResize = (): void => {
    if (options.disableAutoResize) return;
    fitWindow();
  };

  window.addEventListener('resize', handleResize);
  const stopGuard =
    container === document.body && !options.disableAutoResize && isTouchFirstDevice() ? guardViewport(renderer.domElement, fitWindow) : null;

  // Phones may take the graphics context away. three.js restores it by itself; if it never comes back the canvas would stay
  // black, so reload in the smallest memory tier (an online match is rejoined automatically).
  let contextTimer = 0;
  const onContextLost = (): void => {
    window.clearTimeout(contextTimer);
    if (getMemoryTier() === 'full') return;
    options.onGraphicsLost?.(true);
    contextTimer = window.setTimeout(() => {
      // In the background the context legitimately stays away until the player returns.
      if (document.hidden) return onContextLost();
      dropToMinimalTier();
      window.location.reload();
    }, 4000);
  };
  const onContextRestored = (): void => {
    window.clearTimeout(contextTimer);
    if (getMemoryTier() === 'full') return;
    // Every shader is rebuilt now anyway, so this is the cheapest moment to switch to the lightest preset.
    rememberGraphicsLoss();
    if (!options.disableAutoResize && adaptive.dropToLow()) {
      applyPreset(adaptive.preset);
      fitWindow();
    }
    options.onGraphicsLost?.(false);
  };
  renderer.domElement.addEventListener('webglcontextlost', onContextLost);
  renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

  return {
    scene,
    camera,
    renderer,
    domElement: renderer.domElement,
    setSize,
    setQuality(quality: QualitySetting): void {
      if (quality === currentSetting) return;
      currentSetting = quality;
      if (quality === 'auto') rememberAutoPreset(null);
      adaptive.reset(quality, AUTO_START[getMemoryTier()]);
      applyPreset(adaptive.preset);
      if (!options.disableAutoResize) fitWindow();
      syncDiagDataset();
    },
    setArenaMode(mode: SimMatchMode): void {
      if (mode === currentArenaMode) return;
      currentArenaMode = mode;
      scene.remove(arena.group);
      post.setArenaMode(mode);
      let next = arenaCache.get(mode);
      if (!next) {
        next = createSnowCitadelArena(post.sunDirection, mode, sharedArenaTextures);
        arenaCache.set(mode, next);
      }
      arena = next;
      scene.add(arena.group);
      applyArenaDetailQuality(arena.group, post.getQuality());
    },
    preloadArenaMode(mode: SimMatchMode): void {
      if (!arenaCache.has(mode)) {
        arenaCache.set(mode, createSnowCitadelArena(post.sunDirection, mode, sharedArenaTextures));
      }
    },
    getArenaMode(): SimMatchMode {
      return currentArenaMode;
    },
    setTlcGatesOpen(open: boolean, instant = false): void {
      arena.setGatesOpen(open, instant);
    },
    setTlcGateElapsed(realSecondsSinceOpen: number | null): void {
      arena.setGateElapsed(realSecondsSinceOpen);
    },
    getQuality(): RenderQuality {
      return post.getQuality();
    },
    getShadowMapSize(): number {
      return post.getShadowMapSize();
    },
    isSsaoEnabled(): boolean {
      return post.isSsaoEnabled();
    },
    compile(targetCamera?: THREE.Camera): void {
      // The scene is drawn into the post-processing buffer: programs differ from those of the screen, so compile for a buffer.
      const buffer = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(buffer);
      renderer.compile(scene, targetCamera ?? camera);
      // Characters turn see-through when they fade or hide: that is another program, wanted before the first time it shows.
      const solid = new Set<THREE.Material>();
      const fading = (o: THREE.Object3D): void => {
        const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) if (!m.transparent) solid.add(m);
      };
      scene.traverse((o) => {
        if ((o as THREE.SkinnedMesh).isSkinnedMesh || o.name.startsWith('held-weapon')) fading(o);
        // Siege minions and the monsters without bones fade out as they die, too.
        else if (/^tam-lo-(minion|monster)-/.test(o.name)) o.traverse(fading);
      });
      // Same for the pictures of the minions: every match shows them, a whole wave at once. Monsters may stay unseen, so
      // devices with little memory load theirs when they are met.
      const soon = getMemoryTier() === 'full' ? /^tam-lo-(minion|monster)-/ : /^tam-lo-minion-/;
      const pictures = new Set<THREE.Texture>();
      scene.traverse((o) => {
        if (!soon.test(o.name)) return;
        o.traverse((k) => {
          const mat = (k as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
            for (const v of Object.values(m)) if (v instanceof THREE.Texture && v.image && !v.isRenderTargetTexture) pictures.add(v);
          }
        });
      });
      pictures.forEach((p) => renderer.initTexture(p));
      const flip = (transparent: boolean): void =>
        solid.forEach((m) => {
          m.transparent = transparent;
          m.needsUpdate = true;
        });
      flip(true);
      renderer.compile(scene, targetCamera ?? camera);
      flip(false);
      renderer.setRenderTarget(previous);
      buffer.dispose();
    },
    update(deltaSeconds: number, cameraFocus?: THREE.Vector3): void {
      elapsedSeconds += deltaSeconds;
      arena.update(elapsedSeconds, cameraFocus ?? defaultFocus, deltaSeconds);
      post.render(deltaSeconds);
      stepAdaptive();
    },
    getDrawCalls(): number {
      return renderer.info.render.calls;
    },
    getTriangles(): number {
      return renderer.info.render.triangles;
    },
    dispose(): void {
      window.removeEventListener('resize', handleResize);
      stopGuard?.();
      window.clearTimeout(contextTimer);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      for (const cachedArena of arenaCache.values()) {
        cachedArena.dispose(false);
      }
      arenaCache.clear();
      sharedArenaTextures.dispose();
      post.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
