import type { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type * as THREE from 'three';

/**
 * Phones and tablets close a page that uses too much memory, which the player sees as "thrown back to the title screen".
 * - `full`: computers, original textures.
 * - `mobile`: touch devices, textures reduced (~1/4 of the memory).
 * - `minimal`: a touch device whose page already died while loading a match; reduced once more.
 */
export type MemoryTier = 'full' | 'mobile' | 'minimal';

const MINIMAL_KEY = 'hkghpvp.memory.minimal';
const LOADING_KEY = 'hkghpvp.memory.loading';

interface TierLimits {
  /** Largest side of a model texture (px). */
  readonly model: number;
  /** Largest side of a ground / wall texture (px). */
  readonly surface: number;
  readonly shadow: number;
}
const LIMITS: Readonly<Record<MemoryTier, TierLimits>> = {
  full: { model: Infinity, surface: Infinity, shadow: Infinity },
  mobile: { model: 512, surface: 512, shadow: 2048 },
  minimal: { model: 256, surface: 256, shadow: 1024 },
};

let tier: MemoryTier | null = null;
let recovered = false;

function store(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window[kind];
  } catch {
    return null;
  }
}

function detectTier(): MemoryTier {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'full';
  // Dev/test: ?memory=full|mobile|minimal
  const forced = new URLSearchParams(window.location?.search ?? '').get('memory');
  if (forced === 'full' || forced === 'mobile' || forced === 'minimal') return forced;
  // Primary pointer is a finger: phones and tablets (iPad included), not laptops that merely have a touch screen.
  if (!window.matchMedia('(pointer: coarse)').matches) return 'full';
  if (store('sessionStorage')?.getItem(LOADING_KEY)) {
    recovered = true;
    store('sessionStorage')?.removeItem(LOADING_KEY);
    store('localStorage')?.setItem(MINIMAL_KEY, '1');
  }
  return store('localStorage')?.getItem(MINIMAL_KEY) ? 'minimal' : 'mobile';
}

export function getMemoryTier(): MemoryTier {
  return (tier ??= detectTier());
}

/** A tablet or phone with 8 GB or more (only Chrome tells) has room for sharper textures. */
const ROOMY_MOBILE: TierLimits = { model: 1024, surface: 1024, shadow: 2048 };

export function getMemoryLimits(): TierLimits {
  const t = getMemoryTier();
  if (t === 'mobile' && ((navigator as { deviceMemory?: number }).deviceMemory ?? 0) >= 8) return ROOMY_MOBILE;
  return LIMITS[t];
}

/** True when this page load follows one that died while a match was loading. */
export function wasRecoveredFromCrash(): boolean {
  getMemoryTier();
  return recovered;
}

/**
 * Marks the heavy part of a match start. If the browser kills the page the mark is still there on the next load; a normal
 * reload / close, or switching to another app, removes it (none of these fire on a kill). Returns the function that ends the marked part.
 */
export function markHeavyLoad(): () => void {
  if (getMemoryTier() === 'full') return () => undefined;
  const clear = (): void => {
    store('sessionStorage')?.removeItem(LOADING_KEY);
    window.removeEventListener('pagehide', clear);
    document.removeEventListener('visibilitychange', onHidden);
  };
  const onHidden = (): void => {
    if (document.hidden) clear();
  };
  try {
    store('sessionStorage')?.setItem(LOADING_KEY, '1');
  } catch {
    return () => undefined;
  }
  window.addEventListener('pagehide', clear);
  document.addEventListener('visibilitychange', onHidden);
  return clear;
}

const AUTO_PRESET_KEY = 'hkghpvp.auto.preset';
const AUTO_PRESET_DAYS = 1;

/** 'Auto' had to go down to this preset here: the next visits start on it instead of lagging again until it is found out. */
export function rememberAutoPreset(preset: 'medium' | 'low' | null): void {
  try {
    if (preset) store('localStorage')?.setItem(AUTO_PRESET_KEY, `${preset}:${Date.now()}`);
    else store('localStorage')?.removeItem(AUTO_PRESET_KEY);
  } catch {
    // Storage blocked: the level is found out again on every visit.
  }
}

/** Forgotten after a day, so a faster game version or a repaired machine gets its picture back. */
export function getRememberedAutoPreset(): 'medium' | 'low' | null {
  const [preset, at] = (store('localStorage')?.getItem(AUTO_PRESET_KEY) ?? '').split(':');
  if (preset !== 'medium' && preset !== 'low') return null;
  const age = Date.now() - Number(at);
  return age >= 0 && age < AUTO_PRESET_DAYS * 86_400_000 ? preset : null;
}

const GFX_LOST_KEY = 'hkghpvp.gfx.lost';

/** The browser took the graphics context away once in this tab: later matches start on the lightest preset (Auto quality only). */
export function rememberGraphicsLoss(): void {
  try {
    store('sessionStorage')?.setItem(GFX_LOST_KEY, '1');
  } catch {
    // Storage blocked: only the current match is lightened.
  }
}

export function hadGraphicsLoss(): boolean {
  return getMemoryTier() !== 'full' && store('sessionStorage')?.getItem(GFX_LOST_KEY) === '1';
}

/** The graphics context was lost and did not come back: continue in the smallest tier after a reload. */
export function dropToMinimalTier(): void {
  if (getMemoryTier() === 'full') return;
  try {
    store('localStorage')?.setItem(MINIMAL_KEY, '1');
  } catch {
    // Storage blocked: the reload still helps.
  }
}

type SizedImage = CanvasImageSource & { readonly width: number; readonly height: number; close?: () => void };

/** Replaces the texture's image with one no larger than `maxSide`, and frees the original pixels. */
export function shrinkTexture(tex: THREE.Texture, maxSide: number): void {
  const img = tex.source.data as SizedImage | null;
  if (!img || !(img.width > 0) || Math.max(img.width, img.height) <= maxSide) return;
  const k = maxSide / Math.max(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * k));
  canvas.height = Math.max(1, Math.round(img.height * k));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  tex.source.data = canvas;
  tex.needsUpdate = true;
  if (typeof img.close === 'function') img.close();
  else if (img instanceof HTMLCanvasElement) img.width = img.height = 0;
}

let queue: Promise<unknown> = Promise.resolve();

/** Loads a .glb. On phones: one at a time (each decodes to ~24 MB) and with its textures reduced right away. */
export function loadGlb(loader: GLTFLoader, url: string): Promise<GLTF> {
  const { model } = getMemoryLimits();
  if (model === Infinity) return loader.loadAsync(url);
  const job = queue.then(async () => {
    const gltf = await loader.loadAsync(url);
    const seen = new Set<object>();
    gltf.scene.traverse((o) => {
      const material = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const m of material ? (Array.isArray(material) ? material : [material]) : []) {
        for (const v of Object.values(m) as unknown[]) {
          const tex = v as THREE.Texture | null;
          if (!tex?.isTexture || seen.has(tex.source)) continue;
          seen.add(tex.source);
          shrinkTexture(tex, model);
        }
      }
    });
    return gltf;
  });
  queue = job.catch(() => undefined);
  return job;
}
