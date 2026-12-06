/**
 * 9n per-character Mixamo clip specs. `--char <key>` retargets docs/anims/newchar/<dir>/<file> to
 * public/anims/<prefix>-<name>.json. `warp.knots` = [[simTick, sourceSeconds], ...] fits the mocap contact
 * frames onto the sim hit ticks (see src/sim/skills.ts); output length = warp.totalTicks.
 */
const RUN = { name: 'run', fps: 60, trimLoop: true, targetSpeedMps: 7.0, fixedDurationSec: 0.55, strideScale: 1.22, hipBounceBoost: 1.35, forwardLeanDeg: 0 };
const IDLE = { name: 'idle', fps: 30 };

export const CHAR_CLIP_SPECS = {
  kiem: {
    dir: 'kiem',
    prefix: 'kiemKhach',
    files: [
      { file: 'idle.fbx', ...IDLE },
      // normal attack: hit tick 24 of 60
      { file: 'danhthuong.fbx', name: 'normal', warp: { totalTicks: 60, knots: [[0, 0], [24, 0.62], [60, 1.3]] } },
      // F1: hits at 0.37/0.53/0.73s over 1.8s
      {
        file: 'skill-luuythembaynhayvadichchuyenvitritoilui.fbx',
        name: 'kiemPhap',
        warp: { totalTicks: 108, knots: [[0, 0], [22, 0.73], [32, 1.67], [44, 2.55], [108, 3.5333]] },
        rootOffset: { scale: 0.55, returnFromTick: 50 },
      },
    ],
  },
  cung: {
    dir: 'cung',
    prefix: 'cungThu',
    files: [
      { file: 'idle.fbx', ...IDLE },
      { file: 'run.fbx', ...RUN },
      { file: 'banthuong.fbx', name: 'normal', warp: { totalTicks: 60, knots: [[0, 0], [24, 0.47], [60, 1.0333]] } },
      // F1: composed from flip.fbx (backflip body) + banthuong.fbx (bow arms); releases at ticks 30/42/54
      {
        file: 'flip.fbx',
        name: 'lienTien',
        compose: 'cungLienTien',
        plan: {
          totalTicks: 120, landTick: 30, blendTicks: 8, flipSrcStart: 0.5, flipSrcEnd: 1.87, backMeters: 2.0, glideEndTick: 84,
          releaseTicks: [30, 42, 54],
          shotKnots: [[0, 0.1], [30, 0.47], [36, 0.2], [42, 0.47], [48, 0.2], [54, 0.47], [100, 1.0333], [120, 1.0333]],
        },
      },
    ],
  },
  ninja: {
    dir: 'ninja',
    prefix: 'ninja',
    files: [
      { file: 'idle.fbx', ...IDLE },
      // A: hit at 0.30s of 1.0s
      { file: 'skill-1.fbx', name: 'nhatKichA', warp: { totalTicks: 60, knots: [[0, 0], [18, 0.28], [60, 1.1]] } },
      // normal attack derived from skill-1: hit tick 24 of 60
      { file: 'skill-1.fbx', name: 'normal', warp: { totalTicks: 60, knots: [[0, 0], [24, 0.28], [60, 1.1]] } },
      // B: hits at 0.23/0.40s of 1.0s
      { file: 'skill-2.fbx', name: 'nhatKichB', warp: { totalTicks: 60, knots: [[0, 0], [14, 0.58], [24, 1.35], [60, 2.4333]] } },
      // F2 Bao Doc: derived throw from skill-1 (slow wind-up, thrust at tick 30)
      { file: 'skill-1.fbx', name: 'baoDoc', warp: { totalTicks: 60, knots: [[0, 0], [20, 0.12], [30, 0.28], [60, 1.1]] } },
    ],
  },
  quyensu: {
    dir: 'quyensu',
    prefix: 'quyenSu',
    files: [
      { file: 'idle.fbx', ...IDLE },
      { file: 'run.fbx', ...RUN },
      { file: 'punching1.fbx', name: 'normal', warp: { totalTicks: 60, knots: [[0, 0], [24, 0.57], [60, 1.2667]] } },
      { file: 'punching2.fbx', name: 'quyenLien', warp: { totalTicks: 78, knots: [[0, 0], [24, 0.45], [36, 0.65], [78, 2.2667]] } },
      { file: 'F3skill.fbx', name: 'chuong', warp: { totalTicks: 120, knots: [[0, 0], [40, 0.73], [120, 2.9]] } },
      { file: 'gethit.fbx', name: 'hit', warp: { totalTicks: 12, knots: [[0, 0], [12, 0.5]] } },
    ],
  },
  shared: {
    dir: '.',
    prefix: '',
    files: [{ file: 'death.fbx', name: 'death' }],
  },
};
