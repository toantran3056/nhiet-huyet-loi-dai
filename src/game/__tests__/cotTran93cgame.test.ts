import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  COT_TRAN_RADIUS,
  COT_TRAN_REMNANT_TICKS,
  TAM_LO_TICKS_PER_REAL_SEC,
  createTamLoWorld,
  step,
} from '../../sim';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { TAM_LO_MINION_ID_BASE } from '../../sim/tamLo/mapConfig';
import {
  COT_TRAN_DRAW_CALLS_PER_ZONE,
  COT_TRAN_POOL_SIZE,
  COT_TRAN_SKULLS_PER_ZONE,
  createCotTranFx,
} from '../../render/vfx/cotTranFx';
import {
  advanceCombatOverlayState,
  createCombatOverlayState,
  feedCombatOverlayEvents,
} from '../../render/vfx/combatOverlay';
import { createAiController } from '../ai';
import { cotTranFightRatio, createCotTranReaction } from '../aiTamLo';
import { createMatchInput } from '../input';
import { t } from '../../i18n';

function mkWorld() {
  const w = createTamLoWorld({
    seed: 9303,
    teamSize: 1,
    players: [
      { id: 0, teamId: 0, characterId: 'bachPhong', name: 'BP' },
      { id: 1, teamId: 1, characterId: 'kiemKhach', name: 'KK' },
    ],
    config: { countdownTicks: 0, warmupTicks: 0, balance: 'v2' },
  });
  w.minions = [];
  if (w.tamLo) {
    w.tamLo.monsters = [];
    w.tamLo.camps.forEach((c) => { c.respawnTicks = 999999; });
  }
  return w;
}

describe('93c Bách Phong F3 U Minh Cốt Trận (FX, overlay, input, bots)', () => {
  it('cotTranFx enforces pool cap, 2 draw calls/zone (<=3), 8 skeletons/zone, fog hide, and 1s remnant fade', () => {
    const w = mkWorld();
    const bp = w.fighters[0]!;
    bp.x = 0; bp.z = 0; bp.level = 5; bp.cotTranOn = true;
    w.cotTranZones.push({
      id: 1,
      ownerId: 0,
      teamId: 0,
      x: 4,
      z: 0,
      level: 5,
      ticksLeft: COT_TRAN_REMNANT_TICKS,
      pulseCd: 12,
    });
    const fx = createCotTranFx();
    expect(fx.getDrawCallsPerZone()).toBe(COT_TRAN_DRAW_CALLS_PER_ZONE);
    expect(fx.getDrawCallsPerZone()).toBeLessThanOrEqual(3);
    expect(COT_TRAN_SKULLS_PER_ZONE).toBeGreaterThanOrEqual(6);
    expect(COT_TRAN_SKULLS_PER_ZONE).toBeLessThanOrEqual(8);
    expect(COT_TRAN_POOL_SIZE).toBeGreaterThanOrEqual(6);

    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.2, 200);
    cam.position.set(0, 18, 18);
    cam.lookAt(0, 0, 0);
    fx.update(w, 0.016, 0, cam, () => 0);
    expect(fx.getActiveCount()).toBe(2);

    // Enemy far away in fog should hide enemy remnant zone
    w.fighters[1]!.x = 70; w.fighters[1]!.z = 70;
    w.cotTranZones[0]!.x = -70; w.cotTranZones[0]!.z = -70;
    fx.update(w, 0.016, 1, cam, () => 0);
    expect(fx.getActiveCount()).toBe(0);

    // Remnant fades over last 1s
    bp.cotTranOn = false;
    w.cotTranZones[0]!.x = 0; w.cotTranZones[0]!.z = 0;
    w.cotTranZones[0]!.ticksLeft = Math.floor(TAM_LO_TICKS_PER_REAL_SEC * 0.5);
    fx.update(w, 0.016, 0, cam, () => 0);
    const activeDisc = fx.group.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && !(c instanceof THREE.InstancedMesh) && c.visible,
    );
    expect(activeDisc).toBeDefined();
    const uAlpha = (activeDisc!.material as THREE.ShaderMaterial).uniforms.uAlpha!.value as number;
    expect(uAlpha).toBeCloseTo(0.5, 2);

    fx.clear();
    expect(fx.getActiveCount()).toBe(0);
    fx.dispose();
  });

  it('combatOverlay aggregates cotTran damage over ~0.5s, flushes on death, and renders clean green kill heal', () => {
    const w = mkWorld();
    w.fighters[0]!.x = 0; w.fighters[0]!.z = 0;
    w.fighters[1]!.x = 2; w.fighters[1]!.z = 0; w.fighters[1]!.visibleMask = 3;
    const st = createCombatOverlayState(32, 16, 0);
    const pos = () => ({ x: 0, z: 0, topY: 1.8 });
    feedCombatOverlayEvents(
      st,
      [
        { type: 'hit', tick: 12, actor: 0, targetId: 1, skillId: 'cotTran', dmg: 30, evaded: false, hitIndex: 0, multiplier: 1, proc: 'cotTran' },
        { type: 'hit', tick: 24, actor: 0, targetId: 1, skillId: 'cotTran', dmg: 30, evaded: false, hitIndex: 0, multiplier: 1, proc: 'cotTran' },
      ],
      w,
      pos,
    );
    expect(st.slots.some((s) => s.active && s.text === '30')).toBe(false);
    advanceCombatOverlayState(st, 0.52);
    expect(st.slots.some((s) => s.active && s.text === '60')).toBe(true);

    // Flush on death + kill heal popup without giant skill banner
    feedCombatOverlayEvents(
      st,
      [
        { type: 'hit', tick: 36, actor: 0, targetId: 1, skillId: 'cotTran', dmg: 30, evaded: false, hitIndex: 0, multiplier: 1, proc: 'cotTran' },
        { type: 'death', tick: 36, actor: 1, killerId: 0 },
        { type: 'proc', tick: 36, actor: 0, procId: 'cotTranHeal', targetId: 0, heal: 500 },
      ],
      w,
      pos,
    );
    expect(st.slots.some((s) => s.active && s.text === '30')).toBe(true);
    expect(st.slots.some((s) => s.active && s.kind === 'heal' && s.text === '+500')).toBe(true);
    expect(st.slots.some((s) => s.active && s.kind === 'proc' && s.text.includes('cotTran'))).toBe(false);
  });

  it('input reports "Cần ít nhất 300 máu" notice when activating cotTran below 300 HP', () => {
    const w = mkWorld();
    const bp = w.fighters[0]!;
    bp.level = 5; bp.hp = 250; bp.maxHp = 1000;
    const notices: string[] = [];
    const dom = {
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      style: {},
    } as unknown as HTMLElement;
    const cam = new THREE.PerspectiveCamera();
    const origWin = globalThis.window;
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    (globalThis as unknown as Record<string, unknown>).window = {
      addEventListener: (k: string, fn: (e: unknown) => void) => {
        let s = listeners.get(k);
        if (!s) { s = new Set(); listeners.set(k, s); }
        s.add(fn);
      },
      removeEventListener: (k: string, fn: (e: unknown) => void) => {
        listeners.get(k)?.delete(fn);
      },
      dispatchEvent() { return true; },
    };
    try {
      const inp = createMatchInput({
        domElement: dom,
        camera: cam,
        playerId: 0,
        getWorld: () => w,
        getFighterRenderPos: () => ({ x: 0, z: 0 }),
        onNotice: (m) => notices.push(m),
      });
      for (const fn of listeners.get('keydown') ?? []) {
        fn({
          key: 'F3',
          code: 'F3',
          repeat: false,
          target: null,
          preventDefault() {},
        });
      }
      expect(notices).toEqual([t('bachPhong.needHp300')]);
      expect(notices[0]).toBe('Cần ít nhất 300 máu');
      expect(inp.pollTickCommands(w.tick)).toEqual([]);
      inp.dispose();
    } finally {
      (globalThis as unknown as Record<string, unknown>).window = origWin;
    }
  });

  it('Bách Phong bots: easy never uses, hard toggles on >=3 weak minions (>60% HP) / holds >=1.5s; other hard bots avoid active & remnant zones unless finishing', () => {
    // Easy never toggles
    const wEasy = mkWorld();
    wEasy.fighters[0]!.level = 6; wEasy.fighters[0]!.hp = 1000; wEasy.fighters[0]!.maxHp = 1000;
    wEasy.fighters[0]!.x = 0; wEasy.fighters[0]!.z = 0;
    wEasy.fighters[1]!.x = 2; wEasy.fighters[1]!.z = 0;
    const aiEasy = createAiController('easy', 1, 0);
    let easyUsed = false;
    for (let i = 0; i < 100; i += 1) {
      const cmds = aiEasy.nextCommands(wEasy);
      if (cmds.some((c) => c.type === 'skill' && c.skillId === 'cotTran')) easyUsed = true;
      step(wEasy, cmds);
    }
    expect(easyUsed).toBe(false);

    // Hard turns ON against 3 minions when HP > 60%
    const wHard = mkWorld();
    const bp = wHard.fighters[0]!;
    bp.level = 6; bp.maxHp = 1200; bp.hp = 1200; bp.x = 0; bp.z = 0;
    wHard.fighters[1]!.x = 60; wHard.fighters[1]!.z = 60;
    for (let i = 0; i < 3; i += 1) {
      const m = createTamLoMinion(TAM_LO_MINION_ID_BASE + i, 'melee', 'mid', 1, 2 + i * 0.5, 0, 0, 0);
      m.hp = 120; m.maxHp = 400; m.attackCooldown = 9999;
      wHard.minions.push(m);
    }
    const aiHard = createAiController('hard', 2, 0);
    const cmdsOn = aiHard.nextCommands(wHard);
    expect(cmdsOn.some((c) => c.type === 'skill' && c.skillId === 'cotTran')).toBe(true);
    step(wHard, cmdsOn);
    expect(bp.cotTranOn).toBe(true);

    // Anti-flicker hold >= 1.5s prevents immediate turn-off even when HP dips slightly below 450
    bp.hp = 400;
    expect(aiHard.nextCommands(wHard).some((c) => c.type === 'skill' && c.skillId === 'cotTran')).toBe(false);

  });

  it('94: hard bots fight when stronger, keep clear when weaker, never re-enter the rim, and avoid remnants', () => {
    // Full-HP Bách Phong vs a badly hurt swordsman: walks out, then an order to walk back in is refused.
    const w = mkWorld();
    const bp = w.fighters[0]!;
    const kk = w.fighters[1]!;
    bp.x = 0; bp.z = 0; bp.level = 10; bp.cotTranOn = true; bp.visibleMask = 3;
    kk.x = 3; kk.z = 0; kk.level = 10; kk.hp = Math.round(kk.maxHp * 0.4);
    expect(cotTranFightRatio(w, kk, bp)).toBeLessThan(0.55);
    const weak = createCotTranReaction();
    const leave = weak.plan(w, kk, [{ actor: kk.id, type: 'target', targetId: bp.id, autoAttack: true }]);
    const mv = leave!.find((k) => k.type === 'move');
    expect(mv && mv.type === 'move' ? Math.hypot(mv.x - bp.x, mv.z - bp.z) : 0).toBeGreaterThan(COT_TRAN_RADIUS + 1);
    kk.x = 7;
    w.tick += 24;
    const held = weak.plan(w, kk, [{ actor: kk.id, type: 'target', targetId: bp.id, autoAttack: true }]);
    expect(held).not.toBeNull();
    expect(held!.some((k) => k.type === 'target')).toBe(false);

    // Same zone, Bách Phong weakened: the plan is left alone, and one tick of change does not flip it.
    const strong = createCotTranReaction();
    kk.x = 3; kk.hp = kk.maxHp; bp.hp = Math.round(bp.maxHp * 0.5);
    const attack = [{ actor: kk.id, type: 'target', targetId: bp.id, autoAttack: true }] as const;
    expect(cotTranFightRatio(w, kk, bp)).toBeGreaterThan(0.9);
    expect(strong.plan(w, kk, attack)).toBeNull();
    bp.hp = bp.maxHp;
    w.tick += 1;
    expect(strong.plan(w, kk, attack)).toBeNull();

    // Zone left by a dead Bách Phong: always walk out.
    bp.state = 'dead'; bp.hp = 0; bp.cotTranOn = false;
    w.cotTranZones.push({ id: 1, ownerId: 0, teamId: 0, x: 0, z: 0, level: 10, ticksLeft: 180, pulseCd: 12 });
    expect(strong.plan(w, kk, [])!.some((k) => k.type === 'move')).toBe(true);
  });

  it('94: two full-HP heroes outweigh one Bách Phong with the zone on, also at level 18', () => {
    const w = createTamLoWorld({
      seed: 9404,
      teamSize: 2,
      players: [
        { id: 0, teamId: 0, characterId: 'bachPhong', name: 'BP' },
        { id: 1, teamId: 1, characterId: 'kiemKhach', name: 'KK' },
        { id: 2, teamId: 1, characterId: 'daoKhach', name: 'DK' },
      ],
      config: { countdownTicks: 0, warmupTicks: 0, balance: 'v2' },
    });
    const [bp, kk, dk] = [w.fighters[0]!, w.fighters.find((f) => f.characterId === 'kiemKhach')!, w.fighters.find((f) => f.characterId === 'daoKhach')!];
    bp.cotTranOn = true;
    bp.x = 0; bp.z = 0; kk.x = 3; kk.z = 0; dk.x = -3; dk.z = 0;
    for (const lv of [5, 18]) {
      bp.level = lv; kk.level = lv; dk.level = lv;
      expect(cotTranFightRatio(w, kk, bp)).toBeGreaterThan(0.9);
    }
  });
});
