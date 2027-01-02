import { t } from '../i18n';
import {
  TAM_LO_SUB_SKILLS,
  TAM_LO_SUB_SKILL_IDS,
  normalizeTamLoSubSkills,
} from '../sim/tamLo/subSkills';
import type { TamLoSubSkillId } from '../sim/types';

const SUB_SKILL_COLORS: Readonly<Record<TamLoSubSkillId, { readonly bg: string; readonly accent: string; readonly glyph: string }>> = {
  flash: { bg: '#3b2e0d', accent: '#facc15', glyph: '⚡' },
  ghost: { bg: '#0c2c3d', accent: '#38bdf8', glyph: '»' },
  heal: { bg: '#103520', accent: '#4ade80', glyph: '+' },
  barrier: { bg: '#33290e', accent: '#fde047', glyph: '⛨' },
  ignite: { bg: '#3f150c', accent: '#fb923c', glyph: '🔥' },
  exhaust: { bg: '#2e1d3b', accent: '#c084fc', glyph: '▼' },
  cleanse: { bg: '#0f3038', accent: '#67e8f9', glyph: '✦' },
  teleport: { bg: '#261842', accent: '#a78bfa', glyph: '⇪' },
};

/** Lightweight inline SVG badge for any of the 8 Tam Lộ sub-skills (no external images). */
export function createSubSkillIcon(id: TamLoSubSkillId): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const meta = SUB_SKILL_COLORS[id];
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.style.display = 'block';

  const bg = document.createElementNS(ns, 'rect');
  bg.setAttribute('x', '1');
  bg.setAttribute('y', '1');
  bg.setAttribute('width', '34');
  bg.setAttribute('height', '34');
  bg.setAttribute('rx', '6');
  bg.setAttribute('fill', meta.bg);
  bg.setAttribute('stroke', meta.accent);
  bg.setAttribute('stroke-width', '2');
  svg.appendChild(bg);

  const txt = document.createElementNS(ns, 'text');
  txt.setAttribute('x', '18');
  txt.setAttribute('y', '24');
  txt.setAttribute('text-anchor', 'middle');
  txt.setAttribute('fill', meta.accent);
  txt.setAttribute('font-size', '18');
  txt.setAttribute('font-weight', '700');
  txt.setAttribute('font-family', 'system-ui, sans-serif');
  txt.textContent = meta.glyph;
  svg.appendChild(txt);
  return svg;
}

export interface TamLoSubSkillPickerOptions {
  readonly initial: readonly [TamLoSubSkillId, TamLoSubSkillId];
  readonly onChange: (next: [TamLoSubSkillId, TamLoSubSkillId]) => void;
  readonly compact?: boolean;
}

export interface TamLoSubSkillPickerHandle {
  readonly element: HTMLElement;
  setSelected(next: readonly [TamLoSubSkillId, TamLoSubSkillId]): void;
  getSelected(): [TamLoSubSkillId, TamLoSubSkillId];
}

/**
 * Compact 2-of-8 Tam Lộ sub-skill selector usable by both mouse and touch (offline & online).
 * Click slot 1 (F6/F) or slot 2 (F7/G), then click any of the 8 skills to assign it (swaps if already in the other slot).
 */
export function createTamLoSubSkillPicker(opts: TamLoSubSkillPickerOptions): TamLoSubSkillPickerHandle {
  let selected: [TamLoSubSkillId, TamLoSubSkillId] = normalizeTamLoSubSkills(opts.initial);
  let activeSlot: 0 | 1 = 0;

  const root = document.createElement('div');
  root.dataset.testid = 'tam-lo-subskill-picker';
  root.style.display = 'flex';
  root.style.flexDirection = 'column';
  root.style.gap = opts.compact ? '6px' : '8px';
  root.style.padding = opts.compact ? '6px 8px' : '8px 10px';
  root.style.borderRadius = '8px';
  root.style.background = 'rgba(24, 18, 12, 0.08)';
  root.style.border = '1px solid rgba(139, 98, 43, 0.35)';
  root.style.color = '#2b1e10';
  root.style.colorScheme = 'light';

  const header = document.createElement('div');
  header.style.display = 'flex';
  header.style.alignItems = 'center';
  header.style.justifyContent = 'space-between';
  header.style.gap = '8px';
  header.style.flexWrap = 'wrap';

  const title = document.createElement('span');
  title.textContent = t('subSkill.title');
  title.style.fontWeight = '700';
  title.style.fontSize = opts.compact ? '12px' : '13px';

  const slotsRow = document.createElement('div');
  slotsRow.style.display = 'flex';
  slotsRow.style.gap = '6px';

  const slotBtns: [HTMLButtonElement, HTMLButtonElement] = [
    document.createElement('button'),
    document.createElement('button'),
  ];

  const makeSlotBtn = (idx: 0 | 1): HTMLButtonElement => {
    const btn = slotBtns[idx];
    btn.type = 'button';
    btn.dataset.testid = `subskill-slot-${idx}`;
    btn.style.display = 'inline-flex';
    btn.style.alignItems = 'center';
    btn.style.gap = '5px';
    btn.style.padding = '3px 8px';
    btn.style.borderRadius = '6px';
    btn.style.cursor = 'pointer';
    btn.style.fontSize = '12px';
    btn.style.fontWeight = '600';
    btn.style.color = '#2b1e10';
    btn.style.background = 'rgba(255,250,240,0.92)';
    btn.addEventListener('click', () => {
      activeSlot = idx;
      render();
    });
    return btn;
  };
  slotsRow.append(makeSlotBtn(0), makeSlotBtn(1));
  header.append(title, slotsRow);

  const grid = document.createElement('div');
  grid.style.display = 'grid';
  grid.dataset.subskillGrid = '';
  grid.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
  grid.style.gap = '4px';

  const descBox = document.createElement('div');
  descBox.style.fontSize = '11.5px';
  descBox.style.lineHeight = '1.35';
  descBox.style.color = '#4a3721';
  descBox.style.minHeight = '2.4em';

  const skillBtns = new Map<TamLoSubSkillId, HTMLButtonElement>();
  for (const id of TAM_LO_SUB_SKILL_IDS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.testid = `subskill-opt-${id}`;
    btn.title = `${t(`subSkill.${id}`)} (${TAM_LO_SUB_SKILLS[id].cooldownSec}s) — ${t(`subSkill.${id}.desc`)}`;
    btn.style.display = 'flex';
    btn.style.alignItems = 'center';
    btn.style.gap = '5px';
    btn.style.padding = opts.compact ? '4px 5px' : '5px 6px';
    btn.style.borderRadius = '6px';
    btn.style.cursor = 'pointer';
    btn.style.fontSize = opts.compact ? '11px' : '11.5px';
    btn.style.fontWeight = '600';
    btn.style.textAlign = 'left';
    btn.style.color = '#2b1e10';
    btn.style.background = 'rgba(255, 250, 240, 0.85)';
    btn.style.border = '1.5px solid rgba(139, 98, 43, 0.32)';
    btn.style.minWidth = '0';

    const iconWrap = document.createElement('span');
    iconWrap.style.width = opts.compact ? '20px' : '22px';
    iconWrap.style.height = opts.compact ? '20px' : '22px';
    iconWrap.style.flex = '0 0 auto';
    iconWrap.appendChild(createSubSkillIcon(id));

    const label = document.createElement('span');
    label.textContent = t(`subSkill.${id}`);
    label.style.lineHeight = '1.15';
    label.style.whiteSpace = 'normal';
    label.style.wordBreak = 'break-word';

    btn.append(iconWrap, label);
    btn.addEventListener('click', () => {
      const other: 0 | 1 = activeSlot === 0 ? 1 : 0;
      const next: [TamLoSubSkillId, TamLoSubSkillId] = [selected[0], selected[1]];
      if (next[other] === id) {
        // Swap the two slots cleanly
        next[other] = next[activeSlot];
        next[activeSlot] = id;
      } else {
        next[activeSlot] = id;
      }
      selected = next;
      activeSlot = other;
      render();
      opts.onChange([selected[0], selected[1]]);
    });
    btn.addEventListener('pointerenter', () => {
      descBox.textContent = `${t(`subSkill.${id}`)} (${TAM_LO_SUB_SKILLS[id].cooldownSec}s): ${t(`subSkill.${id}.desc`)}`;
    });
    skillBtns.set(id, btn);
    grid.appendChild(btn);
  }

  const render = (): void => {
    for (const idx of [0, 1] as const) {
      const id = selected[idx];
      const btn = slotBtns[idx];
      btn.replaceChildren();
      const ic = document.createElement('span');
      ic.style.width = '18px';
      ic.style.height = '18px';
      ic.style.display = 'inline-block';
      ic.appendChild(createSubSkillIcon(id));
      const txt = document.createElement('span');
      txt.textContent = `${idx === 0 ? 'F6/F' : 'F7/G'}: ${t(`subSkill.${id}.short`)}`;
      btn.append(ic, txt);
      btn.style.border = activeSlot === idx ? '2px solid #b45309' : '1.5px solid rgba(139,98,43,0.4)';
      btn.style.background = activeSlot === idx ? 'rgba(254, 243, 199, 0.96)' : 'rgba(255, 250, 240, 0.85)';
    }
    for (const id of TAM_LO_SUB_SKILL_IDS) {
      const btn = skillBtns.get(id)!;
      const in0 = selected[0] === id;
      const in1 = selected[1] === id;
      btn.style.border =
        in0 || in1 ? '2px solid #b45309' : '1.5px solid rgba(139, 98, 43, 0.28)';
      btn.style.background =
        in0 || in1 ? 'rgba(254, 243, 199, 0.95)' : 'rgba(255, 250, 240, 0.82)';
    }
    const curId = selected[activeSlot];
    descBox.textContent = `${t(`subSkill.${curId}`)} (${TAM_LO_SUB_SKILLS[curId].cooldownSec}s): ${t(`subSkill.${curId}.desc`)}`;
  };

  render();
  root.append(header, grid, descBox);

  return {
    element: root,
    setSelected(next) {
      selected = normalizeTamLoSubSkills(next);
      render();
    },
    getSelected() {
      return [selected[0], selected[1]];
    },
  };
}
