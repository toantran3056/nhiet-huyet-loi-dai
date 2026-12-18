import { describe, expect, it } from 'vitest';
import { createMinimapGesture, TAM_LO_MINIMAP_HOLD_MS, type MinimapGesturePoint } from '../tamLoMinimapGesture';

function rig(): { g: ReturnType<typeof createMinimapGesture>; log: string[] } {
  const log: string[] = [];
  const s = (p: MinimapGesturePoint): string => `${p.x},${p.z}`;
  const g = createMinimapGesture({
    onClick: (p) => log.push(`click ${s(p)}`),
    onLook: (p) => log.push(`look ${s(p)}`),
    onRelease: () => log.push('release'),
  });
  return { g, log };
}

describe('28 minimap click vs hold (fake clock)', () => {
  it('release within 200ms inside the minimap = move order, no camera change', () => {
    const { g, log } = rig();
    g.down(1000, { x: 1, z: 2 }, false);
    g.tick(1100);
    g.up(1150, { x: 1, z: 2 }, true);
    expect(log).toEqual(['click 1,2']);
    expect(g.isLooking()).toBe(false);
    expect(TAM_LO_MINIMAP_HOLD_MS).toBe(200);
  });

  it('a short press that leaves the minimap is neither a click nor a pan', () => {
    const { g, log } = rig();
    g.down(0, { x: 1, z: 1 }, false);
    g.move(50, { x: 9, z: 9 }, false);
    g.up(80, { x: 9, z: 9 }, false);
    expect(log).toEqual([]);
  });

  it('hold >= 200ms pans (no move order); dragging follows; release returns to the hero', () => {
    const { g, log } = rig();
    g.down(0, { x: 1, z: 1 }, false);
    g.tick(199);
    expect(log).toEqual([]);
    g.tick(200);
    expect(log).toEqual(['look 1,1']);
    expect(g.isLooking()).toBe(true);
    g.move(500, { x: 5, z: 6 }, true);
    g.move(5000, { x: 7, z: 8 }, true); // any hold length
    g.up(9000, { x: 7, z: 8 }, true);
    expect(log).toEqual(['look 1,1', 'look 5,6', 'look 7,8', 'release']);
    expect(log.some((l) => l.startsWith('click'))).toBe(false);
    expect(g.isLooking()).toBe(false);
  });

  it('moving after the hold time also starts the pan; leaving the minimap cancels it', () => {
    const { g, log } = rig();
    g.down(0, { x: 1, z: 1 }, false);
    g.move(250, { x: 2, z: 2 }, true);
    expect(log).toEqual(['look 2,2']);
    g.move(300, { x: 50, z: 50 }, false);
    expect(log).toEqual(['look 2,2', 'release']);
    g.move(320, { x: 3, z: 3 }, true); // back inside while still held: stays cancelled
    g.up(400, { x: 3, z: 3 }, true);
    expect(log).toEqual(['look 2,2', 'release']);
  });

  it('a slow release (>= 200ms) with no frame in between is not a click', () => {
    const { g, log } = rig();
    g.down(0, { x: 1, z: 1 }, false);
    g.up(260, { x: 1, z: 1 }, true);
    expect(log).toEqual([]);
  });

  it('dead: a click looks at once and stays after release; drag follows; another click moves it; respawn releases', () => {
    const { g, log } = rig();
    g.down(0, { x: 1, z: 1 }, true);
    expect(log).toEqual(['look 1,1']);
    g.move(30, { x: 2, z: 2 }, true);
    g.up(60, { x: 2, z: 2 }, true);
    g.tick(5000);
    g.move(5100, { x: 9, z: 9 }, true); // not held: nothing
    expect(log).toEqual(['look 1,1', 'look 2,2']);
    expect(g.isLooking()).toBe(true);
    g.down(6000, { x: 4, z: 4 }, true);
    g.up(6050, { x: 4, z: 4 }, true);
    expect(log).toEqual(['look 1,1', 'look 2,2', 'look 4,4']);
    g.endDeadLook();
    expect(log[log.length - 1]).toBe('release');
    expect(g.isLooking()).toBe(false);
    g.endDeadLook();
    expect(log.filter((l) => l === 'release').length).toBe(1);
  });
});
