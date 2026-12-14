import { describe, expect, it, vi } from 'vitest';
import type { LobbyRoomView, LobbySlotView } from '../../net/protocol';
import { preloadCharacterAssets, preloadDefaultCharacterAnims } from '../../render/character';
import { ARENA_TEXTURE_KEYS, hasSurfaceTextures, type TextureKey } from '../../render/texgen';
import { listAllCharacters } from '../../sim/characters';
import {
  collectPreloadTargetFromRoom,
  createMatchPreloader,
  type MatchPreloadLoader,
} from '../match';

function makeSlot(
  slot: number,
  team: 0 | 1,
  kind: LobbySlotView['kind'],
  char?: string
): LobbySlotView {
  return {
    slot,
    team,
    kind,
    name: kind === 'empty' ? '' : `${kind}-${slot}`,
    ready: false,
    connected: kind === 'human',
    isHost: slot === 0,
    diff: kind === 'bot' ? 'normal' : null,
    ...(char ? { char } : {}),
  };
}

function makeRoom(
  mode: 'loiDai' | 'theLucChien',
  slots: LobbySlotView[],
  size = mode === 'theLucChien' ? 18 : 5
): LobbyRoomView {
  return {
    id: 'R1',
    name: 'Test Room',
    mode,
    balance: 'v2',
    size,
    rounds: mode === 'theLucChien' ? 1 : 3,
    locked: false,
    stage: 'waiting',
    mySlot: 0,
    isHost: true,
    canStart: false,
    slots,
  };
}

describe('16ae: room background preloading', () => {
  it('collects exact character list and map mode for Lôi đài (humans + bots, deduped) and TLC (humans + auto-fill + bosses)', () => {
    const loiDaiRoom = makeRoom('loiDai', [
      makeSlot(0, 0, 'human', 'thietThuong'),
      makeSlot(1, 0, 'bot', 'kiemKhach'),
      makeSlot(2, 0, 'empty'),
      makeSlot(5, 1, 'human', 'thietThuong'),
      makeSlot(6, 1, 'bot', 'cungThu'),
      makeSlot(7, 1, 'empty'),
    ]);
    expect(collectPreloadTargetFromRoom(loiDaiRoom)).toEqual({
      mode: 'loiDai',
      characterIds: ['thietThuong', 'kiemKhach', 'cungThu'],
    });

    const tlcWithBots = makeRoom('theLucChien', [
      makeSlot(0, 0, 'human', 'daiPhu'),
      makeSlot(1, 0, 'empty'),
      makeSlot(18, 1, 'empty'),
    ]);
    const tlcTargets = collectPreloadTargetFromRoom(tlcWithBots);
    expect(tlcTargets.mode).toBe('theLucChien');
    expect(tlcTargets.characterIds[0]).toBe('daiPhu');
    for (const c of listAllCharacters()) {
      expect(tlcTargets.characterIds).toContain(c.id);
    }
    expect(tlcTargets.characterIds).toContain('bossTo');
    expect(tlcTargets.characterIds).toContain('bossNho');
    expect(new Set(tlcTargets.characterIds).size).toBe(tlcTargets.characterIds.length);

    const tlcFullHumans = makeRoom(
      'theLucChien',
      [makeSlot(0, 0, 'human', 'ninja'), makeSlot(1, 1, 'human', 'daoKhach')],
      1
    );
    expect(collectPreloadTargetFromRoom(tlcFullHumans)).toEqual({
      mode: 'theLucChien',
      characterIds: ['ninja', 'daoKhach', 'bossTo', 'bossNho'],
    });
  });

  it('calls loader for exact room characters/map across idle slices and never reloads on duplicate updates', async () => {
    const idleCallbacks: Array<() => void> = [];
    const scheduleIdle = (cb: () => void) => {
      idleCallbacks.push(cb);
      return () => {
        const idx = idleCallbacks.indexOf(cb);
        if (idx >= 0) idleCallbacks.splice(idx, 1);
      };
    };

    const charsLoaded: string[] = [];
    const arenasLoaded: string[] = [];
    const texturesLoaded: TextureKey[] = [];
    let animsCount = 0;
    let audioCount = 0;

    const loader: MatchPreloadLoader = {
      preloadDefaultAnims: vi.fn(async () => {
        animsCount += 1;
      }),
      preloadCharacter: vi.fn(async (id: string) => {
        charsLoaded.push(id);
      }),
      preloadTexture: vi.fn((key: TextureKey) => {
        texturesLoaded.push(key);
      }),
      preloadArena: vi.fn((mode) => {
        arenasLoaded.push(mode);
      }),
      preloadAudio: vi.fn(async () => {
        audioCount += 1;
      }),
    };

    const testTextures: readonly TextureKey[] = ['courtyard', 'medallion'];
    const preloader = createMatchPreloader({ loader, textureKeys: testTextures, scheduleIdle });

    const room1 = makeRoom('loiDai', [
      makeSlot(0, 0, 'human', 'thietThuong'),
      makeSlot(1, 0, 'bot', 'kiemKhach'),
      makeSlot(5, 1, 'human', 'cungThu'),
    ]);

    // Scheduling must be split across idle slices (not synchronous)
    preloader.schedule(collectPreloadTargetFromRoom(room1));
    expect(charsLoaded).toEqual([]);
    expect(arenasLoaded).toEqual([]);

    const flushSteps = async (): Promise<void> => {
      while (idleCallbacks.length > 0) {
        const fn = idleCallbacks.shift()!;
        fn();
        await Promise.resolve();
        await Promise.resolve();
      }
      await preloader.whenIdle();
    };

    await flushSteps();
    expect(animsCount).toBe(1);
    expect(audioCount).toBe(1);
    expect(arenasLoaded).toEqual(['loiDai']);
    expect(texturesLoaded).toEqual(['courtyard', 'medallion']);
    expect(new Set(charsLoaded)).toEqual(new Set(['thietThuong', 'kiemKhach', 'cungThu']));
    expect(charsLoaded).toHaveLength(3);

    // Calling schedule again with the same room must not call any loader a second time
    preloader.schedule(collectPreloadTargetFromRoom(room1));
    await flushSteps();
    expect(loader.preloadDefaultAnims).toHaveBeenCalledTimes(1);
    expect(loader.preloadArena).toHaveBeenCalledTimes(1);
    expect(loader.preloadTexture).toHaveBeenCalledTimes(2);
    expect(loader.preloadCharacter).toHaveBeenCalledTimes(3);

    // When a player swaps character and host switches room mode to TLC, only new items are loaded
    const room2 = makeRoom('theLucChien', [
      makeSlot(0, 0, 'human', 'thietThuong'),
      makeSlot(1, 0, 'human', 'ninja'),
      makeSlot(2, 1, 'human', 'cungThu'),
    ], 2);
    // Note: room2 has 4 slots total -> slot 3 empty, so TLC adds remaining chars + bosses
    preloader.schedule(collectPreloadTargetFromRoom(room2));
    await flushSteps();

    expect(arenasLoaded).toEqual(['loiDai', 'theLucChien']);
    expect(texturesLoaded).toEqual(['courtyard', 'medallion']); // already cached, not repeated
    expect(charsLoaded.filter((c) => c === 'thietThuong')).toHaveLength(1);
    expect(charsLoaded.filter((c) => c === 'kiemKhach')).toHaveLength(1);
    expect(charsLoaded.filter((c) => c === 'cungThu')).toHaveLength(1);
    expect(charsLoaded).toContain('ninja');
    expect(charsLoaded).toContain('bossTo');
    expect(charsLoaded).toContain('bossNho');
    expect(new Set(charsLoaded).size).toBe(charsLoaded.length);

    preloader.dispose();
  });

  it('ignores loader errors, does not retry failed items, and stops pending steps on pause/dispose', async () => {
    const loader: MatchPreloadLoader = {
      preloadDefaultAnims: vi.fn(async () => {
        throw new Error('anim fetch failed');
      }),
      preloadCharacter: vi.fn(async (id: string) => {
        if (id === 'kiemKhach') throw new Error('network error');
      }),
      preloadTexture: vi.fn(),
      preloadArena: vi.fn(() => {
        throw new Error('arena fail');
      }),
    };

    const preloader = createMatchPreloader({
      loader,
      textureKeys: ['courtyard'],
      scheduleIdle: (cb) => {
        const t = setTimeout(cb, 0);
        return () => clearTimeout(t);
      },
    });

    preloader.schedule({ mode: 'loiDai', characterIds: ['thietThuong', 'kiemKhach', 'cungThu'] });
    await preloader.whenIdle();

    expect(loader.preloadCharacter).toHaveBeenCalledTimes(3);
    expect(preloader.getStats().loadedCharacters).toEqual(['thietThuong', 'cungThu']);

    // Re-scheduling must not retry failed items
    preloader.schedule({ mode: 'loiDai', characterIds: ['thietThuong', 'kiemKhach', 'cungThu'] });
    await preloader.whenIdle();
    expect(loader.preloadCharacter).toHaveBeenCalledTimes(3);
    expect(loader.preloadArena).toHaveBeenCalledTimes(1);

    // Pause before scheduled idle fires cancels pending work
    let canceled = 0;
    const preloader2 = createMatchPreloader({
      loader,
      textureKeys: ['courtyard'],
      scheduleIdle: () => {
        return () => {
          canceled += 1;
        };
      },
    });
    preloader2.schedule({ mode: 'theLucChien', characterIds: ['thietThuong'] });
    preloader2.pause();
    expect(canceled).toBe(1);
    preloader2.dispose();
  });

  it('preloadCharacterAssets and texgen helpers are safe headless and do not create WebGL contexts', async () => {
    expect(ARENA_TEXTURE_KEYS.length).toBe(18);
    expect(hasSurfaceTextures('courtyard')).toBe(false);
    await expect(preloadDefaultCharacterAnims()).resolves.toBeUndefined();
    await expect(preloadCharacterAssets('thietThuong')).resolves.toBeUndefined();
    // Calling a second time returns the same cached promise / does not reject
    await expect(preloadCharacterAssets('thietThuong')).resolves.toBeUndefined();
  });
});
