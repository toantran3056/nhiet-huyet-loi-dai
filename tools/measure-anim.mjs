import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { createServer } from 'vite';
import { NodeIO } from '@gltf-transform/core';
import {
  EXTMeshoptCompression,
  EXTTextureWebP,
  KHRMeshQuantization,
} from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const SIM_TICK_RATE = 60;
const TARGET_D = 2.8;

async function loadCharacterForMeasure(animsMod, rigMod, weaponMod) {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
    .registerDependencies({
      'meshopt.encoder': MeshoptDecoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  const [charDoc, headDoc, pomDoc] = await Promise.all([
    io.read('public/models/thiet-thuong.glb'),
    io.read('public/models/weapon-head.glb'),
    io.read('public/models/weapon-pommel.glb'),
  ]);

  const nodes = charDoc.getRoot().listNodes();
  const boneMap = {};
  for (const n of nodes) {
    if (n.getMesh()) continue;
    const b = new THREE.Bone();
    b.name = n.getName();
    b.position.fromArray(n.getTranslation());
    b.quaternion.fromArray(n.getRotation());
    b.scale.fromArray(n.getScale());
    boneMap[b.name] = b;
  }
  for (const n of nodes) {
    if (n.getMesh()) continue;
    const b = boneMap[n.getName()];
    for (const ch of n.listChildren()) {
      const cb = boneMap[ch.getName()];
      if (cb) b.add(cb);
    }
  }

  const orderedBones = rigMod.BONE_NAMES.map((name) => boneMap[name]);
  const skeleton = new THREE.Skeleton(orderedBones);
  const rootBone = boneMap.hips;
  rootBone.updateMatrixWorld(true);
  skeleton.calculateInverses();

  const charPrim = charDoc.getRoot().listMeshes()[0].listPrimitives()[0];
  const charGeo = new THREE.BufferGeometry();
  charGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(charPrim.getAttribute('POSITION').getArray()), 3)
  );
  charGeo.setAttribute(
    'skinIndex',
    new THREE.BufferAttribute(new Uint16Array(charPrim.getAttribute('JOINTS_0').getArray()), 4)
  );
  charGeo.setAttribute(
    'skinWeight',
    new THREE.BufferAttribute(new Float32Array(charPrim.getAttribute('WEIGHTS_0').getArray()), 4)
  );
  const charMat = new THREE.MeshStandardMaterial();
  const skinnedBody = new THREE.SkinnedMesh(charGeo, charMat);
  skinnedBody.bind(skeleton, new THREE.Matrix4());

  const headPrim = headDoc.getRoot().listMeshes()[0].listPrimitives()[0];
  const headGeo = new THREE.BufferGeometry();
  headGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(headPrim.getAttribute('POSITION').getArray()), 3)
  );

  const pomPrim = pomDoc.getRoot().listMeshes()[0].listPrimitives()[0];
  const pomGeo = new THREE.BufferGeometry();
  pomGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(pomPrim.getAttribute('POSITION').getArray()), 3)
  );

  const dataTex = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  dataTex.needsUpdate = true;
  const textures = { envMap: dataTex, dispose: () => dataTex.dispose() };
  const headMat = new THREE.MeshStandardMaterial();
  const pomMat = new THREE.MeshStandardMaterial();
  const assets = {
    headGeometry: headGeo,
    headMaterial: headMat,
    pommelGeometry: pomGeo,
    pommelMaterial: pomMat,
  };

  const rig = rigMod.buildCharacterRigFromSkeleton(skeleton, rootBone);
  const group = new THREE.Group();
  group.add(rootBone);
  group.add(skinnedBody);
  group.updateMatrixWorld(true);

  const weapon = weaponMod.createLongNguyetKich(rig, textures, assets, { showEdgeDebug: false });
  rigMod.calibrateHandGripAnchorsFromMesh(rig, skinnedBody, weapon.shaftRadius);
  const backWeapons = weaponMod.createBackWeaponArray(rig, textures, assets, 'azure');

  const overrideClips = {};
  for (const [name, stripArms] of [
    ['idle', true],
    ['run', true],
    ['normal', false],
    ['victory', true],
  ]) {
    const p = `public/anims/${name}.json`;
    if (fs.existsSync(p)) {
      const json = JSON.parse(fs.readFileSync(p, 'utf8'));
      overrideClips[name] = animsMod.parseRetargetedClipJson(json, stripArms);
    }
  }

  const defaultPhongLoiSourceClips = {};
  for (const srcName of [
    'stance_charge',
    'dash_stab',
    'spin_slash',
    'low_sweep',
    'jump_attack',
    'back_flip',
  ]) {
    const p = `public/anims/${srcName}.json`;
    if (fs.existsSync(p)) {
      const json = JSON.parse(fs.readFileSync(p, 'utf8'));
      defaultPhongLoiSourceClips[srcName] = animsMod.parseRetargetedClipBundle(json, true);
    }
  }

  return {
    group,
    variant: 'azure',
    rig,
    weapon,
    backWeapons,
    weaponTip: weapon.weaponTip,
    defaultOverrideClips: overrideClips,
    defaultPhongLoiSourceClips,
    stats: {
      drawCalls: 9,
      solidDrawCalls: 9,
      outlineDrawCalls: 0,
      triangles: 78000,
      solidTriangles: 78000,
      outlineTriangles: 0,
      boneCount: rigMod.BONE_NAMES.length,
      generationMs: 0,
    },
    dispose: () => {
      weapon.dispose();
      backWeapons.dispose();
      charGeo.dispose();
      charMat.dispose();
      headGeo.dispose();
      headMat.dispose();
      pomGeo.dispose();
      pomMat.dispose();
      textures.dispose();
    },
  };
}

function jointAngleDeg(aW, bW, cW) {
  const v1 = aW.clone().sub(bW).normalize();
  const v2 = cW.clone().sub(bW).normalize();
  const dot = Math.max(-1, Math.min(1, v1.dot(v2)));
  return THREE.MathUtils.radToDeg(Math.acos(dot));
}

function distPointToSegmentXZ(px, pz, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const apx = px - ax;
  const apz = pz - az;
  const lenSq = abx * abx + abz * abz;
  const t = lenSq > 1e-10 ? Math.max(0, Math.min(1, (apx * abx + apz * abz) / lenSq)) : 0;
  const cx = ax + t * abx;
  const cz = az + t * abz;
  return Math.hypot(px - cx, pz - cz);
}

function measureTrackRangeDeg(track) {
  const vals = track.values;
  const count = Math.floor(vals.length / 4);
  if (count < 2) return 0;
  const quats = [];
  for (let i = 0; i < count; i++) {
    quats.push(
      new THREE.Quaternion(vals[i * 4], vals[i * 4 + 1], vals[i * 4 + 2], vals[i * 4 + 3]).normalize()
    );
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

export async function measureAllAnimMetrics() {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const [animsMod, rigMod, weaponMod] = await Promise.all([
      vite.ssrLoadModule('/src/render/character/anims.ts'),
      vite.ssrLoadModule('/src/render/character/rig.ts'),
      vite.ssrLoadModule('/src/render/character/weapon.ts'),
    ]);

    const model = await loadCharacterForMeasure(animsMod, rigMod, weaponMod);
    const ctrl = animsMod.createCharacterAnimController(model);
    const bm = model.rig.boneMap;

    // =========================================================================
    // 1. IDLE (world space, every frame)
    // =========================================================================
    const idleLen = ctrl.getTickLength('idle');
    let idleMaxHipsNeckDeg = 0;
    let idleMaxNeckHeadDeg = 0;
    let idleMaxShoulderDy = 0;
    let idleMaxUpperArmDy = 0;
    let idleHeadPitchMinDeg = Infinity;
    let idleHeadPitchMaxDeg = -Infinity;
    const idleHipsRefW = new THREE.Vector3();
    const tmpHeadQ = new THREE.Quaternion();
    const tmpHeadFwd = new THREE.Vector3();

    for (let t = 0; t < idleLen; t++) {
      ctrl.play('idle', t);
      model.group.updateMatrixWorld(true);
      const h = new THREE.Vector3();
      const n = new THREE.Vector3();
      const hd = new THREE.Vector3();
      const sL = new THREE.Vector3();
      const sR = new THREE.Vector3();
      const uL = new THREE.Vector3();
      const uR = new THREE.Vector3();
      bm.hips.getWorldPosition(h);
      bm.neck.getWorldPosition(n);
      bm.head.getWorldPosition(hd);
      bm.shoulder_L.getWorldPosition(sL);
      bm.shoulder_R.getWorldPosition(sR);
      bm.upperArm_L.getWorldPosition(uL);
      bm.upperArm_R.getWorldPosition(uR);
      bm.head.getWorldQuaternion(tmpHeadQ);
      tmpHeadFwd.set(0, 0, 1).applyQuaternion(tmpHeadQ).normalize();
      const headPitchDeg = THREE.MathUtils.radToDeg(
        Math.atan2(tmpHeadFwd.y, Math.hypot(tmpHeadFwd.x, tmpHeadFwd.z))
      );
      idleHeadPitchMinDeg = Math.min(idleHeadPitchMinDeg, headPitchDeg);
      idleHeadPitchMaxDeg = Math.max(idleHeadPitchMaxDeg, headPitchDeg);

      if (t === 0) idleHipsRefW.copy(h);

      const hn = n.clone().sub(h).normalize();
      const nh = hd.clone().sub(n).normalize();
      idleMaxHipsNeckDeg = Math.max(
        idleMaxHipsNeckDeg,
        THREE.MathUtils.radToDeg(Math.acos(Math.max(-1, Math.min(1, hn.y))))
      );
      idleMaxNeckHeadDeg = Math.max(
        idleMaxNeckHeadDeg,
        THREE.MathUtils.radToDeg(Math.acos(Math.max(-1, Math.min(1, nh.y))))
      );
      idleMaxShoulderDy = Math.max(idleMaxShoulderDy, Math.abs(sL.y - sR.y));
      idleMaxUpperArmDy = Math.max(idleMaxUpperArmDy, Math.abs(uL.y - uR.y));
    }

    const idleMaxHeightDiffM = Math.max(idleMaxShoulderDy, idleMaxUpperArmDy);
    const idleChecks = [
      {
        name: 'Idle góc nghiêng hips→neck so với phương đứng',
        threshold: '≤ 6.0°',
        measured: `${idleMaxHipsNeckDeg.toFixed(2)}°`,
        pass: idleMaxHipsNeckDeg <= 6.0,
      },
      {
        name: 'Idle góc nghiêng neck→head so với phương đứng',
        threshold: '≤ 8.0°',
        measured: `${idleMaxNeckHeadDeg.toFixed(2)}°`,
        pass: idleMaxNeckHeadDeg <= 8.0,
      },
      {
        name: 'Idle góc ngẩng/cúi hướng nhìn đầu (world space)',
        threshold: '−5.0° … +3.0°',
        measured: `${idleHeadPitchMinDeg.toFixed(2)}°..${idleHeadPitchMaxDeg.toFixed(2)}°`,
        pass: idleHeadPitchMinDeg >= -5.0 && idleHeadPitchMaxDeg <= 3.0,
      },
      {
        name: 'Idle hai vai chênh cao',
        threshold: '≤ 3.0cm',
        measured: `shoulder=${(idleMaxShoulderDy * 100).toFixed(2)}cm, upperArm=${(idleMaxUpperArmDy * 100).toFixed(2)}cm`,
        pass: idleMaxHeightDiffM <= 0.03,
      },
    ];

    // =========================================================================
    // 2. RUN (world space, 1 cycle)
    // =========================================================================
    const runLen = ctrl.getTickLength('run');
    const runYawsSh = [];
    const runYawsUa = [];
    const runRollsSh = [];
    const runRollsUa = [];
    const runLeansDeg = [];
    let runHeadPitchMinDeg = Infinity;
    let runHeadPitchMaxDeg = -Infinity;
    const runYawsHip = [];
    const runPelvisLeansDeg = [];
    const runHeadYaws = [];

    for (let t = 0; t <= runLen; t++) {
      ctrl.play('run', t === runLen ? runLen - 0.001 : t);
      model.group.updateMatrixWorld(true);
      const h = new THREE.Vector3();
      const n = new THREE.Vector3();
      const sL = new THREE.Vector3();
      const sR = new THREE.Vector3();
      const uL = new THREE.Vector3();
      const uR = new THREE.Vector3();
      bm.hips.getWorldPosition(h);
      bm.neck.getWorldPosition(n);
      bm.shoulder_L.getWorldPosition(sL);
      bm.shoulder_R.getWorldPosition(sR);
      bm.upperArm_L.getWorldPosition(uL);
      bm.upperArm_R.getWorldPosition(uR);
      bm.head.getWorldQuaternion(tmpHeadQ);
      tmpHeadFwd.set(0, 0, 1).applyQuaternion(tmpHeadQ).normalize();
      const headPitchDeg = THREE.MathUtils.radToDeg(
        Math.atan2(tmpHeadFwd.y, Math.hypot(tmpHeadFwd.x, tmpHeadFwd.z))
      );
      runHeadPitchMinDeg = Math.min(runHeadPitchMinDeg, headPitchDeg);
      runHeadPitchMaxDeg = Math.max(runHeadPitchMaxDeg, headPitchDeg);
      runHeadYaws.push(THREE.MathUtils.radToDeg(Math.atan2(tmpHeadFwd.x, tmpHeadFwd.z)));
      const tL = new THREE.Vector3();
      const tR = new THREE.Vector3();
      bm.thigh_L.getWorldPosition(tL);
      bm.thigh_R.getWorldPosition(tR);
      const vHip = tR.sub(tL);
      runYawsHip.push(THREE.MathUtils.radToDeg(Math.atan2(vHip.z, -vHip.x)));

      const vSh = sR.clone().sub(sL);
      const vUa = uR.clone().sub(uL);
      runYawsSh.push(THREE.MathUtils.radToDeg(Math.atan2(vSh.z, -vSh.x)));
      runYawsUa.push(THREE.MathUtils.radToDeg(Math.atan2(vUa.z, -vUa.x)));
      runRollsSh.push(THREE.MathUtils.radToDeg(Math.atan2(vSh.y, Math.hypot(vSh.x, vSh.z))));
      runRollsUa.push(THREE.MathUtils.radToDeg(Math.atan2(vUa.y, Math.hypot(vUa.x, vUa.z))));
      const hn = n.clone().sub(h).normalize();
      runLeansDeg.push(THREE.MathUtils.radToDeg(Math.atan2(hn.z, hn.y)));
      const spP = new THREE.Vector3();
      bm.spine.getWorldPosition(spP);
      const hs = spP.sub(h).normalize();
      runPelvisLeansDeg.push(THREE.MathUtils.radToDeg(Math.atan2(hs.z, hs.y)));
    }

    const spanOf = (arr) => Math.max(...arr) - Math.min(...arr);
    const meanOf = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
    const runYawSpanSh = spanOf(runYawsSh);
    const runYawSpanUa = spanOf(runYawsUa);
    const runYawMeanSh = meanOf(runYawsSh);
    const runYawMeanUa = meanOf(runYawsUa);
    const runYawMeanHip = meanOf(runYawsHip);
    const runHeadYawMaxAbs = Math.max(...runHeadYaws.map(Math.abs));
    const runRollSpanSh = spanOf(runRollsSh);
    const runRollSpanUa = spanOf(runRollsUa);
    const runLeanMin = Math.min(...runLeansDeg);
    const runLeanMax = Math.max(...runLeansDeg);

    const runLegRanges = {};
    const runClip = model.defaultOverrideClips.run;
    for (const bone of ['thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']) {
      const tr = runClip?.tracks.find((t) => t.name === `${bone}.quaternion`);
      runLegRanges[bone] = tr ? measureTrackRangeDeg(tr) : 0;
    }
    const minRunLegDeg = Math.min(...Object.values(runLegRanges));

    const runChecks = [
      {
        name: 'Run biên độ yaw đường vai (đỉnh-đỉnh)',
        threshold: '≤ 10.0°',
        measured: `shoulder=${runYawSpanSh.toFixed(2)}°, upperArm=${runYawSpanUa.toFixed(2)}°`,
        pass: Math.max(runYawSpanSh, runYawSpanUa) <= 10.0,
      },
      {
        name: 'Run thân trên xoắn phải ~25° khớp đường hông (yaw TB, âm = phải)',
        threshold: 'vai −20°…−30°, cùng phía hông (hông < 0)',
        measured: `shoulder=${runYawMeanSh.toFixed(2)}°, upperArm=${runYawMeanUa.toFixed(2)}°, hip=${runYawMeanHip.toFixed(2)}°`,
        pass:
          runYawMeanSh <= -20 && runYawMeanSh >= -30 && runYawMeanHip < 0,
      },
      {
        name: 'Run đầu nhìn thẳng hướng chạy (|yaw| hướng nhìn)',
        threshold: '≤ 3.0°',
        measured: `${runHeadYawMaxAbs.toFixed(2)}°`,
        pass: runHeadYawMaxAbs <= 3.0,
      },
      {
        name: 'Run biên độ roll đường vai (đỉnh-đỉnh)',
        threshold: '≤ 8.0°',
        measured: `shoulder=${runRollSpanSh.toFixed(2)}°, upperArm=${runRollSpanUa.toFixed(2)}°`,
        pass: Math.max(runRollSpanSh, runRollSpanUa) <= 8.0,
      },
      {
        name: 'Run thân đổ về trước (hips→neck)',
        threshold: '12.0°–22.0°',
        measured: `${runLeanMin.toFixed(2)}°..${runLeanMax.toFixed(2)}° (avg ${meanOf(runLeansDeg).toFixed(2)}°; chậu hông hips→spine avg ${meanOf(runPelvisLeansDeg).toFixed(2)}°)`,
        pass: runLeanMin >= 12.0 && runLeanMax <= 22.0,
      },
      {
        name: 'Run góc ngẩng/cúi hướng nhìn đầu (world space)',
        threshold: '−5.0° … +3.0°',
        measured: `${runHeadPitchMinDeg.toFixed(2)}°..${runHeadPitchMaxDeg.toFixed(2)}°`,
        pass: runHeadPitchMinDeg >= -5.0 && runHeadPitchMaxDeg <= 3.0,
      },
      {
        name: 'Run biên độ chân > 15°',
        threshold: '> 15.0°',
        measured: Object.entries(runLegRanges)
          .map(([k, v]) => `${k}=${v.toFixed(1)}°`)
          .join(', '),
        pass: minRunLegDeg > 15.0,
      },
    ];

    // =========================================================================
    // 3. PHONG LOI (world space, D = 2.8, P = (0, D))
    // =========================================================================
    ctrl.setSkillTarget(TARGET_D);
    const totalTicks = ctrl.getTickLength('phongLoi');
    const samples = [];

    for (let t = 0; t <= totalTicks; t++) {
      ctrl.play('phongLoi', t);
      model.group.updateMatrixWorld(true);

      const hipsW = new THREE.Vector3();
      const neckW = new THREE.Vector3();
      const thighLW = new THREE.Vector3();
      const shinLW = new THREE.Vector3();
      const footLW = new THREE.Vector3();
      const thighRW = new THREE.Vector3();
      const shinRW = new THREE.Vector3();
      const footRW = new THREE.Vector3();
      const tipW = new THREE.Vector3();
      const bladeBaseW = new THREE.Vector3();

      bm.hips.getWorldPosition(hipsW);
      bm.neck.getWorldPosition(neckW);
      bm.thigh_L.getWorldPosition(thighLW);
      bm.shin_L.getWorldPosition(shinLW);
      bm.foot_L.getWorldPosition(footLW);
      bm.thigh_R.getWorldPosition(thighRW);
      bm.shin_R.getWorldPosition(shinRW);
      bm.foot_R.getWorldPosition(footRW);
      model.weaponTip.getWorldPosition(tipW);
      bladeBaseW.set(0, 0.72, 0).applyMatrix4(bm.weapon.matrixWorld);

      const shaftDirW = new THREE.Vector3(0, 1, 0)
        .transformDirection(bm.weapon.matrixWorld)
        .normalize();
      const hipsQ = new THREE.Quaternion();
      bm.hips.getWorldQuaternion(hipsQ);
      const spineQ = new THREE.Quaternion();
      const chestQ = new THREE.Quaternion();
      const neckQ = new THREE.Quaternion();
      const upperArmLQ = new THREE.Quaternion();
      const upperArmRQ = new THREE.Quaternion();
      const forearmLQ = new THREE.Quaternion();
      const forearmRQ = new THREE.Quaternion();
      bm.spine.getWorldQuaternion(spineQ);
      bm.chest.getWorldQuaternion(chestQ);
      bm.neck.getWorldQuaternion(neckQ);
      bm.upperArm_L.getWorldQuaternion(upperArmLQ);
      bm.upperArm_R.getWorldQuaternion(upperArmRQ);
      bm.forearm_L.getWorldQuaternion(forearmLQ);
      bm.forearm_R.getWorldQuaternion(forearmRQ);
      const qRelChest = hipsQ.clone().invert().multiply(chestQ);
      const chestTwistYawDeg = THREE.MathUtils.radToDeg(
        new THREE.Euler().setFromQuaternion(qRelChest, 'YXZ').y
      );
      const chestFwdW = new THREE.Vector3(0, 0, 1).applyQuaternion(chestQ).normalize();
      const chestPitchDeg = THREE.MathUtils.radToDeg(
        Math.atan2(chestFwdW.y, Math.hypot(chestFwdW.x, chestFwdW.z))
      );
      const grip = ctrl.measureGrip();

      const hn = neckW.clone().sub(hipsW).normalize();
      const hipsFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(hipsQ);
      hipsFwd.y = 0;
      if (hipsFwd.lengthSq() > 1e-6) hipsFwd.normalize();
      const hnForwardProj = hn.x * hipsFwd.x + hn.z * hipsFwd.z;
      const forwardLeanDeg = THREE.MathUtils.radToDeg(Math.atan2(hnForwardProj, hn.y));

      samples.push({
        t,
        hipsW,
        neckW,
        tipW,
        bladeBaseW,
        shaftDirW,
        hipsQ,
        spineQ,
        chestQ,
        neckQ,
        upperArmLQ,
        upperArmRQ,
        forearmLQ,
        forearmRQ,
        chestTwistYawDeg,
        chestPitchDeg,
        kneeLDeg: jointAngleDeg(thighLW, shinLW, footLW),
        kneeRDeg: jointAngleDeg(thighRW, shinRW, footRW),
        forwardLeanDeg,
        grip,
        minBladeY: Math.min(tipW.y, bladeBaseW.y),
      });
    }

    // Helper: step horizontal speeds [t -> t+1] and 3D speeds
    const horizStepSpeeds = [];
    const speed3dSteps = [];
    for (let t = 0; t < totalTicks; t++) {
      const a = samples[t].hipsW;
      const b = samples[t + 1].hipsW;
      horizStepSpeeds.push(Math.hypot(b.x - a.x, b.z - a.z) * SIM_TICK_RATE);
      speed3dSteps.push(b.distanceTo(a) * SIM_TICK_RATE);
    }

    // Row 1: Hit 30/36/42/48/54 min distance from blade segment to P=(0, D) in [hit-1, hit+1]
    const sweepHits = [30, 36, 42, 48, 54];
    const hitDists = {};
    for (const h of sweepHits) {
      let bestDist = Infinity;
      let bestT = h;
      for (let t = h - 1; t <= h + 1; t++) {
        const s = samples[t];
        const d = distPointToSegmentXZ(0, TARGET_D, s.bladeBaseW.x, s.bladeBaseW.z, s.tipW.x, s.tipW.z);
        if (d < bestDist) {
          bestDist = d;
          bestT = t;
        }
      }
      hitDists[h] = { bestDist, bestT };
    }

    // Row 2: Opposite side of P after each dash 1..5
    const dashDefs = [
      { id: 1, t0: 24, t1: 31 },
      { id: 2, t0: 33, t1: 37 },
      { id: 3, t0: 39, t1: 43 },
      { id: 4, t0: 43, t1: 49 },
      { id: 5, t0: 49, t1: 55 },
    ];
    let oppositeCount = 0;
    const dashDetails = [];
    for (const d of dashDefs) {
      const h0 = samples[d.t0].hipsW;
      const h1 = samples[d.t1].hipsW;
      const dx = h1.x - h0.x;
      const dz = h1.z - h0.z;
      const dotBefore = (h0.x - 0) * dx + (h0.z - TARGET_D) * dz;
      const dotAfter = (h1.x - 0) * dx + (h1.z - TARGET_D) * dz;
      const ok = dotBefore < 0 && dotAfter > 0;
      if (ok) oppositeCount++;
      dashDetails.push(`L${d.id}:${ok ? 'OK' : 'FAIL'}`);
    }

    // Row 3: Horiz distance hips -> P at A(32), B(38), C(43), E(49)
    const stopPoints = [
      { label: 'A(t32)', t: 32 },
      { label: 'B(t38)', t: 38 },
      { label: 'C(t43)', t: 43 },
      { label: 'E(t49)', t: 49 },
    ];
    const stopDists = stopPoints.map((sp) => ({
      ...sp,
      dist: Math.hypot(samples[sp.t].hipsW.x - 0, samples[sp.t].hipsW.z - TARGET_D),
    }));

    // Row 4: Max horizontal speed in each dash
    const dashMaxSpeeds = dashDefs.map((d) => {
      let maxSpd = 0;
      for (let t = d.t0; t < d.t1; t++) {
        maxSpd = Math.max(maxSpd, horizStepSpeeds[t]);
      }
      return { id: d.id, maxSpd };
    });

    // Row 5: Stop speeds at 31-33 and 37-39 <= 3 m/s for >= 2 consecutive ticks
    const stopIntervals = [
      { label: '31-33', t0: 31, t1: 33 },
      { label: '37-39', t0: 37, t1: 39 },
    ];
    const stopSpeedRes = stopIntervals.map((si) => {
      let streak = 0;
      let bestStreak = 0;
      const spds = [];
      for (let t = si.t0; t < si.t1; t++) {
        const v = horizStepSpeeds[t];
        spds.push(v);
        if (v <= 3.0) {
          streak++;
          bestStreak = Math.max(bestStreak, streak);
        } else {
          streak = 0;
        }
      }
      return { label: si.label, bestStreak, spds };
    });

    // Row 6 & 7: Peak jump height in 58-63 and horiz distance to P at peak
    let peakJumpTick = 58;
    let peakJumpY = -Infinity;
    for (let t = 55; t <= 66; t++) {
      if (samples[t].hipsW.y > peakJumpY) {
        peakJumpY = samples[t].hipsW.y;
        peakJumpTick = t;
      }
    }
    const peakJumpRise = peakJumpY - idleHipsRefW.y;
    const peakJumpDistToP = Math.hypot(
      samples[peakJumpTick].hipsW.x - 0,
      samples[peakJumpTick].hipsW.z - TARGET_D
    );

    // Row 8: Hit 66 tip drop in 5 ticks before 66
    let maxTipYPre66 = -Infinity;
    let maxTipYPre66Tick = 61;
    for (let t = 61; t <= 65; t++) {
      if (samples[t].tipW.y > maxTipYPre66) {
        maxTipYPre66 = samples[t].tipW.y;
        maxTipYPre66Tick = t;
      }
    }
    const tipDropPre66 = maxTipYPre66 - samples[66].tipW.y;

    // Row 9: Ticks 66-68 tip near ground (y <= 0.10m) and dist to P <= 1.2m
    let maxTipY66_68 = -Infinity;
    let maxTipDist66_68 = 0;
    for (let t = 66; t <= 68; t++) {
      maxTipY66_68 = Math.max(maxTipY66_68, samples[t].tipW.y);
      maxTipDist66_68 = Math.max(
        maxTipDist66_68,
        Math.hypot(samples[t].tipW.x - 0, samples[t].tipW.z - TARGET_D)
      );
    }

    // Row 10: Ticks 68-80 shaft angle from vertical <= 30°
    let maxShaftAngleDeg68_80 = 0;
    for (let t = 68; t <= 80; t++) {
      const ang = THREE.MathUtils.radToDeg(
        Math.acos(Math.max(-1, Math.min(1, Math.abs(samples[t].shaftDirW.y))))
      );
      maxShaftAngleDeg68_80 = Math.max(maxShaftAngleDeg68_80, ang);
    }

    // Row 11: Tick 54 hips lower than idle >= 0.45m
    const hipsDrop54 = idleHipsRefW.y - samples[54].hipsW.y;

    // Row 12: Hit 30 (L front, R back) and Hit 36 (R front, L back)
    const s30 = samples[30];
    const s36 = samples[36];
    const hit30Front = s30.kneeLDeg;
    const hit30Back = s30.kneeRDeg;
    const hit30Lean = s30.forwardLeanDeg;
    const hit36Front = s36.kneeRDeg;
    const hit36Back = s36.kneeLDeg;
    const hit36Lean = s36.forwardLeanDeg;
    const hit30Ok = hit30Front <= 110 && hit30Back >= 155 && hit30Lean >= 25;
    const hit36Ok = hit36Front <= 110 && hit36Back >= 155 && hit36Lean >= 25;

    // Row 13: Ticks 125-150 horiz and vertical offset <= 1cm
    let maxOffsetHoriz125_150 = 0;
    let maxOffsetVert125_150 = 0;
    for (let t = 125; t <= 150; t++) {
      const h = samples[t].hipsW;
      maxOffsetHoriz125_150 = Math.max(
        maxOffsetHoriz125_150,
        Math.hypot(h.x - idleHipsRefW.x, h.z - idleHipsRefW.z)
      );
      maxOffsetVert125_150 = Math.max(maxOffsetVert125_150, Math.abs(h.y - idleHipsRefW.y));
    }

    // Row 14: Ticks 110-150 hips speed <= 6 m/s
    let maxHipsSpeed110_150 = 0;
    for (let t = 110; t < 150; t++) {
      maxHipsSpeed110_150 = Math.max(maxHipsSpeed110_150, speed3dSteps[t]);
    }

    // Row 15 & 16: Palm grip <= shaftR + 1.5cm and tip not below -5cm
    const shaftR = model.rig.shaftRadius;
    let maxPalmLDist = 0;
    let maxPalmRDist = 0;
    let minTipYAll = Infinity;
    for (const s of samples) {
      maxPalmLDist = Math.max(maxPalmLDist, s.grip.leftPalmToShaftDist);
      maxPalmRDist = Math.max(maxPalmRDist, s.grip.rightPalmToShaftDist);
      minTipYAll = Math.min(minTipYAll, s.tipW.y);
    }

    // 04b-6 new metrics:
    const angVelDegSec = (q0, q1) =>
      THREE.MathUtils.radToDeg(2 * Math.acos(Math.min(1, Math.abs(q0.dot(q1))))) * SIM_TICK_RATE;
    const hipsOm = [];
    const spineOm = [];
    const chestOm = [];
    const neckOm = [];
    const upperArmOm = [];
    const forearmOm = [];
    for (let t = 0; t < totalTicks; t++) {
      const a = samples[t];
      const b = samples[t + 1];
      hipsOm.push(angVelDegSec(a.hipsQ, b.hipsQ));
      spineOm.push(angVelDegSec(a.spineQ, b.spineQ));
      chestOm.push(angVelDegSec(a.chestQ, b.chestQ));
      neckOm.push(angVelDegSec(a.neckQ, b.neckQ));
      upperArmOm.push(Math.max(angVelDegSec(a.upperArmLQ, b.upperArmLQ), angVelDegSec(a.upperArmRQ, b.upperArmRQ)));
      forearmOm.push(Math.max(angVelDegSec(a.forearmLQ, b.forearmLQ), angVelDegSec(a.forearmRQ, b.forearmRQ)));
    }

    // 04b-6 Row 1: Max |chest yaw relative to hips| in each dash 1..5 >= 25 deg
    const dashTwistRes = dashDefs.map((d) => {
      let maxAbs = 0;
      for (let t = d.t0; t <= d.t1; t++) {
        maxAbs = Math.max(maxAbs, Math.abs(samples[t].chestTwistYawDeg));
      }
      return { id: d.id, maxAbs };
    });

    // 04b-6 Row 2: Phase lag (peak chest angular speed tick - peak hips angular speed tick) in dashes 1..4: 1..3 tick
    const lagWindows = [
      { id: 1, t0: 24, t1: 30 },
      { id: 2, t0: 31, t1: 36 },
      { id: 3, t0: 37, t1: 42 },
      { id: 4, t0: 43, t1: 48 },
    ];
    const lagRes = lagWindows.map((w) => {
      let tHips = w.t0;
      let vHips = -1;
      let tChest = w.t0;
      let vChest = -1;
      for (let t = w.t0; t <= w.t1; t++) {
        if (hipsOm[t] > vHips) {
          vHips = hipsOm[t];
          tHips = t;
        }
        if (chestOm[t] > vChest) {
          vChest = chestOm[t];
          tChest = t;
        }
      }
      return { id: w.id, tHips, tChest, lag: tChest - tHips };
    });

    // 04b-6 Row 3: 3D shaft rotation angle in [hit-4, hit] >= 60 deg for hits 30/36/42/48/54
    const shaftRotRes = sweepHits.map((h) => {
      const d = THREE.MathUtils.radToDeg(
        Math.acos(Math.max(-1, Math.min(1, samples[h - 4].shaftDirW.dot(samples[h].shaftDirW))))
      );
      return { h, deg: d };
    });

    // 04b-6 Row 4: Chest pitch delta 62->66 >= 70 deg
    const chestPitchDelta62_66 = Math.abs(samples[66].chestPitchDeg - samples[62].chestPitchDeg);

    // 04b-6 Row 5: In 0..80, 0 segments of >= 6 consecutive ticks where all upper-body bones < 20 deg/s while hips > 2 m/s
    let frozenSegments = 0;
    let frozenStreak = 0;
    let maxFrozenStreak = 0;
    for (let t = 0; t < 80; t++) {
      const maxUbOm = Math.max(spineOm[t], chestOm[t], neckOm[t], upperArmOm[t], forearmOm[t]);
      if (speed3dSteps[t] > 2.0 && maxUbOm < 20.0) {
        frozenStreak++;
        maxFrozenStreak = Math.max(maxFrozenStreak, frozenStreak);
      } else {
        if (frozenStreak >= 6) frozenSegments++;
        frozenStreak = 0;
      }
    }
    if (frozenStreak >= 6) frozenSegments++;

    // 04b-6 Row 6: Chest angular acceleration sign changes <= 1 in every inter-hit interval
    const hitIntervals = [
      [30, 36],
      [36, 42],
      [42, 48],
      [48, 54],
      [54, 66],
    ];
    const chestJerkRes = hitIntervals.map(([a, b]) => {
      let lastSign = 0;
      let changes = 0;
      for (let t = a; t < b - 1; t++) {
        const diff = chestOm[t + 1] - chestOm[t];
        const s = Math.abs(diff) < 1e-3 ? 0 : Math.sign(diff);
        if (s !== 0) {
          if (lastSign !== 0 && s !== lastSign) changes++;
          lastSign = s;
        }
      }
      return { label: `${a}-${b}`, changes };
    });

    // 04b-6 Section 3: Total |yaw hips| rotated in 70..150 <= 45 deg
    // Measured from true incremental world-Y twist component `2 * atan2(dq.y, dq.w)` so sagittal
    // backflips passing +/-90 deg pitch do not suffer atan2(fwd.x, fwd.z) gimbal singularity spikes.
    let totalHipsYaw70_150 = 0;
    const _dqYaw = new THREE.Quaternion();
    const _qPrevInv = new THREE.Quaternion();
    for (let t = 70; t < 150; t++) {
      _qPrevInv.copy(samples[t].hipsQ).invert();
      _dqYaw.multiplyQuaternions(samples[t + 1].hipsQ, _qPrevInv);
      let dy = 2 * Math.atan2(_dqYaw.y, _dqYaw.w);
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      totalHipsYaw70_150 += Math.abs(THREE.MathUtils.radToDeg(dy));
    }

    const phongLoiChecks = [
      {
        name: 'Khoảng cách lưỡi→trục P trong [hit-1, hit+1] (30/36/42/48/54)',
        threshold: '≤ 0.35m',
        measured: sweepHits
          .map((h) => `h${h}=${hitDists[h].bestDist.toFixed(3)}m(@${hitDists[h].bestT})`)
          .join(', '),
        pass: sweepHits.every((h) => hitDists[h].bestDist <= 0.35),
      },
      {
        name: 'Hips đổi phía P sau mỗi cú lao 1–5',
        threshold: '5/5 cú',
        measured: `${oppositeCount}/5 (${dashDetails.join(', ')})`,
        pass: oppositeCount === 5,
      },
      {
        name: 'Khoảng cách ngang hips→P tại A, B, C, E',
        threshold: '≥ 1.60m',
        measured: stopDists.map((s) => `${s.label}=${s.dist.toFixed(3)}m`).join(', '),
        pass: stopDists.every((s) => s.dist >= 1.6),
      },
      {
        name: 'Tốc độ ngang lớn nhất của hips mỗi cú lao 1–5',
        threshold: '≥ 25.0 m/s',
        measured: dashMaxSpeeds.map((d) => `L${d.id}=${d.maxSpd.toFixed(1)}m/s`).join(', '),
        pass: dashMaxSpeeds.every((d) => d.maxSpd >= 25.0),
      },
      {
        name: 'Điểm dừng 31–33 & 37–39: tốc độ ngang hips ≤ 3 m/s trong ≥ 2 tick',
        threshold: '≤ 3.0 m/s (≥ 2 tick)',
        measured: stopSpeedRes
          .map(
            (r) =>
              `${r.label}:streak=${r.bestStreak}[${r.spds.map((v) => v.toFixed(2)).join(',')}]`
          )
          .join(' | '),
        pass: stopSpeedRes.every((r) => r.bestStreak >= 2),
      },
      {
        name: 'Hips cao hơn idle, đỉnh nhảy trong 58–63',
        threshold: '≥ 1.50m (tick 58–63)',
        measured: `+${peakJumpRise.toFixed(3)}m @ tick ${peakJumpTick}`,
        pass: peakJumpRise >= 1.5 && peakJumpTick >= 58 && peakJumpTick <= 63,
      },
      {
        name: 'Khoảng cách ngang hips lúc đỉnh nhảy tới P',
        threshold: '≤ 0.80m',
        measured: `${peakJumpDistToP.toFixed(3)}m`,
        pass: peakJumpDistToP <= 0.8,
      },
      {
        name: 'Hit 66: mũi kích hạ độ cao trong 5 tick trước 66',
        threshold: '≥ 2.50m',
        measured: `t${maxTipYPre66Tick}(${maxTipYPre66.toFixed(3)}m)->t66(${samples[66].tipW.y.toFixed(3)}m) = ${tipDropPre66.toFixed(3)}m`,
        pass: tipDropPre66 >= 2.5,
      },
      {
        name: 'Tick 66–68: mũi kích sát đất (y ≤ 0.10m) & cách P ≤ 1.20m',
        threshold: 'y ≤ 0.10m, dist ≤ 1.20m',
        measured: `maxY=${maxTipY66_68.toFixed(3)}m, maxDist=${maxTipDist66_68.toFixed(3)}m`,
        pass: maxTipY66_68 <= 0.10 && maxTipDist66_68 <= 1.2,
      },
      {
        name: 'Tick 68–80: góc cán kích so với phương thẳng đứng',
        threshold: '≤ 30.0°',
        measured: `max=${maxShaftAngleDeg68_80.toFixed(2)}°`,
        pass: maxShaftAngleDeg68_80 <= 30.0,
      },
      {
        name: 'Tick 54: hips thấp hơn idle',
        threshold: '≥ 0.45m',
        measured: `${hipsDrop54.toFixed(3)}m (idle=${idleHipsRefW.y.toFixed(3)}m, t54=${samples[54].hipsW.y.toFixed(3)}m)`,
        pass: hipsDrop54 >= 0.45,
      },
      {
        name: 'Hit 30 & 36: gối trước ≤ 110°, gối sau ≥ 155°, thân đổ trước ≥ 25°',
        threshold: 'đạt cả 2 hit',
        measured: `t30(f=${hit30Front.toFixed(1)}°,b=${hit30Back.toFixed(1)}°,lean=${hit30Lean.toFixed(1)}°) | t36(f=${hit36Front.toFixed(1)}°,b=${hit36Back.toFixed(1)}°,lean=${hit36Lean.toFixed(1)}°)`,
        pass: hit30Ok && hit36Ok,
      },
      {
        name: 'Tick 125–150: offset ngang và cao so với idle',
        threshold: '≤ 1.00cm',
        measured: `horiz=${(maxOffsetHoriz125_150 * 100).toFixed(3)}cm, vert=${(maxOffsetVert125_150 * 100).toFixed(3)}cm`,
        pass: maxOffsetHoriz125_150 <= 0.01 && maxOffsetVert125_150 <= 0.01,
      },
      {
        name: 'Tick 110–150: tốc độ hips',
        threshold: '≤ 6.0 m/s',
        measured: `max=${maxHipsSpeed110_150.toFixed(2)} m/s`,
        pass: maxHipsSpeed110_150 <= 6.0,
      },
      {
        name: 'Hai tay: lòng bàn tay cách trục cán mọi tick',
        threshold: `≤ ${((shaftR + 0.015) * 100).toFixed(2)}cm`,
        measured: `maxL=${(maxPalmLDist * 100).toFixed(2)}cm, maxR=${(maxPalmRDist * 100).toFixed(2)}cm`,
        pass: maxPalmLDist <= shaftR + 0.015 && maxPalmRDist <= shaftR + 0.015,
      },
      {
        name: 'Mũi kích không xuyên đất quá 5cm mọi tick',
        threshold: '≥ -0.050m',
        measured: `minTipY=${minTipYAll.toFixed(4)}m`,
        pass: minTipYAll >= -0.05,
      },
      {
        name: 'Xoắn thân (chest yaw vs hips) cực trị mỗi cú lao 1–5',
        threshold: '≥ 25.0°',
        measured: dashTwistRes.map((r) => `L${r.id}=${r.maxAbs.toFixed(1)}°`).join(', '),
        pass: dashTwistRes.every((r) => r.maxAbs >= 25.0),
      },
      {
        name: 'Trễ pha: tick đỉnh vận tốc góc chest trễ hơn hips (lao 1–4)',
        threshold: '1–3 tick',
        measured: lagRes.map((r) => `L${r.id}:${r.tHips}→${r.tChest}(+${r.lag})`).join(', '),
        pass: lagRes.every((r) => r.lag >= 1 && r.lag <= 3),
      },
      {
        name: 'Góc quay trục cán kích trong [hit-4, hit] (30/36/42/48/54)',
        threshold: '≥ 60.0°',
        measured: shaftRotRes.map((r) => `h${r.h}=${r.deg.toFixed(1)}°`).join(', '),
        pass: shaftRotRes.every((r) => r.deg >= 60.0),
      },
      {
        name: 'Pitch chest thay đổi 62→66 (đòn bổ)',
        threshold: '≥ 70.0°',
        measured: `${samples[62].chestPitchDeg.toFixed(1)}°→${samples[66].chestPitchDeg.toFixed(1)}° (Δ=${chestPitchDelta62_66.toFixed(1)}°)`,
        pass: chestPitchDelta62_66 >= 70.0,
      },
      {
        name: 'Khoảng 0–80 không có đoạn ≥ 6 tick thân trên đơ (<20°/s) khi hips > 2m/s',
        threshold: '0 đoạn',
        measured: `${frozenSegments} đoạn (maxStreak=${maxFrozenStreak})`,
        pass: frozenSegments === 0,
      },
      {
        name: 'Độ giật: gia tốc góc chest đổi dấu ≤ 1 lần giữa hai hit',
        threshold: '≤ 1 lần/khoảng',
        measured: chestJerkRes.map((r) => `[${r.label}]=${r.changes}`).join(', '),
        pass: chestJerkRes.every((r) => r.changes <= 1),
      },
      {
        name: 'Bỏ xoay cuối chiêu: tổng |yaw hips| quay trong 70–150',
        threshold: '≤ 45.0°',
        measured: `${totalHipsYaw70_150.toFixed(2)}°`,
        pass: totalHipsYaw70_150 <= 45.0,
      },
    ];

    ctrl.dispose();
    model.dispose();
    return { idleChecks, runChecks, phongLoiChecks };
  } finally {
    await vite.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { idleChecks, runChecks, phongLoiChecks } = await measureAllAnimMetrics();
  const printGroup = (title, list) => {
    console.log(`\n=== ${title} ===`);
    for (const c of list) {
      console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.name} (${c.threshold}) -> ${c.measured}`);
    }
  };
  printGroup('1. IDLE POSTURE (WORLD SPACE)', idleChecks);
  printGroup('2. RUN STABILIZATION (WORLD SPACE)', runChecks);
  printGroup('3. PHONG LOI (WORLD SPACE, D=2.8m)', phongLoiChecks);

  const allPass = [...idleChecks, ...runChecks, ...phongLoiChecks].every((c) => c.pass);
  if (!allPass) {
    process.exitCode = 1;
  }
}
