import * as THREE from 'three';
import { getMemoryTier } from './deviceTier';

/**
 * Sun shadows in two parts, both cast by the same sun:
 * - `still`: buildings, trees, rocks, towers. Drawn once in fine detail when the map is ready, then only read; drawn again
 *   when something of the scenery falls or opens (`refreshStillShadows`).
 * - `live`: heroes, minions, bosses, gates. A small map that follows the camera, so it is sharper and has little to draw.
 *
 * three.js knows them as two shadow-casting lights. The second one gives no light of its own: the shader below multiplies
 * both shadows into the first light and skips the second.
 */
const STILL_LAYER = 6;

/** Marks an object of the arena that moves: its shadow belongs to the live map. */
export function markLiveShadow(root: THREE.Object3D): void {
  root.userData.liveShadow = true;
}

/** Marks an object outside the arena group that never moves (towers). */
export function markStillShadow(root: THREE.Object3D): void {
  root.userData.stillShadow = true;
}

/** Never drawn itself, only its shadow. */
export function markShadowOnly(mesh: THREE.Object3D): void {
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  mesh.layers.set(STILL_LAYER);
}

let refreshCount = 0;
/** The scenery changed (a tower fell, a model arrived): its shadows are drawn once more in the next frame. */
export function refreshStillShadows(): void {
  refreshCount += 1;
}

const SOFT_SHADOW = /* glsl */ `
// 3x3 tent filter out of four hardware-filtered reads: smooth edges without grain.
float sunShadowSoft( sampler2DShadow map, vec2 size, float bias, vec4 coord ) {
  vec3 c = coord.xyz / coord.w;
  c.z += bias;
  if ( c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0 ) return 1.0;
#ifdef SUN_SHADOW_ONE_READ
  return texture( map, c );
#else
  vec2 uv = c.xy * size;
  vec2 base = floor( uv + 0.5 );
  vec2 st = uv + 0.5 - base;
  base = ( base - 0.5 ) / size;
  vec2 w0 = 3.0 - 2.0 * st;
  vec2 w1 = 1.0 + 2.0 * st;
  vec2 o0 = ( ( 2.0 - st ) / w0 - 1.0 ) / size;
  vec2 o1 = ( st / w1 + 1.0 ) / size;
  float s = w0.x * w0.y * texture( map, vec3( base + o0, c.z ) );
  s += w1.x * w0.y * texture( map, vec3( base + vec2( o1.x, o0.y ), c.z ) );
  s += w0.x * w1.y * texture( map, vec3( base + vec2( o0.x, o1.y ), c.z ) );
  s += w1.x * w1.y * texture( map, vec3( base + o1, c.z ) );
  return s * 0.0625;
#endif
}
`;

const PARS_ANCHOR = 'float getShadow( sampler2DShadow shadowMap';
const LOOP_ANCHOR = 'directionalLight = directionalLights[ i ];';
const DIRECT_CALL = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
const SHADOW_IF = '#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )';

let installed = false;
/**
 * Teaches every built-in three.js material the two-part sun shadow. Scenes with one shadow light keep the original code.
 * `oneRead` (touch devices): one hardware-filtered read per map instead of four.
 */
export function installSunShadowShader(oneRead = false): void {
  if (installed) return;
  installed = true;
  const chunk = THREE.ShaderChunk as Record<string, string>;
  const pars = chunk.shadowmap_pars_fragment!;
  const lights = chunk.lights_fragment_begin!;
  const from = lights.indexOf(LOOP_ANCHOR);
  const shadowAt = lights.indexOf(SHADOW_IF, from);
  const callAt = lights.indexOf(DIRECT_CALL, from);
  if (!pars.includes(PARS_ANCHOR) || from < 0 || shadowAt < 0 || callAt < 0) throw new Error('three.js shadow shader changed');
  chunk.shadowmap_pars_fragment = pars.replace(PARS_ANCHOR, `${oneRead ? '#define SUN_SHADOW_ONE_READ\n' : ''}${SOFT_SHADOW}\n${PARS_ANCHOR}`);
  const PAIR = 'defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS == 2';
  chunk.lights_fragment_begin =
    `${lights.slice(0, from)}#if !( ${PAIR} && UNROLLED_LOOP_INDEX == 1 )\n${lights.slice(from, shadowAt)}` +
    `#if ${PAIR} && UNROLLED_LOOP_INDEX == 0
    if ( receiveShadow ) {
      float sunLit = sunShadowSoft( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, vDirectionalShadowCoord[ 0 ] );
      if ( sunLit > 0.0 ) sunLit *= sunShadowSoft( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowBias, vDirectionalShadowCoord[ 1 ] );
      directLight.color *= sunLit;
    }
    #elif defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )` +
    `${lights.slice(shadowAt + SHADOW_IF.length, callAt + DIRECT_CALL.length)}\n#endif${lights.slice(callAt + DIRECT_CALL.length)}`;
}

export interface SunShadowSizes {
  readonly still: number;
  readonly live: number;
}

export interface SunShadows {
  /** Direction towards the sun is taken from `position`; the still map covers the given box around the middle of the map. */
  setArena(position: THREE.Vector3, box: { left: number; right: number; top: number; bottom: number; far: number }, liveHalf: number): void;
  /** null: no shadows at all (nothing drawn, nothing read by the materials). */
  setSizes(sizes: SunShadowSizes | null): void;
  /** Call before the scene is drawn. `drawLive` false keeps the live map of the frame before. */
  update(scene: THREE.Scene, focus: THREE.Vector3 | undefined, drawLive: boolean): void;
  readonly sun: THREE.DirectionalLight;
}

const LIVE_DISTANCE = 45;

export function createSunShadows(scene: THREE.Scene, color: number, intensity: number): SunShadows {
  installSunShadowShader(getMemoryTier() !== 'full');
  const make = (c: number, i: number): THREE.DirectionalLight => {
    const l = new THREE.DirectionalLight(c, i);
    l.castShadow = true;
    l.shadow.autoUpdate = false;
    l.shadow.bias = -0.00025;
    // One read per pixel and the coarser maps of touch devices: sunlit slopes would shade themselves in stripes.
    l.shadow.normalBias = getMemoryTier() === 'full' ? 0.02 : 0.07;
    l.shadow.camera.near = 6;
    scene.add(l, l.target);
    return l;
  };
  const sun = make(color, intensity);
  const live = make(0x000000, 0);
  sun.shadow.camera.layers.set(STILL_LAYER);
  live.shadow.camera.far = LIVE_DISTANCE * 2;

  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const centre = new THREE.Vector3();
  let liveHalf = 20;
  let seen = -1;
  let stillDrawn = false;
  const still = new Set<THREE.Mesh>();
  /** Every scenery mesh that ever threw a shadow (its `castShadow` is off between two drawings). */
  const known = new WeakSet<THREE.Mesh>();

  /** Sorts the scenery that throws shadows out of the live map; afterwards only what moves still has `castShadow`. */
  const collect = (o: THREE.Object3D, isStill: boolean): void => {
    if (o.userData.liveShadow === true) return;
    const s = isStill || o.userData.stillShadow === true;
    const m = o as THREE.Mesh;
    if (s && m.isMesh && (m.castShadow || known.has(m))) {
      known.add(m);
      still.add(m);
      m.castShadow = false;
    }
    for (const c of o.children) collect(c, s);
  };

  const resize = (l: THREE.DirectionalLight, size: number): void => {
    if (l.shadow.mapSize.x === size) return;
    l.shadow.mapSize.set(size, size);
    l.shadow.map?.depthTexture?.dispose();
    l.shadow.map?.dispose();
    l.shadow.map = null;
    l.shadow.needsUpdate = true;
  };

  return {
    sun,
    setArena(position, box, half): void {
      sun.position.copy(position);
      Object.assign(sun.shadow.camera, box);
      sun.shadow.camera.updateProjectionMatrix();
      liveHalf = half;
      Object.assign(live.shadow.camera, { left: -half, right: half, top: half, bottom: -half });
      live.shadow.camera.updateProjectionMatrix();
      dir.copy(position).normalize();
      right.set(0, 1, 0).cross(dir).normalize();
      up.copy(dir).cross(right);
      seen = -1;
    },
    setSizes(sizes): void {
      sun.castShadow = live.castShadow = sizes !== null;
      if (!sizes) return;
      if (sun.shadow.mapSize.x !== sizes.still) seen = -1;
      resize(sun, sizes.still);
      resize(live, sizes.live);
    },
    update(root, focus, drawLive): void {
      if (!sun.castShadow) return;
      const refresh = seen !== refreshCount;
      if (refresh) {
        seen = refreshCount;
        still.clear();
        for (const c of root.children) collect(c, c.userData.stillShadow === true);
        for (const m of still) {
          m.castShadow = true;
          m.layers.enable(STILL_LAYER);
        }
        sun.shadow.needsUpdate = true;
      } else if (stillDrawn) {
        for (const m of still) m.castShadow = false;
      }
      stillDrawn = refresh;
      // The scenery is switched on in that one frame, so the live map waits for the next.
      if (refresh || !drawLive) return;
      // Moves in whole texels of the map: the edges of the shadows would crawl otherwise.
      const texel = (liveHalf * 2) / live.shadow.mapSize.x;
      const f = focus ?? centre.set(0, 0, 0);
      const r = Math.round(f.dot(right) / texel) * texel;
      const u = Math.round(f.dot(up) / texel) * texel;
      const d = f.dot(dir);
      live.target.position.set(0, 0, 0).addScaledVector(right, r).addScaledVector(up, u).addScaledVector(dir, d);
      live.position.copy(live.target.position).addScaledVector(dir, LIVE_DISTANCE);
      live.shadow.needsUpdate = true;
    },
  };
}
