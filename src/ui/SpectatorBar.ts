import { t } from '../i18n';

/**
 * 99: watching a match played by bots only. Bar at the bottom centre: previous / next hero and the free camera; clicking a hero
 * in the rosters follows it as well. While mounted, `html[data-spectate]` hides the HUD parts that only serve a player.
 */
export interface SpectatorBarOptions {
  /** 1v1: both fighter cards stay on screen, whoever is followed. */
  readonly solo: boolean;
  readonly tamLo: boolean;
  readonly onCycle: (dir: 1 | -1) => void;
  readonly onPick: (id: number) => void;
  readonly onFree: () => void;
}

export interface SpectatorBarHandle {
  /** Followed hero, or null for the free camera. */
  setWatched(hero: { readonly name: string; readonly teamId: number; readonly portrait: string | null } | null): void;
  dispose(): void;
}

const HINT_MS = 14_000;
const CSS = `
html[data-spectate] :is([data-testid=hud-controls-hint],[data-testid=hotbar-reset],[data-testid=hud-freecam-hint],[data-testid=hud-tamlo-death],[data-testid=hud-tlc-respawn],[data-testid=hud-tamlo-shop],[data-testid=hud-tamlo-shop-btn]){display:none!important}
html[data-spectate] [data-testid=hud-bottom-area]{bottom:3.6rem}
html[data-spectate] [data-testid=hud-bottom-area] *{pointer-events:none!important}
html[data-spectate=free] [data-testid=hud-bottom-area],html[data-spectate-solo] [data-testid=hud-bottom-area]{display:none}
html[data-spectate=free]:not([data-spectate-solo]) :is([data-testid=hud-player-frame],[data-testid=hud-opponent-frame]){visibility:hidden!important}
html[data-spectate=free][data-spectate-tamlo] [data-testid=hud-tlc-wait]{display:none!important}
html[data-spectate] :is([data-testid^=tamlo-roster-cell-],[data-testid^=hud-roster-row-]){pointer-events:auto;cursor:pointer}
.sp-wrap{position:fixed;left:50%;bottom:max(.5rem,env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:33;display:flex;flex-direction:column;align-items:center;gap:.3rem;font-family:var(--font-body);pointer-events:none}
.sp-hint{max-width:92vw;padding:.22rem .8rem;border-radius:99px;background:rgba(20,13,9,.78);color:#f5e6c8;font-size:.78rem;text-align:center;transition:opacity .6s}
.sp-hint.gone{opacity:0}
.sp-bar{display:flex;align-items:center;gap:.35rem;padding:.28rem;border-radius:.6rem;background:rgba(26,16,11,.9);border:1.5px solid var(--gold-mid,#c9a24b);pointer-events:auto}
.sp-bar button{height:2.4rem;min-width:2.4rem;padding:0 .7rem;border-radius:.42rem;border:1px solid rgba(201,162,75,.55);background:rgba(60,38,24,.9);color:#fde68a;font:700 .88rem var(--font-body);cursor:pointer;white-space:nowrap;touch-action:manipulation}
.sp-bar button:hover{background:rgba(92,58,34,.95)}
.sp-bar button:focus-visible{outline:2px solid #fde68a;outline-offset:1px}
.sp-bar button[aria-pressed=true]{background:#a16207;color:#fff8e1;border-color:#fde68a}
.sp-name{display:flex;align-items:center;justify-content:center;gap:.45rem;width:13rem;color:#f5e6c8;font-weight:700;font-size:.88rem}
.sp-name span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sp-name img{width:2.1rem;height:2.1rem;border-radius:.35rem;object-fit:cover;flex:none}
.sp-name[data-team="0"]{color:#93c5fd}
.sp-name[data-team="1"]{color:#fca5a5}
html.touch-ui .sp-hint{font-size:.7rem}
html.touch-ui .sp-name{width:9rem}
`;

export function createSpectatorBar(container: HTMLElement, opts: SpectatorBarOptions): SpectatorBarHandle {
  const html = document.documentElement;
  const abort = new AbortController();
  const on = { signal: abort.signal } as const;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const wrap = document.createElement('div');
  wrap.className = 'sp-wrap';
  wrap.dataset.testid = 'spectator-bar';
  const hint = document.createElement('div');
  hint.className = 'sp-hint';
  hint.textContent = t(html.classList.contains('touch-ui') ? 'spectate.hintTouch' : 'spectate.hint');
  const bar = document.createElement('div');
  bar.className = 'sp-bar';
  const button = (id: string, text: string, label: string, press: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.testid = `spectate-${id}`;
    b.textContent = text;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener(
      'click',
      () => {
        press();
        // Space / Enter must not press it again while the keys drive the camera.
        b.blur();
      },
      on
    );
    return b;
  };
  const name = document.createElement('div');
  name.className = 'sp-name';
  name.dataset.testid = 'spectate-name';
  const freeBtn = button('free', t('spectate.free'), t('spectate.freeTip'), opts.onFree);
  bar.append(
    button('prev', '◀', t('spectate.prev'), () => opts.onCycle(-1)),
    name,
    button('next', '▶', t('spectate.next'), () => opts.onCycle(1)),
    freeBtn
  );
  wrap.append(hint, bar);
  container.appendChild(wrap);
  const hintTimer = window.setTimeout(() => hint.classList.add('gone'), HINT_MS);

  document.addEventListener(
    'click',
    (e) => {
      const cell =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>('[data-testid^=tamlo-roster-cell-],[data-testid^=hud-roster-row-]')
          : null;
      const id = Number(cell?.dataset.testid?.split('-').pop() ?? NaN);
      if (Number.isInteger(id)) opts.onPick(id);
    },
    on
  );

  if (opts.solo) html.dataset.spectateSolo = '1';
  if (opts.tamLo) html.dataset.spectateTamlo = '1';

  const setWatched: SpectatorBarHandle['setWatched'] = (hero) => {
    html.dataset.spectate = hero ? 'follow' : 'free';
    freeBtn.setAttribute('aria-pressed', hero ? 'false' : 'true');
    name.dataset.team = hero ? String(hero.teamId) : '';
    const label = document.createElement('span');
    label.textContent = hero ? hero.name : t('spectate.freeNow');
    name.replaceChildren(label);
    if (hero?.portrait) {
      const img = document.createElement('img');
      img.src = hero.portrait;
      img.alt = '';
      name.prepend(img);
    }
  };
  setWatched(null);

  return {
    setWatched,
    dispose(): void {
      abort.abort();
      window.clearTimeout(hintTimer);
      wrap.remove();
      style.remove();
      delete html.dataset.spectate;
      delete html.dataset.spectateSolo;
      delete html.dataset.spectateTamlo;
    },
  };
}
