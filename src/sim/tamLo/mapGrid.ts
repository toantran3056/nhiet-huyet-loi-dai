// Tam Lộ terrain grid (static map data, not world state): decoded once from mapGrid.generated.ts.
// Pure + deterministic: safe to use inside the sim.
import { TAM_LO_GRID_CELL, TAM_LO_GRID_RLE, TAM_LO_GRID_SIZE } from './mapGrid.generated';

export { TAM_LO_GRID_CELL, TAM_LO_GRID_SIZE } from './mapGrid.generated';
export { TAM_LO_ART_BUSHES, TAM_LO_BOSS_PITS, TAM_LO_CAMPS } from './mapGrid.generated';

export const TAM_LO_CELL_DIRT = 0;
export const TAM_LO_CELL_GRASS = 1;
export const TAM_LO_CELL_ROCK = 2;
export const TAM_LO_CELL_TREE = 3;
export const TAM_LO_CELL_BUSH = 4;
export const TAM_LO_CELL_WATER = 5;
export const TAM_LO_CELL_PLAZA = 6;
export const TAM_LO_CELL_BASEWALL = 7;

const GRID_HALF = (TAM_LO_GRID_SIZE * TAM_LO_GRID_CELL) / 2;

function decode(): Uint8Array {
  const out = new Uint8Array(TAM_LO_GRID_SIZE * TAM_LO_GRID_SIZE);
  let p = 0;
  for (let i = 0; i + 2 < TAM_LO_GRID_RLE.length; i += 3) {
    const k = TAM_LO_GRID_RLE.charCodeAt(i) - 48;
    const n = parseInt(TAM_LO_GRID_RLE.slice(i + 1, i + 3), 36);
    out.fill(k, p, p + n);
    p += n;
  }
  if (p !== out.length) throw new Error(`Tam Lo grid decode: ${p} cells, expected ${out.length}`);
  return out;
}

/** Row-major cells: index = row * SIZE + col, row = x index, col = z index. */
export const TAM_LO_GRID: Uint8Array = decode();

export function tamLoCellIndexOf(x: number, z: number): number {
  const r = Math.floor((x + GRID_HALF) / TAM_LO_GRID_CELL);
  const c = Math.floor((z + GRID_HALF) / TAM_LO_GRID_CELL);
  if (r < 0 || c < 0 || r >= TAM_LO_GRID_SIZE || c >= TAM_LO_GRID_SIZE) return -1;
  return r * TAM_LO_GRID_SIZE + c;
}

/** Cell class at a world point; outside the map counts as a rock wall. */
export function tamLoCellAt(x: number, z: number): number {
  const i = tamLoCellIndexOf(x, z);
  return i < 0 ? TAM_LO_CELL_ROCK : TAM_LO_GRID[i]!;
}

export function isTamLoWallClass(k: number): boolean {
  return k === TAM_LO_CELL_ROCK || k === TAM_LO_CELL_TREE || k === TAM_LO_CELL_BASEWALL;
}

export function isTamLoWalkableAt(x: number, z: number): boolean {
  return !isTamLoWallClass(tamLoCellAt(x, z));
}

/** World-space centre of a cell. */
export function tamLoCellCenter(row: number, col: number): { x: number; z: number } {
  return { x: -GRID_HALF + (row + 0.5) * TAM_LO_GRID_CELL, z: -GRID_HALF + (col + 0.5) * TAM_LO_GRID_CELL };
}
