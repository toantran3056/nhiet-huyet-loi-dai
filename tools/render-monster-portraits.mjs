import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

/**
 * Renders transparent 128x128 WebP portrait icons (<= 20 KB each) for all Tam Lộ jungle monsters
 * directly from their in-game GLB models (Dị nhân uses the borrowed boss-to / boss-nho GLBs).
 *
 * Output: public/tamlo/portraits/quai-<slug>.webp
 * Contact sheet: .agbridge/shots/33a-monster-portraits.png
 */

const CHROME_PATH = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT_DIR = 'public/tamlo/portraits';
const SHOT_PATH = '.agbridge/shots/33a-monster-portraits.png';
const SIZE = 128;
const RENDER_SIZE = 256;
const MAX_BYTES = 20 * 1024;

const MONSTERS = [
  { slug: 'coc', url: '/models/tl-quai-coc.glb', frame: 'fit', yaw: 0.4, pitch: 0.2, pad: 1.08, bg: '#262119' },
  { slug: 'son-tac', url: '/models/tl-quai-son-tac.glb', frame: 'bust', yaw: 0.25, pitch: 0.1, pad: 1.02, bustFrac: 0.44, bg: '#202630' },
  { slug: 'huyet-lang', url: '/models/tl-quai-huyet-lang.glb', frame: 'fit', yaw: 0.58, pitch: 0.16, pad: 0.88, bg: '#2e1d1c' },
  { slug: 'xich-ung', url: '/models/tl-quai-xich-ung.glb', frame: 'bust', yaw: 0.30, pitch: 0.12, pad: 1.0, bustFrac: 0.44, bg: '#2f2018' },
  { slug: 'thuc-nhan-hoa', url: '/models/tl-quai-thuc-nhan-hoa.glb', frame: 'bust', yaw: 0.25, pitch: 0.16, pad: 1.08, bustFrac: 0.62, bg: '#251e29' },
  { slug: 'di-nhan', url: '/models/boss-to.glb', frame: 'bust', yaw: 0.22, pitch: 0.1, pad: 1.02, bustFrac: 0.40, bg: '#2c1f1a' },
  { slug: 'di-nhan-nho', url: '/models/boss-nho.glb', frame: 'bust', yaw: 0.22, pitch: 0.1, pad: 1.02, bustFrac: 0.40, bg: '#1e2830' },
  { slug: 'bac-hai', url: '/models/tl-quai-bac-hai.glb', frame: 'bust', yaw: 0.22, pitch: 0.08, pad: 1.02, bustFrac: 0.42, bg: '#1b2936' },
  { slug: 'viking', url: '/models/tl-quai-viking.glb', frame: 'bust', yaw: 0.25, pitch: 0.1, pad: 1.02, bustFrac: 0.42, bg: '#2d231b' },
  { slug: 'da-mieu', url: '/models/tl-quai-da-mieu.glb', frame: 'fit', yaw: 0.48, pitch: 0.16, pad: 0.86, bg: '#202b24' },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
};

const HTML = `<!doctype html><html><head><meta charset="utf-8">
<script type="importmap">
{
  "imports": {
    "three": "/node_modules/three/build/three.module.js",
    "three/examples/jsm/": "/node_modules/three/examples/jsm/"
  }
}
</script>
</head><body style="margin:0;background:transparent">
<canvas id="c" width="${RENDER_SIZE}" height="${RENDER_SIZE}"></canvas>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(${RENDER_SIZE}, ${RENDER_SIZE}, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

window.__renderMonster = async (spec) => {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(spec.url);
  const obj = gltf.scene;
  obj.traverse((o) => {
    if (o.isMesh) {
      o.frustumCulled = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m && 'roughness' in m && m.roughness > 0.85) m.roughness = 0.78;
      }
    }
  });

  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xf3f7ff, 0x6b5c4d, 1.35);
  const key = new THREE.DirectionalLight(0xfff1d6, 1.8);
  key.position.set(1.6, 2.5, 3.0);
  const fill = new THREE.DirectionalLight(0xbcdbff, 0.75);
  fill.position.set(-2.0, 1.4, 1.5);
  const rim = new THREE.DirectionalLight(0xffe1a8, 0.95);
  rim.position.set(-0.8, 2.2, -2.5);
  scene.add(hemi, key, fill, rim, obj);
  obj.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(obj);
  const sz = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  let target = center.clone();
  let halfExt = Math.max(sz.x, sz.y, sz.z) * 0.5;
  if (spec.frame === 'bust') {
    const f = spec.bustFrac ?? 0.42;
    const h = sz.y * f;
    target = new THREE.Vector3(center.x, box.max.y - h * 0.48, center.z);
    halfExt = Math.max(h * 0.54, Math.min(sz.x, sz.y * 0.75) * 0.36);
  } else {
    halfExt = Math.max(sz.y, Math.max(sz.x, sz.z) * 0.92) * 0.52;
  }

  const cam = new THREE.PerspectiveCamera(30, 1, 0.05, 100);
  const yaw = spec.yaw ?? 0.3;
  const pitch = spec.pitch ?? 0.14;
  const dir = new THREE.Vector3(
    Math.cos(pitch) * Math.sin(yaw),
    Math.sin(pitch),
    Math.cos(pitch) * Math.cos(yaw)
  ).normalize();
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(15));
  const dist = (halfExt * (spec.pad ?? 1.05)) / tanHalf + Math.max(sz.x, sz.z) * 0.42;
  cam.position.copy(target).addScaledVector(dir, dist);
  cam.lookAt(target);

  renderer.setClearColor(0x000000, 0);
  renderer.clear(true, true, false);
  renderer.render(scene, cam);
  return canvas.toDataURL('image/png');
};
window.__ready = true;
</script></body></html>`;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', () => res());
      this.ws.addEventListener('error', rej);
    });
    this.ws.addEventListener('message', (ev) => {
      const d = JSON.parse(String(ev.data));
      if (d.id !== undefined) {
        const p = this.pending.get(d.id);
        if (p) {
          this.pending.delete(d.id);
          d.error ? p.rej(new Error(d.error.message)) : p.res(d.result);
        }
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + JSON.stringify(r.exceptionDetails).slice(0, 800));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch {} }
}

async function waitForJson(url, ms = 25000) {
  const s = Date.now();
  while (Date.now() - s < ms) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); } catch {}
    await wait(150);
  }
  throw new Error('timeout ' + url);
}

mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(path.dirname(SHOT_PATH), { recursive: true });

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/' || urlPath === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(HTML);
    return;
  }
  let filePath = null;
  if (urlPath.startsWith('/models/')) filePath = path.resolve('public', urlPath.slice(1));
  else if (urlPath.startsWith('/node_modules/')) filePath = path.resolve(urlPath.slice(1));
  if (filePath && existsSync(filePath) && statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
    res.end(readFileSync(filePath));
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const cdpPort = 9400 + (process.pid % 400);
const userData = path.resolve(`.agbridge/chrome-tmp-portraits-${process.pid}`);
const chrome = spawn(CHROME_PATH, [
  '--headless=new',
  `--remote-debugging-port=${cdpPort}`,
  `--user-data-dir=${userData}`,
  '--window-size=400,400',
  '--enable-webgl',
  '--ignore-gpu-blocklist',
  '--no-first-run',
  '--no-default-browser-check',
], { stdio: 'ignore' });

let cdp = null;
const killer = setTimeout(() => {
  console.error('TIMEOUT portrait render');
  try { cdp?.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { server.close(); } catch {}
  process.exit(1);
}, 120000);

try {
  await waitForJson(`http://127.0.0.1:${cdpPort}/json/version`);
  const targets = await waitForJson(`http://127.0.0.1:${cdpPort}/json/list`);
  cdp = new CdpClient(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });

  const s = Date.now();
  while (Date.now() - s < 25000) {
    const ok = await cdp.eval('Boolean(window.__ready)').catch(() => false);
    if (ok) break;
    await wait(150);
  }

  const composites = [];
  const rows = [];
  for (let i = 0; i < MONSTERS.length; i += 1) {
    const spec = MONSTERS[i];
    const dataUrl = await cdp.eval(`window.__renderMonster(${JSON.stringify(spec)})`);
    const b64 = dataUrl.split(',')[1];
    const pngBuf = Buffer.from(b64, 'base64');

    // Encode transparent WebP <= 20 KB
    let quality = 86;
    let webpBuf;
    for (;;) {
      webpBuf = await sharp(pngBuf)
        .resize(SIZE, SIZE, { kernel: 'lanczos3' })
        .webp({ quality, alphaQuality: 92, effort: 6 })
        .toBuffer();
      if (webpBuf.byteLength <= MAX_BYTES || quality <= 40) break;
      quality -= 6;
    }
    const outFile = path.join(OUT_DIR, `quai-${spec.slug}.webp`);
    writeFileSync(outFile, webpBuf);
    rows.push({ slug: spec.slug, bytes: webpBuf.byteLength, kb: (webpBuf.byteLength / 1024).toFixed(1), quality });

    // Build tile for contact sheet
    const col = i % 5;
    const row = Math.floor(i / 5);
    const tileSvg = `<svg width="160" height="190" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="160" height="190" rx="10" fill="#1b140f" stroke="#8a6d3b" stroke-width="2"/>
      <rect x="16" y="12" width="128" height="128" rx="10" fill="${spec.bg}" stroke="#c9a24b" stroke-width="2"/>
      <text x="80" y="168" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#fde68a" text-anchor="middle">${spec.slug}</text>
    </svg>`;
    const icon128 = await sharp(webpBuf).png().toBuffer();
    const tile = await sharp(Buffer.from(tileSvg))
      .composite([{ input: icon128, left: 16, top: 12 }])
      .png()
      .toBuffer();
    composites.push({ input: tile, left: 16 + col * 176, top: 16 + row * 206 });
  }

  await sharp({
    create: { width: 16 + 5 * 176, height: 16 + 2 * 206, channels: 4, background: { r: 16, g: 12, b: 9, alpha: 1 } },
  })
    .composite(composites)
    .png()
    .toFile(SHOT_PATH);

  console.table(rows);
  console.log('saved', SHOT_PATH);
} finally {
  clearTimeout(killer);
  try { cdp?.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { server.close(); } catch {}
  await wait(500);
  try { rmSync(userData, { recursive: true, force: true }); } catch {}
}
process.exit(0);
