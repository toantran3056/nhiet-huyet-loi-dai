// Builds the Tam Lộ minimap LAYOUT reference (exact positions from src/sim/tamLo/mapConfig.ts)
// for the AI minimap-art prompt in docs/tam-lo-minimap-prompt.md.
//   node --experimental-strip-types tools/tamlo-minimap-layout.mjs
// Outputs docs/tam-lo-minimap-layout.png (clean, no text: feed to the image AI)
//         docs/tam-lo-minimap-layout-chu-thich.png (numbered, for people)
// Orientation = Blue (team 0) minimap: image right = world +z, image up = world +x.
// Blue base bottom-left, Red base top-right. The game rotates the image 180° for Red.
import './ts-resolve-hook.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const M = await import(pathToFileURL(path.join(root, 'src/sim/tamLo/mapConfig.ts')).href);

const W = 2048;
const HALF = M.TAM_LO_ARENA_HALF_SIZE; // 80
const S = W / (HALF * 2); // px per metre (12.8)
const P = (x, z) => [(z + HALF) * S, (HALF - x) * S];
const mirror = (p) => ({ ...p, x: -p.x, z: -p.z });

// ---- Proposed features (not in the sim yet): jungle camps + river bosses, team-0 half; red = origin mirror.
export const PROPOSED_CAMPS = [
  { key: 'A', x: -42, z: -2, kind: 'medium' }, // upper jungle, near Blue top-lane side
  { key: 'B', x: -40, z: 24, kind: 'small' }, // upper jungle, toward the river
  { key: 'C', x: -2, z: -42, kind: 'medium' }, // lower jungle, near Blue bot-lane side
  { key: 'D', x: 22, z: -38, kind: 'small' }, // lower jungle, toward the river
];
export const PROPOSED_BOSSES = [
  { key: 'X', x: -36, z: 36 }, // river pit, jungle between Blue's 'top' lane and mid
  { key: 'Y', x: 36, z: -36 }, // river pit, jungle between Blue's 'bot' lane and mid
];
const RED_KEY = { A: 'E', B: 'F', C: 'G', D: 'H' };
const camps = [...PROPOSED_CAMPS.map((c) => ({ ...c, team: 0 })), ...PROPOSED_CAMPS.map((c) => ({ ...mirror(c), key: RED_KEY[c.key], team: 1 }))];

// Report clearance of proposed points against current jungle walls / bushes.
for (const p of [...camps, ...PROPOSED_BOSSES]) {
  let best = Infinity;
  for (const o of M.TAM_LO_OBSTACLES) best = Math.min(best, Math.hypot(o.x - p.x, o.z - p.z) - o.r);
  for (const b of M.TAM_LO_BUSHES) for (const c of b.circles) best = Math.min(best, Math.hypot(c.x - p.x, c.z - p.z) - c.r);
  console.log(`clearance ${p.key}(${p.x},${p.z}) = ${best.toFixed(1)} m`);
}

const C = {
  border: '#5b5148', jungle: '#2f4a2b', jungleDeep: '#26401f', lane: '#c9a56b', base: '#b9b2a4',
  river: '#4f8fb3', ford: '#9fc3cf', wall: '#6e6255', bush: '#7fcf4a',
  blue: '#2f7de1', red: '#d33a3a', camp: '#f2c94c', boss: '#a65cf0', fountain: '#ffffff',
};

function svg(labels) {
  const out = [];
  const t = (x, y, s, size = 30, fill = '#fff') =>
    labels ? out.push(`<text x="${x}" y="${y}" font-family="Arial" font-weight="700" font-size="${size}" fill="${fill}" stroke="#000" stroke-width="5" paint-order="stroke" text-anchor="middle" dominant-baseline="middle">${s}</text>`) : 0;
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${W}" viewBox="0 0 ${W} ${W}">`);
  // map body: outer cliff band, then jungle floor
  out.push(`<rect width="${W}" height="${W}" fill="${C.border}"/>`);
  const inset = 3 * S;
  out.push(`<rect x="${inset}" y="${inset}" width="${W - 2 * inset}" height="${W - 2 * inset}" rx="${6 * S}" fill="${C.jungle}"/>`);
  // river: diagonal band along x + z = 0 (image top-left -> bottom-right), ~9 m wide
  const [r1x, r1y] = P(HALF, -HALF);
  const [r2x, r2y] = P(-HALF, HALF);
  out.push(`<line x1="${r1x}" y1="${r1y}" x2="${r2x}" y2="${r2y}" stroke="${C.river}" stroke-width="${9 * S}" stroke-linecap="round"/>`);
  // base plateaus (stone courtyards) around each home
  for (const h of M.TAM_LO_HOMES) {
    const [cx, cy] = P(h.x, h.z);
    out.push(`<rect x="${cx - 16 * S}" y="${cy - 16 * S}" width="${32 * S}" height="${32 * S}" rx="${4 * S}" fill="${C.base}"/>`);
  }
  // lanes
  for (const lane of Object.values(M.TAM_LO_LANE_POLYLINES)) {
    const pts = lane.map((p) => P(p.x, p.z).join(',')).join(' ');
    out.push(`<polyline points="${pts}" fill="none" stroke="${C.lane}" stroke-width="${M.TAM_LO_LANE_WIDTH * S}" stroke-linejoin="round" stroke-linecap="square"/>`);
  }
  // ford where mid crosses the river
  for (const [fxw, fzw] of [[0, 0], [66, -66], [-66, 66]]) { const [fx, fy] = P(fxw, fzw); out.push(`<circle cx="${fx}" cy="${fy}" r="${7 * S}" fill="${C.ford}" opacity="0.85"/>`); }
  // jungle walls / rocky hills (impassable)
  for (const o of M.TAM_LO_OBSTACLES) {
    const [x, y] = P(o.x, o.z);
    if (labels) out.push(`<circle cx="${x}" cy="${y}" r="${o.r * S}" fill="none" stroke="#d9c9a8" stroke-width="5" stroke-dasharray="14 10" opacity="0.7"/>`);
  }
  // bushes
  for (const b of M.TAM_LO_BUSHES) for (const c of b.circles) {
    const [x, y] = P(c.x, c.z);
    out.push(`<circle cx="${x}" cy="${y}" r="${c.r * S}" fill="${C.bush}" opacity="0.9"/>`);
  }
  // fountains (spawn + shop)
  for (let i = 0; i < 2; i += 1) {
    const f = M.TAM_LO_FOUNTAINS[i];
    const [x, y] = P(f.x, f.z);
    out.push(`<circle cx="${x}" cy="${y}" r="${f.r * S}" fill="${i ? C.red : C.blue}" opacity="0.35" stroke="${C.fountain}" stroke-width="8"/>`);
    t(x, y, i ? 'S2' : 'S1');
  }
  // structures
  for (const s of M.TAM_LO_STRUCTURES) {
    const [x, y] = P(s.x, s.z);
    const col = s.teamId ? C.red : C.blue;
    if (s.structureKind === 'nexus') {
      const r = 4.2 * S;
      const pts = [...Array(6)].map((_, k) => `${x + r * Math.cos((k * Math.PI) / 3)},${y + r * Math.sin((k * Math.PI) / 3)}`).join(' ');
      out.push(`<polygon points="${pts}" fill="${col}" stroke="#fff" stroke-width="8"/>`);
      t(x, y, s.teamId ? 'N2' : 'N1');
    } else if (s.structureKind === 'barracks') {
      out.push(`<rect x="${x - 2.4 * S}" y="${y - 2.4 * S}" width="${4.8 * S}" height="${4.8 * S}" fill="${col}" stroke="#fff" stroke-width="6"/>`);
      t(x, y, 'B', 26);
    } else {
      out.push(`<circle cx="${x}" cy="${y}" r="${2.4 * S}" fill="${col}" stroke="#fff" stroke-width="6"/>`);
      t(x, y, s.tier === 'outer' ? 'T1' : 'T2', 24);
    }
  }
  // proposed jungle camps + bosses
  for (const c of camps) {
    const [x, y] = P(c.x, c.z);
    const r = (c.kind === 'medium' ? 3.0 : 2.4) * S;
    out.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${C.camp}" stroke="#5a4500" stroke-width="6"/>`);
    t(x, y, c.key, 30, '#000');
  }
  for (const b of PROPOSED_BOSSES) {
    const [x, y] = P(b.x, b.z);
    out.push(`<circle cx="${x}" cy="${y}" r="${5.5 * S}" fill="${C.boss}" stroke="#fff" stroke-width="8"/>`);
    t(x, y, b.key, 40);
  }
  out.push('</svg>');
  return out.join('\n');
}

const docs = path.join(root, 'docs');
await sharp(Buffer.from(svg(false))).png().toFile(path.join(docs, 'tam-lo-minimap-layout.png'));
await sharp(Buffer.from(svg(true))).png().toFile(path.join(docs, 'tam-lo-minimap-layout-chu-thich.png'));
console.log('wrote docs/tam-lo-minimap-layout.png and docs/tam-lo-minimap-layout-chu-thich.png');
