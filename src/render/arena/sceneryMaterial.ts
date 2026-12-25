import * as THREE from 'three';
import { getSharedToonGradientMap } from '../materials';

export interface SceneryMaterialOptions {
  readonly map?: THREE.Texture | null;
  readonly color?: number;
  readonly vertexColors?: boolean;
  readonly rimColor?: number;
  readonly rimStrength?: number;
  readonly rimPower?: number;
  readonly specularColor?: number;
  readonly specularStrength?: number;
  readonly shininess?: number;
  /** Samples the rock texture once along the dominant world-normal axis chosen in the vertex shader. */
  readonly rockTriplanarMajorAxis?: boolean;
  /** Optional program cache tag for distinct shader variants. */
  readonly cacheTag?: string;
}

interface SceneryUniforms {
  uRimColor: { value: THREE.Color };
  uRimStrength: { value: number };
  uRimPower: { value: number };
  uSpecularColor: { value: THREE.Color };
  uSpecularStrength: { value: number };
  uSpecularShininess: { value: number };
}

function buildVertexShader(rockTriplanarMajorAxis: boolean): string {
  return /* glsl */ `
#define TOON
varying vec3 vViewPosition;
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <color_pars_vertex>
#include <fog_pars_vertex>
#include <normal_pars_vertex>
#include <shadowmap_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>

uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uRimPower;
uniform vec3 uSpecularColor;
uniform float uSpecularStrength;
uniform float uSpecularShininess;

varying vec3 vSceneryAmbient;
varying vec3 vScenerySun;
varying vec3 vSceneryAdd;
varying vec3 vScenerySunSpec;
${rockTriplanarMajorAxis ? 'varying vec2 vRockUv;' : ''}

#if NUM_DIR_LIGHTS > 0
  struct DirectionalLight {
    vec3 direction;
    vec3 color;
  };
  uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
#endif
#if NUM_HEMI_LIGHTS > 0
  struct HemisphereLight {
    vec3 direction;
    vec3 skyColor;
    vec3 groundColor;
  };
  uniform HemisphereLight hemisphereLights[ NUM_HEMI_LIGHTS ];
#endif

// Exact 4-band soft toon ramp matching getSharedToonGradientMap() without a vertex texture fetch.
vec3 sceneryToonRamp( float dotNL ) {
  float t = clamp( dotNL * 0.5 + 0.5, 0.0, 1.0 );
  float level = 0.42;
  level += 0.20 * smoothstep( 0.18, 0.28, t );
  level += 0.22 * smoothstep( 0.44, 0.54, t );
  level += 0.16 * smoothstep( 0.72, 0.82, t );
  return vec3( level );
}

void main() {
  #include <uv_vertex>
  #include <color_vertex>
  #include <batching_vertex>
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <normal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  #include <logdepthbuf_vertex>
  #include <clipping_planes_vertex>
  vViewPosition = - mvPosition.xyz;
  #include <worldpos_vertex>
  #include <shadowmap_vertex>
  #include <fog_vertex>

  ${
    rockTriplanarMajorAxis
      ? /* glsl */ `
  {
    #ifdef USE_INSTANCING
      vec4 rW = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
      vec3 rN = abs( mat3( modelMatrix ) * mat3( instanceMatrix ) * objectNormal );
    #else
      vec4 rW = modelMatrix * vec4( transformed, 1.0 );
      vec3 rN = abs( mat3( modelMatrix ) * objectNormal );
    #endif
    if ( rN.y >= rN.x && rN.y >= rN.z ) {
      vRockUv = rW.xz * 0.42;
    } else if ( rN.x >= rN.z ) {
      vRockUv = rW.zy * 0.42;
    } else {
      vRockUv = rW.xy * 0.42;
    }
  }
  `
      : ''
  }

  {
    float nLen = length( transformedNormal );
    vec3 vN = nLen > 0.0001 ? transformedNormal / nLen : vec3( 0.0, 1.0, 0.0 );
    float vLen = length( vViewPosition );
    vec3 vV = vLen > 0.0001 ? vViewPosition / vLen : vec3( 0.0, 0.0, 1.0 );
    vec3 amb = vec3( 0.0 );
    vec3 sunD = vec3( 0.0 );
    vec3 addL = vec3( 0.0 );
    vec3 sunS = vec3( 0.0 );
    float hemiW;
    vec3 lDir;
    vec3 lCol;
    vec3 irr;
    float dotNL;
    vec3 hRaw;
    float hLen;
    float dotNH;
    float lobe;
    float band;

    #if NUM_HEMI_LIGHTS > 0
      #pragma unroll_loop_start
      for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {
        hemiW = 0.5 * dot( vN, hemisphereLights[ i ].direction ) + 0.5;
        amb += mix( hemisphereLights[ i ].groundColor, hemisphereLights[ i ].skyColor, hemiW ) * RECIPROCAL_PI;
      }
      #pragma unroll_loop_end
    #endif

    #if NUM_DIR_LIGHTS > 0
      #pragma unroll_loop_start
      for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
        lDir = directionalLights[ i ].direction;
        lCol = directionalLights[ i ].color;
        irr = sceneryToonRamp( dot( vN, lDir ) ) * lCol * RECIPROCAL_PI;
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2 && UNROLLED_LOOP_INDEX == 1
        #elif UNROLLED_LOOP_INDEX == 0
          sunD += irr;
          if ( uSpecularStrength > 0.0 ) {
            dotNL = saturate( dot( vN, lDir ) );
            hRaw = lDir + vV;
            hLen = length( hRaw );
            if ( dotNL > 0.001 && hLen > 0.001 ) {
              dotNH = clamp( dot( vN, hRaw / hLen ), 0.0, 1.0 );
              if ( dotNH > 0.001 ) {
                lobe = pow( dotNH, max( uSpecularShininess, 1.0 ) );
                band = smoothstep( 0.25, 0.72, lobe ) * 0.65 + lobe * 0.35;
                sunS += lCol * dotNL * band * uSpecularColor * uSpecularStrength;
              }
            }
          }
        #else
          amb += irr;
          if ( uSpecularStrength > 0.0 ) {
            dotNL = saturate( dot( vN, lDir ) );
            hRaw = lDir + vV;
            hLen = length( hRaw );
            if ( dotNL > 0.001 && hLen > 0.001 ) {
              dotNH = clamp( dot( vN, hRaw / hLen ), 0.0, 1.0 );
              if ( dotNH > 0.001 ) {
                lobe = pow( dotNH, max( uSpecularShininess, 1.0 ) );
                band = smoothstep( 0.25, 0.72, lobe ) * 0.65 + lobe * 0.35;
                addL += lCol * dotNL * band * uSpecularColor * uSpecularStrength;
              }
            }
          }
        #endif
      }
      #pragma unroll_loop_end
    #endif

    if ( uRimStrength > 0.0 ) {
      float ndotv = clamp( dot( vN, vV ), 0.0, 0.9999 );
      float rimFresnel = pow( max( 1.0 - ndotv, 0.0001 ), max( uRimPower, 0.5 ) );
      float upBias = 0.45 + 0.55 * saturate( vN.y * 0.5 + 0.5 );
      addL += uRimColor * ( rimFresnel * upBias * uRimStrength );
    }

    vSceneryAmbient = amb;
    vScenerySun = sunD;
    vSceneryAdd = addL;
    vScenerySunSpec = sunS;
  }
}
`;
}

function buildFragmentShader(rockTriplanarMajorAxis: boolean): string {
  return /* glsl */ `
#define TOON
uniform vec3 diffuse;
uniform float opacity;
uniform bool receiveShadow;
#include <common>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
#include <fog_pars_fragment>
#include <shadowmap_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>

varying vec3 vSceneryAmbient;
varying vec3 vScenerySun;
varying vec3 vSceneryAdd;
varying vec3 vScenerySunSpec;
${rockTriplanarMajorAxis ? 'varying vec2 vRockUv;' : ''}

void main() {
  vec4 diffuseColor = vec4( diffuse, opacity );
  #include <clipping_planes_fragment>
  #include <logdepthbuf_fragment>
  ${
    rockTriplanarMajorAxis
      ? /* glsl */ `
  #ifdef USE_MAP
    vec3 rTex = texture2D( map, vRockUv ).rgb;
    float grainL = dot( rTex, vec3( 0.30, 0.59, 0.11 ) );
    float rockTone = mix( 0.76, 1.18, smoothstep( 0.28, 0.72, grainL ) );
    diffuseColor.rgb *= vec3( 0.84, 0.89, 0.96 ) * rockTone;
  #endif
  `
      : '#include <map_fragment>'
  }
  #include <color_fragment>

  float sunLit = 1.0;
  #if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS == 2
    if ( receiveShadow ) {
      sunLit = sunShadowSoft( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, vDirectionalShadowCoord[ 0 ] );
      if ( sunLit > 0.0 ) sunLit *= sunShadowSoft( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowBias, vDirectionalShadowCoord[ 1 ] );
    }
  #elif defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS == 1
    if ( receiveShadow ) {
      sunLit = sunShadowSoft( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, vDirectionalShadowCoord[ 0 ] );
    }
  #endif

  vec3 outgoingLight = diffuseColor.rgb * ( vSceneryAmbient + vScenerySun * sunLit ) + vSceneryAdd + vScenerySunSpec * sunLit;
  #include <opaque_fragment>
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;
}

/**
 * Vertex-lit toon scenery material for touch devices (`getMemoryTier() !== 'full'`).
 * Moves hemisphere light, directional lights, toon ramp, rim and rock specular into the vertex shader so the
 * fragment shader only reads colour map (1 read for rocks along dominant normal axis), static+live sun shadow
 * via `sunShadowSoft` (compiled out when shadows are disabled), fog of war, tone mapping and horizon fog.
 * Keeps standard `#include` hooks so `attachTamLoFogToMaterial` and `attachTamLoOcclusionToMaterial` attach cleanly.
 */
export function createVertexLitSceneryMaterial(opts: SceneryMaterialOptions = {}): THREE.MeshToonMaterial {
  const rockTriplanarMajorAxis = opts.rockTriplanarMajorAxis === true;
  const mat = new THREE.MeshToonMaterial({
    color: opts.color ?? 0xffffff,
    gradientMap: getSharedToonGradientMap(),
    map: opts.map ?? null,
    vertexColors: opts.vertexColors ?? false,
  });

  const uniforms: SceneryUniforms = {
    uRimColor: { value: new THREE.Color(opts.rimColor ?? 0xfff3d8) },
    uRimStrength: { value: opts.rimStrength ?? 0.05 },
    uRimPower: { value: opts.rimPower ?? 2.6 },
    uSpecularColor: { value: new THREE.Color(opts.specularColor ?? 0xfff2dc) },
    uSpecularStrength: { value: opts.specularStrength ?? 0 },
    uSpecularShininess: { value: opts.shininess ?? 18 },
  };

  mat.userData.sceneryVertexLit = true;
  mat.userData.sceneryUniforms = uniforms;
  const tag = opts.cacheTag ?? (rockTriplanarMajorAxis ? 'rock' : 'tree');
  mat.customProgramCacheKey = () => `tam-lo-scenery-vlit-v1:${rockTriplanarMajorAxis ? 'rock1' : 'std'}:${tag}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = buildVertexShader(rockTriplanarMajorAxis);
    shader.fragmentShader = buildFragmentShader(rockTriplanarMajorAxis);
  };

  return mat;
}
