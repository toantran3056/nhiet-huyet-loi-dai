// Held weapon optimizer (Kiếm Khách sword, Cung Thủ bow, Ninja short sword) from raw AI meshes.
// Usage:
//   node tools/optimize-sword.mjs --all
//   node tools/optimize-sword.mjs [input.glb] [output.glb] [totalLengthM] [targetTris] [--preset=kiem|cung|ninja]
// Output convention:
//   origin = center of the dark/black hand-grip section (detected by sampling baseColor along Y),
//   weapon length along +Y, cutting edges (swords) facing +/-X with BLADE_EDGE_LOCAL = -X,
//   bow front facing +Z & bowstring on -Z, <= ~12k tris, WebP textures <= 1024, file <= ~0.7 MB.
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { prune, quantize, reorder, simplify, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const PRESETS = {
  kiem: {
    input: 'docs/models-src/vkkiem.glb',
    output: 'public/models/sword-kiem-khach.glb',
    totalLength: 1.46, // ~0.81 x 1.80 m character, uniform scale 1
    targetTris: 12000,
    rotateY90: false,
    handleThin: 0.88,
    searchFracRange: [0.14, 0.42], // excludes bottom red tassel (0..0.14) and blade (>0.42)
    isDarkGripPixel: (r, g, b) => {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const isRed = r > 65 && r > g * 1.4 && r > b * 1.4;
      return lum < 75 && chroma < 42 && !isRed;
    },
    zClusterWindow: 0,
  },
  cung: {
    input: 'docs/models-src/vkcung.glb',
    output: 'public/models/bow-cung-thu.glb',
    totalLength: 1.26, // 1.26 m baked (1.336 m rendered at Cung Thủ bodyScale 1.06)
    targetTris: 11800,
    rotateY90: false,
    handleThin: 0.90,
    preserveString: true,
    searchFracRange: [0.40, 0.60], // central riser handle bar behind the front gem bridge
    isDarkGripPixel: (r, g, b) => {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      return lum < 85 && b >= r && Math.max(r, g, b) < 110;
    },
    zClusterWindow: 0.026,
  },
  ninja: {
    input: 'docs/models-src/vknin.glb',
    output: 'public/models/sword-ninja.glb',
    totalLength: 0.72, // 0.40 x 1.80 m character (0.60-0.75 m short sword target)
    targetTris: 12000,
    rotateY90: true, // raw blade width is along Z (-Z sharp edge); +90 deg Y maps -Z -> -X (BLADE_EDGE_LOCAL)
    handleThin: 0.90,
    searchFracRange: [0.08, 0.34], // between demon pommel and demon crossguard
    isDarkGripPixel: (r, g, b) => {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const isRed = r > 65 && r > g * 1.4 && r > b * 1.4;
      return lum < 75 && chroma < 42 && !isRed;
    },
    zClusterWindow: 0,
  },
  dao: {
    input: 'docs/models-src/vkdao.glb',
    output: 'public/models/dao-dao-khach.glb',
    totalLength: 1.65,
    targetTris: 12000,
    rotateY90: false,
    rotateYNeg90: true, // raw +Z sharp edge -> -X (BLADE_EDGE_LOCAL)
    handleThin: 0.90,
    searchFracRange: [0.08, 0.25],
    isDarkGripPixel: (r, g, b) => {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const isRed = r > 65 && r > g * 1.4 && r > b * 1.4;
      return lum < 75 && chroma < 42 && !isRed;
    },
    zClusterWindow: 0,
  },
  daiphu: {
    input: 'docs/models-src/vkdaiphu.glb',
    output: 'public/models/fan-dai-phu.glb',
    totalLength: 0.72,
    targetTris: 12000,
    rotateY90: false,
    rotateYNeg90: false, // broad fan faces +-Z, slim ribs along +-X
    handleThin: 0.92,
    searchFracRange: [0.10, 0.21],
    isDarkGripPixel: (r, g, b) => b > 40 && b >= r * 1.15,
    zClusterWindow: 0,
  },
  bossto: {
    input: 'docs/models-src/vkbossto.glb',
    output: 'public/models/vk-boss-to.glb',
    totalLength: 1.55, // 1.55 m baked -> 3.10 m rendered at Boss Lớn bodyScale 2.0
    targetTris: 12000,
    rotateY90: false,
    rotateYNeg90: false, // broad crossguard & blade edge along +-X
    handleThin: 0.85,
    searchFracRange: [0.09, 0.22], // dark grip segment between pommel and wide crossguard
    isDarkGripPixel: (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b < 68,
    zClusterWindow: 0,
  },
};

function inferPresetKey(inputPath, outputPath) {
  const s = `${inputPath} ${outputPath}`.toLowerCase();
  if (s.includes('bossto') || s.includes('boss-to')) return 'bossto';
  if (s.includes('daiphu') || s.includes('fan')) return 'daiphu';
  if (s.includes('dao')) return 'dao';
  if (s.includes('cung') || s.includes('bow')) return 'cung';
  if (s.includes('nin') || s.includes('dagger')) return 'ninja';
  return 'kiem';
}

function rotateAttributeY(acc, dir) {
  if (!acc) return;
  const arr = acc.getArray();
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i];
    const z = arr[i + 2];
    if (dir > 0) {
      arr[i] = z;
      arr[i + 2] = -x;
    } else {
      arr[i] = -z;
      arr[i + 2] = x;
    }
  }
  acc.setArray(arr);
}

async function detectGripByBaseColor(prim, mat, preset) {
  const pos = prim.getAttribute('POSITION').getArray();
  const uv = prim.getAttribute('TEXCOORD_0')?.getArray();
  const bcTex = mat?.getBaseColorTexture();
  if (!bcTex || !uv) {
    throw new Error('Missing baseColor texture or TEXCOORD_0 for color-based grip detection.');
  }

  const { data: imgData, info } = await sharp(Buffer.from(bcTex.getImage()))
    .resize(512, 512, { kernel: 'lanczos3' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 1; i < pos.length; i += 3) {
    if (pos[i] < minY) minY = pos[i];
    if (pos[i] > maxY) maxY = pos[i];
  }
  const height = maxY - minY;
  const BINS = 100;
  const totalCount = new Int32Array(BINS);
  const darkCount = new Int32Array(BINS);
  const darkIndices = [];

  for (let i = 0, vi = 0; i < pos.length; i += 3, vi++) {
    const f = (pos[i + 1] - minY) / height;
    const bi = Math.min(BINS - 1, Math.max(0, Math.floor(f * BINS)));
    totalCount[bi]++;
    if (f < preset.searchFracRange[0] || f > preset.searchFracRange[1]) continue;

    const u = ((uv[vi * 2] % 1) + 1) % 1;
    const v = ((uv[vi * 2 + 1] % 1) + 1) % 1;
    const px = Math.min(info.width - 1, Math.floor(u * info.width));
    const py = Math.min(info.height - 1, Math.floor(v * info.height));
    const off = (py * info.width + px) * 4;
    const r = imgData[off];
    const g = imgData[off + 1];
    const b = imgData[off + 2];
    if (preset.isDarkGripPixel(r, g, b)) {
      darkCount[bi]++;
      darkIndices.push(vi);
    }
  }

  // Find longest contiguous Y-bin run where dark ratio >= threshold (handles single-bar or striped wrap).
  const binStart = Math.floor(preset.searchFracRange[0] * BINS);
  const binEnd = Math.ceil(preset.searchFracRange[1] * BINS);
  let bestRun = null;
  for (const minRatio of [0.45, 0.28, 0.18]) {
    let curStart = -1;
    let curScore = 0;
    for (let bi = binStart; bi <= binEnd; bi++) {
      const ratio = totalCount[bi] > 0 ? darkCount[bi] / totalCount[bi] : 0;
      if (ratio >= minRatio) {
        if (curStart < 0) {
          curStart = bi;
          curScore = 0;
        }
        curScore += darkCount[bi];
      } else if (curStart >= 0) {
        if (!bestRun || curScore > bestRun.score) {
          bestRun = { b0: curStart, b1: bi - 1, score: curScore, minRatio };
        }
        curStart = -1;
      }
    }
    if (curStart >= 0 && (!bestRun || curScore > bestRun.score)) {
      bestRun = { b0: curStart, b1: binEnd, score: curScore, minRatio };
    }
    if (bestRun && bestRun.b1 - bestRun.b0 >= 3) break;
  }
  if (!bestRun) {
    throw new Error('Could not detect dark grip region from baseColor texture.');
  }

  const fStart = bestRun.b0 / BINS;
  const fEnd = (bestRun.b1 + 1) / BINS;
  const yLo = minY + fStart * height;
  const yHi = minY + fEnd * height;

  let candidates = [];
  for (const vi of darkIndices) {
    const y = pos[vi * 3 + 1];
    if (y >= yLo && y <= yHi) candidates.push(vi);
  }

  // For curved geometry with an internal cutout (like a bow riser), isolate the densest dark Z bar.
  if (preset.zClusterWindow > 0 && candidates.length > 0) {
    const zHist = new Map();
    for (const vi of candidates) {
      const zb = Math.round(pos[vi * 3 + 2] / 0.01);
      zHist.set(zb, (zHist.get(zb) ?? 0) + 1);
    }
    let peakZb = 0;
    let peakN = -1;
    for (const [zb, cnt] of zHist.entries()) {
      if (cnt > peakN) {
        peakN = cnt;
        peakZb = zb;
      }
    }
    const peakZ = peakZb * 0.01;
    candidates = candidates.filter((vi) => Math.abs(pos[vi * 3 + 2] - peakZ) <= preset.zClusterWindow);
  }

  let sx = 0;
  let sy = 0;
  let sz = 0;
  let minGz = Infinity;
  let maxGz = -Infinity;
  for (const vi of candidates) {
    const x = pos[vi * 3];
    const y = pos[vi * 3 + 1];
    const z = pos[vi * 3 + 2];
    sx += x;
    sy += y;
    sz += z;
    if (z < minGz) minGz = z;
    if (z > maxGz) maxGz = z;
  }
  const n = Math.max(1, candidates.length);
  return {
    minY,
    maxY,
    cx: sx / n,
    gripY: sy / n,
    cz: sz / n,
    fStart,
    fEnd,
    gripFrac: (sy / n - minY) / height,
    minGz,
    maxGz,
    vertCount: candidates.length,
  };
}

const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / Math.max(1e-6, b - a)));
  return t * t * (3 - 2 * t);
};

async function optimizeWeapon({ input, output, totalLength, targetTris, preset }) {
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

  const doc = await io.read(input);
  const root = doc.getRoot();
  const prim = root.listMeshes()[0].listPrimitives()[0];
  const mat = root.listMaterials()[0];
  const srcTris = prim.getIndices().getCount() / 3;

  if (preset.rotateY90) {
    rotateAttributeY(prim.getAttribute('POSITION'), 1);
    rotateAttributeY(prim.getAttribute('NORMAL'), 1);
  } else if (preset.rotateYNeg90) {
    rotateAttributeY(prim.getAttribute('POSITION'), -1);
    rotateAttributeY(prim.getAttribute('NORMAL'), -1);
  }

  const grip = await detectGripByBaseColor(prim, mat, preset);
  const posAcc = prim.getAttribute('POSITION');
  const pos = posAcc.getArray();
  const rawHeight = grip.maxY - grip.minY;
  const scale = totalLength / rawHeight;

  // Radial thinning smoothly localized ONLY to the detected dark grip section (leaves guard/tassel untouched).
  for (let i = 0; i < pos.length; i += 3) {
    const rawX = pos[i];
    const rawY = pos[i + 1];
    const rawZ = pos[i + 2];
    const f = (rawY - grip.minY) / rawHeight;
    const inBand =
      sstep(grip.fStart - 0.015, grip.fStart + 0.005, f) *
      (1 - sstep(grip.fEnd - 0.005, grip.fEnd + 0.015, f));
    const inZ =
      preset.zClusterWindow > 0
        ? 1 - sstep(grip.maxGz - 0.005, grip.maxGz + 0.012, rawZ)
        : 1;
    const thin = 1 - (1 - preset.handleThin) * inBand * inZ;
    pos[i] = (rawX - grip.cx) * scale * thin;
    pos[i + 1] = (rawY - grip.gripY) * scale;
    pos[i + 2] = (rawZ - grip.cz) * scale * thin;
  }
  posAcc.setArray(pos);

  await doc.transform(weld());
  if (preset.preserveString) {
    const pAcc = prim.getAttribute('POSITION');
    const nAcc = prim.getAttribute('NORMAL');
    const uAcc = prim.getAttribute('TEXCOORD_0');
    const iAcc = prim.getIndices();
    const pArr = pAcc.getArray();
    const nArr = nAcc?.getArray();
    const uArr = uAcc?.getArray();
    let idx = iAcc.getArray();
    if (!(idx instanceof Uint32Array)) idx = new Uint32Array(idx);
    const vCount = pArr.length / 3;
    const vLock = new Uint8Array(vCount);
    // Lock sparse cross-section rings along the thin bowstring so simplification preserves it end-to-end.
    for (let s = 0; s <= 12; s++) {
      const targetY = -0.50 + (s / 12) * 1.00;
      let bestMinX = -1, bestMaxX = -1, bestMinZ = -1, bestMaxZ = -1;
      let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
      for (let vi = 0; vi < vCount; vi++) {
        const vx = pArr[vi * 3], vy = pArr[vi * 3 + 1], vz = pArr[vi * 3 + 2];
        if (vz < -0.15 && Math.abs(vx) < 0.015 && Math.abs(vy - targetY) < 0.015) {
          if (vx < minX) { minX = vx; bestMinX = vi; }
          if (vx > maxX) { maxX = vx; bestMaxX = vi; }
          if (vz < minZ) { minZ = vz; bestMinZ = vi; }
          if (vz > maxZ) { maxZ = vz; bestMaxZ = vi; }
        }
      }
      for (const bi of [bestMinX, bestMaxX, bestMinZ, bestMaxZ]) {
        if (bi >= 0) vLock[bi] = 1;
      }
    }
    const stride = 5;
    const attrs = new Float32Array(vCount * stride);
    for (let vi = 0; vi < vCount; vi++) {
      attrs[vi * stride] = nArr ? nArr[vi * 3] : 0;
      attrs[vi * stride + 1] = nArr ? nArr[vi * 3 + 1] : 1;
      attrs[vi * stride + 2] = nArr ? nArr[vi * 3 + 2] : 0;
      attrs[vi * stride + 3] = uArr ? uArr[vi * 2] : 0;
      attrs[vi * stride + 4] = uArr ? uArr[vi * 2 + 1] : 0;
    }
    const [dstIdx] = MeshoptSimplifier.simplifyWithAttributes(
      idx, pArr, 3, attrs, stride, [0.5, 0.5, 0.5, 1.0, 1.0], vLock, targetTris * 3, 0.08, ['Permissive']
    );
    const remap = new Int32Array(vCount).fill(-1);
    let nextIdx = 0;
    for (let k = 0; k < dstIdx.length; k++) {
      if (remap[dstIdx[k]] === -1) remap[dstIdx[k]] = nextIdx++;
    }
    const np = new Float32Array(nextIdx * 3);
    const nn = nArr ? new Float32Array(nextIdx * 3) : null;
    const nu = uArr ? new Float32Array(nextIdx * 2) : null;
    for (let oldV = 0; oldV < vCount; oldV++) {
      const nv = remap[oldV];
      if (nv === -1) continue;
      np.set(pArr.subarray(oldV * 3, oldV * 3 + 3), nv * 3);
      if (nn && nArr) nn.set(nArr.subarray(oldV * 3, oldV * 3 + 3), nv * 3);
      if (nu && uArr) nu.set(uArr.subarray(oldV * 2, oldV * 2 + 2), nv * 2);
    }
    const rIdx = nextIdx <= 65534 ? new Uint16Array(dstIdx.length) : new Uint32Array(dstIdx.length);
    for (let k = 0; k < dstIdx.length; k++) rIdx[k] = remap[dstIdx[k]];
    pAcc.setArray(np);
    if (nAcc && nn) nAcc.setArray(nn);
    if (uAcc && nu) uAcc.setArray(nu);
    iAcc.setArray(rIdx);
  } else {
    // Two passes: a single huge ratio stalls on UV seams.
    for (const target of [Math.max(targetTris * 4, 60000), targetTris]) {
      const cur = prim.getIndices().getCount() / 3;
      if (cur > target) {
        await doc.transform(
          simplify({
            simplifier: MeshoptSimplifier,
            ratio: Math.min(1, target / cur),
            error: 0.05,
            lockBorder: false,
          })
        );
      }
    }
    const postCur = prim.getIndices().getCount() / 3;
    if (postCur > targetTris * 1.15) {
      await doc.transform(
        simplify({
          simplifier: MeshoptSimplifier,
          ratio: Math.min(1, targetTris / postCur),
          error: 0.25,
          lockBorder: false,
        })
      );
    }
  }

  const texSlots = [
    [mat.getBaseColorTexture(), 1024],
    [mat.getMetallicRoughnessTexture(), 1024],
    [mat.getNormalTexture(), 1024],
  ];
  const rawImages = new Map();
  for (const [tex] of texSlots) {
    if (tex) rawImages.set(tex, Buffer.from(tex.getImage()));
  }

  const encodeAndWrite = async (bcSize, auxSize, quality) => {
    for (const [tex, defaultSize] of texSlots) {
      if (!tex) continue;
      const sz = tex === mat.getBaseColorTexture() ? bcSize : auxSize;
      const buf = rawImages.get(tex);
      const out = await sharp(buf)
        .resize(Math.min(defaultSize, sz), Math.min(defaultSize, sz), { kernel: 'lanczos3' })
        .webp({ quality })
        .toBuffer();
      tex.setImage(new Uint8Array(out));
      tex.setMimeType('image/webp');
    }
  };

  await encodeAndWrite(1024, 1024, 85);
  doc.createExtension(EXTTextureWebP).setRequired(true);
  await doc.transform(
    prune(),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(NORMAL|TEXCOORD)(_\d+)?$/ })
  );
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });

  let bin = await io.writeBinary(doc);
  const MAX_BYTES = 700 * 1024;
  for (const [bcSz, auxSz, q] of [
    [1024, 512, 82],
    [1024, 512, 76],
    [768, 512, 74],
    [512, 512, 72],
  ]) {
    if (bin.byteLength <= MAX_BYTES) break;
    await encodeAndWrite(bcSz, auxSz, q);
    bin = await io.writeBinary(doc);
  }

  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, bin);
  const tris = prim.getIndices().getCount() / 3;
  console.log(
    `${path.basename(output)}: ${srcTris} -> ${tris} tris, ${(bin.byteLength / 1024).toFixed(1)} KB (${bin.byteLength} bytes), ` +
      `length=${totalLength.toFixed(2)}m (scale=${scale.toFixed(4)}), ` +
      `gripFrac=${grip.gripFrac.toFixed(4)} [${grip.fStart.toFixed(2)}..${grip.fEnd.toFixed(2)}] (${grip.vertCount} dark verts, cz=${grip.cz.toFixed(4)}), ` +
      `tipY=${((grip.maxY - grip.gripY) * scale).toFixed(3)}, botY=${((grip.minY - grip.gripY) * scale).toFixed(3)}`
  );
}

const args = process.argv.slice(2);
const flagPreset = args.find((a) => a.startsWith('--preset='))?.split('=')[1];
const runAll = args.includes('--all');
const posArgs = args.filter((a) => !a.startsWith('--'));

if (runAll) {
  for (const key of ['kiem', 'cung', 'ninja']) {
    const p = PRESETS[key];
    await optimizeWeapon({ ...p, preset: p });
  }
} else {
  const presetKey = flagPreset || inferPresetKey(posArgs[0] || '', posArgs[1] || '');
  const preset = PRESETS[presetKey] || PRESETS.kiem;
  const input = posArgs[0] || preset.input;
  const output = posArgs[1] || preset.output;
  const totalLength = Number(posArgs[2] || preset.totalLength);
  const targetTris = Number(posArgs[3] || preset.targetTris);
  await optimizeWeapon({ input, output, totalLength, targetTris, preset });
}
