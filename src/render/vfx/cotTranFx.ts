import * as THREE from 'three';
import { COT_TRAN_RADIUS } from '../../sim/skills';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { isActorVisibleToTeam, isTamLoPointVisibleToTeam } from '../../sim/tamLo/vision';
import type { TeamId, World } from '../../sim/types';

/** Max concurrent U Minh Cốt Trận zones kept in the pool (active hero zones + death remnants). */
export const COT_TRAN_POOL_SIZE = 10;
/** Number of rising skull/skeleton billboards per zone (single InstancedMesh draw call). */
export const COT_TRAN_SKULLS_PER_ZONE = 8;
/** Exact draw call count per active zone: 1 terrain-conforming disc + 1 InstancedMesh. */
export const COT_TRAN_DRAW_CALLS_PER_ZONE = 2;
/** Remnant fade-out duration during the last 1.0 real second (48 ticks). */
export const COT_TRAN_FADE_TICKS = TAM_LO_TICKS_PER_REAL_SEC;

const DISC_RINGS = 4;
const DISC_SEGMENTS = 48;
const ATLAS_SIZE = 512;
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

  vec3 baseCol = vec3(0.92, 0.74, 0.22);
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
void main() {
  vUv = aTile + uv * 0.5;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const SKULL_FRAG = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying float vAlpha;
void main() {
  vec4 tex = texture2D(uAtlas, vUv);
  float alpha = tex.a * vAlpha;
  if (alpha < 0.015) discard;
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

function drawBoneSegment(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  thickness: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  // Sepia shadow stroke for strong daylight contrast
  ctx.strokeStyle = 'rgba(56, 34, 12, 0.78)';
  ctx.lineWidth = thickness + 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();

  // Warm ivory-gold bone shaft
  const grad = ctx.createLinearGradient(x0 + nx * thickness, y0 + ny * thickness, x0 - nx * thickness, y0 - ny * thickness);
  grad.addColorStop(0, '#fff9de');
  grad.addColorStop(0.55, '#f2d06f');
  grad.addColorStop(1, '#c59238');
  ctx.strokeStyle = grad;
  ctx.lineWidth = thickness;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();

  // Knobby epiphysis joints at both ends
  ctx.fillStyle = '#f8e29a';
  ctx.beginPath();
  ctx.arc(x0, y0, thickness * 0.62, 0, Math.PI * 2);
  ctx.arc(x1, y1, thickness * 0.62, 0, Math.PI * 2);
  ctx.fill();
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function fillEllipse(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  rot: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(rx, ry);
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.restore();
  ctx.fill();
}

function drawDetailedSkull(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  tiltRad: number,
  glowEyes: boolean,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tiltRad);
  ctx.scale(scale, scale);

  // Subtle pale-gold spectral halo behind skull
  const halo = ctx.createRadialGradient(0, -4, 4, 0, -4, 46);
  halo.addColorStop(0, 'rgba(255, 232, 130, 0.34)');
  halo.addColorStop(0.6, 'rgba(234, 179, 8, 0.12)');
  halo.addColorStop(1, 'rgba(234, 179, 8, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, -4, 46, 0, Math.PI * 2);
  ctx.fill();

  // Cranium + cheekbones + jaw silhouette
  const boneGrad = ctx.createRadialGradient(-8, -18, 4, 0, 0, 38);
  boneGrad.addColorStop(0, '#fffce8');
  boneGrad.addColorStop(0.45, '#f7dd85');
  boneGrad.addColorStop(0.82, '#cfa03c');
  boneGrad.addColorStop(1, '#94651c');

  ctx.beginPath();
  ctx.moveTo(0, -34);
  ctx.bezierCurveTo(26, -34, 32, -14, 27, 4);
  ctx.bezierCurveTo(26, 12, 22, 16, 16, 19);
  ctx.lineTo(14, 31);
  ctx.quadraticCurveTo(0, 37, -14, 31);
  ctx.lineTo(-16, 19);
  ctx.bezierCurveTo(-22, 16, -26, 12, -27, 4);
  ctx.bezierCurveTo(-32, -14, -26, -34, 0, -34);
  ctx.closePath();
  ctx.fillStyle = boneGrad;
  ctx.fill();
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = 'rgba(54, 32, 10, 0.85)';
  ctx.stroke();

  // Brow & temple shading
  ctx.fillStyle = 'rgba(120, 74, 18, 0.24)';
  fillEllipse(ctx, -20, -10, 6, 12, 0.25);
  fillEllipse(ctx, 20, -10, 6, 12, -0.25);

  // Cheekbone ridges
  ctx.strokeStyle = 'rgba(255, 250, 214, 0.65)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-21, 7);
  ctx.quadraticCurveTo(-13, 12, -7, 8);
  ctx.moveTo(21, 7);
  ctx.quadraticCurveTo(13, 12, 7, 8);
  ctx.stroke();

  // Deep hollow eye sockets
  const drawSocket = (sx: number, rot: number): void => {
    ctx.save();
    ctx.translate(sx, -2);
    ctx.rotate(rot);
    ctx.save();
    ctx.scale(8.6, 9.6);
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.restore();
    ctx.fillStyle = '#241408';
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(110, 68, 16, 0.85)';
    ctx.stroke();
    if (glowEyes) {
      const eg = ctx.createRadialGradient(0, -1, 0.5, 0, -1, 5.2);
      eg.addColorStop(0, '#fff7c2');
      eg.addColorStop(0.5, 'rgba(251, 191, 36, 0.85)');
      eg.addColorStop(1, 'rgba(251, 191, 36, 0)');
      ctx.fillStyle = eg;
      ctx.beginPath();
      ctx.arc(0, -1, 5.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };
  drawSocket(-11.5, 0.16);
  drawSocket(11.5, -0.16);

  // Inverted piriform nasal cavity
  ctx.fillStyle = '#261509';
  ctx.beginPath();
  ctx.moveTo(0, 4);
  ctx.quadraticCurveTo(5.8, 12, 3.8, 16);
  ctx.lineTo(0, 14.2);
  ctx.lineTo(-3.8, 16);
  ctx.quadraticCurveTo(-5.8, 12, 0, 4);
  ctx.closePath();
  ctx.fill();

  // Upper/lower jaw fissure & crisp individual teeth
  ctx.fillStyle = '#261509';
  traceRoundedRect(ctx, -11.5, 20.5, 23, 8.2, 2.5);
  ctx.fill();

  ctx.fillStyle = '#fff5cf';
  for (let ti = 0; ti < 6; ti += 1) {
    const tx = -9.6 + ti * 3.35;
    ctx.fillRect(tx, 20.9, 2.5, 3.4);
    ctx.fillRect(tx + 0.2, 25.0, 2.2, 3.2);
  }

  // Subtle hairline forehead crack for character
  ctx.strokeStyle = 'rgba(72, 42, 12, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(6, -29);
  ctx.lineTo(4, -22);
  ctx.lineTo(7, -17);
  ctx.stroke();

  ctx.restore();
}

function drawSkeletonVariant(ctx: CanvasRenderingContext2D, ox: number, oy: number, variant: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, TILE_SIZE, TILE_SIZE);
  ctx.clip();
  ctx.translate(ox, oy);

  const cx = TILE_SIZE * 0.5;

  // Soft swirling golden mist rising from the base of each tile
  const mist = ctx.createRadialGradient(cx, TILE_SIZE - 26, 12, cx, TILE_SIZE - 18, 118);
  mist.addColorStop(0, 'rgba(255, 224, 110, 0.34)');
  mist.addColorStop(0.55, 'rgba(217, 162, 40, 0.14)');
  mist.addColorStop(1, 'rgba(217, 162, 40, 0)');
  ctx.fillStyle = mist;
  ctx.fillRect(0, TILE_SIZE * 0.45, TILE_SIZE, TILE_SIZE * 0.55);

  const drawSpineAndRibs = (topY: number, ribPairs: number, maxW: number): void => {
    // Central spine vertebrae
    for (let vi = 0; vi < ribPairs + 3; vi += 1) {
      const vy = topY + vi * 14;
      ctx.fillStyle = '#38220c';
      traceRoundedRect(ctx, cx - 7.5, vy - 5, 15, 10, 3);
      ctx.fill();
      ctx.fillStyle = '#f1cf6f';
      traceRoundedRect(ctx, cx - 5.8, vy - 3.5, 11.6, 7, 2.5);
      ctx.fill();
    }
    // Clavicles
    drawBoneSegment(ctx, cx - 38, topY + 12, cx - 5, topY + 15, 6.2);
    drawBoneSegment(ctx, cx + 5, topY + 15, cx + 38, topY + 12, 6.2);

    // Curved ribcage pairs
    for (let ri = 0; ri < ribPairs; ri += 1) {
      const ry = topY + 24 + ri * 14;
      const w = maxW * (1 - Math.abs(ri - 1.3) * 0.11);
      for (const side of [-1, 1] as const) {
        ctx.strokeStyle = 'rgba(56, 34, 12, 0.8)';
        ctx.lineWidth = 8.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx + side * 6, ry);
        ctx.bezierCurveTo(cx + side * (w * 0.72), ry - 6, cx + side * w, ry + 8, cx + side * (w * 0.62), ry + 13);
        ctx.stroke();

        ctx.strokeStyle = ri % 2 === 0 ? '#fae69e' : '#ebd075';
        ctx.lineWidth = 5.4;
        ctx.beginPath();
        ctx.moveTo(cx + side * 6, ry);
        ctx.bezierCurveTo(cx + side * (w * 0.72), ry - 6, cx + side * w, ry + 8, cx + side * (w * 0.62), ry + 13);
        ctx.stroke();
      }
    }
  };

  const drawFingers = (hx: number, hy: number, angle: number): void => {
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(angle);
    for (let fi = 0; fi < 4; fi += 1) {
      const fa = -0.5 + fi * 0.34;
      drawBoneSegment(ctx, 0, 0, Math.sin(fa) * 16, -Math.cos(fa) * 18, 2.8);
    }
    ctx.restore();
  };

  if (variant === 0) {
    // Variant 0: Classic rising skeleton with twin raised arms
    drawBoneSegment(ctx, cx - 39, 134, cx - 64, 98, 6.2);
    drawBoneSegment(ctx, cx - 64, 98, cx - 54, 52, 5.2);
    drawFingers(cx - 54, 52, 0.25);

    drawBoneSegment(ctx, cx + 39, 134, cx + 64, 96, 6.2);
    drawBoneSegment(ctx, cx + 64, 96, cx + 56, 50, 5.2);
    drawFingers(cx + 56, 50, -0.25);

    drawSpineAndRibs(122, 5, 42);
    drawDetailedSkull(ctx, cx, 78, 1.15, -0.06, true);
  } else if (variant === 1) {
    // Variant 1: Reaching skeletal torso tilting slightly right
    drawBoneSegment(ctx, cx - 38, 138, cx - 76, 126, 6.0);
    drawBoneSegment(ctx, cx - 76, 126, cx - 90, 88, 5.0);
    drawFingers(cx - 90, 88, -0.45);

    drawBoneSegment(ctx, cx + 38, 136, cx + 78, 112, 6.0);
    drawBoneSegment(ctx, cx + 78, 112, cx + 92, 68, 5.0);
    drawFingers(cx + 92, 68, 0.45);

    drawSpineAndRibs(124, 5, 40);
    drawDetailedSkull(ctx, cx + 4, 80, 1.12, 0.14, true);
  } else if (variant === 2) {
    // Variant 2: Tall narrow skeleton torso with high dramatic ribs and bowed arms
    drawBoneSegment(ctx, cx - 36, 126, cx - 58, 158, 5.8);
    drawBoneSegment(ctx, cx - 58, 158, cx - 42, 110, 4.8);
    drawFingers(cx - 42, 110, 0.42);

    drawBoneSegment(ctx, cx + 36, 126, cx + 58, 158, 5.8);
    drawBoneSegment(ctx, cx + 58, 158, cx + 42, 110, 4.8);
    drawFingers(cx + 42, 110, -0.42);

    drawSpineAndRibs(114, 6, 38);
    drawDetailedSkull(ctx, cx - 3, 68, 1.18, -0.11, false);
  } else {
    // Variant 3: Large haunting skull with twin bony hands clawing upward beside jaw
    drawSpineAndRibs(146, 4, 44);
    drawDetailedSkull(ctx, cx, 98, 1.48, 0.04, true);

    drawBoneSegment(ctx, cx - 52, 206, cx - 72, 152, 6.6);
    drawBoneSegment(ctx, cx - 72, 152, cx - 56, 108, 5.4);
    drawFingers(cx - 56, 108, 0.18);

    drawBoneSegment(ctx, cx + 52, 206, cx + 72, 152, 6.6);
    drawBoneSegment(ctx, cx + 72, 152, cx + 56, 108, 5.4);
    drawFingers(cx + 56, 108, -0.18);
  }

  // Smooth bottom fade mask across the whole tile (destination-in clears pixels outside fillRect!).
  const maskGrad = ctx.createLinearGradient(0, 0, 0, TILE_SIZE);
  maskGrad.addColorStop(0, 'rgba(255,255,255,1)');
  maskGrad.addColorStop(0.76, 'rgba(255,255,255,1)');
  maskGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = maskGrad;
  ctx.fillRect(0, 0, TILE_SIZE, TILE_SIZE);
  ctx.globalCompositeOperation = 'source-over';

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
  drawSkeletonVariant(ctx, 0, 0, 0);
  drawSkeletonVariant(ctx, TILE_SIZE, 0, 1);
  drawSkeletonVariant(ctx, 0, TILE_SIZE, 2);
  drawSkeletonVariant(ctx, TILE_SIZE, TILE_SIZE, 3);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  cachedAtlasTex = tex;
  return tex;
}

interface SkullInstanceState {
  ox: number;
  oz: number;
  height: number;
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

function rollSkullState(st: SkullInstanceState, seed: number, idx: number, cycle: number): void {
  const h0 = hash01(seed * 73856093 ^ idx * 19349663 ^ cycle * 83492791);
  const h1 = hash01(seed * 19349663 ^ idx * 83492791 ^ cycle * 73856093 + 17);
  const h2 = hash01(seed * 83492791 ^ idx * 73856093 ^ cycle * 19349663 + 53);
  const h3 = hash01(seed * 2971215073 ^ idx * 15485863 ^ cycle * 32452843 + 97);
  const angle = h0 * Math.PI * 2;
  const r = 0.65 + Math.sqrt(h1) * (COT_TRAN_RADIUS - 1.35); // kept comfortably inside 5m edge
  st.ox = Math.cos(angle) * r;
  st.oz = Math.sin(angle) * r;
  st.height = 1.6 + h2 * 0.8; // ~1.6 - 2.4m: readable from the normal play camera
  const variant = Math.floor(h3 * 4) % 4;
  st.tileX = (variant & 1) * 0.5;
  st.tileY = variant >= 2 ? 0 : 0.5;
  st.lastCycle = cycle;
}

export function createCotTranFx(): CotTranFxHandle {
  const group = new THREE.Group();
  group.name = 'vfx-cot-tran';

  const atlasTex = getSharedSkullAtlasTexture();
  const basePlane = new THREE.PlaneGeometry(1, 1);
  // Anchor billboard bottom-center at local (0,0,0) so rising from terrain reads cleanly.
  basePlane.translate(0, 0.5, 0);

  const sharedSkullMat = new THREE.ShaderMaterial({
    vertexShader: SKULL_VERT,
    fragmentShader: SKULL_FRAG,
    uniforms: {
      uAtlas: { value: atlasTex },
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
        height: 1.2,
        tileX: 0,
        tileY: 0,
        period: 2.3 + (si % 4) * 0.28,
        offset: (si / COT_TRAN_SKULLS_PER_ZONE) * 2.5,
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
      const camX = camera?.position.x ?? 0;
      const camY = camera?.position.y ?? 14;
      const camZ = camera?.position.z ?? 12;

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

          let riseFrac: number;
          let localAlpha: number;
          if (phase < 0.3) {
            const p = phase / 0.3;
            const ease = 1 - (1 - p) * (1 - p);
            riseFrac = -0.26 + 0.30 * ease;
            localAlpha = ease * 0.94;
          } else if (phase < 0.68) {
            const p = (phase - 0.3) / 0.38;
            riseFrac = 0.04 + Math.sin(p * Math.PI) * 0.12;
            localAlpha = 0.94;
          } else {
            const p = (phase - 0.68) / 0.32;
            riseFrac = 0.04 + p * 0.24;
            localAlpha = (1 - p) * 0.94;
          }

          const wx = entry.x + st.ox;
          const wz = entry.z + st.oz;
          const gy = groundHeight ? groundHeight(wx, wz) : 0;
          const wy = gy + riseFrac * st.height;
          const dx = camX - wx;
          const dz = camZ - wz;
          const yaw = Math.atan2(dx, dz);
          const horizDist = Math.max(0.001, Math.hypot(dx, dz));
          const pitchTilt = Math.min(0.45, Math.max(0, Math.atan2(camY - wy, horizDist) * 0.55));
          _dummy.position.set(wx, wy, wz);
          _dummy.rotation.order = 'YXZ';
          _dummy.rotation.set(-pitchTilt, yaw, 0);
          _dummy.scale.set(st.height * 0.95, st.height, 1);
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
