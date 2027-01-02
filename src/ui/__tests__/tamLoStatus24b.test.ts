import { describe, expect, it } from 'vitest';
import { t, tProc } from '../../i18n';
import { createTamLoWorld } from '../../sim';
import { CHARACTERS, CHARACTERS_TAM_LO, CHARACTERS_V2, CHARACTERS_V2_TAM_LO } from '../../sim/characters';
import { BACH_PHONG_SELF_CUT_PROC, BACH_PHONG_UNDYING_PROC } from '../../sim/skills';
import { TAM_LO_ACTIVE_ITEM_ID } from '../../sim/tamLo/items';
import type { FighterState } from '../../sim/types';
import { buildTamLoStatusEffects, formatStatusSeconds, tamLoBuffSecondsLeft } from '../tamLoStatusEffects';

function hero(characterId = 'thietThuong'): FighterState {
  const world = createTamLoWorld({
    seed: 2402,
    players: [
      { name: 'B1', characterId, teamId: 0 },
      { name: 'R1', characterId: 'cungThu', teamId: 1 },
    ],
  });
  return world.fighters[0]!;
}

describe('24b Tam Lộ status icons', () => {
  it('countdown text: m:ss from a minute, whole seconds, one decimal under 3s', () => {
    expect(formatStatusSeconds(0)).toBe('');
    expect(formatStatusSeconds(48 * 90)).toBe('1:30');
    expect(formatStatusSeconds(48 * 300)).toBe('5:00');
    expect(formatStatusSeconds(48 * 10)).toBe('10');
    expect(formatStatusSeconds(48 * 3 + 1)).toBe('4');
    expect(formatStatusSeconds(Math.round(48 * 2.4))).toBe('2.4');
    expect(formatStatusSeconds(1)).toBe('0.1');
    expect(tamLoBuffSecondsLeft(49)).toBe(2);
  });

  it('a fresh hero has no effects; a dead-zero state stays empty', () => {
    const f = hero();
    f.shield = 0;
    expect(buildTamLoStatusEffects(f)).toEqual([]);
  });

  it('lists jungle buffs, ally buffs, item effects and enemy debuffs from a hand-made FighterState', () => {
    const f = hero();
    // jungle
    f.inv.buffBlue = 48 * 60;
    f.inv.buffRed = 48 * 30;
    f.inv.buffIce = 48 * 100;
    f.inv.buffViking = 48 * 200;
    f.inv.vikingHp = 255;
    f.inv.eye2 = 48 * 20;
    // ally / self buffs
    f.hoiXuanTicks = 200;
    f.noTamTicks = 100;
    f.chienHonTicks = 100;
    f.rageTicks = 900;
    f.kinhCongTicks = 50;
    f.tuLucTicks = 120;
    f.recallTicks = 100;
    // items
    f.inv.invulnTicks = 40;
    f.inv.phuShieldTicks = 90;
    f.inv.phuShield = 312;
    f.inv.potionHealTicks = 200;
    // debuffs
    f.rootTicks = 60;
    f.poisonTicks = 300;
    f.suyNhuocTicks = 200;
    f.suyNhuocHpCut = 145;
    f.camDuocTicks = 100;
    f.phaKhiTicks = 100;
    f.phaTheTicks = 100;
    f.bleedTicks = 120;
    f.bleedDps = 55;
    f.inv.burnTicks = 100;
    f.inv.burnTotal = 87;
    f.inv.slowTicks = 30;
    f.inv.venomTicks = 100;
    f.inv.venomTotal = 66;
    f.inv.healCutTicks = 100;
    f.inv.abTicks = 100;
    f.inv.abStacks = 2;
    f.revealTicks = [0, 40];

    const list = buildTamLoStatusEffects(f);
    const byKey = new Map(list.map((e) => [e.key, e]));
    const debuffKeys = ['root', 'poison', 'suyNhuoc', 'camDuoc', 'phaKhi', 'phaThe', 'bleed', 'burn', 'slow', 'venom', 'healCut', 'armorBreak', 'revealed'];
    const buffKeys = ['blue', 'red', 'ice', 'viking', 'eye', 'rage', 'noTam', 'chienHon', 'hoiXuan', 'kinhCong', 'tuLuc', 'recall', 'invuln', 'phuShield', 'potion'];
    for (const k of debuffKeys) expect(byKey.get(k)?.kind, k).toBe('debuff');
    for (const k of buffKeys) expect(byKey.get(k)?.kind, k).toBe('buff');
    // debuffs come first
    const firstBuff = list.findIndex((e) => e.kind === 'buff');
    expect(list.slice(firstBuff).every((e) => e.kind === 'buff')).toBe(true);
    // every timed entry has a duration for the sweep; names / tips are real text
    for (const e of list) {
      expect(e.name, e.key).not.toContain('tamLo.status');
      expect(e.tip, e.key).not.toContain('tamLo.status');
      expect(e.tip, e.key).not.toMatch(/\{\w+\}/);
      if (e.ticks > 0) expect(e.total, e.key).toBeGreaterThanOrEqual(e.ticks);
    }
    // stacks / amounts
    expect(byKey.get('armorBreak')!.stacks).toBe(2);
    expect(byKey.get('phuShield')!.amount).toBe('312');
    // tooltip numbers come from the sim constants / live state
    expect(byKey.get('blue')!.tip).toContain('25%');
    expect(byKey.get('red')!.tip).toContain('2%');
    expect(byKey.get('red')!.tip).toContain('1,5%');
    expect(byKey.get('viking')!.tip).toContain('15%');
    expect(byKey.get('viking')!.tip).toContain('255');
    expect(byKey.get('ice')!.tip).toContain('10m');
    expect(byKey.get('eye')!.tip).toContain('14.4m'); // 28: 18m -> 14.4m
    expect(byKey.get('suyNhuoc')!.tip).toContain('145');
    expect(byKey.get('suyNhuoc')!.tip).toContain('15%');
    expect(byKey.get('poison')!.tip).toContain('250');
    expect(byKey.get('bleed')!.tip).toContain('55');
    expect(byKey.get('bleed')!.tip).toContain('mỗi 1 giây');
    expect(byKey.get('burn')!.tip).toContain('87');
    expect(byKey.get('slow')!.tip).toContain('20%');
    expect(byKey.get('venom')!.tip).toContain('66');
    expect(byKey.get('healCut')!.tip).toContain('40%');
    expect(byKey.get('armorBreak')!.tip).toContain('6%');
    expect(byKey.get('phaThe')!.tip).toContain('15%');
    expect(byKey.get('rage')!.tip).toContain('40%');
    expect(byKey.get('noTam')!.tip).toContain('25%');
    expect(byKey.get('kinhCong')!.tip).toMatch(/×\d/);
    expect(byKey.get('tuLuc')!.tip).toContain('15%');
    expect(byKey.get('hoiXuan')!.tip).toContain('8%');
    expect(byKey.get('hoiXuan')!.tip).toContain('8 giây');
    expect(byKey.get('potion')!.tip).toContain('30%');
    expect(byKey.get('invuln')!.tip).toContain('2 giây');
    expect(byKey.get('recall')!.total).toBe(Math.round(288 * 0.5)); // Hàn Băng halves the channel
    // icons: item effects reuse item icons, skills reuse skill icons
    expect(byKey.get('venom')!.icon).toEqual({ item: 'docXaCham' });
    expect(byKey.get('poison')!.icon).toMatchObject({ skill: 'baoDoc' });
  });

  it('v2 effects carry the v2 numbers and character stacks', () => {
    const f = hero('cungThu');
    f.poisonTicks = 100;
    f.hoiXuanTicks = 100;
    f.uatKhi = 2;
    f.shield = 180;
    const byKey = new Map(buildTamLoStatusEffects(f, { balance: 'v2' }).map((e) => [e.key, e]));
    expect(byKey.get('poisonV2')!.tip).toContain('7%');
    expect(byKey.get('hoiXuanV2')!.tip).toContain('80');
    expect(byKey.get('hoiXuanV2')!.tip).toContain('25');
    expect(byKey.get('uatKhi')!.stacks).toBe(2);
    expect(byKey.get('uatKhi')!.tip).toContain('2/3');
    expect(byKey.get('shield')!.amount).toBe('180');
    expect(byKey.get('shield')!.tip).toContain('40%');
  });
});

describe('24b proc names', () => {
  /** Every proc id the sim can emit: literal `procId: '..'`, the id constants it uses, and the character-table ids. */
  function simProcIds(): Set<string> {
    const raw = import.meta.glob(['../../sim/**/*.ts', '!../../sim/**/__tests__/**'], {
      query: '?raw',
      eager: true,
      import: 'default',
    }) as Record<string, string>;
    const ids = new Set<string>([BACH_PHONG_SELF_CUT_PROC, BACH_PHONG_UNDYING_PROC, TAM_LO_ACTIVE_ITEM_ID]);
    for (const src of Object.values(raw)) for (const m of src.matchAll(/procId: '(\w+)'/g)) ids.add(m[1]!);
    const walk = (o: unknown, depth: number): void => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) {
        for (const x of o) walk(x, depth + 1);
        return;
      }
      for (const [k, v] of Object.entries(o)) {
        if ((k === 'id' || k === 'procId') && typeof v === 'string' && depth > 0) ids.add(v);
        else walk(v, depth + 1);
      }
    };
    for (const table of [CHARACTERS, CHARACTERS_V2, CHARACTERS_TAM_LO, CHARACTERS_V2_TAM_LO]) {
      for (const def of Object.values(table)) walk(def, 0);
    }
    return ids;
  }

  it('every proc id emitted by src/sim has a vi name', () => {
    const ids = simProcIds();
    for (const id of ['buffBlue', 'buffRed', 'buffIce', 'buffViking', 'buffEye', 'jungleSlam', 'recall', 'hoMenhPhu']) {
      expect(ids.has(id), id).toBe(true);
    }
    const missing = [...ids].filter((id) => !tProc(id));
    expect(missing).toEqual([]);
  });

  it('jungle buff procs read like the HUD names; unknown ids never show the raw key', () => {
    expect(tProc('buffEye')).toBe(t('tamLo.status.eye'));
    expect(tProc('buffBlue')).toBe(t('tamLo.status.blue'));
    expect(tProc('buffRed')).toBe(t('tamLo.status.red'));
    expect(tProc('buffIce')).toBe(t('tamLo.status.ice'));
    expect(tProc('buffViking')).toBe(t('tamLo.status.viking'));
    expect(tProc('someFutureProc')).toBe('');
  });
});
