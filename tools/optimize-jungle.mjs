import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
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
 * 23c: tối ưu 8 quái rừng Tam Lộ từ `docs/models-src/*.glb` (Hunyuan, ~2M tam giác, tĩnh) sang
 * `public/models/tl-quai-*.glb`. Không đụng các công cụ/mô hình cũ.
 *
 * Mỗi mô hình: xoay để mặt quay +Z, gốc ở giữa chân (y = 0), scale tới chiều cao mục tiêu, giản lược
 * meshopt có trọng số UV, bake lại base colour lên atlas mới (tamlo-bake), WebP, nén meshopt.
 * Một số mô hình được tách thành mesh con (node có gốc đặt ở khớp xoay) để task sau lắc bằng procedural:
 *   node gốc `tl-quai-<ten>` -> con `body` + các phần (vd `jaw`, `wing_L`, `wing_R`, `head`).
 *
 * Usage: node --max-old-space-size=8192 tools/optimize-jungle.mjs   (JUNGLE_ONLY=coc để làm một file)
 */

/**
 * rotY: độ xoay quanh trục Y (theo chiều dương của three.js) áp lên mô hình gốc để mặt quay về +Z.
 * facing: hướng mặt của mô hình gốc (ghi báo cáo).
 * parts: mỗi phần lấy các tam giác có trọng tâm thoả `test` (toạ độ đã chuẩn hoá, mét, mặt +Z);
 *   `pivot` là gốc của node con (khớp xoay). Phần còn lại là `body`.
 */
const SPECS = [
  {
    name: 'coc',
    src: 'docs/models-src/coc.glb',
    targetHeight: 1.3,
    rotY: 0,
    facing: '+Z',
    maxTris: 15000,
    targetTris: 14700,
    texSize: 1024,
    maxBytes: 1.5 * 1024 * 1024,
    // hàm dưới: phía trước, dưới đường miệng (cong lên giữa), trên ngực; bản lề ở góc miệng
    parts: [
      {
        name: 'jaw',
        pivot: [0, 0.8, 0.42],
        test: (x, y, z) => Math.abs(x) < 0.44 && z > 0.4 && y > (Math.abs(x) > 0.2 ? 0.64 : 0.6) && y < 0.92 - 0.6 * x * x,
      },
    ],
  },
  {
    name: 'son-tac',
    src: 'docs/models-src/st.glb',
    targetHeight: 2.0,
    rotY: 0,
    facing: '+Z',
    maxTris: 15000,
    targetTris: 14700,
    texSize: 1024,
    maxBytes: 1.5 * 1024 * 1024,
    clipSet: 'daoKhach',
    rig: {
      joints: {
        hips: [0, 1.02, -0.02], spine: [0, 1.15, -0.02], chest: [0, 1.36, -0.03], neck: [0, 1.62, -0.04], head: [0, 1.7, -0.03],
        shoulder_L: [0.15, 1.5, -0.04], upperArm_L: [0.38, 1.46, -0.09], forearm_L: [0.48, 1.08, -0.08], hand_L: [0.53, 0.84, -0.03],
        shoulder_R: [-0.15, 1.5, -0.04], upperArm_R: [-0.38, 1.46, -0.09], forearm_R: [-0.48, 1.08, -0.08], hand_R: [-0.53, 0.86, -0.02],
        thigh_L: [0.14, 0.96, -0.02], shin_L: [0.19, 0.5, -0.02], foot_L: [0.22, 0.12, -0.04],
        thigh_R: [-0.14, 0.96, -0.02], shin_R: [-0.19, 0.5, -0.02], foot_R: [-0.22, 0.12, -0.04],
        weapon: [-0.55, 0.8, 0.03],
      },
      headTop: [0, 2.0, 0], handTip_L: [0.56, 0.68, 0.0], handTip_R: [-0.56, 0.7, 0.03],
      toe_L: [0.24, 0.02, 0.2], toe_R: [-0.24, 0.02, 0.2],
      radii: { hips: 0.22, spine: 0.24, chest: 0.26, neck: 0.12, head: 0.14, shoulder: 0.1, upperArm: 0.08, forearm: 0.07, hand: 0.05, thigh: 0.12, shin: 0.08, foot: 0.06 },
      armGate: (x, y) => Math.abs(x) > 0.31 && y < 1.5,
      legGate: () => true,
      // đao trong tay phải (đỉnh chuôi ngoài nắm tay + lưỡi chĩa xuống trước)
      lock: (x, y, z) => ((z > 0.29 && y < 0.85) || (x < -0.61 && y > 0.85 && y < 1.1) || (x < -0.36 && y < 0.74 && y > 0.4 && z > 0.02) ? 'weapon' : null),
    },
  },
  {
    name: 'huyet-lang',
    src: 'docs/models-src/hl.glb',
    targetHeight: 1.3,
    rotY: 0,
    facing: '+Z',
    maxTris: 15000,
    targetTris: 14700,
    texSize: 1024,
    maxBytes: 1.5 * 1024 * 1024,
    parts: [],
  },
  {
    name: 'xich-ung',
    src: 'docs/models-src/db.glb',
    targetHeight: 1.2,
    rotY: 0,
    facing: '+Z',
    maxTris: 15000,
    targetTris: 14700,
    texSize: 1024,
    maxBytes: 1.5 * 1024 * 1024,
    clipSet: 'quyenSu',
    rig: {
      joints: {
        hips: [0, 0.45, 0.01], spine: [0, 0.55, 0.01], chest: [0, 0.66, 0.015], neck: [0, 0.81, 0.02], head: [0, 0.87, 0.03],
        shoulder_L: [0.07, 0.75, 0.0], upperArm_L: [0.17, 0.74, -0.03], forearm_L: [0.22, 0.64, -0.04], hand_L: [0.27, 0.51, -0.01],
        shoulder_R: [-0.07, 0.75, 0.0], upperArm_R: [-0.17, 0.74, -0.03], forearm_R: [-0.22, 0.64, -0.04], hand_R: [-0.27, 0.51, -0.01],
        thigh_L: [0.08, 0.42, 0.01], shin_L: [0.1, 0.26, -0.015], foot_L: [0.11, 0.145, -0.04],
        thigh_R: [-0.08, 0.42, 0.01], shin_R: [-0.1, 0.26, -0.015], foot_R: [-0.11, 0.145, -0.04],
      },
      headTop: [0, 0.99, 0.02], handTip_L: [0.29, 0.36, 0.03], handTip_R: [-0.29, 0.36, 0.03],
      toe_L: [0.14, 0.01, 0.1], toe_R: [-0.14, 0.01, 0.1],
      radii: { hips: 0.08, spine: 0.09, chest: 0.1, neck: 0.06, head: 0.07, shoulder: 0.04, upperArm: 0.035, forearm: 0.03, hand: 0.025, thigh: 0.045, shin: 0.03, foot: 0.02 },
      armGate: (x, y) => Math.abs(x) > 0.14 && y < 0.78,
      legGate: () => true,
      // cánh -> chest (không có xương cánh), lông đuôi -> hips
      lock: (x, y, z) => ((z < -0.09 && y > 0.62) || (Math.abs(x) > 0.15 && y > 0.86) ? 'chest' : z < -0.09 && y > 0.2 && y < 0.6 ? 'hips' : null),
    },
  },
  {
    name: 'thuc-nhan-hoa',
    src: 'docs/models-src/tnh.glb',
    targetHeight: 2.4,
    rotY: 0,
    facing: '+Z',
    maxTris: 15000,
    targetTris: 14700,
    texSize: 1024,
    maxBytes: 1.5 * 1024 * 1024,
    // hoa chính (đầu) trên đỉnh thân + 2 nụ/miệng phụ ở cuối hai nhánh
    parts: [
      { name: 'head', pivot: [0, 1.45, -0.05], test: (x, y, z) => (y > 1.3 && z > -0.04) || (y > 0.86 && z > 0.0 && Math.abs(x) < 0.22) },
      { name: 'bud_L', pivot: [0.55, 0.72, 0.1], test: (x, y) => x > 0.5 && y < 0.95 },
      { name: 'bud_R', pivot: [-0.55, 0.72, 0.1], test: (x, y) => x < -0.5 && y < 0.95 },
    ],
  },
  {
    name: 'bac-hai',
    src: 'docs/models-src/bhcc.glb',
    targetHeight: 3.4,
    rotY: 0,
    facing: '+Z',
    maxTris: 25000,
    targetTris: 24500,
    texSize: 2048,
    maxBytes: 2.5 * 1024 * 1024,
    clipSet: 'kiemKhach',
    rig: {
      joints: {
        hips: [0, 1.8, -0.08], spine: [0, 2.0, -0.08], chest: [0, 2.25, -0.08], neck: [0, 2.62, -0.04], head: [0, 2.7, 0.0],
        shoulder_L: [0.18, 2.4, -0.1], upperArm_L: [0.42, 2.38, -0.16], forearm_L: [0.58, 2.02, -0.12], hand_L: [0.66, 1.63, 0.0],
        shoulder_R: [-0.18, 2.4, -0.1], upperArm_R: [-0.42, 2.38, -0.16], forearm_R: [-0.58, 2.02, -0.12], hand_R: [-0.66, 1.67, 0.0],
        thigh_L: [0.2, 1.72, -0.08], shin_L: [0.28, 1.0, -0.08], foot_L: [0.34, 0.27, -0.1],
        thigh_R: [-0.2, 1.72, -0.08], shin_R: [-0.28, 1.0, -0.08], foot_R: [-0.34, 0.27, -0.1],
        weapon: [-0.68, 1.56, 0.05],
      },
      headTop: [0, 3.4, 0.0], handTip_L: [0.74, 1.36, 0.06], handTip_R: [-0.7, 1.45, 0.08],
      toe_L: [0.36, 0.02, 0.3], toe_R: [-0.36, 0.02, 0.3],
      radii: { hips: 0.4, spine: 0.36, chest: 0.36, neck: 0.15, head: 0.25, shoulder: 0.14, upperArm: 0.13, forearm: 0.12, hand: 0.08, thigh: 0.18, shin: 0.14, foot: 0.1 },
      armGate: (x, y) => Math.abs(x) > 0.42 && y > 1.25,
      legGate: () => true,
      // kiếm tay phải: lưỡi (chắn kiếm -> mũi) + chuôi (đốc -> chắn kiếm)
      // 24b: vùng ngoài tay phải dưới chắn kiếm (x < -0.74, y < 1.34) chỉ có lưỡi kiếm -> khoá hết vào `weapon`.
      lock: (x, y, z) => ((x < -0.74 && y < 1.34) || nearSeg(x, y, z, [-0.76, 1.38, 0.12], [-1.25, 0.58, 0.84], 0.13) || nearSeg(x, y, z, [-0.54, 1.75, -0.05], [-0.76, 1.38, 0.12], 0.05) ? 'weapon' : null),
    },
  },
  {
    name: 'viking',
    src: 'docs/models-src/viking.glb',
    targetHeight: 3.0,
    rotY: 0,
    facing: '+Z',
    maxTris: 25000,
    targetTris: 24500,
    texSize: 2048,
    maxBytes: 2.5 * 1024 * 1024,
    clipSet: 'daoKhach',
    rig: {
      joints: {
        hips: [0, 1.45, -0.06], spine: [0, 1.62, -0.05], chest: [0, 1.85, -0.05], neck: [0, 2.27, -0.02], head: [0, 2.33, 0.0],
        shoulder_L: [0.16, 2.02, -0.05], upperArm_L: [0.4, 1.98, -0.07], forearm_L: [0.48, 1.69, -0.05], hand_L: [0.59, 1.45, 0.0],
        shoulder_R: [-0.16, 2.02, -0.05], upperArm_R: [-0.4, 1.98, -0.07], forearm_R: [-0.48, 1.69, -0.05], hand_R: [-0.57, 1.41, 0.0],
        thigh_L: [0.15, 1.38, -0.07], shin_L: [0.18, 0.75, -0.07], foot_L: [0.19, 0.24, -0.1],
        thigh_R: [-0.15, 1.38, -0.07], shin_R: [-0.18, 0.75, -0.07], foot_R: [-0.19, 0.24, -0.1],
        weapon: [-0.6, 1.31, 0.05],
      },
      headTop: [0, 3.0, 0.0], handTip_L: [0.64, 1.21, 0.03], handTip_R: [-0.62, 1.25, 0.06],
      toe_L: [0.2, 0.02, 0.22], toe_R: [-0.2, 0.02, 0.22],
      radii: { hips: 0.25, spine: 0.25, chest: 0.27, neck: 0.12, head: 0.2, shoulder: 0.12, upperArm: 0.1, forearm: 0.09, hand: 0.06, thigh: 0.14, shin: 0.11, foot: 0.08 },
      armGate: (x, y) => Math.abs(x) > (y < 1.5 ? 0.45 : 0.28) && y > 1.1 && y < 2.1,
      legGate: () => true,
      // đao tay phải + áo choàng (sau lưng, bên trái) -> chest.
      // 24b: lưỡi đao cong rộng tới ~0.4m quanh trục: cả vùng ngoài tay phải dưới chắn đao (x < -0.62, y < 1.24) chỉ có
      // lưỡi đao -> khoá hết vào `weapon` (trước đây mép lưỡi bị trộn với thigh_R nên lưỡi bị kéo rách theo đùi).
      lock: (x, y, z) =>
        (x < -0.62 && y < 1.24) || nearSeg(x, y, z, [-0.67, 1.26, 0.12], [-1.24, 0.57, 0.66], 0.12) || nearSeg(x, y, z, [-0.45, 1.52, -0.05], [-0.67, 1.26, 0.12], 0.05)
          ? 'weapon'
          : z < -0.19 && x > 0.12 && y > 0.6 && y < 2.05 ? 'chest' : null,
    },
  },
  {
    name: 'da-mieu',
    src: 'docs/models-src/dm.glb',
    targetHeight: 0.6,
    rotY: 0,
    facing: '+Z',
    maxTris: 15000,
    targetTris: 14700,
    texSize: 1024,
    maxBytes: 1.5 * 1024 * 1024,
    parts: [],
  },
];

/** Điểm (x,y,z) cách đoạn a-b không quá r. */
function nearSeg(x, y, z, a, b, r) {
  return distSqPointToSegment(x, y, z, a, b) <= r * r;
}

const UV_WEIGHT = Number(process.env.JUNGLE_UV_WEIGHT ?? 8);
const POSITION_MANTISSA_BITS = 14;
const BASE_COLOR_QUALITY = 72;
/** Lát đáy (tỉ lệ chiều cao) dùng để tìm "giữa chân". */
const FOOT_SLAB = 0.08;

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function truncMantissa(v, bits) {
  f32[0] = v;
  const drop = 23 - bits;
  u32[0] = ((u32[0] + (1 << (drop - 1))) >>> drop) << drop;
  return f32[0];
}

function measureBounds(pos, ox = 0, oy = 0, oz = 0, b = null) {
  const out = b ?? { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i] + ox;
    const y = pos[i + 1] + oy;
    const z = pos[i + 2] + oz;
    if (x < out.minX) out.minX = x;
    if (x > out.maxX) out.maxX = x;
    if (y < out.minY) out.minY = y;
    if (y > out.maxY) out.maxY = y;
    if (z < out.minZ) out.minZ = z;
    if (z > out.maxZ) out.maxZ = z;
  }
  return out;
}

/** Xoay quanh Y (theo quy ước three.js: x' = x cos + z sin, z' = -x sin + z cos). */
function rotateY(arr, deg) {
  if (!deg) return;
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i];
    const z = arr[i + 2];
    arr[i] = x * c + z * s;
    arr[i + 2] = -x * s + z * c;
  }
}

/** Scale tới `targetHeight`, đáy y = 0, tâm X/Z = giữa lát đáy (chân). */
function normalizePositions(pos, targetHeight) {
  const b = measureBounds(pos);
  const h = Math.max(1e-6, b.maxY - b.minY);
  const scale = targetHeight / h;
  const slabTop = b.minY + h * FOOT_SLAB;
  let fx0 = Infinity;
  let fx1 = -Infinity;
  let fz0 = Infinity;
  let fz1 = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    if (pos[i + 1] > slabTop) continue;
    if (pos[i] < fx0) fx0 = pos[i];
    if (pos[i] > fx1) fx1 = pos[i];
    if (pos[i + 2] < fz0) fz0 = pos[i + 2];
    if (pos[i + 2] > fz1) fz1 = pos[i + 2];
  }
  const cx = (fx0 + fx1) * 0.5;
  const cz = (fz0 + fz1) * 0.5;
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = (pos[i] - cx) * scale;
    pos[i + 1] = (pos[i + 1] - b.minY) * scale;
    pos[i + 2] = (pos[i + 2] - cz) * scale;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Rig 33 xương (đúng tên/cây của src/render/character/rig.ts, giống optimize-character.mjs / optimize-tamlo.mjs).
// ---------------------------------------------------------------------------------------------------------------
const BONE_ORDER = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'shoulder_L', 'upperArm_L', 'forearm_L', 'hand_L',
  'shoulder_R', 'upperArm_R', 'forearm_R', 'hand_R',
  'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R',
  'hair_ribbon_L_1', 'hair_ribbon_L_2', 'hair_ribbon_L_3', 'hair_ribbon_R_1', 'hair_ribbon_R_2', 'hair_ribbon_R_3',
  'skirt_front', 'skirt_back', 'cape_1', 'cape_2', 'back_weapons', 'weapon', 'weapon_tassel_1', 'weapon_tassel_2',
];
const BONE_INDEX = Object.fromEntries(BONE_ORDER.map((n, i) => [n, i]));
const BONE_PARENT = {
  hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  shoulder_L: 'chest', upperArm_L: 'shoulder_L', forearm_L: 'upperArm_L', hand_L: 'forearm_L',
  shoulder_R: 'chest', upperArm_R: 'shoulder_R', forearm_R: 'upperArm_R', hand_R: 'forearm_R',
  thigh_L: 'hips', shin_L: 'thigh_L', foot_L: 'shin_L', thigh_R: 'hips', shin_R: 'thigh_R', foot_R: 'shin_R',
  hair_ribbon_L_1: 'head', hair_ribbon_L_2: 'hair_ribbon_L_1', hair_ribbon_L_3: 'hair_ribbon_L_2',
  hair_ribbon_R_1: 'head', hair_ribbon_R_2: 'hair_ribbon_R_1', hair_ribbon_R_3: 'hair_ribbon_R_2',
  skirt_front: 'hips', skirt_back: 'hips', cape_1: 'chest', cape_2: 'cape_1', back_weapons: 'chest',
  weapon: 'hand_R', weapon_tassel_1: 'weapon', weapon_tassel_2: 'weapon_tassel_1',
};
/** Xương tay/chân: hướng nghỉ của clip (rig chibi 1.8m) là thẳng xuống (0,-1,0). */
const LIMB_DIR = {
  upperArm_L: ['upperArm_L', 'forearm_L'], forearm_L: ['forearm_L', 'hand_L'], hand_L: ['forearm_L', 'hand_L'],
  upperArm_R: ['upperArm_R', 'forearm_R'], forearm_R: ['forearm_R', 'hand_R'], hand_R: ['forearm_R', 'hand_R'],
  thigh_L: ['thigh_L', 'shin_L'], shin_L: ['shin_L', 'foot_L'], foot_L: ['shin_L', 'foot_L'],
  thigh_R: ['thigh_R', 'shin_R'], shin_R: ['shin_R', 'foot_R'], foot_R: ['shin_R', 'foot_R'],
};
const SKIN_DIFFUSION_ROUNDS = 10;
const SKIN_DIFFUSION_ALPHA = 0.5;

// quaternion [x,y,z,w]
const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qInv = (q) => [-q[0], -q[1], -q[2], q[3]];
function qRot(q, v) {
  const p = qMul(qMul(q, [v[0], v[1], v[2], 0]), qInv(q));
  return [p[0], p[1], p[2]];
}
/** Quaternion quay vector đơn vị a sang b. */
function qFromUnit(a, b) {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (d < -0.999999) return [1, 0, 0, 0];
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const q = [c[0], c[1], c[2], 1 + d];
  const l = Math.hypot(...q);
  return q.map((v) => v / l);
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

function distSqPointToSegment(px, py, pz, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const lenSq = abx * abx + aby * aby + abz * abz;
  let t = lenSq < 1e-10 ? 0 : ((px - a[0]) * abx + (py - a[1]) * aby + (pz - a[2]) * abz) / lenSq;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = px - (a[0] + abx * t), dy = py - (a[1] + aby * t), dz = pz - (a[2] + abz * t);
  return dx * dx + dy * dy + dz * dz;
}

/** Điền các xương phụ (tóc, váy, áo choàng, vũ khí lưng...) không mang trọng số, đặt theo các khớp chính. */
function completeJoints(j) {
  const w = { ...j };
  const hd = j.head, ch = j.chest, hp = j.hips, hr = j.hand_R;
  const s = (j.head[1] - j.hips[1]) / 0.38; // ~1 cho rig chibi 1.8m
  for (const [side, sx] of [['L', 1], ['R', -1]]) {
    w[`hair_ribbon_${side}_1`] ??= [sx * 0.14 * s, hd[1] + 0.12 * s, hd[2] - 0.13 * s];
    w[`hair_ribbon_${side}_2`] ??= [sx * 0.24 * s, hd[1] + 0.04 * s, hd[2] - 0.16 * s];
    w[`hair_ribbon_${side}_3`] ??= [sx * 0.32 * s, hd[1] - 0.08 * s, hd[2] - 0.19 * s];
  }
  w.skirt_front ??= [0, hp[1] - 0.02 * s, hp[2] + 0.11 * s];
  w.skirt_back ??= [0, hp[1] - 0.02 * s, hp[2] - 0.11 * s];
  w.cape_1 ??= [0, ch[1] + 0.02 * s, ch[2] - 0.15 * s];
  w.cape_2 ??= [0, ch[1] - 0.2 * s, ch[2] - 0.17 * s];
  w.back_weapons ??= [0, ch[1] + 0.02 * s, ch[2] - 0.16 * s];
  w.weapon ??= [hr[0], hr[1] - 0.06 * s, hr[2]];
  w.weapon_tassel_1 ??= [w.weapon[0] - 0.045 * s, w.weapon[1] + 0.12 * s, w.weapon[2]];
  w.weapon_tassel_2 ??= [w.weapon[0] - 0.045 * s, w.weapon[1] + 0.04 * s, w.weapon[2]];
  for (const n of BONE_ORDER) if (!w[n]) throw new Error(`thiếu khớp ${n}`);
  return w;
}

/**
 * Trọng số da: mỗi đỉnh (sau khi gộp theo vị trí) gán cho đoạn xương gần nhất (khoảng cách trừ bán kính xương),
 * có cổng tay/chân theo phía, vùng khoá (vũ khí -> `weapon`, cánh -> `chest`), rồi khuếch tán theo cạnh lưới.
 */
function computeSkin(prim, rig, J) {
  const pos = prim.getAttribute('POSITION').getArray();
  const idx = prim.getIndices().getArray();
  const vCount = pos.length / 3;
  const keyMap = new Map();
  const repOf = new Int32Array(vCount);
  const uPos = [];
  for (let i = 0; i < vCount; i++) {
    const key = `${Math.round(pos[i * 3] * 2000)}_${Math.round(pos[i * 3 + 1] * 2000)}_${Math.round(pos[i * 3 + 2] * 2000)}`;
    let u = keyMap.get(key);
    if (u === undefined) {
      u = uPos.length / 3;
      keyMap.set(key, u);
      uPos.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    }
    repOf[i] = u;
  }
  const uCount = uPos.length / 3;
  const adjSets = Array.from({ length: uCount }, () => new Set());
  for (let t = 0; t < idx.length; t += 3) {
    const a = repOf[idx[t]], b = repOf[idx[t + 1]], c = repOf[idx[t + 2]];
    adjSets[a].add(b); adjSets[b].add(a); adjSets[b].add(c); adjSets[c].add(b); adjSets[c].add(a); adjSets[a].add(c);
  }
  const adj = adjSets.map((s) => Int32Array.from(s));

  const H = rig.height;
  const R = rig.radii;
  // [bone, a, b, radius]
  const seg = (b, a, c, r) => [b, J[a] ?? a, J[c] ?? c, r];
  const torso = [
    seg('hips', [J.hips[0], J.thigh_L[1] - 0.05 * H, J.hips[2]], 'spine', R.hips),
    seg('spine', 'spine', 'chest', R.spine),
    seg('chest', 'chest', 'neck', R.chest),
    seg('neck', 'neck', 'head', R.neck),
    seg('head', 'head', rig.headTop, R.head),
  ];
  const arm = (s) => [
    seg(`shoulder_${s}`, `shoulder_${s}`, `upperArm_${s}`, R.shoulder),
    seg(`upperArm_${s}`, `upperArm_${s}`, `forearm_${s}`, R.upperArm),
    seg(`forearm_${s}`, `forearm_${s}`, `hand_${s}`, R.forearm),
    seg(`hand_${s}`, `hand_${s}`, rig[`handTip_${s}`], R.hand),
  ];
  const leg = (s) => [
    seg(`thigh_${s}`, `thigh_${s}`, `shin_${s}`, R.thigh),
    seg(`shin_${s}`, `shin_${s}`, `foot_${s}`, R.shin),
    seg(`foot_${s}`, `foot_${s}`, rig[`toe_${s}`], R.foot),
  ];
  const armL = arm('L'), armR = arm('R'), legL = leg('L'), legR = leg('R');

  const nb = BONE_ORDER.length;
  let cur = new Float32Array(uCount * nb);
  let nxt = new Float32Array(uCount * nb);
  const locked = new Uint8Array(uCount);
  for (let u = 0; u < uCount; u++) {
    const x = uPos[u * 3], y = uPos[u * 3 + 1], z = uPos[u * 3 + 2];
    const lock = rig.lock?.(x, y, z);
    if (lock) {
      cur[u * nb + BONE_INDEX[lock]] = 1;
      locked[u] = 1;
      continue;
    }
    const side = x >= 0 ? 'L' : 'R';
    let cands = torso;
    if (rig.armGate(x, y, z, side)) cands = cands.concat(side === 'L' ? armL : armR);
    else if (y > J.chest[1] - 0.02 * H) cands = cands.concat((side === 'L' ? armL : armR).slice(0, 1));
    if (y < J.hips[1] + 0.02 * H && rig.legGate(x, y, z)) cands = cands.concat(side === 'L' ? legL : legR);
    let best = 0, bestD = Infinity;
    for (const [b, a, c, r] of cands) {
      const d = Math.sqrt(distSqPointToSegment(x, y, z, a, c)) - r;
      if (d < bestD) { bestD = d; best = BONE_INDEX[b]; }
    }
    cur[u * nb + best] = 1;
  }
  for (let round = 0; round < SKIN_DIFFUSION_ROUNDS; round++) {
    for (let u = 0; u < uCount; u++) {
      const base = u * nb;
      const nbs = adj[u];
      if (locked[u] || nbs.length === 0) {
        for (let b = 0; b < nb; b++) nxt[base + b] = cur[base + b];
        continue;
      }
      const inv = 1 / nbs.length;
      for (let b = 0; b < nb; b++) {
        let sum = 0;
        for (let k = 0; k < nbs.length; k++) sum += cur[nbs[k] * nb + b];
        nxt[base + b] = cur[base + b] * (1 - SKIN_DIFFUSION_ALPHA) + sum * inv * SKIN_DIFFUSION_ALPHA;
      }
    }
    [cur, nxt] = [nxt, cur];
  }
  const joints = new Uint8Array(vCount * 4);
  const weights = new Float32Array(vCount * 4);
  const uJ = new Uint8Array(uCount * 4);
  const uW = new Float32Array(uCount * 4);
  const counts = new Array(nb).fill(0);
  for (let u = 0; u < uCount; u++) {
    const top = [];
    for (let b = 0; b < nb; b++) {
      const w = cur[u * nb + b];
      if (w > 1e-3) top.push([w, b]);
    }
    top.sort((p, q) => q[0] - p[0]);
    top.length = Math.min(4, top.length);
    const sum = top.reduce((s, [w]) => s + w, 0) || 1;
    top.forEach(([w, b], k) => { uJ[u * 4 + k] = b; uW[u * 4 + k] = w / sum; });
    counts[top[0][1]]++;
  }
  for (let v = 0; v < vCount; v++) {
    for (let k = 0; k < 4; k++) {
      joints[v * 4 + k] = uJ[repOf[v] * 4 + k];
      weights[v * 4 + k] = uW[repOf[v] * 4 + k];
    }
  }
  return { joints, weights, counts: Object.fromEntries(BONE_ORDER.map((n, i) => [n, counts[i]]).filter(([, c]) => c > 0)) };
}

/**
 * Gắn khung xương. Xương tay/chân có quay nghỉ (bind) W_b = quay (0,-1,0) -> hướng xương thật của mô hình, nên
 * khi clip đặt quaternion cục bộ = đơn vị thì tay/chân thẳng xuống giống rig chibi mà clip được dựng.
 * Toạ độ khớp là mét thật (xương đã scale theo chiều cao), clip dùng thẳng quaternion; chỉ hips.position cần nhân.
 */
function attachSkeleton(doc, scene, meshNode, prim, J, skin, baseName) {
  const buf = doc.getRoot().listBuffers()[0];
  const W = {};
  for (const n of BONE_ORDER) {
    const d = LIMB_DIR[n];
    W[n] = d ? qFromUnit([0, -1, 0], norm(sub(J[d[1]], J[d[0]]))) : [0, 0, 0, 1];
  }
  const nodes = {};
  for (const n of BONE_ORDER) {
    const node = doc.createNode(n);
    const p = BONE_PARENT[n];
    if (p) {
      const wInv = qInv(W[p]);
      node.setTranslation(qRot(wInv, sub(J[n], J[p])));
      node.setRotation(qMul(wInv, W[n]));
      nodes[p].addChild(node);
    } else {
      node.setTranslation([...J[n]]);
      node.setRotation(W[n]);
    }
    nodes[n] = node;
  }
  const ibm = new Float32Array(BONE_ORDER.length * 16);
  BONE_ORDER.forEach((n, i) => {
    // inverse(T(p) * R(W)) = R(W^-1) * T(-p)
    const qi = qInv(W[n]);
    const ex = qRot(qi, [1, 0, 0]), ey = qRot(qi, [0, 1, 0]), ez = qRot(qi, [0, 0, 1]);
    const t = qRot(qi, [-J[n][0], -J[n][1], -J[n][2]]);
    ibm.set([ex[0], ex[1], ex[2], 0, ey[0], ey[1], ey[2], 0, ez[0], ez[1], ez[2], 0, t[0], t[1], t[2], 1], i * 16);
  });
  const skinObj = doc.createSkin(`${baseName}_skin`);
  skinObj.setSkeleton(nodes.hips);
  for (const n of BONE_ORDER) skinObj.addJoint(nodes[n]);
  skinObj.setInverseBindMatrices(doc.createAccessor('inverseBindMatrices').setType('MAT4').setArray(ibm).setBuffer(buf));
  prim.setAttribute('JOINTS_0', doc.createAccessor('JOINTS_0').setType('VEC4').setArray(skin.joints).setBuffer(buf));
  prim.setAttribute('WEIGHTS_0', doc.createAccessor('WEIGHTS_0').setType('VEC4').setArray(skin.weights).setBuffer(buf));
  meshNode.setSkin(skinObj);
  scene.addChild(nodes.hips);
}

/** Loại bỏ các đỉnh không còn được tham chiếu sau simplify. */
function compactPrimitive(prim) {
  const idx = prim.getIndices().getArray();
  const vCount = prim.getAttribute('POSITION').getCount();
  const used = new Int32Array(vCount).fill(-1);
  let next = 0;
  for (let i = 0; i < idx.length; i++) {
    if (used[idx[i]] < 0) used[idx[i]] = next++;
  }
  const newIdx = next <= 65535 ? new Uint16Array(idx.length) : new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) newIdx[i] = used[idx[i]];
  for (const semantic of prim.listSemantics()) {
    const attr = prim.getAttribute(semantic);
    const k = attr.getElementSize();
    const src = attr.getArray();
    const dst = new src.constructor(next * k);
    for (let i = 0; i < vCount; i++) {
      const d = used[i];
      if (d < 0) continue;
      for (let j = 0; j < k; j++) dst[d * k + j] = src[i * k + j];
    }
    attr.setArray(dst);
  }
  prim.getIndices().setArray(newIdx);
}

/**
 * Tách prim đã un-index (mỗi tam giác 3 góc riêng) thành body + các phần theo trọng tâm tam giác.
 * Trả về danh sách { name, prim, pivot }.
 */
function splitParts(doc, prim, parts) {
  const pos = prim.getAttribute('POSITION').getArray();
  const triN = pos.length / 9;
  const owner = new Int8Array(triN).fill(-1);
  for (let t = 0; t < triN; t++) {
    const o = t * 9;
    const cx = (pos[o] + pos[o + 3] + pos[o + 6]) / 3;
    const cy = (pos[o + 1] + pos[o + 4] + pos[o + 7]) / 3;
    const cz = (pos[o + 2] + pos[o + 5] + pos[o + 8]) / 3;
    for (let p = 0; p < parts.length; p++) {
      if (parts[p].test(cx, cy, cz)) {
        owner[t] = p;
        break;
      }
    }
  }
  const sems = prim.listSemantics();
  const build = (sel, pivot) => {
    let n = 0;
    for (let t = 0; t < triN; t++) if (owner[t] === sel) n++;
    const out = {};
    for (const sem of sems) {
      const acc = prim.getAttribute(sem);
      const k = acc.getElementSize();
      const src = acc.getArray();
      const dst = new src.constructor(n * 3 * k);
      let w = 0;
      for (let t = 0; t < triN; t++) {
        if (owner[t] !== sel) continue;
        for (let e = 0; e < 3 * k; e++) dst[w++] = src[t * 3 * k + e];
      }
      if (sem === 'POSITION' && pivot) {
        for (let i = 0; i < dst.length; i += 3) {
          dst[i] -= pivot[0];
          dst[i + 1] -= pivot[1];
          dst[i + 2] -= pivot[2];
        }
      }
      out[sem] = dst;
    }
    return { n, attrs: out };
  };
  const result = [];
  const buffer = doc.getRoot().listBuffers()[0];
  for (let p = 0; p < parts.length; p++) {
    const { n, attrs } = build(p, parts[p].pivot);
    if (n === 0) throw new Error(`part ${parts[p].name} rỗng`);
    const np = doc.createPrimitive().setMaterial(prim.getMaterial());
    for (const sem of sems) {
      const src = prim.getAttribute(sem);
      np.setAttribute(
        sem,
        doc.createAccessor().setType(src.getType()).setArray(attrs[sem]).setBuffer(buffer)
      );
    }
    const seq = new Uint32Array(n * 3);
    for (let i = 0; i < seq.length; i++) seq[i] = i;
    np.setIndices(doc.createAccessor().setType('SCALAR').setArray(seq).setBuffer(buffer));
    result.push({ name: parts[p].name, prim: np, pivot: parts[p].pivot, tris: n });
  }
  const body = build(-1, null);
  for (const sem of sems) prim.getAttribute(sem).setArray(body.attrs[sem]);
  const seq = new Uint32Array(body.n * 3);
  for (let i = 0; i < seq.length; i++) seq[i] = i;
  prim.getIndices().setArray(seq);
  return result;
}

async function optimizeOne(io, spec) {
  const t0 = performance.now();
  const dst = `public/models/tl-quai-${spec.name}.glb`;
  const doc = await io.read(spec.src);
  const root = doc.getRoot();
  const mesh = root.listMeshes()[0];
  const prim = mesh.listPrimitives()[0];
  const scene = root.getDefaultScene() || root.listScenes()[0];
  for (const n of root.listNodes()) n.dispose();

  // Bước 1: xoay về +Z, chuẩn hoá chiều cao + gốc giữa chân.
  const posAcc = prim.getAttribute('POSITION');
  const rawPos = posAcc.getArray();
  rotateY(rawPos, spec.rotY);
  normalizePositions(rawPos, spec.targetHeight);
  posAcc.setArray(rawPos);
  const nrmAcc = prim.getAttribute('NORMAL');
  if (nrmAcc) {
    const n = nrmAcc.getArray();
    rotateY(n, spec.rotY);
    nrmAcc.setArray(n);
  }

  // Bước 2: giữ bề mặt cao + base colour gốc để bake lại sau giản lược.
  const mat = root.listMaterials()[0];
  const hiTexSrc = mat?.getBaseColorTexture();
  const hiDecoded = hiTexSrc
    ? await sharp(Buffer.from(hiTexSrc.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    : null;
  const hi = {
    pos: Float32Array.from(posAcc.getArray()),
    idx: Uint32Array.from(prim.getIndices().getArray()),
    uv: Float32Array.from(prim.getAttribute('TEXCOORD_0').getArray()),
    tex: hiDecoded ? { data: hiDecoded.data, width: hiDecoded.info.width, height: hiDecoded.info.height } : null,
  };

  // Bước 3: weld + giản lược có trọng số UV.
  await doc.transform(weld());
  const weldedPos = prim.getAttribute('POSITION').getArray();
  const weldedIdx = prim.getIndices().getArray();
  const uvArr = Float32Array.from(prim.getAttribute('TEXCOORD_0').getArray());
  const [simpIdx] = MeshoptSimplifier.simplifyWithAttributes(
    weldedIdx, weldedPos, 3, uvArr, 2, [UV_WEIGHT, UV_WEIGHT], null, spec.targetTris * 3, 1.0, ['Permissive']
  );
  prim.getIndices().setArray(simpIdx);
  compactPrimitive(prim);

  // Bước 4: bake base colour lên atlas mỗi-tam-giác.
  const tBake = performance.now();
  const baked = hi.tex
    ? bakeBaseColor(hi, { pos: prim.getAttribute('POSITION').getArray(), idx: prim.getIndices().getArray() }, spec.texSize)
    : null;
  hi.pos = hi.idx = hi.uv = hi.tex = null;
  if (baked) console.log(`[optimize-jungle] baked ${spec.name} ${spec.texSize}px in ${((performance.now() - tBake) / 1000).toFixed(1)}s`);

  // Bước 4b (người): trọng số da trên lưới đã giản lược (trước un-index, JOINTS/WEIGHTS được un-index theo).
  let skin = null;
  let J = null;
  if (spec.rig) {
    J = completeJoints(spec.rig.joints);
    skin = computeSkin(prim, { ...spec.rig, height: spec.targetHeight }, J);
    console.log(`[optimize-jungle] skin ${spec.name}: ${JSON.stringify(skin.counts)}`);
  }

  // Bước 5: un-index để mỗi tam giác có góc riêng + UV atlas.
  if (skin) {
    const buf = root.listBuffers()[0];
    prim.setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(skin.joints).setBuffer(buf));
    prim.setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(skin.weights).setBuffer(buf));
  }
  {
    const ix = prim.getIndices().getArray();
    for (const sem of prim.listSemantics()) {
      const acc = prim.getAttribute(sem);
      const arr = acc.getArray();
      const k = acc.getElementSize();
      const out = new arr.constructor(ix.length * k);
      for (let c = 0; c < ix.length; c++) for (let e = 0; e < k; e++) out[c * k + e] = arr[ix[c] * k + e];
      acc.setArray(out);
    }
    if (baked) prim.getAttribute('TEXCOORD_0').setArray(baked.cornerUV);
    const seq = new Uint32Array(ix.length);
    for (let c = 0; c < seq.length; c++) seq[c] = c;
    prim.getIndices().setArray(seq);
  }

  // Bước 6: cây node.
  //   tĩnh:  tl-quai-<ten> -> body (+ các phần con, gốc node tại khớp xoay)
  //   người: tl-quai-<ten>-body (SkinnedMesh) + hips (33 xương), giống tl-linh-can.glb.
  const partInfo = spec.parts?.length ? splitParts(doc, prim, spec.parts) : [];
  if (skin) {
    const un = prim.getAttribute('JOINTS_0').getArray();
    prim.getAttribute('JOINTS_0').setArray(Uint8Array.from(un));
    const meshNode = doc.createNode(`tl-quai-${spec.name}-body`).setMesh(mesh);
    mesh.setName(`tl-quai-${spec.name}-body`);
    scene.addChild(meshNode);
    // attachSkeleton đặt lại JOINTS/WEIGHTS: dùng bản đã un-index.
    attachSkeleton(doc, scene, meshNode, prim, J, {
      joints: prim.getAttribute('JOINTS_0').getArray(),
      weights: prim.getAttribute('WEIGHTS_0').getArray(),
    }, `tl-quai-${spec.name}`);
  } else {
    const group = doc.createNode(`tl-quai-${spec.name}`);
    scene.addChild(group);
    mesh.setName('body');
    group.addChild(doc.createNode('body').setMesh(mesh));
    for (const p of partInfo) {
      const m = doc.createMesh(p.name).addPrimitive(p.prim);
      group.addChild(doc.createNode(p.name).setMesh(m).setTranslation(p.pivot));
    }
  }

  // Bước 7: làm tròn mantissa vị trí, đo khung bao tổng.
  const allPrims = [[prim, [0, 0, 0]], ...partInfo.map((p) => [p.prim, p.pivot])];
  let bounds = null;
  for (const [pr, pv] of allPrims) {
    const acc = pr.getAttribute('POSITION');
    const arr = acc.getArray();
    for (let i = 0; i < arr.length; i++) arr[i] = truncMantissa(arr[i], POSITION_MANTISSA_BITS);
    acc.setArray(arr);
    bounds = measureBounds(arr, pv[0], pv[1], pv[2], bounds);
  }

  // Bước 8: texture: chỉ giữ base colour bake (normal/MR gốc không còn khớp atlas mới).
  if (mat) {
    for (const t of [mat.getMetallicRoughnessTexture(), mat.getNormalTexture(), mat.getEmissiveTexture(), mat.getOcclusionTexture()]) t?.dispose();
    mat.setMetallicFactor(0).setRoughnessFactor(0.82).setEmissiveFactor([0, 0, 0]);
    const tex = mat.getBaseColorTexture();
    if (tex) {
      const webp = baked
        ? await sharp(Buffer.from(baked.rgba), { raw: { width: spec.texSize, height: spec.texSize, channels: 4 } })
            .removeAlpha()
            .webp({ quality: BASE_COLOR_QUALITY, effort: 6, smartSubsample: true })
            .toBuffer()
        : await sharp(Buffer.from(tex.getImage()))
            .resize(spec.texSize, spec.texSize, { kernel: 'lanczos3' })
            .webp({ quality: BASE_COLOR_QUALITY, effort: 6, smartSubsample: true })
            .toBuffer();
      tex.setImage(new Uint8Array(webp)).setMimeType('image/webp').setName('baseColor');
    }
  }
  doc.createExtension(EXTTextureWebP).setRequired(true);

  // Bước 9: nén meshopt + lượng tử hoá normal/UV.
  await doc.transform(
    prune(),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(NORMAL|TEXCOORD|JOINTS|WEIGHTS)(_\d+)?$/ })
  );
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });

  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const outBinary = await io.writeBinary(doc);
  fs.writeFileSync(dst, outBinary);

  const tris = allPrims.reduce((s, [pr]) => s + pr.getIndices().getCount() / 3, 0);
  if (tris > spec.maxTris) throw new Error(`${dst} vượt giới hạn tam giác: ${tris} > ${spec.maxTris}`);
  if (outBinary.byteLength > spec.maxBytes) throw new Error(`${dst} vượt giới hạn dung lượng: ${outBinary.byteLength} > ${spec.maxBytes}`);
  return {
    file: dst,
    tris,
    height: (bounds.maxY - bounds.minY).toFixed(3),
    width: (bounds.maxX - bounds.minX).toFixed(2),
    depth: (bounds.maxZ - bounds.minZ).toFixed(2),
    kb: (outBinary.byteLength / 1024).toFixed(1),
    bytes: outBinary.byteLength,
    parts: partInfo.map((p) => `${p.name}:${p.tris}`).join(',') || '-',
    facing: spec.facing,
    texSize: spec.texSize,
    ms: Math.round(performance.now() - t0),
  };
}

/**
 * Chế độ dev (JUNGLE_RIG_FROM=<thư mục>): lấy bản tĩnh đã tối ưu (<thư mục>/tl-quai-<ten>.glb, cùng toạ độ) và chỉ
 * làm lại bước gắn xương / tách phần, bỏ qua giản lược + bake (vài phút mỗi file) khi chỉnh khớp.
 */
async function rigFromStatic(io, spec, dir) {
  const t0 = performance.now();
  const dst = `public/models/tl-quai-${spec.name}.glb`;
  const doc = await io.read(path.join(dir, `tl-quai-${spec.name}.glb`));
  const root = doc.getRoot();
  const scene = root.getDefaultScene() || root.listScenes()[0];
  const mesh = root.listMeshes()[0];
  const prim = mesh.listPrimitives()[0];
  for (const n of root.listNodes()) n.dispose();
  // bỏ lượng tử hoá để đọc/ghi số thực
  for (const sem of prim.listSemantics()) {
    const acc = prim.getAttribute(sem);
    if (acc.getNormalized() || !(acc.getArray() instanceof Float32Array)) {
      const k = acc.getElementSize();
      const out = new Float32Array(acc.getCount() * k);
      const el = [];
      for (let i = 0; i < acc.getCount(); i++) {
        acc.getElement(i, el);
        for (let e = 0; e < k; e++) out[i * k + e] = el[e];
      }
      acc.setNormalized(false).setArray(out);
    }
  }
  let partInfo = [];
  if (spec.rig) {
    const J = completeJoints(spec.rig.joints);
    const skin = computeSkin(prim, { ...spec.rig, height: spec.targetHeight }, J);
    console.log(`[optimize-jungle] skin ${spec.name}: ${JSON.stringify(skin.counts)}`);
    const meshNode = doc.createNode(`tl-quai-${spec.name}-body`).setMesh(mesh);
    mesh.setName(`tl-quai-${spec.name}-body`);
    scene.addChild(meshNode);
    attachSkeleton(doc, scene, meshNode, prim, J, skin, `tl-quai-${spec.name}`);
  } else {
    partInfo = spec.parts?.length ? splitParts(doc, prim, spec.parts) : [];
    const group = doc.createNode(`tl-quai-${spec.name}`);
    scene.addChild(group);
    group.addChild(doc.createNode('body').setMesh(mesh));
    for (const p of partInfo) {
      group.addChild(doc.createNode(p.name).setMesh(doc.createMesh(p.name).addPrimitive(p.prim)).setTranslation(p.pivot));
    }
  }
  await doc.transform(prune(), quantize({ pattern: /^(NORMAL|TEXCOORD|JOINTS|WEIGHTS)(_\d+)?$/ }));
  const outBinary = await io.writeBinary(doc);
  fs.writeFileSync(dst, outBinary);
  const tris = [prim, ...partInfo.map((p) => p.prim)].reduce((s, p) => s + p.getIndices().getCount() / 3, 0);
  return { file: dst, tris, height: '-', width: '-', depth: '-', kb: (outBinary.byteLength / 1024).toFixed(1), bytes: outBinary.byteLength,
    parts: partInfo.map((p) => `${p.name}:${p.tris}`).join(',') || '-', facing: spec.facing, texSize: spec.texSize, ms: Math.round(performance.now() - t0) };
}

async function main() {
  await MeshoptDecoder.ready;
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

  const only = process.env.JUNGLE_ONLY?.split(',');
  let total = 0;
  // Lần lượt từng file (mỗi nguồn ~70 MB / 2M tam giác) để giữ bộ nhớ.
  for (const spec of SPECS.filter((s) => !only || only.includes(s.name))) {
    const r = process.env.JUNGLE_RIG_FROM
      ? await rigFromStatic(io, spec, process.env.JUNGLE_RIG_FROM)
      : await optimizeOne(io, spec);
    total += r.bytes;
    console.log(
      `[optimize-jungle] ${r.file} | tris=${r.tris} | ${r.kb} KB | h=${r.height}m (w=${r.width} d=${r.depth}) | tex=${r.texSize} webp | facing gốc ${r.facing} | parts=${r.parts} (${r.ms}ms)`
    );
    if (global.gc) global.gc();
  }
  console.log(`[optimize-jungle] Tổng: ${(total / (1024 * 1024)).toFixed(2)} MB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
