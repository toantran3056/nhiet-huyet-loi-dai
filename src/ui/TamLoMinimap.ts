import {
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_EXTRA_TREE_WALLS,
  TAM_LO_TICKS_PER_REAL_SEC,
  TAM_LO_VISION_INTERVAL_TICKS,
} from '../sim/tamLo/mapConfig';
import { getBigArrowRay } from '../sim/combat';
import { isMinionActive, isStructureActive } from '../sim/tamLo/tamLo';
import { isActorVisibleToTeam, isTamLoPointVisibleToTeam } from '../sim/tamLo/vision';
import { TAM_LO_JUNGLE_CAMPS } from '../sim/tamLo/jungle';
import { TAM_LO_FOG_GRID_SIZE, fillTamLoFogField } from '../render/arena/tamLoFog';
import { assetUrl } from '../assetUrl';
import { createMinimapGesture } from './tamLoMinimapGesture';
import type { TeamId, World } from '../sim/types';
import { t } from '../i18n';
import styles from './styles/ui.module.css';

/** 16ao: minimap is 1.5x the 16an size (180 -> 270). */
export const TAM_LO_MINIMAP_SIZE_PX = 270;
const TAM_LO_MINIMAP_BASE_PX = 180;
/** 16ao hero marker radii (px): ~2x the old 3.6px dot, own hero a little bigger with a thick gold border. */
export const TAM_LO_MINIMAP_HERO_RADIUS = 7.5;
export const TAM_LO_MINIMAP_SELF_RADIUS = 8.6;
export const TAM_LO_MINIMAP_ART_URL = '/tamlo/map-art.webp';

export interface TamLoMinimapOptions {
  readonly sizePx?: number;
  readonly localPlayerId?: number;
  readonly onMoveTo?: (x: number, z: number) => void;
  /** 28: camera look-at driven by the minimap (hold = pan, dead = click to look); null = follow the hero again. */
  readonly onCameraLook?: (p: { readonly x: number; readonly z: number } | null) => void;
  /** 28: current minimap move destination (drawn as a "+"), null when none. */
  readonly getMoveDest?: () => { readonly x: number; readonly z: number } | null;
  /** 28: clock (ms) for the click / hold gesture; defaults to performance.now(). */
  readonly nowMs?: () => number;
  /** 91b: directional aim skill (Cung Thủ F2 Xuyên Vân Tiễn) callbacks. */
  readonly isArrowAiming?: () => boolean;
  readonly getArrowAim?: () => { readonly dx: number; readonly dz: number } | null;
  readonly onArrowAimMove?: (x: number, z: number) => void;
  readonly onArrowAimConfirm?: (x: number, z: number) => void;
}

export interface TamLoMinimapHandle {
  readonly element: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  update(world: World, portraits?: ReadonlyMap<number, string | null>): void;
  dispose(): void;
}

/**
 * 16an: the minimap shares the DEFAULT camera orientation of the viewing team (never the free-rotated camera):
 * team 0 looks along +x (yaw -pi/2): screen-right = +z, screen-up = +x; team 1 looks along -x (yaw +pi/2): right = -z, up = -x.
 * Either way the viewing team's home sits bottom-left. (The old north-up mapping sent a blue player running to the
 * bottom-right of the screen to the top-left of the minimap.)
 */
export function minimapViewAxes(viewTeam: TeamId): { readonly rightX: number; readonly rightZ: number; readonly upX: number; readonly upZ: number } {
  return viewTeam === 0 ? { rightX: 0, rightZ: 1, upX: 1, upZ: 0 } : { rightX: 0, rightZ: -1, upX: -1, upZ: 0 };
}

/**
 * Rotation angle (radians) to draw the Blue-oriented map art (`right = +z`, `up = +x`)
 * aligned to `minimapViewAxes(viewTeam)` (0 for Blue, PI for Red).
 */
export function minimapArtRotationRad(viewTeam: TeamId): number {
  const ax = minimapViewAxes(viewTeam);
  return Math.atan2(ax.rightX, ax.rightZ);
}

export function worldToMinimapPx(
  x: number,
  z: number,
  sizePx: number = TAM_LO_MINIMAP_SIZE_PX,
  halfSize: number = TAM_LO_ARENA_HALF_SIZE,
  viewTeam: TeamId = 0
): { readonly px: number; readonly py: number } {
  const span = Math.max(1, halfSize * 2);
  const ax = minimapViewAxes(viewTeam);
  const right = x * ax.rightX + z * ax.rightZ;
  const up = x * ax.upX + z * ax.upZ;
  const px = ((right + halfSize) / span) * sizePx;
  const py = ((halfSize - up) / span) * sizePx;
  return {
    px: Math.max(0, Math.min(sizePx, px)),
    py: Math.max(0, Math.min(sizePx, py)),
  };
}

export function minimapPxToWorld(
  px: number,
  py: number,
  sizePx: number = TAM_LO_MINIMAP_SIZE_PX,
  halfSize: number = TAM_LO_ARENA_HALF_SIZE,
  viewTeam: TeamId = 0
): { readonly x: number; readonly z: number } {
  const span = halfSize * 2;
  const u = Math.max(0, Math.min(1, px / Math.max(1, sizePx)));
  const v = Math.max(0, Math.min(1, py / Math.max(1, sizePx)));
  const right = -halfSize + u * span;
  const up = halfSize - v * span;
  const ax = minimapViewAxes(viewTeam);
  return {
    x: right * ax.rightX + up * ax.upX,
    z: right * ax.rightZ + up * ax.upZ,
  };
}

let cachedMapArtImg: HTMLImageElement | null = null;
function getTamLoMapArtImage(): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  if (!cachedMapArtImg) {
    const img = new Image();
    img.src = assetUrl(TAM_LO_MINIMAP_ART_URL);
    cachedMapArtImg = img;
  }
  return cachedMapArtImg.complete && cachedMapArtImg.naturalWidth > 0 ? cachedMapArtImg : null;
}

/**
 * Bản đồ thu nhỏ 2D (~270px) góc phải dưới cho Tam Lộ Tranh Hùng:
 * - Nền ảnh `public/tamlo/map-art.webp` xoay theo hướng nhìn phe (đội Đỏ xoay 180°), lớp sương mù,
 *   công trình (màu đội, mờ khi bị phá), lính & tướng.
 * - 28: click nhanh (< 200ms) = ra lệnh di chuyển (dấu "+"), giữ chuột = lia camera; lúc chết click/rê để xem.
 */
export function createTamLoMinimap(opts: TamLoMinimapOptions = {}): TamLoMinimapHandle {
  const sizePx = opts.sizePx ?? TAM_LO_MINIMAP_SIZE_PX;
  const localId = opts.localPlayerId ?? 0;

  const wrap = document.createElement('div');
  wrap.className = styles.tamLoMinimapWrap ?? '';
  wrap.dataset.testid = 'tamlo-minimap';
  wrap.title = t('tamLo.minimapTitle');

  const canvas = document.createElement('canvas');
  canvas.width = sizePx;
  canvas.height = sizePx;
  canvas.className = styles.tamLoMinimapCanvas ?? '';
  canvas.dataset.testid = 'tamlo-minimap-canvas';
  wrap.appendChild(canvas);

  let lastHalfSize = TAM_LO_ARENA_HALF_SIZE;
  let viewTeam: TeamId = 0;

  const stopOnly = (e: Event): void => {
    if (e.type === 'contextmenu') e.preventDefault();
    e.stopPropagation();
  };
  const nowMs = opts.nowMs ?? ((): number => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  /** Pointer -> world point + whether it is over the minimap canvas. */
  const pointerToWorld = (e: PointerEvent): { x: number; z: number; inside: boolean } => {
    const rect = canvas.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : sizePx;
    const h = rect.height > 0 ? rect.height : sizePx;
    const localX = rect.width > 0 ? e.clientX - rect.left : (e as unknown as { offsetX?: number }).offsetX ?? sizePx * 0.5;
    const localY = rect.height > 0 ? e.clientY - rect.top : (e as unknown as { offsetY?: number }).offsetY ?? sizePx * 0.5;
    const inside = localX >= 0 && localY >= 0 && localX <= w && localY <= h;
    const pt = minimapPxToWorld((localX / w) * sizePx, (localY / h) * sizePx, sizePx, lastHalfSize, viewTeam);
    return { x: pt.x, z: pt.z, inside };
  };
  // 28: short click = move order, hold >= 200ms = camera pan (dead: click / drag to look).
  let localDead = false;
  const gesture = createMinimapGesture({
    onClick: (p) => opts.onMoveTo?.(p.x, p.z),
    onLook: (p) => opts.onCameraLook?.({ x: p.x, z: p.z }),
    onRelease: () => opts.onCameraLook?.(null),
  });
  let gestureActive = false;
  let eatAimPointerUp = false;
  const onCanvasAimMove = (e: PointerEvent): void => {
    if (!opts.isArrowAiming?.()) return;
    const p = pointerToWorld(e);
    if (p.inside) opts.onArrowAimMove?.(p.x, p.z);
  };
  const onWindowPointerMove = (e: PointerEvent): void => {
    if (!gestureActive) return;
    const p = pointerToWorld(e);
    gesture.move(nowMs(), p, p.inside);
  };
  const detachWindow = (): void => {
    if (typeof window === 'undefined') return;
    window.removeEventListener('pointermove', onWindowPointerMove, true);
    window.removeEventListener('pointerup', onWindowPointerUp, true);
    window.removeEventListener('pointercancel', onWindowPointerCancel, true);
  };
  const onWindowPointerUp = (e: PointerEvent): void => {
    if (eatAimPointerUp && e.button === 0) {
      eatAimPointerUp = false;
      e.preventDefault();
      e.stopPropagation();
      detachWindow();
      return;
    }
    if (!gestureActive || e.button !== 0) return;
    gestureActive = false;
    const p = pointerToWorld(e);
    gesture.up(nowMs(), p, p.inside);
    detachWindow();
  };
  const onWindowPointerCancel = (): void => {
    eatAimPointerUp = false;
    if (!gestureActive) return;
    gestureActive = false;
    gesture.cancel();
    detachWindow();
  };
  const onPointerDown = (e: PointerEvent): void => {
    e.stopPropagation();
    if (e.button === 0 && opts.isArrowAiming?.()) {
      e.preventDefault();
      const p = pointerToWorld(e);
      eatAimPointerUp = true;
      opts.onArrowAimConfirm?.(p.x, p.z);
      if (typeof window !== 'undefined') {
        window.addEventListener('pointerup', onWindowPointerUp, true);
        window.addEventListener('pointercancel', onWindowPointerCancel, true);
      }
      return;
    }
    if (e.button !== 0 || (!opts.onMoveTo && !opts.onCameraLook)) return;
    e.preventDefault();
    const p = pointerToWorld(e);
    gestureActive = true;
    gesture.down(nowMs(), p, localDead);
    if (typeof window === 'undefined') return;
    // capture phase: the minimap wrapper stops pointerup bubbling, and the release may happen anywhere
    window.addEventListener('pointermove', onWindowPointerMove, true);
    window.addEventListener('pointerup', onWindowPointerUp, true);
    window.addEventListener('pointercancel', onWindowPointerCancel, true);
  };
  canvas.addEventListener('pointermove', onCanvasAimMove);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onWindowPointerUp);
  wrap.addEventListener('pointerup', stopOnly);
  wrap.addEventListener('mousedown', stopOnly);
  wrap.addEventListener('click', stopOnly);
  wrap.addEventListener('contextmenu', stopOnly);

  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  } catch {
    ctx = null;
  }

  const FOG_GRID = TAM_LO_FOG_GRID_SIZE;
  const fogField = new Uint8Array(FOG_GRID * FOG_GRID);
  let fogImgData: ImageData | null = null;
  let fogCanvas: HTMLCanvasElement | null = null;
  let fogCtx: CanvasRenderingContext2D | null = null;
  if (typeof document !== 'undefined') {
    try {
      fogCanvas = document.createElement('canvas');
      fogCanvas.width = FOG_GRID;
      fogCanvas.height = FOG_GRID;
      fogCtx = fogCanvas.getContext?.('2d') ?? null;
      fogImgData = fogCtx?.createImageData(FOG_GRID, FOG_GRID) ?? null;
    } catch {
      fogCanvas = null;
      fogCtx = null;
      fogImgData = null;
    }
  }

  // 16ao: hero portrait images (same URLs the top-right roster uses), loaded lazily and cached.
  const portraitImgs = new Map<string, HTMLImageElement>();
  const getPortraitImg = (url: string | null | undefined): HTMLImageElement | null => {
    if (!url || typeof Image === 'undefined') return null;
    let img = portraitImgs.get(url);
    if (!img) {
      img = new Image();
      img.src = url;
      portraitImgs.set(url, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  };
  const ui = sizePx / TAM_LO_MINIMAP_BASE_PX;
  /**
   * 23d: what the local team knows about each jungle camp: 'pending' before its first spawn (public timers), 'alive',
   * or 'dead' once the team saw the camp empty (then its respawn countdown is shown). A camp cleared unseen keeps
   * its 'alive' icon; a known-dead camp turns 'alive' again when its timer runs out.
   */
  const campKnown: ('pending' | 'alive' | 'dead')[] = TAM_LO_JUNGLE_CAMPS.map(() => 'pending');
  let lastFogBucket = -1;
  let lastFogTeam: TeamId | -1 = -1;
  let lastArrowCount = 0;

  return {
    element: wrap,
    canvas,
    update(world: World, portraits?: ReadonlyMap<number, string | null>): void {
      const half = world.config.arenaHalfSize > 0 ? world.config.arenaHalfSize : TAM_LO_ARENA_HALF_SIZE;
      lastHalfSize = half;
      const localFighter = world.fighters.find((f) => f.id === localId) ?? world.fighters[0];
      const localTeamId: TeamId = localFighter?.teamId ?? 0;
      viewTeam = localTeamId;
      // 28/93a: dead or matchEnd -> single click/tap looks at that point and stays; respawn during fighting ends dead look.
      const deadNow = !!localFighter && (localFighter.state === 'dead' || localFighter.state === 'respawnHidden' || localFighter.hp <= 0);
      const lookNow = deadNow || world.phase === 'matchEnd';
      if (localDead && !lookNow) gesture.endDeadLook();
      localDead = lookNow;
      gesture.tick(nowMs());
      canvas.dataset.gesture = gesture.mode();

      const visibleMinions = world.minions.filter(
        (m) => isMinionActive(m) && isActorVisibleToTeam(world, m, localTeamId)
      );
      const visibleEnemyFighters = world.fighters.filter(
        (f) =>
          f.teamId !== localTeamId &&
          f.state !== 'dead' &&
          f.state !== 'respawnHidden' &&
          f.hp > 0 &&
          isActorVisibleToTeam(world, f, localTeamId)
      );

      canvas.dataset.structures = String(world.structures.length);
      canvas.dataset.minions = String(visibleMinions.length);
      canvas.dataset.visibleMinions = String(visibleMinions.length);
      canvas.dataset.visibleEnemies = String(visibleEnemyFighters.length);
      canvas.dataset.viewTeam = String(localTeamId);
      if (!ctx) return;

      const fogBucket = Math.floor(world.tick / TAM_LO_VISION_INTERVAL_TICKS);
      const arrowCount = world.bigArrows.length;
      if (fogBucket !== lastFogBucket || localTeamId !== lastFogTeam || arrowCount > 0 || lastArrowCount > 0) {
        fillTamLoFogField(world, localTeamId, fogField, FOG_GRID);
        if (fogImgData && fogCtx) {
          const px = fogImgData.data;
          const fogSpan = half * 2;
          for (let py = 0; py < FOG_GRID; py += 1) {
            const dstRow = py * FOG_GRID;
            for (let pxi = 0; pxi < FOG_GRID; pxi += 1) {
              // 16an: canvas pixel -> world (viewer-oriented) -> fog cell (gx along x, gz along z).
              const wp = minimapPxToWorld(((pxi + 0.5) / FOG_GRID) * sizePx, ((py + 0.5) / FOG_GRID) * sizePx, sizePx, half, localTeamId);
              const gx = Math.max(0, Math.min(FOG_GRID - 1, Math.floor(((wp.x + half) / fogSpan) * FOG_GRID)));
              const gz = Math.max(0, Math.min(FOG_GRID - 1, Math.floor(((wp.z + half) / fogSpan) * FOG_GRID)));
              const vis = fogField[gz * FOG_GRID + gx]!;
              const off = (dstRow + pxi) * 4;
              px[off] = 6;
              px[off + 1] = 10;
              px[off + 2] = 18;
              px[off + 3] = Math.round((1 - vis / 255) * 155);
            }
          }
          fogCtx.putImageData(fogImgData, 0, 0);
        }
        lastFogBucket = fogBucket;
        lastFogTeam = localTeamId;
        lastArrowCount = arrowCount;
      }
      canvas.dataset.fogReady = '1';

      // 1. Nền ảnh bản đồ (`public/tamlo/map-art.webp`) xoay đúng hướng theo `minimapViewAxes`
      ctx.clearRect(0, 0, sizePx, sizePx);
      const artImg = getTamLoMapArtImage();
      if (artImg) {
        const rot = minimapArtRotationRad(localTeamId);
        if (Math.abs(rot) < 1e-4) {
          ctx.drawImage(artImg, 0, 0, sizePx, sizePx);
        } else {
          ctx.save();
          ctx.translate(sizePx * 0.5, sizePx * 0.5);
          ctx.rotate(rot);
          ctx.drawImage(artImg, -sizePx * 0.5, -sizePx * 0.5, sizePx, sizePx);
          ctx.restore();
        }
        canvas.dataset.artLoaded = '1';
      } else {
        ctx.fillStyle = '#142419';
        ctx.fillRect(0, 0, sizePx, sizePx);
        canvas.dataset.artLoaded = '0';
      }

      // 1b. Task 34: added symmetric hard tree walls (not baked into static map-art.webp).
      const pxPerM = sizePx / (half * 2);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(20, 48, 22, 0.94)';
      for (const wall of TAM_LO_EXTRA_TREE_WALLS) {
        const a = worldToMinimapPx(wall.x1, wall.z1, sizePx, half, localTeamId);
        const b = worldToMinimapPx(wall.x2, wall.z2, sizePx, half, localTeamId);
        ctx.lineWidth = Math.max(2, wall.halfWidth * 2 * pxPerM);
        ctx.beginPath();
        ctx.moveTo(a.px, a.py);
        ctx.lineTo(b.px, b.py);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(54, 96, 44, 0.85)';
      for (const wall of TAM_LO_EXTRA_TREE_WALLS) {
        const a = worldToMinimapPx(wall.x1, wall.z1, sizePx, half, localTeamId);
        const b = worldToMinimapPx(wall.x2, wall.z2, sizePx, half, localTeamId);
        ctx.lineWidth = Math.max(1.2, wall.halfWidth * 1.1 * pxPerM);
        ctx.beginPath();
        ctx.moveTo(a.px, a.py);
        ctx.lineTo(b.px, b.py);
        ctx.stroke();
      }
      ctx.restore();

      // 2. Lớp sương tối trên bản đồ thu nhỏ (công trình vẫn hiện mờ, chỉ vẽ đơn vị thấy được)
      if (fogCanvas) {
        ctx.drawImage(fogCanvas, 0, 0, sizePx, sizePx);
      }

      // 3. Công trình (màu đội, mờ khi bị phá)
      for (const s of world.structures) {
        const p = worldToMinimapPx(s.x, s.z, sizePx, half, localTeamId);
        const alive = isStructureActive(s);
        const r = (s.structureKind === 'nexus' ? 5.2 : s.structureKind === 'barracks' ? 3.0 : 3.3) * ui;
        if (s.structureKind === 'barracks') {
          ctx.fillStyle = alive ? (s.teamId === 0 ? '#38bdf8' : '#f87171') : s.teamId === 0 ? 'rgba(56, 189, 248, 0.25)' : 'rgba(248, 113, 113, 0.25)';
          ctx.beginPath();
          ctx.moveTo(p.px, p.py - r - 1);
          ctx.lineTo(p.px + r + 1, p.py);
          ctx.lineTo(p.px, p.py + r + 1);
          ctx.lineTo(p.px - r - 1, p.py);
          ctx.closePath();
          ctx.fill();
          if (alive) {
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = '#f8fafc';
            ctx.fillRect(p.px - 1, p.py - 1, 2, 2);
          }
          continue;
        }
        ctx.fillStyle = alive
          ? s.teamId === 0
            ? '#38bdf8'
            : '#f87171'
          : s.teamId === 0
            ? 'rgba(56, 189, 248, 0.25)'
            : 'rgba(248, 113, 113, 0.25)';
        ctx.fillRect(p.px - r, p.py - r, r * 2, r * 2);
        if (alive) {
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1;
          ctx.strokeRect(p.px - r, p.py - r, r * 2, r * 2);
        }
      }

      // 3b. 23d: bãi quái rừng (chấm trung lập; G/H lớn hơn) + số giây hồi sinh nếu phe mình thấy bãi bị dọn
      const camps = world.tamLo?.camps;
      if (camps && camps.length === TAM_LO_JUNGLE_CAMPS.length) {
        const monsters = world.tamLo!.monsters;
        let campIcons = 0;
        let campTimers = 0;
        for (let ci = 0; ci < TAM_LO_JUNGLE_CAMPS.length; ci += 1) {
          const def = TAM_LO_JUNGLE_CAMPS[ci]!;
          const st = camps[ci]!;
          const alive = st.respawnTicks === 0 && monsters.some((m) => m.camp === ci && m.hp > 0);
          const seen = isTamLoPointVisibleToTeam(world, def.x, def.z, localTeamId);
          const prev = campKnown[ci]!;
          if (alive && (seen || prev !== 'alive')) campKnown[ci] = 'alive';
          else if (!alive && seen && prev !== 'pending') campKnown[ci] = 'dead';
          else if (!alive && prev === 'alive' && seen) campKnown[ci] = 'dead';
          const known = campKnown[ci]!;
          const boss = def.letter === 'G' || def.letter === 'H';
          const p = worldToMinimapPx(def.x, def.z, sizePx, half, localTeamId);
          if (known === 'alive') {
            campIcons += 1;
            const r = (boss ? 4.3 : def.letter === 'I' ? 2.0 : 2.6) * ui;
            ctx.beginPath();
            ctx.arc(p.px, p.py, r, 0, Math.PI * 2);
            ctx.fillStyle = boss ? '#fbbf24' : '#f5c451';
            ctx.fill();
            ctx.lineWidth = boss ? 2 : 1.2;
            ctx.strokeStyle = '#3b2306';
            ctx.stroke();
            if (boss) {
              ctx.beginPath();
              ctx.arc(p.px, p.py, r * 0.45, 0, Math.PI * 2);
              ctx.fillStyle = def.letter === 'G' ? '#7dd3fc' : '#b45309';
              ctx.fill();
            }
          } else {
            const showTimer = known === 'dead' || boss;
            const r = (boss ? 3.6 : 2.1) * ui;
            ctx.beginPath();
            ctx.arc(p.px, p.py, r, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(245, 196, 81, 0.55)';
            ctx.lineWidth = 1;
            ctx.stroke();
            if (showTimer && st.respawnTicks > 0) {
              campTimers += 1;
              const sec = Math.ceil(st.respawnTicks / TAM_LO_TICKS_PER_REAL_SEC);
              const label = sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : String(sec);
              ctx.font = `bold ${Math.round((boss ? 7.5 : 6.5) * ui)}px sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.lineWidth = 2.5;
              ctx.strokeStyle = 'rgba(15, 10, 4, 0.9)';
              if (typeof ctx.strokeText === 'function') ctx.strokeText(label, p.px, p.py + 0.5);
              ctx.fillStyle = '#fde68a';
              ctx.fillText(label, p.px, p.py + 0.5);
            }
          }
        }
        canvas.dataset.campIcons = String(campIcons);
        canvas.dataset.campTimers = String(campTimers);
      }

      // 3c. 24a: Mắt canh của phe mình (chấm hình con mắt nhỏ)
      let wardDots = 0;
      for (const w of world.tamLo?.wards ?? []) {
        if (w.teamId !== localTeamId) continue;
        wardDots += 1;
        const p = worldToMinimapPx(w.x, w.z, sizePx, half, localTeamId);
        const rx = 3.4 * ui;
        const ry = 2.1 * ui;
        ctx.beginPath();
        if (typeof ctx.ellipse === 'function') ctx.ellipse(p.px, p.py, rx, ry, 0, 0, Math.PI * 2);
        else ctx.arc(p.px, p.py, ry, 0, Math.PI * 2);
        ctx.fillStyle = '#ecfccb';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = '#15803d';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(p.px, p.py, 1.3 * ui, 0, Math.PI * 2);
        ctx.fillStyle = '#14532d';
        ctx.fill();
      }
      canvas.dataset.wardDots = String(wardDots);

      // 3d. 28: Mắt soi sáng (Dã miêu buff) has no marker: its lit circle shows through the fog field (fillTamLoFogField).

      // 4. Lính thấy được bởi đội người chơi (chấm nhỏ)
      for (const m of visibleMinions) {
        const p = worldToMinimapPx(m.x, m.z, sizePx, half, localTeamId);
        ctx.fillStyle = m.teamId === 0 ? '#93c5fd' : '#fca5a5';
        ctx.beginPath();
        ctx.arc(p.px, p.py, (m.minionKind === 'siege' ? 2.2 : m.minionKind === 'brute' ? 2.4 : 1.5) * ui, 0, Math.PI * 2);
        ctx.fill();
      }

      // 5. Tướng thấy được: chân dung tròn có viền đội (bản thân viền vàng dày)
      const drawHero = (f: (typeof world.fighters)[number], isSelf: boolean): void => {
        const p = worldToMinimapPx(f.x, f.z, sizePx, half, localTeamId);
        const r = isSelf ? TAM_LO_MINIMAP_SELF_RADIUS : TAM_LO_MINIMAP_HERO_RADIUS;
        const teamCol = f.teamId === 0 ? '#38bdf8' : '#f87171';
        const bw = isSelf ? 3 : 2;
        ctx!.save();
        ctx!.beginPath();
        ctx!.arc(p.px, p.py, r, 0, Math.PI * 2);
        ctx!.closePath();
        ctx!.fillStyle = f.teamId === 0 ? '#1e3a8a' : '#7f1d1d';
        ctx!.fill();
        ctx!.clip();
        const img = getPortraitImg(portraits?.get(f.id));
        if (img) {
          ctx!.drawImage(img, p.px - r, p.py - r, r * 2, r * 2);
        } else {
          ctx!.fillStyle = '#f8fafc';
          ctx!.font = `bold ${Math.round(r * 1.2)}px sans-serif`;
          ctx!.textAlign = 'center';
          ctx!.textBaseline = 'middle';
          ctx!.fillText((f.name.trim().charAt(0) || '?').toUpperCase(), p.px, p.py + 0.5);
        }
        ctx!.restore();
        ctx!.beginPath();
        ctx!.arc(p.px, p.py, r - bw / 2, 0, Math.PI * 2);
        ctx!.strokeStyle = isSelf ? '#fde047' : teamCol;
        ctx!.lineWidth = bw;
        ctx!.stroke();
        if (isSelf) {
          ctx!.beginPath();
          ctx!.arc(p.px, p.py, r + 1, 0, Math.PI * 2);
          ctx!.strokeStyle = teamCol;
          ctx!.lineWidth = 1.5;
          ctx!.stroke();
        }
      };
      let selfHero: (typeof world.fighters)[number] | null = null;
      for (const f of world.fighters) {
        if (f.state === 'dead' || f.state === 'respawnHidden' || f.hp <= 0) continue;
        if (f.teamId !== localTeamId && !isActorVisibleToTeam(world, f, localTeamId)) continue;
        if (f.id === localId) {
          selfHero = f;
          continue;
        }
        drawHero(f, false);
      }
      if (selfHero) drawHero(selfHero, true);

      // 91b: Xuyên Vân Tiễn aim ray on minimap from archer to map edge (correctly rotated for Red team).
      const arrowAim = selfHero ? (opts.getArrowAim?.() ?? null) : null;
      const aimRay =
        selfHero && arrowAim
          ? getBigArrowRay(selfHero.x, selfHero.z, selfHero.x + arrowAim.dx * 10, selfHero.z + arrowAim.dz * 10, half)
          : null;
      canvas.dataset.arrowAimRay = aimRay ? `${aimRay.endX.toFixed(1)},${aimRay.endZ.toFixed(1)}` : '';
      if (selfHero && aimRay) {
        const aPx = worldToMinimapPx(selfHero.x, selfHero.z, sizePx, half, localTeamId);
        const bPx = worldToMinimapPx(aimRay.endX, aimRay.endZ, sizePx, half, localTeamId);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(12, 74, 110, 0.72)';
        ctx.lineWidth = 4.0 * ui;
        ctx.beginPath();
        ctx.moveTo(aPx.px, aPx.py);
        ctx.lineTo(bPx.px, bPx.py);
        ctx.stroke();
        ctx.strokeStyle = '#7dd3fc';
        ctx.lineWidth = 2.0 * ui;
        ctx.beginPath();
        ctx.moveTo(aPx.px, aPx.py);
        ctx.lineTo(bPx.px, bPx.py);
        ctx.stroke();
        ctx.restore();
      }

      // 28: move destination of a minimap click: a "+" until arrival / another order (<= 6s)
      const dest = opts.getMoveDest?.() ?? null;
      canvas.dataset.moveDest = dest ? `${dest.x.toFixed(1)},${dest.z.toFixed(1)}` : '';
      if (dest) {
        const p = worldToMinimapPx(dest.x, dest.z, sizePx, half, localTeamId);
        const arm = 5.2 * ui;
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(20, 14, 6, 0.9)';
        ctx.lineWidth = 4.2 * ui;
        ctx.beginPath();
        ctx.moveTo(p.px - arm, p.py);
        ctx.lineTo(p.px + arm, p.py);
        ctx.moveTo(p.px, p.py - arm);
        ctx.lineTo(p.px, p.py + arm);
        ctx.stroke();
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 2.2 * ui;
        ctx.stroke();
        ctx.lineCap = 'butt';
      }

      // Viền ranh giới bản đồ
      ctx.strokeStyle = 'rgba(212, 168, 83, 0.72)';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, sizePx - 2, sizePx - 2);
    },
    dispose(): void {
      canvas.removeEventListener('pointermove', onCanvasAimMove);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onWindowPointerUp);
      detachWindow();
      wrap.removeEventListener('pointerup', stopOnly);
      wrap.removeEventListener('mousedown', stopOnly);
      wrap.removeEventListener('click', stopOnly);
      wrap.removeEventListener('contextmenu', stopOnly);
      wrap.remove();
    },
  };
}
