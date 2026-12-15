import fs from 'node:fs';
import path from 'node:path';
import { Accessor, NodeIO } from '@gltf-transform/core';
import {
  EXTMeshoptCompression,
  EXTTextureWebP,
  KHRMeshQuantization,
} from '@gltf-transform/extensions';
import { prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { bakeBaseColor } from './tamlo-bake.mjs';

/**
 * Pipeline tối ưu 5 mô hình Tam Lộ Tranh Hùng từ `docs/models-src/lol/*` sang `public/models/tl-*.glb`.
 * KHÔNG chạm tới nhân vật cũ (`optimize-character.mjs` và các file nhân vật cũ giữ nguyên byte-for-byte).
 * Usage: node tools/optimize-tamlo.mjs
 */

const SPECS = [
  {
    src: 'docs/models-src/lol/tl-thap.glb',
    dst: 'public/models/tl-thap.glb',
    targetHeight: 7.0,
    maxTris: 15000,
    targetTris: 14700,
    texSize: 1024,
    skinned: false,
  },
  {
    src: 'docs/models-src/lol/tl-tong-dan.glb',
    dst: 'public/models/tl-tong-dan.glb',
    targetHeight: 10.0,
    maxTris: 25000,
    targetTris: 24500,
    texSize: 1024,
    skinned: false,
  },
  {
    src: 'docs/models-src/lol/tl-xe-cong-thanh.glb',
    dst: 'public/models/tl-xe-cong-thanh.glb',
    targetHeight: 1.8,
    maxTris: 8000,
    targetTris: 7700,
    texSize: 1024,
    skinned: false,
  },
  {
    src: 'docs/models-src/lol/tl-linh-can.glb',
    dst: 'public/models/tl-linh-can.glb',
    targetHeight: 1.5,
    maxTris: 5000,
    targetTris: 4800,
    texSize: 1024,
    skinned: true,
    armCutMaxY: 1.09,
  },
  {
    src: 'docs/models-src/lol/tl-linh-xa-1cung.glb',
    dst: 'public/models/tl-linh-xa.glb',
    targetHeight: 1.5,
    maxTris: 5000,
    targetTris: 4800,
    texSize: 1024,
    skinned: true,
    armCutMaxY: 1.09,
  },
];

const RIG_CALIBRATION_HEIGHT = 1.8;
const UV_WEIGHT = Number(process.env.TAMLO_UV_WEIGHT ?? 8);
const DIFFUSION_ROUNDS = 28;
const DIFFUSION_ALPHA = 0.5;
const POSITION_MANTISSA_BITS = 14;
const TEXTURE_QUALITY = {
  baseColor: 72,
  metallicRoughness: 60,
  normal: 75,
  emissive: 78,
};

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

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function truncMantissa(v, bits) {
  f32[0] = v;
  const drop = 23 - bits;
  u32[0] = ((u32[0] + (1 << (drop - 1))) >>> drop) << drop;
  return f32[0];
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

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
  const dx = px - (ax + abx * t);
  const dy = py - (ay + aby * t);
  const dz = pz - (az + abz * t);
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Chuẩn hoá chiều cao về `targetHeight`, đáy chạm y = 0, tâm X/Z ở (0, 0).
 * Nhân vật humanoid dùng tâm thân đối xứng (y 0.04..1.52) để tránh lệch tay/vũ khí.
 */
function normalizePositions(posArray, targetHeight, humanoid) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < posArray.length; i += 3) {
    const x = posArray[i];
    const y = posArray[i + 1];
    const z = posArray[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const scale = targetHeight / Math.max(1e-6, maxY - minY);
  let cx = (minX + maxX) * 0.5;
  let cz = (minZ + maxZ) * 0.5;
  if (humanoid) {
    let sx = 0;
    let sz = 0;
    let cnt = 0;
    for (let i = 0; i < posArray.length; i += 3) {
      const yn = (posArray[i + 1] - minY) * scale;
      if (yn >= 0.04 && yn <= targetHeight * 0.84 && Math.abs(posArray[i] * scale) < 0.25) {
        sx += posArray[i];
        sz += posArray[i + 2];
        cnt++;
      }
    }
    if (cnt > 0) {
      cx = sx / cnt;
      cz = sz / cnt;
    }
  }
  for (let i = 0; i < posArray.length; i += 3) {
    posArray[i] = (posArray[i] - cx) * scale;
    posArray[i + 1] = (posArray[i + 1] - minY) * scale;
    posArray[i + 2] = (posArray[i + 2] - cz) * scale;
  }
  return measureBounds(posArray);
}

function measureBounds(posArray) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < posArray.length; i += 3) {
    const x = posArray[i];
    const y = posArray[i + 1];
    const z = posArray[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

/**
 * Loại bỏ các đỉnh không còn được tham chiếu sau `MeshoptSimplifier.simplify`.
 */
function compactPrimitive(prim) {
  const idx = prim.getIndices().getArray();
  const posAttr = prim.getAttribute('POSITION');
  const vCount = posAttr.getCount();
  const used = new Int32Array(vCount).fill(-1);
  let next = 0;
  for (let i = 0; i < idx.length; i++) {
    const vi = idx[i];
    if (used[vi] < 0) used[vi] = next++;
  }
  const newIdx = next <= 65535 ? new Uint16Array(idx.length) : new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) {
    newIdx[i] = used[idx[i]];
  }
  for (const semantic of prim.listSemantics()) {
    const attr = prim.getAttribute(semantic);
    const k = attr.getElementSize();
    const src = attr.getArray();
    const Ctor = src.constructor;
    const dst = new Ctor(next * k);
    for (let i = 0; i < vCount; i++) {
      const dstIdx = used[i];
      if (dstIdx < 0) continue;
      const o = dstIdx * k;
      const s = i * k;
      for (let j = 0; j < k; j++) dst[o + j] = src[s + j];
    }
    attr.setArray(dst);
  }
  prim.getIndices().setArray(newIdx);
}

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
  return { uCount, uPos: new Float32Array(uPos), repOf, adj: adjSets.map((s) => Int32Array.from(s)) };
}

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
 * Tự động phát hiện 33 khớp chuẩn `rig.ts` trên mô hình đã chuẩn hoá 1.80m.
 * Hỗ trợ fallback hình học nếu một tay chạm áo choàng/vũ khí (vd lính xa cầm cung).
 */
function detectSkeletonFromSlices(graph, armCutMaxY = 1.09) {
  const { uCount, uPos } = graph;
  const allNodes = new Int32Array(uCount);
  for (let i = 0; i < uCount; i++) allNodes[i] = i;

  const minArmNodes = Math.max(25, Math.floor(uCount * 0.015));
  let yArmpit = 1.04;
  let armLNodes = [];
  let armRNodes = [];
  for (let yCut = 0.92; yCut <= armCutMaxY; yCut += 0.02) {
    const comps = findComponentsBelowY(graph, yCut);
    const left = comps.find(
      (c) => c.nodes.length >= minArmNodes && c.nodes.length < uCount * 0.25 && c.minX > 0.14 && c.maxX > 0.28
    );
    const right = comps.find(
      (c) => c.nodes.length >= minArmNodes && c.nodes.length < uCount * 0.25 && c.maxX < -0.14 && c.minX < -0.28
    );
    if (left || right) {
      yArmpit = yCut;
      if (left) armLNodes = left.nodes;
      if (right) armRNodes = right.nodes;
    }
  }

  // Fallback hình học cho cánh tay dính áo choàng/thân ở yArmpit (vd lính xa cung bên +X).
  const collectSpatialArmFallback = (sideSign, maxY) => {
    const out = [];
    for (let i = 0; i < uCount; i++) {
      const x = uPos[i * 3];
      const y = uPos[i * 3 + 1];
      const z = uPos[i * 3 + 2];
      if (y < maxY && y >= 0.32 && sideSign * x > 0.22 && z > -0.12) {
        out.push(i);
      } else if (y < maxY && y >= 0.20 && sideSign * x > 0.25) {
        out.push(i);
      }
    }
    return out;
  };
  if (armLNodes.length === 0) armLNodes = collectSpatialArmFallback(1, yArmpit);
  if (armRNodes.length === 0) armRNodes = collectSpatialArmFallback(-1, yArmpit);

  const armSetL = new Set(armLNodes);
  const armSetR = new Set(armRNodes);

  const torsoNodes = [];
  for (let i = 0; i < uCount; i++) {
    if (!armSetL.has(i) && !armSetR.has(i)) torsoNodes.push(i);
  }

  const detectArmJoints = (nodes, sideSign) => {
    let minY = Infinity;
    for (const u of nodes) {
      const y = uPos[u * 3 + 1];
      if (y < minY) minY = y;
    }
    if (!Number.isFinite(minY)) minY = 0.7;
    const upperBand = measureSlab(
      uPos,
      allNodes,
      yArmpit + 0.02,
      yArmpit + 0.09,
      (x, _y, z) => sideSign * x > 0.19 && sideSign * x < 0.34 && z > -0.09
    );
    const upperPos = [
      upperBand.n > 0 ? upperBand.cx : sideSign * 0.24,
      yArmpit + 0.05,
      upperBand.n > 0 ? upperBand.cz : 0.01,
    ];
    let bestWrist = { wx: Infinity, cx: sideSign * 0.31, cy: clamp(minY + 0.14, 0.72, 0.92), cz: 0.04 };
    for (let y = Math.max(0.68, minY + 0.04); y <= Math.min(0.96, upperPos[1] - 0.16); y += 0.015) {
      const s = measureSlab(uPos, nodes, y - 0.015, y + 0.015, (x) => sideSign * x > 0.22 && sideSign * x < 0.42);
      if (s.n >= 5 && s.wx < bestWrist.wx) bestWrist = s;
    }
    const elbowY = (upperPos[1] + bestWrist.cy) * 0.5;
    const elbowSlab = measureSlab(uPos, nodes, elbowY - 0.025, elbowY + 0.025, (x) => sideSign * x > 0.20);
    const elbowPos = [
      elbowSlab.n > 0 ? elbowSlab.cx : sideSign * 0.28,
      elbowY,
      elbowSlab.n > 0 ? elbowSlab.cz : 0.02,
    ];
    const wristPos = [bestWrist.cx, bestWrist.cy, bestWrist.cz];
    const fistSlab = measureSlab(uPos, nodes, minY, bestWrist.cy - 0.01);
    const fistPos = [
      fistSlab.n > 0 ? fistSlab.cx : wristPos[0],
      fistSlab.n > 0 ? fistSlab.cy : Math.max(0.68, bestWrist.cy - 0.05),
      fistSlab.n > 0 ? fistSlab.cz : wristPos[2] + 0.02,
    ];
    return { upperPos, elbowPos, wristPos, fistPos };
  };

  const armL = detectArmJoints(armLNodes, 1);
  const armR = detectArmJoints(armRNodes, -1);
  const upperY = (armL.upperPos[1] + armR.upperPos[1]) * 0.5;
  const elbowY = (armL.elbowPos[1] + armR.elbowPos[1]) * 0.5;
  const wristY = (armL.wristPos[1] + armR.wristPos[1]) * 0.5;

  let waistSlab = { wx: Infinity, cy: 0.87, cz: 0.01 };
  for (let y = 0.80; y <= 0.96; y += 0.015) {
    const s = measureSlab(uPos, torsoNodes, y - 0.015, y + 0.015, (x, _y, z) => Math.abs(x) < 0.25 && z > -0.14);
    if (s.n >= 12 && s.wx < waistSlab.wx) waistSlab = s;
  }
  const spineY = waistSlab.cy;
  const hipsY = spineY - 0.09;

  let throatSlab = { wz: Infinity, cy: 1.28, cz: 0.0 };
  for (let y = 1.18; y <= 1.32; y += 0.015) {
    const s = measureSlab(uPos, torsoNodes, y - 0.015, y + 0.015, (x, _y, z) => Math.abs(x) < 0.12 && z > -0.14);
    if (s.n >= 8 && s.wz < throatSlab.wz) throatSlab = s;
  }
  const headY = throatSlab.cy;
  const neckY = headY - 0.06;
  const chestY = (spineY + neckY) * 0.5;

  const backChestSlab = measureSlab(
    uPos,
    torsoNodes,
    chestY - 0.04,
    chestY + 0.06,
    (x, _y, z) => Math.abs(x) < 0.1 && z < -0.04
  );
  const backArmorZ = backChestSlab.n > 0 ? backChestSlab.minZ : -0.14;

  const detectLegJoints = (sideSign) => {
    let bestAnkle = { wx: Infinity, cx: sideSign * 0.16, cy: 0.14, cz: 0.01 };
    for (let y = 0.08; y <= 0.22; y += 0.015) {
      const s = measureSlab(
        uPos,
        torsoNodes,
        y - 0.015,
        y + 0.015,
        (x, _y, z) => sideSign * x > 0.05 && sideSign * x < 0.26 && z > -0.08 && z < 0.16
      );
      if (s.n >= 6 && s.wx < bestAnkle.wx) bestAnkle = s;
    }
    let hemY = 0.36;
    for (let y = 0.24; y <= 0.46; y += 0.015) {
      const mid = measureSlab(uPos, torsoNodes, y - 0.015, y + 0.015, (x, _y, z) => Math.abs(x) < 0.05 && z > -0.08);
      if (mid.n >= 5) {
        hemY = y;
        break;
      }
    }
    const kneeY = clamp(hemY + 0.04, 0.36, 0.43);
    const kneeSlab = measureSlab(
      uPos,
      torsoNodes,
      hemY - 0.05,
      hemY,
      (x, _y, z) => sideSign * x > 0.06 && sideSign * x < 0.25 && z > -0.08 && z < 0.12
    );
    return {
      hip: [sideSign * 0.12, hipsY - 0.025, 0.0],
      knee: [kneeSlab.n > 0 ? kneeSlab.cx : sideSign * 0.15, kneeY, kneeSlab.n > 0 ? kneeSlab.cz : 0.01],
      ankle: [bestAnkle.cx, bestAnkle.cy, bestAnkle.cz],
      hemY,
    };
  };

  const legL = detectLegJoints(1);
  const legR = detectLegJoints(-1);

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
    hair_ribbon_L_1: [0.14, headY + 0.12, -0.13],
    hair_ribbon_L_2: [0.24, headY + 0.04, -0.16],
    hair_ribbon_L_3: [0.32, headY - 0.08, -0.19],
    hair_ribbon_R_1: [-0.14, headY + 0.12, -0.13],
    hair_ribbon_R_2: [-0.24, headY + 0.04, -0.16],
    hair_ribbon_R_3: [-0.32, headY - 0.08, -0.19],
    skirt_front: [0, hipsY - 0.02, 0.11],
    skirt_back: [0, hipsY - 0.02, -0.11],
    cape_1: [0, chestY + 0.02, backArmorZ],
    cape_2: [0, chestY - 0.2, backArmorZ - 0.02],
    back_weapons: [0, chestY + 0.02, backArmorZ - 0.01],
    weapon: [armR.fistPos[0], armR.fistPos[1], armR.fistPos[2]],
    weapon_tassel_1: [armR.fistPos[0] - 0.045, armR.fistPos[1] + 0.12, armR.fistPos[2]],
    weapon_tassel_2: [armR.fistPos[0] - 0.045, armR.fistPos[1] + 0.04, armR.fistPos[2]],
  };

  return {
    worldPos,
    landmarks: {
      yArmpit,
      hemY: (legL.hemY + legR.hemY) * 0.5,
      armSetL,
      armSetR,
    },
  };
}

function computeSkinWeights(graph, detection) {
  const { uCount, uPos, repOf, adj } = graph;
  const { worldPos, landmarks } = detection;
  const { hemY, armSetL, armSetR } = landmarks;
  const numBones = BONE_ORDER.length;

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

  const armSegs = (side) => {
    const s = side > 0 ? '_L' : '_R';
    const ua = p(`upperArm${s}`);
    const fa = p(`forearm${s}`);
    const ha = p(`hand${s}`);
    const fist = side < 0 ? p('weapon') : [ha[0], ha[1] - 0.08, ha[2] + 0.02];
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

  const hi = p('hips');
  const sp = p('spine');
  const ch = p('chest');
  const nk = p('neck');
  const hd = p('head');
  const tSegs = [
    ['hips', hi[0], hi[1] - 0.04, hi[2], sp[0], sp[1], sp[2]],
    ['spine', sp[0], sp[1], sp[2], ch[0], ch[1], ch[2]],
    ['chest', ch[0], ch[1], ch[2], nk[0], nk[1], nk[2]],
    ['neck', nk[0], nk[1], nk[2], hd[0], hd[1], hd[2]],
    ['head', hd[0], hd[1], hd[2], hd[0], RIG_CALIBRATION_HEIGHT, hd[2]],
  ];

  const hipsY = hi[1];
  const spineY = sp[1];
  const headY = hd[1];
  const locked = new Uint8Array(uCount);

  for (let u = 0; u < uCount; u++) {
    const x = uPos[u * 3];
    const y = uPos[u * 3 + 1];
    const z = uPos[u * 3 + 2];

    if (armSetL.has(u)) {
      assignClosestSegment(u, x, y, z, armSegsL);
      continue;
    }
    if (armSetR.has(u)) {
      assignClosestSegment(u, x, y, z, armSegsR);
      continue;
    }
    if (y >= headY + 0.02) {
      addW(u, 'head', 1.0);
      if (y >= headY + 0.07) locked[u] = 1;
      continue;
    }
    if (y < hipsY) {
      if (y <= hemY - 0.02 && z > -0.09) {
        assignClosestSegment(u, x, y, z, x >= 0 ? legSegsL : legSegsR);
        continue;
      }
      const side = x >= 0 ? 1 : -1;
      const thighBone = side > 0 ? 'thigh_L' : 'thigh_R';
      const shinBone = side > 0 ? 'shin_L' : 'shin_R';
      const absX = Math.abs(x);
      const hipW = smoothstep(hipsY - 0.08, hipsY, y);
      const skirtFollow = 1 - hipW;
      const kneeW = y < hemY + 0.05 ? smoothstep(hemY + 0.05, hemY - 0.02, y) : 0;
      const latThigh = smoothstep(0.065, 0.185, absX);
      if (z >= 0.035) {
        const thighFrac = latThigh * 0.48 * skirtFollow;
        const skirtFrac = Math.max(0, skirtFollow - thighFrac);
        addW(u, 'hips', hipW);
        addW(u, 'skirt_front', skirtFrac);
        addW(u, thighBone, thighFrac * (1 - kneeW));
        addW(u, shinBone, thighFrac * kneeW);
      } else if (z <= -0.035) {
        const thighFrac = latThigh * 0.45 * skirtFollow;
        const skirtFrac = Math.max(0, skirtFollow - thighFrac);
        addW(u, 'hips', hipW);
        addW(u, 'skirt_back', skirtFrac);
        addW(u, thighBone, thighFrac * (1 - kneeW));
        addW(u, shinBone, thighFrac * kneeW);
      } else {
        const innerLegW = smoothstep(0.02, 0.075, absX) * (1 - hipW * 0.7);
        addW(u, 'hips', 1 - innerLegW);
        addW(u, thighBone, innerLegW * (1 - kneeW));
        addW(u, shinBone, innerLegW * kneeW);
      }
      continue;
    }

    const shL = p('shoulder_L');
    const uaL = p('upperArm_L');
    const shR = p('shoulder_R');
    const uaR = p('upperArm_R');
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
        for (let k = 0; k < nb.length; k++) sum += cur[nb[k] * numBones + b];
        nxt[baseU + b] = cur[baseU + b] * (1 - DIFFUSION_ALPHA) + sum * invN * DIFFUSION_ALPHA;
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
  }

  const vCount = repOf.length;
  const jointsOut = new Uint16Array(vCount * 4);
  const weightsOut = new Float32Array(vCount * 4);
  const uJoints = new Uint16Array(uCount * 4);
  const uWeights = new Float32Array(uCount * 4);

  for (let u = 0; u < uCount; u++) {
    const base = u * numBones;
    let i0 = 0;
    let i1 = 0;
    let i2 = 0;
    let i3 = 0;
    let w0 = 0;
    let w1 = 0;
    let w2 = 0;
    let w3 = 0;
    for (let b = 0; b < numBones; b++) {
      const w = cur[base + b];
      if (w <= 1e-4) continue;
      if (w > w0) {
        w3 = w2; i3 = i2; w2 = w1; i2 = i1; w1 = w0; i1 = i0; w0 = w; i0 = b;
      } else if (w > w1) {
        w3 = w2; i3 = i2; w2 = w1; i2 = i1; w1 = w; i1 = b;
      } else if (w > w2) {
        w3 = w2; i3 = i2; w2 = w; i2 = b;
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
      uJoints[outBase] = i0;
      uWeights[outBase] = w0 * inv;
      uJoints[outBase + 1] = w1 > 0 ? i1 : 0;
      uWeights[outBase + 1] = w1 * inv;
      uJoints[outBase + 2] = w2 > 0 ? i2 : 0;
      uWeights[outBase + 2] = w2 * inv;
      uJoints[outBase + 3] = w3 > 0 ? i3 : 0;
      uWeights[outBase + 3] = w3 * inv;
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

function attachSkeletonToDocument(doc, meshNode, prim, worldPos, skinData, dstPath) {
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

  const baseName = path.basename(dstPath, '.glb');
  const skin = doc.createSkin(baseName + '_skin');
  skin.setSkeleton(jointNodes.hips);
  for (const name of BONE_ORDER) skin.addJoint(jointNodes[name]);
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
  meshNode.setName(baseName + '-body');
  scene.addChild(jointNodes.hips);
}

async function optimizeOne(io, spec) {
  const t0 = performance.now();
  const doc = await io.read(spec.src);
  const root = doc.getRoot();
  const mesh = root.listMeshes()[0];
  const prim = mesh.listPrimitives()[0];
  let meshNode = root.listNodes().find((n) => n.getMesh() === mesh);
  if (!meshNode) {
    meshNode = doc.createNode(path.basename(spec.dst, '.glb'));
    meshNode.setMesh(mesh);
    (root.getDefaultScene() || root.listScenes()[0]).addChild(meshNode);
  }
  // Reset transform ở node để geometry chứa thẳng toạ độ mét.
  meshNode.setTranslation([0, 0, 0]);
  meshNode.setRotation([0, 0, 0, 1]);
  meshNode.setScale([1, 1, 1]);

  // Bước 1: Chuẩn hoá chiều cao về mức chuẩn (1.80m nếu skinned để khớp lát cắt xương, ngược lại đúng targetHeight).
  const calibrationHeight = spec.skinned ? RIG_CALIBRATION_HEIGHT : spec.targetHeight;
  const rawPos = prim.getAttribute('POSITION').getArray();
  normalizePositions(rawPos, calibrationHeight, spec.skinned);
  prim.getAttribute('POSITION').setArray(rawPos);

  // 16aj: keep the high-poly surface + decoded base colour for re-baking after decimation.
  const hiTexSrc = root.listMaterials()[0]?.getBaseColorTexture();
  const hiDecoded = hiTexSrc ? await sharp(Buffer.from(hiTexSrc.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true }) : null;
  const hi = {
    pos: Float32Array.from(prim.getAttribute('POSITION').getArray()),
    idx: Uint32Array.from(prim.getIndices().getArray()),
    uv: Float32Array.from(prim.getAttribute('TEXCOORD_0').getArray()),
    tex: hiDecoded ? { data: hiDecoded.data, width: hiDecoded.info.width, height: hiDecoded.info.height } : null,
  };
  // Bước 2: Weld & giản lược Permissive về đúng trần tam giác, rồi dồn đỉnh dư thừa.
  await doc.transform(weld());
  const weldedPos = prim.getAttribute('POSITION').getArray();
  const weldedIdx = prim.getIndices().getArray();
  // 16aj: attribute-aware simplify. Hunyuan atlases have thousands of UV islands; plain Permissive collapsed across
  // UV seams and pulled texels from neighbouring islands (garbled colours). UV error is weighted heavily so seam
  // collapses only happen when they barely move the UVs.
  const uvAcc = prim.getAttribute('TEXCOORD_0');
  const uvArr = uvAcc ? Float32Array.from(uvAcc.getArray()) : null;
  const [simpIdx] = uvArr
    ? MeshoptSimplifier.simplifyWithAttributes(weldedIdx, weldedPos, 3, uvArr, 2, [UV_WEIGHT, UV_WEIGHT], null, spec.targetTris * 3, 1.0, ['Permissive'])
    : MeshoptSimplifier.simplify(weldedIdx, weldedPos, 3, spec.targetTris * 3, 1.0, ['Permissive']);
  prim.getIndices().setArray(simpIdx);
  compactPrimitive(prim);
  const tBake = performance.now();
  const baked = hi.tex ? bakeBaseColor(hi, { pos: prim.getAttribute('POSITION').getArray(), idx: prim.getIndices().getArray() }, spec.texSize) : null;
  if (baked) console.log(`[optimize-tamlo] baked ${spec.dst} ${spec.texSize}px in ${((performance.now() - tBake) / 1000).toFixed(1)}s`);

  // Bước 3: Nếu có xương -> phát hiện 33 khớp ở 1.80m rồi scale đỉnh + khớp về 1.50m thật.
  if (spec.skinned) {
    const pos = prim.getAttribute('POSITION').getArray();
    const idx = prim.getIndices().getArray();
    const graph = buildSpatialGraph(pos, idx);
    const detection = detectSkeletonFromSlices(graph, spec.armCutMaxY);
    const skinData = computeSkinWeights(graph, detection);

    const k = spec.targetHeight / RIG_CALIBRATION_HEIGHT;
    for (let i = 0; i < pos.length; i++) pos[i] *= k;
    prim.getAttribute('POSITION').setArray(pos);
    const scaledWorldPos = {};
    for (const bName of BONE_ORDER) {
      const wp = detection.worldPos[bName];
      scaledWorldPos[bName] = [wp[0] * k, wp[1] * k, wp[2] * k];
    }
    attachSkeletonToDocument(doc, meshNode, prim, scaledWorldPos, skinData, spec.dst);
  } else {
    meshNode.setName(path.basename(spec.dst, '.glb'));
  }

  // 16aj: un-index so every triangle owns its corners, then give them the baked atlas UVs.
  if (baked) {
    const ix = prim.getIndices().getArray();
    for (const sem of prim.listSemantics()) {
      const acc = prim.getAttribute(sem);
      const arr = acc.getArray();
      const k = acc.getElementSize();
      const out = new arr.constructor(ix.length * k);
      for (let c = 0; c < ix.length; c++) for (let e = 0; e < k; e++) out[c * k + e] = arr[ix[c] * k + e];
      acc.setArray(out);
    }
    prim.getAttribute('TEXCOORD_0').setArray(baked.cornerUV);
    const seq = new Uint32Array(ix.length);
    for (let c = 0; c < seq.length; c++) seq[c] = c;
    prim.getIndices().setArray(seq);
  }
  // Bước 4: Làm tròn mantissa vị trí (14 bit) để meshopt FILTER nén gọn hơn mà sai số < 0.1mm.
  const finalPosAttr = prim.getAttribute('POSITION');
  const finalPosArr = finalPosAttr.getArray();
  for (let i = 0; i < finalPosArr.length; i++) {
    finalPosArr[i] = truncMantissa(finalPosArr[i], POSITION_MANTISSA_BITS);
  }
  finalPosAttr.setArray(finalPosArr);
  const bounds = measureBounds(finalPosArr);

  // Bước 5: Nén texture sang WebP theo độ phân giải quy định.
  const mat = root.listMaterials()[0];
  if (baked && mat) {
    const png = await sharp(Buffer.from(baked.rgba), { raw: { width: spec.texSize, height: spec.texSize, channels: 4 } }).png().toBuffer();
    mat.getBaseColorTexture().setImage(new Uint8Array(png)).setMimeType('image/png');
    // baked colour only: the original normal / metal-rough maps no longer match the new atlas
    for (const t of [mat.getMetallicRoughnessTexture(), mat.getNormalTexture(), mat.getEmissiveTexture()]) t?.dispose();
    mat.setMetallicFactor(0).setRoughnessFactor(0.82).setEmissiveFactor([0, 0, 0]);
  }
  const texSlots = [
    ['baseColor', mat?.getBaseColorTexture(), spec.texSize, TEXTURE_QUALITY.baseColor],
    [
      'metallicRoughness',
      mat?.getMetallicRoughnessTexture(),
      Math.min(spec.texSize, 512),
      TEXTURE_QUALITY.metallicRoughness,
    ],
    ['normal', mat?.getNormalTexture(), Math.min(spec.texSize, 512), TEXTURE_QUALITY.normal],
    ['emissive', mat?.getEmissiveTexture(), Math.min(spec.texSize, 512), TEXTURE_QUALITY.emissive],
  ];
  for (const [label, tex, size, quality] of texSlots) {
    if (!tex) continue;
    const rawBuf = Buffer.from(tex.getImage());
    const webpBuf = await sharp(rawBuf)
      .resize(size, size, { kernel: 'lanczos3' })
      .webp({ quality, effort: 6, smartSubsample: label === 'baseColor' })
      .toBuffer();
    tex.setImage(new Uint8Array(webpBuf));
    tex.setMimeType('image/webp');
    tex.setName(label);
  }
  doc.createExtension(EXTTextureWebP).setRequired(true);

  // Bước 6: Nén meshopt & lượng tử hoá normal/UV/joints/weights.
  await doc.transform(
    prune(),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(NORMAL|TEXCOORD|JOINTS|WEIGHTS)(_\d+)?$/ })
  );
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });

  fs.mkdirSync(path.dirname(spec.dst), { recursive: true });
  const outBinary = await io.writeBinary(doc);
  fs.writeFileSync(spec.dst, outBinary);

  const dstTris = prim.getIndices().getCount() / 3;
  const dstVerts = prim.getAttribute('POSITION').getCount();
  if (dstTris > spec.maxTris) {
    throw new Error(`${spec.dst} vượt giới hạn tam giác: ${dstTris} > ${spec.maxTris}`);
  }
  return {
    file: spec.dst,
    tris: dstTris,
    verts: dstVerts,
    height: Number((bounds.maxY - bounds.minY).toFixed(4)),
    bytes: outBinary.byteLength,
    kb: Number((outBinary.byteLength / 1024).toFixed(1)),
    texSize: spec.texSize,
    skinned: spec.skinned,
    ms: Math.round(performance.now() - t0),
  };
}

async function main() {
  await MeshoptDecoder.ready;
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;

  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });

  const rows = [];
  let totalBytes = 0;
  const only = process.env.TAMLO_ONLY; // e.g. TAMLO_ONLY=tl-thap to rebuild one model
  for (const spec of SPECS.filter((x) => !only || x.dst.includes(only + ".glb"))) {
    const res = await optimizeOne(io, spec);
    rows.push(res);
    totalBytes += res.bytes;
    console.log(
      `[optimize-tamlo] ${res.file} | tris=${res.tris} | verts=${res.verts} | h=${res.height}m | ${res.kb} KB | tex=${res.texSize} webp | skinned=${res.skinned} (${res.ms}ms)`
    );
  }
  console.log(
    `[optimize-tamlo] Tổng dung lượng 5 file: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB (${totalBytes} bytes)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
