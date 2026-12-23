import * as THREE from 'three';

/** Marks a pool-like group (minions, monsters, effects) whose hidden children need no fresh matrices. */
export function skipHiddenMatrices(group: THREE.Object3D): void {
  group.userData.skipHiddenMatrices = true;
}

/** Marks a model that is moved with `matrixAutoUpdate` on: while hidden it is left out, and catches up when shown again. */
export function skipWhenHidden(root: THREE.Object3D): void {
  root.userData.skipWhenHidden = true;
}

const baseUpdate = THREE.Object3D.prototype.updateMatrixWorld;

/** `Object3D.updateMatrixWorld()` without the hidden subtrees; they catch up in the first frame they are shown again. */
function updateShown(o: THREE.Object3D, force: boolean): void {
  if (o.updateMatrixWorld !== baseUpdate) {
    // Skinned meshes, cameras...: they do more than the plain matrix.
    o.updateMatrixWorld(force);
    return;
  }
  if (o.matrixAutoUpdate) o.updateMatrix();
  if (o.matrixWorldNeedsUpdate || force) {
    if (o.matrixWorldAutoUpdate) {
      if (o.parent === null) o.matrixWorld.copy(o.matrix);
      else o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix);
    }
    o.matrixWorldNeedsUpdate = false;
    force = true;
  }
  const children = o.children;
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]!;
    if (child.visible) updateShown(child, force);
    else if (force) child.matrixWorldNeedsUpdate = true;
  }
}

/** Brings every matrix that this frame can draw up to date (once per frame, whatever the number of passes). */
export function updateSceneMatrices(scene: THREE.Scene): void {
  if (scene.matrixAutoUpdate) scene.updateMatrix();
  const force = scene.matrixWorldNeedsUpdate;
  if (force) {
    scene.matrixWorld.copy(scene.matrix);
    scene.matrixWorldNeedsUpdate = false;
  }
  const children = scene.children;
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]!;
    if (child.userData.skipWhenHidden === true && !child.visible) continue;
    if (child.userData.skipHiddenMatrices === true) updateShown(child, force);
    else child.updateMatrixWorld(force);
  }
}
