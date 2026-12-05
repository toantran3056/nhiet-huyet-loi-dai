import { createServer } from 'vite';
import WebSocket from 'ws';

/**
 * Live probe: N headless clients through the real lobby flow against a real server.
 * Usage: node tools/live-probe.mjs --server wss://host --size 1|5 --humans N --seconds S [--origin https://x]
 */
const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : d;
};
const SERVER = arg('server', 'ws://localhost:8787');
const SIZE = Number(arg('size', 1));
const HUMANS = Number(arg('humans', 2));
const SECONDS = Number(arg('seconds', 60));
const ORIGIN = arg('origin', undefined);

const pctile = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = performance.now();
const since = () => ((performance.now() - t0) / 1000).toFixed(1);

async function main() {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const { createLobbyClient } = await vite.ssrLoadModule('/src/net/lobbyClient.ts');
    const t1 = performance.now();
    const stats = [];

    function makeConn(url, st) {
      const ws = new WebSocket(url, ORIGIN ? { headers: { Origin: ORIGIN } } : undefined);
      let mh = null;
      let ch = null;
      const pending = [];
      ws.on('open', () => {
        st.openMs = performance.now() - st.startMs;
        while (pending.length) ws.send(pending.shift());
      });
      ws.on('message', (d) => {
        const s = d.toString('utf8');
        const now = performance.now();
        st.bytesDown += s.length;
        if (st.lastMsg > 0 && st.inMatch) {
          const g = now - st.lastMsg;
          st.gaps.push(g);
        }
        st.lastMsg = now;
        if (s.startsWith('[17,')) st.snapBytes.push(s.length);
        mh?.(s);
      });
      ws.on('close', (code) => {
        st.closes.push({ code, at: (performance.now() - t1) / 1000 });
        ch?.();
      });
      ws.on('error', (e) => {
        st.errors.push(String(e.message));
      });
      return {
        send(d) {
          st.bytesUp += d.length;
          st.maxUp = Math.max(st.maxUp, d.length);
          if (ws.readyState === WebSocket.OPEN) ws.send(d);
          else pending.push(d);
        },
        onMessage: (h) => (mh = h),
        onClose: (h) => (ch = h),
        close: () => ws.close(),
      };
    }

    const clients = [];
    for (let i = 0; i < HUMANS; i += 1) {
      const st = {
        i, startMs: performance.now(), openMs: NaN, bytesDown: 0, bytesUp: 0, maxUp: 0, lastMsg: 0, inMatch: false,
        gaps: [], snapBytes: [], closes: [], errors: [], rtt: [], tickRate: [], rollbackTotal: 0, maxResim: 0,
        desync: 0, unrec: 0, matchStartAt: NaN,
      };
      stats.push(st);
      const conn = makeConn(SERVER, st);
      const lc = createLobbyClient({ url: SERVER, nickname: `Probe${i}`, connection: conn });
      const c = { lc, st, room: null, match: null, rnd: Math.random, n: 0, ready: false };
      lc.setHandlers({
        onRoom: (v) => {
          c.room = v;
        },
        onError: (code, msg) => console.log(`[c${i}] lobby error ${code} ${msg}`),
        onMatch: (m) => {
          c.match = m;
          st.inMatch = true;
          if (Number.isNaN(st.matchStartAt)) st.matchStartAt = performance.now();
          m.onMatchStart(() => {});
          // headless: models are "loaded" immediately
          setTimeout(() => m.markLoaded(), 50);
        },
        onClose: () => {},
      });
      clients.push(c);
    }

    // lobby flow
    const host = clients[0];
    while (!Number.isFinite(clients.every((c) => !Number.isNaN(c.st.openMs)) ? 1 : NaN) && performance.now() - t1 < 90000) await sleep(100);
    const coldMs = Math.max(...stats.map((s) => s.openMs));
    console.log(`[probe] ${SERVER} size=${SIZE} humans=${HUMANS} connected in ${coldMs.toFixed(0)} ms (cold start incl.)`);
    host.lc.createRoom(`probe${Date.now() % 100000}`, '', SIZE, 5);
    for (let k = 0; k < 100 && !host.room; k += 1) await sleep(100);
    if (!host.room) throw new Error('room not created');
    const roomId = host.room.id;
    for (const c of clients.slice(1)) c.lc.joinRoom(roomId, '');
    for (let k = 0; k < 100 && clients.some((c) => !c.room || c.room.slots.filter((s) => s.kind === 'human').length < HUMANS); k += 1) await sleep(100);
    // fill empty slots with bots
    for (const s of host.room.slots) if (s.kind === 'empty') host.lc.addBot(s.slot, 'normal'), await sleep(60);
    await sleep(300);
    for (const c of clients) c.lc.setReady(true);
    await sleep(500);
    host.lc.start();
    const tStart = performance.now();
    for (let k = 0; k < 300 && clients.some((c) => !c.match); k += 1) await sleep(100);
    if (clients.some((c) => !c.match)) throw new Error('match did not start; room=' + JSON.stringify(host.room));
    console.log(`[probe] match started after ${((performance.now() - tStart) / 1000).toFixed(1)}s (t=${since()}s)`);

    // play loop
    const FRAME = 1000 / 60;
    const callbacks = (c) => ({
      produceLocalCommands: (w) => {
        c.n += 1;
        if (w.phase !== 'fighting' || c.n % 20 !== 0) return [];
        const id = c.match.localFighterId;
        const me = w.fighters.find((f) => f.id === id);
        if (!me || me.state === 'dead') return [];
        let best = null, bd = Infinity;
        for (const f of w.fighters) {
          if (f.teamId === me.teamId || f.state === 'dead') continue;
          const d = Math.hypot(f.x - me.x, f.z - me.z);
          if (d < bd) { bd = d; best = f; }
        }
        if (!best) return [];
        const cmds = [];
        if (me.targetId !== best.id) cmds.push({ actor: id, type: 'target', targetId: best.id });
        if (Math.random() < 0.25) cmds.push({ actor: id, type: 'move', x: best.x + (Math.random() - 0.5) * 3, z: best.z + (Math.random() - 0.5) * 3 });
        else if (me.cast === null && me.queuedSkillId === null) cmds.push({ actor: id, type: 'skill', skillId: 'phongLoi' });
        return cmds;
      },
    });
    const playStart = performance.now();
    let nextSample = playStart + 1000;
    let lastTicks = new Map();
    let nextFrame = playStart;
    while (performance.now() - playStart < SECONDS * 1000) {
      const now = performance.now();
      if (now >= nextFrame) {
        nextFrame += FRAME;
        if (nextFrame < now - 200) nextFrame = now + FRAME;
        for (const c of clients) {
          if (c.match && c.st.closes.length === 0) {
            try { c.match.tickSync(); c.match.stepPrediction(performance.now(), callbacks(c), 3); } catch (e) { c.st.errors.push('step:' + e.message); }
          }
        }
      }
      if (now >= nextSample) {
        const dt = (now - (nextSample - 1000)) / 1000;
        nextSample += 1000;
        for (const c of clients) {
          if (!c.match) continue;
          const d = c.match.getDebugStats();
          if (d.stage === "playing") c.st.rtt.push(d.rttMs);
          const prev = lastTicks.get(c.st.i);
          if (prev !== undefined && d.stage !== 'ended' && d.serverTickEst > 0) c.st.tickRate.push((d.serverTickEst - prev) / dt);
          lastTicks.set(c.st.i, d.serverTickEst);
          c.st.rollbackTotal = d.rollbackTotal;
          c.st.maxResim = Math.max(c.st.maxResim, d.maxResimTicks);
          c.st.desync = d.desyncCount;
          c.st.unrec = d.unrecoveredDesyncs;
          c.st.stage = d.stage; if (d.stage === "ended") c.st.inMatch = false;
        }
      }
      await sleep(2);
    }
    const dur = (performance.now() - playStart) / 1000;
    for (const st of stats) {
      const g = st.gaps;
      const tr = st.tickRate;
      console.log(
        `[c${st.i}] stage=${st.stage} RTT p50/p95/max=${pctile(st.rtt, 0.5)}/${pctile(st.rtt, 0.95)}/${Math.max(0, ...st.rtt)}ms ` +
          `gaps>100/250/1000=${g.filter((x) => x > 100).length}/${g.filter((x) => x > 250).length}/${g.filter((x) => x > 1000).length} maxGap=${Math.max(0, ...g).toFixed(0)}ms msgs=${g.length} ` +
          `tick/s min/avg=${tr.length ? Math.min(...tr).toFixed(1) : '-'}/${tr.length ? (tr.reduce((a, b) => a + b, 0) / tr.length).toFixed(1) : '-'} ` +
          `rb/s=${(st.rollbackTotal / dur).toFixed(2)} maxResim=${st.maxResim} desync=${st.desync}(unrec ${st.unrec}) ` +
          `down=${(st.bytesDown / dur / 1024).toFixed(1)}KB/s up=${(st.bytesUp / dur / 1024).toFixed(2)}KB/s maxUpMsg=${st.maxUp}B snapMax=${Math.max(0, ...st.snapBytes)}B ` +
          `closes=${JSON.stringify(st.closes)} errors=${JSON.stringify(st.errors.slice(0, 3))}`
      );
    }
    for (const c of clients) c.lc.dispose();
  } finally {
    await vite.close();
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
