import { hypot2 } from '../hypot';
// Tam Lộ base layout traced from the approved map art (docs/tam-lo-minimap-art-fixed.png, 2048px,
// 12.8 px per metre, Blue view: px right = +z, py down = -x). Blue base is measured; Red base is the
// exact 180° mirror (x, z) -> (-x, -z). Static data: used by the terrain grid tool (walls), the
// renderer (raised plaza, stairs, walls) and tests. Visual height only — the sim stays flat 2D.

export interface TamLoXZ {
  readonly x: number;
  readonly z: number;
}

/** One base exit: the stair fan between two gate posts, as painted on the art. */
export interface TamLoBaseExit {
  readonly lane: 'top' | 'mid' | 'bot';
  /** Outer corners of the two gate posts on the plaza edge (stairs start here). */
  readonly e1: TamLoXZ;
  readonly e2: TamLoXZ;
  /** Unit vector pointing out of the base (perpendicular to e1->e2). */
  readonly out: TamLoXZ;
  /** Bulge of the outermost step edge beyond the e1-e2 line (metres). */
  readonly sagitta: number;
  /** Number of steps; step edge k (k = 1..steps) is the arc through e1, e2 with bulge sagitta * k / steps. */
  readonly steps: number;
  /** Gate posts run from e1 / e2 inward (opposite `out`) this far (metres). */
  readonly postLength: number;
}

const PX_PER_M = 12.8;
const HALF = 80;
const w = (px: number, py: number): TamLoXZ => ({ x: HALF - py / PX_PER_M, z: px / PX_PER_M - HALF });
const unit = (a: TamLoXZ): TamLoXZ => {
  const l = hypot2(a.x, a.z);
  return { x: a.x / l, z: a.z / l };
};
const mirror = (p: TamLoXZ): TamLoXZ => ({ x: -p.x, z: -p.z });

/** Raised plaza height above the outside ground (m). */
export const TAM_LO_PLAZA_HEIGHT = 0.6;
/** Base wall thickness (m) and height above the plaza (m). */
export const TAM_LO_BASE_WALL_THICKNESS = 1.8;
export const TAM_LO_BASE_WALL_HEIGHT = 1.4;

/**
 * Outer edge of the Blue raised plaza (art px, clockwise on screen). The three exit fans sit on the
 * edges e1->e2 of their exits; everything inside is plaza at TAM_LO_PLAZA_HEIGHT.
 */
const BLUE_OUTLINE_PX: readonly (readonly [number, number])[] = [
  [97, 1344], // top exit e1
  [237, 1344], // top exit e2
  [240, 1370],
  [300, 1373],
  [367, 1383],
  [433, 1400],
  [507, 1421], // mid exit e1
  [619, 1534], // mid exit e2
  [640, 1572],
  [658, 1630],
  [665, 1700],
  [665, 1793],
  [702, 1793], // bot exit e1
  [702, 1937], // bot exit e2
  [650, 1937],
  [600, 1985],
  [180, 1985],
  [180, 2048],
  [0, 2048],
  [0, 1850],
  [53, 1850],
  [53, 1433],
  [97, 1396],
];

/**
 * Wall centre lines of the Blue base (art px). Exits are open; gate posts are separate (see exits).
 * Walls sit just inside the plaza edge.
 */
const BLUE_WALLS_PX: readonly (readonly (readonly [number, number])[])[] = [
  // top: from the top exit's right post to the mid exit's left post
  [[237, 1387], [300, 1390], [367, 1400], [423, 1418], [483, 1443]],
  // right arc: from the mid exit's right post down to the bot exit's top post
  [[598, 1554], [627, 1623], [641, 1683], [647, 1750], [648, 1793]],
  // bottom: from the bot exit's bottom post to the map edge rocks
  [[645, 1940], [600, 1978], [180, 1978]],
  // left: from the top exit's left post down to the fountain court
  [[97, 1402], [60, 1435], [60, 1850]],
];

export const TAM_LO_BASE_OUTLINES: readonly (readonly TamLoXZ[])[] = [
  BLUE_OUTLINE_PX.map(([px, py]) => w(px, py)),
  BLUE_OUTLINE_PX.map(([px, py]) => mirror(w(px, py))),
];

export const TAM_LO_BASE_WALLS: readonly (readonly TamLoXZ[])[] = [
  ...BLUE_WALLS_PX.map((line) => line.map(([px, py]) => w(px, py))),
  ...BLUE_WALLS_PX.map((line) => line.map(([px, py]) => mirror(w(px, py)))),
];

function exit(lane: TamLoBaseExit['lane'], e1: TamLoXZ, e2: TamLoXZ, sagittaPx: number, postPx: number): TamLoBaseExit {
  // Outward = perpendicular to e1->e2, pointing away from the base corner (-66, -66).
  const d = { x: e2.x - e1.x, z: e2.z - e1.z };
  let out = unit({ x: d.z, z: -d.x });
  const mid = { x: (e1.x + e2.x) / 2, z: (e1.z + e2.z) / 2 };
  if ((mid.x + 66) * out.x + (mid.z + 66) * out.z < 0) out = { x: -out.x, z: -out.z };
  return { lane, e1, e2, out, sagitta: sagittaPx / PX_PER_M, steps: 4, postLength: postPx / PX_PER_M };
}

const BLUE_EXITS: readonly TamLoBaseExit[] = [
  exit('top', w(97, 1344), w(237, 1344), 41.5, 52),
  exit('mid', w(507, 1421), w(619, 1534), 40, 65),
  exit('bot', w(702, 1793), w(702, 1937), 46.5, 60),
];

/** Exits of both bases: [Blue top, mid, bot, Red top, mid, bot]. */
export const TAM_LO_BASE_EXITS: readonly TamLoBaseExit[] = [
  ...BLUE_EXITS,
  ...BLUE_EXITS.map((e) => ({ ...e, e1: mirror(e.e1), e2: mirror(e.e2), out: mirror(e.out) })),
];

/** Signed distance-like bulge test: how far `p` lies beyond the e1-e2 line along `out` (m). */
export function tamLoExitOffset(e: TamLoBaseExit, p: TamLoXZ): number {
  return (p.x - e.e1.x) * e.out.x + (p.z - e.e1.z) * e.out.z;
}

/**
 * Bulge (m, along `out`) of the arc with sagitta `s` through e1, e2 at chord parameter t in [0, 1]
 * (0 at e1, 1 at e2). Circle arc, exact.
 */
export function tamLoArcBulge(e: TamLoBaseExit, s: number, t: number): number {
  if (s <= 0) return 0;
  const half = hypot2(e.e2.x - e.e1.x, e.e2.z - e.e1.z) / 2;
  const r = (half * half + s * s) / (2 * s);
  const u = (t - 0.5) * 2 * half; // signed distance from the chord midpoint
  return Math.sqrt(Math.max(0, r * r - u * u)) - (r - s);
}

export function pointInTamLoPolygon(p: TamLoXZ, poly: readonly TamLoXZ[]): boolean {
  let inside = false;
  for (let a = 0, b = poly.length - 1; a < poly.length; b = a, a += 1) {
    const pa = poly[a]!;
    const pb = poly[b]!;
    if (pa.z > p.z !== pb.z > p.z && p.x < ((pb.x - pa.x) * (p.z - pa.z)) / (pb.z - pa.z) + pa.x) inside = !inside;
  }
  return inside;
}
