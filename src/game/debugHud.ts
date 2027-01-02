import { t } from '../i18n';
import type { NetDebugStats } from '../net/client';
import { getVfxDebugTelemetry } from '../render/vfx';
import type { FighterState, SimEvent, World } from '../sim/types';
import type { DebugScriptMode } from './scripts';

export interface SimHudMetrics {
  readonly fps: number;
  readonly hit: number;
  readonly kep: number;
  readonly kepRelease: number;
  readonly kepLost: number;
  readonly whiff: number;
  readonly totalDamageP0: number;
  readonly scriptMode: DebugScriptMode | null;
  readonly scriptDone: boolean;
  readonly recentEvents: readonly SimEvent[];
  readonly vfxActive?: number;
  readonly vfxParticles?: number;
  readonly net?: NetDebugStats | null;
}

export interface MatchDebugHudHandle {
  setLoading(loading: boolean): void;
  update(world: World, metrics: SimHudMetrics): void;
  dispose(): void;
}

function formatFighterStatus(f: FighterState): string {
  if (f.cast) {
    return `${f.state} (${f.cast.skillId} t:${f.cast.tick}${f.cast.committed ? '✓' : ''})`;
  }
  return f.state;
}

function formatEventLine(ev: SimEvent): string {
  switch (ev.type) {
    case 'castStart':
      return `[t:${ev.tick}] P${ev.actor + 1} castStart ${ev.skillId}`;
    case 'commit':
      return `[t:${ev.tick}] P${ev.actor + 1} commit ${ev.skillId}`;
    case 'hit':
      return `[t:${ev.tick}] hit #${ev.hitIndex + 1} ${ev.skillId} -> P${ev.targetId + 1} -${ev.dmg}${ev.proc ? ` (${ev.proc})` : ''}`;
    case 'proc':
      return `[t:${ev.tick}] P${ev.actor + 1} PROC ${ev.procId}`;
    case 'combo':
      return `[t:${ev.tick}] P${ev.actor + 1} COMBO x${ev.count}`;
    case 'nhietDan':
      return `[t:${ev.tick}] P${ev.actor + 1} NHIỆT ĐAN x${ev.count}`;
    case 'docTan':
      return `[t:${ev.tick}] P${ev.actor + 1} ĐỘC TÁN x${ev.count} (${ev.reason})`;
    case 'tangHinhStart':
      return `[t:${ev.tick}] P${ev.actor + 1} TÀNG HÌNH`;
    case 'tangHinhEnd':
      return `[t:${ev.tick}] P${ev.actor + 1} HIỆN HÌNH (${ev.reason})`;
    case 'bigArrowFire':
      return `[t:${ev.tick}] P${ev.actor + 1} XUYÊN VÂN TIỄN #${ev.arrowId}`;
    case 'bigArrowHit':
      return `[t:${ev.tick}] XUYÊN VÂN TIỄN #${ev.arrowId} -> P${ev.targetId + 1}`;
    case 'bigArrowEnd':
      return `[t:${ev.tick}] XUYÊN VÂN TIỄN #${ev.arrowId} END`;
    case 'arrowSpread':
      return `[t:${ev.tick}] P${ev.actor + 1} LAN TÊN -> ${ev.targetIds.length}`;
    case 'cuongKhiStart':
      return `[t:${ev.tick}] P${ev.actor + 1} CUỒNG KHÍ +${ev.amount}`;
    case 'cuongKhiEnd':
      return `[t:${ev.tick}] P${ev.actor + 1} HẾT CUỒNG KHÍ (${ev.reason})`;
    case 'longQuyenStart':
      return `[t:${ev.tick}] P${ev.actor + 1} KIM LONG QUYỂN +${ev.hpBonus}HP`;
    case 'longQuyenEnd':
      return `[t:${ev.tick}] P${ev.actor + 1} HẾT KIM LONG QUYỂN (${ev.reason})`;
    case 'cotTranToggle':
      return `[t:${ev.tick}] P${ev.actor + 1} U MINH CỐT TRẬN ${ev.active ? 'BẬT' : 'TẮT'} (${ev.reason})`;
    case 'thienLoiStart':
      return `[t:${ev.tick}] P${ev.actor + 1} THIÊN LÔI CHƯỞNG (strike:${ev.strikeTick})`;
    case 'thienLoiStrike':
      return `[t:${ev.tick}] THIÊN LÔI -> P${ev.targetId + 1}`;
    case 'skySwordStart':
      return `[t:${ev.tick}] P${ev.actor + 1} THIÊN KIẾM GIÁNG -> P${ev.targetId + 1} (land:${ev.landTick})`;
    case 'skySwordLand':
      return `[t:${ev.tick}] THIÊN KIẾM GIÁNG HIT -> P${ev.targetId + 1}`;
    case 'reflect':
      return `[t:${ev.tick}] P${ev.actor + 1} PHẢN ĐÒN -> P${ev.attackerId + 1}${ev.reflectedStatus ? ` (${ev.reflectedStatus})` : ` ${ev.dmg}`}`;
    case 'kep':
      return `[t:${ev.tick}] P${ev.actor + 1} KẸP ×${ev.count}`;
    case 'kepRelease':
      return `[t:${ev.tick}] P${ev.actor + 1} XẢ ×${ev.multiplier} -> P${ev.targetId + 1}`;
    case 'kepLost':
      return `[t:${ev.tick}] P${ev.actor + 1} MẤT KẸP (${ev.reason})`;
    case 'cancel':
      return `[t:${ev.tick}] P${ev.actor + 1} CANCEL ${ev.skillId}`;
    case 'whiff':
      return `[t:${ev.tick}] P${ev.actor + 1} WHIFF ${ev.skillId}`;
    case 'potion':
      return `[t:${ev.tick}] P${ev.actor + 1} ${ev.kind.toUpperCase()} +${ev.amount}`;
    case 'rageStart':
      return `[t:${ev.tick}] P${ev.actor + 1} NỘ!`;
    case 'rageEnd':
      return `[t:${ev.tick}] P${ev.actor + 1} HẾT NỘ`;
    case 'tocKichStart':
      return `[t:${ev.tick}] P${ev.actor + 1} TỐC KÍCH! -> P${ev.targetId + 1}`;
    case 'tocKichEnd':
      return `[t:${ev.tick}] P${ev.actor + 1} HẾT TỐC KÍCH`;
    case 'death':
      return `[t:${ev.tick}] P${ev.actor + 1} DEATH`;
    case 'roundStart':
      return `[t:${ev.tick}] roundStart #${ev.round}`;
    case 'roundEnd':
      return `[t:${ev.tick}] roundEnd #${ev.round} win=${ev.winner ?? 'draw'}`;
    case 'matchEnd':
      return `[t:${ev.tick}] matchEnd win=${ev.winner ?? 'draw'}`;
    case 'queued':
      return `[t:${ev.tick}] P${ev.actor + 1} queued ${ev.skillId}`;
    case 'noMp':
      return `[t:${ev.tick}] P${ev.actor + 1} noMp ${ev.skillId}`;
    case 'kepDodge':
      return `[t:${ev.tick}] P${ev.actor + 1} NÉ kẹp ${ev.skillId}`;
    case 'status':
      return `[t:${ev.tick}] P${ev.targetId + 1} ${ev.status}`;
    case 'cleanse':
      return `[t:${ev.tick}] P${ev.actor + 1} giải ${ev.status} -> P${ev.targetId + 1}`;
    case 'dash':
      return `[t:${ev.tick}] P${ev.actor + 1} dash -> P${ev.targetId + 1}`;
    case 'gateOpen':
      return `[t:${ev.tick}] GATE OPEN`;
    case 'tlcEnd':
      return `[t:${ev.tick}] TLC END win=${ev.winnerTeam ?? 'draw'} (${ev.scores[0]}-${ev.scores[1]})`;
    case 'respawnHidden':
      return `[t:${ev.tick}] P${ev.actor + 1} RESPAWN HIDDEN`;
    case 'respawn':
      return `[t:${ev.tick}] P${ev.actor + 1} RESPAWN`;
    case 'levelUp':
      return `[t:${ev.tick}] P${ev.actor + 1} LEVEL ${ev.level}`;
    case 'gold':
      return `[t:${ev.tick}] P${ev.actor + 1} GOLD +${ev.amount} (${ev.reason})`;
    case 'bossKill':
      return `[t:${ev.tick}] BOSS KILL ${ev.bossKind} team=${ev.teamId} +${ev.points}`;
    case 'bossRespawn':
      return `[t:${ev.tick}] BOSS RESPAWN ${ev.bossKind} team=${ev.teamId}`;
    case 'bossSkill':
      return `[t:${ev.tick}] BOSS SKILL ${ev.skillId} (${ev.x.toFixed(1)},${ev.z.toFixed(1)})`;
  }
}

interface FighterBarDom {
  readonly root: HTMLDivElement;
  readonly title: HTMLDivElement;
  readonly hpFill: HTMLDivElement;
  readonly hpText: HTMLSpanElement;
  readonly mpFill: HTMLDivElement;
  readonly mpText: HTMLSpanElement;
  readonly kepBadge: HTMLDivElement;
  readonly kepLabel: HTMLDivElement;
  readonly kepSubLabel: HTMLDivElement;
  readonly kepTimerFill: HTMLDivElement;
  readonly infoRow: HTMLDivElement;
}

function createKepIconSvg(): SVGSVGElement {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.style.flexShrink = '0';
  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', 'M9.2 1.2L3.4 9.1h4.1L6.6 14.8l6-7.9H8.5l.7-5.7z');
  path.setAttribute('fill', '#fde047');
  path.setAttribute('stroke', '#b45309');
  path.setAttribute('stroke-width', '0.9');
  svg.appendChild(path);
  return svg;
}

function createFighterPanel(label: string, accent: string, alignRight: boolean): FighterBarDom {
  const root = document.createElement('div');
  Object.assign(root.style, {
    width: '250px',
    padding: '8px 10px',
    backgroundColor: 'rgba(15, 23, 42, 0.80)',
    border: `1px solid ${accent}`,
    borderRadius: '8px',
    color: '#f8fafc',
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
    fontSize: '12px',
    boxShadow: '0 4px 16px rgba(0,0,0,0.35)',
    textAlign: alignRight ? 'right' : 'left',
  });

  const title = document.createElement('div');
  title.textContent = label;
  Object.assign(title.style, {
    fontWeight: '700',
    marginBottom: '4px',
    color: '#fde68a',
  });

  const makeBar = (bgColor: string, fillColor: string, tag: string) => {
    const wrap = document.createElement('div');
    Object.assign(wrap.style, {
      position: 'relative',
      height: '14px',
      backgroundColor: bgColor,
      borderRadius: '4px',
      overflow: 'hidden',
      marginBottom: '4px',
      border: '1px solid rgba(255,255,255,0.16)',
    });
    const fill = document.createElement('div');
    Object.assign(fill.style, {
      position: 'absolute',
      top: '0',
      bottom: '0',
      left: alignRight ? 'auto' : '0',
      right: alignRight ? '0' : 'auto',
      width: '100%',
      backgroundColor: fillColor,
      transition: 'width 60ms linear',
    });
    const text = document.createElement('span');
    Object.assign(text.style, {
      position: 'relative',
      zIndex: '1',
      display: 'block',
      padding: '0 6px',
      lineHeight: '14px',
      fontSize: '10px',
      fontWeight: '700',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      textShadow: '0 1px 2px rgba(0,0,0,0.9)',
    });
    text.textContent = tag;
    wrap.append(fill, text);
    return { wrap, fill, text };
  };

  const hpBar = makeBar('#450a0a', '#ef4444', `${t('hud.hp')}: 1000/1000`);
  const mpBar = makeBar('#172554', '#3b82f6', `${t('hud.mp')}: 300/300`);
  mpBar.wrap.style.marginBottom = '0';

  const mpRow = document.createElement('div');
  Object.assign(mpRow.style, {
    position: 'relative',
    marginBottom: '4px',
  });

  const kepBadge = document.createElement('div');
  kepBadge.dataset.testid = alignRight ? 'kep-bank-hud-p2' : 'kep-bank-hud';
  Object.assign(kepBadge.style, {
    position: 'absolute',
    top: '50%',
    transform: 'translateY(-50%)',
    left: alignRight ? 'auto' : 'calc(100% + 14px)',
    right: alignRight ? 'calc(100% + 14px)' : 'auto',
    display: 'none',
    alignItems: 'center',
    gap: '5px',
    padding: '3px 8px',
    backgroundColor: 'rgba(69, 26, 3, 0.90)',
    border: '1px solid #fbbf24',
    borderRadius: '6px',
    boxShadow: '0 2px 10px rgba(245, 158, 11, 0.35)',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
  });

  const kepIcon = createKepIconSvg();
  const kepMeta = document.createElement('div');
  Object.assign(kepMeta.style, {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    minWidth: '88px',
  });

  const kepLabel = document.createElement('div');
  Object.assign(kepLabel.style, {
    fontSize: '11px',
    fontWeight: '800',
    color: '#fef08a',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontVariantNumeric: 'tabular-nums',
    lineHeight: '1.1',
  });

  const kepSubLabel = document.createElement('div');
  Object.assign(kepSubLabel.style, {
    fontSize: '10px',
    fontWeight: '700',
    color: '#fbbf24',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontVariantNumeric: 'tabular-nums',
    lineHeight: '1.1',
  });

  const kepTimerTrack = document.createElement('div');
  Object.assign(kepTimerTrack.style, {
    height: '4px',
    width: '100%',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    borderRadius: '2px',
    overflow: 'hidden',
  });

  const kepTimerFill = document.createElement('div');
  Object.assign(kepTimerFill.style, {
    height: '100%',
    width: '100%',
    backgroundColor: '#fbbf24',
    transition: 'width 60ms linear',
  });

  kepTimerTrack.appendChild(kepTimerFill);
  kepMeta.append(kepLabel, kepSubLabel, kepTimerTrack);
  kepBadge.append(kepIcon, kepMeta);
  mpRow.append(mpBar.wrap, kepBadge);

  const infoRow = document.createElement('div');
  Object.assign(infoRow.style, {
    fontSize: '11px',
    color: '#cbd5e1',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    marginTop: '2px',
  });

  root.append(title, hpBar.wrap, mpRow, infoRow);
  return {
    root,
    title,
    hpFill: hpBar.fill,
    hpText: hpBar.text,
    mpFill: mpBar.fill,
    mpText: mpBar.text,
    kepBadge,
    kepLabel,
    kepSubLabel,
    kepTimerFill,
    infoRow,
  };
}

/**
 * Temporary Phase 4 combat + debug HUD overlay (`pointer-events: none`).
 * Shows HP/MP/potion counts for both fighters, sim state & counters, and the 5 most recent events.
 */
export function createMatchDebugHud(
  container: HTMLElement,
  isDebug: boolean,
  playerLabel?: string,
  opponentLabel?: string
): MatchDebugHudHandle {
  const root = document.createElement('div');
  root.dataset.testid = 'match-debug-hud';
  Object.assign(root.style, {
    position: 'fixed',
    inset: '0',
    pointerEvents: 'none',
    zIndex: '1000',
    fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
  });

  const styleEl = document.createElement('style');
  styleEl.textContent =
    '@keyframes hkgh-kep-blink { 0%, 100% { opacity: 1; border-color: #fbbf24; } 50% { opacity: 0.35; border-color: #ef4444; } }\n' +
    '.hkgh-kep-blinking { animation: hkgh-kep-blink 0.36s ease-in-out infinite; }';
  root.appendChild(styleEl);

  // Top row: P1 bar | Center match pill | P2 bar
  const topRow = document.createElement('div');
  Object.assign(topRow.style, {
    position: 'absolute',
    top: '10px',
    left: '12px',
    right: '12px',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: '12px',
  });

  const p1Dom = createFighterPanel(playerLabel ?? t('hud.player1'), 'rgba(96, 165, 250, 0.55)', false);
  const p2Dom = createFighterPanel(opponentLabel ?? t('hud.player2'), 'rgba(248, 113, 113, 0.55)', true);

  const centerPill = document.createElement('div');
  Object.assign(centerPill.style, {
    padding: '6px 14px',
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
    border: '1px solid rgba(251, 191, 36, 0.45)',
    borderRadius: '8px',
    color: '#f8fafc',
    textAlign: 'center',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: '12px',
    minWidth: '210px',
  });

  const scoreLine = document.createElement('div');
  scoreLine.style.fontWeight = '700';
  scoreLine.style.color = '#fde68a';
  const simStatusLine = document.createElement('div');
  simStatusLine.style.fontSize = '11px';
  simStatusLine.style.color = '#cbd5e1';
  centerPill.append(scoreLine, simStatusLine);

  topRow.append(p1Dom.root, centerPill, p2Dom.root);

  // Bottom-left panel: FPS (debug) + 5 recent events
  const eventsBox = document.createElement('div');
  eventsBox.dataset.testid = 'hud-events-box';
  Object.assign(eventsBox.style, {
    position: 'absolute',
    left: '12px',
    bottom: '34px',
    width: '440px',
    maxWidth: 'calc(100vw - 24px)',
    padding: '7px 10px',
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    border: '1px solid rgba(148, 163, 184, 0.3)',
    borderRadius: '6px',
    color: '#e2e8f0',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: '11px',
    lineHeight: '1.38',
  });

  const eventsHeader = document.createElement('div');
  Object.assign(eventsHeader.style, {
    display: 'flex',
    justifyContent: 'space-between',
    fontWeight: '700',
    color: '#93c5fd',
    marginBottom: '3px',
  });
  const eventsTitle = document.createElement('span');
  eventsTitle.textContent = t('hud.eventsTitle');
  const fpsSpan = document.createElement('span');
  fpsSpan.style.color = '#86efac';
  fpsSpan.textContent = isDebug ? t('debug.fps', { fps: 0 }) : '';
  eventsHeader.append(eventsTitle, fpsSpan);

  const vfxStatsLine = document.createElement('div');
  vfxStatsLine.dataset.testid = 'debug-vfx-stats';
  vfxStatsLine.style.color = '#7dd3fc';
  vfxStatsLine.style.fontSize = '11px';
  vfxStatsLine.style.marginBottom = '3px';
  vfxStatsLine.style.display = isDebug ? 'block' : 'none';
  if (isDebug) {
    vfxStatsLine.textContent = t('debug.vfx', { active: 0, particles: 0 });
  }

  const netStatsLine = document.createElement('div');
  netStatsLine.dataset.testid = 'debug-net-stats';
  netStatsLine.style.color = '#fcd34d';
  netStatsLine.style.fontSize = '11px';
  netStatsLine.style.marginBottom = '3px';
  netStatsLine.style.display = 'none';

  const eventsList = document.createElement('div');
  eventsBox.append(eventsHeader, vfxStatsLine, netStatsLine, eventsList);

  // Controls hint at bottom center
  const controlsBar = document.createElement('div');
  Object.assign(controlsBar.style, {
    position: 'absolute',
    bottom: '8px',
    left: '50%',
    transform: 'translateX(-50%)',
    padding: '3px 10px',
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    borderRadius: '5px',
    color: '#cbd5e1',
    fontSize: '11px',
    whiteSpace: 'nowrap',
  });
  controlsBar.textContent = t('hud.controlsHint');

  const loadingBanner = document.createElement('div');
  Object.assign(loadingBanner.style, {
    position: 'absolute',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    padding: '10px 18px',
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    border: '1px solid rgba(251, 191, 36, 0.5)',
    borderRadius: '8px',
    color: '#fef3c7',
    fontSize: '14px',
    fontWeight: '600',
  });
  loadingBanner.textContent = t('hud.loading');

  root.append(topRow, eventsBox, controlsBar, loadingBanner);
  container.appendChild(root);

  const updateFighterDom = (dom: FighterBarDom, f: FighterState, world: World): void => {
    const hpPct = Math.max(0, Math.min(100, (f.hp / Math.max(1, f.maxHp)) * 100));
    const mpPct = Math.max(0, Math.min(100, (f.mp / Math.max(1, f.maxMp)) * 100));
    dom.hpFill.style.width = `${hpPct.toFixed(1)}%`;
    dom.mpFill.style.width = `${mpPct.toFixed(1)}%`;
    dom.hpText.textContent = `${t('hud.hp')}: ${f.hp}/${f.maxHp}`;
    dom.mpText.textContent = `${t('hud.mp')}: ${f.mp}/${f.maxMp}`;
    const hpPotDisplay = Number.isFinite(f.hpPotions) ? String(f.hpPotions) : '∞';
    dom.infoRow.textContent =
      `${t('hud.potion.hp', { count: hpPotDisplay })} · ${formatFighterStatus(f)}`;

    if (f.kepBank !== null) {
      const expireTicks = Math.max(1, world.config.kepBankExpireTicks);
      const elapsed = Math.max(0, world.tick - 1 - f.kepBank.lastKepTick);
      const remaining = Math.max(0, expireTicks - elapsed);
      const pct = Math.max(0, Math.min(100, (remaining / expireTicks) * 100));
      const isLow = remaining < world.config.tickRate * 2;
      const mult = f.kepBank.count + 1;
      dom.kepBadge.style.display = 'flex';
      dom.kepLabel.textContent = t('hud.kepBank', {
        count: f.kepBank.count,
      });
      dom.kepSubLabel.textContent = t('hud.kepReleaseHint', { mult });
      dom.kepTimerFill.style.width = `${pct.toFixed(1)}%`;
      dom.kepTimerFill.style.backgroundColor = isLow ? '#ef4444' : '#fbbf24';
      dom.kepBadge.className = isLow ? 'hkgh-kep-blinking' : '';
      dom.kepBadge.dataset.count = String(f.kepBank.count);
      dom.kepBadge.dataset.multiplier = String(mult);
      dom.kepBadge.dataset.remainingTicks = String(remaining);
      dom.kepBadge.dataset.blinking = isLow ? 'true' : 'false';
    } else {
      dom.kepBadge.style.display = 'none';
      dom.kepBadge.className = '';
      dom.kepBadge.dataset.count = '0';
      dom.kepBadge.dataset.multiplier = '1';
      dom.kepBadge.dataset.remainingTicks = '0';
      dom.kepBadge.dataset.blinking = 'false';
    }
  };

  return {
    setLoading(loading: boolean): void {
      loadingBanner.style.display = loading ? 'block' : 'none';
    },
    update(world: World, metrics: SimHudMetrics): void {
      updateFighterDom(p1Dom, world.fighters[0], world);
      updateFighterDom(p2Dom, world.fighters[1], world);

      const scriptTag = metrics.scriptMode
        ? ` · script=${metrics.scriptMode}${metrics.scriptDone ? '(xong)' : ''}`
        : '';
      scoreLine.textContent = `${t('hud.round', { round: world.round })} · ${world.scores[0]} - ${world.scores[1]}${scriptTag}`;
      simStatusLine.textContent = t('hud.simStatus', {
        tick: world.tick,
        phase: world.phase,
        hit: metrics.hit,
        kep: metrics.kep,
        kepRelease: metrics.kepRelease,
        whiff: metrics.whiff,
        dmg: metrics.totalDamageP0,
      });

      if (isDebug) {
        fpsSpan.textContent = t('debug.fps', { fps: metrics.fps });
        const telemetry = getVfxDebugTelemetry();
        const active = metrics.vfxActive ?? telemetry.activeEffects;
        const particles = metrics.vfxParticles ?? telemetry.activeParticles;
        vfxStatsLine.textContent = t('debug.vfx', { active, particles });
        vfxStatsLine.dataset.vfxActive = String(active);
        vfxStatsLine.dataset.vfxParticles = String(particles);
        root.dataset.vfxActive = String(active);
        root.dataset.vfxParticles = String(particles);

        if (metrics.net) {
          netStatsLine.style.display = 'block';
          netStatsLine.textContent = t('debug.net', {
            rtt: metrics.net.rttMs,
            tickOffset: metrics.net.tickOffset,
            rbPerSec: metrics.net.rollbacksPerSec,
            maxResim: metrics.net.maxResimTicks,
            desync: metrics.net.desyncCount,
            kbps: metrics.net.kbps.toFixed(2),
          });
          netStatsLine.dataset.rttMs = String(metrics.net.rttMs);
          netStatsLine.dataset.tickOffset = String(metrics.net.tickOffset);
          netStatsLine.dataset.rollbacksPerSec = String(metrics.net.rollbacksPerSec);
          netStatsLine.dataset.maxResimTicks = String(metrics.net.maxResimTicks);
          netStatsLine.dataset.desyncCount = String(metrics.net.desyncCount);
          netStatsLine.dataset.kbps = String(metrics.net.kbps);
        } else {
          netStatsLine.style.display = 'none';
        }
      }

      const lastFive = metrics.recentEvents.slice(-5);
      eventsList.replaceChildren(
        ...lastFive.map((ev) => {
          const line = document.createElement('div');
          line.textContent = formatEventLine(ev);
          if (ev.type === 'kep') line.style.color = '#fde047';
          else if (ev.type === 'kepRelease') line.style.color = '#fb923c';
          else if (ev.type === 'kepLost') line.style.color = '#94a3b8';
          else if (ev.type === 'cancel') line.style.color = '#4ade80';
          else if (ev.type === 'whiff') line.style.color = '#f87171';
          else if (ev.type === 'hit') line.style.color = '#fbbf24';
          return line;
        })
      );
    },
    dispose(): void {
      root.remove();
    },
  };
}
