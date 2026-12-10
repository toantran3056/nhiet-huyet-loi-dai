import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { NodeIO } from '@gltf-transform/core';
import {
  EXTMeshoptCompression,
  EXTTextureWebP,
  KHRMeshQuantization,
} from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const DEFAULT_INPUT_DIR = 'docs/anims/mixamo';
const DEFAULT_OUTPUT_DIR = 'public/anims';
const DEFAULT_CHARACTER_GLB = 'public/models/thiet-thuong.glb';
const DEFAULT_FPS = 30;
const SIM_TICK_RATE = 60;
const RUN_TARGET_SPEED_MPS = 7.0;

/**
 * Semantic mapping of downloaded Mixamo FBX filenames -> output clip names.
 * Note: `hit.fbx` is actually a two-handed weapon slash, so it maps to `normal`
 * while runtime `hit` and `death` keep their procedural code clips.
 */
export const MIXAMO_CLIP_SPECS = Object.freeze({
  'idle.fbx': { name: 'idle', fps: 30, minLegRangeDeg: 0.5, minAnyBoneRangeDeg: 1.0 },
  'run.fbx': {
    name: 'run',
    fps: 60,
    trimLoop: true,
    targetSpeedMps: RUN_TARGET_SPEED_MPS,
    fixedDurationSec: 0.55,
    strideScale: 1.22,
    hipBounceBoost: 1.35,
    forwardLeanDeg: 0,
    minLegRangeDeg: 15,
  },
  'walk.fbx': { name: 'walk', fps: 30, trimLoop: true, minLegRangeDeg: 15 },
  // 16f F5 Kinh Cong (light-foot sprint): shared by every character, replaces the run clip while the buff is active.
  'f5.fbx': { name: 'kinhCong', fps: 30, trimLoop: true, minLegRangeDeg: 15 },
  'hit.fbx': { name: 'normal', fps: 60, retimeTicks: 60, commitTick: 24, minLegRangeDeg: 15 },
  'victory.fbx': { name: 'victory', fps: 30, minLegRangeDeg: 10, minAnyBoneRangeDeg: 30 },
  'stance_charge.fbx': {
    name: 'stance_charge',
    fps: 30,
    stripArms: true,
    keyMomentKind: 'handRSpeed',
    minLegRangeDeg: 15,
  },
  'dash_stab.fbx': {
    name: 'dash_stab',
    fps: 30,
    stripArms: true,
    keyMomentKind: 'handRSpeed',
    minLegRangeDeg: 15,
  },
  'spin_slash.fbx': {
    name: 'spin_slash',
    fps: 30,
    stripArms: true,
    keyMomentKind: 'hipsYawSpeed',
    minLegRangeDeg: 15,
  },
  'low_sweep.fbx': {
    name: 'low_sweep',
    fps: 30,
    stripArms: true,
    keyMomentKind: 'handRSpeed',
    minLegRangeDeg: 15,
  },
  'jump_attack.fbx': {
    name: 'jump_attack',
    fps: 30,
    stripArms: true,
    keyMomentKind: 'jumpAndLand',
    minLegRangeDeg: 15,
  },
  'back_flip.fbx': {
    name: 'back_flip',
    fps: 30,
    stripArms: true,
    keyMomentKind: 'landing',
    minLegRangeDeg: 15,
  },
});

const LEG_BONES = ['thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];
const ARM_BONE_SET = new Set([
  'shoulder_L',
  'upperArm_L',
  'forearm_L',
  'hand_L',
  'shoulder_R',
  'upperArm_R',
  'forearm_R',
  'hand_R',
]);

/**
 * Evaluates a `THREE.AnimationAction` at an arbitrary timestamp `t` without allowing `LoopOnce`
 * end-clamping (`action.paused = true`) to freeze subsequent `mixer.setTime(...)` calls at `t = 0`.
 */
function sampleActionAtTime(mixer, action, t, maxDuration) {
  action.enabled = true;
  action.paused = false;
  const clamped = Math.max(0, Math.min(maxDuration, t));
  mixer.setTime(clamped);
}

/**
 * Measures maximum pairwise quaternion angular span (in degrees) across all keyframes of a track.
 */
function measureTrackRangeDeg(track) {
  const vals = track.values;
  const count = Math.floor(vals.length / 4);
  if (count < 2) return 0;
  const quats = [];
  for (let i = 0; i < count; i++) {
    quats.push(new THREE.Quaternion(vals[i * 4], vals[i * 4 + 1], vals[i * 4 + 2], vals[i * 4 + 3]).normalize());
  }
  let maxAngleRad = 0;
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const d = Math.min(1, Math.abs(quats[i].dot(quats[j])));
      const ang = 2 * Math.acos(d);
      if (ang > maxAngleRad) maxAngleRad = ang;
    }
  }
  return THREE.MathUtils.radToDeg(maxAngleRad);
}

export function validateRetargetedClipMotion(clip, options = {}) {
  const boneRangesDeg = {};
  for (const track of clip.tracks) {
    if (!track.name.endsWith('.quaternion')) continue;
    const boneName = track.name.split('.')[0];
    boneRangesDeg[boneName] = Number(measureTrackRangeDeg(track).toFixed(2));
  }

  const legRangesDeg = {};
  for (const legBone of LEG_BONES) {
    legRangesDeg[legBone] = boneRangesDeg[legBone] ?? 0;
  }

  const minLegThreshold = options.minLegRangeDeg ?? 15;
  const minAnyThreshold = options.minAnyBoneRangeDeg ?? 1.0;
  const maxAnyRange = Math.max(0, ...Object.values(boneRangesDeg));
  if (maxAnyRange < minAnyThreshold) {
    throw new Error(
      `Clip "${clip.name}" appears frozen: max bone angular range is ${maxAnyRange.toFixed(2)}° (< ${minAnyThreshold}°).`
    );
  }

  const failedLegs = [];
  for (const legBone of LEG_BONES) {
    const r = legRangesDeg[legBone];
    if (!(r > minLegThreshold)) {
      failedLegs.push(`${legBone}=${r.toFixed(2)}° (required > ${minLegThreshold}°)`);
    }
  }
  if (failedLegs.length > 0) {
    throw new Error(`Clip "${clip.name}" failed leg range validation: ${failedLegs.join(', ')}`);
  }

  return { legRangesDeg, maxAnyBoneRangeDeg: Number(maxAnyRange.toFixed(2)) };
}

/**
 * Standard Mixamo (`mixamorig:*`) -> 33-bone Thiết Thương rig mapping.
 * Note: `chest` targets `Spine2` so world-space retargeting accumulates both `Spine1` and `Spine2`
 * upper-torso flexion/twist cleanly. Secondary/weapon bones are driven by springs and 2-hand IK.
 */
export const MIXAMO_TO_RIG_BONE_MAP = Object.freeze({
  Hips: 'hips',
  Spine: 'spine',
  Spine2: 'chest',
  Neck: 'neck',
  Head: 'head',
  LeftShoulder: 'shoulder_L',
  LeftArm: 'upperArm_L',
  LeftForeArm: 'forearm_L',
  LeftHand: 'hand_L',
  RightShoulder: 'shoulder_R',
  RightArm: 'upperArm_R',
  RightForeArm: 'forearm_R',
  RightHand: 'hand_R',
  LeftUpLeg: 'thigh_L',
  LeftLeg: 'shin_L',
  LeftFoot: 'foot_L',
  RightUpLeg: 'thigh_R',
  RightLeg: 'shin_R',
  RightFoot: 'foot_R',
});

/** Traversal order guaranteeing every parent is solved before its children. */
const RETARGET_HIERARCHY = [
  { name: 'hips', parent: null, childForDir: 'spine', mixamoChildHint: ['Spine'] },
  { name: 'spine', parent: 'hips', childForDir: 'chest', mixamoChildHint: ['Spine1', 'Spine2'] },
  { name: 'chest', parent: 'spine', childForDir: 'neck', mixamoChildHint: ['Neck'] },
  { name: 'neck', parent: 'chest', childForDir: 'head', mixamoChildHint: ['Head'] },
  { name: 'head', parent: 'neck', childForDir: null, mixamoChildHint: ['HeadTop_End'] },

  { name: 'shoulder_L', parent: 'chest', childForDir: 'upperArm_L', mixamoChildHint: ['LeftArm'] },
  { name: 'upperArm_L', parent: 'shoulder_L', childForDir: 'forearm_L', mixamoChildHint: ['LeftForeArm'] },
  { name: 'forearm_L', parent: 'upperArm_L', childForDir: 'hand_L', mixamoChildHint: ['LeftHand'] },
  { name: 'hand_L', parent: 'forearm_L', childForDir: null, mixamoChildHint: ['LeftHandMiddle1'], inheritAlignFrom: 'forearm_L' },

  { name: 'shoulder_R', parent: 'chest', childForDir: 'upperArm_R', mixamoChildHint: ['RightArm'] },
  { name: 'upperArm_R', parent: 'shoulder_R', childForDir: 'forearm_R', mixamoChildHint: ['RightForeArm'] },
  { name: 'forearm_R', parent: 'upperArm_R', childForDir: 'hand_R', mixamoChildHint: ['RightHand'] },
  { name: 'hand_R', parent: 'forearm_R', childForDir: null, mixamoChildHint: ['RightHandMiddle1'], inheritAlignFrom: 'forearm_R' },

  { name: 'thigh_L', parent: 'hips', childForDir: 'shin_L', mixamoChildHint: ['LeftLeg'] },
  { name: 'shin_L', parent: 'thigh_L', childForDir: 'foot_L', mixamoChildHint: ['LeftFoot'] },
  { name: 'foot_L', parent: 'shin_L', childForDir: null, mixamoChildHint: [] },

  { name: 'thigh_R', parent: 'hips', childForDir: 'shin_R', mixamoChildHint: ['RightLeg'] },
  { name: 'shin_R', parent: 'thigh_R', childForDir: 'foot_R', mixamoChildHint: ['RightFoot'] },
  { name: 'foot_R', parent: 'shin_R', childForDir: null, mixamoChildHint: [] },
];

export function normalizeMixamoBoneName(rawName) {
  return rawName
    .replace(/^mixamorig[:_]?/i, '')
    .trim();
}

/**
 * Loads the target 33-bone skeleton rest positions & world orientations from `public/models/thiet-thuong.glb`.
 */
export async function loadTargetRigFromGlb(glbPath = DEFAULT_CHARACTER_GLB) {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
    .registerDependencies({
      'meshopt.encoder': MeshoptDecoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  const doc = await io.read(glbPath);
  const nodes = doc.getRoot().listNodes();
  const boneMap = {};
  const restLocalPos = {};
  const restLocalQuat = {};
  const restWorldPos = {};
  const restWorldQuat = {};

  for (const n of nodes) {
    if (n.getMesh()) continue;
    const name = n.getName();
    const bone = new THREE.Bone();
    bone.name = name;
    const t = n.getTranslation();
    const r = n.getRotation();
    const s = n.getScale();
    bone.position.set(t[0], t[1], t[2]);
    bone.quaternion.set(r[0], r[1], r[2], r[3]);
    bone.scale.set(s[0], s[1], s[2]);
    boneMap[name] = bone;
    restLocalPos[name] = bone.position.clone();
    restLocalQuat[name] = bone.quaternion.clone();
  }

  for (const n of nodes) {
    if (n.getMesh()) continue;
    const bone = boneMap[n.getName()];
    for (const ch of n.listChildren()) {
      if (boneMap[ch.getName()]) {
        bone.add(boneMap[ch.getName()]);
      }
    }
  }

  const root = boneMap.hips;
  if (!root) {
    throw new Error(`Target character GLB (${glbPath}) missing hips root bone.`);
  }
  root.updateMatrixWorld(true);

  const parentMap = {};
  for (const n of nodes) {
    if (n.getMesh()) continue;
    const pName = n.getName();
    for (const ch of n.listChildren()) {
      if (boneMap[ch.getName()]) {
        parentMap[ch.getName()] = pName;
      }
    }
  }

  for (const [name, bone] of Object.entries(boneMap)) {
    restWorldPos[name] = new THREE.Vector3();
    restWorldQuat[name] = new THREE.Quaternion();
    bone.getWorldPosition(restWorldPos[name]);
    bone.getWorldQuaternion(restWorldQuat[name]);
  }

  // Measure boot sole contact centroids in foot_L / foot_R local space for ground-contact speed checks
  let soleLocalL = new THREE.Vector3(0, -0.17, 0.06);
  let soleLocalR = new THREE.Vector3(0, -0.17, 0.06);
  const mesh = doc.getRoot().listMeshes()[0];
  const prim = mesh?.listPrimitives()[0];
  const skin = doc.getRoot().listSkins()[0];
  if (prim && skin) {
    const posArr = prim.getAttribute('POSITION')?.getArray();
    const jntArr = prim.getAttribute('JOINTS_0')?.getArray();
    const wgtArr = prim.getAttribute('WEIGHTS_0')?.getArray();
    const jointNames = skin.listJoints().map((j) => j.getName());
    const idxFootL = jointNames.indexOf('foot_L');
    const idxFootR = jointNames.indexOf('foot_R');
    if (posArr && jntArr && wgtArr && idxFootL >= 0 && idxFootR >= 0) {
      const sumL = new THREE.Vector3();
      const sumR = new THREE.Vector3();
      let cL = 0;
      let cR = 0;
      for (let i = 0; i < posArr.length / 3; i++) {
        const y = posArr[i * 3 + 1];
        if (y > 0.025) continue;
        let wL = 0;
        let wR = 0;
        for (let k = 0; k < 4; k++) {
          const j = jntArr[i * 4 + k];
          const w = wgtArr[i * 4 + k];
          if (j === idxFootL) wL += w;
          if (j === idxFootR) wR += w;
        }
        if (wL > 0.5) {
          sumL.x += posArr[i * 3];
          sumL.y += y;
          sumL.z += posArr[i * 3 + 2];
          cL++;
        }
        if (wR > 0.5) {
          sumR.x += posArr[i * 3];
          sumR.y += y;
          sumR.z += posArr[i * 3 + 2];
          cR++;
        }
      }
      if (cL > 0) {
        soleLocalL = sumL.divideScalar(cL).applyMatrix4(boneMap.foot_L.matrixWorld.clone().invert());
      }
      if (cR > 0) {
        soleLocalR = sumR.divideScalar(cR).applyMatrix4(boneMap.foot_R.matrixWorld.clone().invert());
      }
    }
  }

  return {
    boneNames: Object.keys(boneMap),
    parentMap,
    restLocalPos,
    restLocalQuat,
    restWorldPos,
    restWorldQuat,
    soleLocalL,
    soleLocalR,
  };
}

function buildTargetEvaluationRig(targetRig) {
  const bones = {};
  for (const name of targetRig.boneNames) {
    const b = new THREE.Bone();
    b.name = name;
    b.position.copy(targetRig.restLocalPos[name]);
    b.quaternion.copy(targetRig.restLocalQuat[name]);
    bones[name] = b;
  }
  for (const [child, parent] of Object.entries(targetRig.parentMap ?? {})) {
    if (bones[child] && bones[parent]) {
      bones[parent].add(bones[child]);
    }
  }
  if (Object.keys(targetRig.parentMap ?? {}).length === 0) {
    for (const spec of RETARGET_HIERARCHY) {
      if (spec.parent && bones[spec.name] && bones[spec.parent]) {
        bones[spec.parent].add(bones[spec.name]);
      }
    }
  }
  return { root: bones.hips, bones };
}

/**
 * Repairs single-frame Mixamo FBX Euler-gimbal 180-degree twist spikes (e.g. RightForeArm @ 0.467s in hit.fbx)
 * while leaving genuine fast swing motion untouched.
 */
function repairSingleFrameQuaternionOutliers(quatBuffer, frameCount) {
  if (frameCount < 3) return 0;
  const q0 = new THREE.Quaternion();
  const q1 = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  let fixed = 0;

  for (let i = 1; i < frameCount - 1; i++) {
    q0.fromArray(quatBuffer, (i - 1) * 4);
    q1.fromArray(quatBuffer, i * 4);
    q2.fromArray(quatBuffer, (i + 1) * 4);
    const a01 = 2 * Math.acos(Math.min(1, Math.abs(q0.dot(q1))));
    const a12 = 2 * Math.acos(Math.min(1, Math.abs(q1.dot(q2))));
    const a02 = 2 * Math.acos(Math.min(1, Math.abs(q0.dot(q2))));
    if (a01 > 0.7 && a12 > 0.7 && a02 < 0.6) {
      if (q0.dot(q2) < 0) q2.set(-q2.x, -q2.y, -q2.z, -q2.w);
      q0.slerp(q2, 0.5);
      if (i > 0) {
        const qPrev = new THREE.Quaternion().fromArray(quatBuffer, (i - 1) * 4);
        if (qPrev.dot(q0) < 0) q0.set(-q0.x, -q0.y, -q0.z, -q0.w);
      }
      quatBuffer[i * 4 + 0] = q0.x;
      quatBuffer[i * 4 + 1] = q0.y;
      quatBuffer[i * 4 + 2] = q0.z;
      quatBuffer[i * 4 + 3] = q0.w;
      fixed++;
    }
  }
  return fixed;
}

/**
 * Finds the true loop period of a Mixamo locomotion clip (some Mixamo FBXs append a wrap frame at the end
 * where Hips.Z jumps back to frame 0).
 */
function detectSeamlessLoopEndTime(fbxGroup, mixer, action, srcByShortName, rawDuration) {
  const hips = srcByShortName.get('Hips');
  const footL = srcByShortName.get('LeftFoot');
  const footR = srcByShortName.get('RightFoot');
  if (!hips || !footL || !footR) return rawDuration;

  const sampleLocalPose = (t) => {
    sampleActionAtTime(mixer, action, t, rawDuration);
    fbxGroup.updateMatrixWorld(true);
    const h = new THREE.Vector3();
    const fl = new THREE.Vector3();
    const fr = new THREE.Vector3();
    const q = new THREE.Quaternion();
    hips.getWorldPosition(h);
    hips.getWorldQuaternion(q);
    footL.getWorldPosition(fl);
    footR.getWorldPosition(fr);
    return { h, flRel: fl.sub(h), frRel: fr.sub(h), q };
  };

  const p0 = sampleLocalPose(0);
  const srcFrames = Math.max(2, Math.round(rawDuration * 30));
  const minCheckFrame = Math.max(2, Math.floor(srcFrames * 0.75));
  let bestTime = rawDuration;
  let bestErr = Infinity;
  let prevZ = p0.h.z;

  for (let i = 1; i <= srcFrames; i++) {
    const t = i === srcFrames ? rawDuration : (i / srcFrames) * rawDuration;
    const pi = sampleLocalPose(t);
    const dz = pi.h.z - prevZ;
    prevZ = pi.h.z;
    // Ignore frames after a discontinuous root wrap back to frame 0
    if (i >= minCheckFrame && dz >= -5) {
      const qAng = 2 * Math.acos(Math.min(1, Math.abs(pi.q.dot(p0.q))));
      const err = pi.flRel.distanceTo(p0.flRel) + pi.frRel.distanceTo(p0.frRel) + qAng * 20;
      if (err < bestErr) {
        bestErr = err;
        bestTime = t;
      }
    }
  }
  return bestTime;
}

/**
 * Scales rotational oscillation of a quaternion track around its cycle-mean orientation.
 */
function scaleTrackSwingAroundMean(vals, scale) {
  const count = Math.floor(vals.length / 4);
  if (count < 2 || Math.abs(scale - 1) < 1e-4) return;
  const quats = [];
  const qMean = new THREE.Quaternion(vals[0], vals[1], vals[2], vals[3]).normalize();
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let sumW = 0;
  for (let i = 0; i < count; i++) {
    const q = new THREE.Quaternion(vals[i * 4], vals[i * 4 + 1], vals[i * 4 + 2], vals[i * 4 + 3]).normalize();
    if (q.dot(qMean) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    quats.push(q);
    sumX += q.x;
    sumY += q.y;
    sumZ += q.z;
    sumW += q.w;
  }
  qMean.set(sumX, sumY, sumZ, sumW).normalize();
  const qMeanInv = qMean.clone().invert();
  const qRel = new THREE.Quaternion();
  const axis = new THREE.Vector3();
  const qOut = new THREE.Quaternion();
  let prevQ = null;

  for (let i = 0; i < count; i++) {
    qRel.multiplyQuaternions(qMeanInv, quats[i]);
    if (qRel.w < 0) qRel.set(-qRel.x, -qRel.y, -qRel.z, -qRel.w);
    const halfCos = Math.max(-1, Math.min(1, qRel.w));
    const ang = 2 * Math.acos(halfCos);
    if (ang > 1e-5) {
      const sinHalf = Math.sqrt(Math.max(1e-12, 1 - halfCos * halfCos));
      axis.set(qRel.x / sinHalf, qRel.y / sinHalf, qRel.z / sinHalf).normalize();
      qOut.setFromAxisAngle(axis, ang * scale);
      qOut.premultiply(qMean);
    } else {
      qOut.copy(qMean);
    }
    if (prevQ && prevQ.dot(qOut) < 0) {
      qOut.set(-qOut.x, -qOut.y, -qOut.z, -qOut.w);
    }
    prevQ = qOut.clone();
    vals[i * 4 + 0] = qOut.x;
    vals[i * 4 + 1] = qOut.y;
    vals[i * 4 + 2] = qOut.z;
    vals[i * 4 + 3] = qOut.w;
  }
}

/**
 * Applies stylized wuxia glide/qigong run enhancements onto a retargeted loop clip:
 * boosts leg stride amplitude (~22%), adds crisp vertical bounce, and tilts upper torso forward 8-12 deg.
 */
function stylizeRunMotionClip(clip, targetRig, options) {
  const strideScale = options.strideScale ?? 1.0;
  const hipBounceBoost = options.hipBounceBoost ?? 1.0;
  const forwardLeanDeg = options.forwardLeanDeg ?? 0;

  const trackByName = new Map(clip.tracks.map((t) => [t.name, t]));
  const hipPosTrack = trackByName.get('hips.position');
  if (hipPosTrack && Math.abs(hipBounceBoost - 1) > 1e-4) {
    const v = hipPosTrack.values;
    const count = Math.floor(v.length / 3);
    if (count > 0) {
      let sumY = 0;
      for (let i = 0; i < count; i++) sumY += v[i * 3 + 1];
      const meanY = sumY / count;
      for (let i = 0; i < count; i++) {
        v[i * 3 + 1] = meanY + (v[i * 3 + 1] - meanY) * hipBounceBoost;
      }
    }
  }

  if (Math.abs(strideScale - 1) > 1e-4) {
    for (const bone of ['thigh_L', 'shin_L', 'thigh_R', 'shin_R']) {
      const tr = trackByName.get(`${bone}.quaternion`);
      if (tr) scaleTrackSwingAroundMean(tr.values, strideScale);
    }
    for (const bone of ['foot_L', 'foot_R']) {
      const tr = trackByName.get(`${bone}.quaternion`);
      if (tr) scaleTrackSwingAroundMean(tr.values, 1 + (strideScale - 1) * 0.65);
    }
  }

  if (Math.abs(forwardLeanDeg) > 1e-3) {
    const leanRad = THREE.MathUtils.degToRad(forwardLeanDeg);
    const applyWorldPitchDeltaToTrack = (boneName, deltaRad) => {
      const tr = trackByName.get(`${boneName}.quaternion`);
      const parentName = targetRig.parentMap?.[boneName];
      const parentWorldQ = parentName ? targetRig.restWorldQuat?.[parentName] : null;
      if (!tr || !parentWorldQ) return;
      const worldDelta = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        deltaRad
      );
      const localDelta = parentWorldQ
        .clone()
        .invert()
        .multiply(worldDelta)
        .multiply(parentWorldQ);
      const qCur = new THREE.Quaternion();
      let prevQ = null;
      const count = Math.floor(tr.values.length / 4);
      for (let i = 0; i < count; i++) {
        qCur.fromArray(tr.values, i * 4).normalize();
        qCur.premultiply(localDelta);
        if (prevQ && prevQ.dot(qCur) < 0) qCur.set(-qCur.x, -qCur.y, -qCur.z, -qCur.w);
        prevQ = qCur.clone();
        tr.values[i * 4 + 0] = qCur.x;
        tr.values[i * 4 + 1] = qCur.y;
        tr.values[i * 4 + 2] = qCur.z;
        tr.values[i * 4 + 3] = qCur.w;
      }
    };
    applyWorldPitchDeltaToTrack('spine', leanRad * 0.55);
    applyWorldPitchDeltaToTrack('chest', leanRad * 0.45);
    applyWorldPitchDeltaToTrack('neck', -leanRad * 0.45);
    applyWorldPitchDeltaToTrack('head', -leanRad * 0.35);
  }
}

/**
 * Measures average backward sole velocity during ground stance on the retargeted clip
 * and returns `{ avgStanceBackSpeed, minSoleY }`.
 */
function measureRunStanceSpeed(clip, targetRig) {
  const { root, bones } = buildTargetEvaluationRig(targetRig);
  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.reset().play();

  const steps = Math.max(30, Math.round(clip.duration * 30));
  const ptsL = [];
  const ptsR = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * clip.duration;
    sampleActionAtTime(mixer, action, t, clip.duration);
    root.updateMatrixWorld(true);
    ptsL.push(targetRig.soleLocalL.clone().applyMatrix4(bones.foot_L.matrixWorld));
    ptsR.push(targetRig.soleLocalR.clone().applyMatrix4(bones.foot_R.matrixWorld));
  }
  mixer.stopAllAction();

  const dt = clip.duration / steps;
  const gatherBackSpeeds = (pts) => {
    const minY = Math.min(...pts.map((p) => p.y));
    const vals = [];
    for (let i = 1; i < pts.length - 1; i++) {
      if (pts[i].y <= minY + 0.03) {
        const vz = (pts[i + 1].z - pts[i - 1].z) / (2 * dt);
        if (vz < -0.4) vals.push(-vz);
      }
    }
    return { vals, minY };
  };

  const l = gatherBackSpeeds(ptsL);
  const r = gatherBackSpeeds(ptsR);
  const combined = [...l.vals, ...r.vals];
  const avgStanceBackSpeed =
    combined.length > 0 ? combined.reduce((a, b) => a + b, 0) / combined.length : 1.94;
  return {
    avgStanceBackSpeed,
    minSoleY: Math.min(l.minY, r.minY),
  };
}

/**
 * Builds a C1-smooth monotonic integral time-warp mapping normalized clip fraction `u in [0, 1]`
 * to source fraction `s(u) in [0, 1]` so `u = commitTick / totalTicks` hits the forward-slash
 * impact zone (`sTarget`) with peak weapon-tip speed right on `commitTick`.
 */
function createNormalAttackTimeWarp(clip, targetRig, totalTicks, commitTick) {
  const { root, bones } = buildTargetEvaluationRig(targetRig);
  const mixer = new THREE.AnimationMixer(root);
  mixer.clipAction(clip).play();

  const srcDur = clip.duration;
  const N_SCAN = 120;
  let bestIdx = Math.round(N_SCAN * 0.5);
  let bestScore = -Infinity;
  const tips = [];

  for (let i = 0; i <= N_SCAN; i++) {
    const t = (i / N_SCAN) * srcDur;
    mixer.setTime(t);
    root.updateMatrixWorld(true);
    const hR = new THREE.Vector3();
    const hL = new THREE.Vector3();
    bones.hand_R.getWorldPosition(hR);
    bones.hand_L.getWorldPosition(hL);
    const dir = hR.clone().sub(hL).normalize();
    tips.push(hR.clone().addScaledVector(dir, 1.41));
  }
  mixer.stopAllAction();

  // Locate peak forward-slash impact where tip is clearly in front (+Z > 0.8m) at chest/shoulder height
  for (let i = 2; i < N_SCAN - 2; i++) {
    const tip = tips[i];
    if (tip.z < 0.85 || tip.y < 0.80) continue;
    const speed = tips[i + 1].distanceTo(tips[i - 1]) / ((2 / N_SCAN) * srcDur);
    // Favor forward impact zone (~0.505..0.520) where blade crosses target midline at max speed
    const score = speed * (1 + 0.12 * Math.min(1.5, tip.z));
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  const sTarget = Math.max(0.35, Math.min(0.65, bestIdx / N_SCAN));
  const uCommit = commitTick / totalTicks;

  const N = 1200;
  const w = new Float64Array(N + 1);
  const cum = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const blend = 1 / (1 + Math.exp((u - uCommit) / 0.06));
    const base = 1.08 * blend + 0.72 * (1 - blend);
    const bump = 1.75 * Math.exp(-Math.pow((u - (uCommit + 0.024)) / 0.042, 2));
    w[i] = base + bump;
    if (i > 0) cum[i] = cum[i - 1] + (0.5 * (w[i - 1] + w[i])) / N;
  }

  const idxC = Math.round(uCommit * N);
  const cumC = cum[idxC];
  const cumEnd = cum[N];

  return {
    sTarget,
    warp(u) {
      const clamped = Math.max(0, Math.min(1, u));
      const f = clamped * N;
      const i0 = Math.min(N - 1, Math.floor(f));
      const raw = cum[i0] + (cum[i0 + 1] - cum[i0]) * (f - i0);
      if (clamped <= uCommit) return (raw / cumC) * sTarget;
      return sTarget + ((raw - cumC) / (cumEnd - cumC)) * (1 - sTarget);
    },
  };
}

/**
 * Monotone cubic (Fritsch-Carlson) map built from knots [[tick, srcSec], ...] (ticks ascending, srcSec non-decreasing).
 * Used to fit a mocap clip so its contact frames land on the sim hit ticks.
 */
function buildKnotWarp(knots) {
  const n = knots.length;
  const x = knots.map((k) => k[0]);
  const y = knots.map((k) => k[1]);
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / Math.max(1e-9, x[i + 1] - x[i]));
  const m = new Array(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(d[i]) < 1e-12) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const h = Math.hypot(a, b);
    if (h > 3) { m[i] = (3 * a / h) * d[i]; m[i + 1] = (3 * b / h) * d[i]; }
  }
  return (t) => {
    if (t <= x[0]) return y[0];
    if (t >= x[n - 1]) return y[n - 1];
    let i = 0;
    while (i < n - 2 && t > x[i + 1]) i++;
    const h = x[i + 1] - x[i];
    const u = (t - x[i]) / h;
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * y[i] + (u3 - 2 * u2 + u) * h * m[i] + (-2 * u3 + 3 * u2) * y[i + 1] + (u3 - u2) * h * m[i + 1];
  };
}

function resampleRetargetedClip(srcClip, timesTarget, timeMapper, newDuration, clipName) {
  const dummyRoot = new THREE.Group();
  const trackNames = srcClip.tracks.map((t) => t.name);
  const nodeMap = {};
  for (const fullName of trackNames) {
    const boneName = fullName.split('.')[0];
    if (!nodeMap[boneName]) {
      const obj = new THREE.Object3D();
      obj.name = boneName;
      dummyRoot.add(obj);
      nodeMap[boneName] = obj;
    }
  }

  const mixer = new THREE.AnimationMixer(dummyRoot);
  const action = mixer.clipAction(srcClip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.reset().play();

  const hipsPos = [];
  const quatBuffers = {};
  const prevQuat = {};
  for (const fullName of trackNames) {
    if (fullName.endsWith('.quaternion')) {
      const b = fullName.split('.')[0];
      quatBuffers[b] = [];
      prevQuat[b] = new THREE.Quaternion();
    }
  }

  for (let i = 0; i < timesTarget.length; i++) {
    const srcTime = timeMapper(timesTarget[i], i, timesTarget.length);
    sampleActionAtTime(mixer, action, srcTime, srcClip.duration);
    if (nodeMap.hips) {
      const p = nodeMap.hips.position;
      hipsPos.push(p.x, p.y, p.z);
    }
    for (const [bName, buf] of Object.entries(quatBuffers)) {
      const q = nodeMap[bName].quaternion.clone().normalize();
      if (i > 0 && prevQuat[bName].dot(q) < 0) {
        q.set(-q.x, -q.y, -q.z, -q.w);
      }
      prevQuat[bName].copy(q);
      buf.push(q.x, q.y, q.z, q.w);
    }
  }
  mixer.stopAllAction();

  const newTracks = [new THREE.VectorKeyframeTrack('hips.position', timesTarget, hipsPos)];
  for (const [bName, buf] of Object.entries(quatBuffers)) {
    newTracks.push(new THREE.QuaternionKeyframeTrack(`${bName}.quaternion`, timesTarget, buf));
  }
  return new THREE.AnimationClip(clipName, newDuration, newTracks);
}

/**
 * Retargets a Mixamo FBX buffer (*Without Skin*, 30fps, `mixamorig` rig) onto the 33-bone
 * Thiết Thương skeleton:
 * - Maps `mixamorig:*` bones via `MIXAMO_TO_RIG_BONE_MAP`
 * - Compensates rest-pose differences (Mixamo T-pose -> `thiet-thuong.glb` A-pose)
 * - Strips horizontal X/Z root motion while preserving scaled vertical `hips` motion
 */
export function retargetMixamoFbxBuffer(fbxBuffer, targetRig, options = {}) {
  globalThis.window ??= { innerWidth: 1920, innerHeight: 1080 };
  const sampleFps = options.fps ?? DEFAULT_FPS;
  const clipName = options.name ?? 'retargeted';

  const loader = new FBXLoader();
  const fbxGroup = loader.parse(fbxBuffer, '');
  const srcClips = fbxGroup.animations ?? [];
  if (srcClips.length === 0) {
    throw new Error(`FBX "${clipName}" contains no animation clips.`);
  }
  const srcClip = srcClips[0];

  // Collect all bones in the Mixamo hierarchy
  const srcByShortName = new Map();
  fbxGroup.traverse((obj) => {
    if (obj.isBone) {
      const shortName = normalizeMixamoBoneName(obj.name);
      srcByShortName.set(shortName, obj);
    }
  });

  // Map target rig bone -> Mixamo source bone (fallback Spine1 -> chest if Spine2 absent)
  const srcForRig = {};
  for (const [mixamoKey, rigName] of Object.entries(MIXAMO_TO_RIG_BONE_MAP)) {
    const bone = srcByShortName.get(mixamoKey);
    if (bone) {
      srcForRig[rigName] = bone;
    }
  }
  if (!srcForRig.chest && srcByShortName.has('Spine1')) {
    srcForRig.chest = srcByShortName.get('Spine1');
  }
  if (!srcForRig.hips) {
    throw new Error(
      `FBX "${clipName}" missing mixamorig:Hips bone (found: ${Array.from(srcByShortName.keys()).join(', ')})`
    );
  }

  // Record Mixamo rest pose world transforms BEFORE playing AnimationMixer
  fbxGroup.updateMatrixWorld(true);
  const srcRestWorldPos = {};
  const srcRestWorldQuat = {};
  for (const [rigName, bone] of Object.entries(srcForRig)) {
    srcRestWorldPos[rigName] = new THREE.Vector3();
    srcRestWorldQuat[rigName] = new THREE.Quaternion();
    bone.getWorldPosition(srcRestWorldPos[rigName]);
    bone.getWorldQuaternion(srcRestWorldQuat[rigName]);
  }

  // Measure proportional leg/hip scale factor (cancels Mixamo cm vs GLB meters + limb length ratios)
  const srcHipsY = srcRestWorldPos.hips.y;
  const tgtHipsY = targetRig.restWorldPos.hips.y;
  let scaleY = srcHipsY > 1e-4 ? tgtHipsY / srcHipsY : 1.0;
  if (srcRestWorldPos.foot_L && srcRestWorldPos.foot_R && targetRig.restWorldPos.foot_L && targetRig.restWorldPos.foot_R) {
    const srcLegSpan = srcHipsY - 0.5 * (srcRestWorldPos.foot_L.y + srcRestWorldPos.foot_R.y);
    const tgtLegSpan = tgtHipsY - 0.5 * (targetRig.restWorldPos.foot_L.y + targetRig.restWorldPos.foot_R.y);
    if (srcLegSpan > 1e-4 && tgtLegSpan > 1e-4) {
      scaleY = tgtLegSpan / srcLegSpan;
    }
  }

  // Compute segment alignment rotations Q_poseAlign (target A-pose bone direction -> Mixamo T-pose direction)
  const poseAlign = {};
  const tmpDirT = new THREE.Vector3();
  const tmpDirS = new THREE.Vector3();
  for (const spec of RETARGET_HIERARCHY) {
    const align = new THREE.Quaternion();
    if (spec.inheritAlignFrom && poseAlign[spec.inheritAlignFrom]) {
      align.copy(poseAlign[spec.inheritAlignFrom]);
    } else if (spec.childForDir && srcRestWorldPos[spec.name] && targetRig.restWorldPos[spec.name] && targetRig.restWorldPos[spec.childForDir]) {
      tmpDirT.subVectors(targetRig.restWorldPos[spec.childForDir], targetRig.restWorldPos[spec.name]);
      let srcChildPos = null;
      for (const hint of spec.mixamoChildHint) {
        const ch = srcByShortName.get(hint);
        if (ch) {
          srcChildPos = new THREE.Vector3();
          ch.getWorldPosition(srcChildPos);
          break;
        }
      }
      if (!srcChildPos && srcRestWorldPos[spec.childForDir]) {
        srcChildPos = srcRestWorldPos[spec.childForDir];
      }
      if (srcChildPos) {
        tmpDirS.subVectors(srcChildPos, srcRestWorldPos[spec.name]);
        if (tmpDirT.lengthSq() > 1e-8 && tmpDirS.lengthSq() > 1e-8) {
          tmpDirT.normalize();
          tmpDirS.normalize();
          align.setFromUnitVectors(tmpDirT, tmpDirS);
        }
      }
    }
    poseAlign[spec.name] = align;
  }

  const rawDuration = Math.max(1 / sampleFps, srcClip.duration);
  const mixer = new THREE.AnimationMixer(fbxGroup);
  const action = mixer.clipAction(srcClip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.reset().play();

  const duration = options.trimLoop
    ? detectSeamlessLoopEndTime(fbxGroup, mixer, action, srcByShortName, rawDuration)
    : rawDuration;

  // Sample source clip across `[0 .. duration]` at uniform `sampleFps`
  const frameCount = Math.max(2, Math.round(duration * sampleFps) + 1);
  const times = [];
  for (let i = 0; i < frameCount; i++) {
    times.push(i === frameCount - 1 ? duration : (i / (frameCount - 1)) * duration);
  }

  const quatBuffers = {};
  const prevQuat = {};
  for (const spec of RETARGET_HIERARCHY) {
    if (srcForRig[spec.name]) {
      quatBuffers[spec.name] = [];
      prevQuat[spec.name] = new THREE.Quaternion();
    }
  }
  const hipsPositions = [];
  const rawHipWorldPositions = [];
  const rawHipTargetY = [];
  const rawHipsWorldQuats = [];
  const rawHandRWorld = [];
  const rawHandLWorld = [];
  const rawFootMinY = [];

  const qSrcAnimW = new THREE.Quaternion();
  const qSrcRestInv = new THREE.Quaternion();
  const qDeltaW = new THREE.Quaternion();
  const qTgtAnimW = {};
  const qParentInv = new THREE.Quaternion();
  const qLocal = new THREE.Quaternion();
  const vSrcHipsW = new THREE.Vector3();
  const vSrcHandRW = new THREE.Vector3();
  const vSrcHandLW = new THREE.Vector3();
  const vSrcFootLW = new THREE.Vector3();
  const vSrcFootRW = new THREE.Vector3();

  for (let f = 0; f < times.length; f++) {
    sampleActionAtTime(mixer, action, times[f], rawDuration);
    fbxGroup.updateMatrixWorld(true);

    // Hips position: strip horizontal X/Z root motion, keep scaled vertical bounce
    srcForRig.hips.getWorldPosition(vSrcHipsW);
    const deltaY = vSrcHipsW.y - srcRestWorldPos.hips.y;
    const hipsRestT = targetRig.restLocalPos.hips;
    const tgtHipY = hipsRestT.y + deltaY * scaleY;
    hipsPositions.push(hipsRestT.x, tgtHipY, hipsRestT.z);

    rawHipWorldPositions.push(vSrcHipsW.clone().multiplyScalar(scaleY));
    rawHipTargetY.push(tgtHipY);
    srcForRig.hips.getWorldQuaternion(qSrcAnimW);
    rawHipsWorldQuats.push(qSrcAnimW.clone());
    if (srcForRig.hand_R) {
      srcForRig.hand_R.getWorldPosition(vSrcHandRW);
    } else {
      vSrcHandRW.copy(vSrcHipsW);
    }
    rawHandRWorld.push(vSrcHandRW.clone().multiplyScalar(scaleY));
    if (srcForRig.hand_L) {
      srcForRig.hand_L.getWorldPosition(vSrcHandLW);
    } else {
      vSrcHandLW.copy(vSrcHipsW);
    }
    rawHandLWorld.push(vSrcHandLW.clone().multiplyScalar(scaleY));
    const footLY = srcForRig.foot_L
      ? (srcForRig.foot_L.getWorldPosition(vSrcFootLW), vSrcFootLW.y * scaleY)
      : 0;
    const footRY = srcForRig.foot_R
      ? (srcForRig.foot_R.getWorldPosition(vSrcFootRW), vSrcFootRW.y * scaleY)
      : 0;
    rawFootMinY.push(Math.min(footLY, footRY));

    // Top-down world-space quaternion retargeting with T-pose/A-pose rest compensation
    for (const spec of RETARGET_HIERARCHY) {
      const bName = spec.name;
      const srcBone = srcForRig[bName];
      if (!srcBone) continue;

      srcBone.getWorldQuaternion(qSrcAnimW);
      qSrcRestInv.copy(srcRestWorldQuat[bName]).invert();
      qDeltaW.multiplyQuaternions(qSrcAnimW, qSrcRestInv);

      const qWorld = new THREE.Quaternion()
        .copy(qDeltaW)
        .multiply(poseAlign[bName])
        .multiply(targetRig.restWorldQuat[bName]);
      qTgtAnimW[bName] = qWorld;

      if (spec.parent && qTgtAnimW[spec.parent]) {
        qParentInv.copy(qTgtAnimW[spec.parent]).invert();
        qLocal.multiplyQuaternions(qParentInv, qWorld);
      } else if (spec.parent && targetRig.restWorldQuat[spec.parent]) {
        qParentInv.copy(targetRig.restWorldQuat[spec.parent]).invert();
        qLocal.multiplyQuaternions(qParentInv, qWorld);
      } else {
        qLocal.copy(qWorld);
      }

      if (f > 0 && prevQuat[bName].dot(qLocal) < 0) {
        qLocal.set(-qLocal.x, -qLocal.y, -qLocal.z, -qLocal.w);
      }
      prevQuat[bName].copy(qLocal);
      quatBuffers[bName].push(qLocal.x, qLocal.y, qLocal.z, qLocal.w);
    }
  }

  mixer.stopAllAction();

  // Repair single-frame Mixamo gimbal-lock spikes cleanly before any retiming
  let repairedOutliers = 0;
  for (const buf of Object.values(quatBuffers)) {
    repairedOutliers += repairSingleFrameQuaternionOutliers(buf, times.length);
  }

  // 9p: play the source backwards (e.g. ninrun.fbx is a backward run). Frame order is reversed; times stay uniform.
  if (options.reverse) {
    const rev = (arr, n) => {
      const out = [];
      for (let f = times.length - 1; f >= 0; f--) for (let k = 0; k < n; k++) out.push(arr[f * n + k]);
      return out;
    };
    hipsPositions.splice(0, hipsPositions.length, ...rev(hipsPositions, 3));
    for (const name of Object.keys(quatBuffers)) quatBuffers[name] = rev(quatBuffers[name], 4);
  }

  const tracks = [new THREE.VectorKeyframeTrack('hips.position', times, hipsPositions)];
  const mappedBones = ['hips'];
  const stripArms = Boolean(options.stripArms);
  for (const spec of RETARGET_HIERARCHY) {
    if (stripArms && ARM_BONE_SET.has(spec.name)) continue;
    if (quatBuffers[spec.name]) {
      tracks.push(
        new THREE.QuaternionKeyframeTrack(`${spec.name}.quaternion`, times, quatBuffers[spec.name])
      );
      if (spec.name !== 'hips') mappedBones.push(spec.name);
    }
  }

  // Analyze horizontal root motion, hips vertical bounds, and auto-detected key moments
  const nRaw = times.length;
  const startHip = rawHipWorldPositions[0] ?? new THREE.Vector3();
  const xMeters = [];
  const zMeters = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let totalPathMeters = 0;
  let minHipY = Infinity;
  let maxHipY = -Infinity;
  let peakHipFrame = 0;
  let minHipFrame = 0;
  for (let f = 0; f < nRaw; f++) {
    const p = rawHipWorldPositions[f];
    const rx = Number((p.x - startHip.x).toFixed(4));
    const rz = Number((p.z - startHip.z).toFixed(4));
    xMeters.push(rx);
    zMeters.push(rz);
    minX = Math.min(minX, rx);
    maxX = Math.max(maxX, rx);
    minZ = Math.min(minZ, rz);
    maxZ = Math.max(maxZ, rz);
    if (f > 0) {
      const prev = rawHipWorldPositions[f - 1];
      totalPathMeters += Math.hypot(p.x - prev.x, p.z - prev.z);
    }
    const hy = rawHipTargetY[f];
    if (hy < minHipY) {
      minHipY = hy;
      minHipFrame = f;
    }
    if (hy > maxHipY) {
      maxHipY = hy;
      peakHipFrame = f;
    }
  }
  const endHipX = xMeters[nRaw - 1] ?? 0;
  const endHipZ = zMeters[nRaw - 1] ?? 0;

  // Detect key moments: max right-hand speed, max hips world-Y twist angular velocity, landing frame
  let maxHandRSpeed = 0;
  let maxHandRSpeedFrame = 0;
  let maxHipsYawSpeedDegPerSec = 0;
  let maxHipsYawSpeedFrame = 0;
  const qYawRel = new THREE.Quaternion();
  for (let f = 1; f < nRaw; f++) {
    const dt = Math.max(1e-4, times[f] - times[f - 1]);
    // Skip any final-frame loop snap if it exceeds 5x median neighbor step
    const prevR = rawHandRWorld[f - 1];
    const curR = rawHandRWorld[f];
    const distR = curR.distanceTo(prevR);
    const spR = distR / dt;
    if (!(f === nRaw - 1 && spR > maxHandRSpeed * 2.5) && spR > maxHandRSpeed) {
      maxHandRSpeed = spR;
      maxHandRSpeedFrame = f;
    }

    qYawRel.copy(rawHipsWorldQuats[f]).multiply(rawHipsWorldQuats[f - 1].clone().invert());
    // Twist angle around world +Y: 2 * atan2(qy, qw), independent of sagittal pitch
    let dYaw = 2 * Math.atan2(qYawRel.y, qYawRel.w);
    if (dYaw > Math.PI) dYaw -= 2 * Math.PI;
    if (dYaw < -Math.PI) dYaw += 2 * Math.PI;
    const yawDegPerSec = THREE.MathUtils.radToDeg(Math.abs(dYaw)) / dt;
    if (!(f === nRaw - 1 && yawDegPerSec > maxHipsYawSpeedDegPerSec * 2.5) && yawDegPerSec > maxHipsYawSpeedDegPerSec) {
      maxHipsYawSpeedDegPerSec = yawDegPerSec;
      maxHipsYawSpeedFrame = f;
    }
  }

  let minFootYAll = Infinity;
  let maxMinFootY = -Infinity;
  let maxMinFootYFrame = 0;
  for (let f = 0; f < nRaw; f++) {
    const fy = rawFootMinY[f];
    if (fy < minFootYAll) minFootYAll = fy;
    if (fy > maxMinFootY) {
      maxMinFootY = fy;
      maxMinFootYFrame = f;
    }
  }
  let landingFrame = null;
  if (maxMinFootY - minFootYAll > 0.12) {
    const groundCutoff = minFootYAll + 0.05;
    for (let f = maxMinFootYFrame + 1; f < nRaw; f++) {
      if (rawFootMinY[f] <= groundCutoff) {
        landingFrame = f;
        break;
      }
    }
  }

  const keyMoments = {
    maxHandRSpeed: {
      frame: maxHandRSpeedFrame,
      timeSec: Number(times[maxHandRSpeedFrame].toFixed(4)),
      speedMps: Number(maxHandRSpeed.toFixed(3)),
    },
    maxHipsYawSpeed: {
      frame: maxHipsYawSpeedFrame,
      timeSec: Number(times[maxHipsYawSpeedFrame].toFixed(4)),
      degPerSec: Number(maxHipsYawSpeedDegPerSec.toFixed(1)),
    },
    peakHipY: {
      frame: peakHipFrame,
      timeSec: Number(times[peakHipFrame].toFixed(4)),
      y: Number(maxHipY.toFixed(4)),
    },
    landing:
      landingFrame !== null
        ? {
            frame: landingFrame,
            timeSec: Number(times[landingFrame].toFixed(4)),
            footY: Number(rawFootMinY[landingFrame].toFixed(4)),
          }
        : null,
  };

  let primaryMomentSummary = `handR=${maxHandRSpeed.toFixed(2)}m/s@f${maxHandRSpeedFrame}`;
  if (options.keyMomentKind === 'hipsYawSpeed') {
    primaryMomentSummary = `hipsYaw=${maxHipsYawSpeedDegPerSec.toFixed(0)}°/s@f${maxHipsYawSpeedFrame} (handR=${maxHandRSpeed.toFixed(2)}m/s@f${maxHandRSpeedFrame})`;
  } else if (options.keyMomentKind === 'jumpAndLand') {
    primaryMomentSummary = `peakHipY=${maxHipY.toFixed(2)}m@f${peakHipFrame}, land=${landingFrame !== null ? `f${landingFrame}` : 'none'}`;
  } else if (options.keyMomentKind === 'landing') {
    primaryMomentSummary = `land=${landingFrame !== null ? `f${landingFrame}` : 'none'} (footPeak@f${maxMinFootYFrame})`;
  }

  // Record character-relative hand offsets for stripped-arm skill clips (used by selective IK anchoring)
  const mocapHandRFromHips = [];
  const mocapHandLFromHips = [];
  if (stripArms) {
    for (let f = 0; f < nRaw; f++) {
      const dr = rawHandRWorld[f].clone().sub(rawHipWorldPositions[f]);
      const dl = rawHandLWorld[f].clone().sub(rawHipWorldPositions[f]);
      mocapHandRFromHips.push(
        Number(dr.x.toFixed(4)),
        Number(dr.y.toFixed(4)),
        Number(dr.z.toFixed(4))
      );
      mocapHandLFromHips.push(
        Number(dl.x.toFixed(4)),
        Number(dl.y.toFixed(4)),
        Number(dl.z.toFixed(4))
      );
    }
  }

  let outClip = new THREE.AnimationClip(clipName, duration, tracks);
  if (options.strideScale || options.hipBounceBoost || options.forwardLeanDeg) {
    stylizeRunMotionClip(outClip, targetRig, options);
  }
  const extraMeta = {};

  if (options.fixedDurationSec && options.fixedDurationSec > 0) {
    const { avgStanceBackSpeed, minSoleY } = measureRunStanceSpeed(outClip, targetRig);
    const tickCount = Math.max(8, Math.round(options.fixedDurationSec * SIM_TICK_RATE));
    const retimedDuration = tickCount / SIM_TICK_RATE;
    const retimedTimes = [];
    for (let i = 0; i <= tickCount; i++) {
      retimedTimes.push(i / SIM_TICK_RATE);
    }
    outClip = resampleRetargetedClip(
      outClip,
      retimedTimes,
      (t) => (t / retimedDuration) * duration,
      retimedDuration,
      clipName
    );
    const speedScale = duration / retimedDuration;
    const stanceSpeedRetimed = avgStanceBackSpeed * speedScale;
    const targetSpeed = options.targetSpeedMps ?? RUN_TARGET_SPEED_MPS;
    extraMeta.retimeMode = 'runCycleTarget';
    extraMeta.loopTrimmedDuration = Number(duration.toFixed(4));
    extraMeta.strideScale = options.strideScale ?? 1;
    extraMeta.forwardLeanDeg = options.forwardLeanDeg ?? 0;
    extraMeta.measuredStanceBackSpeedMps = Number(avgStanceBackSpeed.toFixed(3));
    extraMeta.retimedStanceBackSpeedMps = Number(stanceSpeedRetimed.toFixed(3));
    extraMeta.estimatedFootSlipMps = Number((targetSpeed - stanceSpeedRetimed).toFixed(3));
    extraMeta.minSoleY = Number(minSoleY.toFixed(4));
    extraMeta.tickCount = tickCount;
  } else if (options.targetSpeedMps && options.targetSpeedMps > 0) {
    const { avgStanceBackSpeed, minSoleY } = measureRunStanceSpeed(outClip, targetRig);
    const idealDuration = (duration * avgStanceBackSpeed) / options.targetSpeedMps;
    const tickCount = Math.max(8, Math.round(idealDuration * SIM_TICK_RATE));
    const retimedDuration = tickCount / SIM_TICK_RATE;
    const retimedTimes = [];
    for (let i = 0; i <= tickCount; i++) {
      retimedTimes.push(i / SIM_TICK_RATE);
    }
    outClip = resampleRetargetedClip(
      outClip,
      retimedTimes,
      (t) => (t / retimedDuration) * duration,
      retimedDuration,
      clipName
    );
    const speedScale = duration / retimedDuration;
    const stanceSpeedRetimed = avgStanceBackSpeed * speedScale;
    extraMeta.retimeMode = 'runSpeedMatch';
    extraMeta.loopTrimmedDuration = Number(duration.toFixed(4));
    extraMeta.measuredStanceBackSpeedMps = Number(avgStanceBackSpeed.toFixed(3));
    extraMeta.retimedStanceBackSpeedMps = Number(stanceSpeedRetimed.toFixed(3));
    extraMeta.estimatedFootSlipMps = Number((options.targetSpeedMps - stanceSpeedRetimed).toFixed(3));
    extraMeta.minSoleY = Number(minSoleY.toFixed(4));
    extraMeta.tickCount = tickCount;
  } else if (options.warp) {
    const { totalTicks, knots } = options.warp;
    const retimedDuration = totalTicks / SIM_TICK_RATE;
    const retimedTimes = [];
    for (let i = 0; i <= totalTicks; i++) retimedTimes.push(i / SIM_TICK_RATE);
    const mapTick = buildKnotWarp(knots);
    outClip = resampleRetargetedClip(
      outClip,
      retimedTimes,
      (t) => Math.max(0, Math.min(duration, mapTick(t * SIM_TICK_RATE))),
      retimedDuration,
      clipName
    );
    extraMeta.retimeMode = 'knotWarp';
    extraMeta.tickCount = totalTicks;
    extraMeta.warpKnots = knots;
    if (options.rootOffset) {
      const lerpArr = (arr, ts) => {
        const f = Math.max(0, Math.min(arr.length - 1, (ts / duration) * (arr.length - 1)));
        const i0 = Math.floor(f);
        const i1 = Math.min(arr.length - 1, i0 + 1);
        return arr[i0] + (arr[i1] - arr[i0]) * (f - i0);
      };
      const rz = [];
      const rx = [];
      for (let i = 0; i <= totalTicks; i++) {
        const ts = Math.max(0, Math.min(duration, mapTick(i)));
        rz.push(lerpArr(zMeters, ts));
        rx.push(lerpArr(xMeters, ts));
      }
      // Visual-only offset must return to origin: blend the end residual away over the last `returnFrom..end` ticks.
      const from = options.rootOffset.returnFromTick ?? totalTicks;
      const resZ = rz[totalTicks];
      const resX = rx[totalTicks];
      for (let i = 0; i <= totalTicks; i++) {
        if (i > from) {
          const u = (i - from) / Math.max(1, totalTicks - from);
          const w = u * u * (3 - 2 * u);
          rz[i] -= resZ * w;
          rx[i] -= resX * w;
        }
      }
      const sc = options.rootOffset.scale ?? 1;
      extraMeta.rootOffset = {
        z: rz.map((v) => Number((v * sc).toFixed(4))),
        x: rx.map((v) => Number((v * sc).toFixed(4))),
      };
    }
  } else if (options.retimeTicks && options.commitTick) {
    const tickCount = options.retimeTicks;
    const retimedDuration = tickCount / SIM_TICK_RATE;
    const { sTarget, warp } = createNormalAttackTimeWarp(outClip, targetRig, tickCount, options.commitTick);
    const retimedTimes = [];
    for (let i = 0; i <= tickCount; i++) {
      retimedTimes.push(i / SIM_TICK_RATE);
    }
    outClip = resampleRetargetedClip(
      outClip,
      retimedTimes,
      (t) => warp(t / retimedDuration) * duration,
      retimedDuration,
      clipName
    );
    extraMeta.retimeMode = 'commitImpactWarp';
    extraMeta.tickCount = tickCount;
    extraMeta.commitTick = options.commitTick;
    extraMeta.sourceImpactFraction = Number(sTarget.toFixed(4));
  }

  const validation = options.skipLegCheck ? null : validateRetargetedClipMotion(outClip, options);

  return {
    clip: THREE.AnimationClip.toJSON(outClip),
    meta: {
      name: clipName,
      sourceClip: srcClip.name,
      fps: sampleFps,
      duration: Number(outClip.duration.toFixed(4)),
      frameCount: outClip.tracks[0]?.times.length ?? times.length,
      targetBoneCount: targetRig.boneNames.length,
      mappedBones,
      armsStripped: stripArms,
      rootMotionRemoved: true,
      hipsVerticalPreserved: true,
      horizontalRootMotion: {
        endDeltaMeters: { x: endHipX, z: endHipZ },
        netDisplacementMeters: Number(Math.hypot(endHipX, endHipZ).toFixed(4)),
        totalPathMeters: Number(totalPathMeters.toFixed(4)),
        boundsMeters: { minX, maxX, minZ, maxZ },
        xMeters,
        zMeters,
      },
      hipsHeightRange: {
        minY: Number(minHipY.toFixed(4)),
        maxY: Number(maxHipY.toFixed(4)),
        restY: Number(targetRig.restLocalPos.hips.y.toFixed(4)),
      },
      keyMoments,
      primaryMomentSummary,
      ...(stripArms ? { mocapHandRFromHips, mocapHandLFromHips } : {}),
      ...(options.probe
        ? {
            probe: {
              times: times.map((v) => Number(v.toFixed(4))),
              handR: rawHandRWorld.map((v, i) => [v.x - rawHipWorldPositions[i].x, v.y, v.z - rawHipWorldPositions[i].z].map((q) => Number(q.toFixed(3)))),
              handL: rawHandLWorld.map((v, i) => [v.x - rawHipWorldPositions[i].x, v.y, v.z - rawHipWorldPositions[i].z].map((q) => Number(q.toFixed(3)))),
              hips: rawHipWorldPositions.map((v) => [v.x, v.y, v.z].map((q) => Number(q.toFixed(3)))),
              footMinY: rawFootMinY.map((v) => Number(v.toFixed(3))),
            },
          }
        : {}),
      scaleY: Number(scaleY.toFixed(6)),
      repairedOutliers,
      ...(validation ? { legRangesDeg: validation.legRangesDeg } : {}),
      ...extraMeta,
    },
  };
}

/**
 * Generates a valid synthetic Mixamo T-pose ASCII FBX (`Without Skin`, 30fps) with full
 * `mixamorig:*` bone hierarchy, horizontal + vertical hips motion, spine lean, leg stride,
 * and swinging arms for automated end-to-end verification of `tools/retarget-mixamo.mjs`.
 */
export function createSampleMixamoAsciiFbx() {
  // T-pose skeleton (cm) matching Mixamo standard proportions
  const bones = [
    { id: 1001, name: 'mixamorig:Hips', parent: 0, pos: [0, 96, 0] },
    { id: 1002, name: 'mixamorig:Spine', parent: 1001, pos: [0, 10, 0] },
    { id: 1003, name: 'mixamorig:Spine1', parent: 1002, pos: [0, 13, 0] },
    { id: 1004, name: 'mixamorig:Spine2', parent: 1003, pos: [0, 14, 0] },
    { id: 1005, name: 'mixamorig:Neck', parent: 1004, pos: [0, 16, 0] },
    { id: 1006, name: 'mixamorig:Head', parent: 1005, pos: [0, 9, 0] },

    { id: 1007, name: 'mixamorig:LeftShoulder', parent: 1004, pos: [7, 13, 0] },
    { id: 1008, name: 'mixamorig:LeftArm', parent: 1007, pos: [12, 0, 0] },
    { id: 1009, name: 'mixamorig:LeftForeArm', parent: 1008, pos: [26, 0, 0] },
    { id: 1010, name: 'mixamorig:LeftHand', parent: 1009, pos: [24, 0, 0] },

    { id: 1011, name: 'mixamorig:RightShoulder', parent: 1004, pos: [-7, 13, 0] },
    { id: 1012, name: 'mixamorig:RightArm', parent: 1011, pos: [-12, 0, 0] },
    { id: 1013, name: 'mixamorig:RightForeArm', parent: 1012, pos: [-26, 0, 0] },
    { id: 1014, name: 'mixamorig:RightHand', parent: 1013, pos: [-24, 0, 0] },

    { id: 1015, name: 'mixamorig:LeftUpLeg', parent: 1001, pos: [10, -4, 0] },
    { id: 1016, name: 'mixamorig:LeftLeg', parent: 1015, pos: [0, -44, 0] },
    { id: 1017, name: 'mixamorig:LeftFoot', parent: 1016, pos: [0, -43, 0] },

    { id: 1018, name: 'mixamorig:RightUpLeg', parent: 1001, pos: [-10, -4, 0] },
    { id: 1019, name: 'mixamorig:RightLeg', parent: 1018, pos: [0, -44, 0] },
    { id: 1020, name: 'mixamorig:RightFoot', parent: 1019, pos: [0, -43, 0] },
  ];

  // 0.4s clip (13 frames @ 30fps): KTime = seconds * 46186158000
  const T_MID = '9237231600'; // 0.2s
  const T_END = '18474463200'; // 0.4s

  const modelBlocks = bones
    .map(
      (b) => `\tModel: ${b.id}, "Model::${b.name}", "LimbNode" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",${b.pos[0]},${b.pos[1]},${b.pos[2]}
\t\t}
\t}`
    )
    .join('\n');

  const modelConns = bones
    .map((b) => `\tC: "OO",${b.id},${b.parent}`)
    .join('\n');

  const makeCurve = (id, defVal, vals) => `\tAnimationCurve: ${id}, "AnimCurve::", "" {
\t\tDefault: ${defVal}
\t\tKeyVer: 4008
\t\tKeyTime: *3 {
\t\t\ta: 0,${T_MID},${T_END}
\t\t}
\t\tKeyValueFloat: *3 {
\t\t\ta: ${vals.join(',')}
\t\t}
\t}`;

  const makeRotNode = (id) => `\tAnimationCurveNode: ${id}, "AnimCurveNode::R", "" {
\t\tProperties70:  {
\t\t\tP: "d|X", "Number", "", "A",0
\t\t\tP: "d|Y", "Number", "", "A",0
\t\t\tP: "d|Z", "Number", "", "A",0
\t\t}
\t}`;

  const fbxText = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
GlobalSettings:  {
\tVersion: 1000
\tProperties70:  {
\t\tP: "UpAxis", "int", "Integer", "",1
\t\tP: "UpAxisSign", "int", "Integer", "",1
\t\tP: "FrontAxis", "int", "Integer", "",2
\t\tP: "FrontAxisSign", "int", "Integer", "",1
\t\tP: "CoordAxis", "int", "Integer", "",0
\t\tP: "CoordAxisSign", "int", "Integer", "",1
\t\tP: "UnitScaleFactor", "double", "Number", "",1
\t}
}
Objects:  {
${modelBlocks}
\tAnimationStack: 2001, "AnimStack::mixamo.com", "" {
\t\tProperties70:  {
\t\t\tP: "LocalStop", "KTime", "Time", "",${T_END}
\t\t}
\t}
\tAnimationLayer: 2002, "AnimLayer::BaseLayer", "" {
\t}
\tAnimationCurveNode: 3001, "AnimCurveNode::T", "" {
\t\tProperties70:  {
\t\t\tP: "d|X", "Number", "", "A",0
\t\t\tP: "d|Y", "Number", "", "A",96
\t\t\tP: "d|Z", "Number", "", "A",0
\t\t}
\t}
${makeCurve(4001, 0, [0, 45, 90])}
${makeCurve(4002, 96, [96, 86, 96])}
${makeCurve(4003, 0, [0, 120, 240])}
${makeRotNode(3002)}
${makeCurve(4004, 0, [12, 20, 12])}
${makeRotNode(3003)}
${makeCurve(4005, 0, [-25, 25, -25])}
${makeRotNode(3004)}
${makeCurve(4006, 0, [25, -25, 25])}
${makeRotNode(3005)}
${makeCurve(4007, 0, [0, 70, -40])}
${makeRotNode(3006)}
${makeCurve(4008, 0, [0, -70, 40])}
${makeRotNode(3007)}
${makeCurve(4009, 0, [8, 52, 8])}
${makeRotNode(3008)}
${makeCurve(4010, 0, [-10, 18, -10])}
${makeRotNode(3009)}
${makeCurve(4011, 0, [52, 8, 52])}
${makeRotNode(3010)}
${makeCurve(4012, 0, [18, -10, 18])}
}
Connections:  {
${modelConns}
\tC: "OO",2002,2001
\tC: "OO",3001,2002
\tC: "OO",3002,2002
\tC: "OO",3003,2002
\tC: "OO",3004,2002
\tC: "OO",3005,2002
\tC: "OO",3006,2002
\tC: "OO",3007,2002
\tC: "OO",3008,2002
\tC: "OO",3009,2002
\tC: "OO",3010,2002
\tC: "OP",3001,1001,"Lcl Translation"
\tC: "OP",4001,3001,"d|X"
\tC: "OP",4002,3001,"d|Y"
\tC: "OP",4003,3001,"d|Z"
\tC: "OP",3002,1003,"Lcl Rotation"
\tC: "OP",4004,3002,"d|X"
\tC: "OP",3003,1015,"Lcl Rotation"
\tC: "OP",4005,3003,"d|X"
\tC: "OP",3004,1018,"Lcl Rotation"
\tC: "OP",4006,3004,"d|X"
\tC: "OP",3005,1008,"Lcl Rotation"
\tC: "OP",4007,3005,"d|Z"
\tC: "OP",3006,1012,"Lcl Rotation"
\tC: "OP",4008,3006,"d|Z"
\tC: "OP",3007,1016,"Lcl Rotation"
\tC: "OP",4009,3007,"d|X"
\tC: "OP",3008,1017,"Lcl Rotation"
\tC: "OP",4010,3008,"d|X"
\tC: "OP",3009,1019,"Lcl Rotation"
\tC: "OP",4011,3009,"d|X"
\tC: "OP",3010,1020,"Lcl Rotation"
\tC: "OP",4012,3010,"d|X"
}
`;
  return new TextEncoder().encode(fbxText).buffer;
}

/** Per-character clip specs: `--char <dir>` retargets docs/anims/newchar/<dir>/*.fbx to public/anims/<charId>-<clip>.json. */
import { CHAR_CLIP_SPECS } from './retarget-char-specs.mjs';

async function runProbe(file) {
  const targetRig = await loadTargetRigFromGlb(DEFAULT_CHARACTER_GLB);
  const bytes = fs.readFileSync(file);
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const res = retargetMixamoFbxBuffer(ab, targetRig, { name: 'probe', fps: 30, probe: true, skipLegCheck: true });
  const p = res.meta.probe;
  console.log(`${file} dur=${res.meta.duration}s frames=${p.times.length} hipsY ${JSON.stringify(res.meta.hipsHeightRange)}`);
  const spd = (a, i) => i === 0 ? 0 : Math.hypot(a[i][0]-a[i-1][0], a[i][1]-a[i-1][1], a[i][2]-a[i-1][2]) / (p.times[i]-p.times[i-1]);
  if (process.env.PEAKS) {
    for (const [nm, arr] of [['R', p.handR], ['L', p.handL]]) {
      const pk = [];
      for (let i = 1; i < p.times.length - 1; i++) {
        const v = spd(arr, i);
        if (v > 2.5 && v >= spd(arr, i - 1) && v >= spd(arr, i + 1)) pk.push(`${p.times[i].toFixed(2)}s v${v.toFixed(1)} yz(${arr[i][1]},${arr[i][2]})`);
      }
      console.log(`  peaks ${nm}: ${pk.join(' ; ')}`);
    }
    const hy = p.hips.map((h) => h[1]);
    console.log(`  hipsY ${Math.min(...hy).toFixed(2)}..${Math.max(...hy).toFixed(2)} z end ${p.hips.at(-1)[2]} footMax ${Math.max(...p.footMinY)}`);
    return;
  }
  console.log('t | handR(x,y,z rel hips) spd | handL spd | hipsY hipsZ hipsX | footMinY');
  for (let i = 0; i < p.times.length; i += Number(process.env.STEP ?? 2)) {
    console.log(`${p.times[i].toFixed(2)} R ${p.handR[i][1]},${p.handR[i][2]} v${spd(p.handR, i).toFixed(1)} | L ${p.handL[i][1]},${p.handL[i][2]} v${spd(p.handL, i).toFixed(1)} | hip y${p.hips[i][1]} z${p.hips[i][2]} x${p.hips[i][0]} | ft${p.footMinY[i]}`);
  }
}

/**
 * Cung thu F1 (Lien Tien, 120 ticks): backflip (flip.fbx body) travelling ~2m BACKWARD while the arms already
 * draw the bow (banthuong.fbx arms), then a glide back to the origin with three rapid draw/release cycles at
 * ticks 30/42/54 (= sim release 0.50/0.70/0.90s). Root travel is exported as visual-only `meta.rootOffset`.
 */
function composeCungLienTien(flipRes, shotRes, plan) {
  const flip = THREE.AnimationClip.parse(flipRes.clip);
  const shot = THREE.AnimationClip.parse(shotRes.clip);
  const T = plan.totalTicks;
  const tl = plan.landTick;
  const smooth = (u) => { const c = Math.max(0, Math.min(1, u)); return c * c * (3 - 2 * c); };
  const pw = (knots, t) => {
    if (t <= knots[0][0]) return knots[0][1];
    for (let i = 0; i < knots.length - 1; i++) {
      if (t <= knots[i + 1][0]) return knots[i][1] + ((knots[i + 1][1] - knots[i][1]) * (t - knots[i][0])) / (knots[i + 1][0] - knots[i][0]);
    }
    return knots[knots.length - 1][1];
  };
  const interp = (clip) => Object.fromEntries(clip.tracks.map((tr) => [tr.name, tr.createInterpolant()]));
  const fI = interp(flip);
  const sI = interp(shot);
  const fsrc = (t) => plan.flipSrcStart + ((plan.flipSrcEnd - plan.flipSrcStart) * smooth(t / tl) * 0.35 + (plan.flipSrcEnd - plan.flipSrcStart) * (t / tl) * 0.65);
  const ssrc = (t) => pw(plan.shotKnots, t);
  const tracks = [];
  const times = Array.from({ length: T + 1 }, (_, i) => i / SIM_TICK_RATE);
  const q0 = new THREE.Quaternion();
  const q1 = new THREE.Quaternion();
  for (const tr of flip.tracks) {
    const isPos = tr.name.endsWith('.position');
    const bone = tr.name.split('.')[0];
    const isArm = ARM_BONE_SET.has(bone);
    const n = isPos ? 3 : 4;
    const vals = [];
    const flipEnd = Array.from(fI[tr.name].evaluate(plan.flipSrcEnd));
    let prev = null;
    for (let i = 0; i <= T; i++) {
      let v;
      const sv = sI[tr.name] ? Array.from(sI[tr.name].evaluate(ssrc(i))) : null;
      if (isArm && sv) v = sv;
      else if (i <= tl || !sv) v = Array.from(fI[tr.name].evaluate(Math.min(plan.flipSrcEnd, fsrc(Math.min(i, tl)))));
      else {
        const w = smooth((i - tl) / plan.blendTicks);
        if (isPos) v = flipEnd.map((a, k) => a + (sv[k] - a) * w);
        else {
          q0.fromArray(flipEnd);
          q1.fromArray(sv);
          q0.slerp(q1, w);
          v = q0.toArray();
        }
      }
      if (!isPos && prev && prev[0] * v[0] + prev[1] * v[1] + prev[2] * v[2] + prev[3] * v[3] < 0) v = v.map((x) => -x);
      prev = v;
      vals.push(...v);
    }
    tracks.push(isPos ? new THREE.VectorKeyframeTrack(tr.name, times, vals) : new THREE.QuaternionKeyframeTrack(tr.name, times, vals));
  }
  const clip = new THREE.AnimationClip('lienTien', T / SIM_TICK_RATE, tracks);
  const z = [];
  for (let i = 0; i <= T; i++) {
    let v = 0;
    if (i < tl) v = -plan.backMeters * smooth((i - 2) / (tl - 6));
    else if (i < plan.glideEndTick) v = -plan.backMeters * (1 - smooth((i - tl) / (plan.glideEndTick - tl)));
    z.push(Number(v.toFixed(4)));
  }
  return {
    clip: THREE.AnimationClip.toJSON(clip),
    meta: { name: 'lienTien', duration: T / SIM_TICK_RATE, tickCount: T, hipsHeightRange: { minY: 0, maxY: 0 }, rootOffset: { z, x: z.map(() => 0) }, composedFrom: ['flip.fbx', 'banthuong.fbx'], releaseTicks: plan.releaseTicks },
  };
}

async function runCharCli(dir) {
  const group = CHAR_CLIP_SPECS[dir];
  if (!group) throw new Error(`unknown --char ${dir}; known: ${Object.keys(CHAR_CLIP_SPECS).join(', ')}`);
  const targetRig = await loadTargetRigFromGlb(DEFAULT_CHARACTER_GLB);
  const inDir = path.join('docs/anims/newchar', group.dir);
  const load = (f) => {
    const bytes = fs.readFileSync(path.join(inDir, f));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  };
  for (const { file, ...spec } of group.files) {
    if (spec.compose === 'cungLienTien') {
      const flipRes = retargetMixamoFbxBuffer(load('flip.fbx'), targetRig, { name: 'flip', fps: 30, skipLegCheck: true });
      const shotRes = retargetMixamoFbxBuffer(load('banthuong.fbx'), targetRig, { name: 'shot', fps: 30, skipLegCheck: true });
      const res = composeCungLienTien(flipRes, shotRes, spec.plan);
      const outPath = path.join(DEFAULT_OUTPUT_DIR, `${group.prefix}-${spec.name}.json`);
      fs.writeFileSync(outPath, JSON.stringify(res) + String.fromCharCode(10), 'utf8');
      console.log(`[build:anims] flip+banthuong -> ${outPath} ticks=${spec.plan.totalTicks} rootZ=${Math.min(...res.meta.rootOffset.z).toFixed(2)}..${Math.max(...res.meta.rootOffset.z).toFixed(2)}`);
      continue;
    }
    const full = path.join(inDir, file);
    if (!fs.existsSync(full)) { console.warn(`[build:anims] missing ${full}`); continue; }
    const bytes = fs.readFileSync(full);
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const res = retargetMixamoFbxBuffer(ab, targetRig, { fps: 30, skipLegCheck: true, ...spec });
    const outName = group.prefix ? `${group.prefix}-${spec.name}` : spec.name;
    const outPath = path.join(DEFAULT_OUTPUT_DIR, `${outName}.json`);
    fs.writeFileSync(outPath, JSON.stringify(res) + '\n', 'utf8');
    const ro = res.meta.rootOffset;
    console.log(`[build:anims] ${full} -> ${outPath} dur=${res.meta.duration}s ticks=${res.meta.tickCount ?? '-'} hipsY=${res.meta.hipsHeightRange.minY}..${res.meta.hipsHeightRange.maxY}${ro ? ` rootZ=${Math.min(...ro.z).toFixed(2)}..${Math.max(...ro.z).toFixed(2)}` : ''}`);
  }
}

async function runCli() {
  const args = process.argv.slice(2);
  const probeIdx = args.indexOf('--probe');
  if (probeIdx >= 0) return runProbe(args[probeIdx + 1]);
  const charIdx = args.indexOf('--char');
  if (charIdx >= 0) return runCharCli(args[charIdx + 1]);
  const runSampleTest = args.includes('--test-sample');

  const targetRig = await loadTargetRigFromGlb(DEFAULT_CHARACTER_GLB);

  if (runSampleTest) {
    const sampleBuf = createSampleMixamoAsciiFbx();
    const res = retargetMixamoFbxBuffer(sampleBuf, targetRig, { name: 'sample_run', fps: 30 });
    console.log('=== Sample Mixamo Retarget Self-Test ===');
    console.log(JSON.stringify(res.meta, null, 2));
    return;
  }

  fs.mkdirSync(DEFAULT_INPUT_DIR, { recursive: true });
  fs.mkdirSync(DEFAULT_OUTPUT_DIR, { recursive: true });

  const fbxFiles = fs
    .readdirSync(DEFAULT_INPUT_DIR)
    .filter((f) => f.toLowerCase().endsWith('.fbx'))
    .sort();

  const manifest = [];
  if (fbxFiles.length === 0) {
    fs.writeFileSync(
      path.join(DEFAULT_OUTPUT_DIR, 'manifest.json'),
      JSON.stringify({ clips: [] }, null, 2) + '\n',
      'utf8'
    );
    console.log(
      `[build:anims] No FBX files found in ${DEFAULT_INPUT_DIR}/. Place Mixamo FBX (Without Skin, 30fps) files there and re-run npm run build:anims.`
    );
    return;
  }

  const staleHitPath = path.join(DEFAULT_OUTPUT_DIR, 'hit.json');
  if (fs.existsSync(staleHitPath)) {
    fs.unlinkSync(staleHitPath);
  }

  const tableRows = [];

  for (const file of fbxFiles) {
    const spec = MIXAMO_CLIP_SPECS[file.toLowerCase()] ?? {
      name: path.basename(file, path.extname(file)),
      fps: DEFAULT_FPS,
    };
    const outName = spec.name;
    const fullIn = path.join(DEFAULT_INPUT_DIR, file);
    const bytes = fs.readFileSync(fullIn);
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const result = retargetMixamoFbxBuffer(ab, targetRig, spec);
    const outPath = path.join(DEFAULT_OUTPUT_DIR, `${outName}.json`);
    let finalMeta = result.meta;
    let preservedNormal = false;

    if (outName === 'normal' && fs.existsSync(outPath)) {
      const existing = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      const tracksMatch =
        existing.clip?.tracks?.length === result.clip.tracks.length &&
        existing.clip.tracks.every((t, idx) => {
          const nt = result.clip.tracks[idx];
          return (
            t.name === nt.name &&
            t.type === nt.type &&
            t.times.length === nt.times.length &&
            t.values.length === nt.values.length &&
            t.times.every((v, i) => Math.abs(v - nt.times[i]) < 1e-6) &&
            t.values.every((v, i) => Math.abs(v - nt.values[i]) < 1e-6)
          );
        });
      if (tracksMatch) {
        preservedNormal = true;
        finalMeta = existing.meta;
        console.log(
          `[build:anims] ${file} -> ${outPath} (unchanged tracks, preserved existing file & hash)`
        );
      }
    }

    if (!preservedNormal) {
      fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n', 'utf8');
      const extraLog =
        result.meta.retimeMode === 'runSpeedMatch'
          ? `, stance=${result.meta.retimedStanceBackSpeedMps}m/s, slip=${result.meta.estimatedFootSlipMps}m/s`
          : result.meta.retimeMode === 'commitImpactWarp'
            ? `, commitTick=${result.meta.commitTick}, repaired=${result.meta.repairedOutliers}`
            : '';
      const legVals = Object.entries(result.meta.legRangesDeg ?? {})
        .map(([k, v]) => `${k}=${v}°`)
        .join(' ');
      console.log(
        `[build:anims] ${file} -> ${outPath} (${result.meta.frameCount} frames @ ${result.meta.fps}fps, dur=${result.meta.duration}s${extraLog}${legVals ? ` | legs: ${legVals}` : ''})`
      );
    }

    manifest.push({
      name: outName,
      sourceFile: file,
      file: `${outName}.json`,
      duration: finalMeta.duration,
      fps: finalMeta.fps,
      frameCount: finalMeta.frameCount,
      mappedBones: finalMeta.mappedBones.length,
      ...(finalMeta.tickCount !== undefined ? { tickCount: finalMeta.tickCount } : {}),
      ...(finalMeta.estimatedFootSlipMps !== undefined
        ? { estimatedFootSlipMps: finalMeta.estimatedFootSlipMps }
        : {}),
      ...(finalMeta.commitTick !== undefined ? { commitTick: finalMeta.commitTick } : {}),
    });

    const legValsArr = Object.values(result.meta.legRangesDeg ?? {});
    const minLegDeg = legValsArr.length > 0 ? Math.min(...legValsArr) : 0;
    const maxLegDeg = legValsArr.length > 0 ? Math.max(...legValsArr) : 0;
    const hr = result.meta.hipsHeightRange;
    const rm = result.meta.horizontalRootMotion;
    tableRows.push({
      clip: outName,
      src: file,
      dur: `${finalMeta.duration}s`,
      frames: `${result.meta.frameCount}@${result.meta.fps}`,
      legMinMax: `${minLegDeg.toFixed(1)}°..${maxLegDeg.toFixed(1)}°`,
      hipY: `${hr.minY.toFixed(3)}..${hr.maxY.toFixed(3)}m`,
      rootXZ: `${rm.netDisplacementMeters.toFixed(2)}m (path ${rm.totalPathMeters.toFixed(2)}m)`,
      keyMoment: result.meta.primaryMomentSummary,
    });
  }

  console.log('\n[build:anims] Retarget Summary Table:');
  console.log(
    '| Clip | Source | Dur | Frames | Leg Range (min..max) | Hips Y (min..max) | Root XZ | Key Moment |'
  );
  console.log('|---|---|---|---|---|---|---|---|');
  for (const r of tableRows) {
    console.log(
      `| ${r.clip} | ${r.src} | ${r.dur} | ${r.frames} | ${r.legMinMax} | ${r.hipY} | ${r.rootXZ} | ${r.keyMoment} |`
    );
  }

  fs.writeFileSync(
    path.join(DEFAULT_OUTPUT_DIR, 'manifest.json'),
    JSON.stringify({ clips: manifest }, null, 2) + '\n',
    'utf8'
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch((err) => {
    console.error('[build:anims] Failed:', err);
    process.exit(1);
  });
}
