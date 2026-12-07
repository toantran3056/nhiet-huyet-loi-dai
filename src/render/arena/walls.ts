import * as THREE from 'three';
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
  createEaveTileCapGeometry,
  mergeNormalized,
  sampleHipRoofEaveMedallionMatrices,
  transformGeometry,
} from './geometryUtils';

export interface WallsHandle {
  group: THREE.Group;
  dispose(): void;
}

interface WallSegmentSpec {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  pillarCount: number;
}

/**
 * Builds a single concave gable roof segment (for straight perimeter walls)
 * running along local X of length `len`, width `span` along Z.
 */
export function createWallGableRoofParts(
  len: number,
  span: number,
  height: number
): {
  roofGeo: THREE.BufferGeometry;
  fasciaGeo: THREE.BufferGeometry;
  ridgeGeo: THREE.BufferGeometry;
  snowGeo: THREE.BufferGeometry;
} {
  const segX = Math.max(4, Math.round(len / 2));
  const segZ = 6;
  const halfLen = len / 2;
  const halfSpan = span / 2;
  const thickness = 0.12;

  const buildHalfSlope = (sideSign: number, yOffset: number, tMax = 1, flip = false) => {
    const cols = segX + 1;
    const rows = segZ + 1;
    const pos = new Float32Array(cols * rows * 3);
    const uv = new Float32Array(cols * rows * 2);
    const idx: number[] = [];

    for (let j = 0; j < rows; j++) {
      const t = (j / segZ) * tMax;
      const sag = Math.pow(1 - t, 1.7);
      const eaveLift = 0.08 * Math.pow(Math.max(0, (t - 0.55) / 0.45), 1.6);
      const y = height * sag + eaveLift + yOffset;
      const z = sideSign * t * halfSpan;

      for (let i = 0; i < cols; i++) {
        const u = i / segX;
        const x = -halfLen + u * len;
        const vIdx = j * cols + i;
        pos[vIdx * 3] = x;
        pos[vIdx * 3 + 1] = y;
        pos[vIdx * 3 + 2] = z;
        uv[vIdx * 2] = u * (len / 2.4);
        uv[vIdx * 2 + 1] = t * 1.1;
      }
    }

    for (let j = 0; j < segZ; j++) {
      for (let i = 0; i < segX; i++) {
        const a = j * cols + i;
        const b = a + 1;
        const c = (j + 1) * cols + i;
        const d = c + 1;
        const shouldFlip = (sideSign < 0) !== flip;
        if (!shouldFlip) {
          idx.push(a, c, b, b, c, d);
        } else {
          idx.push(a, b, c, b, d, c);
        }
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };

  const roofA = buildHalfSlope(1, 0, 1, false);
  const roofB = buildHalfSlope(-1, 0, 1, false);
  const roofGeo = mergeNormalized([roofA, roofB]);
  roofA.dispose();
  roofB.dispose();

  const sofA = buildHalfSlope(1, -thickness, 1, true);
  const sofB = buildHalfSlope(-1, -thickness, 1, true);
  const rimA = createBeveledBoxGeometry(len, thickness, 0.08, 0.02, 1);
  transformGeometry(rimA, { y: 0.08 - thickness * 0.5, z: halfSpan });
  const rimB = createBeveledBoxGeometry(len, thickness, 0.08, 0.02, 1);
  transformGeometry(rimB, { y: 0.08 - thickness * 0.5, z: -halfSpan });
  const fasciaGeo = mergeNormalized([sofA, sofB, rimA, rimB]);
  sofA.dispose();
  sofB.dispose();
  rimA.dispose();
  rimB.dispose();

  const ridgeBeam = new THREE.CylinderGeometry(0.065, 0.065, len + 0.1, 8);
  ridgeBeam.rotateZ(Math.PI / 2);
  ridgeBeam.translate(0, height + 0.03, 0);
  const ridgeGeo = ridgeBeam;

  const snowA = buildHalfSlope(1, 0.045, 0.45, false);
  const snowB = buildHalfSlope(-1, 0.045, 0.45, false);
  const snowGeo = mergeNormalized([snowA, snowB]);
  snowA.dispose();
  snowB.dispose();

  return { roofGeo, fasciaGeo, ridgeGeo, snowGeo };
}

/**
 * Builds the 4-sided low fortress walls with crimson lacquered pillars, curved tiled roofs,
 * instanced eave-end circular medallions, carved stone column plinths, snow blankets,
 * and 4 corner watch pavilions.
 */
export function createPerimeterWalls(textures: ArenaTextureSet): WallsHandle {
  const group = new THREE.Group();
  group.name = 'arena-walls';

  const stoneGeos: THREE.BufferGeometry[] = [];
  const plasterGeos: THREE.BufferGeometry[] = [];
  const crimsonGeos: THREE.BufferGeometry[] = [];
  const woodGeos: THREE.BufferGeometry[] = [];
  const roofGeos: THREE.BufferGeometry[] = [];
  const fasciaGeos: THREE.BufferGeometry[] = [];
  const ridgeGeos: THREE.BufferGeometry[] = [];
  const snowGeos: THREE.BufferGeometry[] = [];
  const goldGeos: THREE.BufferGeometry[] = [];

  const plinthMatrices: THREE.Matrix4[] = [];
  const eaveMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const wallCenter = 20.9;
  const cornerDist = 20.9;
  const segments: WallSegmentSpec[] = [
    // South wall wings flanking Tam Quan Gate
    { x1: -19.2, z1: wallCenter, x2: -5.2, z2: wallCenter, pillarCount: 4 },
    { x1: 5.2, z1: wallCenter, x2: 19.2, z2: wallCenter, pillarCount: 4 },
    // North wall wings flanking Main Hall
    { x1: -19.2, z1: -wallCenter, x2: -9.5, z2: -wallCenter, pillarCount: 3 },
    { x1: 9.5, z1: -wallCenter, x2: 19.2, z2: -wallCenter, pillarCount: 3 },
    // West & East continuous walls
    { x1: -wallCenter, z1: -19.2, x2: -wallCenter, z2: 19.2, pillarCount: 9 },
    { x1: wallCenter, z1: -19.2, x2: wallCenter, z2: 19.2, pillarCount: 9 },
  ];

  for (const seg of segments) {
    const dx = seg.x2 - seg.x1;
    const dz = seg.z2 - seg.z1;
    const len = Math.hypot(dx, dz);
    const angle = Math.atan2(-dz, dx);
    const cx = (seg.x1 + seg.x2) * 0.5;
    const cz = (seg.z1 + seg.z2) * 0.5;

    // Base plinth with ground-contact vertex AO
    const plinth = createBeveledBoxGeometry(len, 0.55, 1.15, 0.05, 1);
    applyBoxSideUVs(plinth, 2.0, false);
    applyVertexAO(plinth, (_x, y) => (y < -0.18 ? 0.72 : 0.98));
    transformGeometry(plinth, { x: cx, y: 0.275, z: cz, ry: angle });
    stoneGeos.push(plinth);

    // Plaster wall body: bottom ashlar stone wainscoting + ivory plaster + top cornice border
    const wall = createBeveledBoxGeometry(len - 0.1, 2.05, 0.72, 0.03, 1);
    applyBoxSideUVs(wall, 2.6, true);
    applyVertexAO(wall, (_x, y) => (y < -0.82 ? 0.80 : y > 0.82 ? 0.82 : 1.0));
    transformGeometry(wall, { x: cx, y: 0.55 + 1.025, z: cz, ry: angle });
    plasterGeos.push(wall);

    // Top timber lintel beam
    const lintel = createBeveledBoxGeometry(len, 0.2, 0.92, 0.03, 1);
    applyBoxSideUVs(lintel, 1.8, false);
    applyVertexAO(lintel, (_x, y) => (y > 0.05 ? 0.80 : 0.96));
    transformGeometry(lintel, { x: cx, y: 2.65, z: cz, ry: angle });
    woodGeos.push(lintel);

    // Crimson structural pillars along wall bays + carved stone column plinths
    for (let i = 0; i < seg.pillarCount; i++) {
      const f = seg.pillarCount > 1 ? i / (seg.pillarCount - 1) - 0.5 : 0;
      const localX = f * (len - 0.5);
      const px = cx + Math.cos(angle) * localX;
      const pz = cz - Math.sin(angle) * localX;

      const pillar = new THREE.CylinderGeometry(0.19, 0.21, 2.20, 12);
      transformGeometry(pillar, { x: px, y: 0.62 + 1.10, z: pz });
      crimsonGeos.push(pillar);

      dummy.position.set(px, 0.40, pz);
      dummy.rotation.set(0, angle, 0);
      dummy.scale.set(0.84, 0.88, 0.84);
      dummy.updateMatrix();
      plinthMatrices.push(dummy.matrix.clone());
    }

    // Curved overhanging tiled wall roof
    const wallRoofLen = len + 0.55;
    const wallRoofSpan = 2.25;
    const wallRoof = createWallGableRoofParts(wallRoofLen, wallRoofSpan, 0.85);
    transformGeometry(wallRoof.roofGeo, { x: cx, y: 2.75, z: cz, ry: angle });
    transformGeometry(wallRoof.fasciaGeo, { x: cx, y: 2.75, z: cz, ry: angle });
    transformGeometry(wallRoof.ridgeGeo, { x: cx, y: 2.75, z: cz, ry: angle });
    transformGeometry(wallRoof.snowGeo, { x: cx, y: 2.75, z: cz, ry: angle });
    roofGeos.push(wallRoof.roofGeo);
    fasciaGeos.push(wallRoof.fasciaGeo);
    ridgeGeos.push(wallRoof.ridgeGeo);
    snowGeos.push(wallRoof.snowGeo);

    // Eave-end circular medallions along both wall roof eaves
    const eaveCount = Math.max(4, Math.floor(wallRoofLen / 0.50));
    const halfSpan = wallRoofSpan * 0.5;
    for (const sideSign of [-1, 1]) {
      for (let i = 0; i < eaveCount; i++) {
        const localX = (-0.5 + (i + 0.5) / eaveCount) * (wallRoofLen - 0.35);
        const localZ = sideSign * halfSpan;
        const wx = cx + Math.cos(angle) * localX + Math.sin(angle) * localZ;
        const wz = cz - Math.sin(angle) * localX + Math.cos(angle) * localZ;
        dummy.position.set(wx, 2.75 + 0.055, wz);
        dummy.rotation.set(0.16, angle + (sideSign > 0 ? 0 : Math.PI), 0);
        dummy.scale.setScalar(0.82);
        dummy.updateMatrix();
        eaveMatrices.push(dummy.matrix.clone());
      }
    }
  }

  // 4 Corner Watch Pavilions (lầu góc) anchoring the courtyard corners
  const corners: Array<[number, number]> = [
    [-cornerDist, -cornerDist],
    [cornerDist, -cornerDist],
    [-cornerDist, cornerDist],
    [cornerDist, cornerDist],
  ];

  for (const [kx, kz] of corners) {
    const base1 = createBeveledBoxGeometry(3.8, 0.45, 3.8, 0.06, 2);
    applyBoxSideUVs(base1, 1.8, false);
    applyVertexAO(base1, (_x, y) => (y < -0.14 ? 0.72 : 0.96));
    transformGeometry(base1, { x: kx, y: 0.225, z: kz });
    stoneGeos.push(base1);

    const base2 = createBeveledBoxGeometry(3.3, 0.35, 3.3, 0.05, 2);
    applyBoxSideUVs(base2, 1.8, false);
    applyVertexAO(base2, (_x, y) => (y < -0.10 ? 0.76 : 0.98));
    transformGeometry(base2, { x: kx, y: 0.625, z: kz });
    stoneGeos.push(base2);

    // Core plaster kiosk wall
    const core = createBeveledBoxGeometry(2.45, 2.75, 2.45, 0.04, 1);
    applyBoxSideUVs(core, 2.45, true);
    applyVertexAO(core, (_x, y) => (y < -1.1 ? 0.78 : y > 1.1 ? 0.80 : 1.0));
    transformGeometry(core, { x: kx, y: 0.8 + 1.375, z: kz });
    plasterGeos.push(core);

    // 4 Crimson corner columns + stone column plinths
    const colOff = 1.32;
    const colSigns: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ];
    for (const [sx, sz] of colSigns) {
      const colX = kx + sx * colOff;
      const colZ = kz + sz * colOff;
      const col = new THREE.CylinderGeometry(0.18, 0.21, 2.65, 12);
      transformGeometry(col, { x: colX, y: 1.0 + 1.325, z: colZ });
      crimsonGeos.push(col);

      dummy.position.set(colX, 0.80, colZ);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.84, 0.86, 0.84);
      dummy.updateMatrix();
      plinthMatrices.push(dummy.matrix.clone());
    }

    // Eave timber collar
    const collar = createBeveledBoxGeometry(3.15, 0.24, 3.15, 0.03, 1);
    applyBoxSideUVs(collar, 1.8, false);
    applyVertexAO(collar, (_x, y) => (y > 0.06 ? 0.80 : 0.96));
    transformGeometry(collar, { x: kx, y: 3.62, z: kz });
    woodGeos.push(collar);

    // Sweeping curved hip roof with flying corners + snow cap
    const towerRoof = createCurvedHipRoofParts({
      width: 4.9,
      depth: 4.9,
      height: 1.55,
      eaveLift: 0.56,
      cornerFlare: 0.34,
      thickness: 0.14,
      includeSnow: true,
      includeRidges: true,
      segAlong: 10,
      segSlope: 8,
    });
    transformGeometry(towerRoof.roofGeo, { x: kx, y: 3.74, z: kz });
    transformGeometry(towerRoof.fasciaGeo, { x: kx, y: 3.74, z: kz });
    transformGeometry(towerRoof.ridgeGeo, { x: kx, y: 3.74, z: kz });
    roofGeos.push(towerRoof.roofGeo);
    fasciaGeos.push(towerRoof.fasciaGeo);
    ridgeGeos.push(towerRoof.ridgeGeo);
    if (towerRoof.snowGeo) {
      transformGeometry(towerRoof.snowGeo, { x: kx, y: 3.74, z: kz });
      snowGeos.push(towerRoof.snowGeo);
    }

    eaveMatrices.push(
      ...sampleHipRoofEaveMedallionMatrices({
        width: 4.9,
        depth: 4.9,
        height: 1.55,
        eaveLift: 0.56,
        cornerFlare: 0.34,
        originX: kx,
        originY: 3.74,
        originZ: kz,
        spacing: 0.52,
        scale: 0.92,
      })
    );

    // Golden lotus spire finial on corner tower apex
    const finialBase = new THREE.CylinderGeometry(0.18, 0.26, 0.18, 12);
    transformGeometry(finialBase, { x: kx, y: 5.36, z: kz });
    const finialOrb = new THREE.SphereGeometry(0.17, 12, 10);
    transformGeometry(finialOrb, { x: kx, y: 5.56, z: kz });
    const finialTip = new THREE.ConeGeometry(0.08, 0.32, 10);
    transformGeometry(finialTip, { x: kx, y: 5.82, z: kz });
    goldGeos.push(finialBase, finialOrb, finialTip);
  }

  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];

  const addBatch = (
    geos: THREE.BufferGeometry[],
    mat: THREE.Material,
    name: string,
    castShadow: boolean,
    withOutline = false
  ) => {
    if (geos.length === 0) return;
    const merged = mergeNormalized(geos);
    for (const g of geos) g.dispose();
    geometries.push(merged);
    materials.push(mat);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);

    if (withOutline) {
      const outline = createOutlineMesh(mesh, { thickness: 0.015 });
      geometries.push(outline.geometry);
      materials.push(outline.material as THREE.Material);
      group.add(outline);
    }
  };

  addBatch(
    stoneGeos,
    createSurfaceMaterial('stone', {
      color: PALETTE.stone,
      map: textures.carvedStone.map,
      normalMap: textures.carvedStone.normalMap,
      aoMap: textures.carvedStone.aoMap,
      vertexColors: true,
    }),
    'walls-stone',
    true
  );
  addBatch(
    plasterGeos,
    createSurfaceMaterial('plaster', {
      map: textures.plaster.map,
      normalMap: textures.plaster.normalMap,
      aoMap: textures.plaster.aoMap,
      vertexColors: true,
    }),
    'walls-plaster',
    true
  );
  addBatch(
    crimsonGeos,
    createSurfaceMaterial('crimsonWood', {
      map: textures.crimsonColumn.map,
      normalMap: textures.crimsonColumn.normalMap,
      aoMap: textures.crimsonColumn.aoMap,
    }),
    'walls-crimson',
    true
  );
  addBatch(
    woodGeos,
    createSurfaceMaterial('wood', {
      map: textures.wood.map,
      normalMap: textures.wood.normalMap,
      aoMap: textures.wood.aoMap,
      vertexColors: true,
    }),
    'walls-wood',
    true
  );
  addBatch(
    roofGeos,
    createSurfaceMaterial('roofTile', {
      map: textures.roofTile.map,
      normalMap: textures.roofTile.normalMap,
      aoMap: textures.roofTile.aoMap,
    }),
    'walls-roofs',
    true,
    true
  );
  addBatch(
    fasciaGeos,
    createSurfaceMaterial('crimsonLacquer', {
      color: PALETTE.roofFascia,
      rimStrength: 0.14,
    }),
    'walls-fascia',
    false
  );
  addBatch(
    ridgeGeos,
    createSurfaceMaterial('roofTile', {
      color: PALETTE.roofTileDark,
      normalScale: 0.65,
      rimStrength: 0.2,
    }),
    'walls-ridges',
    true
  );
  addBatch(
    snowGeos,
    createSurfaceMaterial('snow', {
      map: textures.snow.map,
      normalMap: textures.snow.normalMap,
    }),
    'walls-snow',
    false
  );
  addBatch(
    goldGeos,
    createSurfaceMaterial('gold', {}),
    'walls-gold',
    true
  );

  // Instanced carved stone column plinths (chân cột đá tảng)
  if (plinthMatrices.length > 0) {
    const plinthGeo = createColumnPlinthGeometry();
    const plinthMat = createSurfaceMaterial('stone', {
      color: PALETTE.stoneLight,
      vertexColors: true,
    });
    const plinthInst = new THREE.InstancedMesh(plinthGeo, plinthMat, plinthMatrices.length);
    plinthInst.name = 'walls-column-plinths';
    plinthInst.castShadow = false; // 09z perf: tiny wall decoration, shadow already comes from the wall it sits on
    plinthInst.receiveShadow = true;
    plinthMatrices.forEach((m, i) => plinthInst.setMatrixAt(i, m));
    plinthInst.instanceMatrix.needsUpdate = true;
    group.add(plinthInst);
    geometries.push(plinthGeo);
    materials.push(plinthMat);
  }

  // Instanced embossed circular roof-end medallions (đầu ngói tròn)
  if (eaveMatrices.length > 0) {
    const eaveGeo = createEaveTileCapGeometry();
    const eaveMat = createSurfaceMaterial('eaveTile', {
      map: textures.eaveTile.map,
      normalMap: textures.eaveTile.normalMap,
      aoMap: textures.eaveTile.aoMap,
    });
    const eaveInst = new THREE.InstancedMesh(eaveGeo, eaveMat, eaveMatrices.length);
    eaveInst.name = 'walls-eave-medallions';
    eaveInst.castShadow = false; // 09z perf: decoration, shadowed by the wall behind it
    eaveInst.receiveShadow = true;
    eaveMatrices.forEach((m, i) => eaveInst.setMatrixAt(i, m));
    eaveInst.instanceMatrix.needsUpdate = true;
    group.add(eaveInst);
    geometries.push(eaveGeo);
    materials.push(eaveMat);
  }

  return {
    group,
    dispose(): void {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
