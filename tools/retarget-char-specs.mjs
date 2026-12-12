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
      { file: 'kiemrun.fbx', ...RUN },
      // normal attack: hit tick 24 of 60
      { file: 'danhthuong.fbx', name: 'normal', warp: { totalTicks: 60, knots: [[0, 0], [24, 0.62], [60, 1.3]] } },
      // F1: hits at 0.50/0.65/0.85s over 1.8s (ticks 30/39/51). Source BMCS0308.ani (Biped), converted with
      // `python tools/ani2fbx.py BMCS0308.ani BMCS0308_mixamo.fbx --mixamo-names`; slashes at 0.43/0.73/1.03s.
      // Previous source: skill-luuythembaynhayvadichchuyenvitritoilui.fbx, knots [[0,0],[30,0.73],[39,1.67],[51,2.55],[108,3.5333]].
      {
        file: 'BMCS0308_mixamo.fbx',
        name: 'kiemPhap',
        warp: { totalTicks: 108, knots: [[0, 0], [30, 0.43], [39, 0.73], [51, 1.03], [108, 2.0]] },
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
          totalTicks: 120, landTick: 30, blendTicks: 8, flipSrcStart: 0.5, flipSrcEnd: 1.87, backMeters: 4.0, glideEndTick: 84,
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
      // ninrun.fbx is a BACKWARD run: reversed in time so the ninja runs forward.
      { file: 'ninrun.fbx', ...RUN, reverse: true },
      // 12a: F1 is 10% faster (38 ticks = round(42/1.1), ~0.633s); one random clip of skill-1..4 per cast (sim RNG variant). Hit ticks match skills.ts.
      // A (skill-1): one hit at tick 12 (was 13)
      { file: 'skill-1.fbx', name: 'nhatKichA', warp: { totalTicks: 38, knots: [[0, 0], [12, 0.3], [38, 1.1]] } },
      // normal attack derived from skill-1: 0.5s, hit tick 12
      { file: 'skill-1.fbx', name: 'normal', warp: { totalTicks: 30, knots: [[0, 0], [12, 0.3], [30, 1.1]] } },
      // B (skill-2): hits at ticks 9 / 18 (was 10 / 20)
      { file: 'skill-2.fbx', name: 'nhatKichB', warp: { totalTicks: 38, knots: [[0, 0], [9, 0.6], [18, 1.35], [38, 2.4333]] } },
      // C (skill-3): one hit at tick 12 (was 13)
      { file: 'skill-3.fbx', name: 'nhatKichC', warp: { totalTicks: 38, knots: [[0, 0], [12, 0.37], [38, 1.0]] } },
      // D (skill-4): hits at ticks 10 / 19 (was 11 / 21)
      { file: 'skill-4.fbx', name: 'nhatKichD', warp: { totalTicks: 38, knots: [[0, 0], [10, 0.37], [19, 0.63], [38, 1.7667]] } },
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
      // F2 (10x: 55 ticks, hits at 17 / 25 — 20% faster than 66/20/30): random punch.fbx (A) or punch2.fbx (B)
      { file: 'punch.fbx', name: 'quyenLienA', warp: { totalTicks: 55, knots: [[0, 0], [17, 0.53], [25, 0.73], [55, 1.2]] } },
      { file: 'punch2.fbx', name: 'quyenLienB', warp: { totalTicks: 55, knots: [[0, 0], [17, 0.3], [25, 0.43], [55, 1.2667]] } },
      // F3 Chuong (10x: 20% faster): thrust at tick 33 of 100
      { file: 'F3skill.fbx', name: 'chuong', warp: { totalTicks: 100, knots: [[0, 0], [33, 0.75], [100, 1.9667]] } },
      { file: 'gethit.fbx', name: 'hit', warp: { totalTicks: 12, knots: [[0, 0], [12, 0.5]] } },
    ],
  },
  dao: {
    dir: 'dao',
    prefix: 'daoKhach',
    files: [
      { file: 'idle.fbx', ...IDLE },
      { file: 'run.fbx', ...RUN },
      // Normal attack variants (0.8s..1.0s range -> 60 ticks, hit tick 24 of 60)
      { file: 'danhthuong1.fbx', name: 'normalA', warp: { totalTicks: 60, knots: [[0, 0], [24, 0.60], [60, 1.3]] } },
      { file: 'danhthuong2.fbx', name: 'normalB', warp: { totalTicks: 60, knots: [[0, 0], [24, 0.63], [60, 1.3667]] } },
      // F1 Dao Phap: 108 ticks (1.8s), 3 hits at ticks 26 / 44 / 80
      {
        file: 'f1skill.fbx',
        name: 'daoPhap',
        warp: { totalTicks: 108, knots: [[0, 0], [26, 0.40], [44, 0.70], [80, 1.37], [108, 1.9667]] },
        rootOffset: { returnFromTick: 84, scale: 0.45 },
      },
    ],
  },
  daiphu: {
    dir: 'daiphu',
    prefix: 'daiPhu',
    files: [
      { file: 'idle.fbx', ...IDLE },
      { file: 'run.fbx', ...RUN },
      // Normal palm thrust: 60 ticks (1.0s), hit at tick 24
      { file: 'F1skill.fbx', name: 'normal', warp: { totalTicks: 60, knots: [[0, 0], [24, 1.20], [32, 3.15], [60, 4.30]] } },
      // F1 Than Chuong: 180 ticks (3.0s), peak double-palm push hit & commit at tick 36 (>= 24, shared kep muscle memory)
      { file: 'F1skill.fbx', name: 'thanChuong', warp: { totalTicks: 180, knots: [[0, 0], [36, 1.15], [132, 3.15], [180, 4.30]] } },
      // F2 Suy Nhuoc: 90 ticks (1.5s), AoE burst release at commit tick 50
      { file: 'F2skill.fbx', name: 'suyNhuoc', warp: { totalTicks: 90, knots: [[0, 0], [50, 1.82], [90, 3.2667]] } },
      // F3 Giai Doc: 84 ticks (1.4s), cleanse burst release at commit tick 46
      { file: 'F3skill.fbx', name: 'giaiDoc', warp: { totalTicks: 84, knots: [[0, 0], [46, 1.82], [84, 3.2667]] } },
    ],
  },
  bachphong: {
    dir: 'bachphong',
    prefix: 'bachPhong',
    files: [
      { file: 'idle.fbx', ...IDLE },
      { file: 'run.fbx', ...RUN },
      // Fallback normal (never cast: auto attack casts F1): same palm push, 60 ticks, hit at tick 24
      { file: 'F1skill.fbx', name: 'normal', warp: { totalTicks: 60, knots: [[0, 0], [24, 1.03], [32, 3.15], [60, 4.30]] } },
      // F1/F2 Bach Phong (16l): 114 ticks (1.9s), double-palm push contact (peak hand speed ~1.0s) at tick 36.
      // F1skill.fbx and F2skill.fbx are byte-identical, so F2 reuses this clip.
      { file: 'F1skill.fbx', name: 'bachPhongF1', warp: { totalTicks: 114, knots: [[0, 0], [36, 1.03], [78, 3.15], [114, 4.30]] } },
    ],
  },
  bossto: {
    dir: 'bossto',
    prefix: 'bossTo',
    files: [
      { file: 'idle.fbx', ...IDLE },
      { file: 'run.fbx', ...RUN },
      // Normal attack: 180 ticks (3.0s), peak greatsword swing contact at tick 92 (source 0.67s / 1.2667s)
      { file: 'danhthuong.fbx', name: 'normal', warp: { totalTicks: 180, knots: [[0, 0], [92, 0.67], [180, 1.2667]] } },
      // Long Nham AoE: 180 ticks (3.0s), leap smash landing impact at tick 106 (source 0.98s / 1.70s)
      { file: 'longnham.fbx', name: 'longNham', warp: { totalTicks: 180, knots: [[0, 0], [106, 0.98], [180, 1.70]] } },
    ],
  },
  bossnho: {
    dir: 'bossnho',
    prefix: 'bossNho',
    files: [
      { file: 'idle.fbx', ...IDLE },
      { file: 'run.fbx', ...RUN },
      // Normal attack: 180 ticks (3.0s), peak strike contact at tick 74 (source 0.67s / 1.6333s)
      { file: 'danhthuong.fbx', name: 'normal', warp: { totalTicks: 180, knots: [[0, 0], [74, 0.67], [180, 1.6333]] } },
      // Bang Phien AoE: 180 ticks (3.0s), jump slam impact at tick 78 (source 1.35s / 3.10s)
      { file: 'bangphien.fbx', name: 'bangPhien', warp: { totalTicks: 180, knots: [[0, 0], [78, 1.35], [180, 3.10]] } },
    ],
  },
  shared: {
    dir: '.',
    prefix: '',
    files: [{ file: 'death.fbx', name: 'death' }],
  },
};
