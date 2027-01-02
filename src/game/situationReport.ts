// 100: "Sao chép tình huống" in the pause menu. Keeps the last 20s of what every hero did and why (the hard bots' own
// decision labels) and prints it with the paused moment as compact text, for the player to paste into a bug report.
// Reads the world only. Player names are left out on purpose.
import type { Command, FighterState, World } from '../sim';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../sim/tamLo/mapConfig';
import type { AiController } from './ai';

/** Two samples per real second, 20s. */
const SAMPLE_TICKS = TAM_LO_TICKS_PER_REAL_SEC / 2;
const MAX_SAMPLES = 40;

interface HeroSample {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  readonly hpPct: number;
  readonly state: string;
  readonly why: string;
  readonly cmds: string;
}

interface Sample {
  readonly tick: number;
  readonly heroes: readonly HeroSample[];
}

export interface SituationRecorder {
  /** Call once per tick, before the step. */
  record(world: World, cmds: readonly Command[]): void;
  report(world: World, seed: number): string;
}

const n0 = (v: number): string => String(Math.round(v));
const n1 = (v: number): string => (Math.round(v * 10) / 10).toFixed(1);
const pct = (hp: number, max: number): string => `${Math.round((100 * hp) / Math.max(1, max))}%`;
const team = (t: number): string => (t === 0 ? 'X' : t === 1 ? 'D' : 'R');

function describeCommand(c: Command): string {
  switch (c.type) {
    case 'move':
      return `move(${n0(c.x)},${n0(c.z)})`;
    case 'target':
      return `target:${c.targetId}${c.autoAttack === false ? '' : '+auto'}`;
    case 'skill':
      return c.skillId;
    case 'aimSkill':
      return `${c.skillId}(${n0(c.x)},${n0(c.z)})`;
    default:
      return c.type;
  }
}

function describeBrain(ctrl: AiController): string {
  const brain = ctrl.getTamLoBrain?.();
  if (!brain) return '';
  const d = brain.getHardDebug?.();
  const plan = brain.getTeamPlan();
  const jungle = brain.getJungleDebug?.();
  const parts = [`${brain.getAssignedRole() ?? '?'}/${brain.getIntent()}`];
  if (d) {
    parts.push(`${d.regime}:${d.awarenessReason}`);
    if (d.lockedTargetId !== null) parts.push(`khoa=${d.lockedTargetId}(${d.lastSwitchReason})`);
    if (d.surviveGoal) parts.push(`chay=${n0(d.surviveGoal.x)},${n0(d.surviveGoal.z)}`);
    if (d.pushMode) parts.push(`push=${d.pushMode}`);
    if (d.siege) parts.push(`siege=${d.siege}`);
    if (d.defense) parts.push(`def=${d.defense}`);
    if (d.bossCommit) parts.push(`boss=${d.bossCommit}`);
    if (d.settling) parts.push('CHOT');
    if (d.planDecline) parts.push(`tuchoi=${d.planDecline}`);
  }
  if (jungle && jungle.mode !== 'none') parts.push(`rung=${jungle.mode}:${jungle.reason}`);
  if (plan?.assignedIds.includes(ctrl.actorId)) parts.push(`doi=${plan.mode}:${plan.reason}`);
  return parts.join(' ');
}

/** 111: what keeps a hero from acting belongs next to its state. */
function stateText(f: FighterState): string {
  return f.state + (f.rootTicks > 0 ? '+khoachan' : '') + (f.inv.invulnTicks > 0 ? '+kimchungtrao' : '');
}

function describeHero(f: FighterState): string {
  const parts = [
    `#${f.id} ${team(f.teamId)} ${f.characterId} ${f.tier} cap${f.level} (${n1(f.x)},${n1(f.z)})`,
    `HP ${n0(f.hp)}/${n0(f.maxHp)} MP ${n0(f.mp)}/${n0(f.maxMp)}`,
    stateText(f),
  ];
  if (f.targetId !== null) parts.push(`muctieu=${f.targetId}`);
  if (f.cast) parts.push(`tung=${f.cast.skillId}`);
  if (f.moveTarget) parts.push(`den=${n0(f.moveTarget.x)},${n0(f.moveTarget.z)}`);
  const cds = Object.entries(f.cooldowns)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${k}:${n1(v / TAM_LO_TICKS_PER_REAL_SEC)}s`);
  if (cds.length > 0) parts.push(`cho[${cds.join(' ')}]`);
  if (f.tangHinhTicks > 0) parts.push('tanghinh');
  if (f.recallTicks > 0) parts.push('bienve');
  if (f.respawnTicks > 0) parts.push(`hoisinh ${n0(f.respawnTicks / TAM_LO_TICKS_PER_REAL_SEC)}s`);
  return parts.join(' | ');
}

export function createSituationRecorder(
  bots: readonly { readonly id: number; readonly ctrl: AiController }[]
): SituationRecorder {
  const samples: Sample[] = [];
  const ctrlById = new Map(bots.map((b) => [b.id, b.ctrl]));
  /** Distinct commands given since the last sample. */
  const pending = new Map<number, string[]>();
  let lastTick = -1;

  return {
    record(world, cmds): void {
      if (world.tick < lastTick) {
        samples.length = 0;
        pending.clear();
        lastTick = -1;
      }
      for (const c of cmds) {
        let list = pending.get(c.actor);
        if (!list) pending.set(c.actor, (list = []));
        if (list.length >= 4) continue;
        const text = describeCommand(c);
        if (!list.includes(text)) list.push(text);
      }
      if (lastTick >= 0 && world.tick - lastTick < SAMPLE_TICKS) return;
      lastTick = world.tick;
      samples.push({
        tick: world.tick,
        heroes: world.fighters.map((f) => {
          const ctrl = ctrlById.get(f.id);
          return {
            id: f.id,
            x: f.x,
            z: f.z,
            hpPct: Math.round((100 * f.hp) / Math.max(1, f.maxHp)),
            state: stateText(f),
            why: ctrl && f.hp > 0 ? describeBrain(ctrl) : '',
            cmds: (pending.get(f.id) ?? []).join(' '),
          };
        }),
      });
      pending.clear();
      if (samples.length > MAX_SAMPLES) samples.shift();
    },

    report(world, seed): string {
      const elapsed = world.tamLo ? world.tamLo.elapsedTicks : world.tick;
      const sec = Math.floor(elapsed / TAM_LO_TICKS_PER_REAL_SEC);
      const out: string[] = [
        '=== TINH HUONG NHIET HUYET LOI DAI v1 ===',
        `che do=${world.config.mode} phut=${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} tick=${world.tick} seed=${seed}`,
        'X=xanh D=do R=quai; toa do (x,z) met; # la id',
        '',
        '-- TUONG --',
        ...world.fighters.map(describeHero),
      ];
      const tl = world.tamLo;
      const plans = new Map<number, string>();
      for (const f of world.fighters) {
        const p = ctrlById.get(f.id)?.getTamLoBrain?.().getTeamPlan();
        if (p && !plans.has(f.teamId)) {
          plans.set(
            f.teamId,
            `${team(f.teamId)}: ${p.mode} duong=${p.lane ?? '-'} muctieu=${p.targetStructureId ?? '-'} gom=[${p.assignedIds.join(',')}] ly do=${p.reason}` +
              (p.ambush ? ` phuc kich #${p.ambush.targetId} moi=#${p.ambush.baitId} nup=[${p.ambush.ambusherIds.join(',')}] ${p.ambush.stage}` : '')
          );
        }
      }
      if (plans.size > 0) out.push('', '-- KE HOACH DOI --', ...plans.values());
      const structures = world.structures.filter((s) => s.hp > 0);
      if (structures.length > 0) {
        out.push('', '-- TRU / NHA --');
        for (const s of structures) {
          out.push(
            `#${s.id} ${team(s.teamId)} ${s.structureKind} ${s.tier} ${s.lane} (${n0(s.x)},${n0(s.z)}) ${pct(s.hp, s.maxHp)}` +
              (s.attackRange > 0 ? ` tam=${n1(s.attackRange)}` : '') +
              (s.targetId !== null ? ` ban=#${s.targetId}` : '')
          );
        }
      }
      const minions = world.minions.filter((m) => m.hp > 0);
      if (minions.length > 0) {
        out.push('', '-- LINH (id loai x,z mau) --');
        for (const t of [0, 1]) {
          for (const lane of ['top', 'mid', 'bot'] as const) {
            const list = minions.filter((m) => m.teamId === t && m.lane === lane);
            if (list.length === 0) continue;
            out.push(
              `${team(t)} ${lane}: ` +
                list.map((m) => `#${m.id} ${m.minionKind} ${n1(m.x)},${n1(m.z)} ${pct(m.hp, m.maxHp)}`).join('; ')
            );
          }
        }
      }
      const monsters = tl ? tl.monsters.filter((m) => m.hp > 0) : [];
      if (monsters.length > 0) {
        out.push('', '-- QUAI RUNG --');
        out.push(monsters.map((m) => `#${m.id} ${m.monsterKind} bai${m.camp} ${n0(m.x)},${n0(m.z)} ${pct(m.hp, m.maxHp)}`).join('; '));
      }
      if (tl && tl.wards.length > 0) {
        out.push('', `-- MAT CANH -- ${tl.wards.map((w) => `${team(w.teamId)} ${n0(w.x)},${n0(w.z)}`).join('; ')}`);
      }
      if (world.bigArrows.length > 0) {
        out.push('', `-- TEN F2 -- ${world.bigArrows.map((a) => `${team(a.teamId)} ${n0(a.x)},${n0(a.z)} huong ${n1(a.dx)},${n1(a.dz)}`).join('; ')}`);
      }

      out.push('', `-- ${MAX_SAMPLES / 2} GIAY TRUOC (giay so voi luc dung | vi tri | mau | trang thai | logic | lenh) --`);
      for (const f of world.fighters) {
        out.push(`#${f.id} ${team(f.teamId)} ${f.characterId}`);
        let prev: HeroSample | null = null;
        for (let i = 0; i < samples.length; i += 1) {
          const s = samples[i]!;
          const h = s.heroes.find((x) => x.id === f.id);
          if (!h) continue;
          // an unchanged hero gets a line every 2s only
          const same =
            prev !== null &&
            prev.why === h.why &&
            prev.state === h.state &&
            (h.cmds === '' || prev.cmds === h.cmds) &&
            prev.hpPct === h.hpPct &&
            Math.hypot(prev.x - h.x, prev.z - h.z) < 1;
          if (same && i % 4 !== 0 && i !== samples.length - 1) continue;
          const at = n1((s.tick - world.tick) / TAM_LO_TICKS_PER_REAL_SEC);
          const why = prev !== null && prev.why === h.why ? '"' : h.why;
          out.push(`${at} | ${n1(h.x)},${n1(h.z)} | ${h.hpPct}% | ${h.state} | ${why} | ${h.cmds}`);
          prev = h;
        }
      }
      out.push('=== HET ===');
      return out.join('\n');
    },
  };
}
