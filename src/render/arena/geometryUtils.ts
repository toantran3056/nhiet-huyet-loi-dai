import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Normalizes a BufferGeometry so mergeGeometries never fails due to
 * indexed/non-indexed differences, missing uv/normal, or mismatched vertex color attributes.
 */
export function prepareForMerge(
  geo: THREE.BufferGeometry,
  ensureColor = false
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  const posAttr = g.getAttribute('position');
  if (posAttr && !g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2));
  }
  if (ensureColor && posAttr && !g.getAttribute('color')) {
    const ones = new Float32Array(posAttr.count * 3);
    ones.fill(1);
    g.setAttribute('color', new THREE.BufferAttribute(ones, 3));
  }
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') {
      g.deleteAttribute(name);
    }
  }
  return g;
}

/**
 * Merges an array of geometries after normalizing attributes, returning a single BufferGeometry.
 */
export function mergeNormalized(
  geometries: THREE.BufferGeometry[]
): THREE.BufferGeometry {
  if (geometries.length === 0) {
    return new THREE.BufferGeometry();
  }
  const anyColor = geometries.some((g) => Boolean(g.getAttribute('color')));
  const normalized = geometries.map((g) => prepareForMerge(g, anyColor));
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) {
    g.dispose();
  }
  if (!merged) {
    throw new Error('mergeGeometries returned null while merging arena geometries.');
  }
  return merged;
}

/**
 * Helper to translate, rotate, scale a geometry in place cleanly.
 */
export function transformGeometry(
  geo: THREE.BufferGeometry,
  opts: {
    x?: number;
    y?: number;
    z?: number;
    rx?: number;
    ry?: number;
    rz?: number;
    sx?: number;
    sy?: number;
    sz?: number;
  }
): THREE.BufferGeometry {
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3(opts.x ?? 0, opts.y ?? 0, opts.z ?? 0);
  const euler = new THREE.Euler(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0, 'XYZ');
  const quat = new THREE.Quaternion().setFromEuler(euler);
  const scale = new THREE.Vector3(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
  m.compose(pos, quat, scale);
  geo.applyMatrix4(m);
  return geo;
}

/**
 * Creates a softly beveled rectangular prism centered at origin.
 */
export function createBeveledBoxGeometry(
  width: number,
  height: number,
  depth: number,
  bevel = 0.04,
  bevelSegments = 2
): THREE.BufferGeometry {
  const b = Math.min(bevel, width * 0.2, height * 0.2, depth * 0.2);
  const w = Math.max(0.01, width - b * 2);
  const d = Math.max(0.01, depth - b * 2);
  const h = Math.max(0.01, height - b * 2);

  const shape = new THREE.Shape();
  const hw = w / 2;
  const hd = d / 2;
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: h,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments,
    curveSegments: 4,
  });

  // Extrude is along +Z from 0..h; rotate -90 deg X so depth becomes Y and center at origin
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -h / 2, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Projects clean box UVs onto extruded/beveled geometries:
 * - Vertical side faces map horizontally in meters (`tileMetersX`) and either normalized [0..1]
 *   vertical span (for plaster walls with stone base + top brick border) or metric height.
 * - Top/bottom horizontal caps map cleanly without stretching wall border bands.
 */
export function applyBoxSideUVs(
  geo: THREE.BufferGeometry,
  tileMetersX = 2.5,
  normalizeY = true
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  if (!pos || !norm) return geo;

  geo.computeBoundingBox();
  const box = geo.boundingBox;
  const minY = box ? box.min.y : 0;
  const spanY = box ? Math.max(0.001, box.max.y - box.min.y) : 1;

  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));

    if (ny >= 0.72) {
      uvs[i * 2] = x / tileMetersX;
      uvs[i * 2 + 1] = normalizeY ? 0.52 : z / tileMetersX;
    } else {
      const horiz = nx > nz ? z : x;
      uvs[i * 2] = horiz / tileMetersX;
      uvs[i * 2 + 1] = normalizeY ? (y - minY) / spanY : (y - minY) / tileMetersX;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Applies smooth structural vertex ambient occlusion (`color` attribute RGB)
 * using vertex position and normal in local/world space.
 */
export function applyVertexAO(
  geo: THREE.BufferGeometry,
  evaluator: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => number
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!pos) return geo;
  let norm = geo.getAttribute('normal');
  if (!norm) {
    geo.computeVertexNormals();
    norm = geo.getAttribute('normal');
  }

  let colorAttr = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
  const arr = colorAttr
    ? (colorAttr.array as Float32Array)
    : new Float32Array(pos.count * 3).fill(1);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = norm ? norm.getX(i) : 0;
    const ny = norm ? norm.getY(i) : 1;
    const nz = norm ? norm.getZ(i) : 0;
    const factor = Math.max(0.25, Math.min(1, evaluator(x, y, z, nx, ny, nz)));
    arr[i * 3] = (arr[i * 3] ?? 1) * factor;
    arr[i * 3 + 1] = (arr[i * 3 + 1] ?? 1) * factor;
    arr[i * 3 + 2] = (arr[i * 3 + 2] ?? 1) * factor;
  }

  if (!colorAttr) {
    colorAttr = new THREE.BufferAttribute(arr, 3);
    geo.setAttribute('color', colorAttr);
  } else {
    colorAttr.needsUpdate = true;
  }
  return geo;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export interface CurvedRoofOptions {
  width: number;
  depth: number;
  height: number;
  eaveLift?: number;
  cornerFlare?: number;
  thickness?: number;
  uvScale?: number;
  includeSnow?: boolean;
  includeRidges?: boolean;
  segAlong?: number;
  segSlope?: number;
}

export interface CurvedRoofParts {
  roofGeo: THREE.BufferGeometry;
  fasciaGeo: THREE.BufferGeometry;
  ridgeGeo: THREE.BufferGeometry;
  snowGeo: THREE.BufferGeometry | null;
}

interface SlopeEval {
  x: number;
  y: number;
  z: number;
}

function evalAsianRoofPoint(
  s: number, // -1..1 across slope width
  t: number, // 0 at ridge .. 1 at eave
  ridgeHalf: number,
  halfSpan: number,
  halfDepth: number,
  height: number,
  eaveLift: number,
  cornerFlare: number,
  rotatedQuarter: boolean // false = Z slope (front/back), true = X slope (left/right)
): SlopeEval {
  const absS = Math.abs(s);
  const sag = Math.pow(1 - t, 1.72);
  const cornerWeight = smoothstep(0.32, 1.0, absS) * smoothstep(0.42, 1.0, t);
  const eaveSmile = 0.14 * eaveLift * smoothstep(0.58, 1.0, t);
  const y = height * sag + eaveLift * Math.pow(cornerWeight, 1.35) + eaveSmile;

  let xLocal: number;
  let zLocal: number;
  if (!rotatedQuarter) {
    xLocal = s * (ridgeHalf + (halfSpan - ridgeHalf) * t);
    zLocal = t * halfDepth;
  } else {
    xLocal = ridgeHalf + (halfSpan - ridgeHalf) * t;
    zLocal = s * halfDepth * t;
  }

  if (cornerFlare > 0 && cornerWeight > 0) {
    const radialLen = Math.hypot(xLocal, zLocal) || 1;
    const flare = cornerFlare * Math.pow(cornerWeight, 1.25);
    xLocal += (xLocal / radialLen) * flare;
    zLocal += (zLocal / radialLen) * flare;
  }

  return { x: xLocal, y, z: zLocal };
}

function buildSlopeSurface(
  segS: number,
  segT: number,
  tStart: number,
  tEnd: number,
  uvScale: number,
  evalPoint: (s: number, t: number) => SlopeEval,
  yOffset = 0,
  flipWinding = false
): THREE.BufferGeometry {
  const cols = segS + 1;
  const rows = segT + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  for (let j = 0; j < rows; j++) {
    const tFrac = j / segT;
    const t = tStart + (tEnd - tStart) * tFrac;
    for (let i = 0; i < cols; i++) {
      const s = -1 + (2 * i) / segS;
      const pt = evalPoint(s, t);
      const idx = j * cols + i;
      positions[idx * 3] = pt.x;
      positions[idx * 3 + 1] = pt.y + yOffset;
      positions[idx * 3 + 2] = pt.z;

      uvs[idx * 2] = (i / segS) * uvScale * 1.4;
      uvs[idx * 2 + 1] = tFrac * uvScale;
    }
  }

  for (let j = 0; j < segT; j++) {
    for (let i = 0; i < segS; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = (j + 1) * cols + i;
      const d = c + 1;
      if (!flipWinding) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildEaveEdgeSkirt(
  segS: number,
  thickness: number,
  evalPoint: (s: number, t: number) => SlopeEval,
  flipWinding = false
): THREE.BufferGeometry {
  const cols = segS + 1;
  const positions = new Float32Array(cols * 2 * 3);
  const uvs = new Float32Array(cols * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i < cols; i++) {
    const s = -1 + (2 * i) / segS;
    const pt = evalPoint(s, 1);
    positions[i * 3] = pt.x;
    positions[i * 3 + 1] = pt.y;
    positions[i * 3 + 2] = pt.z;
    uvs[i * 2] = i / segS;
    uvs[i * 2 + 1] = 1;

    const bIdx = cols + i;
    positions[bIdx * 3] = pt.x;
    positions[bIdx * 3 + 1] = pt.y - thickness;
    positions[bIdx * 3 + 2] = pt.z;
    uvs[bIdx * 2] = i / segS;
    uvs[bIdx * 2 + 1] = 0;
  }

  for (let i = 0; i < segS; i++) {
    const a = i;
    const b = i + 1;
    const c = cols + i;
    const d = cols + i + 1;
    if (!flipWinding) {
      indices.push(a, c, b, b, c, d);
    } else {
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a volumetric curved East-Asian hip roof with swept upturned eaves,
 * fascia soffit rim, ridge & hip ribs, and an optional sculpted snow cap.
 */
export function createCurvedHipRoofParts(
  opts: CurvedRoofOptions
): CurvedRoofParts {
  const swapAxes = opts.depth > opts.width;
  const majorW = swapAxes ? opts.depth : opts.width;
  const minorD = swapAxes ? opts.width : opts.depth;

  const halfW = majorW / 2;
  const halfD = minorD / 2;
  const ridgeHalf = Math.max(0, halfW - halfD);
  const height = opts.height;
  const eaveLift = opts.eaveLift ?? Math.min(0.65, minorD * 0.14);
  const cornerFlare = opts.cornerFlare ?? Math.min(0.45, minorD * 0.08);
  const thickness = opts.thickness ?? 0.14;
  const uvScale = opts.uvScale ?? 1.5;
  const segAlong = opts.segAlong ?? 14;
  const segSlope = opts.segSlope ?? 10;

  const roofGeos: THREE.BufferGeometry[] = [];
  const fasciaGeos: THREE.BufferGeometry[] = [];
  const ridgeGeos: THREE.BufferGeometry[] = [];
  const snowGeos: THREE.BufferGeometry[] = [];

  const evalFront = (s: number, t: number) =>
    evalAsianRoofPoint(s, t, ridgeHalf, halfW, halfD, height, eaveLift, cornerFlare, false);
  const evalBack = (s: number, t: number) => {
    const p = evalFront(-s, t);
    return { x: p.x, y: p.y, z: -p.z };
  };
  const evalRight = (s: number, t: number) =>
    evalAsianRoofPoint(-s, t, ridgeHalf, halfW, halfD, height, eaveLift, cornerFlare, true);
  const evalLeft = (s: number, t: number) => {
    const p = evalAsianRoofPoint(s, t, ridgeHalf, halfW, halfD, height, eaveLift, cornerFlare, true);
    return { x: -p.x, y: p.y, z: p.z };
  };

  const slopes = [
    { evalPt: evalFront, segS: segAlong },
    { evalPt: evalBack, segS: segAlong },
    { evalPt: evalRight, segS: Math.max(8, Math.round(segAlong * 0.7)) },
    { evalPt: evalLeft, segS: Math.max(8, Math.round(segAlong * 0.7)) },
  ];

  for (const slope of slopes) {
    roofGeos.push(buildSlopeSurface(slope.segS, segSlope, 0, 1, uvScale, slope.evalPt, 0, false));
    fasciaGeos.push(buildSlopeSurface(slope.segS, 4, 0.1, 1, 1, slope.evalPt, -thickness, true));
    fasciaGeos.push(buildEaveEdgeSkirt(slope.segS, thickness, slope.evalPt, false));

    if (opts.includeSnow !== false) {
      const snowCols = slope.segS + 1;
      const snowRows = 6;
      const sPos = new Float32Array(snowCols * snowRows * 3);
      const sUv = new Float32Array(snowCols * snowRows * 2);
      const sIdx: number[] = [];

      for (let j = 0; j < snowRows; j++) {
        const frac = j / (snowRows - 1);
        const t = 0.02 + frac * 0.42;
        for (let i = 0; i < snowCols; i++) {
          const s = -1 + (2 * i) / slope.segS;
          const edgeWave = 0.07 * Math.sin(s * Math.PI * 3.0) + 0.04 * Math.cos(s * Math.PI * 5.0);
          const tCurved = Math.min(0.56, Math.max(0.02, t + frac * edgeWave));
          const pt = slope.evalPt(s, tCurved);
          const cushion = 0.055 * Math.sin(Math.min(1, frac * 1.1) * Math.PI) + 0.014;
          const idx = j * snowCols + i;
          sPos[idx * 3] = pt.x;
          sPos[idx * 3 + 1] = pt.y + cushion;
          sPos[idx * 3 + 2] = pt.z;
          sUv[idx * 2] = i / slope.segS;
          sUv[idx * 2 + 1] = frac;
        }
      }
      for (let j = 0; j < snowRows - 1; j++) {
        for (let i = 0; i < slope.segS; i++) {
          const a = j * snowCols + i;
          const b = a + 1;
          const c = (j + 1) * snowCols + i;
          const d = c + 1;
          sIdx.push(a, c, b, b, c, d);
        }
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
      sg.setAttribute('uv', new THREE.BufferAttribute(sUv, 2));
      sg.setIndex(sIdx);
      sg.computeVertexNormals();
      snowGeos.push(sg);
    }
  }

  if (opts.includeRidges !== false) {
    const ridgeRadius = Math.max(0.06, Math.min(0.11, minorD * 0.022));
    const ridgePoints: THREE.Vector3[] = [];
    const span = Math.max(0.2, ridgeHalf);
    const steps = 10;
    for (let i = 0; i <= steps; i++) {
      const f = (i / steps) * 2 - 1;
      const x = f * (ridgeHalf + 0.12);
      const tipLift = Math.pow(Math.abs(f), 3) * (eaveLift * 0.45 + 0.08);
      ridgePoints.push(new THREE.Vector3(x, height + ridgeRadius * 0.55 + tipLift, 0));
    }
    if (span > 0) {
      const ridgeCurve = new THREE.CatmullRomCurve3(ridgePoints);
      ridgeGeos.push(new THREE.TubeGeometry(ridgeCurve, 12, ridgeRadius, 6, false));
    }

    const hipConfigs: Array<(t: number) => SlopeEval> = [
      (t) => evalFront(1, t),
      (t) => evalFront(-1, t),
      (t) => evalBack(1, t),
      (t) => evalBack(-1, t),
    ];
    for (const hipFn of hipConfigs) {
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        const p = hipFn(t);
        pts.push(new THREE.Vector3(p.x, p.y + ridgeRadius * 0.4, p.z));
      }
      const hipCurve = new THREE.CatmullRomCurve3(pts);
      ridgeGeos.push(new THREE.TubeGeometry(hipCurve, 10, ridgeRadius * 0.68, 5, false));
    }
  }

  const roofGeo = mergeNormalized(roofGeos);
  const fasciaGeo = mergeNormalized(fasciaGeos);
  const ridgeGeo = ridgeGeos.length > 0 ? mergeNormalized(ridgeGeos) : new THREE.BufferGeometry();
  const snowGeo = snowGeos.length > 0 ? mergeNormalized(snowGeos) : null;

  for (const g of roofGeos) g.dispose();
  for (const g of fasciaGeos) g.dispose();
  for (const g of ridgeGeos) g.dispose();
  for (const g of snowGeos) g.dispose();

  if (swapAxes) {
    roofGeo.rotateY(Math.PI / 2);
    fasciaGeo.rotateY(Math.PI / 2);
    ridgeGeo.rotateY(Math.PI / 2);
    snowGeo?.rotateY(Math.PI / 2);
  }

  return { roofGeo, fasciaGeo, ridgeGeo, snowGeo };
}

/**
 * Generates instance matrices along the curved eave perimeter of a hip roof
 * for circular barrel-end tile medallions (đầu ngói tròn).
 */
export function sampleHipRoofEaveMedallionMatrices(
  opts: {
    width: number;
    depth: number;
    height: number;
    eaveLift: number;
    cornerFlare: number;
    originX: number;
    originY: number;
    originZ: number;
    spacing?: number;
    scale?: number;
    sides?: Array<'front' | 'back' | 'left' | 'right'>;
  }
): THREE.Matrix4[] {
  const swapAxes = opts.depth > opts.width;
  const majorW = swapAxes ? opts.depth : opts.width;
  const minorD = swapAxes ? opts.width : opts.depth;
  const halfW = majorW / 2;
  const halfD = minorD / 2;
  const ridgeHalf = Math.max(0, halfW - halfD);
  const spacing = opts.spacing ?? 0.48;
  const scale = opts.scale ?? 1.0;
  const activeSides = new Set(opts.sides ?? ['front', 'back', 'left', 'right']);

  const evalFront = (s: number, t: number) =>
    evalAsianRoofPoint(s, t, ridgeHalf, halfW, halfD, opts.height, opts.eaveLift, opts.cornerFlare, false);
  const evalBack = (s: number, t: number) => {
    const p = evalFront(-s, t);
    return { x: p.x, y: p.y, z: -p.z };
  };
  const evalRight = (s: number, t: number) =>
    evalAsianRoofPoint(-s, t, ridgeHalf, halfW, halfD, opts.height, opts.eaveLift, opts.cornerFlare, true);
  const evalLeft = (s: number, t: number) => {
    const p = evalAsianRoofPoint(s, t, ridgeHalf, halfW, halfD, opts.height, opts.eaveLift, opts.cornerFlare, true);
    return { x: -p.x, y: p.y, z: p.z };
  };

  const sideDefs: Array<{
    key: 'front' | 'back' | 'left' | 'right';
    evalPt: (s: number, t: number) => SlopeEval;
    span: number;
    yaw: number;
  }> = [
    { key: 'front', evalPt: evalFront, span: majorW, yaw: 0 },
    { key: 'back', evalPt: evalBack, span: majorW, yaw: Math.PI },
    { key: 'right', evalPt: evalRight, span: minorD, yaw: Math.PI / 2 },
    { key: 'left', evalPt: evalLeft, span: minorD, yaw: -Math.PI / 2 },
  ];

  const matrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (const side of sideDefs) {
    if (!activeSides.has(side.key)) continue;
    const count = Math.max(3, Math.floor(side.span / spacing));
    for (let i = 0; i < count; i++) {
      const s = -0.94 + (1.88 * i) / Math.max(1, count - 1);
      const pt = side.evalPt(s, 1);
      let px = pt.x;
      let pz = pt.z;
      let yaw = side.yaw;
      if (swapAxes) {
        const rx = pz;
        const rz = -px;
        px = rx;
        pz = rz;
        yaw += Math.PI / 2;
      }
      dummy.position.set(opts.originX + px, opts.originY + pt.y - 0.03, opts.originZ + pz);
      dummy.rotation.set(0.18, yaw, 0);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());
    }
  }

  return matrices;
}

/**
 * Shared geometric builder for circular lotus eave-end tile cap + drip tongue (đầu ngói tròn).
 * Local forward is +Z so rotation Y orients cleanly outward along roof eaves.
 */
export function createEaveTileCapGeometry(): THREE.BufferGeometry {
  // Barrel cap disc facing +Z: cylinder top (+Y) rotated +90 deg X faces +Z with centered circular UV
  const disc = new THREE.CylinderGeometry(0.115, 0.115, 0.14, 14);
  disc.rotateX(Math.PI / 2);
  disc.translate(0, 0.04, 0.02);

  // Remap non-front barrel sleeve UVs to dark terracotta outer edge so only front disc shows lotus emblem
  const pos = disc.getAttribute('position');
  const norm = disc.getAttribute('normal');
  const uv = disc.getAttribute('uv');
  if (pos && norm && uv) {
    for (let i = 0; i < pos.count; i++) {
      if (norm.getZ(i) < 0.7) {
        uv.setXY(i, 0.06, 0.06);
      }
    }
  }

  // Pointed drip-lip tile (ngói trích thủy) tucked directly below the barrel cap
  const drip = new THREE.ConeGeometry(0.085, 0.12, 4);
  drip.rotateX(Math.PI);
  drip.rotateY(Math.PI / 4);
  drip.scale(1.15, 1.0, 0.35);
  drip.translate(0, -0.075, 0.055);
  const dripUv = drip.getAttribute('uv');
  if (dripUv) {
    for (let i = 0; i < dripUv.count; i++) {
      dripUv.setXY(i, 0.12, 0.12);
    }
  }

  const merged = mergeNormalized([disc, drip]);
  disc.dispose();
  drip.dispose();
  return merged;
}

/**
 * Shared geometric builder for carved 3-tier stone column plinth (chân cột đá tảng)
 * resting atop local y=0, total height 0.28m.
 */
export function createColumnPlinthGeometry(): THREE.BufferGeometry {
  const slab = createBeveledBoxGeometry(0.68, 0.11, 0.68, 0.025, 1);
  transformGeometry(slab, { y: 0.055 });
  applyBoxSideUVs(slab, 0.8, false);

  const drum = new THREE.CylinderGeometry(0.26, 0.33, 0.13, 8);
  transformGeometry(drum, { y: 0.11 + 0.065, ry: Math.PI / 8 });

  const lotusRing = new THREE.TorusGeometry(0.24, 0.036, 8, 14);
  transformGeometry(lotusRing, { y: 0.25, rx: Math.PI / 2 });

  const merged = mergeNormalized([slab, drum, lotusRing]);
  slab.dispose();
  drum.dispose();
  lotusRing.dispose();

  applyVertexAO(merged, (_x, y) => (y < 0.04 ? 0.74 : y < 0.13 ? 0.88 : 0.98));
  return merged;
}

/**
 * Shared geometric builder for traditional East-Asian interlocking Dougong corbel bracket cluster (đấu củng).
 * Centered horizontally around (0, 0, 0) with bottom bearing cap at y=0 and eave pad at y=0.44m.
 */
export function createDougongClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Base bearing block (đấu lớn)
  const capBlock = createBeveledBoxGeometry(0.26, 0.11, 0.26, 0.02, 1);
  transformGeometry(capBlock, { y: 0.055 });
  parts.push(capBlock);

  // Lower cross-bracket arm (củng tầng 1)
  const arm1X = createBeveledBoxGeometry(0.64, 0.11, 0.15, 0.02, 1);
  transformGeometry(arm1X, { y: 0.165 });
  const arm1Z = createBeveledBoxGeometry(0.15, 0.11, 0.56, 0.02, 1);
  transformGeometry(arm1Z, { y: 0.165 });
  parts.push(arm1X, arm1Z);

  // Outer bearing sub-blocks (tán đấu)
  for (const [bx, bz] of [
    [-0.25, 0],
    [0.25, 0],
    [0, -0.22],
    [0, 0.22],
  ] as Array<[number, number]>) {
    const sub = createBeveledBoxGeometry(0.14, 0.09, 0.14, 0.015, 1);
    transformGeometry(sub, { x: bx, y: 0.255, z: bz });
    parts.push(sub);
  }

  // Upper wider bracket arm (củng tầng 2) + top eave beam pad
  const arm2X = createBeveledBoxGeometry(0.86, 0.12, 0.18, 0.02, 1);
  transformGeometry(arm2X, { y: 0.34 });
  const topPad = createBeveledBoxGeometry(0.92, 0.10, 0.40, 0.02, 1);
  transformGeometry(topPad, { y: 0.43 });
  parts.push(arm2X, topPad);

  for (const p of parts) {
    applyBoxSideUVs(p, 0.85, false);
  }
  const merged = mergeNormalized(parts);
  for (const p of parts) p.dispose();

  applyVertexAO(merged, (x, y, z) => {
    const radial = Math.hypot(x, z);
    return y > 0.38 ? 0.80 : radial < 0.16 ? 0.78 : 0.96;
  });
  return merged;
}
