import * as THREE from 'three';
import { ARENA_PROP_POSITIONS } from '../sim/config';
import { tamLoGroundHeight } from '../render/arena/tamLoHeight';

export const CAMERA_LIMITS = {
  minPitchDeg: 5,
  maxPitchDeg: 70,
  defaultPitchDeg: 40,
  minDistance: 2.5,
  maxDistance: 22,
  defaultDistance: 22,
  minGroundY: 0.4,
  lowTargetY: 0.85,
  chestTargetY: 1.22,
  freeMoveSpeed: 14,
  freeBounds: 20,
} as const;

export const TAM_LO_CAMERA_LIMITS = {
  minPitchDeg: 25,
  maxPitchDeg: 75,
  defaultPitchDeg: 56,
  minDistance: 12,
  maxDistance: 30,
  defaultDistance: 22,
} as const;

export interface CameraGroundFrustumMetrics {
  readonly width: number;
  readonly height: number;
  readonly nearWidthM: number;
  readonly farWidthM: number;
  readonly midWidthM: number;
  readonly depthM: number;
  readonly maxRadiusFromTargetM: number;
  readonly minCornerDistM: number;
  readonly maxCornerDistM: number;
}

/**
 * Intersect the 4 viewport corners (at `y = 0` ground plane) from `camera` around look point `(targetX, targetZ)`
 * so 16ah tests & reports can directly verify screen coverage at 1280x720.
 */
export function computeCameraGroundFrustumMetrics(
  camera: THREE.PerspectiveCamera,
  targetX: number,
  targetZ: number,
  width: number = 1280,
  height: number = 720,
): CameraGroundFrustumMetrics {
  camera.aspect = width / Math.max(1, height);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  const corners: Array<{ x: number; z: number }> = [];
  const ndc = new THREE.Vector3();
  const dir = new THREE.Vector3();
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    ndc.set(sx, sy, 0.5).unproject(camera);
    dir.subVectors(ndc, camera.position).normalize();
    const denom = Math.abs(dir.y) > 1e-5 ? dir.y : -1e-5;
    const t = -camera.position.y / denom;
    corners.push({
      x: camera.position.x + dir.x * t,
      z: camera.position.z + dir.z * t,
    });
  }
  const nearWidthM = Math.hypot(corners[1]!.x - corners[0]!.x, corners[1]!.z - corners[0]!.z);
  const farWidthM = Math.hypot(corners[2]!.x - corners[3]!.x, corners[2]!.z - corners[3]!.z);
  const midLeft = { x: (corners[0]!.x + corners[3]!.x) * 0.5, z: (corners[0]!.z + corners[3]!.z) * 0.5 };
  const midRight = { x: (corners[1]!.x + corners[2]!.x) * 0.5, z: (corners[1]!.z + corners[2]!.z) * 0.5 };
  const midWidthM = Math.hypot(midRight.x - midLeft.x, midRight.z - midLeft.z);
  const nearMid = { x: (corners[0]!.x + corners[1]!.x) * 0.5, z: (corners[0]!.z + corners[1]!.z) * 0.5 };
  const farMid = { x: (corners[2]!.x + corners[3]!.x) * 0.5, z: (corners[2]!.z + corners[3]!.z) * 0.5 };
  const depthM = Math.hypot(farMid.x - nearMid.x, farMid.z - nearMid.z);
  const dists = corners.map((c) => Math.hypot(c.x - targetX, c.z - targetZ));
  return {
    width,
    height,
    nearWidthM,
    farWidthM,
    midWidthM,
    depthM,
    maxRadiusFromTargetM: Math.max(...dists),
    minCornerDistM: Math.min(...dists),
    maxCornerDistM: Math.max(...dists),
  };
}

export interface CameraBoxCollider {
  readonly kind: 'box';
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface CameraCylinderCollider {
  readonly kind: 'cylinder';
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly minY: number;
  readonly maxY: number;
}

export type CameraCollider = CameraBoxCollider | CameraCylinderCollider;

/**
 * Simplified geometric colliders matching the large structures in "Quảng Trường Tuyết Thành":
 * perimeter walls, 4 corner towers, north main hall, south Tam Quan gate & lions,
 * center-north snow pine tree, and bronze braziers.
 */
export const ARENA_CAMERA_COLLIDERS: readonly CameraCollider[] = [
  // Perimeter walls (walls.ts: wallCenter = 20.9)
  { kind: 'box', minX: -22.2, maxX: -20.1, minY: 0, maxY: 3.8, minZ: -22.2, maxZ: 22.2 },
  { kind: 'box', minX: 20.1, maxX: 22.2, minY: 0, maxY: 3.8, minZ: -22.2, maxZ: 22.2 },
  { kind: 'box', minX: -22.2, maxX: -9.4, minY: 0, maxY: 3.8, minZ: -22.2, maxZ: -20.1 },
  { kind: 'box', minX: 9.4, maxX: 22.2, minY: 0, maxY: 3.8, minZ: -22.2, maxZ: -20.1 },
  { kind: 'box', minX: -22.2, maxX: -5.2, minY: 0, maxY: 3.8, minZ: 20.1, maxZ: 22.2 },
  { kind: 'box', minX: 5.2, maxX: 22.2, minY: 0, maxY: 3.8, minZ: 20.1, maxZ: 22.2 },
  // 4 Corner Watch Pavilions
  { kind: 'box', minX: -23.0, maxX: -18.8, minY: 0, maxY: 6.0, minZ: -23.0, maxZ: -18.8 },
  { kind: 'box', minX: 18.8, maxX: 23.0, minY: 0, maxY: 6.0, minZ: -23.0, maxZ: -18.8 },
  { kind: 'box', minX: -23.0, maxX: -18.8, minY: 0, maxY: 6.0, minZ: 18.8, maxZ: 23.0 },
  { kind: 'box', minX: 18.8, maxX: 23.0, minY: 0, maxY: 6.0, minZ: 18.8, maxZ: 23.0 },
  // North Main Hall + terrace (hallZ = -26.8)
  { kind: 'box', minX: -8.6, maxX: 8.6, minY: 0, maxY: 9.5, minZ: -32.0, maxZ: -22.0 },
  { kind: 'box', minX: -9.5, maxX: 9.5, minY: 0, maxY: 1.35, minZ: -22.2, maxZ: -20.8 },
  // South Tam Quan Gate roof + 4 columns (gateZ = 21.1)
  { kind: 'box', minX: -5.8, maxX: 5.8, minY: 3.6, maxY: 7.5, minZ: 19.3, maxZ: 22.9 },
  { kind: 'cylinder', x: -5.1, z: 21.1, r: 0.42, minY: 0, maxY: 5.3 },
  { kind: 'cylinder', x: -1.85, z: 21.1, r: 0.42, minY: 0, maxY: 5.3 },
  { kind: 'cylinder', x: 1.85, z: 21.1, r: 0.42, minY: 0, maxY: 5.3 },
  { kind: 'cylinder', x: 5.1, z: 21.1, r: 0.42, minY: 0, maxY: 5.3 },
  // Center-north snow pine tree (planter, trunk, canopy)
  {
    kind: 'cylinder',
    x: ARENA_PROP_POSITIONS.pine.x,
    z: ARENA_PROP_POSITIONS.pine.z,
    r: 1.92,
    minY: 0,
    maxY: 0.55,
  },
  {
    kind: 'cylinder',
    x: ARENA_PROP_POSITIONS.pine.x,
    z: ARENA_PROP_POSITIONS.pine.z,
    r: 0.52,
    minY: 0.3,
    maxY: 5.4,
  },
  {
    kind: 'cylinder',
    x: ARENA_PROP_POSITIONS.pine.x,
    z: ARENA_PROP_POSITIONS.pine.z,
    r: 2.55,
    minY: 2.4,
    maxY: 7.0,
  },
  // Guardian lions & braziers
  ...ARENA_PROP_POSITIONS.lions.map(
    (l): CameraCylinderCollider => ({
      kind: 'cylinder',
      x: l.x,
      z: l.z,
      r: 0.95,
      minY: 0,
      maxY: 2.0,
    })
  ),
  ...ARENA_PROP_POSITIONS.braziers.map(
    (b): CameraCylinderCollider => ({
      kind: 'cylinder',
      x: b.x,
      z: b.z,
      r: 0.85,
      minY: 0,
      maxY: 1.3,
    })
  ),
];

/**
 * Simplified camera colliders matching Thế Lực Chiến outer perimeter walls (5.5m high)
 * and gatehouse wing walls + roofs (interior 75x45 + two 20x25 wait zones stay completely open).
 */
export const TLC_CAMERA_COLLIDERS: readonly CameraCollider[] = [
  { kind: 'box', minX: -39.0, maxX: 39.0, minY: 0, maxY: 6.8, minZ: -24.0, maxZ: -22.3 },
  { kind: 'box', minX: -39.0, maxX: 39.0, minY: 0, maxY: 6.8, minZ: 22.3, maxZ: 24.0 },
  { kind: 'box', minX: -59.0, maxX: -57.3, minY: 0, maxY: 6.8, minZ: -14.0, maxZ: 14.0 },
  { kind: 'box', minX: 57.3, maxX: 59.0, minY: 0, maxY: 6.8, minZ: -14.0, maxZ: 14.0 },
  { kind: 'box', minX: -58.8, maxX: -37.2, minY: 0, maxY: 6.8, minZ: -14.0, maxZ: -12.3 },
  { kind: 'box', minX: -58.8, maxX: -37.2, minY: 0, maxY: 6.8, minZ: 12.3, maxZ: 14.0 },
  { kind: 'box', minX: 37.2, maxX: 58.8, minY: 0, maxY: 6.8, minZ: -14.0, maxZ: -12.3 },
  { kind: 'box', minX: 37.2, maxX: 58.8, minY: 0, maxY: 6.8, minZ: 12.3, maxZ: 14.0 },
  // Divider wing walls & gatehouses at x = +-37.5
  { kind: 'box', minX: -38.4, maxX: -36.6, minY: 0, maxY: 6.8, minZ: -23.0, maxZ: -3.5 },
  { kind: 'box', minX: -38.4, maxX: -36.6, minY: 0, maxY: 6.8, minZ: 3.5, maxZ: 23.0 },
  { kind: 'box', minX: 36.6, maxX: 38.4, minY: 0, maxY: 6.8, minZ: -23.0, maxZ: -3.5 },
  { kind: 'box', minX: 36.6, maxX: 38.4, minY: 0, maxY: 6.8, minZ: 3.5, maxZ: 23.0 },
  { kind: 'box', minX: -39.2, maxX: -35.8, minY: 5.0, maxY: 8.8, minZ: -5.4, maxZ: 5.4 },
  { kind: 'box', minX: 35.8, maxX: 39.2, minY: 5.0, maxY: 8.8, minZ: -5.4, maxZ: 5.4 },
];

export interface FreeBoundsRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface OrbitCameraPose {
  readonly yaw: number;
  readonly pitchDeg: number;
  readonly distance: number;
  readonly target: { readonly x: number; readonly y: number; readonly z: number };
}

export interface OrbitCameraOptions {
  yaw?: number;
  pitchDeg?: number;
  distance?: number;
  target?: { x: number; y: number; z: number };
  rotateSpeed?: number;
  tiltSpeed?: number;
  zoomSpeed?: number;
  damping?: number;
  minPitchDeg?: number;
  maxPitchDeg?: number;
  minDistance?: number;
  maxDistance?: number;
  minGroundY?: number;
  chestTargetY?: number;
  liftTarget?: boolean;
  allowLeftDrag?: boolean;
  dragThresholdPx?: number;
  shouldStartDrag?: (target: EventTarget | null) => boolean;
  colliders?: readonly CameraCollider[];
  freeMoveSpeed?: number;
  freeBounds?: number | FreeBoundsRect;
  /** Optional world XZ clamp for both camera target and eye position (e.g. 160x160m Tam Lộ map). */
  clampCameraPos?: FreeBoundsRect;
  /** Lock horizontal camera yaw (used in Tam Lộ: only pitch tilts within [minPitchDeg, maxPitchDeg]). */
  lockYaw?: boolean;
}

export interface OrbitCameraHandle {
  setTarget(x: number, y: number, z: number, snap?: boolean): void;
  setPose(yaw: number, pitchDeg: number, distance: number): void;
  setDesiredPose(yaw: number, pitchDeg: number, distance: number): void;
  setFreeMode(enabled: boolean): void;
  isFreeMode(): boolean;
  clearFreeKeys(): void;
  /** Touch: turn / tilt by a finger drag (px) and zoom by a pinch (factor > 1 = farther). */
  dragBy(dxPx: number, dyPx: number): void;
  zoomBy(factor: number): void;
  /** 99 free camera: drag the ground along with the pointer (px), and a held joystick (x right, y down, length 0..1; null = released). */
  panBy(dxPx: number, dyPx: number): void;
  setFreeStick(v: { readonly x: number; readonly y: number } | null): void;
  triggerShake(durationSeconds?: number, amplitude?: number): void;
  getTarget(): THREE.Vector3;
  getPose(): OrbitCameraPose;
  update(deltaSeconds: number): void;
  dispose(): void;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function smoothstep01(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/**
 * Computes auto-elevated target Y: when camera is far/high it looks near the character's
 * feet/lower body (`baseTargetY`); when zoomed in and tilted low toward eye-level, it smoothly
 * rises toward chest height (`~1.22m`).
 */
export function computeAutoElevatedTargetY(
  baseTargetY: number,
  distance: number,
  pitchDeg: number,
  chestTargetY: number = CAMERA_LIMITS.chestTargetY
): number {
  if (baseTargetY >= chestTargetY) return baseTargetY;
  const nearT =
    1 - smoothstep01((distance - CAMERA_LIMITS.minDistance) / (9.0 - CAMERA_LIMITS.minDistance));
  const lowT =
    1 - smoothstep01((pitchDeg - CAMERA_LIMITS.minPitchDeg) / (34.0 - CAMERA_LIMITS.minPitchDeg));
  const blend = nearT * lowT;
  return baseTargetY + (chestTargetY - baseTargetY) * blend;
}

function raycastBox(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  b: CameraBoxCollider
): number | null {
  let tMin = 0;
  let tMax = maxDist;

  if (Math.abs(dx) < 1e-8) {
    if (ox < b.minX || ox > b.maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (b.minX - ox) * inv;
    let t2 = (b.maxX - ox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < b.minY || oy > b.maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (b.minY - oy) * inv;
    let t2 = (b.maxY - oy) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < b.minZ || oz > b.maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (b.minZ - oz) * inv;
    let t2 = (b.maxZ - oz) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (tMin > 0.02 && tMin <= maxDist) {
    return tMin;
  }
  return null;
}

function raycastCylinder(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  cyl: CameraCylinderCollider
): number | null {
  const rx = ox - cyl.x;
  const rz = oz - cyl.z;
  const rSq = cyl.r * cyl.r;
  let best: number | null = null;

  const consider = (t: number): void => {
    if (t > 0.02 && t <= maxDist && (best === null || t < best)) {
      best = t;
    }
  };

  // Side surface in XZ
  const a = dx * dx + dz * dz;
  if (a > 1e-8) {
    const b = rx * dx + rz * dz;
    const c = rx * rx + rz * rz - rSq;
    const disc = b * b - a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      const t1 = (-b - sq) / a;
      const t2 = (-b + sq) / a;
      if (t1 > 0.02 && t1 <= maxDist) {
        const y1 = oy + t1 * dy;
        if (y1 >= cyl.minY && y1 <= cyl.maxY) consider(t1);
      }
      if (t2 > 0.02 && t2 <= maxDist) {
        const y2 = oy + t2 * dy;
        if (y2 >= cyl.minY && y2 <= cyl.maxY) consider(t2);
      }
    }
  }

  // Horizontal caps (important when looking steeply past pine canopy from below)
  if (Math.abs(dy) > 1e-8) {
    for (const capY of [cyl.minY, cyl.maxY]) {
      const tCap = (capY - oy) / dy;
      if (tCap > 0.02 && tCap <= maxDist) {
        const hx = rx + tCap * dx;
        const hz = rz + tCap * dz;
        if (hx * hx + hz * hz <= rSq) {
          consider(tCap);
        }
      }
    }
  }

  return best;
}

/**
 * Finds the nearest ray intersection distance against simple box/cylinder colliders.
 */
export function raycastCameraColliders(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  colliders: readonly CameraCollider[]
): number | null {
  let nearest: number | null = null;
  for (const col of colliders) {
    const hit =
      col.kind === 'box'
        ? raycastBox(ox, oy, oz, dx, dy, dz, maxDist, col)
        : raycastCylinder(ox, oy, oz, dx, dy, dz, maxDist, col);
    if (hit !== null && (nearest === null || hit < nearest)) {
      nearest = hit;
    }
  }
  return nearest;
}

type FreeMoveDir = 'forward' | 'back' | 'left' | 'right';

function mapFreeMoveKey(e: KeyboardEvent): FreeMoveDir | null {
  switch (e.code) {
    case 'KeyW':
    case 'ArrowUp':
      return 'forward';
    case 'KeyS':
    case 'ArrowDown':
      return 'back';
    case 'KeyA':
    case 'ArrowLeft':
      return 'left';
    case 'KeyD':
    case 'ArrowRight':
      return 'right';
  }
  const key = typeof e.key === 'string' ? e.key.toLowerCase() : '';
  switch (key) {
    case 'w':
    case 'arrowup':
      return 'forward';
    case 's':
    case 'arrowdown':
      return 'back';
    case 'a':
    case 'arrowleft':
      return 'left';
    case 'd':
    case 'arrowright':
      return 'right';
    default:
      return null;
  }
}

function getFreeKeyToken(e: KeyboardEvent): string {
  if (typeof e.code === 'string' && e.code.length > 0) return e.code;
  return typeof e.key === 'string' ? e.key.toLowerCase() : '';
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  if (el.isContentEditable) return true;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * MMO-style orbit camera:
 * - Right-drag (or optional left-drag): 360 deg horizontal yaw + clamped pitch [5 deg, 70 deg]
 * - Mouse wheel: smooth distance-proportional zoom [2.5m, 22m]
 * - Free-camera mode: WASD / Arrow keys pan horizontally along view direction inside arena bounds
 * - Auto-elevated target Y: lowers toward feet when far/high, raises smoothly to chest (~1.2m) when near & low
 * - Ground clearance >= 0.4m and smooth collider pullback against arena walls/buildings/pine
 */
export function createOrbitCamera(
  camera: THREE.PerspectiveCamera,
  domElement: HTMLElement,
  options: OrbitCameraOptions = {}
): OrbitCameraHandle {
  const rotateSpeed = options.rotateSpeed ?? 0.006;
  const tiltSpeed = options.tiltSpeed ?? 0.22;
  const zoomSpeed = options.zoomSpeed ?? 0.0012;
  const damping = options.damping ?? 14;
  const minPitchDeg = options.minPitchDeg ?? CAMERA_LIMITS.minPitchDeg;
  const maxPitchDeg = options.maxPitchDeg ?? CAMERA_LIMITS.maxPitchDeg;
  const minDistance = options.minDistance ?? CAMERA_LIMITS.minDistance;
  const maxDistance = options.maxDistance ?? CAMERA_LIMITS.maxDistance;
  const minGroundY = options.minGroundY ?? CAMERA_LIMITS.minGroundY;
  const chestTargetY = options.chestTargetY ?? CAMERA_LIMITS.chestTargetY;
  const liftTarget = options.liftTarget ?? true;
  const allowLeftDrag = options.allowLeftDrag ?? false;
  const dragThresholdPx = options.dragThresholdPx ?? 0;
  const shouldStartDrag = options.shouldStartDrag;
  const colliders = options.colliders ?? ARENA_CAMERA_COLLIDERS;
  const freeMoveSpeed = options.freeMoveSpeed ?? CAMERA_LIMITS.freeMoveSpeed;
  const fb = options.freeBounds ?? CAMERA_LIMITS.freeBounds;
  const freeMinX = typeof fb === 'number' ? -fb : fb.minX;
  const freeMaxX = typeof fb === 'number' ? fb : fb.maxX;
  const freeMinZ = typeof fb === 'number' ? -fb : fb.minZ;
  const freeMaxZ = typeof fb === 'number' ? fb : fb.maxZ;
  const camPosClamp = options.clampCameraPos ?? null;
  const lockYaw = options.lockYaw === true;
  const lockedYaw = options.yaw ?? 0;

  let targetYaw = lockYaw ? lockedYaw : (options.yaw ?? 0);
  let targetPitchDeg = clamp(
    options.pitchDeg ?? CAMERA_LIMITS.defaultPitchDeg,
    minPitchDeg,
    maxPitchDeg
  );
  let targetDistance = clamp(
    options.distance ?? CAMERA_LIMITS.defaultDistance,
    minDistance,
    maxDistance
  );
  const desiredBaseTarget = new THREE.Vector3(
    options.target?.x ?? 0,
    options.target?.y ?? CAMERA_LIMITS.lowTargetY,
    options.target?.z ?? 0
  );

  let currentYaw = targetYaw;
  let currentPitchDeg = targetPitchDeg;
  let currentDistance = targetDistance;
  const currentBaseTarget = desiredBaseTarget.clone();
  let currentGroundY = camPosClamp ? tamLoGroundHeight(currentBaseTarget.x, currentBaseTarget.z) : 0;
  let currentFocusY =
    (liftTarget
      ? computeAutoElevatedTargetY(currentBaseTarget.y, currentDistance, currentPitchDeg, chestTargetY)
      : currentBaseTarget.y) + currentGroundY;
  let effectiveDistance = currentDistance;

  let isDragging = false;
  let dragActivated = false;
  let activeDragButton = -1;
  let dragStartX = 0;
  let dragStartY = 0;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let shakeTimer = 0;
  let shakeDuration = 0;
  let shakeAmplitude = 0;
  let freeMode = false;
  const heldFreeKeys = new Map<string, FreeMoveDir>();

  let freeStick: { readonly x: number; readonly y: number } | null = null;

  const computeCollisionLimit = (dist: number): number => {
    if (colliders.length === 0) return dist;
    const pitchRad = THREE.MathUtils.degToRad(currentPitchDeg);
    const cosP = Math.cos(pitchRad);
    const dirX = cosP * Math.sin(currentYaw);
    const dirY = Math.sin(pitchRad);
    const dirZ = cosP * Math.cos(currentYaw);
    const hit = raycastCameraColliders(
      currentBaseTarget.x,
      currentFocusY,
      currentBaseTarget.z,
      dirX,
      dirY,
      dirZ,
      dist,
      colliders
    );
    if (hit === null) return dist;
    return clamp(hit - 0.35, Math.min(2.2, dist), dist);
  };

  const applyCameraTransform = (): void => {
    const pitchRad = THREE.MathUtils.degToRad(currentPitchDeg);
    const cosP = Math.cos(pitchRad);
    const offsetX = effectiveDistance * cosP * Math.sin(currentYaw);
    const offsetY = effectiveDistance * Math.sin(pitchRad);
    const offsetZ = effectiveDistance * cosP * Math.cos(currentYaw);

    let camX = currentBaseTarget.x + offsetX;
    let camY = Math.max(minGroundY, currentFocusY + offsetY);
    let camZ = currentBaseTarget.z + offsetZ;
    let lookX = currentBaseTarget.x;
    let lookY = currentFocusY;
    let lookZ = currentBaseTarget.z;
    if (camPosClamp) {
      camX = clamp(camX, camPosClamp.minX, camPosClamp.maxX);
      camZ = clamp(camZ, camPosClamp.minZ, camPosClamp.maxZ);
    }

    if (shakeTimer > 0 && shakeDuration > 0 && shakeAmplitude > 0) {
      const progress = 1 - shakeTimer / shakeDuration;
      const decay = Math.max(0, 1 - progress);
      const elapsed = shakeDuration - shakeTimer;
      const rightX = Math.cos(currentYaw);
      const rightZ = -Math.sin(currentYaw);
      const sx = Math.sin(elapsed * 92) * shakeAmplitude * decay;
      const sy = Math.cos(elapsed * 124) * shakeAmplitude * 0.72 * decay;
      camX += rightX * sx;
      camZ += rightZ * sx;
      camY = Math.max(minGroundY, camY + sy);
      lookX += rightX * sx * 0.5;
      lookZ += rightZ * sx * 0.5;
      lookY += sy * 0.5;
    }

    camera.position.set(camX, camY, camZ);
    camera.lookAt(lookX, lookY, lookZ);
  };

  // Snap initial obstruction & transform immediately
  effectiveDistance = computeCollisionLimit(currentDistance);
  applyCameraTransform();

  const onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  const onPointerDown = (e: PointerEvent): void => {
    const isRight = e.button === 2;
    const isLeftAllowed = allowLeftDrag && e.button === 0;
    if (!isRight && !isLeftAllowed) return;
    if (shouldStartDrag && !shouldStartDrag(e.target)) return;
    isDragging = true;
    activeDragButton = e.button;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    dragActivated = !isRight || dragThresholdPx <= 0;
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (!isDragging) return;
    const mask = activeDragButton === 0 ? 1 : 2;
    if (typeof e.buttons === 'number' && (e.buttons & mask) === 0) {
      isDragging = false;
      dragActivated = false;
      activeDragButton = -1;
      return;
    }

    if (!dragActivated) {
      if (Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY) <= dragThresholdPx) {
        return;
      }
      dragActivated = true;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      return;
    }

    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;

    if (!lockYaw) {
      targetYaw -= dx * rotateSpeed;
    }
    targetPitchDeg = clamp(targetPitchDeg + dy * tiltSpeed, minPitchDeg, maxPitchDeg);
  };

  const onPointerUp = (e: PointerEvent): void => {
    if (e.button === activeDragButton || (e.button === 2 && activeDragButton === 2)) {
      isDragging = false;
      dragActivated = false;
      activeDragButton = -1;
    }
  };

  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 33;
    else if (e.deltaMode === 2) dy *= 120;
    const clampedDelta = Math.sign(dy) * Math.min(Math.abs(dy), 120);
    if (clampedDelta === 0) return;

    // Distance-proportional smooth zoom step: finer steps when zoomed in close, faster when far
    const scaled = targetDistance * Math.exp(clampedDelta * zoomSpeed);
    targetDistance = clamp(scaled, minDistance, maxDistance);
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!freeMode || isEditableKeyboardTarget(e.target)) return;
    const dir = mapFreeMoveKey(e);
    if (!dir) return;
    // 68: Prevent default for WASD as well as arrows in free-cam mode so IME / browser shortcuts don't interrupt movement.
    e.preventDefault();
    const token = getFreeKeyToken(e);
    if (token) heldFreeKeys.set(token, dir);
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    if (heldFreeKeys.size === 0) return;
    const token = getFreeKeyToken(e);
    if (token && heldFreeKeys.delete(token)) return;
    const dir = mapFreeMoveKey(e);
    if (!dir) return;
    for (const [k, v] of heldFreeKeys.entries()) {
      if (v === dir) heldFreeKeys.delete(k);
    }
  };

  const onWindowBlur = (): void => {
    heldFreeKeys.clear();
  };

  domElement.addEventListener('contextmenu', onContextMenu);
  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);

  return {
    setTarget(x: number, y: number, z: number, snap: boolean = false): void {
      const tx = camPosClamp ? clamp(x, camPosClamp.minX, camPosClamp.maxX) : x;
      const tz = camPosClamp ? clamp(z, camPosClamp.minZ, camPosClamp.maxZ) : z;
      desiredBaseTarget.set(tx, y, tz);
      if (snap) {
        currentBaseTarget.copy(desiredBaseTarget);
        currentGroundY = camPosClamp ? tamLoGroundHeight(currentBaseTarget.x, currentBaseTarget.z) : 0;
        currentFocusY =
          (liftTarget
            ? computeAutoElevatedTargetY(
                currentBaseTarget.y,
                currentDistance,
                currentPitchDeg,
                chestTargetY
              )
            : currentBaseTarget.y) + currentGroundY;
        effectiveDistance = computeCollisionLimit(currentDistance);
        applyCameraTransform();
      }
    },
    setFreeMode(enabled: boolean): void {
      if (freeMode === enabled) return;
      freeMode = enabled;
      heldFreeKeys.clear();
      if (enabled) {
        // Anchor desired target to current target so entering free cam causes zero jump/snap.
        desiredBaseTarget.copy(currentBaseTarget);
        desiredBaseTarget.x = clamp(desiredBaseTarget.x, freeMinX, freeMaxX);
        desiredBaseTarget.z = clamp(desiredBaseTarget.z, freeMinZ, freeMaxZ);
        currentBaseTarget.copy(desiredBaseTarget);
      }
    },
    isFreeMode(): boolean {
      return freeMode;
    },
    clearFreeKeys(): void {
      heldFreeKeys.clear();
    },
    setPose(yaw: number, pitchDeg: number, distance: number): void {
      targetYaw = lockYaw ? lockedYaw : yaw;
      targetPitchDeg = clamp(pitchDeg, minPitchDeg, maxPitchDeg);
      targetDistance = clamp(distance, minDistance, maxDistance);
      currentYaw = targetYaw;
      currentPitchDeg = targetPitchDeg;
      currentDistance = targetDistance;
      currentBaseTarget.copy(desiredBaseTarget);
      currentGroundY = camPosClamp ? tamLoGroundHeight(currentBaseTarget.x, currentBaseTarget.z) : 0;
      currentFocusY =
        (liftTarget
          ? computeAutoElevatedTargetY(
              currentBaseTarget.y,
              currentDistance,
              currentPitchDeg,
              chestTargetY
            )
          : currentBaseTarget.y) + currentGroundY;
      effectiveDistance = computeCollisionLimit(currentDistance);
      applyCameraTransform();
    },
    setDesiredPose(yaw: number, pitchDeg: number, distance: number): void {
      targetYaw = lockYaw ? lockedYaw : yaw;
      targetPitchDeg = clamp(pitchDeg, minPitchDeg, maxPitchDeg);
      targetDistance = clamp(distance, minDistance, maxDistance);
    },
    dragBy(dxPx: number, dyPx: number): void {
      if (!lockYaw) targetYaw -= dxPx * rotateSpeed;
      targetPitchDeg = clamp(targetPitchDeg + dyPx * tiltSpeed, minPitchDeg, maxPitchDeg);
    },
    zoomBy(factor: number): void {
      if (Number.isFinite(factor) && factor > 0) targetDistance = clamp(targetDistance * factor, minDistance, maxDistance);
    },
    panBy(dxPx: number, dyPx: number): void {
      if (!freeMode) return;
      const mPerPx =
        (2 * currentDistance * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5))) / Math.max(1, domElement.clientHeight);
      const right = -dxPx * mPerPx;
      const fwd = (dyPx * mPerPx) / Math.max(0.35, Math.sin(THREE.MathUtils.degToRad(currentPitchDeg)));
      desiredBaseTarget.x = clamp(
        desiredBaseTarget.x - Math.sin(currentYaw) * fwd + Math.cos(currentYaw) * right,
        freeMinX,
        freeMaxX
      );
      desiredBaseTarget.z = clamp(
        desiredBaseTarget.z - Math.cos(currentYaw) * fwd - Math.sin(currentYaw) * right,
        freeMinZ,
        freeMaxZ
      );
    },
    setFreeStick(v: { readonly x: number; readonly y: number } | null): void {
      freeStick = v;
    },
    triggerShake(durationSeconds: number = 0.15, amplitude: number = 0.16): void {
      shakeDuration = Math.max(0.01, durationSeconds);
      shakeTimer = shakeDuration;
      shakeAmplitude = Math.max(0, amplitude);
    },
    getTarget(): THREE.Vector3 {
      return new THREE.Vector3(currentBaseTarget.x, currentFocusY, currentBaseTarget.z);
    },
    getPose(): OrbitCameraPose {
      return {
        yaw: currentYaw,
        pitchDeg: currentPitchDeg,
        distance: effectiveDistance,
        target: {
          x: currentBaseTarget.x,
          y: currentFocusY,
          z: currentBaseTarget.z,
        },
      };
    },
    update(deltaSeconds: number): void {
      const dt = Math.max(0, deltaSeconds);
      if (freeMode && dt > 0 && (heldFreeKeys.size > 0 || freeStick)) {
        let fwd = 0;
        let right = 0;
        for (const dir of heldFreeKeys.values()) {
          if (dir === 'forward') fwd += 1;
          else if (dir === 'back') fwd -= 1;
          else if (dir === 'right') right += 1;
          else if (dir === 'left') right -= 1;
        }
        // Keys always move at full speed; a stick pushed half way moves at half speed.
        const pace = heldFreeKeys.size > 0 || !freeStick ? 1 : Math.min(1, Math.hypot(freeStick.x, freeStick.y));
        if (freeStick) {
          fwd -= freeStick.y;
          right += freeStick.x;
        }
        if (fwd !== 0 || right !== 0) {
          const fx = -Math.sin(currentYaw);
          const fz = -Math.cos(currentYaw);
          const rx = Math.cos(currentYaw);
          const rz = -Math.sin(currentYaw);
          const vx = fx * fwd + rx * right;
          const vz = fz * fwd + rz * right;
          const len = Math.hypot(vx, vz);
          if (len > 1e-6) {
            const step = (freeMoveSpeed * pace * dt) / len;
            desiredBaseTarget.x = clamp(desiredBaseTarget.x + vx * step, freeMinX, freeMaxX);
            desiredBaseTarget.z = clamp(desiredBaseTarget.z + vz * step, freeMinZ, freeMaxZ);
          }
        }
      }

      const alpha = dt === 0 ? 1 : 1 - Math.exp(-damping * dt);
      currentYaw += (targetYaw - currentYaw) * alpha;
      currentPitchDeg += (targetPitchDeg - currentPitchDeg) * alpha;
      currentDistance += (targetDistance - currentDistance) * alpha;
      currentBaseTarget.lerp(desiredBaseTarget, alpha);
      if (freeMode) {
        currentBaseTarget.x = clamp(currentBaseTarget.x, freeMinX, freeMaxX);
        currentBaseTarget.z = clamp(currentBaseTarget.z, freeMinZ, freeMaxZ);
      }

      const targetGroundY = camPosClamp ? tamLoGroundHeight(currentBaseTarget.x, currentBaseTarget.z) : 0;
      currentGroundY += (targetGroundY - currentGroundY) * alpha;
      const desiredFocusY =
        (liftTarget
          ? computeAutoElevatedTargetY(
              currentBaseTarget.y,
              currentDistance,
              currentPitchDeg,
              chestTargetY
            )
          : currentBaseTarget.y) + currentGroundY;
      currentFocusY += (desiredFocusY - currentFocusY) * alpha;

      const clearDist = computeCollisionLimit(currentDistance);
      if (dt === 0) {
        effectiveDistance = clearDist;
      } else {
        // Pull in briskly when occluded, ease out smoothly when line of sight clears
        const obsRate = clearDist < effectiveDistance ? 24 : 8;
        const obsAlpha = 1 - Math.exp(-obsRate * dt);
        effectiveDistance += (clearDist - effectiveDistance) * obsAlpha;
        effectiveDistance = clamp(effectiveDistance, 0.65, currentDistance);
      }

      if (shakeTimer > 0) {
        shakeTimer = Math.max(0, shakeTimer - dt);
      }
      applyCameraTransform();
    },
    dispose(): void {
      heldFreeKeys.clear();
      domElement.removeEventListener('contextmenu', onContextMenu);
      domElement.removeEventListener('pointerdown', onPointerDown);
      domElement.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    },
  };
}
