import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createWorld } from '../../sim';
import { WARMUP_ZONES } from '../../sim/config';
import { attachGlobalContextMenuGuard } from '../../ui';
import {
  ARENA_CAMERA_COLLIDERS,
  CAMERA_LIMITS,
  computeAutoElevatedTargetY,
  createOrbitCamera,
  raycastCameraColliders,
} from '../camera';
import {
  DEFAULT_PICK_HALF_EXTENT_XZ,
  DEFAULT_PICK_HEIGHT_M,
  HOVER_TARGET_CURSOR,
  PICK_CAPSULE_RADIUS,
  PICK_SCREEN_MARGIN_PX,
  RIGHT_CLICK_MAX_DURATION_MS,
  RIGHT_CLICK_MAX_MOVE_PX,
  classifyClickOrDrag,
  createMatchInput,
  createRightPointerClassifier,
  isPointInScreenRect,
  projectBoundsToScreenRect,
  rayHitsVerticalCapsule,
  selectBestPickCandidate,
  selectNextEnemyTarget,
} from '../input';
import { computeNametagScreenRect } from '../../render/vfx';

class StubDomElement {
  listeners = new Map<string, Set<(ev: unknown) => void>>();
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  addEventListener(type: string, fn: (ev: unknown) => void) {
    let s = this.listeners.get(type);
    if (!s) {
      s = new Set();
      this.listeners.set(type, s);
    }
    s.add(fn);
  }
  removeEventListener(type: string, fn: (ev: unknown) => void) {
    this.listeners.get(type)?.delete(fn);
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 1280, height: 720 };
  }
  dispatch(type: string, ev: Record<string, unknown>) {
    const full = {
      type,
      target: this,
      defaultPrevented: false,
      preventDefault() {
        full.defaultPrevented = true;
      },
      ...ev,
    };
    for (const fn of this.listeners.get(type) ?? []) {
      fn(full);
    }
    return full;
  }
}

describe('Camera 08a Upgrades & Global Context Menu Guard', () => {
  it('enforces 5..70 deg pitch, 2.5..22m distance, and auto-elevates focus Y smoothly to chest height when near & low', () => {
    expect(CAMERA_LIMITS.minPitchDeg).toBe(5);
    expect(CAMERA_LIMITS.maxPitchDeg).toBe(70);
    expect(CAMERA_LIMITS.defaultPitchDeg).toBe(40);
    expect(CAMERA_LIMITS.minDistance).toBe(2.5);
    expect(CAMERA_LIMITS.maxDistance).toBe(22);

    const farHighY = computeAutoElevatedTargetY(0.85, 14.5, 40);
    const nearLowY = computeAutoElevatedTargetY(0.85, 2.5, 5);
    const midY = computeAutoElevatedTargetY(0.85, 5.0, 15);
    expect(farHighY).toBeCloseTo(0.85, 3);
    expect(nearLowY).toBeCloseTo(CAMERA_LIMITS.chestTargetY, 3);
    expect(nearLowY).toBeGreaterThanOrEqual(1.18);
    expect(midY).toBeGreaterThan(farHighY);
    expect(midY).toBeLessThan(nearLowY);

    // Ensure runtime OrbitCamera applies limits and smooth elevation
    const prevWin = (globalThis as { window?: unknown }).window;
    const winStub = new StubDomElement();
    (globalThis as { window?: unknown }).window = winStub;
    try {
      const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.2, 260);
      const dom = new StubDomElement();
      const orbit = createOrbitCamera(cam, dom as unknown as HTMLElement, {
        pitchDeg: 2, // clamped to 5
        distance: 1, // clamped to 2.5
        target: { x: 0, y: 0.85, z: 0 },
        colliders: [],
      });
      const pLow = orbit.getPose();
      expect(pLow.pitchDeg).toBe(5);
      expect(pLow.distance).toBe(2.5);
      expect(pLow.target.y).toBeCloseTo(CAMERA_LIMITS.chestTargetY, 3);

      orbit.setPose(0, 85, 50); // clamped to 70, 22
      const pHigh = orbit.getPose();
      expect(pHigh.pitchDeg).toBe(70);
      expect(pHigh.distance).toBe(22);
      expect(pHigh.target.y).toBeCloseTo(0.85, 3);

      orbit.dispose();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  });

  it('keeps camera height >= 0.4m above ground and scales zoom steps proportionally to distance', () => {
    const prevWin = (globalThis as { window?: unknown }).window;
    const winStub = new StubDomElement();
    (globalThis as { window?: unknown }).window = winStub;
    try {
      const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.2, 260);
      const dom = new StubDomElement();
      const orbit = createOrbitCamera(cam, dom as unknown as HTMLElement, {
        pitchDeg: 5,
        distance: 2.5,
        target: { x: 0, y: 0.05, z: 0 },
        liftTarget: false,
        colliders: [],
      });
      expect(cam.position.y).toBeGreaterThanOrEqual(0.4);
      orbit.triggerShake(0.2, 0.8);
      orbit.update(0.016);
      expect(cam.position.y).toBeGreaterThanOrEqual(0.4);

      // Zoom step when near (2.5m) must be significantly smaller than when far (18m)
      orbit.setPose(0, 40, 2.5);
      dom.dispatch('wheel', { deltaY: 100, deltaMode: 0 });
      for (let i = 0; i < 60; i += 1) orbit.update(1 / 60);
      const nearStep = orbit.getPose().distance - 2.5;

      orbit.setPose(0, 40, 18.0);
      dom.dispatch('wheel', { deltaY: -100, deltaMode: 0 });
      for (let i = 0; i < 60; i += 1) orbit.update(1 / 60);
      const farStep = 18.0 - orbit.getPose().distance;

      expect(nearStep).toBeGreaterThan(0.1);
      expect(nearStep).toBeLessThan(0.5);
      expect(farStep).toBeGreaterThan(nearStep * 3);

      orbit.dispose();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  });

  it('pulls camera smoothly inward without clipping walls, buildings, or center-north pine tree', () => {
    // Ray from fighter standing at (0, 1.0, -13) looking North (dirZ = -1) hits pine / hall
    const pineHit = raycastCameraColliders(0, 1.2, -13.0, 0, 0, -1, 16, ARENA_CAMERA_COLLIDERS);
    expect(pineHit).not.toBeNull();
    expect(pineHit!).toBeGreaterThan(2);
    expect(pineHit!).toBeLessThan(5);

    // Ray near East wall looking East hits East wall around x=20.1
    const wallHit = raycastCameraColliders(16.0, 1.2, 0, 1, 0, 0, 12, ARENA_CAMERA_COLLIDERS);
    expect(wallHit).not.toBeNull();
    expect(wallHit!).toBeLessThan(5);

    // Warm-up zones are open ground: no camera collider inside, so no prop can pin the camera.
    for (const z of WARMUP_ZONES) {
      for (const [x, zz] of [[(z.minX + z.maxX) / 2, 0], [z.minX, z.minZ], [z.maxX, z.maxZ]] as const) {
        const hit = raycastCameraColliders(x, 1.2, zz, 0, 0, 1, 0.01, ARENA_CAMERA_COLLIDERS);
        expect(hit).toBeNull();
      }
    }

    const prevWin = (globalThis as { window?: unknown }).window;
    const winStub = new StubDomElement();
    (globalThis as { window?: unknown }).window = winStub;
    try {
      const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.2, 260);
      const dom = new StubDomElement();
      const orbit = createOrbitCamera(cam, dom as unknown as HTMLElement, {
        yaw: Math.PI, // looking toward -Z (North pine tree)
        pitchDeg: 10,
        distance: 14,
        target: { x: 0, y: 1.0, z: -13.0 },
        colliders: ARENA_CAMERA_COLLIDERS,
      });

      // Should immediately start pulled inside the pine collider (< 4.5m)
      expect(orbit.getPose().distance).toBeLessThan(4.5);

      // Move fighter into open center courtyard -> camera smoothly eases back toward 14m (no single-frame snap)
      orbit.setTarget(0, 1.0, 0);
      orbit.update(1 / 60);
      const afterOneFrame = orbit.getPose().distance;
      expect(afterOneFrame).toBeLessThan(10); // gradual lerp, not snapping straight to 14

      for (let i = 0; i < 60; i += 1) {
        orbit.update(1 / 60);
      }
      expect(orbit.getPose().distance).toBeGreaterThan(13.0);

      orbit.dispose();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  });

  it('blocks browser contextmenu globally except inside editable text inputs', () => {
    const winStub = new StubDomElement();
    const guard = attachGlobalContextMenuGuard(winStub as unknown as Window);

    const divEv = winStub.dispatch('contextmenu', { target: { tagName: 'DIV' } });
    expect(divEv.defaultPrevented).toBe(true);

    const canvasEv = winStub.dispatch('contextmenu', { target: { tagName: 'CANVAS' } });
    expect(canvasEv.defaultPrevented).toBe(true);

    const rangeEv = winStub.dispatch('contextmenu', { target: { tagName: 'INPUT', type: 'range' } });
    expect(rangeEv.defaultPrevented).toBe(true);

    const textInputEv = winStub.dispatch('contextmenu', { target: { tagName: 'INPUT', type: 'text' } });
    expect(textInputEv.defaultPrevented).toBe(false);

    const textareaEv = winStub.dispatch('contextmenu', { target: { tagName: 'TEXTAREA' } });
    expect(textareaEv.defaultPrevented).toBe(false);

    const editableEv = winStub.dispatch('contextmenu', { target: { tagName: 'DIV', isContentEditable: true } });
    expect(editableEv.defaultPrevented).toBe(false);

    guard.dispose();
  });

  it('classifies right-button click vs drag accurately (<= 250ms & <= 6px = click, else drag)', () => {
    expect(RIGHT_CLICK_MAX_DURATION_MS).toBe(250);
    expect(RIGHT_CLICK_MAX_MOVE_PX).toBe(6);

    // Exact boundaries
    expect(classifyClickOrDrag({ durationMs: 0, maxDistancePx: 0 })).toBe('click');
    expect(classifyClickOrDrag({ durationMs: 250, maxDistancePx: 6 })).toBe('click');
    expect(classifyClickOrDrag({ durationMs: 251, maxDistancePx: 0 })).toBe('drag');
    expect(classifyClickOrDrag({ durationMs: 50, maxDistancePx: 6.01 })).toBe('drag');

    // Stateful classifier tracks maximum excursion even if pointer returns near origin
    const tracker = createRightPointerClassifier();
    tracker.begin(400, 300, 1000);
    expect(tracker.isActive()).toBe(true);
    expect(tracker.move(404, 303)).toBe(false); // 5px <= 6px
    expect(tracker.end(404, 303, 1200)).toBe('click');

    tracker.begin(400, 300, 2000);
    expect(tracker.move(412, 300)).toBe(true); // 12px > 6px
    expect(tracker.isDrag()).toBe(true);
    expect(tracker.move(400, 300)).toBe(true); // returned to origin
    expect(tracker.end(400, 300, 2080)).toBe('drag');

    tracker.begin(400, 300, 3000);
    expect(tracker.end(401, 301, 3260)).toBe('drag'); // > 250ms
  });

  it('right-click targets opponent without autoAttack, right-click empty space does nothing, and right-drag orbits camera without targeting', () => {
    const prevWin = (globalThis as { window?: unknown }).window;
    const winStub = new StubDomElement();
    (globalThis as { window?: unknown }).window = winStub;
    try {
      const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
      cam.position.set(0, 6, 10);
      cam.lookAt(0, 0.9, 0);
      cam.updateMatrixWorld(true);

      const dom = new StubDomElement();
      const orbit = createOrbitCamera(cam, dom as unknown as HTMLElement, {
        yaw: 0,
        pitchDeg: 30,
        distance: 10,
        target: { x: 0, y: 0.85, z: 0 },
        dragThresholdPx: RIGHT_CLICK_MAX_MOVE_PX,
        colliders: [],
      });

      const world = createWorld({
        seed: 1,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, x: -4, z: 0 },
          { id: 1, x: 0, z: 0 },
        ],
      });

      const input = createMatchInput({
        domElement: dom as unknown as HTMLElement,
        camera: cam,
        playerId: 0,
        getWorld: () => world,
        getFighterRenderPos: (id) => {
          const f = world.fighters.find((item) => item.id === id)!;
          return { x: f.x, z: f.z };
        },
      });

      // Opponent at (0, 0) projects to horizontal center x=640, mid-height y ~ 360
      const oppVec = new THREE.Vector3(0, 0.9, 0).project(cam);
      const oppScreenX = (oppVec.x * 0.5 + 0.5) * 1280;
      const oppScreenY = (-oppVec.y * 0.5 + 0.5) * 720;

      // 1. Right-click directly on opponent -> target with autoAttack=false, camera unchanged
      const yawBefore = orbit.getPose().yaw;
      dom.dispatch('pointerdown', { button: 2, buttons: 2, clientX: oppScreenX, clientY: oppScreenY, timeStamp: 100 });
      winStub.dispatch('pointermove', { button: 2, buttons: 2, clientX: oppScreenX + 2, clientY: oppScreenY + 1, timeStamp: 130 });
      winStub.dispatch('pointerup', { button: 2, buttons: 0, clientX: oppScreenX + 2, clientY: oppScreenY + 1, timeStamp: 180 });
      expect(input.pollTickCommands(1)).toEqual([
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
      ]);
      orbit.update(1 / 60);
      expect(orbit.getPose().yaw).toBeCloseTo(yawBefore, 5);

      // 2. Right-click on empty ground -> no command
      dom.dispatch('pointerdown', { button: 2, buttons: 2, clientX: 120, clientY: 500, timeStamp: 300 });
      winStub.dispatch('pointerup', { button: 2, buttons: 0, clientX: 120, clientY: 500, timeStamp: 350 });
      expect(input.pollTickCommands(2)).toEqual([]);

      // 3. Right-drag starting ON opponent (> 6px) -> rotates camera, does NOT target opponent
      dom.dispatch('pointerdown', { button: 2, buttons: 2, clientX: oppScreenX, clientY: oppScreenY, timeStamp: 500 });
      winStub.dispatch('pointermove', { button: 2, buttons: 2, clientX: oppScreenX + 80, clientY: oppScreenY, timeStamp: 530 });
      winStub.dispatch('pointermove', { button: 2, buttons: 2, clientX: oppScreenX + 140, clientY: oppScreenY, timeStamp: 560 });
      winStub.dispatch('pointerup', { button: 2, buttons: 0, clientX: oppScreenX + 140, clientY: oppScreenY, timeStamp: 600 });
      expect(input.pollTickCommands(3)).toEqual([]);
      for (let i = 0; i < 30; i += 1) orbit.update(1 / 60);
      expect(Math.abs(orbit.getPose().yaw - yawBefore)).toBeGreaterThan(0.2);

      // 4. Left-click on opponent still sends autoAttack=true
      const oppVec2 = new THREE.Vector3(0, 0.9, 0).project(cam);
      const sx2 = (oppVec2.x * 0.5 + 0.5) * 1280;
      const sy2 = (-oppVec2.y * 0.5 + 0.5) * 720;
      dom.dispatch('pointerdown', { button: 0, buttons: 1, clientX: sx2, clientY: sy2, timeStamp: 800 });
      winStub.dispatch('pointerup', { button: 0, buttons: 0, clientX: sx2, clientY: sy2, timeStamp: 820 });
      expect(input.pollTickCommands(4)).toEqual([
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
      ]);

      input.dispose();
      orbit.dispose();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  });

  it('projects model bounds with +16px screen tolerance, picks expanded >=0.75m capsule (0..2.2m), and handles nametags', () => {
    expect(PICK_CAPSULE_RADIUS).toBeGreaterThanOrEqual(0.75);
    expect(PICK_SCREEN_MARGIN_PX).toBe(16);

    const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
    cam.position.set(0, 14.99, 16.85); // 22m distance, 40 deg pitch looking at (0, 0.85, 0)
    cam.lookAt(0, 0.85, 0);
    cam.updateMatrixWorld(true);

    const viewport = { left: 0, top: 0, width: 1280, height: 720 };
    const bounds = {
      minX: -DEFAULT_PICK_HALF_EXTENT_XZ,
      maxX: DEFAULT_PICK_HALF_EXTENT_XZ,
      minY: 0,
      maxY: DEFAULT_PICK_HEIGHT_M,
      minZ: -DEFAULT_PICK_HALF_EXTENT_XZ,
      maxZ: DEFAULT_PICK_HALF_EXTENT_XZ,
    };

    const tightRect = projectBoundsToScreenRect(bounds, viewport, cam, 0)!;
    const paddedRect = projectBoundsToScreenRect(bounds, viewport, cam, PICK_SCREEN_MARGIN_PX)!;
    expect(tightRect).not.toBeNull();
    expect(paddedRect).not.toBeNull();
    expect(paddedRect.left).toBeCloseTo(tightRect.left - 16, 4);
    expect(paddedRect.right).toBeCloseTo(tightRect.right + 16, 4);
    expect(paddedRect.top).toBeCloseTo(tightRect.top - 16, 4);
    expect(paddedRect.bottom).toBeCloseTo(tightRect.bottom + 16, 4);

    const midY = (tightRect.top + tightRect.bottom) * 0.5;
    // Just inside the +16px margin (12px outside tight body edge) -> hits
    expect(isPointInScreenRect(tightRect.right + 12, midY, paddedRect)).toBe(true);
    // >40px outside tight body edge -> misses
    expect(isPointInScreenRect(tightRect.right + 45, midY, paddedRect)).toBe(false);

    // 3D capsule covers 0.75m horizontally and up to 2.2m vertically without underground phantom hits
    const rc = new THREE.Raycaster();
    const hitHeadTop = new THREE.Vector3(0, 2.15, 0).project(cam);
    rc.setFromCamera(new THREE.Vector2(hitHeadTop.x, hitHeadTop.y), cam);
    expect(rayHitsVerticalCapsule(rc.ray, 0, 0, 0.35, 1.45, PICK_CAPSULE_RADIUS)).toBe(true);

    const groundFront = new THREE.Vector3(0, 0, 1.2).project(cam);
    rc.setFromCamera(new THREE.Vector2(groundFront.x, groundFront.y), cam);
    expect(rayHitsVerticalCapsule(rc.ray, 0, 0, 0.35, 1.45, PICK_CAPSULE_RADIUS)).toBe(false);

    // Behind-camera bounds return null
    const behindBounds = { minX: -0.4, maxX: 0.4, minY: 0, maxY: 1.8, minZ: 30, maxZ: 31 };
    expect(projectBoundsToScreenRect(behindBounds, viewport, cam, 16)).toBeNull();
  });

  it('selects nearest overlapping opponent by camera depth first, then ray proximity (5v5-ready)', () => {
    const f1 = { id: 1 } as ReturnType<typeof createWorld>['fighters'][0];
    const f2 = { id: 2 } as ReturnType<typeof createWorld>['fighters'][0];
    const f3 = { id: 3 } as ReturnType<typeof createWorld>['fighters'][0];

    // Depth differs by > 0.5m -> front-most wins even if back target has slightly smaller rayPerpDist
    expect(
      selectBestPickCandidate([
        { fighter: f2, depth: 12.0, rayPerpDist: 0.01 },
        { fighter: f1, depth: 8.5, rayPerpDist: 0.25 },
      ])
    ).toBe(f1);

    // Similar depth (side-by-side <= 0.5m depth diff) -> nearest to ray wins
    expect(
      selectBestPickCandidate([
        { fighter: f1, depth: 10.0, rayPerpDist: 0.42 },
        { fighter: f3, depth: 10.1, rayPerpDist: 0.04 },
      ])
    ).toBe(f3);

    // Integration via createMatchInput with overlapping fighters along the same ray
    const prevWin = (globalThis as { window?: unknown }).window;
    const winStub = new StubDomElement();
    (globalThis as { window?: unknown }).window = winStub;
    try {
      const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
      cam.position.set(0, 6, 12);
      cam.lookAt(0, 0.9, 0);
      cam.updateMatrixWorld(true);

      const dom = new StubDomElement();
      const world = createWorld({
        seed: 1,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, x: -6, z: 0 },
          { id: 1, x: 0, z: 3 }, // closer to camera at z=12
          { id: 2, x: 0, z: -2 }, // behind fighter 1
        ],
      });

      const input = createMatchInput({
        domElement: dom as unknown as HTMLElement,
        camera: cam,
        playerId: 0,
        getWorld: () => world,
        getFighterRenderPos: (id) => {
          const f = world.fighters.find((item) => item.id === id)!;
          return { x: f.x, z: f.z };
        },
      });

      const p1Proj = new THREE.Vector3(0, 0.9, 3).project(cam);
      const sx = (p1Proj.x * 0.5 + 0.5) * 1280;
      const sy = (-p1Proj.y * 0.5 + 0.5) * 720;

      dom.dispatch('pointerdown', { button: 0, buttons: 1, clientX: sx, clientY: sy, timeStamp: 10 });
      winStub.dispatch('pointerup', { button: 0, buttons: 0, clientX: sx, clientY: sy, timeStamp: 30 });
      expect(input.pollTickCommands(1)).toEqual([
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
      ]);

      // Second click on the already-selected target performs the normal attack
      world.fighters[0].targetId = 1;
      dom.dispatch('pointerdown', { button: 0, buttons: 1, clientX: sx, clientY: sy, timeStamp: 60 });
      winStub.dispatch('pointerup', { button: 0, buttons: 0, clientX: sx, clientY: sy, timeStamp: 80 });
      expect(input.pollTickCommands(2)).toEqual([
        { actor: 0, type: 'target', targetId: 1, autoAttack: true },
      ]);

      input.dispose();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  });

  it('tracks visual model offset during cast, supports nametag click (left & right), and updates hover cursor + highlight', () => {
    const prevWin = (globalThis as { window?: unknown }).window;
    const winStub = new StubDomElement();
    (globalThis as { window?: unknown }).window = winStub;
    try {
      const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
      cam.position.set(0, 15.0, 16.85); // ~22m
      cam.lookAt(0, 0.85, 0);
      cam.updateMatrixWorld(true);

      const dom = new StubDomElement();
      const world = createWorld({
        seed: 1,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, x: -5, z: 0 },
          { id: 1, x: 5, z: 0 }, // sim pos at x=5, z=0
        ],
      });

      // Simulate Phong Loi visual dash offset moving model visually to (2.5, 2.2) while sim pos stays (5, 0)
      let visualX = 2.5;
      let visualZ = 2.2;
      const nametagScreen = new THREE.Vector3(visualX, 2.15, visualZ).project(cam);
      const ntX = (nametagScreen.x * 0.5 + 0.5) * 1280;
      const ntY = (-nametagScreen.y * 0.5 + 0.5) * 720;
      const nametagRect = computeNametagScreenRect(1, ntX, ntY, 12, 'Người Nộm', false, 20);

      const hoverLog: Array<number | null> = [];
      const input = createMatchInput({
        domElement: dom as unknown as HTMLElement,
        camera: cam,
        playerId: 0,
        getWorld: () => world,
        getFighterRenderPos: () => ({ x: visualX, z: visualZ }),
        getFighterPickBounds: () => ({
          x: visualX,
          z: visualZ,
          yOffset: 0,
          minX: visualX - 0.44,
          maxX: visualX + 0.44,
          minY: 0,
          maxY: 1.85,
          minZ: visualZ - 0.44,
          maxZ: visualZ + 0.44,
        }),
        getOpponentNametagRects: () => [nametagRect],
        onHoverChange: (id) => hoverLog.push(id),
      });

      // 1. Hover over visual dashed model position (not sim pos) -> updates cursor + hover callback
      const dashProj = new THREE.Vector3(visualX, 0.9, visualZ).project(cam);
      const dashSx = (dashProj.x * 0.5 + 0.5) * 1280;
      const dashSy = (-dashProj.y * 0.5 + 0.5) * 720;
      winStub.dispatch('pointermove', { target: dom, clientX: dashSx, clientY: dashSy, buttons: 0 });
      expect(input.getHoveredTargetId()).toBe(1);
      expect(dom.style.cursor).toBe(HOVER_TARGET_CURSOR);
      expect(dom.dataset.hoveredTargetId).toBe('1');
      expect(hoverLog).toEqual([1]);

      // 2. Left click on dashed visual body -> targets fighter 1 (not ground move)
      dom.dispatch('pointerdown', { button: 0, buttons: 1, clientX: dashSx, clientY: dashSy, timeStamp: 100 });
      winStub.dispatch('pointerup', { button: 0, buttons: 0, clientX: dashSx, clientY: dashSy, timeStamp: 120 });
      expect(input.pollTickCommands(1)).toEqual([
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
      ]);

      // 3. Move pointer onto empty ground -> clears hover & cursor
      winStub.dispatch('pointermove', { target: dom, clientX: 60, clientY: 660, buttons: 0 });
      expect(input.getHoveredTargetId()).toBeNull();
      expect(dom.style.cursor).toBe('');
      expect(dom.dataset.hoveredTargetId).toBeUndefined();

      // 4. Right-click inside opponent nametag rect -> targets with autoAttack=false
      const ntClickX = (nametagRect.left + nametagRect.right) * 0.5;
      const ntClickY = (nametagRect.top + nametagRect.bottom) * 0.5;
      winStub.dispatch('pointermove', { target: dom, clientX: ntClickX, clientY: ntClickY, buttons: 0 });
      expect(input.getHoveredTargetId()).toBe(1);
      dom.dispatch('pointerdown', { button: 2, buttons: 2, clientX: ntClickX, clientY: ntClickY, timeStamp: 200 });
      winStub.dispatch('pointerup', { button: 2, buttons: 0, clientX: ntClickX, clientY: ntClickY, timeStamp: 240 });
      expect(input.pollTickCommands(2)).toEqual([
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
      ]);

      input.dispose();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  });

  it('ignores teammates when clicking/hovering and cycles nearest alive enemies on Tab key', () => {
    const prevWin = (globalThis as { window?: unknown }).window;
    const winStub = new StubDomElement();
    (globalThis as { window?: unknown }).window = winStub;
    try {
      const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
      cam.position.set(0, 6, 12);
      cam.lookAt(0, 0.9, 0);
      cam.updateMatrixWorld(true);

      const dom = new StubDomElement();
      const world = createWorld({
        seed: 1,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: -5, z: 0 },
          { id: 1, teamId: 0, x: 0, z: 0 }, // teammate standing directly in center
          { id: 2, teamId: 1, x: -1, z: 0 }, // enemy dist 4m
          { id: 3, teamId: 1, x: 3, z: 0 }, // enemy dist 8m
          { id: 4, teamId: 1, x: 1, z: 0, hp: 0 }, // dead enemy
        ],
      });

      const input = createMatchInput({
        domElement: dom as unknown as HTMLElement,
        camera: cam,
        playerId: 0,
        getWorld: () => world,
        getFighterRenderPos: (id) => {
          const f = world.fighters.find((item) => item.id === id)!;
          return { x: f.x, z: f.z };
        },
      });

      // Clicking teammate at (0, 0) never targets teammate (issues move instead)
      const allyProj = new THREE.Vector3(0, 0.9, 0).project(cam);
      const allySx = (allyProj.x * 0.5 + 0.5) * 1280;
      const allySy = (-allyProj.y * 0.5 + 0.5) * 720;
      dom.dispatch('pointerdown', { button: 0, buttons: 1, clientX: allySx, clientY: allySy, timeStamp: 10 });
      winStub.dispatch('pointerup', { button: 0, buttons: 0, clientX: allySx, clientY: allySy, timeStamp: 30 });
      const allyClickCmds = input.pollTickCommands(1);
      expect(allyClickCmds.some((c) => c.type === 'target')).toBe(false);

      // Tab key selects nearest alive enemy first (id=2), then cycles to next nearest (id=3), then wraps
      expect(selectNextEnemyTarget(world, 0)?.id).toBe(2);
      const tab1 = winStub.dispatch('keydown', { key: 'Tab', repeat: false });
      expect(tab1.defaultPrevented).toBe(true);
      expect(input.pollTickCommands(2)).toEqual([
        { actor: 0, type: 'target', targetId: 2, autoAttack: false },
      ]);

      world.fighters[0].targetId = 2;
      winStub.dispatch('keydown', { key: 'Tab', repeat: false });
      expect(input.pollTickCommands(3)).toEqual([
        { actor: 0, type: 'target', targetId: 3, autoAttack: false },
      ]);

      world.fighters[0].targetId = 3;
      winStub.dispatch('keydown', { key: 'Tab', repeat: false });
      expect(input.pollTickCommands(4)).toEqual([
        { actor: 0, type: 'target', targetId: 2, autoAttack: false },
      ]);

      input.dispose();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  });
});

describe('9p: Ninja F1 auto-repeat (client-side input generation)', () => {
  it('re-sends F1 after each cast; potions keep it going; move / target / other skills stop it', () => {
    const prevWin = (globalThis as { window?: unknown }).window;
    const winStub = new StubDomElement();
    (globalThis as { window?: unknown }).window = winStub;
    try {
      const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
      cam.position.set(0, 6, 12);
      cam.lookAt(0, 0.9, 0);
      cam.updateMatrixWorld(true);
      const dom = new StubDomElement();
      const world = createWorld({
        seed: 1,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
          { id: 1, teamId: 1, x: 1, z: 0 },
        ],
      });
      const me = world.fighters[0];
      const input = createMatchInput({
        domElement: dom as unknown as HTMLElement,
        camera: cam,
        playerId: 0,
        getWorld: () => world,
        getFighterRenderPos: (id) => {
          const f = world.fighters.find((item) => item.id === id)!;
          return { x: f.x, z: f.z };
        },
      });
      const f1 = { actor: 0, type: 'skill', skillId: 'nhatKich' };
      const startCast = (): void => {
        me.cast = { skillId: 'nhatKich', targetId: 1, tick: 0, committed: false, procs: [], variant: 0 };
      };
      // no target selected yet at key press (the sim auto-selects when the cast command runs)
      winStub.dispatch('keydown', { key: 'F1', repeat: false });
      expect(input.pollTickCommands(1)).toEqual([f1]);
      me.targetId = 1;
      startCast();
      expect(input.pollTickCommands(2)).toEqual([]);
      me.cast = null; // cast ended
      expect(input.pollTickCommands(3)).toEqual([f1]);
      startCast();
      input.pollTickCommands(4);
      // potion (manual key 1) does not stop the loop
      winStub.dispatch('keydown', { key: '1', code: 'Digit1', repeat: false });
      expect(input.pollTickCommands(5)).toEqual([{ actor: 0, type: 'potion', kind: 'hp' }]);
      me.cast = null;
      expect(input.pollTickCommands(6)).toEqual([f1]);
      startCast();
      input.pollTickCommands(7);
      // target change stops it
      winStub.dispatch('keydown', { key: 'Tab', repeat: false });
      expect(input.pollTickCommands(8).some((c) => c.type === 'target')).toBe(true);
      me.cast = null;
      expect(input.pollTickCommands(9)).toEqual([]);
      // restart, then another skill stops it
      winStub.dispatch('keydown', { key: 'F1', repeat: false });
      input.pollTickCommands(10);
      startCast();
      input.pollTickCommands(11);
      me.docTan = 1; // 90b: F2 Bạo Độc requires at least 1 Độc tán pellet
      winStub.dispatch('keydown', { key: 'F2', repeat: false });
      expect(input.pollTickCommands(12)).toEqual([{ actor: 0, type: 'skill', skillId: 'baoDoc' }]);
      me.cast = null;
      expect(input.pollTickCommands(13)).toEqual([]);
      // target dies -> stops
      winStub.dispatch('keydown', { key: 'F1', repeat: false });
      input.pollTickCommands(14);
      startCast();
      input.pollTickCommands(15);
      world.fighters[1].state = 'dead';
      me.cast = null;
      expect(input.pollTickCommands(16)).toEqual([]);
      input.dispose();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  });
});
