import { describe, expect, it } from 'vitest';
import { TAM_LO_CAMERA_LIMITS } from '../camera';
import { TAM_LO_BUSH_FADE_OPACITY } from '../../render/arena/tamLoArena';
import { minimapPxToWorld, minimapViewAxes, worldToMinimapPx } from '../../ui/TamLoMinimap';
import { TAM_LO_ALLY_IN_BUSH_ALPHA } from '../presenter';
import type { TeamId } from '../../sim/types';

/** Default camera yaw of each team (match.ts): team 0 looks toward +x, team 1 toward -x. */
const DEFAULT_YAW: Record<TeamId, number> = { 0: -Math.PI / 2, 1: Math.PI / 2 };

describe('16an minimap orientation follows the default camera of the viewing team', () => {
  for (const team of [0, 1] as const) {
    it(`team ${team}: moving toward screen-right raises minimap x, toward screen-up lowers minimap y`, () => {
      const yaw = DEFAULT_YAW[team];
      // camera.ts: right = (cos yaw, -sin yaw), forward (screen-up on the ground) = (-sin yaw, -cos yaw).
      const right = { x: Math.cos(yaw), z: -Math.sin(yaw) };
      const up = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
      const o = worldToMinimapPx(10, -5, 180, 80, team);
      const r = worldToMinimapPx(10 + right.x * 20, -5 + right.z * 20, 180, 80, team);
      const u = worldToMinimapPx(10 + up.x * 20, -5 + up.z * 20, 180, 80, team);
      expect(r.px).toBeGreaterThan(o.px);
      expect(r.py).toBeCloseTo(o.py, 6);
      expect(u.py).toBeLessThan(o.py);
      expect(u.px).toBeCloseTo(o.px, 6);
      const axes = minimapViewAxes(team);
      expect(Math.abs(axes.rightX - right.x)).toBeLessThan(1e-9);
      expect(Math.abs(axes.rightZ - right.z)).toBeLessThan(1e-9);
      expect(Math.abs(axes.upX - up.x)).toBeLessThan(1e-9);
      expect(Math.abs(axes.upZ - up.z)).toBeLessThan(1e-9);
    });

    it(`team ${team}: own home is bottom-left, enemy home top-right, pixel -> world is the exact inverse`, () => {
      const own = team === 0 ? { x: -66, z: -66 } : { x: 66, z: 66 };
      const foe = { x: -own.x, z: -own.z };
      const a = worldToMinimapPx(own.x, own.z, 180, 80, team);
      const b = worldToMinimapPx(foe.x, foe.z, 180, 80, team);
      expect(a.px).toBeLessThan(90);
      expect(a.py).toBeGreaterThan(90);
      expect(b.px).toBeGreaterThan(90);
      expect(b.py).toBeLessThan(90);
      for (const p of [{ x: 12, z: -33 }, { x: -70, z: 41 }, { x: 0, z: 0 }]) {
        const px = worldToMinimapPx(p.x, p.z, 180, 80, team);
        const back = minimapPxToWorld(px.px, px.py, 180, 80, team);
        expect(back.x).toBeCloseTo(p.x, 6);
        expect(back.z).toBeCloseTo(p.z, 6);
      }
    });
  }

  it('the blue player running to the bottom-right of the screen moves to the bottom-right of the minimap (regression)', () => {
    // Blue screen: right = +z, up = +x; bottom-right = (-x, +z).
    const from = worldToMinimapPx(-30, 0, 180, 80, 0);
    const to = worldToMinimapPx(-50, 30, 180, 80, 0);
    expect(to.px).toBeGreaterThan(from.px);
    expect(to.py).toBeGreaterThan(from.py);
  });
});

describe('16an fixed render constants', () => {
  it('bush is only faded (0.35) and an ally in a bush is drawn at 0.45, never hidden', () => {
    expect(TAM_LO_BUSH_FADE_OPACITY).toBeCloseTo(0.35, 9);
    expect(TAM_LO_ALLY_IN_BUSH_ALPHA).toBeCloseTo(0.45, 9);
    expect(TAM_LO_CAMERA_LIMITS.defaultPitchDeg).toBeGreaterThan(0);
  });
});
