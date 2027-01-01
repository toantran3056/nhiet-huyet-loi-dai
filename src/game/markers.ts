import * as THREE from 'three';
import { WARMUP_ZONES } from '../sim/config';
import { tamLoGroundHeight } from '../render/arena/tamLoHeight';

export interface ArenaMarkersHandle {
  setTargetIndicator(visible: boolean, x: number, z: number, scale?: number): void;
  setHoverIndicator(visible: boolean, x: number, z: number, scale?: number): void;
  triggerClickMarker(x: number, z: number): void;
  triggerCancelRing(x: number, z: number): void;
  /** 28: persistent "+" on the ground at a minimap move destination (hidden with visible = false). */
  setDestMarker(visible: boolean, x: number, z: number): void;
  /** 92: thin yellow 5m range ring around own Kiếm Khách + yellow ring under chased enemy hero (only visible to local player). */
  setSkySwordIndicators?(
    visible: boolean,
    selfX: number,
    selfZ: number,
    range: number,
    chaseTarget: { readonly x: number; readonly z: number } | null,
  ): void;
  /** Online warm-up team rectangles. opacity 0 hides them (fade out by lowering over time). */
  setWarmupZones(opacity: number): void;
  update(deltaSeconds: number): void;
  dispose(): void;
}

/**
 * Renders the opponent target ring under the selected fighter's feet and
 * a small pulsing ground indicator on left-click movement destinations.
 */
export function createArenaMarkers(scene: THREE.Scene): ArenaMarkersHandle {
  const group = new THREE.Group();
  group.name = 'arena-markers';
  scene.add(group);

  const groundYAt = (x: number, z: number): number => {
    for (let i = 0; i < scene.children.length; i += 1) {
      const c = scene.children[i]!;
      if (
        c.visible &&
        (c.name === 'tam-lo-arena-root' || c.name === 'tam-lo-arena' || c.name === 'tam-lo-entities')
      ) {
        return tamLoGroundHeight(x, z);
      }
    }
    return 0;
  };

  // Target selection ring (double concentric golden-crimson circle at y = 0.035)
  const targetGroup = new THREE.Group();
  targetGroup.visible = false;
  targetGroup.position.y = 0.035;

  const targetOuterGeo = new THREE.RingGeometry(0.60, 0.72, 40);
  targetOuterGeo.rotateX(-Math.PI / 2);
  const targetOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff5a36,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
  });
  const targetOuterMesh = new THREE.Mesh(targetOuterGeo, targetOuterMat);

  const targetInnerGeo = new THREE.RingGeometry(0.45, 0.50, 32, 1, 0, Math.PI * 1.45);
  targetInnerGeo.rotateX(-Math.PI / 2);
  const targetInnerMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
  });
  const targetInnerMesh = new THREE.Mesh(targetInnerGeo, targetInnerMat);
  targetGroup.add(targetOuterMesh, targetInnerMesh);
  targetGroup.layers.set(2);
  targetOuterMesh.layers.set(2);
  targetInnerMesh.layers.set(2);
  group.add(targetGroup);

  // Subtle hover highlight ring under the hovered opponent's visual feet
  const hoverGroup = new THREE.Group();
  hoverGroup.visible = false;
  hoverGroup.position.y = 0.032;

  const hoverRingGeo = new THREE.RingGeometry(0.72, 0.80, 44);
  hoverRingGeo.rotateX(-Math.PI / 2);
  const hoverRingMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
  });
  const hoverRingMesh = new THREE.Mesh(hoverRingGeo, hoverRingMat);
  hoverGroup.add(hoverRingMesh);
  hoverGroup.layers.set(2);
  hoverRingMesh.layers.set(2);
  group.add(hoverGroup);

  // Ground click move marker (small ring + center dot)
  const clickGroup = new THREE.Group();
  clickGroup.visible = false;
  clickGroup.position.y = 0.04;

  const clickRingGeo = new THREE.RingGeometry(0.18, 0.27, 28);
  clickRingGeo.rotateX(-Math.PI / 2);
  const clickRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
  });
  const clickRingMesh = new THREE.Mesh(clickRingGeo, clickRingMat);

  const clickDotGeo = new THREE.CircleGeometry(0.08, 16);
  clickDotGeo.rotateX(-Math.PI / 2);
  const clickDotMat = new THREE.MeshBasicMaterial({
    color: 0xa7f3d0,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
  });
  const clickDotMesh = new THREE.Mesh(clickDotGeo, clickDotMat);
  clickGroup.add(clickRingMesh, clickDotMesh);
  clickRingMesh.layers.set(2);
  clickDotMesh.layers.set(2);
  group.add(clickGroup);

  // Golden foot ring flashed when the player lands a valid skill cancel ("Kẹp!")
  const cancelGroup = new THREE.Group();
  cancelGroup.visible = false;
  cancelGroup.position.y = 0.045;

  const cancelRingGeo = new THREE.RingGeometry(0.42, 0.58, 36);
  cancelRingGeo.rotateX(-Math.PI / 2);
  const cancelRingMat = new THREE.MeshBasicMaterial({
    color: 0xfde047,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
  });
  const cancelRingMesh = new THREE.Mesh(cancelRingGeo, cancelRingMat);

  const cancelInnerGeo = new THREE.RingGeometry(0.24, 0.30, 28);
  cancelInnerGeo.rotateX(-Math.PI / 2);
  const cancelInnerMat = new THREE.MeshBasicMaterial({
    color: 0xfef9c3,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
  });
  const cancelInnerMesh = new THREE.Mesh(cancelInnerGeo, cancelInnerMat);
  cancelGroup.add(cancelRingMesh, cancelInnerMesh);
  cancelRingMesh.layers.set(2);
  cancelInnerMesh.layers.set(2);
  group.add(cancelGroup);

  // 28: "+" destination marker of a minimap move order (gold cross with a dark outline, gentle pulse)
  const destGroup = new THREE.Group();
  destGroup.name = 'minimap-dest-marker';
  destGroup.visible = false;
  const destGeos: THREE.PlaneGeometry[] = [];
  const destOutlineMat = new THREE.MeshBasicMaterial({ color: 0x1c1408, transparent: true, opacity: 0.75, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false });
  const destMat = new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.95, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false });
  for (const [w, d, mat, y] of [
    [1.5, 0.34, destOutlineMat, 0],
    [0.34, 1.5, destOutlineMat, 0],
    [1.3, 0.16, destMat, 0.004],
    [0.16, 1.3, destMat, 0.004],
  ] as const) {
    const geo = new THREE.PlaneGeometry(w, d);
    geo.rotateX(-Math.PI / 2);
    destGeos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = y;
    mesh.layers.set(2);
    destGroup.add(mesh);
  }
  group.add(destGroup);
  let destAnimTime = 0;

  // 92: Thiên Kiếm Giáng 5m range ring around own Kiếm Khách + yellow ring under chased hero target.
  const skyRangeGeo = new THREE.RingGeometry(0.984, 1.008, 72);
  skyRangeGeo.rotateX(-Math.PI / 2);
  const skyRangeMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    depthWrite: false,
  });
  const skyRangeMesh = new THREE.Mesh(skyRangeGeo, skyRangeMat);
  skyRangeMesh.name = 'sky-sword-range-ring';
  skyRangeMesh.visible = false;
  skyRangeMesh.layers.set(2);
  group.add(skyRangeMesh);

  const skyTargetGeo = new THREE.RingGeometry(0.68, 0.82, 48);
  skyTargetGeo.rotateX(-Math.PI / 2);
  const skyTargetMat = new THREE.MeshBasicMaterial({
    color: 0xfde047,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    depthWrite: false,
  });
  const skyTargetMesh = new THREE.Mesh(skyTargetGeo, skyTargetMat);
  skyTargetMesh.name = 'sky-sword-target-ring';
  skyTargetMesh.visible = false;
  skyTargetMesh.layers.set(2);
  group.add(skyTargetMesh);

  let targetAnimTime = 0;
  let hoverAnimTime = 0;
  let clickLife = 0;
  const CLICK_DURATION = 0.48;
  let cancelLife = 0;
  const CANCEL_DURATION = 0.55;

  // Online warm-up zones: glowing team-coloured rectangle outlines on the floor.
  const zoneGroup = new THREE.Group();
  zoneGroup.name = 'warmup-zones';
  zoneGroup.visible = false;
  zoneGroup.position.y = 0.04;
  group.add(zoneGroup);
  const zoneGeos: THREE.PlaneGeometry[] = [];
  const zoneMats: { mat: THREE.MeshBasicMaterial; base: number }[] = [];
  const zoneColors = [0x4aa8ff, 0xff5a46];
  const addZonePlane = (
    color: number,
    base: number,
    cx: number,
    cz: number,
    w: number,
    d: number,
  ): void => {
    const geo = new THREE.PlaneGeometry(w, d);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: base,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, 0, cz);
    mesh.layers.set(2);
    zoneGroup.add(mesh);
    zoneGeos.push(geo);
    zoneMats.push({ mat, base });
  };
  WARMUP_ZONES.forEach((zn, i) => {
    const c = zoneColors[i]!;
    const w = zn.maxX - zn.minX;
    const d = zn.maxZ - zn.minZ;
    const cx = (zn.minX + zn.maxX) / 2;
    const cz = (zn.minZ + zn.maxZ) / 2;
    addZonePlane(c, 0.07, cx, cz, w, d);
    // [thickness, base opacity]: soft glow band then crisp core line along each edge
    for (const [th, op] of [[0.9, 0.1], [0.28, 0.35], [0.1, 0.9]] as const) {
      addZonePlane(c, op, cx, zn.minZ, w + th, th);
      addZonePlane(c, op, cx, zn.maxZ, w + th, th);
      addZonePlane(c, op, zn.minX, cz, th, d);
      addZonePlane(c, op, zn.maxX, cz, th, d);
    }
  });

  return {
    setWarmupZones(opacity: number): void {
      const o = Math.max(0, Math.min(1, opacity));
      zoneGroup.visible = o > 0.001;
      for (const z of zoneMats) z.mat.opacity = z.base * o;
    },
    setTargetIndicator(visible: boolean, x: number, z: number, scale: number = 1): void {
      targetGroup.visible = visible;
      if (visible) {
        targetGroup.position.set(x, groundYAt(x, z) + 0.035, z);
        targetGroup.scale.setScalar(scale);
      }
    },
    setHoverIndicator(visible: boolean, x: number, z: number, scale: number = 1): void {
      hoverGroup.visible = visible;
      if (visible) {
        hoverGroup.position.set(x, groundYAt(x, z) + 0.032, z);
        hoverGroup.scale.setScalar(scale);
      }
    },
    triggerClickMarker(x: number, z: number): void {
      clickGroup.visible = true;
      clickGroup.position.set(x, groundYAt(x, z) + 0.04, z);
      clickGroup.scale.setScalar(1.0);
      clickLife = CLICK_DURATION;
    },
    triggerCancelRing(x: number, z: number): void {
      cancelGroup.visible = true;
      cancelGroup.position.set(x, groundYAt(x, z) + 0.045, z);
      cancelGroup.scale.setScalar(0.85);
      cancelRingMat.opacity = 0.95;
      cancelInnerMat.opacity = 0.9;
      cancelLife = CANCEL_DURATION;
    },
    setDestMarker(visible: boolean, x: number, z: number): void {
      if (visible && !destGroup.visible) destAnimTime = 0;
      destGroup.visible = visible;
      if (visible) destGroup.position.set(x, groundYAt(x, z) + 0.05, z);
    },
    setSkySwordIndicators(visible, selfX, selfZ, range, chaseTarget): void {
      skyRangeMesh.visible = visible;
      if (visible) {
        skyRangeMesh.position.set(selfX, groundYAt(selfX, selfZ) + 0.06, selfZ);
        skyRangeMesh.scale.setScalar(range);
      }
      skyTargetMesh.visible = visible && chaseTarget !== null;
      if (visible && chaseTarget) {
        skyTargetMesh.position.set(chaseTarget.x, groundYAt(chaseTarget.x, chaseTarget.z) + 0.065, chaseTarget.z);
      }
    },
    update(deltaSeconds: number): void {
      const dt = Math.max(0, deltaSeconds);
      if (destGroup.visible) {
        destAnimTime += dt;
        destGroup.scale.setScalar(1 + Math.sin(destAnimTime * 4.2) * 0.06);
      }
      if (targetGroup.visible) {
        targetAnimTime += dt;
        targetInnerMesh.rotation.y = targetAnimTime * 2.1;
        const pulse = 1.0 + Math.sin(targetAnimTime * 5.0) * 0.045;
        targetOuterMesh.scale.setScalar(pulse);
      }
      if (hoverGroup.visible) {
        hoverAnimTime += dt;
        const pulse = 1.0 + Math.sin(hoverAnimTime * 6.5) * 0.035;
        hoverRingMesh.scale.setScalar(pulse);
        hoverRingMat.opacity = 0.72 + Math.sin(hoverAnimTime * 6.5) * 0.14;
      }

      if (clickLife > 0) {
        clickLife = Math.max(0, clickLife - dt);
        const progress = 1 - clickLife / CLICK_DURATION;
        const s = 0.65 + progress * 0.65;
        clickRingMesh.scale.setScalar(s);
        clickDotMesh.scale.setScalar(1.0 - progress * 0.5);
        const alpha = Math.max(0, 1 - progress);
        clickRingMat.opacity = 0.92 * alpha;
        clickDotMat.opacity = 0.95 * alpha;
        if (clickLife <= 0) {
          clickGroup.visible = false;
        }
      }

      if (cancelLife > 0) {
        cancelLife = Math.max(0, cancelLife - dt);
        const progress = 1 - cancelLife / CANCEL_DURATION;
        const s = 0.85 + progress * 0.75;
        cancelRingMesh.scale.setScalar(s);
        cancelInnerMesh.scale.setScalar(0.75 + progress * 0.95);
        const alpha = Math.max(0, 1 - progress * progress);
        cancelRingMat.opacity = 0.95 * alpha;
        cancelInnerMat.opacity = 0.9 * alpha;
        if (cancelLife <= 0) {
          cancelGroup.visible = false;
        }
      }
    },
    dispose(): void {
      group.removeFromParent();
      targetOuterGeo.dispose();
      targetOuterMat.dispose();
      targetInnerGeo.dispose();
      targetInnerMat.dispose();
      hoverRingGeo.dispose();
      hoverRingMat.dispose();
      clickRingGeo.dispose();
      clickRingMat.dispose();
      clickDotGeo.dispose();
      clickDotMat.dispose();
      cancelRingGeo.dispose();
      cancelRingMat.dispose();
      cancelInnerGeo.dispose();
      cancelInnerMat.dispose();
      for (const g of destGeos) g.dispose();
      destMat.dispose();
      destOutlineMat.dispose();
      skyRangeGeo.dispose();
      skyRangeMat.dispose();
      skyTargetGeo.dispose();
      skyTargetMat.dispose();
      for (const g of zoneGeos) g.dispose();
      for (const z of zoneMats) z.mat.dispose();
    },
  };
}
