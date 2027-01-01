import * as THREE from 'three';
import type { NametagHitRect } from '../render/vfx/combatOverlay';
import type { AnyCombatTarget, Command, World } from '../sim/types';
import { isBossActive, isBossActor } from '../sim/boss';
import { findAnyCombatTarget, isActorActive, isFighterActive } from '../sim/entity';
import {
  isMinionActive,
  isMinionActor,
  isMonsterActive,
  isMonsterActor,
  isStructureActive,
  isStructureActor,
  isStructureInvulnerable,
} from '../sim/tamLo/tamLo';
import {
  isActorVisibleToTeam,
  isActorVisibleWithoutStealth,
  isStealthedFrom,
} from '../sim/tamLo/vision';
import { t } from '../i18n';
import { TAM_LO_AUTO_TARGET_RANGE } from '../sim/tamLo/mapConfig';
import { TAM_LO_WARD_PLACE_RANGE } from '../sim/tamLo/items';
import { TLC_FIGHTER_RADIUS } from '../sim/config';
import { getCharacter } from '../sim/characters';
import { getBigArrowRay } from '../sim/combat';
import { COT_TRAN_MIN_HP, THIEN_KIEM_RANGE, XUYEN_VAN_TIEN_MIN_AIM_DIST, getSkillFor } from '../sim/skills';
import { quantizeCoord } from '../net/protocol';
import { tamLoGroundHeight } from '../render/arena/tamLoHeight';
import type { FighterPickBounds } from './presenter';
import { createTouchStick } from './touchStick';
import { getHotbarStore, resolveHotbarKey } from './hotbar';
import { isTamLoWardSpotValid, isTamLoWardVisibleToTeam, quantizeWardCoord, tamLoWardTargetId } from '../sim/tamLo/wards';
import { pickTeleportDestination } from '../sim/tamLo/subSkills';

export interface MatchInputOptions {
  readonly domElement: HTMLElement;
  readonly camera: THREE.Camera;
  readonly playerId: number;
  readonly getWorld: () => World;
  readonly getFighterRenderPos: (fighterId: number) => { readonly x: number; readonly z: number };
  readonly getFighterPickBounds?: (fighterId: number) => FighterPickBounds;
  readonly getOpponentNametagRects?: () => readonly NametagHitRect[];
  readonly onHoverChange?: (fighterId: number | null) => void;
  readonly onGroundMoveMarker?: (x: number, z: number) => void;
  readonly onCenterCamera?: () => void;
  /** 90b: Transient user notice (e.g. trying to cast Bạo Độc with 0 Độc tán pellets). */
  readonly onNotice?: (message: string) => void;
  readonly disabled?: boolean;
}

/** On-screen buttons (touch): the same orders as the keyboard. */
export type TouchAction =
  | 'switchTarget'
  | 'recall'
  | 'potion'
  | { readonly skillId: string }
  | { readonly subSkillSlot: 0 | 1 };

export interface ArrowAimState {
  readonly skillId: string;
  readonly dx: number;
  readonly dz: number;
  readonly endX: number;
  readonly endZ: number;
  readonly targetX: number;
  readonly targetZ: number;
  readonly valid: boolean;
}

export interface MatchInputHandle {
  runAction(action: TouchAction): void;
  /** Joystick vector in screen axes (x right, y down), or null when released. */
  setStick(v: { readonly x: number; readonly y: number } | null): void;
  /** A finger tap on the 3D view: select the enemy under it (again = attack). Never moves the hero. */
  tapAt(clientX: number, clientY: number): void;
  /** Ward button drag: screen vector, 1 = full range. The spot is pulled back to the nearest valid ground. */
  aimWardBy(v: { readonly x: number; readonly y: number }): void;
  /** Ends a ward button drag: plants the ward, or drops the aim. */
  releaseWard(plant: boolean): void;
  /** 91b: directional aim skill (Cung Thủ F2 Xuyên Vân Tiễn). */
  toggleArrowAim(skillId: string): boolean;
  cancelArrowAim(): void;
  isArrowAiming(): boolean;
  isArrowReady(skillId: string): boolean;
  getArrowAim(): ArrowAimState | null;
  updateArrowAimWorld(x: number, z: number): boolean;
  confirmArrowAimAt(x: number, z: number): boolean;
  /** Touch drag from F2 button centre (`null` = dragged back into cancel zone). */
  aimArrowBy(skillId: string, v: { readonly x: number; readonly y: number } | null): boolean;
  releaseArrow(fire: boolean): boolean;
  /** 92: Kiếm Khách F2 Thiên Kiếm Giáng hero-selection/chase state. */
  isSkySwordActive(): boolean;
  getSkySwordState(): { readonly mode: 'wait' | 'chase'; readonly targetId: number | null; readonly range: number } | null;
  cancelSkySword(): void;
  pollTickCommands(currentTick: number): Command[];
  issueMoveCommand(x: number, z: number): void;
  /** 16am: queue a shop / item command from the HUD (works while dead so heroes can shop). */
  pushCommand(cmd: Command): void;
  /** 24a Mắt canh: enter (or leave, when already aiming) ward targeting; false when no ward can be planted now. */
  toggleWardAim(): boolean;
  cancelWardAim(): void;
  isWardAiming(): boolean;
  /** 24a: current ward preview point under the cursor (null when not aiming / cursor off the ground). */
  getWardAim(): { readonly x: number; readonly z: number; readonly valid: boolean } | null;
  refreshHover(): void;
  getHoveredTargetId(): number | null;
  /** 70 Tam Lộ: true while waiting for a Bay Xuyên Bản Đồ target click. */
  isTeleportAiming(): boolean;
  /** 70 Tam Lộ: fire Bay Xuyên Bản Đồ at a minimap/world point if teleport-aiming; returns true if consumed. */
  confirmTeleportAt(x: number, z: number): boolean;
  /** 27 debug: what a click at (clientX, clientY) would pick (unit id / enemy ward target id + the pick metrics). */
  debugPickAt(clientX: number, clientY: number): unknown;
  setDisabled(disabled: boolean): void;
  isDisabled(): boolean;
  dispose(): void;
}

export const RIGHT_CLICK_MAX_DURATION_MS = 250;

/**
 * 27: how close (m) the click ray must pass to a ward's drawn body (post + eye + HP pips, ground to 1.95m) to pick it.
 * Measured perpendicular to the ray (≈ screen distance), so the radius means the same at every camera pitch.
 */
export const TAM_LO_WARD_PICK_RADIUS = 1.2;
/** 27: a ray this close (m) to a ward's body goes through the drawn ward itself (beats a unit standing behind it). */
const TAM_LO_WARD_SOLID_PICK_M = 0.45;
/** 27: height (m above its ground) of the top of a drawn ward: HP pips sprite at 1.85m. */
const TAM_LO_WARD_PICK_TOP = 1.95;
const TAM_LO_WARD_PICK_SAMPLES = 14;

/** 27: enemy-ward pick result: ward target id + perpendicular ray distance to its body (m). */
export interface TamLoWardPick {
  readonly targetId: number;
  readonly dist: number;
  /** Distance along the ray to the closest point (m): which of the ward / a unit is in front. */
  readonly depth: number;
}

/**
 * 26a/27: enemy Mắt canh under the cursor ray that `team` can see (nearest to the ray, ties by plant order), or null.
 * The ray is tested against the ward's vertical body from its ground up to the HP pips (perpendicular 3D distance).
 */
export function pickTamLoEnemyWardHit(world: World, team: 0 | 1, ray: THREE.Ray): TamLoWardPick | null {
  if (world.config.mode !== 'tamLo' || !world.tamLo) return null;
  let best: TamLoWardPick | null = null;
  let bestD = TAM_LO_WARD_PICK_RADIUS;
  const o = ray.origin;
  const d = ray.direction;
  const dLen2 = d.x * d.x + d.y * d.y + d.z * d.z;
  if (dLen2 < 1e-12) return null;
  for (const w of world.tamLo.wards) {
    if (w.teamId === team || w.hp <= 0 || !isTamLoWardVisibleToTeam(world, w, team)) continue;
    const gy = tamLoGroundHeight(w.x, w.z);
    for (let i = 0; i <= TAM_LO_WARD_PICK_SAMPLES; i += 1) {
      const py = gy + (TAM_LO_WARD_PICK_TOP * i) / TAM_LO_WARD_PICK_SAMPLES;
      const vx = w.x - o.x;
      const vy = py - o.y;
      const vz = w.z - o.z;
      const t = (vx * d.x + vy * d.y + vz * d.z) / dLen2;
      if (t <= 0) continue;
      const cx = vx - d.x * t;
      const cy = vy - d.y * t;
      const cz = vz - d.z * t;
      const dist = Math.sqrt(cx * cx + cy * cy + cz * cz);
      if (dist < bestD - 1e-9) {
        bestD = dist;
        best = { targetId: tamLoWardTargetId(w), dist, depth: t * Math.sqrt(dLen2) };
      }
    }
  }
  return best;
}

/** 26a: enemy ward target id under the cursor ray (see `pickTamLoEnemyWardHit`), or null. */
export function pickTamLoEnemyWard(world: World, team: 0 | 1, ray: THREE.Ray): number | null {
  return pickTamLoEnemyWardHit(world, team, ray)?.targetId ?? null;
}
export const RIGHT_CLICK_MAX_MOVE_PX = 6;

/**
 * Intersect ray with y = 0 ground plane, then perform 2 refinement passes against
 * `tamLoGroundHeight` so ground clicks on elevated bases/stairs hit the raised surface.
 */
export function raycastTamLoGround(ray: THREE.Ray): { x: number; z: number } | null {
  const dy = ray.direction.y;
  if (Math.abs(dy) < 1e-5) return null;
  let t = -ray.origin.y / dy;
  if (t <= 0) return null;
  let hx = ray.origin.x + ray.direction.x * t;
  let hz = ray.origin.z + ray.direction.z * t;
  for (let pass = 0; pass < 2; pass += 1) {
    const gh = tamLoGroundHeight(hx, hz);
    const tNext = (gh - ray.origin.y) / dy;
    if (tNext <= 0) break;
    t = tNext;
    hx = ray.origin.x + ray.direction.x * t;
    hz = ray.origin.z + ray.direction.z * t;
  }
  return { x: hx, z: hz };
}

export type PointerGestureKind = 'click' | 'drag';

export interface ClickOrDragInput {
  readonly durationMs: number;
  readonly maxDistancePx: number;
  readonly maxDurationMs?: number;
  readonly maxMovePx?: number;
}

/**
 * Classifies a pointer press-move-release gesture as `'click'` if released within
 * `<= maxDurationMs` (250ms) and max pointer travel `<= maxMovePx` (6px); otherwise `'drag'`.
 */
export function classifyClickOrDrag(input: ClickOrDragInput): PointerGestureKind {
  const maxDurationMs = input.maxDurationMs ?? RIGHT_CLICK_MAX_DURATION_MS;
  const maxMovePx = input.maxMovePx ?? RIGHT_CLICK_MAX_MOVE_PX;
  if (input.durationMs <= maxDurationMs && input.maxDistancePx <= maxMovePx) {
    return 'click';
  }
  return 'drag';
}

export interface RightPointerClassifier {
  begin(x: number, y: number, timeMs: number): void;
  move(x: number, y: number): boolean;
  end(x: number, y: number, timeMs: number): PointerGestureKind | null;
  cancel(): void;
  isActive(): boolean;
  isDrag(): boolean;
  getMaxDistancePx(): number;
}

/**
 * Tracks a single right-mouse-button gesture from `pointerdown` to `pointerup`,
 * recording the maximum displacement from the press origin across all `pointermove` events.
 */
export function createRightPointerClassifier(
  maxDurationMs: number = RIGHT_CLICK_MAX_DURATION_MS,
  maxMovePx: number = RIGHT_CLICK_MAX_MOVE_PX
): RightPointerClassifier {
  let active = false;
  let startX = 0;
  let startY = 0;
  let startTimeMs = 0;
  let maxDistancePx = 0;
  let exceededMove = false;

  return {
    begin(x: number, y: number, timeMs: number): void {
      active = true;
      startX = x;
      startY = y;
      startTimeMs = timeMs;
      maxDistancePx = 0;
      exceededMove = false;
    },
    move(x: number, y: number): boolean {
      if (!active) return false;
      const dist = Math.hypot(x - startX, y - startY);
      if (dist > maxDistancePx) {
        maxDistancePx = dist;
      }
      if (maxDistancePx > maxMovePx) {
        exceededMove = true;
      }
      return exceededMove;
    },
    end(x: number, y: number, timeMs: number): PointerGestureKind | null {
      if (!active) return null;
      const dist = Math.hypot(x - startX, y - startY);
      if (dist > maxDistancePx) {
        maxDistancePx = dist;
      }
      const durationMs = Math.max(0, timeMs - startTimeMs);
      active = false;
      return classifyClickOrDrag({
        durationMs,
        maxDistancePx,
        maxDurationMs,
        maxMovePx,
      });
    },
    cancel(): void {
      active = false;
      maxDistancePx = 0;
      exceededMove = false;
    },
    isActive(): boolean {
      return active;
    },
    isDrag(): boolean {
      return exceededMove;
    },
    getMaxDistancePx(): number {
      return maxDistancePx;
    },
  };
}

export const PICK_CAPSULE_RADIUS = 0.75;
export const PICK_CAPSULE_SEGMENT_MIN_Y = 0.35;
export const PICK_CAPSULE_SEGMENT_MAX_Y = 1.45; // + 0.75 radius = 2.20m top height
export const PICK_SCREEN_MARGIN_PX = 16;
export const DEFAULT_PICK_HALF_EXTENT_XZ = 0.44;
export const DEFAULT_PICK_HEIGHT_M = 1.85;
export const PICK_DEPTH_TIE_M = 0.5;
export const PICK_RAY_TIE_M = 0.05;

const SWORD_CURSOR_SVG =
  "<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'>" +
  "<path d='M2 2 L10 5 L18 13 L20 11 L22 13 L19.5 15.5 L25 21 L21 25 L15.5 19.5 L13 22 L11 20 L13 18 L5 10 Z' fill='%23fef08a' stroke='%231c0a04' stroke-width='1.8' stroke-linejoin='round'/>" +
  "<path d='M3.5 3.5 L9.5 6 L16.5 13 L13 16.5 L6 9.5 Z' fill='%23f8fafc'/>" +
  "<path d='M16.5 16.5 L23.5 23.5' stroke='%23dc2626' stroke-width='2.6' stroke-linecap='round'/>" +
  '</svg>';
export const HOVER_TARGET_CURSOR = `url("data:image/svg+xml,${SWORD_CURSOR_SVG}") 2 2, pointer`;

const HOLD_MOVE_INTERVAL_TICKS = 6;
const HOLD_MOVE_MIN_DELTA = 0.3;

export interface ScreenRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export interface ViewportRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface PickCandidateMetrics {
  readonly fighter: AnyCombatTarget;
  readonly depth: number;
  readonly rayPerpDist: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Exact ray vs vertical capsule intersection test around `(cx, cz)` from `yMin` to `yMax`,
 * clamped at the ground plane (`y = 0`) when the ray points downward from above ground so
 * ground clicks in front of feet never trigger underground capsule hits.
 */
export function rayHitsVerticalCapsule(
  ray: THREE.Ray,
  cx: number,
  cz: number,
  yMin: number,
  yMax: number,
  radius: number
): boolean {
  const ox = ray.origin.x - cx;
  const oy = ray.origin.y;
  const oz = ray.origin.z - cz;
  const dx = ray.direction.x;
  const dy = ray.direction.y;
  const dz = ray.direction.z;

  const tMax = oy > 0 && dy < -1e-5 ? -oy / dy : Infinity;
  const rSq = radius * radius;

  // u = (dx, dy, dz) unit vector, v = (0, 1, 0)
  const b = dy;
  const d = ox * dx + oy * dy + oz * dz;
  const e = oy;
  const denom = 1 - b * b;

  let sUnc: number;
  let tUnc: number;
  if (denom > 1e-6) {
    sUnc = (e - b * d) / denom;
    tUnc = (b * e - d) / denom;
  } else {
    sUnc = oy;
    tUnc = 0;
  }

  // Candidate 1: clamp segment coordinate s first, optimize t in [0, tMax]
  const s1 = clamp(sUnc, yMin, yMax);
  const t1 = clamp(-(ox * dx + (oy - s1) * dy + oz * dz), 0, tMax);
  const dx1 = ox + dx * t1;
  const dy1 = oy + dy * t1 - s1;
  const dz1 = oz + dz * t1;
  if (dx1 * dx1 + dy1 * dy1 + dz1 * dz1 <= rSq) {
    return true;
  }

  // Candidate 2: clamp ray coordinate t first, optimize s in [yMin, yMax]
  const t2 = clamp(tUnc, 0, tMax);
  const s2 = clamp(oy + dy * t2, yMin, yMax);
  const dx2 = ox + dx * t2;
  const dy2 = oy + dy * t2 - s2;
  const dz2 = oz + dz * t2;
  return dx2 * dx2 + dy2 * dy2 + dz2 * dz2 <= rSq;
}

const _projCorner = new THREE.Vector3();

/**
 * Projects a 3D world-space bounding box onto viewport pixel coordinates and pads each side by `marginPx`.
 * Returns `null` if the entire box lies behind the camera near plane.
 */
export function projectBoundsToScreenRect(
  bounds: Pick<FighterPickBounds, 'minX' | 'maxX' | 'minY' | 'maxY' | 'minZ' | 'maxZ'>,
  viewport: ViewportRect,
  camera: THREE.Camera,
  marginPx: number = PICK_SCREEN_MARGIN_PX
): ScreenRect | null {
  if (viewport.width <= 0 || viewport.height <= 0) return null;
  camera.updateMatrixWorld();

  const xs = [bounds.minX, bounds.maxX] as const;
  const ys = [bounds.minY, bounds.maxY] as const;
  const zs = [bounds.minZ, bounds.maxZ] as const;

  let anyInFront = false;
  let minSx = Infinity;
  let maxSx = -Infinity;
  let minSy = Infinity;
  let maxSy = -Infinity;

  for (let ix = 0; ix < 2; ix += 1) {
    for (let iy = 0; iy < 2; iy += 1) {
      for (let iz = 0; iz < 2; iz += 1) {
        _projCorner.set(xs[ix]!, ys[iy]!, zs[iz]!).applyMatrix4(camera.matrixWorldInverse);
        if (_projCorner.z < -0.05) {
          anyInFront = true;
        } else {
          _projCorner.z = -0.05;
        }
        _projCorner.applyMatrix4(camera.projectionMatrix);
        const sx = viewport.left + (_projCorner.x * 0.5 + 0.5) * viewport.width;
        const sy = viewport.top + (-_projCorner.y * 0.5 + 0.5) * viewport.height;
        if (sx < minSx) minSx = sx;
        if (sx > maxSx) maxSx = sx;
        if (sy < minSy) minSy = sy;
        if (sy > maxSy) maxSy = sy;
      }
    }
  }

  if (!anyInFront) {
    return null;
  }

  return {
    left: minSx - marginPx,
    right: maxSx + marginPx,
    top: minSy - marginPx,
    bottom: maxSy + marginPx,
  };
}

/**
 * Checks whether a screen pixel point lies within a projected or nametag screen rectangle.
 */
export function isPointInScreenRect(x: number, y: number, rect: ScreenRect): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/**
 * 88: When the local player is moving/chasing/fighting with an active enemy hero targeted,
 * tighten non-hero (minion / tower / jungle monster) pick hitboxes so ground clicks near
 * waves or towers don't accidentally steal target away from the enemy hero.
 */
export function shouldTightenNonHeroPick(
  world: Pick<World, 'fighters'>,
  localPlayer: Pick<World['fighters'][number], 'id' | 'teamId' | 'targetId' | 'state' | 'moveTarget' | 'rememberedMove' | 'cast' | 'autoAttack'>,
): boolean {
  if (localPlayer.targetId === null) return false;
  const busy =
    localPlayer.state === 'move' ||
    localPlayer.state === 'chase' ||
    localPlayer.moveTarget !== null ||
    localPlayer.rememberedMove !== null ||
    localPlayer.cast !== null ||
    localPlayer.autoAttack;
  if (!busy) return false;
  const locked = world.fighters.find((f) => f.id === localPlayer.targetId);
  return locked !== undefined && locked.teamId !== localPlayer.teamId && isFighterActive(locked);
}

/**
 * 16ao click priority in a crowd (lower = preferred): any hero/boss (0), big minion "brute" (1),
 * normal minions incl. siege (2), structures (3).
 */
export function pickPriorityClass(actor: AnyCombatTarget): number {
  if (isStructureActor(actor)) return 3;
  if (isMinionActor(actor)) return actor.minionKind === 'brute' ? 1 : 2;
  // 23b jungle monsters: like the lane minions (big ones like brutes).
  if (isMonsterActor(actor)) return actor.radius >= 0.8 ? 1 : 2;
  return 0;
}

/**
 * Chooses the best opponent among multiple overlapping pick hits:
 * - 16ao: only the best priority class present is considered (hero > brute > normal minion > structure).
 * - If depths differ by > 0.5m, picks the one closer to the camera (smaller `depth`).
 * - At comparable depth (side-by-side), picks the one closer to the ray (`rayPerpDist`).
 */
export function selectBestPickCandidate(
  candidates: readonly PickCandidateMetrics[]
): AnyCombatTarget | null {
  if (candidates.length === 0) return null;
  let bestClass = Infinity;
  for (let i = 0; i < candidates.length; i += 1) {
    const c = pickPriorityClass(candidates[i]!.fighter);
    if (c < bestClass) bestClass = c;
  }
  let best: PickCandidateMetrics | null = null;
  for (let i = 0; i < candidates.length; i += 1) {
    const cur = candidates[i]!;
    if (pickPriorityClass(cur.fighter) !== bestClass) continue;
    if (!best) {
      best = cur;
      continue;
    }
    const depthDiff = cur.depth - best.depth;
    if (Math.abs(depthDiff) > PICK_DEPTH_TIE_M) {
      if (depthDiff < 0) best = cur;
      continue;
    }
    const rayDiff = cur.rayPerpDist - best.rayPerpDist;
    if (Math.abs(rayDiff) > PICK_RAY_TIE_M) {
      if (rayDiff < 0) best = cur;
      continue;
    }
    if (depthDiff < 0) {
      best = cur;
    }
  }
  return best ? best.fighter : null;
}

/**
 * Picks the next alive enemy fighter in ascending distance order (deterministic ID tie-break),
 * cycling from the player's currently selected target for Tab-key target switching.
 */
export function selectNextEnemyTarget(world: World, playerId: number): AnyCombatTarget | null {
  const player = world.fighters.find((f) => f.id === playerId);
  if (!player || player.state === 'dead') return null;
  const enemies = listEnemyTargets(world, player);
  if (enemies.length === 0) return null;
  if (player.targetId === null) {
    return enemies[0]!;
  }
  const curIdx = enemies.findIndex((e) => e.id === player.targetId);
  if (curIdx < 0) {
    return enemies[0]!;
  }
  return enemies[(curIdx + 1) % enemies.length]!;
}

/** The touch target button takes an enemy hero within this distance (m) before anything nearer. */
export const TOUCH_HERO_PRIORITY_M = 8;

/**
 * Touch target button: the nearest enemy hero within reach always wins (pressing again keeps that hero while still the nearest);
 * with no hero in reach it steps through all enemies like the keyboard key.
 */
export function pickTouchSwitchTarget(world: World, playerId: number): AnyCombatTarget | null {
  const player = world.fighters.find((f) => f.id === playerId);
  if (!player || player.state === 'dead') return null;
  const reach = Math.max(TOUCH_HERO_PRIORITY_M, getCharacter(player.characterId).attackRange ?? 0);
  const hero = listEnemyTargets(world, player).find(
    (e) => world.fighters.some((f) => f.id === e.id) && Math.hypot(e.x - player.x, e.z - player.z) <= reach,
  );
  return hero ?? selectNextEnemyTarget(world, playerId);
}

/** Enemies the player may target now, nearest first (ties by id). */
function listEnemyTargets(world: World, player: World['fighters'][number]): AnyCombatTarget[] {
  const playerId = player.id;

  const enemies: AnyCombatTarget[] = world.fighters.filter(
    (f) =>
      f.id !== playerId &&
      f.teamId !== player.teamId &&
      isFighterActive(f) &&
      isActorVisibleToTeam(world, f, player.teamId)
  );
  for (const b of world.bosses) {
    if (b.teamId !== player.teamId && isBossActive(b)) {
      enemies.push(b);
    }
  }
  if (world.config.mode === 'tamLo') {
    for (const m of world.minions) {
      if (m.teamId !== player.teamId && isMinionActive(m) && isActorVisibleToTeam(world, m, player.teamId)) {
        enemies.push(m);
      }
    }
    for (const s of world.structures) {
      if (s.teamId !== player.teamId && isStructureActive(s) && !isStructureInvulnerable(world, s)) {
        enemies.push(s);
      }
    }
    for (const m of world.tamLo?.monsters ?? []) {
      // 23d: monsters hidden in the fog cannot be cycled to.
      if (isMonsterActive(m) && isActorVisibleToTeam(world, m, player.teamId)) enemies.push(m);
    }
  }
  if (world.config.mode === 'tamLo') {
    for (let i = enemies.length - 1; i >= 0; i -= 1) {
      const e = enemies[i]!;
      const edge = Math.max(
        0,
        Math.hypot(e.x - player.x, e.z - player.z) -
          (isStructureActor(e) || isMonsterActor(e) ? Math.max(0, e.radius - TLC_FIGHTER_RADIUS) : 0),
      );
      if (edge > TAM_LO_AUTO_TARGET_RANGE) enemies.splice(i, 1);
    }
  }
  enemies.sort((a, b) => {
    const da = Math.hypot(a.x - player.x, a.z - player.z);
    const db = Math.hypot(b.x - player.x, b.z - player.z);
    const diff = da - db;
    if (Math.abs(diff) > 1e-6) return diff;
    return a.id - b.id;
  });
  return enemies;
}

/**
 * Translates DOM pointer and keyboard events into deterministic sim `Command`s:
 * - Left click enemy (capsule >= 0.75m, screen bbox + 16px, or nametag) -> `target` (autoAttack = true)
 * - Right click enemy (<= 250ms, <= 6px) -> `target` (autoAttack = false)
 * - Right drag (> 250ms or > 6px) -> camera orbit only (never selects target)
 * - Hover over enemy -> updates CSS sword/pointer cursor and notifies hover visual highlight
 * - Left click ground (`y = 0`) -> `move`
 * - Left mouse hold & drag -> `move` every 6 ticks if cursor target shifted > 0.3m
 * - `Tab` -> cycle target to next nearest alive enemy (Lôi đài) or toggle scoreboard (TLC, handled by HUD)
 * - `Q` -> cycle target to next nearest alive enemy in Thế Lực Chiến
 * - `F1` -> `skill phongLoi`, `1` -> HP potion (MP potion key `2` temporarily hidden)
 * - `preventDefault` on `F1`–`F10` and `Tab` so browser shortcuts/focus don't hijack gameplay
 */
export function createMatchInput(opts: MatchInputOptions): MatchInputHandle {
  const {
    domElement,
    camera,
    playerId,
    getWorld,
    getFighterRenderPos,
    getFighterPickBounds,
    getOpponentNametagRects,
    onHoverChange,
    onGroundMoveMarker,
  } = opts;
  let disabled = opts.disabled ?? false;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pendingCommands: Command[] = [];
  const rightClassifier = createRightPointerClassifier();

  let isLeftDragging = false;
  let rightUsedEventTimeStamp = false;
  let hasPointerPos = false;
  let lastClientX = 0;
  let lastClientY = 0;
  let lastSentMoveX = Number.NaN;
  let lastSentMoveZ = Number.NaN;
  let lastMoveTick = -HOLD_MOVE_INTERVAL_TICKS;
  let latestTickSeen = 0;
  let hoveredTargetId: number | null = null;
  /** 24a Mắt canh targeting mode (key 3 / ward slot click): left click plants, right click / Esc cancels. */
  let wardAim = false;
  /** Ward button drag (touch): the aimed spot, used instead of the cursor. */
  let wardTouchAim: { x: number; z: number } | null = null;
  /** 91b: directional aim skill (Cung Thủ F2 Xuyên Vân Tiễn). */
  let arrowAimSkill: string | null = null;
  let arrowAimDir: { dx: number; dz: number } | null = null;
  let arrowTouchCancel = false;
  /** 92: Kiếm Khách F2 Thiên Kiếm Giáng client wait state (state c) & chase transition tracker (state b -> c). */
  let skySwordWait = false;
  let wasChasingSkySword = false;
  let skySwordPendingCancel = false;
  let tpAimSlot: 0 | 1 | null = null;
  const stick = createTouchStick();
  let hoveredForbidden = false;
  let lastPickDebug: unknown = null;
  /** Ninja F1 auto-repeat (client-side input generation): re-sends the skill each time its cast ends. */
  let repeat: { skillId: string; phase: 'pending' | 'casting'; since: number } | null = null;

  const setHoveredTarget = (nextId: number | null, forbidden: boolean = false): void => {
    const nextForbidden = nextId === null && forbidden;
    if (hoveredTargetId !== nextId || hoveredForbidden !== nextForbidden) {
      hoveredTargetId = nextId;
      hoveredForbidden = nextForbidden;
      if (domElement.style) {
        domElement.style.cursor = nextId !== null ? HOVER_TARGET_CURSOR : nextForbidden ? 'not-allowed' : '';
      }
      if (domElement.dataset) {
        if (nextId !== null) {
          domElement.dataset.hoveredTargetId = String(nextId);
        } else {
          delete domElement.dataset.hoveredTargetId;
        }
        if (nextForbidden) {
          domElement.dataset.cursorForbidden = 'true';
        } else {
          delete domElement.dataset.cursorForbidden;
        }
      }
      onHoverChange?.(nextId);
    }
  };

  const resolvePickBounds = (fighterId: number): FighterPickBounds => {
    if (getFighterPickBounds) {
      return getFighterPickBounds(fighterId);
    }
    const p = getFighterRenderPos(fighterId);
    return {
      x: p.x,
      z: p.z,
      yOffset: 0,
      minX: p.x - DEFAULT_PICK_HALF_EXTENT_XZ,
      maxX: p.x + DEFAULT_PICK_HALF_EXTENT_XZ,
      minY: 0,
      maxY: DEFAULT_PICK_HEIGHT_M,
      minZ: p.z - DEFAULT_PICK_HALF_EXTENT_XZ,
      maxZ: p.z + DEFAULT_PICK_HALF_EXTENT_XZ,
    };
  };

  const updateRayFromClient = (
    clientX: number,
    clientY: number
  ): { ray: THREE.Ray; viewport: ViewportRect } | null => {
    const rect = domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    camera.updateMatrixWorld();
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
    return {
      ray: raycaster.ray,
      viewport: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    };
  };

  const isLocalDead = (world: World = getWorld()): boolean => {
    const me = world.fighters.find((f) => f.id === playerId);
    return !me || me.state === 'dead' || me.state === 'respawnHidden' || me.hp <= 0;
  };

  const pickOpponentDetailsAt = (
    clientX: number,
    clientY: number,
    allowStealthedClick: boolean = false
  ): { target: AnyCombatTarget | null; forbidden: boolean; wardId: number | null; clickedStealthed: boolean } => {
    const rayInfo = updateRayFromClient(clientX, clientY);
    if (!rayInfo) return { target: null, forbidden: false, wardId: null, clickedStealthed: false };
    const { ray, viewport } = rayInfo;

    const world = getWorld();
    const localPlayer = world.fighters.find((f) => f.id === playerId);
    if (
      !localPlayer ||
      localPlayer.state === 'dead' ||
      localPlayer.state === 'respawnHidden' ||
      localPlayer.hp <= 0
    ) {
      return { target: null, forbidden: false, wardId: null, clickedStealthed: false };
    }
    if (world.phase === 'tlcWait') return { target: null, forbidden: false, wardId: null, clickedStealthed: false };
    const localTeamId = localPlayer.teamId;
    const tightenNonHero = shouldTightenNonHeroPick(world, localPlayer);
    const nametagRects = getOpponentNametagRects ? getOpponentNametagRects() : [];
    const candidates: PickCandidateMetrics[] = [];
    const useCoarseReject = world.fighters.length > 10 || world.config.mode === 'tamLo';
    let invulnerableHit = false;

    const evaluateCandidate = (f: AnyCombatTarget): void => {
      const isStruct = isStructureActor(f);
      const isMinion = isMinionActor(f);
      const isMonster = isMonsterActor(f);
      const isNonHero = isStruct || isMinion || isMonster;
      const strictThis = tightenNonHero && isNonHero;
      const capScale = isBossActor(f)
        ? f.kind === 'large'
          ? 2.0
          : 1.5
        : isStruct
          ? Math.max(1.5, f.radius / PICK_CAPSULE_RADIUS)
          : isMinion && f.minionKind === 'siege'
            ? 1.15
            : 1.0;
      let nametagHit = false;
      if (!strictThis) {
        for (const nr of nametagRects) {
          if (nr.fighterId === f.id && isPointInScreenRect(clientX, clientY, nr)) {
            nametagHit = true;
            break;
          }
        }
      }

      if (useCoarseReject && !nametagHit) {
        const refY = isStruct ? 3.5 : 1.0 * capScale;
        const fx = f.x - ray.origin.x;
        const fy = refY - ray.origin.y;
        const fz = f.z - ray.origin.z;
        const proj = Math.max(0, fx * ray.direction.x + fy * ray.direction.y + fz * ray.direction.z);
        const cx = ray.origin.x + ray.direction.x * proj - f.x;
        const cy = ray.origin.y + ray.direction.y * proj - refY;
        const cz = ray.origin.z + ray.direction.z * proj - f.z;
        const rejectR = isStruct ? f.radius + 3.0 : 3.5 * capScale;
        if (cx * cx + cy * cy + cz * cz > rejectR * rejectR) {
          return;
        }
      }

      // 23d: jungle monsters use the drawn model box (render pick bounds); the sim body is the fallback while unloaded.
      const monster = isMonsterActor(f) ? f : null;
      const renderBounds = monster ? resolvePickBounds(f.id) : null;
      const monsterRenderOk =
        renderBounds !== null && monster !== null && Math.hypot(renderBounds.x - monster.x, renderBounds.z - monster.z) < 3;
      const bounds: FighterPickBounds = monster
        ? monsterRenderOk
          ? renderBounds!
          : {
              x: monster.x,
              z: monster.z,
              yOffset: tamLoGroundHeight(monster.x, monster.z),
              minX: monster.x - monster.radius,
              maxX: monster.x + monster.radius,
              minY: tamLoGroundHeight(monster.x, monster.z),
              maxY: tamLoGroundHeight(monster.x, monster.z) + 0.6 + monster.radius * 1.6,
              minZ: monster.z - monster.radius,
              maxZ: monster.z + monster.radius,
            }
        : resolvePickBounds(f.id);
      const yMin = isBossActor(f) || isStruct || monster ? bounds.minY : bounds.yOffset + PICK_CAPSULE_SEGMENT_MIN_Y;
      const yMax = isBossActor(f) || isStruct || monster ? bounds.maxY : bounds.yOffset + PICK_CAPSULE_SEGMENT_MAX_Y;
      const baseCapRadius = isStruct
        ? f.radius
        : monster
          ? Math.max(monster.radius, (bounds.maxX - bounds.minX) * 0.5) + 0.15
          : PICK_CAPSULE_RADIUS * capScale;
      const capRadius = strictThis ? baseCapRadius * (isStruct ? 0.55 : 0.5) : baseCapRadius;

      const capsuleHit = rayHitsVerticalCapsule(
        ray,
        bounds.x,
        bounds.z,
        yMin,
        yMax,
        capRadius
      );

      let screenHit = false;
      if (!capsuleHit && !strictThis && !(isStruct && isStructureInvulnerable(world, f))) {
        const screenRect = projectBoundsToScreenRect(bounds, viewport, camera, PICK_SCREEN_MARGIN_PX);
        if (screenRect && isPointInScreenRect(clientX, clientY, screenRect)) {
          screenHit = true;
        }
      }

      if (!capsuleHit && !screenHit && !nametagHit) {
        return;
      }

      if (isStruct && isStructureInvulnerable(world, f)) {
        invulnerableHit = true;
        return;
      }

      const centerY = (bounds.minY + bounds.maxY) * 0.5;
      const toX = bounds.x - ray.origin.x;
      const toY = centerY - ray.origin.y;
      const toZ = bounds.z - ray.origin.z;
      const tProj = Math.max(
        0,
        toX * ray.direction.x + toY * ray.direction.y + toZ * ray.direction.z
      );
      const depth = Math.hypot(toX, toY, toZ);
      const closestX = ray.origin.x + ray.direction.x * tProj;
      const closestY = ray.origin.y + ray.direction.y * tProj;
      const closestZ = ray.origin.z + ray.direction.z * tProj;
      const dySeg = Math.max(bounds.minY - closestY, 0, closestY - bounds.maxY);
      const rayPerpDist = Math.hypot(closestX - bounds.x, dySeg, closestZ - bounds.z);

      candidates.push({ fighter: f, depth, rayPerpDist });
    };

    for (const f of world.fighters) {
      if (
        f.id === playerId ||
        f.teamId === localTeamId ||
        !isFighterActive(f) ||
        !isActorVisibleToTeam(world, f, localTeamId)
      ) {
        continue;
      }
      evaluateCandidate(f);
    }
    for (const b of world.bosses) {
      if (b.teamId === localTeamId || !isBossActive(b)) {
        continue;
      }
      evaluateCandidate(b);
    }
    if (world.config.mode === 'tamLo') {
      for (const m of world.minions) {
        if (m.teamId === localTeamId || !isMinionActive(m) || !isActorVisibleToTeam(world, m, localTeamId)) {
          continue;
        }
        evaluateCandidate(m);
      }
      for (const s of world.structures) {
        if (s.teamId === localTeamId || !isStructureActive(s)) {
          continue;
        }
        evaluateCandidate(s);
      }
      for (const m of world.tamLo?.monsters ?? []) {
        // 23d: like minions, a monster in the fog (not drawn) cannot be clicked / hovered.
        if (isMonsterActive(m) && isActorVisibleToTeam(world, m, localTeamId)) evaluateCandidate(m);
      }
    }

    const chosen = selectBestPickCandidate(candidates);
    // 27: an enemy Mắt canh under the cursor competes with units. A unit whose body the ray really goes through keeps
    // the click unless the ward stands in front of it and the ray goes right through the ward too; a unit caught only by
    // its screen rect / name tag (ray outside its body) loses to a ward the ray passes closer to.
    const wardHit = world.config.mode === 'tamLo' ? pickTamLoEnemyWardHit(world, localTeamId === 1 ? 1 : 0, ray) : null;
    const c = chosen ? candidates.find((o) => o.fighter === chosen) : undefined;
    lastPickDebug = { unit: chosen?.id ?? null, unitDepth: c?.depth ?? null, unitRayDist: c?.rayPerpDist ?? null, ward: wardHit };
    if (wardHit) {
      let wardWins: boolean;
      if (!c) wardWins = true;
      else if (c.rayPerpDist <= PICK_CAPSULE_RADIUS) {
        const wardDepth = wardHit.depth;
        wardWins = wardHit.dist <= TAM_LO_WARD_SOLID_PICK_M && wardDepth < c.depth;
      } else wardWins = wardHit.dist < c.rayPerpDist;
      if (wardWins) return { target: null, forbidden: false, wardId: wardHit.targetId, clickedStealthed: false };
    }
    if (chosen) {
      return { target: chosen, forbidden: false, wardId: null, clickedStealthed: false };
    }

    // 90b: Only direct click/tap (never hover or hotkey targeting) may click-lock a stealthed enemy ninja
    // inside normal vision, using a tighter body-only capsule (no screen margin, no nametag hit, no magnet).
    if (allowStealthedClick && !invulnerableHit) {
      const stealthCandidates: PickCandidateMetrics[] = [];
      for (const f of world.fighters) {
        if (
          f.id === playerId ||
          f.teamId === localTeamId ||
          !isFighterActive(f) ||
          !isStealthedFrom(world, f, localTeamId) ||
          !isActorVisibleWithoutStealth(world, f, localTeamId)
        ) {
          continue;
        }
        const bounds = resolvePickBounds(f.id);
        const halfX = (bounds.maxX - bounds.minX) * 0.5;
        const halfZ = (bounds.maxZ - bounds.minZ) * 0.5;
        const tightRadius = Math.min(DEFAULT_PICK_HALF_EXTENT_XZ, Math.max(0.28, Math.max(halfX, halfZ)));
        if (!rayHitsVerticalCapsule(ray, bounds.x, bounds.z, bounds.minY, bounds.maxY, tightRadius)) {
          continue;
        }
        const centerY = (bounds.minY + bounds.maxY) * 0.5;
        const toX = bounds.x - ray.origin.x;
        const toY = centerY - ray.origin.y;
        const toZ = bounds.z - ray.origin.z;
        const tProj = Math.max(0, toX * ray.direction.x + toY * ray.direction.y + toZ * ray.direction.z);
        const depth = Math.hypot(toX, toY, toZ);
        const closestX = ray.origin.x + ray.direction.x * tProj;
        const closestY = ray.origin.y + ray.direction.y * tProj;
        const closestZ = ray.origin.z + ray.direction.z * tProj;
        const dySeg = Math.max(bounds.minY - closestY, 0, closestY - bounds.maxY);
        const rayPerpDist = Math.hypot(closestX - bounds.x, dySeg, closestZ - bounds.z);
        stealthCandidates.push({ fighter: f, depth, rayPerpDist });
      }
      const stealthChosen = selectBestPickCandidate(stealthCandidates);
      if (stealthChosen) {
        return { target: stealthChosen, forbidden: false, wardId: null, clickedStealthed: true };
      }
    }

    return { target: null, forbidden: invulnerableHit, wardId: null, clickedStealthed: false };
  };

  const isEnemyHeroActor = (world: World, target: AnyCombatTarget, localTeamId: 0 | 1): boolean =>
    !isBossActor(target) &&
    !isMinionActor(target) &&
    !isMonsterActor(target) &&
    !isStructureActor(target) &&
    target.teamId !== localTeamId &&
    target.id !== playerId &&
    isFighterActive(target) &&
    isActorVisibleToTeam(world, target, localTeamId);

  const isChasingSkySword = (me: World['fighters'][number] | undefined): boolean =>
    !!me && me.chaseSkillId === 'thienKiem' && me.state === 'chase';

  const syncSkySwordFromWorld = (world: World): { readonly mode: 'wait' | 'chase'; readonly targetId: number | null; readonly range: number } | null => {
    if (disabled || world.config.mode !== 'tamLo' || world.phase !== 'fighting') {
      skySwordWait = false;
      wasChasingSkySword = false;
      skySwordPendingCancel = false;
      return null;
    }
    const me = world.fighters.find((f) => f.id === playerId);
    if (!me || me.characterId !== 'kiemKhach' || me.state === 'dead' || me.state === 'respawnHidden' || me.hp <= 0) {
      skySwordWait = false;
      wasChasingSkySword = false;
      skySwordPendingCancel = false;
      return null;
    }
    if (isChasingSkySword(me)) {
      if (skySwordPendingCancel) {
        return null;
      }
      wasChasingSkySword = true;
      skySwordWait = false;
      const tgt = me.targetId !== null ? world.fighters.find((f) => f.id === me.targetId) : undefined;
      if (tgt && isEnemyHeroActor(world, tgt, me.teamId)) {
        return { mode: 'chase', targetId: tgt.id, range: THIEN_KIEM_RANGE };
      }
      return { mode: 'wait', targetId: null, range: THIEN_KIEM_RANGE };
    }
    if (wasChasingSkySword) {
      wasChasingSkySword = false;
      const cancelled = skySwordPendingCancel;
      skySwordPendingCancel = false;
      const castOrCd = me.cast?.skillId === 'thienKiem' || (me.cooldowns.thienKiem ?? 0) > 0;
      if (!cancelled && !castOrCd) {
        skySwordWait = true;
      }
    } else if (skySwordPendingCancel) {
      skySwordPendingCancel = false;
    }
    if (skySwordWait) {
      if ((me.cooldowns.thienKiem ?? 0) > 0 || me.level < (getSkillFor(me, 'thienKiem', undefined, undefined, world.config.mode)?.minLevel ?? 5)) {
        skySwordWait = false;
        return null;
      }
      return { mode: 'wait', targetId: null, range: THIEN_KIEM_RANGE };
    }
    return null;
  };

  const cancelSkySwordInternal = (sendStopIfChasing: boolean): void => {
    const world = getWorld();
    const me = world.fighters.find((f) => f.id === playerId);
    const chasing = isChasingSkySword(me) || me?.queuedSkillId === 'thienKiem';
    skySwordWait = false;
    wasChasingSkySword = false;
    if (sendStopIfChasing && chasing && me && me.cast === null) {
      skySwordPendingCancel = true;
      pendingCommands.push({ actor: playerId, type: 'move', x: quantizeCoord(me.x), z: quantizeCoord(me.z) });
    } else if (chasing) {
      skySwordPendingCancel = true;
    }
  };

  const refreshHoverInternal = (): void => {
    if (disabled || !hasPointerPos || isLeftDragging || rightClassifier.isDrag() || wardAim || arrowAimSkill !== null) {
      setHoveredTarget(null, false);
      if (arrowAimSkill !== null && domElement.style) {
        domElement.style.cursor = 'crosshair';
      }
      return;
    }
    const world = getWorld();
    const sky = syncSkySwordFromWorld(world);
    if (sky !== null) {
      const me = world.fighters.find((f) => f.id === playerId);
      const res = pickOpponentDetailsAt(lastClientX, lastClientY);
      if (me && res.target && isEnemyHeroActor(world, res.target, me.teamId)) {
        setHoveredTarget(res.target.id, false);
        if (domElement.style) domElement.style.cursor = 'crosshair';
      } else {
        setHoveredTarget(null, false);
      }
      return;
    }
    const res = pickOpponentDetailsAt(lastClientX, lastClientY);
    // 27: an enemy ward under the cursor shows the attack cursor too.
    setHoveredTarget(res.target ? res.target.id : res.wardId, res.forbidden);
  };

  const raycastGround = (ray: THREE.Ray): { x: number; z: number } | null => {
    if (getWorld().config.mode === 'tamLo') {
      return raycastTamLoGround(ray);
    }
    const dy = ray.direction.y;
    if (Math.abs(dy) < 1e-5) return null;
    const t = -ray.origin.y / dy;
    if (t <= 0) return null;
    return {
      x: ray.origin.x + ray.direction.x * t,
      z: ray.origin.z + ray.direction.z * t,
    };
  };

  const canAimWard = (world: World = getWorld()): boolean => {
    if (disabled || world.config.mode !== 'tamLo' || world.phase !== 'fighting' || isLocalDead(world)) return false;
    const me = world.fighters.find((f) => f.id === playerId);
    return !!me && me.inv.wards > 0;
  };

  const canAimArrow = (skillId: string, world: World = getWorld()): boolean => {
    if (disabled || world.config.mode !== 'tamLo' || world.phase !== 'fighting' || isLocalDead(world)) return false;
    const me = world.fighters.find((f) => f.id === playerId);
    if (!me) return false;
    const skill = getSkillFor(me, skillId, undefined, undefined, world.config.mode);
    if (!skill || !skill.aimSkill) return false;
    if (skill.minLevel !== undefined && me.level < skill.minLevel) return false;
    if (!getCharacter(me.characterId, world.config.balance, world.config.mode).skills.includes(skillId)) return false;
    if ((me.cooldowns[skillId] ?? 0) > 0 || me.mp < skill.mpCost) return false;
    return true;
  };

  const clearArrowAim = (): void => {
    arrowAimSkill = null;
    arrowAimDir = null;
    arrowTouchCancel = false;
    if (domElement.style && domElement.style.cursor === 'crosshair') {
      domElement.style.cursor = '';
    }
  };

  const setArrowDirFromWorld = (wx: number, wz: number): boolean => {
    const world = getWorld();
    const me = world.fighters.find((f) => f.id === playerId);
    if (!me) return false;
    const rx = wx - me.x;
    const rz = wz - me.z;
    const len = Math.hypot(rx, rz);
    if (!Number.isFinite(len) || len < XUYEN_VAN_TIEN_MIN_AIM_DIST) return false;
    arrowAimDir = { dx: rx / len, dz: rz / len };
    arrowTouchCancel = false;
    return true;
  };

  const buildArrowAimState = (): ArrowAimState | null => {
    if (arrowAimSkill === null) return null;
    if (!canAimArrow(arrowAimSkill)) {
      clearArrowAim();
      return null;
    }
    if (arrowTouchCancel || !arrowAimDir) return null;
    const world = getWorld();
    const me = world.fighters.find((f) => f.id === playerId);
    if (!me) return null;
    const half = world.config.arenaHalfSize;
    const ray = getBigArrowRay(me.x, me.z, me.x + arrowAimDir.dx * 10, me.z + arrowAimDir.dz * 10, half);
    if (!ray) return null;
    const tDist = Math.min(ray.length, 10);
    const targetX = quantizeWardCoord(Math.max(-half, Math.min(half, me.x + ray.dx * tDist)));
    const targetZ = quantizeWardCoord(Math.max(-half, Math.min(half, me.z + ray.dz * tDist)));
    return {
      skillId: arrowAimSkill,
      dx: ray.dx,
      dz: ray.dz,
      endX: ray.endX,
      endZ: ray.endZ,
      targetX,
      targetZ,
      valid: Math.hypot(targetX - me.x, targetZ - me.z) >= XUYEN_VAN_TIEN_MIN_AIM_DIST,
    };
  };

  const toggleArrowAimInternal = (skillId: string): boolean => {
    if (arrowAimSkill === skillId) {
      clearArrowAim();
      return false;
    }
    const world = getWorld();
    if (!canAimArrow(skillId, world)) return false;
    const me = world.fighters.find((f) => f.id === playerId)!;
    wardAim = false;
    wardTouchAim = null;
    tpAimSlot = null;
    arrowAimSkill = skillId;
    arrowTouchCancel = false;
    let initDir = false;
    if (hasPointerPos) {
      const rayInfo = updateRayFromClient(lastClientX, lastClientY);
      const hit = rayInfo ? raycastGround(rayInfo.ray) : null;
      if (hit) initDir = setArrowDirFromWorld(hit.x, hit.z);
    }
    if (!initDir) {
      const fx = Math.sin(me.facing);
      const fz = Math.cos(me.facing);
      const fl = Math.hypot(fx, fz);
      arrowAimDir = fl > 1e-5 ? { dx: fx / fl, dz: fz / fl } : { dx: 1, dz: 0 };
    }
    setHoveredTarget(null, false);
    if (domElement.style) domElement.style.cursor = 'crosshair';
    return true;
  };

  const fireArrowAimToward = (wx?: number, wz?: number): boolean => {
    if (arrowAimSkill === null) return false;
    const skillId = arrowAimSkill;
    if (!canAimArrow(skillId)) {
      clearArrowAim();
      return false;
    }
    const world = getWorld();
    const me = world.fighters.find((f) => f.id === playerId)!;
    const half = world.config.arenaHalfSize;
    let dx = arrowAimDir?.dx ?? 0;
    let dz = arrowAimDir?.dz ?? 0;
    let cmdX = Number.NaN;
    let cmdZ = Number.NaN;
    if (wx !== undefined && wz !== undefined) {
      const qx = quantizeWardCoord(wx);
      const qz = quantizeWardCoord(wz);
      if (Math.abs(qx) <= half && Math.abs(qz) <= half && Math.hypot(qx - me.x, qz - me.z) >= XUYEN_VAN_TIEN_MIN_AIM_DIST) {
        cmdX = qx;
        cmdZ = qz;
      } else {
        const ray = getBigArrowRay(me.x, me.z, wx, wz, half);
        if (ray) {
          dx = ray.dx;
          dz = ray.dz;
        }
      }
    }
    if (!Number.isFinite(cmdX) || !Number.isFinite(cmdZ)) {
      const ray = getBigArrowRay(me.x, me.z, me.x + dx * 10, me.z + dz * 10, half);
      if (!ray || ray.length < XUYEN_VAN_TIEN_MIN_AIM_DIST) {
        clearArrowAim();
        return false;
      }
      const dist = Math.min(ray.length, Math.max(XUYEN_VAN_TIEN_MIN_AIM_DIST + 0.5, 10));
      cmdX = quantizeWardCoord(Math.max(-half, Math.min(half, me.x + ray.dx * dist)));
      cmdZ = quantizeWardCoord(Math.max(-half, Math.min(half, me.z + ray.dz * dist)));
      if (Math.abs(cmdX) > half || Math.abs(cmdZ) > half || Math.hypot(cmdX - me.x, cmdZ - me.z) < XUYEN_VAN_TIEN_MIN_AIM_DIST) {
        cmdX = quantizeWardCoord(Math.max(-half, Math.min(half, ray.endX)));
        cmdZ = quantizeWardCoord(Math.max(-half, Math.min(half, ray.endZ)));
      }
    }
    pendingCommands.push({ actor: playerId, type: 'aimSkill', skillId, x: cmdX, z: cmdZ });
    clearArrowAim();
    return true;
  };

  /** Ground point under the cursor, quantized like the wire (0.1m), with the sim's own validity rule. */
  const wardAimAtCursor = (): { x: number; z: number; valid: boolean } | null => {
    if (!wardAim || (!hasPointerPos && !wardTouchAim)) return null;
    const world = getWorld();
    const me = world.fighters.find((f) => f.id === playerId);
    if (!me) return null;
    if (wardTouchAim) {
      return { ...wardTouchAim, valid: me.inv.wards > 0 && isTamLoWardSpotValid(me, wardTouchAim.x, wardTouchAim.z) };
    }
    const rayInfo = updateRayFromClient(lastClientX, lastClientY);
    if (!rayInfo) return null;
    const hit = raycastGround(rayInfo.ray);
    if (!hit) return null;
    const x = quantizeWardCoord(hit.x);
    const z = quantizeWardCoord(hit.z);
    return { x, z, valid: me.inv.wards > 0 && isTamLoWardSpotValid(me, x, z) };
  };

  const triggerSubSkill = (slot: 0 | 1, fromTouch = false): void => {
    const world = getWorld();
    if (world.config.mode !== 'tamLo' || world.phase !== 'fighting') return;
    const me = world.fighters.find((f) => f.id === playerId);
    if (!me || !me.subSkills || me.subSkills.cooldowns[slot] > 0) return;
    const id = me.subSkills.slots[slot];
    if (id === 'flash') {
      let x: number | undefined;
      let z: number | undefined;
      if (!fromTouch && hasPointerPos) {
        const rayInfo = updateRayFromClient(lastClientX, lastClientY);
        const hit = rayInfo ? raycastGround(rayInfo.ray) : null;
        if (hit) {
          x = quantizeWardCoord(hit.x);
          z = quantizeWardCoord(hit.z);
        }
      }
      pendingCommands.push({
        actor: playerId,
        type: 'subSkill',
        slot,
        ...(x !== undefined && z !== undefined ? { x, z } : {}),
      });
      return;
    }
    if (id === 'teleport') {
      // 79: Pressing the teleport hotkey again cancels teleport aim and snaps camera back to hero.
      if (tpAimSlot === slot) {
        tpAimSlot = null;
        return;
      }
      if (fromTouch) {
        tpAimSlot = null;
        pendingCommands.push({ actor: playerId, type: 'subSkill', slot });
      } else {
        wardAim = false;
        clearArrowAim();
        tpAimSlot = slot;
      }
      return;
    }
    if (id === 'ignite' || id === 'exhaust') {
      let targetId: number | undefined;
      if (!fromTouch && hasPointerPos) {
        const pick = pickOpponentDetailsAt(lastClientX, lastClientY).target;
        if (pick && pick.teamId !== me.teamId && !isMinionActor(pick) && !isMonsterActor(pick) && !isStructureActor(pick)) {
          targetId = pick.id;
        }
      }
      pendingCommands.push({
        actor: playerId,
        type: 'subSkill',
        slot,
        ...(targetId !== undefined ? { targetId } : {}),
      });
      return;
    }
    pendingCommands.push({ actor: playerId, type: 'subSkill', slot });
  };

  const onAimEscape = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && arrowAimSkill !== null) {
      clearArrowAim();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === 'Escape' && syncSkySwordFromWorld(getWorld()) !== null) {
      cancelSkySwordInternal(true);
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.key === 'Escape' && tpAimSlot !== null) {
      tpAimSlot = null;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (!wardAim || e.key !== 'Escape') return;
    wardAim = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  /** Left click / tap on a unit or ward: first press selects, pressing the selected one attacks. True when something was hit. */
  const pressPicked = (pickRes: ReturnType<typeof pickOpponentDetailsAt>): boolean => {
    if (pickRes.target) {
      const hitOpponent = pickRes.target;
      // First click only selects; clicking the already-selected target chases + attacks.
      let selectedId: number | null = getWorld().fighters.find((f) => f.id === playerId)?.targetId ?? null;
      for (const c of pendingCommands) {
        if (c.type === 'target' && c.actor === playerId) selectedId = c.targetId;
      }
      pendingCommands.push({
        actor: playerId,
        type: 'target',
        targetId: hitOpponent.id,
        autoAttack: selectedId === hitOpponent.id,
        ...(pickRes.clickedStealthed ? { clicked: true } : {}),
      });
      return true;
    }
    if (pickRes.wardId !== null) {
      // 27: left click on a visible enemy Mắt canh attacks it at once (a ward has no target card to inspect first).
      pendingCommands.push({ actor: playerId, type: 'target', targetId: pickRes.wardId, autoAttack: true });
      return true;
    }
    return false;
  };

  const castSkill = (skillId: string, characterId: string | null | undefined): void => {
    const world = getWorld();
    const ch = getCharacter(characterId, world.config.balance, world.config.mode);
    const me = world.fighters.find((f) => f.id === playerId);
    const def = me ? getSkillFor(me, skillId, undefined, undefined, world.config.mode) : undefined;
    if (me && def && def.minLevel !== undefined && me.level < def.minLevel) {
      opts.onNotice?.(t('skill.lockedLevel', { level: def.minLevel }));
      return;
    }
    if (me && def?.aimSkill) {
      toggleArrowAimInternal(skillId);
      return;
    }
    if (me && def?.heroOnly) {
      if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || isLocalDead(world)) return;
      const curSky = syncSkySwordFromWorld(world);
      if (curSky !== null || me.queuedSkillId === skillId) {
        cancelSkySwordInternal(true);
        return;
      }
      if ((me.cooldowns[skillId] ?? 0) > 0 || me.cast?.skillId === skillId) return;
      wardAim = false;
      wardTouchAim = null;
      tpAimSlot = null;
      clearArrowAim();
      const lockedHero =
        me.targetId !== null ? world.fighters.find((f) => f.id === me.targetId) : undefined;
      if (lockedHero && isEnemyHeroActor(world, lockedHero, me.teamId)) {
        skySwordWait = false;
        skySwordPendingCancel = false;
        repeat = null;
        stick.onAction();
        pendingCommands.push({ actor: playerId, type: 'skill', skillId });
      } else {
        skySwordWait = true;
        skySwordPendingCancel = false;
      }
      return;
    }
    if (skillId === 'baoDoc' && me?.characterId === 'ninja' && (me.docTan ?? 0) <= 0) {
      opts.onNotice?.(t('ninja.needDocTan'));
      return;
    }
    if (skillId === 'cotTran' && me && !me.cotTranOn && me.hp < COT_TRAN_MIN_HP) {
      opts.onNotice?.(t('bachPhong.needHp300'));
      return;
    }
    if (skillId === 'tangHinh' && me?.characterId === 'ninja' && (me.cooldowns.tangHinh ?? 0) <= 0) {
      repeat = null;
      // Drop any pending attack/skill commands queued before entering stealth (keep shopping commands intact).
      for (let i = pendingCommands.length - 1; i >= 0; i -= 1) {
        const c = pendingCommands[i]!;
        if (c.actor === playerId && (c.type === 'skill' || (c.type === 'target' && c.autoAttack))) {
          pendingCommands.splice(i, 1);
        }
      }
      pendingCommands.push({ actor: playerId, type: 'skill', skillId });
      return;
    }
    pendingCommands.push({ actor: playerId, type: 'skill', skillId });
    if (skillId === 'kinhCong' || skillId === 'cuongKhi' || skillId === 'longQuyen' || skillId === 'cotTran') return; // instant buff/toggle: never cancels F1 auto-repeat / movement
    stick.onAction();
    repeat = ch.autoRepeatF1 && skillId === ch.skills[0] ? { skillId, phase: 'pending', since: latestTickSeen } : null;
  };

  const usePotion = (tamLo: boolean): void => {
    pendingCommands.push(
      tamLo ? { actor: playerId, type: 'useItem', kind: 'potion' } : { actor: playerId, type: 'potion', kind: 'hp' },
    );
  };

  /** Screen vector (x right, y down) -> world direction on the ground, for the current camera heading. */
  const screenToWorldDir = (v: { readonly x: number; readonly y: number }): { x: number; z: number } => {
    const f = camera.getWorldDirection(new THREE.Vector3());
    const len = Math.hypot(f.x, f.z) || 1;
    const fx = f.x / len;
    const fz = f.z / len;
    return { x: -fz * v.x - fx * v.y, z: fx * v.x - fz * v.y };
  };
  let stickVec: { x: number; y: number } | null = null;

  const onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return; // fingers are handled by the on-screen controls
    if (disabled || e.target !== domElement) return;
    hasPointerPos = true;
    lastClientX = e.clientX;
    lastClientY = e.clientY;

    if (arrowAimSkill !== null) {
      if (!canAimArrow(arrowAimSkill)) {
        clearArrowAim();
        isLeftDragging = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.button === 2) {
        clearArrowAim();
        isLeftDragging = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.button === 0) {
        const rayInfo = updateRayFromClient(e.clientX, e.clientY);
        const hit = rayInfo ? raycastGround(rayInfo.ray) : null;
        if (hit) fireArrowAimToward(hit.x, hit.z);
        else fireArrowAimToward();
        isLeftDragging = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    if (tpAimSlot !== null) {
      if (e.button === 2) {
        tpAimSlot = null;
        e.preventDefault();
        return;
      }
      if (e.button === 0) {
        const rayInfo = updateRayFromClient(e.clientX, e.clientY);
        const hit = rayInfo ? raycastGround(rayInfo.ray) : null;
        const w = getWorld();
        const me = w.fighters.find((f) => f.id === playerId);
        // 79: Only start channeling when clicking a valid allied target on the 3D map.
        if (hit && me && pickTeleportDestination(w, me, hit.x, hit.z) !== null) {
          pendingCommands.push({
            actor: playerId,
            type: 'subSkill',
            slot: tpAimSlot,
            x: quantizeWardCoord(hit.x),
            z: quantizeWardCoord(hit.z),
          });
          tpAimSlot = null;
        }
        isLeftDragging = false;
        e.preventDefault();
        return;
      }
    }

    if (wardAim) {
      if (!canAimWard()) {
        wardAim = false;
      } else if (e.button === 2) {
        wardAim = false;
        return;
      } else if (e.button === 0) {
        const aim = wardAimAtCursor();
        // An invalid spot keeps the targeting mode (no auto-clamp); a valid one plants the ward.
        if (aim && aim.valid) {
          pendingCommands.push({ actor: playerId, type: 'placeWard', x: aim.x, z: aim.z });
          wardAim = false;
        }
        isLeftDragging = false;
        return;
      }
    }

    if (e.button === 2) {
      rightUsedEventTimeStamp = typeof e.timeStamp === 'number' && Number.isFinite(e.timeStamp);
      const ts = rightUsedEventTimeStamp ? e.timeStamp : performance.now();
      rightClassifier.begin(e.clientX, e.clientY, ts);
      return;
    }

    if (e.button !== 0) return;

    const world = getWorld();
    if (isLocalDead(world)) {
      isLeftDragging = false;
      return;
    }

    const skyState = syncSkySwordFromWorld(world);
    if (skyState !== null) {
      const me = world.fighters.find((f) => f.id === playerId)!;
      const pickRes = pickOpponentDetailsAt(e.clientX, e.clientY, false);
      if (pickRes.target && isEnemyHeroActor(world, pickRes.target, me.teamId)) {
        skySwordWait = false;
        wasChasingSkySword = false;
        skySwordPendingCancel = false;
        repeat = null;
        stick.onAction();
        pendingCommands.push({ actor: playerId, type: 'target', targetId: pickRes.target.id, autoAttack: false });
        pendingCommands.push({ actor: playerId, type: 'skill', skillId: 'thienKiem' });
        isLeftDragging = false;
        return;
      }
      if (pickRes.target || pickRes.wardId !== null) {
        // Ignore clicks on minions/monsters/structures/wards while picking a hero for Thiên Kiếm Giáng.
        isLeftDragging = false;
        return;
      }
      const rayInfo = updateRayFromClient(e.clientX, e.clientY);
      if (!rayInfo) return;
      const groundHit = raycastGround(rayInfo.ray);
      if (groundHit) {
        if (skyState.mode === 'chase') {
          wasChasingSkySword = false;
          skySwordPendingCancel = true;
          skySwordWait = false;
        }
        pendingCommands.push({ actor: playerId, type: 'move', x: groundHit.x, z: groundHit.z });
        lastSentMoveX = groundHit.x;
        lastSentMoveZ = groundHit.z;
        lastMoveTick = latestTickSeen;
        isLeftDragging = true;
        setHoveredTarget(null);
        onGroundMoveMarker?.(groundHit.x, groundHit.z);
      }
      return;
    }

    const pickRes = pickOpponentDetailsAt(e.clientX, e.clientY, true);
    if (pressPicked(pickRes)) {
      setHoveredTarget(pickRes.clickedStealthed ? null : (pickRes.target?.id ?? pickRes.wardId), false);
      isLeftDragging = false;
      return;
    }
    if (pickRes.forbidden) {
      setHoveredTarget(null, true);
      isLeftDragging = false;
      return;
    }

    const rayInfo = updateRayFromClient(e.clientX, e.clientY);
    if (!rayInfo) return;
    const groundHit = raycastGround(rayInfo.ray);
    if (groundHit) {
      pendingCommands.push({
        actor: playerId,
        type: 'move',
        x: groundHit.x,
        z: groundHit.z,
      });
      lastSentMoveX = groundHit.x;
      lastSentMoveZ = groundHit.z;
      lastMoveTick = latestTickSeen;
      isLeftDragging = true;
      setHoveredTarget(null);
      onGroundMoveMarker?.(groundHit.x, groundHit.z);
    }
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (disabled || e.pointerType === 'touch') return;
    if (e.target === domElement) {
      hasPointerPos = true;
    }
    lastClientX = e.clientX;
    lastClientY = e.clientY;
    if (rightClassifier.isActive()) {
      if (typeof e.buttons === 'number' && (e.buttons & 2) === 0) {
        rightClassifier.cancel();
      } else {
        rightClassifier.move(e.clientX, e.clientY);
      }
    }
    if (isLeftDragging && typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
      isLeftDragging = false;
    }
    if (e.target !== domElement) {
      setHoveredTarget(null);
      return;
    }
    if (arrowAimSkill !== null) {
      const rayInfo = updateRayFromClient(e.clientX, e.clientY);
      const hit = rayInfo ? raycastGround(rayInfo.ray) : null;
      if (hit) setArrowDirFromWorld(hit.x, hit.z);
    }
    refreshHoverInternal();
  };

  const onPointerLeave = (): void => {
    hasPointerPos = false;
    setHoveredTarget(null);
  };

  const onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    if (e.button === 0) {
      isLeftDragging = false;
      if (hasPointerPos && e.target === domElement) {
        refreshHoverInternal();
      }
      return;
    }
    if (e.button === 2) {
      if (e.type === 'pointercancel') {
        rightClassifier.cancel();
        refreshHoverInternal();
        return;
      }
      const ts =
        rightUsedEventTimeStamp && typeof e.timeStamp === 'number' && Number.isFinite(e.timeStamp)
          ? e.timeStamp
          : performance.now();
      const gesture = rightClassifier.end(e.clientX, e.clientY, ts);
      if (!disabled && gesture === 'click') {
        const wNow = getWorld();
        const skyState = syncSkySwordFromWorld(wNow);
        if (skyState !== null) {
          const me = wNow.fighters.find((f) => f.id === playerId)!;
          const pickRes = pickOpponentDetailsAt(e.clientX, e.clientY, false);
          if (pickRes.target && isEnemyHeroActor(wNow, pickRes.target, me.teamId)) {
            skySwordWait = false;
            wasChasingSkySword = false;
            skySwordPendingCancel = false;
            repeat = null;
            stick.onAction();
            pendingCommands.push({ actor: playerId, type: 'target', targetId: pickRes.target.id, autoAttack: false });
            pendingCommands.push({ actor: playerId, type: 'skill', skillId: 'thienKiem' });
          }
          if (hasPointerPos && e.target === domElement) {
            refreshHoverInternal();
          }
          return;
        }
        const pickRes = pickOpponentDetailsAt(e.clientX, e.clientY, true);
        if (pickRes.target) {
          const hitOpponent = pickRes.target;
          setHoveredTarget(pickRes.clickedStealthed ? null : hitOpponent.id, false);
          // 16l: characters without a normal attack of their own (Bách Phong) attack with F1 on a right click too.
          // 16ag Tam Lộ: click chuột phải lên lính/công trình địch sẽ nhắm & tự đánh ngay.
          const meChar = getWorld().fighters.find((f) => f.id === playerId)?.characterId;
          pendingCommands.push({
            actor: playerId,
            type: 'target',
            targetId: hitOpponent.id,
            autoAttack:
              getCharacter(meChar).normalIsF1 === true ||
              isMinionActor(hitOpponent) ||
              isMonsterActor(hitOpponent) ||
              isStructureActor(hitOpponent),
            ...(pickRes.clickedStealthed ? { clicked: true } : {}),
          });
        } else if (pickRes.wardId !== null) {
          // 26a/27: right-click an enemy Mắt canh the team sees -> basic-attack it.
          setHoveredTarget(pickRes.wardId, false);
          pendingCommands.push({ actor: playerId, type: 'target', targetId: pickRes.wardId, autoAttack: true });
        } else if (pickRes.forbidden) {
          setHoveredTarget(null, true);
        }
      }
      if (hasPointerPos && e.target === domElement) {
        refreshHoverInternal();
      }
    }
  };

  const onWindowBlur = (): void => {
    stickVec = null;
    stick.set(null);
    isLeftDragging = false;
    hasPointerPos = false;
    rightClassifier.cancel();
    setHoveredTarget(null);
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    const isTabKey = e.key === 'Tab' || e.code === 'Tab';
    const isSpaceKey = e.code === 'Space' || e.key === ' ';
    if (/^F([1-9]|10)$/.test(e.key) || isTabKey || isSpaceKey) {
      e.preventDefault();
    }
    if (isSpaceKey && !disabled && opts.onCenterCamera) {
      opts.onCenterCamera();
      return;
    }
    if (disabled || e.repeat) return;

    const world = getWorld();
    const isTlc = world.config.mode === 'theLucChien' || world.config.mode === 'tamLo';
    const me = world.fighters.find((f) => f.id === playerId);
    if (!me || me.state === 'dead' || me.state === 'respawnHidden' || me.hp <= 0) {
      repeat = null;
      return;
    }
    if (world.phase === 'tlcWait') {
      repeat = null;
      return;
    }


    if (world.config.mode === 'tamLo' && (e.code === 'KeyB' || e.key === 'b' || e.key === 'B')) {
      pendingCommands.push({ actor: playerId, type: 'recall' });
      repeat = null;
      return;
    }

    const isQKey = e.code === 'KeyQ' || e.key === 'q' || e.key === 'Q';
    const isTargetSwitchKey = isTlc ? isQKey : isTabKey;
    if (isTargetSwitchKey) {
      const nextTarget = selectNextEnemyTarget(world, playerId);
      if (nextTarget) {
        pendingCommands.push({
          actor: playerId,
          type: 'target',
          targetId: nextTarget.id,
          autoAttack: false,
        });
      }
    } else if (!isTabKey) {
      // 26b: J = Mắt canh (Tam Lộ); F1–F10 / 1–0 = hotbar slot (Tam Lộ has its own layout with potion + ward).
      const hotMode = world.config.mode === 'tamLo' ? 'tamLo' : undefined;
      const hk = resolveHotbarKey(e, getHotbarStore().get(me.characterId, hotMode), hotMode);
      if (!hk) return;
      if (hk.kind === 'ward') {
        tpAimSlot = null;
        clearArrowAim();
        if (wardAim) wardAim = false;
        else if (canAimWard(world)) wardAim = true;
      } else if (hk.kind === 'subSkill') {
        triggerSubSkill(hk.slot, false);
      } else if (hk.kind === 'potion') {
        usePotion(hotMode === 'tamLo');
      } else {
        castSkill(hk.skillId, me.characterId);
      }
    }
  };

  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('pointerleave', onPointerLeave);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keydown', onAimEscape, true);

  return {
    runAction(action: TouchAction): void {
      if (disabled || isLocalDead()) return;
      const world = getWorld();
      if (world.phase === 'tlcWait') return;
      const tamLo = world.config.mode === 'tamLo';
      if (action === 'switchTarget') {
        const next = pickTouchSwitchTarget(world, playerId);
        if (next && next.id !== world.fighters.find((f) => f.id === playerId)?.targetId) {
          pendingCommands.push({ actor: playerId, type: 'target', targetId: next.id, autoAttack: false });
        }
      } else if (action === 'recall') {
        if (!tamLo) return;
        stick.onAction();
        repeat = null;
        pendingCommands.push({ actor: playerId, type: 'recall' });
      } else if (action === 'potion') {
        usePotion(tamLo);
      } else if ('subSkillSlot' in action) {
        triggerSubSkill(action.subSkillSlot, true);
      } else {
        castSkill(action.skillId, world.fighters.find((f) => f.id === playerId)?.characterId);
      }
    },
    setStick(v): void {
      stickVec = v && !disabled ? { x: v.x, y: v.y } : null;
      stick.set(stickVec ? screenToWorldDir(stickVec) : null);
    },
    tapAt(clientX: number, clientY: number): void {
      if (disabled || isLocalDead()) return;
      if (arrowAimSkill !== null) {
        const rayInfo = updateRayFromClient(clientX, clientY);
        const hit = rayInfo ? raycastGround(rayInfo.ray) : null;
        if (hit) fireArrowAimToward(hit.x, hit.z);
        else fireArrowAimToward();
        return;
      }
      const wNow = getWorld();
      if (syncSkySwordFromWorld(wNow) !== null) {
        const me = wNow.fighters.find((f) => f.id === playerId)!;
        const pickRes = pickOpponentDetailsAt(clientX, clientY, false);
        if (pickRes.target && isEnemyHeroActor(wNow, pickRes.target, me.teamId)) {
          skySwordWait = false;
          wasChasingSkySword = false;
          skySwordPendingCancel = false;
          repeat = null;
          stick.onAction();
          pendingCommands.push({ actor: playerId, type: 'target', targetId: pickRes.target.id, autoAttack: false });
          pendingCommands.push({ actor: playerId, type: 'skill', skillId: 'thienKiem' });
        }
        return;
      }
      if (pressPicked(pickOpponentDetailsAt(clientX, clientY, true))) stick.onAction();
    },
    aimWardBy(v): void {
      if (!canAimWard()) return;
      wardAim = true;
      const me = getWorld().fighters.find((f) => f.id === playerId)!;
      const d = screenToWorldDir(v);
      const len = Math.hypot(d.x, d.z);
      const reach = Math.min(1, len) * (TAM_LO_WARD_PLACE_RANGE - 0.2);
      const at = (r: number): { x: number; z: number } => ({
        x: quantizeWardCoord(me.x + (len > 0 ? d.x / len : 0) * r),
        z: quantizeWardCoord(me.z + (len > 0 ? d.z / len : 0) * r),
      });
      wardTouchAim = at(reach);
      for (let r = reach; r >= 0; r -= 0.4) {
        const p = at(r);
        if (isTamLoWardSpotValid(me, p.x, p.z)) {
          wardTouchAim = p;
          break;
        }
      }
    },
    releaseWard(plant: boolean): void {
      const aim = plant && wardAim && canAimWard() ? wardAimAtCursor() : null;
      if (aim?.valid) pendingCommands.push({ actor: playerId, type: 'placeWard', x: aim.x, z: aim.z });
      wardAim = false;
      wardTouchAim = null;
    },
    pollTickCommands(currentTick: number): Command[] {
      latestTickSeen = currentTick;
      if (isLocalDead()) {
        repeat = null;
        clearArrowAim();
        skySwordWait = false;
        wasChasingSkySword = false;
        skySwordPendingCancel = false;
        isLeftDragging = false;
        if (!stickVec) stick.reset();
        // 16am: a dead hero can still buy / sell (the sim allows it); everything else is dropped.
        const shopOnly = pendingCommands.filter((c) => c.type === 'buy' || c.type === 'sell');
        pendingCommands.length = 0;
        return shopOnly;
      }
      syncSkySwordFromWorld(getWorld());
      if (!disabled) {
        // The heading follows the camera, so the held stick is converted again every tick.
        if (stickVec) stick.set(screenToWorldDir(stickVec));
        const w = getWorld();
        const me = w.fighters.find((f) => f.id === playerId);
        const p = me ? stick.step(w, me, currentTick) : null;
        if (p) pendingCommands.push({ actor: playerId, type: 'move', x: p.x, z: p.z });
      }
      const out = pendingCommands.splice(0, pendingCommands.length);
      // Auto-repeat: any move / target / other skill stops the loop. Potions (manual or auto) do not.
      if (repeat) {
        const rp = repeat;
        if (disabled || out.some(
            (c) =>
              !(
                c.type === 'potion' ||
                c.type === 'buy' ||
                c.type === 'sell' ||
                (c.type === 'useItem' && c.kind === 'potion') ||
                c.type === 'placeWard' ||
                (c.type === 'skill' && c.skillId === rp.skillId)
              ),
          )) {
          repeat = null;
        } else {
          const w = getWorld();
          const me = w.fighters.find((f) => f.id === playerId);
          const tgt = me && me.targetId !== null ? findAnyCombatTarget(w, me.targetId) : undefined;
          // Right after the key press the sim may not have auto-selected a target yet (resolved when the cast command runs).
          const waitingForTarget = !tgt && rp.phase === 'pending' && currentTick - rp.since < 20;
          if (
            !me ||
            me.state === 'dead' ||
            w.phase !== 'fighting' ||
            (me.characterId === 'ninja' && me.tangHinhTicks > 0) ||
            (rp.skillId === 'baoDoc' && (me.docTan ?? 0) <= 0) ||
            (!waitingForTarget && (!tgt || !isActorActive(tgt)))
          ) {
            repeat = null;
          } else if (rp.phase === 'pending') {
            if (me.cast?.skillId === rp.skillId) rp.phase = 'casting';
            else if (me.chaseSkillId === rp.skillId || currentTick - rp.since < 20) { /* wait for the command to execute / chase */ }
            else if (me.cast === null && me.state !== 'chase') repeat = null;
          } else if (me.cast?.skillId !== rp.skillId && me.queuedSkillId === null && me.chaseSkillId !== rp.skillId) {
            out.push({ actor: playerId, type: 'skill', skillId: rp.skillId });
            rp.phase = 'pending';
            rp.since = currentTick;
          }
        }
      }

      if (!disabled && isLeftDragging && currentTick - lastMoveTick >= HOLD_MOVE_INTERVAL_TICKS) {
        const rayInfo = updateRayFromClient(lastClientX, lastClientY);
        if (rayInfo) {
          const groundHit = raycastGround(rayInfo.ray);
          if (groundHit) {
            const delta = Number.isNaN(lastSentMoveX)
              ? Infinity
              : Math.hypot(groundHit.x - lastSentMoveX, groundHit.z - lastSentMoveZ);
            if (delta > HOLD_MOVE_MIN_DELTA) {
              out.push({
                actor: playerId,
                type: 'move',
                x: groundHit.x,
                z: groundHit.z,
              });
              lastSentMoveX = groundHit.x;
              lastSentMoveZ = groundHit.z;
              lastMoveTick = currentTick;
              onGroundMoveMarker?.(groundHit.x, groundHit.z);
            }
          }
        }
      }

      return out;
    },
    issueMoveCommand(x: number, z: number): void {
      if (disabled || isLocalDead()) return;
      const sky = syncSkySwordFromWorld(getWorld());
      if (sky?.mode === 'chase') {
        wasChasingSkySword = false;
        skySwordPendingCancel = true;
        skySwordWait = false;
      }
      repeat = null;
      pendingCommands.push({ actor: playerId, type: 'move', x, z });
      lastSentMoveX = x;
      lastSentMoveZ = z;
      lastMoveTick = latestTickSeen;
      onGroundMoveMarker?.(x, z);
    },
    pushCommand(cmd: Command): void {
      if (disabled) return;
      pendingCommands.push(cmd);
    },
    toggleWardAim(): boolean {
      tpAimSlot = null;
      clearArrowAim();
      if (wardAim) {
        wardAim = false;
        return false;
      }
      if (!canAimWard()) return false;
      wardAim = true;
      return true;
    },
    cancelWardAim(): void {
      wardAim = false;
    },
    isWardAiming(): boolean {
      if (wardAim && !canAimWard()) wardAim = false;
      return wardAim;
    },
    toggleArrowAim(skillId: string): boolean {
      return toggleArrowAimInternal(skillId);
    },
    cancelArrowAim(): void {
      clearArrowAim();
    },
    isArrowAiming(): boolean {
      if (arrowAimSkill !== null && !canAimArrow(arrowAimSkill)) clearArrowAim();
      return arrowAimSkill !== null;
    },
    isArrowReady(skillId: string): boolean {
      return canAimArrow(skillId);
    },
    isSkySwordActive(): boolean {
      return syncSkySwordFromWorld(getWorld()) !== null;
    },
    getSkySwordState() {
      return syncSkySwordFromWorld(getWorld());
    },
    cancelSkySword(): void {
      cancelSkySwordInternal(true);
    },
    getArrowAim(): ArrowAimState | null {
      return buildArrowAimState();
    },
    updateArrowAimWorld(x: number, z: number): boolean {
      if (arrowAimSkill === null) return false;
      if (!canAimArrow(arrowAimSkill)) {
        clearArrowAim();
        return false;
      }
      return setArrowDirFromWorld(x, z);
    },
    confirmArrowAimAt(x: number, z: number): boolean {
      return fireArrowAimToward(x, z);
    },
    aimArrowBy(skillId: string, v): boolean {
      if (!canAimArrow(skillId)) {
        clearArrowAim();
        return false;
      }
      wardAim = false;
      wardTouchAim = null;
      tpAimSlot = null;
      arrowAimSkill = skillId;
      if (domElement.style) domElement.style.cursor = 'crosshair';
      if (!v) {
        arrowTouchCancel = true;
        return false;
      }
      const d = screenToWorldDir(v);
      const len = Math.hypot(d.x, d.z);
      if (len < 1e-4) {
        arrowTouchCancel = true;
        return false;
      }
      arrowAimDir = { dx: d.x / len, dz: d.z / len };
      arrowTouchCancel = false;
      return true;
    },
    releaseArrow(fire: boolean): boolean {
      if (arrowAimSkill === null) return false;
      if (!fire || arrowTouchCancel || !arrowAimDir) {
        clearArrowAim();
        return false;
      }
      return fireArrowAimToward();
    },
    isTeleportAiming(): boolean {
      return tpAimSlot !== null;
    },
    confirmTeleportAt(x: number, z: number): boolean {
      if (tpAimSlot === null) return false;
      pendingCommands.push({
        actor: playerId,
        type: 'subSkill',
        slot: tpAimSlot,
        x: quantizeWardCoord(x),
        z: quantizeWardCoord(z),
      });
      tpAimSlot = null;
      return true;
    },
    getWardAim() {
      if (wardAim && !canAimWard()) wardAim = false;
      return wardAimAtCursor();
    },
    refreshHover(): void {
      refreshHoverInternal();
    },
    debugPickAt(clientX: number, clientY: number): unknown {
      const r = pickOpponentDetailsAt(clientX, clientY);
      return { target: r.target?.id ?? null, wardId: r.wardId, ...(lastPickDebug as object) };
    },
    getHoveredTargetId(): number | null {
      return hoveredTargetId;
    },
    setDisabled(nextDisabled: boolean): void {
      disabled = nextDisabled;
      if (disabled) {
        repeat = null;
        wardAim = false;
        wardTouchAim = null;
        clearArrowAim();
        skySwordWait = false;
        wasChasingSkySword = false;
        skySwordPendingCancel = false;
        stickVec = null;
        stick.reset();
        isLeftDragging = false;
        rightClassifier.cancel();
        pendingCommands.length = 0;
        setHoveredTarget(null);
      }
    },
    isDisabled(): boolean {
      return disabled;
    },
    dispose(): void {
      repeat = null;
      setHoveredTarget(null);
      domElement.removeEventListener('pointerdown', onPointerDown);
      domElement.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keydown', onAimEscape, true);
    },
  };
}
