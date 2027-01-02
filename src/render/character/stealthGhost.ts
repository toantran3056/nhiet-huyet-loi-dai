import * as THREE from 'three';

/**
 * 95: how an enemy sees a Thích Khách in Tàng Hình (render only): just a thin pale outline, 98: 60% fainter than in 95 (peak alpha ~0.1),
 * easy to miss unless you look for it.
 */
/** Nominal body opacity recorded by the presenter while a ghost is shown (95% transparent). */
export const STEALTH_GHOST_ALPHA = 0.05;

const VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec3 vN;
varying vec3 vV;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
  vN = normalMatrix * objectNormal;
  vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
void main() {
  float facing = abs(dot(normalize(vN), normalize(vV)));
  float rim = pow(1.0 - clamp(facing, 0.0, 1.0), 2.5);
  gl_FragColor = vec4(0.80, 0.90, 1.0, 0.0048 + 0.096 * rim);
}
`;

export interface StealthGhost {
  /** Show (or stop showing) `root` as a ghost (its own materials come back untouched). */
  set(root: THREE.Object3D, on: boolean): void;
  dispose(): void;
}

export function createStealthGhost(): StealthGhost {
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    toneMapped: false,
  });
  const swapped = new Map<THREE.Object3D, Map<THREE.Mesh, THREE.Material | THREE.Material[]>>();
  const restore = (root: THREE.Object3D): void => {
    const own = swapped.get(root);
    if (!own) return;
    for (const [mesh, material] of own) mesh.material = material;
    swapped.delete(root);
  };
  return {
    set(root, on): void {
      if (on === swapped.has(root)) return;
      if (!on) {
        restore(root);
        return;
      }
      const own = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        own.set(mesh, mesh.material);
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(() => mat) : mat;
      });
      swapped.set(root, own);
    },
    dispose(): void {
      for (const root of [...swapped.keys()]) restore(root);
      mat.dispose();
    },
  };
}
