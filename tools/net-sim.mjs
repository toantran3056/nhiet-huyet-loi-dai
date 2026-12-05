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
  const push = (d, data) => {
    if (closed) return;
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

    // Heuristic human driver for team games (targets nearest enemy, casts, sometimes moves).
    function createHumanDriver(seed) {
      const rnd = makeRng(seed);
      let n = 0;
      return {
        nextCommands(world, id) {
          n += 1;
          if (world.phase !== 'fighting') return [];
          const me = world.fighters.find((f) => f.id === id);
          if (!me || me.state === 'dead') return [];
          const cmds = [];
          if (n % 20 !== 0) return cmds;
          let best = null;
          let bd = Infinity;
          for (const f of world.fighters) {
            if (f.teamId === me.teamId || f.state === 'dead') continue;
            const d = Math.hypot(f.x - me.x, f.z - me.z);
            if (d < bd) {
              bd = d;
              best = f;
            }
          }
          if (!best) return cmds;
          if (me.targetId !== best.id) cmds.push({ actor: id, type: 'target', targetId: best.id });
          if (me.hp < me.maxHp * 0.4 && me.hpPotionCd === 0 && me.hpPotions > 0) {
            cmds.push({ actor: id, type: 'potion', kind: 'hp' });
          }
          if (rnd() < 0.25) {
            cmds.push({ actor: id, type: 'move', x: best.x + (rnd() - 0.5) * 3, z: best.z + (rnd() - 0.5) * 3 });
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
      const run = (untilMs) => {
        while (sim.now < untilMs) {
          sim.now += STEP_MS;
          for (const l of links) l.pump(sim.now);
          room.update(sim.now);
          for (const st of stalls) {
            if (!st.done && sim.now >= st.atMs) {
              st.done = true;
              for (const c of clients) c.link.stall(st.dir, sim.now + st.holdMs);
            }
          }
          if (sim.now >= nextFrame) {
            nextFrame += FRAME_MS;
            for (const c of clients) c.client.stepPrediction(sim.now, callbacksFor(c), 3);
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
      return room.world.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name }));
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
  console.log('');
  console.log(failed ? 'NET-SIM: FAIL' : 'NET-SIM: PASS');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
