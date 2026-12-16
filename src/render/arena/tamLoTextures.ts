import * as THREE from 'three';
import { assetUrl } from '../../assetUrl';
import { getTextureMaxAnisotropy } from '../texgen';

export type TamLoDetailTexKey = 'grass' | 'dirt' | 'plaza' | 'riverbed' | 'forest';

export const TAM_LO_MACRO_ART_URL = '/tamlo/map-art.webp';

export const TAM_LO_DETAIL_TEX_URLS: Readonly<Record<TamLoDetailTexKey, string>> = {
  grass: '/tamlo/tex/grass.webp',
  dirt: '/tamlo/tex/dirt.webp',
  plaza: '/tamlo/tex/plaza.webp',
  riverbed: '/tamlo/tex/riverbed.webp',
  forest: '/tamlo/tex/forest.webp',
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
 * Loads `public/tamlo/map-art.webp` and any user-provided textures in `public/tamlo/tex/*.webp`,
 * invoking callbacks as textures become ready. Missing files resolve cleanly to `null`.
 */
export function loadTamLoArenaTexturesAsync(callbacks: {
  isDisposed(): boolean;
  onMacroLoaded(tex: THREE.Texture): void;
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
        callbacks.onDetailLoaded(key, tex);
      }),
    );
  }

  return Promise.all(tasks).then(() => undefined);
}
