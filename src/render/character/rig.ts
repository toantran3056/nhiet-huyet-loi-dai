import * as THREE from 'three';

export const BONE_NAMES = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'shoulder_L',
  'upperArm_L',
  'forearm_L',
  'hand_L',
  'shoulder_R',
  'upperArm_R',
  'forearm_R',
  'hand_R',
  'thigh_L',
  'shin_L',
  'foot_L',
  'thigh_R',
  'shin_R',
  'foot_R',
  'hair_ribbon_L_1',
  'hair_ribbon_L_2',
  'hair_ribbon_L_3',
  'hair_ribbon_R_1',
  'hair_ribbon_R_2',
  'hair_ribbon_R_3',
  'skirt_front',
  'skirt_back',
  'cape_1',
  'cape_2',
  'back_weapons',
  'weapon',
  'weapon_tassel_1',
  'weapon_tassel_2',
] as const;

export type BoneName = (typeof BONE_NAMES)[number];

export const BONE_INDEX: Record<BoneName, number> = BONE_NAMES.reduce(
  (acc, name, idx) => {
    acc[name] = idx;
    return acc;
  },
  {} as Record<BoneName, number>
);

export const DEFAULT_SHAFT_RADIUS = 0.0204;

/** Right-hand (lead/upper) grip point on the smooth red weapon shaft (`y` in `weapon` local space). */
export const GRIP_RIGHT_LOCAL_Y = 0.35;

/** Left-hand (rear/lower) grip point on the lower X-wrap shaft, `0.45m` below `GRIP_RIGHT`. */
export const GRIP_LEFT_LOCAL_Y = -0.10;

export const GRIP_RIGHT = new THREE.Vector3(0, GRIP_RIGHT_LOCAL_Y, 0);
export const GRIP_LEFT = new THREE.Vector3(0, GRIP_LEFT_LOCAL_Y, 0);

/** Alias preserved for backwards compatibility. */
export const WEAPON_LEFT_GRIP_LOCAL_Y = GRIP_LEFT_LOCAL_Y;

/** Measured bind-pose wrist-to-fist-center fallbacks from `public/models/thiet-thuong.glb`. */
const FALLBACK_FIST_CENTER_L = new THREE.Vector3(-0.0322, -0.0769, -0.0211);
const FALLBACK_FIST_CENTER_R = new THREE.Vector3(0.0051, -0.0704, 0.0165);

/** In bind pose (arms hanging down), left palm faces inward (-X), right palm faces inward (+X). */
const PALM_NORMAL_LOCAL_L = new THREE.Vector3(-1, 0, 0);
const PALM_NORMAL_LOCAL_R = new THREE.Vector3(1, 0, 0);

/** Both fists have pinky (-Z) to thumb/index (+Z) grip tunnel along +Z in bind pose. */
const GRIP_AXIS_LOCAL = new THREE.Vector3(0, 0, 1);

export interface BoneRestTransform {
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
  readonly scale: THREE.Vector3;
}

export interface HandGripAnchor {
  /** Wrist bone -> fist grip tunnel center (where the shaft centerline passes) in hand local space. */
  readonly gripCenterLocal: THREE.Vector3;
  /** Unit normal pointing out of the inner palm into the shaft/fingers in hand local space. */
  readonly palmNormalLocal: THREE.Vector3;
  /** Unit grip tunnel axis (pinky -> thumb) in hand local space, aligned along weapon +Y shaft. */
  readonly gripAxisLocal: THREE.Vector3;
  /** Wrist bone -> inner palm skin center (`gripCenterLocal - palmNormalLocal * shaftRadius`). */
  readonly palmCenterLocal: THREE.Vector3;
}

export interface HandGripMetrics {
  readonly leftPalmToShaftDist: number;
  readonly rightPalmToShaftDist: number;
  /** Perpendicular distance (m) from anatomical closed-fist palm center (`gripCenterLocal`) to weapon axis. */
  readonly leftPalmAxisDist: number;
  readonly rightPalmAxisDist: number;
  readonly leftGripPosError: number;
  readonly rightGripPosError: number;
  readonly gripSeparation: number;
  readonly shaftRadius: number;
}

export interface CharacterRig {
  readonly rootBone: THREE.Bone;
  readonly bones: THREE.Bone[];
  readonly boneMap: Record<BoneName, THREE.Bone>;
  readonly worldPositions: Record<BoneName, THREE.Vector3>;
  readonly restPose: Record<BoneName, BoneRestTransform>;
  readonly skeleton: THREE.Skeleton;
  shaftRadius: number;
  readonly handAnchors: {
    L: HandGripAnchor;
    R: HandGripAnchor;
  };
}

interface BoneSpec {
  readonly name: BoneName;
  readonly parent: BoneName | null;
  readonly pos: [number, number, number];
}

/**
 * Heroic 1.80m (~4.5 head) martial skeleton in bind pose facing +Z with soles at y = 0.
 * Leg height (~0.85m) = ~47% total height; broad shoulders; head crown at ~1.74m, hair tips ~1.80m.
 */
const BONE_SPECS: readonly BoneSpec[] = [
  { name: 'hips', parent: null, pos: [0, 0.88, 0] },
  { name: 'spine', parent: 'hips', pos: [0, 0.12, 0] },
  { name: 'chest', parent: 'spine', pos: [0, 0.16, 0] },
  { name: 'neck', parent: 'chest', pos: [0, 0.16, 0] },
  { name: 'head', parent: 'neck', pos: [0, 0.07, 0] },

  { name: 'shoulder_L', parent: 'chest', pos: [0.12, 0.13, 0] },
  { name: 'upperArm_L', parent: 'shoulder_L', pos: [0.11, -0.01, 0] },
  { name: 'forearm_L', parent: 'upperArm_L', pos: [0.09, -0.24, 0.02] },
  { name: 'hand_L', parent: 'forearm_L', pos: [0.06, -0.25, 0.03] },

  { name: 'shoulder_R', parent: 'chest', pos: [-0.12, 0.13, 0] },
  { name: 'upperArm_R', parent: 'shoulder_R', pos: [-0.11, -0.01, 0] },
  { name: 'forearm_R', parent: 'upperArm_R', pos: [-0.09, -0.24, 0.02] },
  { name: 'hand_R', parent: 'forearm_R', pos: [-0.06, -0.25, 0.03] },

  { name: 'thigh_L', parent: 'hips', pos: [0.105, -0.03, 0] },
  { name: 'shin_L', parent: 'thigh_L', pos: [0, -0.39, 0] },
  { name: 'foot_L', parent: 'shin_L', pos: [0, -0.38, 0.01] },

  { name: 'thigh_R', parent: 'hips', pos: [-0.105, -0.03, 0] },
  { name: 'shin_R', parent: 'thigh_R', pos: [0, -0.39, 0] },
  { name: 'foot_R', parent: 'shin_R', pos: [0, -0.38, 0.01] },

  { name: 'hair_ribbon_L_1', parent: 'head', pos: [0.035, 0.20, -0.135] },
  { name: 'hair_ribbon_L_2', parent: 'hair_ribbon_L_1', pos: [0.13, -0.15, -0.025] },
  { name: 'hair_ribbon_L_3', parent: 'hair_ribbon_L_2', pos: [0.09, -0.22, 0.0] },

  { name: 'hair_ribbon_R_1', parent: 'head', pos: [-0.035, 0.20, -0.135] },
  { name: 'hair_ribbon_R_2', parent: 'hair_ribbon_R_1', pos: [-0.13, -0.15, -0.025] },
  { name: 'hair_ribbon_R_3', parent: 'hair_ribbon_R_2', pos: [-0.09, -0.22, 0.0] },

  { name: 'skirt_front', parent: 'hips', pos: [0, 0.04, 0.12] },
  { name: 'skirt_back', parent: 'hips', pos: [0, 0.04, -0.12] },

  { name: 'cape_1', parent: 'chest', pos: [0, 0.06, -0.14] },
  { name: 'cape_2', parent: 'cape_1', pos: [0, -0.24, -0.03] },

  { name: 'back_weapons', parent: 'chest', pos: [0, -0.03, -0.155] },

  { name: 'weapon', parent: 'hand_R', pos: [-0.02, -0.02, 0.02] },
  { name: 'weapon_tassel_1', parent: 'weapon', pos: [-0.045, 1.17, 0] },
  { name: 'weapon_tassel_2', parent: 'weapon_tassel_1', pos: [0, -0.15, 0] },
];

function makeHandAnchor(
  gripCenter: THREE.Vector3,
  palmNormal: THREE.Vector3,
  shaftRadius: number
): HandGripAnchor {
  return {
    gripCenterLocal: gripCenter.clone(),
    palmNormalLocal: palmNormal.clone().normalize(),
    gripAxisLocal: GRIP_AXIS_LOCAL.clone(),
    palmCenterLocal: gripCenter.clone().addScaledVector(palmNormal, -shaftRadius),
  };
}

export function buildCharacterRigFromSkeleton(
  skeleton: THREE.Skeleton,
  rootBone: THREE.Bone
): CharacterRig {
  const boneMap = {} as Record<BoneName, THREE.Bone>;
  const restPose = {} as Record<BoneName, BoneRestTransform>;
  const worldPositions = {} as Record<BoneName, THREE.Vector3>;

  for (const bone of skeleton.bones) {
    if ((BONE_NAMES as readonly string[]).includes(bone.name)) {
      boneMap[bone.name as BoneName] = bone;
    }
  }

  for (const name of BONE_NAMES) {
    const bone = boneMap[name];
    if (!bone) {
      throw new Error(`GLB skeleton missing required bone: ${name}`);
    }
    restPose[name] = {
      position: bone.position.clone(),
      quaternion: bone.quaternion.clone(),
      scale: bone.scale.clone(),
    };
  }

  rootBone.updateMatrixWorld(true);
  for (const name of BONE_NAMES) {
    const v = new THREE.Vector3();
    boneMap[name].getWorldPosition(v);
    worldPositions[name] = v;
  }

  return {
    rootBone,
    bones: skeleton.bones,
    boneMap,
    worldPositions,
    restPose,
    skeleton,
    shaftRadius: DEFAULT_SHAFT_RADIUS,
    handAnchors: {
      L: makeHandAnchor(FALLBACK_FIST_CENTER_L, PALM_NORMAL_LOCAL_L, DEFAULT_SHAFT_RADIUS),
      R: makeHandAnchor(FALLBACK_FIST_CENTER_R, PALM_NORMAL_LOCAL_R, DEFAULT_SHAFT_RADIUS),
    },
  };
}

/**
 * Updates `rig.shaftRadius` and recomputes each hand's `palmCenterLocal` surface offset
 * (`gripCenterLocal - palmNormalLocal * shaftRadius`) so the inner palm sits flush on the shaft.
 */
export function updateRigShaftRadius(rig: CharacterRig, shaftRadius: number): void {
  rig.shaftRadius = shaftRadius;
  rig.handAnchors.L = makeHandAnchor(
    rig.handAnchors.L.gripCenterLocal,
    rig.handAnchors.L.palmNormalLocal,
    shaftRadius
  );
  rig.handAnchors.R = makeHandAnchor(
    rig.handAnchors.R.gripCenterLocal,
    rig.handAnchors.R.palmNormalLocal,
    shaftRadius
  );
}

/**
 * Computes anatomical closed-fist palm center (`gripCenterLocal`) in `hand_*` bone local space:
 * 1. Scans 5 mm cross-sections below the lowest forearm cuff/bracer flare (`wU > 0.072 || uMax > 0.054`)
 *    to locate the wrist crease (`yWrist`) and cuts the hand triangles below `yWrist + 6 mm`.
 * 2. Searches within the anatomical palm hollow (`y` between `minY + 0.40 * handLen` and
 *    `yWrist - 0.30 * handLen`, inward palm offset `u = +0.012..+0.0185 m`, central `z`) using
 *    12-ray 360-degree cross-section enclosure against the hand mesh (`>= 11/12` rays within `6 cm`,
 *    uniform inner-wall distance, stable across `z ± 6 mm` so flexed wrists keep full wrap).
 * Falls back cleanly on minimal synthetic test meshes (< 80 hand vertices).
 */
/** Along -palmNormal (negative = toward the palm / under the curled fingers). Tuned visually 11d. */
const FIST_SEAT_DEPTH = -0.004;
const FIST_SEAT_RISE = 0.012;

export function calibrateHandGripAnchorsFromMesh(
  rig: CharacterRig,
  skinnedMesh: THREE.SkinnedMesh,
  shaftRadius = rig.shaftRadius,
  seatDeep = false
): void {
  const geo = skinnedMesh.geometry;
  const pos = geo.getAttribute('position');
  const skinIdx = geo.getAttribute('skinIndex');
  const skinWgt = geo.getAttribute('skinWeight');
  if (!pos || !skinIdx || !skinWgt) return;

  const skelBones = skinnedMesh.skeleton.bones;
  const invHandWorld = new THREE.Matrix4();
  const vLocal = new THREE.Vector3();
  const pct = (sorted: number[], q: number): number =>
    sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)))]!;

  // The GLB fists are closed, finger-less meshes. With the raw enclosure result the handle lay on the outer
  // face of the curled fingers; seat it one finger-thickness inward so the fingers cover it and it sits in the
  // palm, and 1.2cm toward the wrist (slim-handled held weapons only; see model.ts gripSlim).
  const seatInFist = (p: THREE.Vector3, side: 'L' | 'R'): THREE.Vector3 =>
    !seatDeep ? p : p.addScaledVector(side === 'L' ? PALM_NORMAL_LOCAL_L : PALM_NORMAL_LOCAL_R, -FIST_SEAT_DEPTH).setY(p.y + FIST_SEAT_RISE);

  const measureSide = (side: 'L' | 'R'): THREE.Vector3 | null => {
    const boneName = side === 'L' ? 'hand_L' : 'hand_R';
    const bone = rig.boneMap[boneName];
    const boneIndex = skelBones.indexOf(bone);
    if (boneIndex < 0) return null;

    const boneInverses = skinnedMesh.skeleton.boneInverses;
    const boneInv = boneInverses?.[boneIndex];
    if (boneInv && Math.abs(boneInv.determinant()) > 1e-8) {
      // Use bind-pose inverse directly so mesh-local vertex coordinates stay independent of parent group scale.
      invHandWorld.copy(boneInv).multiply(skinnedMesh.bindMatrix);
    } else {
      rig.rootBone.updateMatrixWorld(true);
      invHandWorld.copy(bone.matrixWorld).invert();
    }

    const vWeight = new Float32Array(pos.count);
    const vAllLocal: (THREE.Vector3 | undefined)[] = new Array(pos.count);
    const handPts: THREE.Vector3[] = [];
    for (let i = 0; i < pos.count; i++) {
      let wHand = 0;
      for (let k = 0; k < 4; k++) {
        if (skinIdx.getComponent(i, k) === boneIndex) {
          wHand += skinWgt.getComponent(i, k);
        }
      }
      vWeight[i] = wHand;
      if (wHand < 0.35) continue;

      vLocal.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(invHandWorld);
      vAllLocal[i] = vLocal.clone();
      if (wHand >= 0.45 && vLocal.y <= 0.015 && vLocal.y >= -0.14 && vLocal.length() < 0.16) {
        handPts.push(vAllLocal[i]!);
      }
    }

    if (handPts.length < 16) return null;

    // Minimal synthetic meshes (e.g. 27-vertex unit test cube) use simple bounds+centroid average.
    if (handPts.length < 80) {
      const boxPts = handPts.filter((v) => v.y <= -0.015);
      if (boxPts.length < 16) return null;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
      let sx = 0, sy = 0, sz = 0;
      for (const p of boxPts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
        sx += p.x; sy += p.y; sz += p.z;
      }
      const n = boxPts.length;
      return new THREE.Vector3(
        ((minX + maxX) * 0.5 + sx / n) * 0.5,
        ((minY + maxY) * 0.5 + sy / n) * 0.5,
        ((minZ + maxZ) * 0.5 + sz / n) * 0.5
      );
    }

    const uSign = side === 'L' ? -1 : 1;
    let minY = Infinity;
    const step = 0.005;
    const bins = new Map<number, THREE.Vector3[]>();
    for (const p of handPts) {
      if (p.y < minY) minY = p.y;
      const b = Math.round(p.y / step);
      let list = bins.get(b);
      if (!list) {
        list = [];
        bins.set(b, list);
      }
      list.push(p);
    }

    const stats = [...bins.keys()]
      .sort((a, b) => b - a)
      .map((b) => {
        const sub = bins.get(b)!;
        if (sub.length < 4) return null;
        const us = sub.map((v) => v.x * uSign).sort((a, c) => a - c);
        const uMin = us[0]!;
        const uMax = us[us.length - 1]!;
        return { y: b * step, n: sub.length, uMin, uMax, wU: uMax - uMin };
      })
      .filter((s): s is NonNullable<typeof s> => s !== null);

    // 1. Wrist crease below lowest gauntlet/cuff flare
    let lastCuffIdx = -1;
    for (let i = 0; i < stats.length; i++) {
      const s = stats[i]!;
      if (s.y > 0.01 || s.y < minY + 0.036) continue;
      if (s.wU > 0.072 || s.uMax > 0.054) lastCuffIdx = i;
    }
    let yWrist = Math.max(minY + 0.038, -0.005);
    for (let i = Math.max(0, lastCuffIdx + 1); i < stats.length; i++) {
      const s = stats[i]!;
      if (s.y > 0.001 || s.y < minY + 0.036) continue;
      if (s.wU <= 0.070 && s.uMax <= 0.052) {
        yWrist = s.y;
        break;
      }
    }

    // 2. Collect hand-only triangles (exclude cuff/gauntlet armor above wrist crease)
    const idxAttr = geo.index;
    const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(pos.count / 3);
    const handTris: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [];
    for (let t = 0; t < triCount; t++) {
      const ia = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const ib = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const ic = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
      if (vWeight[ia]! < 0.35 && vWeight[ib]! < 0.35 && vWeight[ic]! < 0.35) continue;
      const va = vAllLocal[ia];
      const vb = vAllLocal[ib];
      const vc = vAllLocal[ic];
      if (!va || !vb || !vc) continue;
      if (Math.max(va.y, vb.y, vc.y) <= yWrist + 0.006 && Math.min(va.y, vb.y, vc.y) >= minY - 0.005) {
        handTris.push([va, vb, vc]);
      }
    }

    // 3. Slice hand triangles at z and measure 12-ray enclosure (every 30 deg in X-Y plane perp to grip Z axis)
    const sliceSegments2D = (zPlane: number): [number, number, number, number][] => {
      const segs: [number, number, number, number][] = [];
      for (const [a, b, c] of handTris) {
        const minZ = Math.min(a.z, b.z, c.z);
        const maxZ = Math.max(a.z, b.z, c.z);
        if (zPlane < minZ || zPlane > maxZ || maxZ - minZ < 1e-6) continue;
        const pts2: number[] = [];
        const edges: [THREE.Vector3, THREE.Vector3][] = [[a, b], [b, c], [c, a]];
        for (const [p, q] of edges) {
          const dz = q.z - p.z;
          if (Math.abs(dz) < 1e-7) continue;
          const t = (zPlane - p.z) / dz;
          if (t >= -1e-6 && t <= 1 + 1e-6) {
            const ct = Math.max(0, Math.min(1, t));
            pts2.push(p.x + (q.x - p.x) * ct, p.y + (q.y - p.y) * ct);
          }
        }
        if (pts2.length >= 4) {
          // Deduplicate if vertex touched zPlane twice
          const ax = pts2[0]!, ay = pts2[1]!;
          let bx = pts2[2]!, by = pts2[3]!;
          if (Math.hypot(bx - ax, by - ay) < 1e-6 && pts2.length >= 6) {
            bx = pts2[4]!;
            by = pts2[5]!;
          }
          if (Math.hypot(bx - ax, by - ay) >= 1e-6) segs.push([ax, ay, bx, by]);
        }
      }
      return segs;
    };

    const rayDirs: [number, number][] = [];
    for (let k = 0; k < 12; k++) {
      const ang = (k * Math.PI) / 6;
      rayDirs.push([uSign * Math.cos(ang), Math.sin(ang)]);
    }

    const evalEnclosure2D = (ox: number, oy: number, segs: readonly [number, number, number, number][]) => {
      let hits = 0;
      let sumCm = 0;
      let minCm = 99;
      let maxCm = 0;
      for (const [dx, dy] of rayDirs) {
        let bestT = Infinity;
        for (const [ax, ay, bx, by] of segs) {
          const sx = bx - ax;
          const sy = by - ay;
          const denom = dx * sy - dy * sx;
          if (Math.abs(denom) < 1e-8) continue;
          const rx = ax - ox;
          const ry = ay - oy;
          const t = (rx * sy - ry * sx) / denom;
          const uSeg = (rx * dy - ry * dx) / denom;
          if (t > 1e-4 && t <= 0.06 && uSeg >= -1e-5 && uSeg <= 1 + 1e-5 && t < bestT) {
            bestT = t;
          }
        }
        if (bestT < Infinity) {
          const dCm = bestT * 100;
          hits++;
          sumCm += dCm;
          if (dCm < minCm) minCm = dCm;
          if (dCm > maxCm) maxCm = dCm;
        }
      }
      return { hits, meanCm: hits > 0 ? sumCm / hits : 99, minCm, maxCm };
    };

    const handLen = Math.max(0.03, yWrist - minY);
    const yLo = minY + handLen * 0.40;
    const yHi = yWrist - handLen * 0.30;
    const yTarget = yWrist - handLen * 0.51;
    const palmBand = handPts.filter((v) => v.y <= yWrist - handLen * 0.20 && v.y >= yWrist - handLen * 0.72);
    const zSrc = (palmBand.length >= 8 ? palmBand : handPts).map((v) => v.z).sort((a, c) => a - c);
    const zCenter = Math.max(-0.004, Math.min(0.008, (pct(zSrc, 0.15) + pct(zSrc, 0.85)) * 0.5));

    if (handTris.length >= 24) {
      let bestScore = -Infinity;
      let bestPt: THREE.Vector3 | null = null;
      for (let dz = -0.006; dz <= 0.0065; dz += 0.003) {
        const z = zCenter + dz;
        const segs = sliceSegments2D(z);
        const segsP = sliceSegments2D(z + 0.006);
        const segsM = sliceSegments2D(z - 0.006);
        if (segs.length < 4) continue;
        for (let y = yLo; y <= yHi + 1e-5; y += 0.002) {
          for (let u = 0.012; u <= 0.0185; u += 0.002) {
            const ox = u * uSign;
            const ev = evalEnclosure2D(ox, y, segs);
            if (ev.hits < 9 || ev.meanCm > 3.0) continue;
            const evP = evalEnclosure2D(ox, y, segsP);
            const evM = evalEnclosure2D(ox, y, segsM);
            const minHits = Math.min(ev.hits, evP.hits, evM.hits);
            if (ev.hits >= 11 && minHits >= 10 && ev.meanCm <= 2.6 && ev.minCm >= 0.6) {
              const score =
                minHits * 25 +
                ev.hits * 18 +
                Math.min(ev.minCm, 1.3) * 8 -
                (ev.maxCm - ev.minCm) * 2.0 -
                Math.abs(ev.meanCm - 1.35) * 6 -
                Math.abs(y - yTarget) * 220 -
                Math.abs(u - 0.0155) * 160 -
                Math.abs(dz) * 120;
              if (score > bestScore) {
                bestScore = score;
                bestPt = new THREE.Vector3(ox, y, z);
              }
            }
          }
        }
      }
      if (bestPt) return seatInFist(bestPt, side);
    }

    // Fallback: slice-based anatomical center if enclosure search had too few triangles
    let band = handPts.filter(
      (v) => v.y <= yWrist - 0.004 && v.y >= yLo && Math.abs(v.y - yTarget) <= 0.012
    );
    if (band.length < 16) band = handPts.filter((v) => Math.abs(v.y - yTarget) <= 0.014);
    if (band.length < 4) return null;
    const us = band.map((v) => v.x * uSign).sort((a, c) => a - c);
    const uBack = pct(us, 0.10);
    const uFingersOuter = pct(us, 0.94);
    const uHollow = Math.max(0.012, Math.min(0.022, uBack + (uFingersOuter - uBack) * 0.56));
    return seatInFist(new THREE.Vector3(uHollow * uSign, yTarget, zCenter), side);
  };

  const measuredL = measureSide('L');
  const measuredR = measureSide('R');
  rig.shaftRadius = shaftRadius;
  if (measuredL) {
    rig.handAnchors.L = makeHandAnchor(measuredL, PALM_NORMAL_LOCAL_L, shaftRadius);
  }
  if (measuredR) {
    rig.handAnchors.R = makeHandAnchor(measuredR, PALM_NORMAL_LOCAL_R, shaftRadius);
  }
}

/** Returns the left-hand fist grip center offset in `hand_L` local space. */
export function getLeftHandGripOffset(rig: CharacterRig): THREE.Vector3 {
  return rig.handAnchors.L.gripCenterLocal.clone();
}

/** Returns the right-hand fist grip center offset in `hand_R` local space. */
export function getRightHandGripOffset(rig: CharacterRig): THREE.Vector3 {
  return rig.handAnchors.R.gripCenterLocal.clone();
}

/** Returns true if the loaded skeleton exposes dedicated finger bones (`finger`/`thumb`/etc.). */
export function hasFingerBones(rig: CharacterRig): boolean {
  return rig.bones.some((b) => /(finger|thumb|index|middle|ring|pinky)/i.test(b.name));
}

const _fingerCurlQuat = new THREE.Quaternion();
const _fingerCurlEuler = new THREE.Euler();

function curlFingerBonesIfPresent(rig: CharacterRig, side: 'L' | 'R'): void {
  const suffix = side === 'L' ? '_L' : '_R';
  const sign = side === 'L' ? 1 : -1;
  for (const bone of rig.bones) {
    if (!bone.name.endsWith(suffix)) continue;
    if (!/(finger|thumb|index|middle|ring|pinky)/i.test(bone.name)) continue;
    // Wrap finger phalanges inward toward the palm around the shaft
    const isThumb = /thumb/i.test(bone.name);
    _fingerCurlEuler.set(isThumb ? 0.35 : 0.0, 0, sign * (isThumb ? -0.45 : -0.75), 'YXZ');
    _fingerCurlQuat.setFromEuler(_fingerCurlEuler);
    bone.quaternion.copy(_fingerCurlQuat);
  }
}

const _ikUpperArmPos = new THREE.Vector3();
const _ikShoulderPos = new THREE.Vector3();
const _ikChestQuat = new THREE.Quaternion();
const _ikShoulderWorldQ = new THREE.Quaternion();
const _ikUpperArmWorldQ = new THREE.Quaternion();
const _ikForearmWorldQ = new THREE.Quaternion();
const _ikPoleWorld = new THREE.Vector3();
const _ikDir = new THREE.Vector3();
const _ikPerp = new THREE.Vector3();
const _ikElbowWorld = new THREE.Vector3();
const _ikAWorld = new THREE.Vector3();
const _ikFWorld = new THREE.Vector3();
const _ikNWorld = new THREE.Vector3();
const _ikBWorld = new THREE.Vector3();
const _ikALocal = new THREE.Vector3();
const _ikFLocal = new THREE.Vector3();
const _ikNLocal = new THREE.Vector3();
const _ikBLocal = new THREE.Vector3();
const _ikGripOffsetWorld = new THREE.Vector3();
const _ikWristTarget = new THREE.Vector3();
const _ikNegX = new THREE.Vector3(-1, 0, 0);
const _ikMatLocal = new THREE.Matrix4();
const _ikMatWorld = new THREE.Matrix4();
const _ikMatRot = new THREE.Matrix4();
const _ikQInvParent = new THREE.Quaternion();
const _ikQShoulderAim = new THREE.Quaternion();
const _ikQDelta = new THREE.Quaternion();
const _ikUpperToTarget = new THREE.Vector3();
const _ikUpperToUA = new THREE.Vector3();
const _ikShaftAxis = new THREE.Vector3();
const _ikFPerp = new THREE.Vector3();
const _ikHandX = new THREE.Vector3();
const _ikHandY = new THREE.Vector3();
const _ikHandZ = new THREE.Vector3();
const _ikHandQuat = new THREE.Quaternion();
const _ikTargetHandQuat = new THREE.Quaternion();
const _ikFallbackVec = new THREE.Vector3();
const _ikShoulderBaseQ = new THREE.Quaternion();
const _ikWrapForearmPos = new THREE.Vector3();
const _ikWrapHandPos = new THREE.Vector3();
const _ikWrapForearmDir = new THREE.Vector3();
const _ikWrapParentQ = new THREE.Quaternion();

const _twoGripRightWorld = new THREE.Vector3();
const _twoGripLeftWorld = new THREE.Vector3();
const _twoShaftWorld = new THREE.Vector3();
const _twoHandRWorldQ = new THREE.Quaternion();
const _twoLocalGripVec = new THREE.Vector3();
const _twoActualGripL = new THREE.Vector3();
const _twoGripShift = new THREE.Vector3();

const _mGripR = new THREE.Vector3();
const _mGripL = new THREE.Vector3();
const _mHandGripR = new THREE.Vector3();
const _mHandGripL = new THREE.Vector3();
const _mPalmR = new THREE.Vector3();
const _mPalmL = new THREE.Vector3();
const _mShaftDir = new THREE.Vector3();
const _mVec = new THREE.Vector3();
const _mPerp = new THREE.Vector3();

function buildOrthonormalBasis(
  primary: THREE.Vector3,
  hint: THREE.Vector3,
  outN: THREE.Vector3,
  outB: THREE.Vector3
): void {
  outN.copy(hint).addScaledVector(primary, -hint.dot(primary));
  if (outN.lengthSq() < 1e-8) {
    const alt = Math.abs(primary.x) < 0.8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    outN.copy(alt).addScaledVector(primary, -alt.dot(primary));
  }
  outN.normalize();
  outB.crossVectors(primary, outN).normalize();
}

function solveTriadRotation(
  aLocal: THREE.Vector3,
  nLocal: THREE.Vector3,
  bLocal: THREE.Vector3,
  aWorld: THREE.Vector3,
  nWorld: THREE.Vector3,
  bWorld: THREE.Vector3,
  outQuat: THREE.Quaternion
): void {
  _ikMatLocal.makeBasis(aLocal, nLocal, bLocal).transpose();
  _ikMatWorld.makeBasis(aWorld, nWorld, bWorld);
  _ikMatRot.multiplyMatrices(_ikMatWorld, _ikMatLocal);
  outQuat.setFromRotationMatrix(_ikMatRot);
}

/**
 * Computes the world quaternion for `hand_L` / `hand_R` so the fist's grip tunnel (`+Z_hand`)
 * aligns along `shaftAxisWorld` (toward blade) while wrist-to-knuckles (`-Y_hand`) continues
 * cleanly out of the forearm perpendicular to the shaft.
 */
function computePalmWrapHandQuaternion(
  side: 'L' | 'R',
  shaftAxisWorld: THREE.Vector3,
  forearmDirWorld: THREE.Vector3,
  chestWorldQuat: THREE.Quaternion,
  outQuat: THREE.Quaternion
): void {
  _ikHandZ.copy(shaftAxisWorld).normalize();
  _ikFPerp.copy(forearmDirWorld).addScaledVector(_ikHandZ, -forearmDirWorld.dot(_ikHandZ));
  if (_ikFPerp.lengthSq() < 1e-6) {
    _ikFallbackVec.set(side === 'L' ? -1 : 1, -0.3, 0).applyQuaternion(chestWorldQuat);
    _ikFPerp.copy(_ikFallbackVec).addScaledVector(_ikHandZ, -_ikFallbackVec.dot(_ikHandZ));
    if (_ikFPerp.lengthSq() < 1e-6) {
      _ikFallbackVec.set(0, 1, 0);
      _ikFPerp.copy(_ikFallbackVec).addScaledVector(_ikHandZ, -_ikFallbackVec.dot(_ikHandZ));
    }
  }
  _ikFPerp.normalize();
  // +Y_hand points from knuckles back to wrist (opposite forearm direction)
  _ikHandY.copy(_ikFPerp).negate();
  _ikHandX.crossVectors(_ikHandY, _ikHandZ);
  if (_ikHandX.lengthSq() < 1e-8) {
    _ikHandX.set(side === 'L' ? 1 : -1, 0, 0);
  }
  _ikHandX.normalize();
  _ikHandY.crossVectors(_ikHandZ, _ikHandX).normalize();
  _ikMatWorld.makeBasis(_ikHandX, _ikHandY, _ikHandZ);
  outQuat.setFromRotationMatrix(_ikMatWorld);
}

let ikPasses = 8;

/** Number of damped hand-orientation passes in the arm IK (8 = reference quality; fewer is cheaper, slightly less exact). */
export function setArmIkPasses(passes: number): void {
  ikPasses = Math.max(2, Math.min(8, Math.round(passes)));
}

const _ikScratchP = new THREE.Vector3();
const _ikScratchS = new THREE.Vector3();

/** Equivalent of `bone.updateMatrixWorld()` for a bone whose parent's `matrixWorld` is already fresh (no subtree walk). */
function refreshBoneWorld(bone: THREE.Object3D): void {
  bone.updateMatrix();
  bone.matrixWorld.multiplyMatrices(bone.parent!.matrixWorld, bone.matrix);
}

/**
 * Analytical 2-bone IK solver for `upperArm -> forearm -> hand` (`side = 'L' | 'R'`) that puts
 * the hand's fist grip center onto `gripTargetWorld` (so the inner palm surface sits `shaftRadius`
 * from the shaft centerline) and rotates the hand so the palm & fist wrap naturally around `shaftAxisWorld`.
 */
export function solveArmTwoBoneIK(
  rig: CharacterRig,
  modelRoot: THREE.Object3D,
  side: 'L' | 'R',
  gripTargetWorld: THREE.Vector3,
  shaftAxisWorld: THREE.Vector3,
  poleHintChestSpace: THREE.Vector3 = side === 'L'
    ? new THREE.Vector3(0.55, -0.60, -0.58)
    : new THREE.Vector3(-0.55, -0.60, -0.58),
  baseShoulderQuat?: THREE.Quaternion,
  modelFresh: boolean = false
): void {
  const chest = rig.boneMap.chest;
  const shoulder = side === 'L' ? rig.boneMap.shoulder_L : rig.boneMap.shoulder_R;
  const upperArm = side === 'L' ? rig.boneMap.upperArm_L : rig.boneMap.upperArm_R;
  const forearm = side === 'L' ? rig.boneMap.forearm_L : rig.boneMap.forearm_R;
  const hand = side === 'L' ? rig.boneMap.hand_L : rig.boneMap.hand_R;
  const shoulderRest = side === 'L' ? rig.restPose.shoulder_L : rig.restPose.shoulder_R;
  const anchor = side === 'L' ? rig.handAnchors.L : rig.handAnchors.R;
  _ikShoulderBaseQ.copy(baseShoulderQuat ?? shoulderRest.quaternion);

  const L1 = forearm.position.length();
  const L2 = hand.position.length();
  if (L1 < 1e-5 || L2 < 1e-5) return;

  // Whole model (and ancestors) fresh once; the passes below only refresh the arm chain.
  if (!modelFresh) modelRoot.updateWorldMatrix(true, true);
  chest.getWorldQuaternion(_ikChestQuat);
  _ikPoleWorld.copy(poleHintChestSpace).applyQuaternion(_ikChestQuat).normalize();
  _ikShaftAxis.copy(shaftAxisWorld).normalize();

  // Initial hand guess using shoulder-to-grip direction
  upperArm.getWorldPosition(_ikUpperArmPos);
  _ikDir.subVectors(gripTargetWorld, _ikUpperArmPos);
  if (_ikDir.lengthSq() < 1e-6) {
    _ikDir.set(side === 'L' ? -0.5 : 0.5, -0.4, 0.7);
  }
  _ikDir.normalize();
  computePalmWrapHandQuaternion(side, _ikShaftAxis, _ikDir, _ikChestQuat, _ikHandQuat);

  const maxReach = L1 + L2;
  const minDist = Math.abs(L1 - L2) + 1e-4;
  const maxDist = maxReach - 1e-4;

  // Iterate 8 damped passes and finish with a matching upper-arm/forearm solve so wristTarget <-> hand rotation agrees to <0.1mm
  const PASSES = ikPasses;
  for (let pass = 0; pass < PASSES; pass++) {
    const isFinalPass = pass === PASSES - 1;
    shoulder.quaternion.copy(_ikShoulderBaseQ);
    refreshBoneWorld(shoulder);
    refreshBoneWorld(upperArm);

    _ikGripOffsetWorld.copy(anchor.gripCenterLocal).applyQuaternion(_ikHandQuat);
    _ikWristTarget.subVectors(gripTargetWorld, _ikGripOffsetWorld);

    _ikUpperArmPos.setFromMatrixPosition(upperArm.matrixWorld);
    const initialDist = _ikUpperArmPos.distanceTo(_ikWristTarget);
    if (initialDist > maxReach * 0.76) {
      _ikShoulderPos.setFromMatrixPosition(shoulder.matrixWorld);
      _ikUpperToTarget.subVectors(_ikWristTarget, _ikShoulderPos).normalize();
      _ikUpperToUA.subVectors(_ikUpperArmPos, _ikShoulderPos).normalize();
      const frac = Math.min(1, (initialDist - maxReach * 0.76) / (maxReach * 0.36));
      _ikQShoulderAim.setFromUnitVectors(_ikUpperToUA, _ikUpperToTarget);
      _ikQDelta.identity().slerp(_ikQShoulderAim, frac * 0.92);
      shoulder.matrixWorld.decompose(_ikScratchP, _ikShoulderWorldQ, _ikScratchS);
      _ikQInvParent.copy(_ikChestQuat).invert();
      shoulder.quaternion.copy(_ikQInvParent).multiply(_ikQDelta).multiply(_ikShoulderWorldQ);
      refreshBoneWorld(shoulder);
      refreshBoneWorld(upperArm);
      _ikUpperArmPos.setFromMatrixPosition(upperArm.matrixWorld);
    }

    _ikDir.subVectors(_ikWristTarget, _ikUpperArmPos);
    const rawDist = _ikDir.length();
    const clampedDist = Math.max(minDist, Math.min(maxDist, rawDist));
    if (rawDist > 1e-6) {
      _ikDir.divideScalar(rawDist);
    } else {
      _ikDir.set(0, -1, 0);
    }

    _ikPerp.copy(_ikPoleWorld).addScaledVector(_ikDir, -_ikPoleWorld.dot(_ikDir));
    if (_ikPerp.lengthSq() < 1e-6) {
      _ikPerp.set(side === 'L' ? 1 : -1, 0, 0).addScaledVector(_ikDir, -(side === 'L' ? 1 : -1) * _ikDir.x);
      if (_ikPerp.lengthSq() < 1e-6) {
        _ikPerp.set(0, 0, -1).addScaledVector(_ikDir, _ikDir.z);
      }
    }
    _ikPerp.normalize();

    const cosAlpha = Math.max(
      -1,
      Math.min(1, (L1 * L1 + clampedDist * clampedDist - L2 * L2) / (2 * L1 * clampedDist))
    );
    const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

    _ikElbowWorld
      .copy(_ikUpperArmPos)
      .addScaledVector(_ikDir, L1 * cosAlpha)
      .addScaledVector(_ikPerp, L1 * sinAlpha);

    _ikAWorld.subVectors(_ikElbowWorld, _ikUpperArmPos).normalize();
    _ikFWorld
      .copy(_ikUpperArmPos)
      .addScaledVector(_ikDir, clampedDist)
      .sub(_ikElbowWorld)
      .normalize();

    // Elbow flexion hinge normal: local (-1, 0, 0) corresponds to aWorld x fWorld
    _ikNWorld.crossVectors(_ikAWorld, _ikFWorld);
    if (_ikNWorld.lengthSq() < 1e-6) {
      _ikNWorld.crossVectors(_ikAWorld, _ikPerp);
    }
    if (_ikNWorld.lengthSq() < 1e-6) {
      _ikNWorld.set(-1, 0, 0);
    }
    _ikNWorld.normalize();
    _ikBWorld.crossVectors(_ikAWorld, _ikNWorld).normalize();

    // Solve upperArm orientation
    _ikALocal.copy(forearm.position).normalize();
    buildOrthonormalBasis(_ikALocal, _ikNegX, _ikNLocal, _ikBLocal);
    solveTriadRotation(
      _ikALocal,
      _ikNLocal,
      _ikBLocal,
      _ikAWorld,
      _ikNWorld,
      _ikBWorld,
      _ikUpperArmWorldQ
    );
    shoulder.matrixWorld.decompose(_ikScratchP, _ikShoulderWorldQ, _ikScratchS);
    _ikQInvParent.copy(_ikShoulderWorldQ).invert();
    upperArm.quaternion.copy(_ikQInvParent).multiply(_ikUpperArmWorldQ);

    // Solve forearm orientation around the same elbow hinge
    _ikFLocal.copy(hand.position).normalize();
    buildOrthonormalBasis(_ikFLocal, _ikNegX, _ikNLocal, _ikBLocal);
    _ikBWorld.crossVectors(_ikFWorld, _ikNWorld).normalize();
    solveTriadRotation(
      _ikFLocal,
      _ikNLocal,
      _ikBLocal,
      _ikFWorld,
      _ikNWorld,
      _ikBWorld,
      _ikForearmWorldQ
    );
    _ikQInvParent.copy(_ikUpperArmWorldQ).invert();
    forearm.quaternion.copy(_ikQInvParent).multiply(_ikForearmWorldQ);

    if (!isFinalPass) {
      computePalmWrapHandQuaternion(side, _ikShaftAxis, _ikFWorld, _ikChestQuat, _ikTargetHandQuat);
      _ikHandQuat.slerp(_ikTargetHandQuat, 0.45);
    }

    _ikQInvParent.copy(_ikForearmWorldQ).invert();
    hand.quaternion.copy(_ikQInvParent).multiply(_ikHandQuat);
    // Every pass starts from the shoulder again: the hand, its fingers and the weapon are only needed at the end.
    if (isFinalPass) upperArm.updateMatrixWorld(true);
  }

  if (hasFingerBones(rig)) {
    curlFingerBonesIfPresent(rig, side);
    hand.updateMatrixWorld(true);
  }
}

/**
 * Solves 2-bone IK for **both** arms (`R` at `gripRightY`, `L` at `gripLeftY`) so both palms
 * wrap naturally around the weapon shaft and `weapon` maintains `desiredWeaponQuatWorld`.
 * If the rig has no finger bones (`thiet-thuong.glb` 33-bone rig), the sculpted fists are oriented
 * cleanly around the shaft; if finger bones exist on a future rig, they curl gently around the shaft.
 */
export function solveTwoHandWeaponIK(
  rig: CharacterRig,
  modelRoot: THREE.Object3D,
  desiredWeaponPosWorld: THREE.Vector3,
  desiredWeaponQuatWorld: THREE.Quaternion,
  gripRightY: number = GRIP_RIGHT_LOCAL_Y,
  gripLeftY: number = GRIP_LEFT_LOCAL_Y,
  poleLeftChest: THREE.Vector3 = new THREE.Vector3(0.55, -0.60, -0.58),
  poleRightChest: THREE.Vector3 = new THREE.Vector3(-0.55, -0.60, -0.58),
  baseShoulderLQuat?: THREE.Quaternion,
  baseShoulderRQuat?: THREE.Quaternion,
  solveLeft: boolean = true,
  /** The caller keeps the model's matrices up to date before and after. */
  modelFresh: boolean = false
): void {
  if (!modelFresh) modelRoot.updateWorldMatrix(true, true);

  _twoShaftWorld.set(0, 1, 0).applyQuaternion(desiredWeaponQuatWorld).normalize();
  _twoGripRightWorld
    .set(0, gripRightY, 0)
    .applyQuaternion(desiredWeaponQuatWorld)
    .add(desiredWeaponPosWorld);

  const handR = rig.boneMap.hand_R;
  const handL = rig.boneMap.hand_L;
  const weapon = rig.boneMap.weapon;

  const solveRightAndPin = () => {
    solveArmTwoBoneIK(
      rig,
      modelRoot,
      'R',
      _twoGripRightWorld,
      _twoShaftWorld,
      poleRightChest,
      baseShoulderRQuat,
      true
    );
    handR.getWorldQuaternion(_twoHandRWorldQ);
    weapon.quaternion.copy(_twoHandRWorldQ).invert().multiply(desiredWeaponQuatWorld);
    _twoLocalGripVec.set(0, gripRightY, 0).applyQuaternion(weapon.quaternion);
    weapon.position.copy(rig.handAnchors.R.gripCenterLocal).sub(_twoLocalGripVec);
    handR.updateMatrixWorld(true);
  };

  solveRightAndPin();

  // 3. Solve left arm 2-bone IK to GRIP_LEFT on the pinned weapon shaft (skipped for one-handed weapons)
  if (!solveLeft) {
    if (!modelFresh) modelRoot.updateMatrixWorld(true);
    return;
  }
  const solveLeftGrip = () => {
    _twoGripLeftWorld.set(0, gripLeftY, 0).applyMatrix4(weapon.matrixWorld);
    solveArmTwoBoneIK(
      rig,
      modelRoot,
      'L',
      _twoGripLeftWorld,
      _twoShaftWorld,
      poleLeftChest,
      baseShoulderLQuat,
      true
    );
  };

  solveLeftGrip();

  // If left arm hit its physical reach limit (e.g. shorter-armed body during wide sweeps), pull the
  // rigid weapon translation toward hand_L within right arm slack so both hands remain locked on the shaft.
  for (let pass = 0; pass < 2; pass++) {
    _twoActualGripL.copy(rig.handAnchors.L.gripCenterLocal).applyMatrix4(handL.matrixWorld);
    _twoGripShift.subVectors(_twoActualGripL, _twoGripLeftWorld);
    const errL = _twoGripShift.length();
    if (errL <= 0.002) break;
    _twoGripRightWorld.addScaledVector(_twoGripShift, 1.05);
    solveRightAndPin();
    solveLeftGrip();
  }

  if (!modelFresh) modelRoot.updateMatrixWorld(true);
}

function wrapMocapHandWrist(
  rig: CharacterRig,
  side: 'L' | 'R',
  shaftAxisWorld: THREE.Vector3,
  outHandWorldQuat: THREE.Quaternion
): THREE.Bone {
  const chest = rig.boneMap.chest;
  const forearm = side === 'L' ? rig.boneMap.forearm_L : rig.boneMap.forearm_R;
  const hand = side === 'L' ? rig.boneMap.hand_L : rig.boneMap.hand_R;

  chest.getWorldQuaternion(_ikChestQuat);
  forearm.getWorldPosition(_ikWrapForearmPos);
  hand.getWorldPosition(_ikWrapHandPos);
  _ikWrapForearmDir.subVectors(_ikWrapHandPos, _ikWrapForearmPos);
  if (_ikWrapForearmDir.lengthSq() < 1e-6) {
    _ikWrapForearmDir.set(0, -1, 0);
  }
  _ikWrapForearmDir.normalize();

  computePalmWrapHandQuaternion(side, shaftAxisWorld, _ikWrapForearmDir, _ikChestQuat, _ikTargetHandQuat);
  forearm.getWorldQuaternion(_ikWrapParentQ);
  hand.quaternion.copy(_ikWrapParentQ).invert().multiply(_ikTargetHandQuat);
  hand.updateMatrixWorld(true);
  hand.getWorldQuaternion(outHandWorldQuat);
  return hand;
}

/**
 * Keeps mocap `shoulder_R -> upperArm_R -> forearm_R` untouched, orients `hand_R` around the wrist
 * so its grip tunnel wraps `desiredWeaponQuatWorld` shaft axis cleanly, pins `weapon` at `GRIP_RIGHT`
 * inside `hand_R`'s fist, and solves 2-bone IK on the left arm (`hand_L`) to grip `GRIP_LEFT`.
 */
export function attachWeaponToMocapRightHandAndSolveLeftIK(
  rig: CharacterRig,
  modelRoot: THREE.Object3D,
  desiredWeaponQuatWorld: THREE.Quaternion,
  gripRightY: number = GRIP_RIGHT_LOCAL_Y,
  gripLeftY: number = GRIP_LEFT_LOCAL_Y,
  poleLeftChest: THREE.Vector3 = new THREE.Vector3(0.55, -0.60, -0.58),
  baseShoulderLQuat?: THREE.Quaternion,
  solveLeft: boolean = true,
  /** The caller keeps the model's matrices up to date before and after. */
  modelFresh: boolean = false
): void {
  if (!modelFresh) modelRoot.updateWorldMatrix(true, true);

  _twoShaftWorld.set(0, 1, 0).applyQuaternion(desiredWeaponQuatWorld).normalize();
  const handR = wrapMocapHandWrist(rig, 'R', _twoShaftWorld, _twoHandRWorldQ);
  const weapon = rig.boneMap.weapon;

  weapon.quaternion.copy(_twoHandRWorldQ).invert().multiply(desiredWeaponQuatWorld);
  _twoLocalGripVec.set(0, gripRightY, 0).applyQuaternion(weapon.quaternion);
  weapon.position.copy(rig.handAnchors.R.gripCenterLocal).sub(_twoLocalGripVec);
  handR.updateMatrixWorld(true);

  if (!solveLeft) {
    if (!modelFresh) modelRoot.updateMatrixWorld(true);
    return;
  }
  _twoGripLeftWorld.set(0, gripLeftY, 0).applyMatrix4(weapon.matrixWorld);
  solveArmTwoBoneIK(
    rig,
    modelRoot,
    'L',
    _twoGripLeftWorld,
    _twoShaftWorld,
    poleLeftChest,
    baseShoulderLQuat,
    true
  );

  if (!modelFresh) modelRoot.updateMatrixWorld(true);
}

/**
 * Keeps mocap `shoulder_L -> upperArm_L -> forearm_L` untouched, wraps `hand_L` around the left
 * weapon axis, and orients `held-weapon-L-mount` (anchored at `handAnchors.L.gripCenterLocal`)
 * to match `desiredWeaponQuatWorld`.
 */
export function attachLeftWeaponToMocapLeftHand(
  rig: CharacterRig,
  modelRoot: THREE.Object3D,
  desiredWeaponQuatWorld: THREE.Quaternion,
  modelFresh: boolean = false
): void {
  if (!modelFresh) modelRoot.updateWorldMatrix(true, true);
  _twoShaftWorld.set(0, 1, 0).applyQuaternion(desiredWeaponQuatWorld).normalize();
  const handL = wrapMocapHandWrist(rig, 'L', _twoShaftWorld, _twoHandRWorldQ);
  const mountL = handL.getObjectByName('held-weapon-L-mount');
  if (mountL) {
    mountL.quaternion.copy(_twoHandRWorldQ).invert().multiply(desiredWeaponQuatWorld);
    handL.updateMatrixWorld(true);
  }
}

/**
 * Legacy helper preserved for direct single-arm callers: solves left arm 2-bone IK onto
 * `(0, gripLocalY, 0)` in `weapon` local space with palm orientation around the shaft.
 */
export function solveLeftArmTwoBoneIK(
  rig: CharacterRig,
  modelRoot: THREE.Object3D,
  gripLocalY: number = GRIP_LEFT_LOCAL_Y,
  poleHintChestSpace: THREE.Vector3 = new THREE.Vector3(0.55, -0.60, -0.58),
  baseShoulderLQuat?: THREE.Quaternion
): void {
  modelRoot.updateMatrixWorld(true);
  const weapon = rig.boneMap.weapon;
  _twoGripLeftWorld.set(0, gripLocalY, 0).applyMatrix4(weapon.matrixWorld);
  _twoShaftWorld.set(0, 1, 0).transformDirection(weapon.matrixWorld).normalize();
  solveArmTwoBoneIK(
    rig,
    modelRoot,
    'L',
    _twoGripLeftWorld,
    _twoShaftWorld,
    poleHintChestSpace,
    baseShoulderLQuat
  );
  modelRoot.updateMatrixWorld(true);
}

/**
 * Measures perpendicular distance from each hand's inner palm center (`palmCenterLocal`) to the
 * weapon shaft centerline, as well as fist grip center error and grip point separation.
 */
export function measureHandGripMetrics(
  rig: CharacterRig,
  modelRoot: THREE.Object3D,
  gripRightY: number = GRIP_RIGHT_LOCAL_Y,
  gripLeftY: number = GRIP_LEFT_LOCAL_Y
): HandGripMetrics {
  modelRoot.updateMatrixWorld(true);
  const weapon = rig.boneMap.weapon;
  const handR = rig.boneMap.hand_R;
  const handL = rig.boneMap.hand_L;

  _mGripR.set(0, gripRightY, 0).applyMatrix4(weapon.matrixWorld);
  _mGripL.set(0, gripLeftY, 0).applyMatrix4(weapon.matrixWorld);
  _mShaftDir.set(0, 1, 0).transformDirection(weapon.matrixWorld).normalize();

  _mHandGripR.copy(rig.handAnchors.R.gripCenterLocal).applyMatrix4(handR.matrixWorld);
  _mHandGripL.copy(rig.handAnchors.L.gripCenterLocal).applyMatrix4(handL.matrixWorld);

  _mPalmR.copy(rig.handAnchors.R.palmCenterLocal).applyMatrix4(handR.matrixWorld);
  _mPalmL.copy(rig.handAnchors.L.palmCenterLocal).applyMatrix4(handL.matrixWorld);

  const distToShaftAxis = (pt: THREE.Vector3): number => {
    _mVec.subVectors(pt, _mGripR);
    _mPerp.copy(_mVec).addScaledVector(_mShaftDir, -_mVec.dot(_mShaftDir));
    return _mPerp.length();
  };

  return {
    leftPalmToShaftDist: distToShaftAxis(_mPalmL),
    rightPalmToShaftDist: distToShaftAxis(_mPalmR),
    leftPalmAxisDist: distToShaftAxis(_mHandGripL),
    rightPalmAxisDist: distToShaftAxis(_mHandGripR),
    leftGripPosError: _mHandGripL.distanceTo(_mGripL),
    rightGripPosError: _mHandGripR.distanceTo(_mGripR),
    gripSeparation: _mGripR.distanceTo(_mGripL),
    shaftRadius: rig.shaftRadius,
  };
}

/**
 * Builds the procedural semi-realistic martial skeleton (`THREE.Skeleton`) and records rest pose
 * transforms and bind-pose world positions for smooth anatomical skin weighting.
 */
export function createCharacterRig(): CharacterRig {
  const bones: THREE.Bone[] = [];
  const boneMap = {} as Record<BoneName, THREE.Bone>;
  const restPose = {} as Record<BoneName, BoneRestTransform>;
  const worldPositions = {} as Record<BoneName, THREE.Vector3>;

  for (const spec of BONE_SPECS) {
    const bone = new THREE.Bone();
    bone.name = spec.name;
    bone.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
    if (spec.parent) {
      boneMap[spec.parent].add(bone);
    }
    bones.push(bone);
    boneMap[spec.name] = bone;
    restPose[spec.name] = {
      position: bone.position.clone(),
      quaternion: bone.quaternion.clone(),
      scale: bone.scale.clone(),
    };
  }

  const rootBone = boneMap.hips;
  rootBone.updateMatrixWorld(true);

  for (const name of BONE_NAMES) {
    const v = new THREE.Vector3();
    boneMap[name].getWorldPosition(v);
    worldPositions[name] = v;
  }

  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();

  return {
    rootBone,
    bones,
    boneMap,
    worldPositions,
    restPose,
    skeleton,
    shaftRadius: DEFAULT_SHAFT_RADIUS,
    handAnchors: {
      L: makeHandAnchor(FALLBACK_FIST_CENTER_L, PALM_NORMAL_LOCAL_L, DEFAULT_SHAFT_RADIUS),
      R: makeHandAnchor(FALLBACK_FIST_CENTER_R, PALM_NORMAL_LOCAL_R, DEFAULT_SHAFT_RADIUS),
    },
  };
}
