import { assetUrl } from '../../assetUrl';
import type { CharacterAnimName } from './anims';

/** How the arms hold the weapon(s): spear = two-hand IK, oneHand = right-hand weapon, oneHandL = left-hand bow, dualHand = weapon per hand, none = fists. */
export type GripMode = 'twoHand' | 'oneHand' | 'oneHandL' | 'dualHand' | 'none';

export interface HeldWeaponConfig {
  /** GLB baked with origin = grip centre, blade/shaft along +Y, edges facing +/-X. */
  readonly url: string;
  readonly hand: 'R' | 'L';
  /** Grip thickness used to calibrate the fist anchor. */
  readonly gripRadius: number;
  /** Per-axis mesh scale about the grip centre (length along Y, blade width X, thickness Z). */
  readonly scale?: readonly [number, number, number];
  /**
   * Handle span (mesh-local Y, before `scale`) that is slimmed radially so the chibi fist (a closed, finger-less
   * mesh about 3.5cm deep) visibly wraps it instead of the handle poking out through the fingers.
   */
  readonly gripSlim?: readonly [number, number];
  /** Roll about the blade axis (radians), e.g. PI to turn a single-edged blade's cutting edge the other way. */
  readonly roll?: number;
}

/** World radius every slimmed handle is brought to (fits inside the chibi fist). */
export const HELD_GRIP_TARGET_RADIUS = 0.012;

export interface CharacterModelConfig {
  readonly id: string;
  readonly bodyUrl: string;
  /** Visual-only uniform body scale about the feet (render only; sim hitbox unchanged). Default 1. */
  readonly bodyScale?: number;
  /** Optional scale multiplier applied to clip root `hips.position` keys (e.g. 1.5/1.8 for 1.5m minions reusing 1.8m clips). */
  readonly clipPosScale?: number;
  /** Share one compiled MeshStandardMaterial across all instances (for 70+ minions). */
  readonly sharedMaterial?: boolean;
  /** Whether body mesh casts/receives shadow maps (default true; disable for 70+ minions). */
  readonly castShadow?: boolean;
  /** Thương Khách only: Long Nguyệt Kích (head + pommel + procedural shaft) and the 4-halberd back fan. */
  readonly spear: boolean;
  /** 0, 1 or 2 hand-held weapons (spear characters use the dedicated spear builder instead). */
  readonly weapons: readonly HeldWeaponConfig[];
  /** Character-specific retargeted clips (public/anims/<id>-<clip>.json); anything missing falls back to the shared clips. */
  readonly anims: readonly (readonly [CharacterAnimName, string])[];
}

const clip = (id: string, name: string): string => assetUrl(`/anims/${id}-${name}.json`);
const DEATH_CLIP: readonly [CharacterAnimName, string] = ['death', assetUrl('/anims/death.json')];

const CONFIGS: Readonly<Record<string, CharacterModelConfig>> = {
  // F1 Phong Lôi: MMO0331.ani (sweep, overhead swing, spear driven tip-down into the ground), built by tools/build-ani-clip.mjs with
  // the source spear direction track (meta.weaponDir). Without this entry the procedural/mocap Phong Lôi is used.
  thietThuong: { id: 'thietThuong', bodyUrl: assetUrl('/models/thiet-thuong.glb'), spear: true, weapons: [], anims: [['phongLoi', clip('thietThuong', 'phongLoi')]] },
  kiemKhach: {
    id: 'kiemKhach',
    bodyUrl: assetUrl('/models/kiem-khach.glb'),
    spear: false,
    weapons: [{ url: assetUrl('/models/sword-kiem-khach.glb'), hand: 'R', gripRadius: 0.023, scale: [1.3, 1.3, 1.3], gripSlim: [-0.105, 0.09] }],
    anims: [
      ['idle', clip('kiemKhach', 'idle')],
      ['run', clip('kiemKhach', 'run')],
      ['normal', clip('kiemKhach', 'normal')],
      ['kiemPhap', clip('kiemKhach', 'kiemPhap')],
      DEATH_CLIP,
    ],
  },
  cungThu: {
    id: 'cungThu',
    // Hair-top (excluding the tall feather ornament) is ~0.1m below the other bodies after the 1.8m normalisation incl. ornaments.
    bodyScale: 1.06,
    bodyUrl: assetUrl('/models/cung-thu.glb'),
    spear: false,
    // Left-hand bow: cungThu-normal & cungThu-lienTien extend hand_L forward to aim and draw with hand_R.
    weapons: [{ url: assetUrl('/models/bow-cung-thu.glb'), hand: 'L', gripRadius: 0.023, scale: [1.3, 1.3, 1.3] }],
    anims: [
      ['idle', clip('cungThu', 'idle')],
      ['run', clip('cungThu', 'run')],
      ['normal', clip('cungThu', 'normal')],
      ['lienTien', clip('cungThu', 'lienTien')],
      DEATH_CLIP,
    ],
  },
  ninja: {
    id: 'ninja',
    bodyUrl: assetUrl('/models/ninja.glb'),
    spear: false,
    weapons: [
      { url: assetUrl('/models/sword-ninja.glb'), hand: 'R', gripRadius: 0.021, scale: [1.3, 1.3, 1.3], gripSlim: [-0.065, 0.065] },
      { url: assetUrl('/models/sword-ninja.glb'), hand: 'L', gripRadius: 0.021, scale: [1.3, 1.3, 1.3], gripSlim: [-0.065, 0.065] },
    ],
    anims: [
      ['idle', clip('ninja', 'idle')],
      ['run', clip('ninja', 'run')],
      ['normal', clip('ninja', 'normal')],
      ['nhatKichA', clip('ninja', 'nhatKichA')],
      ['nhatKichB', clip('ninja', 'nhatKichB')],
      ['nhatKichC', clip('ninja', 'nhatKichC')],
      ['nhatKichD', clip('ninja', 'nhatKichD')],
      ['baoDoc', clip('ninja', 'baoDoc')],
      DEATH_CLIP,
    ],
  },
  quyenSu: {
    id: 'quyenSu',
    bodyUrl: assetUrl('/models/quyen-su.glb'),
    spear: false,
    weapons: [],
    anims: [
      ['idle', clip('quyenSu', 'idle')],
      ['run', clip('quyenSu', 'run')],
      ['normal', clip('quyenSu', 'normal')],
      ['quyenLienA', clip('quyenSu', 'quyenLienA')],
      ['quyenLienB', clip('quyenSu', 'quyenLienB')],
      ['chuong', clip('quyenSu', 'chuong')],
      ['hit', clip('quyenSu', 'hit')],
      DEATH_CLIP,
    ],
  },
  daoKhach: {
    id: 'daoKhach',
    bodyUrl: assetUrl('/models/dao-khach.glb'),
    spear: false,
    weapons: [{ url: assetUrl('/models/dao-dao-khach.glb'), hand: 'R', gripRadius: 0.019, scale: [1, 1, 1], gripSlim: [-0.075, 0.19], roll: Math.PI }],
    anims: [
      ['idle', clip('daoKhach', 'idle')],
      ['run', clip('daoKhach', 'run')],
      ['daoNormalA', clip('daoKhach', 'normalA')],
      ['daoNormalB', clip('daoKhach', 'normalB')],
      ['daoPhap', clip('daoKhach', 'daoPhap')],
      DEATH_CLIP,
    ],
  },
  daiPhu: {
    id: 'daiPhu',
    bodyUrl: assetUrl('/models/dai-phu.glb'),
    spear: false,
    weapons: [{ url: assetUrl('/models/fan-dai-phu.glb'), hand: 'R', gripRadius: 0.013, scale: [1, 1, 1], gripSlim: [-0.055, 0.045], roll: Math.PI }],
    anims: [
      ['idle', clip('daiPhu', 'idle')],
      ['run', clip('daiPhu', 'run')],
      ['normal', clip('daiPhu', 'normal')],
      ['thanChuong', clip('daiPhu', 'thanChuong')],
      ['suyNhuoc', clip('daiPhu', 'suyNhuoc')],
      ['giaiDoc', clip('daiPhu', 'giaiDoc')],
      DEATH_CLIP,
    ],
  },
  bossTo: {
    id: 'bossTo',
    bodyUrl: assetUrl('/models/boss-to.glb'),
    bodyScale: 2.0,
    spear: false,
    weapons: [{ url: assetUrl('/models/vk-boss-to.glb'), hand: 'R', gripRadius: 0.015, scale: [1, 1, 1], gripSlim: [-0.07, 0.06] }],
    anims: [
      ['idle', clip('bossTo', 'idle')],
      ['run', clip('bossTo', 'run')],
      ['normal', clip('bossTo', 'normal')],
      ['longNham', clip('bossTo', 'longNham')],
      DEATH_CLIP,
    ],
  },
  bossNho: {
    id: 'bossNho',
    bodyUrl: assetUrl('/models/boss-nho.glb'),
    bodyScale: 1.5,
    spear: false,
    weapons: [],
    anims: [
      ['idle', clip('bossNho', 'idle')],
      ['run', clip('bossNho', 'run')],
      ['normal', clip('bossNho', 'normal')],
      ['bangPhien', clip('bossNho', 'bangPhien')],
      DEATH_CLIP,
    ],
  },
  bachPhong: {
    id: 'bachPhong',
    bodyUrl: assetUrl('/models/bach-phong.glb'),
    spear: false,
    weapons: [],
    anims: [
      ['idle', clip('bachPhong', 'idle')],
      ['run', clip('bachPhong', 'run')],
      ['normal', clip('bachPhong', 'normal')],
      ['bachPhongF1', clip('bachPhong', 'bachPhongF1')],
      ['bachPhongF2', clip('bachPhong', 'bachPhongF1')],
      DEATH_CLIP,
    ],
  },
  minionMelee: {
    id: 'minionMelee',
    bodyUrl: assetUrl('/models/tl-linh-can.glb'),
    clipPosScale: 1.5 / 1.8,
    sharedMaterial: true,
    castShadow: false,
    spear: false,
    weapons: [],
    anims: [
      ['idle', clip('kiemKhach', 'idle')],
      ['run', clip('kiemKhach', 'run')],
      ['normal', clip('kiemKhach', 'normal')],
      DEATH_CLIP,
    ],
  },
  // 23d Tam Lộ jungle monsters (rigged in tools/optimize-jungle.mjs, weapon baked onto the `weapon` bone -> weapons: []).
  // bodyScale stays 1 (models are built at their in-game height); clipPosScale maps the 1.8m hero clips' hips height.
  jungleSonTac: {
    id: 'jungleSonTac',
    bodyUrl: assetUrl('/models/tl-quai-son-tac.glb'),
    clipPosScale: 1.185,
    sharedMaterial: true,
    castShadow: false,
    spear: false,
    weapons: [],
    anims: [
      ['idle', clip('daoKhach', 'idle')],
      ['run', clip('daoKhach', 'run')],
      ['normal', clip('daoKhach', 'normalA')],
      DEATH_CLIP,
    ],
  },
  jungleViking: {
    id: 'jungleViking',
    bodyUrl: assetUrl('/models/tl-quai-viking.glb'),
    clipPosScale: 1.684,
    sharedMaterial: true,
    spear: false,
    weapons: [],
    anims: [
      ['idle', clip('daoKhach', 'idle')],
      ['run', clip('daoKhach', 'run')],
      ['normal', clip('daoKhach', 'normalA')],
      DEATH_CLIP,
    ],
  },
  jungleBacHai: {
    id: 'jungleBacHai',
    bodyUrl: assetUrl('/models/tl-quai-bac-hai.glb'),
    clipPosScale: 2.128,
    sharedMaterial: true,
    spear: false,
    weapons: [],
    anims: [
      ['idle', clip('kiemKhach', 'idle')],
      ['run', clip('kiemKhach', 'run')],
      ['normal', clip('kiemKhach', 'normal')],
      DEATH_CLIP,
    ],
  },
  jungleUng: {
    id: 'jungleUng',
    bodyUrl: assetUrl('/models/tl-quai-xich-ung.glb'),
    clipPosScale: 0.523,
    sharedMaterial: true,
    castShadow: false,
    spear: false,
    weapons: [],
    anims: [
      ['idle', clip('quyenSu', 'idle')],
      ['run', clip('quyenSu', 'run')],
      ['normal', clip('quyenSu', 'normal')],
      DEATH_CLIP,
    ],
  },
  /** F Dị nhân: the TLC boss bodies at jungle size (large ~2.2m, small ~1.3m; the 1.8m GLBs scaled by bodyScale). */
  jungleDiNhan: {
    id: 'jungleDiNhan',
    bodyUrl: assetUrl('/models/boss-to.glb'),
    bodyScale: 2.2 / 1.8,
    sharedMaterial: true,
    castShadow: false,
    spear: false,
    weapons: [{ url: assetUrl('/models/vk-boss-to.glb'), hand: 'R', gripRadius: 0.015, scale: [1, 1, 1], gripSlim: [-0.07, 0.06] }],
    anims: [
      ['idle', clip('bossTo', 'idle')],
      ['run', clip('bossTo', 'run')],
      ['normal', clip('bossTo', 'normal')],
      DEATH_CLIP,
    ],
  },
  jungleDiNhanNho: {
    id: 'jungleDiNhanNho',
    bodyUrl: assetUrl('/models/boss-nho.glb'),
    bodyScale: 1.3 / 1.8,
    sharedMaterial: true,
    castShadow: false,
    spear: false,
    weapons: [],
    anims: [
      ['idle', clip('bossNho', 'idle')],
      ['run', clip('bossNho', 'run')],
      ['normal', clip('bossNho', 'normal')],
      DEATH_CLIP,
    ],
  },
  minionRanged: {
    id: 'minionRanged',
    bodyUrl: assetUrl('/models/tl-linh-xa.glb'),
    clipPosScale: 1.5 / 1.8,
    sharedMaterial: true,
    castShadow: false,
    spear: false,
    weapons: [],
    anims: [
      ['idle', clip('cungThu', 'idle')],
      ['run', clip('cungThu', 'run')],
      ['normal', clip('cungThu', 'normal')],
      DEATH_CLIP,
    ],
  },
};

export function getCharacterModelConfig(characterId: string | undefined): CharacterModelConfig {
  return CONFIGS[characterId ?? 'thietThuong'] ?? CONFIGS.thietThuong!;
}

export function getGripMode(cfg: CharacterModelConfig): GripMode {
  if (cfg.spear) return 'twoHand';
  const hasR = cfg.weapons.some((w) => w.hand === 'R');
  const hasL = cfg.weapons.some((w) => w.hand === 'L');
  if (hasR && hasL) return 'dualHand';
  if (hasR) return 'oneHand';
  if (hasL) return 'oneHandL';
  return 'none';
}
