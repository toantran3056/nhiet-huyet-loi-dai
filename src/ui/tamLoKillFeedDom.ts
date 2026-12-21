import { t } from '../i18n';
import { MONSTER_PORTRAIT_PATHS, monsterPortraitKey, monsterPortraitUrl } from '../render/portraits/objectPortraitKeys';
import type { JungleMonsterKind } from '../sim/types';
import type { TamLoFeedRow } from './tamLoKillFeed';

type StyleMap = Readonly<Record<string, string | undefined>>;

export interface TamLoFeedDomContext {
  readonly styles: StyleMap;
  /** Fighter id -> portrait data URL (null / missing -> coloured chip with the initial). */
  readonly portraits: ReadonlyMap<number, string | null>;
  /** 18c: minion / structure portraits by object key (missing -> empty team-coloured chip, never another object's image). */
  readonly objectPortraits?: ReadonlyMap<string, string>;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function cls(styles: StyleMap, ...names: (string | false | undefined)[]): string {
  return names
    .filter((n): n is string => typeof n === 'string')
    .map((n) => styles[n] ?? '')
    .join(' ');
}

function swordIcon(styles: StyleMap): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('class', cls(styles, 'tamLoFeedSword'));
  const blade = document.createElementNS(SVG_NS, 'path');
  blade.setAttribute('d', 'M20 3 L21 4 L9 16 L7.5 14.5 Z M6 15 L9 18 L7.5 19.5 L4.5 16.5 Z M4 19 L5 20 L3 21 Z');
  blade.setAttribute('fill', 'currentColor');
  svg.appendChild(blade);
  return svg;
}

function portraitEl(
  ctx: TamLoFeedDomContext,
  id: number,
  name: string,
  team: 0 | 1,
  icon: 'hero' | 'tower' | 'minion' | 'monster',
  objectKey?: string | null,
): HTMLElement {
  let url = icon === 'hero' ? ctx.portraits.get(id) : objectKey ? ctx.objectPortraits?.get(objectKey) : null;
  if (!url && icon === 'monster' && objectKey && objectKey.startsWith('monster:')) {
    const kind = objectKey.slice('monster:'.length) as JungleMonsterKind;
    if (Object.prototype.hasOwnProperty.call(MONSTER_PORTRAIT_PATHS, kind)) {
      url = monsterPortraitUrl(kind);
    }
  }
  const box = document.createElement('span');
  box.className = cls(ctx.styles, 'tamLoFeedPortrait', team === 1 && 'tamLoFeedPortraitRed');
  if (url) {
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    img.draggable = false;
    box.appendChild(img);
  } else {
    // Heroes keep their initial; objects stay an empty chip until their own portrait exists.
    if (icon === 'hero') box.textContent = (name.trim().charAt(0) || '?').toUpperCase();
  }
  return box;
}

function nameEl(ctx: TamLoFeedDomContext, name: string, team: 0 | 1): HTMLElement {
  const el = document.createElement('span');
  el.className = cls(ctx.styles, 'tamLoFeedName', team === 1 ? 'tamLoFeedNameRed' : 'tamLoFeedNameBlue');
  el.textContent = name;
  return el;
}

/** One kill feed line: `[portrait] Name (+N) ⚔ [portrait] Name`, or a structure line "Phe Xanh phá Tháp ngoài Đường Trên". */
export function buildTamLoFeedRowEl(row: TamLoFeedRow, ctx: TamLoFeedDomContext): HTMLDivElement {
  const el = document.createElement('div');
  if (row.kind === 'structure') {
    el.className = cls(ctx.styles, 'tamLoFeedRow', 'tamLoFeedRowStruct', row.teamId === 1 && 'tamLoFeedRowRed');
    el.dataset.testid = 'tamlo-feed-structure';
    const text = document.createElement('span');
    text.className = cls(ctx.styles, 'tamLoFeedName', row.teamId === 1 ? 'tamLoFeedNameRed' : 'tamLoFeedNameBlue');
    text.textContent = t('tamLo.feed.towerDestroyed', {
      team: t(row.teamId === 0 ? 'tlc.teamBlue' : 'tlc.teamRed'),
      struct: t(`tamLo.struct.${row.structureTier}`),
      lane: row.lane === 'base' ? '' : t(`tamLo.lane.${row.lane}`),
    }).trim();
    const destroyedTeam: 0 | 1 = row.teamId === 0 ? 1 : 0;
    el.append(
      portraitEl(ctx, -1, '', destroyedTeam, 'tower', row.structureKey),
      text,
    );
    return el;
  }

  if (row.kind === 'monster') {
    // 23d: "[portrait] Name ⚔ Bắc Hải Cung Chủ" for a G / H kill.
    el.className = cls(ctx.styles, 'tamLoFeedRow', row.teamId === 1 && 'tamLoFeedRowRed');
    el.dataset.testid = 'tamlo-feed-monster';
    const boss = document.createElement('span');
    boss.className = cls(ctx.styles, 'tamLoFeedName');
    boss.style.color = '#fbbf24';
    boss.textContent = t(`tamLo.monster.${row.monsterKind}`);
    el.append(
      portraitEl(ctx, row.killerId, row.killerName, row.teamId, 'hero'),
      nameEl(ctx, row.killerName, row.teamId),
      swordIcon(ctx.styles),
      portraitEl(ctx, -1, '', row.teamId === 0 ? 1 : 0, 'monster', monsterPortraitKey(row.monsterKind)),
      boss,
    );
    return el;
  }

  el.className = cls(ctx.styles, 'tamLoFeedRow', row.killerTeam === 1 && 'tamLoFeedRowRed');
  el.dataset.testid = 'tamlo-feed-kill';
  const killerName =
    row.killerIcon === 'hero'
      ? row.killerName
      : t(row.killerIcon === 'tower' ? 'tamLo.feed.tower' : row.killerIcon === 'monster' ? 'tamLo.feed.monster' : 'tamLo.feed.minion');
  el.append(
    portraitEl(ctx, row.killerId, killerName, row.killerTeam, row.killerIcon, row.killerObjectKey),
    nameEl(ctx, killerName, row.killerTeam),
  );
  if (row.assists > 0) {
    const assist = document.createElement('span');
    assist.className = cls(ctx.styles, 'tamLoFeedAssist');
    assist.textContent = `+${row.assists}`;
    el.appendChild(assist);
  }
  el.append(
    swordIcon(ctx.styles),
    portraitEl(ctx, row.victimId, row.victimName, row.victimTeam, 'hero'),
    nameEl(ctx, row.victimName, row.victimTeam),
  );
  return el;
}
