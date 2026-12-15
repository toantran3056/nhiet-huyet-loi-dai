// 16aj: re-bake the base colour of a decimated Hunyuan mesh onto a fresh per-triangle atlas.
//
// Hunyuan meshes carry thousands of tiny UV islands. Once a 2M-triangle mesh is decimated to a few thousand
// triangles, most low-poly triangles straddle several islands, so reusing the original UVs smears texels from
// unrelated islands across the surface (garbled colours). Instead each low-poly triangle gets its own cell in a new
// atlas, and every texel takes its colour from the closest point on the original high-poly surface.

const SQRT_EPS = 1e-12;

/** Closest point on triangle (a,b,c) to p (Ericson, Real-Time Collision Detection 5.1.5). Writes barycentrics. */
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
  const v = vb * denom, w = vc * denom;
  out[0] = 1 - v - w; out[1] = v; out[2] = w;
}

function buildGrid(pos, idx, cellCount) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < mnx) mnx = x; if (x > mxx) mxx = x;
    if (y < mny) mny = y; if (y > mxy) mxy = y;
    if (z < mnz) mnz = z; if (z > mxz) mxz = z;
  }
  const ext = Math.max(mxx - mnx, mxy - mny, mxz - mnz);
  const cs = ext / cellCount;
  const nx = Math.max(1, Math.ceil((mxx - mnx) / cs) + 1);
  const ny = Math.max(1, Math.ceil((mxy - mny) / cs) + 1);
  const nz = Math.max(1, Math.ceil((mxz - mnz) / cs) + 1);
  const triCount = idx.length / 3;
  const counts = new Uint32Array(nx * ny * nz + 1);
  const cellRange = (t, cb) => {
    const a = idx[3 * t] * 3, b = idx[3 * t + 1] * 3, c = idx[3 * t + 2] * 3;
    const x0 = Math.floor((Math.min(pos[a], pos[b], pos[c]) - mnx) / cs), x1 = Math.floor((Math.max(pos[a], pos[b], pos[c]) - mnx) / cs);
    const y0 = Math.floor((Math.min(pos[a + 1], pos[b + 1], pos[c + 1]) - mny) / cs), y1 = Math.floor((Math.max(pos[a + 1], pos[b + 1], pos[c + 1]) - mny) / cs);
    const z0 = Math.floor((Math.min(pos[a + 2], pos[b + 2], pos[c + 2]) - mnz) / cs), z1 = Math.floor((Math.max(pos[a + 2], pos[b + 2], pos[c + 2]) - mnz) / cs);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) cb((x * ny + y) * nz + z);
  };
  for (let t = 0; t < triCount; t++) cellRange(t, (c) => { counts[c + 1]++; });
  for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1];
  const items = new Uint32Array(counts[counts.length - 1]);
  const fill = counts.slice(0, counts.length - 1);
  for (let t = 0; t < triCount; t++) cellRange(t, (c) => { items[fill[c]++] = t; });
  return { mnx, mny, mnz, cs, nx, ny, nz, start: counts, items };
}

/**
 * @param hi  { pos: Float32Array, idx: Uint32Array, uv: Float32Array, tex: { data: Uint8Array, width, height } }
 * @param lo  { pos: Float32Array, idx: Uint32Array }  (same coordinate space as hi)
 * @param size atlas size in px
 * @returns { rgba: Uint8Array(size*size*4), cornerUV: Float32Array(triCount*6) }
 */
export function bakeBaseColor(hi, lo, size) {
  const grid = buildGrid(hi.pos, hi.idx, 260);
  const triN = lo.idx.length / 3;
  const cells = Math.ceil(triN / 2);
  const n = Math.ceil(Math.sqrt(cells));
  const cpx = size / n; // cell size in px (fractional ok)
  const pad = 1.5;
  const rgba = new Uint8Array(size * size * 4);
  const cornerUV = new Float32Array(triN * 6);
  const bary = new Float32Array(3);
  const { data: src, width: sw, height: sh } = hi.tex;
  // high-poly face normals for back-face disambiguation
  const hiTri = hi.idx.length / 3;
  const hn = new Float32Array(hiTri * 3);
  for (let t = 0; t < hiTri; t++) {
    const a = hi.idx[3 * t] * 3, b = hi.idx[3 * t + 1] * 3, c = hi.idx[3 * t + 2] * 3;
    const ux = hi.pos[b] - hi.pos[a], uy = hi.pos[b + 1] - hi.pos[a + 1], uz = hi.pos[b + 2] - hi.pos[a + 2];
    const vx = hi.pos[c] - hi.pos[a], vy = hi.pos[c + 1] - hi.pos[a + 1], vz = hi.pos[c + 2] - hi.pos[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    hn[3 * t] = nx / l; hn[3 * t + 1] = ny / l; hn[3 * t + 2] = nz / l;
  }
  const sample = (u, v, o) => {
    // bilinear, wrap
    const x = (u - Math.floor(u)) * sw - 0.5, y = (v - Math.floor(v)) * sh - 0.5;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    for (let ch = 0; ch < 3; ch++) {
      let acc = 0;
      for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) {
        const xx = ((x0 + dx) % sw + sw) % sw, yy = ((y0 + dy) % sh + sh) % sh;
        acc += src[(yy * sw + xx) * 4 + ch] * (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
      }
      rgba[o + ch] = acc;
    }
    rgba[o + 3] = 255;
  };
  const query = (px, py, pz, nX, nY, nZ, o) => {
    const g = grid;
    const cx = Math.floor((px - g.mnx) / g.cs), cy = Math.floor((py - g.mny) / g.cs), cz = Math.floor((pz - g.mnz) / g.cs);
    let best = Infinity, bestT = -1, b0 = 0, b1 = 0, b2 = 0;
    for (let r = 0; r <= 4; r++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || x >= g.nx) continue;
        for (let y = cy - r; y <= cy + r; y++) {
          if (y < 0 || y >= g.ny) continue;
          for (let z = cz - r; z <= cz + r; z++) {
            if (z < 0 || z >= g.nz) continue;
            if (Math.max(Math.abs(x - cx), Math.abs(y - cy), Math.abs(z - cz)) !== r) continue;
            const c = (x * g.ny + y) * g.nz + z;
            for (let k = g.start[c]; k < g.start[c + 1]; k++) {
              const t = g.items[k];
              const a = hi.idx[3 * t] * 3, b = hi.idx[3 * t + 1] * 3, cc = hi.idx[3 * t + 2] * 3;
              closestOnTri(px, py, pz, hi.pos[a], hi.pos[a + 1], hi.pos[a + 2], hi.pos[b], hi.pos[b + 1], hi.pos[b + 2], hi.pos[cc], hi.pos[cc + 1], hi.pos[cc + 2], bary);
              const qx = bary[0] * hi.pos[a] + bary[1] * hi.pos[b] + bary[2] * hi.pos[cc];
              const qy = bary[0] * hi.pos[a + 1] + bary[1] * hi.pos[b + 1] + bary[2] * hi.pos[cc + 1];
              const qz = bary[0] * hi.pos[a + 2] + bary[1] * hi.pos[b + 2] + bary[2] * hi.pos[cc + 2];
              let d = Math.sqrt((qx - px) ** 2 + (qy - py) ** 2 + (qz - pz) ** 2);
              const dot = hn[3 * t] * nX + hn[3 * t + 1] * nY + hn[3 * t + 2] * nZ;
              if (dot < 0.2) d += g.cs * 0.75 * (0.2 - dot); // prefer surfaces facing the same way
              if (d < best) { best = d; bestT = t; b0 = bary[0]; b1 = bary[1]; b2 = bary[2]; }
            }
          }
        }
      }
      if (bestT >= 0 && best < r * g.cs) break;
    }
    if (bestT < 0) { rgba[o] = 128; rgba[o + 1] = 128; rgba[o + 2] = 128; rgba[o + 3] = 255; return; }
    const ia = hi.idx[3 * bestT], ib = hi.idx[3 * bestT + 1], ic = hi.idx[3 * bestT + 2];
    sample(b0 * hi.uv[2 * ia] + b1 * hi.uv[2 * ib] + b2 * hi.uv[2 * ic], b0 * hi.uv[2 * ia + 1] + b1 * hi.uv[2 * ib + 1] + b2 * hi.uv[2 * ic + 1], o);
  };

  for (let t = 0; t < triN; t++) {
    const cell = t >> 1, half = t & 1;
    const ox = (cell % n) * cpx, oy = Math.floor(cell / n) * cpx;
    // pixel-space corners: half 0 = lower-left triangle, half 1 = upper-right triangle, diagonal gap of 2*pad
    const P = half === 0
      ? [ox + pad, oy + pad, ox + cpx - 2 * pad, oy + pad, ox + pad, oy + cpx - 2 * pad]
      : [ox + cpx - pad, oy + cpx - pad, ox + 2 * pad, oy + cpx - pad, ox + cpx - pad, oy + 2 * pad];
    for (let k = 0; k < 3; k++) { cornerUV[6 * t + 2 * k] = P[2 * k] / size; cornerUV[6 * t + 2 * k + 1] = P[2 * k + 1] / size; }
    const ia = lo.idx[3 * t] * 3, ib = lo.idx[3 * t + 1] * 3, ic = lo.idx[3 * t + 2] * 3;
    const ux = lo.pos[ib] - lo.pos[ia], uy = lo.pos[ib + 1] - lo.pos[ia + 1], uz = lo.pos[ib + 2] - lo.pos[ia + 2];
    const vx = lo.pos[ic] - lo.pos[ia], vy = lo.pos[ic + 1] - lo.pos[ia + 1], vz = lo.pos[ic + 2] - lo.pos[ia + 2];
    let fnx = uy * vz - uz * vy, fny = uz * vx - ux * vz, fnz = ux * vy - uy * vx;
    const fl = Math.sqrt(fnx * fnx + fny * fny + fnz * fnz) || 1; fnx /= fl; fny /= fl; fnz /= fl;
    const x0 = Math.max(0, Math.floor(Math.min(P[0], P[2], P[4]) - 1)), x1 = Math.min(size - 1, Math.ceil(Math.max(P[0], P[2], P[4]) + 1));
    const y0 = Math.max(0, Math.floor(Math.min(P[1], P[3], P[5]) - 1)), y1 = Math.min(size - 1, Math.ceil(Math.max(P[1], P[3], P[5]) + 1));
    const d00 = (P[2] - P[0]), d01 = (P[4] - P[0]), d10 = (P[3] - P[1]), d11 = (P[5] - P[1]);
    const det = d00 * d11 - d01 * d10;
    if (Math.abs(det) < SQRT_EPS) continue;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const sx = x + 0.5 - P[0], sy = y + 0.5 - P[1];
        let l1 = (sx * d11 - sy * d01) / det, l2 = (d00 * sy - d10 * sx) / det, l0 = 1 - l1 - l2;
        // conservative: accept texels up to ~1.2px outside, clamped onto the triangle (fills the padding)
        const tol = 1.2 / cpx * 2;
        if (l0 < -tol || l1 < -tol || l2 < -tol) continue;
        // keep the gap between the two halves of a cell clean
        const relX = x + 0.5 - ox, relY = y + 0.5 - oy;
        if (half === 0 ? relX + relY > cpx : relX + relY < cpx) continue;
        if (relX < 0 || relY < 0 || relX > cpx || relY > cpx) continue;
        l0 = Math.max(0, l0); l1 = Math.max(0, l1); l2 = Math.max(0, l2);
        const s = l0 + l1 + l2; l0 /= s; l1 /= s; l2 /= s;
        const px = l0 * lo.pos[ia] + l1 * lo.pos[ib] + l2 * lo.pos[ic];
        const py = l0 * lo.pos[ia + 1] + l1 * lo.pos[ib + 1] + l2 * lo.pos[ic + 1];
        const pz = l0 * lo.pos[ia + 2] + l1 * lo.pos[ib + 2] + l2 * lo.pos[ic + 2];
        query(px, py, pz, fnx, fny, fnz, (y * size + x) * 4);
      }
    }
  }
  return { rgba, cornerUV };
}
