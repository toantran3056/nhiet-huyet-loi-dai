import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { prune, quantize, reorder } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { bakeBaseColor } from './tamlo-bake.mjs';

/**
 * Task 32: tối ưu 6 cây Tam Lộ từ `docs/models-src/tamlotrangtri/cay-*.glb` (Hunyuan, ~2M tam giác, 3 texture 4096)
 * sang `public/models/tl-cay-*.glb`: 1 mesh + 1 vật liệu + 1 texture webp 512, gốc cây tại (0,0,0), đứng thẳng (+Y),
 * chuẩn hoá chiều cao (bụi: chuẩn hoá theo bề rộng vì mô hình gốc rất bẹt), giản lược meshopt, bake lại base colour.
 *
 * Usage: node --max-old-space-size=8192 tools/optimize-trees.mjs   (TREES_ONLY=thong để làm một file)
 */

const SRC_DIR = 'docs/models-src/tamlotrangtri';
const SPECS = [
  { name: 'thong', src: 'cay-thong.glb', height: 9, targetTris: 1450 },
  { name: 'thong-non', src: 'cay-thong-non.glb', height: 5, targetTris: 1450 },
  { name: 'phong-do', src: 'cay-phong-do.glb', height: 6, targetTris: 1450 },
  { name: 'ngan-hanh', src: 'cay-ngan-hanh.glb', height: 7, targetTris: 1450 },
  { name: 'lieu', src: 'cay-lieu.glb', height: 6, targetTris: 1450 },
  { name: 'bui', src: 'cay-bui.glb', width: 2.2, targetTris: 580, maxTris: 600 },
];
const TEX_SIZE = 512;
const WEBP_QUALITY = 78;
const MAX_BYTES = 250 * 1024;
const POSITION_MANTISSA_BITS = 14;

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function truncMantissa(v, bits) {
  f32[0] = v;
  const drop = 23 - bits;
  u32[0] = ((u32[0] + (1 << (drop - 1))) >>> drop) << drop;
  return f32[0];
}

/** Gốc tại tâm gốc cây (trung bình XZ các đỉnh thấp nhất), đáy y = 0, scale theo chiều cao hoặc bề rộng. */
function normalize(pos, spec) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    mnx = Math.min(mnx, pos[i]); mxx = Math.max(mxx, pos[i]);
    mny = Math.min(mny, pos[i + 1]); mxy = Math.max(mxy, pos[i + 1]);
    mnz = Math.min(mnz, pos[i + 2]); mxz = Math.max(mxz, pos[i + 2]);
  }
  const h = mxy - mny;
  const lowY = mny + Math.max(h * 0.025, 1e-4);
  let sx = 0, sz = 0, n = 0;
  for (let i = 0; i < pos.length; i += 3) {
    if (pos[i + 1] <= lowY) { sx += pos[i]; sz += pos[i + 2]; n++; }
  }
  const cx = n ? sx / n : (mnx + mxx) / 2;
  const cz = n ? sz / n : (mnz + mxz) / 2;
  const scale = spec.height ? spec.height / h : spec.width / Math.max(mxx - mnx, mxz - mnz);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = (pos[i] - cx) * scale;
    pos[i + 1] = (pos[i + 1] - mny) * scale;
    pos[i + 2] = (pos[i + 2] - cz) * scale;
  }
  return scale;
}

/** Gộp đỉnh trùng vị trí (đường nối UV) để giản lược không bị khoá biên. */
function weldByPosition(pos, nrm, idx) {
  const map = new Map();
  const remap = new Uint32Array(pos.length / 3);
  const outPos = [];
  const outNrm = [];
  for (let v = 0; v < remap.length; v++) {
    const key = `${pos[3 * v]},${pos[3 * v + 1]},${pos[3 * v + 2]}`;
    let id = map.get(key);
    if (id === undefined) {
      id = outPos.length / 3;
      map.set(key, id);
      outPos.push(pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]);
      outNrm.push(0, 0, 0);
    }
    remap[v] = id;
    outNrm[3 * id] += nrm[3 * v]; outNrm[3 * id + 1] += nrm[3 * v + 1]; outNrm[3 * id + 2] += nrm[3 * v + 2];
  }
  for (let i = 0; i < outNrm.length; i += 3) {
    const l = Math.hypot(outNrm[i], outNrm[i + 1], outNrm[i + 2]) || 1;
    outNrm[i] /= l; outNrm[i + 1] /= l; outNrm[i + 2] /= l;
  }
  const outIdx = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) outIdx[i] = remap[idx[i]];
  return { pos: Float32Array.from(outPos), nrm: Float32Array.from(outNrm), idx: outIdx };
}

async function optimizeOne(io, spec) {
  const t0 = performance.now();
  const dst = `public/models/tl-cay-${spec.name}.glb`;
  const doc = await io.read(path.join(SRC_DIR, spec.src));
  const root = doc.getRoot();
  const prim = root.listMeshes()[0].listPrimitives()[0];
  const mat = root.listMaterials()[0];
  const posAcc = prim.getAttribute('POSITION');
  const rawPos = Float32Array.from(posAcc.getArray());
  const scale = normalize(rawPos, spec);
  const rawNrm = Float32Array.from(prim.getAttribute('NORMAL').getArray());
  const rawIdx = Uint32Array.from(prim.getIndices().getArray());
  const rawUv = Float32Array.from(prim.getAttribute('TEXCOORD_0').getArray());
  const baseTex = mat.getBaseColorTexture();
  const decoded = await sharp(Buffer.from(baseTex.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const hi = { pos: rawPos, idx: rawIdx, uv: rawUv, tex: { data: decoded.data, width: decoded.info.width, height: decoded.info.height } };

  // Giản lược theo vị trí.
  const w = weldByPosition(rawPos, rawNrm, rawIdx);
  const [simpIdx, err] = MeshoptSimplifier.simplify(w.idx, w.pos, 3, spec.targetTris * 3, 1.0, ['Sparse']);
  // loại đỉnh không dùng
  const used = new Int32Array(w.pos.length / 3).fill(-1);
  let next = 0;
  for (let i = 0; i < simpIdx.length; i++) if (used[simpIdx[i]] < 0) used[simpIdx[i]] = next++;
  const loPos = new Float32Array(next * 3);
  const loNrm = new Float32Array(next * 3);
  for (let v = 0; v < used.length; v++) {
    const u = used[v];
    if (u < 0) continue;
    for (let k = 0; k < 3; k++) { loPos[3 * u + k] = w.pos[3 * v + k]; loNrm[3 * u + k] = w.nrm[3 * v + k]; }
  }
  const loIdx = new Uint32Array(simpIdx.length);
  for (let i = 0; i < simpIdx.length; i++) loIdx[i] = used[simpIdx[i]];
  const triN = loIdx.length / 3;

  const tBake = performance.now();
  const baked = bakeBaseColor(hi, { pos: loPos, idx: loIdx }, TEX_SIZE);
  console.log(`[optimize-trees] ${spec.name}: simplify err=${err.toFixed(4)} tris=${triN}, bake ${((performance.now() - tBake) / 1000).toFixed(1)}s`);
  hi.pos = hi.idx = hi.uv = hi.tex = null;

  // Un-index: mỗi tam giác có góc riêng với UV atlas.
  const corners = loIdx.length;
  const outPos = new Float32Array(corners * 3);
  const outNrm = new Float32Array(corners * 3);
  for (let c = 0; c < corners; c++) {
    const v = loIdx[c];
    for (let k = 0; k < 3; k++) {
      outPos[3 * c + k] = truncMantissa(loPos[3 * v + k], POSITION_MANTISSA_BITS);
      outNrm[3 * c + k] = loNrm[3 * v + k];
    }
  }
  const seq = new Uint32Array(corners);
  for (let c = 0; c < corners; c++) seq[c] = c;

  // Dựng lại document sạch: 1 node/mesh/vật liệu/texture.
  for (const n of root.listNodes()) n.dispose();
  const buffer = root.listBuffers()[0];
  prim.getAttribute('POSITION').setArray(outPos);
  prim.getAttribute('NORMAL').setArray(outNrm);
  prim.getAttribute('TEXCOORD_0').setArray(baked.cornerUV);
  prim.getIndices().setArray(seq);
  void buffer;
  for (const t of [mat.getMetallicRoughnessTexture(), mat.getNormalTexture(), mat.getEmissiveTexture(), mat.getOcclusionTexture()]) t?.dispose();
  mat.setMetallicFactor(0).setRoughnessFactor(0.85).setEmissiveFactor([0, 0, 0]).setName(`tl-cay-${spec.name}`);
  const webp = await sharp(Buffer.from(baked.rgba), { raw: { width: TEX_SIZE, height: TEX_SIZE, channels: 4 } })
    .removeAlpha()
    .webp({ quality: WEBP_QUALITY, effort: 6, smartSubsample: true })
    .toBuffer();
  baseTex.setImage(new Uint8Array(webp)).setMimeType('image/webp').setName('baseColor');
  const mesh = root.listMeshes()[0].setName(`tl-cay-${spec.name}`);
  const scene = root.getDefaultScene() || root.listScenes()[0];
  scene.addChild(doc.createNode(`tl-cay-${spec.name}`).setMesh(mesh));
  doc.createExtension(EXTTextureWebP).setRequired(true);
  await doc.transform(
    prune(),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(NORMAL|TEXCOORD)(_\d+)?$/ }),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });

  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const out = await io.writeBinary(doc);
  fs.writeFileSync(dst, out);

  let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity, mnz = Infinity, mxz = -Infinity, rmax = 0;
  for (let i = 0; i < outPos.length; i += 3) {
    mnx = Math.min(mnx, outPos[i]); mxx = Math.max(mxx, outPos[i]);
    mny = Math.min(mny, outPos[i + 1]); mxy = Math.max(mxy, outPos[i + 1]);
    mnz = Math.min(mnz, outPos[i + 2]); mxz = Math.max(mxz, outPos[i + 2]);
    rmax = Math.max(rmax, Math.hypot(outPos[i], outPos[i + 2]));
  }
  const maxTris = spec.maxTris ?? 1500;
  if (triN > maxTris) throw new Error(`${dst}: ${triN} tris > ${maxTris}`);
  if (out.byteLength > MAX_BYTES) throw new Error(`${dst}: ${out.byteLength} bytes > ${MAX_BYTES}`);
  return {
    file: dst, tris: triN, kb: (out.byteLength / 1024).toFixed(1),
    height: (mxy - mny).toFixed(2), minY: mny.toFixed(3), crownR: rmax.toFixed(2),
    bbox: `${(mxx - mnx).toFixed(2)}x${(mxz - mnz).toFixed(2)}`, scale: scale.toFixed(3),
    s: Math.round((performance.now() - t0) / 1000),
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
  for (const spec of SPECS) {
    if (only && spec.name !== only) continue;
    rows.push(await optimizeOne(io, spec));
    global.gc?.();
  }
  console.table(rows);
}

main().catch((e) => { console.error(e); process.exit(1); });
