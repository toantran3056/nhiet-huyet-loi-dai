import * as THREE from 'three';
import { ARENA_PROP_POSITIONS } from '../../sim/config';
import { PALETTE } from '../palette';
import {
  ArenaTextureSet,
  createOutlineMesh,
  createSurfaceMaterial,
} from '../materials';
import {
  applyBoxSideUVs,
  applyVertexAO,
  createBeveledBoxGeometry,
  createColumnPlinthGeometry,
  createCurvedHipRoofParts,
  createDougongClusterGeometry,
  createEaveTileCapGeometry,
  mergeNormalized,
  sampleHipRoofEaveMedallionMatrices,
  transformGeometry,
} from './geometryUtils';

export interface BuildingsHandle {
  group: THREE.Group;
  dispose(): void;
}

/**
 * Builds a single stylized soft chibi stone guardian lion centered at local origin
 * facing +Z, resting atop y=0.
 */
function createStylizedLionParts(mirrored: boolean): {
  stoneGeo: THREE.BufferGeometry;
  snowGeo: THREE.BufferGeometry;
} {
  const stoneParts: THREE.BufferGeometry[] = [];
  const snowParts: THREE.BufferGeometry[] = [];

  // Carved pedestal plinth (height 0.82m)
  const plinthBase = createBeveledBoxGeometry(1.12, 0.24, 1.28, 0.04, 2);
  applyBoxSideUVs(plinthBase, 1.2, false);
  transformGeometry(plinthBase, { y: 0.12 });
  const plinthMid = createBeveledBoxGeometry(0.92, 0.42, 1.08, 0.04, 2);
  applyBoxSideUVs(plinthMid, 1.2, false);
  transformGeometry(plinthMid, { y: 0.45 });
  const plinthCap = createBeveledBoxGeometry(1.04, 0.16, 1.20, 0.04, 2);
  applyBoxSideUVs(plinthCap, 1.2, false);
  transformGeometry(plinthCap, { y: 0.74 });
  stoneParts.push(plinthBase, plinthMid, plinthCap);

  const yBase = 0.82;

  const haunch = new THREE.SphereGeometry(0.36, 14, 12);
  transformGeometry(haunch, { y: yBase + 0.30, z: -0.14, sx: 1.05, sy: 0.92, sz: 1.15 });
  const chest = new THREE.SphereGeometry(0.34, 14, 12);
  transformGeometry(chest, { y: yBase + 0.48, z: 0.08, sx: 1.08, sy: 1.1, sz: 0.95 });
  stoneParts.push(haunch, chest);

  for (const side of [-1, 1]) {
    const leg = new THREE.CapsuleGeometry(0.11, 0.28, 6, 10);
    transformGeometry(leg, { x: side * 0.21, y: yBase + 0.25, z: 0.26, rx: 0.12 });
    const paw = new THREE.SphereGeometry(0.13, 10, 8);
    transformGeometry(paw, { x: side * 0.21, y: yBase + 0.08, z: 0.32, sy: 0.72, sz: 1.15 });
    stoneParts.push(leg, paw);
  }

  const orbSide = mirrored ? -1 : 1;
  const stoneOrb = new THREE.SphereGeometry(0.16, 12, 10);
  transformGeometry(stoneOrb, { x: orbSide * 0.16, y: yBase + 0.15, z: 0.42 });
  stoneParts.push(stoneOrb);

  const head = new THREE.SphereGeometry(0.32, 16, 14);
  transformGeometry(head, { y: yBase + 0.84, z: 0.18, sx: 1.06, sy: 0.96, sz: 1.02 });
  const snout = new THREE.SphereGeometry(0.17, 12, 10);
  transformGeometry(snout, { y: yBase + 0.77, z: 0.42, sx: 1.25, sy: 0.78, sz: 0.88 });
  const nose = new THREE.SphereGeometry(0.065, 10, 8);
  transformGeometry(nose, { y: yBase + 0.84, z: 0.54, sx: 1.2 });
  stoneParts.push(head, snout, nose);

  for (const side of [-1, 1]) {
    const brow = new THREE.SphereGeometry(0.085, 10, 8);
    transformGeometry(brow, { x: side * 0.12, y: yBase + 0.94, z: 0.41, sx: 1.2, sy: 0.75 });
    const ear = new THREE.SphereGeometry(0.09, 10, 8);
    transformGeometry(ear, { x: side * 0.27, y: yBase + 0.98, z: 0.14, sx: 0.75, sy: 1.05 });
    stoneParts.push(brow, ear);
  }

  const curlCount = 9;
  for (let i = 0; i < curlCount; i++) {
    const angle = -Math.PI * 0.82 + (i / (curlCount - 1)) * Math.PI * 1.64;
    const cx = Math.sin(angle) * 0.31;
    const cy = yBase + 0.84 + Math.cos(angle) * 0.29;
    const cz = 0.04 - Math.abs(Math.sin(angle)) * 0.08;
    const curl = new THREE.SphereGeometry(0.095, 10, 8);
    transformGeometry(curl, { x: cx, y: cy, z: cz });
    stoneParts.push(curl);
  }

  const collar = new THREE.TorusGeometry(0.24, 0.035, 8, 16);
  transformGeometry(collar, { y: yBase + 0.62, z: 0.14, rx: Math.PI / 2 - 0.2 });
  const bell = new THREE.SphereGeometry(0.06, 10, 8);
  transformGeometry(bell, { y: yBase + 0.56, z: 0.36 });
  stoneParts.push(collar, bell);

  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, yBase + 0.22, -0.44),
    new THREE.Vector3(0, yBase + 0.52, -0.54),
    new THREE.Vector3(orbSide * 0.08, yBase + 0.72, -0.34),
  ]);
  const tail = new THREE.TubeGeometry(tailCurve, 10, 0.075, 8, false);
  const tailTip = new THREE.SphereGeometry(0.11, 10, 8);
  transformGeometry(tailTip, { x: orbSide * 0.08, y: yBase + 0.72, z: -0.34 });
  stoneParts.push(tail, tailTip);

  const headSnow = new THREE.SphereGeometry(0.26, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45);
  transformGeometry(headSnow, { y: yBase + 0.92, z: 0.16, sx: 1.05, sy: 0.72, sz: 1.0 });
  const backSnow = new THREE.SphereGeometry(0.22, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.45);
  transformGeometry(backSnow, { y: yBase + 0.46, z: -0.22, sx: 1.15, sy: 0.55, sz: 1.1 });
  snowParts.push(headSnow, backSnow);

  const stoneGeo = mergeNormalized(stoneParts);
  applyVertexAO(stoneGeo, (_x, y) => {
    if (y < 0.08) return 0.74;
    if (y > 0.22 && y < 0.66) return 0.88;
    if (y > yBase - 0.02 && y < yBase + 0.14) return 0.84;
    return 1.0;
  });

  const snowGeo = mergeNormalized(snowParts);
  for (const g of stoneParts) g.dispose();
  for (const g of snowParts) g.dispose();

  return { stoneGeo, snowGeo };
}

/**
 * Builds curved striped awning canvas geometry + gold-bordered scalloped valance skirt.
 */
function createStallAwningGeometries(): {
  awningGeo: THREE.BufferGeometry;
  snowGeo: THREE.BufferGeometry;
} {
  const width = 4.15;
  const depth = 2.45;
  const segX = 12;
  const segZ = 8;

  const cols = segX + 1;
  const rows = segZ + 1;
  const pos = new Float32Array(cols * rows * 3);
  const uv = new Float32Array(cols * rows * 2);
  const idx: number[] = [];

  for (let j = 0; j < rows; j++) {
    const t = j / segZ; // 0 = back, 1 = front
    const z = -depth * 0.5 + t * depth;
    const catenaryDip = -0.1 * Math.sin(t * Math.PI);
    const y = 2.85 - t * 0.65 + catenaryDip;
    for (let i = 0; i < cols; i++) {
      const u = i / segX;
      const x = -width * 0.5 + u * width;
      const vIdx = j * cols + i;
      pos[vIdx * 3] = x;
      pos[vIdx * 3 + 1] = y;
      pos[vIdx * 3 + 2] = z;
      uv[vIdx * 2] = u * 2.0;
      // Keep slope in v=[0.22..0.95] so gold border trim (v=[0.03..0.14]) sits strictly on valance skirt
      uv[vIdx * 2 + 1] = 0.22 + t * 0.73;
    }
  }

  for (let j = 0; j < segZ; j++) {
    for (let i = 0; i < segX; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = (j + 1) * cols + i;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }

  const slopeGeo = new THREE.BufferGeometry();
  slopeGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  slopeGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  slopeGeo.setIndex(idx);
  slopeGeo.computeVertexNormals();

  // Scalloped front valance drop mapped cleanly across the gold-embroidered trim band [0.02..0.20]
  const valCols = 25;
  const vPos = new Float32Array(valCols * 2 * 3);
  const vUv = new Float32Array(valCols * 2 * 2);
  const vIdx: number[] = [];
  for (let i = 0; i < valCols; i++) {
    const u = i / (valCols - 1);
    const x = -width * 0.5 + u * width;
    const scallop = 0.08 * Math.abs(Math.sin(u * Math.PI * 6));
    const topIdx = i;
    const botIdx = valCols + i;
    vPos[topIdx * 3] = x;
    vPos[topIdx * 3 + 1] = 2.20;
    vPos[topIdx * 3 + 2] = depth * 0.5;
    vUv[topIdx * 2] = u * 2.0;
    vUv[topIdx * 2 + 1] = 0.20;

    vPos[botIdx * 3] = x;
    vPos[botIdx * 3 + 1] = 1.94 - scallop;
    vPos[botIdx * 3 + 2] = depth * 0.5;
    vUv[botIdx * 2] = u * 2.0;
    vUv[botIdx * 2 + 1] = 0.02;
  }
  for (let i = 0; i < valCols - 1; i++) {
    const a = i;
    const b = i + 1;
    const c = valCols + i;
    const d = valCols + i + 1;
    vIdx.push(a, c, b, b, c, d);
  }
  const valanceGeo = new THREE.BufferGeometry();
  valanceGeo.setAttribute('position', new THREE.BufferAttribute(vPos, 3));
  valanceGeo.setAttribute('uv', new THREE.BufferAttribute(vUv, 2));
  valanceGeo.setIndex(vIdx);
  valanceGeo.computeVertexNormals();

  const awningGeo = mergeNormalized([slopeGeo, valanceGeo]);
  slopeGeo.dispose();
  valanceGeo.dispose();

  const snowGeo = new THREE.BoxGeometry(width * 0.88, 0.06, depth * 0.46, 6, 1, 4);
  const sp = snowGeo.getAttribute('position');
  for (let k = 0; k < sp.count; k++) {
    const px = sp.getX(k);
    const py = sp.getY(k);
    const pz = sp.getZ(k);
    const edgeRound =
      Math.cos((px / (width * 0.48)) * Math.PI * 0.4) *
      Math.cos((pz / (depth * 0.25)) * Math.PI * 0.4);
    const t = (pz + depth * 0.23) / depth;
    const baseY = 2.84 - t * 0.56;
    sp.setY(k, baseY + (py > 0 ? 0.06 * Math.max(0.15, edgeRound) : -0.01));
    sp.setZ(k, pz - depth * 0.22);
  }
  snowGeo.computeVertexNormals();

  return { awningGeo, snowGeo };
}

/**
 * Builds North Main Hall (2 tiers + steps + blank plaque + lattice windows + palace doors),
 * South Tam Quan Gate, stylized Guardian Stone Lions, East/West Market Stalls,
 * plus InstancedMesh architectural details (eave medallions, dougong brackets,
 * carved stone column plinths, and beveled step-nosing trim).
 */
export function createArenaBuildings(textures: ArenaTextureSet): BuildingsHandle {
  const group = new THREE.Group();
  group.name = 'arena-buildings';

  const stoneGeos: THREE.BufferGeometry[] = [];
  const plasterGeos: THREE.BufferGeometry[] = [];
  const crimsonColGeos: THREE.BufferGeometry[] = [];
  const lacquerGeos: THREE.BufferGeometry[] = [];
  const doorGeos: THREE.BufferGeometry[] = [];
  const woodGeos: THREE.BufferGeometry[] = [];
  const roofGeos: THREE.BufferGeometry[] = [];
  const fasciaGeos: THREE.BufferGeometry[] = [];
  const ridgeGeos: THREE.BufferGeometry[] = [];
  const snowGeos: THREE.BufferGeometry[] = [];
  const goldGeos: THREE.BufferGeometry[] = [];
  const windowGeos: THREE.BufferGeometry[] = [];

  const plinthMatrices: THREE.Matrix4[] = [];
  const dougongMatrices: THREE.Matrix4[] = [];
  const eaveMatrices: THREE.Matrix4[] = [];
  const stepTrimMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  // =========================================================================
  // 1. NORTH MAIN HALL (Điện Chính 2 tầng mái cong, bậc thềm, biển hiệu trống)
  // =========================================================================
  const hallZ = -26.8;

  const terraceLower = createBeveledBoxGeometry(19.0, 0.65, 10.6, 0.06, 2);
  applyBoxSideUVs(terraceLower, 2.2, false);
  applyVertexAO(terraceLower, (_x, y) => (y < -0.20 ? 0.72 : 0.98));
  transformGeometry(terraceLower, { x: 0, y: 0.325, z: hallZ + 0.4 });

  const terraceUpper = createBeveledBoxGeometry(17.8, 0.55, 9.4, 0.06, 2);
  applyBoxSideUVs(terraceUpper, 2.2, false);
  applyVertexAO(terraceUpper, (_x, y) => (y < -0.16 ? 0.74 : 0.98));
  transformGeometry(terraceUpper, { x: 0, y: 0.65 + 0.275, z: hallZ + 0.2 });
  stoneGeos.push(terraceLower, terraceUpper);

  // Terrace front cornice border trim flanking staircase (InstancedMesh)
  for (const side of [-1, 1]) {
    for (let k = 0; k < 5; k++) {
      const tx = side * (4.4 + k * 1.15);
      dummy.position.set(tx, 1.20, hallZ + 4.86);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1.06, 1.0, 1.0);
      dummy.updateMatrix();
      stepTrimMatrices.push(dummy.matrix.clone());

      dummy.position.set(tx, 0.65, hallZ + 5.66);
      dummy.scale.set(1.06, 1.0, 1.0);
      dummy.updateMatrix();
      stepTrimMatrices.push(dummy.matrix.clone());
    }
  }

  // Grand central staircase descending onto North edge of courtyard (z = -21.5 .. -19.6)
  const stairSteps = 6;
  const stairWidth = 7.4;
  for (let i = 0; i < stairSteps; i++) {
    const frac = i / stairSteps;
    const stepH = 1.2 / stairSteps;
    const stepY = (i + 0.5) * stepH;
    const stepZ = -19.75 - frac * 1.95;
    const stepD = 0.44 + (stairSteps - 1 - i) * 0.02;
    const step = createBeveledBoxGeometry(stairWidth, stepH + 0.02, stepD, 0.025, 1);
    applyBoxSideUVs(step, 1.6, false);
    applyVertexAO(step, (_x, y, z) => (y < 0 ? 0.78 : z < 0 ? 0.84 : 1.0));
    transformGeometry(step, { x: 0, y: stepY, z: stepZ });
    stoneGeos.push(step);

    // Viền bậc thềm: crisp overhanging stone nosing coping slabs along each tread
    const noseSegments = 6;
    const segW = stairWidth / noseSegments;
    for (let s = 0; s < noseSegments; s++) {
      const nx = -stairWidth * 0.5 + (s + 0.5) * segW;
      dummy.position.set(nx, (i + 1) * stepH - 0.015, stepZ + stepD * 0.5 - 0.05);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(segW * 0.96, 0.78, 0.72);
      dummy.updateMatrix();
      stepTrimMatrices.push(dummy.matrix.clone());
    }
  }

  for (const side of [-1, 1]) {
    const cheekX = side * (stairWidth * 0.5 + 0.28);
    const cheek = createBeveledBoxGeometry(0.48, 0.62, 2.35, 0.04, 2);
    applyBoxSideUVs(cheek, 1.4, false);
    applyVertexAO(cheek, (_x, y) => (y < -0.18 ? 0.74 : 0.98));
    transformGeometry(cheek, { x: cheekX, y: 0.62, z: -20.75, rx: 0.42 });
    stoneGeos.push(cheek);

    const endPost = createBeveledBoxGeometry(0.56, 0.92, 0.56, 0.05, 2);
    applyBoxSideUVs(endPost, 1.2, false);
    applyVertexAO(endPost, (_x, y) => (y < -0.32 ? 0.72 : 0.98));
    transformGeometry(endPost, { x: cheekX, y: 0.46, z: -19.65 });
    const endCap = new THREE.SphereGeometry(0.22, 12, 10);
    transformGeometry(endCap, { x: cheekX, y: 1.02, z: -19.65 });
    stoneGeos.push(endPost, endCap);

    for (let p = 0; p < 3; p++) {
      const rx = side * (4.8 + p * 2.05);
      const rPost = createBeveledBoxGeometry(0.32, 0.85, 0.32, 0.04, 1);
      applyBoxSideUVs(rPost, 1.0, false);
      applyVertexAO(rPost, (_x, y) => (y < -0.28 ? 0.75 : 0.98));
      transformGeometry(rPost, { x: rx, y: 1.2 + 0.425, z: -21.65 });
      const rOrb = new THREE.SphereGeometry(0.14, 10, 8);
      transformGeometry(rOrb, { x: rx, y: 2.12, z: -21.65 });
      stoneGeos.push(rPost, rOrb);
    }
    const railBeam = createBeveledBoxGeometry(4.4, 0.16, 0.22, 0.03, 1);
    applyBoxSideUVs(railBeam, 1.4, false);
    transformGeometry(railBeam, { x: side * 6.85, y: 1.72, z: -21.65 });
    stoneGeos.push(railBeam);
  }

  // Hall Tier 1 (y = 1.2 .. 4.8)
  const tier1Y = 1.2;
  const hallCore1 = createBeveledBoxGeometry(13.6, 3.55, 6.8, 0.04, 1);
  applyBoxSideUVs(hallCore1, 3.0, true);
  applyVertexAO(hallCore1, (_x, y) => (y < -1.35 ? 0.76 : y > 1.35 ? 0.78 : 1.0));
  transformGeometry(hallCore1, { x: 0, y: tier1Y + 1.775, z: hallZ });
  plasterGeos.push(hallCore1);

  const doorFrame = createBeveledBoxGeometry(3.4, 2.75, 0.26, 0.03, 1);
  applyBoxSideUVs(doorFrame, 1.6, false);
  transformGeometry(doorFrame, { x: 0, y: tier1Y + 1.375, z: hallZ + 3.42 });
  woodGeos.push(doorFrame);

  // Double palace door with raised studs & brass knockers (box UVs map [0..1] per face)
  const mainDoorPanel = new THREE.BoxGeometry(2.8, 2.45, 0.18);
  transformGeometry(mainDoorPanel, { x: 0, y: tier1Y + 1.25, z: hallZ + 3.48 });
  doorGeos.push(mainDoorPanel);

  // Interlocking geometric lattice windows (song cửa chấn song / ô vuông lồng)
  for (const side of [-1, 1]) {
    for (const wx of [3.55, 5.45]) {
      const wFrame = createBeveledBoxGeometry(1.45, 1.95, 0.2, 0.025, 1);
      applyBoxSideUVs(wFrame, 1.2, false);
      transformGeometry(wFrame, { x: side * wx, y: tier1Y + 1.9, z: hallZ + 3.42 });
      woodGeos.push(wFrame);

      const wGlow = new THREE.BoxGeometry(1.18, 1.66, 0.12);
      transformGeometry(wGlow, { x: side * wx, y: tier1Y + 1.9, z: hallZ + 3.48 });
      windowGeos.push(wGlow);
    }
  }

  // Tier 1 Crimson Columns + carved stone column plinths + Dougong brackets
  const frontColXs = [-7.3, -4.6, -2.15, 2.15, 4.6, 7.3];
  for (const cx of frontColXs) {
    for (const cz of [hallZ + 3.85, hallZ - 3.85]) {
      dummy.position.set(cx, tier1Y, cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1.0, 1.0, 1.0);
      dummy.updateMatrix();
      plinthMatrices.push(dummy.matrix.clone());

      const col = new THREE.CylinderGeometry(0.21, 0.24, 3.41, 14);
      transformGeometry(col, { x: cx, y: tier1Y + 0.26 + 1.705, z: cz });
      crimsonColGeos.push(col);
    }
  }
  for (const cx of [-7.3, 7.3]) {
    for (const cz of [hallZ - 1.3, hallZ + 1.3]) {
      dummy.position.set(cx, tier1Y, cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1.0, 1.0, 1.0);
      dummy.updateMatrix();
      plinthMatrices.push(dummy.matrix.clone());

      const col = new THREE.CylinderGeometry(0.21, 0.24, 3.41, 14);
      transformGeometry(col, { x: cx, y: tier1Y + 0.26 + 1.705, z: cz });
      crimsonColGeos.push(col);

      // Side veranda Dougong brackets
      dummy.position.set(cx, tier1Y + 3.30, cz);
      dummy.rotation.set(0, Math.PI / 2, 0);
      dummy.scale.setScalar(1.0);
      dummy.updateMatrix();
      dougongMatrices.push(dummy.matrix.clone());
    }
  }

  // Front veranda Dougong bracket series under Main Hall Tier 1 eaves
  for (const dx of [-7.3, -5.95, -4.6, -3.37, -2.15, 0, 2.15, 3.37, 4.6, 5.95, 7.3]) {
    dummy.position.set(dx, tier1Y + 3.30, hallZ + 3.85);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1.02);
    dummy.updateMatrix();
    dougongMatrices.push(dummy.matrix.clone());
  }

  const hallCollar1 = createBeveledBoxGeometry(15.4, 0.32, 8.2, 0.04, 1);
  applyBoxSideUVs(hallCollar1, 2.0, false);
  applyVertexAO(hallCollar1, (_x, y) => (y > 0.08 ? 0.78 : 0.96));
  transformGeometry(hallCollar1, { x: 0, y: tier1Y + 3.65, z: hallZ });
  woodGeos.push(hallCollar1);

  const hallRoof1 = createCurvedHipRoofParts({
    width: 18.4,
    depth: 11.2,
    height: 2.15,
    eaveLift: 0.82,
    cornerFlare: 0.56,
    thickness: 0.18,
    uvScale: 2.2,
    includeSnow: true,
    includeRidges: true,
    segAlong: 18,
    segSlope: 10,
  });
  const roof1Y = tier1Y + 3.72;
  transformGeometry(hallRoof1.roofGeo, { x: 0, y: roof1Y, z: hallZ });
  transformGeometry(hallRoof1.fasciaGeo, { x: 0, y: roof1Y, z: hallZ });
  transformGeometry(hallRoof1.ridgeGeo, { x: 0, y: roof1Y, z: hallZ });
  roofGeos.push(hallRoof1.roofGeo);
  fasciaGeos.push(hallRoof1.fasciaGeo);
  ridgeGeos.push(hallRoof1.ridgeGeo);
  if (hallRoof1.snowGeo) {
    transformGeometry(hallRoof1.snowGeo, { x: 0, y: roof1Y, z: hallZ });
    snowGeos.push(hallRoof1.snowGeo);
  }
  eaveMatrices.push(
    ...sampleHipRoofEaveMedallionMatrices({
      width: 18.4,
      depth: 11.2,
      height: 2.15,
      eaveLift: 0.82,
      cornerFlare: 0.56,
      originX: 0,
      originY: roof1Y,
      originZ: hallZ,
      spacing: 0.50,
      scale: 1.05,
      sides: ['front', 'left', 'right'],
    })
  );

  // Hall Tier 2
  const tier2Y = roof1Y + 1.05;
  const hallCore2 = createBeveledBoxGeometry(9.6, 2.75, 5.2, 0.04, 1);
  applyBoxSideUVs(hallCore2, 2.8, true);
  applyVertexAO(hallCore2, (_x, y) => (y < -1.05 ? 0.78 : y > 1.05 ? 0.80 : 1.0));
  transformGeometry(hallCore2, { x: 0, y: tier2Y + 1.375, z: hallZ });
  plasterGeos.push(hallCore2);

  for (const wx of [-3.1, 0, 3.1]) {
    const wFrame2 = createBeveledBoxGeometry(2.1, 1.35, 0.18, 0.025, 1);
    applyBoxSideUVs(wFrame2, 1.2, false);
    transformGeometry(wFrame2, { x: wx, y: tier2Y + 1.65, z: hallZ + 2.62 });
    woodGeos.push(wFrame2);

    const wGlow2 = new THREE.BoxGeometry(1.78, 1.08, 0.12);
    transformGeometry(wGlow2, { x: wx, y: tier2Y + 1.65, z: hallZ + 2.68 });
    windowGeos.push(wGlow2);
  }

  for (const cx of [-5.0, -2.5, 2.5, 5.0]) {
    for (const cz of [hallZ + 2.85, hallZ - 2.85]) {
      dummy.position.set(cx, tier2Y, cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.86, 0.86, 0.86);
      dummy.updateMatrix();
      plinthMatrices.push(dummy.matrix.clone());

      const col2 = new THREE.CylinderGeometry(0.18, 0.21, 2.54, 12);
      transformGeometry(col2, { x: cx, y: tier2Y + 0.22 + 1.27, z: cz });
      crimsonColGeos.push(col2);
    }
  }

  for (const dx of [-5.0, -2.5, 0, 2.5, 5.0]) {
    dummy.position.set(dx, tier2Y + 2.48, hallZ + 2.85);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(0.92);
    dummy.updateMatrix();
    dougongMatrices.push(dummy.matrix.clone());
  }

  const hallCollar2 = createBeveledBoxGeometry(10.8, 0.28, 6.2, 0.04, 1);
  applyBoxSideUVs(hallCollar2, 1.9, false);
  applyVertexAO(hallCollar2, (_x, y) => (y > 0.07 ? 0.78 : 0.96));
  transformGeometry(hallCollar2, { x: 0, y: tier2Y + 2.82, z: hallZ });
  woodGeos.push(hallCollar2);

  const hallRoof2 = createCurvedHipRoofParts({
    width: 13.8,
    depth: 8.8,
    height: 2.35,
    eaveLift: 0.92,
    cornerFlare: 0.62,
    thickness: 0.18,
    uvScale: 2.0,
    includeSnow: true,
    includeRidges: true,
    segAlong: 16,
    segSlope: 10,
  });
  const roof2Y = tier2Y + 2.9;
  transformGeometry(hallRoof2.roofGeo, { x: 0, y: roof2Y, z: hallZ });
  transformGeometry(hallRoof2.fasciaGeo, { x: 0, y: roof2Y, z: hallZ });
  transformGeometry(hallRoof2.ridgeGeo, { x: 0, y: roof2Y, z: hallZ });
  roofGeos.push(hallRoof2.roofGeo);
  fasciaGeos.push(hallRoof2.fasciaGeo);
  ridgeGeos.push(hallRoof2.ridgeGeo);
  if (hallRoof2.snowGeo) {
    transformGeometry(hallRoof2.snowGeo, { x: 0, y: roof2Y, z: hallZ });
    snowGeos.push(hallRoof2.snowGeo);
  }
  eaveMatrices.push(
    ...sampleHipRoofEaveMedallionMatrices({
      width: 13.8,
      depth: 8.8,
      height: 2.35,
      eaveLift: 0.92,
      cornerFlare: 0.62,
      originX: 0,
      originY: roof2Y,
      originZ: hallZ,
      spacing: 0.50,
      scale: 1.0,
      sides: ['front', 'left', 'right'],
    })
  );

  // Ornate golden ridge end finials + central roof pearl on Tier 2
  const mainRidgeHalf = (13.8 - 8.8) * 0.5;
  const ridgeTopY = roof2Y + 2.35;
  for (const side of [-1, 1]) {
    const fin = new THREE.ConeGeometry(0.22, 0.72, 8);
    transformGeometry(fin, {
      x: side * (mainRidgeHalf + 0.2),
      y: ridgeTopY + 0.56,
      z: hallZ,
      rz: -side * 0.35,
    });
    const finOrb = new THREE.SphereGeometry(0.17, 10, 8);
    transformGeometry(finOrb, {
      x: side * (mainRidgeHalf + 0.18),
      y: ridgeTopY + 0.25,
      z: hallZ,
    });
    goldGeos.push(fin, finOrb);
  }
  const centerJewel = new THREE.SphereGeometry(0.24, 12, 10);
  transformGeometry(centerJewel, { x: 0, y: ridgeTopY + 0.28, z: hallZ });
  goldGeos.push(centerJewel);

  // Blank Gold-Framed Signboard (biển hiệu trống chữ)
  const plaqueW = 3.8;
  const plaqueH = 1.45;
  const plaqueFrameGeo = createBeveledBoxGeometry(plaqueW + 0.24, plaqueH + 0.24, 0.22, 0.04, 2);
  transformGeometry(plaqueFrameGeo, {
    x: 0,
    y: tier2Y + 1.52,
    z: hallZ + 3.05,
    rx: 0.14,
  });
  goldGeos.push(plaqueFrameGeo);

  const plaqueFaceGeo = new THREE.PlaneGeometry(plaqueW, plaqueH);
  transformGeometry(plaqueFaceGeo, {
    x: 0,
    y: tier2Y + 1.52,
    z: hallZ + 3.17,
    rx: 0.14,
  });
  const plaqueMat = createSurfaceMaterial('plaque', {
    map: textures.plaque.map,
    normalMap: textures.plaque.normalMap,
  });
  const plaqueMesh = new THREE.Mesh(plaqueFaceGeo, plaqueMat);
  plaqueMesh.name = 'main-hall-blank-plaque';
  group.add(plaqueMesh);

  // =========================================================================
  // 2. SOUTH THREE-ARCH GATE (Cổng Tam Quan) + Guardian Stone Lions
  // =========================================================================
  const gateZ = 21.1;

  const gateCols: Array<{ x: number; h: number }> = [
    { x: -5.1, h: 3.65 },
    { x: -1.85, h: 5.15 },
    { x: 1.85, h: 5.15 },
    { x: 5.1, h: 3.65 },
  ];

  for (const gc of gateCols) {
    const drum = new THREE.CylinderGeometry(0.36, 0.44, 0.48, 14);
    transformGeometry(drum, { x: gc.x, y: 0.24, z: gateZ });
    stoneGeos.push(drum);

    // Carved plinth collar atop drum
    dummy.position.set(gc.x, 0.44, gateZ);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1.12, 1.05, 1.12);
    dummy.updateMatrix();
    plinthMatrices.push(dummy.matrix.clone());

    const pillar = new THREE.CylinderGeometry(0.24, 0.27, gc.h - 0.16, 14);
    transformGeometry(pillar, { x: gc.x, y: 0.64 + (gc.h - 0.16) * 0.5, z: gateZ });
    crimsonColGeos.push(pillar);

    const stopBlock = createBeveledBoxGeometry(0.56, 0.52, 1.35, 0.04, 2);
    applyBoxSideUVs(stopBlock, 1.1, false);
    applyVertexAO(stopBlock, (_x, y) => (y < -0.18 ? 0.74 : 0.98));
    transformGeometry(stopBlock, { x: gc.x, y: 0.26, z: gateZ });
    stoneGeos.push(stopBlock);
  }

  const centerBeamLower = createBeveledBoxGeometry(3.85, 0.36, 0.58, 0.04, 1);
  applyBoxSideUVs(centerBeamLower, 1.6, false);
  transformGeometry(centerBeamLower, { x: 0, y: 4.35, z: gateZ });
  const centerBeamUpper = createBeveledBoxGeometry(4.3, 0.32, 0.72, 0.04, 1);
  applyBoxSideUVs(centerBeamUpper, 1.6, false);
  transformGeometry(centerBeamUpper, { x: 0, y: 5.45, z: gateZ });
  woodGeos.push(centerBeamLower, centerBeamUpper);

  const centerFrieze = createBeveledBoxGeometry(3.45, 0.68, 0.24, 0.03, 1);
  applyBoxSideUVs(centerFrieze, 1.4, false);
  transformGeometry(centerFrieze, { x: 0, y: 4.9, z: gateZ });
  lacquerGeos.push(centerFrieze);

  // Dougong brackets under South Gate center & side eaves
  for (const dx of [-1.85, -0.62, 0.62, 1.85]) {
    dummy.position.set(dx, 5.18, gateZ - 0.22);
    dummy.rotation.set(0, Math.PI, 0);
    dummy.scale.setScalar(0.95);
    dummy.updateMatrix();
    dougongMatrices.push(dummy.matrix.clone());
  }

  for (const side of [-1, 1]) {
    const sideX = side * 3.475;
    const sideBeam = createBeveledBoxGeometry(3.4, 0.28, 0.52, 0.03, 1);
    applyBoxSideUVs(sideBeam, 1.5, false);
    transformGeometry(sideBeam, { x: sideX, y: 3.65, z: gateZ });
    const sideBeam2 = createBeveledBoxGeometry(3.6, 0.24, 0.62, 0.03, 1);
    applyBoxSideUVs(sideBeam2, 1.5, false);
    transformGeometry(sideBeam2, { x: sideX, y: 4.08, z: gateZ });
    woodGeos.push(sideBeam, sideBeam2);

    const sideFrieze = createBeveledBoxGeometry(2.95, 0.36, 0.22, 0.02, 1);
    applyBoxSideUVs(sideFrieze, 1.2, false);
    transformGeometry(sideFrieze, { x: sideX, y: 3.86, z: gateZ });
    lacquerGeos.push(sideFrieze);

    for (const sx of [side * 5.1, side * 3.48]) {
      dummy.position.set(sx, 3.80, gateZ - 0.18);
      dummy.rotation.set(0, Math.PI, 0);
      dummy.scale.setScalar(0.84);
      dummy.updateMatrix();
      dougongMatrices.push(dummy.matrix.clone());
    }
  }

  const centerGateRoof = createCurvedHipRoofParts({
    width: 6.8,
    depth: 3.8,
    height: 1.75,
    eaveLift: 0.74,
    cornerFlare: 0.48,
    thickness: 0.16,
    includeSnow: true,
    includeRidges: true,
    segAlong: 14,
    segSlope: 8,
  });
  const centerRoofY = 5.62;
  transformGeometry(centerGateRoof.roofGeo, { x: 0, y: centerRoofY, z: gateZ });
  transformGeometry(centerGateRoof.fasciaGeo, { x: 0, y: centerRoofY, z: gateZ });
  transformGeometry(centerGateRoof.ridgeGeo, { x: 0, y: centerRoofY, z: gateZ });
  roofGeos.push(centerGateRoof.roofGeo);
  fasciaGeos.push(centerGateRoof.fasciaGeo);
  ridgeGeos.push(centerGateRoof.ridgeGeo);
  if (centerGateRoof.snowGeo) {
    transformGeometry(centerGateRoof.snowGeo, { x: 0, y: centerRoofY, z: gateZ });
    snowGeos.push(centerGateRoof.snowGeo);
  }
  eaveMatrices.push(
    ...sampleHipRoofEaveMedallionMatrices({
      width: 6.8,
      depth: 3.8,
      height: 1.75,
      eaveLift: 0.74,
      cornerFlare: 0.48,
      originX: 0,
      originY: centerRoofY,
      originZ: gateZ,
      spacing: 0.48,
      scale: 0.96,
      sides: ['back', 'left', 'right'],
    })
  );

  const gateRidgeHalf = (6.8 - 3.8) * 0.5;
  for (const side of [-1, 1]) {
    const fin = new THREE.ConeGeometry(0.16, 0.52, 8);
    transformGeometry(fin, {
      x: side * (gateRidgeHalf + 0.14),
      y: centerRoofY + 1.75 + 0.4,
      z: gateZ,
      rz: -side * 0.32,
    });
    goldGeos.push(fin);
  }
  const gateOrb = new THREE.SphereGeometry(0.18, 10, 8);
  transformGeometry(gateOrb, { x: 0, y: centerRoofY + 1.75 + 0.2, z: gateZ });
  goldGeos.push(gateOrb);

  for (const side of [-1, 1]) {
    const sideRoof = createCurvedHipRoofParts({
      width: 4.4,
      depth: 3.2,
      height: 1.15,
      eaveLift: 0.48,
      cornerFlare: 0.32,
      thickness: 0.14,
      includeSnow: true,
      includeRidges: true,
      segAlong: 10,
      segSlope: 7,
    });
    const sx = side * 3.65;
    const sy = 4.18;
    transformGeometry(sideRoof.roofGeo, { x: sx, y: sy, z: gateZ });
    transformGeometry(sideRoof.fasciaGeo, { x: sx, y: sy, z: gateZ });
    transformGeometry(sideRoof.ridgeGeo, { x: sx, y: sy, z: gateZ });
    roofGeos.push(sideRoof.roofGeo);
    fasciaGeos.push(sideRoof.fasciaGeo);
    ridgeGeos.push(sideRoof.ridgeGeo);
    if (sideRoof.snowGeo) {
      transformGeometry(sideRoof.snowGeo, { x: sx, y: sy, z: gateZ });
      snowGeos.push(sideRoof.snowGeo);
    }
    eaveMatrices.push(
      ...sampleHipRoofEaveMedallionMatrices({
        width: 4.4,
        depth: 3.2,
        height: 1.15,
        eaveLift: 0.48,
        cornerFlare: 0.32,
        originX: sx,
        originY: sy,
        originZ: gateZ,
        spacing: 0.48,
        scale: 0.88,
        sides: ['back', 'left', 'right'],
      })
    );
  }

  // Guardian Stone Lions flanking South Gate
  const [lionLeftPos, lionRightPos] = ARENA_PROP_POSITIONS.lions;
  const lionLeft = createStylizedLionParts(false);
  transformGeometry(lionLeft.stoneGeo, { x: lionLeftPos.x, y: 0, z: lionLeftPos.z, ry: lionLeftPos.ry });
  transformGeometry(lionLeft.snowGeo, { x: lionLeftPos.x, y: 0, z: lionLeftPos.z, ry: lionLeftPos.ry });

  const lionRight = createStylizedLionParts(true);
  transformGeometry(lionRight.stoneGeo, { x: lionRightPos.x, y: 0, z: lionRightPos.z, ry: lionRightPos.ry });
  transformGeometry(lionRight.snowGeo, { x: lionRightPos.x, y: 0, z: lionRightPos.z, ry: lionRightPos.ry });

  const lionsStoneGeo = mergeNormalized([lionLeft.stoneGeo, lionRight.stoneGeo]);
  const lionsSnowGeo = mergeNormalized([lionLeft.snowGeo, lionRight.snowGeo]);
  lionLeft.stoneGeo.dispose();
  lionLeft.snowGeo.dispose();
  lionRight.stoneGeo.dispose();
  lionRight.snowGeo.dispose();

  const staticResources: Array<{ dispose(): void }> = [plaqueFaceGeo, plaqueMat];

  const pushStaticBatch = (
    geos: THREE.BufferGeometry[],
    mat: THREE.Material,
    name: string,
    castShadow: boolean,
    withOutline = false
  ) => {
    if (geos.length === 0) return;
    const merged = mergeNormalized(geos);
    for (const g of geos) g.dispose();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    staticResources.push(merged, mat);

    if (withOutline) {
      const outline = createOutlineMesh(mesh, { thickness: 0.017 });
      group.add(outline);
      staticResources.push(outline.geometry, outline.material as THREE.Material);
    }
  };

  pushStaticBatch(
    stoneGeos,
    createSurfaceMaterial('stone', {
      color: PALETTE.stoneLight,
      map: textures.carvedStone.map,
      normalMap: textures.carvedStone.normalMap,
      aoMap: textures.carvedStone.aoMap,
      vertexColors: true,
    }),
    'buildings-stone',
    true
  );
  pushStaticBatch(
    plasterGeos,
    createSurfaceMaterial('plaster', {
      map: textures.plaster.map,
      normalMap: textures.plaster.normalMap,
      aoMap: textures.plaster.aoMap,
      vertexColors: true,
    }),
    'buildings-plaster',
    true
  );
  pushStaticBatch(
    crimsonColGeos,
    createSurfaceMaterial('crimsonWood', {
      map: textures.crimsonColumn.map,
      normalMap: textures.crimsonColumn.normalMap,
      aoMap: textures.crimsonColumn.aoMap,
    }),
    'buildings-crimson',
    true,
    true
  );
  pushStaticBatch(
    lacquerGeos,
    createSurfaceMaterial('crimsonLacquer', {
      map: textures.crimsonLacquer.map,
      normalMap: textures.crimsonLacquer.normalMap,
      aoMap: textures.crimsonLacquer.aoMap,
    }),
    'buildings-lacquer',
    true
  );
  pushStaticBatch(
    doorGeos,
    createSurfaceMaterial('door', {
      map: textures.door.map,
      normalMap: textures.door.normalMap,
      aoMap: textures.door.aoMap,
    }),
    'buildings-door',
    true
  );
  pushStaticBatch(
    woodGeos,
    createSurfaceMaterial('wood', {
      map: textures.wood.map,
      normalMap: textures.wood.normalMap,
      aoMap: textures.wood.aoMap,
      vertexColors: true,
    }),
    'buildings-wood',
    true
  );
  pushStaticBatch(
    roofGeos,
    createSurfaceMaterial('roofTile', {
      map: textures.roofTile.map,
      normalMap: textures.roofTile.normalMap,
      aoMap: textures.roofTile.aoMap,
    }),
    'buildings-roofs',
    true,
    true
  );
  pushStaticBatch(
    fasciaGeos,
    createSurfaceMaterial('crimsonLacquer', {
      color: PALETTE.roofFascia,
      rimStrength: 0.14,
    }),
    'buildings-fascia',
    false
  );
  pushStaticBatch(
    ridgeGeos,
    createSurfaceMaterial('roofTile', {
      color: PALETTE.roofTileDark,
      normalScale: 0.65,
      rimStrength: 0.2,
    }),
    'buildings-ridges',
    true
  );
  pushStaticBatch(
    snowGeos,
    createSurfaceMaterial('snow', {
      map: textures.snow.map,
      normalMap: textures.snow.normalMap,
    }),
    'buildings-snow',
    false
  );
  pushStaticBatch(
    goldGeos,
    createSurfaceMaterial('gold', {}),
    'buildings-gold',
    true
  );
  pushStaticBatch(
    windowGeos,
    createSurfaceMaterial('window', {
      map: textures.window.map,
      normalMap: textures.window.normalMap,
      aoMap: textures.window.aoMap,
      emissiveMap: textures.window.emissiveMap,
    }),
    'buildings-windows',
    false
  );

  // Guardian Stone Lions (merged pair with stone texture, vertex AO, outline & snow caps)
  const lionMat = createSurfaceMaterial('stone', {
    color: PALETTE.stoneLight,
    map: textures.carvedStone.map,
    normalMap: textures.carvedStone.normalMap,
    aoMap: textures.carvedStone.aoMap,
    vertexColors: true,
    rimStrength: 0.24,
  });
  const lionsMesh = new THREE.Mesh(lionsStoneGeo, lionMat);
  lionsMesh.name = 'south-guardian-lions';
  lionsMesh.castShadow = true;
  lionsMesh.receiveShadow = true;
  group.add(lionsMesh);
  const lionsOutline = createOutlineMesh(lionsMesh, { thickness: 0.015 });
  group.add(lionsOutline);

  const lionsSnowMat = createSurfaceMaterial('snow', {
    map: textures.snow.map,
    normalMap: textures.snow.normalMap,
  });
  const lionsSnowMesh = new THREE.Mesh(lionsSnowGeo, lionsSnowMat);
  lionsSnowMesh.name = 'south-guardian-lions-snow';
  lionsSnowMesh.receiveShadow = true;
  group.add(lionsSnowMesh);
  staticResources.push(
    lionsStoneGeo,
    lionMat,
    lionsOutline.geometry,
    lionsOutline.material as THREE.Material,
    lionsSnowGeo,
    lionsSnowMat
  );

  // =========================================================================
  // InstancedMesh Architectural Details (Requirement 4)
  // =========================================================================
  if (plinthMatrices.length > 0) {
    const plinthGeo = createColumnPlinthGeometry();
    const plinthMat = createSurfaceMaterial('stone', {
      color: PALETTE.stoneLight,
      vertexColors: true,
    });
    const plinthInst = new THREE.InstancedMesh(plinthGeo, plinthMat, plinthMatrices.length);
    plinthInst.name = 'buildings-column-plinths';
    plinthInst.castShadow = true;
    plinthInst.receiveShadow = true;
    plinthMatrices.forEach((m, i) => plinthInst.setMatrixAt(i, m));
    plinthInst.instanceMatrix.needsUpdate = true;
    group.add(plinthInst);
    staticResources.push(plinthGeo, plinthMat);
  }

  if (dougongMatrices.length > 0) {
    const dougongGeo = createDougongClusterGeometry();
    const dougongMat = createSurfaceMaterial('wood', {
      color: 0xd4a47e,
      vertexColors: true,
      specularStrength: 0.22,
    });
    const dougongInst = new THREE.InstancedMesh(dougongGeo, dougongMat, dougongMatrices.length);
    dougongInst.name = 'buildings-dougong-brackets';
    dougongInst.castShadow = true;
    dougongInst.receiveShadow = true;
    dougongMatrices.forEach((m, i) => dougongInst.setMatrixAt(i, m));
    dougongInst.instanceMatrix.needsUpdate = true;
    group.add(dougongInst);
    staticResources.push(dougongGeo, dougongMat);
  }

  if (eaveMatrices.length > 0) {
    const eaveGeo = createEaveTileCapGeometry();
    const eaveMat = createSurfaceMaterial('eaveTile', {
      map: textures.eaveTile.map,
      normalMap: textures.eaveTile.normalMap,
      aoMap: textures.eaveTile.aoMap,
    });
    const eaveInst = new THREE.InstancedMesh(eaveGeo, eaveMat, eaveMatrices.length);
    eaveInst.name = 'buildings-eave-medallions';
    eaveInst.castShadow = true;
    eaveInst.receiveShadow = true;
    eaveMatrices.forEach((m, i) => eaveInst.setMatrixAt(i, m));
    eaveInst.instanceMatrix.needsUpdate = true;
    group.add(eaveInst);
    staticResources.push(eaveGeo, eaveMat);
  }

  if (stepTrimMatrices.length > 0) {
    const trimGeo = createBeveledBoxGeometry(1.0, 0.08, 0.24, 0.02, 1);
    applyBoxSideUVs(trimGeo, 1.0, false);
    applyVertexAO(trimGeo, (_x, y) => (y < 0 ? 0.78 : 1.0));
    const trimMat = createSurfaceMaterial('stone', {
      color: PALETTE.stone,
      vertexColors: true,
    });
    const trimInst = new THREE.InstancedMesh(trimGeo, trimMat, stepTrimMatrices.length);
    trimInst.name = 'buildings-step-nosing-trim';
    trimInst.castShadow = true;
    trimInst.receiveShadow = true;
    stepTrimMatrices.forEach((m, i) => trimInst.setMatrixAt(i, m));
    trimInst.instanceMatrix.needsUpdate = true;
    group.add(trimInst);
    staticResources.push(trimGeo, trimMat);
  }

  // =========================================================================
  // 3. EAST & WEST MARKET STALLS (InstancedMesh, red-white striped awnings)
  // =========================================================================
  const stallTransforms: Array<{ x: number; z: number; ry: number }> = [
    { x: -18.0, z: -7.5, ry: Math.PI / 2 },
    { x: -18.0, z: 0.0, ry: Math.PI / 2 },
    { x: -18.0, z: 7.5, ry: Math.PI / 2 },
    { x: 18.0, z: -7.5, ry: -Math.PI / 2 },
    { x: 18.0, z: 0.0, ry: -Math.PI / 2 },
    { x: 18.0, z: 7.5, ry: -Math.PI / 2 },
  ];

  const stallWoodParts: THREE.BufferGeometry[] = [];
  for (const [px, pz, ph] of [
    [-1.85, -0.95, 2.85],
    [1.85, -0.95, 2.85],
    [-1.85, 0.95, 2.22],
    [1.85, 0.95, 2.22],
  ] as Array<[number, number, number]>) {
    const post = new THREE.CylinderGeometry(0.085, 0.095, ph, 10);
    transformGeometry(post, { x: px, y: ph * 0.5, z: pz });
    stallWoodParts.push(post);
  }
  const counter = createBeveledBoxGeometry(3.55, 0.85, 0.85, 0.03, 1);
  applyBoxSideUVs(counter, 1.5, false);
  transformGeometry(counter, { x: 0, y: 0.425, z: 0.55 });
  const roofBarFront = createBeveledBoxGeometry(4.05, 0.12, 0.12, 0.02, 1);
  applyBoxSideUVs(roofBarFront, 1.5, false);
  transformGeometry(roofBarFront, { x: 0, y: 2.24, z: 0.95 });
  const roofBarBack = createBeveledBoxGeometry(4.05, 0.12, 0.12, 0.02, 1);
  applyBoxSideUVs(roofBarBack, 1.5, false);
  transformGeometry(roofBarBack, { x: 0, y: 2.86, z: -0.95 });
  const crate1 = createBeveledBoxGeometry(0.65, 0.5, 0.55, 0.025, 1);
  applyBoxSideUVs(crate1, 0.8, false);
  transformGeometry(crate1, { x: -1.15, y: 0.25, z: -0.35, ry: 0.18 });
  const crate2 = createBeveledBoxGeometry(0.5, 0.42, 0.45, 0.025, 1);
  applyBoxSideUVs(crate2, 0.8, false);
  transformGeometry(crate2, { x: -1.12, y: 0.71, z: -0.35, ry: -0.12 });
  stallWoodParts.push(counter, roofBarFront, roofBarBack, crate1, crate2);

  const stallWoodGeo = mergeNormalized(stallWoodParts);
  for (const g of stallWoodParts) g.dispose();

  const propParts: THREE.BufferGeometry[] = [];
  for (const jx of [-0.55, -0.18, 0.65]) {
    const jar = new THREE.SphereGeometry(0.17, 10, 8);
    transformGeometry(jar, { x: jx, y: 1.01, z: 0.55, sx: 0.9, sy: 1.15, sz: 0.9 });
    const jarNeck = new THREE.CylinderGeometry(0.08, 0.11, 0.12, 10);
    transformGeometry(jarNeck, { x: jx, y: 1.18, z: 0.55 });
    propParts.push(jar, jarNeck);
  }
  const stallPropsGeo = mergeNormalized(propParts);
  for (const g of propParts) g.dispose();

  const { awningGeo: stallAwningGeo, snowGeo: stallSnowGeo } =
    createStallAwningGeometries();

  const stallWoodMat = createSurfaceMaterial('wood', {
    map: textures.wood.map,
    normalMap: textures.wood.normalMap,
    aoMap: textures.wood.aoMap,
  });
  const stallAwningMat = createSurfaceMaterial('awning', {
    map: textures.awning.map,
    normalMap: textures.awning.normalMap,
    aoMap: textures.awning.aoMap,
  });
  const stallSnowMat = createSurfaceMaterial('snow', {
    map: textures.snow.map,
    normalMap: textures.snow.normalMap,
  });
  const stallPropsMat = createSurfaceMaterial('gold', {});

  const count = stallTransforms.length;
  const woodInst = new THREE.InstancedMesh(stallWoodGeo, stallWoodMat, count);
  const awningInst = new THREE.InstancedMesh(stallAwningGeo, stallAwningMat, count);
  const snowInst = new THREE.InstancedMesh(stallSnowGeo, stallSnowMat, count);
  const propsInst = new THREE.InstancedMesh(stallPropsGeo, stallPropsMat, count);

  woodInst.name = 'market-stalls-wood';
  awningInst.name = 'market-stalls-awnings';
  snowInst.name = 'market-stalls-snow';
  propsInst.name = 'market-stalls-props';

  woodInst.castShadow = true;
  woodInst.receiveShadow = true;
  awningInst.castShadow = true;
  awningInst.receiveShadow = true;
  snowInst.receiveShadow = true;
  propsInst.castShadow = true;

  stallTransforms.forEach((tr, i) => {
    dummy.position.set(tr.x, 0, tr.z);
    dummy.rotation.set(0, tr.ry, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    woodInst.setMatrixAt(i, dummy.matrix);
    awningInst.setMatrixAt(i, dummy.matrix);
    snowInst.setMatrixAt(i, dummy.matrix);
    propsInst.setMatrixAt(i, dummy.matrix);
  });
  woodInst.instanceMatrix.needsUpdate = true;
  awningInst.instanceMatrix.needsUpdate = true;
  snowInst.instanceMatrix.needsUpdate = true;
  propsInst.instanceMatrix.needsUpdate = true;

  group.add(woodInst, awningInst, snowInst, propsInst);

  staticResources.push(
    stallWoodGeo,
    stallWoodMat,
    stallAwningGeo,
    stallAwningMat,
    stallSnowGeo,
    stallSnowMat,
    stallPropsGeo,
    stallPropsMat
  );

  return {
    group,
    dispose(): void {
      for (const r of staticResources) {
        r.dispose();
      }
    },
  };
}
