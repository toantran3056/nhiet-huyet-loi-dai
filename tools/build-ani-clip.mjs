// Builds a character skill clip from a converted .ani (Biped) source, including the held-weapon direction track.
//
// Thiết Thương F1 Phong Lôi (72 ticks = 1.5s real at game speed 0.8, so the source plays at ~native speed: sweep, overhead,
// spear driven tip-down into the ground by tick 28, held while the tick-66 lightning hits, then a quick recovery):
//   python tools/ani2fbx.py MMO0331.ani docs/anims/newchar/thiet/MMO0331_mixamo.fbx --mixamo-names
//   node tools/build-ani-clip.mjs --fbx docs/anims/newchar/thiet/MMO0331_mixamo.fbx --ani MMO0331.ani \
//     --rig public/models/thiet-thuong.glb --name phongLoi --ticks 72 \
//     --knots "[[0,0],[10,0.20],[22,0.45],[28,0.55],[64,1.10],[72,1.50]]" --blade y --out public/anims/thietThuong-phongLoi.json
//
// The FBX comes from `python tools/ani2fbx.py X.ani X_mixamo.fbx --mixamo-names`. The weapon track
// (tools/ani-weapon-track.py) is sampled through the same warp knots and stored as meta.weaponDir.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { retargetMixamoFbxBuffer, loadTargetRigFromGlb } from './retarget-mixamo.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const fbx = opt('fbx');
const ani = opt('ani');
const out = opt('out');
const name = opt('name');
if (!fbx || !out || !name) {
  console.error('usage: --fbx X.fbx --out clip.json --name animName [--ani X.ani] [--rig rig.glb] [--ticks N] [--knots JSON]');
  process.exit(1);
}
const rigPath = opt('rig', 'public/models/thiet-thuong.glb');
const ticks = Number(opt('ticks', '150'));
const knots = JSON.parse(opt('knots', '[]'));

const rig = await loadTargetRigFromGlb(rigPath);
const b = fs.readFileSync(fbx);
const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const res = retargetMixamoFbxBuffer(ab, rig, {
  name,
  fps: 30,
  skipLegCheck: true,
  ...(knots.length ? { warp: { totalTicks: ticks, knots } } : {}),
});
res.meta.sourceClip = path.basename(ani ?? fbx);

if (ani) {
  const tmp = path.join(os.tmpdir(), `weapon-track-${process.pid}.json`);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const py = process.env.PYTHON ?? 'python';
  const extra = ['bone', 'blade', 'edge'].flatMap((k) => (opt(k) ? [`--${k}`, opt(k)] : []));
  execFileSync(py, ['-I', path.join(here, 'ani-weapon-track.py'), ani, tmp, '--knots', JSON.stringify(knots.length ? knots : [[0, 0], [ticks, res.meta.duration]]), '--ticks', String(ticks), ...extra], { stdio: 'inherit' });
  res.meta.weaponDir = JSON.parse(fs.readFileSync(tmp, 'utf8'));
  fs.rmSync(tmp);
}
fs.writeFileSync(out, JSON.stringify(res) + '\n', 'utf8');
console.log(`wrote ${out} (${ticks} ticks${ani ? ', with weaponDir' : ''})`);
