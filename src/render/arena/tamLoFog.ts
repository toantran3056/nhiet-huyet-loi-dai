import * as THREE from 'three';
import {
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_BUSHES,
  TAM_LO_FOUNTAIN_VISION_RADIUS,
  TAM_LO_FOUNTAINS,
  TAM_LO_HERO_VISION_RADIUS,
  TAM_LO_MINION_VISION_RADIUS,
  TAM_LO_NEXUS_VISION_RADIUS,
  TAM_LO_TOWER_VISION_RADIUS,
  TAM_LO_VISION_INTERVAL_TICKS,
} from '../../sim/tamLo/mapConfig';
import { getTamLoBushIndex, isFullSightView } from '../../sim/tamLo/vision';
import { TAM_LO_WARD_VISION_RADIUS } from '../../sim/tamLo/items';
import { BUFF_EYE_RADIUS, JUNGLE_CAMP_I1, JUNGLE_CAMP_I2, TAM_LO_JUNGLE_CAMPS } from '../../sim/tamLo/jungle';
import type { TeamId, World } from '../../sim/types';

export const TAM_LO_FOG_GRID_SIZE = 128;
const FOG_FADE_SOFT_BAND_M = 1.25;
const FOG_INTERP_SEC = 0.22;

export interface TamLoFogUniforms {
  readonly uTamLoFogTex: { value: THREE.DataTexture };
  readonly uTamLoFogMix: { value: number };
  readonly uTamLoFogEnabled: { value: number };
}

export interface TamLoFogController {
  readonly uniforms: TamLoFogUniforms;
  update(world: World, viewerTeam: TeamId, deltaSeconds: number): void;
  getCurrentMask(): Uint8Array;
  dispose(): void;
}

function isFighterAliveForVision(f: World['fighters'][number]): boolean {
  return f.hp > 0 && f.state !== 'dead' && f.state !== 'respawnHidden';
}

function stampCircleMask(
  outBytes: Uint8Array,
  size: number,
  halfSize: number,
  cx: number,
  cz: number,
  radius: number,
): void {
  const span = halfSize * 2;
  const cellsPerMeter = size / span;
  const minGx = Math.max(0, Math.floor(((cx - radius + halfSize) / span) * size));
  const maxGx = Math.min(size - 1, Math.ceil(((cx + radius + halfSize) / span) * size));
  const minGz = Math.max(0, Math.floor(((cz - radius + halfSize) / span) * size));
  const maxGz = Math.min(size - 1, Math.ceil(((cz + radius + halfSize) / span) * size));
  const rSq = radius * radius;
  const innerR = Math.max(0, radius - FOG_FADE_SOFT_BAND_M);
  const innerSq = innerR * innerR;
  const stepM = span / size;
  void cellsPerMeter;

  for (let gz = minGz; gz <= maxGz; gz += 1) {
    const wz = -halfSize + (gz + 0.5) * stepM;
    const dz = wz - cz;
    const dzSq = dz * dz;
    const rowOff = gz * size;
    for (let gx = minGx; gx <= maxGx; gx += 1) {
      const wx = -halfSize + (gx + 0.5) * stepM;
      const dx = wx - cx;
      const dSq = dx * dx + dzSq;
      if (dSq > rSq) continue;
      let val = 255;
      if (dSq > innerSq) {
        const d = Math.sqrt(dSq);
        const t = Math.max(0, Math.min(1, (radius - d) / FOG_FADE_SOFT_BAND_M));
        val = Math.round(t * t * (3 - 2 * t) * 255);
      }
      const idx = rowOff + gx;
      if (val > outBytes[idx]!) {
        outBytes[idx] = val;
      }
    }
  }
}

/**
 * Compute deterministic 2D team vision coverage field (0..255 per texel) across `[-halfSize, +halfSize]^2`.
 * - Open terrain gets lit by fountain (20m), nexus (20m), towers (14m), active heroes (16m), and minions (10m).
 * - Unoccupied stealth bushes remain darkened inside (0), while bushes occupied by an active ally hero/minion light up (255).
 */
export function fillTamLoFogField(
  world: Pick<World, 'fighters' | 'minions' | 'structures' | 'config'> & {
    readonly tamLo?: World['tamLo'];
    readonly phase?: World['phase'];
    readonly bigArrows?: World['bigArrows'];
  },
  viewerTeam: TeamId,
  outBytes: Uint8Array,
  size: number = TAM_LO_FOG_GRID_SIZE,
  outerBytes?: Uint8Array,
): void {
  // 81: Lift all fog across the entire Tam Lộ map on matchEnd so the free camera can view everything.
  if (world.phase === 'matchEnd' || isFullSightView(world)) {
    outBytes.fill(255);
    if (outerBytes) outerBytes.fill(255);
    return;
  }
  outBytes.fill(0);
  const halfSize = world.config.arenaHalfSize || TAM_LO_ARENA_HALF_SIZE;
  const span = halfSize * 2;
  const stepM = span / size;

  const fnt = TAM_LO_FOUNTAINS[viewerTeam];
  stampCircleMask(outBytes, size, halfSize, fnt.x, fnt.z, TAM_LO_FOUNTAIN_VISION_RADIUS);

  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId !== viewerTeam || s.hp <= 0) continue;
    const r = s.structureKind === 'nexus' ? TAM_LO_NEXUS_VISION_RADIUS : TAM_LO_TOWER_VISION_RADIUS;
    stampCircleMask(outBytes, size, halfSize, s.x, s.z, r);
  }

  const teamInBush = new Uint8Array(TAM_LO_BUSHES.length);
  // 93a: flying giant arrows grant hero vision radius and bush sight like a hero.
  const arrows = world.bigArrows;
  if (arrows) {
    for (let i = 0; i < arrows.length; i += 1) {
      const a = arrows[i]!;
      if (a.teamId !== viewerTeam) continue;
      stampCircleMask(outBytes, size, halfSize, a.x, a.z, TAM_LO_HERO_VISION_RADIUS);
      const bi = getTamLoBushIndex(a.x, a.z);
      if (bi >= 0) teamInBush[bi] = 1;
    }
  }
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== viewerTeam || !isFighterAliveForVision(f)) continue;
    stampCircleMask(outBytes, size, halfSize, f.x, f.z, TAM_LO_HERO_VISION_RADIUS);
    const bi = getTamLoBushIndex(f.x, f.z);
    if (bi >= 0) teamInBush[bi] = 1;
  }

  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.teamId !== viewerTeam || m.hp <= 0) continue;
    stampCircleMask(outBytes, size, halfSize, m.x, m.z, TAM_LO_MINION_VISION_RADIUS);
    const bi = getTamLoBushIndex(m.x, m.z);
    if (bi >= 0) teamInBush[bi] = 1;
  }

  // 24a Mắt canh: 8m of vision per ward of the team; a ward inside a bush lights that bush like a unit standing there.
  for (const w of world.tamLo?.wards ?? []) {
    if (w.teamId !== viewerTeam) continue;
    stampCircleMask(outBytes, size, halfSize, w.x, w.z, TAM_LO_WARD_VISION_RADIUS);
    const bi = getTamLoBushIndex(w.x, w.z);
    if (bi >= 0) teamInBush[bi] = 1;
  }

  // 28 Mắt soi sáng (Dã miêu buff): the lit river circle is seen like open ground (the sim's isPointInTeamOpenVision),
  // so it must not render dark. Bushes inside it stay dark unless occupied (same as the sim).
  let eye1 = false;
  let eye2 = false;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== viewerTeam || !f.inv) continue;
    if (f.inv.eye1 > 0) eye1 = true;
    if (f.inv.eye2 > 0) eye2 = true;
  }
  if (eye1) stampCircleMask(outBytes, size, halfSize, TAM_LO_JUNGLE_CAMPS[JUNGLE_CAMP_I1]!.x, TAM_LO_JUNGLE_CAMPS[JUNGLE_CAMP_I1]!.z, BUFF_EYE_RADIUS);
  if (eye2) stampCircleMask(outBytes, size, halfSize, TAM_LO_JUNGLE_CAMPS[JUNGLE_CAMP_I2]!.x, TAM_LO_JUNGLE_CAMPS[JUNGLE_CAMP_I2]!.z, BUFF_EYE_RADIUS);

  // 18a: "outer" vision = open-terrain coverage before bush interiors are blacked out. Bush foliage (seen from outside)
  // samples this so reeds/bamboo are as bright as trees whenever the bush is inside our sight radius.
  if (outerBytes) outerBytes.set(outBytes);

  // Enforce bush sight boundaries: dark inside unoccupied bushes, crisp inside occupied bushes.
  for (let bi = 0; bi < TAM_LO_BUSHES.length; bi += 1) {
    const occupied = teamInBush[bi] === 1;
    const circles = TAM_LO_BUSHES[bi]!.circles;
    for (let ci = 0; ci < circles.length; ci += 1) {
      const c = circles[ci]!;
      const minGx = Math.max(0, Math.floor(((c.x - c.r + halfSize) / span) * size));
      const maxGx = Math.min(size - 1, Math.ceil(((c.x + c.r + halfSize) / span) * size));
      const minGz = Math.max(0, Math.floor(((c.z - c.r + halfSize) / span) * size));
      const maxGz = Math.min(size - 1, Math.ceil(((c.z + c.r + halfSize) / span) * size));
      const rSq = c.r * c.r;
      for (let gz = minGz; gz <= maxGz; gz += 1) {
        const wz = -halfSize + (gz + 0.5) * stepM;
        const dz = wz - c.z;
        const dzSq = dz * dz;
        const rowOff = gz * size;
        for (let gx = minGx; gx <= maxGx; gx += 1) {
          const wx = -halfSize + (gx + 0.5) * stepM;
          const dx = wx - c.x;
          if (dx * dx + dzSq <= rSq) {
            outBytes[rowOff + gx] = occupied ? 255 : 0;
          }
        }
      }
    }
  }
}

/**
 * Build a packed RGBA `128x128` DataTexture (`R = prev`, `G = curr`) with bilinear smoothing
 * updated at every 15-tick (0.25s) sim vision interval and blended smoothly per frame.
 */
export function createTamLoFogController(size: number = TAM_LO_FOG_GRID_SIZE): TamLoFogController {
  const texData = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i += 1) {
    texData[i * 4] = 255;
    texData[i * 4 + 1] = 255;
    texData[i * 4 + 2] = 255;
    texData[i * 4 + 3] = 255;
  }
  const prevMask = new Uint8Array(size * size);
  const currMask = new Uint8Array(size * size);
  const prevOuter = new Uint8Array(size * size);
  const currOuter = new Uint8Array(size * size);
  prevMask.fill(255);
  currMask.fill(255);
  prevOuter.fill(255);
  currOuter.fill(255);

  const tex = new THREE.DataTexture(texData, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;

  const uniforms: TamLoFogUniforms = {
    uTamLoFogTex: { value: tex },
    uTamLoFogMix: { value: 1 },
    uTamLoFogEnabled: { value: 0 },
  };

  let lastBucket = -1;
  let lastTeam: TeamId | -1 = -1;
  let lastFighterCount = -1;
  let lastArrowCount = 0;
  let lastPhase: World['phase'] | '' = '';
  let mixProgress = 1;

  return {
    uniforms,
    update(world: World, viewerTeam: TeamId, deltaSeconds: number): void {
      if (world.config.mode !== 'tamLo') {
        uniforms.uTamLoFogEnabled.value = 0;
        return;
      }
      uniforms.uTamLoFogEnabled.value = 1;

      const bucket = Math.floor(world.tick / TAM_LO_VISION_INTERVAL_TICKS);
      const arrowCount = world.bigArrows.length;
      const firstInit = lastTeam === -1;
      const enteredMatchEnd = world.phase === 'matchEnd' && lastPhase !== 'matchEnd';
      const arrowsChanged = arrowCount > 0 || lastArrowCount > 0;
      const needsRefresh =
        firstInit ||
        enteredMatchEnd ||
        arrowsChanged ||
        bucket !== lastBucket ||
        viewerTeam !== lastTeam ||
        world.fighters.length !== lastFighterCount ||
        world.phase !== lastPhase;

      if (needsRefresh) {
        if (firstInit || enteredMatchEnd) {
          fillTamLoFogField(world, viewerTeam, currMask, size, currOuter);
          prevMask.set(currMask);
          prevOuter.set(currOuter);
          mixProgress = 1;
        } else if (arrowsChanged) {
          fillTamLoFogField(world, viewerTeam, currMask, size, currOuter);
          prevMask.set(currMask);
          prevOuter.set(currOuter);
          mixProgress = 1;
        } else {
          // Freeze current visual blend into `prevMask` so rapid snapshots stay pop-free.
          const k = mixProgress;
          for (let i = 0; i < prevMask.length; i += 1) {
            prevMask[i] = Math.round(prevMask[i]! + (currMask[i]! - prevMask[i]!) * k);
            prevOuter[i] = Math.round(prevOuter[i]! + (currOuter[i]! - prevOuter[i]!) * k);
          }
          fillTamLoFogField(world, viewerTeam, currMask, size, currOuter);
          mixProgress = 0;
        }
        for (let i = 0; i < prevMask.length; i += 1) {
          texData[i * 4] = prevMask[i]!;
          texData[i * 4 + 1] = currMask[i]!;
          texData[i * 4 + 2] = prevOuter[i]!;
          texData[i * 4 + 3] = currOuter[i]!;
        }
        tex.needsUpdate = true;
        lastBucket = bucket;
        lastTeam = viewerTeam;
        lastFighterCount = world.fighters.length;
        lastArrowCount = arrowCount;
        lastPhase = world.phase;
      }

      if (mixProgress < 1) {
        mixProgress = Math.min(1, mixProgress + Math.max(0, deltaSeconds) / FOG_INTERP_SEC);
      }
      uniforms.uTamLoFogMix.value = mixProgress;
    },
    getCurrentMask(): Uint8Array {
      return currMask;
    },
    dispose(): void {
      tex.dispose();
    },
  };
}

/**
 * Inject GPU world-XZ fog-of-war darkening & desaturation into any Three.js material shader
 * (supports standard meshes, nested rotated groups, and InstancedMeshes).
 */
export function patchTamLoFogShader(
  shader: { vertexShader: string; fragmentShader: string; uniforms: Record<string, THREE.IUniform> },
  fogUniforms: TamLoFogUniforms,
  foliage = false,
): void {
  shader.uniforms.uTamLoFogTex = fogUniforms.uTamLoFogTex;
  shader.uniforms.uTamLoFogMix = fogUniforms.uTamLoFogMix;
  shader.uniforms.uTamLoFogEnabled = fogUniforms.uTamLoFogEnabled;

  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      '#include <common>\nvarying vec2 vTamLoWorldXZ;',
    )
    .replace(
      '#include <project_vertex>',
      /* glsl */ `
#include <project_vertex>
{
  vec4 tamLoWPos = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    tamLoWPos = instanceMatrix * tamLoWPos;
  #endif
  tamLoWPos = modelMatrix * tamLoWPos;
  vTamLoWorldXZ = tamLoWPos.xz;
}
`,
    );

  const tamLoFogChan = foliage ? 'ba' : 'rg';
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      /* glsl */ `
#include <common>
uniform sampler2D uTamLoFogTex;
uniform float uTamLoFogMix;
uniform float uTamLoFogEnabled;
varying vec2 vTamLoWorldXZ;
`,
    )
    .replace(
      '#include <tonemapping_fragment>',
      /* glsl */ `
if (uTamLoFogEnabled > 0.5) {
  vec2 tamLoFogUv = clamp((vTamLoWorldXZ + 80.0) / 160.0, vec2(0.002), vec2(0.998));
  vec4 tamLoFogTexel = texture2D(uTamLoFogTex, tamLoFogUv);
  vec2 tamLoFogSample = tamLoFogTexel.${tamLoFogChan};
  float tamLoVis = smoothstep(0.0, 1.0, mix(tamLoFogSample.r, tamLoFogSample.g, uTamLoFogMix));
  float tamLoOuterVis = smoothstep(0.0, 1.0, mix(tamLoFogTexel.b, tamLoFogTexel.a, uTamLoFogMix));
  float tamLoLuma = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
  vec3 tamLoFogCol = mix(gl_FragColor.rgb, vec3(tamLoLuma) * vec3(0.76, 0.84, 1.04), 0.72) * 0.34;
  vec3 tamLoLitCol = gl_FragColor.rgb;
  gl_FragColor.rgb = mix(tamLoFogCol, tamLoLitCol, tamLoVis);
  // 18a: bush interior inside our open sight radius gets only a mild natural shade (x0.80), not fog.
  float tamLoInterior = ${foliage ? '0.0' : 'clamp(tamLoOuterVis - tamLoVis, 0.0, 1.0)'};
  gl_FragColor.rgb = mix(gl_FragColor.rgb, tamLoLitCol * 0.80, tamLoInterior);
}
#include <tonemapping_fragment>
`,
    );
}

/**
 * Safely compose Tam Lộ fog-of-war shader injection onto any Three.js Material
 * without clobbering existing `onBeforeCompile` callbacks (e.g. toon/ground shaders).
 */
export function attachTamLoFogToMaterial(
  mat: THREE.Material,
  fogUniforms: TamLoFogUniforms,
  cacheTag: string,
  foliage = false,
): void {
  if ((mat.userData as { _tamLoFogAttached?: boolean })._tamLoFogAttached) return;
  (mat.userData as { _tamLoFogAttached?: boolean })._tamLoFogAttached = true;
  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = () => `${prevKey ? prevKey.call(mat) : 'base'}+tlfog:${cacheTag}`;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) {
      prevCompile.call(mat, shader, renderer);
    }
    patchTamLoFogShader(shader, fogUniforms, foliage);
  };
  mat.needsUpdate = true;
}
