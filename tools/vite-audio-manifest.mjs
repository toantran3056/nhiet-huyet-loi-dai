import fs from 'node:fs';
import path from 'node:path';

const SFX_ID_LIST = [
  'whoosh_light',
  'whoosh_heavy',
  'dash',
  'hit',
  'hit_crit',
  'kep_window',
  'kep',
  'whiff',
  'kep_lost',
  'kep_release',
  'slam',
  'jump',
  'land',
  'footstep',
  'potion',
  'hurt_voice',
  'attack_voice',
  'death_voice',
  'ko',
  'countdown',
  'fight',
  'round_win',
  'round_lose',
  'ui_click',
  'ui_hover',
  'fx_fire',
  'fx_lightning',
  'fx_whirlwind',
];

const SFX_ID_SET = new Set(SFX_ID_LIST);
const MUSIC_TRACK_SET = new Set(['bgm_menu', 'bgm_battle', 'victory', 'defeat']);
const EXT_PRIORITY = { '.mp3': 0, '.ogg': 1, '.wav': 2 };

function safeListFiles(dirPath) {
  try {
    if (!fs.existsSync(dirPath)) return [];
    return fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function getAudioExt(filename) {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = filename.slice(dot).toLowerCase();
  return Object.prototype.hasOwnProperty.call(EXT_PRIORITY, ext) ? ext : null;
}

function parseSfxFilename(filename) {
  const ext = getAudioExt(filename);
  if (!ext) return null;
  const stem = filename.slice(0, filename.length - ext.length);
  const extPriority = EXT_PRIORITY[ext] ?? 9;

  if (SFX_ID_SET.has(stem)) {
    return { id: stem, variantOrder: 0, extPriority };
  }
  const m = stem.match(/^(.+)_([1-8])$/);
  if (m && SFX_ID_SET.has(m[1])) {
    return { id: m[1], variantOrder: Number(m[2]), extPriority };
  }
  return null;
}

export function scanPublicAudioManifest(publicDir) {
  const audioRoot = path.join(publicDir, 'audio');
  const sfxFiles = safeListFiles(path.join(audioRoot, 'sfx'));
  const musicFiles = safeListFiles(path.join(audioRoot, 'music'));

  const sfxBuckets = new Map();
  let hasVolumes = false;

  for (const rawName of sfxFiles) {
    const filename = rawName.trim();
    if (!filename) continue;
    if (filename.toLowerCase() === 'volumes.json') {
      hasVolumes = true;
      continue;
    }
    const parsed = parseSfxFilename(filename);
    if (!parsed) continue;
    let list = sfxBuckets.get(parsed.id);
    if (!list) {
      list = [];
      sfxBuckets.set(parsed.id, list);
    }
    list.push({ filename, variantOrder: parsed.variantOrder, extPriority: parsed.extPriority });
  }

  const sfx = {};
  for (const [id, list] of sfxBuckets.entries()) {
    list.sort((a, b) => {
      if (a.variantOrder !== b.variantOrder) return a.variantOrder - b.variantOrder;
      if (a.extPriority !== b.extPriority) return a.extPriority - b.extPriority;
      return a.filename.localeCompare(b.filename);
    });
    sfx[id] = list.map((item) => `/audio/sfx/${item.filename}`);
  }

  const musicCandidates = new Map();
  for (const rawName of musicFiles) {
    const filename = rawName.trim();
    const ext = getAudioExt(filename);
    if (!ext) continue;
    const stem = filename.slice(0, filename.length - ext.length);
    if (!MUSIC_TRACK_SET.has(stem)) continue;
    const prio = EXT_PRIORITY[ext] ?? 9;
    const existing = musicCandidates.get(stem);
    if (!existing || prio < existing.extPriority || (prio === existing.extPriority && filename < existing.filename)) {
      musicCandidates.set(stem, { filename, extPriority: prio });
    }
  }

  const music = {};
  for (const [trackId, info] of musicCandidates.entries()) {
    music[trackId] = `/audio/music/${info.filename}`;
  }
  if (!music.bgm_battle) {
    for (const legacyName of ['bgm.mp3', 'bgm.ogg', 'bgm.wav']) {
      if (fs.existsSync(path.join(audioRoot, legacyName))) {
        music.bgm_battle = `/audio/${legacyName}`;
        break;
      }
    }
  }

  return {
    version: 1,
    sfx,
    music,
    hasVolumes,
  };
}

/**
 * Small Vite plugin scanning `public/audio/sfx` & `public/audio/music` to serve/emit
 * `/audio-manifest.json` with zero 404 probes during dev and production builds.
 */
export function audioManifestPlugin() {
  let publicDir = path.resolve(process.cwd(), 'public');

  const getSerializedManifest = () => JSON.stringify(scanPublicAudioManifest(publicDir), null, 2);

  return {
    name: 'hkgh-audio-manifest',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    configureServer(server) {
      const audioDir = path.join(publicDir, 'audio');
      try {
        server.watcher.add(audioDir);
      } catch {
        // Ignore if directory does not exist yet
      }

      const emitUpdate = (changedFile) => {
        const rel = path.relative(audioDir, changedFile);
        if (rel.startsWith('..')) return;
        server.ws.send({
          type: 'custom',
          event: 'hkgh:audio-manifest',
          data: scanPublicAudioManifest(publicDir),
        });
      };

      server.watcher.on('add', emitUpdate);
      server.watcher.on('unlink', emitUpdate);
      server.watcher.on('change', emitUpdate);

      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url ?? '').split('?')[0];
        if (cleanUrl !== '/audio-manifest.json') {
          next();
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(getSerializedManifest());
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'audio-manifest.json',
        source: getSerializedManifest(),
      });
    },
  };
}
