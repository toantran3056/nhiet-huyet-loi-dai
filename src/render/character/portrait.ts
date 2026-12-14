import * as THREE from 'three';
import { createCharacterAnimController, type CharacterAnimController } from './anims';
import { createCharacterModel, type CharacterModelHandle } from './model';
import type { CharacterVariant } from './textures';

const PORTRAIT_SIZE = 192;
const FULL_BODY_WIDTH = 360;
const FULL_BODY_HEIGHT = 440;

export type CharacterPortraitMode = 'face' | 'fullBody';

export interface RenderCharacterPortraitOptions {
  readonly mode?: CharacterPortraitMode;
  readonly width?: number;
  readonly height?: number;
  readonly transparentBackground?: boolean;
}

const portraitCache = new Map<string, string>();
const fullBodyCache = new Map<string, string>();
const fullBodyInFlight = new Map<string, Promise<string | null>>();

const portraitKey = (characterId: string, variant: CharacterVariant): string =>
  `${characterId}:${variant}`;

function cacheForMode(mode: CharacterPortraitMode): Map<string, string> {
  return mode === 'fullBody' ? fullBodyCache : portraitCache;
}

function linearToSrgbByte(linear01: number): number {
  const c = Math.max(0, Math.min(1, linear01));
  const srgb = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(srgb * 255)));
}

function hasWebGlContext(renderer: THREE.WebGLRenderer | null | undefined): renderer is THREE.WebGLRenderer {
  if (!renderer || typeof document === 'undefined') return false;
  try {
    const gl = renderer.getContext();
    if (!gl) return false;
    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) return false;
    return true;
  } catch {
    return false;
  }
}

function frameFullBodyCamera(
  model: CharacterModelHandle,
  cam: THREE.PerspectiveCamera,
  sc: number
): void {
  const yaw = 0.28;
  const pitch = THREE.MathUtils.degToRad(7);
  const cosP = Math.cos(pitch);
  const dir = new THREE.Vector3(cosP * Math.sin(yaw), Math.sin(pitch), cosP * Math.cos(yaw)).normalize();
  const forward = dir.clone().negate();
  const camRight = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
  const camUp = new THREE.Vector3().crossVectors(camRight, forward).normalize();

  const target = new THREE.Vector3(0, 1.04 * sc, 0);
  let dist = 4.45 * sc;

  const box = new THREE.Box3();
  try {
    box.setFromObject(model.group);
  } catch {
    box.makeEmpty();
  }
  if (!box.isEmpty() && Number.isFinite(box.min.x) && Number.isFinite(box.max.y)) {
    const boxCenter = box.getCenter(new THREE.Vector3());
    const corners = [
      new THREE.Vector3(box.min.x, box.min.y, box.min.z),
      new THREE.Vector3(box.min.x, box.min.y, box.max.z),
      new THREE.Vector3(box.min.x, box.max.y, box.min.z),
      new THREE.Vector3(box.min.x, box.max.y, box.max.z),
      new THREE.Vector3(box.max.x, box.min.y, box.min.z),
      new THREE.Vector3(box.max.x, box.min.y, box.max.z),
      new THREE.Vector3(box.max.x, box.max.y, box.min.z),
      new THREE.Vector3(box.max.x, box.max.y, box.max.z),
    ];
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    const rel = new THREE.Vector3();
    for (const c of corners) {
      rel.subVectors(c, boxCenter);
      const u = rel.dot(camRight);
      const v = rel.dot(camUp);
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    target
      .copy(boxCenter)
      .addScaledVector(camRight, (minU + maxU) * 0.5)
      .addScaledVector(camUp, (minV + maxV) * 0.5);

    const tanHalfY = Math.tan(THREE.MathUtils.degToRad(cam.fov * 0.5));
    const tanHalfX = tanHalfY * Math.max(0.25, cam.aspect);
    const fill = 0.88;
    let reqDist = 2.4 * sc;
    for (const c of corners) {
      rel.subVectors(c, target);
      const du = Math.abs(rel.dot(camRight));
      const dv = Math.abs(rel.dot(camUp));
      const dw = rel.dot(dir);
      reqDist = Math.max(reqDist, dw + Math.max(dv / (fill * tanHalfY), du / (fill * tanHalfX)));
    }
    if (Number.isFinite(reqDist) && reqDist > 0.5) {
      dist = reqDist;
    }
  }

  cam.position.copy(target).addScaledVector(dir, dist);
  cam.lookAt(target);
}

/**
 * Clears cached portrait data URLs (mainly for testing).
 */
export function clearCharacterPortraitCache(): void {
  portraitCache.clear();
  fullBodyCache.clear();
  fullBodyInFlight.clear();
}

/**
 * Returns cached portrait data URL for a variant if already rendered.
 */
export function getCachedCharacterPortrait(
  variant: CharacterVariant,
  characterId: string = 'thietThuong',
  mode: CharacterPortraitMode = 'face'
): string | null {
  return cacheForMode(mode).get(portraitKey(characterId, variant)) ?? null;
}

/**
 * Renders the character once into an offscreen `WebGLRenderTarget` (face close-up 192px for HUD,
 * or transparent full-body 360x440 for the online room), tone-maps & converts to sRGB PNG data URL,
 * and caches it per `characterId:variant`.
 */
export function renderCharacterPortrait(
  renderer: THREE.WebGLRenderer,
  model: CharacterModelHandle,
  ctrl: CharacterAnimController,
  options: RenderCharacterPortraitOptions = {}
): string | null {
  const mode: CharacterPortraitMode = options.mode ?? 'face';
  const cache = cacheForMode(mode);
  const charId = model.characterId ?? 'thietThuong';
  const key = portraitKey(charId, model.variant);
  const cached = cache.get(key);
  if (cached) return cached;

  if (!hasWebGlContext(renderer)) return null;

  const isFullBody = mode === 'fullBody';
  const width = Math.max(1, Math.round(options.width ?? (isFullBody ? FULL_BODY_WIDTH : PORTRAIT_SIZE)));
  const height = Math.max(1, Math.round(options.height ?? (isFullBody ? FULL_BODY_HEIGHT : PORTRAIT_SIZE)));
  const transparentBg = options.transparentBackground ?? isFullBody;

  const prevParent = model.group.parent;
  const prevPos = model.group.position.clone();
  const prevRot = model.group.rotation.clone();
  const prevVisible = model.group.visible;
  const prevAnim = ctrl.currentAnim;
  const prevTick = ctrl.currentTick;
  const prevPaused = ctrl.isPaused;

  const prevTarget = renderer.getRenderTarget();
  const prevClearAlpha = renderer.getClearAlpha();
  const prevClearColor = renderer.getClearColor(new THREE.Color());
  const prevShadowEnabled = renderer.shadowMap.enabled;
  const prevToneMapping = renderer.toneMapping;

  const rt = new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false,
  });

  const portraitScene = new THREE.Scene();
  const bgColor = new THREE.Color(model.variant === 'azure' ? 0x22324d : 0x451c1d);
  if (!transparentBg) {
    portraitScene.background = bgColor;
  }

  const hemi = new THREE.HemisphereLight(0xeef6ff, 0x7d7064, 1.05);
  const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.45);
  keyLight.position.set(1.3, 2.1, 2.6);
  const fill = new THREE.DirectionalLight(0xc4deff, 0.52);
  fill.position.set(-1.6, 1.3, 1.4);
  const rim = new THREE.DirectionalLight(0xffe0a8, 0.58);
  rim.position.set(-0.6, 2.2, -1.8);
  portraitScene.add(hemi, keyLight, fill, rim);

  const sc = Math.max(1, model.group.scale.y || 1);
  const cam = new THREE.PerspectiveCamera(isFullBody ? 30 : 32, width / height, 0.1, (isFullBody ? 20 : 15) * sc);
  if (!isFullBody) {
    const camZ = sc > 1.2 ? 1.15 * sc : 0.96;
    cam.position.set(0.14 * sc, 1.54 * sc, camZ);
    cam.lookAt(0, (sc > 1.2 ? 1.48 : 1.45) * sc, 0.04 * sc);
  }
  cam.layers.enable(0);

  let dataUrl: string | null = null;

  try {
    ctrl.play('idle', 0);
    ctrl.setPaused(true);

    model.group.position.set(0, 0, 0);
    model.group.rotation.set(0, 0, 0);
    model.group.visible = true;
    portraitScene.add(model.group);
    model.group.updateMatrixWorld(true);

    if (isFullBody) {
      frameFullBodyCamera(model, cam, sc);
    }

    renderer.shadowMap.enabled = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(rt);
    if (transparentBg) {
      renderer.setClearColor(0x000000, 0);
    } else {
      renderer.setClearColor(bgColor, 1);
    }
    renderer.clear(true, true, false);
    renderer.render(portraitScene, cam);

    const raw = new Uint8Array(width * height * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, width, height, raw);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const imgData = ctx.createImageData(width, height);
      const dst = imgData.data;
      // Flip Y from WebGL bottom-up origin and convert linear -> sRGB with gentle highlight rolloff
      for (let y = 0; y < height; y += 1) {
        const srcRow = height - 1 - y;
        for (let x = 0; x < width; x += 1) {
          const sOff = (srcRow * width + x) * 4;
          const dOff = (y * width + x) * 4;
          const aByte = raw[sOff + 3] ?? 255;
          if (transparentBg && aByte === 0) {
            dst[dOff] = 0;
            dst[dOff + 1] = 0;
            dst[dOff + 2] = 0;
            dst[dOff + 3] = 0;
            continue;
          }
          const aScale = transparentBg && aByte > 0 && aByte < 255 ? 255 / aByte : 1;
          const rLin = ((raw[sOff] ?? 0) / 255) * aScale;
          const gLin = ((raw[sOff + 1] ?? 0) / 255) * aScale;
          const bLin = ((raw[sOff + 2] ?? 0) / 255) * aScale;
          // Soft neutral filmic rolloff
          const rMapped = (rLin * 1.18) / (1 + rLin * 0.22);
          const gMapped = (gLin * 1.18) / (1 + gLin * 0.22);
          const bMapped = (bLin * 1.18) / (1 + bLin * 0.22);
          dst[dOff] = linearToSrgbByte(rMapped);
          dst[dOff + 1] = linearToSrgbByte(gMapped);
          dst[dOff + 2] = linearToSrgbByte(bMapped);
          dst[dOff + 3] = aByte;
        }
      }
      ctx.putImageData(imgData, 0, 0);
      dataUrl = canvas.toDataURL('image/png');
      cache.set(key, dataUrl);
    }
  } catch {
    dataUrl = null;
  } finally {
    model.group.removeFromParent();
    if (prevParent) {
      prevParent.add(model.group);
    }
    model.group.position.copy(prevPos);
    model.group.rotation.copy(prevRot);
    model.group.visible = prevVisible;
    ctrl.play(prevAnim, prevTick);
    ctrl.setPaused(prevPaused);
    model.group.updateMatrixWorld(true);

    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClearColor, prevClearAlpha);
    renderer.shadowMap.enabled = prevShadowEnabled;
    renderer.toneMapping = prevToneMapping;

    rt.dispose();
  }

  return dataUrl;
}

/**
 * Loads a character model through `model.ts`'s shared `gltfCache` and renders a cached
 * transparent full-body portrait on the caller's existing `WebGLRenderer`.
 * Returns `null` quietly when WebGL or assets are unavailable.
 */
export async function renderCharacterFullBodyPortrait(
  renderer: THREE.WebGLRenderer | null | undefined,
  characterId: string = 'thietThuong',
  variant: CharacterVariant = 'azure'
): Promise<string | null> {
  const key = portraitKey(characterId, variant);
  const cached = fullBodyCache.get(key);
  if (cached) return cached;

  if (!hasWebGlContext(renderer)) return null;

  const pending = fullBodyInFlight.get(key);
  if (pending) return pending;

  const task = (async (): Promise<string | null> => {
    let model: CharacterModelHandle | null = null;
    let ctrl: CharacterAnimController | null = null;
    try {
      model = await createCharacterModel({ characterId, variant });
      if (!hasWebGlContext(renderer)) return null;
      ctrl = createCharacterAnimController(model);
      return renderCharacterPortrait(renderer, model, ctrl, { mode: 'fullBody' });
    } catch {
      return null;
    } finally {
      ctrl?.dispose();
      if (model) {
        model.group.removeFromParent();
        model.rig.skeleton.dispose();
        model.dispose();
      }
      fullBodyInFlight.delete(key);
    }
  })();

  fullBodyInFlight.set(key, task);
  return task;
}
