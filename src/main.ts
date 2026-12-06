import { t } from './i18n';
import { mountCharacterViewer, type CharacterViewerDebugState } from './render';
import { mountArenaMatch, mountGameApp, type GameDebugState } from './game';
import {
  createAudioToggleButton,
  getAudioStatus,
  getSharedAudioEngine,
} from './audio';
import { attachGlobalContextMenuGuard } from './ui';
import { setUnlockAllCharacters } from './sim/characters';

declare global {
  interface Window {
    readonly __game?: GameDebugState | CharacterViewerDebugState;
  }
}

document.title = t('app.title');
document.documentElement.style.margin = '0';
document.documentElement.style.height = '100%';
document.body.style.margin = '0';
document.body.style.height = '100%';
document.body.style.overflow = 'hidden';

attachGlobalContextMenuGuard(window);

const searchParams = new URLSearchParams(window.location.search);
const viewMode = searchParams.get('view');
const isDebug = searchParams.get('debug') === '1';
const scriptMode = searchParams.get('script');
const onlineUrl = searchParams.get('online');
// Dev-only: offline testing of the locked characters (ignored online; the server rejects them anyway).
setUnlockAllCharacters(searchParams.get('unlockAll') === '1' && !onlineUrl);

const audioEngine = getSharedAudioEngine();
audioEngine.attachAutoplayUnlock(window);
void audioEngine.preload();
void getAudioStatus();

if (viewMode === 'char') {
  mountCharacterViewer(searchParams);
} else if (onlineUrl || isDebug || scriptMode === 'kep' || scriptMode === 'chay') {
  createAudioToggleButton(document.body, audioEngine);
  mountArenaMatch(searchParams);
} else {
  mountGameApp(searchParams);
}
