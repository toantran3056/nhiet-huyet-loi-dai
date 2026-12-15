/**
 * 16am Tam Lộ build orders per character ("phái"), shared by the AI buyer and the shop "Gợi ý" tab.
 * Order = 2 basic items -> Giày Cỏ -> the main finished items. Buying a finished item consumes the basic parts already owned,
 * so the early basics are always components of later finished items of the same list (nothing is wasted).
 */
export const TAM_LO_DEFAULT_BUILD: readonly string[] = [
  'doanDaoSat',
  'daiDaTrau',
  'giayCo',
  'batDongNgoa',
  'huyetAmKiem',
  'hoMenhPhu',
  'thietBoSam',
  'longTamGiap',
];

export const TAM_LO_BUILDS: Readonly<Record<string, readonly string[]>> = {
  // Tank: Áo Bông + Đai, Bất Động Ngoa, Thiết Bố Sam, Long Tâm Giáp, Kim Chung Tráo.
  thietThuong: ['aoBongDay', 'daiDaTrau', 'giayCo', 'batDongNgoa', 'thietBoSam', 'longTamGiap', 'kimChungTrao', 'hoMenhPhu'],
  // Duelist: hút máu + bạo kích.
  kiemKhach: ['doanDaoSat', 'daiDaTrau', 'giayCo', 'phongHanhHai', 'huyetAmKiem', 'doatMenhDao', 'hoMenhPhu', 'tanHuyetPhan'],
  // Ranged carry: damage, kẹp bonus, armour break.
  cungThu: ['doanDaoSat', 'doanDaoSat', 'giayCo', 'phongHanhHai', 'doatMenhDao', 'lienHoanDai', 'phaGiapChuy', 'hoMenhPhu'],
  // Assassin: poison + crit, dodge amulet.
  ninja: ['doanDaoSat', 'buaHoThan', 'giayCo', 'phongHanhHai', 'docXaCham', 'doatMenhDao', 'hoMenhPhu', 'lienHoanDai'],
  // Combo fighter: kẹp bonus, cooldown.
  quyenSu: ['doanDaoSat', 'ngocTinhTam', 'giayCo', 'batDongNgoa', 'lienHoanDai', 'phaGiapChuy', 'kimChungTrao', 'hoMenhPhu'],
  // Reflect bruiser: armour break + thorns.
  daoKhach: ['aoBongDay', 'doanDaoSat', 'giayCo', 'batDongNgoa', 'phaGiapChuy', 'thietBoSam', 'longTamGiap', 'kimChungTrao'],
  // Healer: aura, sustain, panic button.
  daiPhu: ['ngocTinhTam', 'daiDaTrau', 'giayCo', 'phongHanhHai', 'hoiXuanNgoc', 'longTamGiap', 'kimChungTrao', 'tanHuyetPhan'],
  // HP-based caster: sustain damage.
  bachPhong: ['daiDaTrau', 'doanDaoSat', 'giayCo', 'phongHanhHai', 'huyetAmKiem', 'hoMenhPhu', 'longTamGiap', 'doatMenhDao'],
};

export function tamLoBuildFor(characterId: string): readonly string[] {
  return TAM_LO_BUILDS[characterId] ?? TAM_LO_DEFAULT_BUILD;
}
