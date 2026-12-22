import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadGlb } from '../deviceTier';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assetUrl } from '../../assetUrl';
import { TAM_LO_BRUTE_SCALE } from '../../sim/tamLo/mapConfig';
import type { JungleMonsterKind, TamLoStructureTier, TeamId } from '../../sim/types';
import { createCharacterAnimController } from '../character/anims';
import { createCharacterModel } from '../character/model';
import { renderObjectPortrait } from '../character/portrait';
import { getCharacterEnvMap } from '../character/textures';
import {
  MONSTER_PORTRAIT_PATHS,
  minionPortraitKey,
  monsterPortraitKey,
  monsterPortraitUrl,
  structurePortraitKey,
  STRUCTURE_PORTRAIT_TIERS,
  type ObjectPortraitMap,
} from './objectPortraitKeys';

/** Same backdrop palette as the hero face portraits (azure / crimson). */
const TEAM_BG: Readonly<Record<TeamId, number>> = { 0: 0x22324d, 1: 0x451c1d };
const TEAM_CRYSTAL: Readonly<Record<TeamId, number>> = { 0: 0x60a5fa, 1: 0xf87171 };

type StaticKey = 'tower' | 'nexus' | 'siege';
const STATIC_URLS: Readonly<Record<StaticKey, string>> = {
  tower: assetUrl('/models/tl-thap.glb'),
  nexus: assetUrl('/models/tl-tong-dan.glb'),
  siege: assetUrl('/models/tl-xe-cong-thanh.glb'),
};

interface StaticAsset {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
}

async function loadStatic(key: StaticKey): Promise<StaticAsset | null> {
  try {
    await MeshoptDecoder.ready;
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loadGlb(loader, STATIC_URLS[key]);
    let found: THREE.Mesh | null = null;
    gltf.scene.traverse((o) => {
      if (o instanceof THREE.Mesh && !found) found = o;
    });
    if (!found) return null;
    const mesh = found as THREE.Mesh;
    const src = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const mat = src instanceof THREE.MeshStandardMaterial ? src.clone() : new THREE.MeshStandardMaterial({ color: 0xd1d5db });
    if (mat instanceof THREE.MeshStandardMaterial) {
      mat.envMap = getCharacterEnvMap();
      mat.envMapIntensity = 0.85;
    }
    return { geometry: mesh.geometry, material: mat };
  } catch {
    return null;
  }
}

export interface ObjectPortraitTiming {
  readonly key: string;
  readonly ms: number;
}

export interface ObjectPortraitResult {
  readonly portraits: ObjectPortraitMap;
  readonly timings: readonly ObjectPortraitTiming[];
  readonly totalMs: number;
}

/**
 * 18c: renders one portrait per minion kind / structure tier per team from the SAME models the arena draws
 * (`minionMelee` / `minionRanged` character models with the team variant, `tl-thap` / `tl-tong-dan` / `tl-xe-cong-thanh` GLBs).
 * Asset loading is async (no frame cost); each render is a single small offscreen draw. Failed kinds are simply absent.
 */
export async function generateTamLoObjectPortraits(renderer: THREE.WebGLRenderer): Promise<ObjectPortraitResult> {
  const out = new Map<string, string>();
  // Task 33a: register all pre-rendered static WebP jungle monster portraits immediately.
  for (const kind of Object.keys(MONSTER_PORTRAIT_PATHS) as JungleMonsterKind[]) {
    out.set(monsterPortraitKey(kind), monsterPortraitUrl(kind));
  }
  const timings: ObjectPortraitTiming[] = [];
  const record = (key: string, t0: number): void => {
    const ms = performance.now() - t0;
    timings.push({ key, ms });
    if (typeof console !== 'undefined') console.debug(`[portrait] ${key} ${ms.toFixed(1)}ms`);
  };

  const [tower, nexus, siege] = await Promise.all([loadStatic('tower'), loadStatic('nexus'), loadStatic('siege')]);
  const teams: readonly TeamId[] = [0, 1];

  // Minions: skinned character models in the team variant.
  for (const team of teams) {
    const variant = team === 0 ? 'azure' : 'crimson';
    for (const [charId, kinds] of [
      ['minionMelee', ['melee', 'brute'] as const],
      ['minionRanged', ['ranged'] as const],
    ] as const) {
      let model: Awaited<ReturnType<typeof createCharacterModel>> | null = null;
      try {
        model = await createCharacterModel({ characterId: charId, variant });
        const ctrl = createCharacterAnimController(model);
        const refHeight = new THREE.Box3().setFromObject(model.group).getSize(new THREE.Vector3()).y;
        for (const kind of kinds) {
          const t0 = performance.now();
          const scale = kind === 'brute' ? TAM_LO_BRUTE_SCALE : 1;
          model.group.scale.setScalar(scale);
          const url = renderObjectPortrait(renderer, model.group, {
            bgColor: TEAM_BG[team],
            frame: 'face',
            refHeight,
            ctrl,
          });
          model.group.scale.setScalar(1);
          if (url) out.set(minionPortraitKey(kind, team), url);
          record(minionPortraitKey(kind, team), t0);
        }
        ctrl.dispose();
      } catch {
        /* this minion kind just has no portrait */
      } finally {
        model?.dispose();
      }
    }

    if (siege) {
      const t0 = performance.now();
      const mesh = new THREE.Mesh(siege.geometry, siege.material);
      const url = renderObjectPortrait(renderer, mesh, { bgColor: TEAM_BG[team], frame: 'fit' });
      if (url) out.set(minionPortraitKey('siege', team), url);
      record(minionPortraitKey('siege', team), t0);
    }

    // Structures: one render per distinct model, shared by the tiers that use it (outer/inner towers are the same model).
    const byModel = new Map<string, string | null>();
    for (const tier of STRUCTURE_PORTRAIT_TIERS) {
      const modelKey: StaticKey = tier === 'outer' || tier === 'inner' ? 'tower' : 'nexus';
      const asset = modelKey === 'tower' ? tower : nexus;
      if (!asset) continue;
      const cacheKey = `${modelKey}:${tier === 'barracks' ? 'half' : 'full'}`;
      let url = byModel.get(cacheKey);
      const key = structurePortraitKey(tier as TamLoStructureTier, team);
      if (url === undefined) {
        const t0 = performance.now();
        url = renderStructure(renderer, asset, team, tier === 'barracks');
        byModel.set(cacheKey, url);
        record(key, t0);
      }
      if (url) out.set(key, url);
    }
  }

  const totalMs = timings.reduce((a, t) => a + t.ms, 0);
  if (typeof console !== 'undefined') console.debug(`[portrait] objects total ${totalMs.toFixed(1)}ms (${out.size} images)`);
  return { portraits: out, timings, totalMs };
}

/** Structure model + the small team crystal the arena floats above it (that is how the game shows the owner). */
function renderStructure(
  renderer: THREE.WebGLRenderer,
  asset: StaticAsset,
  team: TeamId,
  barracks: boolean
): string | null {
  const root = new THREE.Group();
  const mesh = new THREE.Mesh(asset.geometry, asset.material);
  mesh.scale.setScalar(barracks ? 0.5 : 1);
  root.add(mesh);
  const box = new THREE.Box3().setFromObject(root);
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.42 * (barracks ? 1.4 : 1), 0),
    new THREE.MeshBasicMaterial({ color: TEAM_CRYSTAL[team] })
  );
  crystal.position.set(0, box.max.y + 0.7, 0);
  root.add(crystal);
  const url = renderObjectPortrait(renderer, root, { bgColor: TEAM_BG[team], frame: 'fit' });
  crystal.geometry.dispose();
  (crystal.material as THREE.Material).dispose();
  return url;
}
