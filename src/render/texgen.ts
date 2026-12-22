import * as THREE from 'three';
import { getMemoryLimits, shrinkTexture } from './deviceTier';
import { PALETTE_HEX } from './palette';

export type TextureKey =
  | 'courtyard'
  | 'medallion'
  | 'roofTile'
  | 'eaveTile'
  | 'plaster'
  | 'crimsonColumn'
  | 'crimsonLacquer'
  | 'wood'
  | 'window'
  | 'door'
  | 'awning'
  | 'banner'
  | 'stone'
  | 'bronze'
  | 'plaque'
  | 'lantern'
  | 'pine'
  | 'snow';

export interface SurfaceTextureBundle {
  readonly key: TextureKey;
  readonly map: THREE.CanvasTexture;
  readonly normalMap?: THREE.CanvasTexture;
  readonly aoMap?: THREE.CanvasTexture;
  readonly emissiveMap?: THREE.CanvasTexture;
}

export interface TextureMemoryEntry {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly mipmapped: boolean;
  readonly bytes: number;
}

let configuredMaxAnisotropy = 8;
const bundleCache = new Map<TextureKey, SurfaceTextureBundle>();
const repeatVariantCache = new Map<string, THREE.Texture>();

/**
 * Sets the WebGL hardware max anisotropy (`renderer.capabilities.getMaxAnisotropy()`),
 * updating any already-cached textures and applying to all future textures.
 */
export function setTextureMaxAnisotropy(maxAnisotropy: number): void {
  const clamped = Math.max(1, Math.floor(maxAnisotropy));
  configuredMaxAnisotropy = clamped;
  for (const bundle of bundleCache.values()) {
    bundle.map.anisotropy = clamped;
    if (bundle.normalMap) bundle.normalMap.anisotropy = clamped;
    if (bundle.aoMap) bundle.aoMap.anisotropy = clamped;
    if (bundle.emissiveMap) bundle.emissiveMap.anisotropy = clamped;
  }
  for (const tex of repeatVariantCache.values()) {
    tex.anisotropy = clamped;
  }
}

export function getTextureMaxAnisotropy(): number {
  return configuredMaxAnisotropy;
}

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D canvas context for procedural texture.');
  }
  return [canvas, ctx];
}

function configureTexture(
  tex: THREE.CanvasTexture,
  isColorData: boolean,
  wrap: THREE.Wrapping = THREE.RepeatWrapping,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  tex.colorSpace = isColorData ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeatX, repeatY);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = configuredMaxAnisotropy;
  tex.needsUpdate = true;
  // Every painter is done with its canvas by now, so phones may replace it with a smaller one.
  shrinkTexture(tex, getMemoryLimits().surface);
  return tex;
}

/**
 * Returns a lightweight texture view sharing the exact same GPU `THREE.Source`
 * when a caller needs a custom repeat/wrap without duplicating VRAM.
 */
export function getTextureWithRepeat(
  base: THREE.CanvasTexture,
  repeatX: number,
  repeatY: number,
  wrap: THREE.Wrapping = THREE.RepeatWrapping
): THREE.Texture {
  if (
    base.repeat.x === repeatX &&
    base.repeat.y === repeatY &&
    base.wrapS === wrap &&
    base.wrapT === wrap
  ) {
    return base;
  }
  const cacheKey = `${base.uuid}:${repeatX.toFixed(4)}:${repeatY.toFixed(4)}:${wrap}`;
  const existing = repeatVariantCache.get(cacheKey);
  if (existing) {
    return existing;
  }
  const view = new THREE.Texture(base.image);
  view.source = base.source;
  view.colorSpace = base.colorSpace;
  view.wrapS = wrap;
  view.wrapT = wrap;
  view.repeat.set(repeatX, repeatY);
  view.generateMipmaps = true;
  view.minFilter = THREE.LinearMipmapLinearFilter;
  view.magFilter = THREE.LinearFilter;
  view.anisotropy = configuredMaxAnisotropy;
  view.needsUpdate = true;
  repeatVariantCache.set(cacheKey, view);
  return view;
}

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hash2D(ix: number, iy: number, seed: number): number {
  let n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967296;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Generates a seamless periodic 2D FBM noise buffer of size `size x size` in [0, 1].
 */
function buildPeriodicFbmBuffer(size: number, baseFreq: number, octaves: number, seed: number): Float32Array {
  const buf = new Float32Array(size * size);
  let amp = 0.5;
  let norm = 0;
  for (let oct = 0; oct < octaves; oct++) {
    const period = Math.max(2, baseFreq << oct);
    const invSize = period / size;
    for (let y = 0; y < size; y++) {
      const fy = y * invSize;
      const y0 = Math.floor(fy) % period;
      const y1 = (y0 + 1) % period;
      const ty = fy - Math.floor(fy);
      const sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < size; x++) {
        const fx = x * invSize;
        const x0 = Math.floor(fx) % period;
        const x1 = (x0 + 1) % period;
        const tx = fx - Math.floor(fx);
        const sx = tx * tx * (3 - 2 * tx);

        const n00 = hash2D(x0, y0, seed + oct * 97);
        const n10 = hash2D(x1, y0, seed + oct * 97);
        const n01 = hash2D(x0, y1, seed + oct * 97);
        const n11 = hash2D(x1, y1, seed + oct * 97);
        const nx0 = n00 + (n10 - n00) * sx;
        const nx1 = n01 + (n11 - n01) * sx;
        const idx = y * size + x;
        buf[idx] = (buf[idx] ?? 0) + (nx0 + (nx1 - nx0) * sy) * amp;
      }
    }
    norm += amp;
    amp *= 0.5;
  }
  const invNorm = 1 / (norm || 1);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = (buf[i] ?? 0) * invNorm;
  }
  return buf;
}

let sharedNoise512: Float32Array | null = null;
function getSharedNoise512(): Float32Array {
  if (!sharedNoise512) {
    sharedNoise512 = buildPeriodicFbmBuffer(512, 8, 4, 42197);
  }
  return sharedNoise512;
}

/**
 * Fast separable box blur in O(W*H) for smooth cavity AO and beveled height edges.
 */
function boxBlur(src: Float32Array, w: number, h: number, radius: number, tileable: boolean): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const k = radius * 2 + 1;
  const invK = 1 / k;

  const sampleX = (x: number, y: number): number => {
    const cx = tileable ? ((x % w) + w) % w : Math.max(0, Math.min(w - 1, x));
    return src[y * w + cx] ?? 0;
  };
  const sampleTmpY = (x: number, y: number): number => {
    const cy = tileable ? ((y % h) + h) % h : Math.max(0, Math.min(h - 1, y));
    return tmp[cy * w + x] ?? 0;
  };

  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let dx = -radius; dx <= radius; dx++) {
      acc += sampleX(dx, y);
    }
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc * invK;
      acc += sampleX(x + radius + 1, y) - sampleX(x - radius, y);
    }
  }

  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      acc += sampleTmpY(x, dy);
    }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = acc * invK;
      acc += sampleTmpY(x, y + radius + 1) - sampleTmpY(x, y - radius);
    }
  }

  return dst;
}

/**
 * Converts a scalar height map [0..1] into a tangent-space normalMap (3x3 Sobel)
 * and optionally a multi-radius cavity aoMap.
 * Note on CanvasTexture polarity (`flipY = true`):
 * +dx moves right (+u), so positive dx tilts normal left (-X).
 * +dy moves down (-v), so positive dy tilts normal up (+v / +Y).
 */
function buildMapsFromHeight(
  height: Float32Array,
  w: number,
  h: number,
  opts: {
    tileable: boolean;
    normalStrength: number;
    generateAo: boolean;
    aoStrength?: number;
    minAo?: number;
    aoRadiusSmall?: number;
    aoRadiusLarge?: number;
    extraCrevice?: Float32Array;
    wrap?: THREE.Wrapping;
    repeatX?: number;
    repeatY?: number;
  }
): { normalMap: THREE.CanvasTexture; aoMap?: THREE.CanvasTexture } {
  const [nCanvas, nCtx] = makeCanvas(w, h);
  const nImg = nCtx.createImageData(w, h);
  const nData = nImg.data;
  const strength = opts.normalStrength;
  const tile = opts.tileable;

  for (let y = 0; y < h; y++) {
    const ym1 = tile ? (y - 1 + h) % h : Math.max(0, y - 1);
    const yp1 = tile ? (y + 1) % h : Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const xm1 = tile ? (x - 1 + w) % w : Math.max(0, x - 1);
      const xp1 = tile ? (x + 1) % w : Math.min(w - 1, x + 1);

      const tl = height[ym1 * w + xm1] ?? 0;
      const tc = height[ym1 * w + x] ?? 0;
      const tr = height[ym1 * w + xp1] ?? 0;
      const ml = height[y * w + xm1] ?? 0;
      const mr = height[y * w + xp1] ?? 0;
      const bl = height[yp1 * w + xm1] ?? 0;
      const bc = height[yp1 * w + x] ?? 0;
      const br = height[yp1 * w + xp1] ?? 0;

      const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const gy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);

      const nx = -gx * strength;
      const ny = gy * strength;
      const invLen = 1 / Math.hypot(nx, ny, 1);

      const p = (y * w + x) * 4;
      nData[p] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      nData[p + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      nData[p + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      nData[p + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const wrap = opts.wrap ?? (tile ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping);
  const rx = opts.repeatX ?? 1;
  const ry = opts.repeatY ?? 1;
  const normalMap = configureTexture(new THREE.CanvasTexture(nCanvas), false, wrap, rx, ry);

  if (!opts.generateAo) {
    return { normalMap };
  }

  const rSmall = opts.aoRadiusSmall ?? Math.max(2, Math.round(w / 180));
  const rLarge = opts.aoRadiusLarge ?? Math.max(5, Math.round(w / 64));
  const blurS = boxBlur(height, w, h, rSmall, tile);
  const blurL = boxBlur(height, w, h, rLarge, tile);

  const [aCanvas, aCtx] = makeCanvas(w, h);
  const aImg = aCtx.createImageData(w, h);
  const aData = aImg.data;
  const aoStrength = opts.aoStrength ?? 2.2;
  const minAo = opts.minAo ?? 0.28;
  const extra = opts.extraCrevice;

  for (let i = 0; i < w * h; i++) {
    const hVal = height[i] ?? 0;
    const localMean = (blurS[i] ?? 0) * 0.55 + (blurL[i] ?? 0) * 0.45;
    const cavity = Math.max(0, localMean - hVal);
    const extraVal = extra ? (extra[i] ?? 0) : 0;
    const ao = clamp01(Math.max(minAo, 1.0 - cavity * aoStrength - extraVal));
    const byteVal = Math.round(ao * 255);
    const p = i * 4;
    aData[p] = byteVal;
    aData[p + 1] = byteVal;
    aData[p + 2] = byteVal;
    aData[p + 3] = 255;
  }
  aCtx.putImageData(aImg, 0, 0);
  const aoMap = configureTexture(new THREE.CanvasTexture(aCanvas), false, wrap, rx, ry);

  return { normalMap, aoMap };
}

function readCanvasHeight(canvas: HTMLCanvasElement): Float32Array {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i++) {
    out[i] = (data[i * 4] ?? 0) / 255;
  }
  return out;
}

/**
 * 1. COURTYARD STONE (2048x2048):
 * Seamless 16x16 herringbone stone slabs with beveled edges, dark mortar grooves,
 * per-brick +-6% color shift, gentle center dome & wear, mineral speckles, and snow in crevices.
 */
function generateCourtyardBundle(): SurfaceTextureBundle {
  const size = 2048;
  const noise512 = getSharedNoise512();

  const [cCanvas, cCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const cData = cImg.data;
  const height = new Float32Array(size * size);
  const extraCrevice = new Float32Array(size * size);

  const halfGap = 4.2;
  const bevelW = 12.0;
  const cornerR = 6.0;

  for (let py = 0; py < size; py++) {
    const j = py >> 7; // floor(py / 128)
    const ly = py & 127;
    const ny = py & 511;
    const ny2 = (py * 3) & 511;

    for (let px = 0; px < size; px++) {
      const i = px >> 7;
      const lx = px & 127;
      const d = (i - j) & 3;

      let bi = i;
      let bj = j;
      let bw = 256;
      let bh = 128;
      let bx = lx;
      let by = ly;

      if (d === 1) {
        bi = (i - 1) & 15;
        bx = lx + 128;
      } else if (d === 3) {
        bw = 128;
        bh = 256;
      } else if (d === 2) {
        bj = (j - 1) & 15;
        bw = 128;
        bh = 256;
        by = ly + 128;
      }
      bi &= 15;
      bj &= 15;

      // Exact rounded-box SDF inside brick (0..bw, 0..bh)
      const hHalfW = bw * 0.5 - halfGap - cornerR;
      const hHalfH = bh * 0.5 - halfGap - cornerR;
      const qx = Math.abs(bx - bw * 0.5) - hHalfW;
      const qy = Math.abs(by - bh * 0.5) - hHalfH;
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - cornerR;

      const nx = px & 511;
      const nx2 = (px * 3) & 511;
      const nLow = noise512[ny * 512 + nx] ?? 0.5;
      const nHigh = noise512[ny2 * 512 + nx2] ?? 0.5;
      const chipJitter = (nHigh - 0.5) * 3.4;

      const distIn = -(outside + chipJitter); // > 0 inside stone slab, <= 0 in mortar
      const idx = py * size + px;

      // Normalized distance from slab center for subtle foot-traffic dome & wear
      const uNorm = (bx - bw * 0.5) / (bw * 0.5);
      const vNorm = (by - bh * 0.5) / (bh * 0.5);
      const centerWear = clamp01(1.0 - (uNorm * uNorm * 0.65 + vNorm * vNorm * 0.65));

      let hVal: number;
      let r: number;
      let g: number;
      let b: number;

      if (distIn <= 0) {
        // Mortar groove + patchy frost/snow tucked into crevices
        const mortarDepth = clamp01(-distIn / 6.0);
        const snowPatchNoise = nLow * 0.7 + hash2D(bi, bj, 811) * 0.3;
        const creviceSnow = smoothstep(0.56, 0.72, snowPatchNoise) * (1.0 - mortarDepth * 0.35);

        hVal = 0.08 + nHigh * 0.06 + creviceSnow * 0.14;
        extraCrevice[idx] = 0.42 * (1.0 - creviceSnow * 0.65);

        const mr = 86 + nHigh * 14;
        const mg = 81 + nHigh * 13;
        const mb = 76 + nHigh * 12;
        r = mr + (234 - mr) * creviceSnow;
        g = mg + (242 - mg) * creviceSnow;
        b = mb + (254 - mb) * creviceSnow;
      } else {
        const bevelT = smoothstep(0, bevelW, distIn);
        const dome = 0.075 * centerWear;
        const vein = Math.sin((px * 0.032 + py * 0.021) + nLow * 4.8) * 0.5 + 0.5;
        const mineral = (nHigh - 0.5) * 0.07 + (vein - 0.5) * 0.025;

        hVal = clamp01(0.24 + bevelT * 0.60 + dome + mineral);

        // Per-brick +-6% color variation + subtle warm/cool mineral bias
        const brickVar = 1.0 + (hash2D(bi, bj, 107) - 0.5) * 0.12;
        const warmShift = (hash2D(bi, bj, 313) - 0.5) * 7.0;
        const fleckSeed = hash2D(px >> 1, py >> 1, 991);
        const fleck = fleckSeed > 0.94 ? 11 : fleckSeed < 0.06 ? -12 : 0;

        // Exposed chamfer highlights near upper bevel lip & worn smooth center
        const bevelTint = (1.0 - bevelT) * -10.0 + centerWear * 8.5 + (nLow - 0.5) * 14.0 + (nHigh - 0.5) * 9.0 + fleck;
        r = clamp01(((164 + warmShift) * brickVar + bevelTint) / 255) * 255;
        g = clamp01((156 * brickVar + bevelTint) / 255) * 255;
        b = clamp01(((147 - warmShift * 0.6) * brickVar + bevelTint) / 255) * 255;

        // Tiny dust/snow wisps lingering right at the inner bevel lip
        if (distIn < 4.5) {
          const lipSnow = smoothstep(0.64, 0.78, nLow * 0.75 + hash2D(bi, bj, 811) * 0.25) * (1.0 - distIn / 4.5);
          r += (234 - r) * lipSnow * 0.75;
          g += (242 - g) * lipSnow * 0.75;
          b += (253 - b) * lipSnow * 0.75;
        }
      }

      height[idx] = hVal;
      const p = idx * 4;
      cData[p] = r;
      cData[p + 1] = g;
      cData[p + 2] = b;
      cData[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.RepeatWrapping, 6, 6);
  const { normalMap, aoMap } = buildMapsFromHeight(height, size, size, {
    tileable: true,
    normalStrength: 4.8,
    generateAo: true,
    aoStrength: 2.35,
    minAo: 0.22,
    aoRadiusSmall: 4,
    aoRadiusLarge: 14,
    extraCrevice,
    repeatX: 6,
    repeatY: 6,
  });

  return { key: 'courtyard', map, normalMap, aoMap };
}

/**
 * 2. CENTRAL COURTYARD MEDALLION (1024x1024):
 * Carved concentric stone rings, radial dividers, lotus petals, and brass inlay borders.
 */
function generateMedallionBundle(): SurfaceTextureBundle {
  const size = 1024;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const cx = size / 2;
  const cy = size / 2;

  cCtx.clearRect(0, 0, size, size);

  const drawRing = (rOuter: number, rInner: number, fill: string, stroke: string) => {
    cCtx.save();
    cCtx.beginPath();
    cCtx.arc(cx, cy, rOuter, 0, Math.PI * 2);
    cCtx.arc(cx, cy, rInner, 0, Math.PI * 2, true);
    cCtx.fillStyle = fill;
    cCtx.fill();
    cCtx.strokeStyle = stroke;
    cCtx.lineWidth = 3.5;
    cCtx.beginPath();
    cCtx.arc(cx, cy, rOuter, 0, Math.PI * 2);
    cCtx.stroke();
    cCtx.beginPath();
    cCtx.arc(cx, cy, rInner, 0, Math.PI * 2);
    cCtx.stroke();
    cCtx.restore();
  };

  drawRing(488, 452, 'rgba(116, 108, 100, 0.44)', 'rgba(64, 56, 48, 0.62)');
  drawRing(444, 428, 'rgba(214, 168, 76, 0.56)', 'rgba(132, 98, 40, 0.58)');

  cCtx.strokeStyle = 'rgba(72, 62, 54, 0.45)';
  cCtx.lineWidth = 3;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    cCtx.beginPath();
    cCtx.moveTo(cx + Math.cos(a) * 340, cy + Math.sin(a) * 340);
    cCtx.lineTo(cx + Math.cos(a) * 488, cy + Math.sin(a) * 488);
    cCtx.stroke();
  }

  drawRing(340, 312, 'rgba(134, 124, 114, 0.44)', 'rgba(76, 66, 58, 0.58)');

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    cCtx.save();
    cCtx.translate(cx, cy);
    cCtx.rotate(a);
    cCtx.fillStyle = i % 2 === 0 ? 'rgba(216, 172, 80, 0.48)' : 'rgba(176, 66, 56, 0.36)';
    cCtx.strokeStyle = 'rgba(92, 68, 44, 0.55)';
    cCtx.lineWidth = 3;
    cCtx.beginPath();
    cCtx.moveTo(210, 0);
    cCtx.quadraticCurveTo(260, -45, 308, 0);
    cCtx.quadraticCurveTo(260, 45, 210, 0);
    cCtx.fill();
    cCtx.stroke();
    cCtx.restore();
  }

  drawRing(208, 188, 'rgba(218, 172, 82, 0.55)', 'rgba(116, 86, 40, 0.62)');

  cCtx.fillStyle = 'rgba(160, 152, 142, 0.36)';
  cCtx.beginPath();
  cCtx.arc(cx, cy, 186, 0, Math.PI * 2);
  cCtx.fill();

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    cCtx.save();
    cCtx.translate(cx, cy);
    cCtx.rotate(a);
    cCtx.fillStyle = 'rgba(222, 178, 86, 0.54)';
    cCtx.strokeStyle = 'rgba(116, 86, 40, 0.52)';
    cCtx.lineWidth = 2.5;
    cCtx.beginPath();
    cCtx.moveTo(90, 0);
    cCtx.lineTo(132, -23);
    cCtx.lineTo(176, 0);
    cCtx.lineTo(132, 23);
    cCtx.closePath();
    cCtx.fill();
    cCtx.stroke();
    cCtx.restore();
  }

  drawRing(86, 72, 'rgba(180, 66, 54, 0.44)', 'rgba(104, 48, 40, 0.58)');
  cCtx.fillStyle = 'rgba(224, 180, 92, 0.50)';
  cCtx.beginPath();
  cCtx.arc(cx, cy, 42, 0, Math.PI * 2);
  cCtx.fill();

  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.ClampToEdgeWrapping);
  return { key: 'medallion', map };
}

/**
 * 3. GLAZED ROOF TILES (1024x1024):
 * Semi-cylindrical barrel tiles (ngói ống) + concave pan troughs + staggered overlap steps
 * + per-tile crimson/terracotta glaze variation + strong normal & crevice AO.
 */
function generateRoofTileBundle(): SurfaceTextureBundle {
  const size = 1024;
  const cols = 10;
  const rows = 10;
  const cw = size / cols;
  const rh = size / rows;
  const noise512 = getSharedNoise512();

  const [cCanvas, cCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const cData = cImg.data;
  const height = new Float32Array(size * size);
  const extraCrevice = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const r = Math.floor(py / rh) % rows;
    // Canvas y=0 is v=1 (downhill toward eave); vCourse=0 is downhill drip lip, 1 is uphill under overlap
    const vCourse = (py % rh) / rh;
    const ny = py & 511;

    // Tile slopes proudly outward toward vCourse=0 with crisp drop-off under lip
    const courseSlope = 0.72 + (1.0 - vCourse) * 0.28;
    const stepLip = vCourse < 0.10 ? (vCourse / 0.10) * 0.35 : 0.35;

    for (let px = 0; px < size; px++) {
      const c = Math.floor(px / cw) % cols;
      const uTile = (px % cw) / cw; // 0..1 across barrel-pan pair
      const nx = px & 511;
      const nVal = noise512[ny * 512 + nx] ?? 0.5;

      // Barrel ridge occupies central ~56% of column width, pan valley on outer 44%
      const distCenter = Math.abs(uTile - 0.5) * 2.0; // 0 at ridge center, 1 at trough edge
      let archHeight: number;
      let isBarrel = false;
      if (distCenter < 0.56) {
        const t = distCenter / 0.56;
        archHeight = Math.sqrt(Math.max(0, 1.0 - t * t)) * 0.55 + 0.32;
        isBarrel = true;
      } else {
        const t = (distCenter - 0.56) / 0.44;
        archHeight = 0.24 - 0.14 * Math.sin(t * Math.PI * 0.5);
      }

      const idx = py * size + px;
      const hVal = clamp01(archHeight * courseSlope * 0.72 + stepLip * 0.55 + (nVal - 0.5) * 0.04);
      height[idx] = hVal;

      const seamAo = (vCourse < 0.12 ? 0.36 * (1.0 - vCourse / 0.12) : 0) + (!isBarrel ? 0.20 : 0);
      extraCrevice[idx] = seamAo;

      // Per-tile terracotta/cinnabar shade variation
      const tileVar = 1.0 + (hash2D(c, r, 557) - 0.5) * 0.14;
      const glazeLift = isBarrel ? 10 : -14;
      const edgeLipDark = vCourse < 0.10 ? -24 : vCourse > 0.92 ? -14 : 0;
      const grain = (nVal - 0.5) * 14;

      const baseR = 186 * tileVar + glazeLift + edgeLipDark + grain;
      const baseG = 54 * tileVar + glazeLift * 0.45 + edgeLipDark * 0.4 + grain * 0.4;
      const baseB = 45 * tileVar + glazeLift * 0.35 + edgeLipDark * 0.3 + grain * 0.35;

      const p = idx * 4;
      cData[p] = clamp01(baseR / 255) * 255;
      cData[p + 1] = clamp01(baseG / 255) * 255;
      cData[p + 2] = clamp01(baseB / 255) * 255;
      cData[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.RepeatWrapping, 3, 2);
  const { normalMap, aoMap } = buildMapsFromHeight(height, size, size, {
    tileable: true,
    normalStrength: 5.5,
    generateAo: true,
    aoStrength: 2.2,
    minAo: 0.25,
    aoRadiusSmall: 4,
    aoRadiusLarge: 12,
    extraCrevice,
    repeatX: 3,
    repeatY: 2,
  });

  return { key: 'roofTile', map, normalMap, aoMap };
}

/**
 * 4. EAVE TILE MEDALLION (512x512):
 * Embossed circular lotus/cloud roof-end cap (đầu ngói tròn) for eave perimeter trim.
 */
function generateEaveTileBundle(): SurfaceTextureBundle {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [hCanvas, hCtx] = makeCanvas(size, size);
  const cx = size / 2;
  const cy = size / 2;

  // Base terracotta disc
  cCtx.fillStyle = '#992822';
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#303030';
  hCtx.fillRect(0, 0, size, size);

  // Outer raised glazed crimson rim
  cCtx.fillStyle = '#c43b32';
  cCtx.beginPath();
  cCtx.arc(cx, cy, 244, 0, Math.PI * 2);
  cCtx.fill();
  hCtx.fillStyle = '#b0b0b0';
  hCtx.beginPath();
  hCtx.arc(cx, cy, 244, 0, Math.PI * 2);
  hCtx.fill();

  // Recessed inner basin
  cCtx.fillStyle = '#86201c';
  cCtx.beginPath();
  cCtx.arc(cx, cy, 206, 0, Math.PI * 2);
  cCtx.fill();
  hCtx.fillStyle = '#525252';
  hCtx.beginPath();
  hCtx.arc(cx, cy, 206, 0, Math.PI * 2);
  hCtx.fill();

  // Golden embossed inner ring
  cCtx.strokeStyle = PALETTE_HEX.gold;
  cCtx.lineWidth = 18;
  cCtx.beginPath();
  cCtx.arc(cx, cy, 192, 0, Math.PI * 2);
  cCtx.stroke();
  hCtx.strokeStyle = '#e8e8e8';
  hCtx.lineWidth = 18;
  hCtx.beginPath();
  hCtx.arc(cx, cy, 192, 0, Math.PI * 2);
  hCtx.stroke();

  // 8 Embossed lotus petals
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    for (const [ctx, fill] of [
      [cCtx, i % 2 === 0 ? PALETTE_HEX.gold : PALETTE_HEX.goldBright],
      [hCtx, '#dcdcdc'],
    ] as Array<[CanvasRenderingContext2D, string]>) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(64, 0);
      ctx.quadraticCurveTo(118, -36, 166, 0);
      ctx.quadraticCurveTo(118, 36, 64, 0);
      ctx.fill();
      ctx.restore();
    }
  }

  // Center raised pearl boss
  cCtx.fillStyle = PALETTE_HEX.goldBright;
  cCtx.beginPath();
  cCtx.arc(cx, cy, 50, 0, Math.PI * 2);
  cCtx.fill();
  hCtx.fillStyle = '#ffffff';
  hCtx.beginPath();
  hCtx.arc(cx, cy, 50, 0, Math.PI * 2);
  hCtx.fill();

  const rawHeight = readCanvasHeight(hCanvas);
  const smoothed = boxBlur(rawHeight, size, size, 2, false);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.ClampToEdgeWrapping);
  const { normalMap, aoMap } = buildMapsFromHeight(smoothed, size, size, {
    tileable: false,
    normalStrength: 4.5,
    generateAo: true,
    aoStrength: 2.2,
    minAo: 0.3,
    wrap: THREE.ClampToEdgeWrapping,
  });

  return { key: 'eaveTile', map, normalMap, aoMap };
}

/**
 * 5. ARCHITECTURAL PLASTER WALL (512x512):
 * Paired with wall UVs normalized vertically [0..1]:
 * - Bottom [0.00..0.24]: Dressed stone ashlar block wainscoting
 * - Middle [0.24..0.89]: Warm ivory lime plaster with subtle mottled aging
 * - Top    [0.89..1.00]: Decorative slate-brick & terracotta border frieze
 */
function generatePlasterBundle(): SurfaceTextureBundle {
  const size = 512;
  const noise512 = getSharedNoise512();
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const cData = cImg.data;
  const height = new Float32Array(size * size);
  const extraCrevice = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    // Canvas y=0 -> v=1 (top); Canvas y=size-1 -> v=0 (bottom)
    const v = 1 - py / (size - 1);
    const ny = py & 511;

    for (let px = 0; px < size; px++) {
      const nx = px & 511;
      const nLow = noise512[ny * 512 + nx] ?? 0.5;
      const nFine = noise512[((ny * 4) & 511) * 512 + ((nx * 4) & 511)] ?? 0.5;
      const idx = py * size + px;

      let hVal: number;
      let r: number;
      let g: number;
      let b: number;

      if (v < 0.24) {
        // Dressed ashlar stone base (3 horizontal courses)
        const courseY = (v / 0.24) * 3.0;
        const row = Math.floor(courseY);
        const ly = courseY - row;
        const stagger = (row & 1) * 0.5;
        const blockX = (px / size) * 4.0 + stagger;
        const col = Math.floor(blockX) & 3;
        const lx = blockX - Math.floor(blockX);

        const edgeDist = Math.min(lx, 1 - lx, ly * 0.65, (1 - ly) * 0.65);
        const mortar = 1.0 - smoothstep(0.03, 0.09, edgeDist);
        const blockShade = 1.0 + (hash2D(col, row, 443) - 0.5) * 0.11;
        const grain = (nFine - 0.5) * 18 + (nLow - 0.5) * 12;

        hVal = clamp01(0.18 + (1 - mortar) * 0.52 + (nFine - 0.5) * 0.06);
        extraCrevice[idx] = mortar * 0.38;

        const base = (138 * blockShade + grain) * (1 - mortar * 0.32);
        r = base + 5;
        g = base + 1;
        b = base - 5;
      } else if (v > 0.89) {
        // Decorative upper cornice molding & subtle dressed brick trim
        const topFrac = (v - 0.89) / 0.11;
        const brickX = (px / size) * 4.0;
        const col = Math.floor(brickX) & 3;
        const lx = brickX - Math.floor(brickX);
        const inJoint = lx < 0.04 || lx > 0.96 || Math.abs(topFrac - 0.56) < 0.06;
        const isUpperRim = topFrac > 0.62;

        hVal = inJoint ? 0.52 : isUpperRim ? 0.82 : 0.72 + (nFine - 0.5) * 0.04;
        extraCrevice[idx] = inJoint ? 0.14 : 0;

        if (inJoint) {
          r = 104;
          g = 96;
          b = 90;
        } else if (isUpperRim) {
          const shift = (hash2D(col, 9, 211) - 0.5) * 10;
          r = 166 + shift;
          g = 62 + shift * 0.4;
          b = 52 + shift * 0.3;
        } else {
          const shift = (hash2D(col, 5, 211) - 0.5) * 10 + (nFine - 0.5) * 8;
          r = 136 + shift;
          g = 129 + shift;
          b = 122 + shift;
        }
      } else {
        // Warm ivory lime plaster with subtle mottled patina + damp edge near stone base
        const dampFade = smoothstep(0.24, 0.33, v);
        const underCornice = smoothstep(0.89, 0.83, v);
        const mottle = (nLow - 0.5) * 16 + (nFine - 0.5) * 7;
        const baseTint = 0.88 + 0.12 * dampFade * underCornice;

        hVal = clamp01(0.56 + (nLow - 0.5) * 0.08 + (nFine - 0.5) * 0.06);
        extraCrevice[idx] = (1 - dampFade) * 0.16 + (1 - underCornice) * 0.12;

        r = 238 * baseTint + mottle;
        g = 228 * baseTint + mottle * 0.95;
        b = 212 * baseTint + mottle * 0.85;
      }

      height[idx] = hVal;
      const p = idx * 4;
      cData[p] = clamp01(r / 255) * 255;
      cData[p + 1] = clamp01(g / 255) * 255;
      cData[p + 2] = clamp01(b / 255) * 255;
      cData[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.RepeatWrapping, 1, 1);
  const { normalMap, aoMap } = buildMapsFromHeight(height, size, size, {
    tileable: true,
    normalStrength: 3.6,
    generateAo: true,
    aoStrength: 2.0,
    minAo: 0.32,
    extraCrevice,
  });

  return { key: 'plaster', map, normalMap, aoMap };
}

/**
 * 6 & 7. TIMBER WOOD & CRIMSON LACQUER COLUMNS (512x512):
 * Vertical wood grain fibers + semi-gloss cinnabar lacquer + optional embossed gold collars.
 */
function generateWoodVariantBundle(
  key: 'wood' | 'crimsonColumn' | 'crimsonLacquer',
  withGoldCollars: boolean,
  isCrimson: boolean
): SurfaceTextureBundle {
  const size = 512;
  const noise512 = getSharedNoise512();
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const cData = cImg.data;
  const height = new Float32Array(size * size);
  const extraCrevice = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const v = 1 - py / (size - 1);
    const inBotCollar = withGoldCollars && v >= 0.02 && v <= 0.105;
    const inTopCollar = withGoldCollars && v >= 0.895 && v <= 0.98;
    const inCollar = inBotCollar || inTopCollar;
    const collarV = inBotCollar
      ? (v - 0.02) / 0.085
      : inTopCollar
        ? (v - 0.895) / 0.085
        : 0;

    for (let px = 0; px < size; px++) {
      const u = px / size;
      // Vertical stretched grain sampling
      const gx = (px * 2) & 511;
      const gy = (py >> 2) & 511;
      const grainLow = noise512[gy * 512 + gx] ?? 0.5;
      const grainStreak = noise512[((py >> 3) & 511) * 512 + ((px * 3) & 511)] ?? 0.5;
      const ringWave = Math.sin(u * Math.PI * 18 + grainLow * 6.5) * 0.5 + 0.5;
      const woodFiber = grainStreak * 0.65 + ringWave * 0.35;

      const idx = py * size + px;
      let hVal: number;
      let r: number;
      let g: number;
      let b: number;

      if (inCollar) {
        // Key-fret & bead trim gold collar
        const rimBorder = collarV < 0.16 || collarV > 0.84;
        const fretPhase = (u * 12) % 1;
        const fretBar =
          (collarV > 0.28 && collarV < 0.72) &&
          (fretPhase < 0.22 || fretPhase > 0.78 || (collarV > 0.44 && collarV < 0.56 && fretPhase > 0.35 && fretPhase < 0.65));

        const raised = rimBorder || fretBar;
        hVal = raised ? 0.92 : 0.44;
        extraCrevice[idx] = raised ? 0 : 0.28;

        if (raised) {
          r = 242;
          g = 198;
          b = 84;
        } else {
          r = 166;
          g = 114;
          b = 34;
        }
      } else {
        const plankSeam = !isCrimson && (px % 128 < 2 || px % 128 > 126);
        hVal = plankSeam ? 0.22 : clamp01(0.45 + woodFiber * 0.26);
        extraCrevice[idx] = plankSeam ? 0.36 : 0;

        if (isCrimson) {
          // Rich cinnabar red lacquer with subtle wood fiber underneath
          const tone = (woodFiber - 0.5) * 26;
          r = 198 + tone;
          g = 46 + tone * 0.32;
          b = 40 + tone * 0.28;
        } else {
          // Warm chestnut timber
          const tone = (woodFiber - 0.5) * 32 - (plankSeam ? 28 : 0);
          r = 136 + tone;
          g = 84 + tone * 0.72;
          b = 54 + tone * 0.52;
        }
      }

      height[idx] = hVal;
      const p = idx * 4;
      cData[p] = clamp01(r / 255) * 255;
      cData[p + 1] = clamp01(g / 255) * 255;
      cData[p + 2] = clamp01(b / 255) * 255;
      cData[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true);
  const { normalMap, aoMap } = buildMapsFromHeight(height, size, size, {
    tileable: true,
    normalStrength: withGoldCollars ? 4.2 : 3.4,
    generateAo: true,
    aoStrength: 2.1,
    minAo: 0.32,
    extraCrevice,
  });

  return { key, map, normalMap, aoMap };
}

/**
 * 8. INTERLOCKING LATTICE WINDOW (512x512):
 * Raised dark-red/walnut nested square lattice (ô vuông lồng) over warm rice paper,
 * plus paper-only emissiveMap so wood muntins stay crisp dark silhouettes.
 */
function generateWindowBundle(): SurfaceTextureBundle {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [hCanvas, hCtx] = makeCanvas(size, size);
  const [eCanvas, eCtx] = makeCanvas(size, size);

  // Warm parchment paper backing
  const paperGrad = cCtx.createRadialGradient(size / 2, size / 2, 20, size / 2, size / 2, size * 0.72);
  paperGrad.addColorStop(0, '#fff2cf');
  paperGrad.addColorStop(1, '#f4cf8c');
  cCtx.fillStyle = paperGrad;
  cCtx.fillRect(0, 0, size, size);

  // Emissive map: warm rice paper glows, wooden muntins are black (0)
  eCtx.fillStyle = '#ffbe5c';
  eCtx.fillRect(0, 0, size, size);

  // Height map base (recessed paper)
  hCtx.fillStyle = '#242424';
  hCtx.fillRect(0, 0, size, size);

  const drawMuntinStroke = (
    drawFn: (ctx: CanvasRenderingContext2D) => void,
    lineW: number,
    color: string,
    hGray: string
  ) => {
    for (const [ctx, stroke, lw] of [
      [cCtx, color, lineW],
      [hCtx, hGray, lineW],
      [eCtx, '#000000', lineW],
    ] as Array<[CanvasRenderingContext2D, string, number]>) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      drawFn(ctx);
    }
  };

  // Outer heavy frame
  drawMuntinStroke((ctx) => ctx.strokeRect(12, 12, size - 24, size - 24), 24, '#5a261b', '#e8e8e8');

  // 2x2 grid of interlocking nested square lattice cells (ô vuông lồng)
  const margin = 24;
  const cell = (size - margin * 2) / 2;
  for (let gy = 0; gy < 2; gy++) {
    for (let gx = 0; gx < 2; gx++) {
      const ox = margin + gx * cell;
      const oy = margin + gy * cell;
      // Outer cell square + central cross bars
      drawMuntinStroke((ctx) => ctx.strokeRect(ox + 10, oy + 10, cell - 20, cell - 20), 12, '#6b2c1e', '#d6d6d6');
      drawMuntinStroke((ctx) => {
        ctx.beginPath();
        ctx.moveTo(ox + cell / 2, oy);
        ctx.lineTo(ox + cell / 2, oy + cell);
        ctx.moveTo(ox, oy + cell / 2);
        ctx.lineTo(ox + cell, oy + cell / 2);
        ctx.stroke();
      }, 10, '#6b2c1e', '#c8c8c8');
      // Nested interlocking rotated diamond & inner square
      drawMuntinStroke((ctx) => ctx.strokeRect(ox + 38, oy + 38, cell - 76, cell - 76), 10, '#783222', '#dcdcdc');
      drawMuntinStroke((ctx) => {
        ctx.beginPath();
        ctx.moveTo(ox + cell / 2, oy + 26);
        ctx.lineTo(ox + cell - 26, oy + cell / 2);
        ctx.lineTo(ox + cell / 2, oy + cell - 26);
        ctx.lineTo(ox + 26, oy + cell / 2);
        ctx.closePath();
        ctx.stroke();
      }, 9, '#783222', '#d2d2d2');
      // Inner gold-accented center square
      drawMuntinStroke((ctx) => ctx.strokeRect(ox + cell / 2 - 22, oy + cell / 2 - 22, 44, 44), 8, '#915229', '#eaeaea');
    }
  }

  // Center main vertical & horizontal stile divider
  drawMuntinStroke((ctx) => {
    ctx.beginPath();
    ctx.moveTo(size / 2, 12);
    ctx.lineTo(size / 2, size - 12);
    ctx.moveTo(12, size / 2);
    ctx.lineTo(size - 12, size / 2);
    ctx.stroke();
  }, 14, '#542218', '#f0f0f0');

  const rawHeight = readCanvasHeight(hCanvas);
  const smoothed = boxBlur(rawHeight, size, size, 1, false);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.ClampToEdgeWrapping);
  const emissiveMap = configureTexture(new THREE.CanvasTexture(eCanvas), true, THREE.ClampToEdgeWrapping);
  const { normalMap, aoMap } = buildMapsFromHeight(smoothed, size, size, {
    tileable: false,
    normalStrength: 4.5,
    generateAo: true,
    aoStrength: 2.3,
    minAo: 0.32,
    wrap: THREE.ClampToEdgeWrapping,
  });

  return { key: 'window', map, normalMap, aoMap, emissiveMap };
}

/**
 * 9. PALACE DOUBLE DOOR (512x512):
 * Lacquered crimson double doors with recessed framed panels, brass studs (đinh cửa đồng),
 * and golden ring knockers.
 */
function generateDoorBundle(): SurfaceTextureBundle {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [hCanvas, hCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#a32622';
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#909090';
  hCtx.fillRect(0, 0, size, size);

  // Center double-door seam
  cCtx.fillStyle = '#381010';
  cCtx.fillRect(size / 2 - 4, 0, 8, size);
  hCtx.fillStyle = '#181818';
  hCtx.fillRect(size / 2 - 4, 0, 8, size);

  // Two recessed lower panels + two upper lattice panels
  for (const leaf of [0, 1]) {
    const lx = leaf * (size / 2) + 22;
    const lw = size / 2 - 44;

    // Upper carved relief panel
    cCtx.fillStyle = '#7e1c18';
    cCtx.fillRect(lx, 26, lw, 196);
    hCtx.fillStyle = '#505050';
    hCtx.fillRect(lx, 26, lw, 196);

    cCtx.strokeStyle = PALETTE_HEX.gold;
    cCtx.lineWidth = 8;
    cCtx.strokeRect(lx + 10, 36, lw - 20, 176);
    hCtx.strokeStyle = '#dcdcdc';
    hCtx.lineWidth = 8;
    hCtx.strokeRect(lx + 10, 36, lw - 20, 176);

    // Lower studded door field (rows of brass palace studs)
    cCtx.fillStyle = '#8e201c';
    cCtx.fillRect(lx, 248, lw, 232);
    hCtx.fillStyle = '#767676';
    hCtx.fillRect(lx, 248, lw, 232);

    cCtx.strokeStyle = '#5b1412';
    cCtx.lineWidth = 6;
    cCtx.strokeRect(lx, 248, lw, 232);

    // 4x4 grid of raised golden studs
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const sx = lx + 28 + c * ((lw - 56) / 3);
        const sy = 278 + r * 54;
        cCtx.fillStyle = PALETTE_HEX.goldBright;
        cCtx.beginPath();
        cCtx.arc(sx, sy, 9, 0, Math.PI * 2);
        cCtx.fill();
        hCtx.fillStyle = '#ffffff';
        hCtx.beginPath();
        hCtx.arc(sx, sy, 9, 0, Math.PI * 2);
        hCtx.fill();
      }
    }

    // Golden door ring knocker near center seam
    const kx = leaf === 0 ? lx + lw - 26 : lx + 26;
    const ky = 235;
    cCtx.fillStyle = PALETTE_HEX.gold;
    cCtx.beginPath();
    cCtx.arc(kx, ky, 18, 0, Math.PI * 2);
    cCtx.fill();
    cCtx.strokeStyle = PALETTE_HEX.goldBright;
    cCtx.lineWidth = 5;
    cCtx.beginPath();
    cCtx.arc(kx, ky + 14, 15, 0, Math.PI * 2);
    cCtx.stroke();

    hCtx.fillStyle = '#f0f0f0';
    hCtx.beginPath();
    hCtx.arc(kx, ky, 18, 0, Math.PI * 2);
    hCtx.fill();
  }

  const rawHeight = readCanvasHeight(hCanvas);
  const smoothed = boxBlur(rawHeight, size, size, 1, false);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.ClampToEdgeWrapping);
  const { normalMap, aoMap } = buildMapsFromHeight(smoothed, size, size, {
    tileable: false,
    normalStrength: 4.0,
    generateAo: true,
    aoStrength: 2.0,
    minAo: 0.35,
    wrap: THREE.ClampToEdgeWrapping,
  });

  return { key: 'door', map, normalMap, aoMap };
}

/**
 * 10. STALL AWNING FABRIC (512x512):
 * Fine woven linen cross-threads + crimson/ivory stripes + gold-embroidered lower valance border.
 */
function generateAwningBundle(): SurfaceTextureBundle {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const cData = cImg.data;
  const height = new Float32Array(size * size);
  const extraCrevice = new Float32Array(size * size);

  const stripes = 8;
  const sw = size / stripes;

  for (let py = 0; py < size; py++) {
    const v = 1 - py / (size - 1);
    // Lower edge band (v in [0.0..0.16]) has gold embroidered trim; valance maps v = [0.0..0.35]
    const inGoldTrim = v >= 0.03 && v <= 0.14;
    const isTrimDoubleLine = (v >= 0.04 && v <= 0.065) || (v >= 0.115 && v <= 0.135);
    const isKeyPattern = v > 0.065 && v < 0.115;

    for (let px = 0; px < size; px++) {
      const stripeIdx = Math.floor(px / sw);
      const inStripeSeam = (px % sw) < 2 || (px % sw) > sw - 2;
      const isCrimson = (stripeIdx & 1) === 0;

      // Crisp micro linen weave (warp & weft)
      const wx = Math.sin((px * Math.PI) / 2.5);
      const wy = Math.sin((py * Math.PI) / 2.5);
      const weave = 0.5 + 0.25 * (wx * wy) + 0.12 * wx;

      const idx = py * size + px;
      let hVal = 0.45 + weave * 0.22 - (inStripeSeam ? 0.14 : 0);
      let r = isCrimson ? 202 : 246;
      let g = isCrimson ? 56 : 238;
      let b = isCrimson ? 48 : 224;

      const weaveShade = (weave - 0.5) * 20 - (inStripeSeam ? 22 : 0);
      r += weaveShade;
      g += weaveShade * (isCrimson ? 0.45 : 0.95);
      b += weaveShade * (isCrimson ? 0.4 : 0.9);

      if (inGoldTrim) {
        const keyPhase = (px / 16) % 1;
        const goldThread =
          isTrimDoubleLine ||
          (isKeyPattern && (keyPhase < 0.28 || keyPhase > 0.72 || Math.abs(v - 0.09) < 0.012));
        if (goldThread) {
          hVal = 0.88;
          r = 240;
          g = 196;
          b = 84;
        } else {
          // Deep crimson backing behind gold border
          hVal = 0.42;
          r = 148;
          g = 34;
          b = 30;
          extraCrevice[idx] = 0.22;
        }
      } else if (inStripeSeam) {
        extraCrevice[idx] = 0.24;
      }

      height[idx] = clamp01(hVal);
      const p = idx * 4;
      cData[p] = clamp01(r / 255) * 255;
      cData[p + 1] = clamp01(g / 255) * 255;
      cData[p + 2] = clamp01(b / 255) * 255;
      cData[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.RepeatWrapping, 2, 1);
  const { normalMap, aoMap } = buildMapsFromHeight(height, size, size, {
    tileable: true,
    normalStrength: 3.2,
    generateAo: true,
    aoStrength: 1.8,
    minAo: 0.45,
    extraCrevice,
    repeatX: 2,
    repeatY: 1,
  });

  return { key: 'awning', map, normalMap, aoMap };
}

/**
 * 11. CEREMONIAL BANNER SILK (512x512):
 * Fine silk weave + gold-embroidered borders + embossed martial lotus/diamond crest.
 */
function generateBannerBundle(): SurfaceTextureBundle {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [hCanvas, hCtx] = makeCanvas(size, size);

  const grad = cCtx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#ce352d');
  grad.addColorStop(0.65, '#b62823');
  grad.addColorStop(1, '#8c1b18');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, size, size);

  hCtx.fillStyle = '#505050';
  hCtx.fillRect(0, 0, size, size);

  // Gold embroidered double side borders + top & bottom borders
  for (const [ctx, col] of [
    [cCtx, PALETTE_HEX.gold],
    [hCtx, '#e6e6e6'],
  ] as Array<[CanvasRenderingContext2D, string]>) {
    ctx.fillStyle = col;
    ctx.fillRect(14, 0, 14, size);
    ctx.fillRect(size - 28, 0, 14, size);
    ctx.fillRect(36, 0, 5, size);
    ctx.fillRect(size - 41, 0, 5, size);
    ctx.fillRect(14, 12, size - 28, 12);
    ctx.fillRect(14, size - 78, size - 28, 10);
  }

  // Center stylized martial emblem (raised in normal map)
  const cx = size / 2;
  const cy = size * 0.42;
  for (const [ctx, stroke, fill] of [
    [cCtx, PALETTE_HEX.goldBright, PALETTE_HEX.gold],
    [hCtx, '#f5f5f5', '#ececec'],
  ] as Array<[CanvasRenderingContext2D, string, string]>) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, 0, 96, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, 114, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, -68);
    ctx.lineTo(58, 0);
    ctx.lineTo(0, 68);
    ctx.lineTo(-58, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  cCtx.fillStyle = '#a8221e';
  cCtx.beginPath();
  cCtx.arc(cx, cy, 22, 0, Math.PI * 2);
  cCtx.fill();
  hCtx.fillStyle = '#484848';
  hCtx.beginPath();
  hCtx.arc(cx, cy, 22, 0, Math.PI * 2);
  hCtx.fill();

  // Overlay subtle silk weave onto both color & height
  const cImg = cCtx.getImageData(0, 0, size, size);
  const cData = cImg.data;
  const rawH = readCanvasHeight(hCanvas);
  const smoothedH = boxBlur(rawH, size, size, 1, false);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const idx = py * size + px;
      const weave = Math.sin(px * 1.4) * Math.sin(py * 1.4) * 0.04;
      smoothedH[idx] = clamp01((smoothedH[idx] ?? 0) + weave);
      const p = idx * 4;
      const cBoost = weave * 140;
      cData[p] = clamp01(((cData[p] ?? 0) + cBoost) / 255) * 255;
      cData[p + 1] = clamp01(((cData[p + 1] ?? 0) + cBoost * 0.7) / 255) * 255;
      cData[p + 2] = clamp01(((cData[p + 2] ?? 0) + cBoost * 0.6) / 255) * 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);

  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.ClampToEdgeWrapping);
  const { normalMap, aoMap } = buildMapsFromHeight(smoothedH, size, size, {
    tileable: false,
    normalStrength: 3.6,
    generateAo: true,
    aoStrength: 1.9,
    minAo: 0.42,
    wrap: THREE.ClampToEdgeWrapping,
  });

  return { key: 'banner', map, normalMap, aoMap };
}

/**
 * 12. CARVED ARCHITECTURAL STONE (512x512):
 * Chisel-dressed granite grain + faint joint lines for plinths, stairs, lions, curbs.
 */
function generateStoneBundle(): SurfaceTextureBundle {
  const size = 512;
  const noise512 = getSharedNoise512();
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const cData = cImg.data;
  const height = new Float32Array(size * size);
  const extraCrevice = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const rowSeam = py % 128 < 3;
    for (let px = 0; px < size; px++) {
      const idx = py * size + px;
      const nLow = noise512[idx] ?? 0.5;
      const nHigh = noise512[((py * 4) & 511) * 512 + ((px * 4) & 511)] ?? 0.5;
      const fleck = hash2D(px >> 1, py >> 1, 709) > 0.93 ? 10 : hash2D(px >> 1, py >> 1, 709) < 0.07 ? -10 : 0;

      const hVal = clamp01((rowSeam ? 0.25 : 0.62) + (nLow - 0.5) * 0.14 + (nHigh - 0.5) * 0.10);
      height[idx] = hVal;
      extraCrevice[idx] = rowSeam ? 0.28 : 0;

      const tone = 166 + (nLow - 0.5) * 24 + (nHigh - 0.5) * 14 + fleck - (rowSeam ? 26 : 0);
      const p = idx * 4;
      cData[p] = clamp01((tone + 4) / 255) * 255;
      cData[p + 1] = clamp01(tone / 255) * 255;
      cData[p + 2] = clamp01((tone - 6) / 255) * 255;
      cData[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.RepeatWrapping, 2, 2);
  const { normalMap, aoMap } = buildMapsFromHeight(height, size, size, {
    tileable: true,
    normalStrength: 3.4,
    generateAo: true,
    aoStrength: 2.0,
    minAo: 0.35,
    extraCrevice,
    repeatX: 2,
    repeatY: 2,
  });

  return { key: 'stone', map, normalMap, aoMap };
}

/**
 * 13. ANTIQUE ENGRAVED BRONZE (512x512):
 * Hammered warm bronze patina + carved key-fret/cloud band for braziers & patterned lids.
 */
function generateBronzeBundle(): SurfaceTextureBundle {
  const size = 512;
  const noise512 = getSharedNoise512();
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const cData = cImg.data;
  const height = new Float32Array(size * size);
  const extraCrevice = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const v = 1 - py / (size - 1);
    const inBand = v > 0.36 && v < 0.64;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const idx = py * size + px;
      const nLow = noise512[idx] ?? 0.5;
      const hammer = noise512[((py * 3) & 511) * 512 + ((px * 3) & 511)] ?? 0.5;

      let relief = 0;
      let bandRecess = 0;
      if (inBand) {
        const bv = (v - 0.36) / 0.28;
        const cellU = (u * 12) % 1;
        const ridge = bv < 0.15 || bv > 0.85 || cellU < 0.16 || cellU > 0.84 || (Math.abs(bv - 0.5) < 0.12 && cellU > 0.34 && cellU < 0.66);
        relief = ridge ? 0.34 : -0.18;
        bandRecess = ridge ? 0 : 0.28;
      }

      const hVal = clamp01(0.55 + (hammer - 0.5) * 0.12 + relief);
      height[idx] = hVal;
      extraCrevice[idx] = bandRecess;

      const pat = (nLow - 0.5) * 20 + (hammer - 0.5) * 14 + relief * 65;
      const p = idx * 4;
      cData[p] = clamp01((164 + pat) / 255) * 255;
      cData[p + 1] = clamp01((120 + pat * 0.82) / 255) * 255;
      cData[p + 2] = clamp01((66 + pat * 0.48) / 255) * 255;
      cData[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.RepeatWrapping, 1, 1);
  const { normalMap, aoMap } = buildMapsFromHeight(height, size, size, {
    tileable: true,
    normalStrength: 4.0,
    generateAo: true,
    aoStrength: 2.2,
    minAo: 0.32,
    extraCrevice,
  });

  return { key: 'bronze', map, normalMap, aoMap };
}

/**
 * 14. BLANK SIGNBOARD PLAQUE (512x512):
 * Deep lacquered mahogany/crimson plaque field (intentionally blank center) + 3D embossed gold border.
 */
function generatePlaqueBundle(): SurfaceTextureBundle {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [hCanvas, hCtx] = makeCanvas(size, size);

  const bg = cCtx.createLinearGradient(0, 0, 0, size);
  bg.addColorStop(0, '#581a1d');
  bg.addColorStop(0.5, '#732123');
  bg.addColorStop(1, '#491416');
  cCtx.fillStyle = bg;
  cCtx.fillRect(0, 0, size, size);

  hCtx.fillStyle = '#505050';
  hCtx.fillRect(0, 0, size, size);

  for (const [ctx, col, lw] of [
    [cCtx, PALETTE_HEX.gold, 22],
    [hCtx, '#ececec', 22],
  ] as Array<[CanvasRenderingContext2D, string, number]>) {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.strokeRect(14, 14, size - 28, size - 28);
  }
  for (const [ctx, col, lw] of [
    [cCtx, PALETTE_HEX.goldBright, 7],
    [hCtx, '#ffffff', 7],
  ] as Array<[CanvasRenderingContext2D, string, number]>) {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.strokeRect(36, 36, size - 72, size - 72);
  }

  const corners: Array<[number, number, number, number]> = [
    [44, 44, 1, 1],
    [size - 44, 44, -1, 1],
    [44, size - 44, 1, -1],
    [size - 44, size - 44, -1, -1],
  ];
  for (const [cx, cy, sx, sy] of corners) {
    for (const [ctx, stroke, fill] of [
      [cCtx, PALETTE_HEX.gold, PALETTE_HEX.goldBright],
      [hCtx, '#e8e8e8', '#ffffff'],
    ] as Array<[CanvasRenderingContext2D, string, string]>) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(sx, sy);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(0, 38);
      ctx.lineTo(38, 38);
      ctx.lineTo(38, 0);
      ctx.stroke();
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(16, 16, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  const rawHeight = readCanvasHeight(hCanvas);
  const smoothed = boxBlur(rawHeight, size, size, 1, false);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.ClampToEdgeWrapping);
  const { normalMap } = buildMapsFromHeight(smoothed, size, size, {
    tileable: false,
    normalStrength: 3.8,
    generateAo: false,
    wrap: THREE.ClampToEdgeWrapping,
  });

  return { key: 'plaque', map, normalMap };
}

/**
 * 15. SILK PAPER LANTERN (512x512):
 * Warm glowing lantern gradient with embossed bamboo rib rings.
 */
function generateLanternBundle(): SurfaceTextureBundle {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [hCanvas, hCtx] = makeCanvas(size, size);

  const grad = cCtx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#b32822');
  grad.addColorStop(0.28, '#e85d2e');
  grad.addColorStop(0.55, '#ffc45d');
  grad.addColorStop(0.8, '#e85d2e');
  grad.addColorStop(1, '#a8221e');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, size, size);

  hCtx.fillStyle = '#686868';
  hCtx.fillRect(0, 0, size, size);

  cCtx.strokeStyle = 'rgba(120, 32, 16, 0.42)';
  cCtx.lineWidth = 5;
  hCtx.strokeStyle = '#d4d4d4';
  hCtx.lineWidth = 6;
  for (let y = 32; y < size; y += 32) {
    for (const ctx of [cCtx, hCtx]) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
  }
  cCtx.lineWidth = 4;
  hCtx.lineWidth = 4;
  for (let x = 0; x < size; x += 64) {
    for (const ctx of [cCtx, hCtx]) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size);
      ctx.stroke();
    }
  }

  const rawHeight = readCanvasHeight(hCanvas);
  const smoothed = boxBlur(rawHeight, size, size, 1, true);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true);
  const { normalMap } = buildMapsFromHeight(smoothed, size, size, {
    tileable: true,
    normalStrength: 3.2,
    generateAo: false,
  });

  return { key: 'lantern', map, normalMap };
}

/**
 * 16. PINE FOLIAGE NEEDLES (512x512):
 * Layered evergreen needle tufts for rich pine depth.
 */
function generatePineBundle(): SurfaceTextureBundle {
  const size = 512;
  const rng = makeSeededRng(314159);
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [hCanvas, hCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#245842';
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#404040';
  hCtx.fillRect(0, 0, size, size);

  const shades = ['#2c6b4f', '#357b5b', '#418b68', '#224f3c'];
  for (let i = 0; i < 650; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const len = 16 + rng() * 20;
    const ang = -Math.PI / 2 + (rng() - 0.5) * 1.1;
    const shade = shades[i % shades.length] ?? '#357b5b';
    const hGray = Math.round(115 + rng() * 115);

    for (const dx of [-size, 0, size]) {
      for (const dy of [-size, 0, size]) {
        if (x + dx < -40 || x + dx > size + 40 || y + dy < -40 || y + dy > size + 40) continue;
        cCtx.strokeStyle = shade;
        cCtx.lineWidth = 4;
        cCtx.lineCap = 'round';
        cCtx.beginPath();
        cCtx.moveTo(x + dx, y + dy);
        cCtx.lineTo(x + dx + Math.cos(ang) * len, y + dy + Math.sin(ang) * len);
        cCtx.stroke();

        hCtx.strokeStyle = `rgb(${hGray},${hGray},${hGray})`;
        hCtx.lineWidth = 4;
        hCtx.lineCap = 'round';
        hCtx.beginPath();
        hCtx.moveTo(x + dx, y + dy);
        hCtx.lineTo(x + dx + Math.cos(ang) * len, y + dy + Math.sin(ang) * len);
        hCtx.stroke();
      }
    }
  }

  const rawHeight = readCanvasHeight(hCanvas);
  const smoothed = boxBlur(rawHeight, size, size, 1, true);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.RepeatWrapping, 3, 2);
  const { normalMap } = buildMapsFromHeight(smoothed, size, size, {
    tileable: true,
    normalStrength: 1.5,
    generateAo: false,
    repeatX: 3,
    repeatY: 2,
  });

  return { key: 'pine', map, normalMap };
}

/**
 * 17. WINTER SNOW SURFACE (512x512):
 * Soft wind-rippled snow drift relief normal map + subtle sparkling tint.
 */
function generateSnowBundle(): SurfaceTextureBundle {
  const size = 512;
  const noise512 = getSharedNoise512();
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const cData = cImg.data;
  const height = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const idx = py * size + px;
      const nLow = noise512[idx] ?? 0.5;
      const nFine = noise512[((py * 4) & 511) * 512 + ((px * 4) & 511)] ?? 0.5;
      const ripple = Math.sin((px / size) * Math.PI * 6 + nLow * 3.2) * 0.5 + 0.5;
      const hVal = clamp01(0.45 + ripple * 0.25 + (nLow - 0.5) * 0.22 + (nFine - 0.5) * 0.08);
      height[idx] = hVal;

      const glint = hash2D(px, py, 1301) > 0.992 ? 8 : 0;
      const lift = (nLow - 0.5) * 8 + glint;
      const p = idx * 4;
      cData[p] = clamp01((243 + lift) / 255) * 255;
      cData[p + 1] = clamp01((248 + lift) / 255) * 255;
      cData[p + 2] = clamp01((255 + lift) / 255) * 255;
      cData[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  const map = configureTexture(new THREE.CanvasTexture(cCanvas), true, THREE.RepeatWrapping, 2, 2);
  const { normalMap } = buildMapsFromHeight(height, size, size, {
    tileable: true,
    normalStrength: 1.8,
    generateAo: false,
    repeatX: 2,
    repeatY: 2,
  });

  return { key: 'snow', map, normalMap };
}

/**
 * Generates (or returns cached) procedural texture bundle (`map`, `normalMap`, `aoMap`, optional `emissiveMap`).
 */
export function getSurfaceTextures(key: TextureKey): SurfaceTextureBundle {
  const cached = bundleCache.get(key);
  if (cached) {
    return cached;
  }

  let bundle: SurfaceTextureBundle;
  switch (key) {
    case 'courtyard':
      bundle = generateCourtyardBundle();
      break;
    case 'medallion':
      bundle = generateMedallionBundle();
      break;
    case 'roofTile':
      bundle = generateRoofTileBundle();
      break;
    case 'eaveTile':
      bundle = generateEaveTileBundle();
      break;
    case 'plaster':
      bundle = generatePlasterBundle();
      break;
    case 'crimsonColumn':
      bundle = generateWoodVariantBundle('crimsonColumn', true, true);
      break;
    case 'crimsonLacquer':
      bundle = generateWoodVariantBundle('crimsonLacquer', false, true);
      break;
    case 'wood':
      bundle = generateWoodVariantBundle('wood', false, false);
      break;
    case 'window':
      bundle = generateWindowBundle();
      break;
    case 'door':
      bundle = generateDoorBundle();
      break;
    case 'awning':
      bundle = generateAwningBundle();
      break;
    case 'banner':
      bundle = generateBannerBundle();
      break;
    case 'stone':
      bundle = generateStoneBundle();
      break;
    case 'bronze':
      bundle = generateBronzeBundle();
      break;
    case 'plaque':
      bundle = generatePlaqueBundle();
      break;
    case 'lantern':
      bundle = generateLanternBundle();
      break;
    case 'pine':
      bundle = generatePineBundle();
      break;
    case 'snow':
      bundle = generateSnowBundle();
      break;
  }

  bundleCache.set(key, bundle);
  return bundle;
}

export const ARENA_TEXTURE_KEYS: readonly TextureKey[] = [
  'courtyard',
  'medallion',
  'roofTile',
  'eaveTile',
  'plaster',
  'crimsonColumn',
  'crimsonLacquer',
  'wood',
  'window',
  'door',
  'awning',
  'banner',
  'stone',
  'bronze',
  'plaque',
  'lantern',
  'pine',
  'snow',
];

/**
 * Returns true if the procedural texture bundle for `key` has already been generated and cached.
 */
export function hasSurfaceTextures(key: TextureKey): boolean {
  return bundleCache.has(key);
}

/**
 * Pre-generates all arena procedural texture bundles once and estimates GPU VRAM usage.
 */
export function warmupArenaTextures(): void {
  for (const k of ARENA_TEXTURE_KEYS) {
    getSurfaceTextures(k);
  }
}

/**
 * Computes estimated GPU memory across all cached unique RGBA8 textures (with 4/3 mipmap factor).
 */
export function getTextureMemoryBreakdown(): {
  entries: TextureMemoryEntry[];
  totalBytes: number;
  totalMB: number;
} {
  const entries: TextureMemoryEntry[] = [];
  const seenSources = new Set<string>();
  let totalBytes = 0;

  const track = (label: string, tex?: THREE.CanvasTexture) => {
    if (!tex || seenSources.has(tex.source.uuid)) return;
    seenSources.add(tex.source.uuid);
    const img = tex.image as HTMLCanvasElement;
    const w = img?.width ?? 0;
    const h = img?.height ?? 0;
    const mipFactor = tex.generateMipmaps ? 4 / 3 : 1;
    const bytes = Math.round(w * h * 4 * mipFactor);
    totalBytes += bytes;
    entries.push({ label, width: w, height: h, mipmapped: tex.generateMipmaps, bytes });
  };

  for (const [key, b] of bundleCache.entries()) {
    track(`${key}.map`, b.map);
    track(`${key}.normalMap`, b.normalMap);
    track(`${key}.aoMap`, b.aoMap);
    track(`${key}.emissiveMap`, b.emissiveMap);
  }

  return {
    entries,
    totalBytes,
    totalMB: totalBytes / (1024 * 1024),
  };
}

/**
 * Releases cached textures & repeat views on full scene teardown.
 */
export function disposeAllGeneratedTextures(): void {
  for (const tex of repeatVariantCache.values()) {
    tex.dispose();
  }
  repeatVariantCache.clear();

  for (const b of bundleCache.values()) {
    b.map.dispose();
    b.normalMap?.dispose();
    b.aoMap?.dispose();
    b.emissiveMap?.dispose();
  }
  bundleCache.clear();
}
