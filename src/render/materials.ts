import * as THREE from 'three';
import { OutputShaderMaterial } from './directOutput';
import { PALETTE } from './palette';
import {
  SurfaceTextureBundle,
  TextureKey,
  disposeAllGeneratedTextures,
  getSurfaceTextures,
  getTextureWithRepeat,
  warmupArenaTextures,
} from './texgen';

export type SurfaceMaterialKind =
  | 'courtyard'
  | 'stone'
  | 'roofTile'
  | 'eaveTile'
  | 'plaster'
  | 'crimsonWood'
  | 'crimsonLacquer'
  | 'wood'
  | 'window'
  | 'door'
  | 'awning'
  | 'banner'
  | 'bronze'
  | 'gold'
  | 'pine'
  | 'snow'
  | 'plaque'
  | 'lantern'
  | 'cloth'
  | 'lacquer'
  | 'metal'
  | 'skin'
  | 'hair'
  | 'generic';

export interface SurfaceMaterialOptions {
  color?: number;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  normalScale?: number;
  aoMap?: THREE.Texture | null;
  aoMapIntensity?: number;
  directAoStrength?: number;
  emissive?: number;
  emissiveIntensity?: number;
  emissiveMap?: THREE.Texture | null;
  specularStrength?: number;
  shininess?: number;
  specularColor?: number;
  rimColor?: number;
  rimStrength?: number;
  rimPower?: number;
  side?: THREE.Side;
  transparent?: boolean;
  opacity?: number;
  vertexColors?: boolean;
  repeat?: [number, number];
  wrap?: THREE.Wrapping;
  polygonOffset?: boolean;
  polygonOffsetFactor?: number;
  polygonOffsetUnits?: number;
}

export interface SoftToonMaterialOptions extends SurfaceMaterialOptions {
  color: number;
}

export interface OutlineOptions {
  thickness?: number;
  color?: number;
  distanceScale?: number;
}

export interface ArenaTextureSet {
  stone: SurfaceTextureBundle;
  medallion: SurfaceTextureBundle;
  roofTile: SurfaceTextureBundle;
  eaveTile: SurfaceTextureBundle;
  plaster: SurfaceTextureBundle;
  crimsonColumn: SurfaceTextureBundle;
  crimsonLacquer: SurfaceTextureBundle;
  wood: SurfaceTextureBundle;
  window: SurfaceTextureBundle;
  door: SurfaceTextureBundle;
  awning: SurfaceTextureBundle;
  banner: SurfaceTextureBundle;
  carvedStone: SurfaceTextureBundle;
  bronze: SurfaceTextureBundle;
  plaque: SurfaceTextureBundle;
  lantern: SurfaceTextureBundle;
  pine: SurfaceTextureBundle;
  snow: SurfaceTextureBundle;
  dispose(): void;
}

interface SurfacePreset {
  textureKey?: TextureKey;
  color: number;
  normalScale: number;
  aoMapIntensity: number;
  directAoStrength: number;
  specularStrength: number;
  shininess: number;
  specularColor: number;
  rimColor: number;
  rimStrength: number;
  rimPower: number;
  emissive?: number;
  emissiveIntensity?: number;
  useMapAsEmissive?: boolean;
  side?: THREE.Side;
}

const SURFACE_PRESETS: Record<SurfaceMaterialKind, SurfacePreset> = {
  courtyard: {
    textureKey: 'courtyard',
    color: 0xffffff,
    normalScale: 1.15,
    aoMapIntensity: 0.92,
    directAoStrength: 0.42,
    specularStrength: 0.14,
    shininess: 22,
    specularColor: 0xfff3dc,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.06,
    rimPower: 3.0,
  },
  stone: {
    textureKey: 'stone',
    color: 0xf4f0ea,
    normalScale: 0.95,
    aoMapIntensity: 0.88,
    directAoStrength: 0.38,
    specularStrength: 0.09,
    shininess: 18,
    specularColor: 0xfff5e4,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.14,
    rimPower: 2.8,
  },
  roofTile: {
    textureKey: 'roofTile',
    color: 0xffffff,
    normalScale: 1.25,
    aoMapIntensity: 0.95,
    directAoStrength: 0.46,
    specularStrength: 0.34,
    shininess: 36,
    specularColor: 0xffd9c2,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.22,
    rimPower: 2.5,
  },
  eaveTile: {
    textureKey: 'eaveTile',
    color: 0xffffff,
    normalScale: 1.15,
    aoMapIntensity: 0.9,
    directAoStrength: 0.42,
    specularStrength: 0.32,
    shininess: 34,
    specularColor: 0xffe4b8,
    rimColor: PALETTE.goldBright,
    rimStrength: 0.22,
    rimPower: 2.5,
  },
  plaster: {
    textureKey: 'plaster',
    color: 0xffffff,
    normalScale: 0.85,
    aoMapIntensity: 0.85,
    directAoStrength: 0.36,
    specularStrength: 0.04,
    shininess: 12,
    specularColor: 0xfff5e6,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.1,
    rimPower: 2.8,
  },
  crimsonWood: {
    textureKey: 'crimsonColumn',
    color: 0xffffff,
    normalScale: 1.05,
    aoMapIntensity: 0.9,
    directAoStrength: 0.4,
    specularStrength: 0.38,
    shininess: 42,
    specularColor: 0xffe0c4,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.22,
    rimPower: 2.5,
  },
  crimsonLacquer: {
    textureKey: 'crimsonLacquer',
    color: 0xffffff,
    normalScale: 0.9,
    aoMapIntensity: 0.85,
    directAoStrength: 0.36,
    specularStrength: 0.36,
    shininess: 40,
    specularColor: 0xffe0c4,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.22,
    rimPower: 2.5,
  },
  wood: {
    textureKey: 'wood',
    color: 0xffffff,
    normalScale: 1.0,
    aoMapIntensity: 0.88,
    directAoStrength: 0.38,
    specularStrength: 0.16,
    shininess: 24,
    specularColor: 0xffdfc2,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.14,
    rimPower: 2.6,
  },
  window: {
    textureKey: 'window',
    color: 0xffffff,
    normalScale: 1.1,
    aoMapIntensity: 0.9,
    directAoStrength: 0.4,
    specularStrength: 0.14,
    shininess: 24,
    specularColor: 0xffe8c8,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.08,
    rimPower: 2.8,
    emissive: 0xffffff,
    emissiveIntensity: 0.65,
  },
  door: {
    textureKey: 'door',
    color: 0xffffff,
    normalScale: 1.15,
    aoMapIntensity: 0.9,
    directAoStrength: 0.42,
    specularStrength: 0.35,
    shininess: 38,
    specularColor: 0xffe5bd,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.18,
    rimPower: 2.6,
  },
  awning: {
    textureKey: 'awning',
    color: 0xffffff,
    normalScale: 0.9,
    aoMapIntensity: 0.82,
    directAoStrength: 0.34,
    specularStrength: 0.08,
    shininess: 14,
    specularColor: 0xfff0d4,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.16,
    rimPower: 2.6,
    side: THREE.DoubleSide,
  },
  banner: {
    textureKey: 'banner',
    color: 0xffffff,
    normalScale: 1.0,
    aoMapIntensity: 0.85,
    directAoStrength: 0.35,
    specularStrength: 0.18,
    shininess: 22,
    specularColor: 0xffe6b0,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.22,
    rimPower: 2.4,
    side: THREE.DoubleSide,
  },
  bronze: {
    textureKey: 'bronze',
    color: 0xffffff,
    normalScale: 1.1,
    aoMapIntensity: 0.9,
    directAoStrength: 0.42,
    specularStrength: 0.54,
    shininess: 48,
    specularColor: 0xffe19c,
    rimColor: PALETTE.goldBright,
    rimStrength: 0.32,
    rimPower: 2.3,
  },
  gold: {
    color: PALETTE.gold,
    normalScale: 0.8,
    aoMapIntensity: 0.85,
    directAoStrength: 0.35,
    specularStrength: 0.62,
    shininess: 56,
    specularColor: 0xfff0b5,
    rimColor: PALETTE.goldBright,
    rimStrength: 0.34,
    rimPower: 2.2,
  },
  pine: {
    textureKey: 'pine',
    color: 0xffffff,
    normalScale: 0.65,
    aoMapIntensity: 0.85,
    directAoStrength: 0.35,
    specularStrength: 0.0,
    shininess: 12,
    specularColor: 0xdff5e8,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.16,
    rimPower: 2.8,
  },
  snow: {
    textureKey: 'snow',
    color: PALETTE.snow,
    normalScale: 0.55,
    aoMapIntensity: 0.7,
    directAoStrength: 0.2,
    specularStrength: 0.12,
    shininess: 28,
    specularColor: 0xf4f9ff,
    rimColor: 0xffffff,
    rimStrength: 0.14,
    rimPower: 2.8,
  },
  plaque: {
    textureKey: 'plaque',
    color: 0xffffff,
    normalScale: 1.1,
    aoMapIntensity: 0.85,
    directAoStrength: 0.35,
    specularStrength: 0.34,
    shininess: 40,
    specularColor: 0xffe6b2,
    rimColor: PALETTE.goldBright,
    rimStrength: 0.18,
    rimPower: 2.5,
  },
  lantern: {
    textureKey: 'lantern',
    color: 0xffffff,
    normalScale: 0.85,
    aoMapIntensity: 0.75,
    directAoStrength: 0.2,
    specularStrength: 0.1,
    shininess: 18,
    specularColor: 0xffd288,
    rimColor: PALETTE.lanternGlow,
    rimStrength: 0.16,
    rimPower: 2.6,
    emissive: PALETTE.lanternGlow,
    emissiveIntensity: 1.45,
    useMapAsEmissive: true,
  },
  // Phase 3 Character-ready surface presets
  cloth: {
    color: 0xffffff,
    normalScale: 0.85,
    aoMapIntensity: 0.85,
    directAoStrength: 0.35,
    specularStrength: 0.08,
    shininess: 14,
    specularColor: 0xfff1dc,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.22,
    rimPower: 2.5,
  },
  lacquer: {
    color: 0xffffff,
    normalScale: 0.9,
    aoMapIntensity: 0.88,
    directAoStrength: 0.36,
    specularStrength: 0.38,
    shininess: 42,
    specularColor: 0xffe5ca,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.26,
    rimPower: 2.4,
  },
  metal: {
    color: PALETTE.gold,
    normalScale: 0.9,
    aoMapIntensity: 0.9,
    directAoStrength: 0.38,
    specularStrength: 0.65,
    shininess: 56,
    specularColor: 0xfff0bd,
    rimColor: PALETTE.goldBright,
    rimStrength: 0.35,
    rimPower: 2.2,
  },
  skin: {
    color: 0xffe1c8,
    normalScale: 0.5,
    aoMapIntensity: 0.75,
    directAoStrength: 0.22,
    specularStrength: 0.04,
    shininess: 12,
    specularColor: 0xffe9d6,
    rimColor: 0xffdbc2,
    rimStrength: 0.26,
    rimPower: 2.4,
  },
  hair: {
    color: 0x2a242c,
    normalScale: 0.75,
    aoMapIntensity: 0.82,
    directAoStrength: 0.3,
    specularStrength: 0.26,
    shininess: 30,
    specularColor: 0xe6e0f0,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.28,
    rimPower: 2.5,
  },
  generic: {
    color: 0xffffff,
    normalScale: 1.0,
    aoMapIntensity: 0.85,
    directAoStrength: 0.35,
    specularStrength: 0.12,
    shininess: 24,
    specularColor: 0xfff2dc,
    rimColor: PALETTE.rimWarm,
    rimStrength: 0.22,
    rimPower: 2.6,
  },
};

let sharedGradientMap: THREE.DataTexture | null = null;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Shared 4-band soft toon gradient ramp (LinearFilter) for smooth toy/diorama shading.
 */
export function getSharedToonGradientMap(): THREE.DataTexture {
  if (sharedGradientMap) {
    return sharedGradientMap;
  }

  const width = 128;
  const data = new Uint8Array(width * 4);

  for (let i = 0; i < width; i++) {
    const t = i / (width - 1);
    // 4 smooth plateaus with deeper core shadow floor (0.42) and crisp sunlit plateau (1.00)
    let level = 0.42;
    level += 0.20 * smoothstep(0.18, 0.28, t);
    level += 0.22 * smoothstep(0.44, 0.54, t);
    level += 0.16 * smoothstep(0.72, 0.82, t);

    const byteVal = Math.round(Math.min(1, Math.max(0, level)) * 255);
    const idx = i * 4;
    data[idx] = byteVal;
    data[idx + 1] = byteVal;
    data[idx + 2] = byteVal;
    data[idx + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedGradientMap = tex;
  return tex;
}

export interface SurfaceToonShaderUniforms {
  uRimColor: { value: THREE.Color };
  uRimStrength: { value: number };
  uRimPower: { value: number };
  uSpecularColor: { value: THREE.Color };
  uSpecularStrength: { value: number };
  uSpecularShininess: { value: number };
  uDirectAoStrength: { value: number };
}

/**
 * Applies the shared stylized toon shader extension (shadow-aware stylized specular,
 * warm directional Fresnel rim, and direct-diffuse crevice AO) to any MeshToonMaterial.
 */
export function patchSurfaceToonShader(
  shader: THREE.WebGLProgramParametersWithUniforms,
  uniforms: SurfaceToonShaderUniforms
): void {
  shader.uniforms.uRimColor = uniforms.uRimColor;
  shader.uniforms.uRimStrength = uniforms.uRimStrength;
  shader.uniforms.uRimPower = uniforms.uRimPower;
  shader.uniforms.uSpecularColor = uniforms.uSpecularColor;
  shader.uniforms.uSpecularStrength = uniforms.uSpecularStrength;
  shader.uniforms.uSpecularShininess = uniforms.uSpecularShininess;
  shader.uniforms.uDirectAoStrength = uniforms.uDirectAoStrength;

  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uRimPower;
uniform vec3 uSpecularColor;
uniform float uSpecularStrength;
uniform float uSpecularShininess;
uniform float uDirectAoStrength;`
    )
    .replace(
      '#include <lights_toon_pars_fragment>',
      `varying vec3 vViewPosition;
struct ToonMaterial {
  vec3 diffuseColor;
};
void RE_Direct_Toon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
  vec3 irradiance = getGradientIrradiance( geometryNormal, directLight.direction ) * directLight.color;
  reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
  if ( uSpecularStrength > 0.0 ) {
    float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
    vec3 halfRaw = directLight.direction + geometryViewDir;
    float halfLen = length( halfRaw );
    if ( dotNL > 0.001 && halfLen > 0.001 ) {
      vec3 halfDir = halfRaw / halfLen;
      float dotNH = clamp( dot( geometryNormal, halfDir ), 0.0, 1.0 );
      if ( dotNH > 0.001 ) {
        float specLobe = pow( dotNH, max( uSpecularShininess, 1.0 ) );
        float specBand = smoothstep( 0.25, 0.72, specLobe ) * 0.65 + specLobe * 0.35;
        reflectedLight.directSpecular += directLight.color * dotNL * specBand * uSpecularColor * uSpecularStrength;
      }
    }
  }
}
void RE_IndirectDiffuse_Toon( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
  reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct RE_Direct_Toon
#define RE_IndirectDiffuse RE_IndirectDiffuse_Toon`
    )
    .replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
if ( uRimStrength > 0.0 ) {
  float nLen = length( geometryNormal );
  float vLen = length( geometryViewDir );
  if ( nLen > 0.001 && vLen > 0.001 ) {
    vec3 gN = geometryNormal / nLen;
    vec3 gV = geometryViewDir / vLen;
    float ndotv = clamp( dot( gN, gV ), 0.0, 0.9999 );
    float rimFresnel = pow( max( 1.0 - ndotv, 0.0001 ), max( uRimPower, 0.5 ) );
    float upBias = 0.45 + 0.55 * saturate( gN.y * 0.5 + 0.5 );
    reflectedLight.directDiffuse += uRimColor * ( rimFresnel * upBias * uRimStrength );
  }
}`
    )
    .replace(
      '#include <aomap_fragment>',
      `#include <aomap_fragment>
#ifdef USE_AOMAP
  reflectedLight.directDiffuse *= mix( 1.0, ambientOcclusion, uDirectAoStrength );
#endif`
    )
    .replace(
      'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
      'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular + totalEmissiveRadiance;'
    );
}

function resolveTextureView(
  tex: THREE.Texture | null | undefined,
  repeat?: [number, number],
  wrap?: THREE.Wrapping
): THREE.Texture | null {
  if (!tex) return null;
  if (repeat && tex instanceof THREE.CanvasTexture) {
    return getTextureWithRepeat(tex, repeat[0], repeat[1], wrap ?? tex.wrapS);
  }
  return tex;
}

/**
 * Unified surface material API for Arena (Phase 2b) and Character/Props (Phase 3+).
 * Built on MeshToonMaterial + 4-band soft gradient + tangent normalMap + crevice aoMap
 * + shadow-aware stylized specular + warm Fresnel rim lighting.
 */
export function createSurfaceMaterial(
  kind: SurfaceMaterialKind,
  opts: SurfaceMaterialOptions = {}
): THREE.MeshToonMaterial {
  const preset = SURFACE_PRESETS[kind];
  const bundle = preset.textureKey ? getSurfaceTextures(preset.textureKey) : undefined;

  const repeat = opts.repeat;
  const wrap = opts.wrap;

  const rawMap = opts.map !== undefined ? opts.map : bundle?.map ?? null;
  const rawNormal = opts.normalMap !== undefined ? opts.normalMap : bundle?.normalMap ?? null;
  const rawAo = opts.aoMap !== undefined ? opts.aoMap : bundle?.aoMap ?? null;
  const rawEmissive =
    opts.emissiveMap !== undefined
      ? opts.emissiveMap
      : bundle?.emissiveMap ?? (preset.useMapAsEmissive ? rawMap : null);

  const map = resolveTextureView(rawMap, repeat, wrap);
  const normalMap = resolveTextureView(rawNormal, repeat, wrap);
  const aoMap = resolveTextureView(rawAo, repeat, wrap);
  const emissiveMap = resolveTextureView(rawEmissive, repeat, wrap);

  const normalScaleVal = opts.normalScale ?? preset.normalScale;

  const mat = new THREE.MeshToonMaterial({
    color: opts.color ?? preset.color,
    gradientMap: getSharedToonGradientMap(),
    map,
    normalMap,
    normalScale: new THREE.Vector2(normalScaleVal, normalScaleVal),
    aoMap,
    aoMapIntensity: opts.aoMapIntensity ?? preset.aoMapIntensity,
    emissive: opts.emissive ?? preset.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? preset.emissiveIntensity ?? 1,
    emissiveMap,
    side: opts.side ?? preset.side ?? THREE.FrontSide,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    vertexColors: opts.vertexColors ?? false,
    polygonOffset: opts.polygonOffset ?? false,
    polygonOffsetFactor: opts.polygonOffsetFactor ?? 0,
    polygonOffsetUnits: opts.polygonOffsetUnits ?? 0,
  });

  const uniforms: SurfaceToonShaderUniforms = {
    uRimColor: { value: new THREE.Color(opts.rimColor ?? preset.rimColor) },
    uRimStrength: { value: opts.rimStrength ?? preset.rimStrength },
    uRimPower: { value: opts.rimPower ?? preset.rimPower },
    uSpecularColor: { value: new THREE.Color(opts.specularColor ?? preset.specularColor) },
    uSpecularStrength: { value: opts.specularStrength ?? preset.specularStrength },
    uSpecularShininess: { value: opts.shininess ?? preset.shininess },
    uDirectAoStrength: { value: opts.directAoStrength ?? preset.directAoStrength },
  };
  mat.userData.surfaceUniforms = uniforms;
  mat.customProgramCacheKey = () => 'hkgh-surface-toon-v2';
  mat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, mat.userData.surfaceUniforms as SurfaceToonShaderUniforms);
  };

  return mat;
}

/**
 * Backward-compatible soft toon material helper (delegates to createSurfaceMaterial('generic')).
 */
export function createSoftToonMaterial(
  options: SoftToonMaterialOptions
): THREE.MeshToonMaterial {
  return createSurfaceMaterial('generic', options);
}

/**
 * Builds a shallow geometry clone with welded/averaged vertex normals so
 * inverted-hull outlines extrude smoothly without corner splits.
 */
export function buildSmoothedOutlineGeometry(
  source: THREE.BufferGeometry
): THREE.BufferGeometry {
  const posAttr = source.getAttribute('position');
  const normAttr = source.getAttribute('normal');
  const clone = new THREE.BufferGeometry();
  clone.setAttribute('position', posAttr);
  if (source.index) {
    clone.setIndex(source.index);
  }

  if (!posAttr) {
    return clone;
  }

  const count = posAttr.count;
  const workingNormals = new Float32Array(count * 3);

  if (normAttr) {
    for (let i = 0; i < count; i++) {
      workingNormals[i * 3] = normAttr.getX(i);
      workingNormals[i * 3 + 1] = normAttr.getY(i);
      workingNormals[i * 3 + 2] = normAttr.getZ(i);
    }
  } else {
    const temp = source.clone();
    temp.computeVertexNormals();
    const computed = temp.getAttribute('normal');
    for (let i = 0; i < count; i++) {
      workingNormals[i * 3] = computed.getX(i);
      workingNormals[i * 3 + 1] = computed.getY(i);
      workingNormals[i * 3 + 2] = computed.getZ(i);
    }
    temp.dispose();
  }

  const accum = new Map<string, [number, number, number]>();
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(posAttr.getX(i) * 1000)}_${Math.round(
      posAttr.getY(i) * 1000
    )}_${Math.round(posAttr.getZ(i) * 1000)}`;
    const nx = workingNormals[i * 3] ?? 0;
    const ny = workingNormals[i * 3 + 1] ?? 0;
    const nz = workingNormals[i * 3 + 2] ?? 0;
    const entry = accum.get(key);
    if (entry) {
      entry[0] += nx;
      entry[1] += ny;
      entry[2] += nz;
    } else {
      accum.set(key, [nx, ny, nz]);
    }
  }

  const smoothNormals = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(posAttr.getX(i) * 1000)}_${Math.round(
      posAttr.getY(i) * 1000
    )}_${Math.round(posAttr.getZ(i) * 1000)}`;
    const entry = accum.get(key);
    if (entry) {
      const len = Math.hypot(entry[0], entry[1], entry[2]) || 1;
      smoothNormals[i * 3] = entry[0] / len;
      smoothNormals[i * 3 + 1] = entry[1] / len;
      smoothNormals[i * 3 + 2] = entry[2] / len;
    }
  }

  clone.setAttribute('normal', new THREE.BufferAttribute(smoothNormals, 3));
  return clone;
}

/**
 * Creates a thin inverted-hull outline ShaderMaterial (BackSide, fog-aware, distance-scaled).
 */
export function createOutlineMaterial(
  options: OutlineOptions = {}
): THREE.ShaderMaterial {
  const thickness = options.thickness ?? 0.011;
  const color = new THREE.Color(options.color ?? PALETTE.outlineInk);
  const distanceScale = options.distanceScale ?? 0.00075;

  return new OutputShaderMaterial({
    side: THREE.BackSide,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uOutlineColor: { value: color },
        uThickness: { value: thickness },
        uDistanceScale: { value: distanceScale },
      },
    ]),
    vertexShader: /* glsl */ `
#include <common>
#include <fog_pars_vertex>
uniform float uThickness;
uniform float uDistanceScale;

void main() {
  vec3 pos = position;
  vec3 norm = normalize(normal);

  vec4 refView = vec4(pos, 1.0);
  #ifdef USE_INSTANCING
    refView = instanceMatrix * refView;
  #endif
  refView = modelViewMatrix * refView;
  float dist = length(refView.xyz);

  float scaledWidth = clamp(uThickness + dist * uDistanceScale, uThickness * 0.85, uThickness * 2.2);
  vec3 transformed = pos + norm * scaledWidth;

  #include <project_vertex>
  #include <fog_vertex>
}`,
    fragmentShader: /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uOutlineColor;

void main() {
  gl_FragColor = vec4(uOutlineColor, 1.0);
  #include <fog_fragment>
}`,
  });
}

/**
 * Creates a thin inverted-hull outline Mesh matched to the given source Mesh.
 * Placed on render layer 2 so NormalPass/SSAO ignores hull outlines while main camera draws them.
 */
export function createOutlineMesh(
  sourceMesh: THREE.Mesh,
  options: OutlineOptions = {}
): THREE.Mesh {
  const smoothGeo = buildSmoothedOutlineGeometry(sourceMesh.geometry);
  const outlineMat = createOutlineMaterial(options);
  const outline = new THREE.Mesh(smoothGeo, outlineMat);
  outline.position.copy(sourceMesh.position);
  outline.rotation.copy(sourceMesh.rotation);
  outline.scale.copy(sourceMesh.scale);
  outline.castShadow = false;
  outline.receiveShadow = false;
  outline.layers.set(2);
  outline.name = sourceMesh.name ? `${sourceMesh.name}_outline` : 'outline';
  return outline;
}

/**
 * Creates/retrieves the full cached arena texture bundles from `texgen.ts`.
 */
export function createArenaTextures(): ArenaTextureSet {
  warmupArenaTextures();

  return {
    stone: getSurfaceTextures('courtyard'),
    medallion: getSurfaceTextures('medallion'),
    roofTile: getSurfaceTextures('roofTile'),
    eaveTile: getSurfaceTextures('eaveTile'),
    plaster: getSurfaceTextures('plaster'),
    crimsonColumn: getSurfaceTextures('crimsonColumn'),
    crimsonLacquer: getSurfaceTextures('crimsonLacquer'),
    wood: getSurfaceTextures('wood'),
    window: getSurfaceTextures('window'),
    door: getSurfaceTextures('door'),
    awning: getSurfaceTextures('awning'),
    banner: getSurfaceTextures('banner'),
    carvedStone: getSurfaceTextures('stone'),
    bronze: getSurfaceTextures('bronze'),
    plaque: getSurfaceTextures('plaque'),
    lantern: getSurfaceTextures('lantern'),
    pine: getSurfaceTextures('pine'),
    snow: getSurfaceTextures('snow'),
    dispose(): void {
      disposeAllGeneratedTextures();
    },
  };
}
