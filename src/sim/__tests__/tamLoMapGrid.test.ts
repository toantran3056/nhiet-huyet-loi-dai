import { describe, expect, it } from 'vitest';
import {
  TAM_LO_BOSS_PITS,
  TAM_LO_CAMPS,
  TAM_LO_GRID,
  TAM_LO_GRID_CELL,
  TAM_LO_GRID_SIZE,
  isTamLoWalkableAt,
  isTamLoWallClass,
} from '../tamLo/mapGrid';
import { TAM_LO_FOUNTAINS, TAM_LO_LANE_POLYLINES, TAM_LO_STRUCTURES } from '../tamLo/mapConfig';

const G = TAM_LO_GRID_SIZE;

describe('Tam Lo terrain grid (from the map art)', () => {
  it('covers the 160m map at 0.5m cells', () => {
    expect(G * TAM_LO_GRID_CELL).toBe(160);
    expect(TAM_LO_GRID.length).toBe(G * G);
  });

  it('is exactly 180-degree symmetric (fair for both teams)', () => {
    for (let r = 0; r < G; r += 1) {
      for (let c = 0; c < G; c += 1) {
        if (TAM_LO_GRID[r * G + c] !== TAM_LO_GRID[(G - 1 - r) * G + (G - 1 - c)]) {
          throw new Error(`asymmetric cell ${r},${c}`);
        }
      }
    }
  });

  it('keeps lanes, structures, fountains, camps and boss pits walkable', () => {
    for (const pts of Object.values(TAM_LO_LANE_POLYLINES)) {
      for (let i = 0; i + 1 < pts.length; i += 1) {
        const a = pts[i]!;
        const b = pts[i + 1]!;
        for (let t = 0; t <= 1; t += 0.01) {
          const x = a.x + (b.x - a.x) * t;
          const z = a.z + (b.z - a.z) * t;
          for (const off of [-3.5, 0, 3.5]) {
            // base gate posts (from the art) stand ~4.5m from the lane centre
            // lateral offset perpendicular to the segment
            const len = Math.hypot(b.x - a.x, b.z - a.z);
            const nx = -(b.z - a.z) / len;
            const nz = (b.x - a.x) / len;
            expect(isTamLoWalkableAt(x + nx * off, z + nz * off)).toBe(true);
          }
        }
      }
    }
    for (const s of TAM_LO_STRUCTURES) expect(isTamLoWalkableAt(s.x + s.radius + 1, s.z)).toBe(true);
    for (const f of TAM_LO_FOUNTAINS) expect(isTamLoWalkableAt(f.x, f.z)).toBe(true);
    for (const p of [...TAM_LO_CAMPS, ...TAM_LO_BOSS_PITS]) expect(isTamLoWalkableAt(p.x, p.z)).toBe(true);
  });

  it('every walkable cell is reachable from the Blue fountain', () => {
    const seen = new Uint8Array(G * G);
    const f = TAM_LO_FOUNTAINS[0];
    const start = Math.floor((f.x + 80) / TAM_LO_GRID_CELL) * G + Math.floor((f.z + 80) / TAM_LO_GRID_CELL);
    const q = [start];
    seen[start] = 1;
    while (q.length > 0) {
      const p = q.pop()!;
      const r = Math.floor(p / G);
      const c = p % G;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const rr = r + dr;
        const cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= G || cc >= G) continue;
        const n = rr * G + cc;
        if (!seen[n] && !isTamLoWallClass(TAM_LO_GRID[n]!)) {
          seen[n] = 1;
          q.push(n);
        }
      }
    }
    let unreachable = 0;
    for (let p = 0; p < G * G; p += 1) if (!isTamLoWallClass(TAM_LO_GRID[p]!) && !seen[p]) unreachable += 1;
    expect(unreachable).toBe(0);
  });
});
