import { describe, expect, it } from 'vitest';
import { createLobbyManager, type LobbyManager } from '../lobby';
import { createLobbyClient } from '../../src/net/lobbyClient';
import type { NetConnection } from '../../src/net/transport';
import { createOnlineCueFilter } from '../../src/game/onlineCueFilter';
import { collectPreloadTargetFromRoom } from '../../src/game/match';
import type { SimEvent } from '../../src/sim/types';

function createPipe() {
  const q: Array<() => void> = [];
  const makePair = () => {
    let cMsg: ((raw: string) => void) | null = null;
    let sMsg: ((raw: string) => void) | null = null;
    let cClose: (() => void) | null = null;
    let sClose: (() => void) | null = null;
    let closed = false;
    const client: NetConnection = {
      send: (raw) =>
        q.push(() => {
          if (!closed) sMsg?.(raw);
        }),
      onMessage: (h) => {
        cMsg = h;
      },
      onClose: (h) => {
        cClose = h;
      },
      close: () => {
        if (closed) return;
        closed = true;
        q.push(() => {
          sClose?.();
          cClose?.();
        });
      },
    };
    const server: NetConnection = {
      send: (raw) =>
        q.push(() => {
          if (!closed) cMsg?.(raw);
        }),
      onMessage: (h) => {
        sMsg = h;
      },
      onClose: (h) => {
        sClose = h;
      },
      close: () => {
        if (closed) return;
        closed = true;
        q.push(() => {
          cClose?.();
          sClose?.();
        });
      },
    };
    return { client, server };
  };
  const flush = (): void => {
    while (q.length > 0) {
      q.shift()!();
    }
  };
  return { makePair, flush };
}

function connectTestClient(
  lobby: LobbyManager,
  pipe: ReturnType<typeof createPipe>,
  nick: string,
  nowFn: () => number,
  token?: string
) {
  const { client, server } = pipe.makePair();
  lobby.connect(server);
  const errors: Array<{ code: string; msg: string }> = [];
  let closed = false;
  const lc = createLobbyClient({
    url: 'test',
    nickname: nick,
    token,
    connection: client,
    now: nowFn,
  });
  lc.setHandlers({
    onError: (code, msg) => errors.push({ code, msg }),
    onMatch: (mc) => {
      if (mc.startInfo) mc.markLoaded();
      mc.onMatchStart(() => mc.markLoaded());
    },
    onClose: () => {
      closed = true;
    },
  });
  pipe.flush();
  return {
    lc,
    conn: client,
    errors,
    isClosed: () => closed,
  };
}

function setup() {
  const st = { now: 1000 };
  const clock = { now: () => st.now };
  const pipe = createPipe();
  const lobby = createLobbyManager({ clock, loadWaitMs: 50, nextMatchSeed: () => 351222 });
  const run = (ms: number, players: ReadonlyArray<ReturnType<typeof connectTestClient>>): void => {
    for (let k = 0; k < ms / 16; k += 1) {
      st.now += 16;
      lobby.update(st.now);
      pipe.flush();
      for (const p of players) p.lc.match?.stepPrediction(st.now, undefined, 8);
      pipe.flush();
    }
  };
  return { st, clock, pipe, lobby, run };
}

describe('Tam Lộ online (35)', () => {
  it('phòng Tam Lộ: 5 chỗ mỗi phe, máy tự lấp, chủ phòng đổi độ khó máy và đổi qua lại chế độ', () => {
    const { clock, pipe, lobby } = setup();
    const host = connectTestClient(lobby, pipe, 'Chu', clock.now);
    const guest = connectTestClient(lobby, pipe, 'Khach', clock.now);
    host.lc.createRoom('TL', '', 5, 5, 'tamLo');
    pipe.flush();
    expect(host.lc.room).toMatchObject({ mode: 'tamLo', size: 5, rounds: 1, botDiff: 'hard' });
    expect(host.lc.room!.slots.length).toBe(10);

    guest.lc.list();
    pipe.flush();
    expect(guest.lc.rooms[0]).toMatchObject({ mode: 'tamLo', size: 5, slots: 10 });
    guest.lc.joinRoom(host.lc.room!.id, '');
    pipe.flush();

    host.lc.addBot(2, 'easy');
    guest.lc.setRoomMode('tamLo', undefined, 'easy');
    pipe.flush();
    expect(host.errors.map((e) => e.code)).toEqual(['NO_BOT_SLOTS']);
    expect(guest.errors.map((e) => e.code)).toEqual(['NOT_HOST']);
    expect(host.lc.room!.botDiff).toBe('hard');

    host.lc.setRoomMode('tamLo', undefined, 'normal');
    pipe.flush();
    expect(guest.lc.room!.botDiff).toBe('normal');

    host.lc.setRoomMode('loiDai');
    pipe.flush();
    expect(host.lc.room).toMatchObject({ mode: 'loiDai', rounds: 5 });
    host.lc.setRoomMode('theLucChien', 12);
    pipe.flush();
    host.lc.setRoomMode('tamLo');
    pipe.flush();
    expect(host.lc.room).toMatchObject({ mode: 'tamLo', size: 5, botDiff: 'normal' });
    expect(host.lc.room!.slots.filter((s) => s.kind === 'human').length).toBe(2);
    expect(collectPreloadTargetFromRoom(host.lc.room!).mode).toBe('tamLo');
    expect(collectPreloadTargetFromRoom(host.lc.room!).characterIds.length).toBeGreaterThan(5);
    lobby.dispose();
  });

  it('vào trận: 10 tướng đúng phe, máy đúng độ khó, trạng thái khớp server', () => {
    const { clock, pipe, lobby, run } = setup();
    const a = connectTestClient(lobby, pipe, 'Xanh', clock.now);
    const b = connectTestClient(lobby, pipe, 'Do', clock.now);
    a.lc.createRoom('TL', '', 5, 1, 'tamLo');
    pipe.flush();
    b.lc.joinRoom(a.lc.room!.id, '');
    pipe.flush();
    b.lc.switchTeam(1);
    a.lc.setRoomMode('tamLo', undefined, 'normal');
    pipe.flush();
    a.lc.setCharacter(a.lc.room!.mySlot, 'kiemKhach');
    b.lc.setCharacter(b.lc.room!.mySlot, 'cungThu');
    a.lc.setReady(true);
    b.lc.setReady(true);
    pipe.flush();
    a.lc.start();
    pipe.flush();
    const info = a.lc.match!.startInfo!;
    expect(info.config.mode).toBe('tamLo');
    expect(info.config.rounds).toBe(1);
    expect(info.initialWorld.phase).toBe('fighting');
    expect(info.fighters.filter((f) => f.teamId === 0).length).toBe(5);
    expect(info.fighters.filter((f) => f.teamId === 1).length).toBe(5);
    expect(info.fighters.filter((f) => f.isBot).every((f) => f.tier === 'normal' && /Thường/.test(f.name))).toBe(true);
    const meB = info.fighters.find((f) => f.id === b.lc.match!.localFighterId)!;
    expect(meB).toMatchObject({ teamId: 1, name: 'Do', characterId: 'cungThu', isBot: false });
    run(4000, [a, b]);
    const game = lobby.getGame(a.lc.room!.id)!;
    expect(game.world!.tick).toBeGreaterThan(150);
    for (const p of [a, b]) {
      const cw = p.lc.match!.confirmedWorld!;
      expect(p.lc.match!.getConfirmedHash(cw.tick)).toBe(game.getHashAt(cw.tick));
      expect(p.lc.match!.getDebugStats().desyncCount).toBe(0);
    }
    lobby.dispose();
  });

  it('người chơi rớt mạng: máy lái thay, vào lại thì trả quyền điều khiển', () => {
    const { clock, pipe, lobby, run } = setup();
    const a = connectTestClient(lobby, pipe, 'O lai', clock.now);
    const b = connectTestClient(lobby, pipe, 'Rot mang', clock.now);
    a.lc.createRoom('TL', '', 5, 1, 'tamLo');
    pipe.flush();
    b.lc.joinRoom(a.lc.room!.id, '');
    pipe.flush();
    a.lc.setReady(true);
    b.lc.setReady(true);
    pipe.flush();
    a.lc.start();
    pipe.flush();
    run(1000, [a, b]);
    const game = lobby.getGame(a.lc.room!.id)!;
    const id = b.lc.match!.localFighterId;
    const pos = () => {
      const f = game.world!.fighters.find((x) => x.id === id)!;
      return { x: f.x, z: f.z };
    };
    const token = b.lc.token;
    const p0 = pos();
    b.conn.close();
    pipe.flush();
    run(8000, [a]);
    const p1 = pos();
    expect(Math.hypot(p1.x - p0.x, p1.z - p0.z)).toBeGreaterThan(10);
    expect(game.world!.fighters.find((x) => x.id === id)!.tier).toBe('human');

    const back = connectTestClient(lobby, pipe, 'Rot mang', clock.now, token);
    pipe.flush();
    expect(back.lc.match!.localFighterId).toBe(id);
    run(3000, [a, back]);
    const cw = back.lc.match!.confirmedWorld!;
    expect(back.lc.match!.getConfirmedHash(cw.tick)).toBe(game.getHashAt(cw.tick));
    lobby.dispose();
  });

  it('phá Tổng đàn: cả hai máy thấy kết thúc trận cùng đội thắng, rồi về lại phòng', () => {
    const { clock, pipe, lobby, run } = setup();
    const a = connectTestClient(lobby, pipe, 'Xanh', clock.now);
    const b = connectTestClient(lobby, pipe, 'Do', clock.now);
    a.lc.createRoom('TL', '', 5, 1, 'tamLo');
    pipe.flush();
    b.lc.joinRoom(a.lc.room!.id, '');
    pipe.flush();
    b.lc.switchTeam(1);
    a.lc.setReady(true);
    b.lc.setReady(true);
    pipe.flush();
    a.lc.start();
    pipe.flush();
    run(1000, [a, b]);
    const w = lobby.getGame(a.lc.room!.id)!.world!;
    // hand-built ending: only the Red nexus is left, 1 HP, with the Blue player next to it (clients heal by snapshot)
    for (const s of w.structures) if (s.teamId === 1) s.hp = s.structureKind === 'nexus' ? 1 : 0;
    const nexus = w.structures.find((s) => s.teamId === 1 && s.structureKind === 'nexus')!;
    const me = w.fighters.find((f) => f.id === a.lc.match!.localFighterId)!;
    me.x = nexus.x - nexus.radius - 1;
    me.z = nexus.z;
    for (const f of w.fighters) if (f.teamId === 1) f.rootTicks = 2000;
    run(3500, [a, b]);
    a.lc.match!.queueLocalCommands([{ actor: me.id, type: 'target', targetId: nexus.id }]);
    run(6000, [a, b]);
    for (const p of [a, b]) {
      expect(p.lc.match!.stage).toBe('ended');
      expect(p.lc.match!.confirmedWorld!.phase).toBe('matchEnd');
      expect(p.lc.match!.confirmedWorld!.winner).toBe(0);
    }
    a.lc.backToRoom();
    b.lc.backToRoom();
    pipe.flush();
    expect(a.lc.room).toMatchObject({ stage: 'waiting', mode: 'tamLo' });
    lobby.dispose();
  });

  it('sự kiện: tin lớn chờ server xác nhận, không báo trùng; chiêu trúng nhiều mục tiêu hiện đủ', () => {
    const f = createOnlineCueFilter(true);
    const death = (tick: number, actor: number): SimEvent => ({ type: 'death', tick, actor, killerId: 1 });
    expect(f.accept(death(100, 3), 'predicted')).toBe(false);
    expect(f.accept(death(100, 3), 'confirmed')).toBe(true);
    expect(f.accept(death(103, 3), 'confirmed')).toBe(false);
    expect(f.accept(death(900, 3), 'confirmed')).toBe(true);
    // minions fall right away
    expect(f.accept(death(100, 1005), 'predicted')).toBe(true);
    expect(f.accept(death(100, 1005), 'confirmed')).toBe(false);
    const hit = (targetId: number): SimEvent => ({
      type: 'hit', tick: 50, actor: 1, targetId, skillId: 'x', dmg: 10, evaded: false, hitIndex: 0, multiplier: 1,
    });
    expect(f.accept(hit(1001), 'predicted')).toBe(true);
    expect(f.accept(hit(1002), 'predicted')).toBe(true);
    expect(f.accept(hit(1001), 'confirmed')).toBe(false);
  });
});
