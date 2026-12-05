import * as THREE from 'three';

export interface ArenaMarkersHandle {
  setTargetIndicator(visible: boolean, x: number, z: number): void;
  setHoverIndicator(visible: boolean, x: number, z: number): void;
  triggerClickMarker(x: number, z: number): void;
  triggerCancelRing(x: number, z: number): void;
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
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const targetOuterMesh = new THREE.Mesh(targetOuterGeo, targetOuterMat);

  const targetInnerGeo = new THREE.RingGeometry(0.45, 0.50, 32, 1, 0, Math.PI * 1.45);
  targetInnerGeo.rotateX(-Math.PI / 2);
  const targetInnerMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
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
    side: THREE.DoubleSide,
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
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const clickRingMesh = new THREE.Mesh(clickRingGeo, clickRingMat);

  const clickDotGeo = new THREE.CircleGeometry(0.08, 16);
  clickDotGeo.rotateX(-Math.PI / 2);
  const clickDotMat = new THREE.MeshBasicMaterial({
    color: 0xa7f3d0,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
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
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const cancelRingMesh = new THREE.Mesh(cancelRingGeo, cancelRingMat);

  const cancelInnerGeo = new THREE.RingGeometry(0.24, 0.30, 28);
  cancelInnerGeo.rotateX(-Math.PI / 2);
  const cancelInnerMat = new THREE.MeshBasicMaterial({
    color: 0xfef9c3,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const cancelInnerMesh = new THREE.Mesh(cancelInnerGeo, cancelInnerMat);
  cancelGroup.add(cancelRingMesh, cancelInnerMesh);
  cancelRingMesh.layers.set(2);
  cancelInnerMesh.layers.set(2);
  group.add(cancelGroup);

  let targetAnimTime = 0;
  let hoverAnimTime = 0;
  let clickLife = 0;
  const CLICK_DURATION = 0.48;
  let cancelLife = 0;
  const CANCEL_DURATION = 0.55;

  return {
    setTargetIndicator(visible: boolean, x: number, z: number): void {
      targetGroup.visible = visible;
      if (visible) {
        targetGroup.position.set(x, 0.035, z);
      }
    },
    setHoverIndicator(visible: boolean, x: number, z: number): void {
      hoverGroup.visible = visible;
      if (visible) {
        hoverGroup.position.set(x, 0.032, z);
      }
    },
    triggerClickMarker(x: number, z: number): void {
      clickGroup.visible = true;
      clickGroup.position.set(x, 0.04, z);
      clickGroup.scale.setScalar(1.0);
      clickLife = CLICK_DURATION;
    },
    triggerCancelRing(x: number, z: number): void {
      cancelGroup.visible = true;
      cancelGroup.position.set(x, 0.045, z);
      cancelGroup.scale.setScalar(0.85);
      cancelRingMat.opacity = 0.95;
      cancelInnerMat.opacity = 0.9;
      cancelLife = CANCEL_DURATION;
    },
    update(deltaSeconds: number): void {
      const dt = Math.max(0, deltaSeconds);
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
    },
  };
}
