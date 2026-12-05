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

  groundMat.userData.arenaUniforms = {
    uMedallionMap: { value: textures.medallion.map },
    uSnowColor: { value: new THREE.Color(PALETTE.snow) },
    uSnowEdgeTint: { value: new THREE.Color(PALETTE.snowTint) },
  };
  groundMat.customProgramCacheKey = () => 'hkgh-courtyard-floor-v2';

  groundMat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, groundMat.userData.surfaceUniforms as SurfaceToonShaderUniforms);

    const uniforms = groundMat.userData.arenaUniforms as {
      uMedallionMap: { value: THREE.Texture };
      uSnowColor: { value: THREE.Color };
      uSnowEdgeTint: { value: THREE.Color };
    };
    shader.uniforms.uMedallionMap = uniforms.uMedallionMap;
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

float arenaHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float arenaNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = arenaHash21(i);
  float b = arenaHash21(i + vec2(1.0, 0.0));
  float c = arenaHash21(i + vec2(0.0, 1.0));
  float d = arenaHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float arenaFbm(vec2 p) {
  float v = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 4; i++) {
    v += amp * arenaNoise(p);
    p = p * 2.03 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return v;
}`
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
  float nLarge = arenaFbm(vArenaXZ * 0.16 + vec2(4.2, -2.7));
  float nFine = arenaFbm(vArenaXZ * 0.55 - vec2(1.9, 7.3));
  float nCombined = nLarge * 0.72 + nFine * 0.28;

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
      mergedCurbGeo.dispose();
      curbMat.dispose();
    },
  };
}
