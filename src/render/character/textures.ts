import * as THREE from 'three';

export type CharacterVariant = 'azure' | 'crimson';

export interface CharacterTextureBundle {
  readonly envMap: THREE.DataTexture;
  dispose(): void;
}

const sharedCache: {
  envMap?: THREE.DataTexture;
} = {};

/**
 * Generates (and caches) a procedural HDR equirectangular sky + winter sun + snow-courtyard
 * environment map (`HalfFloatType`) for metallic gold & silver specular reflections.
 */
export function getCharacterEnvMap(): THREE.DataTexture {
  if (sharedCache.envMap) {
    return sharedCache.envMap;
  }

  const w = 256;
  const h = 128;
  const data = new Uint16Array(w * h * 4);

  const sunDir = new THREE.Vector3(16, 26, 18).normalize();
  const fillDir = new THREE.Vector3(-14, 16, -16).normalize();
  const frontAccentDir = new THREE.Vector3(-0.35, 0.55, 0.76).normalize();
  const dir = new THREE.Vector3();

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    const theta = (1 - v) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const phi = (u - 0.5) * Math.PI * 2;
      dir.set(sinT * Math.cos(phi), cosT, sinT * Math.sin(phi));

      let r = 0;
      let g = 0;
      let b = 0;

      if (dir.y >= 0) {
        const hFrac = Math.pow(dir.y, 0.65);
        r = 0.72 * (1 - hFrac) + 0.36 * hFrac;
        g = 0.78 * (1 - hFrac) + 0.54 * hFrac;
        b = 0.86 * (1 - hFrac) + 0.78 * hFrac;

        const roofBand = Math.exp(-Math.pow((dir.y - 0.08) / 0.06, 2));
        const azimuthWave = 0.5 + 0.5 * Math.sin(phi * 5.0 + 0.7);
        r *= 1 - roofBand * 0.42 * azimuthWave;
        g *= 1 - roofBand * 0.44 * azimuthWave;
        b *= 1 - roofBand * 0.42 * azimuthWave;
      } else {
        const gFrac = Math.min(1, -dir.y * 2.2);
        const stoneBounce = 0.38 + 0.22 * (1 - gFrac);
        r = stoneBounce * 1.03;
        g = stoneBounce * 1.00;
        b = stoneBounce * 0.97;
      }

      const sunDot = Math.max(0, dir.dot(sunDir));
      const sunCore = Math.pow(sunDot, 140) * 3.8;
      const sunHalo = Math.pow(sunDot, 12) * 1.05;
      r += sunCore * 1.06 + sunHalo * 1.02;
      g += sunCore * 0.98 + sunHalo * 0.96;
      b += sunCore * 0.82 + sunHalo * 0.86;

      const fillDot = Math.max(0, dir.dot(fillDir));
      const fillGlow = Math.pow(fillDot, 16) * 0.75;
      r += fillGlow * 0.85;
      g += fillGlow * 0.92;
      b += fillGlow * 1.08;

      const frontDot = Math.max(0, dir.dot(frontAccentDir));
      const frontGlow = Math.pow(frontDot, 28) * 1.4;
      r += frontGlow * 1.04;
      g += frontGlow * 1.00;
      b += frontGlow * 0.94;

      const idx = (y * w + x) * 4;
      data[idx] = THREE.DataUtils.toHalfFloat(Math.min(10, r));
      data[idx + 1] = THREE.DataUtils.toHalfFloat(Math.min(10, g));
      data[idx + 2] = THREE.DataUtils.toHalfFloat(Math.min(10, b));
      data[idx + 3] = THREE.DataUtils.toHalfFloat(1.0);
    }
  }

  const envMap = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  envMap.mapping = THREE.EquirectangularReflectionMapping;
  envMap.colorSpace = THREE.LinearSRGBColorSpace;
  envMap.minFilter = THREE.LinearFilter;
  envMap.magFilter = THREE.LinearFilter;
  envMap.generateMipmaps = false;
  envMap.needsUpdate = true;

  sharedCache.envMap = envMap;
  return envMap;
}

/**
 * Returns cached procedural environment map shared across character & weapon PBR materials.
 */
export function getCharacterTextureBundle(
  _variant: CharacterVariant
): CharacterTextureBundle {
  const envMap = getCharacterEnvMap();

  return {
    envMap,
    dispose(): void {
      // Cached globally across character instances; call disposeAllCharacterTextures on teardown.
    },
  };
}

/**
 * Disposes all cached character environment textures.
 */
export function disposeAllCharacterTextures(): void {
  sharedCache.envMap?.dispose();
  sharedCache.envMap = undefined;
}
