import * as THREE from 'three';

export interface RibbonTrailConfig {
  readonly maxSamples: number;
  readonly defaultMaxAge: number;
  readonly cutDuration: number;
  readonly material: THREE.ShaderMaterial;
  readonly name: string;
}

export interface RibbonTrailHandle {
  readonly mesh: THREE.Mesh;
  addSample(basePos: THREE.Vector3, tipPos: THREE.Vector3, maxAgeSeconds?: number): void;
  cutSmoothly(durationSeconds?: number): void;
  clear(): void;
  update(deltaSeconds: number): void;
  isActive(): boolean;
  dispose(): void;
}

/**
 * Zero-allocation pre-allocated ribbon trail mesh with circular sample history,
 * per-vertex age attenuation, and smooth N-tick cut-off when a skill is cancelled.
 */
export function createRibbonTrail(config: RibbonTrailConfig): RibbonTrailHandle {
  const cap = Math.max(4, config.maxSamples);
  const vertCount = cap * 2;
  const quadCount = cap - 1;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const ages = new Float32Array(vertCount);
  const indices = new Uint16Array(quadCount * 6);

  for (let i = 0; i < quadCount; i += 1) {
    const v0 = i * 2;
    const v1 = v0 + 1;
    const v2 = v0 + 2;
    const v3 = v0 + 3;
    const o = i * 6;
    indices[o] = v0;
    indices[o + 1] = v1;
    indices[o + 2] = v2;
    indices[o + 3] = v2;
    indices[o + 4] = v1;
    indices[o + 5] = v3;
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const uvAttr = new THREE.BufferAttribute(uvs, 2);
  uvAttr.setUsage(THREE.DynamicDrawUsage);
  const ageAttr = new THREE.BufferAttribute(ages, 1);
  ageAttr.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('uv', uvAttr);
  geometry.setAttribute('aAge', ageAttr);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setDrawRange(0, 0);

  const mesh = new THREE.Mesh(geometry, config.material);
  mesh.name = config.name;
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.layers.set(2);

  // Parallel ring arrays storing newest at index 0 .. oldest at count - 1
  const sampleBaseX = new Float32Array(cap);
  const sampleBaseY = new Float32Array(cap);
  const sampleBaseZ = new Float32Array(cap);
  const sampleTipX = new Float32Array(cap);
  const sampleTipY = new Float32Array(cap);
  const sampleTipZ = new Float32Array(cap);
  const sampleAge = new Float32Array(cap);
  const sampleMaxAge = new Float32Array(cap);

  let sampleCount = 0;
  let cutting = false;
  let cutRemaining = 0;
  let cutTotal = config.cutDuration;

  const syncGeometryBuffers = (): void => {
    // Prune trailing samples that exceeded maxAge
    while (sampleCount > 0) {
      const last = sampleCount - 1;
      if (sampleAge[last]! >= sampleMaxAge[last]!) {
        sampleCount -= 1;
      } else {
        break;
      }
    }

    if (sampleCount < 2) {
      geometry.setDrawRange(0, 0);
      mesh.visible = false;
      if (sampleCount === 0) {
        cutting = false;
        cutRemaining = 0;
      }
      return;
    }

    const invSpan = 1 / Math.max(1, sampleCount - 1);
    for (let i = 0; i < sampleCount; i += 1) {
      const ageNorm = Math.min(1, sampleAge[i]! / Math.max(1e-4, sampleMaxAge[i]!));
      const u = i * invSpan;
      const bVert = i * 2;
      const tVert = bVert + 1;

      positions[bVert * 3] = sampleBaseX[i]!;
      positions[bVert * 3 + 1] = sampleBaseY[i]!;
      positions[bVert * 3 + 2] = sampleBaseZ[i]!;
      positions[tVert * 3] = sampleTipX[i]!;
      positions[tVert * 3 + 1] = sampleTipY[i]!;
      positions[tVert * 3 + 2] = sampleTipZ[i]!;

      uvs[bVert * 2] = u;
      uvs[bVert * 2 + 1] = 0;
      uvs[tVert * 2] = u;
      uvs[tVert * 2 + 1] = 1;

      ages[bVert] = ageNorm;
      ages[tVert] = ageNorm;
    }

    posAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    ageAttr.needsUpdate = true;
    geometry.setDrawRange(0, (sampleCount - 1) * 6);
    mesh.visible = true;
  };

  return {
    mesh,
    addSample(
      basePos: THREE.Vector3,
      tipPos: THREE.Vector3,
      maxAgeSeconds: number = config.defaultMaxAge
    ): void {
      if (cutting) {
        cutting = false;
        cutRemaining = 0;
        config.material.uniforms.uCutAlpha!.value = 1.0;
      }

      // Skip redundant near-identical consecutive samples so trail stays crisp
      if (sampleCount > 0) {
        const dx = tipPos.x - sampleTipX[0]!;
        const dy = tipPos.y - sampleTipY[0]!;
        const dz = tipPos.z - sampleTipZ[0]!;
        if (dx * dx + dy * dy + dz * dz < 0.0004) {
          return;
        }
      }

      const nextCount = Math.min(cap, sampleCount + 1);
      for (let i = nextCount - 1; i >= 1; i -= 1) {
        sampleBaseX[i] = sampleBaseX[i - 1]!;
        sampleBaseY[i] = sampleBaseY[i - 1]!;
        sampleBaseZ[i] = sampleBaseZ[i - 1]!;
        sampleTipX[i] = sampleTipX[i - 1]!;
        sampleTipY[i] = sampleTipY[i - 1]!;
        sampleTipZ[i] = sampleTipZ[i - 1]!;
        sampleAge[i] = sampleAge[i - 1]!;
        sampleMaxAge[i] = sampleMaxAge[i - 1]!;
      }

      sampleBaseX[0] = basePos.x;
      sampleBaseY[0] = basePos.y;
      sampleBaseZ[0] = basePos.z;
      sampleTipX[0] = tipPos.x;
      sampleTipY[0] = tipPos.y;
      sampleTipZ[0] = tipPos.z;
      sampleAge[0] = 0;
      sampleMaxAge[0] = Math.max(0.02, maxAgeSeconds);
      sampleCount = nextCount;
      config.material.uniforms.uCutAlpha!.value = 1.0;
      syncGeometryBuffers();
    },
    cutSmoothly(durationSeconds: number = config.cutDuration): void {
      if (sampleCount < 2) {
        sampleCount = 0;
        cutting = false;
        cutRemaining = 0;
        mesh.visible = false;
        geometry.setDrawRange(0, 0);
        return;
      }
      cutting = true;
      cutTotal = Math.max(0.01, durationSeconds);
      cutRemaining = cutTotal;
    },
    clear(): void {
      sampleCount = 0;
      cutting = false;
      cutRemaining = 0;
      config.material.uniforms.uCutAlpha!.value = 1.0;
      geometry.setDrawRange(0, 0);
      mesh.visible = false;
    },
    update(deltaSeconds: number): void {
      if (sampleCount === 0) {
        mesh.visible = false;
        return;
      }
      const dt = Math.max(0, deltaSeconds);
      const ageSpeed = cutting ? 2.5 : 1.0;
      for (let i = 0; i < sampleCount; i += 1) {
        sampleAge[i] = sampleAge[i]! + dt * ageSpeed;
      }

      if (cutting) {
        cutRemaining = Math.max(0, cutRemaining - dt);
        const alpha = cutTotal > 0 ? cutRemaining / cutTotal : 0;
        config.material.uniforms.uCutAlpha!.value = alpha;
        if (cutRemaining <= 0) {
          sampleCount = 0;
          cutting = false;
          config.material.uniforms.uCutAlpha!.value = 1.0;
        }
      } else {
        config.material.uniforms.uCutAlpha!.value = 1.0;
      }

      syncGeometryBuffers();
    },
    isActive(): boolean {
      return sampleCount >= 2;
    },
    dispose(): void {
      geometry.dispose();
      config.material.dispose();
      mesh.removeFromParent();
    },
  };
}
