import * as THREE from 'three';
import { mergeNormalized, transformGeometry } from '../arena/geometryUtils';
import { setGeometryColor } from './geometry';
import {
  DEFAULT_SHAFT_RADIUS,
  GRIP_LEFT,
  GRIP_LEFT_LOCAL_Y,
  GRIP_RIGHT,
  GRIP_RIGHT_LOCAL_Y,
  updateRigShaftRadius,
  type CharacterRig,
} from './rig';
import type { CharacterTextureBundle, CharacterVariant } from './textures';

/**
 * Wing-plane / swing-plane alignment direction of `weapon-head.glb` in `weapon` local space.
 * The shaft axis is +Y (pommel at y=-0.64m to spear tip at y=+1.76m). The straight spear head
 * is symmetrical across the XY plane (`±X` gold flame wings, central ruby diamond facing `±Z`),
 * so "edge" refers to the symmetric wing plane: aligning `(-1, 0, 0)` with the strike edge hint
 * places the plane of both flame wings squarely in the attack swing plane (`mặt phẳng vung chém`).
 */
export const BLADE_EDGE_LOCAL = new THREE.Vector3(-1, 0, 0);

/** Scale multiplier for held Long Nguyệt Kích spearhead only (11a Part B; shaft & back weapons unchanged). */
export const HELD_SPEAR_HEAD_SCALE = 1.35;
const WEAPON_BASE_TIP_LOCAL_Y = 1.76;
const REAL_SPEAR_HEAD_HEIGHT = 0.6251;
/** Local Y landmarks along Long Nguyệt Kích (`weapon` bone local space, tip at ~+1.98m after 1.35x held head scale). */
export const WEAPON_TIP_LOCAL_Y = Number(
  (WEAPON_BASE_TIP_LOCAL_Y + REAL_SPEAR_HEAD_HEIGHT * (HELD_SPEAR_HEAD_SCALE - 1)).toFixed(2)
);
export const WEAPON_BLADE_BASE_LOCAL_Y = 1.15;
export const WEAPON_HEAD_CENTER_LOCAL_Y = 1.35;

export { GRIP_LEFT, GRIP_LEFT_LOCAL_Y, GRIP_RIGHT, GRIP_RIGHT_LOCAL_Y };

export function shouldShowBladeEdgeDebug(search?: string): boolean {
  const raw =
    search !== undefined
      ? search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  if (!raw) return false;
  const sp = new URLSearchParams(raw);
  return sp.get('edge') === '1' && sp.get('debug') !== '0';
}

export interface WeaponMeshAssets {
  readonly headGeometry: THREE.BufferGeometry;
  readonly headMaterial: THREE.MeshStandardMaterial;
  readonly pommelGeometry: THREE.BufferGeometry;
  readonly pommelMaterial: THREE.MeshStandardMaterial;
}

export interface LongNguyetKichHandle {
  readonly weaponGroup: THREE.Group;
  readonly weaponTip: THREE.Object3D;
  readonly headMaterial: THREE.MeshStandardMaterial;
  readonly shaftRadius: number;
  readonly meshes: THREE.Object3D[];
  readonly solidTriangles: number;
  readonly outlineTriangles: number;
  dispose(): void;
}

export interface BackWeaponArrayHandle {
  readonly backGroup: THREE.Group;
  readonly meshes: THREE.Object3D[];
  readonly solidTriangles: number;
  readonly outlineTriangles: number;
  dispose(): void;
}

interface WeaponHeadMetrics {
  readonly minY: number;
  readonly maxY: number;
  readonly socketBottomY: number;
  readonly height: number;
  readonly tipPosition: THREE.Vector3;
  readonly shaftCenterX: number;
  readonly shaftCenterZ: number;
  readonly shaftRadius: number;
  readonly shaftRedColor: THREE.Color;
  readonly goldColor: THREE.Color;
}

const TOTAL_WEAPON_HEIGHT = 2.40;
const WEAPON_TIP_Y = WEAPON_BASE_TIP_LOCAL_Y;
const WEAPON_BOTTOM_Y = WEAPON_TIP_Y - TOTAL_WEAPON_HEIGHT; // -0.64m
const BACK_HEAD_TARGET_HEIGHT = 0.45;
const BACK_SHAFT_LENGTH = 0.55;

const FALLBACK_SHAFT_RED_HEX = 0x6a191d;
const FALLBACK_GOLD_HEX = 0xc89b42;

function countGeoTriangles(geo: THREE.BufferGeometry): number {
  if (geo.index) return Math.round(geo.index.count / 3);
  const pos = geo.getAttribute('position');
  return pos ? Math.round(pos.count / 3) : 0;
}

/**
 * Reads pixel RGBA buffer from a Three.js texture in browser environments (returns null in headless Node).
 */
function extractTexturePixels(
  tex: THREE.Texture | null | undefined
): { data: Uint8ClampedArray; width: number; height: number; flipY: boolean } | null {
  if (!tex || !tex.image || typeof document === 'undefined') return null;
  const img = tex.image as { width?: number; height?: number };
  const w = img.width ?? 0;
  const h = img.height ?? 0;
  if (w <= 0 || h <= 0) return null;

  try {
    const size = Math.min(256, Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(tex.image as CanvasImageSource, 0, 0, size, size);
    const imgData = ctx.getImageData(0, 0, size, size);
    return { data: imgData.data, width: size, height: size, flipY: tex.flipY };
  } catch {
    return null;
  }
}

/**
 * Measures the optimized `weapon-head.glb` geometry directly (bounds, spear tip vertex,
 * short shaft center & cylinder radius) and samples cinnabar red & gold colors from its baseColor texture.
 */
function inspectWeaponHeadAsset(assets: WeaponMeshAssets): WeaponHeadMetrics {
  const geo = assets.headGeometry;
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  if (!pos || pos.count === 0) {
    return {
      minY: 0,
      maxY: 0.62,
      socketBottomY: 0,
      height: 0.62,
      tipPosition: new THREE.Vector3(0, 0.62, 0),
      shaftCenterX: 0,
      shaftCenterZ: 0,
      shaftRadius: DEFAULT_SHAFT_RADIUS,
      shaftRedColor: new THREE.Color(FALLBACK_SHAFT_RED_HEX),
      goldColor: new THREE.Color(FALLBACK_GOLD_HEX),
    };
  }

  let minY = Infinity;
  let maxY = -Infinity;
  let socketBottomY = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (Math.abs(x) < 0.045 && y < socketBottomY) {
      socketBottomY = y;
    }
  }
  if (!Number.isFinite(socketBottomY)) socketBottomY = minY;
  const height = Math.max(0.1, maxY - minY);

  // Locate extreme spear tip vertex
  let tipXSum = 0;
  let tipZSum = 0;
  let tipCount = 0;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) >= maxY - 0.004) {
      tipXSum += pos.getX(i);
      tipZSum += pos.getZ(i);
      tipCount++;
    }
  }
  const tipPosition = new THREE.Vector3(
    tipCount > 0 ? tipXSum / tipCount : 0,
    maxY,
    tipCount > 0 ? tipZSum / tipCount : 0
  );

  // Locate bottom central socket/shaft slice (above socket cut plane, below wings/gem flare)
  const sliceY0 = socketBottomY + 0.012;
  const sliceY1 = socketBottomY + 0.095;
  let sMinX = Infinity;
  let sMaxX = -Infinity;
  let sMinZ = Infinity;
  let sMaxZ = -Infinity;
  const shaftVerts: number[] = [];

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (y >= sliceY0 && y <= sliceY1 && Math.abs(x) < 0.045) {
      if (x < sMinX) sMinX = x;
      if (x > sMaxX) sMaxX = x;
      if (z < sMinZ) sMinZ = z;
      if (z > sMaxZ) sMaxZ = z;
      shaftVerts.push(i);
    }
  }

  const shaftCenterX = shaftVerts.length > 0 ? (sMinX + sMaxX) * 0.5 : 0;
  const shaftCenterZ = shaftVerts.length > 0 ? (sMinZ + sMaxZ) * 0.5 : 0;

  const texPixels = extractTexturePixels(assets.headMaterial.map);
  const redRadii: number[] = [];
  const allRadii: number[] = [];

  let redR = 0;
  let redG = 0;
  let redB = 0;
  let redN = 0;

  for (const idx of shaftVerts) {
    const dx = pos.getX(idx) - shaftCenterX;
    const dz = pos.getZ(idx) - shaftCenterZ;
    const r = Math.hypot(dx, dz);
    allRadii.push(r);

    if (texPixels && uv) {
      const u = Math.min(0.9999, Math.max(0, uv.getX(idx)));
      const rawV = Math.min(0.9999, Math.max(0, uv.getY(idx)));
      const v = texPixels.flipY ? 1 - rawV : rawV;
      const px = Math.floor(u * texPixels.width);
      const py = Math.floor(v * texPixels.height);
      const off = (py * texPixels.width + px) * 4;
      const pr = texPixels.data[off] ?? 0;
      const pg = texPixels.data[off + 1] ?? 0;
      const pb = texPixels.data[off + 2] ?? 0;
      if (pr > 90 && pg < 58 && pb < 45 && pr > pg * 1.8) {
        redR += pr;
        redG += pg;
        redB += pb;
        redN++;
        redRadii.push(r);
      }
    }
  }

  const targetRadii = redRadii.length >= 16 ? redRadii : allRadii;
  targetRadii.sort((a, b) => a - b);
  const percentile = redRadii.length >= 16 ? 0.5 : 0.45;
  const measuredRadius =
    targetRadii.length > 0
      ? targetRadii[Math.floor(targetRadii.length * percentile)]!
      : DEFAULT_SHAFT_RADIUS;
  const sliceRx = shaftVerts.length > 0 ? (sMaxX - sMinX) * 0.5 : 0;
  const sliceRz = shaftVerts.length > 0 ? (sMaxZ - sMinZ) * 0.5 : 0;
  const isThinCylindricalShaft =
    shaftVerts.length > 0 &&
    sliceRx <= 0.025 &&
    sliceRz <= 0.025 &&
    measuredRadius > 0.005 &&
    measuredRadius <= 0.025;
  // Straight spearhead has the shaft stub cut off below the wider socket collar (~0.040m x 0.027m),
  // so use DEFAULT_SHAFT_RADIUS (0.0204m) unless a thin cylindrical stub is explicitly supplied (e.g. unit test).
  const shaftRadius = isThinCylindricalShaft ? measuredRadius : DEFAULT_SHAFT_RADIUS;

  const shaftRedColor =
    redN >= 8
      ? new THREE.Color().setRGB(
          redR / (redN * 255),
          redG / (redN * 255),
          redB / (redN * 255),
          THREE.SRGBColorSpace
        )
      : new THREE.Color(FALLBACK_SHAFT_RED_HEX);

  // Sample gold flame-wing color
  let goldR = 0;
  let goldG = 0;
  let goldB = 0;
  let goldN = 0;
  if (texPixels && uv) {
    const gY0 = socketBottomY + 0.08;
    const gY1 = Math.min(maxY - 0.06, socketBottomY + 0.42);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < gY0 || y > gY1) continue;
      const u = Math.min(0.9999, Math.max(0, uv.getX(i)));
      const rawV = Math.min(0.9999, Math.max(0, uv.getY(i)));
      const v = texPixels.flipY ? 1 - rawV : rawV;
      const px = Math.floor(u * texPixels.width);
      const py = Math.floor(v * texPixels.height);
      const off = (py * texPixels.width + px) * 4;
      const pr = texPixels.data[off] ?? 0;
      const pg = texPixels.data[off + 1] ?? 0;
      const pb = texPixels.data[off + 2] ?? 0;
      if (pr > 130 && pg > 85 && pr - pb > 45) {
        goldR += pr;
        goldG += pg;
        goldB += pb;
        goldN++;
      }
    }
  }

  const goldColor =
    goldN >= 8
      ? new THREE.Color().setRGB(
          goldR / (goldN * 255),
          goldG / (goldN * 255),
          goldB / (goldN * 255),
          THREE.SRGBColorSpace
        )
      : new THREE.Color(FALLBACK_GOLD_HEX);

  return {
    minY,
    maxY,
    socketBottomY,
    height,
    tipPosition,
    shaftCenterX,
    shaftCenterZ,
    shaftRadius,
    shaftRedColor,
    goldColor,
  };
}

/**
 * Adds a sculpted chamfered gold band (`đai vàng`) with raised central ridge around a shaft at `yCenter`.
 */
function addGoldBand(
  parts: THREE.BufferGeometry[],
  yCenter: number,
  shaftRadius: number,
  bandHeight: number,
  colorHex = 0xffffff
): void {
  const hh = bandHeight * 0.5;
  const rIn = shaftRadius * 0.94;
  const rLip = shaftRadius + bandHeight * 0.14;
  const rMid = shaftRadius + bandHeight * 0.24;
  const profile = [
    new THREE.Vector2(rIn, -hh),
    new THREE.Vector2(rLip, -hh * 0.72),
    new THREE.Vector2(rLip, -hh * 0.30),
    new THREE.Vector2(rMid, 0),
    new THREE.Vector2(rLip, hh * 0.30),
    new THREE.Vector2(rLip, hh * 0.72),
    new THREE.Vector2(rIn, hh),
  ];
  const geo = new THREE.LatheGeometry(profile, 14);
  geo.translate(0, yCenter, 0);
  setGeometryColor(geo, colorHex);
  parts.push(geo);
}

/**
 * Adds 2 counter-winding 3D helical gold cords (`2 sợi tube xoắn ngược chiều`) forming a raised X-wrap pattern.
 */
function addXWrapSection(
  parts: THREE.BufferGeometry[],
  opts: {
    yStart: number;
    yEnd: number;
    shaftRadius: number;
    tubeRadius: number;
    turns: number;
    phaseOffset?: number;
    colorHex?: number;
  }
): void {
  const { yStart, yEnd, shaftRadius, tubeRadius, turns, phaseOffset = 0, colorHex = 0xffffff } =
    opts;
  const steps = Math.max(10, Math.round(Math.abs(turns) * 16));

  for (const dir of [1, -1] as const) {
    const pts: THREE.Vector3[] = [];
    // Slight radial stagger prevents coplanar Z-fighting at X intersections
    const rWrap = shaftRadius + tubeRadius * (dir > 0 ? 0.50 : 0.65);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const angle = phaseOffset + dir * t * Math.PI * 2 * turns;
      pts.push(
        new THREE.Vector3(
          Math.cos(angle) * rWrap,
          yStart + (yEnd - yStart) * t,
          Math.sin(angle) * rWrap
        )
      );
    }
    const cord = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), steps, tubeRadius, 5, false);
    setGeometryColor(cord, colorHex);
    parts.push(cord);
  }
}

/**
 * Creates a physical glossy red cinnabar lacquer shaft material (`clearcoat` glossy finish).
 */
function createLacquerShaftMaterial(
  sampledRed: THREE.Color,
  envMap: THREE.Texture
): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: sampledRed,
    metalness: 0.04,
    roughness: 0.48,
    clearcoat: 0.92,
    clearcoatRoughness: 0.14,
    envMap,
    envMapIntensity: 1.0,
  });
}

/**
 * Creates metallic gold material matched to the AI weapon mesh's bright illuminated gold tone.
 */
function createMatchedGoldMaterial(
  sampledGold: THREE.Color,
  envMap: THREE.Texture
): THREE.MeshStandardMaterial {
  // Lift sampled average (which includes crevice shadows) into sunlit gold specular range matching dragon heads
  const brightGold = sampledGold.clone().lerp(new THREE.Color(0xebc15a), 0.48);
  return new THREE.MeshStandardMaterial({
    color: brightGold,
    metalness: 0.88,
    roughness: 0.36,
    envMap,
    envMapIntensity: 1.22,
    vertexColors: true,
  });
}

/**
 * Enables selective HDR bloom strictly on the spearhead's central ruby gem via `emissiveMap`
 * while keeping `mat.emissive` at `0x000000` so `MatchPresenter` kẹp/hit flashes continue to work
 * across the full spearhead.
 */
export function applyWeaponHeadGemBloom(mat: THREE.MeshStandardMaterial): void {
  if (!mat.emissiveMap) return;
  mat.emissive.setHex(0x000000);
  mat.emissiveIntensity = 1.0;
  if (mat.userData.gemBloomPatched) return;
  mat.userData.gemBloomPatched = true;
  mat.customProgramCacheKey = () => 'hkgh-weapon-gem-bloom-v1';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `
#ifdef USE_EMISSIVEMAP
  vec4 gemEmissiveSample = texture2D( emissiveMap, vEmissiveMapUv );
  totalEmissiveRadiance += gemEmissiveSample.rgb * vec3(6.6, 1.15, 0.72);
#endif`
    );
  };
  mat.needsUpdate = true;
}

/**
 * Builds the 2.40m hero weapon **Long Nguyệt Kích** attached to `weapon` bone:
 * - Top ~26% (~0.62m): optimized straight flame-winged spear head `weapon-head.glb`
 *   (crimson spear tip + symmetric gold flame wings + glowing ruby gem + red socket)
 * - Middle ~61% (~1.48m): procedural crimson-red lacquer `MeshPhysicalMaterial` (clearcoat) shaft
 *   with raised 3D counter-winding X-pattern gold cords (`2 sợi xoắn ngược chiều`) and chamfered gold bands
 * - Bottom ~13% (~0.305m): sculpted gold neck collar + optimized `weapon-pommel.glb` (gold dragon head + silver spike)
 * - Total draw calls: 4 (`weapon-head`, `weapon-pommel`, `weapon-shaft`, `weapon-gold`)
 */
export interface CreateWeaponOptions {
  showEdgeDebug?: boolean;
}

function createBladeEdgeDebugArrow(): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  group.name = 'blade-edge-debug';

  const mat = new THREE.MeshBasicMaterial({
    color: 0x10ff66,
    toneMapped: false,
  });

  // Arrow starts on the left flame wing edge (-0.155, WEAPON_HEAD_CENTER_LOCAL_Y, 0) along BLADE_EDGE_LOCAL (-1, 0, 0)
  const dir = BLADE_EDGE_LOCAL.clone().normalize();
  const qRot = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

  const anchorGeo = new THREE.SphereGeometry(0.015, 10, 8);
  const shaftGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.22, 10);
  shaftGeo.translate(0, 0.11, 0);
  shaftGeo.applyQuaternion(qRot);

  const headGeo = new THREE.ConeGeometry(0.024, 0.09, 12);
  headGeo.translate(0, 0.22 + 0.045, 0);
  headGeo.applyQuaternion(qRot);

  const anchorMesh = new THREE.Mesh(anchorGeo, mat);
  const shaftMesh = new THREE.Mesh(shaftGeo, mat);
  const headMesh = new THREE.Mesh(headGeo, mat);

  group.add(anchorMesh, shaftMesh, headMesh);
  group.position.set(-0.155, WEAPON_HEAD_CENTER_LOCAL_Y, 0);

  return {
    group,
    dispose(): void {
      anchorGeo.dispose();
      shaftGeo.dispose();
      headGeo.dispose();
      mat.dispose();
    },
  };
}

export function createLongNguyetKich(
  rig: CharacterRig,
  textures: CharacterTextureBundle,
  assets: WeaponMeshAssets,
  options: CreateWeaponOptions = {}
): LongNguyetKichHandle {
  const weaponGroup = new THREE.Group();
  weaponGroup.name = 'long-nguyet-kich';

  const metrics = inspectWeaponHeadAsset(assets);
  updateRigShaftRadius(rig, metrics.shaftRadius);
  const headSocketY = WEAPON_TIP_Y - metrics.maxY + metrics.socketBottomY; // keeps unchanged shaft top at ~+1.14m
  const headOffsetY = headSocketY - metrics.socketBottomY * HELD_SPEAR_HEAD_SCALE;
  const headTipY = headOffsetY + metrics.maxY * HELD_SPEAR_HEAD_SCALE;

  // Keep secondary tassel bones anchored cleanly at socket base (rigid mesh; no tassel skinning)
  rig.boneMap.weapon_tassel_1.position.set(
    -metrics.shaftCenterX * HELD_SPEAR_HEAD_SCALE,
    headSocketY,
    -metrics.shaftCenterZ * HELD_SPEAR_HEAD_SCALE
  );
  rig.boneMap.weapon_tassel_2.position.set(0, -0.095, 0);

  // 1. Optimized Straight Spear Head Mesh (enlarged 1.35x uniformly on 3 axes while shaft/pommel stay 1x)
  const headMat = assets.headMaterial.clone();
  applyWeaponHeadGemBloom(headMat);
  const headMesh = new THREE.Mesh(assets.headGeometry, headMat);
  headMesh.name = 'weapon-head';
  headMesh.scale.setScalar(HELD_SPEAR_HEAD_SCALE);
  headMesh.position.set(
    -metrics.shaftCenterX * HELD_SPEAR_HEAD_SCALE,
    headOffsetY,
    -metrics.shaftCenterZ * HELD_SPEAR_HEAD_SCALE
  );
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;

  // 2. Optimized AI Weapon Pommel Mesh (~0.305m, placed with bottom tip at exact y = -0.64m)
  assets.pommelGeometry.computeBoundingBox();
  const pomBox = assets.pommelGeometry.boundingBox;
  const pomMinY = pomBox ? pomBox.min.y : 0;
  const pomMaxY = pomBox ? pomBox.max.y : 0.305;
  const pomOffsetY = WEAPON_BOTTOM_Y - pomMinY;
  const pomTopWorldY = pomOffsetY + pomMaxY; // ~ -0.335m

  const pommelMesh = new THREE.Mesh(assets.pommelGeometry, assets.pommelMaterial);
  pommelMesh.name = 'weapon-pommel';
  pommelMesh.position.set(0, pomOffsetY, 0);
  pommelMesh.castShadow = true;
  pommelMesh.receiveShadow = true;

  // 3. Middle Red Lacquer Code Shaft (Physical + Clearcoat) overlapping cleanly inside socket & pommel collar
  const shaftRadius = metrics.shaftRadius;
  const shaftYBottom = pomTopWorldY - 0.015; // ~ -0.350m inside pommel collar
  const shaftYTop = headSocketY + 0.025; // plugs cleanly inside head socket
  const shaftHeight = shaftYTop - shaftYBottom;

  const shaftGeo = new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftHeight, 16, 1);
  transformGeometry(shaftGeo, { y: (shaftYBottom + shaftYTop) * 0.5 });

  const shaftMat = createLacquerShaftMaterial(metrics.shaftRedColor, textures.envMap);
  const shaftMesh = new THREE.Mesh(shaftGeo, shaftMat);
  shaftMesh.name = 'weapon-shaft';
  shaftMesh.castShadow = true;
  shaftMesh.receiveShadow = true;

  // 4. 3D Raised Gold X-Wraps, Gold Bands, Socket Ferrule, and Seamless Pommel Neck Collar
  const goldParts: THREE.BufferGeometry[] = [];
  const cordRadius = Math.max(0.0024, shaftRadius * 0.135);

  // Upper X-wrap zone just below the spearhead socket + chamfered gold ferrule right at the socket seam
  const upperBandY = Math.max(GRIP_RIGHT_LOCAL_Y + 0.14, headSocketY - 0.14);
  addXWrapSection(goldParts, {
    yStart: upperBandY + 0.006,
    yEnd: headSocketY + 0.004,
    shaftRadius,
    tubeRadius: cordRadius,
    turns: 1.25,
    phaseOffset: 0.35,
  });
  addGoldBand(goldParts, upperBandY, shaftRadius, 0.024);
  addGoldBand(goldParts, headSocketY, shaftRadius * 1.30, 0.024);

  // Lower X-wrap zone: top band at y=-0.012 (~1.77m from tip), X-wraps down to pommel collar band at y=-0.282
  const lowerWrapTopY = -0.012;
  const lowerCollarTopY = -0.282;
  addGoldBand(goldParts, lowerWrapTopY, shaftRadius, 0.024);
  addXWrapSection(goldParts, {
    yStart: lowerCollarTopY + 0.006,
    yEnd: lowerWrapTopY - 0.006,
    shaftRadius,
    tubeRadius: cordRadius,
    turns: 2.25,
    phaseOffset: 0.25,
  });

  // Sculpted gold dragon neck collar + top ferrule band bridging shaft into pommel dragon head cleanly
  const collarTopY = lowerCollarTopY;
  const collarBotY = pomTopWorldY - 0.016; // overlaps dragon head top crop seamlessly
  const collarProfile = [
    new THREE.Vector2(shaftRadius * 0.92, collarBotY),
    new THREE.Vector2(shaftRadius * 1.24, collarBotY + 0.008),
    new THREE.Vector2(shaftRadius * 1.18, (collarBotY + collarTopY) * 0.5),
    new THREE.Vector2(shaftRadius * 1.10, collarTopY - 0.010),
    new THREE.Vector2(shaftRadius * 1.22, collarTopY),
    new THREE.Vector2(shaftRadius * 0.96, collarTopY + 0.012),
  ];
  const pommelCollar = new THREE.LatheGeometry(collarProfile, 16);
  setGeometryColor(pommelCollar, 0xffffff);
  goldParts.push(pommelCollar);

  const goldGeo = mergeNormalized(goldParts);
  for (const g of goldParts) g.dispose();

  const goldMat = createMatchedGoldMaterial(metrics.goldColor, textures.envMap);
  const goldMesh = new THREE.Mesh(goldGeo, goldMat);
  goldMesh.name = 'weapon-gold';
  goldMesh.castShadow = true;
  goldMesh.receiveShadow = true;

  // 5. VFX Anchor at exact spear tip
  const weaponTip = new THREE.Object3D();
  weaponTip.name = 'weaponTip';
  weaponTip.position.set(
    (metrics.tipPosition.x - metrics.shaftCenterX) * HELD_SPEAR_HEAD_SCALE,
    headTipY,
    (metrics.tipPosition.z - metrics.shaftCenterZ) * HELD_SPEAR_HEAD_SCALE
  );

  weaponGroup.add(headMesh, pommelMesh, shaftMesh, goldMesh, weaponTip);
  const edgeDebug =
    (options.showEdgeDebug ?? shouldShowBladeEdgeDebug()) ? createBladeEdgeDebugArrow() : null;
  if (edgeDebug) {
    weaponGroup.add(edgeDebug.group);
  }
  rig.boneMap.weapon.add(weaponGroup);

  const meshes: THREE.Object3D[] = [headMesh, pommelMesh, shaftMesh, goldMesh];

  const solidTriangles =
    countGeoTriangles(assets.headGeometry) +
    countGeoTriangles(assets.pommelGeometry) +
    countGeoTriangles(shaftGeo) +
    countGeoTriangles(goldGeo);

  return {
    weaponGroup,
    weaponTip,
    headMaterial: headMat,
    shaftRadius,
    meshes,
    solidTriangles,
    outlineTriangles: 0,
    dispose(): void {
      edgeDebug?.dispose();
      headMat.dispose();
      shaftGeo.dispose();
      shaftMat.dispose();
      goldGeo.dispose();
      goldMat.dispose();
    },
  };
}

/**
 * Builds the 4 miniature fan spears + back harness with gold lock clasp on `back_weapons` bone:
 * - Reuses optimized `weapon-head.glb` scaled down to ~0.45m via 1 `InstancedMesh` (1 draw call)
 * - Short ~0.55m red lacquer clearcoat code shafts with simplified gold X-wraps & bands
 * - Symmetrical fan angles ~±12° and ±35° behind shoulders/head, tilted backward clear of hair, ribbons & pauldrons
 * - Total draw calls: 4 (`back-weapon-harness`, `back-weapon-shafts`, `back-weapon-gold`, `back-weapon-heads`)
 */
export function createBackWeaponArray(
  rig: CharacterRig,
  textures: CharacterTextureBundle,
  assets: WeaponMeshAssets,
  variant: CharacterVariant = 'azure'
): BackWeaponArrayHandle {
  const backGroup = new THREE.Group();
  backGroup.name = 'back-weapon-array';

  const metrics = inspectWeaponHeadAsset(assets);
  applyWeaponHeadGemBloom(assets.headMaterial);
  const headScale = BACK_HEAD_TARGET_HEIGHT / metrics.height;
  const backShaftRadius = Math.max(0.0082, Math.min(0.0102, metrics.shaftRadius * 0.48));

  const harnessParts: THREE.BufferGeometry[] = [];
  const shaftParts: THREE.BufferGeometry[] = [];
  const goldParts: THREE.BufferGeometry[] = [];

  // 1. Back Harness Plate + Central Gold Lock (`giá lưng có khóa vàng`)
  const plateShape = new THREE.Shape();
  plateShape.moveTo(-0.082, -0.070);
  plateShape.lineTo(-0.100, 0.052);
  plateShape.lineTo(-0.048, 0.090);
  plateShape.lineTo(0.0, 0.076);
  plateShape.lineTo(0.048, 0.090);
  plateShape.lineTo(0.100, 0.052);
  plateShape.lineTo(0.082, -0.070);
  plateShape.lineTo(0.0, -0.098);
  plateShape.closePath();

  const harnessPlate = new THREE.ExtrudeGeometry(plateShape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.003,
    bevelSegments: 1,
  });
  transformGeometry(harnessPlate, { z: -0.020 });
  setGeometryColor(harnessPlate, variant === 'azure' ? 0x2a2d5e : 0x7d1921);
  harnessParts.push(harnessPlate);

  const rimPts = [
    new THREE.Vector3(-0.085, -0.073, -0.020),
    new THREE.Vector3(-0.103, 0.053, -0.020),
    new THREE.Vector3(-0.049, 0.092, -0.020),
    new THREE.Vector3(0.0, 0.078, -0.020),
    new THREE.Vector3(0.049, 0.092, -0.020),
    new THREE.Vector3(0.103, 0.053, -0.020),
    new THREE.Vector3(0.085, -0.073, -0.020),
    new THREE.Vector3(0.0, -0.101, -0.020),
  ];
  const harnessRim = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(rimPts, true),
    24,
    0.0052,
    5,
    true
  );
  setGeometryColor(harnessRim, 0xffffff);
  goldParts.push(harnessRim);

  const lockRing = new THREE.TorusGeometry(0.030, 0.008, 6, 16);
  transformGeometry(lockRing, { y: 0.005, z: -0.028 });
  setGeometryColor(lockRing, 0xffffff);
  goldParts.push(lockRing);

  const lockBar = new THREE.BoxGeometry(0.088, 0.015, 0.012);
  transformGeometry(lockBar, { y: 0.005, z: -0.024 });
  setGeometryColor(lockBar, 0xe8d5b0);
  goldParts.push(lockBar);

  const lockCenterBoss = new THREE.OctahedronGeometry(0.016, 1);
  transformGeometry(lockCenterBoss, { y: 0.005, z: -0.034, sz: 0.55 });
  setGeometryColor(lockCenterBoss, variant === 'azure' ? 0x62d0ff : 0xff705a);
  goldParts.push(lockCenterBoss);

  // 2. 4 Fanned Halberds (~±12° inner, ~±35° outer; 0.55m short shafts + 0.45m scaled head GLB)
  const rad12 = THREE.MathUtils.degToRad(12);
  const rad35 = THREE.MathUtils.degToRad(35);
  const fanSpecs = [
    { xBase: -0.036, yBase: 0.012, zBase: -0.034, rz: rad12, rx: -0.28, bladeOutFlip: false },
    { xBase: 0.036, yBase: 0.012, zBase: -0.034, rz: -rad12, rx: -0.28, bladeOutFlip: true },
    { xBase: -0.064, yBase: -0.012, zBase: -0.032, rz: rad35, rx: -0.26, bladeOutFlip: false },
    { xBase: 0.064, yBase: -0.012, zBase: -0.032, rz: -rad35, rx: -0.26, bladeOutFlip: true },
  ];

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const sOne = new THREE.Vector3(1, 1, 1);
  const sHead = new THREE.Vector3(headScale, headScale, headScale);

  const headInst = new THREE.InstancedMesh(assets.headGeometry, assets.headMaterial, fanSpecs.length);
  headInst.name = 'back-weapon-heads';
  headInst.castShadow = false;
  headInst.receiveShadow = true;

  const yBottom = -0.08;
  const yTop = yBottom + BACK_SHAFT_LENGTH; // +0.47m (0.55m shaft)
  const yHeadAttach = yTop - 0.014; // clean overlap into scaled GLB short shaft past bottom cap

  fanSpecs.forEach((spec, idx) => {
    e.set(spec.rx, 0, spec.rz, 'YXZ');
    q.setFromEuler(e);
    p.set(spec.xBase, spec.yBase, spec.zBase);
    m.compose(p, q, sOne);

    const place = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
      g.applyMatrix4(m);
      return g;
    };

    // Socket sleeve on harness
    const socket = new THREE.CylinderGeometry(backShaftRadius * 1.55, backShaftRadius * 1.32, 0.13, 10);
    transformGeometry(socket, { y: 0.0 });
    setGeometryColor(socket, variant === 'azure' ? 0x262956 : 0x76161d);
    harnessParts.push(place(socket));

    const socketGoldParts: THREE.BufferGeometry[] = [];
    addGoldBand(socketGoldParts, 0.062, backShaftRadius * 1.38, 0.015);
    addGoldBand(socketGoldParts, -0.060, backShaftRadius * 1.25, 0.013);

    // 0.55m red lacquer shaft
    const shaft = new THREE.CylinderGeometry(backShaftRadius, backShaftRadius, BACK_SHAFT_LENGTH, 12, 1);
    transformGeometry(shaft, { y: (yBottom + yTop) * 0.5 });
    shaftParts.push(place(shaft));

    // Bottom gold cap
    const buttCap = new THREE.ConeGeometry(backShaftRadius * 1.25, 0.032, 8);
    transformGeometry(buttCap, { y: yBottom - 0.014, rx: Math.PI });
    setGeometryColor(buttCap, 0xffffff);
    socketGoldParts.push(buttCap);

    // Simpler X-wrap near top of back shaft + upper gold band below head
    const backBandY = yTop - 0.095;
    addGoldBand(socketGoldParts, backBandY, backShaftRadius, 0.014);
    addXWrapSection(socketGoldParts, {
      yStart: backBandY + 0.004,
      yEnd: yTop - 0.004,
      shaftRadius: backShaftRadius,
      tubeRadius: Math.max(0.0014, backShaftRadius * 0.15),
      turns: 0.85,
      phaseOffset: 0.2,
    });

    for (const gg of socketGoldParts) {
      goldParts.push(place(gg));
    }

    // Instance matrix for 0.45m scaled `weapon-head.glb` (flipped 180° around Y on +X side so BLADE_EDGE_LOCAL fans outward)
    const headLocal = new THREE.Matrix4();
    const headRot = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      spec.bladeOutFlip ? Math.PI : 0
    );
    const localCenterX = (spec.bladeOutFlip ? 1 : -1) * metrics.shaftCenterX * headScale;
    const localCenterZ = (spec.bladeOutFlip ? 1 : -1) * metrics.shaftCenterZ * headScale;
    headLocal.compose(
      new THREE.Vector3(localCenterX, yHeadAttach - metrics.socketBottomY * headScale, localCenterZ),
      headRot,
      sHead
    );
    const instMatrix = m.clone().multiply(headLocal);
    headInst.setMatrixAt(idx, instMatrix);
  });
  headInst.instanceMatrix.needsUpdate = true;

  const harnessGeo = mergeNormalized(harnessParts);
  const shaftGeo = mergeNormalized(shaftParts);
  const goldGeo = mergeNormalized(goldParts);
  for (const g of [...harnessParts, ...shaftParts, ...goldParts]) g.dispose();

  const harnessMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    metalness: 0.35,
    roughness: 0.42,
    envMap: textures.envMap,
    envMapIntensity: 0.9,
    vertexColors: true,
  });
  const shaftMat = createLacquerShaftMaterial(metrics.shaftRedColor, textures.envMap);
  const goldMat = createMatchedGoldMaterial(metrics.goldColor, textures.envMap);

  const harnessMesh = new THREE.Mesh(harnessGeo, harnessMat);
  harnessMesh.name = 'back-weapon-harness';
  harnessMesh.castShadow = false; // 09t perf: back-weapon fan is invisible in the shadow, ~80k tris per Thiết Thương
  harnessMesh.receiveShadow = true;

  const shaftMesh = new THREE.Mesh(shaftGeo, shaftMat);
  shaftMesh.name = 'back-weapon-shafts';
  shaftMesh.castShadow = false;
  shaftMesh.receiveShadow = true;

  const goldMesh = new THREE.Mesh(goldGeo, goldMat);
  goldMesh.name = 'back-weapon-gold';
  goldMesh.castShadow = false;
  goldMesh.receiveShadow = true;

  backGroup.add(harnessMesh, shaftMesh, goldMesh, headInst);
  rig.boneMap.back_weapons.add(backGroup);

  const meshes: THREE.Object3D[] = [harnessMesh, shaftMesh, goldMesh, headInst];

  const solidTriangles =
    countGeoTriangles(harnessGeo) +
    countGeoTriangles(shaftGeo) +
    countGeoTriangles(goldGeo) +
    countGeoTriangles(assets.headGeometry) * fanSpecs.length;

  return {
    backGroup,
    meshes,
    solidTriangles,
    outlineTriangles: 0,
    dispose(): void {
      harnessGeo.dispose();
      harnessMat.dispose();
      shaftGeo.dispose();
      shaftMat.dispose();
      goldGeo.dispose();
      goldMat.dispose();
      headInst.dispose();
    },
  };
}
