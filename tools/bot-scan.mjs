// 100: plays hard-bots-only Tam Lo matches without rendering and lists silly behaviour (not win rates, not match length).
//   npx rolldown tools/bot-scan.mjs --file .agbridge/bot-scan.out.mjs --platform node
//   node .agbridge/bot-scan.out.mjs <firstSeed> <matches> <minutes> [outFile]
// Look at incidents: node .agbridge/bot-scan.out.mjs look <seed> <t>:<id>[+otherId...] ... prints those heroes' last 10s.
// Writes one JSON line per incident; `seed` + `t` say where to look again.
import { appendFileSync } from 'node:fs';
import { createTamLoWorld, isFighterActive, recomputeTamLoVision, step } from '../src/sim/index.ts';
import { TAM_LO_FOUNTAINS, TAM_LO_TICKS_PER_REAL_SEC as TPS } from '../src/sim/tamLo/mapConfig.ts';
import { createAiController } from '../src/game/ai.ts';
import { runAiBatch } from '../src/game/aiBatch.ts';
import { buildTamLoMatchRoster } from '../src/game/tamLoRoster.ts';
import { createSituationRecorder } from '../src/game/situationReport.ts';
import { tamLoSpamF1Wait } from '../src/game/aiTamLo.ts';

const [first = '1', count = '1', minutes = '10', outFile = '.agbridge/scan.jsonl'] = process.argv.slice(2);
const SAMPLE = 6;
const WIN = Math.round((6 * TPS) / SAMPLE);
const d2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function scan(seed, looks = []) {
  const w = createTamLoWorld({ seed, roster: buildTamLoMatchRoster([], seed, 'hard') });
  const ais = w.fighters.map((f) => ({ id: f.id, ctrl: createAiController('hard', seed + f.id * 977, f.id) }));
  const st = new Map(w.fighters.map((f) => [f.id, { ring: [], hits: [], cancels: [], last: {}, cross: [], inside: false, taken: [] }]));
  const byId = new Map(ais.map((a) => [a.id, a.ctrl]));
  recomputeTamLoVision(w);
  let n = 0;
  const rec = looks.length > 0 ? createSituationRecorder(ais) : null;
  const report = (kind, f, extra = {}) => {
    const s = st.get(f.id);
    if (w.tick - (s.last[kind] ?? -1e9) < 15 * TPS) return;
    s.last[kind] = w.tick;
    n += 1;
    const why = {};
    for (const r of s.ring) why[r.why] = (why[r.why] ?? 0) + 1;
    const near = w.fighters.filter((o) => o.id !== f.id && isFighterActive(o) && d2(o, f) < 14);
    appendFileSync(outFile, JSON.stringify({
      kind, seed, t: +(w.tick / TPS).toFixed(3), id: f.id, hero: f.characterId, lv: f.level, hp: Math.round((100 * f.hp) / f.maxHp),
      pos: [Math.round(f.x), Math.round(f.z)],
      why: Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} x${v}`),
      near: near.map((o) => `${o.teamId === f.teamId ? '+' : '-'}${o.characterId}#${o.id} ${Math.round((100 * o.hp) / o.maxHp)}% ${d2(o, f).toFixed(0)}m`),
      ...extra,
    }) + '\n');
  };

  for (let t = 0; t < (rec ? 1e9 : Number(minutes) * 60 * TPS) && w.phase !== 'matchEnd'; t += 1) {
    const cmds = [];
    if (w.phase === 'fighting') {
      runAiBatch(w, () => {
        for (const a of ais) {
          const f = w.fighters.find((x) => x.id === a.id);
          if (f.state === 'dead' || f.state === 'respawnHidden') continue;
          const c = a.ctrl.nextCommands(w);
          cmds.push(...c);
          if ((f.characterId === 'cungThu' || f.characterId === 'thietThuong') && tamLoSpamF1Wait(f) === 0 &&
            // a running hero taps one basic attack on purpose: F1 would hold it in place
            a.ctrl.getHardDebug?.().regime !== 'survive' &&
            c.some((x) => x.type === 'skill' && x.skillId === 'normal')) report('basic_attack', f);
        }
      });
    }
    if (rec) {
      rec.record(w, cmds);
      for (const k of looks.filter((l) => l.tick === w.tick)) {
        const text = rec.report(w, seed);
        const [head, hist] = text.split(/-- \d+ GIAY TRUOC.*\n/);
        console.log(`\n##### seed ${seed} t=${w.tick / TPS}`);
        const c = w.fighters.find((f) => f.id === k.ids[0]);
        console.log(head.split('\n').filter((l) => /^#\d+ [XD] \w+ (hard|superHard)/.test(l) && k.ids.some((id) => l.startsWith(`#${id} `))).join('\n'));
        console.log('towers', w.structures.filter((s) => s.hp > 0 && d2(s, c) < 28).map((s) => `${s.teamId === 0 ? 'X' : 'D'}${s.structureKind}@${s.x},${s.z}`).join(' '));
        for (const team of [0, 1]) console.log('minions', team === 0 ? 'X' : 'D', w.minions.filter((m) => m.teamId === team && m.hp > 0 && d2(m, c) < 20).map((m) => `${m.x.toFixed(0)},${m.z.toFixed(0)}`).join(' '));
        for (const part of hist.split(/\n(?=#\d+ [XD])/)) {
          if (!k.ids.some((id) => part.startsWith(`#${id} `))) continue;
          console.log(part.split('\n').filter((l) => !/^-(1[0-9]|20)/.test(l)).join('\n'));
        }
      }
      if (w.tick > Math.max(...looks.map((l) => l.tick))) return 0;
    }
    const ev = step(w, cmds);
    for (const a of ais) a.ctrl.observeEvents?.(ev);
    for (const e of ev) {
      if (e.type === 'hit') {
        st.get(e.actor)?.hits.push(w.tick);
        st.get(e.targetId)?.taken.push(w.tick);
      } else if (e.type === 'cancel') st.get(e.actor)?.cancels.push(w.tick);
    }
    if (t % SAMPLE !== 0 || w.phase !== 'fighting') continue;
    for (const f of w.fighters) {
      const s = st.get(f.id);
      const home = TAM_LO_FOUNTAINS[f.teamId];
      if (!isFighterActive(f) || d2(f, home) < 16 || f.recallTicks > 0) {
        s.ring.length = 0;
        s.cross.length = 0;
        continue;
      }
      const dbg = byId.get(f.id).getTamLoBrain().getHardDebug();
      const brain = byId.get(f.id).getTamLoBrain();
      s.ring.push({ x: f.x, z: f.z, cast: f.cast !== null, why: `${brain.getIntent()}|${dbg.regime}:${dbg.awarenessReason}${dbg.pushMode ? '|push' : ''}${dbg.settling ? '|CHOT' : ''}` });
      if (s.ring.length > WIN) s.ring.shift();
      const since = w.tick - 6 * TPS;
      for (const k of ['hits', 'cancels', 'taken']) while (s[k].length > 0 && s[k][0] < since) s[k].shift();
      if (s.cancels.length >= 6) report('self_cancel', f, { n: s.cancels.length, hits: s.hits.length });
      // in and out of an enemy tower ring
      const tw = w.structures.find((o) => o.hp > 0 && o.teamId !== f.teamId && o.structureKind === 'tower' && d2(o, f) < o.attackRange + 6);
      if (tw) {
        const inside = d2(tw, f) < tw.attackRange + (s.inside ? 0.8 : 0);
        if (inside !== s.inside) s.cross.push(w.tick);
        s.inside = inside;
        while (s.cross.length > 0 && s.cross[0] < w.tick - 10 * TPS) s.cross.shift();
        if (s.cross.length >= 5 && s.hits.length <= 2) report('tower_in_out', f, { n: s.cross.length });
      } else s.inside = false;
      if (s.ring.length < WIN) continue;
      let path = 0;
      let turn = 0;
      let rev = 0;
      let px = 0;
      let pz = 0;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let i = 0; i < s.ring.length; i += 1) {
        const p = s.ring[i];
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
        if (i === 0) continue;
        const dx = p.x - s.ring[i - 1].x;
        const dz = p.z - s.ring[i - 1].z;
        const l = Math.hypot(dx, dz);
        path += l;
        if (l < 0.15) continue;
        if (px !== 0 || pz !== 0) {
          const a = Math.atan2(px * dz - pz * dx, px * dx + pz * dz);
          turn += a;
          if (Math.abs(a) > 2) rev += 1;
        }
        px = dx;
        pz = dz;
      }
      const ext = Math.hypot(maxX - minX, maxZ - minZ);
      const info = { path: +path.toFixed(0), ext: +ext.toFixed(1), rev, hits: s.hits.length, taken: s.taken.length };
      const foes = w.fighters.filter((o) => o.teamId !== f.teamId && isFighterActive(o) && o.tangHinhTicks <= 0 && d2(o, f) < 12);
      if (s.hits.length <= 1 && path > 14 && ext < 9 && (rev >= 5 || Math.abs(turn) > 9)) report(rev < 5 ? 'circling' : 'dither', f, { ...info, turn: +turn.toFixed(1) });
      else if (s.hits.length === 0 && path < 2 && !s.ring.some((r) => r.cast)) {
        const m = w.minions.filter((o) => o.hp > 0 && o.teamId !== f.teamId && d2(o, f) < 9).length;
        if (m > 0 || foes.length > 0) report('idle', f, { ...info, minions: m, foes: foes.length });
      }
    }
  }
  return n;
}

if (first === 'look') {
  scan(Number(count), process.argv.slice(4).map((a) => {
    const [t, ids] = a.split(':');
    return { tick: Math.round(Number(t) * TPS), ids: ids.split('+').map(Number) };
  }));
  process.exit(0);
}
for (let i = 0; i < Number(count); i += 1) {
  const seed = Number(first) + i;
  const t0 = Date.now();
  const n = scan(seed);
  console.log(`seed ${seed}: ${n} incidents, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
