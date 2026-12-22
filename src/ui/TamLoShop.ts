import { getCharacter } from '../sim/characters';
import {
  TAM_LO_ACTIVE_ITEM_ID,
  TAM_LO_ITEMS,
  TAM_LO_ITEM_SLOTS,
  TAM_LO_POTION_ID,
  TAM_LO_POTION_MAX,
  TAM_LO_SHOP_CATEGORIES,
  TAM_LO_WARD_ID,
  TAM_LO_WARD_MAX_HELD,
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
import { isTouchFirstDevice } from './TouchControls';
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
  /** 24a: the Mắt canh slot was clicked (enter ward targeting, like key J). */
  readonly onWardAim?: () => void;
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
const DBL_TAP_WINDOW_MS = 420;

const CSS = `
.tls-bar{display:flex;align-items:flex-end;gap:6px;pointer-events:auto;position:relative;user-select:none;z-index:33}
.tls-box{display:flex;flex-direction:column;gap:3px;padding:4px 5px 3px;background:linear-gradient(180deg,rgba(38,24,18,.92),rgba(22,14,10,.94));border:1.5px solid #c9a24b;border-bottom:none;border-radius:.5rem .5rem 0 0;box-shadow:inset 0 0 0 1px rgba(248,218,124,.2),0 -4px 16px rgba(8,5,3,.45)}
.tls-gold{display:flex;align-items:center;gap:5px;color:${GOLD};font-weight:800;font-size:14px;text-shadow:0 1px 2px #000;padding:0 2px}
.tls-grid{display:grid;grid-template-columns:repeat(4,40px);gap:3px}
.tls-slot{position:relative;width:40px;height:40px;border-radius:7px;background:#120c08;border:1px dashed rgba(201,162,75,.35);overflow:hidden;cursor:pointer}
.tls-slot.has{border:1px solid rgba(201,162,75,.2)}
.tls-slot.sel{border:1.5px solid #fbbf24;box-shadow:0 0 8px rgba(251,191,36,.45)}
.tls-slot-icon{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.tls-key{position:absolute;left:2px;top:1px;font-size:9px;font-weight:800;color:#fde68a;text-shadow:0 1px 2px #000;pointer-events:none}
.tls-count{position:absolute;right:3px;bottom:1px;font-size:11px;font-weight:800;color:#fff;text-shadow:0 1px 2px #000;pointer-events:none}
.tls-cd{position:absolute;left:0;top:0;right:0;bottom:0;background:rgba(0,0,0,.62);color:#fff;font-weight:800;font-size:13px;display:none;align-items:center;justify-content:center;pointer-events:none}
.tls-btn{cursor:pointer;border:1.5px solid #c9a24b;border-radius:6px;background:linear-gradient(180deg,#5b3b14,#2f1d0a);color:#fde68a;font-weight:800;font-size:12px;padding:4px 10px;user-select:none}
.tls-btn *{pointer-events:none}
.tls-btn[disabled],.tls-btn.tls-btn-disabled{opacity:.45;cursor:not-allowed}
.tls-tip{position:absolute;bottom:100%;left:0;margin-bottom:6px;min-width:220px;max-width:300px;padding:7px 9px;border-radius:8px;background:rgba(14,9,6,.96);border:1.5px solid #c9a24b;color:#f3e6c4;font-size:12px;line-height:1.35;pointer-events:none;display:none;z-index:40}
.tls-tip b{color:#fde68a;font-size:13px}
.tls-panel{position:fixed;left:50%;top:max(82px,8.5vh);transform:translateX(-50%);width:min(900px,calc(100vw - 420px));min-width:600px;max-height:74vh;display:none;flex-direction:column;gap:6px;padding:10px 12px;border-radius:12px;background:rgba(20,13,9,.97);border:2px solid #c9a24b;box-shadow:0 10px 40px rgba(0,0,0,.7);color:#f3e6c4;font-size:13px;z-index:36;pointer-events:auto;user-select:none}
.tls-head{display:flex;align-items:center;gap:10px}
.tls-title{font-weight:900;font-size:18px;color:#fde68a}
.tls-sub{font-size:11px;opacity:.8}
.tls-body{display:grid;grid-template-columns:86px 1fr 224px;gap:8px;min-height:0;flex:1 1 auto}
.tls-cats{display:flex;flex-direction:column;gap:4px}
.tls-cat{padding:6px 7px;border-radius:7px;border:1px solid rgba(201,162,75,.3);background:rgba(60,40,20,.35);color:#f3e6c4;font-weight:700;cursor:pointer;text-align:left}
.tls-cat.on{background:linear-gradient(180deg,#7c5a1a,#3d2a0c);border-color:#fbbf24;color:#fff}
.tls-items{display:grid;grid-template-columns:repeat(auto-fill,minmax(76px,1fr));gap:6px;align-content:start;overflow:auto;max-height:46vh;padding-right:2px}
.tls-item{display:flex;flex-direction:column;align-items:center;gap:2px;padding:5px 3px;border-radius:8px;border:1px solid rgba(201,162,75,.25);background:rgba(40,26,14,.5);cursor:pointer;text-align:center}
.tls-item *{pointer-events:none}
.tls-item.sel{border-color:#fbbf24;background:rgba(120,80,20,.45)}
.tls-item.poor{opacity:.52;filter:grayscale(.6)}
.tls-item .n{font-size:11px;font-weight:700;line-height:1.1}
.tls-item .p{font-size:11px;font-weight:800;color:${GOLD}}
.tls-detail{display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:8px;background:rgba(40,26,14,.5);border:1px solid rgba(201,162,75,.25);overflow:auto;max-height:46vh}
.tls-detail-info{display:flex;flex-direction:column;gap:5px;min-height:0}
.tls-detail-actions{display:flex;flex-direction:column;gap:4px;margin-top:auto;padding-top:4px;border-top:1px solid rgba(201,162,75,.2)}
.tls-line{font-size:12px}
.tls-recipe{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.tls-foot{display:flex;align-items:center;gap:8px;padding-top:4px;border-top:1px solid rgba(201,162,75,.25)}
.tls-bag{display:flex;gap:3px}
.tls-warn{color:#fca5a5;font-size:12px;font-weight:700;min-height:17px}
.tls-ok{color:#86efac;font-size:12px;font-weight:700}
.tls-feedback{font-size:12px;font-weight:700;min-height:17px}
`;

function mkEl<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function setTextIfChanged(el: HTMLElement, value: string): void {
  if (el.textContent !== value) el.textContent = value;
}

function setClassIfChanged(el: HTMLElement, value: string): void {
  if (el.className !== value) el.className = value;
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
  let lastVisibleIdsKey = '';
  let lastDetailBodySig = '';
  let tipFor: string | null = null;
  let shopClickCount = 0;

  // Pointer gesture tracking: press & release MUST land on the exact same element (never lost during gold ticks).
  let pressedEl: HTMLElement | null = null;
  let pressedPointerId: number | null = null;
  let pressedRightEl: HTMLElement | null = null;
  let pressedRightPointerId: number | null = null;
  let lastPointerHandledEl: HTMLElement | null = null;
  let lastPointerHandledAt = -1;
  let lastTileTapId: string | null = null;
  let lastTileTapAt = -1;
  let lastTileDblBuyAt = -1;

  const nowMs = (): number => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

  const clearPressed = (): void => {
    pressedEl = null;
    pressedPointerId = null;
    pressedRightEl = null;
    pressedRightPointerId = null;
  };

  const bindPointerPress = (
    el: HTMLElement,
    onPrimaryPress: (ev: Event) => void,
    onRightPress?: (ev: Event) => void,
  ): void => {
    el.addEventListener('pointerdown', (raw) => {
      const e = raw as PointerEvent;
      const btn = typeof e.button === 'number' ? e.button : 0;
      const pid = typeof e.pointerId === 'number' ? e.pointerId : null;
      if (btn === 0) {
        pressedEl = el;
        pressedPointerId = pid;
      } else if (btn === 2 && onRightPress) {
        pressedRightEl = el;
        pressedRightPointerId = pid;
      }
    });
    el.addEventListener('pointerup', (raw) => {
      const e = raw as PointerEvent;
      const btn = typeof e.button === 'number' ? e.button : 0;
      const pid = typeof e.pointerId === 'number' ? e.pointerId : null;
      if (btn === 0 && pressedEl === el && (pressedPointerId === null || pid === null || pid === pressedPointerId)) {
        pressedEl = null;
        pressedPointerId = null;
        lastPointerHandledEl = el;
        lastPointerHandledAt = nowMs();
        onPrimaryPress(raw);
      } else if (
        btn === 2 &&
        onRightPress &&
        pressedRightEl === el &&
        (pressedRightPointerId === null || pid === null || pid === pressedRightPointerId)
      ) {
        pressedRightEl = null;
        pressedRightPointerId = null;
        lastPointerHandledEl = el;
        lastPointerHandledAt = nowMs();
        onRightPress(raw);
      }
    });
    // Fallback for keyboard Enter/Space activation or synthetic click dispatches in unit tests.
    el.addEventListener('click', (raw) => {
      const now = nowMs();
      if (lastPointerHandledEl === el && now - lastPointerHandledAt < 180) {
        lastPointerHandledEl = null;
        return;
      }
      onPrimaryPress(raw);
    });
    if (onRightPress) {
      el.addEventListener('contextmenu', (raw) => {
        raw.preventDefault();
        const now = nowMs();
        if (lastPointerHandledEl === el && now - lastPointerHandledAt < 180) {
          lastPointerHandledEl = null;
          return;
        }
        onRightPress(raw);
      });
    }
  };

  const stopMouse = (target: HTMLElement): void => {
    for (const ev of [
      'pointerdown',
      'pointerup',
      'pointercancel',
      'mousedown',
      'mouseup',
      'click',
      'dblclick',
      'auxclick',
      'contextmenu',
      'wheel',
    ]) {
      target.addEventListener(ev, (e) => {
        if (ev === 'contextmenu') e.preventDefault();
        e.stopPropagation();
        if (ev === 'pointerup' || ev === 'pointercancel') {
          clearPressed();
        }
      });
    }
  };

  const onWindowPointerEnd = (): void => {
    clearPressed();
  };
  window.addEventListener('pointerup', onWindowPointerEnd);
  window.addEventListener('pointercancel', onWindowPointerEnd);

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
  bindPointerPress(shopBtn, () => setOpen(!open));
  const topLine = mkEl('div');
  topLine.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px';
  topLine.append(goldRow, shopBtn);
  const grid = mkEl('div', 'tls-grid');
  interface BarSlot {
    readonly el: HTMLDivElement;
    readonly iconWrap: HTMLSpanElement;
    readonly key: HTMLSpanElement;
    readonly count: HTMLSpanElement;
    readonly cd: HTMLDivElement;
    iconId: string | null;
  }
  const barSlots: BarSlot[] = [];
  const tipEl = mkEl('div', 'tls-tip');
  tipEl.setAttribute('data-testid', 'hud-tamlo-itemtip');

  const localFighter = (): FighterState | null => latest?.fighters.find((f) => f.id === opts.localPlayerId) ?? null;

  const makeSlot = (index: number, isPotion: boolean, isWard = false): BarSlot => {
    const el = mkEl('div', 'tls-slot');
    el.setAttribute('data-testid', isWard ? 'hud-tamlo-ward' : isPotion ? 'hud-tamlo-potion' : `hud-tamlo-slot-${index}`);
    const iconWrap = mkEl('span', 'tls-slot-icon');
    const key = mkEl('span', 'tls-key');
    const count = mkEl('span', 'tls-count');
    const cd = mkEl('div', 'tls-cd');
    el.append(iconWrap, key, count, cd);
    const slot: BarSlot = { el, iconWrap, key, count, cd, iconId: null };
    el.addEventListener('mouseenter', () => {
      tipFor = isWard ? '#ward' : isPotion ? '#potion' : `#${index}`;
      renderTip();
    });
    el.addEventListener('mouseleave', () => {
      tipFor = null;
      renderTip();
    });
    bindPointerPress(
      el,
      () => {
        const me = localFighter();
        if (!me) return;
        if (isWard) opts.onWardAim?.();
        else if (isPotion) opts.onCommand({ actor: me.id, type: 'useItem', kind: 'potion' });
        else if (me.inv.slots[index] === TAM_LO_ACTIVE_ITEM_ID) opts.onCommand({ actor: me.id, type: 'useItem', kind: 'active' });
      },
      isPotion
        ? undefined
        : () => {
            const me = localFighter();
            if (!me || me.inv.slots[index] === undefined) return;
            opts.onCommand({ actor: me.id, type: 'sell', slot: index });
          },
    );
    return slot;
  };
  for (let i = 0; i < TAM_LO_ITEM_SLOTS; i += 1) {
    const s = makeSlot(i, false);
    barSlots.push(s);
    grid.appendChild(s.el);
  }
  const potionSlot = makeSlot(-1, true);
  potionSlot.key.textContent = 'H';
  potionSlot.iconWrap.appendChild(createTamLoItemIcon(TAM_LO_POTION_ID, 38));
  potionSlot.iconId = TAM_LO_POTION_ID;
  setClassIfChanged(potionSlot.el, 'tls-slot has');
  grid.appendChild(potionSlot.el);
  // 24a: Mắt canh in the last cell (26b: key J).
  const wardSlot = makeSlot(-2, true, true);
  wardSlot.key.textContent = 'J';
  wardSlot.iconWrap.appendChild(createTamLoItemIcon(TAM_LO_WARD_ID, 38));
  wardSlot.iconId = TAM_LO_WARD_ID;
  setClassIfChanged(wardSlot.el, 'tls-slot has');
  grid.appendChild(wardSlot.el);
  // 6 item slots + potion + ward in a 4x2 grid.
  box.append(topLine, grid);
  bar.append(tipEl, box);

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
    } else if (tipFor === '#ward') {
      def = getTamLoItem(TAM_LO_WARD_ID);
      extra = `${t('tamLo.item.wardKey')} - ${me.inv.wards}/${TAM_LO_WARD_MAX_HELD}`;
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

  // ---- Shop panel (persistent DOM elements: only update attributes/classes/text) ---------------------------------
  const panel = mkEl('div', 'tls-panel');
  panel.setAttribute('data-testid', 'hud-tamlo-shop');
  panel.dataset.shopClickCount = '0';
  panel.dataset.lastBuyResult = '';
  stopMouse(panel);

  const head = mkEl('div', 'tls-head');
  const title = mkEl('div', 'tls-title', t('tamLo.shop.title'));
  const tradeEl = mkEl('div', 'tls-sub');
  tradeEl.setAttribute('data-testid', 'hud-tamlo-shop-trade');
  const touch = isTouchFirstDevice();
  const lockEl = mkEl('div', 'tls-sub', touch ? '' : t('tamLo.shop.lockHint'));
  lockEl.setAttribute('data-testid', 'hud-tamlo-shop-lock');
  lockEl.style.cssText = 'margin-left:auto;color:#93c5fd';
  const closeBtn = mkEl('button', 'tls-btn', t(touch ? 'touch.close' : 'tamLo.shop.close'));
  closeBtn.setAttribute('type', 'button');
  closeBtn.setAttribute('data-testid', 'hud-tamlo-shop-close');
  bindPointerPress(closeBtn, () => setOpen(false));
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
  const footGoldIcon = createTamLoItemIcon('gold', 22);
  const footGoldText = mkEl('span', '', '0');
  footGold.append(footGoldIcon, footGoldText);
  const footHint = mkEl('div', 'tls-sub', t(touch ? 'touch.shopHelp' : 'tamLo.shop.tipHelp'));
  footHint.style.cssText = 'margin-left:auto';
  foot.append(bagEl, footGold, footHint);
  panel.append(head, body, foot);

  const canTrade = (me: FighterState): boolean => isFighterShopping(me, TAM_LO_FOUNTAINS[me.teamId]);

  // Persistent detail panel sub-elements
  const detailInfoEl = mkEl('div', 'tls-detail-info');
  const detailActionsEl = mkEl('div', 'tls-detail-actions');
  const detailCostEl = mkEl('div', 'tls-ok');
  detailCostEl.style.display = 'none';
  const detailWarnEl = mkEl('div', 'tls-warn');
  detailWarnEl.setAttribute('data-testid', 'hud-tamlo-shop-warn');
  const detailFeedbackEl = mkEl('div', 'tls-feedback');
  detailFeedbackEl.setAttribute('data-testid', 'hud-tamlo-shop-feedback');
  const buyBtn = mkEl('button', 'tls-btn', t('tamLo.shop.buy'));
  buyBtn.setAttribute('type', 'button');
  buyBtn.setAttribute('data-testid', 'hud-tamlo-shop-buy');
  const sellBtn = mkEl('button', 'tls-btn', t('tamLo.shop.sell', { gold: 0 }));
  sellBtn.setAttribute('type', 'button');
  sellBtn.setAttribute('data-testid', 'hud-tamlo-shop-sell');
  sellBtn.style.display = 'none';
  detailActionsEl.append(detailCostEl, detailWarnEl, detailFeedbackEl, buyBtn, sellBtn);
  detailEl.append(detailInfoEl, detailActionsEl);

  const recordShopFeedback = (kind: 'ok' | 'warn', resultCode: string, text: string, itemId: string): void => {
    shopClickCount += 1;
    panel.dataset.shopClickCount = String(shopClickCount);
    panel.dataset.lastBuyResult = resultCode;
    panel.dataset.lastActionItem = itemId;
    setClassIfChanged(detailFeedbackEl, kind === 'ok' ? 'tls-feedback tls-ok' : 'tls-feedback tls-warn');
    setTextIfChanged(detailFeedbackEl, text);
  };

  const buy = (id: string): void => {
    const me = localFighter();
    if (!me) return;
    const def = getTamLoItem(id);
    if (!def) return;
    const q = quoteTamLoBuy(me, id);
    const trade = canTrade(me);
    if (!q.ok) {
      if (me.inv.gold < q.cost || q.reason === 'gold') {
        const missing = Math.max(0, q.cost - me.inv.gold);
        recordShopFeedback(
          'warn',
          'insufficient_gold',
          `${t('tamLo.shop.reason.gold')} (${t('tamLo.shop.missing', { gold: missing })})`,
          id,
        );
      } else {
        const reasonKey = q.reason ? `tamLo.shop.reason.${q.reason}` : 'tamLo.shop.reason.gold';
        recordShopFeedback('warn', q.reason ?? 'blocked', t(reasonKey), id);
      }
      return;
    }
    if (!trade) {
      recordShopFeedback('warn', 'away', t('tamLo.shop.reason.away'), id);
      return;
    }
    opts.onCommand({ actor: me.id, type: 'buy', itemId: id });
    recordShopFeedback('ok', 'bought', `${t('tamLo.shop.buy')}: ${t(`item.${id}`)}`, id);
  };

  const sell = (slot: number): void => {
    const me = localFighter();
    if (!me) return;
    const itemId = me.inv.slots[slot];
    if (!itemId) return;
    if (!canTrade(me)) {
      recordShopFeedback('warn', 'away', t('tamLo.shop.reason.away'), itemId);
      return;
    }
    opts.onCommand({ actor: me.id, type: 'sell', slot });
    recordShopFeedback('ok', 'sold', t('tamLo.shop.sell', { gold: tamLoSellValue(itemId) }), itemId);
  };

  bindPointerPress(buyBtn, () => {
    if (selected?.kind !== 'shop') return;
    buy(selected.id);
  });
  bindPointerPress(sellBtn, () => {
    if (selected?.kind !== 'bag') return;
    sell(selected.slot);
  });

  // Persistent category buttons
  const catBtns = new Map<CatId, HTMLButtonElement>();
  for (const c of CAT_ORDER) {
    const b = mkEl('button', `tls-cat${c === cat ? ' on' : ''}`, t(`tamLo.shop.cat.${c}`));
    b.setAttribute('type', 'button');
    b.setAttribute('data-testid', `hud-tamlo-shop-cat-${c}`);
    bindPointerPress(b, () => {
      cat = c;
      lastPanelSig = '';
      if (latest) renderPanel(latest, true);
    });
    catBtns.set(c, b);
    catsEl.appendChild(b);
  }

  // Persistent item tiles (one per item definition, never destroyed on gold ticks or selection changes)
  const recommendLabelEl = mkEl('div', 'tls-sub', '');
  recommendLabelEl.style.cssText = 'grid-column:1/-1';
  interface ItemTileDom {
    readonly def: TamLoItemDef;
    readonly el: HTMLDivElement;
    readonly priceEl: HTMLDivElement;
    lastCost: number;
  }
  const tileMap = new Map<string, ItemTileDom>();
  for (const def of TAM_LO_ITEMS) {
    const el = mkEl('div', 'tls-item');
    el.setAttribute('data-testid', `hud-tamlo-shop-item-${def.id}`);
    el.dataset.itemId = def.id;
    const icon = createTamLoItemIcon(def.id, 44);
    const nameEl = mkEl('div', 'n', t(`item.${def.id}`));
    const priceEl = mkEl('div', 'p', String(def.price));
    el.append(icon, nameEl, priceEl);
    bindPointerPress(el, () => {
      selected = { kind: 'shop', id: def.id, slot: -1 };
      lastPanelSig = '';
      if (latest) renderPanel(latest, true);
      const now = nowMs();
      if (lastTileTapId === def.id && now - lastTileTapAt <= DBL_TAP_WINDOW_MS) {
        lastTileTapId = null;
        lastTileTapAt = -1;
        lastTileDblBuyAt = now;
        buy(def.id);
      } else {
        lastTileTapId = def.id;
        lastTileTapAt = now;
      }
    });
    el.addEventListener('dblclick', () => {
      const now = nowMs();
      if (now - lastTileDblBuyAt < 180) return;
      lastTileDblBuyAt = now;
      buy(def.id);
    });
    tileMap.set(def.id, { def, el, priceEl, lastCost: def.price });
  }

  // Persistent bag slots inside the shop footer
  interface PanelBagSlot {
    readonly index: number;
    readonly el: HTMLDivElement;
    readonly iconWrap: HTMLSpanElement;
    iconId: string | null;
    boundItemId: string | null;
  }
  const panelBagSlots: PanelBagSlot[] = [];
  for (let i = 0; i < TAM_LO_ITEM_SLOTS; i += 1) {
    const el = mkEl('div', 'tls-slot');
    el.setAttribute('data-testid', `hud-tamlo-shop-bag-${i}`);
    const iconWrap = mkEl('span', 'tls-slot-icon');
    el.appendChild(iconWrap);
    const slotObj: PanelBagSlot = { index: i, el, iconWrap, iconId: null, boundItemId: null };
    bindPointerPress(
      el,
      () => {
        const me = localFighter();
        const itemId = me?.inv.slots[i];
        if (!itemId) return;
        selected = { kind: 'bag', id: itemId, slot: i };
        lastPanelSig = '';
        if (latest) renderPanel(latest, true);
      },
      () => {
        sell(i);
      },
    );
    panelBagSlots.push(slotObj);
    bagEl.appendChild(el);
  }
  const panelBagPotion = mkEl('div', 'tls-slot has');
  panelBagPotion.setAttribute('data-testid', 'hud-tamlo-shop-bag-potion');
  const panelBagPotionIcon = createTamLoItemIcon(TAM_LO_POTION_ID, 40);
  const panelBagPotionCount = mkEl('span', 'tls-count', '0');
  panelBagPotion.append(panelBagPotionIcon, panelBagPotionCount);
  bagEl.appendChild(panelBagPotion);
  const panelBagWard = mkEl('div', 'tls-slot has');
  panelBagWard.setAttribute('data-testid', 'hud-tamlo-shop-bag-ward');
  const panelBagWardCount = mkEl('span', 'tls-count', '0');
  panelBagWard.append(createTamLoItemIcon(TAM_LO_WARD_ID, 40), panelBagWardCount);
  bagEl.appendChild(panelBagWard);

  const recipeRow = (me: FighterState, def: TamLoItemDef): HTMLDivElement => {
    const row = mkEl('div', 'tls-recipe');
    const have = me.inv.slots.slice();
    def.components.forEach((c, compIdx) => {
      const idx = have.indexOf(c);
      const owned = idx >= 0;
      if (owned) have.splice(idx, 1);
      const cell = mkEl('div');
      cell.setAttribute('data-testid', `hud-tamlo-shop-recipe-${c}-${compIdx}`);
      cell.dataset.componentId = c;
      cell.title = me.inv.slots.includes(c)
        ? t('tamLo.shop.componentOwned', { name: t(`item.${c}`) })
        : t('tamLo.shop.componentDblHint', { name: t(`item.${c}`) });
      cell.style.cssText = `display:flex;flex-direction:column;align-items:center;gap:1px;opacity:${owned ? 1 : 0.75};cursor:pointer`;
      cell.append(createTamLoItemIcon(c, 34), mkEl('div', 'tls-sub', `${t(`item.${c}`)}${owned ? ' ✓' : ''}`));
      const buyComponentIfMissing = (): void => {
        const cur = localFighter();
        if (!cur) return;
        if (cur.inv.slots.includes(c)) {
          recordShopFeedback('warn', 'component_owned', t('tamLo.shop.componentOwned', { name: t(`item.${c}`) }), c);
          return;
        }
        buy(c);
      };
      let lastCompTapAt = -1;
      let lastCompDblAt = -1;
      bindPointerPress(cell, () => {
        const now = nowMs();
        if (lastCompTapAt >= 0 && now - lastCompTapAt <= DBL_TAP_WINDOW_MS) {
          lastCompTapAt = -1;
          lastCompDblAt = now;
          buyComponentIfMissing();
        } else {
          lastCompTapAt = now;
        }
      });
      cell.addEventListener('dblclick', () => {
        const now = nowMs();
        if (lastCompDblAt >= 0 && now - lastCompDblAt < 180) return;
        lastCompDblAt = now;
        lastCompTapAt = -1;
        buyComponentIfMissing();
      });
      row.appendChild(cell);
      row.appendChild(mkEl('span', '', '+'));
    });
    if (row.children.length > 0) row.removeChild(row.children[row.children.length - 1]!);
    return row;
  };

  const renderDetail = (me: FighterState, world: World, trade: boolean): void => {
    if (!selected) {
      detailInfoEl.replaceChildren();
      lastDetailBodySig = '';
      detailCostEl.style.display = 'none';
      setTextIfChanged(detailWarnEl, '');
      detailWarnEl.style.visibility = 'hidden';
      buyBtn.style.display = 'none';
      sellBtn.style.display = 'none';
      return;
    }
    const def = getTamLoItem(selected.id);
    if (!def) return;

    // Rebuild static detail info (icon, stats, recipe) ONLY when item or owned bag items change (NOT on gold ticks!).
    const detailBodySig = `${selected.kind}|${def.id}|${me.inv.slots.join(',')}`;
    if (detailBodySig !== lastDetailBodySig) {
      lastDetailBodySig = detailBodySig;
      detailInfoEl.replaceChildren();
      const head2 = mkEl('div');
      head2.style.cssText = 'display:flex;gap:8px;align-items:center';
      const nameCol = mkEl('div');
      nameCol.append(mkEl('b', '', t(`item.${def.id}`)), mkEl('div', 'tls-line', t('tamLo.shop.price', { gold: def.price })));
      head2.append(createTamLoItemIcon(def.id, 52), nameCol);
      detailInfoEl.appendChild(head2);
      for (const l of tamLoItemStatLines(def)) detailInfoEl.appendChild(mkEl('div', 'tls-line', l));
      detailInfoEl.appendChild(mkEl('div', 'tls-line', t(`item.${def.id}.desc`)));
      if (def.tier === 'complete') {
        detailInfoEl.appendChild(mkEl('div', 'tls-sub', t('tamLo.shop.recipe')));
        detailInfoEl.appendChild(recipeRow(me, def));
      }
      const up = tamLoItemsBuiltFrom(def.id);
      if (up.length > 0) {
        detailInfoEl.appendChild(mkEl('div', 'tls-sub', t('tamLo.shop.buildsInto')));
        const r = mkEl('div', 'tls-recipe');
        for (const u of up) r.appendChild(createTamLoItemIcon(u, 30));
        detailInfoEl.appendChild(r);
      }
    }

    if (selected.kind === 'shop') {
      const q = quoteTamLoBuy(me, def.id);
      if (def.tier === 'complete' && q.cost !== def.price) {
        setTextIfChanged(detailCostEl, t('tamLo.shop.cost', { gold: q.cost }));
        detailCostEl.style.display = 'block';
      } else {
        detailCostEl.style.display = 'none';
      }

      let warnMsg = '';
      if (me.inv.gold < q.cost) {
        warnMsg = t('tamLo.shop.missing', { gold: q.cost - me.inv.gold });
      } else if (!q.ok && q.reason) {
        warnMsg = t(`tamLo.shop.reason.${q.reason}`);
      } else if (!trade) {
        warnMsg = t('tamLo.shop.reason.away');
      }
      setTextIfChanged(detailWarnEl, warnMsg);
      detailWarnEl.style.visibility = warnMsg ? 'visible' : 'hidden';

      const canBuyNow = q.ok && trade;
      buyBtn.style.display = 'block';
      sellBtn.style.display = 'none';
      setClassIfChanged(buyBtn, canBuyNow ? 'tls-btn' : 'tls-btn tls-btn-disabled');
      buyBtn.setAttribute('aria-disabled', canBuyNow ? 'false' : 'true');
      buyBtn.dataset.canBuy = canBuyNow ? 'true' : 'false';
      buyBtn.dataset.missingGold = String(Math.max(0, q.cost - me.inv.gold));
    } else {
      detailCostEl.style.display = 'none';
      const warnMsg = trade ? '' : t('tamLo.shop.reason.away');
      setTextIfChanged(detailWarnEl, warnMsg);
      detailWarnEl.style.visibility = warnMsg ? 'visible' : 'hidden';
      buyBtn.style.display = 'none';
      sellBtn.style.display = 'block';
      setTextIfChanged(sellBtn, t('tamLo.shop.sell', { gold: tamLoSellValue(def.id) }));
      setClassIfChanged(sellBtn, trade ? 'tls-btn' : 'tls-btn tls-btn-disabled');
      sellBtn.setAttribute('aria-disabled', trade ? 'false' : 'true');
    }
    void world;
  };

  const itemsForCat = (me: FighterState): TamLoItemDef[] => {
    if (cat === 'recommend') {
      const list = tamLoBuildFor(me.characterId)
        .filter((id, i, arr) => arr.indexOf(id) === i && !me.inv.slots.includes(id))
        .slice(0, 4);
      const defs = list.map((id) => getTamLoItem(id)).filter((d): d is TamLoItemDef => d !== undefined);
      const potion = getTamLoItem(TAM_LO_POTION_ID);
      if (potion && defs.length < 4) defs.push(potion);
      const ward = getTamLoItem(TAM_LO_WARD_ID);
      if (ward && defs.length < 5) defs.push(ward);
      return defs;
    }
    return TAM_LO_ITEMS.filter((d) => d.category === cat);
  };

  function renderPanel(world: World, force = false): void {
    const me = world.fighters.find((f) => f.id === opts.localPlayerId);
    if (!me) return;
    const trade = canTrade(me);
    const quoteSig = TAM_LO_ITEMS.map((d) => (quoteTamLoBuy(me, d.id).ok ? 1 : 0)).join('');
    const sig = [
      open,
      cat,
      selected?.kind ?? '',
      selected?.id ?? '',
      selected?.slot ?? '',
      me.inv.gold,
      me.inv.slots.join(','),
      me.inv.potions,
      me.inv.wards,
      trade ? 1 : 0,
      quoteSig,
    ].join('|');
    if (!force && sig === lastPanelSig) return;
    lastPanelSig = sig;

    // 1. Update category button active class in-place
    for (const c of CAT_ORDER) {
      const b = catBtns.get(c)!;
      setClassIfChanged(b, `tls-cat${c === cat ? ' on' : ''}`);
      b.setAttribute('aria-pressed', c === cat ? 'true' : 'false');
    }

    // 2. Reorder/show visible tiles ONLY if category or visible item list changed (never on gold tick or selection!)
    const defs = itemsForCat(me);
    const charName = cat === 'recommend' ? t(getCharacter(me.characterId, world.config.balance).nameKey) : '';
    const visibleIdsKey = `${cat}:${charName}:${defs.map((d) => d.id).join(',')}`;
    if (visibleIdsKey !== lastVisibleIdsKey) {
      lastVisibleIdsKey = visibleIdsKey;
      const nodes: HTMLElement[] = [];
      if (cat === 'recommend') {
        setTextIfChanged(recommendLabelEl, t('tamLo.shop.recommendFor', { name: charName }));
        nodes.push(recommendLabelEl);
      }
      for (const d of defs) {
        nodes.push(tileMap.get(d.id)!.el);
      }
      itemsEl.replaceChildren(...nodes);
    }

    if (!selected || (selected.kind === 'shop' && !getTamLoItem(selected.id))) {
      selected = defs[0] ? { kind: 'shop', id: defs[0].id, slot: -1 } : null;
    } else if (selected.kind === 'bag' && me.inv.slots[selected.slot] !== selected.id) {
      selected = defs[0] ? { kind: 'shop', id: defs[0].id, slot: -1 } : null;
    }

    // 3. Update tile classes/attributes/prices in-place (zero element replacement!)
    for (const d of defs) {
      const tile = tileMap.get(d.id)!;
      const q = quoteTamLoBuy(me, d.id);
      const poor = !q.ok;
      const isSel = selected?.kind === 'shop' && selected.id === d.id;
      setClassIfChanged(tile.el, `tls-item${poor ? ' poor' : ''}${isSel ? ' sel' : ''}`);
      tile.el.dataset.selected = isSel ? 'true' : 'false';
      tile.el.dataset.affordable = poor ? 'false' : 'true';
      if (tile.lastCost !== q.cost) {
        tile.lastCost = q.cost;
        setTextIfChanged(tile.priceEl, String(q.cost));
      }
    }

    // 4. Update persistent detail panel
    renderDetail(me, world, trade);
    setTextIfChanged(tradeEl, trade ? t('tamLo.shop.canTrade') : t('tamLo.shop.cannotTrade'));
    tradeEl.style.color = trade ? '#86efac' : '#fca5a5';

    // 5. Update persistent bag slots in-place
    for (let i = 0; i < TAM_LO_ITEM_SLOTS; i += 1) {
      const slot = panelBagSlots[i]!;
      const id = me.inv.slots[i] ?? null;
      const isSel = selected?.kind === 'bag' && selected.slot === i && id !== null;
      slot.boundItemId = id;
      setClassIfChanged(slot.el, `tls-slot${id ? ' has' : ''}${isSel ? ' sel' : ''}`);
      if (slot.iconId !== id) {
        slot.iconId = id;
        if (id) {
          slot.iconWrap.replaceChildren(createTamLoItemIcon(id, 40));
        } else {
          slot.iconWrap.replaceChildren();
        }
      }
    }
    setTextIfChanged(panelBagPotionCount, String(me.inv.potions));
    setTextIfChanged(panelBagWardCount, String(me.inv.wards));
    setTextIfChanged(footGoldText, String(me.inv.gold));
    panel.dataset.selectedItem = selected?.id ?? '';
  }

  function setOpen(next: boolean): void {
    if (open === next) return;
    open = next;
    clearPressed();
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
    setTextIfChanged(goldText, String(inv.gold));
    const goldTitle = t('tamLo.goldTip', { gold: inv.gold, earned: inv.goldEarned });
    if (goldRow.title !== goldTitle) goldRow.title = goldTitle;

    const slotsSig = `${inv.slots.join(',')}|${inv.potions}`;
    if (slotsSig !== lastBarSig) {
      lastBarSig = slotsSig;
      for (let i = 0; i < barSlots.length; i += 1) {
        const s = barSlots[i]!;
        const id = inv.slots[i] ?? null;
        if (s.iconId !== id) {
          s.iconId = id;
          if (id) {
            s.iconWrap.replaceChildren(createTamLoItemIcon(id, 38));
          } else {
            s.iconWrap.replaceChildren();
          }
          setClassIfChanged(s.el, id ? 'tls-slot has' : 'tls-slot');
          setTextIfChanged(s.key, id === TAM_LO_ACTIVE_ITEM_ID ? 'T' : '');
        }
      }
    }
    setTextIfChanged(potionSlot.count, String(inv.potions));
    potionSlot.el.style.opacity = inv.potions > 0 ? '1' : '0.5';
    setTextIfChanged(wardSlot.count, String(inv.wards));
    wardSlot.el.style.opacity = inv.wards > 0 ? '1' : '0.5';
    for (let i = 0; i < barSlots.length; i += 1) {
      const s = barSlots[i]!;
      if (s.iconId === TAM_LO_ACTIVE_ITEM_ID) {
        const cdSec = Math.ceil(inv.activeCd / TAM_LO_TICKS_PER_REAL_SEC);
        s.cd.style.display = inv.activeCd > 0 ? 'flex' : 'none';
        setTextIfChanged(s.cd, inv.activeCd > 0 ? String(cdSec) : '');
      } else if (s.cd.style.display !== 'none') {
        s.cd.style.display = 'none';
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
      window.removeEventListener('pointerup', onWindowPointerEnd);
      window.removeEventListener('pointercancel', onWindowPointerEnd);
      styleEl.remove();
      bar.remove();
      panel.remove();
    },
  };
}
