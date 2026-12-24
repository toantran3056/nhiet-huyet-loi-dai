import * as THREE from 'three';
import { PALETTE } from '../palette';
import {
  ArenaTextureSet,
  SurfaceToonShaderUniforms,
  createSurfaceMaterial,
  patchSurfaceToonShader,
} from '../materials';
import {
  applyBoxSideUVs,
  applyVertexAO,
  createBeveledBoxGeometry,
  mergeNormalized,
  transformGeometry,
} from './geometryUtils';

export interface CourtyardHandle {
  group: THREE.Group;
  dispose(): void;
}

const f32 = Math.fround;
const fract = (v: number): number => f32(v - Math.floor(v));

/** In 32-bit numbers like a graphics card, so the drifts lie where they always did. */
function snowHash(x: number, y: number): number {
  const px = fract(f32(x * f32(123.34)));
  const py = fract(f32(y * f32(456.21)));
  const d = f32(f32(px * f32(px + f32(45.32))) + f32(py * f32(py + f32(45.32))));
  return fract(f32(f32(px + d) * f32(py + d)));
}

function snowFbm(x: number, y: number): number {
  let v = 0;
  let amp = 0.52;
  for (let i = 0; i < 4; i += 1) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = snowHash(ix, iy);
    const b = snowHash(ix + 1, iy);
    const c = snowHash(ix, iy + 1);
    const d = snowHash(ix + 1, iy + 1);
    v += amp * (a + (b - a) * ux + (c + (d - c) * ux - a - (b - a) * ux) * uy);
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 31.7;
    amp *= 0.5;
  }
  return v;
}

/** The shape of the snow drifts over the 40 m yard, worked out once instead of for every pixel of every frame. */
function createSnowNoiseTexture(): THREE.DataTexture {
  const size = 320;
  const data = new Uint16Array(size * size);
  for (let v = 0; v < size; v += 1) {
    const z = ((v + 0.5) / size - 0.5) * 40;
    for (let u = 0; u < size; u += 1) {
      const x = ((u + 0.5) / size - 0.5) * 40;
      data[v * size + u] = THREE.DataUtils.toHalfFloat(
        snowFbm(x * 0.16 + 4.2, z * 0.16 - 2.7) * 0.72 + snowFbm(x * 0.55 - 1.9, z * 0.55 - 7.3) * 0.28,
      );
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.HalfFloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds the 40x40m stone-paved courtyard with 2048^2 beveled herringbone tiles
 * (map + Sobel normalMap + cavity aoMap), concentric martial-arts medallion inlay,
 * and soft procedural winter snow drifts.
 */
export function createCourtyard(textures: ArenaTextureSet): CourtyardHandle {
  const group = new THREE.Group();
  group.name = 'arena-courtyard';

  const groundGeo = new THREE.PlaneGeometry(40, 40, 1, 1);
  groundGeo.rotateX(-Math.PI / 2);

  const groundMat = createSurfaceMaterial('courtyard', {
    map: textures.stone.map,
    normalMap: textures.stone.normalMap,
    aoMap: textures.stone.aoMap,
  });

  const snowNoise = createSnowNoiseTexture();
  groundMat.userData.arenaUniforms = {
    uMedallionMap: { value: textures.medallion.map },
    uSnowNoise: { value: snowNoise },
    uSnowColor: { value: new THREE.Color(PALETTE.snow) },
    uSnowEdgeTint: { value: new THREE.Color(PALETTE.snowTint) },
  };
  groundMat.customProgramCacheKey = () => 'hkgh-courtyard-floor-v3';

  groundMat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, groundMat.userData.surfaceUniforms as SurfaceToonShaderUniforms);

    const uniforms = groundMat.userData.arenaUniforms as {
      uMedallionMap: { value: THREE.Texture };
      uSnowNoise: { value: THREE.DataTexture };
      uSnowColor: { value: THREE.Color };
      uSnowEdgeTint: { value: THREE.Color };
    };
    shader.uniforms.uMedallionMap = uniforms.uMedallionMap;
    shader.uniforms.uSnowNoise = uniforms.uSnowNoise;
    shader.uniforms.uSnowColor = uniforms.uSnowColor;
    shader.uniforms.uSnowEdgeTint = uniforms.uSnowEdgeTint;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vArenaXZ;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vArenaXZ = (modelMatrix * vec4(transformed, 1.0)).xz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vArenaXZ;
uniform sampler2D uMedallionMap;
uniform vec3 uSnowColor;
uniform vec3 uSnowEdgeTint;
uniform sampler2D uSnowNoise;`
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
float arenaSnowMask = 0.0;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  // Blend central concentric medallion (covers radius 11.8m around origin)
  vec2 medUv = (vArenaXZ / 23.6) + 0.5;
  if (medUv.x >= 0.0 && medUv.x <= 1.0 && medUv.y >= 0.0 && medUv.y <= 1.0) {
    vec4 med = texture2D(uMedallionMap, vec2(medUv.x, 1.0 - medUv.y));
    diffuseColor.rgb = mix(diffuseColor.rgb, med.rgb, med.a * 0.90);
  }

  // Carved stone walkway accents along North-South axis beyond medallion
  float walkBand = smoothstep(3.1, 2.75, abs(vArenaXZ.x)) * smoothstep(11.6, 12.2, abs(vArenaXZ.y));
  float walkTrim = smoothstep(2.75, 2.55, abs(vArenaXZ.x)) * smoothstep(2.3, 2.5, abs(vArenaXZ.x)) * smoothstep(11.6, 12.2, abs(vArenaXZ.y));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.88, walkBand * 0.38);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.59, 0.34), walkTrim * 0.44);

  // Soft procedural snow drifts around edges & planter
  float nCombined = texture2D(uSnowNoise, vArenaXZ / 40.0 + 0.5).r;

  float edgeBox = max(abs(vArenaXZ.x), abs(vArenaXZ.y));
  float perimeterBias = smoothstep(11.5, 19.8, edgeBox) * 0.58;
  float radialDist = length(vArenaXZ);
  float cornerBias = smoothstep(15.5, 24.5, radialDist) * 0.36;
  float pineDist = length(vArenaXZ - vec2(0.0, -17.2));
  float pineDrift = smoothstep(4.2, 1.8, pineDist) * 0.35;
  float centerClear = smoothstep(4.5, 12.0, radialDist);

  float snowWeight = (nCombined + perimeterBias + cornerBias + pineDrift) * mix(0.45, 1.0, centerClear);
  arenaSnowMask = smoothstep(0.62, 0.78, snowWeight);
  float snowEdge = smoothstep(0.56, 0.68, snowWeight) * (1.0 - arenaSnowMask);

  // Subtle wet/dark stone edge along snow line + perimeter curb contact darkening
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.86, snowEdge * 0.55);
  float curbContactAo = smoothstep(19.0, 20.0, edgeBox) * 0.18;
  diffuseColor.rgb *= (1.0 - curbContactAo);

  vec3 snowTone = mix(uSnowEdgeTint, uSnowColor, smoothstep(0.70, 0.90, snowWeight));
  diffuseColor.rgb = mix(diffuseColor.rgb, snowTone, arenaSnowMask * 0.94);
}`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
normal = normalize( mix( normal, nonPerturbedNormal, arenaSnowMask * 0.88 ) );`
      )
      .replace(
        '#include <aomap_fragment>',
        `#ifdef USE_AOMAP
  float rawStoneAo = ( texture2D( aoMap, vAoMapUv ).r - 1.0 ) * aoMapIntensity + 1.0;
  float ambientOcclusion = mix( rawStoneAo, 1.0, arenaSnowMask * 0.80 );
  reflectedLight.indirectDiffuse *= ambientOcclusion;
#endif`
      );
  };

  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.receiveShadow = true;
  groundMesh.name = 'courtyard-floor';
  groundMesh.renderOrder = 1; // after what stands on it
  group.add(groundMesh);

  // Low perimeter stone curb tucked just outside 40x40 inner floor
  const curbGeos: THREE.BufferGeometry[] = [];
  const curbHeight = 0.14;
  const curbThick = 0.65;
  const curbSegments: Array<{ w: number; d: number; x: number; z: number }> = [
    { w: 14.8, d: curbThick, x: -12.6, z: 20.1 },
    { w: 14.8, d: curbThick, x: 12.6, z: 20.1 },
    { w: 10.6, d: curbThick, x: -14.7, z: -20.1 },
    { w: 10.6, d: curbThick, x: 14.7, z: -20.1 },
    { w: curbThick, d: 40.4, x: -20.1, z: 0 },
    { w: curbThick, d: 40.4, x: 20.1, z: 0 },
  ];
  for (const seg of curbSegments) {
    const b = createBeveledBoxGeometry(seg.w, curbHeight, seg.d, 0.03, 1);
    applyBoxSideUVs(b, 1.6, false);
    applyVertexAO(b, (_x, y) => (y < 0.0 ? 0.72 : 0.98));
    transformGeometry(b, { x: seg.x, y: curbHeight * 0.5, z: seg.z });
    curbGeos.push(b);
  }
  const mergedCurbGeo = mergeNormalized(curbGeos);
  for (const g of curbGeos) g.dispose();

  const curbMat = createSurfaceMaterial('stone', {
    color: PALETTE.stoneDark,
    vertexColors: true,
    rimStrength: 0.1,
  });
  const curbMesh = new THREE.Mesh(mergedCurbGeo, curbMat);
  curbMesh.receiveShadow = true;
  curbMesh.castShadow = true;
  curbMesh.name = 'courtyard-curb';
  group.add(curbMesh);

  return {
    group,
    dispose(): void {
      groundGeo.dispose();
      groundMat.dispose();
      snowNoise.dispose();
      mergedCurbGeo.dispose();
      curbMat.dispose();
    },
  };
}
