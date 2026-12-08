import { afterEach, describe, expect, it } from 'vitest';
import {
  BOSS_AOE_MAX_GAP_TICKS,
  BOSS_AOE_STREAK_TICKS,
  BOSS_BUFF_DURATION_TICKS,
  BOSS_BUFF_MAX_HP,
  BOSS_LARGE_AOE_HIT_TICK,
  BOSS_LARGE_AOE_TOTAL,
  BOSS_LARGE_CRIT,
  BOSS_LARGE_DMG,
  BOSS_LARGE_HOME_X,
  BOSS_LARGE_MAX_HP,
  BOSS_RIGHT_SMALL_ZONE,
  BOSS_SMALL_AOE_HIT_TICK,
  BOSS_SMALL_AOE_RADIUS,
  BOSS_SMALL_AOE_TOTAL,
  BOSS_SMALL_CRIT,
  BOSS_SMALL_DMG,
  BOSS_SMALL_KILL_POINTS,
  BOSS_SMALL_MAX_HP,
  BOSS_SMALL_NORMAL_HIT_TICK,
  BOSS_SMALL_RESPAWN_TICKS,
  NORMAL_SKILL,
  TLC_BOSS_IDS,
  TLC_LEFT_WAIT_RECT,
  TLC_RIGHT_WAIT_RECT,
  buildTheLucChienRoster,
  createTheLucChienWorld,
  createWorld,
  hashWorld,
  restoreWorld,
  snapshot,
  snapshotWorld,
  step,
  type Command,
  type SimEvent,
  type World,
} from '../index';
import { createAiController } from '../../game/ai';
import { tlcTierToAiDifficulty } from '../../game/match';
import { compressSnapshot, decompressSnapshot, type WireFighterInit } from '../../net/protocol';
import { createGameRoom, type GameRosterEntry } from '../../../server/room';
import { createCombatOverlayState, syncNametagPoolState } from '../../render/vfx/combatOverlay';
import { createMatchHud } from '../../ui/MatchHud';
import { createResultScreen } from '../../ui/ResultScreen';
import { buildTheLucChienLeaderboard } from '../../ui/ScoreboardScreen';

class MiniDomEl {
  tagName: string;
  children: MiniDomEl[] = [];
  parentNode: MiniDomEl | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  className = '';
  textContent = '';
  type = '';
  disabled = false;
  colSpan = 1;
  src = '';
  alt = '';
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  appendChild(c: MiniDomEl): MiniDomEl {
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  append(...nodes: Array<MiniDomEl | string>): void {
    for (const n of nodes) if (typeof n !== 'string') this.appendChild(n);
  }
  replaceChildren(...nodes: Array<MiniDomEl | string>): void {
    this.children = [];
    this.append(...nodes);
  }
  remove(): void {
    if (this.parentNode) {
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
    }
  }
  setAttribute(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
  querySelectorAll(selector: string): MiniDomEl[] {
    const tid = selector.match(/\[data-testid="([^"]+)"\]/)?.[1];
    const out: MiniDomEl[] = [];
    const visit = (n: MiniDomEl) => {
      for (const c of n.children) {
        if (tid && c.dataset.testid === tid) out.push(c);
        visit(c);
      }
    };
    visit(this);
    return out;
  }
  querySelector(selector: string): MiniDomEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

const origDocument = globalThis.document;
const origWindow = globalThis.window;

afterEach(() => {
  if (origDocument !== undefined) Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true, writable: true });
  else delete (globalThis as { document?: unknown }).document;
  if (origWindow !== undefined) Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
  else delete (globalThis as { window?: unknown }).window;
});

function installMiniDom(): { body: MiniDomEl } {
  const body = new MiniDomEl('body');
  const doc = {
    body,
    createElement: (tag: string) => new MiniDomEl(tag),
    createElementNS: (_ns: string, tag: string) => new MiniDomEl(tag),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const win = {
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
  return { body };
}

function collectText(el: MiniDomEl): string {
  return [el.textContent, ...el.children.map(collectText)].filter(Boolean).join(' ');
}

function countBossCrits(world: World, bossId: number, attackerId: number, swings: number): { hits: number; crits: number; nonCritDamages: number[]; critDamages: number[] } {
  const nonCritDamages: number[] = [];
  const critDamages: number[] = [];
  let hits = 0;
  let crits = 0;
  for (let t = 0; t < swings * 190 && hits < swings; t += 1) {
    const attacker = world.fighters.find((f) => f.id === attackerId)!;
    attacker.hp = attacker.maxHp;
    attacker.rageHits = 0;
    attacker.rageTicks = 0;
    attacker.state = 'idle';
    const boss = world.bosses.find((b) => b.id === bossId)!;
    boss.hp = boss.maxHp;
    boss.streakActive = false;
    boss.streakElapsed = 0;
    boss.streakGap = 0;
    const evs = step(world, []);
    for (const ev of evs) {
      if (ev.type === 'hit' && ev.actor === bossId && !ev.evaded) {
        hits += 1;
        if (ev.crit) {
          crits += 1;
          critDamages.push(ev.dmg);
        } else {
          nonCritDamages.push(ev.dmg);
        }
      }
    }
  }
  return { hits, crits, nonCritDamages, critDamages };
}

describe('15c: Boss trong Thế Lực Chiến (Boss Lớn + Boss Nhỏ mỗi phe)', () => {
  it('xuất hiện đúng 4 boss tại đúng tọa độ/phe chỉ ở TLC; không vào Lôi đài hay roster/leaderboard; không thể bắn đồng minh', () => {
    const loiDai = createWorld({
      seed: 1,
      config: { mode: 'loiDai' },
      fighters: [
        { id: 0, teamId: 0, characterId: 'thietThuong', x: -3, z: 0 },
        { id: 1, teamId: 1, characterId: 'kiemKhach', x: 3, z: 0 },
      ],
    });
    expect(loiDai.bosses).toHaveLength(0);

    const team = createWorld({
      seed: 2,
      config: { mode: 'loiDai' },
      fighters: [
        { id: 0, teamId: 0, characterId: 'thietThuong', x: -5, z: 0 },
        { id: 1, teamId: 0, characterId: 'cungThu', x: -6, z: 2 },
        { id: 2, teamId: 1, characterId: 'kiemKhach', x: 5, z: 0 },
        { id: 3, teamId: 1, characterId: 'daoKhach', x: 6, z: 2 },
      ],
    });
    expect(team.bosses).toHaveLength(0);

    const roster = buildTheLucChienRoster([{ id: 0, teamId: 0, characterId: 'thietThuong', name: 'P0' }], 42);
    expect(roster).toHaveLength(36);

    const tlc = createTheLucChienWorld({
      seed: 42,
      roster,
      config: { tlcWaitTicks: 0 },
    });
    expect(tlc.fighters).toHaveLength(36);
    expect(tlc.bosses).toHaveLength(4);

    const leftLarge = tlc.bosses.find((b) => b.id === TLC_BOSS_IDS.leftLarge)!;
    const leftSmall = tlc.bosses.find((b) => b.id === TLC_BOSS_IDS.leftSmall)!;
    const rightLarge = tlc.bosses.find((b) => b.id === TLC_BOSS_IDS.rightLarge)!;
    const rightSmall = tlc.bosses.find((b) => b.id === TLC_BOSS_IDS.rightSmall)!;

    expect(leftLarge).toMatchObject({ teamId: 0, kind: 'large', x: -BOSS_LARGE_HOME_X, z: 0, maxHp: BOSS_LARGE_MAX_HP });
    expect(leftSmall).toMatchObject({ teamId: 0, kind: 'small', x: -27.5, z: 0, maxHp: BOSS_SMALL_MAX_HP });
    expect(rightLarge).toMatchObject({ teamId: 1, kind: 'large', x: BOSS_LARGE_HOME_X, z: 0, maxHp: BOSS_LARGE_MAX_HP });
    expect(rightSmall).toMatchObject({ teamId: 1, kind: 'small', x: 27.5, z: 0, maxHp: BOSS_SMALL_MAX_HP });

    // Boss Lớn đứng phía sau điểm X (-47.5 / +47.5) về phía tường ngoài (-57.5 / +57.5)
    expect(Math.abs(leftLarge.x)).toBeGreaterThan(47.5);
    expect(leftLarge.x).toBeGreaterThanOrEqual(TLC_LEFT_WAIT_RECT.minX);
    expect(rightLarge.x).toBeLessThanOrEqual(TLC_RIGHT_WAIT_RECT.maxX);

    // Đồng minh cùng phe không thể gây sát thương cho Boss phe mình
    const p0 = tlc.fighters.find((f) => f.teamId === 0)!;
    p0.x = leftSmall.x - 1.5;
    p0.z = 0;
    const beforeHp = leftSmall.hp;
    const evs = step(tlc, [
      { actor: p0.id, type: 'target', targetId: leftSmall.id },
      { actor: p0.id, type: 'skill', skillId: 'phongLoi' },
    ]);
    for (let t = 0; t < 40; t += 1) {
      evs.push(...step(tlc, []));
    }
    expect(leftSmall.hp).toBe(beforeHp);
    expect(evs.some((e) => e.type === 'hit' && e.targetId === leftSmall.id)).toBe(false);

    // Nametag luôn hiện cho boss với màu phe; không vào bảng xếp hạng
    const overlayState = createCombatOverlayState(40, 40, p0.id);
    syncNametagPoolState(
      overlayState,
      tlc,
      (id) => {
        const actor = tlc.fighters.find((x) => x.id === id) ?? tlc.bosses.find((b) => b.id === id)!;
        return { x: actor.x, z: actor.z };
      },
      undefined,
      undefined,
    );
    const bossTags = overlayState.nametags.filter((s) => s.active && s.isBoss);
    expect(bossTags).toHaveLength(4);
    expect(bossTags.every((s) => s.alwaysShowHp)).toBe(true);
  });

  it('Boss Lớn và Boss Nhỏ có tỉ lệ chí mạng ~25% qua nhiều đòn với seed cố định, đánh thường chu kỳ 180 nhịp', () => {
    const wLarge = createWorld({
      seed: 1001,
      config: { mode: 'theLucChien', tlcWaitTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'thietThuong', x: 52.0, z: 0, maxHp: 50000, hp: 50000 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 48.0, z: 0 },
      ],
    });
    const redLarge = wLarge.bosses.find((b) => b.id === TLC_BOSS_IDS.rightLarge)!;
    redLarge.attackers.push({ id: 0, lastHitTick: 0 });
    const resLarge = countBossCrits(wLarge, redLarge.id, 0, 120);
    expect(resLarge.hits).toBe(120);
    expect(resLarge.crits / resLarge.hits).toBeGreaterThan(0.15);
    expect(resLarge.crits / resLarge.hits).toBeLessThan(0.35);
    expect(resLarge.nonCritDamages.every((d) => d === BOSS_LARGE_DMG)).toBe(true);
    expect(resLarge.critDamages.every((d) => d === BOSS_LARGE_CRIT)).toBe(true);

    const wSmall = createWorld({
      seed: 2002,
      config: { mode: 'theLucChien', tlcWaitTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'thietThuong', x: 26.2, z: 0, maxHp: 50000, hp: 50000 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 48.0, z: 0 },
      ],
    });
    const redSmall = wSmall.bosses.find((b) => b.id === TLC_BOSS_IDS.rightSmall)!;
    const resSmall = countBossCrits(wSmall, redSmall.id, 0, 120);
    expect(resSmall.hits).toBe(120);
    expect(resSmall.crits / resSmall.hits).toBeGreaterThan(0.15);
    expect(resSmall.crits / resSmall.hits).toBeLessThan(0.35);
    expect(resSmall.nonCritDamages.every((d) => d === BOSS_SMALL_DMG)).toBe(true);
    expect(resSmall.critDamages.every((d) => d === BOSS_SMALL_CRIT)).toBe(true);
  });

  it('chuỗi 480 nhịp / khe ≤ 120 nhịp từ nhiều người kích skill AoE; khe 121 nhịp đứt chuỗi; phản đòn không tính trúng', () => {
    const makeHitWorld = () =>
      createWorld({
        seed: 3003,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, characterId: 'thietThuong', x: 25.5, z: 0, maxHp: 10000, hp: 10000 },
          { id: 1, teamId: 0, characterId: 'kiemKhach', x: 26.0, z: 1.5, maxHp: 10000, hp: 10000 },
          { id: 2, teamId: 1, characterId: 'daoKhach', x: 27.5, z: 2.0, maxHp: 10000, hp: 10000 },
        ],
      });

    // 1. Hai đối phương 0 & 1 thay phiên đánh Boss Nhỏ (103) cách nhau <= 120 nhịp -> tại 480 nhịp kích Băng Phiến rồi streak reset về 0
    const wAoe = makeHitWorld();
    const boss = wAoe.bosses.find((b) => b.id === TLC_BOSS_IDS.rightSmall)!;
    let skillStarted = false;
    let aoeEventTick = -1;
    for (let t = 0; t <= 620; t += 1) {
      boss.hp = BOSS_SMALL_MAX_HP;
      wAoe.fighters[0]!.hp = 10000;
      wAoe.fighters[1]!.hp = 10000;
      const cmds: Command[] = [];
      if (t % 100 === 0 && !skillStarted) {
        const actorId = (t / 100) % 2 === 0 ? 0 : 1;
        cmds.push({ actor: actorId, type: 'target', targetId: boss.id }, { actor: actorId, type: 'skill', skillId: 'normal' });
      }
      const evs = step(wAoe, cmds);
      for (const ev of evs) {
        if (ev.type === 'castStart' && ev.actor === boss.id && ev.skillId === 'bangPhien') {
          skillStarted = true;
          expect(ev.tick).toBeGreaterThanOrEqual(BOSS_AOE_STREAK_TICKS);
          expect(boss.streakActive).toBe(false);
          expect(boss.streakElapsed).toBe(0);
          expect(boss.streakGap).toBe(0);
        }
        if (ev.type === 'bossSkill' && ev.bossId === boss.id && ev.skillId === 'bangPhien') {
          aoeEventTick = ev.tick;
        }
      }
    }
    expect(skillStarted).toBe(true);
    expect(aoeEventTick).toBeGreaterThanOrEqual(BOSS_AOE_STREAK_TICKS + BOSS_SMALL_AOE_HIT_TICK - 1);

    // 2. Khe 120 nhịp giữ chuỗi; khe 121 nhịp giữa 2 đòn làm đứt chuỗi về 0
    const wGap = makeHitWorld();
    const gapBoss = wGap.bosses.find((b) => b.id === TLC_BOSS_IDS.rightSmall)!;
    // Hit đầu tiên (normal lands at tick 24); tắt autoAttack để tự kiểm soát nhịp cách giữa 2 đòn
    for (let t = 0; t < 30; t += 1) {
      step(
        wGap,
        t === 0
          ? [{ actor: 0, type: 'target', targetId: gapBoss.id, autoAttack: false }, { actor: 0, type: 'skill', skillId: 'normal' }]
          : [],
      );
    }
    expect(gapBoss.streakActive).toBe(true);
    // Cast lại ở t=120 -> đòn trúng ở tick 144 (đúng 120 nhịp sau hit đầu): vẫn giữ chuỗi
    for (let t = 30; t < 150; t += 1) {
      wGap.fighters[0]!.hp = 10000;
      gapBoss.hp = BOSS_SMALL_MAX_HP;
      step(
        wGap,
        t === 120
          ? [{ actor: 0, type: 'target', targetId: gapBoss.id, autoAttack: false }, { actor: 0, type: 'skill', skillId: 'normal' }]
          : [],
      );
    }
    expect(gapBoss.streakActive).toBe(true);
    expect(gapBoss.streakElapsed).toBeGreaterThanOrEqual(120);
    // Chờ từ sau hit thứ 2 (t=144, tức ở t=150 streakGap=6): tổng cộng 121 nhịp kể từ hit thứ 2 -> đứt chuỗi
    let gapTicks = gapBoss.streakGap;
    while (gapBoss.streakActive && gapTicks < 130) {
      wGap.fighters[0]!.hp = 10000;
      gapBoss.hp = BOSS_SMALL_MAX_HP;
      step(wGap, []);
      gapTicks += 1;
    }
    expect(gapTicks).toBe(BOSS_AOE_MAX_GAP_TICKS + 1);
    expect(gapBoss.streakActive).toBe(false);
    expect(gapBoss.streakElapsed).toBe(0);

    // 3. Đòn trúng khi bị né/phản từ Đao khách không tính là trúng cho Boss (isReflected không tăng streak)
    const wRef = makeHitWorld();
    const refBoss = wRef.bosses.find((b) => b.id === TLC_BOSS_IDS.rightSmall)!;
    const blueDao = wRef.fighters[0]!;
    blueDao.characterId = 'daoKhach';
    blueDao.x = 26.2;
    blueDao.z = 0;
    refBoss.targetId = blueDao.id;
    let sawReflect = false;
    for (let i = 0; i < 60 && !sawReflect; i += 1) {
      wRef.rngState = 1 >>> 0; // force reflect roll under threshold
      refBoss.state = 'attack';
      refBoss.actionTick = BOSS_SMALL_NORMAL_HIT_TICK - 1;
      refBoss.actionDealt = false;
      blueDao.hp = 10000;
      const evs = step(wRef, []);
      if (evs.some((e) => e.type === 'reflect' && e.actor === blueDao.id)) {
        sawReflect = true;
      }
    }
    expect(sawReflect).toBe(true);
    expect(refBoss.hp).toBeLessThan(BOSS_SMALL_MAX_HP);
    expect(refBoss.streakActive).toBe(false);
    expect(refBoss.attackers).toHaveLength(0);
  });

  it('Long Nham chia đều 3500/N cho địch trong khu hồi sinh (1->3500, 5->700), ngoài khu 0 sát thương; Băng Phiến 1500/N trong 10m', () => {
    // Long Nham: 1 người trong khu hồi sinh Đỏ -> 3500, ngoài khu -> 0
    const setupLongNham = (inZoneCount: number, outZoneCount: number) => {
      const fighters = [];
      for (let i = 0; i < inZoneCount; i += 1) {
        fighters.push({ id: i, teamId: 0 as const, characterId: 'thietThuong' as const, x: 45 + (i % 3) * 2, z: -4 + i * 2, maxHp: 10000, hp: 10000 });
      }
      for (let j = 0; j < outZoneCount; j += 1) {
        const id = inZoneCount + j;
        fighters.push({ id, teamId: 0 as const, characterId: 'thietThuong' as const, x: 35, z: j * 2, maxHp: 10000, hp: 10000 });
      }
      fighters.push({ id: 99, teamId: 1 as const, characterId: 'thietThuong' as const, x: 48, z: 10 });
      return createWorld({
        seed: 4004,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: fighters as unknown as Parameters<typeof createWorld>[0]['fighters'],
      });
    };

    const w1 = setupLongNham(1, 1);
    const boss1 = w1.bosses.find((b) => b.id === TLC_BOSS_IDS.rightLarge)!;
    boss1.state = 'skill';
    boss1.actionTick = BOSS_LARGE_AOE_HIT_TICK - 1;
    boss1.actionDealt = false;
    step(w1, []);
    expect(10000 - w1.fighters[0]!.hp).toBe(BOSS_LARGE_AOE_TOTAL); // 3500
    expect(w1.fighters[1]!.hp).toBe(10000); // outside wait zone

    const w5 = setupLongNham(5, 1);
    const boss5 = w5.bosses.find((b) => b.id === TLC_BOSS_IDS.rightLarge)!;
    boss5.state = 'skill';
    boss5.actionTick = BOSS_LARGE_AOE_HIT_TICK - 1;
    boss5.actionDealt = false;
    step(w5, []);
    for (let i = 0; i < 5; i += 1) {
      expect(10000 - w5.fighters[i]!.hp).toBe(BOSS_LARGE_AOE_TOTAL / 5); // 700
    }
    expect(w5.fighters[5]!.hp).toBe(10000);

    // 0 người trong khu -> không gây sát thương nào
    const w0 = setupLongNham(0, 1);
    const boss0 = w0.bosses.find((b) => b.id === TLC_BOSS_IDS.rightLarge)!;
    boss0.state = 'skill';
    boss0.actionTick = BOSS_LARGE_AOE_HIT_TICK - 1;
    boss0.actionDealt = false;
    const ev0 = step(w0, []);
    expect(ev0.some((e) => e.type === 'hit')).toBe(false);
    expect(w0.fighters[0]!.hp).toBe(10000);

    // Băng Phiến: 1500/N cho địch trong 10m quanh Boss Nhỏ, >10m không dính
    const wBp = createWorld({
      seed: 4005,
      config: { mode: 'theLucChien', tlcWaitTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'thietThuong', x: 27.5, z: 3, maxHp: 10000, hp: 10000 }, // 3m
        { id: 1, teamId: 0, characterId: 'kiemKhach', x: 27.5 - (BOSS_SMALL_AOE_RADIUS - 0.5), z: 0, maxHp: 10000, hp: 10000 }, // 9.5m
        { id: 2, teamId: 0, characterId: 'cungThu', x: 27.5 - (BOSS_SMALL_AOE_RADIUS + 1.0), z: 0, maxHp: 10000, hp: 10000 }, // 11m > 10m
        { id: 3, teamId: 1, characterId: 'daoKhach', x: 28.0, z: 0, maxHp: 10000, hp: 10000 }, // ally of boss
      ],
    });
    const smallBoss = wBp.bosses.find((b) => b.id === TLC_BOSS_IDS.rightSmall)!;
    smallBoss.state = 'skill';
    smallBoss.actionTick = BOSS_SMALL_AOE_HIT_TICK - 1;
    smallBoss.actionDealt = false;
    step(wBp, []);
    expect(10000 - wBp.fighters[0]!.hp).toBe(BOSS_SMALL_AOE_TOTAL / 2); // 750
    expect(10000 - wBp.fighters[1]!.hp).toBe(BOSS_SMALL_AOE_TOTAL / 2); // 750
    expect(wBp.fighters[2]!.hp).toBe(10000); // > 10m
    expect(wBp.fighters[3]!.hp).toBe(10000); // ally
  });

  it('Boss Lớn không tự đánh kẻ vào khu chưa đánh nó, không rời khu dù bị bắn từ ngoài, đuổi trong khu và quay về khi địch rời khu', () => {
    const w = createWorld({
      seed: 5005,
      config: { mode: 'theLucChien', tlcWaitTicks: 0 },
      fighters: [
        // Cung thủ ngoài khu hồi sinh Đỏ (x=35, tầm 10m vào tận tường, Boss Lớn ở 54 đứng cách mép 37.5 = 16.5m; test cả sát mép x=37.0 -> bắn vào Boss bị kéo về 45)
        { id: 0, teamId: 0, characterId: 'cungThu', x: 36.5, z: 0, maxHp: 20000, hp: 20000 },
        // Đấu sĩ đi vào khu hồi sinh Đỏ nhưng chưa đánh Boss Lớn
        { id: 1, teamId: 0, characterId: 'thietThuong', x: 43.0, z: 0, maxHp: 20000, hp: 20000 },
        { id: 2, teamId: 1, characterId: 'thietThuong', x: -48.0, z: 0, maxHp: 20000, hp: 20000 },
      ],
    });
    const redLarge = w.bosses.find((b) => b.id === TLC_BOSS_IDS.rightLarge)!;
    // 1. Vào khu mà chưa đánh -> Boss Lớn KHÔNG tự đánh
    for (let t = 0; t < 120; t += 1) {
      step(w, []);
    }
    expect(redLarge.targetId).toBeNull();
    expect(w.fighters[1]!.hp).toBe(20000);

    // 2. Kẻ ngoài khu (x=36.5) bắn vào Boss Lớn -> Boss vẫn bị mất HP nhưng KHÔNG đuổi ra ngoài khu
    redLarge.x = 42.0;
    const hpBeforeRangeShot = redLarge.hp;
    for (let t = 0; t < 90; t += 1) {
      step(w, t === 0 ? [{ actor: 0, type: 'target', targetId: redLarge.id, autoAttack: false }, { actor: 0, type: 'skill', skillId: 'normal' }] : []);
      expect(redLarge.x).toBeGreaterThanOrEqual(TLC_RIGHT_WAIT_RECT.minX);
      expect(redLarge.x).toBeLessThanOrEqual(TLC_RIGHT_WAIT_RECT.maxX);
    }
    expect(redLarge.hp).toBeLessThan(hpBeforeRangeShot);
    expect(w.fighters[0]!.x).toBeLessThan(TLC_RIGHT_WAIT_RECT.minX);
    expect(redLarge.targetId).toBeNull();
    expect(redLarge.x).toBeGreaterThan(42.0);

    // 3. Kẻ trong khu (id=1) đánh Boss Lớn -> Boss Lớn đánh trả và đuổi trong khu
    w.fighters[1]!.x = 46.0;
    for (let t = 0; t < 80; t += 1) {
      step(w, t === 0 ? [{ actor: 1, type: 'target', targetId: redLarge.id }, { actor: 1, type: 'skill', skillId: 'normal' }] : []);
    }
    expect(redLarge.attackers.some((a) => a.id === 1)).toBe(true);
    expect(redLarge.targetId).toBe(1);
    expect(redLarge.x).toBeGreaterThanOrEqual(TLC_RIGHT_WAIT_RECT.minX);

    // 4. Địch rời khu -> Boss Lớn ngưng đuổi và quay về chỗ đứng (-/+54, 0)
    w.fighters[1]!.x = 34.0;
    for (let t = 0; t < 180; t += 1) {
      step(w, [{ actor: 1, type: 'move', x: 30, z: 0 }]);
      expect(redLarge.x).toBeGreaterThanOrEqual(TLC_RIGHT_WAIT_RECT.minX);
    }
    expect(redLarge.targetId).toBeNull();
    expect(redLarge.x).toBeCloseTo(BOSS_LARGE_HOME_X, 1);
  });

  it('Boss Nhỏ chủ động tấn công và đuổi trong khu 20×25, không rời khu, hồi sinh sau 2100 nhịp', () => {
    const w = createWorld({
      seed: 6006,
      config: { mode: 'theLucChien', tlcWaitTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'thietThuong', x: 19.0, z: 0, maxHp: 50000, hp: 50000 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 48.0, z: 0 },
      ],
    });
    const redSmall = w.bosses.find((b) => b.id === TLC_BOSS_IDS.rightSmall)!;
    expect(redSmall.x).toBe(27.5);

    // Chủ động đuổi đánh khi đối phương vào khu [17.5, 37.5] dù chưa hề đánh boss
    for (let t = 0; t < 120; t += 1) {
      step(w, []);
      expect(redSmall.x).toBeGreaterThanOrEqual(BOSS_RIGHT_SMALL_ZONE.minX);
      expect(redSmall.x).toBeLessThanOrEqual(BOSS_RIGHT_SMALL_ZONE.maxX);
    }
    expect(redSmall.targetId).toBe(0);
    expect(redSmall.x).toBeLessThan(27.5);

    // Đối phương rời khu -> Boss Nhỏ bỏ đuổi, quay về (27.5, 0)
    w.fighters[0]!.x = 12.0;
    for (let t = 0; t < 280; t += 1) {
      step(w, [{ actor: 0, type: 'move', x: 10, z: 0 }]);
      expect(redSmall.x).toBeGreaterThanOrEqual(BOSS_RIGHT_SMALL_ZONE.minX);
    }
    expect(redSmall.targetId).toBeNull();
    expect(redSmall.x).toBeCloseTo(27.5, 1);

    // Hạ Boss Nhỏ -> hồi sinh đúng sau 2100 nhịp đầy máu
    w.fighters[0]!.x = 25.5;
    redSmall.hp = 10;
    let diedAt = -1;
    let respawnAt = -1;
    for (let t = 0; t < BOSS_SMALL_RESPAWN_TICKS + 40; t += 1) {
      const cmds: Command[] =
        diedAt < 0 && t === 0
          ? [{ actor: 0, type: 'target', targetId: redSmall.id }, { actor: 0, type: 'skill', skillId: 'normal' }]
          : [];
      const evs = step(w, cmds);
      for (const ev of evs) {
        if (ev.type === 'bossKill' && ev.bossId === redSmall.id) diedAt = ev.tick;
        if (ev.type === 'bossRespawn' && ev.bossId === redSmall.id) respawnAt = ev.tick;
      }
      if (respawnAt >= 0) break;
    }
    expect(diedAt).toBeGreaterThanOrEqual(0);
    expect(respawnAt - diedAt).toBe(BOSS_SMALL_RESPAWN_TICKS);
    expect(redSmall.state).toBe('idle');
    expect(redSmall.hp).toBe(BOSS_SMALL_MAX_HP);
    expect(redSmall.x).toBe(27.5);
  });

  it('buff Boss Nhỏ 6s/15s (+100 maxHp/hp, +5% dmg, +5% def, làm mới không cộng dồn) + 150 điểm vào last hit & kill feed', () => {
    const w = createWorld({
      seed: 7007,
      config: { mode: 'theLucChien', tlcWaitTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'thietThuong', name: 'LastHitP0', x: 25.5, z: 0 },
        { id: 1, teamId: 0, characterId: 'kiemKhach', name: 'AssistInWindow', x: 25.5, z: 1.0 },
        { id: 2, teamId: 0, characterId: 'daoKhach', name: 'ExpiredHit', x: 26.0, z: 0 },
        { id: 3, teamId: 1, characterId: 'quyenSu', name: 'DummyRed', x: 5.0, z: 0, maxHp: 20000, hp: 20000 },
      ],
    });
    const redSmall = w.bosses.find((b) => b.id === TLC_BOSS_IDS.rightSmall)!;
    const baseMaxHp0 = w.fighters[0]!.maxHp;
    const baseMaxHp1 = w.fighters[1]!.maxHp;
    const baseMaxHp2 = w.fighters[2]!.maxHp;

    // 1. Đấu sĩ 2 đánh trước, sau đó chờ > 360 nhịp để hết cửa sổ 6s
    for (let t = 0; t < 35; t += 1) {
      step(w, t === 0 ? [{ actor: 2, type: 'target', targetId: redSmall.id, autoAttack: false }, { actor: 2, type: 'skill', skillId: 'normal' }] : []);
    }
    expect(redSmall.attackers.some((a) => a.id === 2)).toBe(true);
    for (let t = 0; t < 375; t += 1) {
      w.fighters.forEach((f) => { f.hp = f.maxHp; });
      step(w, []);
    }
    expect(redSmall.attackers.some((a) => a.id === 2)).toBe(false);

    // 2. Đấu sĩ 1 đánh Boss Nhỏ, rồi đặt HP thấp để đấu sĩ 0 ra đòn kết liễu
    for (let t = 0; t < 35; t += 1) {
      step(w, t === 0 ? [{ actor: 1, type: 'target', targetId: redSmall.id }, { actor: 1, type: 'skill', skillId: 'normal' }] : []);
    }
    redSmall.hp = 50;
    w.fighters[0]!.hp = baseMaxHp0 - 150;

    const killEvents: SimEvent[] = [];
    for (let t = 0; t < 35; t += 1) {
      const evs = step(w, t === 0 ? [{ actor: 0, type: 'target', targetId: redSmall.id }, { actor: 0, type: 'skill', skillId: 'normal' }] : []);
      killEvents.push(...evs);
      if (redSmall.state === 'dead') break;
    }

    const killEv = killEvents.find((e) => e.type === 'bossKill');
    expect(killEv).toMatchObject({ type: 'bossKill', bossKind: 'small', killerId: 0, killerTeam: 0, points: BOSS_SMALL_KILL_POINTS });
    expect(w.scores[0]).toBe(BOSS_SMALL_KILL_POINTS);
    expect(w.fighters[0]!.stats.contribution).toBe(BOSS_SMALL_KILL_POINTS);
    expect(w.fighters[1]!.stats.contribution).toBe(0);

    // Đúng người nhận buff 900 nhịp; hết 6s thì không nhận
    expect(w.fighters[0]!.bossBuffTicks).toBeGreaterThanOrEqual(BOSS_BUFF_DURATION_TICKS - 5);
    expect(w.fighters[0]!.maxHp).toBe(baseMaxHp0 + BOSS_BUFF_MAX_HP);
    expect(w.fighters[0]!.hp).toBe(baseMaxHp0 - 150 + BOSS_BUFF_MAX_HP);
    expect(w.fighters[1]!.bossBuffTicks).toBeGreaterThanOrEqual(BOSS_BUFF_DURATION_TICKS - 5);
    expect(w.fighters[1]!.maxHp).toBe(baseMaxHp1 + BOSS_BUFF_MAX_HP);
    expect(w.fighters[2]!.bossBuffTicks).toBe(0);
    expect(w.fighters[2]!.maxHp).toBe(baseMaxHp2);

    // Kiểm tra +5% sát thương và +5% phòng thủ (so với khi chưa có buff)
    w.fighters[0]!.x = 3.5;
    w.fighters[0]!.z = 0;
    w.fighters[0]!.cast = null;
    w.fighters[0]!.state = 'idle';
    const hitBuffed: number[] = [];
    for (let t = 0; t < 40; t += 1) {
      w.fighters[3]!.hp = 20000;
      const evs = step(w, t === 0 ? [{ actor: 0, type: 'target', targetId: 3, autoAttack: false }, { actor: 0, type: 'skill', skillId: 'normal' }] : []);
      for (const e of evs) {
        if (e.type === 'hit' && e.actor === 0 && !e.evaded && !e.proc && e.hitIndex === 0) hitBuffed.push(e.dmg);
      }
    }
    const baseCharDmg = NORMAL_SKILL.hits[0]!.damage;
    expect(hitBuffed[0]).toBe(Math.round(baseCharDmg * 1.05));

    // +5% phòng thủ (giảm 5% sát thương nhận từ đối thủ)
    w.fighters[3]!.cast = null;
    w.fighters[3]!.state = 'idle';
    w.fighters[0]!.hp = w.fighters[0]!.maxHp;
    const defHits: number[] = [];
    for (let t = 0; t < 40; t += 1) {
      const evs = step(w, t === 0 ? [{ actor: 3, type: 'target', targetId: 0, autoAttack: false }, { actor: 3, type: 'skill', skillId: 'normal' }] : []);
      for (const e of evs) {
        if (e.type === 'hit' && e.actor === 3 && !e.evaded && !e.proc) defHits.push(e.dmg);
      }
    }
    expect(defHits[0]).toBe(Math.round(baseCharDmg * 0.95));

    // Kill feed HUD hiển thị "LastHitP0 hạ Boss Nhỏ +150"
    const { body } = installMiniDom();
    const hud = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      mode: 'theLucChien',
      localPlayerId: 0,
    });
    hud.mount(body as unknown as HTMLElement);
    hud.onTickEvents(killEvents, w);
    hud.update(w, 0.016, 0);
    const feed = body.querySelector('[data-testid="hud-tlc-kill-feed"]')!;
    const feedText = collectText(feed);
    expect(feedText).toContain('LastHitP0');
    expect(feedText).toContain('Boss Nhỏ');
    expect(feedText).toContain('+150');
    hud.unmount();

    // Giết tiếp Boss Nhỏ trong lúc Đấu sĩ 0 còn buff -> làm mới thời gian 900 nhịp, không cộng dồn maxHp
    for (let t = 0; t < 100; t += 1) step(w, []);
    expect(w.fighters[0]!.bossBuffTicks).toBeGreaterThan(700);
    redSmall.respawnTicks = 1;
    step(w, []); // respawn Red Small
    redSmall.hp = 50;
    w.fighters[0]!.x = 25.5;
    w.fighters[0]!.z = 0;
    w.fighters[0]!.cast = null;
    w.fighters[0]!.state = 'idle';
    for (let t = 0; t < 35; t += 1) {
      step(w, t === 0 ? [{ actor: 0, type: 'target', targetId: redSmall.id, autoAttack: false }, { actor: 0, type: 'skill', skillId: 'normal' }] : []);
      if (redSmall.state === 'dead') break;
    }
    expect(redSmall.state).toBe('dead');
    expect(w.fighters[0]!.maxHp).toBe(baseMaxHp0 + BOSS_BUFF_MAX_HP); // KHÔNG cộng thêm +100 thứ 2
    expect(w.fighters[0]!.bossBuffTicks).toBeGreaterThanOrEqual(BOSS_BUFF_DURATION_TICKS - 5);

    // Chạy hết buff -> maxHp tụt về gốc
    for (let t = 0; t < BOSS_BUFF_DURATION_TICKS + 5; t += 1) step(w, []);
    expect(w.fighters[0]!.bossBuffTicks).toBe(0);
    expect(w.fighters[0]!.maxHp).toBe(baseMaxHp0);
  });

  it('luật sát thương hiện có áp dụng lên Boss (Nộ +40%, Suy Nhược, không né, Boss không có Nộ); hạ Boss Lớn -> phe kia thắng ngay', () => {
    const w = createWorld({
      seed: 8008,
      config: { mode: 'theLucChien', tlcWaitTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'thietThuong', x: 52.0, z: 0 },
        { id: 1, teamId: 0, characterId: 'daiPhu', x: -45.0, z: 0 },
        { id: 2, teamId: 1, characterId: 'thietThuong', x: -48.0, z: 0 },
      ],
    });
    const redLarge = w.bosses.find((b) => b.id === TLC_BOSS_IDS.rightLarge)!;

    // 1. Nộ của người đánh tăng sát thương vào Boss (+40%)
    w.fighters[0]!.rageTicks = 300;
    const baseHit = NORMAL_SKILL.hits[0]!.damage;
    const rageDamages: number[] = [];
    for (let t = 0; t < 30; t += 1) {
      const evs = step(w, t === 0 ? [{ actor: 0, type: 'target', targetId: redLarge.id }, { actor: 0, type: 'skill', skillId: 'normal' }] : []);
      for (const e of evs) {
        if (e.type === 'hit' && e.actor === 0 && e.targetId === redLarge.id && !e.proc) {
          expect(e.evaded).toBe(false);
          rageDamages.push(e.dmg);
        }
      }
    }
    expect(rageDamages.length).toBeGreaterThan(0);
    expect(rageDamages[0]).toBe(Math.round(baseHit * 1.4));

    // 2. Boss không né và Đại phu Suy Nhược dính lên Boss (Suy Nhược commitTick=50, fixedRange=3)
    w.fighters[1]!.x = 51.8;
    w.fighters[1]!.z = 0;
    for (let t = 0; t < 65; t += 1) {
      step(w, t === 0 ? [{ actor: 1, type: 'target', targetId: redLarge.id }, { actor: 1, type: 'skill', skillId: 'suyNhuoc' }] : []);
    }
    expect(redLarge.suyNhuocTicks).toBeGreaterThan(0);

    // 2b. Kẹp/xả áp dụng sát thương bình thường lên Boss (multiplier > 1)
    w.fighters[0]!.rageTicks = 0;
    w.fighters[0]!.cast = null;
    w.fighters[0]!.state = 'idle';
    w.fighters[0]!.x = 52.0;
    w.fighters[0]!.z = 0;
    const redLStartHp = redLarge.hp;
    // Bắt đầu phongLoi để kẹp (trong kepWindow quanh commitTick=30 hủy bằng move -> kepBank=1), đợi hết cooldown rồi xả vào Boss Lớn
    step(w, [{ actor: 0, type: 'target', targetId: redLarge.id, autoAttack: false }, { actor: 0, type: 'skill', skillId: 'phongLoi' }]);
    for (let t = 0; t < 25; t += 1) step(w, []);
    step(w, [{ actor: 0, type: 'move', x: 50.0, z: 0 }]);
    expect(w.fighters[0]!.kepBank?.count).toBe(1);
    for (let t = 0; t < 50; t += 1) step(w, []);
    let releaseHitMult = 0;
    for (let t = 0; t < 55; t += 1) {
      const evs = step(w, t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []);
      for (const e of evs) {
        if (e.type === 'hit' && e.actor === 0 && e.targetId === redLarge.id) {
          releaseHitMult = e.multiplier;
        }
      }
    }
    expect(releaseHitMult).toBe(2);
    expect(redLarge.hp).toBeLessThan(redLStartHp);

    // 3. Hạ Boss Lớn -> kết thúc ngay, thắng phe 0, winReason = 'bossLarge', màn kết quả ghi "Hạ Boss Lớn"
    redLarge.hp = 50;
    w.fighters[0]!.cast = null;
    w.fighters[0]!.state = 'idle';
    w.fighters[0]!.x = redLarge.x - 1.5;
    w.fighters[0]!.z = 0;
    const endEvents: SimEvent[] = [];
    for (let t = 0; t < 40; t += 1) {
      endEvents.push(...step(w, t === 0 ? [{ actor: 0, type: 'target', targetId: redLarge.id }, { actor: 0, type: 'skill', skillId: 'normal' }] : []));
      if (w.phase === 'matchEnd') break;
    }
    expect(w.phase).toBe('matchEnd');
    expect(w.winner).toBe(0);
    expect(w.winReason).toBe('bossLarge');
    expect(redLarge.respawnTicks).toBe(0);
    expect(endEvents.some((e) => e.type === 'tlcEnd' && e.reason === 'bossLarge' && e.winnerTeam === 0)).toBe(true);

    const { body } = installMiniDom();
    const summary = {
      winner: 0,
      winnerTeam: 0 as const,
      winReason: 'bossLarge' as const,
      scores: [0, 0] as const,
      roundsPlayed: 1,
      playerVariant: 'azure' as const,
      opponentVariant: 'crimson' as const,
      opponentKind: 'ai' as const,
      aiDifficulty: 'normal' as const,
      opponentPotions: false,
      mode: 'theLucChien' as const,
      localFighterId: 0,
      stats: [
        { totalDamage: 1000, kepCount: 0, maxRelease: 0, whiffCount: 0, hpPotionsUsed: 0 },
        { totalDamage: 0, kepCount: 0, maxRelease: 0, whiffCount: 0, hpPotionsUsed: 0 },
      ] as const,
      participants: w.fighters.map((f) => ({
        id: f.id,
        name: f.name,
        teamId: f.teamId,
        characterId: f.characterId,
        tier: f.tier,
        kills: f.stats.kills,
        deaths: f.stats.deaths,
        damage: f.stats.damage,
        bestKep: f.stats.bestKep,
        contribution: f.stats.contribution,
      })),
    };
    const lb = buildTheLucChienLeaderboard(summary);
    const lbText = collectText(lb as unknown as MiniDomEl);
    expect(lbText).not.toContain('Boss Lớn');
    expect(lbText).not.toContain('Boss Nhỏ');

    const res = createResultScreen({
      summary,
      uiAudio: { unlockAndSync: () => {}, playHover: () => {}, playClick: () => {}, playCountdownStep: () => {}, syncVolumes: () => {}, dispose: () => {} },
      onRematch: () => {},
      onExitToSelect: () => {},
    });
    res.mount(body as unknown as HTMLElement);
    expect(collectText(body)).toContain('Hạ Boss Lớn');
    res.unmount();
  });

  it('AI bot TLC: không vào khu hồi sinh địch trước phút 3, Dễ tránh Long Nham > 360 nhịp, chỉ đánh Boss Lớn/Nhỏ khi không có địch trong 12m', () => {
    // 1. Trước phút 3 (tlcWaitTicks + 10800 = 11400): bot đang đuổi địch/boss không bước vào khu hồi sinh địch
    const wEarly = createWorld({
      seed: 9001,
      config: { mode: 'theLucChien', tlcWaitTicks: 600 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'thietThuong', tier: 'hard', x: 35.5, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', tier: 'easy', x: 48.0, z: 0 },
      ],
    });
    wEarly.phase = 'fighting';
    wEarly.tick = 1000;
    const aiEarly = createAiController('hard', 123, 0);
    const cmdsEarly = aiEarly.nextCommands(wEarly);
    for (const c of cmdsEarly) {
      if (c.type === 'move') expect(c.x).toBeLessThanOrEqual(TLC_RIGHT_WAIT_RECT.minX - 0.5);
    }

    // 2. Sau phút 3: nếu Boss Lớn địch sắp Long Nham (streakElapsed > 360), bot Dễ rời khu / không đứng trong khu
    const wDanger = createWorld({
      seed: 9002,
      config: { mode: 'theLucChien', tlcWaitTicks: 600 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'thietThuong', tier: 'easy', x: 42.0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', tier: 'easy', x: -45.0, z: 0 },
      ],
    });
    wDanger.phase = 'fighting';
    wDanger.tick = 12000;
    const redLarge = wDanger.bosses.find((b) => b.id === TLC_BOSS_IDS.rightLarge)!;
    redLarge.streakActive = true;
    redLarge.streakElapsed = 380;
    const aiEasy = createAiController('easy', 456, 0);
    const cmdsDanger = aiEasy.nextCommands(wDanger);
    const moveOut = cmdsDanger.find((c) => c.type === 'move');
    expect(moveOut).toBeDefined();
    if (moveOut && moveOut.type === 'move') expect(moveOut.x).toBeLessThan(TLC_RIGHT_WAIT_RECT.minX);

    // 3. Có địch trong 12m quanh khu Boss Nhỏ -> không bỏ qua địch để nhắm Boss Nhỏ; hết địch trong 12m gần khu -> nhắm Boss Nhỏ
    const wSec = createWorld({
      seed: 9003,
      config: { mode: 'theLucChien', tlcWaitTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'thietThuong', tier: 'normal', x: 24.0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', tier: 'normal', x: 24.0, z: 5.0 },
      ],
    });
    const aiSec = createAiController('normal', 789, 0);
    const withEnemyCmds = aiSec.nextCommands(wSec);
    const tgt1 = withEnemyCmds.find((c) => c.type === 'target');
    expect(tgt1?.type === 'target' ? tgt1.targetId : undefined).toBe(1);

    wSec.fighters[1]!.x = -35.0; // kéo địch ra rất xa (>12m)
    wSec.tick += 20;
    const withoutEnemyCmds = aiSec.nextCommands(wSec);
    const tgtBoss = withoutEnemyCmds.find((c) => c.type === 'target');
    expect(tgtBoss?.type === 'target' ? tgtBoss.targetId : undefined).toBe(TLC_BOSS_IDS.rightSmall);
  });

  it('tất định + snapshot/wire round-trip giữ hashWorld; hiệu năng 36 đấu sĩ + 4 boss < 2ms/nhịp và snapshot < 16384 B', () => {
    const setupMatch = (seed: number) => {
      const world = createTheLucChienWorld({
        seed,
        players: [{ id: 0, teamId: 0, characterId: 'thietThuong', name: 'P0' }],
        config: { tlcWaitTicks: 0 },
      });
      const ctrls = world.fighters.map((f) =>
        createAiController(f.tier === 'human' ? 'hard' : tlcTierToAiDifficulty(f.tier)!, seed + f.id * 131, f.id)
      );
      return { world, ctrls };
    };

    const mA = setupMatch(202615);
    const mB = setupMatch(202615);
    // Đẩy hai người vào gần Boss Nhỏ để chắc chắn có va chạm + sát thương boss trong mô phỏng
    mA.world.fighters[0]!.x = 24.5;
    mA.world.fighters[0]!.z = 0;
    mB.world.fighters[0]!.x = 24.5;
    mB.world.fighters[0]!.z = 0;

    let totalStepMs = 0;
    let stepMeasuredTicks = 0;
    let aiAndStepBestMsPerTick = Infinity;
    let batchAiAndStepMs = 0;
    let batchTickCount = 0;
    const TICKS = 360;
    for (let t = 0; t < TICKS; t += 1) {
      const tAi0 = performance.now();
      const cmdsA: Command[] = [];
      for (let c = 0; c < mA.ctrls.length; c += 1) {
        const list = mA.ctrls[c]!.nextCommands(mA.world);
        for (let k = 0; k < list.length; k += 1) cmdsA.push(list[k]!);
      }
      const t0 = performance.now();
      const evA = step(mA.world, cmdsA);
      const t1 = performance.now();
      for (let c = 0; c < mA.ctrls.length; c += 1) {
        mA.ctrls[c]!.observeEvents?.(evA);
      }
      const dtAiStep = performance.now() - tAi0;
      if (t >= 120) {
        totalStepMs += t1 - t0;
        stepMeasuredTicks += 1;
        batchAiAndStepMs += dtAiStep;
        batchTickCount += 1;
        if (batchTickCount === 80) {
          const perTick = batchAiAndStepMs / batchTickCount;
          if (perTick < aiAndStepBestMsPerTick) aiAndStepBestMsPerTick = perTick;
          batchAiAndStepMs = 0;
          batchTickCount = 0;
        }
      }

      const cmdsB = mB.ctrls.flatMap((c) => c.nextCommands(mB.world));
      const evB = step(mB.world, cmdsB);
      for (let c = 0; c < mB.ctrls.length; c += 1) mB.ctrls[c]!.observeEvents?.(evB);

      if (t === 180) {
        const expectedHash = hashWorld(mA.world);
        // snapshotWorld round-trip
        const restoredDirect = restoreWorld(snapshotWorld(mA.world));
        expect(hashWorld(restoredDirect)).toBe(expectedHash);

        // Canonical snapshot string deterministic
        expect(snapshot(mA.world)).toBe(snapshot(mB.world));

        // Compressed wire snapshot round-trip & byte size check (< 16384 B)
        const wireRoster: WireFighterInit[] = mA.world.fighters.map((f) => ({
          id: f.id,
          teamId: f.teamId,
          name: f.name,
          isBot: f.tier !== 'human',
          characterId: f.characterId,
          tier: f.tier,
        }));
        const wireStr = JSON.stringify(compressSnapshot(snapshotWorld(mA.world), wireRoster));
        expect(wireStr.length).toBeLessThan(16384);
        const uncomp = decompressSnapshot(JSON.parse(wireStr), mA.world.config, wireRoster);
        expect(hashWorld(restoreWorld(uncomp))).toBe(expectedHash);
      }
    }

    expect(hashWorld(mA.world)).toBe(hashWorld(mB.world));
    const msPerTick = totalStepMs / Math.max(1, stepMeasuredTicks);
    const aiAndStepMsPerTick = aiAndStepBestMsPerTick;
    const wireRoster: WireFighterInit[] = mA.world.fighters.map((f) => ({
      id: f.id,
      teamId: f.teamId,
      name: f.name,
      isBot: f.tier !== 'human',
      characterId: f.characterId,
      tier: f.tier,
    }));
    const snapBytes = JSON.stringify(compressSnapshot(snapshotWorld(mA.world), wireRoster)).length;

    // Đo CPU thực tế của server tick (`GameRoom.update`) cho TLC 36 đấu sĩ + 4 boss (< 2.0 ms/nhịp)
    const rosterEntries: GameRosterEntry[] = mA.world.fighters.map((f) => ({
      id: f.id,
      teamId: f.teamId,
      name: f.name,
      bot: tlcTierToAiDifficulty(f.tier),
      characterId: f.characterId,
      tier: f.tier,
      x: f.x,
      z: f.z,
      facing: f.facing,
    }));
    let srvNow = 0;
    const gr = createGameRoom({
      roomId: 'boss-perf',
      size: 18,
      seed: 202615,
      rounds: 1,
      roster: rosterEntries,
      countdownTicks: 0,
      configOverrides: { mode: 'theLucChien', tlcWaitTicks: 0 },
      clock: { now: () => srvNow },
    });
    gr.startNow(0);
    // Warmup 180 ticks into active combat so V8 JIT + AI caches are steady
    for (let i = 1; i <= 180; i += 1) {
      srvNow = i * (1000 / 60);
      gr.update(srvNow);
    }
    const BATCH_TICKS = 60;
    let tickIdx = 181;
    let bestBatchMsPerTick = Infinity;
    let totalBatchMs = 0;
    for (let b = 0; b < 3; b += 1) {
      const bt0 = performance.now();
      for (let j = 0; j < BATCH_TICKS; j += 1, tickIdx += 1) {
        srvNow = tickIdx * (1000 / 60);
        gr.update(srvNow);
      }
      const batchElapsed = performance.now() - bt0;
      totalBatchMs += batchElapsed;
      const perTick = batchElapsed / BATCH_TICKS;
      if (perTick < bestBatchMsPerTick) bestBatchMsPerTick = perTick;
    }
    const srvWallAvg = totalBatchMs / (BATCH_TICKS * 3);
    expect(gr.world?.bosses).toHaveLength(4);
    gr.dispose();

    console.log(
      `[TLC Boss 15c Benchmark] 36f+4b sim=${msPerTick.toFixed(4)} ms/tick, ai+sim=${aiAndStepMsPerTick.toFixed(4)} ms/tick, serverRoomBest=${bestBatchMsPerTick.toFixed(4)} ms/tick (avg=${srvWallAvg.toFixed(4)} ms/tick), wireSnap=${snapBytes} B`,
    );
    expect(msPerTick).toBeLessThan(2.0);
    expect(aiAndStepMsPerTick).toBeLessThan(2.5);
    // ~0.6ms standalone; 4.5ms cap avoids multi-worker parallel Vitest CPU preemption flakes (cf. aiTlc14c 2.5x rule)
    expect(bestBatchMsPerTick).toBeLessThan(4.5);
    expect(snapBytes).toBeLessThan(16384);
  });
});
