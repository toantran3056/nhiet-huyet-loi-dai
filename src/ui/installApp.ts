import { t } from '../i18n';

/** Chrome / Edge fire this when the page may be installed; the event is what opens the browser's own install dialog. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>;
}

export type InstallWay = 'prompt' | 'ios' | 'menu' | null;

let promptEvent: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const changed = (): void => listeners.forEach((fn) => fn());

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // offered from the title screen instead of the browser's own banner
    promptEvent = e as InstallPromptEvent;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    promptEvent = null;
    changed();
  });
}

/** How this device can put the game on its home screen; `null` = already installed, or a computer without support. */
export function installWay(env: { standalone: boolean; hasPrompt: boolean; ios: boolean; touch: boolean }): InstallWay {
  if (env.standalone) return null;
  if (env.hasPrompt) return 'prompt';
  if (env.ios) return 'ios';
  return env.touch ? 'menu' : null;
}

function currentWay(): InstallWay {
  const nav = navigator as Navigator & { standalone?: boolean };
  const matches = (q: string): boolean => typeof window.matchMedia === 'function' && window.matchMedia(q).matches;
  return installWay({
    standalone: nav.standalone === true || matches('(display-mode: standalone)') || matches('(display-mode: fullscreen)'),
    hasPrompt: promptEvent !== null,
    // iPads call themselves Macs, but no Mac has a touch screen.
    ios: /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1),
    touch: matches('(pointer: coarse)'),
  });
}

function showHelp(way: 'ios' | 'menu'): void {
  const back = document.createElement('div');
  back.dataset.testid = 'install-help';
  back.style.cssText =
    'position:fixed;inset:0;z-index:95;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(12,8,6,.78);pointer-events:auto;font-family:var(--font-body)';
  const card = document.createElement('div');
  card.style.cssText =
    'max-width:26rem;max-height:92vh;overflow:auto;padding:1.1rem 1.3rem;border-radius:.8rem;border:2px solid #c9a24b;background:#fbf3df;color:#3b2418;font-size:1rem;line-height:1.5';
  const h = document.createElement('h2');
  h.textContent = t('install.title');
  h.style.cssText = 'margin:0 0 .5rem;font-size:1.2rem;color:#8b1e16';
  const ol = document.createElement('ol');
  ol.style.cssText = 'margin:0 0 .9rem;padding-left:1.3rem';
  for (const key of [1, 2, 3]) {
    const li = document.createElement('li');
    li.textContent = t(`install.${way}${key}`);
    ol.appendChild(li);
  }
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.textContent = t('install.ok');
  ok.style.cssText = 'display:block;width:100%;padding:.6rem;border:0;border-radius:.5rem;background:#b93128;color:#fff8e1;font:800 1rem var(--font-body)';
  ok.addEventListener('click', () => back.remove());
  card.append(h, ol, ok);
  back.appendChild(card);
  document.body.appendChild(back);
}

/** Keeps `button` visible only while the game can be installed here, and runs the install on click. Returns the clean-up. */
export function bindInstallButton(button: HTMLButtonElement): () => void {
  const sync = (): void => {
    button.style.display = currentWay() ? '' : 'none';
  };
  const onClick = (): void => {
    const way = currentWay();
    if (way === 'prompt' && promptEvent) {
      const ev = promptEvent;
      promptEvent = null; // an event can open the dialog only once
      void ev
        .prompt()
        .then(() => ev.userChoice)
        .catch(() => undefined)
        .then(changed);
    } else if (way === 'ios' || way === 'menu') showHelp(way);
  };
  sync();
  listeners.add(sync);
  button.addEventListener('click', onClick);
  return () => {
    listeners.delete(sync);
    button.removeEventListener('click', onClick);
  };
}
