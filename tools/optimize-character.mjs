import fs from 'node:fs';
import path from 'node:path';
import { Accessor, NodeIO } from '@gltf-transform/core';
import {
  EXTMeshoptCompression,
  EXTTextureWebP,
  KHRMeshQuantization,
} from '@gltf-transform/extensions';
import { prune, quantize, reorder, simplify, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

// Usage: node tools/optimize-character.mjs [input.glb] [output.glb]  (defaults: Thiet Thuong)
const INPUT_GLB = process.argv[2] || 'docs/concept/views/front_white.glb';
const OUTPUT_GLB = process.argv[3] || 'public/models/thiet-thuong.glb';
const TARGET_HEIGHT = 1.80;
const TARGET_TRIS = 53000;
const DIFFUSION_ROUNDS = 28;
const DIFFUSION_ALPHA = 0.5;

/**
 * Exact 33-bone skeleton specification matching `src/render/character/rig.ts` names & hierarchy.
 */
const BONE_ORDER = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'shoulder_L',
  'upperArm_L',
  'forearm_L',
  'hand_L',
  'shoulder_R',
  'upperArm_R',
  'forearm_R',
  'hand_R',
  'thigh_L',
  'shin_L',
  'foot_L',
  'thigh_R',
  'shin_R',
  'foot_R',
  'hair_ribbon_L_1',
  'hair_ribbon_L_2',
  'hair_ribbon_L_3',
  'hair_ribbon_R_1',
  'hair_ribbon_R_2',
  'hair_ribbon_R_3',
  'skirt_front',
  'skirt_back',
  'cape_1',
  'cape_2',
  'back_weapons',
  'weapon',
  'weapon_tassel_1',
  'weapon_tassel_2',
];

const BONE_INDEX = Object.fromEntries(BONE_ORDER.map((n, i) => [n, i]));

const BONE_PARENT = {
  hips: null,
  spine: 'hips',
  chest: 'spine',
  neck: 'chest',
  head: 'neck',
  shoulder_L: 'chest',
  upperArm_L: 'shoulder_L',
  forearm_L: 'upperArm_L',
  hand_L: 'forearm_L',
  shoulder_R: 'chest',
  upperArm_R: 'shoulder_R',
  forearm_R: 'upperArm_R',
  hand_R: 'forearm_R',
  thigh_L: 'hips',
  shin_L: 'thigh_L',
  foot_L: 'shin_L',
  thigh_R: 'hips',
  shin_R: 'thigh_R',
  foot_R: 'shin_R',
  hair_ribbon_L_1: 'head',
  hair_ribbon_L_2: 'hair_ribbon_L_1',
  hair_ribbon_L_3: 'hair_ribbon_L_2',
  hair_ribbon_R_1: 'head',
  hair_ribbon_R_2: 'hair_ribbon_R_1',
  hair_ribbon_R_3: 'hair_ribbon_R_2',
  skirt_front: 'hips',
  skirt_back: 'hips',
  cape_1: 'chest',
  cape_2: 'cape_1',
  back_weapons: 'chest',
  weapon: 'hand_R',
  weapon_tassel_1: 'weapon',
  weapon_tassel_2: 'weapon_tassel_1',
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Point-to-segment distance squared in 3D. */
function distSqPointToSegment(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq < 1e-10) {
    const dx = px - ax;
    const dy = py - ay;
    const dz = pz - az;
    return dx * dx + dy * dy + dz * dz;
  }
  const t = clamp(((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / lenSq, 0, 1);
  const qx = ax + abx * t;
  const qy = ay + aby * t;
  const qz = az + abz * t;
  const dx = px - qx;
  const dy = py - qy;
  const dz = pz - qz;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Normalizes mesh to exact 1.80m height, feet on y = 0, body centered at x = 0, z = 0, facing +Z.
 */
function normalizePositions(posArray) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < posArray.length; i += 3) {
    const y = posArray[i + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const rawHeight = maxY - minY;
  const scale = TARGET_HEIGHT / rawHeight;

  // Center X/Z using the symmetrical core body (feet-to-face torso core) so spin axis sits on (0, y, 0)
  let sumX = 0;
  let sumZ = 0;
  let cnt = 0;
  for (let i = 0; i < posArray.length; i += 3) {
    const yNorm = (posArray[i + 1] - minY) * scale;
    if (yNorm >= 0.04 && yNorm <= 1.52 && Math.abs(posArray[i] * scale) < 0.25) {
      sumX += posArray[i];
      sumZ += posArray[i + 2];
      cnt++;
    }
  }
  const cx = cnt > 0 ? sumX / cnt : 0;
  const cz = cnt > 0 ? sumZ / cnt : 0;

  for (let i = 0; i < posArray.length; i += 3) {
    posArray[i] = (posArray[i] - cx) * scale;
    posArray[i + 1] = (posArray[i + 1] - minY) * scale;
    posArray[i + 2] = (posArray[i + 2] - cz) * scale;
  }

  let outMinX = Infinity;
  let outMaxX = -Infinity;
  let outMinY = Infinity;
  let outMaxY = -Infinity;
  let outMinZ = Infinity;
  let outMaxZ = -Infinity;
  for (let i = 0; i < posArray.length; i += 3) {
    const x = posArray[i];
    const y = posArray[i + 1];
    const z = posArray[i + 2];
    if (x < outMinX) outMinX = x;
    if (x > outMaxX) outMaxX = x;
    if (y < outMinY) outMinY = y;
    if (y > outMaxY) outMaxY = y;
    if (z < outMinZ) outMinZ = z;
    if (z > outMaxZ) outMaxZ = z;
  }
  return {
    scale,
    bounds: {
      minX: outMinX,
      maxX: outMaxX,
      minY: outMinY,
      maxY: outMaxY,
      minZ: outMinZ,
      maxZ: outMaxZ,
    },
  };
}

/**
 * Builds welded spatial vertex graph so UV seam duplicates share identical topology & weights.
 */
function buildSpatialGraph(posArray, idxArray) {
  const vCount = posArray.length / 3;
  const posMap = new Map();
  const repOf = new Int32Array(vCount);
  const uPos = [];

  for (let i = 0; i < vCount; i++) {
    const x = posArray[i * 3];
    const y = posArray[i * 3 + 1];
    const z = posArray[i * 3 + 2];
    const key = `${Math.round(x * 2000)}_${Math.round(y * 2000)}_${Math.round(z * 2000)}`;
    let u = posMap.get(key);
    if (u === undefined) {
      u = uPos.length / 3;
      posMap.set(key, u);
      uPos.push(x, y, z);
    }
    repOf[i] = u;
  }

  const uCount = uPos.length / 3;
  const adjSets = Array.from({ length: uCount }, () => new Set());
  for (let t = 0; t < idxArray.length; t += 3) {
    const a = repOf[idxArray[t]];
    const b = repOf[idxArray[t + 1]];
    const c = repOf[idxArray[t + 2]];
    if (a !== b) {
      adjSets[a].add(b);
      adjSets[b].add(a);
    }
    if (b !== c) {
      adjSets[b].add(c);
      adjSets[c].add(b);
    }
    if (c !== a) {
      adjSets[c].add(a);
      adjSets[a].add(c);
    }
  }
  const adj = adjSets.map((s) => Int32Array.from(s));
  return { uCount, uPos: new Float32Array(uPos), repOf, adj };
}

/**
 * Finds connected components on the subgraph `{ u : uPos[u*3+1] < yCut }`.
 */
function findComponentsBelowY(graph, yCut) {
  const { uCount, uPos, adj } = graph;
  const vis = new Uint8Array(uCount);
  const comps = [];
  for (let i = 0; i < uCount; i++) {
    if (vis[i] || uPos[i * 3 + 1] >= yCut) continue;
    const nodes = [i];
    vis[i] = 1;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let head = 0; head < nodes.length; head++) {
      const u = nodes[head];
      const x = uPos[u * 3];
      const y = uPos[u * 3 + 1];
      const z = uPos[u * 3 + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      const nb = adj[u];
      for (let k = 0; k < nb.length; k++) {
        const v = nb[k];
        if (!vis[v] && uPos[v * 3 + 1] < yCut) {
          vis[v] = 1;
          nodes.push(v);
        }
      }
    }
    comps.push({ nodes, minX, maxX, minY, maxY, minZ, maxZ });
  }
  return comps;
}

/**
 * Measures X/Z center and width for a subset of spatial vertices inside a height slab.
 */
function measureSlab(uPos, indices, y0, y1, filter = null) {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let n = 0;
  for (let k = 0; k < indices.length; k++) {
    const u = indices[k];
    const x = uPos[u * 3];
    const y = uPos[u * 3 + 1];
    const z = uPos[u * 3 + 2];
    if (y >= y0 && y < y1 && (!filter || filter(x, y, z))) {
      sx += x;
      sy += y;
      sz += z;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      n++;
    }
  }
  return {
    n,
    cx: n > 0 ? sx / n : 0,
    cy: n > 0 ? sy / n : (y0 + y1) * 0.5,
    cz: n > 0 ? sz / n : 0,
    wx: n > 0 ? maxX - minX : Infinity,
    wz: n > 0 ? maxZ - minZ : Infinity,
    minX,
    maxX,
    minZ,
    maxZ,
  };
}

/**
 * Height-slicing joint detector: finds exact anatomical joint positions (ankles, knees, hips,
 * waist/spine, chest, neck, head, shoulders, armpit/upperArms, elbows, wrists, fists, ribbons).
 */
function detectSkeletonFromSlices(graph) {
  const { uCount, uPos } = graph;
  const allNodes = new Int32Array(uCount);
  for (let i = 0; i < uCount; i++) allNodes[i] = i;

  // 1. Find armpit cut height where left & right arms detach cleanly from torso (each arm < 30% of mesh)
  let yArmpit = 1.00;
  let armLNodes = [];
  let armRNodes = [];
  for (let yCut = 0.90; yCut <= 1.08; yCut += 0.01) {
    const comps = findComponentsBelowY(graph, yCut);
    const left = comps.find(
      (c) => c.nodes.length > 200 && c.nodes.length < uCount * 0.2 && c.minX > 0.15 && c.maxX > 0.28
    );
    const right = comps.find(
      (c) => c.nodes.length > 200 && c.nodes.length < uCount * 0.2 && c.maxX < -0.15 && c.minX < -0.28
    );
    if (left && right) {
      yArmpit = yCut;
      armLNodes = left.nodes;
      armRNodes = right.nodes;
    } else {
      break;
    }
  }

  // 2. Find detached ribbon islands below head/crown cut (y < 1.35)
  const ribbonComps = findComponentsBelowY(graph, 1.35);
  const ribbonLComp = ribbonComps.find(
    (c) => c.nodes.length >= 25 && c.nodes.length < 1000 && c.minX > 0.16 && c.maxZ < -0.05
  );
  const ribbonRComp = ribbonComps.find(
    (c) => c.nodes.length >= 25 && c.nodes.length < 1000 && c.maxX < -0.16 && c.maxZ < -0.05
  );

  const armSetL = new Set(armLNodes);
  const armSetR = new Set(armRNodes);
  const ribbonSetL = new Set(ribbonLComp ? ribbonLComp.nodes : []);
  const ribbonSetR = new Set(ribbonRComp ? ribbonRComp.nodes : []);

  const torsoNodes = [];
  for (let i = 0; i < uCount; i++) {
    if (!armSetL.has(i) && !armSetR.has(i) && !ribbonSetL.has(i) && !ribbonSetR.has(i)) {
      torsoNodes.push(i);
    }
  }

  // 3. Detect arm joints along each isolated arm component
  const detectArmJoints = (nodes, sideSign) => {
    let minY = Infinity;
    for (const u of nodes) {
      const y = uPos[u * 3 + 1];
      if (y < minY) minY = y;
    }
    // Wrist: minimum X-width above fist bulge
    let bestWrist = { wx: Infinity, cx: sideSign * 0.31, cy: minY + 0.11, cz: 0.03 };
    for (let y = minY + 0.06; y <= minY + 0.17; y += 0.01) {
      const s = measureSlab(
        uPos,
        nodes,
        y - 0.012,
        y + 0.012,
        (x) => sideSign * x > 0.22
      );
      if (s.n >= 10 && s.wx < bestWrist.wx) {
        bestWrist = s;
      }
    }
    // Upper arm shoulder joint: just above armpit cut using all vertices in upper arm cap band
    const upperBand = measureSlab(
      uPos,
      allNodes,
      yArmpit + 0.03,
      yArmpit + 0.08,
      (x, _y, z) => sideSign * x > 0.20 && sideSign * x < 0.34 && z > -0.08
    );
    const upperPos = [
      upperBand.n > 0 ? upperBand.cx : sideSign * 0.25,
      yArmpit + 0.06,
      upperBand.n > 0 ? upperBand.cz : 0.015,
    ];
    // Elbow: midway between upper arm and wrist inside arm core
    const elbowY = (upperPos[1] + bestWrist.cy) * 0.50;
    const elbowSlab = measureSlab(
      uPos,
      nodes,
      elbowY - 0.02,
      elbowY + 0.02,
      (x) => sideSign * x > 0.21
    );
    const elbowPos = [
      elbowSlab.n > 0 ? elbowSlab.cx : sideSign * 0.28,
      elbowY,
      elbowSlab.n > 0 ? elbowSlab.cz : 0.025,
    ];
    const wristPos = [bestWrist.cx, bestWrist.cy, bestWrist.cz];
    const fistSlab = measureSlab(uPos, nodes, minY + 0.01, bestWrist.cy - 0.015);
    const fistPos = [
      fistSlab.n > 0 ? fistSlab.cx : wristPos[0],
      fistSlab.n > 0 ? fistSlab.cy : minY + 0.05,
      fistSlab.n > 0 ? fistSlab.cz : wristPos[2] + 0.01,
    ];
    return { upperPos, elbowPos, wristPos, fistPos, armMinY: minY };
  };

  const armL = detectArmJoints(armLNodes, 1);
  const armR = detectArmJoints(armRNodes, -1);

  // Symmetrize arm Y/X slightly around body centerline while keeping exact mesh fit
  const upperY = (armL.upperPos[1] + armR.upperPos[1]) * 0.5;
  const elbowY = (armL.elbowPos[1] + armR.elbowPos[1]) * 0.5;
  const wristY = (armL.wristPos[1] + armR.wristPos[1]) * 0.5;

  // 4. Detect waist (spine), chest, neck, head from torso slices
  let waistSlab = { wx: Infinity, cy: 0.87, cz: 0.01 };
  for (let y = 0.80; y <= 0.96; y += 0.015) {
    const s = measureSlab(uPos, torsoNodes, y - 0.012, y + 0.012);
    if (s.n >= 30 && s.wx < waistSlab.wx) {
      waistSlab = s;
    }
  }
  const spineY = waistSlab.cy;
  const hipsY = spineY - 0.09; // pelvis hinge below belt/waist (~0.78m)

  // Throat notch: scan [1.18, 1.32] central core (|x| < 0.11) for minimum front-to-back depth
  let throatSlab = { wz: Infinity, cy: 1.28, cz: -0.01 };
  for (let y = 1.18; y <= 1.31; y += 0.015) {
    const s = measureSlab(
      uPos,
      torsoNodes,
      y - 0.01,
      y + 0.01,
      (x, _y, z) => Math.abs(x) < 0.11 && z > -0.14
    );
    if (s.n >= 20 && s.wz < throatSlab.wz) {
      throatSlab = s;
    }
  }
  const headY = throatSlab.cy; // jaw/skull pivot right at throat notch (~1.285m)
  const neckY = headY - 0.06;  // neck collar base (~1.225m)
  const chestY = (spineY + neckY) * 0.5;

  // Measure back armor surface Z at chest height so back_weapons sits flush without clipping
  const backChestSlab = measureSlab(
    uPos,
    torsoNodes,
    chestY - 0.04,
    chestY + 0.06,
    (x, _y, z) => Math.abs(x) < 0.09 && z < -0.04
  );
  const backArmorZ = backChestSlab.n > 0 ? backChestSlab.minZ : -0.14;

  // 5. Detect legs: ankles (minimum X-width in [0.09..0.20]), knees (pure leg axis near hem), hips sockets
  const detectLegJoints = (sideSign) => {
    let bestAnkle = { wx: Infinity, cx: sideSign * 0.185, cy: 0.145, cz: 0.01 };
    for (let y = 0.09; y <= 0.20; y += 0.01) {
      const s = measureSlab(
        uPos,
        torsoNodes,
        y - 0.012,
        y + 0.012,
        (x, _y, z) => sideSign * x > 0.06 && sideSign * x < 0.26 && Math.abs(z) < 0.12
      );
      if (s.n >= 15 && s.wx < bestAnkle.wx) {
        bestAnkle = s;
      }
    }
    // Find lowest height where skirt meets between legs (hem), knee sits right above/at hem
    let hemY = 0.34;
    for (let y = 0.24; y <= 0.44; y += 0.015) {
      const mid = measureSlab(
        uPos,
        torsoNodes,
        y - 0.01,
        y + 0.01,
        (x) => Math.abs(x) < 0.05
      );
      if (mid.n > 12) {
        hemY = y;
        break;
      }
    }
    const kneeY = clamp(hemY + 0.04, 0.36, 0.42);
    // Sample pure leg cylinder just below skirt hem so front/back skirt flaps don't bias knee Z
    const kneeSlab = measureSlab(
      uPos,
      torsoNodes,
      hemY - 0.05,
      hemY - 0.01,
      (x, _y, z) => sideSign * x > 0.07 && sideSign * x < 0.25 && Math.abs(z) < 0.08
    );
    const hipSocketX = sideSign * 0.125;
    const hipSocketY = hipsY - 0.025;
    return {
      hip: [hipSocketX, hipSocketY, 0.0],
      knee: [
        kneeSlab.n > 0 ? kneeSlab.cx : sideSign * 0.16,
        kneeY,
        kneeSlab.n > 0 ? kneeSlab.cz : 0.005,
      ],
      ankle: [bestAnkle.cx, bestAnkle.cy, bestAnkle.cz],
      hemY,
    };
  };

  const legL = detectLegJoints(1);
  const legR = detectLegJoints(-1);

  // 6. Ribbon bone chain anchors
  const buildRibbonAnchors = (comp, sideSign) => {
    if (!comp || comp.nodes.length === 0) {
      return [
        [sideSign * 0.14, headY + 0.12, -0.13],
        [sideSign * 0.24, headY + 0.04, -0.16],
        [sideSign * 0.32, headY - 0.08, -0.19],
      ];
    }
    const s1 = measureSlab(uPos, comp.nodes, 1.33, 1.38);
    const s2 = measureSlab(
      uPos,
      comp.nodes,
      (comp.minY + 1.38) * 0.5 - 0.03,
      (comp.minY + 1.38) * 0.5 + 0.03
    );
    const s3 = measureSlab(uPos, comp.nodes, comp.minY, comp.minY + 0.05);
    return [
      s1.n > 0 ? [s1.cx, s1.cy, s1.cz] : [sideSign * 0.18, 1.35, -0.12],
      s2.n > 0 ? [s2.cx, s2.cy, s2.cz] : [sideSign * 0.28, (comp.minY + 1.35) * 0.5, -0.15],
      s3.n > 0 ? [s3.cx, s3.cy, s3.cz] : [sideSign * 0.36, comp.minY + 0.03, -0.17],
    ];
  };

  const ribAnchorsL = buildRibbonAnchors(ribbonLComp, 1);
  const ribAnchorsR = buildRibbonAnchors(ribbonRComp, -1);

  const worldPos = {
    hips: [0, hipsY, 0.005],
    spine: [0, spineY, 0.008],
    chest: [0, chestY, 0.005],
    neck: [0, neckY, -0.005],
    head: [0, headY, 0.002],

    shoulder_L: [0.12, upperY + 0.02, 0.005],
    upperArm_L: [armL.upperPos[0], upperY, armL.upperPos[2]],
    forearm_L: [armL.elbowPos[0], elbowY, armL.elbowPos[2]],
    hand_L: [armL.wristPos[0], wristY, armL.wristPos[2]],

    shoulder_R: [-0.12, upperY + 0.02, 0.005],
    upperArm_R: [armR.upperPos[0], upperY, armR.upperPos[2]],
    forearm_R: [armR.elbowPos[0], elbowY, armR.elbowPos[2]],
    hand_R: [armR.wristPos[0], wristY, armR.wristPos[2]],

    thigh_L: legL.hip,
    shin_L: legL.knee,
    foot_L: legL.ankle,

    thigh_R: legR.hip,
    shin_R: legR.knee,
    foot_R: legR.ankle,

    hair_ribbon_L_1: ribAnchorsL[0],
    hair_ribbon_L_2: ribAnchorsL[1],
    hair_ribbon_L_3: ribAnchorsL[2],

    hair_ribbon_R_1: ribAnchorsR[0],
    hair_ribbon_R_2: ribAnchorsR[1],
    hair_ribbon_R_3: ribAnchorsR[2],

    skirt_front: [0, hipsY - 0.02, 0.11],
    skirt_back: [0, hipsY - 0.02, -0.11],

    cape_1: [0, chestY + 0.02, backArmorZ],
    cape_2: [0, chestY - 0.20, backArmorZ - 0.02],

    back_weapons: [0, chestY + 0.02, backArmorZ - 0.01],

    weapon: [armR.fistPos[0], armR.fistPos[1], armR.fistPos[2]],
    weapon_tassel_1: [armR.fistPos[0] - 0.045, armR.fistPos[1] + 1.17, armR.fistPos[2]],
    weapon_tassel_2: [armR.fistPos[0] - 0.045, armR.fistPos[1] + 1.02, armR.fistPos[2]],
  };

  return {
    worldPos,
    landmarks: {
      yArmpit,
      hemY: (legL.hemY + legR.hemY) * 0.5,
      backArmorZ,
      armSetL,
      armSetR,
      ribbonSetL,
      ribbonSetR,
    },
  };
}

/**
 * Computes initial bone weights per spatial vertex from bone-segment distances (respecting
 * topological arm/ribbon isolation and front/back skirt + thigh blending), then diffuses across
 * the mesh edge graph for `DIFFUSION_ROUNDS` iterations, keeps top-4 bones, and normalizes.
 */
function computeSkinWeights(graph, detection) {
  const { uCount, uPos, repOf, adj } = graph;
  const { worldPos, landmarks } = detection;
  const { yArmpit, hemY, armSetL, armSetR, ribbonSetL, ribbonSetR } = landmarks;
  const numBones = BONE_ORDER.length;

  // Dense weight matrix [uCount * numBones] (33 * ~50k floats = ~6.5MB RAM)
  let cur = new Float32Array(uCount * numBones);
  let nxt = new Float32Array(uCount * numBones);

  const addW = (u, boneName, w) => {
    cur[u * numBones + BONE_INDEX[boneName]] += w;
  };

  const p = (name) => worldPos[name];

  const assignClosestSegment = (u, x, y, z, segments) => {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let s = 0; s < segments.length; s++) {
      const [bName, ax, ay, az, bx, by, bz] = segments[s];
      const d2 = distSqPointToSegment(x, y, z, ax, ay, az, bx, by, bz);
      if (d2 < bestDist) {
        bestDist = d2;
        bestIdx = BONE_INDEX[bName];
      }
    }
    cur[u * numBones + bestIdx] = 1.0;
  };

  // Precompute segment lists
  const armSegs = (side) => {
    const s = side > 0 ? '_L' : '_R';
    const ua = p(`upperArm${s}`);
    const fa = p(`forearm${s}`);
    const ha = p(`hand${s}`);
    const fist = side < 0 ? p('weapon') : [ha[0], ha[1] - 0.08, ha[2] + 0.01];
    return [
      [`upperArm${s}`, ua[0], ua[1], ua[2], fa[0], fa[1], fa[2]],
      [`forearm${s}`, fa[0], fa[1], fa[2], ha[0], ha[1], ha[2]],
      [`hand${s}`, ha[0], ha[1], ha[2], fist[0], fist[1], fist[2]],
    ];
  };
  const armSegsL = armSegs(1);
  const armSegsR = armSegs(-1);

  const legSegs = (side) => {
    const s = side > 0 ? '_L' : '_R';
    const th = p(`thigh${s}`);
    const sh = p(`shin${s}`);
    const ft = p(`foot${s}`);
    return [
      [`thigh${s}`, th[0], th[1], th[2], sh[0], sh[1], sh[2]],
      [`shin${s}`, sh[0], sh[1], sh[2], ft[0], ft[1], ft[2]],
      [`foot${s}`, ft[0], ft[1], ft[2], ft[0], 0.0, ft[2] + 0.11],
    ];
  };
  const legSegsL = legSegs(1);
  const legSegsR = legSegs(-1);

  const torsoSegs = () => {
    const hi = p('hips');
    const sp = p('spine');
    const ch = p('chest');
    const nk = p('neck');
    const hd = p('head');
    return [
      ['hips', hi[0], hi[1] - 0.04, hi[2], sp[0], sp[1], sp[2]],
      ['spine', sp[0], sp[1], sp[2], ch[0], ch[1], ch[2]],
      ['chest', ch[0], ch[1], ch[2], nk[0], nk[1], nk[2]],
      ['neck', nk[0], nk[1], nk[2], hd[0], hd[1], hd[2]],
      ['head', hd[0], hd[1], hd[2], hd[0], 1.80, hd[2]],
    ];
  };
  const tSegs = torsoSegs();

  const hipsY = p('hips')[1];
  const spineY = p('spine')[1];
  const neckY = p('neck')[1];
  const headY = p('head')[1];

  const ribSegs = (side) => {
    const s = side > 0 ? '_L' : '_R';
    const r1 = p(`hair_ribbon${s}_1`);
    const r2 = p(`hair_ribbon${s}_2`);
    const r3 = p(`hair_ribbon${s}_3`);
    return [
      [`hair_ribbon${s}_1`, r1[0], r1[1] + 0.04, r1[2], r1[0], r1[1], r1[2]],
      [`hair_ribbon${s}_2`, r1[0], r1[1], r1[2], r2[0], r2[1], r2[2]],
      [`hair_ribbon${s}_3`, r2[0], r2[1], r2[2], r3[0], r3[1], r3[2]],
    ];
  };
  const ribSegsL = ribSegs(1);
  const ribSegsR = ribSegs(-1);

  // Pin mask: keep strict isolation on face/head crown and isolated ribbons if desired
  const locked = new Uint8Array(uCount);

  for (let u = 0; u < uCount; u++) {
    const x = uPos[u * 3];
    const y = uPos[u * 3 + 1];
    const z = uPos[u * 3 + 2];

    // 1. Isolated arms below armpit: NEVER mix with torso/skirt
    if (armSetL.has(u)) {
      assignClosestSegment(u, x, y, z, armSegsL);
      continue;
    }
    if (armSetR.has(u)) {
      assignClosestSegment(u, x, y, z, armSegsR);
      continue;
    }

    // 2. Isolated hair ribbons below head attach: attach to ribbon bones (blended at top to head)
    if (ribbonSetL.has(u)) {
      if (y > 1.34) {
        const w = smoothstep(1.38, 1.33, y);
        addW(u, 'head', 1 - w);
        addW(u, 'hair_ribbon_L_1', w);
      } else {
        assignClosestSegment(u, x, y, z, ribSegsL);
      }
      continue;
    }
    if (ribbonSetR.has(u)) {
      if (y > 1.34) {
        const w = smoothstep(1.38, 1.33, y);
        addW(u, 'head', 1 - w);
        addW(u, 'hair_ribbon_R_1', w);
      } else {
        assignClosestSegment(u, x, y, z, ribSegsR);
      }
      continue;
    }

    // 3. Head & Hair above jaw/crown: rigid head bone
    if (y >= headY + 0.02) {
      addW(u, 'head', 1.0);
      if (y >= headY + 0.07) locked[u] = 1;
      continue;
    }

    // 4. Lower body below hips (legs & skirts)
    if (y < hipsY) {
      // Below skirt hem: cleanly separated left & right legs
      if (y <= hemY - 0.02) {
        assignClosestSegment(u, x, y, z, x >= 0 ? legSegsL : legSegsR);
        continue;
      }

      // Skirt + Thigh region [hemY - 0.02 .. hipsY]:
      // Front/back center stays unified on skirt_front / skirt_back so skirt NEVER tears,
      // while outer lateral sides & inner leg recesses blend smoothly with thigh_L/R!
      const side = x >= 0 ? 1 : -1;
      const thighBone = side > 0 ? 'thigh_L' : 'thigh_R';
      const shinBone = side > 0 ? 'shin_L' : 'shin_R';
      const absX = Math.abs(x);

      // Hip attachment blend near waist/belt
      const hipW = smoothstep(hipsY - 0.08, hipsY, y);
      const skirtFollow = 1 - hipW;

      // Knee transition for lower lateral vertices peeking out near hem
      const kneeW = y < hemY + 0.05 ? smoothstep(hemY + 0.05, hemY - 0.02, y) : 0;

      // Lateral thigh influence increases away from center tabard (|x| = 0.07 .. 0.19)
      const latThigh = smoothstep(0.065, 0.185, absX);

      if (z >= 0.035) {
        // Front skirt + outer front flaps
        const thighFrac = latThigh * 0.48 * skirtFollow;
        const skirtFrac = Math.max(0, skirtFollow - thighFrac);
        addW(u, 'hips', hipW);
        addW(u, 'skirt_front', skirtFrac);
        addW(u, thighBone, thighFrac * (1 - kneeW));
        addW(u, shinBone, thighFrac * kneeW);
      } else if (z <= -0.035) {
        // Back skirt + outer back flaps
        const thighFrac = latThigh * 0.45 * skirtFollow;
        const skirtFrac = Math.max(0, skirtFollow - thighFrac);
        addW(u, 'hips', hipW);
        addW(u, 'skirt_back', skirtFrac);
        addW(u, thighBone, thighFrac * (1 - kneeW));
        addW(u, shinBone, thighFrac * kneeW);
      } else {
        // Inner recess between legs: follows thigh_L/R for |x|>0.03, hips near center
        const innerLegW = smoothstep(0.02, 0.075, absX) * (1 - hipW * 0.7);
        addW(u, 'hips', 1 - innerLegW);
        addW(u, thighBone, innerLegW * (1 - kneeW));
        addW(u, shinBone, innerLegW * kneeW);
      }
      continue;
    }

    // 5. Upper torso + shoulder pauldrons [hipsY .. headY + 0.02]
    const shL = p('shoulder_L');
    const uaL = p('upperArm_L');
    const shR = p('shoulder_R');
    const uaR = p('upperArm_R');
    const ch = p('chest');
    if (y >= spineY + 0.05 && Math.abs(x) > 0.13) {
      const side = x >= 0 ? 1 : -1;
      const sh = side > 0 ? shL : shR;
      const ua = side > 0 ? uaL : uaR;
      const sName = side > 0 ? '_L' : '_R';
      assignClosestSegment(u, x, y, z, [
        ['chest', ch[0], ch[1], ch[2], sh[0], sh[1], sh[2]],
        [`shoulder${sName}`, sh[0], sh[1], sh[2], ua[0], ua[1], ua[2]],
        [`upperArm${sName}`, ua[0], ua[1], ua[2], ua[0] + side * 0.12, ua[1] - 0.14, ua[2]],
      ]);
    } else {
      assignClosestSegment(u, x, y, z, tSegs);
    }
  }

  // Topology-aware edge-graph diffusion smoothing (>= 20 rounds)
  // Barrier: never diffuse arm weights across yArmpit into chest/torso or vice-versa below yArmpit (already disconnected!),
  // and gently smooth across all connected edges in the graph.
  for (let round = 0; round < DIFFUSION_ROUNDS; round++) {
    for (let u = 0; u < uCount; u++) {
      const baseU = u * numBones;
      const nb = adj[u];
      if (locked[u] || nb.length === 0) {
        for (let b = 0; b < numBones; b++) nxt[baseU + b] = cur[baseU + b];
        continue;
      }
      const invN = 1 / nb.length;
      for (let b = 0; b < numBones; b++) {
        let sum = 0;
        for (let k = 0; k < nb.length; k++) {
          sum += cur[nb[k] * numBones + b];
        }
        nxt[baseU + b] = cur[baseU + b] * (1 - DIFFUSION_ALPHA) + sum * invN * DIFFUSION_ALPHA;
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
  }

  // Keep top-4 weights per spatial vertex, drop tiny weights, normalize to 1.0, and map to primitive vertices
  const vCount = repOf.length;
  const jointsOut = new Uint16Array(vCount * 4);
  const weightsOut = new Float32Array(vCount * 4);

  const uJoints = new Uint16Array(uCount * 4);
  const uWeights = new Float32Array(uCount * 4);

  for (let u = 0; u < uCount; u++) {
    const base = u * numBones;
    // Track top-4 bones via insertion
    let i0 = 0, i1 = 0, i2 = 0, i3 = 0;
    let w0 = 0, w1 = 0, w2 = 0, w3 = 0;
    for (let b = 0; b < numBones; b++) {
      const w = cur[base + b];
      if (w <= 1e-4) continue;
      if (w > w0) {
        w3 = w2; i3 = i2;
        w2 = w1; i2 = i1;
        w1 = w0; i1 = i0;
        w0 = w; i0 = b;
      } else if (w > w1) {
        w3 = w2; i3 = i2;
        w2 = w1; i2 = i1;
        w1 = w; i1 = b;
      } else if (w > w2) {
        w3 = w2; i3 = i2;
        w2 = w; i2 = b;
      } else if (w > w3) {
        w3 = w; i3 = b;
      }
    }
    const sum = w0 + w1 + w2 + w3;
    const outBase = u * 4;
    if (sum <= 1e-6) {
      uJoints[outBase] = BONE_INDEX.hips;
      uWeights[outBase] = 1;
    } else {
      const inv = 1 / sum;
      uJoints[outBase] = i0; uWeights[outBase] = w0 * inv;
      uJoints[outBase + 1] = w1 > 0 ? i1 : 0; uWeights[outBase + 1] = w1 * inv;
      uJoints[outBase + 2] = w2 > 0 ? i2 : 0; uWeights[outBase + 2] = w2 * inv;
      uJoints[outBase + 3] = w3 > 0 ? i3 : 0; uWeights[outBase + 3] = w3 * inv;
    }
  }

  for (let v = 0; v < vCount; v++) {
    const uBase = repOf[v] * 4;
    const vBase = v * 4;
    jointsOut[vBase] = uJoints[uBase];
    jointsOut[vBase + 1] = uJoints[uBase + 1];
    jointsOut[vBase + 2] = uJoints[uBase + 2];
    jointsOut[vBase + 3] = uJoints[uBase + 3];
    weightsOut[vBase] = uWeights[uBase];
    weightsOut[vBase + 1] = uWeights[uBase + 1];
    weightsOut[vBase + 2] = uWeights[uBase + 2];
    weightsOut[vBase + 3] = uWeights[uBase + 3];
  }

  return { jointsOut, weightsOut };
}

/**
 * Creates glTF Node skeleton + Skin with inverseBindMatrices matching `rig.ts` names & hierarchy.
 */
function attachSkeletonToDocument(doc, meshNode, prim, worldPos, skinData) {
  const buf = doc.getRoot().listBuffers()[0];
  const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];

  const jointNodes = {};
  for (const name of BONE_ORDER) {
    const node = doc.createNode(name);
    const parentName = BONE_PARENT[name];
    const wp = worldPos[name];
    if (parentName) {
      const pp = worldPos[parentName];
      node.setTranslation([wp[0] - pp[0], wp[1] - pp[1], wp[2] - pp[2]]);
      jointNodes[parentName].addChild(node);
    } else {
      node.setTranslation([wp[0], wp[1], wp[2]]);
    }
    jointNodes[name] = node;
  }

  // Inverse bind matrices (column-major 4x4 translation -worldPos)
  const ibmArray = new Float32Array(BONE_ORDER.length * 16);
  for (let i = 0; i < BONE_ORDER.length; i++) {
    const wp = worldPos[BONE_ORDER[i]];
    const o = i * 16;
    ibmArray[o + 0] = 1;
    ibmArray[o + 5] = 1;
    ibmArray[o + 10] = 1;
    ibmArray[o + 15] = 1;
    ibmArray[o + 12] = -wp[0];
    ibmArray[o + 13] = -wp[1];
    ibmArray[o + 14] = -wp[2];
  }

  const ibmAccessor = doc
    .createAccessor('inverseBindMatrices')
    .setType(Accessor.Type.MAT4)
    .setArray(ibmArray)
    .setBuffer(buf);

  const skin = doc.createSkin(path.basename(OUTPUT_GLB, '.glb') + '_skin');
  skin.setSkeleton(jointNodes.hips);
  for (const name of BONE_ORDER) {
    skin.addJoint(jointNodes[name]);
  }
  skin.setInverseBindMatrices(ibmAccessor);

  const jointsAcc = doc
    .createAccessor('JOINTS_0')
    .setType(Accessor.Type.VEC4)
    .setArray(new Uint8Array(skinData.jointsOut))
    .setBuffer(buf);
  const weightsAcc = doc
    .createAccessor('WEIGHTS_0')
    .setType(Accessor.Type.VEC4)
    .setArray(skinData.weightsOut)
    .setBuffer(buf);

  prim.setAttribute('JOINTS_0', jointsAcc);
  prim.setAttribute('WEIGHTS_0', weightsAcc);

  meshNode.setSkin(skin);
  meshNode.setName('thiet-thuong-body');
  scene.addChild(jointNodes.hips);
}

async function optimizeCharacter() {
  const tStart = performance.now();
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;

  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

  const doc = await io.read(INPUT_GLB);
  const root = doc.getRoot();
  const mesh = root.listMeshes()[0];
  const prim = mesh.listPrimitives()[0];
  const meshNode = root.listNodes().find((n) => n.getMesh() === mesh);

  const srcTris = prim.getIndices().getCount() / 3;
  const srcVerts = prim.getAttribute('POSITION').getCount();

  // 1. Normalize raw geometry to 1.80m, centered x/z = 0, feet y = 0, face +Z
  const rawPos = prim.getAttribute('POSITION').getArray();
  const normStats = normalizePositions(rawPos);
  prim.getAttribute('POSITION').setArray(rawPos);

  // 2. Weld & simplify to ~50-60k tris preserving UV seams
  await doc.transform(
    weld(),
    simplify({
      simplifier: MeshoptSimplifier,
      ratio: TARGET_TRIS / srcTris,
      error: 0.015,
      lockBorder: true,
    })
  );

  const simpPos = prim.getAttribute('POSITION').getArray();
  const simpIdx = prim.getIndices().getArray();
  const dstTris = simpIdx.length / 3;
  const dstVerts = simpPos.length / 3;

  // 3. Height-slice joint detection & graph-diffusion skinning
  const graph = buildSpatialGraph(simpPos, simpIdx);
  const detection = detectSkeletonFromSlices(graph);
  const skinData = computeSkinWeights(graph, detection);
  attachSkeletonToDocument(doc, meshNode, prim, detection.worldPos, skinData);

  // 4. Resize & encode PBR textures to WebP (2048 baseColor, 1024 normal & metallic-roughness)
  const mat = root.listMaterials()[0];
  const texSpecs = [
    ['baseColor', mat.getBaseColorTexture(), 2048, 88],
    ['metallicRoughness', mat.getMetallicRoughnessTexture(), 1024, 90],
    ['normal', mat.getNormalTexture(), 1024, 90],
  ];
  const texReport = {};
  for (const [label, tex, size, quality] of texSpecs) {
    if (!tex) continue;
    const rawBuf = Buffer.from(tex.getImage());
    const webpBuf = await sharp(rawBuf)
      .resize(size, size, { kernel: 'lanczos3' })
      .webp({ quality })
      .toBuffer();
    tex.setImage(new Uint8Array(webpBuf));
    tex.setMimeType('image/webp');
    tex.setName(label);
    texReport[label] = { size, kb: Number((webpBuf.length / 1024).toFixed(1)) };
  }
  doc.createExtension(EXTTextureWebP).setRequired(true);

  // 5. Prune unused accessors & apply EXT_meshopt_compression (quantize normals/UVs/weights, keep POSITION 1:1 meters so IBM stays unscaled!)
  await doc.transform(
    prune(),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(NORMAL|TEXCOORD|JOINTS|WEIGHTS)(_\d+)?$/ })
  );
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });

  fs.mkdirSync(path.dirname(OUTPUT_GLB), { recursive: true });
  const outBinary = await io.writeBinary(doc);
  fs.writeFileSync(OUTPUT_GLB, outBinary);

  const outMB = outBinary.byteLength / (1024 * 1024);
  const elapsedMs = Math.round(performance.now() - tStart);

  console.log('=== Character Optimization Report ===');
  console.log(`Source: ${srcVerts} verts, ${srcTris} tris`);
  console.log(`Output: ${dstVerts} verts (${graph.uCount} spatial), ${dstTris} tris`);
  console.log('Normalized bounds (m):', {
    x: [normStats.bounds.minX.toFixed(3), normStats.bounds.maxX.toFixed(3)],
    y: [normStats.bounds.minY.toFixed(3), normStats.bounds.maxY.toFixed(3)],
    z: [normStats.bounds.minZ.toFixed(3), normStats.bounds.maxZ.toFixed(3)],
  });
  console.log('Detected joints (world m):', {
    hips: detection.worldPos.hips.map((v) => Number(v.toFixed(3))),
    spine: detection.worldPos.spine.map((v) => Number(v.toFixed(3))),
    chest: detection.worldPos.chest.map((v) => Number(v.toFixed(3))),
    neck: detection.worldPos.neck.map((v) => Number(v.toFixed(3))),
    head: detection.worldPos.head.map((v) => Number(v.toFixed(3))),
    upperArm_L: detection.worldPos.upperArm_L.map((v) => Number(v.toFixed(3))),
    forearm_L: detection.worldPos.forearm_L.map((v) => Number(v.toFixed(3))),
    hand_L: detection.worldPos.hand_L.map((v) => Number(v.toFixed(3))),
    thigh_L: detection.worldPos.thigh_L.map((v) => Number(v.toFixed(3))),
    shin_L: detection.worldPos.shin_L.map((v) => Number(v.toFixed(3))),
    foot_L: detection.worldPos.foot_L.map((v) => Number(v.toFixed(3))),
    backArmorZ: Number(detection.landmarks.backArmorZ.toFixed(3)),
    yArmpit: Number(detection.landmarks.yArmpit.toFixed(3)),
    hemY: Number(detection.landmarks.hemY.toFixed(3)),
  });
  console.log('Textures WebP:', texReport);
  console.log(`GLB size: ${outMB.toFixed(2)} MB (${outBinary.byteLength} bytes) in ${elapsedMs}ms`);

  if (outMB > 6.0) {
    throw new Error(`Output GLB exceeds 6MB limit: ${outMB.toFixed(2)} MB`);
  }
}

optimizeCharacter().catch((err) => {
  console.error(err);
  process.exit(1);
});
