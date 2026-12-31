import * as THREE from 'three';
import type { OrbitCameraPose } from '../../game/camera';
import { createArenaScene, createCharacterScaleMarker } from '../index';
import { PALETTE } from '../palette';
import { createDebugOverlay } from '../../ui';
import {
  ANIM_TICK_LENGTHS,
  HIT_MARKERS,
  createCharacterAnimController,
  type CharacterAnimController,
  type CharacterAnimName,
} from './anims';
import { createCharacterModel, createThietThuongModel, type CharacterModelHandle } from './model';
import type { CharacterVariant } from './textures';

export interface CharacterViewerDebugState {
  readonly ready: boolean;
  readonly fps: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly charDrawCalls: number;
  readonly charTriangles: number;
  readonly charSolidTriangles: number;
  readonly charOutlineTriangles: number;
  readonly charGenMs: number;
  readonly anim: CharacterAnimName;
  readonly tick: number;
  readonly variant: CharacterVariant;
  readonly camera: OrbitCameraPose;
}

type ViewerPresetName =
  | 'pair'
  | 'front'
  | 'threeQuarter'
  | 'back'
  | 'face'
  | 'weapon'
  | 'weaponFull';

const ANIM_LIST: readonly CharacterAnimName[] = [
  'idle',
  'run',
  'normal',
  'phongLoi',
  'hit',
  'death',
  'victory',
  'kiemPhap',
  'lienTien',
  'nhatKichA',
  'nhatKichB',
  'nhatKichC',
  'nhatKichD',
  'baoDoc',
  'quyenLienA',
  'quyenLienB',
  'luotNinja',
  'chuong',
  'daoNormalA',
  'daoNormalB',
  'daoPhap',
  'thienMaQuangHuyet',
  'thanChuong',
  'suyNhuoc',
  'giaiDoc',
  'bachPhongF1',
  'bachPhongF2',
  'longNham',
  'bangPhien',
];

const ANIM_LABELS: Record<CharacterAnimName, string> = {
  idle: 'Idle (120t)',
  run: 'Run (7m/s)',
  normal: 'Đánh thường (60t)',
  phongLoi: 'Phong Lôi (150t)',
  hit: 'Trúng đòn (12t)',
  death: 'Ngã (54t)',
  victory: 'Thắng (220t)',
  kiemPhap: 'Kiếm khách F1',
  lienTien: 'Cung thủ F1',
  nhatKichA: 'Thích Khách F1 A',
  nhatKichB: 'Thích Khách F1 B',
  nhatKichC: 'Thích Khách F1 C',
  nhatKichD: 'Thích Khách F1 D',
  baoDoc: 'Thích Khách F2',
  quyenLienA: 'Quyền sư F2 A',
  quyenLienB: 'Quyền sư F2 B',
  luotNinja: 'Thích Khách F3',
  chuong: 'Quyền sư F3',
  daoNormalA: 'Đao khách đánh A',
  daoNormalB: 'Đao khách đánh B',
  daoPhap: 'Đao khách F1',
  thienMaQuangHuyet: 'Đao khách F2',
  thanChuong: 'Đại phu F1',
  suyNhuoc: 'Đại phu F2',
  giaiDoc: 'Đại phu F3',
  bachPhongF1: 'Bách Phong F1',
  bachPhongF2: 'Bách Phong F2',
  longNham: 'Boss Lớn Long Nham (180t)',
  bangPhien: 'Boss Nhỏ Băng Phiến (180t)',
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function parseNumberParam(
  params: URLSearchParams,
  key: string,
  fallback: number
): number {
  const raw = params.get(key);
  if (raw === null) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function parseTargetParam(
  params: URLSearchParams,
  fallback: { x: number; y: number; z: number }
): { x: number; y: number; z: number } {
  const raw = params.get('target');
  if (!raw) return fallback;
  const parts = raw.split(',').map((s) => Number(s));
  if (
    parts.length === 3 &&
    parts[0] !== undefined &&
    parts[1] !== undefined &&
    parts[2] !== undefined &&
    Number.isFinite(parts[0]) &&
    Number.isFinite(parts[1]) &&
    Number.isFinite(parts[2])
  ) {
    return { x: parts[0], y: parts[1], z: parts[2] };
  }
  return fallback;
}

function getPresetPose(
  preset: ViewerPresetName,
  activeX: number
): { yaw: number; pitchDeg: number; distance: number; target: { x: number; y: number; z: number } } {
  switch (preset) {
    case 'pair':
      return {
        yaw: 0.0,
        pitchDeg: 10,
        distance: 5.4,
        target: { x: 0, y: 1.05, z: 0 },
      };
    case 'front':
      return {
        yaw: 0.0,
        pitchDeg: 8,
        distance: 3.4,
        target: { x: activeX, y: 1.04, z: 0 },
      };
    case 'threeQuarter':
      return {
        yaw: 0.58,
        pitchDeg: 11,
        distance: 3.4,
        target: { x: activeX, y: 1.04, z: 0.05 },
      };
    case 'back':
      return {
        yaw: Math.PI - 0.16,
        pitchDeg: 10,
        distance: 3.4,
        target: { x: activeX, y: 1.04, z: 0 },
      };
    case 'face':
      // Tight closeup framing heroic face, eyes, brows, circlet & spiky hair
      return {
        yaw: 0.14,
        pitchDeg: 5,
        distance: 1.22,
        target: { x: activeX, y: 1.46, z: 0.05 },
      };
    case 'weapon':
      // Tight closeup framing 2.40m Long Nguyệt Kích blade, dragon head, tassel & shaft
      return {
        yaw: -0.15,
        pitchDeg: 6,
        distance: 1.62,
        target: { x: activeX + 0.56, y: 1.56, z: 0.25 },
      };
    case 'weaponFull':
      // Upright full-length 2.40m weapon inspection frame
      return {
        yaw: 0.0,
        pitchDeg: 2,
        distance: 2.85,
        target: { x: 0, y: 1.28, z: 0 },
      };
  }
}

const THREE_QUARTER_YAW = 0.62;
const THREE_QUARTER_PITCH_DEG = 14;
const SIDE_YAW = -Math.PI / 2;
const SIDE_PITCH_DEG = 8;
const FILMSTRIP_CAMERA_DISTANCE = 6.0;

function applyOrbitCameraPose(
  camera: THREE.PerspectiveCamera,
  yaw: number,
  pitchDeg: number,
  distance: number,
  target: THREE.Vector3
): void {
  const pitchRad = THREE.MathUtils.degToRad(pitchDeg);
  const cosP = Math.cos(pitchRad);
  camera.position.set(
    target.x + distance * cosP * Math.sin(yaw),
    target.y + distance * Math.sin(pitchRad),
    target.z + distance * cosP * Math.cos(yaw)
  );
  camera.lookAt(target);
}

/**
 * Renders a multi-frame filmstrip grid onto one `<canvas data-testid="char-filmstrip-canvas">`
 * for `?view=char&strip=<anim>&from=<t0>&to=<t1>&n=<numFrames>` (supports `&side=1`, `&top=1`, `&front=1`, `&yaw=`, `&pitch=`, `&dist=`).
 */
function mountCharacterFilmstripViewer(
  searchParams: URLSearchParams,
  stripAnim: CharacterAnimName
): () => void {
  const includeSide = searchParams.get('side') === '1';
  const isTop = searchParams.get('top') === '1';
  const isFront = searchParams.get('front') === '1';
  const isSideOnly = searchParams.get('sideonly') === '1';
  const isPhongLoi = stripAnim === 'phongLoi';
  const targetD = clamp(parseNumberParam(searchParams, 'targetD', 2.8), 1.2, 3.2);
  const rawVariant = searchParams.get('variant');
  const variant: CharacterVariant = rawVariant === 'crimson' ? 'crimson' : 'azure';
  const nFrames = clamp(Math.round(parseNumberParam(searchParams, 'n', 12)), 1, 48);
  const fromRaw = parseNumberParam(searchParams, 'from', 0);
  const explicitToRaw = searchParams.get('to');

  const defaultYaw = isTop
    ? 0.42
    : isFront
      ? 0.0
      : isSideOnly
        ? SIDE_YAW
        : THREE_QUARTER_YAW;
  const defaultPitchDeg = isTop
    ? 55
    : isFront
      ? 10
      : isSideOnly
        ? 10
        : isPhongLoi
          ? 16
          : THREE_QUARTER_PITCH_DEG;
  const defaultDist = isPhongLoi
    ? isTop
      ? 8.4
      : 9.0
    : isFront || isSideOnly
      ? 4.2
      : FILMSTRIP_CAMERA_DISTANCE;

  const primaryYaw = parseNumberParam(searchParams, 'yaw', defaultYaw);
  const primaryPitchDeg = clamp(parseNumberParam(searchParams, 'pitch', defaultPitchDeg), -12, 80);
  const primaryDistance = clamp(parseNumberParam(searchParams, 'dist', defaultDist), 1.5, 22);
  const primaryLabel = isTop
    ? `top ${primaryPitchDeg.toFixed(0)}°`
    : isFront
      ? 'front'
      : isSideOnly
        ? 'side'
        : '3/4';

  const cols = includeSide
    ? nFrames <= 3
      ? nFrames
      : nFrames <= 12
        ? 3
        : 4
    : nFrames <= 4
      ? nFrames
      : nFrames <= 12
        ? 4
        : 6;
  const rows = Math.ceil(nFrames / cols);
  const subW = includeSide ? 220 : cols <= 4 ? 360 : 300;
  const subH = includeSide ? 180 : cols <= 4 ? 255 : 225;
  const subGap = includeSide ? 2 : 0;
  const cellW = includeSide ? subW * 2 + subGap : subW;
  const cellH = subH;
  const headerH = 34;
  const cellGap = 3;
  const totalW = cols * cellW + (cols - 1) * cellGap;
  const totalH = headerH + rows * cellH + (rows - 1) * cellGap;

  const sceneHandle = createArenaScene(document.body, {
    preserveDrawingBuffer: true,
    initialWidth: subW,
    initialHeight: subH,
    pixelRatio: 1,
    disableAutoResize: true,
  });
  // Keep off-canvas out of sight while preserving WebGL context
  Object.assign(sceneHandle.domElement.style, {
    position: 'fixed',
    left: '-9999px',
    top: '0px',
    width: `${subW}px`,
    height: `${subH}px`,
    pointerEvents: 'none',
  });

  const prevBodyMargin = document.body.style.margin;
  const prevBodyBg = document.body.style.backgroundColor;
  const prevBodyOverflow = document.body.style.overflow;
  document.body.style.margin = '0';
  document.body.style.backgroundColor = '#0f172a';
  document.body.style.overflow = 'hidden';

  const stripCanvas = document.createElement('canvas');
  stripCanvas.width = totalW;
  stripCanvas.height = totalH;
  stripCanvas.dataset.testid = 'char-filmstrip-canvas';
  stripCanvas.dataset.ready = 'false';
  stripCanvas.dataset.anim = stripAnim;
  stripCanvas.dataset.frames = String(nFrames);
  stripCanvas.dataset.side = includeSide ? '1' : '0';
  Object.assign(stripCanvas.style, {
    display: 'block',
    maxWidth: '100vw',
    maxHeight: '100vh',
    width: 'auto',
    height: 'auto',
    margin: '0 auto',
    backgroundColor: '#0f172a',
  });
  document.body.appendChild(stripCanvas);

  const scaleMarker = createCharacterScaleMarker(PALETTE.jadeMarker);
  // Keep scale gauge clear of the character & dashes so it reads cleanly in 3/4, Top, and Side views
  scaleMarker.group.position.set(isPhongLoi ? -0.95 : -0.75, 0, isPhongLoi ? -1.15 : -1.5);
  scaleMarker.group.name = 'char-filmstrip-scale-marker';
  sceneHandle.scene.add(scaleMarker.group);

  // Target marker post + ground ring at P = (0, 0, targetD) for phongLoi filmstrip
  let targetMarker: ReturnType<typeof createCharacterScaleMarker> | null = null;
  let targetRingMesh: THREE.Mesh | null = null;
  let targetRingGeo: THREE.RingGeometry | null = null;
  let targetRingMat: THREE.MeshBasicMaterial | null = null;
  if (isPhongLoi) {
    targetMarker = createCharacterScaleMarker(PALETTE.crimson);
    targetMarker.group.position.set(0, 0, targetD);
    targetMarker.group.name = 'char-filmstrip-target-marker';
    sceneHandle.scene.add(targetMarker.group);

    targetRingGeo = new THREE.RingGeometry(0.32, 0.44, 32);
    targetRingGeo.rotateX(-Math.PI / 2);
    targetRingMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    targetRingMesh = new THREE.Mesh(targetRingGeo, targetRingMat);
    targetRingMesh.position.set(0, 0.025, targetD);
    targetRingMesh.name = 'char-filmstrip-target-ring';
    sceneHandle.scene.add(targetRingMesh);
  }

  let model: CharacterModelHandle | null = null;
  let ctrl: CharacterAnimController | null = null;
  let ready = false;
  let disposed = false;

  const focusTarget = isPhongLoi
    ? new THREE.Vector3(0, isTop ? 0.65 : 1.20, targetD * 0.84)
    : new THREE.Vector3(0, 1.15, 0.15);
  const debugState = {
    get ready() {
      return ready;
    },
    get anim() {
      return stripAnim;
    },
    get frames() {
      return nFrames;
    },
    get side() {
      return includeSide;
    },
    get width() {
      return totalW;
    },
    get height() {
      return totalH;
    },
  };
  Object.defineProperty(window, '__game', {
    value: debugState,
    writable: false,
    configurable: true,
    enumerable: true,
  });

  void (async () => {
    const stripCharId = searchParams.get('id') ?? searchParams.get('char') ?? 'thietThuong';
    const loaded = await createCharacterModel({ characterId: stripCharId, variant });
    if (disposed) {
      loaded.dispose();
      return;
    }
    loaded.group.position.set(0, 0, 0);
    sceneHandle.scene.add(loaded.group);
    model = loaded;
    ctrl = createCharacterAnimController(loaded);
    if (isPhongLoi) {
      ctrl.setSkillTarget(targetD);
    }

    const clipLen = ctrl.getTickLength(stripAnim);
    const fromTick = fromRaw;
    const toTick = explicitToRaw !== null && Number.isFinite(Number(explicitToRaw)) ? Number(explicitToRaw) : clipLen;

    const ctx = stripCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, totalW, totalH);

      // Header bar
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 0, totalW, headerH);
      ctx.fillStyle = '#fde68a';
      ctx.font = 'bold 16px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `${stripCharId} (${variant}) · ${stripAnim} · ticks ${fromTick}–${toTick} (${nFrames} khung) · cam ${primaryLabel} dist ${primaryDistance.toFixed(1)}m${includeSide ? ' + Side' : ''}${isPhongLoi ? ` · P=(0,${targetD.toFixed(1)})` : ''}`,
        14,
        headerH / 2
      );

      const markers = stripAnim === 'normal' || stripAnim === 'phongLoi' ? HIT_MARKERS[stripAnim] : [];

      sceneHandle.setSize(subW, subH, 1);

      for (let i = 0; i < nFrames; i++) {
        const rawTick =
          nFrames === 1 ? fromTick : fromTick + (i / (nFrames - 1)) * (toTick - fromTick);

        ctrl.play(stripAnim, rawTick);
        ctrl.setPaused(true);

        const col = i % cols;
        const row = Math.floor(i / cols);
        const cx = col * (cellW + cellGap);
        const cy = headerH + row * (cellH + cellGap);

        // Render primary view
        applyOrbitCameraPose(
          sceneHandle.camera,
          primaryYaw,
          primaryPitchDeg,
          primaryDistance,
          focusTarget
        );
        sceneHandle.update(1 / 60, focusTarget);
        ctx.drawImage(sceneHandle.domElement, cx, cy, subW, subH);

        if (includeSide) {
          ctx.fillStyle = '#334155';
          ctx.fillRect(cx + subW, cy, subGap, subH);
          applyOrbitCameraPose(
            sceneHandle.camera,
            SIDE_YAW,
            isPhongLoi ? 10 : SIDE_PITCH_DEG,
            primaryDistance,
            focusTarget
          );
          sceneHandle.update(1 / 60, focusTarget);
          ctx.drawImage(sceneHandle.domElement, cx + subW + subGap, cy, subW, subH);

          // View tags
          ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
          ctx.fillRect(cx + subW - 42, cy + 6, 36, 18);
          ctx.fillRect(cx + subW + subGap + subW - 44, cy + 6, 38, 18);
          ctx.fillStyle = '#cbd5e1';
          ctx.font = 'bold 11px system-ui, monospace';
          ctx.textBaseline = 'middle';
          ctx.fillText('3/4', cx + subW - 33, cy + 15);
          ctx.fillText('SIDE', cx + subW + subGap + subW - 39, cy + 15);
        }

        // Frame border & hit-marker highlight
        const nearHit = markers.find((m) => Math.abs(m - rawTick) <= 1.2);
        ctx.strokeStyle = nearHit !== undefined ? '#f59e0b' : 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = nearHit !== undefined ? 2.5 : 1;
        ctx.strokeRect(cx + 0.5, cy + 0.5, cellW - 1, cellH - 1);

        // Tick pill badge top-left
        const tickStr =
          Math.abs(rawTick - Math.round(rawTick)) < 0.05
            ? String(Math.round(rawTick))
            : rawTick.toFixed(1);
        const badgeText = nearHit !== undefined ? `t=${tickStr} ★${nearHit}` : `t=${tickStr}`;
        ctx.font = 'bold 12px ui-monospace, Consolas, monospace';
        const textW = ctx.measureText(badgeText).width;
        ctx.fillStyle = nearHit !== undefined ? 'rgba(120, 53, 15, 0.88)' : 'rgba(15, 23, 42, 0.84)';
        ctx.fillRect(cx + 6, cy + 6, textW + 12, 20);
        ctx.fillStyle = nearHit !== undefined ? '#fde68a' : '#f8fafc';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, cx + 12, cy + 16);
      }
    }

    ready = true;
    stripCanvas.dataset.ready = 'true';
    stripCanvas.dataset.from = String(fromTick);
    stripCanvas.dataset.to = String(toTick);
    sceneHandle.domElement.dataset.ready = 'true';
  })().catch((err) => {
    console.error('Failed to render filmstrip:', err);
  });

  return () => {
    disposed = true;
    ctrl?.dispose();
    model?.dispose();
    scaleMarker.dispose();
    targetMarker?.dispose();
    targetRingGeo?.dispose();
    targetRingMat?.dispose();
    sceneHandle.dispose();
    stripCanvas.remove();
    document.body.style.margin = prevBodyMargin;
    document.body.style.backgroundColor = prevBodyBg;
    document.body.style.overflow = prevBodyOverflow;
  };
}

/**
 * Mounts the `?view=char` interactive character & animation showcase on the Snow Citadel arena.
 */

const LINEUP_IDS = ['thietThuong', 'kiemKhach', 'cungThu', 'ninja', 'quyenSu', 'daoKhach', 'daiPhu', 'bachPhong'] as const;

/**
 * `?view=char&lineup=1[&ids=a,b][&anim=idle][&tick=N][&yaw=0][&dist=7][&pitch=6][&spacing=1.5]`:
 * every character side by side (front yaw 0, side yaw 1.5708). Sets `canvas.dataset.ready`.
 */
function mountCharacterLineup(searchParams: URLSearchParams): () => void {
  const sceneHandle = createArenaScene(document.body);
  const ids = (searchParams.get('ids') ?? LINEUP_IDS.join(',')).split(',').filter(Boolean);
  const vars = (searchParams.get('vars') ?? '').split(',');
  const spacing = parseNumberParam(searchParams, 'spacing', 1.5);
  const yaw = parseNumberParam(searchParams, 'yaw', 0);
  const pitch = parseNumberParam(searchParams, 'pitch', 6);
  const dist = parseNumberParam(searchParams, 'dist', 7.5);
  const rawAnim = searchParams.get('anim') as CharacterAnimName | null;
  const anim: CharacterAnimName = rawAnim && ANIM_LIST.includes(rawAnim) ? rawAnim : 'idle';
  const tick = parseNumberParam(searchParams, 'tick', 0);
  const models: CharacterModelHandle[] = [];
  const ctrls: CharacterAnimController[] = [];
  const bases: THREE.Vector3[] = [];
  const target = new THREE.Vector3(parseNumberParam(searchParams, 'tx', 0), parseNumberParam(searchParams, 'ty', 0.9), parseNumberParam(searchParams, 'tz', 0));
  let disposed = false;
  // `scrub=1`: window.__scrub(tick) re-poses every character (incl. the visual-only root offset) for strip captures.
  (window as unknown as { __scrub?: (tick: number) => void }).__scrub = (t: number): void => {
    ctrls.forEach((c, i) => {
      c.setTick(t);
      const o = c.getVisualOffset();
      models[i]!.group.position.set(bases[i]!.x + o.x, o.y, bases[i]!.z + o.z);
    });
  };
  // Debug/check hook (.agbridge/check_09r_grip.mjs): live models + controllers + THREE.
  const cam = { yaw, pitch, dist, target };
  (window as unknown as { __lineup?: unknown }).__lineup = { models, ctrls, THREE, cam };
  let rafId = 0;
  sceneHandle.domElement.dataset.ready = 'false';

  void (async () => {
    for (let i = 0; i < ids.length; i += 1) {
      const m = await createCharacterModel({ characterId: ids[i], variant: vars[i] === 'crimson' ? 'crimson' : 'azure' });
      if (disposed) return;
      const off = (i - (ids.length - 1) / 2) * spacing;
      m.group.position.set(Math.cos(yaw) * off, 0, -Math.sin(yaw) * off);
      sceneHandle.scene.add(m.group);
      const c = createCharacterAnimController(m);
      c.play(anim, tick);
      c.setPaused(true);
      bases.push(m.group.position.clone());
      models.push(m);
      ctrls.push(c);
    }
    sceneHandle.domElement.dataset.ready = 'true';
  })().catch((err) => console.error('lineup load failed', err));

  const loop = (): void => {
    if (disposed) return;
    for (const c of ctrls) c.update(1 / 60);
    applyOrbitCameraPose(sceneHandle.camera, cam.yaw, cam.pitch, cam.dist, cam.target);
    sceneHandle.update(1 / 60, cam.target);
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);

  return () => {
    disposed = true;
    cancelAnimationFrame(rafId);
    for (const c of ctrls) c.dispose();
    for (const m of models) m.dispose();
    sceneHandle.dispose();
  };
}

export function mountCharacterViewer(searchParams: URLSearchParams): () => void {
  if (searchParams.get('lineup') === '1') return mountCharacterLineup(searchParams);
  const stripRaw = searchParams.get('strip');
  if (stripRaw && ANIM_LIST.includes(stripRaw as CharacterAnimName)) {
    return mountCharacterFilmstripViewer(searchParams, stripRaw as CharacterAnimName);
  }

  const isDebug = searchParams.get('debug') === '1';
  const hideUi = searchParams.get('ui') === '0';

  const sceneHandle = createArenaScene(document.body);
  const debugOverlay = isDebug ? createDebugOverlay(document.body) : null;

  // Two characters standing side-by-side near courtyard center, flanked by two 1.7m scale columns
  const AZURE_X = -1.05;
  const CRIMSON_X = 1.05;

  let azureModel: CharacterModelHandle | null = null;
  let crimsonModel: CharacterModelHandle | null = null;
  let azureAnim: CharacterAnimController | null = null;
  let crimsonAnim: CharacterAnimController | null = null;
  let modelsReady = false;

  const leftScale = createCharacterScaleMarker(PALETTE.jadeMarker);
  leftScale.group.position.set(-2.15, 0, 0);
  leftScale.group.name = 'char-scale-marker-left';
  sceneHandle.scene.add(leftScale.group);

  const rightScale = createCharacterScaleMarker(PALETTE.crimson);
  rightScale.group.position.set(2.15, 0, 0);
  rightScale.group.name = 'char-scale-marker-right';
  sceneHandle.scene.add(rightScale.group);

  // Initial URL state
  const rawVariant = searchParams.get('variant');
  let activeVariant: CharacterVariant = rawVariant === 'crimson' ? 'crimson' : 'azure';

  const getActiveX = (): number => (activeVariant === 'azure' ? AZURE_X : CRIMSON_X);
  const getActiveController = (): CharacterAnimController | null =>
    activeVariant === 'azure' ? azureAnim : crimsonAnim;
  const getActiveModel = (): CharacterModelHandle | null =>
    activeVariant === 'azure' ? azureModel : crimsonModel;

  const rawAnim = searchParams.get('anim') as CharacterAnimName | null;
  const initialAnim: CharacterAnimName =
    rawAnim && ANIM_LIST.includes(rawAnim) ? rawAnim : 'idle';
  const rawTick = searchParams.get('tick');
  const initialTick = rawTick !== null ? Number(rawTick) : undefined;
  const initialPaused =
    searchParams.get('paused') === '1' ||
    (initialTick !== undefined && Number.isFinite(initialTick));

  const rawPreset = searchParams.get('preset') as ViewerPresetName | null;
  const defaultPreset: ViewerPresetName = rawPreset ?? 'pair';
  const basePose = getPresetPose(defaultPreset, getActiveX());

  let targetYaw = parseNumberParam(searchParams, 'yaw', basePose.yaw);
  let targetPitchDeg = clamp(
    parseNumberParam(searchParams, 'pitch', basePose.pitchDeg),
    -12,
    75
  );
  let targetDistance = clamp(
    parseNumberParam(searchParams, 'dist', basePose.distance),
    0.65,
    18
  );
  const desiredTarget = new THREE.Vector3();
  const parsedT = parseTargetParam(searchParams, basePose.target);
  desiredTarget.set(parsedT.x, parsedT.y, parsedT.z);

  let currentYaw = targetYaw;
  let currentPitchDeg = targetPitchDeg;
  let currentDistance = targetDistance;
  const currentTarget = desiredTarget.clone();

  const applyOrbitCamera = (): void => {
    applyOrbitCameraPose(
      sceneHandle.camera,
      currentYaw,
      currentPitchDeg,
      currentDistance,
      currentTarget
    );
  };
  applyOrbitCamera();

  const setCameraPreset = (preset: ViewerPresetName): void => {
    const pose = getPresetPose(preset, getActiveX());
    targetYaw = pose.yaw;
    targetPitchDeg = pose.pitchDeg;
    targetDistance = pose.distance;
    desiredTarget.set(pose.target.x, pose.target.y, pose.target.z);
  };

  // Interactive canvas orbit (left-drag or right-drag on canvas + wheel zoom)
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  const onContextMenu = (e: MouseEvent) => e.preventDefault();
  const onPointerDown = (e: PointerEvent) => {
    if (e.button === 0 || e.button === 2) {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    if ((e.buttons & 3) === 0) {
      dragging = false;
      return;
    }
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    targetYaw -= dx * 0.007;
    targetPitchDeg = clamp(targetPitchDeg + dy * 0.24, -12, 75);
  };
  const onPointerUp = () => {
    dragging = false;
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const delta = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120);
    targetDistance = clamp(targetDistance + delta * 0.006, 0.65, 18);
  };

  sceneHandle.domElement.addEventListener('contextmenu', onContextMenu);
  sceneHandle.domElement.addEventListener('pointerdown', onPointerDown);
  sceneHandle.domElement.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);

  // =========================================================================
  // Compact Viewer UI Panel
  // =========================================================================
  const panel = document.createElement('div');
  panel.dataset.testid = 'char-viewer-panel';
  Object.assign(panel.style, {
    position: 'fixed',
    top: '10px',
    right: '10px',
    width: '252px',
    padding: '10px 12px',
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    color: '#f1f5f9',
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
    fontSize: '12px',
    lineHeight: '1.35',
    borderRadius: '8px',
    border: '1px solid rgba(148, 163, 184, 0.28)',
    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
    zIndex: '1001',
    display: hideUi ? 'none' : 'flex',
    flexDirection: 'column',
    gap: '8px',
    userSelect: 'none',
  });

  const titleRow = document.createElement('div');
  Object.assign(titleRow.style, {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontWeight: '700',
    fontSize: '13px',
    color: '#fde68a',
  });
  titleRow.textContent = 'Thương Khách · Model & Rig';
  panel.appendChild(titleRow);

  // Variant toggle button
  const variantBtn = document.createElement('button');
  variantBtn.type = 'button';
  variantBtn.dataset.testid = 'char-variant-btn';
  Object.assign(variantBtn.style, {
    padding: '5px 8px',
    borderRadius: '5px',
    border: '1px solid rgba(255,255,255,0.22)',
    color: '#ffffff',
    fontWeight: '600',
    fontSize: '12px',
    cursor: 'pointer',
  });
  const syncVariantBtn = () => {
    if (activeVariant === 'azure') {
      variantBtn.textContent = 'Variant: Azure (Chàm)';
      variantBtn.style.backgroundColor = '#26478c';
    } else {
      variantBtn.textContent = 'Variant: Crimson (Đỏ thẫm)';
      variantBtn.style.backgroundColor = '#9b2227';
    }
  };
  syncVariantBtn();
  panel.appendChild(variantBtn);

  // Anim selector
  const animSelect = document.createElement('select');
  animSelect.dataset.testid = 'char-anim-select';
  Object.assign(animSelect.style, {
    padding: '5px 6px',
    borderRadius: '5px',
    backgroundColor: '#1e293b',
    color: '#f8fafc',
    border: '1px solid rgba(148, 163, 184, 0.35)',
    fontSize: '12px',
    cursor: 'pointer',
  });
  for (const name of ANIM_LIST) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = ANIM_LABELS[name];
    animSelect.appendChild(opt);
  }
  animSelect.value = initialAnim;
  panel.appendChild(animSelect);

  // Tick slider (0-150) + hit marker indicator track
  const tickSection = document.createElement('div');
  Object.assign(tickSection.style, {
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
  });

  const tickHeader = document.createElement('div');
  Object.assign(tickHeader.style, {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: '11px',
    color: '#cbd5e1',
  });
  const tickLabel = document.createElement('span');
  const hitLabel = document.createElement('span');
  hitLabel.style.color = '#fbbf24';
  tickHeader.append(tickLabel, hitLabel);

  const markerBar = document.createElement('div');
  Object.assign(markerBar.style, {
    position: 'relative',
    height: '12px',
    backgroundColor: '#0f172a',
    borderRadius: '4px',
    border: '1px solid rgba(148,163,184,0.22)',
  });

  const tickSlider = document.createElement('input');
  tickSlider.type = 'range';
  tickSlider.min = '0';
  tickSlider.max = '150';
  tickSlider.step = '1';
  tickSlider.value = String(initialTick !== undefined && Number.isFinite(initialTick) ? Math.round(initialTick) : 0);
  tickSlider.dataset.testid = 'char-tick-slider';
  Object.assign(tickSlider.style, {
    width: '100%',
    margin: '0',
    cursor: 'pointer',
  });

  tickSection.append(tickHeader, markerBar, tickSlider);
  panel.appendChild(tickSection);

  const renderMarkers = (anim: CharacterAnimName) => {
    markerBar.replaceChildren();
    const len = getActiveController()?.getTickLength(anim) ?? ANIM_TICK_LENGTHS[anim];
    const barMax = Math.max(150, len);
    tickSlider.max = String(barMax);
    // Span bar showing active clip duration relative to barMax
    const span = document.createElement('div');
    Object.assign(span.style, {
      position: 'absolute',
      left: '0',
      top: '2px',
      bottom: '2px',
      width: `${Math.min(100, (len / barMax) * 100)}%`,
      backgroundColor: 'rgba(56, 189, 248, 0.22)',
      borderRadius: '2px',
    });
    markerBar.appendChild(span);

    const markers =
      anim === 'normal'
        ? HIT_MARKERS.normal
        : anim === 'phongLoi'
          ? HIT_MARKERS.phongLoi
          : [];
    for (const m of markers) {
      const pip = document.createElement('div');
      pip.title = `Hit @ tick ${m}`;
      Object.assign(pip.style, {
        position: 'absolute',
        left: `${(m / barMax) * 100}%`,
        top: '0',
        bottom: '0',
        width: '3px',
        transform: 'translateX(-50%)',
        backgroundColor: '#f59e0b',
        boxShadow: '0 0 4px #fbbf24',
        borderRadius: '1px',
      });
      markerBar.appendChild(pip);
    }
    hitLabel.textContent =
      markers.length > 0 ? `Hit: ${markers.join(',')}` : '';
  };
  renderMarkers(initialAnim);

  // Action row: Play/Pause + Cut
  const actionRow = document.createElement('div');
  Object.assign(actionRow.style, { display: 'flex', gap: '6px' });

  const playPauseBtn = document.createElement('button');
  playPauseBtn.type = 'button';
  playPauseBtn.dataset.testid = 'char-play-btn';
  Object.assign(playPauseBtn.style, {
    flex: '1',
    padding: '5px 6px',
    borderRadius: '5px',
    border: '1px solid rgba(148,163,184,0.35)',
    backgroundColor: '#334155',
    color: '#f8fafc',
    fontSize: '12px',
    cursor: 'pointer',
  });

  const cutBtn = document.createElement('button');
  cutBtn.type = 'button';
  cutBtn.dataset.testid = 'char-cut-btn';
  cutBtn.textContent = 'Cut (Hủy)';
  Object.assign(cutBtn.style, {
    flex: '1',
    padding: '5px 6px',
    borderRadius: '5px',
    border: '1px solid rgba(248,113,113,0.45)',
    backgroundColor: '#991b1b',
    color: '#fef2f2',
    fontWeight: '600',
    fontSize: '12px',
    cursor: 'pointer',
  });

  actionRow.append(playPauseBtn, cutBtn);
  panel.appendChild(actionRow);

  // Camera presets grid
  const presetRow = document.createElement('div');
  Object.assign(presetRow.style, {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 1fr)',
    gap: '4px',
  });
  const presetDefs: Array<[ViewerPresetName, string]> = [
    ['pair', 'Cả 2'],
    ['front', 'Trước'],
    ['threeQuarter', '3/4'],
    ['back', 'Sau'],
    ['face', 'Mặt'],
    ['weapon', 'Vũ khí'],
  ];
  for (const [pKey, pLabel] of presetDefs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = pLabel;
    Object.assign(b.style, {
      padding: '4px 3px',
      borderRadius: '4px',
      border: '1px solid rgba(148,163,184,0.28)',
      backgroundColor: '#1e293b',
      color: '#e2e8f0',
      fontSize: '11px',
      cursor: 'pointer',
    });
    b.addEventListener('click', () => setCameraPreset(pKey));
    presetRow.appendChild(b);
  }
  panel.appendChild(presetRow);

  // Live metrics footer
  const metricsEl = document.createElement('div');
  metricsEl.dataset.testid = 'char-metrics';
  Object.assign(metricsEl.style, {
    fontSize: '11px',
    color: '#94a3b8',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    borderTop: '1px solid rgba(148,163,184,0.2)',
    paddingTop: '5px',
  });
  panel.appendChild(metricsEl);
  document.body.appendChild(panel);

  const syncPlayBtn = () => {
    const ctrl = getActiveController();
    playPauseBtn.textContent = ctrl && ctrl.isPaused ? 'Play' : 'Pause';
  };
  syncPlayBtn();

  variantBtn.addEventListener('click', () => {
    const prevCtrl = getActiveController();
    if (!prevCtrl) return;
    const prevAnim = prevCtrl.currentAnim;
    const prevPaused = prevCtrl.isPaused;
    const prevTick = prevCtrl.currentTick;
    // Return previous active character to calm idle
    prevCtrl.play('idle');
    prevCtrl.setPaused(false);

    activeVariant = activeVariant === 'azure' ? 'crimson' : 'azure';
    syncVariantBtn();

    const nextCtrl = getActiveController();
    if (nextCtrl) {
      nextCtrl.play(prevAnim, prevPaused ? prevTick : undefined);
      nextCtrl.setPaused(prevPaused);
    }
    desiredTarget.x = getActiveX();
    syncPlayBtn();
  });

  animSelect.addEventListener('change', () => {
    const next = animSelect.value as CharacterAnimName;
    const ctrl = getActiveController();
    if (!ctrl) return;
    ctrl.setPaused(false);
    ctrl.play(next);
    renderMarkers(next);
    syncPlayBtn();
  });

  tickSlider.addEventListener('input', () => {
    const val = Number(tickSlider.value);
    const ctrl = getActiveController();
    if (!ctrl) return;
    ctrl.setPaused(true);
    ctrl.setTick(val);
    syncPlayBtn();
  });

  playPauseBtn.addEventListener('click', () => {
    const ctrl = getActiveController();
    if (!ctrl) return;
    const nextPaused = !ctrl.isPaused;
    ctrl.setPaused(nextPaused);
    if (!nextPaused && ctrl.currentTick >= ctrl.getTickLength(ctrl.currentAnim) - 0.5) {
      ctrl.play(ctrl.currentAnim);
    }
    syncPlayBtn();
  });

  cutBtn.addEventListener('click', () => {
    const ctrl = getActiveController();
    if (!ctrl) return;
    ctrl.cut('idle');
    animSelect.value = 'idle';
    renderMarkers('idle');
    syncPlayBtn();
  });

  // Expose debug state on window.__game and canvas dataset
  let currentFps = 0;

  const getOrbitPose = (): OrbitCameraPose => ({
    yaw: currentYaw,
    pitchDeg: currentPitchDeg,
    distance: currentDistance,
    target: {
      x: currentTarget.x,
      y: currentTarget.y,
      z: currentTarget.z,
    },
  });

  const debugState: CharacterViewerDebugState = Object.freeze({
    get ready() {
      return modelsReady;
    },
    get fps() {
      return currentFps;
    },
    get drawCalls() {
      return sceneHandle.getDrawCalls();
    },
    get triangles() {
      return sceneHandle.getTriangles();
    },
    get charDrawCalls() {
      return getActiveModel()?.stats.drawCalls ?? 0;
    },
    get charTriangles() {
      return getActiveModel()?.stats.triangles ?? 0;
    },
    get charSolidTriangles() {
      return getActiveModel()?.stats.solidTriangles ?? 0;
    },
    get charOutlineTriangles() {
      return getActiveModel()?.stats.outlineTriangles ?? 0;
    },
    get charGenMs() {
      return azureModel?.stats.generationMs ?? 0;
    },
    get anim() {
      return getActiveController()?.currentAnim ?? initialAnim;
    },
    get tick() {
      return Math.round(getActiveController()?.currentTick ?? 0);
    },
    get variant() {
      return activeVariant;
    },
    get camera() {
      return getOrbitPose();
    },
  });

  Object.defineProperty(window, '__game', {
    value: debugState,
    writable: false,
    configurable: true,
    enumerable: true,
  });

  let rafId = 0;
  let lastNow = performance.now();
  let fpsStart = lastNow;
  let frames = 0;
  let disposed = false;

  const syncUiAndDataset = () => {
    const ctrl = getActiveController();
    const model = getActiveModel();
    const curAnimName = ctrl?.currentAnim ?? initialAnim;
    const len = ctrl?.getTickLength(curAnimName) ?? ANIM_TICK_LENGTHS[curAnimName];
    const tRounded = Math.round(ctrl?.currentTick ?? 0);

    tickLabel.textContent = `Tick: ${tRounded} / ${len}`;
    if (document.activeElement !== tickSlider) {
      tickSlider.value = String(Math.min(Math.max(150, len), tRounded));
    }

    if (model) {
      metricsEl.textContent =
        `DC: ${model.stats.drawCalls} (${model.stats.solidDrawCalls}+${model.stats.outlineDrawCalls}ol) · ` +
        `Tris: ${model.stats.triangles.toLocaleString()} (${model.stats.solidTriangles.toLocaleString()} solid) · ` +
        `Load: ${(azureModel?.stats.generationMs ?? model.stats.generationMs).toFixed(0)}ms · FPS: ${currentFps}`;
    } else {
      metricsEl.textContent = 'Đang tải model GLB...';
    }

    const ds = sceneHandle.domElement.dataset;
    ds.ready = modelsReady ? 'true' : 'false';
    ds.fps = String(currentFps);
    ds.drawCalls = String(sceneHandle.getDrawCalls());
    ds.triangles = String(sceneHandle.getTriangles());
    ds.charDrawCalls = String(model?.stats.drawCalls ?? 0);
    ds.charTriangles = String(model?.stats.triangles ?? 0);
    ds.charSolidTriangles = String(model?.stats.solidTriangles ?? 0);
    ds.charOutlineTriangles = String(model?.stats.outlineTriangles ?? 0);
    ds.charGenMs = String(azureModel?.stats.generationMs ?? 0);
    ds.anim = curAnimName;
    ds.tick = String(tRounded);
    ds.variant = activeVariant;
    ds.camYaw = currentYaw.toFixed(3);
    ds.camPitch = currentPitchDeg.toFixed(2);
    ds.camDist = currentDistance.toFixed(2);
  };

  // Async load GLB sequentially so azureModel records true cold fetch + meshopt decode time
  void (async () => {
    const viewCharId = searchParams.get('id') ?? searchParams.get('char') ?? 'thietThuong';
    const az = await createCharacterModel({ characterId: viewCharId, variant: 'azure' });
    if (disposed) {
      az.dispose();
      return;
    }
    az.group.position.set(AZURE_X, 0, 0);
    sceneHandle.scene.add(az.group);
    azureModel = az;
    azureAnim = createCharacterAnimController(az);

    const cr = await createCharacterModel({ characterId: viewCharId, variant: 'crimson' });
    if (disposed) {
      cr.dispose();
      return;
    }
    cr.group.position.set(CRIMSON_X, 0, 0);
    sceneHandle.scene.add(cr.group);
    crimsonModel = cr;
    crimsonAnim = createCharacterAnimController(cr);

    const soloWeapon = searchParams.get('solo') === 'weapon';
    const soloChar = searchParams.get('solo') === 'char';
    const bothAnim = searchParams.get('both') === '1';
    if (soloWeapon) {
      azureAnim.dispose();
      crimsonAnim.dispose();
      azureAnim = null;
      crimsonAnim = null;
      for (const [bName, bone] of Object.entries(az.rig.boneMap)) {
        const rp = az.rig.restPose[bName as keyof typeof az.rig.restPose];
        bone.position.copy(rp.position);
        bone.quaternion.copy(rp.quaternion);
        bone.scale.copy(rp.scale);
      }
      az.group.traverse((obj) => {
        if (obj.name === 'char-body') obj.visible = false;
      });
      az.backWeapons.backGroup.visible = false;
      cr.group.visible = false;
      leftScale.group.visible = false;
      rightScale.group.visible = false;
      az.group.position.set(
        -az.rig.worldPositions.weapon.x,
        0.72 - az.rig.worldPositions.weapon.y,
        -az.rig.worldPositions.weapon.z
      );
      az.group.updateMatrixWorld(true);
    } else if (soloChar) {
      cr.group.visible = false;
      rightScale.group.visible = false;
      leftScale.group.position.set(AZURE_X, 0, -1.05);
      const ctrl = azureAnim;
      if (initialTick !== undefined && Number.isFinite(initialTick)) {
        ctrl.play(initialAnim, initialTick);
        ctrl.setPaused(true);
      } else {
        ctrl.play(initialAnim);
        ctrl.setPaused(initialPaused);
      }
    } else if (bothAnim) {
      azureAnim.play(initialAnim, initialTick);
      azureAnim.setPaused(initialPaused);
      crimsonAnim.play(initialAnim, initialTick);
      crimsonAnim.setPaused(initialPaused);
    } else {
      const ctrl = getActiveController()!;
      if (initialTick !== undefined && Number.isFinite(initialTick)) {
        ctrl.play(initialAnim, initialTick);
        ctrl.setPaused(true);
      } else {
        ctrl.play(initialAnim);
        ctrl.setPaused(initialPaused);
      }
    }

    modelsReady = true;
    renderMarkers(initialAnim);
    syncPlayBtn();
    syncUiAndDataset();
  })().catch((err) => {
    console.error('Failed to load Thương Khách character model:', err);
  });

  const loop = (now: number) => {
    if (disposed) return;
    const dt = Math.min((now - lastNow) / 1000, 0.1);
    lastNow = now;

    const alpha = 1 - Math.exp(-16 * Math.max(0, dt));
    currentYaw += (targetYaw - currentYaw) * alpha;
    currentPitchDeg += (targetPitchDeg - currentPitchDeg) * alpha;
    currentDistance += (targetDistance - currentDistance) * alpha;
    currentTarget.lerp(desiredTarget, alpha);
    applyOrbitCamera();

    azureAnim?.update(dt);
    crimsonAnim?.update(dt);
    sceneHandle.update(dt, currentTarget);

    frames += 1;
    const elapsedMs = now - fpsStart;
    if (elapsedMs >= 1000) {
      currentFps = Math.round((frames * 1000) / elapsedMs);
      debugOverlay?.setFps(currentFps);
      frames = 0;
      fpsStart = now;
      syncUiAndDataset();
    } else if (frames % 10 === 0) {
      syncUiAndDataset();
    }
    rafId = requestAnimationFrame(loop);
  };

  syncUiAndDataset();
  rafId = requestAnimationFrame(loop);

  return () => {
    disposed = true;
    cancelAnimationFrame(rafId);
    sceneHandle.domElement.removeEventListener('contextmenu', onContextMenu);
    sceneHandle.domElement.removeEventListener('pointerdown', onPointerDown);
    sceneHandle.domElement.removeEventListener('wheel', onWheel);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    panel.remove();
    debugOverlay?.dispose();
    azureAnim?.dispose();
    crimsonAnim?.dispose();
    azureModel?.dispose();
    crimsonModel?.dispose();
    leftScale.dispose();
    rightScale.dispose();
    sceneHandle.dispose();
  };
}
