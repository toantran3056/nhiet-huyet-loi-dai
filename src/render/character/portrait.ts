import * as THREE from 'three';
import type { CharacterAnimController } from './anims';
import type { CharacterModelHandle } from './model';
import type { CharacterVariant } from './textures';

const PORTRAIT_SIZE = 192;
const portraitCache = new Map<string, string>();
const portraitKey = (characterId: string, variant: CharacterVariant): string =>
  `${characterId}:${variant}`;

function linearToSrgbByte(linear01: number): number {
  const c = Math.max(0, Math.min(1, linear01));
  const srgb = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(srgb * 255)));
}

/**
 * Clears cached portrait data URLs (mainly for testing).
 */
export function clearCharacterPortraitCache(): void {
  portraitCache.clear();
}

/**
 * Returns cached portrait data URL for a variant if already rendered.
 */
export function getCachedCharacterPortrait(
  variant: CharacterVariant,
  characterId: string = 'thietThuong'
): string | null {
  return portraitCache.get(portraitKey(characterId, variant)) ?? null;
}

/**
 * Renders the character's heroic face once into an offscreen `WebGLRenderTarget`,
 * tone-maps & converts to sRGB PNG data URL, and caches it per variant so the HUD
 * displays a crisp 3D face portrait with zero ongoing render cost.
 */
export function renderCharacterPortrait(
  renderer: THREE.WebGLRenderer,
  model: CharacterModelHandle,
  ctrl: CharacterAnimController
): string | null {
  const cached = portraitCache.get(portraitKey(model.characterId ?? 'thietThuong', model.variant));
  if (cached) return cached;

  if (typeof document === 'undefined') return null;
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    gl = renderer.getContext();
  } catch {
    return null;
  }
  if (!gl) return null;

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

  const rt = new THREE.WebGLRenderTarget(PORTRAIT_SIZE, PORTRAIT_SIZE, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false,
  });

  const portraitScene = new THREE.Scene();
  portraitScene.background = new THREE.Color(model.variant === 'azure' ? 0x22324d : 0x451c1d);

  const hemi = new THREE.HemisphereLight(0xeef6ff, 0x7d7064, 1.05);
  const key = new THREE.DirectionalLight(0xfff1d6, 1.45);
  key.position.set(1.3, 2.1, 2.6);
  const fill = new THREE.DirectionalLight(0xc4deff, 0.52);
  fill.position.set(-1.6, 1.3, 1.4);
  const rim = new THREE.DirectionalLight(0xffe0a8, 0.58);
  rim.position.set(-0.6, 2.2, -1.8);
  portraitScene.add(hemi, key, fill, rim);

  const sc = Math.max(1, model.group.scale.y || 1);
  const camZ = sc > 1.2 ? 1.15 * sc : 0.96;
  const cam = new THREE.PerspectiveCamera(32, 1, 0.1, 15 * sc);
  cam.position.set(0.14 * sc, 1.54 * sc, camZ);
  cam.lookAt(0, (sc > 1.2 ? 1.48 : 1.45) * sc, 0.04 * sc);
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

    renderer.shadowMap.enabled = false;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(portraitScene.background, 1);
    renderer.clear(true, true, false);
    renderer.render(portraitScene, cam);

    const raw = new Uint8Array(PORTRAIT_SIZE * PORTRAIT_SIZE * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE, raw);

    const canvas = document.createElement('canvas');
    canvas.width = PORTRAIT_SIZE;
    canvas.height = PORTRAIT_SIZE;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const imgData = ctx.createImageData(PORTRAIT_SIZE, PORTRAIT_SIZE);
      const dst = imgData.data;
      // Flip Y from WebGL bottom-up origin and convert linear -> sRGB with gentle highlight rolloff
      for (let y = 0; y < PORTRAIT_SIZE; y += 1) {
        const srcRow = PORTRAIT_SIZE - 1 - y;
        for (let x = 0; x < PORTRAIT_SIZE; x += 1) {
          const sOff = (srcRow * PORTRAIT_SIZE + x) * 4;
          const dOff = (y * PORTRAIT_SIZE + x) * 4;
          const rLin = (raw[sOff] ?? 0) / 255;
          const gLin = (raw[sOff + 1] ?? 0) / 255;
          const bLin = (raw[sOff + 2] ?? 0) / 255;
          // Soft neutral filmic rolloff
          const rMapped = (rLin * 1.18) / (1 + rLin * 0.22);
          const gMapped = (gLin * 1.18) / (1 + gLin * 0.22);
          const bMapped = (bLin * 1.18) / (1 + bLin * 0.22);
          dst[dOff] = linearToSrgbByte(rMapped);
          dst[dOff + 1] = linearToSrgbByte(gMapped);
          dst[dOff + 2] = linearToSrgbByte(bMapped);
          dst[dOff + 3] = raw[sOff + 3] ?? 255;
        }
      }
      ctx.putImageData(imgData, 0, 0);
      dataUrl = canvas.toDataURL('image/png');
      portraitCache.set(portraitKey(model.characterId ?? 'thietThuong', model.variant), dataUrl);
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

    rt.dispose();
  }

  return dataUrl;
}
