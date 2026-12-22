import * as THREE from 'three';
import { getMemoryLimits, shrinkTexture } from '../deviceTier';
import { assetUrl } from '../../assetUrl';
import { getTextureMaxAnisotropy } from '../texgen';

/** Ground detail textures (task 32): meadow, forest floor, dirt road, flagstones, cliff rock, riverbed, riverbank. */
export type TamLoDetailTexKey = 'co' | 'rung' | 'duong' | 'daLat' | 'vachDa' | 'soiSuoi' | 'boSuoi';

/**
 * Mean linear RGB of each texture file (printed by tools/optimize-ground-tex.mjs). The ground shader divides the texture by
 * this, so the detail layer only adds contrast around the map-art colours and never shifts them.
 */
export const TAM_LO_GROUND_TEX_AVG: Readonly<Record<TamLoDetailTexKey, readonly [number, number, number]>> = {
  co: [0.1222, 0.1333, 0.0362],
  rung: [0.0632, 0.0338, 0.0173],
  duong: [0.354, 0.2094, 0.0963],
  daLat: [0.2233, 0.2034, 0.1572],
  vachDa: [0.2194, 0.1881, 0.1416],
  soiSuoi: [0.1713, 0.1416, 0.1021],
  boSuoi: [0.2843, 0.2198, 0.1299],
};

export const TAM_LO_DETAIL_KEYS: readonly TamLoDetailTexKey[] = ['co', 'rung', 'duong', 'daLat', 'vachDa', 'soiSuoi', 'boSuoi'];

export const TAM_LO_MACRO_ART_URL = '/tamlo/map-art.webp';

export const TAM_LO_DETAIL_TEX_URLS: Readonly<Record<TamLoDetailTexKey, string>> = {
  co: '/tamlo/tex/co.webp',
  rung: '/tamlo/tex/rung.webp',
  duong: '/tamlo/tex/duong.webp',
  daLat: '/tamlo/tex/da-lat.webp',
  vachDa: '/tamlo/tex/vach-da.webp',
  soiSuoi: '/tamlo/tex/soi-suoi.webp',
  boSuoi: '/tamlo/tex/bo-suoi.webp',
};

export interface TamLoLoadedTextures {
  readonly macroMap: THREE.Texture | null;
  readonly details: Readonly<Partial<Record<TamLoDetailTexKey, THREE.Texture>>>;
}

/**
 * Fetches an image texture silently. If missing (404, non-image, or Vite HTML SPA fallback),
 * returns `null` without logging any console error or throwing.
 */
export async function loadOptionalTamLoImageTexture(
  rawUrl: string,
  opts: { readonly repeat?: boolean; readonly srgb?: boolean } = {},
): Promise<THREE.Texture | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function' || typeof Image === 'undefined') {
    return null;
  }
  const url = assetUrl(rawUrl);
  if (url.startsWith('/') && typeof location !== 'undefined' && !/^https?:/i.test(location.href)) {
    return null;
  }

  let objectUrl: string | null = null;
  try {
    const resp = await fetch(url);
    if (!resp || !resp.ok) return null;
    const ct = (resp.headers?.get?.('content-type') ?? '').toLowerCase();
    if (ct.includes('text/html') || (ct !== '' && !ct.startsWith('image/'))) {
      return null;
    }
    const blob = await resp.blob();
    if (!blob || blob.size === 0) return null;
    if (blob.type && !blob.type.toLowerCase().startsWith('image/')) {
      return null;
    }

    objectUrl = URL.createObjectURL(blob);
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = objectUrl!;
    });
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      return null;
    }

    const tex = new THREE.Texture(img);
    tex.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    const wrap = opts.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tex.wrapS = wrap;
    tex.wrapT = wrap;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = getTextureMaxAnisotropy();
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

/**
 * Downscales the loaded macro map-art image to a tiny blurred 64x64 texture (~2.5m/texel across 160m)
 * so the ground shader gets smooth low-frequency region tinting with zero extra download bytes and no blurry details.
 */
function buildBlurredMacroTintTexture(img: HTMLImageElement): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  try {
    const tmp = document.createElement('canvas');
    tmp.width = 256;
    tmp.height = 256;
    const tctx = tmp.getContext('2d');
    if (!tctx) return null;
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(img, 0, 0, 256, 256);

    const out = document.createElement('canvas');
    out.width = 64;
    out.height = 64;
    const octx = out.getContext('2d');
    if (!octx) return null;
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    if ('filter' in octx) octx.filter = 'blur(1.5px)';
    octx.drawImage(tmp, 0, 0, 64, 64);

    const tex = new THREE.CanvasTexture(out);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

/**
 * Loads `public/tamlo/map-art.webp` and the ground detail textures in `public/tamlo/tex/*.webp`,
 * invoking callbacks as textures become ready. Missing files resolve cleanly to `null`.
 */
export function loadTamLoArenaTexturesAsync(callbacks: {
  isDisposed(): boolean;
  onMacroLoaded(tex: THREE.Texture): void;
  onMacroTintLoaded?(tex: THREE.Texture): void;
  onDetailLoaded(key: TamLoDetailTexKey, tex: THREE.Texture): void;
}): Promise<void> {
  const tasks: Array<Promise<void>> = [];

  tasks.push(
    loadOptionalTamLoImageTexture(TAM_LO_MACRO_ART_URL, { repeat: false, srgb: true }).then((tex) => {
      if (!tex) return;
      if (callbacks.isDisposed()) {
        tex.dispose();
        return;
      }
      callbacks.onMacroLoaded(tex);
      if (callbacks.onMacroTintLoaded && tex.image instanceof HTMLImageElement) {
        const tintTex = buildBlurredMacroTintTexture(tex.image);
        if (tintTex) {
          if (callbacks.isDisposed()) tintTex.dispose();
          else callbacks.onMacroTintLoaded(tintTex);
        }
      }
    }),
  );

  for (const key of Object.keys(TAM_LO_DETAIL_TEX_URLS) as TamLoDetailTexKey[]) {
    tasks.push(
      loadOptionalTamLoImageTexture(TAM_LO_DETAIL_TEX_URLS[key], { repeat: true, srgb: true }).then((tex) => {
        if (!tex) return;
        if (callbacks.isDisposed()) {
          tex.dispose();
          return;
        }
        shrinkTexture(tex, getMemoryLimits().surface);
        callbacks.onDetailLoaded(key, tex);
      }),
    );
  }

  return Promise.all(tasks).then(() => undefined);
}
