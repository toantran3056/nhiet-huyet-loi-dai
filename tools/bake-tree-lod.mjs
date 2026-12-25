import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { prune, quantize, reorder } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

/**
 * Task 51a-fix: offline LOD baker for the 6 Tam Lộ tree models (`public/models/tl-cay-*.glb` -> `tl-cay-*-xa.glb`).
 *
 * For each model:
 * - Welds coincident positions to restore manifold topology across the per-triangle atlas seams.
 * - Simplifies to 45% (`lod1`) and 30% (`lod2`) of original triangles, preserving outer silhouette.
 * - Packs a fresh 512x512 WebP atlas per level (one square cell per triangle pair, >= 3.5px margin on every edge
 *   and diagonal so bilinear filtering & mipmaps stay clean even if shrunk on mobile/minimal tiers).
 * - For each texel of a new triangle: computes the 3D point on the new surface -> closest point on the original
 *   surface (exact point on triangle, normal-hemisphere biased) -> bilinear sample strictly inside the matched
 *   original triangle (never bleeding across original atlas gaps or neighbor cells).
 * - Runs multi-pass dilation (first inside each triangle's own half-cell, then globally) so gutters have no black gaps.
 * - Bakes smooth vertex normals sampled from the closest point on the original surface (normalized, never flat).
 * - Self-verifies colour accuracy across >= 2000 area-weighted sample points per level (mean channel diff <= 10 sRGB)
 *   and writes atlas preview PNGs to `.agbridge/cmp/bake-<name>.png`.
 *
 * Deterministic output: re-running produces the exact same GLBs.
 * Usage: node tools/bake-tree-lod.mjs   (optional: TREES_ONLY=thong)
 */

const MODELS_DIR = 'public/models';
const CMP_DIR = '.agbridge/cmp';
const SPECS = [
  { name: 'thong' },
  { name: 'thong-non' },
  { name: 'phong-do' },
  { name: 'ngan-hanh' },
  { name: 'lieu' },
  { name: 'bui' },
];
const LOD_SPECS = [
  { name: 'lod1', ratio: 0.45 },
  { name: 'lod2', ratio: 0.30 },
];
const ATLAS_SIZE = 512;
const PAD_PX = 3.5; // >= 3 texels on every outer border and diagonal half-cell boundary
const WEBP_QUALITY = 85;
const TOTAL_MAX_BYTES = 900 * 1024;
const SAMPLE_COUNT = 2400;
const MAX_MEAN_CHANNEL_DIFF = 10.0;
const POSITION_MANTISSA_BITS = 14;

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function truncMantissa(v, bits) {
  f32[0] = v;
  const drop = 23 - bits;
  u32[0] = ((u32[0] + (1 << (drop - 1))) >>> drop) << drop;
  return f32[0];
}

function dequantize(accessor) {
  const arr = accessor.getArray();
  const normalized = accessor.getNormalized();
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i += 1) out[i] = arr[i];
  if (normalized) {
    let div = 1;
    if (arr instanceof Uint16Array) div = 65535;
    else if (arr instanceof Int16Array) div = 32767;
    else if (arr instanceof Uint8Array) div = 255;
    else if (arr instanceof Int8Array) div = 127;
    for (let i = 0; i < out.length; i += 1) out[i] = Math.max(-1, out[i] / div);
  }
  return out;
}

/** Closest point on triangle (a,b,c) to p (Ericson 5.1.5). Writes barycentrics to `out`. */
function closestOnTri(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz, out) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) { out[0] = 1; out[1] = 0; out[2] = 0; return; }
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) { out[0] = 0; out[1] = 1; out[2] = 0; return; }
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); out[0] = 1 - v; out[1] = v; out[2] = 0; return; }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) { out[0] = 0; out[1] = 0; out[2] = 1; return; }
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); out[0] = 1 - w; out[1] = 0; out[2] = w; return; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    out[0] = 0; out[1] = 1 - w; out[2] = w; return;
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  out[0] = 1 - v - w;
  out[1] = v;
  out[2] = w;
}

function buildSpatialGrid(pos, idx, cellCount) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity;
  let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < mnx) mnx = x;
    if (x > mxx) mxx = x;
    if (y < mny) mny = y;
    if (y > mxy) mxy = y;
    if (z < mnz) mnz = z;
    if (z > mxz) mxz = z;
  }
  const ext = Math.max(1e-4, mxx - mnx, mxy - mny, mxz - mnz);
  const cs = ext / cellCount;
  const nx = Math.max(1, Math.ceil((mxx - mnx) / cs) + 1);
  const ny = Math.max(1, Math.ceil((mxy - mny) / cs) + 1);
  const nz = Math.max(1, Math.ceil((mxz - mnz) / cs) + 1);
  const triCount = idx.length / 3;
  const counts = new Uint32Array(nx * ny * nz + 1);
  const visitTriCells = (t, cb) => {
    const a = idx[3 * t] * 3, b = idx[3 * t + 1] * 3, c = idx[3 * t + 2] * 3;
    const x0 = Math.max(0, Math.min(nx - 1, Math.floor((Math.min(pos[a], pos[b], pos[c]) - mnx) / cs)));
    const x1 = Math.max(0, Math.min(nx - 1, Math.floor((Math.max(pos[a], pos[b], pos[c]) - mnx) / cs)));
    const y0 = Math.max(0, Math.min(ny - 1, Math.floor((Math.min(pos[a + 1], pos[b + 1], pos[c + 1]) - mny) / cs)));
    const y1 = Math.max(0, Math.min(ny - 1, Math.floor((Math.max(pos[a + 1], pos[b + 1], pos[c + 1]) - mny) / cs)));
    const z0 = Math.max(0, Math.min(nz - 1, Math.floor((Math.min(pos[a + 2], pos[b + 2], pos[c + 2]) - mnz) / cs)));
    const z1 = Math.max(0, Math.min(nz - 1, Math.floor((Math.max(pos[a + 2], pos[b + 2], pos[c + 2]) - mnz) / cs)));
    for (let x = x0; x <= x1; x += 1) {
      for (let y = y0; y <= y1; y += 1) {
        for (let z = z0; z <= z1; z += 1) {
          cb((x * ny + y) * nz + z);
        }
      }
    }
  };
  for (let t = 0; t < triCount; t += 1) visitTriCells(t, (c) => { counts[c + 1] += 1; });
  for (let i = 1; i < counts.length; i += 1) counts[i] += counts[i - 1];
  const items = new Uint32Array(counts[counts.length - 1]);
  const fill = counts.slice(0, counts.length - 1);
  for (let t = 0; t < triCount; t += 1) visitTriCells(t, (c) => { items[fill[c]++] = t; });
  return { mnx, mny, mnz, cs, nx, ny, nz, start: counts, items };
}

function weldByPosition(pos, nrm, idx) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity;
  let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < mnx) mnx = x;
    if (x > mxx) mxx = x;
    if (y < mny) mny = y;
    if (y > mxy) mxy = y;
    if (z < mnz) mnz = z;
    if (z > mxz) mxz = z;
  }
  const extent = Math.max(1e-4, mxx - mnx, mxy - mny, mxz - mnz);
  const invEps = 1e5 / extent;
  const map = new Map();
  const remap = new Uint32Array(pos.length / 3);
  const outPos = [];
  const outNrm = [];
  for (let v = 0; v < remap.length; v += 1) {
    const x = pos[3 * v], y = pos[3 * v + 1], z = pos[3 * v + 2];
    const key = `${Math.round(x * invEps)},${Math.round(y * invEps)},${Math.round(z * invEps)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = outPos.length / 3;
      map.set(key, id);
      outPos.push(x, y, z);
      outNrm.push(0, 0, 0);
    }
    remap[v] = id;
    outNrm[3 * id] += nrm[3 * v];
    outNrm[3 * id + 1] += nrm[3 * v + 1];
    outNrm[3 * id + 2] += nrm[3 * v + 2];
  }
  for (let i = 0; i < outNrm.length; i += 3) {
    const l = Math.hypot(outNrm[i], outNrm[i + 1], outNrm[i + 2]) || 1;
    outNrm[i] /= l;
    outNrm[i + 1] /= l;
    outNrm[i + 2] /= l;
  }
  const outIdx = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i += 1) outIdx[i] = remap[idx[i]];
  return { pos: Float32Array.from(outPos), nrm: Float32Array.from(outNrm), idx: outIdx };
}

/** Tests whether pixel center `(px, py)` lies inside (or within `tol` px of) triangle `t`'s pixel-space corners. */
function isInPixelTri(px, py, p0x, p0y, p1x, p1y, p2x, p2y, tolPx) {
  const v0x = p1x - p0x, v0y = p1y - p0y;
  const v1x = p2x - p0x, v1y = p2y - p0y;
  const det = v0x * v1y - v1x * v0y;
  if (Math.abs(det) < 1e-8) return false;
  const sx = px - p0x, sy = py - p0y;
  const l1 = (sx * v1y - sy * v1x) / det;
  const l2 = (v0x * sy - v0y * sx) / det;
  const l0 = 1 - l1 - l2;
  const scale = Math.max(Math.hypot(v0x, v0y), Math.hypot(v1x, v1y), 1);
  const eps = tolPx / scale;
  return l0 >= -eps && l1 >= -eps && l2 >= -eps;
}

/** Builds a sampler that reads bilinearly from `hi.tex` WITHOUT bleeding outside the matched original triangle `bestT`. */
function makeTriSafeSampler(hi) {
  const { data: src, width: sw, height: sh } = hi.tex;
  const hiTri = hi.idx.length / 3;
  const triPx = new Float32Array(hiTri * 6);
  const triUvMid = new Float32Array(hiTri * 2);
  for (let t = 0; t < hiTri; t += 1) {
    const i0 = hi.idx[3 * t], i1 = hi.idx[3 * t + 1], i2 = hi.idx[3 * t + 2];
    const u0 = hi.uv[2 * i0], v0 = hi.uv[2 * i0 + 1];
    const u1 = hi.uv[2 * i1], v1 = hi.uv[2 * i1 + 1];
    const u2 = hi.uv[2 * i2], v2 = hi.uv[2 * i2 + 1];
    triPx[6 * t] = u0 * sw;
    triPx[6 * t + 1] = v0 * sh;
    triPx[6 * t + 2] = u1 * sw;
    triPx[6 * t + 3] = v1 * sh;
    triPx[6 * t + 4] = u2 * sw;
    triPx[6 * t + 5] = v2 * sh;
    triUvMid[2 * t] = (u0 + u1 + u2) / 3;
    triUvMid[2 * t + 1] = (v0 + v1 + v2) / 3;
  }

  return function sampleInTri(bestT, u, v, outRgb) {
    const base = 6 * bestT;
    const p0x = triPx[base], p0y = triPx[base + 1];
    const p1x = triPx[base + 2], p1y = triPx[base + 3];
    const p2x = triPx[base + 4], p2y = triPx[base + 5];
    const x = u * sw - 0.5;
    const y = v * sh - 0.5;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;

    let r = 0, g = 0, b = 0, wSum = 0;
    for (let dy = 0; dy <= 1; dy += 1) {
      for (let dx = 0; dx <= 1; dx += 1) {
        const xx = x0 + dx;
        const yy = y0 + dy;
        if (xx < 0 || xx >= sw || yy < 0 || yy >= sh) continue;
        if (!isInPixelTri(xx + 0.5, yy + 0.5, p0x, p0y, p1x, p1y, p2x, p2y, 0.35)) continue;
        const o = (yy * sw + xx) * 4;
        const sr = src[o], sg = src[o + 1], sb = src[o + 2];
        // Skip unfilled black atlas padding pixels if they somehow slip inside the tolerance margin.
        if (sr + sg + sb < 6) continue;
        const w = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
        r += sr * w;
        g += sg * w;
        b += sb * w;
        wSum += w;
      }
    }
    if (wSum > 1e-6) {
      outRgb[0] = r / wSum;
      outRgb[1] = g / wSum;
      outRgb[2] = b / wSum;
      return;
    }
    // Pull strictly toward the original triangle's centroid UV (guaranteed painted interior).
    const mu = triUvMid[2 * bestT], mv = triUvMid[2 * bestT + 1];
    for (const alpha of [0.25, 0.5, 0.75, 1.0]) {
      const su = u + (mu - u) * alpha;
      const sv = v + (mv - v) * alpha;
      const xx = Math.max(0, Math.min(sw - 1, Math.floor(su * sw)));
      const yy = Math.max(0, Math.min(sh - 1, Math.floor(sv * sh)));
      const o = (yy * sw + xx) * 4;
      const sr = src[o], sg = src[o + 1], sb = src[o + 2];
      if (sr + sg + sb >= 6 || alpha === 1.0) {
        outRgb[0] = sr;
        outRgb[1] = sg;
        outRgb[2] = sb;
        return;
      }
    }
  };
}

/** Creates a closest-point query function against the original mesh (with face-normal hemisphere preference). */
function makeSurfaceQuery(hi) {
  const grid = buildSpatialGrid(hi.pos, hi.idx, 18);
  const hiTri = hi.idx.length / 3;
  const hn = new Float32Array(hiTri * 3);
  for (let t = 0; t < hiTri; t += 1) {
    const a = hi.idx[3 * t] * 3, b = hi.idx[3 * t + 1] * 3, c = hi.idx[3 * t + 2] * 3;
    const ux = hi.pos[b] - hi.pos[a], uy = hi.pos[b + 1] - hi.pos[a + 1], uz = hi.pos[b + 2] - hi.pos[a + 2];
    const vx = hi.pos[c] - hi.pos[a], vy = hi.pos[c + 1] - hi.pos[a + 1], vz = hi.pos[c + 2] - hi.pos[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    hn[3 * t] = nx / l;
    hn[3 * t + 1] = ny / l;
    hn[3 * t + 2] = nz / l;
  }
  const bary = new Float32Array(3);
  const seen = new Uint32Array(hiTri);
  let stamp = 0;

  return function query(px, py, pz, nX, nY, nZ, out) {
    stamp += 1;
    const cx = Math.max(0, Math.min(grid.nx - 1, Math.floor((px - grid.mnx) / grid.cs)));
    const cy = Math.max(0, Math.min(grid.ny - 1, Math.floor((py - grid.mny) / grid.cs)));
    const cz = Math.max(0, Math.min(grid.nz - 1, Math.floor((pz - grid.mnz) / grid.cs)));
    let best = Infinity;
    let bestT = -1;
    let b0 = 1, b1 = 0, b2 = 0;
    const maxR = 6;
    for (let r = 0; r <= maxR; r += 1) {
      for (let x = cx - r; x <= cx + r; x += 1) {
        if (x < 0 || x >= grid.nx) continue;
        for (let y = cy - r; y <= cy + r; y += 1) {
          if (y < 0 || y >= grid.ny) continue;
          for (let z = cz - r; z <= cz + r; z += 1) {
            if (z < 0 || z >= grid.nz) continue;
            if (Math.max(Math.abs(x - cx), Math.abs(y - cy), Math.abs(z - cz)) !== r) continue;
            const c = (x * grid.ny + y) * grid.nz + z;
            for (let k = grid.start[c]; k < grid.start[c + 1]; k += 1) {
              const t = grid.items[k];
              if (seen[t] === stamp) continue;
              seen[t] = stamp;
              const a = hi.idx[3 * t] * 3, b = hi.idx[3 * t + 1] * 3, cc = hi.idx[3 * t + 2] * 3;
              closestOnTri(
                px, py, pz,
                hi.pos[a], hi.pos[a + 1], hi.pos[a + 2],
                hi.pos[b], hi.pos[b + 1], hi.pos[b + 2],
                hi.pos[cc], hi.pos[cc + 1], hi.pos[cc + 2],
                bary,
              );
              const qx = bary[0] * hi.pos[a] + bary[1] * hi.pos[b] + bary[2] * hi.pos[cc];
              const qy = bary[0] * hi.pos[a + 1] + bary[1] * hi.pos[b + 1] + bary[2] * hi.pos[cc + 1];
              const qz = bary[0] * hi.pos[a + 2] + bary[1] * hi.pos[b + 2] + bary[2] * hi.pos[cc + 2];
              let d = Math.hypot(qx - px, qy - py, qz - pz);
              const dot = hn[3 * t] * nX + hn[3 * t + 1] * nY + hn[3 * t + 2] * nZ;
              if (dot < 0.2) d += grid.cs * 0.75 * (0.2 - dot);
              if (d < best) {
                best = d;
                bestT = t;
                b0 = bary[0];
                b1 = bary[1];
                b2 = bary[2];
              }
            }
          }
        }
      }
      if (bestT >= 0 && best < r * grid.cs) break;
    }
    if (bestT < 0) {
      for (let t = 0; t < hiTri; t += 1) {
        const a = hi.idx[3 * t] * 3, b = hi.idx[3 * t + 1] * 3, cc = hi.idx[3 * t + 2] * 3;
        closestOnTri(
          px, py, pz,
          hi.pos[a], hi.pos[a + 1], hi.pos[a + 2],
          hi.pos[b], hi.pos[b + 1], hi.pos[b + 2],
          hi.pos[cc], hi.pos[cc + 1], hi.pos[cc + 2],
          bary,
        );
        const qx = bary[0] * hi.pos[a] + bary[1] * hi.pos[b] + bary[2] * hi.pos[cc];
        const qy = bary[0] * hi.pos[a + 1] + bary[1] * hi.pos[b + 1] + bary[2] * hi.pos[cc + 1];
        const qz = bary[0] * hi.pos[a + 2] + bary[1] * hi.pos[b + 2] + bary[2] * hi.pos[cc + 2];
        const d = Math.hypot(qx - px, qy - py, qz - pz);
        if (d < best) {
          best = d;
          bestT = t;
          b0 = bary[0];
          b1 = bary[1];
          b2 = bary[2];
        }
      }
    }
    out.t = bestT;
    out.b0 = b0;
    out.b1 = b1;
    out.b2 = b2;
  };
}

/**
 * Dilates painted atlas colours into unpainted gutter pixels:
 * - First `localPasses` stay strictly inside each triangle's own half-cell so neighbor triangles never bleed across the diagonal.
 * - Remaining passes fill all left-over background pixels globally so high mipmap levels never pick up black.
 */
function dilateAtlas(rgba, owner, size, localPasses = 4, globalPasses = 16) {
  const count = size * size;
  const curOwner = new Int32Array(owner);
  const nextOwner = new Int32Array(owner);
  const nextRgba = new Uint8Array(rgba);

  const runPass = (restrictSameCell) => {
    let changed = 0;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const idx = y * size + x;
        if (curOwner[idx] >= 0) continue;
        let r = 0, g = 0, b = 0, n = 0, pickOwner = -1;
        for (let dy = -1; dy <= 1; dy += 1) {
          const yy = y + dy;
          if (yy < 0 || yy >= size) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const xx = x + dx;
            if (xx < 0 || xx >= size) continue;
            const ni = yy * size + xx;
            const own = curOwner[ni];
            if (own < 0) continue;
            if (restrictSameCell && pickOwner >= 0 && own !== pickOwner) continue;
            if (pickOwner < 0) pickOwner = own;
            const o = ni * 4;
            const w = dx === 0 || dy === 0 ? 2 : 1;
            r += rgba[o] * w;
            g += rgba[o + 1] * w;
            b += rgba[o + 2] * w;
            n += w;
          }
        }
        if (n > 0) {
          const o = idx * 4;
          nextRgba[o] = Math.round(r / n);
          nextRgba[o + 1] = Math.round(g / n);
          nextRgba[o + 2] = Math.round(b / n);
          nextRgba[o + 3] = 255;
          nextOwner[idx] = pickOwner;
          changed += 1;
        }
      }
    }
    rgba.set(nextRgba);
    curOwner.set(nextOwner);
    return changed;
  };

  for (let p = 0; p < localPasses; p += 1) {
    if (runPass(true) === 0) break;
  }
  for (let p = 0; p < globalPasses; p += 1) {
    if (runPass(false) === 0) break;
  }
  // Any still-unpainted pixel (only if an entire atlas was empty) gets alpha=255.
  for (let i = 0; i < count; i += 1) rgba[i * 4 + 3] = 255;
}

function sampleRgbaBilinear(rgba, size, u, v, outRgb) {
  const x = Math.max(0, Math.min(size - 1.0001, u * size - 0.5));
  const y = Math.max(0, Math.min(size - 1.0001, v * size - 0.5));
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(size - 1, x0 + 1), y1 = Math.min(size - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  for (let ch = 0; ch < 3; ch += 1) {
    const c00 = rgba[(y0 * size + x0) * 4 + ch];
    const c10 = rgba[(y0 * size + x1) * 4 + ch];
    const c01 = rgba[(y1 * size + x0) * 4 + ch];
    const c11 = rgba[(y1 * size + x1) * 4 + ch];
    outRgb[ch] = (c00 * (1 - fx) + c10 * fx) * (1 - fy) + (c01 * (1 - fx) + c11 * fx) * fy;
  }
}

/** Deterministic Halton / R2 quasi-random generator inside triangle barycentrics. */
function makeSeededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function bakeLevel(hi, loPos, loNrmWelded, loIdx, query, sampleInTri, size) {
  const triN = loIdx.length / 3;
  const cells = Math.ceil(triN / 2);
  const n = Math.ceil(Math.sqrt(cells));
  const cpx = size / n;
  const diagShift = PAD_PX * Math.SQRT2;
  const rgba = new Uint8Array(size * size * 4);
  const owner = new Int32Array(size * size).fill(-1);
  const cornerUV = new Float32Array(triN * 6);
  const hit = { t: 0, b0: 1, b1: 0, b2: 0 };
  const rgb = new Float32Array(3);

  // Paint each triangle into its own half-cell with >= PAD_PX margin on every edge and diagonal.
  for (let t = 0; t < triN; t += 1) {
    const cell = t >> 1;
    const half = t & 1;
    const ox = (cell % n) * cpx;
    const oy = Math.floor(cell / n) * cpx;
    const P = half === 0
      ? [
          ox + PAD_PX, oy + PAD_PX,
          ox + cpx - PAD_PX - diagShift, oy + PAD_PX,
          ox + PAD_PX, oy + cpx - PAD_PX - diagShift,
        ]
      : [
          ox + cpx - PAD_PX, oy + cpx - PAD_PX,
          ox + PAD_PX + diagShift, oy + cpx - PAD_PX,
          ox + cpx - PAD_PX, oy + PAD_PX + diagShift,
        ];
    for (let k = 0; k < 3; k += 1) {
      cornerUV[6 * t + 2 * k] = P[2 * k] / size;
      cornerUV[6 * t + 2 * k + 1] = P[2 * k + 1] / size;
    }

    const ia = loIdx[3 * t] * 3, ib = loIdx[3 * t + 1] * 3, ic = loIdx[3 * t + 2] * 3;
    const ax = loPos[ia], ay = loPos[ia + 1], az = loPos[ia + 2];
    const bx = loPos[ib], by = loPos[ib + 1], bz = loPos[ib + 2];
    const cx = loPos[ic], cy = loPos[ic + 1], cz = loPos[ic + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let fnx = uy * vz - uz * vy, fny = uz * vx - ux * vz, fnz = ux * vy - uy * vx;
    const fl = Math.hypot(fnx, fny, fnz) || 1;
    fnx /= fl;
    fny /= fl;
    fnz /= fl;

    const d00 = P[2] - P[0], d01 = P[4] - P[0];
    const d10 = P[3] - P[1], d11 = P[5] - P[1];
    const det = d00 * d11 - d01 * d10;
    if (Math.abs(det) < 1e-10) continue;

    const x0 = Math.max(0, Math.floor(Math.min(P[0], P[2], P[4]) - 1));
    const x1 = Math.min(size - 1, Math.ceil(Math.max(P[0], P[2], P[4]) + 1));
    const y0 = Math.max(0, Math.floor(Math.min(P[1], P[3], P[5]) - 1));
    const y1 = Math.min(size - 1, Math.ceil(Math.max(P[1], P[3], P[5]) + 1));
    const edgePx = Math.max(1, Math.hypot(d00, d10));
    const tol = 0.75 / edgePx;

    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const sx = x + 0.5 - P[0];
        const sy = y + 0.5 - P[1];
        let l1 = (sx * d11 - sy * d01) / det;
        let l2 = (d00 * sy - d10 * sx) / det;
        let l0 = 1 - l1 - l2;
        if (l0 < -tol || l1 < -tol || l2 < -tol) continue;
        // Clamp to triangle edge for the tiny border ring so border pixels carry exact edge colour.
        l0 = Math.max(0, l0);
        l1 = Math.max(0, l1);
        l2 = Math.max(0, l2);
        const s = l0 + l1 + l2;
        l0 /= s;
        l1 /= s;
        l2 /= s;

        const pIdx = y * size + x;
        if (owner[pIdx] >= 0) continue;
        const px = l0 * ax + l1 * bx + l2 * cx;
        const py = l0 * ay + l1 * by + l2 * cy;
        const pz = l0 * az + l1 * bz + l2 * cz;
        query(px, py, pz, fnx, fny, fnz, hit);
        const o0 = hi.idx[3 * hit.t], o1 = hi.idx[3 * hit.t + 1], o2 = hi.idx[3 * hit.t + 2];
        const hu = hit.b0 * hi.uv[2 * o0] + hit.b1 * hi.uv[2 * o1] + hit.b2 * hi.uv[2 * o2];
        const hv = hit.b0 * hi.uv[2 * o0 + 1] + hit.b1 * hi.uv[2 * o1 + 1] + hit.b2 * hi.uv[2 * o2 + 1];
        sampleInTri(hit.t, hu, hv, rgb);
        const o = pIdx * 4;
        rgba[o] = Math.max(0, Math.min(255, Math.round(rgb[0])));
        rgba[o + 1] = Math.max(0, Math.min(255, Math.round(rgb[1])));
        rgba[o + 2] = Math.max(0, Math.min(255, Math.round(rgb[2])));
        rgba[o + 3] = 255;
        owner[pIdx] = t;
      }
    }
  }

  // Dilate colours outward from every painted triangle so gutters & mipmaps never show black seams.
  dilateAtlas(rgba, owner, size, 4, 160);

  // Build un-indexed vertex buffers with smooth vertex normals sampled from the closest point on the original surface.
  const corners = loIdx.length;
  const outPos = new Float32Array(corners * 3);
  const outNrm = new Float32Array(corners * 3);
  for (let c = 0; c < corners; c += 1) {
    const v = loIdx[c];
    const px = loPos[3 * v], py = loPos[3 * v + 1], pz = loPos[3 * v + 2];
    const wnX = loNrmWelded[3 * v], wnY = loNrmWelded[3 * v + 1], wnZ = loNrmWelded[3 * v + 2];
    query(px, py, pz, wnX, wnY, wnZ, hit);
    const o0 = hi.idx[3 * hit.t], o1 = hi.idx[3 * hit.t + 1], o2 = hi.idx[3 * hit.t + 2];
    let nx = hit.b0 * hi.nrm[3 * o0] + hit.b1 * hi.nrm[3 * o1] + hit.b2 * hi.nrm[3 * o2];
    let ny = hit.b0 * hi.nrm[3 * o0 + 1] + hit.b1 * hi.nrm[3 * o1 + 1] + hit.b2 * hi.nrm[3 * o2 + 1];
    let nz = hit.b0 * hi.nrm[3 * o0 + 2] + hit.b1 * hi.nrm[3 * o1 + 2] + hit.b2 * hi.nrm[3 * o2 + 2];
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 1e-4) {
      nx /= nl;
      ny /= nl;
      nz /= nl;
    } else {
      nx = wnX;
      ny = wnY;
      nz = wnZ;
    }
    outPos[3 * c] = truncMantissa(px, POSITION_MANTISSA_BITS);
    outPos[3 * c + 1] = truncMantissa(py, POSITION_MANTISSA_BITS);
    outPos[3 * c + 2] = truncMantissa(pz, POSITION_MANTISSA_BITS);
    outNrm[3 * c] = nx;
    outNrm[3 * c + 1] = ny;
    outNrm[3 * c + 2] = nz;
  }

  // Self-verify baked colour accuracy at SAMPLE_COUNT deterministic area-weighted points.
  const areas = new Float64Array(triN);
  let totalArea = 0;
  for (let t = 0; t < triN; t += 1) {
    const ia = loIdx[3 * t] * 3, ib = loIdx[3 * t + 1] * 3, ic = loIdx[3 * t + 2] * 3;
    const ux = loPos[ib] - loPos[ia], uy = loPos[ib + 1] - loPos[ia + 1], uz = loPos[ib + 2] - loPos[ia + 2];
    const vx = loPos[ic] - loPos[ia], vy = loPos[ic + 1] - loPos[ia + 1], vz = loPos[ic + 2] - loPos[ia + 2];
    const a = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    totalArea += a;
    areas[t] = totalArea;
  }
  const rng = makeSeededRng(20261251 + triN);
  const bakedRgb = new Float32Array(3);
  let diffSum = 0;
  for (let s = 0; s < SAMPLE_COUNT; s += 1) {
    const pick = rng() * totalArea;
    let lo = 0, hiI = triN - 1;
    while (lo < hiI) {
      const mid = (lo + hiI) >> 1;
      if (areas[mid] < pick) lo = mid + 1;
      else hiI = mid;
    }
    const t = lo;
    let r1 = rng(), r2 = rng();
    if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
    const l0 = 1 - r1 - r2, l1 = r1, l2 = r2;
    const ia = loIdx[3 * t] * 3, ib = loIdx[3 * t + 1] * 3, ic = loIdx[3 * t + 2] * 3;
    const px = l0 * loPos[ia] + l1 * loPos[ib] + l2 * loPos[ic];
    const py = l0 * loPos[ia + 1] + l1 * loPos[ib + 1] + l2 * loPos[ic + 1];
    const pz = l0 * loPos[ia + 2] + l1 * loPos[ib + 2] + l2 * loPos[ic + 2];
    const ux = loPos[ib] - loPos[ia], uy = loPos[ib + 1] - loPos[ia + 1], uz = loPos[ib + 2] - loPos[ia + 2];
    const vx = loPos[ic] - loPos[ia], vy = loPos[ic + 1] - loPos[ia + 1], vz = loPos[ic + 2] - loPos[ia + 2];
    let fnx = uy * vz - uz * vy, fny = uz * vx - ux * vz, fnz = ux * vy - uy * vx;
    const fl = Math.hypot(fnx, fny, fnz) || 1;
    fnx /= fl;
    fny /= fl;
    fnz /= fl;

    const bu = l0 * cornerUV[6 * t] + l1 * cornerUV[6 * t + 2] + l2 * cornerUV[6 * t + 4];
    const bv = l0 * cornerUV[6 * t + 1] + l1 * cornerUV[6 * t + 3] + l2 * cornerUV[6 * t + 5];
    sampleRgbaBilinear(rgba, size, bu, bv, bakedRgb);

    query(px, py, pz, fnx, fny, fnz, hit);
    const o0 = hi.idx[3 * hit.t], o1 = hi.idx[3 * hit.t + 1], o2 = hi.idx[3 * hit.t + 2];
    const hu = hit.b0 * hi.uv[2 * o0] + hit.b1 * hi.uv[2 * o1] + hit.b2 * hi.uv[2 * o2];
    const hv = hit.b0 * hi.uv[2 * o0 + 1] + hit.b1 * hi.uv[2 * o1 + 1] + hit.b2 * hi.uv[2 * o2 + 1];
    sampleInTri(hit.t, hu, hv, rgb);
    diffSum += (Math.abs(bakedRgb[0] - rgb[0]) + Math.abs(bakedRgb[1] - rgb[1]) + Math.abs(bakedRgb[2] - rgb[2])) / 3;
  }
  const meanDiff = diffSum / SAMPLE_COUNT;

  const seq = new Uint32Array(corners);
  for (let c = 0; c < corners; c += 1) seq[c] = c;
  return { pos: outPos, nrm: outNrm, uv: cornerUV, idx: seq, rgba, tris: triN, meanDiff, cpx };
}

async function bakeOne(io, spec) {
  const t0 = performance.now();
  const srcPath = path.join(MODELS_DIR, `tl-cay-${spec.name}.glb`);
  const dstPath = path.join(MODELS_DIR, `tl-cay-${spec.name}-xa.glb`);
  const srcDoc = await io.read(srcPath);
  const srcRoot = srcDoc.getRoot();
  const srcPrim = srcRoot.listMeshes()[0].listPrimitives()[0];
  const srcMat = srcRoot.listMaterials()[0];
  const rawPos = dequantize(srcPrim.getAttribute('POSITION'));
  const rawNrm = dequantize(srcPrim.getAttribute('NORMAL'));
  const rawUv = dequantize(srcPrim.getAttribute('TEXCOORD_0'));
  const rawIdx = Uint32Array.from(srcPrim.getIndices().getArray());
  const origTris = rawIdx.length / 3;

  const baseTex = srcMat.getBaseColorTexture();
  const decoded = await sharp(Buffer.from(baseTex.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const hi = {
    pos: rawPos,
    nrm: rawNrm,
    uv: rawUv,
    idx: rawIdx,
    tex: { data: decoded.data, width: decoded.info.width, height: decoded.info.height },
  };
  const query = makeSurfaceQuery(hi);
  const sampleInTri = makeTriSafeSampler(hi);

  const w = weldByPosition(rawPos, rawNrm, rawIdx);
  const bakedLevels = [];
  for (const lod of LOD_SPECS) {
    const targetTris = Math.max(12, Math.floor(origTris * lod.ratio));
    const [simpIdx, err] = MeshoptSimplifier.simplify(w.idx, w.pos, 3, targetTris * 3, 1.0, ['Sparse']);
    // Compact unused vertices for cleaner normal query.
    const used = new Int32Array(w.pos.length / 3).fill(-1);
    let next = 0;
    for (let i = 0; i < simpIdx.length; i += 1) {
      if (used[simpIdx[i]] < 0) used[simpIdx[i]] = next++;
    }
    const loPos = new Float32Array(next * 3);
    const loNrmW = new Float32Array(next * 3);
    for (let v = 0; v < used.length; v += 1) {
      const u = used[v];
      if (u < 0) continue;
      for (let k = 0; k < 3; k += 1) {
        loPos[3 * u + k] = w.pos[3 * v + k];
        loNrmW[3 * u + k] = w.nrm[3 * v + k];
      }
    }
    const loIdx = new Uint32Array(simpIdx.length);
    for (let i = 0; i < simpIdx.length; i += 1) loIdx[i] = used[simpIdx[i]];
    const baked = bakeLevel(hi, loPos, loNrmW, loIdx, query, sampleInTri, ATLAS_SIZE);
    bakedLevels.push({ ...baked, name: lod.name, ratio: lod.ratio, err });
  }

  // Export side-by-side atlas preview PNG (`lod1 | lod2`) to `.agbridge/cmp/bake-<name>.png`.
  fs.mkdirSync(CMP_DIR, { recursive: true });
  const sideBySide = new Uint8Array(ATLAS_SIZE * 2 * ATLAS_SIZE * 4);
  for (let y = 0; y < ATLAS_SIZE; y += 1) {
    const srcOff = y * ATLAS_SIZE * 4;
    const dstOff = y * ATLAS_SIZE * 2 * 4;
    sideBySide.set(bakedLevels[0].rgba.subarray(srcOff, srcOff + ATLAS_SIZE * 4), dstOff);
    sideBySide.set(bakedLevels[1].rgba.subarray(srcOff, srcOff + ATLAS_SIZE * 4), dstOff + ATLAS_SIZE * 4);
  }
  await sharp(Buffer.from(sideBySide), { raw: { width: ATLAS_SIZE * 2, height: ATLAS_SIZE, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toFile(path.join(CMP_DIR, `bake-${spec.name}.png`));

  // Build clean 2-mesh output GLB (`lod1`, `lod2`) compressed with meshopt + WebP just like optimize-trees.mjs.
  const outDoc = await io.read(srcPath);
  const outRoot = outDoc.getRoot();
  for (const node of outRoot.listNodes()) node.dispose();
  for (const mesh of outRoot.listMeshes()) mesh.dispose();
  for (const mat of outRoot.listMaterials()) mat.dispose();
  for (const tex of outRoot.listTextures()) tex.dispose();
  const buffer = outRoot.listBuffers()[0] || outDoc.createBuffer();
  const scene = outRoot.getDefaultScene() || outRoot.listScenes()[0];

  for (const baked of bakedLevels) {
    const webp = await sharp(Buffer.from(baked.rgba), { raw: { width: ATLAS_SIZE, height: ATLAS_SIZE, channels: 4 } })
      .removeAlpha()
      .webp({ quality: WEBP_QUALITY, effort: 6, smartSubsample: true })
      .toBuffer();
    const tex = outDoc.createTexture(`baseColor-${baked.name}`)
      .setImage(new Uint8Array(webp))
      .setMimeType('image/webp');
    const mat = outDoc.createMaterial(`tl-cay-${spec.name}-${baked.name}`)
      .setBaseColorTexture(tex)
      .setMetallicFactor(0)
      .setRoughnessFactor(0.85)
      .setEmissiveFactor([0, 0, 0]);
    const prim = outDoc.createPrimitive()
      .setAttribute('POSITION', outDoc.createAccessor().setType('VEC3').setArray(baked.pos).setBuffer(buffer))
      .setAttribute('NORMAL', outDoc.createAccessor().setType('VEC3').setArray(baked.nrm).setBuffer(buffer))
      .setAttribute('TEXCOORD_0', outDoc.createAccessor().setType('VEC2').setArray(baked.uv).setBuffer(buffer))
      .setIndices(outDoc.createAccessor().setType('SCALAR').setArray(baked.idx).setBuffer(buffer))
      .setMaterial(mat);
    const mesh = outDoc.createMesh(baked.name).addPrimitive(prim);
    scene.addChild(outDoc.createNode(baked.name).setMesh(mesh));
  }

  outDoc.createExtension(EXTTextureWebP).setRequired(true);
  await outDoc.transform(
    prune(),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(NORMAL|TEXCOORD)(_\d+)?$/ }),
  );
  outDoc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });

  const outBytes = await io.writeBinary(outDoc);
  fs.writeFileSync(dstPath, outBytes);

  const l1 = bakedLevels[0];
  const l2 = bakedLevels[1];
  if (l1.meanDiff > MAX_MEAN_CHANNEL_DIFF || l2.meanDiff > MAX_MEAN_CHANNEL_DIFF) {
    throw new Error(`${spec.name}: mean colour diff too high (lod1=${l1.meanDiff.toFixed(2)}, lod2=${l2.meanDiff.toFixed(2)} > ${MAX_MEAN_CHANNEL_DIFF})`);
  }
  return {
    name: spec.name,
    bytes: outBytes.byteLength,
    kb: (outBytes.byteLength / 1024).toFixed(1),
    lod0: origTris,
    lod1: `${l1.tris} (${((l1.tris / origTris) * 100).toFixed(1)}%)`,
    lod2: `${l2.tris} (${((l2.tris / origTris) * 100).toFixed(1)}%)`,
    cpx: `${l1.cpx.toFixed(1)}/${l2.cpx.toFixed(1)}`,
    err: `${l1.err.toFixed(3)}/${l2.err.toFixed(3)}`,
    diff: `${l1.meanDiff.toFixed(2)}/${l2.meanDiff.toFixed(2)}`,
    s: ((performance.now() - t0) / 1000).toFixed(1),
  };
}

async function main() {
  await MeshoptDecoder.ready;
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  const only = process.env.TREES_ONLY;
  const rows = [];
  let totalBytes = 0;
  for (const spec of SPECS) {
    if (only && spec.name !== only) continue;
    const row = await bakeOne(io, spec);
    rows.push(row);
    totalBytes += row.bytes;
  }
  console.table(rows.map(({ bytes: _b, ...rest }) => rest));
  console.log(`[bake-tree-lod] Total ${rows.length} file(s): ${(totalBytes / 1024).toFixed(1)} KB (limit ${(TOTAL_MAX_BYTES / 1024).toFixed(0)} KB)`);
  if (!only && totalBytes > TOTAL_MAX_BYTES) {
    throw new Error(`Total size ${totalBytes} bytes exceeds ${TOTAL_MAX_BYTES} bytes`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
