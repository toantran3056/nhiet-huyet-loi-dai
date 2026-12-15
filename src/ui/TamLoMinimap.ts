import {
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_LANE_POLYLINES,
  TAM_LO_LANE_WIDTH,
  TAM_LO_OBSTACLES,
} from '../sim/tamLo/mapConfig';
import { isMinionActive, isStructureActive } from '../sim/tamLo/tamLo';
import { TAM_LO_VISION_INTERVAL_TICKS } from '../sim/tamLo/mapConfig';
import { isActorVisibleToTeam } from '../sim/tamLo/vision';
import { TAM_LO_FOG_GRID_SIZE, fillTamLoFogField } from '../render/arena/tamLoFog';
import type { TeamId, World } from '../sim/types';
import { t } from '../i18n';
import styles from './styles/ui.module.css';

/** 16ao: minimap is 1.5x the 16an size (180 -> 270). */
export const TAM_LO_MINIMAP_SIZE_PX = 270;
const TAM_LO_MINIMAP_BASE_PX = 180;
/** 16ao hero marker radii (px): ~2x the old 3.6px dot, own hero a little bigger with a thick gold border. */
export const TAM_LO_MINIMAP_HERO_RADIUS = 7.5;
export const TAM_LO_MINIMAP_SELF_RADIUS = 8.6;

export interface TamLoMinimapOptions {
  readonly sizePx?: number;
  readonly localPlayerId?: number;
  readonly onMoveTo?: (x: number, z: number) => void;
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

/**
 * Bản đồ thu nhỏ 2D (~180px) góc phải trên cho Tam Lộ Tranh Hùng:
 * - Ranh giới, 3 đường, 34 cụm vật cản, công trình (màu đội, mờ khi bị phá), lính & tướng.
 * - Click lên bản đồ thu nhỏ ra lệnh di chuyển tới toạ độ tương ứng.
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
    e.stopPropagation();
  };
  const onPointerDown = (e: PointerEvent): void => {
    e.stopPropagation();
    if (e.button !== 0 || !opts.onMoveTo) return;
    const rect = canvas.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : sizePx;
    const h = rect.height > 0 ? rect.height : sizePx;
    const localX = rect.width > 0 ? e.clientX - rect.left : (e as unknown as { offsetX?: number }).offsetX ?? sizePx * 0.5;
    const localY = rect.height > 0 ? e.clientY - rect.top : (e as unknown as { offsetY?: number }).offsetY ?? sizePx * 0.5;
    const pt = minimapPxToWorld(
      (localX / w) * sizePx,
      (localY / h) * sizePx,
      sizePx,
      lastHalfSize,
      viewTeam
    );
    opts.onMoveTo(pt.x, pt.z);
  };
  canvas.addEventListener('pointerdown', onPointerDown);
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
  let lastFogBucket = -1;
  let lastFogTeam: TeamId | -1 = -1;

  return {
    element: wrap,
    canvas,
    update(world: World, portraits?: ReadonlyMap<number, string | null>): void {
      const half = world.config.arenaHalfSize > 0 ? world.config.arenaHalfSize : TAM_LO_ARENA_HALF_SIZE;
      lastHalfSize = half;
      const localFighter = world.fighters.find((f) => f.id === localId) ?? world.fighters[0];
      const localTeamId: TeamId = localFighter?.teamId ?? 0;
      viewTeam = localTeamId;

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
      if (!ctx) return;

      const fogBucket = Math.floor(world.tick / TAM_LO_VISION_INTERVAL_TICKS);
      if (fogBucket !== lastFogBucket || localTeamId !== lastFogTeam) {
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
      }
      canvas.dataset.fogReady = '1';

      const scale = sizePx / (half * 2);

      // 1. Rừng nền tối + ranh giới bản đồ
      ctx.clearRect(0, 0, sizePx, sizePx);
      ctx.fillStyle = '#142419';
      ctx.fillRect(0, 0, sizePx, sizePx);

      // Nền góc nhà chính xanh (trái-dưới) và đỏ (phải-trên)
      ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
      ctx.beginPath();
      const blueBase = worldToMinimapPx(-67, -67, sizePx, half, localTeamId);
      ctx.arc(blueBase.px, blueBase.py, 17 * scale, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(248, 113, 113, 0.18)';
      ctx.beginPath();
      const redBase = worldToMinimapPx(67, 67, sizePx, half, localTeamId);
      ctx.arc(redBase.px, redBase.py, 17 * scale, 0, Math.PI * 2);
      ctx.fill();

      // 2. 3 đường đất nện
      ctx.strokeStyle = '#755c3e';
      ctx.lineWidth = Math.max(4, TAM_LO_LANE_WIDTH * scale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const poly of [
        TAM_LO_LANE_POLYLINES.top,
        TAM_LO_LANE_POLYLINES.mid,
        TAM_LO_LANE_POLYLINES.bot,
      ]) {
        if (poly.length < 2) continue;
        ctx.beginPath();
        poly.forEach((pt, idx) => {
          const p = worldToMinimapPx(pt.x, pt.z, sizePx, half, localTeamId);
          if (idx === 0) ctx.moveTo(p.px, p.py);
          else ctx.lineTo(p.px, p.py);
        });
        ctx.stroke();
      }

      // 3. 34 cụm vật cản rừng
      const obstacles = world.config.obstacles.length > 0 ? world.config.obstacles : TAM_LO_OBSTACLES;
      ctx.fillStyle = '#25442d';
      for (const obs of obstacles) {
        const p = worldToMinimapPx(obs.x, obs.z, sizePx, half, localTeamId);
        ctx.beginPath();
        ctx.arc(p.px, p.py, Math.max(1.8, obs.r * scale), 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. Lớp sương tối trên bản đồ thu nhỏ (công trình vẫn hiện mờ, chỉ vẽ đơn vị thấy được)
      if (fogCanvas) {
        ctx.drawImage(fogCanvas, 0, 0, sizePx, sizePx);
      }

      // 5. 14 công trình (màu đội, mờ khi bị phá)
      for (const s of world.structures) {
        const p = worldToMinimapPx(s.x, s.z, sizePx, half, localTeamId);
        const alive = isStructureActive(s);
        const r = (s.structureKind === 'nexus' ? 5.2 : s.structureKind === 'barracks' ? 3.0 : 3.3) * ui;
        if (s.structureKind === 'barracks') {
          // 16an: barracks icon = small diamond with a pale core.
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

      // 6. Lính thấy được bởi đội người chơi (chấm nhỏ)
      for (const m of visibleMinions) {
        const p = worldToMinimapPx(m.x, m.z, sizePx, half, localTeamId);
        ctx.fillStyle = m.teamId === 0 ? '#93c5fd' : '#fca5a5';
        ctx.beginPath();
        ctx.arc(p.px, p.py, (m.minionKind === 'siege' ? 2.2 : m.minionKind === 'brute' ? 2.4 : 1.5) * ui, 0, Math.PI * 2);
        ctx.fill();
      }

      // 7. 16ao: heroes visible to the local team = round portrait logo with a team-coloured border (own hero: thick gold border, drawn last).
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

      // Viền ranh giới bản đồ
      ctx.strokeStyle = 'rgba(212, 168, 83, 0.72)';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, sizePx - 2, sizePx - 2);
    },
    dispose(): void {
      canvas.removeEventListener('pointerdown', onPointerDown);
      wrap.removeEventListener('pointerup', stopOnly);
      wrap.removeEventListener('mousedown', stopOnly);
      wrap.removeEventListener('click', stopOnly);
      wrap.removeEventListener('contextmenu', stopOnly);
      wrap.remove();
    },
  };
}
