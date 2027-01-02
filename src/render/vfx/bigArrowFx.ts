import * as THREE from 'three';
import { assetUrl } from '../../assetUrl';
import {
  BIG_ARROW_GROW_SEC,
  BIG_ARROW_HEIGHT_M,
  BIG_ARROW_LENGTH_M,
  BIG_ARROW_SIZE,
  BIG_ARROW_TIP_OFFSET_X,
  bigArrowScaleAtAge,
} from '../../sim/skills';
import type { TeamId, World } from '../../sim/types';

/** Max concurrent piercing Xuyên Vân Tiễn arrow meshes kept in the pool. */
export const BIG_ARROW_POOL_SIZE = 10;
export const BIG_ARROW_TEXTURE_URL = '/tamlo/bang-tien.webp';
export { BIG_ARROW_LENGTH_M, BIG_ARROW_HEIGHT_M, BIG_ARROW_TIP_OFFSET_X, BIG_ARROW_GROW_SEC };
const BIG_ARROW_FLIGHT_Y = 1.5;
const BIG_ARROW_TRAIL_INTERVAL_SEC = 0.035;

export const BIG_ARROW_AIM_LENGTH_M = 9.0;
export const BIG_ARROW_AIM_WIDTH_M = 1.4 * BIG_ARROW_SIZE;
const BIG_ARROW_AIM_SEGMENTS = 8;
const BIG_ARROW_AIM_RING_INNER = 2.1;
const BIG_ARROW_AIM_RING_OUTER = 2.24;
const BIG_ARROW_AIM_LIFT = 0.08;

export interface BigArrowAimRender {
  readonly dx: number;
  readonly dz: number;
  readonly fromX: number;
  readonly fromZ: number;
  readonly teamId: TeamId;
}

export interface BigArrowFxHandle {
  readonly group: THREE.Group;
  preload(): Promise<void>;
  warmup(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void;
  update(
    world: World,
    alpha: number,
    deltaSeconds: number,
    camera: THREE.Camera | undefined,
    isPointVisible: ((x: number, z: number) => boolean) | null,
    groundHeight: ((x: number, z: number) => number) | null,
    aim: BigArrowAimRender | null,
    onTrail?: (x: number, y: number, z: number, dirX: number, dirZ: number, teamId: TeamId) => void,
    frustum?: THREE.Frustum | null,
  ): void;
  clear(): void;
  dispose(): void;
}

const _vecF = new THREE.Vector3();
const _vecC = new THREE.Vector3();
const _vecN = new THREE.Vector3();
const _vecU = new THREE.Vector3();
const _basis = new THREE.Matrix4();
const _cullSphere = new THREE.Sphere();

/**
 * Orient a plane whose texture arrowhead points along local `+X` and front face normal is `+Z`
 * so that `+X` matches horizontal flight direction `(dirX, 0, dirZ)` and the plane rolls around
 * the flight axis to face the camera (axial billboard).
 */
export function orientBigArrowAxialBillboard(
  outQuat: THREE.Quaternion,
  dirX: number,
  dirZ: number,
  posX: number,
  posY: number,
  posZ: number,
  camX: number,
  camY: number,
  camZ: number,
): THREE.Quaternion {
  const fLen = Math.hypot(dirX, dirZ);
  if (fLen < 1e-6) {
    _vecF.set(1, 0, 0);
  } else {
    _vecF.set(dirX / fLen, 0, dirZ / fLen);
  }
  _vecC.set(camX - posX, camY - posY, camZ - posZ);
  const dot = _vecC.dot(_vecF);
  _vecN.copy(_vecC).addScaledVector(_vecF, -dot);
  if (_vecN.lengthSq() < 1e-6) {
    _vecN.set(0, 1, 0);
  } else {
    _vecN.normalize();
  }
  _vecU.crossVectors(_vecN, _vecF);
  if (_vecU.lengthSq() < 1e-6) {
    _vecU.set(0, 1, 0);
  } else {
    _vecU.normalize();
  }
  _basis.makeBasis(_vecF, _vecU, _vecN);
  outQuat.setFromRotationMatrix(_basis);
  return outQuat;
}

let cachedArrowTex: THREE.Texture | null = null;
let cachedArrowPromise: Promise<THREE.Texture | null> | null = null;

/** Preload `/tamlo/bang-tien.webp` once during Tam Lộ match loading so the first shot never hitches. */
export function preloadBigArrowTexture(): Promise<THREE.Texture | null> {
  if (cachedArrowTex) return Promise.resolve(cachedArrowTex);
  if (cachedArrowPromise) return cachedArrowPromise;
  if (typeof Image === 'undefined') return Promise.resolve(null);
  cachedArrowPromise = new Promise<THREE.Texture | null>((resolve) => {
    try {
      const loader = new THREE.TextureLoader();
      loader.load(
        assetUrl(BIG_ARROW_TEXTURE_URL),
        (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.needsUpdate = true;
          cachedArrowTex = tex;
          resolve(tex);
        },
        undefined,
        () => {
          cachedArrowPromise = null;
          resolve(null);
        },
      );
    } catch {
      cachedArrowPromise = null;
      resolve(null);
    }
  });
  return cachedArrowPromise;
}

function makeAimArrowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 256;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (!ctx) return null;
  ctx.clearRect(0, 0, w, h);

  // Soft ice-blue shaft fading from feet (x=0) toward the tip (x=w).
  const bodyGrad = ctx.createLinearGradient(0, 0, w, 0);
  bodyGrad.addColorStop(0.0, 'rgba(125, 211, 252, 0.72)');
  bodyGrad.addColorStop(0.55, 'rgba(125, 211, 252, 0.44)');
  bodyGrad.addColorStop(0.84, 'rgba(186, 230, 253, 0.28)');
  bodyGrad.addColorStop(1.0, 'rgba(224, 242, 254, 0.0)');

  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.24);
  ctx.lineTo(w * 0.74, h * 0.24);
  ctx.lineTo(w * 0.74, h * 0.08);
  ctx.lineTo(w * 0.99, h * 0.5);
  ctx.lineTo(w * 0.74, h * 0.92);
  ctx.lineTo(w * 0.74, h * 0.76);
  ctx.lineTo(0, h * 0.76);
  ctx.closePath();
  ctx.fill();

  // Crisp bright centre line + outer edges that also fade out near the end.
  const edgeGrad = ctx.createLinearGradient(0, 0, w, 0);
  edgeGrad.addColorStop(0.0, 'rgba(224, 242, 254, 0.92)');
  edgeGrad.addColorStop(0.65, 'rgba(125, 211, 252, 0.56)');
  edgeGrad.addColorStop(1.0, 'rgba(125, 211, 252, 0.0)');
  ctx.strokeStyle = edgeGrad;
  ctx.lineWidth = 2.6;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, h * 0.5);
  ctx.lineTo(w * 0.92, h * 0.5);
  ctx.strokeStyle = edgeGrad;
  ctx.lineWidth = 2.0;
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

interface ArrowTrack {
  prevX: number;
  prevZ: number;
  currX: number;
  currZ: number;
  lastTick: number;
  trailCd: number;
  ageSec: number;
  slotIdx: number;
}

/**
 * 100: recolours the cyan arrow art by team without a second texture: the red channel is how white a texel is, so white
 * highlights stay white while the cyan body turns blue (team 0) or red (team 1).
 */
function applyTeamTint(mat: THREE.MeshBasicMaterial, red: { value: number }): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTeamRed = red;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform float uTeamRed;\nvoid main() {')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 art = diffuseColor.rgb;
        vec3 blueArt = vec3(art.r * 0.75, mix(art.r, art.g, 0.32), art.b);
        vec3 redArt = vec3(max(art.g, art.b), art.r * 0.8, art.r * 0.7);
        diffuseColor.rgb = mix(blueArt, redArt, uTeamRed);`
      );
  };
  mat.customProgramCacheKey = () => 'bigArrowTeamTint';
}

const AIM_RING_COLOR: readonly [number, number] = [0x4f9dff, 0xff5a4a];

export function createBigArrowFx(): BigArrowFxHandle {
  const group = new THREE.Group();
  group.name = 'vfx-big-arrows';

  const arrowGeo = new THREE.PlaneGeometry(BIG_ARROW_LENGTH_M, BIG_ARROW_HEIGHT_M);
  arrowGeo.translate(BIG_ARROW_TIP_OFFSET_X, 0, 0);
  arrowGeo.computeBoundingSphere();

  const makeArrowMat = (team: TeamId): THREE.MeshBasicMaterial => {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: cachedArrowTex,
      transparent: true,
      opacity: cachedArrowTex ? 1 : 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    applyTeamTint(mat, { value: team });
    return mat;
  };
  const arrowMats = [makeArrowMat(0), makeArrowMat(1)] as const;

  const pool: THREE.Mesh[] = [];
  const slotUsed = new Array<boolean>(BIG_ARROW_POOL_SIZE).fill(false);
  for (let i = 0; i < BIG_ARROW_POOL_SIZE; i += 1) {
    const mesh = new THREE.Mesh(arrowGeo, arrowMats[0]);
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = true;
    mesh.renderOrder = 22;
    group.add(mesh);
    pool.push(mesh);
  }

  // Ground aim indicator: thin ring at archer's feet + segmented fading arrow guide.
  const aimRingGeo = new THREE.RingGeometry(BIG_ARROW_AIM_RING_INNER, BIG_ARROW_AIM_RING_OUTER, 48);
  aimRingGeo.rotateX(-Math.PI / 2);
  const aimRingMat = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const aimRing = new THREE.Mesh(aimRingGeo, aimRingMat);
  aimRing.visible = false;
  aimRing.castShadow = false;
  aimRing.receiveShadow = false;
  aimRing.renderOrder = 4;
  group.add(aimRing);

  const aimArrowGeo = new THREE.PlaneGeometry(BIG_ARROW_AIM_LENGTH_M, BIG_ARROW_AIM_WIDTH_M, BIG_ARROW_AIM_SEGMENTS, 1);
  aimArrowGeo.rotateX(-Math.PI / 2);
  const aimArrowTex = makeAimArrowTexture();
  const aimArrowMat = new THREE.MeshBasicMaterial({
    color: aimArrowTex ? 0xffffff : 0x7dd3fc,
    map: aimArrowTex,
    transparent: true,
    opacity: aimArrowTex ? 1.0 : 0.45,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const aimRed = { value: 0 };
  applyTeamTint(aimArrowMat, aimRed);
  const aimArrow = new THREE.Mesh(aimArrowGeo, aimArrowMat);
  aimArrow.visible = false;
  aimArrow.castShadow = false;
  aimArrow.receiveShadow = false;
  aimArrow.frustumCulled = false;
  aimArrow.renderOrder = 4;
  group.add(aimArrow);
  const aimPosAttr = aimArrowGeo.getAttribute('position') as THREE.BufferAttribute;

  const tracks = new Map<number, ArrowTrack>();
  const allocSlot = (): number => {
    for (let i = 0; i < BIG_ARROW_POOL_SIZE; i += 1) {
      if (!slotUsed[i]) {
        slotUsed[i] = true;
        return i;
      }
    }
    return -1;
  };
  const freeSlot = (idx: number): void => {
    if (idx < 0 || idx >= BIG_ARROW_POOL_SIZE) return;
    slotUsed[idx] = false;
    pool[idx]!.visible = false;
  };
  const applyTex = (tex: THREE.Texture | null): void => {
    if (!tex) return;
    for (const mat of arrowMats) {
      if (mat.map === tex) continue;
      mat.map = tex;
      mat.opacity = 1;
      mat.needsUpdate = true;
    }
  };
  if (cachedArrowTex) applyTex(cachedArrowTex);

  const liveIds = new Set<number>();
  let texKickoff = false;

  return {
    group,
    async preload(): Promise<void> {
      const tex = await preloadBigArrowTexture();
      applyTex(tex);
    },
    warmup(renderer, scene, camera): void {
      if (cachedArrowTex) applyTex(cachedArrowTex);
      else if (!texKickoff) {
        texKickoff = true;
        void preloadBigArrowTexture().then(applyTex);
      }
      if (renderer && scene && camera) {
        try {
          const prevVis = pool[0]!.visible;
          pool[0]!.visible = true;
          renderer.compile(scene, camera);
          pool[0]!.visible = prevVis;
        } catch {
          // Ignore headless compile stubs in tests.
        }
      }
    },
    update(world, alpha, deltaSeconds, camera, isPointVisible, groundHeight, aim, onTrail, frustum): void {
      if (!cachedArrowTex && !texKickoff) {
        texKickoff = true;
        void preloadBigArrowTexture().then(applyTex);
      } else if (cachedArrowTex && arrowMats[0].map !== cachedArrowTex) {
        applyTex(cachedArrowTex);
      }

      const dt = Math.max(0, deltaSeconds);
      const gy = (x: number, z: number): number => (groundHeight ? groundHeight(x, z) : 0);

      // Ground aim ring + fading ground arrow following archer's rendered position.
      if (aim && Math.hypot(aim.dx, aim.dz) > 1e-4) {
        const len = Math.hypot(aim.dx, aim.dz);
        const dx = aim.dx / len;
        const dz = aim.dz / len;
        const px = -dz;
        const pz = dx;
        const footY = gy(aim.fromX, aim.fromZ) + BIG_ARROW_AIM_LIFT;
        aimRing.position.set(aim.fromX, footY, aim.fromZ);
        aimRing.visible = true;
        aimRed.value = aim.teamId;
        aimRingMat.color.setHex(AIM_RING_COLOR[aim.teamId]);

        const halfW = BIG_ARROW_AIM_WIDTH_M * 0.5;
        const cols = BIG_ARROW_AIM_SEGMENTS + 1;
        for (let row = 0; row < 2; row += 1) {
          const side = row === 0 ? -halfW : halfW;
          for (let col = 0; col < cols; col += 1) {
            const dist = (col / BIG_ARROW_AIM_SEGMENTS) * BIG_ARROW_AIM_LENGTH_M;
            const wx = aim.fromX + dx * dist + px * side;
            const wz = aim.fromZ + dz * dist + pz * side;
            const wy = gy(wx, wz) + BIG_ARROW_AIM_LIFT;
            aimPosAttr.setXYZ(row * cols + col, wx, wy, wz);
          }
        }
        aimPosAttr.needsUpdate = true;
        aimArrow.visible = true;
      } else {
        aimRing.visible = false;
        aimArrow.visible = false;
      }

      // Flying piercing arrows (max 10 pooled meshes).
      const arrows = world.bigArrows;
      if (arrows.length === 0 && tracks.size === 0) return;

      liveIds.clear();
      const clampedAlpha = Math.max(0, Math.min(1, alpha));
      const tickRate = Math.max(1, world.config.tickRate || 60);
      const camX = camera?.position.x ?? 0;
      const camY = camera?.position.y ?? 20;
      const camZ = camera?.position.z ?? 0;

      for (let i = 0; i < arrows.length; i += 1) {
        const a = arrows[i]!;
        liveIds.add(a.id);
        let tr = tracks.get(a.id);
        if (!tr) {
          const slotIdx = allocSlot();
          if (slotIdx < 0) continue; // Cap strictly at 10 concurrent arrows.
          const stepDist = a.speed / tickRate;
          tr = {
            prevX: a.x - a.dx * stepDist,
            prevZ: a.z - a.dz * stepDist,
            currX: a.x,
            currZ: a.z,
            lastTick: world.tick,
            trailCd: 0,
            ageSec: 0,
            slotIdx,
          };
          tracks.set(a.id, tr);
        } else if (tr.lastTick !== world.tick) {
          const jumped = Math.hypot(a.x - tr.currX, a.z - tr.currZ) > Math.max(4, (a.speed / tickRate) * 6);
          if (jumped) {
            const stepDist = a.speed / tickRate;
            tr.prevX = a.x - a.dx * stepDist;
            tr.prevZ = a.z - a.dz * stepDist;
          } else {
            tr.prevX = tr.currX;
            tr.prevZ = tr.currZ;
          }
          tr.currX = a.x;
          tr.currZ = a.z;
          tr.lastTick = world.tick;
        }

        const ix = tr.prevX + (tr.currX - tr.prevX) * clampedAlpha;
        const iz = tr.prevZ + (tr.currZ - tr.prevZ) * clampedAlpha;
        const iy = gy(ix, iz) + BIG_ARROW_FLIGHT_Y;
        const mesh = pool[tr.slotIdx]!;
        mesh.material = arrowMats[a.teamId];

        const seen = !isPointVisible || isPointVisible(ix, iz);
        if (!seen) {
          mesh.visible = false;
          continue;
        }

        tr.ageSec += dt;
        mesh.position.set(ix, iy, iz);
        mesh.scale.setScalar(bigArrowScaleAtAge(a.ageTicks + clampedAlpha));
        orientBigArrowAxialBillboard(mesh.quaternion, a.dx, a.dz, ix, iy, iz, camX, camY, camZ);
        const onScreen = !frustum || frustum.intersectsSphere(_cullSphere.set(mesh.position, 8.0));
        mesh.visible = onScreen;

        if (onScreen && onTrail) {
          tr.trailCd -= dt;
          if (tr.trailCd <= 0) {
            tr.trailCd = BIG_ARROW_TRAIL_INTERVAL_SEC;
            const tailX = ix - a.dx * 5.5;
            const tailZ = iz - a.dz * 5.5;
            const tailY = gy(tailX, tailZ) + BIG_ARROW_FLIGHT_Y;
            onTrail(tailX, tailY, tailZ, a.dx, a.dz, a.teamId);
          }
        }
      }

      for (const [id, tr] of tracks) {
        if (liveIds.has(id)) continue;
        freeSlot(tr.slotIdx);
        tracks.delete(id);
      }
    },
    clear(): void {
      aimRing.visible = false;
      aimArrow.visible = false;
      for (const tr of tracks.values()) freeSlot(tr.slotIdx);
      tracks.clear();
    },
    dispose(): void {
      group.removeFromParent();
      tracks.clear();
      pool.length = 0;
      arrowGeo.dispose();
      for (const mat of arrowMats) mat.dispose();
      aimRingGeo.dispose();
      aimRingMat.dispose();
      aimArrowGeo.dispose();
      aimArrowMat.dispose();
      aimArrowTex?.dispose();
    },
  };
}
