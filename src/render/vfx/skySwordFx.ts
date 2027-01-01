import * as THREE from 'three';
import { assetUrl } from '../../assetUrl';
import { loadSharedWeaponGeometry } from '../character/model';
import { THIEN_KIEM_CHARGE_TICKS, THIEN_KIEM_DROP_TICKS } from '../../sim/skills';
import type { SimEvent, World } from '../../sim/types';

/** Max concurrent Thiên Kiếm Giáng swords kept in the pool (<= 3 draw calls per active sword). */
export const SKY_SWORD_POOL_SIZE = 6;
export const SKY_SWORD_GLB_URL = '/models/sword-kiem-khach.glb';
/** Hand sword scale in `characterModels.ts` is 1.3; sky sword is exactly 5x hand size. */
export const SKY_SWORD_HAND_SCALE = 1.3;
export const SKY_SWORD_SIZE_MULT = 5;
export const SKY_SWORD_SCALE = SKY_SWORD_HAND_SCALE * SKY_SWORD_SIZE_MULT;
/** Tip spawn height above ground during charge (~14m above target). */
export const SKY_SWORD_SPAWN_HEIGHT_M = 14.0;
/** Fraction of total sword length embedded into the ground when planted. */
export const SKY_SWORD_EMBED_FRAC = 0.15;
export const SKY_SWORD_STAND_SEC = 0.45;
export const SKY_SWORD_FADE_SEC = 0.3;

export interface SkySwordFxHandle {
  readonly group: THREE.Group;
  preload(): Promise<void>;
  warmup(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void;
  onStart(ev: Extract<SimEvent, { type: 'skySwordStart' }>, world: World): void;
  onLand(ev: Extract<SimEvent, { type: 'skySwordLand' }>, world: World): void;
  update(
    world: World,
    alpha: number,
    deltaSeconds: number,
    camera: THREE.Camera | undefined,
    isPointVisible: ((x: number, z: number) => boolean) | null,
    groundHeight: ((x: number, z: number) => number) | null,
    resolveTargetPos: (id: number) => { readonly x: number; readonly z: number } | null,
    frustum?: THREE.Frustum | null,
  ): void;
  getActiveCount(): number;
  clear(): void;
  dispose(): void;
}

const SWORD_VERT = /* glsl */ `
varying vec3 vNormalView;
varying vec3 vViewPos;
varying float vLocalY;
void main() {
  vLocalY = position.y;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mv.xyz;
  vNormalView = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mv;
}
`;

const SWORD_FRAG = /* glsl */ `
uniform float uOpacity;
uniform float uTipMinY;
uniform float uTipMaxY;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying float vLocalY;
void main() {
  vec3 N = normalize(vNormalView);
  vec3 V = normalize(vViewPos);
  float rim = pow(1.0 - abs(dot(N, V)), 1.75);
  float h = clamp((vLocalY - uTipMinY) / max(0.001, uTipMaxY - uTipMinY), 0.0, 1.0);
  vec3 core = mix(vec3(1.18, 0.72, 0.12), vec3(1.85, 1.48, 0.42), h);
  vec3 edge = vec3(2.45, 2.22, 1.25);
  vec3 col = mix(core, edge, rim * 0.85);
  gl_FragColor = vec4(col, uOpacity);
}
`;

function makeGlowAuraTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (!ctx) return null;
  const g = ctx.createRadialGradient(size * 0.5, size * 0.5, 2, size * 0.5, size * 0.5, size * 0.5);
  g.addColorStop(0.0, 'rgba(255, 250, 210, 0.92)');
  g.addColorStop(0.28, 'rgba(255, 212, 74, 0.58)');
  g.addColorStop(0.62, 'rgba(245, 158, 11, 0.22)');
  g.addColorStop(1.0, 'rgba(245, 158, 11, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLightColumnTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 64;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (!ctx) return null;
  const hg = ctx.createLinearGradient(0, 0, w, 0);
  hg.addColorStop(0.0, 'rgba(255, 215, 70, 0.0)');
  hg.addColorStop(0.32, 'rgba(255, 224, 102, 0.34)');
  hg.addColorStop(0.5, 'rgba(255, 252, 220, 0.92)');
  hg.addColorStop(0.68, 'rgba(255, 224, 102, 0.34)');
  hg.addColorStop(1.0, 'rgba(255, 215, 70, 0.0)');
  ctx.fillStyle = hg;
  ctx.fillRect(0, 0, w, h);

  ctx.globalCompositeOperation = 'destination-in';
  const vg = ctx.createLinearGradient(0, 0, 0, h);
  vg.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  vg.addColorStop(0.22, 'rgba(255,255,255,0.92)');
  vg.addColorStop(0.85, 'rgba(255,255,255,0.95)');
  vg.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFallbackSwordGeometry(): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(0.14, 1.46, 6);
  geo.translate(0, 0.32, 0);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

let cachedSwordGeo: THREE.BufferGeometry | null = null;
let cachedSwordGeoPromise: Promise<THREE.BufferGeometry | null> | null = null;

/** Preload the shared `sword-kiem-khach.glb` geometry once (reuses `model.ts` gltfCache, zero texture duplication). */
export function preloadSkySwordGeometry(): Promise<THREE.BufferGeometry | null> {
  if (cachedSwordGeo) return Promise.resolve(cachedSwordGeo);
  if (cachedSwordGeoPromise) return cachedSwordGeoPromise;
  cachedSwordGeoPromise = loadSharedWeaponGeometry(assetUrl(SKY_SWORD_GLB_URL)).then((geo) => {
    if (geo) {
      geo.computeBoundingBox();
      cachedSwordGeo = geo;
    } else {
      cachedSwordGeoPromise = null;
    }
    return geo;
  });
  return cachedSwordGeoPromise;
}

interface SkySwordSlot {
  active: boolean;
  actor: number;
  targetId: number;
  startTick: number;
  commitTick: number;
  landTick: number;
  committed: boolean;
  landed: boolean;
  x: number;
  z: number;
  ageSec: number;
  afterLandSec: number;
  readonly swordMesh: THREE.Mesh;
  readonly swordMat: THREE.ShaderMaterial;
  readonly auraMesh: THREE.Mesh;
  readonly auraMat: THREE.MeshBasicMaterial;
  readonly colMesh: THREE.Mesh;
  readonly colMat: THREE.MeshBasicMaterial;
}

const _cullSphere = new THREE.Sphere();

export function createSkySwordFx(): SkySwordFxHandle {
  const group = new THREE.Group();
  group.name = 'vfx-sky-swords';

  const fallbackGeo = makeFallbackSwordGeometry();
  let sharedGeo: THREE.BufferGeometry = cachedSwordGeo ?? fallbackGeo;
  let geoMinY = -0.41;
  let geoMaxY = 1.05;

  const syncGeoMetrics = (geo: THREE.BufferGeometry): void => {
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    if (bb) {
      geoMinY = bb.min.y;
      geoMaxY = bb.max.y;
    }
  };
  syncGeoMetrics(sharedGeo);

  const auraGeo = new THREE.PlaneGeometry(5.6, 11.2);
  const colGeo = new THREE.PlaneGeometry(1.05, 18.0);
  colGeo.translate(0, 9.0, 0);
  const auraTex = makeGlowAuraTexture();
  const colTex = makeLightColumnTexture();

  const slots: SkySwordSlot[] = [];
  for (let i = 0; i < SKY_SWORD_POOL_SIZE; i += 1) {
    const swordMat = new THREE.ShaderMaterial({
      vertexShader: SWORD_VERT,
      fragmentShader: SWORD_FRAG,
      uniforms: {
        uOpacity: { value: 0 },
        uTipMinY: { value: geoMinY },
        uTipMaxY: { value: geoMaxY },
      },
      transparent: true,
      depthWrite: true,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    const swordMesh = new THREE.Mesh(sharedGeo, swordMat);
    swordMesh.visible = false;
    swordMesh.castShadow = false;
    swordMesh.receiveShadow = false;
    swordMesh.frustumCulled = true;
    swordMesh.renderOrder = 20;
    // Tip of sword-kiem-khach.glb is at +Y; flip 180 deg around X so tip points straight down.
    swordMesh.rotation.x = Math.PI;
    swordMesh.scale.setScalar(SKY_SWORD_SCALE);

    const auraMat = new THREE.MeshBasicMaterial({
      color: 0xffdf6b,
      map: auraTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const auraMesh = new THREE.Mesh(auraGeo, auraMat);
    auraMesh.visible = false;
    auraMesh.castShadow = false;
    auraMesh.receiveShadow = false;
    auraMesh.frustumCulled = true;
    auraMesh.renderOrder = 19;

    const colMat = new THREE.MeshBasicMaterial({
      color: 0xffe484,
      map: colTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const colMesh = new THREE.Mesh(colGeo, colMat);
    colMesh.visible = false;
    colMesh.castShadow = false;
    colMesh.receiveShadow = false;
    colMesh.frustumCulled = true;
    colMesh.renderOrder = 18;

    group.add(colMesh, auraMesh, swordMesh);
    slots.push({
      active: false,
      actor: -1,
      targetId: -1,
      startTick: 0,
      commitTick: 0,
      landTick: 0,
      committed: false,
      landed: false,
      x: 0,
      z: 0,
      ageSec: 0,
      afterLandSec: 0,
      swordMesh,
      swordMat,
      auraMesh,
      auraMat,
      colMesh,
      colMat,
    });
  }

  const applySharedGeo = (geo: THREE.BufferGeometry | null): void => {
    if (!geo || geo === sharedGeo) return;
    sharedGeo = geo;
    syncGeoMetrics(geo);
    for (const s of slots) {
      s.swordMesh.geometry = geo;
      s.swordMat.uniforms.uTipMinY!.value = geoMinY;
      s.swordMat.uniforms.uTipMaxY!.value = geoMaxY;
    }
  };
  if (cachedSwordGeo) applySharedGeo(cachedSwordGeo);

  const hideSlot = (s: SkySwordSlot): void => {
    s.active = false;
    s.swordMesh.visible = false;
    s.auraMesh.visible = false;
    s.colMesh.visible = false;
    s.swordMat.uniforms.uOpacity!.value = 0;
    s.auraMat.opacity = 0;
    s.colMat.opacity = 0;
  };

  const allocSlot = (): SkySwordSlot => {
    let oldest = slots[0]!;
    let maxScore = -1;
    for (const s of slots) {
      if (!s.active) return s;
      const score = (s.landed ? 10 : 0) + s.ageSec;
      if (score > maxScore) {
        maxScore = score;
        oldest = s;
      }
    }
    return oldest;
  };

  let geoKickoff = false;

  return {
    group,
    async preload(): Promise<void> {
      const geo = await preloadSkySwordGeometry();
      applySharedGeo(geo);
    },
    warmup(renderer, scene, camera): void {
      if (cachedSwordGeo) applySharedGeo(cachedSwordGeo);
      else if (!geoKickoff) {
        geoKickoff = true;
        void preloadSkySwordGeometry().then(applySharedGeo);
      }
      if (renderer && scene && camera) {
        try {
          const s0 = slots[0]!;
          const prevS = s0.swordMesh.visible;
          const prevA = s0.auraMesh.visible;
          const prevC = s0.colMesh.visible;
          s0.swordMesh.visible = true;
          s0.auraMesh.visible = true;
          s0.colMesh.visible = true;
          renderer.compile(scene, camera);
          s0.swordMesh.visible = prevS;
          s0.auraMesh.visible = prevA;
          s0.colMesh.visible = prevC;
        } catch {
          // Ignore headless compile stubs in tests.
        }
      }
    },
    onStart(ev, world): void {
      if (!cachedSwordGeo && !geoKickoff) {
        geoKickoff = true;
        void preloadSkySwordGeometry().then(applySharedGeo);
      }
      const s = allocSlot();
      const target = world.fighters.find((f) => f.id === ev.targetId);
      s.active = true;
      s.actor = ev.actor;
      s.targetId = ev.targetId;
      s.startTick = ev.tick;
      s.commitTick = ev.tick + THIEN_KIEM_CHARGE_TICKS;
      s.landTick = ev.landTick;
      s.committed = false;
      s.landed = false;
      s.x = target ? target.x : 0;
      s.z = target ? target.z : 0;
      s.ageSec = 0;
      s.afterLandSec = 0;
    },
    onLand(ev): void {
      const match = slots.find(
        (s) => s.active && !s.landed && s.actor === ev.actor && s.targetId === ev.targetId,
      );
      if (!match) return;
      match.committed = true;
      match.landed = true;
      match.x = ev.x;
      match.z = ev.z;
      match.afterLandSec = 0;
    },
    update(world, alpha, deltaSeconds, camera, isPointVisible, groundHeight, resolveTargetPos, frustum): void {
      const dt = Math.max(0, deltaSeconds);
      const gy = (x: number, z: number): number => (groundHeight ? groundHeight(x, z) : 0);
      const curTick = world.tick + Math.max(0, Math.min(1, alpha));
      const totalLen = Math.max(0.5, (geoMaxY - geoMinY) * SKY_SWORD_SCALE);
      const tipToOrigin = geoMaxY * SKY_SWORD_SCALE;
      const midOffset = ((geoMaxY - geoMinY) * 0.5 - geoMaxY) * SKY_SWORD_SCALE;
      const camX = camera?.position.x ?? 0;
      const camZ = camera?.position.z ?? 10;

      for (const s of slots) {
        if (!s.active) continue;
        s.ageSec += dt;

        // If caster dies before charge finishes, cancel immediately (no drop hit will occur).
        if (!s.committed) {
          if (curTick >= s.commitTick) {
            s.committed = true;
          } else {
            const caster = world.fighters.find((f) => f.id === s.actor);
            if (!caster || caster.state === 'dead' || caster.hp <= 0 || caster.cast?.skillId !== 'thienKiem') {
              hideSlot(s);
              continue;
            }
          }
        }

        if (!s.landed) {
          const live = resolveTargetPos(s.targetId);
          if (live) {
            s.x = live.x;
            s.z = live.z;
          }
          if (curTick >= s.landTick) {
            s.landed = true;
            s.afterLandSec = 0;
          }
        } else {
          s.afterLandSec += dt;
        }

        const totalAfter = SKY_SWORD_STAND_SEC + SKY_SWORD_FADE_SEC;
        if (s.landed && s.afterLandSec >= totalAfter) {
          hideSlot(s);
          continue;
        }

        const groundY = gy(s.x, s.z);
        const startTipY = groundY + SKY_SWORD_SPAWN_HEIGHT_M;
        const plantedTipY = groundY - totalLen * SKY_SWORD_EMBED_FRAC;
        let tipY = startTipY;
        let swordAlpha = 1;
        let auraAlpha = 0.72;
        let colAlpha = 0.65;

        if (!s.landed) {
          if (curTick < s.commitTick) {
            // Charge phase: appear high above target head, glow intensifies.
            const u = Math.max(0, Math.min(1, (curTick - s.startTick) / Math.max(1, THIEN_KIEM_CHARGE_TICKS)));
            tipY = startTipY;
            swordAlpha = Math.min(1, 0.35 + u * 2.0);
            auraAlpha = 0.35 + 0.55 * u;
            colAlpha = 0.3 + 0.5 * u;
          } else {
            // Drop phase: accelerating fall (quadratic ease-in) landing exactly at `landTick`.
            const u = Math.max(0, Math.min(1, (curTick - s.commitTick) / Math.max(1, THIEN_KIEM_DROP_TICKS)));
            tipY = startTipY + (plantedTipY - startTipY) * (u * u);
            swordAlpha = 1;
            auraAlpha = 0.9;
            colAlpha = 0.85;
          }
        } else {
          tipY = plantedTipY;
          if (s.afterLandSec < SKY_SWORD_STAND_SEC) {
            const u = s.afterLandSec / Math.max(0.001, SKY_SWORD_STAND_SEC);
            swordAlpha = 1;
            auraAlpha = 0.65 * (1 - 0.65 * u);
            colAlpha = 0.55 * (1 - u);
          } else {
            const u = Math.max(0, Math.min(1, (s.afterLandSec - SKY_SWORD_STAND_SEC) / SKY_SWORD_FADE_SEC));
            swordAlpha = 1 - u;
            auraAlpha = 0.22 * (1 - u);
            colAlpha = 0;
          }
        }

        const seen = !isPointVisible || isPointVisible(s.x, s.z);
        const onScreen = !frustum || frustum.intersectsSphere(_cullSphere.set(s.swordMesh.position, 18));
        if (!seen || !onScreen) {
          s.swordMesh.visible = false;
          s.auraMesh.visible = false;
          s.colMesh.visible = false;
          continue;
        }

        const originY = tipY + tipToOrigin;
        const yawToCam = Math.atan2(camX - s.x, camZ - s.z);

        s.swordMesh.position.set(s.x, originY, s.z);
        s.swordMesh.rotation.set(Math.PI, yawToCam, 0);
        s.swordMat.uniforms.uOpacity!.value = swordAlpha;
        s.swordMesh.visible = swordAlpha > 0.01;

        s.auraMesh.position.set(s.x, originY + midOffset, s.z);
        s.auraMesh.rotation.set(0, yawToCam, 0);
        s.auraMat.opacity = auraAlpha;
        s.auraMesh.visible = auraAlpha > 0.01;

        s.colMesh.position.set(s.x, groundY + 0.05, s.z);
        s.colMesh.rotation.set(0, yawToCam, 0);
        s.colMat.opacity = colAlpha;
        s.colMesh.visible = colAlpha > 0.01;
      }
    },
    getActiveCount(): number {
      let n = 0;
      for (const s of slots) if (s.active) n += 1;
      return n;
    },
    clear(): void {
      for (const s of slots) hideSlot(s);
    },
    dispose(): void {
      group.removeFromParent();
      for (const s of slots) {
        s.swordMat.dispose();
        s.auraMat.dispose();
        s.colMat.dispose();
      }
      slots.length = 0;
      fallbackGeo.dispose();
      auraGeo.dispose();
      colGeo.dispose();
      auraTex?.dispose();
      colTex?.dispose();
    },
  };
}
