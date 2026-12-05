import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import {
  EXTMeshoptCompression,
  EXTTextureWebP,
  KHRMeshQuantization,
} from '@gltf-transform/extensions';
import { prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const HEAD_INPUT_GLB = 'docs/concept/views/weapon_head_white_2.glb';
const LEGACY_HEAD_INPUT_GLB = 'docs/concept/views/weapon_head_white.glb';
const HEAD_OUTPUT_GLB = 'public/models/weapon-head.glb';
const HEAD_TARGET_TRIS = 13800;
const MAX_HEAD_TRIS = 15000;
const MAX_HEAD_BYTES = 800 * 1024;

// Raw Y where the cylindrical shaft stub below the socket meets the flared red socket lip on weapon_head_white_2.glb
const NEW_HEAD_SOCKET_CUT_Y = 0.234;
const NEW_HEAD_CUT_MAX_ABS_X = 0.065;
// Target dimensions for the straight spear head (socket bottom -> spear tip, and flame wing span)
const NEW_HEAD_TARGET_HEIGHT = 0.62;
const NEW_HEAD_Z_DEPTH_BOOST = 1.18;

const POMMEL_INPUT_GLB = 'docs/concept/views/weapon_pommel_white.glb';
const POMMEL_OUTPUT_GLB = 'public/models/weapon-pommel.glb';
const POMMEL_TARGET_TRIS = 4000;

const TEX_SIZE = 1024;
const EMISSIVE_TEX_SIZE = 512;
const MAX_TOTAL_BYTES = Math.round(1.5 * 1024 * 1024);

/**
 * Measures the short cylindrical shaft center/radii on `weapon_head_white.glb`
 * (excluding the red tassel on the -X side) so the shaft axis sits cleanly at X=0, Z=0.
 */
function measureHeadShaftAxis(posArray) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < posArray.length; i += 3) {
    const y = posArray[i + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let n = 0;

  for (let i = 0; i < posArray.length; i += 3) {
    const x = posArray[i];
    const y = posArray[i + 1];
    const z = posArray[i + 2];
    if (y >= minY + 0.03 && y <= minY + 0.14 && x > -0.025) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      n++;
    }
  }

  const cx = n > 0 ? (minX + maxX) * 0.5 : 0;
  const cz = n > 0 ? (minZ + maxZ) * 0.5 : 0;
  const rx = n > 0 ? (maxX - minX) * 0.5 : 0.02;
  const rz = n > 0 ? (maxZ - minZ) * 0.5 : 0.02;
  return { minY, maxY, cx, cz, rx, rz };
}

/**
 * Measures the silver spike centerline on `weapon_pommel_white.glb`
 * so the bottom point and central axis sit cleanly at X=0, Y=0, Z=0.
 */
function measurePommelAxis(posArray) {
  let minY = Infinity;
  let maxY = -Infinity;
  let sx = 0;
  let sz = 0;
  let n = 0;
  for (let i = 0; i < posArray.length; i += 3) {
    const x = posArray[i];
    const y = posArray[i + 1];
    const z = posArray[i + 2];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (y >= 0.05 && y <= 0.55) {
      sx += x;
      sz += z;
      n++;
    }
  }
  return {
    minY,
    maxY,
    height: maxY - minY,
    cx: n > 0 ? sx / n : 0,
    cz: n > 0 ? sz / n : 0,
  };
}

/**
 * Applies translation + scale to positions and inverse-transpose scale to normals.
 */
function transformPositionsAndNormals(prim, tx, ty, tz, sx, sy, sz) {
  const posAcc = prim.getAttribute('POSITION');
  const normAcc = prim.getAttribute('NORMAL');
  const pos = posAcc.getArray();
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = (pos[i] + tx) * sx;
    pos[i + 1] = (pos[i + 1] + ty) * sy;
    pos[i + 2] = (pos[i + 2] + tz) * sz;
  }
  posAcc.setArray(pos);

  if (normAcc && (sx !== 1 || sy !== 1 || sz !== 1)) {
    const norm = normAcc.getArray();
    const invX = 1 / sx;
    const invY = 1 / sy;
    const invZ = 1 / sz;
    for (let i = 0; i < norm.length; i += 3) {
      const nx = norm[i] * invX;
      const ny = norm[i + 1] * invY;
      const nz = norm[i + 2] * invZ;
      const len = Math.hypot(nx, ny, nz) || 1;
      norm[i] = nx / len;
      norm[i + 1] = ny / len;
      norm[i + 2] = nz / len;
    }
    normAcc.setArray(norm);
  }
}

/**
 * Remaps primitive vertex attributes so only vertices referenced by `indices` are kept.
 */
function compactPrimitiveAttributes(prim, indices) {
  const posAcc = prim.getAttribute('POSITION');
  const normAcc = prim.getAttribute('NORMAL');
  const uvAcc = prim.getAttribute('TEXCOORD_0');

  const oldPos = posAcc.getArray();
  const oldNorm = normAcc ? normAcc.getArray() : null;
  const oldUv = uvAcc ? uvAcc.getArray() : null;
  const vCount = posAcc.getCount();

  const remap = new Int32Array(vCount).fill(-1);
  let nextIdx = 0;
  for (let i = 0; i < indices.length; i++) {
    const oldV = indices[i];
    if (remap[oldV] === -1) {
      remap[oldV] = nextIdx++;
    }
  }

  const newPos = new Float32Array(nextIdx * 3);
  const newNorm = oldNorm ? new Float32Array(nextIdx * 3) : null;
  const newUv = oldUv ? new Float32Array(nextIdx * 2) : null;

  for (let oldV = 0; oldV < vCount; oldV++) {
    const nv = remap[oldV];
    if (nv === -1) continue;
    newPos[nv * 3 + 0] = oldPos[oldV * 3 + 0];
    newPos[nv * 3 + 1] = oldPos[oldV * 3 + 1];
    newPos[nv * 3 + 2] = oldPos[oldV * 3 + 2];
    if (newNorm && oldNorm) {
      newNorm[nv * 3 + 0] = oldNorm[oldV * 3 + 0];
      newNorm[nv * 3 + 1] = oldNorm[oldV * 3 + 1];
      newNorm[nv * 3 + 2] = oldNorm[oldV * 3 + 2];
    }
    if (newUv && oldUv) {
      newUv[nv * 2 + 0] = oldUv[oldV * 2 + 0];
      newUv[nv * 2 + 1] = oldUv[oldV * 2 + 1];
    }
  }

  const remappedIdx =
    nextIdx <= 65534 ? new Uint16Array(indices.length) : new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    remappedIdx[i] = remap[indices[i]];
  }

  posAcc.setArray(newPos);
  if (normAcc && newNorm) normAcc.setArray(newNorm);
  if (uvAcc && newUv) uvAcc.setArray(newUv);
  prim.getIndices().setArray(remappedIdx);
}

/**
 * Simplifies mesh using meshoptimizer attribute-aware simplification (`Permissive`)
 * so sharp blade edges, engraved grooves, dragon scales/horns, and UV islands stay crisp.
 */
async function simplifyWeaponPrimitive(
  doc,
  prim,
  targetTris,
  lockExtremesY,
  attrWeights = [0.65, 0.65, 0.65, 1.4, 1.4],
  maxError = 0.08
) {
  await doc.transform(weld());

  const posAcc = prim.getAttribute('POSITION');
  const normAcc = prim.getAttribute('NORMAL');
  const uvAcc = prim.getAttribute('TEXCOORD_0');
  const idxAcc = prim.getIndices();

  const pos = posAcc.getArray();
  const norm = normAcc ? normAcc.getArray() : null;
  const uv = uvAcc ? uvAcc.getArray() : null;
  let indices = idxAcc.getArray();
  if (!(indices instanceof Uint32Array)) {
    indices = new Uint32Array(indices);
  }

  const srcTris = indices.length / 3;
  const vCount = pos.length / 3;

  // Build vertex lock mask to keep extreme spear/pommel/wing tips crisp
  let minY = Infinity;
  let maxY = -Infinity;
  let maxAbsX = 0;
  for (let i = 0; i < vCount; i++) {
    const x = Math.abs(pos[i * 3 + 0]);
    const y = pos[i * 3 + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (x > maxAbsX) maxAbsX = x;
  }
  const vertexLock = new Uint8Array(vCount);
  let lockedCount = 0;
  for (let i = 0; i < vCount; i++) {
    const absX = Math.abs(pos[i * 3 + 0]);
    const y = pos[i * 3 + 1];
    if (
      (lockExtremesY.top && y >= maxY - 0.006) ||
      (lockExtremesY.bottom && y <= minY + 0.006) ||
      (lockExtremesY.wings && (absX >= maxAbsX - 0.004 || y <= minY + 0.003))
    ) {
      vertexLock[i] = 1;
      lockedCount++;
    }
  }

  // Attribute buffer: [nx, ny, nz, u, v] weighted to preserve sharp edges & UV seams
  const stride = 5;
  const attrs = new Float32Array(vCount * stride);
  for (let i = 0; i < vCount; i++) {
    attrs[i * stride + 0] = norm ? norm[i * 3 + 0] : 0;
    attrs[i * stride + 1] = norm ? norm[i * 3 + 1] : 1;
    attrs[i * stride + 2] = norm ? norm[i * 3 + 2] : 0;
    attrs[i * stride + 3] = uv ? uv[i * 2 + 0] : 0;
    attrs[i * stride + 4] = uv ? uv[i * 2 + 1] : 0;
  }

  const [dstIndices, err] = MeshoptSimplifier.simplifyWithAttributes(
    indices,
    pos,
    3,
    attrs,
    stride,
    attrWeights,
    lockedCount > 0 ? vertexLock : null,
    targetTris * 3,
    maxError,
    ['Permissive']
  );

  compactPrimitiveAttributes(prim, dstIndices);
  await doc.transform(prune());

  return {
    srcTris,
    dstTris: prim.getIndices().getCount() / 3,
    dstVerts: prim.getAttribute('POSITION').getCount(),
    error: err,
  };
}

/**
 * Encodes PBR textures to 1024x1024 WebP, applying optional gold color modulation
 * and metallicRoughness metalness matching for the pommel.
 */
async function optimizeWeaponTextures(doc, options = {}) {
  const mat = doc.getRoot().listMaterials()[0];
  const texReport = {};

  const bcTex = mat.getBaseColorTexture();
  const mrTex = mat.getMetallicRoughnessTexture();
  const normTex = mat.getNormalTexture();

  let modBcRaw = null;
  if (bcTex) {
    let pipeline = sharp(Buffer.from(bcTex.getImage())).resize(TEX_SIZE, TEX_SIZE, {
      kernel: 'lanczos3',
    });
    if (options.modulate) {
      pipeline = pipeline.modulate(options.modulate);
    }
    if (options.fixPommelGoldMetal) {
      modBcRaw = await pipeline.clone().raw().toBuffer({ resolveWithObject: true });
    }
    const webpBuf = await pipeline.webp({ quality: 88 }).toBuffer();
    bcTex.setImage(new Uint8Array(webpBuf));
    bcTex.setMimeType('image/webp');
    bcTex.setName('baseColor');
    texReport.baseColor = Number((webpBuf.length / 1024).toFixed(1));
  }

  if (mrTex) {
    let mrPipeline = sharp(Buffer.from(mrTex.getImage())).resize(TEX_SIZE, TEX_SIZE, {
      kernel: 'lanczos3',
    });
    if (options.fixPommelGoldMetal && modBcRaw) {
      // Hunyuan 3D marked pommel's gold dragon as dielectric (metal ~0.04) while weapon_head gold is ~0.997.
      // Boost metallic (B channel) on warm gold regions so both meshes reflect identically under PBR lighting.
      const mrRaw = await mrPipeline.raw().toBuffer({ resolveWithObject: true });
      const bData = modBcRaw.data;
      const mData = mrRaw.data;
      const bcCh = modBcRaw.info.channels;
      const mrCh = mrRaw.info.channels;
      const pxCount = mrRaw.info.width * mrRaw.info.height;
      for (let i = 0; i < pxCount; i++) {
        const r = bData[i * bcCh];
        const g = bData[i * bcCh + 1];
        const b = bData[i * bcCh + 2];
        const isWarmGold = r > 70 && r - b > 18 && g > b + 6;
        if (isWarmGold) {
          const mOff = i * mrCh;
          mData[mOff + 2] = Math.max(mData[mOff + 2], 248);
        }
      }
      mrPipeline = sharp(mData, {
        raw: {
          width: mrRaw.info.width,
          height: mrRaw.info.height,
          channels: mrRaw.info.channels,
        },
      });
    }
    const webpBuf = await mrPipeline.webp({ quality: 88 }).toBuffer();
    mrTex.setImage(new Uint8Array(webpBuf));
    mrTex.setMimeType('image/webp');
    mrTex.setName('metallicRoughness');
    texReport.metallicRoughness = Number((webpBuf.length / 1024).toFixed(1));
  }

  if (normTex) {
    const webpBuf = await sharp(Buffer.from(normTex.getImage()))
      .resize(TEX_SIZE, TEX_SIZE, { kernel: 'lanczos3' })
      .webp({ quality: 88 })
      .toBuffer();
    normTex.setImage(new Uint8Array(webpBuf));
    normTex.setMimeType('image/webp');
    normTex.setName('normal');
    texReport.normal = Number((webpBuf.length / 1024).toFixed(1));
  }

  doc.createExtension(EXTTextureWebP).setRequired(true);
  return texReport;
}

/**
 * Measures the flared socket centerline and tip bounds on the straight spear head (`weapon_head_white_2.glb`).
 */
function measureStraightHeadAxes(posArray, yCut) {
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  let sockMinX = Infinity;
  let sockMaxX = -Infinity;
  let sockMinZ = Infinity;
  let sockMaxZ = -Infinity;
  let sockN = 0;

  for (let i = 0; i < posArray.length; i += 3) {
    const x = posArray[i];
    const y = posArray[i + 1];
    const z = posArray[i + 2];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (y >= yCut - 0.015) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    if (y >= yCut + 0.01 && y <= yCut + 0.105 && Math.abs(x) < NEW_HEAD_CUT_MAX_ABS_X) {
      if (x < sockMinX) sockMinX = x;
      if (x > sockMaxX) sockMaxX = x;
      if (z < sockMinZ) sockMinZ = z;
      if (z > sockMaxZ) sockMaxZ = z;
      sockN++;
    }
  }

  let tipXSum = 0;
  let tipZSum = 0;
  let tipN = 0;
  for (let i = 0; i < posArray.length; i += 3) {
    if (posArray[i + 1] >= maxY - 0.012) {
      tipXSum += posArray[i];
      tipZSum += posArray[i + 2];
      tipN++;
    }
  }

  const cx = sockN > 0 ? (sockMinX + sockMaxX) * 0.5 : 0;
  const cz = sockN > 0 ? (sockMinZ + sockMaxZ) * 0.5 : 0;
  return {
    minY,
    maxY,
    heightAboveCut: maxY - yCut,
    wingWidth: maxX - minX,
    cx,
    cz,
    sockRx: sockN > 0 ? (sockMaxX - sockMinX) * 0.5 : 0.05,
    sockRz: sockN > 0 ? (sockMaxZ - sockMinZ) * 0.5 : 0.034,
    tipCx: tipN > 0 ? tipXSum / tipN : cx,
    tipCz: tipN > 0 ? tipZSum / tipN : cz,
  };
}

/**
 * Removes the lower shaft stub below `yCut` (`|x| < maxAbsX`) by plane-clipping crossing
 * triangles cleanly at `y = yCut` and closing the bottom socket opening with a flat cap.
 * Outer flame wing tips (`|x| >= maxAbsX`) are left completely untouched.
 */
function cutShaftBelowSocket(prim, yCut, maxAbsX, capCx, capCz) {
  const posAcc = prim.getAttribute('POSITION');
  const normAcc = prim.getAttribute('NORMAL');
  const uvAcc = prim.getAttribute('TEXCOORD_0');
  const idxAcc = prim.getIndices();

  const oldPos = posAcc.getArray();
  const oldNorm = normAcc ? normAcc.getArray() : null;
  const oldUv = uvAcc ? uvAcc.getArray() : null;
  const oldIdx = idxAcc.getArray();

  const outPos = Array.from(oldPos);
  const outNorm = oldNorm ? Array.from(oldNorm) : null;
  const outUv = oldUv ? Array.from(oldUv) : null;
  const outIdx = [];

  const interpVert = (ia, ib, t) => {
    const nv = outPos.length / 3;
    outPos.push(
      outPos[ia * 3 + 0] + (outPos[ib * 3 + 0] - outPos[ia * 3 + 0]) * t,
      yCut,
      outPos[ia * 3 + 2] + (outPos[ib * 3 + 2] - outPos[ia * 3 + 2]) * t
    );
    if (outNorm) {
      const nx = outNorm[ia * 3 + 0] + (outNorm[ib * 3 + 0] - outNorm[ia * 3 + 0]) * t;
      const ny = outNorm[ia * 3 + 1] + (outNorm[ib * 3 + 1] - outNorm[ia * 3 + 1]) * t;
      const nz = outNorm[ia * 3 + 2] + (outNorm[ib * 3 + 2] - outNorm[ia * 3 + 2]) * t;
      const len = Math.hypot(nx, ny, nz) || 1;
      outNorm.push(nx / len, ny / len, nz / len);
    }
    if (outUv) {
      outUv.push(
        outUv[ia * 2 + 0] + (outUv[ib * 2 + 0] - outUv[ia * 2 + 0]) * t,
        outUv[ia * 2 + 1] + (outUv[ib * 2 + 1] - outUv[ia * 2 + 1]) * t
      );
    }
    return nv;
  };

  const capEdges = [];
  let removedTris = 0;
  let clippedTris = 0;

  for (let t = 0; t < oldIdx.length; t += 3) {
    const i0 = oldIdx[t];
    const i1 = oldIdx[t + 1];
    const i2 = oldIdx[t + 2];

    const maxX = Math.max(
      Math.abs(oldPos[i0 * 3]),
      Math.abs(oldPos[i1 * 3]),
      Math.abs(oldPos[i2 * 3])
    );
    if (maxX >= maxAbsX) {
      outIdx.push(i0, i1, i2);
      continue;
    }

    const y0 = oldPos[i0 * 3 + 1];
    const y1 = oldPos[i1 * 3 + 1];
    const y2 = oldPos[i2 * 3 + 1];
    const k0 = y0 >= yCut;
    const k1 = y1 >= yCut;
    const k2 = y2 >= yCut;
    const count = (k0 ? 1 : 0) + (k1 ? 1 : 0) + (k2 ? 1 : 0);

    if (count === 3) {
      outIdx.push(i0, i1, i2);
    } else if (count === 0) {
      removedTris++;
    } else {
      clippedTris++;
      // Rotate cyclic order so kept vertex/vertices come first while preserving winding
      let a = i0;
      let b = i1;
      let c = i2;
      if (count === 1) {
        if (k1) {
          a = i1;
          b = i2;
          c = i0;
        } else if (k2) {
          a = i2;
          b = i0;
          c = i1;
        }
        const ya = oldPos[a * 3 + 1];
        const yb = oldPos[b * 3 + 1];
        const yc = oldPos[c * 3 + 1];
        const p1 = interpVert(a, b, (yCut - ya) / (yb - ya));
        const p2 = interpVert(a, c, (yCut - ya) / (yc - ya));
        outIdx.push(a, p1, p2);
        capEdges.push([p1, p2]);
      } else {
        // count === 2: find the single dropped vertex and make it `c`
        if (!k0) {
          a = i1;
          b = i2;
          c = i0;
        } else if (!k1) {
          a = i2;
          b = i0;
          c = i1;
        }
        const ya = oldPos[a * 3 + 1];
        const yb = oldPos[b * 3 + 1];
        const yc = oldPos[c * 3 + 1];
        const p1 = interpVert(a, c, (yCut - ya) / (yc - ya));
        const p2 = interpVert(b, c, (yCut - yb) / (yc - yb));
        outIdx.push(a, b, p2, a, p2, p1);
        capEdges.push([p2, p1]);
      }
    }
  }

  // Close socket bottom with a flat triangle fan pointing -Y
  if (capEdges.length > 0) {
    const centerIdx = outPos.length / 3;
    const sampleV = capEdges[0][0];
    outPos.push(capCx, yCut, capCz);
    if (outNorm) outNorm.push(0, -1, 0);
    if (outUv) outUv.push(outUv[sampleV * 2], outUv[sampleV * 2 + 1]);

    for (const [e0, e1] of capEdges) {
      const ax = outPos[e0 * 3] - capCx;
      const az = outPos[e0 * 3 + 2] - capCz;
      const bx = outPos[e1 * 3] - capCx;
      const bz = outPos[e1 * 3 + 2] - capCz;
      // Cross (e0-c) x (e1-c) y-component = az*bx - ax*bz; we want ny < 0 (downward)
      const crossY = az * bx - ax * bz;
      if (crossY <= 0) {
        outIdx.push(centerIdx, e0, e1);
      } else {
        outIdx.push(centerIdx, e1, e0);
      }
    }
  }

  posAcc.setArray(new Float32Array(outPos));
  if (normAcc && outNorm) normAcc.setArray(new Float32Array(outNorm));
  if (uvAcc && outUv) uvAcc.setArray(new Float32Array(outUv));
  idxAcc.setArray(new Uint32Array(outIdx));

  compactPrimitiveAttributes(prim, outIdx);
  return { removedTris, clippedTris, capTris: capEdges.length };
}

/**
 * Generates an emissive WebP texture isolated strictly to the central red diamond gem
 * (`đá đỏ hình thoi ở giữa`) so selective HDR bloom makes only the gem glow gently.
 */
async function buildDiamondGemEmissiveTexture(doc, prim, mat) {
  const bcTex = mat.getBaseColorTexture();
  const uvAcc = prim.getAttribute('TEXCOORD_0');
  if (!bcTex || !uvAcc) return null;

  const size = EMISSIVE_TEX_SIZE;
  const bcRaw = await sharp(Buffer.from(bcTex.getImage()))
    .resize(size, size, { kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pos = prim.getAttribute('POSITION').getArray();
  const uv = uvAcc.getArray();
  const idx = prim.getIndices().getArray();
  const emData = new Uint8Array(size * size * 3);
  const bcCh = bcRaw.info.channels;

  const isGemVertex = (vi) => {
    const x = pos[vi * 3];
    const y = pos[vi * 3 + 1];
    const z = pos[vi * 3 + 2];
    if (Math.abs(x) > 0.036 || y < 0.47 || y > 0.605 || Math.abs(z) < 0.022) return false;
    const u = Math.min(0.9999, Math.max(0, uv[vi * 2]));
    const v = Math.min(0.9999, Math.max(0, uv[vi * 2 + 1]));
    const px = Math.floor(u * size);
    const py = Math.floor(v * size);
    const off = (py * size + px) * bcCh;
    const r = bcRaw.data[off];
    const g = bcRaw.data[off + 1];
    const b = bcRaw.data[off + 2];
    return r > 90 && r > g * 1.9 && r > b * 1.9;
  };

  let gemTriCount = 0;
  let litPixels = 0;

  for (let t = 0; t < idx.length; t += 3) {
    const i0 = idx[t];
    const i1 = idx[t + 1];
    const i2 = idx[t + 2];
    if (!isGemVertex(i0) || !isGemVertex(i1) || !isGemVertex(i2)) continue;
    gemTriCount++;

    const u0 = uv[i0 * 2] * size;
    const v0 = uv[i0 * 2 + 1] * size;
    const u1 = uv[i1 * 2] * size;
    const v1 = uv[i1 * 2 + 1] * size;
    const u2 = uv[i2 * 2] * size;
    const v2 = uv[i2 * 2 + 1] * size;

    const minPx = Math.max(0, Math.floor(Math.min(u0, u1, u2)) - 1);
    const maxPx = Math.min(size - 1, Math.ceil(Math.max(u0, u1, u2)) + 1);
    const minPy = Math.max(0, Math.floor(Math.min(v0, v1, v2)) - 1);
    const maxPy = Math.min(size - 1, Math.ceil(Math.max(v0, v1, v2)) + 1);

    const denom = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2);
    if (Math.abs(denom) < 1e-6) continue;

    for (let py = minPy; py <= maxPy; py++) {
      for (let px = minPx; px <= maxPx; px++) {
        const pu = px + 0.5;
        const pv = py + 0.5;
        const w0 = ((v1 - v2) * (pu - u2) + (u2 - u1) * (pv - v2)) / denom;
        const w1 = ((v2 - v0) * (pu - u2) + (u0 - u2) * (pv - v2)) / denom;
        const w2 = 1 - w0 - w1;
        if (w0 >= -0.05 && w1 >= -0.05 && w2 >= -0.05) {
          const bOff = (py * size + px) * bcCh;
          const r = bcRaw.data[bOff];
          const g = bcRaw.data[bOff + 1];
          const b = bcRaw.data[bOff + 2];
          if (r > 75 && r > g * 1.55 && r > b * 1.55) {
            const eOff = (py * size + px) * 3;
            const facetBoost = 0.72 + 0.28 * Math.min(1, r / 170);
            if (emData[eOff] === 0) litPixels++;
            emData[eOff + 0] = Math.min(255, Math.round(255 * facetBoost));
            emData[eOff + 1] = Math.min(255, Math.round(132 * facetBoost));
            emData[eOff + 2] = Math.min(255, Math.round(108 * facetBoost));
          }
        }
      }
    }
  }

  if (litPixels === 0) return null;

  const webpBuf = await sharp(emData, {
    raw: { width: size, height: size, channels: 3 },
  })
    .webp({ quality: 90 })
    .toBuffer();

  const emTex = doc
    .createTexture('emissive')
    .setImage(new Uint8Array(webpBuf))
    .setMimeType('image/webp');
  mat.setEmissiveTexture(emTex);
  mat.setEmissiveFactor([0.55, 0.14, 0.10]);

  return {
    gemTriCount,
    litPixels,
    emissiveKB: Number((webpBuf.length / 1024).toFixed(1)),
  };
}

/**
 * Measures bounds, wing span, socket center, and representative red/gold/gem RGB from the optimized GLB.
 */
async function measureOptimizedHeadStats(prim, mat) {
  const pos = prim.getAttribute('POSITION').getArray();
  const uv = prim.getAttribute('TEXCOORD_0').getArray();
  const bcRaw = await sharp(Buffer.from(mat.getBaseColorTexture().getImage()))
    .raw()
    .toBuffer({ resolveWithObject: true });

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let sockMinX = Infinity;
  let sockMaxX = -Infinity;
  let sockMinZ = Infinity;
  let sockMaxZ = -Infinity;
  let redR = 0;
  let redG = 0;
  let redB = 0;
  let redN = 0;
  let goldR = 0;
  let goldG = 0;
  let goldB = 0;
  let goldN = 0;

  for (let i = 0; i < pos.length / 3; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;

    if (y >= 0.005 && y <= 0.08 && Math.abs(x) < 0.045) {
      if (x < sockMinX) sockMinX = x;
      if (x > sockMaxX) sockMaxX = x;
      if (z < sockMinZ) sockMinZ = z;
      if (z > sockMaxZ) sockMaxZ = z;
    }

    if (uv) {
      const u = Math.min(0.9999, Math.max(0, uv[i * 2]));
      const v = Math.min(0.9999, Math.max(0, uv[i * 2 + 1]));
      const off =
        (Math.floor(v * bcRaw.info.height) * bcRaw.info.width + Math.floor(u * bcRaw.info.width)) *
        bcRaw.info.channels;
      const r = bcRaw.data[off];
      const g = bcRaw.data[off + 1];
      const b = bcRaw.data[off + 2];

      if (y >= 0.005 && y <= 0.09 && Math.abs(x) < 0.045 && r > 90 && g < 55 && b < 45 && r > g * 1.8) {
        redR += r;
        redG += g;
        redB += b;
        redN++;
      }
      if (y >= 0.12 && y <= 0.40 && Math.abs(x) > 0.05 && r > 130 && g > 85 && r - b > 45) {
        goldR += r;
        goldG += g;
        goldB += b;
        goldN++;
      }
    }
  }

  return {
    bounds: {
      x: [Number(minX.toFixed(4)), Number(maxX.toFixed(4))],
      y: [Number(minY.toFixed(4)), Number(maxY.toFixed(4))],
      z: [Number(minZ.toFixed(4)), Number(maxZ.toFixed(4))],
    },
    lengthFromSocketM: Number(maxY.toFixed(4)),
    totalHeightM: Number((maxY - minY).toFixed(4)),
    wingWidthM: Number((maxX - minX).toFixed(4)),
    depthZM: Number((maxZ - minZ).toFixed(4)),
    socketRxM: Number(((sockMaxX - sockMinX) * 0.5).toFixed(4)),
    socketRzM: Number(((sockMaxZ - sockMinZ) * 0.5).toFixed(4)),
    redSampleRgb:
      redN > 0
        ? [Math.round(redR / redN), Math.round(redG / redN), Math.round(redB / redN)]
        : null,
    goldSampleRgb:
      goldN > 0
        ? [Math.round(goldR / goldN), Math.round(goldG / goldN), Math.round(goldB / goldN)]
        : null,
  };
}

async function compressAndWrite(io, doc, outPath) {
  await doc.transform(
    prune(),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(NORMAL|TEXCOORD)(_\d+)?$/ })
  );
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const bin = await io.writeBinary(doc);
  fs.writeFileSync(outPath, bin);
  return bin.byteLength;
}

function parseCliArgs(argv) {
  let headInput = HEAD_INPUT_GLB;
  let headOutput = HEAD_OUTPUT_GLB;
  let headTargetTris = HEAD_TARGET_TRIS;
  let forcePommel = false;
  let headOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--head-input' && argv[i + 1]) {
      headInput = argv[++i];
    } else if (a.startsWith('--head-input=')) {
      headInput = a.slice('--head-input='.length);
    } else if (a === '--head-output' && argv[i + 1]) {
      headOutput = argv[++i];
    } else if (a.startsWith('--head-output=')) {
      headOutput = a.slice('--head-output='.length);
    } else if (a === '--head-tris' && argv[i + 1]) {
      headTargetTris = Number(argv[++i]) || HEAD_TARGET_TRIS;
    } else if (a === '--head-only') {
      headOnly = true;
    } else if (a === '--all' || a === '--pommel') {
      forcePommel = true;
    }
  }

  const runPommel = !headOnly && (forcePommel || !fs.existsSync(POMMEL_OUTPUT_GLB));
  return { headInput, headOutput, headTargetTris, runPommel };
}

async function optimizeWeapons() {
  const tStart = performance.now();
  const opts = parseCliArgs(process.argv.slice(2));
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;

  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

  // 1. Optimize Weapon Head
  const headDoc = await io.read(opts.headInput);
  const headMesh = headDoc.getRoot().listMeshes()[0];
  const headPrim = headMesh.listPrimitives()[0];
  const headNode = headDoc.getRoot().listNodes().find((n) => n.getMesh() === headMesh);
  if (headNode) headNode.setName('weapon-head');
  headMesh.setName('weapon-head-mesh');

  const isLegacyHead = path.basename(opts.headInput) === path.basename(LEGACY_HEAD_INPUT_GLB);
  let gemReport = null;
  let cutReport = null;

  if (isLegacyHead) {
    const rawHeadPos = headPrim.getAttribute('POSITION').getArray();
    const headAxis = measureHeadShaftAxis(rawHeadPos);
    const headScaleZ = headAxis.rz > 0 ? Math.min(1.22, headAxis.rx / headAxis.rz) : 1.0;
    transformPositionsAndNormals(
      headPrim,
      -headAxis.cx,
      -headAxis.minY,
      -headAxis.cz,
      1.0,
      1.0,
      headScaleZ
    );
  } else {
    const headMat = headDoc.getRoot().listMaterials()[0];
    gemReport = await buildDiamondGemEmissiveTexture(headDoc, headPrim, headMat);

    const rawHeadPos = headPrim.getAttribute('POSITION').getArray();
    const axis = measureStraightHeadAxes(rawHeadPos, NEW_HEAD_SOCKET_CUT_Y);
    cutReport = cutShaftBelowSocket(
      headPrim,
      NEW_HEAD_SOCKET_CUT_Y,
      NEW_HEAD_CUT_MAX_ABS_X,
      axis.cx,
      axis.cz
    );

    const uniformScale = NEW_HEAD_TARGET_HEIGHT / axis.heightAboveCut;
    transformPositionsAndNormals(
      headPrim,
      -axis.cx,
      -NEW_HEAD_SOCKET_CUT_Y,
      -axis.cz,
      uniformScale,
      uniformScale,
      uniformScale * NEW_HEAD_Z_DEPTH_BOOST
    );
  }

  const headSimp = await simplifyWeaponPrimitive(
    headDoc,
    headPrim,
    opts.headTargetTris,
    isLegacyHead ? { top: true, bottom: false } : { top: true, bottom: false, wings: true },
    [0.55, 0.55, 0.55, 1.2, 1.2],
    0.09
  );
  const headTexReport = await optimizeWeaponTextures(headDoc);
  if (gemReport) {
    headTexReport.emissive = gemReport.emissiveKB;
  }
  const headMeasured = await measureOptimizedHeadStats(
    headPrim,
    headDoc.getRoot().listMaterials()[0]
  );
  const headBytes = await compressAndWrite(io, headDoc, opts.headOutput);

  // 2. Optimize Weapon Pommel only when missing or explicitly requested (--all / --pommel)
  let pomSimp = null;
  let pomTexReport = null;
  let pomBytes = fs.existsSync(POMMEL_OUTPUT_GLB) ? fs.statSync(POMMEL_OUTPUT_GLB).size : 0;

  if (opts.runPommel) {
    const pomDoc = await io.read(POMMEL_INPUT_GLB);
    const pomMesh = pomDoc.getRoot().listMeshes()[0];
    const pomPrim = pomMesh.listPrimitives()[0];
    const pomNode = pomDoc.getRoot().listNodes().find((n) => n.getMesh() === pomMesh);
    if (pomNode) pomNode.setName('weapon-pommel');
    pomMesh.setName('weapon-pommel-mesh');

    const rawPomPos = pomPrim.getAttribute('POSITION').getArray();
    const pomAxis = measurePommelAxis(rawPomPos);
    pomSimp = await simplifyWeaponPrimitive(
      pomDoc,
      pomPrim,
      POMMEL_TARGET_TRIS,
      { top: false, bottom: true },
      [0.45, 0.45, 0.45, 1.0, 1.0],
      0.06
    );

    const pomTargetHeight = 0.305;
    const pomScaleY = pomTargetHeight / pomAxis.height;
    const pomScaleX = 0.215;
    const pomScaleZ = 0.85;
    transformPositionsAndNormals(
      pomPrim,
      -pomAxis.cx,
      -pomAxis.minY,
      -pomAxis.cz,
      pomScaleX,
      pomScaleY,
      pomScaleZ
    );

    pomTexReport = await optimizeWeaponTextures(pomDoc, {
      modulate: { brightness: 0.94, saturation: 1.20, hue: -5 },
      fixPommelGoldMetal: true,
    });
    pomBytes = await compressAndWrite(io, pomDoc, POMMEL_OUTPUT_GLB);
  }

  const totalBytes = headBytes + pomBytes;
  const elapsedMs = Math.round(performance.now() - tStart);

  console.log('=== Weapon Optimization Report ===');
  console.log(`Head input: ${opts.headInput} -> ${opts.headOutput}`);
  if (cutReport) console.log('Head shaft cut:', cutReport);
  if (gemReport) console.log('Head gem emissive:', gemReport);
  console.log(
    `Head: ${headSimp.srcTris.toLocaleString()} -> ${headSimp.dstTris.toLocaleString()} tris (${headSimp.dstVerts} verts, err=${headSimp.error.toFixed(5)}) | ${(headBytes / 1024).toFixed(1)} KB`
  );
  console.log('Head measured:', headMeasured);
  console.log('Head WebP KB:', headTexReport);
  if (pomSimp) {
    console.log(
      `Pommel: ${pomSimp.srcTris.toLocaleString()} -> ${pomSimp.dstTris.toLocaleString()} tris (${pomSimp.dstVerts} verts, err=${pomSimp.error.toFixed(5)}) | ${(pomBytes / 1024).toFixed(1)} KB`
    );
    console.log('Pommel WebP KB:', pomTexReport);
  } else {
    console.log(`Pommel: kept existing ${POMMEL_OUTPUT_GLB} (${(pomBytes / 1024).toFixed(1)} KB)`);
  }
  console.log(
    `Total: ${(totalBytes / 1024).toFixed(1)} KB (${(totalBytes / (1024 * 1024)).toFixed(3)} MB) in ${elapsedMs}ms`
  );

  if (headSimp.dstTris > MAX_HEAD_TRIS) {
    throw new Error(`Head exceeds ${MAX_HEAD_TRIS} tris budget: ${headSimp.dstTris}`);
  }
  if (headBytes > MAX_HEAD_BYTES) {
    throw new Error(`Head GLB exceeds ${MAX_HEAD_BYTES / 1024}KB budget: ${(headBytes / 1024).toFixed(1)} KB`);
  }
  if (totalBytes > MAX_TOTAL_BYTES) {
    throw new Error(
      `Combined weapon GLBs exceed 1.5MB budget: ${(totalBytes / (1024 * 1024)).toFixed(3)} MB`
    );
  }
}

optimizeWeapons().catch((err) => {
  console.error(err);
  process.exit(1);
});
