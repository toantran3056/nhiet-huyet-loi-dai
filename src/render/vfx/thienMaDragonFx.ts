import * as THREE from 'three';
import { getVfxIntensity, onVfxIntensityChange } from '../../game/fxSettings';

/**
 * Đao khách F2 (Thiên Mã Quang Huyết) energy dragon flying above the ground-spike chain.
 * Body + dorsal fin + 2 side ribbons share one dynamic BufferGeometry (704 tris, 1 draw), the procedural
 * head is one shared geometry (~650 tris, 1 draw); sparks (THREE.Points) only when secondary FX is on.
 * Lifetime 0.58s: head reaches the target at 0.32s (~0.18s after the last spike), then fades over 0.26s.
 */
const POOL_SIZE = 6;
const SEGMENTS = 32;
const RADIAL = 8;
const SPARK_COUNT = 28;

const TRAVEL_DURATION = 0.32;
const FADE_DURATION = 0.26;
const TOTAL_DURATION = TRAVEL_DURATION + FADE_DURATION;

interface DragonSlot {
  active: boolean;
  elapsed: number;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  dirX: number;
  dirZ: number;
  rightX: number;
  rightZ: number;
  dist: number;
  scaleBoost: number;
  brightness: number;
  alpha: number;
  secondaryEnabled: boolean;

  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  bodyPosAttr: THREE.BufferAttribute;
  bodyMat: THREE.MeshBasicMaterial;
  headMesh: THREE.Mesh;
  headMat: THREE.MeshBasicMaterial;
  sparks: THREE.Points;
  sparkPosAttr: THREE.BufferAttribute;
  sparkVel: Float32Array;
  sparkMat: THREE.PointsMaterial;
}

type V3 = [number, number, number];

/**
 * Eastern dragon head (snout, wide-open jaw, fangs, glowing eyes + brows, branched antlers,
 * curved whiskers, fiery mane) merged into one shared geometry, facing +Z. 1 draw call.
 */
function createDragonHeadGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];

  const pushTri = (a: V3, b: V3, c: V3, ca: THREE.Color, cb: THREE.Color = ca, cc: THREE.Color = ca): void => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  };

  /** Lofts through rings with the same point count (optional start/end caps). */
  const addLoft = (rings: V3[][], ringColors: THREE.Color[], capStart = false, capEnd = false): void => {
    const n = rings[0]!.length;
    for (let r = 0; r < rings.length - 1; r++) {
      const r0 = rings[r]!;
      const r1 = rings[r + 1]!;
      const c0 = ringColors[r]!;
      const c1 = ringColors[r + 1]!;
      for (let i = 0; i < n; i++) {
        const next = (i + 1) % n;
        pushTri(r0[i]!, r1[i]!, r0[next]!, c0, c1, c0);
        pushTri(r1[i]!, r1[next]!, r0[next]!, c1, c1, c0);
      }
    }
    const capCenter = (ring: V3[]): V3 => {
      const c: V3 = [0, 0, 0];
      for (const p of ring) {
        c[0] += p[0] / n;
        c[1] += p[1] / n;
        c[2] += p[2] / n;
      }
      return c;
    };
    if (capStart) {
      const r0 = rings[0]!;
      const center = capCenter(r0);
      for (let i = 0; i < n; i++) pushTri(center, r0[(i + 1) % n]!, r0[i]!, ringColors[0]!);
    }
    if (capEnd) {
      const rLast = rings[rings.length - 1]!;
      const center = capCenter(rLast);
      for (let i = 0; i < n; i++) pushTri(center, rLast[i]!, rLast[(i + 1) % n]!, ringColors[ringColors.length - 1]!);
    }
  };

  /** Tapered curved tube along points (horns, antler branches, whiskers, brows). */
  const addTube = (pts: V3[], radii: number[], radialSegs: number, colStart: THREE.Color, colEnd: THREE.Color): void => {
    const vPos = new THREE.Vector3();
    const vTan = new THREE.Vector3();
    const vUp = new THREE.Vector3(0, 1, 0);
    const vAlt = new THREE.Vector3(1, 0, 0);
    const vSide = new THREE.Vector3();
    const vNorm = new THREE.Vector3();
    const rings: V3[][] = [];
    const cols: THREE.Color[] = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const prev = pts[Math.max(0, i - 1)]!;
      const next = pts[Math.min(pts.length - 1, i + 1)]!;
      vPos.set(p[0], p[1], p[2]);
      vTan.set(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]).normalize();
      const ref = Math.abs(vTan.y) > 0.92 ? vAlt : vUp;
      vSide.crossVectors(vTan, ref).normalize();
      vNorm.crossVectors(vSide, vTan).normalize();
      const rad = radii[i]!;
      const ring: V3[] = [];
      for (let j = 0; j < radialSegs; j++) {
        const a = (j / radialSegs) * Math.PI * 2;
        const ca = Math.cos(a) * rad;
        const sa = Math.sin(a) * rad;
        ring.push([vPos.x + vSide.x * ca + vNorm.x * sa, vPos.y + vSide.y * ca + vNorm.y * sa, vPos.z + vSide.z * ca + vNorm.z * sa]);
      }
      rings.push(ring);
      cols.push(new THREE.Color().lerpColors(colStart, colEnd, i / (pts.length - 1)));
    }
    addLoft(rings, cols, false, true);
  };

  const addFang = (base: V3, tip: V3, r: number, col: THREE.Color): void => {
    const [bx, by, bz] = base;
    const p0: V3 = [bx - r, by, bz - r];
    const p1: V3 = [bx + r, by, bz - r];
    const p2: V3 = [bx + r, by, bz + r];
    const p3: V3 = [bx - r, by, bz + r];
    pushTri(p0, p1, tip, col);
    pushTri(p1, p2, tip, col);
    pushTri(p2, p3, tip, col);
    pushTri(p3, p0, tip, col);
  };

  const addOcta = (cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, col: THREE.Color): void => {
    const px: V3 = [cx + rx, cy, cz];
    const nx: V3 = [cx - rx, cy, cz];
    const py: V3 = [cx, cy + ry, cz];
    const ny: V3 = [cx, cy - ry, cz];
    const pz: V3 = [cx, cy, cz + rz];
    const nz: V3 = [cx, cy, cz - rz];
    pushTri(py, pz, px, col);
    pushTri(py, px, nz, col);
    pushTri(py, nz, nx, col);
    pushTri(py, nx, pz, col);
    pushTri(ny, px, pz, col);
    pushTri(ny, nz, px, col);
    pushTri(ny, nx, nz, col);
    pushTri(ny, pz, nx, col);
  };

  const addManeTuft = (root: V3, mid: V3, tip: V3, width: number, colRoot: THREE.Color, colMid: THREE.Color, colTip: THREE.Color): void => {
    const rL: V3 = [root[0] - width, root[1], root[2]];
    const rR: V3 = [root[0] + width, root[1], root[2]];
    const mL: V3 = [mid[0] - width * 0.65, mid[1] + width * 0.25, mid[2]];
    const mR: V3 = [mid[0] + width * 0.65, mid[1] - width * 0.25, mid[2]];
    pushTri(rL, rR, mL, colRoot, colRoot, colMid);
    pushTri(rR, mR, mL, colRoot, colMid, colMid);
    pushTri(mL, mR, tip, colMid, colMid, colTip);
  };

  const colWhiteHot = new THREE.Color(0xffffea);
  const colGoldBright = new THREE.Color(0xfff29c);
  const colGoldMid = new THREE.Color(0xffbd2e);
  const colOrange = new THREE.Color(0xff6a14);
  const colBloodRed = new THREE.Color(0xb80800);

  const makeOvalRing = (z: number, cy: number, rx: number, ryTop: number, ryBot: number): V3[] => [
    [0, cy + ryTop, z],
    [rx * 0.72, cy + ryTop * 0.7, z],
    [rx, cy, z],
    [rx * 0.72, cy - ryBot * 0.75, z],
    [0, cy - ryBot, z],
    [-rx * 0.72, cy - ryBot * 0.75, z],
    [-rx, cy, z],
    [-rx * 0.72, cy + ryTop * 0.7, z],
  ];

  // 1. Skull + neck + upper snout (~1.05m long, ~0.52m wide)
  addLoft(
    [
      makeOvalRing(-0.22, 0.0, 0.26, 0.24, 0.24),
      makeOvalRing(0.02, 0.06, 0.28, 0.24, 0.14),
      makeOvalRing(0.28, 0.07, 0.21, 0.16, 0.07),
      makeOvalRing(0.58, 0.06, 0.16, 0.11, 0.05),
      makeOvalRing(0.84, 0.1, 0.11, 0.08, 0.04),
    ],
    [colGoldMid, colGoldBright, colGoldBright, colGoldBright, colWhiteHot],
    false,
    true
  );

  // 2. Lower jaw opened ~35 degrees
  addLoft(
    [
      makeOvalRing(0.0, -0.08, 0.2, 0.06, 0.08),
      makeOvalRing(0.24, -0.22, 0.16, 0.05, 0.07),
      makeOvalRing(0.48, -0.36, 0.12, 0.04, 0.06),
      makeOvalRing(0.68, -0.44, 0.07, 0.03, 0.04),
    ],
    [colGoldMid, colGoldMid, colGoldBright, colGoldBright],
    false,
    true
  );

  // 3. Fangs (6 upper + 4 lower)
  for (const s of [-1, 1]) {
    addFang([s * 0.11, 0.02, 0.72], [s * 0.12, -0.14, 0.75], 0.028, colWhiteHot);
    addFang([s * 0.14, 0.01, 0.52], [s * 0.15, -0.11, 0.53], 0.024, colWhiteHot);
    addFang([s * 0.16, 0.01, 0.34], [s * 0.17, -0.09, 0.35], 0.022, colWhiteHot);
    addFang([s * 0.08, -0.38, 0.58], [s * 0.09, -0.25, 0.61], 0.024, colWhiteHot);
    addFang([s * 0.11, -0.28, 0.38], [s * 0.12, -0.17, 0.4], 0.021, colWhiteHot);
  }

  // 4. Glowing eyes + raised brows
  for (const s of [-1, 1]) {
    addOcta(s * 0.21, 0.17, 0.22, 0.075, 0.065, 0.095, colWhiteHot);
    addTube(
      [
        [s * 0.14, 0.2, 0.34],
        [s * 0.24, 0.27, 0.2],
        [s * 0.27, 0.25, 0.02],
      ],
      [0.03, 0.055, 0.025],
      4,
      colGoldBright,
      colOrange
    );
  }

  // 5. Long antlers curving up and back, 2 branches each
  for (const s of [-1, 1]) {
    addTube(
      [
        [s * 0.14, 0.24, 0.02],
        [s * 0.24, 0.44, -0.18],
        [s * 0.36, 0.64, -0.44],
        [s * 0.46, 0.78, -0.74],
        [s * 0.5, 0.88, -0.96],
      ],
      [0.065, 0.052, 0.042, 0.028, 0.012],
      5,
      colGoldBright,
      colWhiteHot
    );
    addTube(
      [
        [s * 0.24, 0.44, -0.18],
        [s * 0.38, 0.62, -0.16],
        [s * 0.46, 0.76, -0.1],
      ],
      [0.036, 0.024, 0.01],
      4,
      colGoldBright,
      colWhiteHot
    );
    addTube(
      [
        [s * 0.36, 0.64, -0.44],
        [s * 0.54, 0.74, -0.52],
        [s * 0.64, 0.82, -0.56],
      ],
      [0.03, 0.02, 0.008],
      4,
      colGoldBright,
      colWhiteHot
    );
  }

  // 6. Long S-curved whiskers
  for (const s of [-1, 1]) {
    addTube(
      [
        [s * 0.14, 0.04, 0.68],
        [s * 0.34, 0.02, 0.48],
        [s * 0.52, -0.04, 0.14],
        [s * 0.64, 0.04, -0.24],
        [s * 0.76, -0.02, -0.62],
        [s * 0.88, 0.06, -0.95],
      ],
      [0.028, 0.024, 0.02, 0.016, 0.012, 0.006],
      4,
      colWhiteHot,
      colOrange
    );
  }

  // 7. Fiery mane: 2 on the nape centre + 5 per side
  addManeTuft([0.0, 0.22, -0.12], [0.0, 0.44, -0.44], [0.0, 0.52, -0.82], 0.09, colOrange, colBloodRed, colBloodRed);
  addManeTuft([0.0, 0.16, -0.18], [0.0, 0.3, -0.56], [0.0, 0.34, -0.92], 0.08, colOrange, colBloodRed, colBloodRed);
  for (const s of [-1, 1]) {
    addManeTuft([s * 0.14, 0.2, -0.14], [s * 0.28, 0.38, -0.46], [s * 0.38, 0.44, -0.82], 0.08, colOrange, colBloodRed, colBloodRed);
    addManeTuft([s * 0.24, 0.08, -0.06], [s * 0.48, 0.14, -0.34], [s * 0.68, 0.16, -0.68], 0.085, colGoldMid, colOrange, colBloodRed);
    addManeTuft([s * 0.25, -0.02, -0.08], [s * 0.5, -0.04, -0.4], [s * 0.66, -0.06, -0.74], 0.08, colOrange, colBloodRed, colBloodRed);
    addManeTuft([s * 0.2, -0.1, -0.12], [s * 0.4, -0.18, -0.44], [s * 0.52, -0.22, -0.76], 0.075, colOrange, colBloodRed, colBloodRed);
    addManeTuft([s * 0.1, -0.16, -0.14], [s * 0.18, -0.28, -0.46], [s * 0.22, -0.34, -0.74], 0.07, colOrange, colBloodRed, colBloodRed);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

/** Empty dynamic geometry (fixed index + gold -> blood-red vertex colours) for tube + dorsal fin + 2 ribbons. */
function createDragonBodyGeometry(): THREE.BufferGeometry {
  const ringVerts = RADIAL + 1;
  const tubeVertCount = (SEGMENTS + 1) * ringVerts;
  const finVertCount = (SEGMENTS + 1) * 2;
  const ribbonVertCount = (SEGMENTS + 1) * 2 * 2;
  const totalVerts = tubeVertCount + finVertCount + ribbonVertCount;

  const positions = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const indices: number[] = [];

  const colHead = new THREE.Color(0xfff08a);
  const colMid = new THREE.Color(0xff7718);
  const colTail = new THREE.Color(0xb80800);
  const tmpCol = new THREE.Color();

  const sampleColor = (u: number): THREE.Color => {
    if (u < 0.45) tmpCol.lerpColors(colHead, colMid, u / 0.45);
    else tmpCol.lerpColors(colMid, colTail, (u - 0.45) / 0.55);
    return tmpCol;
  };

  for (let i = 0; i <= SEGMENTS; i++) {
    const c = sampleColor(i / SEGMENTS);
    for (let j = 0; j < ringVerts; j++) {
      const idx = (i * ringVerts + j) * 3;
      colors[idx] = c.r;
      colors[idx + 1] = c.g;
      colors[idx + 2] = c.b;
    }
  }
  for (let i = 0; i < SEGMENTS; i++) {
    for (let j = 0; j < RADIAL; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const finBase = tubeVertCount;
  for (let i = 0; i <= SEGMENTS; i++) {
    const c = sampleColor(i / SEGMENTS);
    for (let k = 0; k < 2; k++) {
      const idx = (finBase + i * 2 + k) * 3;
      const boost = k === 1 ? 1.25 : 0.85;
      colors[idx] = Math.min(1, c.r * boost);
      colors[idx + 1] = Math.min(1, c.g * boost);
      colors[idx + 2] = Math.min(1, c.b * boost);
    }
  }
  for (let i = 0; i < SEGMENTS; i++) {
    const a = finBase + i * 2;
    const b = finBase + i * 2 + 1;
    const c = finBase + (i + 1) * 2;
    const d = finBase + (i + 1) * 2 + 1;
    indices.push(a, c, b, b, c, d);
  }

  const ribBase = finBase + finVertCount;
  for (let side = 0; side < 2; side++) {
    const sBase = ribBase + side * (SEGMENTS + 1) * 2;
    for (let i = 0; i <= SEGMENTS; i++) {
      const u = i / SEGMENTS;
      const c = sampleColor(u);
      const fade = 1 - u * 0.65;
      for (let k = 0; k < 2; k++) {
        const idx = (sBase + i * 2 + k) * 3;
        colors[idx] = c.r * fade;
        colors[idx + 1] = c.g * fade;
        colors[idx + 2] = c.b * fade;
      }
    }
    for (let i = 0; i < SEGMENTS; i++) {
      const a = sBase + i * 2;
      const b = sBase + i * 2 + 1;
      const c = sBase + (i + 1) * 2;
      const d = sBase + (i + 1) * 2 + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

export class ThienMaDragonFxPool {
  private readonly parent: THREE.Object3D;
  private readonly pool: DragonSlot[] = [];
  private readonly sharedHeadGeo: THREE.BufferGeometry;
  private intensity: number = getVfxIntensity();
  private readonly unsubIntensity: () => void;
  private groundHeightFn: ((x: number, z: number) => number) | null = null;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpNext = new THREE.Vector3();
  private readonly tmpTan = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpSide = new THREE.Vector3();
  private readonly tmpNorm = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();

  constructor(parent: THREE.Object3D) {
    this.parent = parent;
    this.sharedHeadGeo = createDragonHeadGeometry();
    for (let i = 0; i < POOL_SIZE; i++) this.pool.push(this.createSlot());
    this.unsubIntensity = onVfxIntensityChange((next) => {
      this.intensity = next;
      this.applyLiveIntensity();
    });
  }

  private applyLiveIntensity(): void {
    for (const slot of this.pool) {
      slot.bodyMat.opacity = slot.alpha * this.intensity;
      slot.headMat.opacity = slot.alpha * this.intensity;
      slot.sparkMat.opacity = slot.alpha * 0.9 * this.intensity;
    }
  }

  private createSlot(): DragonSlot {
    const group = new THREE.Group();
    group.name = 'vfx-thien-ma-dragon';
    group.visible = false;

    const bodyGeo = createDragonBodyGeometry();
    const bodyMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: this.intensity,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, forceSinglePass: true,
      depthWrite: false,
    });
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    bodyMesh.layers.set(2);
    bodyMesh.castShadow = false;
    bodyMesh.receiveShadow = false;
    bodyMesh.frustumCulled = false;
    group.add(bodyMesh);

    const headMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: this.intensity,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, forceSinglePass: true,
      depthWrite: false,
    });
    const headMesh = new THREE.Mesh(this.sharedHeadGeo, headMat);
    headMesh.layers.set(2);
    headMesh.castShadow = false;
    headMesh.receiveShadow = false;
    headMesh.frustumCulled = false;
    group.add(headMesh);

    const sparkPos = new Float32Array(SPARK_COUNT * 3);
    const sparkVel = new Float32Array(SPARK_COUNT * 3);
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    const sparkMat = new THREE.PointsMaterial({
      color: 0xffcc44,
      size: 0.16,
      transparent: true,
      opacity: 0.9 * this.intensity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparks = new THREE.Points(sparkGeo, sparkMat);
    sparks.layers.set(2);
    sparks.frustumCulled = false;
    group.add(sparks);

    this.parent.add(group);

    return {
      active: false,
      elapsed: 0,
      fromX: 0,
      fromZ: 0,
      toX: 0,
      toZ: 0,
      dirX: 0,
      dirZ: 1,
      rightX: 1,
      rightZ: 0,
      dist: 1,
      scaleBoost: 1,
      brightness: 1,
      alpha: 1,
      secondaryEnabled: true,
      group,
      bodyMesh,
      bodyPosAttr: bodyGeo.getAttribute('position') as THREE.BufferAttribute,
      bodyMat,
      headMesh,
      headMat,
      sparks,
      sparkPosAttr: sparkGeo.getAttribute('position') as THREE.BufferAttribute,
      sparkVel,
      sparkMat,
    };
  }

  setGroundHeightFn(fn: ((x: number, z: number) => number) | null): void {
    this.groundHeightFn = fn;
  }

  private groundY(x: number, z: number): number {
    return this.groundHeightFn ? this.groundHeightFn(x, z) : 0;
  }

  trigger(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    scaleBoost: number,
    nhietDan: number,
    secondaryFx: boolean
  ): void {
    const slot = this.pool.find((s) => !s.active) ?? this.pool[0]!;
    const dx = toX - fromX;
    const dz = toZ - fromZ;
    const dist = Math.max(1.0, Math.hypot(dx, dz));

    slot.active = true;
    slot.elapsed = 0;
    slot.fromX = fromX;
    slot.fromZ = fromZ;
    slot.toX = toX;
    slot.toZ = toZ;
    slot.dist = dist;
    slot.dirX = dx / dist;
    slot.dirZ = dz / dist;
    slot.rightX = -slot.dirZ;
    slot.rightZ = slot.dirX;
    slot.scaleBoost = scaleBoost;
    slot.brightness = 1.0 + Math.min(6, Math.max(0, nhietDan)) * 0.1;
    slot.secondaryEnabled = secondaryFx;

    slot.group.visible = true;
    slot.sparks.visible = secondaryFx;

    if (secondaryFx) {
      for (let i = 0; i < SPARK_COUNT; i++) {
        const frac = i / SPARK_COUNT;
        const sx = fromX + dx * frac * 0.2;
        const sz = fromZ + dz * frac * 0.2;
        slot.sparkPosAttr.setXYZ(i, sx, this.groundY(sx, sz) + 1.85, sz);
        const ang = i * 2.39996;
        slot.sparkVel[i * 3] = Math.cos(ang) * 0.9;
        slot.sparkVel[i * 3 + 1] = 0.6 + (i % 4) * 0.35;
        slot.sparkVel[i * 3 + 2] = Math.sin(ang) * 0.9;
      }
      slot.sparkPosAttr.needsUpdate = true;
    }

    this.updateSlotGeometry(slot, 0);
  }

  /** Point on the weaving flight path at progress s (0..~1.1): 1.85m rising to 2.55m, sine weave up/down + sideways. */
  private evalPath(slot: DragonSlot, s: number, phase: number, out: THREE.Vector3): THREE.Vector3 {
    const along = s * slot.dist;
    const waveSide = Math.sin(s * Math.PI * 3.0 - phase * 12) * 0.32 * slot.scaleBoost;
    const px = slot.fromX + slot.dirX * along + slot.rightX * waveSide;
    const pz = slot.fromZ + slot.dirZ * along + slot.rightZ * waveSide;
    const baseY = this.groundY(px, pz) + 1.85 + 0.7 * Math.pow(Math.max(0, s), 1.35);
    const waveY = Math.sin(s * Math.PI * 2.5 - phase * 10) * 0.24 * slot.scaleBoost;
    return out.set(px, baseY + waveY, pz);
  }

  private updateSlotGeometry(slot: DragonSlot, dt: number): void {
    const tTravel = Math.min(1, slot.elapsed / TRAVEL_DURATION);
    const tFade = slot.elapsed > TRAVEL_DURATION ? Math.min(1, (slot.elapsed - TRAVEL_DURATION) / FADE_DURATION) : 0;

    const headS = 0.08 + tTravel * 0.92 + tFade * 0.08;
    const bodySpan = Math.min(0.68, Math.max(0.42, 3.6 / slot.dist));
    const tailS = Math.max(0, headS - bodySpan * (1 - tFade * 0.45));

    const alpha = (1 - tFade) * (1 - tFade);
    const bright = slot.brightness * alpha;

    slot.alpha = alpha;
    slot.bodyMat.opacity = alpha * this.intensity;
    slot.bodyMat.color.setScalar(bright);
    slot.headMat.opacity = alpha * this.intensity;
    slot.headMat.color.setScalar(bright * 1.15);

    const posArr = slot.bodyPosAttr.array as Float32Array;
    const ringVerts = RADIAL + 1;
    const finBase = (SEGMENTS + 1) * ringVerts;
    const ribBase = finBase + (SEGMENTS + 1) * 2;
    const phase = slot.elapsed;

    for (let i = 0; i <= SEGMENTS; i++) {
      const u = i / SEGMENTS; // 0 = head, 1 = tail
      const s = headS - u * (headS - tailS);

      this.evalPath(slot, s, phase, this.tmpPos);
      this.evalPath(slot, s + 0.02, phase, this.tmpNext);

      this.tmpTan.subVectors(this.tmpNext, this.tmpPos).normalize();
      this.tmpSide.crossVectors(this.tmpTan, this.tmpUp).normalize();
      this.tmpNorm.crossVectors(this.tmpSide, this.tmpTan).normalize();

      const taper = Math.sin(Math.pow(1 - u, 0.7) * Math.PI * 0.85);
      const radius = (0.04 + 0.22 * taper) * slot.scaleBoost;

      if (i === 0) {
        slot.headMesh.position.copy(this.tmpPos);
        slot.headMesh.up.set(0, 1, 0);
        this.tmpLook.copy(this.tmpPos).add(this.tmpTan);
        slot.headMesh.lookAt(this.tmpLook);
        slot.headMesh.scale.setScalar(slot.scaleBoost * (0.95 + 0.1 * (1 - tFade)));
      }

      for (let j = 0; j < ringVerts; j++) {
        const theta = (j / RADIAL) * Math.PI * 2;
        const cosT = Math.cos(theta) * radius;
        const sinT = Math.sin(theta) * radius;
        const vIdx = (i * ringVerts + j) * 3;
        posArr[vIdx] = this.tmpPos.x + this.tmpSide.x * cosT + this.tmpNorm.x * sinT;
        posArr[vIdx + 1] = this.tmpPos.y + this.tmpSide.y * cosT + this.tmpNorm.y * sinT;
        posArr[vIdx + 2] = this.tmpPos.z + this.tmpSide.z * cosT + this.tmpNorm.z * sinT;
      }

      const finH = (0.12 + 0.24 * Math.abs(Math.sin(i * 1.1))) * (1 - u * 0.7) * slot.scaleBoost;
      const fIdx0 = (finBase + i * 2) * 3;
      const fIdx1 = (finBase + i * 2 + 1) * 3;
      posArr[fIdx0] = this.tmpPos.x + this.tmpNorm.x * radius * 0.8;
      posArr[fIdx0 + 1] = this.tmpPos.y + this.tmpNorm.y * radius * 0.8;
      posArr[fIdx0 + 2] = this.tmpPos.z + this.tmpNorm.z * radius * 0.8;
      posArr[fIdx1] = this.tmpPos.x + this.tmpNorm.x * (radius + finH);
      posArr[fIdx1 + 1] = this.tmpPos.y + this.tmpNorm.y * (radius + finH);
      posArr[fIdx1 + 2] = this.tmpPos.z + this.tmpNorm.z * (radius + finH);

      const ribOffset = radius * 1.35 + 0.08 * slot.scaleBoost;
      const ribWidth = 0.14 * (1 - u * 0.6) * slot.scaleBoost;
      for (let side = 0; side < 2; side++) {
        const sign = side === 0 ? 1 : -1;
        const rBase = ribBase + side * (SEGMENTS + 1) * 2 + i * 2;
        const rIdx0 = rBase * 3;
        const rIdx1 = (rBase + 1) * 3;
        posArr[rIdx0] = this.tmpPos.x + this.tmpSide.x * sign * ribOffset;
        posArr[rIdx0 + 1] = this.tmpPos.y + this.tmpSide.y * sign * ribOffset - ribWidth * 0.5;
        posArr[rIdx0 + 2] = this.tmpPos.z + this.tmpSide.z * sign * ribOffset;
        posArr[rIdx1] = this.tmpPos.x + this.tmpSide.x * sign * (ribOffset + ribWidth);
        posArr[rIdx1 + 1] = this.tmpPos.y + this.tmpSide.y * sign * (ribOffset + ribWidth) + ribWidth * 0.5;
        posArr[rIdx1 + 2] = this.tmpPos.z + this.tmpSide.z * sign * (ribOffset + ribWidth);
      }
    }

    slot.bodyPosAttr.needsUpdate = true;

    if (slot.secondaryEnabled) {
      slot.sparkMat.opacity = alpha * 0.9 * this.intensity;
      if (dt > 0) {
        for (let i = 0; i < SPARK_COUNT; i++) {
          if (slot.elapsed < TRAVEL_DURATION && i % 3 === 0) {
            const s = Math.max(0, headS - (i / SPARK_COUNT) * 0.35);
            this.evalPath(slot, s, phase, this.tmpPos);
            slot.sparkPosAttr.setXYZ(
              i,
              this.tmpPos.x + slot.sparkVel[i * 3]! * slot.elapsed * 0.5,
              this.tmpPos.y + slot.sparkVel[i * 3 + 1]! * slot.elapsed * 0.5,
              this.tmpPos.z + slot.sparkVel[i * 3 + 2]! * slot.elapsed * 0.5
            );
          } else {
            slot.sparkPosAttr.setXYZ(
              i,
              slot.sparkPosAttr.getX(i) + slot.sparkVel[i * 3]! * dt,
              slot.sparkPosAttr.getY(i) + slot.sparkVel[i * 3 + 1]! * dt,
              slot.sparkPosAttr.getZ(i) + slot.sparkVel[i * 3 + 2]! * dt
            );
          }
        }
        slot.sparkPosAttr.needsUpdate = true;
      }
    }
  }

  update(dt: number): void {
    for (const slot of this.pool) {
      if (!slot.active) continue;
      slot.elapsed += dt;
      if (slot.elapsed >= TOTAL_DURATION) {
        slot.active = false;
        slot.group.visible = false;
        continue;
      }
      this.updateSlotGeometry(slot, dt);
    }
  }

  dispose(): void {
    this.unsubIntensity();
    this.sharedHeadGeo.dispose();
    for (const slot of this.pool) {
      slot.bodyMesh.geometry.dispose();
      slot.bodyMat.dispose();
      slot.headMat.dispose();
      slot.sparks.geometry.dispose();
      slot.sparkMat.dispose();
      this.parent.remove(slot.group);
    }
    this.pool.length = 0;
  }
}
