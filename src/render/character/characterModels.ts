import { assetUrl } from '../../assetUrl';

/** How the arms hold the weapon: spear = two-hand IK, oneHand = right-hand IK + guard off-hand, none = fists. */
export type GripMode = 'twoHand' | 'oneHand' | 'none';

export interface HeldWeaponConfig {
  /** GLB baked with origin = grip centre, blade/shaft along +Y, edges facing +/-X. */
  readonly url: string;
  readonly hand: 'R' | 'L';
  /** Grip thickness used to calibrate the fist anchor. */
  readonly gripRadius: number;
}

export interface CharacterModelConfig {
  readonly id: string;
  readonly bodyUrl: string;
  /** Thiết Thương only: Long Nguyệt Kích (head + pommel + procedural shaft) and the 4-halberd back fan. */
  readonly spear: boolean;
  /** 0, 1 or 2 hand-held weapons (spear characters use the dedicated spear builder instead). */
  readonly weapons: readonly HeldWeaponConfig[];
}

const CONFIGS: Readonly<Record<string, CharacterModelConfig>> = {
  thietThuong: { id: 'thietThuong', bodyUrl: assetUrl('/models/thiet-thuong.glb'), spear: true, weapons: [] },
  kiemKhach: {
    id: 'kiemKhach',
    bodyUrl: assetUrl('/models/kiem-khach.glb'),
    spear: false,
    weapons: [{ url: assetUrl('/models/sword-kiem-khach.glb'), hand: 'R', gripRadius: 0.02 }],
  },
  // Bow not ready yet.
  cungThu: { id: 'cungThu', bodyUrl: assetUrl('/models/cung-thu.glb'), spear: false, weapons: [] },
  // Two short swords (one per hand) will be added later: weapons: [{hand:'R'}, {hand:'L'}].
  ninja: { id: 'ninja', bodyUrl: assetUrl('/models/ninja.glb'), spear: false, weapons: [] },
  quyenSu: { id: 'quyenSu', bodyUrl: assetUrl('/models/quyen-su.glb'), spear: false, weapons: [] },
};

export function getCharacterModelConfig(characterId: string | undefined): CharacterModelConfig {
  return CONFIGS[characterId ?? 'thietThuong'] ?? CONFIGS.thietThuong!;
}

export function getGripMode(cfg: CharacterModelConfig): GripMode {
  if (cfg.spear) return 'twoHand';
  return cfg.weapons.some((w) => w.hand === 'R') ? 'oneHand' : 'none';
}
