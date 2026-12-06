// One-handed sword (Kiem Khach) from a raw AI mesh.
// Usage: node tools/optimize-sword.mjs [input.glb] [output.glb] [totalLengthM] [targetTris]
// Output convention: origin = grip centre, blade along +Y (pommel at -gripY, tip at +Y), blade width along X
// (cutting edges face +/-X, i.e. BLADE_EDGE_LOCAL = -X), thickness along Z. Positions in metres.
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { prune, quantize, reorder, simplify, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const INPUT = process.argv[2] || 'docs/models-src/vkkiem.glb';
const OUTPUT = process.argv[3] || 'public/models/sword-kiem-khach.glb';
const TOTAL_LENGTH = Number(process.argv[4] || 1.46); // ~0.8 x 1.80 m character, used with a UNIFORM runtime scale of 1
const TARGET_TRIS = Number(process.argv[5] || 12000);
const TEX = 1024;
// Raw-mesh fraction of the total length (from the pommel) where the hand grip is centred.
// Handle centre (not the pommel end) sits at the origin: raw handle spans fractions ~0.06..0.33.
const GRIP_FRACTION = 0.195;
// Radial thinning of the handle (fraction < 0.30 of the length, blended out by 0.34) so it fits inside the closed fist.
const HANDLE_THIN = 0.8;

await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(INPUT);
const root = doc.getRoot();
const prim = root.listMeshes()[0].listPrimitives()[0];
const srcTris = prim.getIndices().getCount() / 3;

const posAcc = prim.getAttribute('POSITION');
const pos = posAcc.getArray();
let minY = Infinity, maxY = -Infinity;
for (let i = 1; i < pos.length; i += 3) { minY = Math.min(minY, pos[i]); maxY = Math.max(maxY, pos[i]); }
const scale = TOTAL_LENGTH / (maxY - minY);
// Axis centre from the grip section (y in [0.05,0.35] of length)
let sx = 0, sz = 0, n = 0;
for (let i = 0; i < pos.length; i += 3) {
  const f = (pos[i + 1] - minY) / (maxY - minY);
  if (f > 0.05 && f < 0.3) { sx += pos[i]; sz += pos[i + 2]; n++; }
}
const cx = sx / n, cz = sz / n;
const gripY = minY + GRIP_FRACTION * (maxY - minY);
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
for (let i = 0; i < pos.length; i += 3) {
  const thin = HANDLE_THIN + (1 - HANDLE_THIN) * sstep(0.30, 0.34, (pos[i + 1] - minY) / (maxY - minY));
  pos[i] = (pos[i] - cx) * scale * thin;
  pos[i + 1] = (pos[i + 1] - gripY) * scale;
  pos[i + 2] = (pos[i + 2] - cz) * scale * thin;
}
posAcc.setArray(pos);

await doc.transform(weld());
// Two passes: a single huge ratio stalls on UV seams.
for (const target of [Math.max(TARGET_TRIS * 4, 60000), TARGET_TRIS]) {
  const cur = prim.getIndices().getCount() / 3;
  await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: Math.min(1, target / cur), error: 0.05, lockBorder: false }));
}

const mat = root.listMaterials()[0];
for (const tex of [mat.getBaseColorTexture(), mat.getMetallicRoughnessTexture(), mat.getNormalTexture()]) {
  if (!tex) continue;
  const out = await sharp(Buffer.from(tex.getImage())).resize(TEX, TEX, { kernel: 'lanczos3' }).webp({ quality: 85 }).toBuffer();
  tex.setImage(new Uint8Array(out));
  tex.setMimeType('image/webp');
}
doc.createExtension(EXTTextureWebP).setRequired(true);
await doc.transform(prune(), reorder({ encoder: MeshoptEncoder, target: 'size' }), quantize({ pattern: /^(NORMAL|TEXCOORD)(_\d+)?$/ }));
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
const bin = await io.writeBinary(doc);
fs.writeFileSync(OUTPUT, bin);
const tris = prim.getIndices().getCount() / 3;
console.log(`sword: ${srcTris} -> ${tris} tris, ${bin.byteLength} bytes, scale ${scale.toFixed(4)}, tip y=${((maxY - gripY) * scale).toFixed(3)}, pommel y=${((minY - gripY) * scale).toFixed(3)}`);
