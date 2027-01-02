import styles from './styles/ui.module.css';

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvg(viewBox: string, width?: string, height?: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  if (width) svg.setAttribute('width', width);
  if (height) svg.setAttribute('height', height);
  return svg;
}

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, v);
  }
  return node;
}

/**
 * Hand-crafted gold cloud-scroll (`hoa văn mây`) corner ornament SVG.
 */
export function createCloudCornerSvg(): SVGSVGElement {
  const svg = createSvg('0 0 36 36');
  svg.append(
    el('path', {
      d: 'M2 30V7C2 4.2 4.2 2 7 2h23',
      fill: 'none',
      stroke: '#d39d36',
      'stroke-width': '2.2',
      'stroke-linecap': 'round',
    }),
    el('path', {
      d: 'M6 21c0-4.2 3.2-6.5 6.4-6.5 2.1 0 3.6 1.2 3.6 2.8 0 1.4-1.1 2.4-2.4 2.4-1.1 0-1.9-.7-1.9-1.6',
      fill: 'none',
      stroke: '#f8da7c',
      'stroke-width': '1.6',
      'stroke-linecap': 'round',
    }),
    el('path', {
      d: 'M14 6.5c4.2 0 6.8 2.6 6.8 5.2 0 1.8-1.3 3-2.9 3-1.3 0-2.2-.9-2.2-2',
      fill: 'none',
      stroke: '#b87d1c',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
    }),
    el('circle', { cx: '7.5', cy: '7.5', r: '2.1', fill: '#b93128', stroke: '#f8da7c', 'stroke-width': '1' })
  );
  return svg;
}

/**
 * Attaches four gold cloud-scroll corner ornaments onto a scroll/panel card.
 */
export function attachCloudCorners(card: HTMLElement): void {
  const classes = [styles.cornerTL, styles.cornerTR, styles.cornerBL, styles.cornerBR];
  for (const cls of classes) {
    const corner = createCloudCornerSvg();
    corner.setAttribute('class', `${styles.cloudCorner ?? ''} ${cls ?? ''}`);
    card.appendChild(corner);
  }
}

/**
 * Crossed spear & cloud crest SVG for Title screen.
 */
export function createCrestEmblemSvg(): SVGSVGElement {
  const svg = createSvg('0 0 84 44', '84', '44');
  svg.append(
    el('path', {
      d: 'M14 28c6-10 18-14 28-14s22 4 28 14',
      fill: 'none',
      stroke: '#d39d36',
      'stroke-width': '2',
      'stroke-linecap': 'round',
    }),
    el('path', {
      d: 'M20 34L64 10M64 34L20 10',
      stroke: '#8c5e17',
      'stroke-width': '2.4',
      'stroke-linecap': 'round',
    }),
    el('polygon', {
      points: '67,8 59,10 62,15',
      fill: '#b93128',
      stroke: '#f8da7c',
      'stroke-width': '1',
    }),
    el('polygon', {
      points: '17,8 25,10 22,15',
      fill: '#b93128',
      stroke: '#f8da7c',
      'stroke-width': '1',
    }),
    el('circle', {
      cx: '42',
      cy: '22',
      r: '8',
      fill: '#b93128',
      stroke: '#f8da7c',
      'stroke-width': '2',
    }),
    el('path', {
      d: 'M42 16v12M37 22h10',
      stroke: '#f8da7c',
      'stroke-width': '1.8',
      'stroke-linecap': 'round',
    })
  );
  return svg;
}

/**
 * Spear-lightning icon for Phong Lôi Liên Hoàn Kích (F1).
 */
export function createPhongLoiSkillSvg(): SVGSVGElement {
  const svg = createSvg('0 0 40 40', '34', '34');
  svg.append(
    el('circle', {
      cx: '20',
      cy: '20',
      r: '16',
      fill: 'rgba(42, 133, 115, 0.22)',
      stroke: '#43b59d',
      'stroke-width': '1.2',
    }),
    el('path', {
      d: 'M8 32L27 13',
      stroke: '#d39d36',
      'stroke-width': '2.8',
      'stroke-linecap': 'round',
    }),
    el('path', {
      d: 'M33 7L24 12l4 4z',
      fill: '#e2e8f0',
      stroke: '#f8da7c',
      'stroke-width': '1',
    }),
    el('path', {
      d: 'M12 16c2-5 9-8 14-6M25 29c5-2 7-9 5-14',
      fill: 'none',
      stroke: '#f8da7c',
      'stroke-width': '1.8',
      'stroke-linecap': 'round',
    }),
    el('path', {
      d: 'M18 8l-3 7h4l-2 7 6-9h-4l2-5z',
      fill: '#38bdf8',
      opacity: '0.92',
    })
  );
  return svg;
}

/**
 * Jade & crimson healing gourd icon for HP Potion (slot 1).
 */
export function createHpPotionSvg(): SVGSVGElement {
  const svg = createSvg('0 0 40 40', '32', '32');
  svg.append(
    el('path', {
      d: 'M17 7h6v3h-6z',
      fill: '#d39d36',
    }),
    el('path', {
      d: 'M16 10c0 2.5-3.5 3.8-3.5 6.8 0 2.4 2.2 3.8 2.2 4.6 0 1.1-4.2 3.2-4.2 7.8 0 4 3.5 6.8 9.5 6.8s9.5-2.8 9.5-6.8c0-4.6-4.2-6.7-4.2-7.8 0-.8 2.2-2.2 2.2-4.6 0-3-3.5-4.3-3.5-6.8z',
      fill: '#c2352b',
      stroke: '#f8da7c',
      'stroke-width': '1.6',
    }),
    el('path', {
      d: 'M15 21h10',
      stroke: '#f8da7c',
      'stroke-width': '2',
      'stroke-linecap': 'round',
    }),
    el('path', {
      d: 'M20 24.5v6M17 27.5h6',
      stroke: '#a7f3d0',
      'stroke-width': '2.1',
      'stroke-linecap': 'round',
    })
  );
  return svg;
}

export function createLockSvg(): SVGSVGElement {
  const svg = createSvg('0 0 24 24', '20', '20');
  svg.append(
    el('rect', {
      x: '5',
      y: '11',
      width: '14',
      height: '10',
      rx: '2',
      fill: '#6f5c49',
      stroke: '#d39d36',
      'stroke-width': '1.4',
    }),
    el('path', {
      d: 'M8 11V8a4 4 0 0 1 8 0v3',
      fill: 'none',
      stroke: '#e5d4b0',
      'stroke-width': '1.8',
      'stroke-linecap': 'round',
    })
  );
  return svg;
}

export function createSpearMiniSvg(): SVGSVGElement {
  const svg = createSvg('0 0 32 32', '26', '26');
  svg.append(
    el('path', {
      d: 'M6 26L22 10',
      stroke: '#f8da7c',
      'stroke-width': '2.4',
      'stroke-linecap': 'round',
    }),
    el('polygon', {
      points: '27,5 19,9 23,13',
      fill: '#f1f5f9',
      stroke: '#f8da7c',
      'stroke-width': '1',
    }),
    el('path', {
      d: 'M18 12c-2-2-2-4 0-6',
      fill: 'none',
      stroke: '#ef4444',
      'stroke-width': '1.8',
      'stroke-linecap': 'round',
    })
  );
  return svg;
}

export function createKepBoltSvg(): SVGSVGElement {
  const svg = createSvg('0 0 16 16', '15', '15');
  svg.append(
    el('path', {
      d: 'M9.2 1.2L3.4 9.1h4.1L6.6 14.8l6-7.9H8.5l.7-5.7z',
      fill: '#fde047',
      stroke: '#b45309',
      'stroke-width': '0.9',
    })
  );
  return svg;
}

export function createWuxiaSpeakerSvg(muted: boolean): SVGSVGElement {
  const svg = createSvg('0 0 20 20', '16', '16');
  svg.append(
    el('path', {
      d: 'M3 7.5h3.6l4.6-3.7v12.4l-4.6-3.7H3z',
      fill: muted ? '#94a3b8' : '#f8da7c',
    })
  );
  if (muted) {
    svg.append(
      el('path', {
        d: 'M13.5 7l4 6m0-6l-4 6',
        stroke: '#f87171',
        'stroke-width': '2',
        'stroke-linecap': 'round',
      })
    );
  } else {
    svg.append(
      el('path', {
        d: 'M13.3 7.2a4.2 4.2 0 0 1 0 5.6M15.6 5.1a7.1 7.1 0 0 1 0 9.8',
        fill: 'none',
        stroke: '#43b59d',
        'stroke-width': '1.8',
        'stroke-linecap': 'round',
      })
    );
  }
  return svg;
}

/** Round icon frame shared by the 9n skill icons (stroke = accent colour). */
function skillIconBase(accent: string, fill: string): SVGSVGElement {
  const svg = createSvg('0 0 40 40', '34', '34');
  svg.append(el('circle', { cx: '20', cy: '20', r: '16', fill, stroke: accent, 'stroke-width': '1.2' }));
  return svg;
}

const STROKE = { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;

/** Hotbar icons for the 9n characters, keyed by skill id (see `createSkillIcon`). */
const SKILL_ICON_BUILDERS: Readonly<Record<string, () => SVGSVGElement>> = {
  kiemPhap: () => {
    const svg = skillIconBase('#9fb8e8', 'rgba(120,150,220,0.2)');
    svg.append(
      el('path', { d: 'M10 31L29 10', stroke: '#e2e8f0', 'stroke-width': '2.6', ...STROKE }),
      el('path', { d: 'M26 8l6 6M8 33l5-5', stroke: '#f8da7c', 'stroke-width': '2.2', ...STROKE }),
      el('path', { d: 'M12 12c5 1 9 5 11 11M17 10c6 0 11 5 12 12', stroke: '#9fb8e8', 'stroke-width': '1.4', opacity: '0.8', ...STROKE })
    );
    return svg;
  },
  thienKiem: () => {
    const svg = skillIconBase('#facc15', 'rgba(180,120,12,0.28)');
    svg.append(
      el('path', { d: 'M20 5v25', stroke: '#fef08a', 'stroke-width': '4.4', opacity: '0.32', ...STROKE }),
      el('polygon', { points: '20,32 16.6,15 23.4,15', fill: '#fef08a', stroke: '#ca8a04', 'stroke-width': '1.2', 'stroke-linejoin': 'round' }),
      el('path', { d: 'M14 14.5h12M20 7.5v7', stroke: '#fde047', 'stroke-width': '2.4', ...STROKE }),
      el('circle', { cx: '20', cy: '7.2', r: '1.8', fill: '#fffbeb' }),
      el('ellipse', { cx: '20', cy: '31', rx: '9.5', ry: '2.7', fill: 'none', stroke: '#facc15', 'stroke-width': '1.5', opacity: '0.9' }),
      el('path', { d: 'M10 17l3.5 2M30 17l-3.5 2M12.5 27l3-1.5M27.5 27l-3-1.5', stroke: '#fef9c3', 'stroke-width': '1.3', opacity: '0.85', ...STROKE })
    );
    return svg;
  },
  thienLoi: () => {
    const svg = skillIconBase('#60a5fa', 'rgba(37,99,235,0.28)');
    svg.append(
      el('path', { d: 'M10 13c0-3 3-4.6 5.4-3.6C17 6.6 23 6.4 24.6 9.6 28 8.8 31 10.6 30.6 13.6H10z', fill: '#1e3a8a', stroke: '#93c5fd', 'stroke-width': '1.4', 'stroke-linejoin': 'round' }),
      el('polygon', { points: '21.5,13 15,23.5 19.6,23.5 17,33 26,20.5 21.2,20.5 24,13', fill: '#eff6ff', stroke: '#3b82f6', 'stroke-width': '1.2', 'stroke-linejoin': 'round' }),
      el('path', { d: 'M12.5 16l-2.6 5h2.4l-1.8 4.6M29 16l-2 4h2.2l-1.6 4.4', stroke: '#93c5fd', 'stroke-width': '1.5', ...STROKE }),
      el('ellipse', { cx: '18', cy: '33', rx: '8.5', ry: '2', fill: 'none', stroke: '#60a5fa', 'stroke-width': '1.3', opacity: '0.85' })
    );
    return svg;
  },
  lienTien: () => {
    const svg = skillIconBase('#7ed8a0', 'rgba(60,160,100,0.2)');
    svg.append(
      el('path', { d: 'M9 28L30 12M9 20L31 20M12 12L30 28', stroke: '#f3dfa6', 'stroke-width': '1.8', ...STROKE }),
      el('path', { d: 'M27 9l5 3-5 3M28 17l5 3-5 3M27 25l5 3-5 3', stroke: '#7ed8a0', 'stroke-width': '1.8', ...STROKE })
    );
    return svg;
  },
  xuyenVanTien: () => {
    const svg = skillIconBase('#38bdf8', 'rgba(14,116,144,0.28)');
    svg.append(
      el('path', { d: 'M8 31L26 13', stroke: '#bae6fd', 'stroke-width': '3.0', ...STROKE }),
      el('path', { d: 'M7 25l5 1-1 5M11 33l4-4M14 29l-2 4', stroke: '#7dd3fc', 'stroke-width': '1.4', opacity: '0.88', ...STROKE }),
      el('polygon', { points: '33,7 21,11 25,15 29,19', fill: '#e0f2fe', stroke: '#0284c7', 'stroke-width': '1.2', 'stroke-linejoin': 'round' }),
      el('polygon', { points: '22,17 20,13 24,15', fill: '#38bdf8' }),
      el('path', { d: 'M15 10l4 2M28 24l-2-4', stroke: '#e0f2fe', 'stroke-width': '1.4', opacity: '0.85', ...STROKE })
    );
    return svg;
  },
  longQuyen: () => {
    const svg = skillIconBase('#facc15', 'rgba(202,138,4,0.28)');
    svg.append(
      el('path', { d: 'M9 12c5-3 17-3 22 0', stroke: '#fef08a', 'stroke-width': '2.4', ...STROKE }),
      el('path', { d: 'M11 18c4-2.5 14-2.5 18 0', stroke: '#fde047', 'stroke-width': '2.2', ...STROKE }),
      el('path', { d: 'M13 24c3.5-2 10.5-2 14 0', stroke: '#f59e0b', 'stroke-width': '2.1', ...STROKE }),
      el('path', { d: 'M15.5 29.5c2.2-1.4 6.8-1.4 9 0', stroke: '#d97706', 'stroke-width': '2.0', ...STROKE }),
      el('path', { d: 'M20 7v26', stroke: '#fef9c3', 'stroke-width': '1.5', opacity: '0.78', ...STROKE })
    );
    return svg;
  },
  cuongKhi: () => {
    const svg = skillIconBase('#facc15', 'rgba(202,138,4,0.24)');
    svg.append(
      el('path', {
        d: 'M20 7l10 4.5v8.2c0 6.2-4.2 10.6-10 13.3-5.8-2.7-10-7.1-10-13.3v-8.2z',
        fill: 'rgba(253,224,71,0.34)',
        stroke: '#fde047',
        'stroke-width': '1.8',
        'stroke-linejoin': 'round',
      }),
      el('circle', { cx: '20', cy: '19.5', r: '4.5', fill: '#fef9c3', stroke: '#f59e0b', 'stroke-width': '1.2' }),
      el('path', { d: 'M20 11v4M20 24v4M12.5 19.5h3M24.5 19.5h3', stroke: '#fef08a', 'stroke-width': '1.6', ...STROKE })
    );
    return svg;
  },
  nhatKich: () => {
    const svg = skillIconBase('#b9b9c9', 'rgba(150,150,170,0.2)');
    svg.append(
      el('path', { d: 'M20 7l3 10 10 3-10 3-3 10-3-10-10-3 10-3z', fill: '#d9dde8', stroke: '#8a8fa3', 'stroke-width': '1.2' }),
      el('circle', { cx: '20', cy: '20', r: '2.4', fill: '#1a1410' })
    );
    return svg;
  },
  baoDoc: () => {
    const svg = skillIconBase('#9bd13b', 'rgba(110,170,40,0.22)');
    svg.append(
      el('path', { d: 'M20 8c5 7 8 11 8 15a8 8 0 0 1-16 0c0-4 3-8 8-15z', fill: '#84cc16', stroke: '#d9f99d', 'stroke-width': '1.2' }),
      el('path', { d: 'M17 22a3 3 0 0 0 3 4', stroke: '#ecfccb', 'stroke-width': '1.4', ...STROKE })
    );
    return svg;
  },
  tangHinh: () => {
    const svg = skillIconBase('#94a3b8', 'rgba(71,85,105,0.26)');
    svg.append(
      el('circle', { cx: '20', cy: '13.5', r: '4.2', fill: '#cbd5e1', opacity: '0.52', stroke: '#e2e8f0', 'stroke-width': '1.1', 'stroke-dasharray': '2.5 1.8' }),
      el('path', { d: 'M12.5 29c0.8-5.5 3.4-9.5 7.5-9.5s6.7 4 7.5 9.5', stroke: '#e2e8f0', 'stroke-width': '1.3', 'stroke-dasharray': '3 2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'rgba(148,163,184,0.34)' }),
      el('path', { d: 'M9.5 27c2.2-1.8 4.2-1 6 0.4s4.6 1.2 6.8-0.6 4.4-1.4 8.2 0.2', stroke: '#cbd5e1', 'stroke-width': '1.6', opacity: '0.78', ...STROKE }),
      el('path', { d: 'M11 31.2c3-1.2 5.4-0.4 7.8 0.2s6.2-0.4 10.2-1.4', stroke: '#94a3b8', 'stroke-width': '1.5', opacity: '0.68', ...STROKE })
    );
    return svg;
  },
  luot: () => {
    const svg = skillIconBase('#c9a24b', 'rgba(201,162,75,0.18)');
    svg.append(
      el('path', { d: 'M8 14h14M6 20h18M10 26h14', stroke: '#f3dfa6', 'stroke-width': '1.8', opacity: '0.7', ...STROKE }),
      el('path', { d: 'M22 12l11 8-11 8z', fill: '#f8da7c' })
    );
    return svg;
  },
  quyenLien: () => {
    const svg = skillIconBase('#e0894b', 'rgba(220,120,60,0.2)');
    svg.append(
      el('rect', { x: '9', y: '15', width: '13', height: '11', rx: '4', fill: '#f2b27c', stroke: '#7a3d17', 'stroke-width': '1.2' }),
      el('rect', { x: '19', y: '12', width: '13', height: '11', rx: '4', fill: '#f8c99c', stroke: '#7a3d17', 'stroke-width': '1.2' }),
      el('path', { d: 'M6 12l-2-3M5 19H2M6 26l-2 3', stroke: '#f3dfa6', 'stroke-width': '1.6', ...STROKE })
    );
    return svg;
  },
  chuong: () => {
    const svg = skillIconBase('#ffb35c', 'rgba(255,170,70,0.2)');
    svg.append(
      el('path', { d: 'M9 24h8l4-6h7', stroke: '#fff1d6', 'stroke-width': '3', ...STROKE }),
      el('path', { d: 'M24 10c5 3 8 7 8 12M28 7c6 4 9 10 9 16', stroke: '#ffb35c', 'stroke-width': '1.8', ...STROKE }),
      el('circle', { cx: '30', cy: '19', r: '3', fill: '#ffd9a0' })
    );
    return svg;
  },
  daoPhap: () => {
    const svg = skillIconBase('#f59e0b', 'rgba(245,158,11,0.2)');
    svg.append(
      el('path', { d: 'M10 29L22 17c4-4 8-7 11-8-1 5-4 9-8 13L13 32z', fill: '#fde047', stroke: '#92400e', 'stroke-width': '1.2' }),
      el('path', { d: 'M8 26l6 6M11 31l-4 4', stroke: '#d97706', 'stroke-width': '2', ...STROKE })
    );
    return svg;
  },
  thienMaQuangHuyet: () => {
    const svg = skillIconBase('#ef4444', 'rgba(239,68,68,0.24)');
    svg.append(
      el('path', { d: 'M8 28c4-11 12-18 23-20-6 7-8 14-7 21', stroke: '#fca5a5', 'stroke-width': '2.8', ...STROKE }),
      el('path', { d: 'M13 33l4-9 4 9 4-11 4 11 4-8 3 8z', fill: '#fbbf24', stroke: '#b91c1c', 'stroke-width': '1' })
    );
    return svg;
  },
  thanChuong: () => {
    const svg = skillIconBase('#2dd4bf', 'rgba(45,212,191,0.22)');
    svg.append(
      el('circle', { cx: '26', cy: '20', r: '9', fill: 'rgba(94,234,212,0.25)', stroke: '#5eead4', 'stroke-width': '1.8' }),
      el('path', { d: 'M8 25l8-5 4 4 9-5', stroke: '#ccfbf1', 'stroke-width': '2.6', ...STROKE }),
      el('path', { d: 'M24 12c4 2 7 5 7 9M24 29c4-2 7-5 7-9', stroke: '#38bdf8', 'stroke-width': '1.8', ...STROKE })
    );
    return svg;
  },
  suyNhuoc: () => {
    const svg = skillIconBase('#a855f7', 'rgba(168,85,247,0.22)');
    svg.append(
      el('circle', { cx: '21', cy: '21', r: '12', fill: 'none', stroke: '#c084fc', 'stroke-width': '2', 'stroke-dasharray': '4 3' }),
      el('path', { d: 'M21 12v14M16 21l5 6 5-6', stroke: '#f3e8ff', 'stroke-width': '2.4', ...STROKE })
    );
    return svg;
  },
  kinhCong: () => {
    const svg = skillIconBase('#c9b79c', 'rgba(201,183,156,0.2)');
    svg.append(
      el('path', { d: 'M6 14h12M4 21h14M8 28h10', stroke: '#e7dccb', 'stroke-width': '2', ...STROKE }),
      el('path', { d: 'M22 12l8 7-5 2 6 9-9-5-1 5-3-10z', fill: '#f3e9d6', stroke: '#6b5a44', 'stroke-width': '1.2' })
    );
    return svg;
  },
  bachPhongF1: () => {
    const svg = skillIconBase('#4ade80', 'rgba(74,222,128,0.2)');
    svg.append(
      el('path', { d: 'M10 30c0-6 2-10 6-13 0 4 3 5 3 9 3-3 3-8 1-13 7 3 12 9 12 17', fill: 'rgba(134,239,172,0.35)', stroke: '#86efac', 'stroke-width': '1.8', 'stroke-linejoin': 'round' }),
      el('path', { d: 'M9 31h24', stroke: '#dcfce7', 'stroke-width': '2.4', ...STROKE })
    );
    return svg;
  },
  bachPhongF2: () => {
    const svg = skillIconBase('#ef4444', 'rgba(239,68,68,0.22)');
    svg.append(
      el('path', { d: 'M10 30c0-6 2-10 6-13 0 4 3 5 3 9 3-3 3-8 1-13 7 3 12 9 12 17', fill: 'rgba(252,165,165,0.35)', stroke: '#fca5a5', 'stroke-width': '1.8', 'stroke-linejoin': 'round' }),
      el('path', { d: 'M21 7c3 4 5 6 5 9a5 5 0 0 1-10 0c0-3 2-5 5-9z', fill: '#f87171', stroke: '#7f1d1d', 'stroke-width': '1.2' })
    );
    return svg;
  },
  cotTran: () => {
    const svg = skillIconBase('#facc15', 'rgba(202,138,4,0.28)');
    svg.append(
      el('circle', { cx: '20', cy: '20', r: '14.5', fill: 'none', stroke: '#fde047', 'stroke-width': '1.2', 'stroke-dasharray': '3.5 2.5', opacity: '0.7' }),
      el('path', {
        d: 'M20 8.5c-6.2 0-9.6 4.1-9.6 9.2 0 3.4 1.6 5.4 3.4 6.4v4.4c0 1.4 1.1 2.2 2.4 2.2h7.6c1.3 0 2.4-.8 2.4-2.2v-4.4c1.8-1 3.4-3 3.4-6.4 0-5.1-3.4-9.2-9.6-9.2z',
        fill: '#fef08a',
        stroke: '#78350f',
        'stroke-width': '1.3',
        'stroke-linejoin': 'round',
      }),
      el('ellipse', { cx: '16.2', cy: '17.6', rx: '2.7', ry: '3.1', fill: '#291708' }),
      el('ellipse', { cx: '23.8', cy: '17.6', rx: '2.7', ry: '3.1', fill: '#291708' }),
      el('circle', { cx: '16.2', cy: '17.4', r: '0.9', fill: '#fbbf24' }),
      el('circle', { cx: '23.8', cy: '17.4', r: '0.9', fill: '#fbbf24' }),
      el('path', { d: 'M20 20.6l-1.5 2.8h3z', fill: '#291708' }),
      el('path', { d: 'M17.2 26.2v3.8M20 26.2v3.8M22.8 26.2v3.8', stroke: '#78350f', 'stroke-width': '1.2', ...STROKE })
    );
    return svg;
  },
  giaiDoc: () => {
    const svg = skillIconBase('#22c55e', 'rgba(34,197,94,0.22)');
    svg.append(
      el('circle', { cx: '21', cy: '21', r: '12', fill: 'rgba(74,222,128,0.16)', stroke: '#4ade80', 'stroke-width': '2' }),
      el('path', { d: 'M21 12v18M12 21h18', stroke: '#dcfce7', 'stroke-width': '3', ...STROKE })
    );
    return svg;
  },
};

/** SVG hotbar icon for a skill id, or null when there is no custom icon. */
export function createSkillIcon(skillId: string): SVGSVGElement | null {
  if (skillId === 'phongLoi') return createPhongLoiSkillSvg();
  return SKILL_ICON_BUILDERS[skillId === 'luotNinja' ? 'luot' : skillId]?.() ?? null;
}
