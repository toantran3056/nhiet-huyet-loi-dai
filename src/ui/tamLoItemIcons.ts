/**
 * 16am Tam Lộ item icons: small inline SVGs (dark tile, gold rim, a glyph that hints at the item). No external images.
 */
interface IconSpec {
  readonly glyph: string;
  readonly color: string;
  /** Finished items get a small star badge. */
  readonly star?: boolean;
}

const BLADE = '<path d="M14 36 L33 12 L37 15 L19 40 Z" fill="C" stroke="#fff" stroke-opacity=".5" stroke-width="1"/><path d="M12 38 L18 42 M10 36 L16 40" stroke="#c9a24b" stroke-width="3" stroke-linecap="round"/>';
const BELT = '<rect x="9" y="19" width="30" height="11" rx="3" fill="C" stroke="#fff" stroke-opacity=".5"/><rect x="20" y="17" width="9" height="15" rx="2" fill="#c9a24b" stroke="#fff" stroke-opacity=".6"/>';
const TUNIC = '<path d="M16 11 L22 14 H26 L32 11 L40 18 L35 24 L33 22 V38 H15 V22 L13 24 L8 18 Z" fill="C" stroke="#fff" stroke-opacity=".5"/>';
const BOOT = '<path d="M17 10 H28 V26 L38 31 V38 H13 V10 Z" fill="C" stroke="#fff" stroke-opacity=".5"/><path d="M13 33 H38" stroke="#c9a24b" stroke-width="2"/>';
const GEM = '<path d="M24 9 L37 20 L24 40 L11 20 Z" fill="C" stroke="#fff" stroke-opacity=".6"/><path d="M11 20 H37 M24 9 L19 20 L24 40 L29 20 Z" stroke="#fff" stroke-opacity=".45" fill="none"/>';
const TALISMAN = '<rect x="15" y="8" width="18" height="32" rx="2" fill="C" stroke="#fff" stroke-opacity=".5"/><path d="M20 16 H28 M20 22 H28 M24 16 V32" stroke="#fde68a" stroke-width="2"/>';
const HAMMER = '<rect x="22" y="16" width="4" height="26" fill="#a16207"/><rect x="11" y="9" width="26" height="12" rx="3" fill="C" stroke="#fff" stroke-opacity=".5"/>';
const NEEDLE = '<path d="M10 40 L36 10" stroke="C" stroke-width="3.5" stroke-linecap="round"/><circle cx="37" cy="10" r="4" fill="#84cc16"/><path d="M18 33 l4 4 M23 27 l4 4" stroke="#84cc16" stroke-width="2"/>';
const POUCH = '<path d="M17 14 H31 L35 38 H13 Z" fill="C" stroke="#fff" stroke-opacity=".5"/><path d="M17 14 Q24 6 31 14" fill="none" stroke="#c9a24b" stroke-width="3"/><circle cx="24" cy="27" r="4" fill="#fecaca"/>';
const BELL = '<path d="M24 8 C14 12 12 22 11 36 H37 C36 22 34 12 24 8 Z" fill="C" stroke="#fff" stroke-opacity=".5"/><circle cx="24" cy="40" r="3.2" fill="#fde68a"/>';
const SHIELD = '<path d="M24 8 L38 13 V25 C38 33 31 38 24 41 C17 38 10 33 10 25 V13 Z" fill="C" stroke="#fff" stroke-opacity=".5"/><path d="M24 15 V34 M16 22 H32" stroke="#fde68a" stroke-width="2.4"/>';
const AMULET = '<circle cx="24" cy="26" r="13" fill="C" stroke="#fff" stroke-opacity=".5"/><path d="M24 12 V6" stroke="#c9a24b" stroke-width="3"/><path d="M24 20 V32 M18 26 H30" stroke="#fde68a" stroke-width="2.4"/>';
const WINGBOOT = '<path d="M19 12 H29 V27 L38 31 V38 H15 V12 Z" fill="C" stroke="#fff" stroke-opacity=".5"/><path d="M10 14 L19 18 M9 20 L18 23 M11 26 L18 28" stroke="#e0f2fe" stroke-width="2.4" stroke-linecap="round"/>';
const LEAF = '<path d="M10 38 C10 18 22 8 38 10 C40 26 30 38 10 38 Z" fill="C" stroke="#fff" stroke-opacity=".5"/><path d="M12 36 L32 16" stroke="#dcfce7" stroke-width="2"/>';
const POTION = '<path d="M20 8 H28 V16 L35 36 C36 40 33 42 30 42 H18 C15 42 12 40 13 36 L20 16 Z" fill="C" stroke="#fff" stroke-opacity=".5"/><rect x="19" y="6" width="10" height="5" rx="1.5" fill="#a16207"/><path d="M16 30 H32" stroke="#fff" stroke-opacity=".5" stroke-width="2"/>';
/** 24a Mắt canh: a wooden totem post topped with an open eye. */
const EYE = '<path d="M22 27 H26 L27 42 H21 Z" fill="#a16207" stroke="#fff" stroke-opacity=".35"/><path d="M8 19 Q24 5 40 19 Q24 33 8 19 Z" fill="#fefce8" stroke="C" stroke-width="2.2"/><circle cx="24" cy="19" r="6" fill="C"/><circle cx="24" cy="19" r="2.6" fill="#111827"/><circle cx="26" cy="17" r="1.2" fill="#fff"/>';
const INGOT = '<path d="M7 28 L13 16 H35 L41 28 L37 34 H11 Z" fill="C" stroke="#fff" stroke-opacity=".6"/><path d="M13 16 L16 28 H32 L35 16" fill="#fff" fill-opacity=".25"/>';

const SPECS: Readonly<Record<string, IconSpec>> = {
  doanDaoSat: { glyph: BLADE, color: '#9ca3af' },
  daiDaTrau: { glyph: BELT, color: '#b45309' },
  aoBongDay: { glyph: TUNIC, color: '#3b82f6' },
  giayCo: { glyph: BOOT, color: '#65a30d' },
  ngocTinhTam: { glyph: GEM, color: '#a855f7' },
  buaHoThan: { glyph: TALISMAN, color: '#dc2626' },
  doatMenhDao: { glyph: BLADE, color: '#ef4444', star: true },
  huyetAmKiem: { glyph: BLADE, color: '#be123c', star: true },
  lienHoanDai: { glyph: BELT, color: '#f97316', star: true },
  phaGiapChuy: { glyph: HAMMER, color: '#78716c', star: true },
  docXaCham: { glyph: NEEDLE, color: '#4d7c0f', star: true },
  tanHuyetPhan: { glyph: POUCH, color: '#9f1239', star: true },
  thietBoSam: { glyph: TUNIC, color: '#1d4ed8', star: true },
  kimChungTrao: { glyph: BELL, color: '#ca8a04', star: true },
  longTamGiap: { glyph: SHIELD, color: '#0f766e', star: true },
  hoMenhPhu: { glyph: AMULET, color: '#7c3aed', star: true },
  batDongNgoa: { glyph: BOOT, color: '#4d7c0f', star: true },
  phongHanhHai: { glyph: WINGBOOT, color: '#0ea5e9', star: true },
  hoiXuanNgoc: { glyph: LEAF, color: '#16a34a', star: true },
  congThanhChuy: { glyph: HAMMER, color: '#b45309', star: true },
  binhKimSang: { glyph: POTION, color: '#ef4444' },
  matCanh: { glyph: EYE, color: '#16a34a' },
  gold: { glyph: INGOT, color: '#facc15' },
};

/** SVG markup for an item id (or 'gold'); unknown ids get a plain tile. */
export function tamLoItemIconSvg(id: string, size = 40): string {
  const spec = SPECS[id];
  const glyph = spec ? spec.glyph.replace(/"C"/g, `"${spec.color}"`) : '';
  const star = spec?.star ? '<path d="M39 6 l1.6 3.4 3.7.4 -2.8 2.5 .8 3.7 -3.3 -1.9 -3.3 1.9 .8 -3.7 -2.8 -2.5 3.7 -.4 Z" fill="#fde047" stroke="#7c5a1a" stroke-width=".6"/>' : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true" focusable="false">` +
    '<rect x="1.5" y="1.5" width="45" height="45" rx="7" fill="#1a110b" stroke="#c9a24b" stroke-width="2"/>' +
    '<rect x="4.5" y="4.5" width="39" height="39" rx="5" fill="none" stroke="#c9a24b" stroke-opacity=".25"/>' +
    glyph +
    star +
    '</svg>'
  );
}

export function createTamLoItemIcon(id: string, size = 40): HTMLSpanElement {
  const el = document.createElement('span');
  el.style.cssText = `display:inline-block;width:${size}px;height:${size}px;line-height:0;flex:0 0 auto;pointer-events:none;`;
  el.innerHTML = tamLoItemIconSvg(id, size);
  return el;
}
