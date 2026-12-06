import { assetUrl } from '../../assetUrl';
import type { CharacterAnimName } from './anims';

/** How the arms hold the weapon: spear = two-hand IK, oneHand = right-hand IK + guard off-hand, none = fists. */
export type GripMode = 'twoHand' | 'oneHand' | 'none';

export interface HeldWeaponConfig {
  /** GLB baked with origin = grip centre, blade/shaft along +Y, edges facing +/-X. */
  readonly url: string;
  readonly hand: 'R' | 'L';
  /** Grip thickness used to calibrate the fist anchor. */
  readonly gripRadius: number;
  /** Per-axis mesh scale about the grip centre (length along Y, blade width X, thickness Z). */
  readonly scale?: readonly [number, number, number];
}

export interface CharacterModelConfig {
  readonly id: string;
  readonly bodyUrl: string;
  /** Visual-only uniform body scale about the feet (render only; sim hitbox unchanged). Default 1. */
  readonly bodyScale?: number;
  /** Thiết Thương only: Long Nguyệt Kích (head + pommel + procedural shaft) and the 4-halberd back fan. */
  readonly spear: boolean;
  /** 0, 1 or 2 hand-held weapons (spear characters use the dedicated spear builder instead). */
  readonly weapons: readonly HeldWeaponConfig[];
  /** Character-specific retargeted clips (public/anims/<id>-<clip>.json); anything missing falls back to the shared clips. */
  readonly anims: readonly (readonly [CharacterAnimName, string])[];
}

const clip = (id: string, name: string): string => assetUrl(`/anims/${id}-${name}.json`);
const DEATH_CLIP: readonly [CharacterAnimName, string] = ['death', assetUrl('/anims/death.json')];

const CONFIGS: Readonly<Record<string, CharacterModelConfig>> = {
  thietThuong: { id: 'thietThuong', bodyUrl: assetUrl('/models/thiet-thuong.glb'), spear: true, weapons: [], anims: [] },
  kiemKhach: {
    id: 'kiemKhach',
    bodyUrl: assetUrl('/models/kiem-khach.glb'),
    spear: false,
    weapons: [{ url: assetUrl('/models/sword-kiem-khach.glb'), hand: 'R', gripRadius: 0.02, scale: [1, 1, 1] }],
    anims: [
      ['idle', clip('kiemKhach', 'idle')],
      ['run', clip('kiemKhach', 'run')],
      ['normal', clip('kiemKhach', 'normal')],
      ['kiemPhap', clip('kiemKhach', 'kiemPhap')],
      DEATH_CLIP,
    ],
  },
  // Bow not ready yet: fights bare-handed.
  cungThu: {
    id: 'cungThu',
    // Hair-top (excluding the tall feather ornament) is ~0.1m below the other bodies after the 1.8m normalisation incl. ornaments.
    bodyScale: 1.06,
    bodyUrl: assetUrl('/models/cung-thu.glb'),
    spear: false,
    weapons: [],
    anims: [
      ['idle', clip('cungThu', 'idle')],
      ['run', clip('cungThu', 'run')],
      ['normal', clip('cungThu', 'normal')],
      ['lienTien', clip('cungThu', 'lienTien')],
      DEATH_CLIP,
    ],
  },
  // Two short swords (one per hand) will be added later: weapons: [{hand:'R'}, {hand:'L'}].
  ninja: {
    id: 'ninja',
    bodyUrl: assetUrl('/models/ninja.glb'),
    spear: false,
    weapons: [],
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
};

export function getCharacterModelConfig(characterId: string | undefined): CharacterModelConfig {
  return CONFIGS[characterId ?? 'thietThuong'] ?? CONFIGS.thietThuong!;
}

export function getGripMode(cfg: CharacterModelConfig): GripMode {
  if (cfg.spear) return 'twoHand';
  return cfg.weapons.some((w) => w.hand === 'R') ? 'oneHand' : 'none';
}
