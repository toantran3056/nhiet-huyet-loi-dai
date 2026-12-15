import {
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_LANE_POLYLINES,
  TAM_LO_LANE_WIDTH,
  TAM_LO_OBSTACLES,
} from '../sim/tamLo/mapConfig';
import { isMinionActive, isStructureActive } from '../sim/tamLo/tamLo';
import type { World } from '../sim/types';
import { t } from '../i18n';
import styles from './styles/ui.module.css';

export const TAM_LO_MINIMAP_SIZE_PX = 180;

export interface TamLoMinimapOptions {
  readonly sizePx?: number;
  readonly localPlayerId?: number;
  readonly onMoveTo?: (x: number, z: number) => void;
}

export interface TamLoMinimapHandle {
  readonly element: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  update(world: World): void;
  dispose(): void;
}

export function worldToMinimapPx(
  x: number,
  z: number,
  sizePx: number = TAM_LO_MINIMAP_SIZE_PX,
  halfSize: number = TAM_LO_ARENA_HALF_SIZE
): { readonly px: number; readonly py: number } {
  const span = Math.max(1, halfSize * 2);
  const px = ((x + halfSize) / span) * sizePx;
  const py = ((halfSize - z) / span) * sizePx;
  return {
    px: Math.max(0, Math.min(sizePx, px)),
    py: Math.max(0, Math.min(sizePx, py)),
  };
}

export function minimapPxToWorld(
  px: number,
  py: number,
  sizePx: number = TAM_LO_MINIMAP_SIZE_PX,
  halfSize: number = TAM_LO_ARENA_HALF_SIZE
): { readonly x: number; readonly z: number } {
  const span = halfSize * 2;
  const u = Math.max(0, Math.min(1, px / Math.max(1, sizePx)));
  const v = Math.max(0, Math.min(1, py / Math.max(1, sizePx)));
  return {
    x: -halfSize + u * span,
    z: halfSize - v * span,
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
      lastHalfSize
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

  return {
    element: wrap,
    canvas,
    update(world: World): void {
      const half = world.config.arenaHalfSize > 0 ? world.config.arenaHalfSize : TAM_LO_ARENA_HALF_SIZE;
      lastHalfSize = half;
      canvas.dataset.structures = String(world.structures.length);
      canvas.dataset.minions = String(world.minions.filter((m) => isMinionActive(m)).length);
      if (!ctx) return;

      const scale = sizePx / (half * 2);

      // 1. Rừng nền tối + ranh giới bản đồ
      ctx.clearRect(0, 0, sizePx, sizePx);
      ctx.fillStyle = '#142419';
      ctx.fillRect(0, 0, sizePx, sizePx);

      // Nền góc nhà chính xanh (trái-dưới) và đỏ (phải-trên)
      ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
      ctx.beginPath();
      const blueBase = worldToMinimapPx(-67, -67, sizePx, half);
      ctx.arc(blueBase.px, blueBase.py, 17 * scale, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(248, 113, 113, 0.18)';
      ctx.beginPath();
      const redBase = worldToMinimapPx(67, 67, sizePx, half);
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
          const p = worldToMinimapPx(pt.x, pt.z, sizePx, half);
          if (idx === 0) ctx.moveTo(p.px, p.py);
          else ctx.lineTo(p.px, p.py);
        });
        ctx.stroke();
      }

      // 3. 34 cụm vật cản rừng
      const obstacles = world.config.obstacles.length > 0 ? world.config.obstacles : TAM_LO_OBSTACLES;
      ctx.fillStyle = '#25442d';
      for (const obs of obstacles) {
        const p = worldToMinimapPx(obs.x, obs.z, sizePx, half);
        ctx.beginPath();
        ctx.arc(p.px, p.py, Math.max(1.8, obs.r * scale), 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. 14 công trình (màu đội, mờ khi bị phá)
      for (const s of world.structures) {
        const p = worldToMinimapPx(s.x, s.z, sizePx, half);
        const alive = isStructureActive(s);
        const r = s.structureKind === 'nexus' ? 5.2 : 3.3;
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

      // 5. Lính (chấm nhỏ)
      for (const m of world.minions) {
        if (!isMinionActive(m)) continue;
        const p = worldToMinimapPx(m.x, m.z, sizePx, half);
        ctx.fillStyle = m.teamId === 0 ? '#93c5fd' : '#fca5a5';
        ctx.beginPath();
        ctx.arc(p.px, p.py, m.minionKind === 'siege' ? 2.2 : 1.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // 6. Nhân vật (mình nổi bật với viền vàng sáng)
      let localPt: { px: number; py: number; teamId: 0 | 1 } | null = null;
      for (const f of world.fighters) {
        if (f.state === 'dead' || f.state === 'respawnHidden' || f.hp <= 0) continue;
        const p = worldToMinimapPx(f.x, f.z, sizePx, half);
        if (f.id === localId) {
          localPt = { px: p.px, py: p.py, teamId: f.teamId };
          continue;
        }
        ctx.fillStyle = f.teamId === 0 ? '#2563eb' : '#dc2626';
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.px, p.py, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      if (localPt) {
        ctx.fillStyle = localPt.teamId === 0 ? '#38bdf8' : '#f87171';
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(localPt.px, localPt.py, 4.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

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
