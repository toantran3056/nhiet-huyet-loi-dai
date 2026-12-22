import { createServer } from 'vite';

/**
 * Network simulation (spec 09b section 4.1): real server room + real net clients in one process,
 * deterministic VIRTUAL time (2ms steps) and a simulated link with lag / jitter / loss / stalls.
 * No browser, no sockets.
 */

const STEP_MS = 2;
const FRAME_MS = 1000 / 60;

// ---------- virtual link ----------
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createLink(sim, { lagMs, jitterMs, loss }, seed) {
  const rnd = makeRng(seed);
  let oneWayLoss = loss > 0 ? 1 - Math.sqrt(1 - loss) : 0;
  const dirs = {
    c2s: { queue: [], last: 0, hold: 0, handler: null },
    s2c: { queue: [], last: 0, hold: 0, handler: null },
  };
  let closeCb = { c: null, s: null };
  let closed = false;
  let blackoutUntil = 0;
  const push = (d, data) => {
    if (closed || sim.now < blackoutUntil) return;
    if (oneWayLoss > 0 && rnd() < oneWayLoss) return;
    const base = lagMs * 0.5 + (jitterMs > 0 ? (rnd() * 2 - 1) * jitterMs * 0.5 : 0);
    let at = sim.now + Math.max(0, base);
    at = Math.max(at, d.last, d.hold);
    d.last = at;
    d.queue.push({ at, data });
  };
  const mkConn = (out, inn, who) => ({
    send: (data) => push(out, data),
    onMessage: (h) => {
      inn.handler = h;
    },
    onClose: (h) => {
      closeCb[who] = h;
    },
    close: () => {
      closed = true;
    },
  });
  const link = {
    client: mkConn(dirs.c2s, dirs.s2c, 'c'),
    server: mkConn(dirs.s2c, dirs.c2s, 's'),
    blackout(untilMs) {
      blackoutUntil = Math.max(blackoutUntil, untilMs);
    },
    stall(dir, untilMs) {
      dirs[dir].hold = Math.max(dirs[dir].hold, untilMs);
    },
    setLoss(l) {
      oneWayLoss = l > 0 ? 1 - Math.sqrt(1 - l) : 0;
    },
    pump(now) {
      for (const d of Object.values(dirs)) {
        while (d.queue.length > 0 && d.queue[0].at <= now) {
          const m = d.queue.shift();
          if (closed || now < blackoutUntil) continue;
          d.handler?.(m.data);
        }
      }
    },
  };
  return link;
}

// ---------- helpers ----------
function pct(v) {
  return `${(v * 100).toFixed(1)}%`;
}
function pad(s, w, right = false) {
  s = String(s);
  if (s.length >= w) return s;
  return right ? ' '.repeat(w - s.length) + s : s + ' '.repeat(w - s.length);
}

async function main() {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
  });

  let failed = false;
  const rows = [];
  try {
    const { createGameRoom } = await vite.ssrLoadModule('/server/room.ts');
    const { createNetMatchClient } = await vite.ssrLoadModule('/src/net/client.ts');
    const { MSG_C_JOIN, normalizeCommand } = await vite.ssrLoadModule('/src/net/protocol.ts');
    const { createScriptRunner } = await vite.ssrLoadModule('/src/game/scripts.ts');
    const { createAiController } = await vite.ssrLoadModule('/src/game/ai.ts');
    const { createWorld, step, hashWorld } = await vite.ssrLoadModule('/src/sim/world.ts');

    // Heuristic human driver for team games (targets nearest enemy or boss, casts, sometimes moves).
    function createHumanDriver(seed, opts = {}) {
      const rnd = makeRng(seed);
      let n = 0;
      return {
        nextCommands(world, id) {
          n += 1;
          if (world.phase !== 'fighting') return [];
          const me = world.fighters.find((f) => f.id === id);
          if (!me || me.state === 'dead' || me.state === 'respawnHidden') return [];
          const cmds = [];
          if (n % 20 !== 0) return cmds;
          let best = null;
          let bd = Infinity;
          if (opts.preferSmallBoss && Array.isArray(world.bosses)) {
            const enemySmall = world.bosses.find(
              (b) => b.teamId !== me.teamId && b.kind === 'small' && b.state !== 'dead' && b.hp > 0
            );
            if (enemySmall) {
              best = enemySmall;
              bd = Math.hypot(enemySmall.x - me.x, enemySmall.z - me.z);
            }
          }
          if (!best) {
            for (const f of world.fighters) {
              if (f.teamId === me.teamId || f.state === 'dead' || f.state === 'respawnHidden') continue;
              const d = Math.hypot(f.x - me.x, f.z - me.z);
              if (d < bd) {
                bd = d;
                best = f;
              }
            }
          }
          if (!best) return cmds;
          if (me.targetId !== best.id) cmds.push({ actor: id, type: 'target', targetId: best.id });
          if (me.hp < me.maxHp * 0.4 && me.hpPotionCd === 0 && me.hpPotions > 0) {
            cmds.push({ actor: id, type: 'potion', kind: 'hp' });
          }
          if (rnd() < 0.25 || (opts.preferSmallBoss && bd > 2.8)) {
            cmds.push({ actor: id, type: 'move', x: best.x + (rnd() - 0.5) * 1.5, z: best.z + (rnd() - 0.5) * 1.5 });
          } else if (me.cast === null && me.queuedSkillId === null) {
            cmds.push({ actor: id, type: 'skill', skillId: 'phongLoi' });
          }
          return cmds;
        },
      };
    }

    /**
     * Run one scenario in virtual time.
     * humans: [{ team, driver: () => runner }]
     */
    function runScenario(o) {
      const sim = { now: 0 };
      const clock = { now: () => sim.now };
      const room = createGameRoom({
        roomId: 'sim',
        size: o.size,
        seed: o.seed,
        rounds: o.rounds ?? 3,
        countdownTicks: 0,
        fillWaitMs: o.fillWaitMs ?? 300,
        clock,
        keepCommandLog: true,
        ...(o.botDifficulty ? { defaultBotDifficulty: o.botDifficulty } : {}),
      });
      const links = [];
      const clients = [];
      o.humans.forEach((h, i) => {
        const link = createLink(sim, o.net, o.seed * 31 + i * 7 + 1);
        links.push(link);
        let joined = false;
        link.server.onMessage((raw) => {
          if (joined) return;
          let msg;
          try {
            msg = JSON.parse(raw);
          } catch {
            return;
          }
          if (!Array.isArray(msg) || msg[0] !== MSG_C_JOIN) return;
          joined = true;
          room.addClient(link.server, { team: h.team, name: `P${i}`, noCountdown: true });
        });
        link.server.onClose(() => {});
        const client = createNetMatchClient(
          link.client,
          { roomId: 'sim', team: h.team, size: o.size, name: `P${i}`, noCountdown: true, rounds: o.rounds ?? 3 },
          clock
        );
        const runner = h.driver();
        clients.push({ client, runner, link });
      });

      const callbacksFor = (c) => ({
        produceLocalCommands: (w) => c.runner.nextCommands(w, c.client.localFighterId),
      });

      let nextFrame = 0;
      const totalMs = o.durationMs;
      const stalls = [...(o.stalls ?? [])];
      const freeze = o.freeze ?? null; // { everyMs, holdMs, fromMs }
      let frozenUntil = 0;
      let nextFreeze = freeze ? freeze.fromMs : Infinity;
      const run = (untilMs) => {
        while (sim.now < untilMs) {
          sim.now += STEP_MS;
          for (const l of links) l.pump(sim.now);
          if (freeze && sim.now >= nextFreeze) {
            frozenUntil = sim.now + freeze.holdMs;
            nextFreeze += freeze.everyMs;
            for (const c of clients) c.link.stall('c2s', frozenUntil);
          }
          if (sim.now >= frozenUntil) room.update(sim.now);
          for (const st of stalls) {
            if (!st.done && sim.now >= st.atMs) {
              st.done = true;
              for (const c of clients) c.link.stall(st.dir, sim.now + st.holdMs);
            }
          }
          if (sim.now >= nextFrame) {
            nextFrame += FRAME_MS;
            for (const c of clients) {
              c.client.stepPrediction(sim.now, callbacksFor(c), 3);
              o.onFrame?.(c, sim.now);
            }
          }
          if (room.stage === 'ended' && clients.every((c) => c.client.stage === 'ended')) break;
        }
      };
      run(totalMs);
      return { sim, room, clients, run };
    }

    // ---------- verification helpers ----------
    function replayLog(room, cfgSeed, fighters) {
      const cfg = room.getMatchConfig();
      const w = createWorld({ seed: cfgSeed, config: cfg, fighters });
      const log = room.getCommandLog();
      const counts = { kep: 0, kepLost: 0, kepRelease: 0, hit: 0 };
      const T = room.world.tick;
      for (let t = 0; t < T; t += 1) {
        const evs = step(w, log.get(t) ?? []);
        for (const e of evs) {
          if (e.type in counts && e.actor === 0) counts[e.type] += 1;
        }
      }
      return { counts, hash: hashWorld(w), tick: T };
    }

    function fightersOf(room) {
      return room.world.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, characterId: f.characterId, tier: f.tier }));
    }

    function clientFinalCheck(room, c) {
      const cw = c.client.confirmedWorld;
      if (!cw) return { ok: false, tick: -1, why: 'no world' };
      const T = cw.tick;
      const mine = c.client.getConfirmedHash(T);
      const srv = room.getHashAt(T);
      if (mine === undefined || srv === undefined) return { ok: false, tick: T, why: 'hash missing' };
      return { ok: mine === srv, tick: T, why: mine === srv ? '' : 'hash differs' };
    }

    // ---------- (a) 1v1 100+-30ms kẹp script ----------
    {
      const seeds = [7, 11, 23];
      const NET = { lagMs: 100, jitterMs: 30, loss: 0 };
      let onKep = 0;
      let offKep = 0;
      let onLost = 0;
      let offLost = 0;
      let rb = 0;
      let maxResim = 0;
      let desyncs = 0;
      let unrec = 0;
      let secs = 0;
      let rtt = 0;
      let kbDown = 0;
      let kbUp = 0;
      let hashOk = true;
      let replayOk = true;
      for (const seed of seeds) {
        const r = runScenario({
          size: 1,
          seed,
          net: NET,
          durationMs: 22_000,
          humans: [{ team: 0, driver: () => createScriptRunner('kep') }],
        });
        const room = r.room;
        // keep a bit longer to let the script finish, then finalize
        const T = room.world.tick;
        const rep = replayLog(room, seed, fightersOf(room));
        onKep += rep.counts.kep;
        onLost += rep.counts.kepLost;
        if (rep.hash !== room.getWorldHash()) replayOk = false;

        // Offline baseline with the same seed/config/script/AI
        const cfg = room.getMatchConfig();
        const fighters = fightersOf(room);
        const w = createWorld({ seed, config: cfg, fighters });
        const runner = createScriptRunner('kep');
        const ai = createAiController('normal', seed + 1 * 977, 1);
        for (let t = 0; t < T; t += 1) {
          const cmds = [...runner.nextCommands(w, 0), ...ai.nextCommands(w)].map(normalizeCommand);
          const evs = step(w, cmds);
          ai.observeEvents?.(evs);
          for (const e of evs) {
            if (e.actor === 0 && e.type === 'kep') offKep += 1;
            if (e.actor === 0 && e.type === 'kepLost') offLost += 1;
          }
        }

        const st = room.getStats();
        const cl = r.clients[0];
        const ds = cl.client.getDebugStats(r.sim.now);
        rb += ds.rollbackTotal;
        maxResim = Math.max(maxResim, st.maxResimTicks, ds.maxResimTicks);
        desyncs += ds.desyncCount;
        unrec += ds.unrecoveredDesyncs;
        const dur = r.sim.now / 1000;
        secs += dur;
        rtt += ds.rttMs;
        kbDown += ds.bytesInNormal / 1024 / dur;
        kbUp += ds.bytesOutTotal / 1024 / dur;
        const fc = clientFinalCheck(room, cl);
        if (!fc.ok) hashOk = false;
      }
      const ratio = offKep > 0 ? onKep / offKep : 0;
      const pass = ratio >= 0.95 && hashOk && replayOk && unrec === 0;
      if (!pass) failed = true;
      rows.push({
        name: '(a) 1v1 100±30ms kẹp',
        rtt: Math.round(rtt / seeds.length),
        kep: `${onKep}/${offKep}=${pct(ratio)} (lost ${onLost} vs ${offLost})`,
        rbps: (rb / secs).toFixed(2),
        maxResim,
        desync: `${desyncs} (unrec ${unrec}, final ${hashOk && replayOk ? 'ok' : 'BAD'})`,
        kbs: `${(kbDown / seeds.length).toFixed(2)}↓ ${(kbUp / seeds.length).toFixed(2)}↑`,
        pass,
      });
    }

    // ---------- (b) 5v5, 2 humans + 8 bots, 80±30ms, 1% loss, 3 minutes ----------
    {
      const r = runScenario({
        size: 5,
        seed: 9,
        rounds: 5,
        net: { lagMs: 80, jitterMs: 30, loss: 0.01 },
        durationMs: 180_000,
        humans: [
          { team: 0, driver: () => createHumanDriver(101) },
          { team: 1, driver: () => createHumanDriver(202) },
        ],
      });
      const room = r.room;
      // settle: no more loss for 3s so every client can converge, then compare
      const simDur = r.sim.now / 1000;
      for (const c of r.clients) c.link.setLoss(0);
      r.run(r.sim.now + 3000);
      const st = room.getStats();
      const stats = r.clients.map((c) => c.client.getDebugStats(r.sim.now));
      let hashOk = true;
      for (const c of r.clients) {
        if (!clientFinalCheck(room, c).ok) hashOk = false;
      }
      const rep = replayLog(room, 9, fightersOf(room));
      const replayOk = rep.hash === room.getWorldHash();
      const unrec = stats.reduce((a, s) => a + s.unrecoveredDesyncs, 0);
      const desyncs = stats.reduce((a, s) => a + s.desyncCount, 0);
      const lagTicks = Math.max(...r.clients.map((c) => room.world.tick - c.client.confirmedWorld.tick));
      const pass = hashOk && replayOk && unrec === 0 && room.world.tick >= 3000 && lagTicks < 90;
      if (!pass) failed = true;
      rows.push({
        name: `(b) 5v5 80±30ms 1% loss (${simDur.toFixed(0)}s, tick ${room.world.tick})`,
        rtt: Math.round(stats.reduce((a, s) => a + s.rttMs, 0) / stats.length),
        kep: '-',
        rbps: (stats.reduce((a, s) => a + s.rollbackTotal, 0) / stats.length / simDur).toFixed(2),
        maxResim: Math.max(st.maxResimTicks, ...stats.map((s) => s.maxResimTicks)),
        desync: `${desyncs} (unrec ${unrec}, final ${hashOk && replayOk ? 'ok' : 'BAD'}, srvHeal ${st.desyncHealCount})`,
        kbs: `${(stats.reduce((a, s) => a + s.bytesInNormal, 0) / stats.length / 1024 / simDur).toFixed(2)}↓ ${(stats.reduce((a, s) => a + s.bytesOutTotal, 0) / stats.length / 1024 / simDur).toFixed(2)}↑`,
        pass,
      });
    }

    // ---------- (c) 250ms + stalls: commands later than 12 ticks ----------
    {
      const seed = 5;
      const r = runScenario({
        size: 1,
        seed,
        net: { lagMs: 250, jitterMs: 40, loss: 0 },
        durationMs: 25_000,
        stalls: [
          { atMs: 4000, dir: 'c2s', holdMs: 500 },
          { atMs: 9000, dir: 'c2s', holdMs: 500 },
          { atMs: 14000, dir: 'c2s', holdMs: 500 },
        ],
        humans: [{ team: 0, driver: () => createScriptRunner('kep') }],
        // 15d: bots drink slower (normal 4/s, hard 7/s) so the kẹp script ends 3 rounds before tick 1500. 16w: F1 is one hit (no between-hit potions) so KOs come sooner -> 7 rounds.
        botDifficulty: 'hard',
        rounds: 7,
      });
      const room = r.room;
      // let in-flight traffic settle
      r.run(r.sim.now + 3000);
      const st = room.getStats();
      const ds = r.clients[0].client.getDebugStats(r.sim.now);
      const fc = clientFinalCheck(room, r.clients[0]);
      const rep = replayLog(room, seed, fightersOf(room));
      const replayOk = rep.hash === room.getWorldHash();
      const srvTick = room.world.tick;
      const gap = srvTick - r.clients[0].client.confirmedWorld.tick;
      const dur = r.sim.now / 1000;
      const pass =
        st.lateOverWindowCount > 0 && fc.ok && replayOk && ds.unrecoveredDesyncs === 0 && srvTick >= 1500 && gap < 90;
      if (!pass) failed = true;
      rows.push({
        name: `(c) 1v1 250ms +3 stalls (late>12: ${st.lateOverWindowCount}, rb ${st.rollbackCount})`,
        rtt: ds.rttMs,
        kep: `kep ${rep.counts.kep}`,
        rbps: (ds.rollbackTotal / dur).toFixed(2),
        maxResim: Math.max(st.maxResimTicks, ds.maxResimTicks),
        desync: `${ds.desyncCount} (unrec ${ds.unrecoveredDesyncs}, final ${fc.ok && replayOk ? 'ok' : 'BAD'})`,
        kbs: `${(ds.bytesInNormal / 1024 / dur).toFixed(2)}↓ ${(ds.bytesOutTotal / 1024 / dur).toFixed(2)}↑`,
        pass,
      });
    }

    const only = process.env.NET_SIM_ONLY ?? '';
    const extraLines = (globalThis.__extra = []);

    // ---------- (d) server stalls: 75±30ms, server freezes 300ms every 2s, 2v2 (2 humans + 2 bots) ----------
    if (only === '' || only.includes('d')) {
      const { createVisualActionClock } = await vite.ssrLoadModule('/src/game/visualActionClock.ts');
      const trackers = new Map();
      const m = { prevTick: new Map(), maxJump: 0, jumpFrames: 0, naivePops: 0, keptPops: 0, starts: 0, frames: 0, prevCast: new Map() };
      const r = runScenario({
        size: 2,
        seed: 13,
        rounds: 5,
        net: { lagMs: 75, jitterMs: 60, loss: 0 },
        durationMs: 90_000,
        freeze: { fromMs: 5000, everyMs: 2000, holdMs: 300 },
        humans: [
          { team: 0, driver: () => createHumanDriver(303) },
          { team: 1, driver: () => createHumanDriver(404) },
        ],
        onFrame(c, now) {
          const pw = c.client.predictedWorld;
          if (!pw || now < 4000) return;
          const id = c.client.localFighterId;
          const prev = m.prevTick.get(id);
          m.prevTick.set(id, pw.tick);
          if (prev !== undefined) {
            const jump = pw.tick - prev;
            if (jump > m.maxJump) m.maxJump = jump;
            if (jump > 2) m.jumpFrames += 1;
          }
          m.frames += 1;
          let tr = trackers.get(id);
          if (!tr) {
            tr = createVisualActionClock((_i, simTick, visualTick) => {
              m.starts += 1;
              if (simTick <= 20 && visualTick > 3) m.keptPops += 1;
            });
            trackers.set(id, tr);
          }
          for (const f of pw.fighters) {
            if (f.id === id) continue;
            const pc = m.prevCast.get(id * 100 + f.id) ?? null;
            const sk = f.cast ? f.cast.skillId : null;
            if (sk !== null && sk !== pc && f.cast.tick > 3 && f.cast.tick <= 20) m.naivePops += 1;
            m.prevCast.set(id * 100 + f.id, sk);
            tr.update(f.id, sk, f.cast ? f.cast.tick : 0, 1, true);
          }
        },
      });
      const room = r.room;
      for (const c of r.clients) c.link.setLoss(0);
      r.run(r.sim.now + 3000);
      const st = room.getStats();
      const stats = r.clients.map((c) => c.client.getDebugStats(r.sim.now));
      let hashOk = true;
      for (const c of r.clients) if (!clientFinalCheck(room, c).ok) hashOk = false;
      const rep = replayLog(room, 13, fightersOf(room));
      const replayOk = rep.hash === room.getWorldHash();
      const unrec = stats.reduce((a, s) => a + s.unrecoveredDesyncs, 0);
      const disconnects = r.clients.filter((c) => c.client.stage === 'error').length;
      const simDur = r.sim.now / 1000;
      const pass = hashOk && replayOk && unrec === 0 && disconnects === 0 && m.maxJump <= 2 && m.keptPops === 0 && room.world.tick >= 3000;
      if (!pass) failed = true;
      rows.push({
        name: `(d) 2v2 75±30ms, srv freeze 300ms/2s (${simDur.toFixed(0)}s, tick ${room.world.tick})`,
        rtt: Math.round(stats.reduce((a, s) => a + s.rttMs, 0) / stats.length),
        kep: '-',
        rbps: (stats.reduce((a, s) => a + s.rollbackTotal, 0) / stats.length / simDur).toFixed(2),
        maxResim: Math.max(st.maxResimTicks, ...stats.map((s) => s.maxResimTicks)),
        desync: `${stats.reduce((a, s) => a + s.desyncCount, 0)} (unrec ${unrec}, final ${hashOk && replayOk ? 'ok' : 'BAD'}, disc ${disconnects})`,
        kbs: `${(stats.reduce((a, s) => a + s.bytesInNormal, 0) / stats.length / 1024 / simDur).toFixed(2)}↓ ${(stats.reduce((a, s) => a + s.bytesOutTotal, 0) / stats.length / 1024 / simDur).toFixed(2)}↑`,
        pass,
      });
      extraLines.push(
        `(d) predicted-tick max jump/frame=${m.maxJump} (frames>2: ${m.jumpFrames}/${m.frames}); remote action starts=${m.starts}; ` +
          `naive mid-action pops (start>3 ticks in, N<=20)=${m.naivePops}; with start-preservation=${m.keptPops}`
      );
    }

    // ---------- (e) 8s full blackout for one client mid-match: auto-reconnect into the same match ----------
    if (only === '' || only.includes('e')) {
      const { createLobbyManager } = await vite.ssrLoadModule('/server/lobby.ts');
      const { createLobbyClient } = await vite.ssrLoadModule('/src/net/lobbyClient.ts');
      const sim = { now: 0 };
      const clock = { now: () => sim.now };
      const lobby = createLobbyManager({ clock });
      const NET = { lagMs: 75, jitterMs: 30, loss: 0 };
      const BLACKOUT_FROM = 20_000;
      const BLACKOUT_MS = 8000;
      let blackoutEnd = 0;
      const players = [0, 1].map((i) => ({
        i,
        nick: `E${i}`,
        token: undefined,
        lc: null,
        link: null,
        match: null,
        matchGen: 0,
        runner: createHumanDriver(500 + i),
        retryAt: -1,
        attempt: 0,
        reconnects: 0,
        stalls: 0,
        everMatch: false,
      }));
      const connectPlayer = (p) => {
        const link = createLink(sim, NET, 777 + p.i * 13 + p.attempt);
        if (sim.now < blackoutEnd && p.i === 0) link.blackout(blackoutEnd);
        lobby.connect(link.server);
        p.link = link;
        const lc = createLobbyClient({ url: 'sim', nickname: p.nick, token: p.token, connection: link.client, now: () => sim.now });
        p.lc = lc;
        lc.setHandlers({
          onHello: ({ token }) => {
            p.token = token;
            p.attempt = 0;
          },
          onMatch: (mc) => {
            p.match = mc;
            p.matchGen += 1;
            p.everMatch = true;
            if (mc.startInfo) mc.markLoaded();
            mc.onMatchStart(() => mc.markLoaded());
          },
          onStall: (s) => {
            if (s) p.stalls += 1;
          },
          onClose: () => {
            p.lc = null;
            p.match = null;
            p.reconnects += 1;
            p.retryAt = sim.now + Math.min(8000, 1500 * 1.4 ** p.attempt);
            p.attempt += 1;
          },
        });
      };
      for (const p of players) connectPlayer(p);
      let step = 0;
      let roomId = null;
      let blackoutDone = false;
      let preHashTick = -1;
      const END = 50_000;
      while (sim.now < END) {
        sim.now += STEP_MS;
        for (const p of players) p.link?.pump(sim.now);
        lobby.update(sim.now);
        if (!blackoutDone && sim.now >= BLACKOUT_FROM && players[0].match) {
          blackoutDone = true;
          blackoutEnd = sim.now + BLACKOUT_MS;
          players[0].link.blackout(blackoutEnd);
        }
        for (const p of players) {
          if (p.lc === null && p.retryAt >= 0 && sim.now >= p.retryAt) {
            p.retryAt = -1;
            if (sim.now < blackoutEnd && p.i === 0) {
              // network still down: the attempt fails fast, back off again
              p.retryAt = sim.now + Math.min(8000, 1500 * 1.4 ** p.attempt);
              p.attempt += 1;
            } else {
              connectPlayer(p);
            }
          }
        }
        if (step === 0 && sim.now > 200) {
          players[0].lc.createRoom('E', '', 1, 3);
          step = 1;
        } else if (step === 1 && players[0].lc.room) {
          roomId = players[0].lc.room.id;
          players[1].lc.joinRoom(roomId, '');
          step = 2;
        } else if (step === 2 && players[1].lc.room && players[0].lc.room) {
          players[0].lc.setReady(true);
          players[1].lc.setReady(true);
          step = 3;
        } else if (step === 3 && players[0].lc.room?.canStart) {
          players[0].lc.start();
          step = 4;
        }
        if (sim.now >= nextFrameE(sim.now)) {
          for (const p of players) {
            p.lc?.watchdogTick();
            if (p.match) {
              const c = p;
              p.match.stepPrediction(sim.now, { produceLocalCommands: (w) => c.runner.nextCommands(w, c.match.localFighterId) }, 3);
            }
          }
        }
      }
      function nextFrameE(now) {
        const f = Math.floor(now / FRAME_MS) * FRAME_MS;
        return Math.abs(now - f) < STEP_MS ? 0 : Infinity;
      }
      // settle
      const game = lobby.getGame(roomId);
      const p0 = players[0];
      const p1 = players[1];
      let hashOk = true;
      let why = '';
      for (const p of players) {
        const cw = p.match?.confirmedWorld;
        if (!cw || !game) {
          hashOk = false;
          why = 'no world';
          continue;
        }
        const mine = p.match.getConfirmedHash(cw.tick);
        const srv = game.getHashAt(cw.tick);
        if (mine === undefined || srv === undefined || mine !== srv) {
          hashOk = false;
          why = `hash ${mine} vs ${srv} @${cw.tick}`;
        }
      }
      const pass = hashOk && p0.reconnects >= 1 && p0.matchGen >= 2 && p1.reconnects === 0 && p0.stalls >= 1;
      if (!pass) failed = true;
      const gs = game?.getStats();
      rows.push({
        name: `(e) 8s blackout client0 (reconnects ${p0.reconnects}, rejoined matches ${p0.matchGen}, srv tick ${game?.world?.tick})`,
        rtt: p0.match ? p0.match.getDebugStats(sim.now).rttMs : 0,
        kep: '-',
        rbps: '-',
        maxResim: gs ? gs.maxResimTicks : 0,
        desync: `final ${hashOk ? 'ok' : 'BAD ' + why}`,
        kbs: '-',
        pass,
      });
      lobby.dispose();
      for (const p of players) p.lc?.dispose();
    }

    // ---------- (f) TLC 18v18: 3 humans (2 Blue, 1 Red) + 33 bots, 80±30ms, 1% loss, 8s blackout & reconnect ----------
    if (only === '' || only.includes('f')) {
      const { createLobbyManager } = await vite.ssrLoadModule('/server/lobby.ts');
      const { createLobbyClient } = await vite.ssrLoadModule('/src/net/lobbyClient.ts');
      const { MSG_S_SNAP } = await vite.ssrLoadModule('/src/net/protocol.ts');
      const sim = { now: 0 };
      const clock = { now: () => sim.now };
      const lobby = createLobbyManager({ clock, nextMatchSeed: () => 20261208 });
      const NET = { lagMs: 80, jitterMs: 30, loss: 0.01 };
      const BLACKOUT_FROM = 18_000;
      const BLACKOUT_MS = 8_000;
      let blackoutEnd = 0;
      let maxSnapBytes = 0;
      let snapBytesSum = 0;
      let snapBytesCnt = 0;

      const players = [
        { i: 0, nick: 'Xanh1', team: 0, char: 'thietThuong', preferSmallBoss: false },
        { i: 1, nick: 'Xanh2', team: 0, char: 'kiemKhach', preferSmallBoss: true },
        { i: 2, nick: 'Do1', team: 1, char: 'daoKhach', preferSmallBoss: false },
      ].map((cfg) => ({
        ...cfg,
        token: undefined,
        lc: null,
        link: null,
        match: null,
        matchGen: 0,
        runner: createHumanDriver(900 + cfg.i, { preferSmallBoss: cfg.preferSmallBoss }),
        retryAt: -1,
        attempt: 0,
        reconnects: 0,
      }));

      const connectPlayer = (p) => {
        const netCfg = p.matchGen > 0 ? NET : { ...NET, loss: 0 };
        const link = createLink(sim, netCfg, 1900 + p.i * 17 + p.attempt);
        if (sim.now < blackoutEnd && p.i === 0) link.blackout(blackoutEnd);
        if (p.i === 1) {
          const origSrvSend = link.server.send;
          link.server.send = (data) => {
            if (typeof data === 'string' && data.startsWith(`[${MSG_S_SNAP},`)) {
              snapBytesSum += data.length;
              snapBytesCnt += 1;
              if (data.length > maxSnapBytes) maxSnapBytes = data.length;
            }
            origSrvSend(data);
          };
        }
        lobby.connect(link.server);
        p.link = link;
        const lc = createLobbyClient({
          url: 'sim',
          nickname: p.nick,
          token: p.token,
          connection: link.client,
          now: () => sim.now,
        });
        p.lc = lc;
        lc.setHandlers({
          onHello: ({ token }) => {
            p.token = token;
            p.attempt = 0;
          },
          onMatch: (mc) => {
            p.match = mc;
            p.matchGen += 1;
            if (mc.startInfo) mc.markLoaded();
            mc.onMatchStart(() => mc.markLoaded());
          },
          onError: (code, msg) => {
            extraLines.push(`(f) lobby err ${p.nick}: ${code} ${msg}`);
          },
          onClose: () => {
            p.lc = null;
            p.match = null;
            p.reconnects += 1;
            p.retryAt = sim.now + Math.min(8000, 1500 * 1.4 ** p.attempt);
            p.attempt += 1;
          },
        });
      };

      for (const p of players) connectPlayer(p);

      let stepState = 0;
      let roomId = null;
      let switchedTeams = false;
      let readySent = false;
      let lossArmed = false;
      let blackoutDone = false;
      let bossCombatSeen = false;
      let nextFrame = 0;
      const END = 48_000;
      while (sim.now < END) {
        sim.now += STEP_MS;
        for (const p of players) p.link?.pump(sim.now);
        lobby.update(sim.now);

        if (!blackoutDone && sim.now >= BLACKOUT_FROM && players[0].match?.confirmedWorld?.tick > 700) {
          blackoutDone = true;
          blackoutEnd = sim.now + BLACKOUT_MS;
          players[0].link.blackout(blackoutEnd);
        }

        for (const p of players) {
          if (p.lc === null && p.retryAt >= 0 && sim.now >= p.retryAt) {
            p.retryAt = -1;
            if (sim.now < blackoutEnd && p.i === 0) {
              p.retryAt = sim.now + Math.min(8000, 1500 * 1.4 ** p.attempt);
              p.attempt += 1;
            } else {
              connectPlayer(p);
            }
          }
        }

        if (stepState === 0 && sim.now > 200) {
          players[0].lc.createRoom('TLC Test', '', 18, 1, 'theLucChien');
          stepState = 1;
        } else if (stepState === 1 && players[0].lc.room) {
          roomId = players[0].lc.room.id;
          players[1].lc.joinRoom(roomId, '');
          players[2].lc.joinRoom(roomId, '');
          stepState = 2;
        } else if (stepState === 2 && players.every((p) => p.lc?.room)) {
          if (!switchedTeams) {
            switchedTeams = true;
            for (const p of players) {
              const mySlot = p.lc.room.slots[p.lc.room.mySlot];
              if (mySlot && mySlot.team !== p.team) p.lc.switchTeam(p.team);
            }
          }
          if (!readySent && players.every((p) => p.lc.room.slots[p.lc.room.mySlot]?.team === p.team)) {
            readySent = true;
            for (const p of players) {
              p.lc.setCharacter(p.lc.room.mySlot, p.char);
              p.lc.setReady(true);
            }
            stepState = 3;
          }
        } else if (stepState === 3 && players[0].lc.room?.canStart) {
          players[0].lc.start();
          stepState = 4;
        } else if (!lossArmed && stepState === 4 && players.every((p) => p.match?.startInfo)) {
          lossArmed = true;
          for (const p of players) p.link?.setLoss(NET.loss);
        }

        if (sim.now >= nextFrame) {
          nextFrame += FRAME_MS;
          for (const p of players) {
            p.lc?.watchdogTick();
            if (p.match) {
              const c = p;
              p.match.stepPrediction(
                sim.now,
                { produceLocalCommands: (w) => c.runner.nextCommands(w, c.match.localFighterId) },
                8
              );
            }
          }
          if (!bossCombatSeen && roomId) {
            const g = lobby.getGame(roomId);
            if (g?.world?.bosses?.some((b) => b.hp < b.maxHp || b.targetId !== null || b.streakElapsed > 0)) {
              bossCombatSeen = true;
            }
          }
        }
      }

      // Settle loss for 3s to verify convergence
      for (const p of players) p.link?.setLoss(0);
      const settleEnd = sim.now + 3000;
      while (sim.now < settleEnd) {
        sim.now += STEP_MS;
        for (const p of players) p.link?.pump(sim.now);
        lobby.update(sim.now);
        if (sim.now >= nextFrame) {
          nextFrame += FRAME_MS;
          for (const p of players) {
            p.lc?.watchdogTick();
            if (p.match) {
              const c = p;
              p.match.stepPrediction(
                sim.now,
                { produceLocalCommands: (w) => c.runner.nextCommands(w, c.match.localFighterId) },
                8
              );
            }
          }
          if (!bossCombatSeen && roomId) {
            const g = lobby.getGame(roomId);
            if (g?.world?.bosses?.some((b) => b.hp < b.maxHp || b.targetId !== null || b.streakElapsed > 0)) {
              bossCombatSeen = true;
            }
          }
        }
      }

      const game = lobby.getGame(roomId);
      const gs = game?.getStats();
      const srvTick = game?.world?.tick ?? 0;
      const fighterCount = game?.world?.fighters.length ?? 0;
      const bossCount = game?.world?.bosses?.length ?? 0;
      let hashOk = true;
      let why = '';
      for (const p of players) {
        const cw = p.match?.confirmedWorld;
        if (!cw || !game) {
          hashOk = false;
          why = `no world for ${p.nick}`;
          continue;
        }
        const mine = p.match.getConfirmedHash(cw.tick);
        const srv = game.getHashAt(cw.tick);
        if (mine === undefined || srv === undefined || mine !== srv) {
          hashOk = false;
          why = `${p.nick} hash ${mine} vs ${srv} @${cw.tick}`;
        }
      }
      const stats12 = players.slice(1).map((p) => p.match.getDebugStats(sim.now));
      const unrec = players.reduce((a, p) => a + (p.match?.getDebugStats(sim.now).unrecoveredDesyncs ?? 1), 0);
      const desyncs = players.reduce((a, p) => a + (p.match?.getDebugStats(sim.now).desyncCount ?? 0), 0);
      const dur = sim.now / 1000;
      const avgRtt = Math.round(stats12.reduce((a, s) => a + s.rttMs, 0) / stats12.length);
      const avgKbsDown = (stats12.reduce((a, s) => a + s.bytesInNormal, 0) / stats12.length / 1024 / dur).toFixed(2);
      const avgKbsUp = (stats12.reduce((a, s) => a + s.bytesOutTotal, 0) / stats12.length / 1024 / dur).toFixed(2);
      const avgRb = (stats12.reduce((a, s) => a + s.rollbackTotal, 0) / stats12.length / dur).toFixed(2);
      const maxResim = Math.max(gs?.maxResimTicks ?? 0, ...stats12.map((s) => s.maxResimTicks));
      const p0 = players[0];
      const pass =
        hashOk &&
        fighterCount === 36 &&
        bossCount === 4 &&
        bossCombatSeen &&
        maxSnapBytes < 16384 &&
        srvTick >= 1500 &&
        unrec === 0 &&
        p0.reconnects >= 1 &&
        p0.matchGen >= 2;
      if (!pass) failed = true;
      rows.push({
        name: `(f) TLC 18v18 + 4 bosses 80±30ms 1% loss (tick ${srvTick})`,
        rtt: avgRtt,
        kep: '-',
        rbps: avgRb,
        maxResim,
        desync: `${desyncs} (unrec ${unrec}, final ${hashOk ? 'ok' : 'BAD ' + why})`,
        kbs: `${avgKbsDown}↓ ${avgKbsUp}↑`,
        pass,
      });
      const avgSnap = snapBytesCnt > 0 ? Math.round(snapBytesSum / snapBytesCnt) : 0;
      extraLines.push(
        `(f) TLC 18v18+4boss snapshots: count=${snapBytesCnt}, avg=${avgSnap}B, max=${maxSnapBytes}B (<16384B); bossCombat=${bossCombatSeen}; p0 reconnects=${p0.reconnects}, matches=${p0.matchGen}`
      );
      lobby.dispose();
      for (const p of players) p.lc?.dispose();
    }

    // ---------- (g) TLC N=3 (2 humans + 4 bots + 4 bosses), switch mode/size in room, 80±30ms 1% loss ----------
    if (only === '' || only.includes('g')) {
      const { createLobbyManager } = await vite.ssrLoadModule('/server/lobby.ts');
      const { createLobbyClient } = await vite.ssrLoadModule('/src/net/lobbyClient.ts');
      const sim = { now: 0 };
      const clock = { now: () => sim.now };
      const lobby = createLobbyManager({ clock, nextMatchSeed: () => 20261603 });
      const NET = { lagMs: 80, jitterMs: 30, loss: 0.01 };

      const players = [
        { i: 0, nick: 'SmallB', team: 0, char: 'thietThuong' },
        { i: 1, nick: 'SmallR', team: 1, char: 'daiPhu' },
      ].map((cfg) => ({
        ...cfg,
        lc: null,
        link: null,
        match: null,
        runner: createHumanDriver(1600 + cfg.i),
      }));

      for (const p of players) {
        const link = createLink(sim, { ...NET, loss: 0 }, 2600 + p.i * 19);
        lobby.connect(link.server);
        p.link = link;
        const lc = createLobbyClient({
          url: 'sim',
          nickname: p.nick,
          connection: link.client,
          now: () => sim.now,
        });
        p.lc = lc;
        lc.setHandlers({
          onMatch: (mc) => {
            p.match = mc;
            if (mc.startInfo) mc.markLoaded();
            mc.onMatchStart(() => mc.markLoaded());
          },
        });
      }

      let phase = 0;
      let roomId = null;
      let nextFrame = 0;
      const END = 22_000;
      while (sim.now < END) {
        sim.now += STEP_MS;
        for (const p of players) p.link.pump(sim.now);
        lobby.update(sim.now);

        if (phase === 0 && sim.now > 200) {
          players[0].lc.createRoom('TLC N=3', '', 5, 3, 'loiDai');
          phase = 1;
        } else if (phase === 1 && players[0].lc.room) {
          roomId = players[0].lc.room.id;
          players[1].lc.joinRoom(roomId, '');
          phase = 2;
        } else if (phase === 2 && players.every((p) => p.lc.room)) {
          players[0].lc.setRoomMode('theLucChien', 3);
          phase = 3;
        } else if (phase === 3 && players.every((p) => p.lc.room?.mode === 'theLucChien' && p.lc.room?.size === 3)) {
          for (const p of players) {
            p.lc.setCharacter(p.lc.room.mySlot, p.char);
            p.lc.setReady(true);
          }
          phase = 4;
        } else if (phase === 4 && players[0].lc.room?.canStart) {
          players[0].lc.start();
          phase = 5;
        } else if (phase === 5 && players.every((p) => p.match?.startInfo)) {
          for (const p of players) p.link.setLoss(NET.loss);
          phase = 6;
        }

        if (sim.now >= nextFrame) {
          nextFrame += FRAME_MS;
          for (const p of players) {
            if (p.match) {
              p.match.stepPrediction(
                sim.now,
                { produceLocalCommands: (w) => p.runner.nextCommands(w, p.match.localFighterId) },
                8
              );
            }
          }
        }
      }

      for (const p of players) p.link.setLoss(0);
      const settleEnd = sim.now + 3000;
      while (sim.now < settleEnd) {
        sim.now += STEP_MS;
        for (const p of players) p.link.pump(sim.now);
        lobby.update(sim.now);
        if (sim.now >= nextFrame) {
          nextFrame += FRAME_MS;
          for (const p of players) {
            if (p.match) {
              p.match.stepPrediction(
                sim.now,
                { produceLocalCommands: (w) => p.runner.nextCommands(w, p.match.localFighterId) },
                8
              );
            }
          }
        }
      }

      const game = lobby.getGame(roomId);
      const gs = game?.getStats();
      const srvTick = game?.world?.tick ?? 0;
      const fighterCount = game?.world?.fighters.length ?? 0;
      const bossCount = game?.world?.bosses?.length ?? 0;
      let hashOk = true;
      let why = '';
      for (const p of players) {
        const cw = p.match?.confirmedWorld;
        if (!cw || !game) {
          hashOk = false;
          why = `no world for ${p.nick}`;
          continue;
        }
        const mine = p.match.getConfirmedHash(cw.tick);
        const srv = game.getHashAt(cw.tick);
        if (mine === undefined || srv === undefined || mine !== srv) {
          hashOk = false;
          why = `${p.nick} hash ${mine} vs ${srv} @${cw.tick}`;
        }
      }
      const stats = players.map((p) => p.match.getDebugStats(sim.now));
      const unrec = stats.reduce((a, s) => a + s.unrecoveredDesyncs, 0);
      const desyncs = stats.reduce((a, s) => a + s.desyncCount, 0);
      const dur = sim.now / 1000;
      const pass = hashOk && fighterCount === 6 && bossCount === 4 && srvTick >= 1000 && unrec === 0;
      if (!pass) failed = true;
      rows.push({
        name: `(g) TLC N=3 + 4 bosses 80±30ms 1% loss (tick ${srvTick})`,
        rtt: Math.round(stats.reduce((a, s) => a + s.rttMs, 0) / stats.length),
        kep: '-',
        rbps: (stats.reduce((a, s) => a + s.rollbackTotal, 0) / stats.length / dur).toFixed(2),
        maxResim: Math.max(gs?.maxResimTicks ?? 0, ...stats.map((s) => s.maxResimTicks)),
        desync: `${desyncs} (unrec ${unrec}, final ${hashOk ? 'ok' : 'BAD ' + why})`,
        kbs: `${(stats.reduce((a, s) => a + s.bytesInNormal, 0) / stats.length / 1024 / dur).toFixed(2)}↓ ${(stats.reduce((a, s) => a + s.bytesOutTotal, 0) / stats.length / 1024 / dur).toFixed(2)}↑`,
        pass,
      });
      lobby.dispose();
      for (const p of players) p.lc?.dispose();
    }

    // ---------- (h) Tam Lộ 5v5: 4 humans + 6 bots, 80±30ms, 1% loss, 8s blackout & reconnect (AI pilots meanwhile) ----------
    if (only === '' || only.includes('h')) {
      const { createLobbyManager } = await vite.ssrLoadModule('/server/lobby.ts');
      const { createLobbyClient } = await vite.ssrLoadModule('/src/net/lobbyClient.ts');
      const sim = { now: 0 };
      const clock = { now: () => sim.now };
      const lobby = createLobbyManager({ clock, nextMatchSeed: () => 20261222 });
      const NET = { lagMs: 80, jitterMs: 30, loss: 0.01 };
      const cost = { server: 0, serverMax: 0, client: 0, clientMax: 0, frames: 0 };

      /** Walks its lane, buys, hits the nearest enemy hero / minion, plants wards. */
      const createLaneDriver = (seed, laneZ) => {
        const rnd = makeRng(seed);
        let n = 0;
        let bought = false;
        return (w, id) => {
          n += 1;
          const me = w.fighters.find((f) => f.id === id);
          if (!me || w.phase !== 'fighting' || me.hp <= 0) return [];
          if (!bought) {
            bought = true;
            // two identical buys in one tick: server and clients must keep the same list
            return [
              { actor: id, type: 'buy', itemId: 'binhKimSang' },
              { actor: id, type: 'buy', itemId: 'binhKimSang' },
              { actor: id, type: 'buy', itemId: 'matCanh' },
            ];
          }
          if (n % 24 !== 0) return [];
          let best = null;
          let bd = 12;
          for (const e of [...w.fighters, ...w.minions]) {
            if (e.teamId === me.teamId || e.hp <= 0) continue;
            const d = Math.hypot(e.x - me.x, e.z - me.z);
            if (d < bd) {
              bd = d;
              best = e;
            }
          }
          if (!best) {
            return [{ actor: id, type: 'move', x: (rnd() - 0.5) * 6, z: laneZ + (rnd() - 0.5) * 6 }];
          }
          const cmds = [];
          if (me.targetId !== best.id) cmds.push({ actor: id, type: 'target', targetId: best.id });
          else if (rnd() < 0.4) cmds.push({ actor: id, type: 'skill', skillId: 'phongLoi' });
          else if (rnd() < 0.2) cmds.push({ actor: id, type: 'move', x: me.x + (rnd() - 0.5) * 4, z: me.z + (rnd() - 0.5) * 4 });
          if (rnd() < 0.1) cmds.push({ actor: id, type: 'placeWard', x: me.x + 1, z: me.z + 1 });
          return cmds;
        };
      };

      const players = [
        { nick: 'Xanh1', team: 0, char: 'thietThuong' },
        { nick: 'Xanh2', team: 0, char: 'kiemKhach' },
        { nick: 'Do1', team: 1, char: 'cungThu' },
        { nick: 'Do2', team: 1, char: 'daoKhach' },
      ].map((cfg, i) => ({
        ...cfg, i, token: undefined, lc: null, link: null, match: null, matchGen: 0,
        drive: createLaneDriver(700 + i, i % 2 === 0 ? 0 : 4), retryAt: -1, reconnects: 0,
      }));
      let blackoutEnd = 0;
      const connectPlayer = (p) => {
        const link = createLink(sim, p.matchGen > 0 ? NET : { ...NET, loss: 0 }, 3100 + p.i * 23 + p.reconnects);
        lobby.connect(link.server);
        p.link = link;
        const lc = createLobbyClient({ url: 'sim', nickname: p.nick, token: p.token, connection: link.client, now: () => sim.now });
        p.lc = lc;
        lc.setHandlers({
          onHello: ({ token }) => { p.token = token; },
          onMatch: (mc) => {
            p.match = mc;
            p.matchGen += 1;
            if (mc.startInfo) mc.markLoaded();
            mc.onMatchStart(() => mc.markLoaded());
          },
          onError: (code, msg) => extraLines.push(`(h) lobby err ${p.nick}: ${code} ${msg}`),
          onClose: () => {
            p.lc = null;
            p.match = null;
            p.reconnects += 1;
            p.retryAt = Math.max(blackoutEnd, sim.now + 1500);
          },
        });
      };
      for (const p of players) connectPlayer(p);

      let st = 0;
      let roomId = null;
      let nextFrame = 0;
      let blackoutDone = false;
      let awayFrom = null;
      let awayMoved = 0;
      const END = 62_000;
      const advance = (untilMs) => {
        while (sim.now < untilMs) {
          sim.now += STEP_MS;
          for (const p of players) p.link?.pump(sim.now);
          const s0 = performance.now();
          lobby.update(sim.now);
          const sd = performance.now() - s0;
          cost.server += sd;
          cost.serverMax = Math.max(cost.serverMax, sd);
          for (const p of players) {
            if (p.lc === null && p.retryAt >= 0 && sim.now >= p.retryAt) {
              p.retryAt = -1;
              connectPlayer(p);
            }
          }
          const p0 = players[0];
          if (st === 0 && sim.now > 200) { p0.lc.createRoom('Tam Lo', '', 5, 1, 'tamLo'); st = 1; }
          else if (st === 1 && p0.lc.room) {
            roomId = p0.lc.room.id;
            for (const p of players.slice(1)) p.lc.joinRoom(roomId, '');
            st = 2;
          } else if (st === 2 && players.every((p) => p.lc?.room)) {
            for (const p of players) if (p.lc.room.slots[p.lc.room.mySlot].team !== p.team) p.lc.switchTeam(p.team);
            st = 3;
          } else if (st === 3 && players.every((p) => p.lc.room.slots[p.lc.room.mySlot]?.team === p.team)) {
            for (const p of players) { p.lc.setCharacter(p.lc.room.mySlot, p.char); p.lc.setReady(true); }
            st = 4;
          } else if (st === 4 && p0.lc.room?.canStart) { p0.lc.start(); st = 5; }
          else if (st === 5 && players.every((p) => p.match?.startInfo)) {
            for (const p of players) p.link.setLoss(NET.loss);
            st = 6;
          }
          const w = roomId ? lobby.getGame(roomId)?.world : null;
          if (!blackoutDone && w && w.tick > 1300) {
            blackoutDone = true;
            blackoutEnd = sim.now + 8000;
            p0.link.blackout(blackoutEnd);
          }
          if (blackoutDone && p0.lc === null && w) {
            const f = w.fighters.find((x) => x.name === p0.nick);
            if (awayFrom) awayMoved += Math.hypot(f.x - awayFrom.x, f.z - awayFrom.z);
            awayFrom = { x: f.x, z: f.z };
          }
          if (sim.now >= nextFrame) {
            nextFrame += FRAME_MS;
            for (const p of players) {
              p.lc?.watchdogTick();
              if (!p.match) continue;
              const c0 = performance.now();
              p.match.stepPrediction(sim.now, { produceLocalCommands: (pw) => p.drive(pw, p.match.localFighterId) }, 8);
              const cd = performance.now() - c0;
              cost.client += cd;
              cost.clientMax = Math.max(cost.clientMax, cd);
              cost.frames += 1;
            }
          }
        }
      };
      advance(END);
      for (const p of players) p.link?.setLoss(0);
      advance(END + 3000);

      const game = lobby.getGame(roomId);
      const w = game?.world;
      let why = '';
      for (const p of players) {
        const cw = p.match?.confirmedWorld;
        const mine = cw ? p.match.getConfirmedHash(cw.tick) : undefined;
        const srv = cw ? game?.getHashAt(cw.tick) : undefined;
        if (mine === undefined || mine !== srv) why += `${p.nick} ${mine} vs ${srv} `;
      }
      const stats = players.filter((p) => p.match).map((p) => p.match.getDebugStats(sim.now));
      const unrec = stats.reduce((a, s) => a + s.unrecoveredDesyncs, 0);
      const desyncs = stats.reduce((a, s) => a + s.desyncCount, 0);
      const dur = sim.now / 1000;
      const pass =
        why === '' && stats.length === 4 && unrec === 0 && desyncs === 0 && w?.config.mode === 'tamLo' &&
        w.fighters.length === 10 && w.minions.length > 0 && w.tick >= 3000 &&
        players[0].reconnects >= 1 && players[0].matchGen >= 2 && awayMoved > 0.5; // it may stand and fight; tamLoOnline.test.ts checks the long walk
      if (!pass) failed = true;
      rows.push({
        name: `(h) Tam Lộ 4 người + 6 máy 80±30ms 1% loss (tick ${w?.tick ?? 0})`,
        rtt: Math.round(stats.reduce((a, s) => a + s.rttMs, 0) / Math.max(1, stats.length)),
        kep: '-',
        rbps: (stats.reduce((a, s) => a + s.rollbackTotal, 0) / Math.max(1, stats.length) / dur).toFixed(2),
        maxResim: Math.max(game?.getStats().maxResimTicks ?? 0, ...stats.map((s) => s.maxResimTicks)),
        desync: `${desyncs} (unrec ${unrec}, final ${why === '' ? 'ok' : 'BAD ' + why})`,
        kbs: `${(stats.reduce((a, s) => a + s.totalKbps, 0) / Math.max(1, stats.length)).toFixed(2)}↓`,
        pass,
      });
      extraLines.push(
        `(h) server ${(cost.server / Math.max(1, w?.tick ?? 1)).toFixed(2)}ms/tick (max ${cost.serverMax.toFixed(0)}), client ${(cost.client / Math.max(1, cost.frames)).toFixed(2)}ms/frame (max ${cost.clientMax.toFixed(0)}); p0 reconnects=${players[0].reconnects}, AI moved the absent hero ${awayMoved.toFixed(1)}m; minions=${w?.minions.length}`
      );
      lobby.dispose();
      for (const p of players) p.lc?.dispose();
    }
  } finally {
    await vite.close();
  }

  console.log('');
  console.log(
    `${pad('Kịch bản', 62)} ${pad('RTT', 5, true)}  ${pad('Kẹp online/offline', 40)} ${pad('rb/s', 6, true)} ${pad('resim', 6, true)}  ${pad('Desync', 44)} ${pad('KB/s', 14)} KQ`
  );
  for (const r of rows) {
    console.log(
      `${pad(r.name, 62)} ${pad(r.rtt, 5, true)}  ${pad(r.kep, 40)} ${pad(r.rbps, 6, true)} ${pad(r.maxResim, 6, true)}  ${pad(r.desync, 44)} ${pad(r.kbs, 14)} ${r.pass ? 'PASS' : 'FAIL'}`
    );
  }
  for (const l of globalThis.__extra ?? []) console.log(l);
  console.log('');
  console.log(failed ? 'NET-SIM: FAIL' : 'NET-SIM: PASS');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
