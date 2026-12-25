import * as THREE from 'three';
import { getMemoryTier } from '../deviceTier';
import { getSharedToonGradientMap, patchSurfaceToonShader, type SurfaceToonShaderUniforms } from '../materials';
import { TAM_LO_TREE_KINDS, type TamLoTreeKind, type TamLoTreeModels } from './tamLoTrees';

export const IMPOSTOR_ROT_COUNT = 4; // 0, 90, 180, 270 deg
export const IMPOSTOR_ELEV_DEGS = [12, 35] as const;
export const IMPOSTOR_ELEV_RADS = [
  (IMPOSTOR_ELEV_DEGS[0] * Math.PI) / 180,
  (IMPOSTOR_ELEV_DEGS[1] * Math.PI) / 180,
] as const;
export const IMPOSTOR_ELEV_MID_DEG = (IMPOSTOR_ELEV_DEGS[0] + IMPOSTOR_ELEV_DEGS[1]) * 0.5;
export const IMPOSTOR_ATLAS_COLS = IMPOSTOR_ROT_COUNT * IMPOSTOR_ELEV_DEGS.length; // 8
export const IMPOSTOR_ATLAS_ROWS = 6; // matches TAM_LO_TREE_KINDS.length (avoid top-level circular read)
export const IMPOSTOR_YAW_REBAKE_RAD = (5 * Math.PI) / 180;
export const TAM_LO_TREE_IMPOSTOR_DIST = 27;
export const TAM_LO_TREE_IMPOSTOR_HYSTERESIS = 0.08;
const IMPOSTOR_FRAME_MARGIN = 1.08;

export interface TreeImpostorFrame {
  readonly halfW: number;
  readonly halfH: number;
  readonly centerY: number;
}

export interface TamLoTreeImpostorAtlas {
  readonly cellSize: number;
  readonly width: number;
  readonly height: number;
  /** Incremented every time the atlas finishes baking or is invalidated. */
  readonly version: number;
  readonly bakeYaw: number;
  readonly texture: THREE.Texture | null;
  isReady(): boolean;
  needsBake(): boolean;
  setCameraYaw(yawRad: number): void;
  getFrame(kindIdx: number, elevIdx: number): TreeImpostorFrame;
  bake(renderer: THREE.WebGLRenderer, sceneRoot?: THREE.Object3D | null, yawOverride?: number): boolean;
  invalidate(): void;
  /** Returns true when `alphaToCoverage` should be enabled on the impostor material for this renderer. */
  hasAntialias(): boolean;
  dispose(): void;
}

/** Wraps an angle difference to `[-PI, PI]`. */
export function wrapAngleDiff(a: number, b: number): number {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Picks the nearest elevation slice (`0` = 12 deg, `1` = 35 deg). */
export function pickImpostorElevIndex(elevDeg: number): 0 | 1 {
  return elevDeg >= IMPOSTOR_ELEV_MID_DEG ? 1 : 0;
}

/**
 * Picks the nearest baked rotation slot (`0..3` for 0, 90, 180, 270 deg).
 * At `viewYaw === bakeYaw`, this is simply the nearest quarter-turn to `treeRy`.
 */
export function pickImpostorRyIndex(treeRy: number, viewYaw: number, bakeYaw: number): number {
  const rel = treeRy + (bakeYaw - viewYaw);
  const twoPi = Math.PI * 2;
  const wrapped = ((rel % twoPi) + twoPi) % twoPi;
  return Math.round(wrapped / (Math.PI * 0.5)) & 3;
}

/** Atlas column for `(elevIdx, ryIdx)`. */
export function impostorAtlasCol(elevIdx: number, ryIdx: number): number {
  return (elevIdx & 1) * IMPOSTOR_ROT_COUNT + (ryIdx & 3);
}

/**
 * Distance hysteresis test for switching a non-occluding tree between real geometry and its impostor quad.
 * Returns `false` if atlas is not ready or the instance is marked occluding.
 */
export function shouldUseTreeImpostor(
  distance: number,
  wasImpostor: boolean,
  isOccluding: boolean,
  atlasReady: boolean,
  threshold: number = TAM_LO_TREE_IMPOSTOR_DIST,
  hysteresis: number = TAM_LO_TREE_IMPOSTOR_HYSTERESIS,
): boolean {
  if (!atlasReady || isOccluding) return false;
  if (wasImpostor) {
    return distance >= threshold * (1 - hysteresis);
  }
  return distance > threshold;
}

/** Extracts camera yaw from `camera.matrixWorld` (matching `createOrbitCamera`'s offset convention). */
export function extractCameraYaw(camera: THREE.Camera, fallback = 0): number {
  const e = camera.matrixWorld.elements;
  const zx = e[8]!;
  const zz = e[10]!;
  if (zx * zx + zz * zz < 1e-6) return fallback;
  return Math.atan2(zx, zz);
}

function measureFrameForElev(geo: THREE.BufferGeometry, elevRad: number, bakeYaw: number): TreeImpostorFrame {
  const pos = geo.getAttribute('position');
  if (!geo.boundingBox) geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const centerY = 0.5 * (bb.min.y + bb.max.y);

  const cosY = Math.cos(bakeYaw);
  const sinY = Math.sin(bakeYaw);
  const cosE = Math.cos(elevRad);
  const sinE = Math.sin(elevRad);

  const rx = cosY;
  const rz = -sinY;
  const ux = -sinE * sinY;
  const uy = cosE;
  const uz = -sinE * cosY;

  let maxAbsX = 0;
  let maxAbsY = 0;
  for (let r = 0; r < IMPOSTOR_ROT_COUNT; r += 1) {
    const ry = r * Math.PI * 0.5;
    const cR = Math.cos(ry);
    const sR = Math.sin(ry);
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const py = pos.getY(i) - centerY;
      const pz = pos.getZ(i);
      // Y-axis rotation: x' = x*cos + z*sin, z' = -x*sin + z*cos
      const wx = px * cR + pz * sR;
      const wz = -px * sR + pz * cR;
      const ax = Math.abs(wx * rx + wz * rz);
      const ay = Math.abs(wx * ux + py * uy + wz * uz);
      if (ax > maxAbsX) maxAbsX = ax;
      if (ay > maxAbsY) maxAbsY = ay;
    }
  }

  return {
    halfW: Math.max(0.2, maxAbsX * IMPOSTOR_FRAME_MARGIN),
    halfH: Math.max(0.2, maxAbsY * IMPOSTOR_FRAME_MARGIN),
    centerY,
  };
}

function createBakeMaterial(map: THREE.Texture): THREE.MeshToonMaterial {
  const mat = new THREE.MeshToonMaterial({
    color: 0xffffff,
    gradientMap: getSharedToonGradientMap(),
    map,
    toneMapped: false,
    fog: false,
  });
  const uniforms: SurfaceToonShaderUniforms = {
    uRimColor: { value: new THREE.Color(0xfff3d8) },
    uRimStrength: { value: 0.05 },
    uRimPower: { value: 2.6 },
    uSpecularColor: { value: new THREE.Color(0xffffff) },
    uSpecularStrength: { value: 0 },
    uSpecularShininess: { value: 18 },
    uDirectAoStrength: { value: 0 },
  };
  mat.userData.surfaceUniforms = uniforms;
  mat.customProgramCacheKey = () => 'tam-lo-tree-impostor-bake-v1';
  mat.onBeforeCompile = (shader) => {
    patchSurfaceToonShader(shader, uniforms);
    // Discard transparent texels and store sqrt-encoded linear colour (no tone mapping, no sRGB double encode).
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
if ( diffuseColor.a < 0.5 ) discard;
gl_FragColor = vec4( sqrt( clamp( outgoingLight, 0.0, 1.0 ) ), 1.0 );
`,
      )
      .replace('#include <tonemapping_fragment>', '')
      .replace('#include <colorspace_fragment>', '')
      .replace('#include <fog_fragment>', '');
  };
  return mat;
}

const DILATE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

const DILATE_FRAG = /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uAtlasSize;
uniform float uCellSize;
uniform float uStep;
varying vec2 vUv;

void main() {
  vec2 px = vUv * uAtlasSize;
  vec2 cellIdx = floor( px / uCellSize );
  vec2 cellMin = ( cellIdx * uCellSize + 0.5 ) / uAtlasSize;
  vec2 cellMax = ( ( cellIdx + 1.0 ) * uCellSize - 0.5 ) / uAtlasSize;
  vec4 c = texture2D( uSrc, clamp( vUv, cellMin, cellMax ) );
  if ( c.a > 0.5 ) {
    gl_FragColor = c;
    return;
  }
  vec2 off = vec2( uStep ) / uAtlasSize;
  vec3 sum = vec3( 0.0 );
  float wsum = 0.0;
  for ( int dy = -1; dy <= 1; dy ++ ) {
    for ( int dx = -1; dx <= 1; dx ++ ) {
      if ( dx == 0 && dy == 0 ) continue;
      vec2 suv = clamp( vUv + vec2( float( dx ), float( dy ) ) * off, cellMin, cellMax );
      vec4 s = texture2D( uSrc, suv );
      if ( s.a > 0.5 ) {
        float w = ( dx == 0 || dy == 0 ) ? 1.0 : 0.7;
        sum += s.rgb * w;
        wsum += w;
      }
    }
  }
  gl_FragColor = wsum > 0.0 ? vec4( sum / wsum, 0.0 ) : vec4( 0.0 );
}
`;

function syncBakeLights(
  sceneRoot: THREE.Object3D | null | undefined,
  hemi: THREE.HemisphereLight,
  sun: THREE.DirectionalLight,
  fill: THREE.DirectionalLight,
): void {
  // Tam Lộ defaults from post.ts (used only if live scene lights cannot be found).
  hemi.color.setHex(0xd9ecff);
  hemi.groundColor.setHex(0x8e847b);
  hemi.intensity = 0.82;
  sun.color.setHex(0xfff1d6);
  sun.intensity = 1.72;
  sun.position.set(36, 58, 38).normalize().multiplyScalar(50);
  fill.color.setHex(0xc4deff);
  fill.intensity = 0.28;
  fill.position.set(-14, 14, -16).normalize().multiplyScalar(50);

  if (!sceneRoot) return;
  let foundHemi = false;
  const dirs: THREE.DirectionalLight[] = [];
  const tmp = new THREE.Vector3();
  const tmpTgt = new THREE.Vector3();
  sceneRoot.traverse((obj) => {
    const l = obj as THREE.Light;
    if (!l.isLight || l.intensity <= 0) return;
    if (!foundHemi && (obj as THREE.HemisphereLight).isHemisphereLight) {
      const h = obj as THREE.HemisphereLight;
      hemi.color.copy(h.color);
      hemi.groundColor.copy(h.groundColor);
      hemi.intensity = h.intensity;
      foundHemi = true;
    } else if ((obj as THREE.DirectionalLight).isDirectionalLight) {
      dirs.push(obj as THREE.DirectionalLight);
    }
  });
  dirs.sort((a, b) => b.intensity - a.intensity);
  const assignDir = (src: THREE.DirectionalLight, dst: THREE.DirectionalLight): void => {
    src.getWorldPosition(tmp);
    src.target.getWorldPosition(tmpTgt);
    tmp.sub(tmpTgt);
    if (tmp.lengthSq() < 1e-6) tmp.set(0, 1, 0);
    tmp.normalize().multiplyScalar(50);
    dst.color.copy(src.color);
    dst.intensity = src.intensity;
    dst.position.copy(tmp);
  };
  if (dirs[0]) assignDir(dirs[0], sun);
  if (dirs[1]) assignDir(dirs[1], fill);
}

/**
 * Runtime billboard atlas baker for the 6 Tam Lộ tree species:
 * `6 species x 4 rotations (0, 90, 180, 270) x 2 elevations (12, 35 deg)` in an `8 x 6` RGBA8 atlas with mipmaps
 * and per-cell edge colour dilation (prevents dark halos at alpha edges).
 */
export function createTamLoTreeImpostorAtlas(
  models: TamLoTreeModels,
  cellSizeOverride?: number,
): TamLoTreeImpostorAtlas {
  const cellSize = cellSizeOverride ?? (getMemoryTier() === 'minimal' ? 128 : 256);
  const width = IMPOSTOR_ATLAS_COLS * cellSize;
  const height = IMPOSTOR_ATLAS_ROWS * cellSize;

  let atlasTarget: THREE.WebGLRenderTarget | null = null;
  let version = 0;
  let ready = false;
  let hasYaw = false;
  let pendingYaw = 0;
  let bakedYaw = 0;
  let antialias = false;
  let disposed = false;

  const frames: TreeImpostorFrame[][] = TAM_LO_TREE_KINDS.map((k) => {
    const geo = models[k].geometry;
    return [
      measureFrameForElev(geo, IMPOSTOR_ELEV_RADS[0], 0),
      measureFrameForElev(geo, IMPOSTOR_ELEV_RADS[1], 0),
    ];
  });

  const recomputeFrames = (yaw: number): void => {
    for (let ki = 0; ki < TAM_LO_TREE_KINDS.length; ki += 1) {
      const geo = models[TAM_LO_TREE_KINDS[ki]!].geometry;
      frames[ki]![0] = measureFrameForElev(geo, IMPOSTOR_ELEV_RADS[0], yaw);
      frames[ki]![1] = measureFrameForElev(geo, IMPOSTOR_ELEV_RADS[1], yaw);
    }
  };

  // Saved scratch objects for zero per-bake GC clutter.
  const prevViewport = new THREE.Vector4();
  const prevScissor = new THREE.Vector4();
  const prevClearColor = new THREE.Color();

  const ensureAtlasTarget = (): THREE.WebGLRenderTarget => {
    if (!atlasTarget) {
      atlasTarget = new THREE.WebGLRenderTarget(width, height, {
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: false,
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: true,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
      });
      atlasTarget.texture.colorSpace = THREE.NoColorSpace;
      atlasTarget.texture.name = 'tam-lo-tree-impostor-atlas';
    }
    return atlasTarget;
  };

  const api: TamLoTreeImpostorAtlas = {
    cellSize,
    width,
    height,
    get version(): number {
      return version;
    },
    get bakeYaw(): number {
      return bakedYaw;
    },
    get texture(): THREE.Texture | null {
      return atlasTarget?.texture ?? null;
    },
    isReady(): boolean {
      return ready && !disposed && atlasTarget !== null;
    },
    needsBake(): boolean {
      if (disposed || !hasYaw) return false;
      if (!ready || !atlasTarget) return true;
      return Math.abs(wrapAngleDiff(pendingYaw, bakedYaw)) > IMPOSTOR_YAW_REBAKE_RAD;
    },
    setCameraYaw(yawRad: number): void {
      if (!Number.isFinite(yawRad)) return;
      hasYaw = true;
      pendingYaw = yawRad;
    },
    getFrame(kindIdx: number, elevIdx: number): TreeImpostorFrame {
      return frames[kindIdx]![elevIdx]!;
    },
    hasAntialias(): boolean {
      return antialias;
    },
    invalidate(): void {
      ready = false;
      version += 1;
    },
    bake(renderer: THREE.WebGLRenderer, sceneRoot?: THREE.Object3D | null, yawOverride?: number): boolean {
      if (disposed) return false;
      if (yawOverride !== undefined && Number.isFinite(yawOverride)) {
        pendingYaw = yawOverride;
        hasYaw = true;
      }
      if (!hasYaw) return false;

      const bakeYaw = pendingYaw;
      recomputeFrames(bakeYaw);

      const gl = renderer.getContext();
      antialias = Boolean(gl.getContextAttributes?.()?.antialias);

      const prevTarget = renderer.getRenderTarget();
      const prevCubeFace = renderer.getActiveCubeFace();
      const prevMipLevel = renderer.getActiveMipmapLevel();
      renderer.getViewport(prevViewport);
      renderer.getScissor(prevScissor);
      const prevScissorTest = renderer.getScissorTest();
      renderer.getClearColor(prevClearColor);
      const prevClearAlpha = renderer.getClearAlpha();
      const prevToneMapping = renderer.toneMapping;
      const prevShadowAuto = renderer.shadowMap.autoUpdate;
      const prevAutoClear = renderer.autoClear;

      // Transient bake/ping targets disposed immediately after baking to spare mobile VRAM.
      const rawTarget = new THREE.WebGLRenderTarget(width, height, {
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        generateMipmaps: false,
      });
      rawTarget.texture.colorSpace = THREE.NoColorSpace;

      const pingTarget = new THREE.WebGLRenderTarget(width, height, {
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: false,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        generateMipmaps: false,
      });
      pingTarget.texture.colorSpace = THREE.NoColorSpace;

      const dstAtlas = ensureAtlasTarget();
      const bakeScene = new THREE.Scene();
      const hemi = new THREE.HemisphereLight(0xd9ecff, 0x8e847b, 0.82);
      const sun = new THREE.DirectionalLight(0xfff1d6, 1.72);
      const fill = new THREE.DirectionalLight(0xc4deff, 0.28);
      sun.castShadow = false;
      fill.castShadow = false;
      bakeScene.add(hemi, sun, fill, sun.target, fill.target);
      syncBakeLights(sceneRoot, hemi, sun, fill);

      const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 120);
      const bakeMats: THREE.MeshToonMaterial[] = [];
      const treeMesh = new THREE.Mesh();
      treeMesh.castShadow = false;
      treeMesh.receiveShadow = false;
      treeMesh.frustumCulled = false;
      bakeScene.add(treeMesh);

      const dilateMat = new THREE.ShaderMaterial({
        uniforms: {
          uSrc: { value: rawTarget.texture },
          uAtlasSize: { value: new THREE.Vector2(width, height) },
          uCellSize: { value: cellSize },
          uStep: { value: 1 },
        },
        vertexShader: DILATE_VERT,
        fragmentShader: DILATE_FRAG,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
        transparent: false,
      });
      const dilateGeo = new THREE.PlaneGeometry(2, 2);
      const dilateQuad = new THREE.Mesh(dilateGeo, dilateMat);
      dilateQuad.frustumCulled = false;
      const dilateScene = new THREE.Scene();
      dilateScene.add(dilateQuad);
      const dilateCam = new THREE.Camera();

      const cosY = Math.cos(bakeYaw);
      const sinY = Math.sin(bakeYaw);

      try {
        renderer.shadowMap.autoUpdate = false;
        renderer.toneMapping = THREE.NoToneMapping;
        renderer.autoClear = false;
        renderer.setRenderTarget(rawTarget);
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, width, height);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, true, false);
        renderer.setScissorTest(true);

        for (let ki = 0; ki < TAM_LO_TREE_KINDS.length; ki += 1) {
          const model = models[TAM_LO_TREE_KINDS[ki]!];
          const bMat = createBakeMaterial(model.map);
          bakeMats.push(bMat);
          treeMesh.geometry = model.geometry;
          treeMesh.material = bMat;

          for (let ei = 0; ei < IMPOSTOR_ELEV_RADS.length; ei += 1) {
            const elev = IMPOSTOR_ELEV_RADS[ei]!;
            const frame = frames[ki]![ei]!;
            const dist = Math.max(frame.halfW, frame.halfH) * 2 + 12;
            const cosE = Math.cos(elev);
            const sinE = Math.sin(elev);
            ortho.left = -frame.halfW;
            ortho.right = frame.halfW;
            ortho.top = frame.halfH;
            ortho.bottom = -frame.halfH;
            ortho.near = 0.1;
            ortho.far = dist * 2 + 12;
            ortho.updateProjectionMatrix();
            ortho.position.set(dist * cosE * sinY, frame.centerY + dist * sinE, dist * cosE * cosY);
            ortho.up.set(0, 1, 0);
            ortho.lookAt(0, frame.centerY, 0);
            ortho.updateMatrixWorld();

            for (let ri = 0; ri < IMPOSTOR_ROT_COUNT; ri += 1) {
              const col = impostorAtlasCol(ei, ri);
              const vx = col * cellSize;
              const vy = ki * cellSize;
              renderer.setViewport(vx, vy, cellSize, cellSize);
              renderer.setScissor(vx, vy, cellSize, cellSize);
              treeMesh.position.set(0, 0, 0);
              treeMesh.rotation.set(0, ri * Math.PI * 0.5, 0);
              treeMesh.scale.set(1, 1, 1);
              treeMesh.updateMatrixWorld();
              renderer.render(bakeScene, ortho);
            }
          }
        }

        // 3 dilation passes (1 + 2 + 4 = 7 px outward) inside each cell so mipmaps never bleed black halos.
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, width, height);
        const passes: Array<{ src: THREE.WebGLRenderTarget; dst: THREE.WebGLRenderTarget; step: number }> = [
          { src: rawTarget, dst: pingTarget, step: 1 },
          { src: pingTarget, dst: rawTarget, step: 2 },
          { src: rawTarget, dst: dstAtlas, step: 4 },
        ];
        for (const p of passes) {
          dilateMat.uniforms.uSrc!.value = p.src.texture;
          dilateMat.uniforms.uStep!.value = p.step;
          renderer.setRenderTarget(p.dst);
          renderer.render(dilateScene, dilateCam);
        }

        bakedYaw = bakeYaw;
        ready = true;
        version += 1;
        return true;
      } finally {
        rawTarget.dispose();
        pingTarget.dispose();
        for (const m of bakeMats) m.dispose();
        dilateMat.dispose();
        dilateGeo.dispose();

        renderer.setRenderTarget(prevTarget, prevCubeFace, prevMipLevel);
        renderer.setViewport(prevViewport);
        renderer.setScissor(prevScissor);
        renderer.setScissorTest(prevScissorTest);
        renderer.setClearColor(prevClearColor, prevClearAlpha);
        renderer.toneMapping = prevToneMapping;
        renderer.shadowMap.autoUpdate = prevShadowAuto;
        renderer.autoClear = prevAutoClear;
      }
    },
    dispose(): void {
      disposed = true;
      ready = false;
      atlasTarget?.dispose();
      atlasTarget = null;
      version += 1;
    },
  };

  return api;
}

interface SharedAtlasEntry {
  atlas: TamLoTreeImpostorAtlas;
  refs: number;
}

const sharedAtlases = new WeakMap<TamLoTreeModels, SharedAtlasEntry>();

/** Acquires a ref-counted atlas shared between `tam-lo-tree` and `outer-meadow-tree` for the same models. */
export function acquireTamLoTreeImpostorAtlas(models: TamLoTreeModels): {
  atlas: TamLoTreeImpostorAtlas;
  release(): void;
} {
  let entry = sharedAtlases.get(models);
  if (!entry) {
    entry = { atlas: createTamLoTreeImpostorAtlas(models), refs: 0 };
    sharedAtlases.set(models, entry);
  }
  entry.refs += 1;
  let released = false;
  return {
    atlas: entry.atlas,
    release(): void {
      if (released) return;
      released = true;
      entry!.refs -= 1;
      if (entry!.refs <= 0) {
        entry!.atlas.dispose();
        sharedAtlases.delete(models);
      }
    },
  };
}

/**
 * Instanced billboard material sampling the sqrt-encoded linear atlas, decoding back to linear,
 * applying per-instance tint, fog-of-war (when `attachTamLoFogToMaterial` is applied), tone mapping and horizon fog.
 */
export function createTreeImpostorMaterial(atlas: TamLoTreeImpostorAtlas): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uAtlas: { value: atlas.texture },
        uBakeYaw: { value: atlas.bakeYaw },
        uAtlasCols: { value: IMPOSTOR_ATLAS_COLS },
        uAtlasRows: { value: IMPOSTOR_ATLAS_ROWS },
      },
    ]),
    vertexShader: /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec2 aSize;
attribute vec3 aCell;
attribute vec3 aTint;
uniform float uBakeYaw;
uniform float uAtlasCols;
uniform float uAtlasRows;
varying vec2 vImpUv;
varying vec3 vTint;

void main() {
  float cy = cos( uBakeYaw );
  float sy = sin( uBakeYaw );
  float ce = cos( aCell.z );
  float se = sin( aCell.z );
  vec3 right = vec3( cy, 0.0, -sy );
  vec3 up = vec3( -se * sy, ce, -se * cy );
  vec3 transformed = right * ( position.x * aSize.x ) + up * ( position.y * aSize.y );
  #include <project_vertex>
  #include <fog_vertex>
  float u0 = ( aCell.x + clamp( uv.x, 0.002, 0.998 ) ) / uAtlasCols;
  float v0 = ( aCell.y + clamp( uv.y, 0.002, 0.998 ) ) / uAtlasRows;
  vImpUv = vec2( u0, v0 );
  vTint = aTint;
}
`,
    fragmentShader: /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uAtlas;
varying vec2 vImpUv;
varying vec3 vTint;

void main() {
  vec4 texel = texture2D( uAtlas, vImpUv );
  if ( texel.a < 0.5 ) discard;
  vec3 col = texel.rgb * texel.rgb * vTint;
  // Write opaque alpha=1.0 because the canvas has alpha=true/premultipliedAlpha=true; writing texel.a<1 leaks white page bg.
  gl_FragColor = vec4( col, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`,
    transparent: false,
    depthWrite: true,
    depthTest: true,
    fog: true,
    toneMapped: true,
    alphaTest: 0.5,
    alphaToCoverage: false,
    side: THREE.DoubleSide,
  });
  mat.customProgramCacheKey = () => 'tam-lo-tree-impostor-v1';
  return mat;
}
