import * as THREE from 'three';
import { COT_TRAN_RADIUS } from '../../sim/skills';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { isActorVisibleToTeam, isTamLoPointVisibleToTeam } from '../../sim/tamLo/vision';
import type { TeamId, World } from '../../sim/types';

/** Max concurrent U Minh Cốt Trận zones kept in the pool (active hero zones + death remnants). */
export const COT_TRAN_POOL_SIZE = 10;
/** Number of skull/skeleton pictures lying flat on the ground per zone (single InstancedMesh draw call). */
export const COT_TRAN_SKULLS_PER_ZONE = 8;
/** Exact draw call count per active zone: 1 terrain-conforming disc + 1 InstancedMesh. */
export const COT_TRAN_DRAW_CALLS_PER_ZONE = 2;
/** Remnant fade-out duration during the last 1.0 real second (48 ticks). */
export const COT_TRAN_FADE_TICKS = TAM_LO_TICKS_PER_REAL_SEC;

const DISC_RINGS = 4;
const DISC_SEGMENTS = 48;
const ATLAS_SIZE = 1024;
const TILE_SIZE = ATLAS_SIZE / 2;

export interface CotTranFxHandle {
  readonly group: THREE.Group;
  warmup(renderer?: THREE.WebGLRenderer, scene?: THREE.Scene, camera?: THREE.Camera): void;
  update(
    world: World,
    deltaSeconds: number,
    localTeamId: TeamId,
    camera: THREE.Camera | undefined,
    groundHeight: ((x: number, z: number) => number) | null,
    getFighterRenderPos?: ((id: number) => { readonly x: number; readonly z: number } | null) | null,
    frustum?: THREE.Frustum | null,
  ): void;
  getActiveCount(): number;
  getDrawCallsPerZone(): number;
  clear(): void;
  dispose(): void;
}

const DISC_VERT = /* glsl */ `
varying vec2 vLocalXZ;
void main() {
  vLocalXZ = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const DISC_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform float uRadius;
varying vec2 vLocalXZ;
void main() {
  float dist = length(vLocalXZ);
  float r = dist / max(0.001, uRadius);
  if (r > 1.0) discard;

  float breath = 0.86 + 0.14 * sin(uTime * 2.5);
  float angle = atan(vLocalXZ.y, vLocalXZ.x);

  // Very light golden tint across the interior so ground terrain stays crisp and readable.
  float fill = (0.07 + 0.04 * smoothstep(0.0, 0.92, r)) * breath;

  // Bright, crisp outer 5m boundary rim so exact zone radius is unmistakable.
  float outerRim = smoothstep(0.935, 0.97, r) * (1.0 - smoothstep(0.986, 1.0, r));
  float outerGlow = smoothstep(0.86, 0.955, r) * (1.0 - smoothstep(0.97, 1.0, r)) * 0.18;

  // Subtle dashed arcane ring inside for bone-formation visual identity.
  float midRingMask = smoothstep(0.585, 0.60, r) * (1.0 - smoothstep(0.605, 0.62, r));
  float midDash = smoothstep(0.08, 0.35, 0.5 + 0.5 * sin(angle * 12.0 + uTime * 0.45));
  float midRing = midRingMask * midDash * 0.24 * breath;

  // Gentle drifting inner mist arcs.
  float wisp = (0.5 + 0.5 * sin(angle * 5.0 - uTime * 0.8 + r * 6.0)) * smoothstep(0.18, 0.78, r) * (1.0 - smoothstep(0.78, 0.94, r)) * 0.07;

  float alpha = clamp((fill + outerRim * 0.64 + outerGlow + midRing + wisp) * uAlpha, 0.0, 0.88);
  if (alpha < 0.008) discard;

  vec3 baseCol = vec3(0.80, 0.60, 0.14);
  vec3 rimCol = vec3(1.0, 0.93, 0.52);
  vec3 col = mix(baseCol, rimCol, clamp(outerRim * 0.9 + midRing * 0.8 + outerGlow * 0.5, 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

const SKULL_VERT = /* glsl */ `
attribute vec2 aTile;
attribute float aAlpha;
varying vec2 vUv;
varying float vAlpha;
varying vec2 vPos;
void main() {
  vUv = aTile + uv * 0.5;
  vAlpha = aAlpha;
  vPos = position.xz;
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const SKULL_FRAG = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying vec2 vPos;
void main() {
  // Slow heat-haze ripple: the faces seem to writhe under the ground.
  vec2 wob = vec2(sin(vPos.y * 9.0 + uTime * 1.7), cos(vPos.x * 8.0 - uTime * 1.3)) * 0.0045;
  vec4 tex = texture2D(uAtlas, vUv + wob);
  float alpha = tex.a * vAlpha;
  if (alpha < 0.012) discard;
  gl_FragColor = vec4(tex.rgb, alpha);
}
`;

/** Deterministic integer hash mapped to [0, 1). */
function hash01(seed: number): number {
  let x = seed | 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = x ^ (x >>> 16);
  return (x >>> 0) / 4294967296;
}

function createPolarDiscGeometry(radius: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Center vertex (0)
  positions.push(0, 0, 0);
  uvs.push(0.5, 0.5);

  for (let ri = 1; ri <= DISC_RINGS; ri += 1) {
    const r = (ri / DISC_RINGS) * radius;
    for (let si = 0; si < DISC_SEGMENTS; si += 1) {
      const a = (si / DISC_SEGMENTS) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      positions.push(x, 0, z);
      uvs.push(0.5 + x / (radius * 2), 0.5 + z / (radius * 2));
    }
  }

  // Inner fan
  for (let si = 0; si < DISC_SEGMENTS; si += 1) {
    const next = (si + 1) % DISC_SEGMENTS;
    indices.push(0, 1 + next, 1 + si);
  }
  // Concentric rings
  for (let ri = 1; ri < DISC_RINGS; ri += 1) {
    const innerStart = 1 + (ri - 1) * DISC_SEGMENTS;
    const outerStart = 1 + ri * DISC_SEGMENTS;
    for (let si = 0; si < DISC_SEGMENTS; si += 1) {
      const next = (si + 1) % DISC_SEGMENTS;
      const a = innerStart + si;
      const b = innerStart + next;
      const c = outerStart + si;
      const d = outerStart + next;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

const INK = '#0b0704';
const BONE_LIT = '#d8c99c';
const BONE_MID = '#857046';
const BONE_DARK = '#2a1e0e';

function strokeBone(ctx: CanvasRenderingContext2D, pts: readonly number[], width: number): void {
  const w = width * 1.5;
  for (const pass of [0, 1, 2] as const) {
    ctx.strokeStyle = pass === 0 ? INK : pass === 1 ? BONE_MID : BONE_LIT;
    ctx.globalAlpha = pass === 2 ? 0.55 : 1;
    ctx.lineWidth = pass === 0 ? w + 7 : pass === 1 ? w : w * 0.34;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0]!, pts[1]!);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i]!, pts[i + 1]!);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** Long clawed hand: thin crooked fingers ending in points. */
function drawClaw(ctx: CanvasRenderingContext2D, x: number, y: number, rot: number, s: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(s, s);
  for (let i = 0; i < 5; i += 1) {
    const a = -0.95 + i * 0.44;
    const l = i === 0 ? 34 : 52 - Math.abs(i - 2.3) * 7;
    strokeBone(ctx, [0, 0, Math.sin(a) * l * 0.5, -Math.cos(a) * l * 0.5, Math.sin(a * 0.72) * l, -Math.cos(a * 0.72) * l], 5);
  }
  ctx.restore();
}

/** Gaunt screaming skull (about 200 x 300 units, centred): slanted hollow sockets, dropped jaw, long broken teeth. */
function drawScreamingSkull(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, rot: number, seed: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(s, s);

  const outline = (): void => {
    ctx.beginPath();
    ctx.moveTo(0, -140);
    ctx.bezierCurveTo(74, -142, 104, -84, 96, -24);
    ctx.lineTo(100, 2);
    ctx.lineTo(76, 34);
    ctx.lineTo(66, 104);
    ctx.lineTo(38, 146);
    ctx.lineTo(0, 154);
    ctx.lineTo(-38, 146);
    ctx.lineTo(-66, 104);
    ctx.lineTo(-76, 34);
    ctx.lineTo(-100, 2);
    ctx.lineTo(-96, -24);
    ctx.bezierCurveTo(-104, -84, -74, -142, 0, -140);
    ctx.closePath();
  };
  // soft black shadow around the head, then the bone itself
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.95)';
  ctx.shadowBlur = 34;
  ctx.fillStyle = INK;
  outline();
  ctx.fill();
  ctx.restore();
  const g = ctx.createRadialGradient(-14, -78, 8, 0, -10, 168);
  g.addColorStop(0, BONE_LIT);
  g.addColorStop(0.42, BONE_MID);
  g.addColorStop(0.8, BONE_DARK);
  g.addColorStop(1, INK);
  ctx.fillStyle = g;
  outline();
  ctx.fill();

  ctx.fillStyle = INK;
  for (const k of [-1, 1] as const) {
    // sunken temple and cheek
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.moveTo(k * 92, -70);
    ctx.quadraticCurveTo(k * 66, -48, k * 90, -18);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(k * 74, 36);
    ctx.quadraticCurveTo(k * 44, 58, k * 62, 108);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    // eye socket slanting down toward the nose, like a scowl
    ctx.beginPath();
    ctx.moveTo(k * 12, -14);
    ctx.lineTo(k * 30, -38);
    ctx.quadraticCurveTo(k * 66, -66, k * 84, -52);
    ctx.quadraticCurveTo(k * 88, -4, k * 54, 8);
    ctx.quadraticCurveTo(k * 24, 10, k * 12, -14);
    ctx.closePath();
    ctx.fill();
    // dim ember deep inside the socket
    const e = ctx.createRadialGradient(k * 46, -20, 1, k * 46, -20, 17);
    e.addColorStop(0, 'rgba(255,96,24,0.95)');
    e.addColorStop(0.35, 'rgba(190,30,8,0.6)');
    e.addColorStop(1, 'rgba(120,10,0,0)');
    ctx.fillStyle = e;
    ctx.fillRect(k * 46 - 18, -38, 36, 36);
    ctx.fillStyle = INK;
  }
  // nose hole
  ctx.beginPath();
  ctx.moveTo(0, 8);
  ctx.lineTo(17, 42);
  ctx.lineTo(4, 36);
  ctx.lineTo(-4, 36);
  ctx.lineTo(-17, 42);
  ctx.closePath();
  ctx.fill();
  // wide open screaming mouth
  ctx.beginPath();
  ctx.moveTo(-46, 60);
  ctx.quadraticCurveTo(0, 46, 46, 60);
  ctx.quadraticCurveTo(50, 104, 26, 132);
  ctx.quadraticCurveTo(0, 142, -26, 132);
  ctx.quadraticCurveTo(-50, 104, -46, 60);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = BONE_LIT;
  for (let i = 0; i < 8; i += 1) {
    if (i === seed % 8) continue; // one missing tooth
    const tx = -40 + i * 10.4;
    const len = 15 + hash01(seed * 31 + i) * 15;
    const ty = 56 - 3.5 * Math.cos((tx + 4) / 30);
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx + 8.6, ty);
    ctx.lineTo(tx + 4.3, ty + len);
    ctx.closePath();
    ctx.fill();
    if (i > 0 && i < 7) {
      const bx = tx * 0.62;
      ctx.beginPath();
      ctx.moveTo(bx, 133);
      ctx.lineTo(bx + 6.4, 133);
      ctx.lineTo(bx + 3.2, 133 - len * 0.72);
      ctx.closePath();
      ctx.fill();
    }
  }
  // cracks
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  const m = seed % 2 === 0 ? 1 : -1;
  ctx.moveTo(m * 18, -138);
  ctx.lineTo(m * 26, -112);
  ctx.lineTo(m * 14, -94);
  ctx.lineTo(m * 32, -70);
  ctx.lineTo(m * 26, -50);
  ctx.moveTo(m * 14, -94);
  ctx.lineTo(m * -8, -82);
  ctx.moveTo(m * -60, -110);
  ctx.lineTo(m * -48, -86);
  ctx.stroke();
  ctx.restore();
}

function drawRibcage(ctx: CanvasRenderingContext2D, cx: number, top: number, pairs: number, w: number): void {
  strokeBone(ctx, [cx, top, cx + 3, top + pairs * 15, cx - 2, top + pairs * 30 + 16], 12);
  for (let i = 0; i < pairs; i += 1) {
    const y = top + 14 + i * 29;
    const ww = w * (1 - i * 0.13);
    for (const k of [-1, 1] as const) {
      strokeBone(ctx, [cx + k * 8, y, cx + k * ww * 0.62, y - 8, cx + k * ww, y + 12, cx + k * ww * 0.94, y + 36, cx + k * ww * 0.56, y + 52], 8);
    }
  }
}

/** Four pictures seen from straight above: they are laid flat on the ground. */
function drawGroundBones(ctx: CanvasRenderingContext2D, ox: number, oy: number, variant: number): void {
  const S = TILE_SIZE;
  const c = S * 0.5;
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, S, S);
  ctx.clip();
  ctx.translate(ox, oy);
  const k = S / 512;
  ctx.scale(k, k);
  const m = c / k;
  if (variant === 0) {
    drawScreamingSkull(ctx, m, m, 1.5, 0, 3);
  } else if (variant === 1) {
    drawRibcage(ctx, m, 236, 5, 104);
    strokeBone(ctx, [m - 96, 250, m - 176, 210, m - 168, 118], 11);
    drawClaw(ctx, m - 168, 118, -0.12, 1.25);
    strokeBone(ctx, [m + 96, 250, m + 180, 232, m + 186, 134], 11);
    drawClaw(ctx, m + 186, 134, 0.2, 1.25);
    drawScreamingSkull(ctx, m, 140, 0.78, 0.1, 6);
  } else if (variant === 2) {
    drawRibcage(ctx, m - 20, 252, 5, 96);
    strokeBone(ctx, [m - 108, 268, m - 186, 322, m - 172, 424], 11);
    drawClaw(ctx, m - 172, 424, 3.0, 1.15);
    strokeBone(ctx, [m + 70, 262, m + 150, 196, m + 168, 104], 11);
    drawClaw(ctx, m + 168, 104, 0.1, 1.35);
    drawScreamingSkull(ctx, m - 30, 152, 0.82, -0.22, 1);
  } else {
    drawClaw(ctx, 104, 380, -0.5, 1.9);
    drawClaw(ctx, 408, 380, 0.5, 1.9);
    drawScreamingSkull(ctx, m, 224, 1.12, -0.05, 4);
  }
  // Decay: deterministic holes and scratches so the bones look half swallowed by the earth.
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 150; i += 1) {
    const x = hash01(variant * 977 + i * 13 + 1) * 512;
    const y = hash01(variant * 577 + i * 29 + 5) * 512;
    const r = 3 + hash01(variant * 131 + i * 7 + 9) * 15;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(0,0,0,0.62)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Fade to nothing well before the tile edge.
  ctx.globalCompositeOperation = 'destination-in';
  const edge = ctx.createRadialGradient(m, m, 130, m, m, 254);
  edge.addColorStop(0, 'rgba(0,0,0,1)');
  edge.addColorStop(0.72, 'rgba(0,0,0,0.85)');
  edge.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 512, 512);
  ctx.restore();
}

let cachedAtlasTex: THREE.CanvasTexture | null = null;
function getSharedSkullAtlasTexture(): THREE.CanvasTexture | null {
  if (cachedAtlasTex) return cachedAtlasTex;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = ATLAS_SIZE;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (!ctx) return null;
  ctx.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  drawGroundBones(ctx, 0, 0, 0);
  drawGroundBones(ctx, TILE_SIZE, 0, 1);
  drawGroundBones(ctx, 0, TILE_SIZE, 2);
  drawGroundBones(ctx, TILE_SIZE, TILE_SIZE, 3);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedAtlasTex = tex;
  return tex;
}

interface SkullInstanceState {
  ox: number;
  oz: number;
  size: number;
  rot: number;
  tileX: number;
  tileY: number;
  period: number;
  offset: number;
  lastCycle: number;
}

interface CotTranSlot {
  active: boolean;
  zoneKey: string;
  seed: number;
  x: number;
  z: number;
  lastMeshX: number;
  lastMeshZ: number;
  opacity: number;
  readonly discGeo: THREE.BufferGeometry;
  readonly discMesh: THREE.Mesh;
  readonly discMat: THREE.ShaderMaterial;
  readonly skullsMesh: THREE.InstancedMesh;
  readonly tileAttr: THREE.InstancedBufferAttribute;
  readonly alphaAttr: THREE.InstancedBufferAttribute;
  readonly skullStates: SkullInstanceState[];
}

const _dummy = new THREE.Object3D();
const _cullSphere = new THREE.Sphere();
const _centerVec = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _normal = new THREE.Vector3();
const _quatTilt = new THREE.Quaternion();
const _quatYaw = new THREE.Quaternion();
const _camDir = new THREE.Vector3();

function rollSkullState(st: SkullInstanceState, seed: number, idx: number, cycle: number): void {
  const h0 = hash01(seed * 73856093 ^ idx * 19349663 ^ cycle * 83492791);
  const h1 = hash01(seed * 19349663 ^ idx * 83492791 ^ cycle * 73856093 + 17);
  const h2 = hash01(seed * 83492791 ^ idx * 73856093 ^ cycle * 19349663 + 53);
  const h3 = hash01(seed * 2971215073 ^ idx * 15485863 ^ cycle * 32452843 + 97);
  let variant: number;
  if (idx === 0) {
    // One huge face under the hero; the others lie around it, one per sector, so they never pile up.
    st.ox = 0;
    st.oz = 0;
    st.size = 6.4;
    st.rot = (h0 - 0.5) * 0.3;
    variant = 0;
  } else {
    const n = COT_TRAN_SKULLS_PER_ZONE - 1;
    st.size = 2.3 + h2 * 0.7;
    const angle = ((idx + (h0 - 0.5) * 0.5) / n) * Math.PI * 2;
    const r = COT_TRAN_RADIUS - 0.25 - st.size * 0.5 - h1 * 0.35; // stays inside the 5m rim
    st.ox = Math.cos(angle) * r;
    st.oz = Math.sin(angle) * r;
    st.rot = (h1 - 0.5) * 0.9;
    variant = 1 + (Math.floor(h3 * 3) % 3);
  }
  st.tileX = (variant & 1) * 0.5;
  st.tileY = variant >= 2 ? 0 : 0.5;
  st.lastCycle = cycle;
}

export function createCotTranFx(): CotTranFxHandle {
  const group = new THREE.Group();
  group.name = 'vfx-cot-tran';

  const atlasTex = getSharedSkullAtlasTexture();
  const basePlane = new THREE.PlaneGeometry(1, 1);
  // Lies flat on the ground: picture top points to local -Z.
  basePlane.rotateX(-Math.PI / 2);

  const sharedSkullMat = new THREE.ShaderMaterial({
    vertexShader: SKULL_VERT,
    fragmentShader: SKULL_FRAG,
    uniforms: {
      uAtlas: { value: atlasTex },
      uTime: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  const slots: CotTranSlot[] = [];
  for (let i = 0; i < COT_TRAN_POOL_SIZE; i += 1) {
    const discGeo = createPolarDiscGeometry(COT_TRAN_RADIUS);
    const discMat = new THREE.ShaderMaterial({
      vertexShader: DISC_VERT,
      fragmentShader: DISC_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uAlpha: { value: 0 },
        uRadius: { value: COT_TRAN_RADIUS },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const discMesh = new THREE.Mesh(discGeo, discMat);
    discMesh.visible = false;
    discMesh.castShadow = false;
    discMesh.receiveShadow = false;
    discMesh.frustumCulled = true;
    discMesh.renderOrder = 11;

    const instGeo = basePlane.clone();
    const tileArr = new Float32Array(COT_TRAN_SKULLS_PER_ZONE * 2);
    const alphaArr = new Float32Array(COT_TRAN_SKULLS_PER_ZONE);
    const tileAttr = new THREE.InstancedBufferAttribute(tileArr, 2);
    const alphaAttr = new THREE.InstancedBufferAttribute(alphaArr, 1);
    instGeo.setAttribute('aTile', tileAttr);
    instGeo.setAttribute('aAlpha', alphaAttr);

    const skullsMesh = new THREE.InstancedMesh(instGeo, sharedSkullMat, COT_TRAN_SKULLS_PER_ZONE);
    skullsMesh.visible = false;
    skullsMesh.castShadow = false;
    skullsMesh.receiveShadow = false;
    skullsMesh.frustumCulled = false;
    skullsMesh.renderOrder = 12;

    const skullStates: SkullInstanceState[] = [];
    for (let si = 0; si < COT_TRAN_SKULLS_PER_ZONE; si += 1) {
      const st: SkullInstanceState = {
        ox: 0,
        oz: 0,
        size: 2,
        rot: 0,
        tileX: 0,
        tileY: 0,
        period: si === 0 ? 4.6 : 3.1 + (si % 4) * 0.4,
        offset: si === 0 ? 1.4 : (((si * 3) % 7) / 7) * 3.6,
        lastCycle: -1,
      };
      rollSkullState(st, i + 1, si, 0);
      skullStates.push(st);
    }

    group.add(discMesh, skullsMesh);
    slots.push({
      active: false,
      zoneKey: '',
      seed: i + 1,
      x: 0,
      z: 0,
      lastMeshX: NaN,
      lastMeshZ: NaN,
      opacity: 0,
      discGeo,
      discMesh,
      discMat,
      skullsMesh,
      tileAttr,
      alphaAttr,
      skullStates,
    });
  }

  let elapsedSec = 0;
  let activeCount = 0;
  const byKey = new Map<string, CotTranSlot>();

  const updateDiscHeights = (
    slot: CotTranSlot,
    cx: number,
    cz: number,
    groundHeight: ((x: number, z: number) => number) | null,
  ): void => {
    const pos = slot.discGeo.getAttribute('position') as THREE.BufferAttribute;
    const gy = (wx: number, wz: number): number => (groundHeight ? groundHeight(wx, wz) : 0) + 0.06;
    for (let vi = 0; vi < pos.count; vi += 1) {
      const vx = pos.getX(vi);
      const vz = pos.getZ(vi);
      pos.setY(vi, gy(cx + vx, cz + vz));
    }
    pos.needsUpdate = true;
    slot.discMesh.position.set(cx, 0, cz);
    slot.discGeo.computeBoundingSphere();
    slot.lastMeshX = cx;
    slot.lastMeshZ = cz;
  };

  return {
    group,
    warmup(renderer, scene, camera): void {
      if (!renderer || !scene || !camera) return;
      try {
        const s0 = slots[0]!;
        const prevD = s0.discMesh.visible;
        const prevS = s0.skullsMesh.visible;
        s0.discMesh.visible = true;
        s0.skullsMesh.visible = true;
        renderer.compile(scene, camera);
        s0.discMesh.visible = prevD;
        s0.skullsMesh.visible = prevS;
      } catch {
        // Ignore headless compile stubs in tests.
      }
    },
    update(world, deltaSeconds, localTeamId, camera, groundHeight, getFighterRenderPos, frustum): void {
      elapsedSec += Math.max(0, deltaSeconds);
      sharedSkullMat.uniforms.uTime!.value = elapsedSec;
      // Pictures stay upright for the viewer (top of the head away from the camera).
      let camYaw = 0;
      if (camera) {
        camera.getWorldDirection(_camDir);
        if (Math.hypot(_camDir.x, _camDir.z) > 0.001) camYaw = Math.atan2(-_camDir.x, -_camDir.z);
      }

      interface ZoneEntry {
        key: string;
        seed: number;
        x: number;
        z: number;
        opacity: number;
      }
      const wanted: ZoneEntry[] = [];
      if (world.config.mode === 'tamLo') {
        for (let i = 0; i < world.fighters.length; i += 1) {
          const f = world.fighters[i]!;
          if (!f.cotTranOn || f.hp <= 0 || f.state === 'dead' || f.state === 'respawnHidden') continue;
          if (!isActorVisibleToTeam(world, f, localTeamId)) continue;
          const rp = getFighterRenderPos?.(f.id);
          wanted.push({
            key: `f:${f.id}`,
            seed: (f.id + 1) * 97 + 13,
            x: rp ? rp.x : f.x,
            z: rp ? rp.z : f.z,
            opacity: 1,
          });
        }
        for (let i = 0; i < world.cotTranZones.length; i += 1) {
          const z = world.cotTranZones[i]!;
          if (z.ticksLeft <= 0) continue;
          // The owner's team always sees its own leftover zone, even when nobody is left there to light the fog.
          if (z.teamId !== localTeamId && !isTamLoPointVisibleToTeam(world, z.x, z.z, localTeamId)) continue;
          const fade = z.ticksLeft < COT_TRAN_FADE_TICKS ? Math.max(0, z.ticksLeft / COT_TRAN_FADE_TICKS) : 1;
          wanted.push({
            key: `z:${z.id}`,
            seed: z.id * 131 + 29,
            x: z.x,
            z: z.z,
            opacity: fade,
          });
        }
      }

      // Release slots whose zone disappeared
      const wantedKeys = new Set(wanted.map((w) => w.key));
      for (const [k, s] of byKey.entries()) {
        if (!wantedKeys.has(k)) {
          s.active = false;
          s.zoneKey = '';
          s.discMesh.visible = false;
          s.skullsMesh.visible = false;
          byKey.delete(k);
        }
      }

      activeCount = 0;
      for (const entry of wanted) {
        let slot = byKey.get(entry.key);
        if (!slot) {
          slot = slots.find((s) => !s.active);
          if (!slot) break;
          slot.active = true;
          slot.zoneKey = entry.key;
          slot.seed = entry.seed;
          slot.lastMeshX = NaN;
          slot.lastMeshZ = NaN;
          byKey.set(entry.key, slot);
          for (let si = 0; si < COT_TRAN_SKULLS_PER_ZONE; si += 1) {
            rollSkullState(slot.skullStates[si]!, slot.seed, si, -1);
          }
        }
        slot.x = entry.x;
        slot.z = entry.z;
        slot.opacity = entry.opacity;

        const baseGy = groundHeight ? groundHeight(entry.x, entry.z) : 0;
        const onScreen =
          !frustum || frustum.intersectsSphere(_cullSphere.set(_centerVec.set(entry.x, baseGy + 1, entry.z), COT_TRAN_RADIUS + 1.5));
        if (!onScreen || entry.opacity <= 0.01) {
          slot.discMesh.visible = false;
          slot.skullsMesh.visible = false;
          continue;
        }
        activeCount += 1;

        if (!Number.isFinite(slot.lastMeshX) || Math.hypot(entry.x - slot.lastMeshX, entry.z - slot.lastMeshZ) > 0.08) {
          updateDiscHeights(slot, entry.x, entry.z, groundHeight);
        }

        slot.discMesh.visible = true;
        slot.discMat.uniforms.uTime!.value = elapsedSec;
        slot.discMat.uniforms.uAlpha!.value = entry.opacity;

        slot.skullsMesh.visible = true;
        for (let si = 0; si < COT_TRAN_SKULLS_PER_ZONE; si += 1) {
          const st = slot.skullStates[si]!;
          const raw = (elapsedSec + st.offset) / st.period;
          const cycle = Math.floor(raw);
          const phase = raw - cycle; // 0..1
          if (cycle !== st.lastCycle) {
            rollSkullState(st, slot.seed, si, cycle);
          }

          // Slowly surfaces, lingers, sinks back: always translucent.
          const swell = Math.sin(phase * Math.PI);
          const localAlpha = swell * swell * (si === 0 ? 0.46 : 0.56);

          const wx = entry.x + st.ox;
          const wz = entry.z + st.oz;
          const gh = (x: number, z: number): number => (groundHeight ? groundHeight(x, z) : 0);
          // Tilt with the terrain so the flat picture hugs slopes.
          const e = st.size * 0.35;
          const slopeX = (gh(wx + e, wz) - gh(wx - e, wz)) / (2 * e);
          const slopeZ = (gh(wx, wz + e) - gh(wx, wz - e)) / (2 * e);
          const y = (gh(wx + e, wz) + gh(wx - e, wz) + gh(wx, wz + e) + gh(wx, wz - e)) * 0.25;
          _dummy.position.set(wx, y + 0.09, wz);
          _quatTilt.setFromUnitVectors(_up, _normal.set(-slopeX, 1, -slopeZ).normalize());
          _quatYaw.setFromAxisAngle(_up, camYaw + st.rot);
          _dummy.quaternion.copy(_quatTilt).multiply(_quatYaw);
          const grow = st.size * (0.92 + 0.08 * swell);
          _dummy.scale.set(grow, 1, grow);
          _dummy.updateMatrix();
          slot.skullsMesh.setMatrixAt(si, _dummy.matrix);
          slot.tileAttr.setXY(si, st.tileX, st.tileY);
          slot.alphaAttr.setX(si, localAlpha * entry.opacity);
        }
        slot.skullsMesh.instanceMatrix.needsUpdate = true;
        slot.tileAttr.needsUpdate = true;
        slot.alphaAttr.needsUpdate = true;
      }
    },
    getActiveCount(): number {
      return activeCount;
    },
    getDrawCallsPerZone(): number {
      return COT_TRAN_DRAW_CALLS_PER_ZONE;
    },
    clear(): void {
      for (const s of slots) {
        s.active = false;
        s.zoneKey = '';
        s.discMesh.visible = false;
        s.skullsMesh.visible = false;
      }
      byKey.clear();
      activeCount = 0;
    },
    dispose(): void {
      group.removeFromParent();
      byKey.clear();
      for (const s of slots) {
        s.discGeo.dispose();
        s.discMat.dispose();
        s.skullsMesh.geometry.dispose();
      }
      slots.length = 0;
      basePlane.dispose();
      sharedSkullMat.dispose();
    },
  };
}
