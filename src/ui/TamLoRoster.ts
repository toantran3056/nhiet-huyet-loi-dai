import { TAM_LO_TICKS_PER_REAL_SEC } from '../sim/tamLo/mapConfig';
import { isActorVisibleToTeam } from '../sim/tamLo/vision';
import type { FighterState, TeamId, World } from '../sim/types';
import styles from './styles/ui.module.css';

/**
 * 16an Tam Lộ roster: 2 rows x 5 hero cells (own team on top, enemy team below), under the score pill (top right).
 * Cell = small portrait + level + 4px HP bar. A dead hero turns grey with the respawn seconds; an enemy the local team
 * cannot currently see keeps its last-seen HP and is dimmed.
 */
export interface TamLoRosterHandle {
  readonly element: HTMLDivElement;
  /** `rowsTeam`: team of the top row (default: the local player's own team). */
  update(world: World, localPlayerId: number, portraits: ReadonlyMap<number, string | null>, rowsTeam?: TeamId): void;
  dispose(): void;
}

interface CellEls {
  readonly root: HTMLDivElement;
  readonly portrait: HTMLDivElement;
  readonly level: HTMLSpanElement;
  readonly timer: HTMLSpanElement;
  readonly hpFill: HTMLDivElement;
  portraitUrl: string | null | undefined;
  lastSeenPct: number;
  /** What the cell shows now (all fields joined). */
  shown: string;
}

const cls = (...names: Array<string | false | undefined>): string =>
  names.filter((n): n is string => typeof n === 'string' && n.length > 0).join(' ');

export function createTamLoRoster(): TamLoRosterHandle {
  const element = document.createElement('div');
  element.className = styles.tamLoRoster ?? '';
  element.dataset.testid = 'tamlo-roster';
  const rowEls: [HTMLDivElement, HTMLDivElement] = [document.createElement('div'), document.createElement('div')];
  for (const r of rowEls) {
    r.className = styles.tamLoRosterRow ?? '';
    element.appendChild(r);
  }
  rowEls[0].dataset.testid = 'tamlo-roster-ally';
  rowEls[1].dataset.testid = 'tamlo-roster-enemy';

  const cells = new Map<number, CellEls>();
  let builtKey = '';

  const build = (world: World, localTeam: TeamId): void => {
    cells.clear();
    const nodes: [HTMLDivElement[], HTMLDivElement[]] = [[], []];
    const sorted = [...world.fighters].sort((a, b) => a.id - b.id);
    for (const f of sorted) {
      const root = document.createElement('div');
      root.dataset.testid = `tamlo-roster-cell-${f.id}`;
      const portrait = document.createElement('div');
      const level = document.createElement('span');
      level.className = styles.tamLoCellLevel ?? '';
      const timer = document.createElement('span');
      timer.className = styles.tamLoCellTimer ?? '';
      const hpTrack = document.createElement('div');
      hpTrack.className = styles.tamLoCellHpTrack ?? '';
      const hpFill = document.createElement('div');
      // 26b: colour by faction (Blue team = blue, Red team = red), not ally/enemy.
      hpFill.className = cls(styles.tamLoCellHpFill, f.teamId === 1 ? styles.tamLoCellHpEnemy : styles.tamLoCellHpBlue);
      hpTrack.appendChild(hpFill);
      root.append(portrait, level, timer, hpTrack);
      cells.set(f.id, { root, portrait, level, timer, hpFill, portraitUrl: undefined, lastSeenPct: 100, shown: '' });
      nodes[f.teamId === localTeam ? 0 : 1].push(root);
    }
    rowEls[0].replaceChildren(...nodes[0]);
    rowEls[1].replaceChildren(...nodes[1]);
  };

  return {
    element,
    update(world: World, localPlayerId: number, portraits: ReadonlyMap<number, string | null>, rowsTeam?: TeamId): void {
      const local: FighterState | undefined = world.fighters.find((f) => f.id === localPlayerId) ?? world.fighters[0];
      if (!local) return;
      const localTeam = rowsTeam ?? local.teamId;
      const key = `${localTeam}:${world.fighters.map((f) => f.id).join(',')}`;
      if (key !== builtKey) {
        builtKey = key;
        build(world, localTeam);
      }
      for (const f of world.fighters) {
        const c = cells.get(f.id);
        if (!c) continue;
        const dead = f.state === 'dead' || f.state === 'respawnHidden' || f.hp <= 0;
        const ally = f.teamId === localTeam;
        const seen = ally || (!dead && isActorVisibleToTeam(world, f, localTeam));
        const pct = dead ? 0 : Math.max(0, Math.min(100, (f.hp / Math.max(1, f.maxHp)) * 100));
        if (seen) c.lastSeenPct = pct;
        const shownPct = dead ? 0 : seen ? pct : c.lastSeenPct;
        // Runs every frame: touch the page only when something really changed.
        const width = `${shownPct.toFixed(1)}%`;
        const level = String(f.level);
        const timer = dead ? String(Math.max(1, Math.ceil(f.respawnTicks / TAM_LO_TICKS_PER_REAL_SEC))) : '';
        const className = cls(
          styles.tamLoCell,
          f.teamId === 1 ? styles.tamLoCellEnemy : styles.tamLoCellAlly,
          f.id === localPlayerId && styles.tamLoCellSelf,
          dead && styles.tamLoCellDead,
          !dead && !seen && styles.tamLoCellUnseen
        );
        const shown = `${width}|${level}|${timer}|${dead}|${seen}|${className}`;
        if (c.shown !== shown) {
          c.shown = shown;
          c.hpFill.style.width = width;
          c.level.textContent = level;
          c.timer.textContent = timer;
          c.root.className = className;
          c.root.dataset.dead = dead ? 'true' : 'false';
          c.root.dataset.seen = seen ? 'true' : 'false';
        }
        const url = portraits.get(f.id) ?? null;
        if (c.portraitUrl !== url) {
          c.portraitUrl = url;
          c.portrait.className = cls(styles.tamLoCellPortrait, f.teamId === 1 && styles.tamLoCellPortraitRed);
          if (url) {
            const img = document.createElement('img');
            img.src = url;
            img.alt = '';
            img.draggable = false;
            c.portrait.replaceChildren(img);
          } else {
            c.portrait.textContent = (f.name.trim().charAt(0) || '?').toUpperCase();
          }
        }
      }
    },
    dispose(): void {
      element.remove();
      cells.clear();
    },
  };
}
