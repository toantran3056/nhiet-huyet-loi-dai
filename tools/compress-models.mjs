// Re-compresses the shipped GLBs: lossy-WebP textures at lower quality, 14-bit position mantissas,
// 8-bit octahedral normals (EXT_meshopt_compression FILTER). Source of truth: docs/models-src/*.glb
// (the previously shipped, larger files). Output: public/models/*.glb. Loader needs no change
// (three's GLTFLoader already decodes EXT_meshopt_compression incl. filters).
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

// Usage: node tools/compress-models.mjs [srcDir]  (default docs/models-src; raw >20MB AI meshes are skipped)
const SRC_DIR = process.argv[2] || 'docs/models-src';
const OUT_DIR = 'public/models';
const POSITION_MANTISSA_BITS = 14; // <= 0.03 mm error on a 1.8 m character
const QUALITY = { baseColor: 58, metallicRoughness: 55, normal: 72, emissive: 80 };

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function truncMantissa(v, bits) {
  f32[0] = v;
  const drop = 23 - bits;
  u32[0] = ((u32[0] + (1 << (drop - 1))) >>> drop) << drop;
  return f32[0];
}

function slotOf(doc, tex) {
  for (const mat of doc.getRoot().listMaterials()) {
    if (mat.getBaseColorTexture() === tex) return 'baseColor';
    if (mat.getMetallicRoughnessTexture() === tex) return 'metallicRoughness';
    if (mat.getNormalTexture() === tex) return 'normal';
    if (mat.getEmissiveTexture() === tex) return 'emissive';
  }
  return 'baseColor';
}

function psnr(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return 10 * Math.log10((255 * 255) / Math.max(1e-9, s / a.length));
}

const rows = [];
for (const file of fs.readdirSync(SRC_DIR).filter((f) => f.endsWith('.glb') && fs.statSync(path.join(SRC_DIR, f)).size < 20 * 1024 * 1024)) {
  const srcPath = path.join(SRC_DIR, file);
  const doc = await io.read(srcPath);
  const root = doc.getRoot();

  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      const arr = pos.getArray();
      for (let i = 0; i < arr.length; i += 1) arr[i] = truncMantissa(arr[i], POSITION_MANTISSA_BITS);
      pos.setArray(arr);
    }
  }

  const texLog = [];
  for (const tex of root.listTextures()) {
    const slot = slotOf(doc, tex);
    const src = Buffer.from(tex.getImage());
    const out = await sharp(src)
      .webp({ quality: QUALITY[slot], effort: 6, smartSubsample: slot === 'baseColor' })
      .toBuffer();
    const a = await sharp(src).raw().toBuffer();
    const b = await sharp(out).raw().toBuffer();
    tex.setImage(new Uint8Array(out));
    tex.setMimeType('image/webp');
    texLog.push(`${slot} ${(src.length / 1024).toFixed(0)}K->${(out.length / 1024).toFixed(0)}K (${psnr(a, b).toFixed(1)} dB)`);
  }

  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  const glb = await io.writeBinary(doc);
  fs.writeFileSync(path.join(OUT_DIR, file), glb);
  rows.push(`${file}: ${fs.statSync(srcPath).size} -> ${glb.length} bytes | ${texLog.join(' | ')}`);
}
console.log(rows.join('\n'));
