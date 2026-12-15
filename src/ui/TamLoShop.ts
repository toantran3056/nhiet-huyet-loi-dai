import { getCharacter } from '../sim/characters';
import {
  TAM_LO_ACTIVE_ITEM_ID,
  TAM_LO_ITEMS,
  TAM_LO_ITEM_SLOTS,
  TAM_LO_POTION_ID,
  TAM_LO_POTION_MAX,
  TAM_LO_SHOP_CATEGORIES,
  getTamLoItem,
  isFighterShopping,
  quoteTamLoBuy,
  tamLoItemsBuiltFrom,
  tamLoSellValue,
  type TamLoItemCategory,
  type TamLoItemDef,
} from '../sim/tamLo/items';
import { tamLoBuildFor } from '../sim/tamLo/itemBuilds';
import { TAM_LO_FOUNTAINS, TAM_LO_TICKS_PER_REAL_SEC } from '../sim/tamLo/mapConfig';
import type { Command, FighterState, World } from '../sim/types';
import { t } from '../i18n';
import { createTamLoItemIcon } from './tamLoItemIcons';

/**
 * 16am Tam Lộ item bar (gold + 6 slots + potion slot + shop button, placed beside the skill bar) and the shop panel.
 * Shop keys: P opens/closes, Esc closes, double-click an item to buy, right-click a bag slot to sell.
 * Item keys: T = active item, H = Bình Kim Sang. All actions are sent as sim commands through `onCommand`.
 */
export interface TamLoShopOptions {
  readonly localPlayerId: number;
  readonly onCommand: (cmd: Command) => void;
  readonly onOpenChange?: (open: boolean) => void;
}

export interface TamLoShopHandle {
  /** Item bar to put next to the skill bar. */
  readonly barElement: HTMLDivElement;
  /** Shop panel (append to the HUD root). */
  readonly panelElement: HTMLDivElement;
  update(world: World): void;
  setPaused(paused: boolean): void;
  isOpen(): boolean;
  setOpen(open: boolean): void;
  dispose(): void;
}

type CatId = 'recommend' | TamLoItemCategory;
const CAT_ORDER: readonly CatId[] = ['recommend', ...TAM_LO_SHOP_CATEGORIES];
const GOLD = '#facc15';
const STYLE_ID = 'tls-style';

const CSS = `
.tls-bar{display:flex;align-items:flex-end;gap:6px;pointer-events:auto;position:relative;user-select:none}
.tls-box{display:flex;flex-direction:column;gap:3px;padding:4px 5px 3px;background:linear-gradient(180deg,rgba(38,24,18,.92),rgba(22,14,10,.94));border:1.5px solid #c9a24b;border-bottom:none;border-radius:.5rem .5rem 0 0;box-shadow:inset 0 0 0 1px rgba(248,218,124,.2),0 -4px 16px rgba(8,5,3,.45)}
.tls-gold{display:flex;align-items:center;gap:5px;color:${GOLD};font-weight:800;font-size:14px;text-shadow:0 1px 2px #000;padding:0 2px}
.tls-grid{display:grid;grid-template-columns:repeat(4,40px);gap:3px}
.tls-slot{position:relative;width:40px;height:40px;border-radius:7px;background:#120c08;border:1px dashed rgba(201,162,75,.35);overflow:hidden;cursor:pointer}
.tls-slot.has{border:1px solid rgba(201,162,75,.2)}
.tls-key{position:absolute;left:2px;top:1px;font-size:9px;font-weight:800;color:#fde68a;text-shadow:0 1px 2px #000;pointer-events:none}
.tls-count{position:absolute;right:3px;bottom:1px;font-size:11px;font-weight:800;color:#fff;text-shadow:0 1px 2px #000;pointer-events:none}
.tls-cd{position:absolute;left:0;top:0;right:0;bottom:0;background:rgba(0,0,0,.62);color:#fff;font-weight:800;font-size:13px;display:none;align-items:center;justify-content:center;pointer-events:none}
.tls-btn{cursor:pointer;border:1.5px solid #c9a24b;border-radius:6px;background:linear-gradient(180deg,#5b3b14,#2f1d0a);color:#fde68a;font-weight:800;font-size:12px;padding:3px 8px}
.tls-btn[disabled]{opacity:.4;cursor:default}
.tls-tip{position:absolute;bottom:100%;left:0;margin-bottom:6px;min-width:220px;max-width:300px;padding:7px 9px;border-radius:8px;background:rgba(14,9,6,.96);border:1.5px solid #c9a24b;color:#f3e6c4;font-size:12px;line-height:1.35;pointer-events:none;display:none;z-index:40}
.tls-tip b{color:#fde68a;font-size:13px}
.tls-panel{position:fixed;left:50%;top:7vh;transform:translateX(-50%);width:min(900px,calc(100vw - 420px));min-width:600px;max-height:76vh;display:none;flex-direction:column;gap:6px;padding:10px 12px;border-radius:12px;background:rgba(20,13,9,.97);border:2px solid #c9a24b;box-shadow:0 10px 40px rgba(0,0,0,.7);color:#f3e6c4;font-size:13px;z-index:31;pointer-events:auto}
.tls-head{display:flex;align-items:center;gap:10px}
.tls-title{font-weight:900;font-size:18px;color:#fde68a}
.tls-sub{font-size:11px;opacity:.8}
.tls-body{display:grid;grid-template-columns:86px 1fr 210px;gap:8px;min-height:0;flex:1 1 auto}
.tls-cats{display:flex;flex-direction:column;gap:4px}
.tls-cat{padding:6px 7px;border-radius:7px;border:1px solid rgba(201,162,75,.3);background:rgba(60,40,20,.35);color:#f3e6c4;font-weight:700;cursor:pointer;text-align:left}
.tls-cat.on{background:linear-gradient(180deg,#7c5a1a,#3d2a0c);border-color:#fbbf24;color:#fff}
.tls-items{display:grid;grid-template-columns:repeat(auto-fill,minmax(76px,1fr));gap:6px;align-content:start;overflow:auto;max-height:46vh;padding-right:2px}
.tls-item{display:flex;flex-direction:column;align-items:center;gap:2px;padding:5px 3px;border-radius:8px;border:1px solid rgba(201,162,75,.25);background:rgba(40,26,14,.5);cursor:pointer;text-align:center}
.tls-item.sel{border-color:#fbbf24;background:rgba(120,80,20,.45)}
.tls-item.poor{opacity:.45;filter:grayscale(.7)}
.tls-item .n{font-size:11px;font-weight:700;line-height:1.1}
.tls-item .p{font-size:11px;font-weight:800;color:${GOLD}}
.tls-detail{display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:8px;background:rgba(40,26,14,.5);border:1px solid rgba(201,162,75,.25);overflow:auto;max-height:46vh}
.tls-line{font-size:12px}
.tls-recipe{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.tls-foot{display:flex;align-items:center;gap:8px;padding-top:4px;border-top:1px solid rgba(201,162,75,.25)}
.tls-bag{display:flex;gap:3px}
.tls-warn{color:#fca5a5;font-size:12px;font-weight:700}
.tls-ok{color:#86efac;font-size:12px;font-weight:700}
`;

function mkEl<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function pct(v: number): string {
  return String(Math.round(v * 100));
}

/** Plain-text stat lines of an item (also used by tests). */
export function tamLoItemStatLines(def: TamLoItemDef): string[] {
  const out: string[] = [];
  if (def.dmg > 0) out.push(t('tamLo.stat.dmg', { v: pct(def.dmg) }));
  if (def.hp > 0) out.push(t('tamLo.stat.hp', { v: pct(def.hp) }));
  if (def.def > 0) out.push(t('tamLo.stat.def', { v: pct(def.def) }));
  if (def.speed > 0) out.push(t('tamLo.stat.speed', { v: pct(def.speed) }));
  if (def.cdr > 0) out.push(t('tamLo.stat.cdr', { v: pct(def.cdr) }));
  if (def.evade > 0) out.push(t('tamLo.stat.evade', { v: pct(def.evade) }));
  return out;
}

export function createTamLoShop(opts: TamLoShopOptions): TamLoShopHandle {
  // Styles (the test DOM stub has no <head>).
  const doc = document as unknown as { head?: HTMLElement; body: HTMLElement };
  const styleEl = mkEl('style');
  styleEl.textContent = CSS;
  styleEl.setAttribute('id', STYLE_ID);
  (doc.head ?? doc.body).appendChild(styleEl);

  let open = false;
  let paused = false;
  let latest: World | null = null;
  let selected: { kind: 'shop' | 'bag'; id: string; slot: number } | null = null;
  let cat: CatId = 'recommend';
  let lastBarSig = '';
  let lastPanelSig = '';
  let tipFor: string | null = null;

  const stopMouse = (target: HTMLElement): void => {
    for (const ev of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'contextmenu', 'wheel', 'dblclick']) {
      target.addEventListener(ev, (e) => e.stopPropagation());
    }
  };

  // ---- Item bar ---------------------------------------------------------------------------------------------------
  const bar = mkEl('div', 'tls-bar');
  bar.setAttribute('data-testid', 'hud-tamlo-itembar');
  stopMouse(bar);
  const box = mkEl('div', 'tls-box');
  const goldRow = mkEl('div', 'tls-gold');
  goldRow.setAttribute('data-testid', 'hud-tamlo-gold');
  const goldIcon = createTamLoItemIcon('gold', 22);
  const goldText = mkEl('span', '', '0');
  goldRow.append(goldIcon, goldText);
  const shopBtn = mkEl('button', 'tls-btn', t('tamLo.shop.open'));
  shopBtn.setAttribute('type', 'button');
  shopBtn.setAttribute('data-testid', 'hud-tamlo-shop-btn');
  shopBtn.addEventListener('click', () => setOpen(!open));
  const topLine = mkEl('div');
  topLine.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px';
  topLine.append(goldRow, shopBtn);
  const grid = mkEl('div', 'tls-grid');
  interface BarSlot {
    readonly el: HTMLDivElement;
    readonly key: HTMLSpanElement;
    readonly count: HTMLSpanElement;
    readonly cd: HTMLDivElement;
    iconId: string | null;
  }
  const barSlots: BarSlot[] = [];
  const tipEl = mkEl('div', 'tls-tip');
  tipEl.setAttribute('data-testid', 'hud-tamlo-itemtip');
  const makeSlot = (index: number, isPotion: boolean): BarSlot => {
    const el = mkEl('div', 'tls-slot');
    el.setAttribute('data-testid', isPotion ? 'hud-tamlo-potion' : `hud-tamlo-slot-${index}`);
    const key = mkEl('span', 'tls-key');
    const count = mkEl('span', 'tls-count');
    const cd = mkEl('div', 'tls-cd');
    const slot: BarSlot = { el, key, count, cd, iconId: null };
    el.addEventListener('mouseenter', () => {
      tipFor = isPotion ? '#potion' : `#${index}`;
      renderTip();
    });
    el.addEventListener('mouseleave', () => {
      tipFor = null;
      renderTip();
    });
    el.addEventListener('click', () => {
      const me = localFighter();
      if (!me) return;
      if (isPotion) opts.onCommand({ actor: me.id, type: 'useItem', kind: 'potion' });
      else if (me.inv.slots[index] === TAM_LO_ACTIVE_ITEM_ID) opts.onCommand({ actor: me.id, type: 'useItem', kind: 'active' });
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const me = localFighter();
      if (!me || isPotion || me.inv.slots[index] === undefined) return;
      opts.onCommand({ actor: me.id, type: 'sell', slot: index });
    });
    return slot;
  };
  for (let i = 0; i < TAM_LO_ITEM_SLOTS; i += 1) {
    const s = makeSlot(i, false);
    barSlots.push(s);
    grid.appendChild(s.el);
  }
  const potionSlot = makeSlot(-1, true);
  potionSlot.key.textContent = 'H';
  grid.appendChild(potionSlot.el);
  // 6 item slots + potion in a 4x2 grid (last cell free).
  box.append(topLine, grid);
  bar.append(tipEl, box);

  const localFighter = (): FighterState | null => latest?.fighters.find((f) => f.id === opts.localPlayerId) ?? null;

  function renderTip(): void {
    const me = localFighter();
    if (!tipFor || !me) {
      tipEl.style.display = 'none';
      return;
    }
    let def: TamLoItemDef | undefined;
    let extra = '';
    if (tipFor === '#potion') {
      def = getTamLoItem(TAM_LO_POTION_ID);
      extra = `${t('tamLo.item.potionKey')} - ${me.inv.potions}/${TAM_LO_POTION_MAX}`;
    } else {
      const idx = Number(tipFor.slice(1));
      const id = me.inv.slots[idx];
      def = id ? getTamLoItem(id) : undefined;
      if (def) extra = t('tamLo.shop.sell', { gold: tamLoSellValue(def.id) });
      if (def && def.id === TAM_LO_ACTIVE_ITEM_ID) extra = `${t('tamLo.item.activeKey')} - ${extra}`;
    }
    tipEl.replaceChildren();
    if (!def) {
      tipEl.appendChild(mkEl('div', '', t('tamLo.item.empty')));
    } else {
      tipEl.appendChild(mkEl('b', '', t(`item.${def.id}`)));
      for (const l of tamLoItemStatLines(def)) tipEl.appendChild(mkEl('div', '', l));
      tipEl.appendChild(mkEl('div', '', t(`item.${def.id}.desc`)));
      if (extra) tipEl.appendChild(mkEl('div', 'tls-sub', extra));
    }
    tipEl.style.display = 'block';
  }

  // ---- Shop panel -------------------------------------------------------------------------------------------------
  const panel = mkEl('div', 'tls-panel');
  panel.setAttribute('data-testid', 'hud-tamlo-shop');
  stopMouse(panel);
  const head = mkEl('div', 'tls-head');
  const title = mkEl('div', 'tls-title', t('tamLo.shop.title'));
  const tradeEl = mkEl('div', 'tls-sub');
  tradeEl.setAttribute('data-testid', 'hud-tamlo-shop-trade');
  const lockEl = mkEl('div', 'tls-sub', t('tamLo.shop.lockHint'));
  lockEl.setAttribute('data-testid', 'hud-tamlo-shop-lock');
  lockEl.style.cssText = 'margin-left:auto;color:#93c5fd';
  const closeBtn = mkEl('button', 'tls-btn', t('tamLo.shop.close'));
  closeBtn.setAttribute('type', 'button');
  closeBtn.addEventListener('click', () => setOpen(false));
  head.append(title, tradeEl, lockEl, closeBtn);
  const body = mkEl('div', 'tls-body');
  const catsEl = mkEl('div', 'tls-cats');
  const itemsEl = mkEl('div', 'tls-items');
  itemsEl.setAttribute('data-testid', 'hud-tamlo-shop-items');
  const detailEl = mkEl('div', 'tls-detail');
  detailEl.setAttribute('data-testid', 'hud-tamlo-shop-detail');
  body.append(catsEl, itemsEl, detailEl);
  const foot = mkEl('div', 'tls-foot');
  const bagEl = mkEl('div', 'tls-bag');
  const footGold = mkEl('div', 'tls-gold');
  const footHint = mkEl('div', 'tls-sub', t('tamLo.shop.tipHelp'));
  footHint.style.cssText = 'margin-left:auto';
  foot.append(bagEl, footGold, footHint);
  panel.append(head, body, foot);

  const canTrade = (me: FighterState): boolean => isFighterShopping(me, TAM_LO_FOUNTAINS[me.teamId]);

  const buy = (id: string): void => {
    const me = localFighter();
    if (!me) return;
    opts.onCommand({ actor: me.id, type: 'buy', itemId: id });
  };

  const sell = (slot: number): void => {
    const me = localFighter();
    if (!me) return;
    opts.onCommand({ actor: me.id, type: 'sell', slot });
  };

  const itemTile = (me: FighterState, def: TamLoItemDef): HTMLDivElement => {
    const q = quoteTamLoBuy(me, def.id);
    const poor = !q.ok;
    const tile = mkEl('div', `tls-item${poor ? ' poor' : ''}${selected?.kind === 'shop' && selected.id === def.id ? ' sel' : ''}`);
    tile.setAttribute('data-testid', `hud-tamlo-shop-item-${def.id}`);
    tile.append(createTamLoItemIcon(def.id, 44), mkEl('div', 'n', t(`item.${def.id}`)), mkEl('div', 'p', String(q.cost)));
    tile.addEventListener('click', () => {
      selected = { kind: 'shop', id: def.id, slot: -1 };
      lastPanelSig = '';
      if (latest) renderPanel(latest, true);
    });
    tile.addEventListener('dblclick', () => buy(def.id));
    return tile;
  };

  const recipeRow = (me: FighterState, def: TamLoItemDef): HTMLDivElement => {
    const row = mkEl('div', 'tls-recipe');
    const have = me.inv.slots.slice();
    for (const c of def.components) {
      const idx = have.indexOf(c);
      const owned = idx >= 0;
      if (owned) have.splice(idx, 1);
      const cell = mkEl('div');
      cell.style.cssText = `display:flex;flex-direction:column;align-items:center;gap:1px;opacity:${owned ? 1 : 0.75}`;
      cell.append(createTamLoItemIcon(c, 34), mkEl('div', 'tls-sub', `${t(`item.${c}`)}${owned ? ' ✓' : ''}`));
      row.appendChild(cell);
      row.appendChild(mkEl('span', '', '+'));
    }
    if (row.children.length > 0) row.removeChild(row.children[row.children.length - 1]!);
    return row;
  };

  const renderDetail = (me: FighterState, trade: boolean): void => {
    detailEl.replaceChildren();
    if (!selected) return;
    const def = getTamLoItem(selected.id);
    if (!def) return;
    const head2 = mkEl('div');
    head2.style.cssText = 'display:flex;gap:8px;align-items:center';
    const nameCol = mkEl('div');
    nameCol.append(mkEl('b', '', t(`item.${def.id}`)), mkEl('div', 'tls-line', t('tamLo.shop.price', { gold: def.price })));
    head2.append(createTamLoItemIcon(def.id, 52), nameCol);
    detailEl.appendChild(head2);
    for (const l of tamLoItemStatLines(def)) detailEl.appendChild(mkEl('div', 'tls-line', l));
    detailEl.appendChild(mkEl('div', 'tls-line', t(`item.${def.id}.desc`)));
    if (def.tier === 'complete') {
      detailEl.appendChild(mkEl('div', 'tls-sub', t('tamLo.shop.recipe')));
      detailEl.appendChild(recipeRow(me, def));
    }
    const up = tamLoItemsBuiltFrom(def.id);
    if (up.length > 0) {
      detailEl.appendChild(mkEl('div', 'tls-sub', t('tamLo.shop.buildsInto')));
      const r = mkEl('div', 'tls-recipe');
      for (const u of up) r.appendChild(createTamLoItemIcon(u, 30));
      detailEl.appendChild(r);
    }
    if (selected.kind === 'shop') {
      const q = quoteTamLoBuy(me, def.id);
      if (def.tier === 'complete' && q.cost !== def.price) {
        detailEl.appendChild(mkEl('div', 'tls-ok', t('tamLo.shop.cost', { gold: q.cost })));
      }
      if (me.inv.gold < q.cost) {
        detailEl.appendChild(mkEl('div', 'tls-warn', t('tamLo.shop.missing', { gold: q.cost - me.inv.gold })));
      } else if (!q.ok && q.reason) {
        detailEl.appendChild(mkEl('div', 'tls-warn', t(`tamLo.shop.reason.${q.reason}`)));
      } else if (!trade) {
        detailEl.appendChild(mkEl('div', 'tls-warn', t('tamLo.shop.reason.away')));
      }
      const b = mkEl('button', 'tls-btn', t('tamLo.shop.buy'));
      b.setAttribute('type', 'button');
      b.setAttribute('data-testid', 'hud-tamlo-shop-buy');
      b.disabled = !(q.ok && trade);
      b.addEventListener('click', () => buy(def.id));
      detailEl.appendChild(b);
    } else {
      const slot = selected.slot;
      const b = mkEl('button', 'tls-btn', t('tamLo.shop.sell', { gold: tamLoSellValue(def.id) }));
      b.setAttribute('type', 'button');
      b.setAttribute('data-testid', 'hud-tamlo-shop-sell');
      b.disabled = !trade;
      b.addEventListener('click', () => sell(slot));
      detailEl.appendChild(b);
    }
  };

  const itemsForCat = (me: FighterState): TamLoItemDef[] => {
    if (cat === 'recommend') {
      const list = tamLoBuildFor(me.characterId)
        .filter((id, i, arr) => arr.indexOf(id) === i && !me.inv.slots.includes(id))
        .slice(0, 4);
      const defs = list.map((id) => getTamLoItem(id)).filter((d): d is TamLoItemDef => d !== undefined);
      const potion = getTamLoItem(TAM_LO_POTION_ID);
      if (potion && defs.length < 4) defs.push(potion);
      return defs;
    }
    return TAM_LO_ITEMS.filter((d) => d.category === cat);
  };

  function renderPanel(world: World, force = false): void {
    const me = world.fighters.find((f) => f.id === opts.localPlayerId);
    if (!me) return;
    const trade = canTrade(me);
    const quoteSig = TAM_LO_ITEMS.map((d) => (quoteTamLoBuy(me, d.id).ok ? 1 : 0)).join('');
    const sig = [open, cat, selected?.id ?? '', selected?.slot ?? '', me.inv.gold, me.inv.slots.join(','), me.inv.potions, trade ? 1 : 0, quoteSig].join('|');
    if (!force && sig === lastPanelSig) return;
    lastPanelSig = sig;
    catsEl.replaceChildren();
    for (const c of CAT_ORDER) {
      const b = mkEl('button', `tls-cat${c === cat ? ' on' : ''}`, t(`tamLo.shop.cat.${c}`));
      b.setAttribute('type', 'button');
      b.setAttribute('data-testid', `hud-tamlo-shop-cat-${c}`);
      b.addEventListener('click', () => {
        cat = c;
        lastPanelSig = '';
        if (latest) renderPanel(latest, true);
      });
      catsEl.appendChild(b);
    }
    itemsEl.replaceChildren();
    const defs = itemsForCat(me);
    if (cat === 'recommend') {
      const label = mkEl('div', 'tls-sub', t('tamLo.shop.recommendFor', { name: t(getCharacter(me.characterId, world.config.balance).nameKey) }));
      label.style.cssText = 'grid-column:1/-1';
      itemsEl.appendChild(label);
    }
    for (const d of defs) itemsEl.appendChild(itemTile(me, d));
    if (!selected || (selected.kind === 'shop' && !getTamLoItem(selected.id))) {
      selected = defs[0] ? { kind: 'shop', id: defs[0].id, slot: -1 } : null;
    }
    renderDetail(me, trade);
    tradeEl.textContent = trade ? t('tamLo.shop.canTrade') : t('tamLo.shop.cannotTrade');
    tradeEl.style.color = trade ? '#86efac' : '#fca5a5';
    bagEl.replaceChildren();
    for (let i = 0; i < TAM_LO_ITEM_SLOTS; i += 1) {
      const id = me.inv.slots[i];
      const s = mkEl('div', `tls-slot${id ? ' has' : ''}`);
      s.setAttribute('data-testid', `hud-tamlo-shop-bag-${i}`);
      if (id) {
        s.appendChild(createTamLoItemIcon(id, 40));
        s.addEventListener('click', () => {
          selected = { kind: 'bag', id, slot: i };
          lastPanelSig = '';
          if (latest) renderPanel(latest, true);
        });
        s.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          sell(i);
        });
      }
      bagEl.appendChild(s);
    }
    const ps = mkEl('div', 'tls-slot has');
    ps.appendChild(createTamLoItemIcon(TAM_LO_POTION_ID, 40));
    ps.appendChild(mkEl('span', 'tls-count', String(me.inv.potions)));
    bagEl.appendChild(ps);
    footGold.replaceChildren(createTamLoItemIcon('gold', 22), mkEl('span', '', String(me.inv.gold)));
  }

  function setOpen(next: boolean): void {
    if (open === next) return;
    open = next;
    panel.style.display = open ? 'flex' : 'none';
    lastPanelSig = '';
    if (open && latest) renderPanel(latest, true);
    opts.onOpenChange?.(open);
  }

  // ---- Keys -------------------------------------------------------------------------------------------------------
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!latest || latest.config.mode !== 'tamLo') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') {
      if (open) {
        setOpen(false);
        e.stopPropagation();
      }
      return;
    }
    if (paused || e.repeat) return;
    const me = localFighter();
    if (e.code === 'KeyP' || e.key === 'p' || e.key === 'P') {
      if (latest.phase === 'matchEnd') return;
      setOpen(!open);
      return;
    }
    if (!me || latest.phase !== 'fighting') return;
    if (e.code === 'KeyT' || e.key === 't' || e.key === 'T') {
      opts.onCommand({ actor: me.id, type: 'useItem', kind: 'active' });
    } else if (e.code === 'KeyH' || e.key === 'h' || e.key === 'H') {
      opts.onCommand({ actor: me.id, type: 'useItem', kind: 'potion' });
    }
  };
  window.addEventListener('keydown', onKeyDown, true);

  // ---- Per-frame update -------------------------------------------------------------------------------------------
  const update = (world: World): void => {
    latest = world;
    const me = localFighter();
    if (!me) return;
    const inv = me.inv;
    if (world.phase === 'matchEnd' && open) setOpen(false);
    goldText.textContent = String(inv.gold);
    goldRow.title = t('tamLo.goldTip', { gold: inv.gold, earned: inv.goldEarned });
    const slotsSig = `${inv.slots.join(',')}|${inv.potions}`;
    if (slotsSig !== lastBarSig) {
      lastBarSig = slotsSig;
      for (let i = 0; i < barSlots.length; i += 1) {
        const s = barSlots[i]!;
        const id = inv.slots[i] ?? null;
        if (s.iconId !== id) {
          s.iconId = id;
          s.el.replaceChildren();
          s.el.className = id ? 'tls-slot has' : 'tls-slot';
          if (id) s.el.appendChild(createTamLoItemIcon(id, 38));
          s.key.textContent = id === TAM_LO_ACTIVE_ITEM_ID ? 'T' : '';
          s.el.append(s.key, s.cd);
        }
      }
      potionSlot.el.replaceChildren(createTamLoItemIcon(TAM_LO_POTION_ID, 38), potionSlot.key, potionSlot.count);
      potionSlot.el.className = 'tls-slot has';
    }
    potionSlot.count.textContent = String(inv.potions);
    potionSlot.el.style.opacity = inv.potions > 0 ? '1' : '0.5';
    for (let i = 0; i < barSlots.length; i += 1) {
      const s = barSlots[i]!;
      if (s.iconId === TAM_LO_ACTIVE_ITEM_ID) {
        const cdSec = Math.ceil(inv.activeCd / TAM_LO_TICKS_PER_REAL_SEC);
        s.cd.style.display = inv.activeCd > 0 ? 'flex' : 'none';
        s.cd.textContent = inv.activeCd > 0 ? String(cdSec) : '';
      }
    }
    if (tipFor) renderTip();
    if (open) renderPanel(world);
  };

  return {
    barElement: bar,
    panelElement: panel,
    update,
    setPaused(p: boolean): void {
      paused = p;
      if (p && open) setOpen(false);
    },
    isOpen: () => open,
    setOpen,
    dispose(): void {
      window.removeEventListener('keydown', onKeyDown, true);
      styleEl.remove();
      bar.remove();
      panel.remove();
    },
  };
}
