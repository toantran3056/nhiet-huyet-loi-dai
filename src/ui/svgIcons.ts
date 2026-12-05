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
