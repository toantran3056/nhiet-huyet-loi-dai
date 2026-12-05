import * as THREE from 'three';
import { PALETTE } from './palette';
import {
  createOutlineMesh,
  createSurfaceMaterial,
  type SurfaceMaterialKind,
  type SurfaceMaterialOptions,
} from './materials';
import { setSpringWarmupTicks } from './character/anims';
import { setArmIkPasses } from './character/rig';
import { createSnowCitadelArena } from './arena';
import { mergeNormalized, transformGeometry } from './arena/geometryUtils';
import { getQualityPixelRatio, setupLightingAndPost, type RenderQuality } from './post';

import {
  getTextureMemoryBreakdown,
  setTextureMaxAnisotropy,
} from './texgen';

export { createSurfaceMaterial, type SurfaceMaterialKind, type SurfaceMaterialOptions };
export { getTextureMemoryBreakdown };
export type { RenderQuality };
export { getQualityPixelRatio };
export * from './character';
export * from './vfx';

export interface ArenaSceneOptions {
  /** Preserves the WebGL drawing buffer so 2D filmstrip canvases can copy rendered frames reliably. */
  preserveDrawingBuffer?: boolean;
  /** Initial canvas pixel dimensions; defaults to `window.innerWidth x window.innerHeight`. */
  initialWidth?: number;
  initialHeight?: number;
  /** Optional explicit DPR cap / override. */
  pixelRatio?: number;
  /** Disables automatic resize tracking when the scene renders offscreen tiles of fixed size. */
  disableAutoResize?: boolean;
  /** Graphics preset: `high` SSAO + 4096 shadow, `medium` 2048 shadow + DPR 1.5, `low` no shadow/SSAO/bloom + 0.75 render scale. */
  quality?: RenderQuality;
}

export interface ArenaSceneHandle {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly domElement: HTMLCanvasElement;
  setSize(width: number, height: number, pixelRatio?: number): void;
  setQuality(quality: RenderQuality): void;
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
export function createArenaScene(
  container: HTMLElement,
  options: ArenaSceneOptions = {}
): ArenaSceneHandle {
  const scene = new THREE.Scene();

  const width = Math.max(1, Math.round(options.initialWidth ?? (window.innerWidth || 1)));
  const height = Math.max(1, Math.round(options.initialHeight ?? (window.innerHeight || 1)));
  const camera = new THREE.PerspectiveCamera(56, width / height, 0.2, 260);

  const renderer = new THREE.WebGLRenderer({
    powerPreference: 'high-performance',
    antialias: false,
    stencil: false,
    preserveDrawingBuffer: Boolean(options.preserveDrawingBuffer),
  });
  renderer.setPixelRatio(options.pixelRatio ?? getQualityPixelRatio(options.quality ?? 'high', window.devicePixelRatio || 1));
  renderer.setSize(width, height);
  renderer.domElement.style.display = 'block';
  container.appendChild(renderer.domElement);

  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
  setTextureMaxAnisotropy(maxAnisotropy);

  const post = setupLightingAndPost(renderer, scene, camera, options.quality ?? 'high');
  const applyCharacterQuality = (q: RenderQuality): void => {
    setArmIkPasses(q === 'low' ? 4 : 8);
    setSpringWarmupTicks(q === 'low' ? 6 : 24);
  };
  applyCharacterQuality(options.quality ?? 'high');
  const arena = createSnowCitadelArena(post.sunDirection);
  scene.add(arena.group);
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

  let elapsedSeconds = 0;
  const defaultFocus = new THREE.Vector3(0, 0, 0);

  const setSize = (nextWidthRaw: number, nextHeightRaw: number, pixelRatioOverride?: number): void => {
    const nextWidth = Math.max(1, Math.round(nextWidthRaw));
    const nextHeight = Math.max(1, Math.round(nextHeightRaw));
    camera.aspect = nextWidth / nextHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(
      pixelRatioOverride ?? options.pixelRatio ?? getQualityPixelRatio(post.getQuality(), window.devicePixelRatio || 1)
    );
    renderer.setSize(nextWidth, nextHeight);
    post.setSize(nextWidth, nextHeight);
    syncDiagDataset();
  };

  const handleResize = (): void => {
    if (options.disableAutoResize) return;
    setSize(window.innerWidth || 1, window.innerHeight || 1);
  };

  window.addEventListener('resize', handleResize);

  return {
    scene,
    camera,
    renderer,
    domElement: renderer.domElement,
    setSize,
    setQuality(quality: RenderQuality): void {
      if (quality === post.getQuality()) return;
      post.setQuality(quality);
      applyCharacterQuality(quality);
      if (!options.disableAutoResize) setSize(window.innerWidth || 1, window.innerHeight || 1);
      syncDiagDataset();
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
      renderer.compile(scene, targetCamera ?? camera);
    },
    update(deltaSeconds: number, cameraFocus?: THREE.Vector3): void {
      elapsedSeconds += deltaSeconds;
      arena.update(elapsedSeconds, cameraFocus ?? defaultFocus);
      post.render(deltaSeconds);
    },
    getDrawCalls(): number {
      return renderer.info.render.calls;
    },
    getTriangles(): number {
      return renderer.info.render.triangles;
    },
    dispose(): void {
      window.removeEventListener('resize', handleResize);
      arena.dispose();
      post.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
