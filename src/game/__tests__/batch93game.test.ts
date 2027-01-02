import { describe, expect, it } from 'vitest';
import {
  BIG_ARROW_GROW_SEC,
  BIG_ARROW_HEIGHT_M,
  BIG_ARROW_LENGTH_M,
  BIG_ARROW_TIP_OFFSET_X,
  createTamLoWorld,
  createWorld,
} from '../../sim';
import { TAM_LO_BUSHES } from '../../sim/tamLo/mapConfig';
import { fillTamLoFogField, TAM_LO_FOG_GRID_SIZE } from '../../render/arena/tamLoFog';
import {
  BIG_ARROW_GROW_SEC as FX_GROW_SEC,
  BIG_ARROW_HEIGHT_M as FX_HEIGHT,
  BIG_ARROW_LENGTH_M as FX_LENGTH,
  BIG_ARROW_TIP_OFFSET_X as FX_TIP_OFFSET,
} from '../../render/vfx/bigArrowFx';
import {
  LONG_QUYEN_BREATH_MAX,
  LONG_QUYEN_BREATH_MIN,
  LONG_QUYEN_BREATH_PERIOD_SEC,
  createLongQuyenFx,
  longQuyenBreathAt,
} from '../../render/vfx/longQuyenFx';
import { getTamLoAudioListenerPoint, isTamLoSoundAudible } from '../presenter';

function fogCellAt(field: Uint8Array, x: number, z: number, halfSize = 80, size = TAM_LO_FOG_GRID_SIZE): number {
  const gx = Math.max(0, Math.min(size - 1, Math.floor(((x + halfSize) / (halfSize * 2)) * size)));
  const gz = Math.max(0, Math.min(size - 1, Math.floor(((z + halfSize) / (halfSize * 2)) * size)));
  return field[gz * size + gx]!;
}

describe('93a — Audio Range, BigArrow Shared Fog/Constants, LongQuyen VFX', () => {
  it('3. Audio gating in Tam Lộ: <=16m from self, ignores distant ally, hears own distant hits, dead uses death pos, matchEnd uses camera look-at, classic modes unchanged', () => {
    const w = createTamLoWorld({
      seed: 93,
      teamSize: 2,
      players: [
        { id: 0, name: 'Me', teamId: 0, characterId: 'cungThu' },
        { id: 1, name: 'Ally', teamId: 0, characterId: 'thietThuong' },
        { id: 2, name: 'E1', teamId: 1, characterId: 'daiPhu' },
        { id: 3, name: 'E2', teamId: 1, characterId: 'daoKhach' },
      ],
      config: { countdownTicks: 0, warmupTicks: 0 },
    });
    w.fighters[0]!.x = 0; w.fighters[0]!.z = 0;
    w.fighters[1]!.x = 40; w.fighters[1]!.z = 0; // distant ally

    expect(isTamLoSoundAudible(w, 0, 15.9, 0)).toBe(true);
    expect(isTamLoSoundAudible(w, 0, 16.5, 0)).toBe(false);
    // Sound right next to distant ally (>16m from self) is muted
    expect(isTamLoSoundAudible(w, 0, 40, 0)).toBe(false);
    // Own damage / own big arrow hitting far away stays audible
    expect(isTamLoSoundAudible(w, 0, 70, 50, { involvesLocal: true })).toBe(true);

    // Dead uses death spot
    w.fighters[0]!.state = 'dead';
    w.fighters[0]!.hp = 0;
    w.fighters[0]!.x = -25;
    w.fighters[0]!.z = 10;
    expect(getTamLoAudioListenerPoint(w, 0)).toEqual({ x: -25, z: 10 });
    expect(isTamLoSoundAudible(w, 0, -10, 10)).toBe(true); // 15m from death pos
    expect(isTamLoSoundAudible(w, 0, 0, 0)).toBe(false);

    // matchEnd uses camera look-at point
    w.phase = 'matchEnd';
    const camTarget = { x: 50, z: -20 };
    expect(getTamLoAudioListenerPoint(w, 0, { x: 0, z: 0 }, camTarget)).toEqual(camTarget);
    expect(isTamLoSoundAudible(w, 0, 55, -20, { cameraTarget: camTarget })).toBe(true);
    expect(isTamLoSoundAudible(w, 0, 0, 0, { cameraTarget: camTarget })).toBe(false);

    // Lôi Đài / TLC unaffected
    const ld = createWorld({ seed: 1, fighters: [{ id: 0, x: 0, z: 0 }, { id: 1, x: 50, z: 0 }] });
    expect(isTamLoSoundAudible(ld, 0, 50, 0)).toBe(true);
    expect(getTamLoAudioListenerPoint(ld, 0)).toBeNull();
  });

  it('2. bigArrowFx shares exact length/height/offset/grow constants with sim and lights Tam Lộ fog field', () => {
    expect(FX_LENGTH).toBe(BIG_ARROW_LENGTH_M);
    expect(FX_HEIGHT).toBe(BIG_ARROW_HEIGHT_M);
    expect(FX_TIP_OFFSET).toBe(BIG_ARROW_TIP_OFFSET_X);
    expect(FX_GROW_SEC).toBe(BIG_ARROW_GROW_SEC);

    const w = createTamLoWorld({
      seed: 93,
      teamSize: 1,
      players: [
        { id: 0, name: 'A', teamId: 0, characterId: 'cungThu' },
        { id: 1, name: 'B', teamId: 1, characterId: 'thietThuong' },
      ],
      config: { countdownTicks: 0, warmupTicks: 0 },
    });
    w.minions = [];
    w.structures = [];
    w.fighters[0]!.x = -65; w.fighters[0]!.z = -65;
    const field = new Uint8Array(TAM_LO_FOG_GRID_SIZE * TAM_LO_FOG_GRID_SIZE);

    fillTamLoFogField(w, 0, field, TAM_LO_FOG_GRID_SIZE);
    expect(fogCellAt(field, 0, 0)).toBe(0);

    w.bigArrows.push({
      id: 1,
      ownerId: 0,
      teamId: 0,
      x: 0,
      z: 0,
      dx: 1,
      dz: 0,
      speed: 14,
      baseDamage: 1000,
      bonus: 0,
      atkMult: 1,
      spawnX: -65,
      spawnZ: -65,
      ageTicks: 30,
    });
    fillTamLoFogField(w, 0, field, TAM_LO_FOG_GRID_SIZE);
    expect(fogCellAt(field, 10, 0)).toBeGreaterThan(200);
    expect(fogCellAt(field, 20, 0)).toBe(0);

    // Arrow inside a bush lights that bush
    const bush = TAM_LO_BUSHES[0]!.circles[0]!;
    w.bigArrows[0]!.x = bush.x;
    w.bigArrows[0]!.z = bush.z;
    fillTamLoFogField(w, 0, field, TAM_LO_FOG_GRID_SIZE);
    expect(fogCellAt(field, bush.x, bush.z)).toBe(255);

    // Arrow gone -> fog closes again
    w.bigArrows = [];
    fillTamLoFogField(w, 0, field, TAM_LO_FOG_GRID_SIZE);
    expect(fogCellAt(field, bush.x, bush.z)).toBe(0);
  });

  it('5. longQuyenFx uses 2 pooled meshes per hero and breathes between 0.175 and 0.595 every 1.6s', () => {
    expect(longQuyenBreathAt(LONG_QUYEN_BREATH_PERIOD_SEC * 0.25)).toBeCloseTo(LONG_QUYEN_BREATH_MAX, 5);
    expect(longQuyenBreathAt(LONG_QUYEN_BREATH_PERIOD_SEC * 0.75)).toBeCloseTo(LONG_QUYEN_BREATH_MIN, 5);
    expect(longQuyenBreathAt(0)).toBeCloseTo(longQuyenBreathAt(LONG_QUYEN_BREATH_PERIOD_SEC), 5);

    const fx = createLongQuyenFx();
    expect(fx.getActiveCount()).toBe(0);
    fx.setFighter(0, true, 5, 0, 5, 1);
    expect(fx.getActiveCount()).toBe(1);
    const activeSlot = fx.group.children.find((c) => c.visible)!;
    expect(activeSlot.children.length).toBe(2); // outer + inner layer => 2 draw calls
    fx.update(0.2);
    const r0 = activeSlot.children[0]!.rotation.y;
    const r1 = activeSlot.children[1]!.rotation.y;
    expect(r0 * r1).toBeLessThan(0); // opposite spin directions
    fx.setFighter(0, false, 5, 0, 5, 1);
    expect(fx.getActiveCount()).toBe(0);
    fx.dispose();
  });
});
