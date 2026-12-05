import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BONE_INDEX, type BoneName } from './rig';

export type BoneWeightTuple = ReadonlyArray<readonly [BoneName, number]>;
export type BoneWeightEvaluator = (
  x: number,
  y: number,
  z: number
) => BoneWeightTuple;

/**
 * Assigns vertex colors uniformly to a geometry.
 */
export function setGeometryColor(
  geo: THREE.BufferGeometry,
  hexColor: number,
  yShadeFn?: (x: number, y: number, z: number) => number
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!pos) return geo;
  const col = new THREE.Color(hexColor);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const mult = yShadeFn
      ? Math.max(0.45, Math.min(1.15, yShadeFn(pos.getX(i), pos.getY(i), pos.getZ(i))))
      : 1;
    colors[i * 3] = Math.min(1, col.r * mult);
    colors[i * 3 + 1] = Math.min(1, col.g * mult);
    colors[i * 3 + 2] = Math.min(1, col.b * mult);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Remaps all UVs in a geometry into a rectangular UV atlas sub-region [u0, u1] x [v0, v1].
 */
export function remapUvRegion(
  geo: THREE.BufferGeometry,
  u0: number,
  u1: number,
  v0: number,
  v1: number
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!pos) return geo;
  let uv = geo.getAttribute('uv');
  if (!uv) {
    uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
    geo.setAttribute('uv', uv);
  }
  const du = u1 - u0;
  const dv = v1 - v0;
  for (let i = 0; i < uv.count; i++) {
    const u = Math.max(0, Math.min(1, uv.getX(i)));
    const v = Math.max(0, Math.min(1, uv.getY(i)));
    uv.setXY(i, u0 + u * du, v0 + v * dv);
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Assigns normalized up-to-4-bone skin weights per vertex using a spatial evaluator.
 */
export function assignBoneWeights(
  geo: THREE.BufferGeometry,
  evaluator: BoneWeightEvaluator | BoneName | BoneWeightTuple
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!pos) return geo;

  const count = pos.count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);

  if (typeof evaluator === 'string') {
    const idx = BONE_INDEX[evaluator];
    for (let i = 0; i < count; i++) {
      skinIndices[i * 4] = idx;
      skinWeights[i * 4] = 1;
    }
  } else if (Array.isArray(evaluator)) {
    const fn: BoneWeightTuple = evaluator;
    let sum = 0;
    const entries: Array<[number, number]> = [];
    for (let k = 0; k < fn.length && k < 4; k++) {
      const pair = fn[k];
      if (!pair) continue;
      const w = Math.max(0, pair[1]);
      if (w > 1e-5) {
        entries.push([BONE_INDEX[pair[0]], w]);
        sum += w;
      }
    }
    const inv = sum > 1e-6 ? 1 / sum : 1;
    for (let i = 0; i < count; i++) {
      if (entries.length === 0 || sum <= 1e-6) {
        skinIndices[i * 4] = BONE_INDEX.hips;
        skinWeights[i * 4] = 1;
      } else {
        for (let k = 0; k < entries.length; k++) {
          const e = entries[k];
          if (!e) continue;
          skinIndices[i * 4 + k] = e[0];
          skinWeights[i * 4 + k] = e[1] * inv;
        }
      }
    }
  } else {
    const evalFn = evaluator as BoneWeightEvaluator;
    for (let i = 0; i < count; i++) {
      const tuple = evalFn(pos.getX(i), pos.getY(i), pos.getZ(i));
      let sum = 0;
      const entries: Array<[number, number]> = [];
      for (let k = 0; k < tuple.length && k < 4; k++) {
        const pair = tuple[k];
        if (!pair) continue;
        const w = Math.max(0, pair[1]);
        if (w > 1e-5) {
          entries.push([BONE_INDEX[pair[0]], w]);
          sum += w;
        }
      }
      if (entries.length === 0 || sum <= 1e-6) {
        skinIndices[i * 4] = BONE_INDEX.hips;
        skinWeights[i * 4] = 1;
      } else {
        const inv = 1 / sum;
        for (let k = 0; k < entries.length; k++) {
          const entry = entries[k];
          if (!entry) continue;
          skinIndices[i * 4 + k] = entry[0];
          skinWeights[i * 4 + k] = entry[1] * inv;
        }
      }
    }
  }

  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  return geo;
}

function ensureIndexedAndComplete(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.clone();
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  const pos = g.getAttribute('position');
  if (!pos) return g;

  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  if (!g.getAttribute('color')) {
    const cols = new Float32Array(pos.count * 3).fill(1);
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  }
  if (!g.getAttribute('skinIndex') || !g.getAttribute('skinWeight')) {
    assignBoneWeights(g, 'hips');
  }
  if (!g.index) {
    const idx = new Uint32Array(pos.count);
    for (let i = 0; i < pos.count; i++) idx[i] = i;
    g.setIndex(new THREE.BufferAttribute(idx, 1));
  } else if (g.index.array instanceof Uint16Array) {
    // Normalize index buffer type across all parts so mergeGeometries succeeds cleanly
    const arr = g.index.array;
    const u32 = new Uint32Array(arr.length);
    for (let i = 0; i < arr.length; i++) u32[i] = arr[i] ?? 0;
    g.setIndex(new THREE.BufferAttribute(u32, 1));
  }

  for (const attr of Object.keys(g.attributes)) {
    if (
      attr !== 'position' &&
      attr !== 'normal' &&
      attr !== 'uv' &&
      attr !== 'color' &&
      attr !== 'skinIndex' &&
      attr !== 'skinWeight'
    ) {
      g.deleteAttribute(attr);
    }
  }
  return g;
}

/**
 * Merges multiple rigged sub-geometries while preserving normals, UVs, vertex colors,
 * and normalized skinIndex/skinWeight attributes.
 */
export function mergeSkinnedGeometries(
  geometries: THREE.BufferGeometry[]
): THREE.BufferGeometry {
  if (geometries.length === 0) {
    return new THREE.BufferGeometry();
  }
  const normalized = geometries.map((g) => ensureIndexedAndComplete(g));
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error('mergeSkinnedGeometries failed while merging character parts.');
  }
  return merged;
}

/**
 * Parallel-transport (Bishop frame) swept elliptical tube along a 3D spline
 * with arbitrary tapered width(t) and thickness(t) profiles and smooth end caps.
 */
export function createTaperedTubeGeometry(
  curve: THREE.Curve<THREE.Vector3>,
  tubularSegments: number,
  radialSegments: number,
  profileFn: (t: number) => { rx: number; ry: number },
  referenceUp = new THREE.Vector3(0, 0, 1)
): THREE.BufferGeometry {
  const rings = tubularSegments + 1;
  const cols = radialSegments + 1;
  const positions = new Float32Array(rings * cols * 3);
  const uvs = new Float32Array(rings * cols * 2);
  const indices: number[] = [];

  const points: THREE.Vector3[] = [];
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    points.push(curve.getPointAt(t));
    tangents.push(curve.getTangentAt(t).normalize());
  }

  const normals: THREE.Vector3[] = [];
  const binormals: THREE.Vector3[] = [];

  const t0 = tangents[0] ?? new THREE.Vector3(0, 1, 0);
  let n0 = new THREE.Vector3().crossVectors(t0, referenceUp);
  if (n0.lengthSq() < 1e-5) {
    n0 = new THREE.Vector3().crossVectors(t0, new THREE.Vector3(1, 0, 0));
  }
  n0.normalize();
  const b0 = new THREE.Vector3().crossVectors(t0, n0).normalize();
  normals.push(n0);
  binormals.push(b0);

  const rotAxis = new THREE.Vector3();
  const rotQuat = new THREE.Quaternion();
  for (let i = 1; i <= tubularSegments; i++) {
    const prevT = tangents[i - 1] ?? t0;
    const curT = tangents[i] ?? t0;
    const prevN = (normals[i - 1] ?? n0).clone();
    rotAxis.crossVectors(prevT, curT);
    const axisLen = rotAxis.length();
    if (axisLen > 1e-6) {
      rotAxis.divideScalar(axisLen);
      const angle = Math.acos(Math.max(-1, Math.min(1, prevT.dot(curT))));
      rotQuat.setFromAxisAngle(rotAxis, angle);
      prevN.applyQuaternion(rotQuat);
    }
    prevN.normalize();
    const curB = new THREE.Vector3().crossVectors(curT, prevN).normalize();
    normals.push(prevN);
    binormals.push(curB);
  }

  const p = new THREE.Vector3();
  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const center = points[i] ?? new THREE.Vector3();
    const N = normals[i] ?? n0;
    const B = binormals[i] ?? b0;
    const { rx, ry } = profileFn(t);

    for (let j = 0; j <= radialSegments; j++) {
      const v = j / radialSegments;
      const angle = v * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);

      p.copy(center)
        .addScaledVector(N, cos * rx)
        .addScaledVector(B, sin * ry);

      const idx = i * cols + j;
      positions[idx * 3] = p.x;
      positions[idx * 3 + 1] = p.y;
      positions[idx * 3 + 2] = p.z;
      uvs[idx * 2] = v;
      uvs[idx * 2 + 1] = 1 - t;
    }
  }

  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
