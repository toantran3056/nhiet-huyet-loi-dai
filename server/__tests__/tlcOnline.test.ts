import { describe, expect, it } from 'vitest';
import { createLobbyManager, type LobbyManager } from '../lobby';
import { createGameRoom, type GameRosterEntry } from '../room';
import { createLobbyClient } from '../../src/net/lobbyClient';
import {
  LOBBY_TLC_TEAM_MAX,
  compressSnapshot,
  decompressSnapshot,
} from '../../src/net/protocol';
import type { NetConnection } from '../../src/net/transport';
import {
  buildTheLucChienRoster,
  createWorld,
  hashWorld,
  restoreWorld,
  snapshotWorld,
  step,
} from '../../src/sim';
import type { FighterInit } from '../../src/sim/types';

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

describe('Thế Lực Chiến Online (14d)', () => {
  it('tạo phòng TLC 18v18, hiện chế độ trong danh sách, cấm thêm bot thủ công, cho phép cùng phái và bắt đầu chỉ với 1 người', () => {
    let now = 1000;
    const clock = { now: () => now };
    const pipe = createPipe();
    const lobby = createLobbyManager({ clock, loadWaitMs: 50, nextMatchSeed: () => 202614 });

    const p1 = connectTestClient(lobby, pipe, 'ChuPhong', clock.now);
    const p2 = connectTestClient(lobby, pipe, 'KhachA', clock.now);
    const p3 = connectTestClient(lobby, pipe, 'KhachB', clock.now);

    // Tạo phòng Lôi đài trước để đảm bảo giữ nguyên hành vi (không phát `mode` khi là Lôi đài)
    p1.lc.createRoom('LoiDaiRoom', '', 5, 3, 'loiDai');
    pipe.flush();
    p2.lc.list();
    pipe.flush();
    const ldSummary = p2.lc.rooms.find((r) => r.name === 'LoiDaiRoom');
    expect(ldSummary).toBeDefined();
    expect(ldSummary?.size).toBe(5);
    expect(ldSummary?.mode).toBeUndefined();
    p1.lc.leaveRoom();
    pipe.flush();

    // Tạo phòng TLC
    p1.lc.createRoom('ChienTruongTLC', '1234', 18, 5, 'theLucChien');
    pipe.flush();
    expect(p1.lc.room).not.toBeNull();
    expect(p1.lc.room?.mode).toBe('theLucChien');
    expect(p1.lc.room?.size).toBe(LOBBY_TLC_TEAM_MAX);
    expect(p1.lc.room?.slots.length).toBe(36);
    expect(p1.lc.room?.rounds).toBe(1);

    p2.lc.list();
    pipe.flush();
    const tlcSummary = p2.lc.rooms.find((r) => r.name === 'ChienTruongTLC');
    expect(tlcSummary).toEqual({
      id: p1.lc.room!.id,
      name: 'ChienTruongTLC',
      balance: 'v2',
      mode: 'theLucChien',
      size: 18,
      humans: 1,
      slots: 36,
      fighters: [1, 0],
      locked: true,
      stage: 'waiting',
    });

    // Không cho thêm/bớt bot thủ công trong phòng TLC
    p1.lc.addBot(1, 'normal');
    p1.lc.removeBot(1);
    pipe.flush();
    expect(p1.errors.map((e) => e.code)).toEqual(['NO_BOT_SLOTS', 'NO_BOT_SLOTS']);

    // Một người ở 1 phe + sẵn sàng -> được phép bắt đầu
    expect(p1.lc.room?.canStart).toBe(false);
    p1.lc.setReady(true);
    pipe.flush();
    expect(p1.lc.room?.canStart).toBe(true);

    // 2 khách vào 2 phe, chọn tự do cùng nhân vật và sẵn sàng
    p2.lc.joinRoom(p1.lc.room!.id, '1234');
    p3.lc.joinRoom(p1.lc.room!.id, '1234');
    pipe.flush();

    p2.lc.switchTeam(0);
    p3.lc.switchTeam(1);
    pipe.flush();
    expect(p2.lc.room?.slots[p2.lc.room.mySlot]?.team).toBe(0);
    expect(p3.lc.room?.slots[p3.lc.room.mySlot]?.team).toBe(1);

    p1.lc.setCharacter(p1.lc.room!.mySlot, 'kiemKhach');
    p2.lc.setCharacter(p2.lc.room!.mySlot, 'kiemKhach');
    p3.lc.setCharacter(p3.lc.room!.mySlot, 'daoKhach');
    pipe.flush();
    expect(p2.lc.room?.slots[p2.lc.room.mySlot]?.char).toBe('kiemKhach');
    expect(p3.lc.room?.slots[p3.lc.room.mySlot]?.char).toBe('daoKhach');

    p1.lc.setReady(true);
    p2.lc.setReady(true);
    pipe.flush();
    expect(p1.lc.room?.canStart).toBe(false);

    p3.lc.setReady(true);
    pipe.flush();
    expect(p1.lc.room?.canStart).toBe(true);

    lobby.dispose();
  });

  it('cho phép tối đa 18 người mỗi phe (36 người cả phòng) và báo TEAM_FULL ở người thứ 19', () => {
    let now = 0;
    const clock = { now: () => now };
    const pipe = createPipe();
    const lobby = createLobbyManager({ clock, maxRooms: 8 });

    const host = connectTestClient(lobby, pipe, 'Host0', clock.now);
    host.lc.createRoom('FullTeamTLC', '', 18, 1, 'theLucChien');
    pipe.flush();
    const roomId = host.lc.room!.id;

    // Thêm 18 người (tổng 19): tất cả người vào sau cố chuyển sang phe Xanh (team 0)
    const team0Count = (): number =>
      host.lc.room!.slots.filter((s) => s.team === 0 && s.kind === 'human').length;

    const extras: Array<ReturnType<typeof connectTestClient>> = [];
    for (let i = 1; i <= 18; i += 1) {
      const c = connectTestClient(lobby, pipe, `P${i}`, clock.now);
      extras.push(c);
      c.lc.joinRoom(roomId, '');
      pipe.flush();
      c.lc.switchTeam(0);
      pipe.flush();
    }
    expect(team0Count()).toBe(18);
    expect(extras.some((c) => c.errors.some((e) => e.code === 'TEAM_FULL'))).toBe(true);
    lobby.dispose();
  });

  it('server chọn seed ngẫu nhiên và phát roster 36 đấu sĩ khớp hệt buildTheLucChienRoster tới mọi client; hash khớp qua cổng mở', () => {
    let now = 0;
    const clock = { now: () => now };
    const pipe = createPipe();
    const fixedSeed = 987654321;
    const lobby = createLobbyManager({ clock, loadWaitMs: 60, nextMatchSeed: () => fixedSeed });

    const p1 = connectTestClient(lobby, pipe, 'Blue1', clock.now);
    const p2 = connectTestClient(lobby, pipe, 'Blue2', clock.now);
    const p3 = connectTestClient(lobby, pipe, 'Red1', clock.now);

    p1.lc.createRoom('RosterSync', '', 18, 1, 'theLucChien');
    pipe.flush();
    const roomId = p1.lc.room!.id;
    p2.lc.joinRoom(roomId, '');
    p3.lc.joinRoom(roomId, '');
    pipe.flush();

    // Ép đúng 2 Xanh (p1, p2) + 1 Đỏ (p3)
    p2.lc.switchTeam(0);
    p3.lc.switchTeam(1);
    pipe.flush();
    p1.lc.setCharacter(p1.lc.room!.mySlot, 'thietThuong');
    p2.lc.setCharacter(p2.lc.room!.mySlot, 'kiemKhach');
    p3.lc.setCharacter(p3.lc.room!.mySlot, 'cungThu');
    p1.lc.setReady(true);
    p2.lc.setReady(true);
    p3.lc.setReady(true);
    pipe.flush();

    p1.lc.start();
    pipe.flush();

    const s1 = p1.lc.match?.startInfo;
    const s2 = p2.lc.match?.startInfo;
    const s3 = p3.lc.match?.startInfo;
    expect(s1).toBeTruthy();
    expect(s1!.seed).toBe(fixedSeed);
    expect(s2!.seed).toBe(fixedSeed);
    expect(s3!.seed).toBe(fixedSeed);
    expect(s1!.fighters.length).toBe(36);
    expect(s1!.config.countdownTicks).toBe(0);
    expect(s1!.config.mode).toBe('theLucChien');
    expect(s1!.initialWorld.phase).toBe('tlcWait');

    // Khớp hệt roster của sim với cùng inputs & seed
    const expectedRoster = buildTheLucChienRoster(
      [
        { teamId: 0, characterId: 'thietThuong', name: 'Blue1' },
        { teamId: 0, characterId: 'kiemKhach', name: 'Blue2' },
        { teamId: 1, characterId: 'cungThu', name: 'Red1' },
      ],
      fixedSeed
    );
    expect(
      s1!.fighters.map((f) => ({
        id: f.id,
        teamId: f.teamId,
        characterId: f.characterId,
        tier: f.tier ?? 'human',
        x: f.x,
        z: f.z,
        facing: f.facing,
      }))
    ).toEqual(
      expectedRoster.map((r) => ({ id: r.id, teamId: r.teamId, characterId: r.characterId, tier: r.tier, x: r.spawn.x, z: r.spawn.z, facing: r.spawn.facing }))
    );
    expect(s1!.initialWorld.fighters.map((f) => f.tier)).toEqual(expectedRoster.map((r) => r.tier));
    expect(s2!.fighters).toEqual(s1!.fighters);
    expect(s3!.fighters).toEqual(s1!.fighters);

    // Chạy qua load gate + qua tlcWaitTicks (600) tới ~660
    const stepMs = 1000 / 60;
    const game = lobby.getGame(roomId)!;
    for (let k = 0; k < 950; k += 1) {
      now += stepMs;
      lobby.update(now);
      pipe.flush();
      for (const p of [p1, p2, p3]) {
        p.lc.match?.stepPrediction(now, undefined, 8);
      }
      pipe.flush();
      if (game.world!.tick >= 660) break;
    }

    expect(game.world!.tick).toBeGreaterThanOrEqual(660);
    expect(game.world!.phase).toBe('fighting');
    for (const p of [p1, p2, p3]) {
      const cw = p.lc.match!.confirmedWorld!;
      expect(cw).toBeTruthy();
      expect(cw.fighters.length).toBe(36);
      expect(p.lc.match!.getConfirmedHash(cw.tick)).toBe(game.getHashAt(cw.tick));
    }
    lobby.dispose();

    // Không truyền nextMatchSeed -> 2 trận liên tiếp dùng seed ngẫu nhiên khác nhau
    const l2 = createLobbyManager({ clock });
    const a = connectTestClient(l2, pipe, 'SeedA', clock.now);
    const b = connectTestClient(l2, pipe, 'SeedB', clock.now);
    a.lc.createRoom('R1', '', 18, 1, 'theLucChien');
    b.lc.createRoom('R2', '', 18, 1, 'theLucChien');
    pipe.flush();
    a.lc.setReady(true);
    b.lc.setReady(true);
    pipe.flush();
    a.lc.start();
    b.lc.start();
    pipe.flush();
    expect(a.lc.match!.startInfo!.seed).not.toBe(b.lc.match!.startInfo!.seed);
    l2.dispose();
  });

  it('người chơi rớt mạng giữa trận được AI khó điều khiển thay (giữ tier human) và quay lại lấy lại quyền điều khiển; đóng phòng khi cả nhà rời', () => {
    let now = 0;
    const clock = { now: () => now };
    const pipe = createPipe();
    const lobby = createLobbyManager({
      clock,
      loadWaitMs: 40,
      emptyRoomCloseMs: 15_000,
      reconnectGraceMs: 60_000,
      nextMatchSeed: () => 51515,
    });

    const p1 = connectTestClient(lobby, pipe, 'Disconnecter', clock.now);
    const p2 = connectTestClient(lobby, pipe, 'Observer', clock.now);
    p1.lc.createRoom('DropTest', '', 18, 1, 'theLucChien');
    pipe.flush();
    const roomId = p1.lc.room!.id;
    p2.lc.joinRoom(roomId, '');
    pipe.flush();
    p1.lc.setReady(true);
    p2.lc.setReady(true);
    pipe.flush();
    p1.lc.start();
    pipe.flush();

    const savedToken = p1.lc.token;
    const fid1 = p1.lc.match!.localFighterId;
    const game = lobby.getGame(roomId)!;

    // Chạy qua wait phase vào giao tranh
    const stepMs = 1000 / 60;
    const pump = (ms: number, cmdDriver?: (w: NonNullable<typeof game.world>) => void) => {
      const target = now + ms;
      while (now < target) {
        now += stepMs;
        lobby.update(now);
        pipe.flush();
        p1.lc.match?.stepPrediction(
          now,
          cmdDriver
            ? {
                produceLocalCommands: (w) => {
                  cmdDriver(w);
                  return [];
                },
              }
            : undefined,
          8
        );
        p2.lc.match?.stepPrediction(now, undefined, 8);
        pipe.flush();
      }
    };
    pump(14_000);
    expect(game.world!.phase).toBe('fighting');
    const posBeforeDrop = { x: game.world!.fighters[fid1]!.x, z: game.world!.fighters[fid1]!.z };
    expect(game.world!.fighters[fid1]!.tier).toBe('human');

    // p1 rớt mạng
    p1.conn.close();
    pipe.flush();

    // Để AI khó điều khiển thay ~2 giây
    pump(2500);
    const fAfterAi = game.world!.fighters[fid1]!;
    // Tier giữ nguyên là 'human' (để tính 25 điểm khi bị hạ) nhưng AI đã di chuyển nhân vật vào chiến trường
    expect(fAfterAi.tier).toBe('human');
    const movedDist = Math.hypot(fAfterAi.x - posBeforeDrop.x, fAfterAi.z - posBeforeDrop.z);
    expect(movedDist).toBeGreaterThan(0.5);

    // p1 kết nối lại bằng token cũ -> lấy lại quyền điều khiển
    const p1Back = connectTestClient(lobby, pipe, 'Disconnecter', clock.now, savedToken);
    expect(p1Back.lc.room?.id).toBe(roomId);
    expect(p1Back.lc.match?.localFighterId).toBe(fid1);

    // Đợi vài tick để p1Back gửi lệnh move cụ thể tới server -> xác minh lệnh của người chơi được server chấp nhận
    for (let k = 0; k < 60; k += 1) {
      now += stepMs;
      lobby.update(now);
      pipe.flush();
      p1Back.lc.match?.stepPrediction(
        now,
        {
          produceLocalCommands: (w) =>
            w.tick === game.world!.tick + 2 ? [{ actor: fid1, type: 'move', x: 12, z: -8 }] : [],
        },
        8
      );
      p2.lc.match?.stepPrediction(now, undefined, 8);
      pipe.flush();
    }
    const cwBack = p1Back.lc.match!.confirmedWorld!;
    expect(p1Back.lc.match!.getConfirmedHash(cwBack.tick)).toBe(game.getHashAt(cwBack.tick));

    // Cả 2 cùng rời/rớt mạng -> phòng đóng sau emptyCloseMs
    p1Back.conn.close();
    p2.conn.close();
    pipe.flush();
    lobby.update(now);
    now += 15_500;
    lobby.update(now);
    expect(lobby.getGame(roomId)).toBeNull();
    p2.lc.list(); // no-op closed, kiểm tra trực tiếp trên lobby với client mới
    const probe = connectTestClient(lobby, pipe, 'Probe', clock.now);
    expect(probe.lc.rooms.some((r) => r.id === roomId)).toBe(false);
    lobby.dispose();
  });

  it('kết thúc trận TLC -> nút Về phòng (MSG_C_BACK) đưa mọi người về phòng chờ 36 ô', () => {
    let now = 0;
    const clock = { now: () => now };
    const pipe = createPipe();
    const lobby = createLobbyManager({ clock, loadWaitMs: 30, nextMatchSeed: () => 777 });

    const p1 = connectTestClient(lobby, pipe, 'Fin1', clock.now);
    const p2 = connectTestClient(lobby, pipe, 'Fin2', clock.now);
    p1.lc.createRoom('FinishRoom', '', 18, 1, 'theLucChien');
    pipe.flush();
    const roomId = p1.lc.room!.id;
    p2.lc.joinRoom(roomId, '');
    pipe.flush();
    p1.lc.setReady(true);
    p2.lc.setReady(true);
    pipe.flush();
    p1.lc.start();
    pipe.flush();

    const game = lobby.getGame(roomId)!;
    // Tua phaseTicksLeft về 2 để trận kết thúc hợp lệ qua sim step without jumping tick
    const stepMs = 1000 / 60;
    now += 80;
    lobby.update(now);
    pipe.flush();
    expect(game.stage).toBe('playing');
    game.world!.phase = 'fighting';
    game.world!.phaseTicksLeft = 2;

    for (let k = 0; k < 40; k += 1) {
      now += stepMs;
      lobby.update(now);
      pipe.flush();
      if (game.stage === 'ended') break;
    }
    expect(game.stage).toBe('ended');

    // p1 bấm Trở lại trước -> phòng vẫn playing đến khi p2 cũng bấm Trở lại
    p1.lc.backToRoom();
    pipe.flush();
    expect(p1.lc.room?.slots[p1.lc.room.mySlot]?.onSummary).toBe(false);
    p2.lc.backToRoom();
    pipe.flush();
    expect(p1.lc.room?.stage).toBe('waiting');
    expect(p1.lc.room?.mode).toBe('theLucChien');
    expect(p1.lc.room?.slots.length).toBe(36);
    expect(p1.lc.room?.slots.every((s) => !s.ready)).toBe(true);
    expect(lobby.getGame(roomId)).toBeNull();
    lobby.dispose();
  });

  it('nén snapshot 36 đấu sĩ giữ nguyên hashWorld và nằm xa dưới ngưỡng MAX_MESSAGE_BYTES (16 KB)', () => {
    const tlcRoster = buildTheLucChienRoster([{ teamId: 0, characterId: 'thietThuong', name: 'Tester' }], 12345);
    const wireRoster = tlcRoster.map((s) => ({
      id: s.id,
      teamId: s.teamId,
      name: s.name,
      isBot: !s.isHuman,
      characterId: s.characterId,
      tier: s.tier,
      x: s.spawn.x,
      z: s.spawn.z,
      facing: s.spawn.facing,
    }));
    const w = createWorld({
      seed: 12345,
      config: { mode: 'theLucChien', rounds: 1, tlcWaitTicks: 5 },
      fighters: wireRoster as unknown as [FighterInit, FighterInit, ...FighterInit[]],
    });
    for (let t = 0; t < 300; t += 1) {
      step(w, []);
    }
    const snap = snapshotWorld(w);
    const compressed = compressSnapshot(snap, wireRoster);
    const jsonBytes = JSON.stringify(compressed).length;
    expect(jsonBytes).toBeLessThan(16 * 1024);
    for (const row of compressed.f) {
      const sp = row[4];
      if (sp) {
        expect(sp.ch).toBeUndefined();
        expect(sp.tr).toBeUndefined();
      }
    }

    const restoredSnap = decompressSnapshot(compressed, w.config, wireRoster);
    const wRestored = restoreWorld(restoredSnap);
    expect(hashWorld(wRestored)).toBe(hashWorld(w));

    // Đảm bảo createGameRoom dùng TLC giữ đúng config + DEFAULT_GAME_SPEED hợp lệ
    const entries: GameRosterEntry[] = tlcRoster.map((s) => ({
      id: s.id,
      teamId: s.teamId,
      name: s.name,
      bot: s.isHuman ? null : 'normal',
      characterId: s.characterId,
      tier: s.tier,
      x: s.spawn.x,
      z: s.spawn.z,
      facing: s.spawn.facing,
    }));
    expect(entries.length).toBe(36);
    const gr = createGameRoom({
      roomId: 'check',
      size: 18,
      seed: 12345,
      rounds: 1,
      roster: entries,
      countdownTicks: 0,
      configOverrides: { mode: 'theLucChien' },
      clock: { now: () => 0 },
    });
    gr.startNow(0);
    expect(gr.getMatchConfig()?.mode).toBe('theLucChien');
    gr.dispose();
  });
});

describe('16a: Đổi thể thức trong phòng + quân số TLC 1..18', () => {
  it('đổi Lôi đài ↔ TLC ngay trong phòng: xoá bot thủ công, huỷ sẵn sàng, cập nhật danh sách sảnh & mọi client', () => {
    let now = 0;
    const clock = { now: () => now };
    const pipe = createPipe();
    const lobby = createLobbyManager({ clock, loadWaitMs: 30, nextMatchSeed: () => 16001 });

    const p1 = connectTestClient(lobby, pipe, 'Host', clock.now);
    const p2 = connectTestClient(lobby, pipe, 'Guest', clock.now);
    const watcher = connectTestClient(lobby, pipe, 'Watcher', clock.now);

    // Tạo phòng Lôi đài 5v5 với bot + sẵn sàng
    p1.lc.createRoom('FlexibleRoom', '', 5, 5, 'loiDai');
    pipe.flush();
    const roomId = p1.lc.room!.id;
    p2.lc.joinRoom(roomId, '');
    pipe.flush();

    p1.lc.addBot(1, 'hard');
    p1.lc.setReady(true);
    p2.lc.setReady(true);
    pipe.flush();
    expect(p1.lc.room?.mode).toBe('loiDai');
    expect(p1.lc.room?.rounds).toBe(5);
    expect(p1.lc.room?.slots.some((s) => s.kind === 'bot')).toBe(true);
    expect(p1.lc.room?.canStart).toBe(true);

    // Guest không được đổi thể thức
    p2.lc.setRoomMode('theLucChien');
    pipe.flush();
    expect(p2.errors.some((e) => e.code === 'NOT_HOST')).toBe(true);
    expect(p1.lc.room?.mode).toBe('loiDai');

    // Host đổi sang TLC: xoá bot thủ công, huỷ sẵn sàng của mọi người, sảnh thấy thể thức mới
    p1.lc.setRoomMode('theLucChien');
    pipe.flush();
    expect(p1.lc.room?.mode).toBe('theLucChien');
    expect(p1.lc.room?.size).toBe(18);
    expect(p1.lc.room?.rounds).toBe(1);
    expect(p1.lc.room?.slots).toHaveLength(36);
    expect(p1.lc.room?.slots.some((s) => s.kind === 'bot')).toBe(false);
    expect(p1.lc.room?.slots.filter((s) => s.kind === 'human').every((s) => !s.ready)).toBe(true);
    expect(p2.lc.room?.mode).toBe('theLucChien');
    expect(p2.lc.room?.slots[p2.lc.room.mySlot]?.ready).toBe(false);

    watcher.lc.list();
    pipe.flush();
    expect(watcher.lc.rooms.find((r) => r.id === roomId)).toMatchObject({
      mode: 'theLucChien',
      size: 18,
      slots: 36,
      humans: 2,
    });

    // Chỉnh quân số TLC xuống N=6 -> huỷ sẵn sàng lại + cập nhật sảnh & team cap
    p1.lc.setReady(true);
    p2.lc.setReady(true);
    pipe.flush();
    expect(p1.lc.room?.canStart).toBe(true);

    p1.lc.setRoomMode('theLucChien', 6);
    pipe.flush();
    expect(p1.lc.room?.size).toBe(6);
    expect(p1.lc.room?.slots).toHaveLength(12);
    expect(p1.lc.room?.slots.filter((s) => s.kind === 'human').every((s) => !s.ready)).toBe(true);
    expect(p2.lc.room?.size).toBe(6);
    watcher.lc.list();
    pipe.flush();
    expect(watcher.lc.rooms.find((r) => r.id === roomId)).toMatchObject({
      mode: 'theLucChien',
      size: 6,
      slots: 12,
    });

    // Đổi về Lôi đài -> khôi phục 5v5 và số hiệp ban đầu (5 hiệp), huỷ sẵn sàng
    p1.lc.setReady(true);
    pipe.flush();
    p1.lc.setRoomMode('loiDai');
    pipe.flush();
    expect(p1.lc.room?.mode).toBe('loiDai');
    expect(p1.lc.room?.size).toBe(5);
    expect(p1.lc.room?.rounds).toBe(5);
    expect(p1.lc.room?.slots).toHaveLength(10);
    expect(p1.lc.room?.slots.filter((s) => s.kind === 'human').every((s) => !s.ready)).toBe(true);
    watcher.lc.list();
    pipe.flush();
    expect(watcher.lc.rooms.find((r) => r.id === roomId)?.mode).toBeUndefined();
    expect(watcher.lc.rooms.find((r) => r.id === roomId)?.size).toBe(5);

    lobby.dispose();
  });

  it('chuyển người thừa sang phe còn chỗ khi đổi về Lôi đài; từ chối nếu cả 2 phe quá chỗ hoặc giảm N dưới số người đang có', () => {
    let now = 0;
    const clock = { now: () => now };
    const pipe = createPipe();
    const lobby = createLobbyManager({ clock });

    const host = connectTestClient(lobby, pipe, 'Host', clock.now);
    host.lc.createRoom('OverflowRoom', '', 18, 3, 'theLucChien');
    pipe.flush();
    const roomId = host.lc.room!.id;

    // Đưa thêm 6 người nữa vào phe Xanh (tổng 7 Xanh, 1 Đỏ = 8 người <= 10)
    const guests: Array<ReturnType<typeof connectTestClient>> = [];
    for (let i = 1; i <= 7; i += 1) {
      const g = connectTestClient(lobby, pipe, `P${i}`, clock.now);
      guests.push(g);
      g.lc.joinRoom(roomId, '');
      pipe.flush();
      if (i <= 6) {
        g.lc.switchTeam(0);
      } else {
        g.lc.switchTeam(1);
      }
      pipe.flush();
    }
    expect(host.lc.room!.slots.filter((s) => s.team === 0 && s.kind === 'human')).toHaveLength(7);
    expect(host.lc.room!.slots.filter((s) => s.team === 1 && s.kind === 'human')).toHaveLength(1);

    // Không cho giảm N xuống 6 khi Xanh đang có 7 người
    host.lc.setReady(true);
    pipe.flush();
    host.lc.setRoomMode('theLucChien', 6);
    pipe.flush();
    expect(host.errors.at(-1)?.code).toBe('SIZE_TOO_SMALL');
    expect(host.lc.room?.size).toBe(18);
    expect(host.lc.room?.slots[host.lc.room!.mySlot]?.ready).toBe(true); // giữ nguyên khi từ chối

    // N=7 hợp lệ; không cho thêm người thứ 8 vào Xanh (TEAM_FULL)
    host.lc.setRoomMode('theLucChien', 7);
    pipe.flush();
    expect(host.lc.room?.size).toBe(7);
    guests[6]!.lc.switchTeam(0);
    pipe.flush();
    expect(guests[6]!.errors.at(-1)?.code).toBe('TEAM_FULL');

    // Đổi sang Lôi đài (5v5) với 7 Xanh + 1 Đỏ: chuyển 2 người thừa từ Xanh sang Đỏ (5 Xanh, 3 Đỏ)
    host.lc.setRoomMode('loiDai');
    pipe.flush();
    expect(host.lc.room?.mode).toBe('loiDai');
    expect(host.lc.room?.size).toBe(5);
    expect(host.lc.room!.slots[host.lc.room!.mySlot]?.team).toBe(0); // chủ phòng giữ nguyên phe
    expect(host.lc.room!.slots.filter((s) => s.team === 0 && s.kind === 'human')).toHaveLength(5);
    expect(host.lc.room!.slots.filter((s) => s.team === 1 && s.kind === 'human')).toHaveLength(3);

    // Đổi về TLC rồi thêm tới 11 người (6 Xanh, 5 Đỏ) -> đổi sang Lôi đài bị từ chối với TOO_MANY_PLAYERS
    host.lc.setRoomMode('theLucChien', 18);
    pipe.flush();
    for (let i = 8; i <= 10; i += 1) {
      const g = connectTestClient(lobby, pipe, `P${i}`, clock.now);
      guests.push(g);
      g.lc.joinRoom(roomId, '');
      pipe.flush();
    }
    expect(host.lc.room!.slots.filter((s) => s.kind === 'human')).toHaveLength(11);
    host.lc.setReady(true);
    pipe.flush();
    host.lc.setRoomMode('loiDai');
    pipe.flush();
    expect(host.errors.at(-1)?.code).toBe('TOO_MANY_PLAYERS');
    expect(host.lc.room?.mode).toBe('theLucChien');
    expect(host.lc.room?.slots[host.lc.room!.mySlot]?.ready).toBe(true);

    lobby.dispose();
  });

  it('trận TLC N=3 qua server dựng đúng 6 đấu sĩ + 4 boss và khớp hash mọi client qua cổng mở', () => {
    let now = 0;
    const clock = { now: () => now };
    const pipe = createPipe();
    const fixedSeed = 20261603;
    const lobby = createLobbyManager({ clock, loadWaitMs: 40, nextMatchSeed: () => fixedSeed });

    const p1 = connectTestClient(lobby, pipe, 'XanhN3', clock.now);
    const p2 = connectTestClient(lobby, pipe, 'DoN3', clock.now);

    p1.lc.createRoom('TlcSmall', '', 18, 3, 'loiDai');
    pipe.flush();
    const roomId = p1.lc.room!.id;
    p2.lc.joinRoom(roomId, '');
    pipe.flush();

    p1.lc.setRoomMode('theLucChien', 3);
    pipe.flush();
    expect(p1.lc.room?.mode).toBe('theLucChien');
    expect(p1.lc.room?.size).toBe(3);

    p1.lc.setCharacter(p1.lc.room!.mySlot, 'thietThuong');
    p2.lc.setCharacter(p2.lc.room!.mySlot, 'daiPhu');
    p1.lc.setReady(true);
    p2.lc.setReady(true);
    pipe.flush();
    p1.lc.start();
    pipe.flush();

    const s1 = p1.lc.match?.startInfo;
    const s2 = p2.lc.match?.startInfo;
    expect(s1?.fighters).toHaveLength(6);
    expect(s2?.fighters).toHaveLength(6);
    const expectedRoster = buildTheLucChienRoster(
      [
        { teamId: 0, characterId: 'thietThuong', name: 'XanhN3' },
        { teamId: 1, characterId: 'daiPhu', name: 'DoN3' },
      ],
      fixedSeed,
      3
    );
    expect(s1!.fighters.map((f) => ({ id: f.id, teamId: f.teamId, tier: f.tier ?? 'human', characterId: f.characterId }))).toEqual(
      expectedRoster.map((r) => ({ id: r.id, teamId: r.teamId, tier: r.tier, characterId: r.characterId }))
    );

    const stepMs = 1000 / 60;
    const game = lobby.getGame(roomId)!;
    for (let k = 0; k < 950; k += 1) {
      now += stepMs;
      lobby.update(now);
      pipe.flush();
      p1.lc.match?.stepPrediction(now, undefined, 8);
      p2.lc.match?.stepPrediction(now, undefined, 8);
      pipe.flush();
      if (game.world!.tick >= 660) break;
    }

    expect(game.world!.tick).toBeGreaterThanOrEqual(660);
    expect(game.world!.fighters).toHaveLength(6);
    expect(game.world!.bosses).toHaveLength(4);
    for (const p of [p1, p2]) {
      const cw = p.lc.match!.confirmedWorld!;
      expect(cw.fighters).toHaveLength(6);
      expect(p.lc.match!.getConfirmedHash(cw.tick)).toBe(game.getHashAt(cw.tick));
    }

    lobby.dispose();
  });
});
