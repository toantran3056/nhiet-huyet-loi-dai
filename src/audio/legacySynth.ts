/**
 * Legacy procedural WebAudio synthesis archived for reference.
 * Only `synthesizeKepWindowCue` remains active in runtime as a temporary timing cue
 * until the user supplies a `kep_window.(mp3|ogg|wav)` audio file.
 */

export type LegacySfxKind =
  | 'whooshSmall'
  | 'whooshLarge'
  | 'hit'
  | 'hitCrit'
  | 'kepWindow'
  | 'kep'
  | 'whiff'
  | 'kepRelease'
  | 'slam66'
  | 'potionHp'
  | 'footstep'
  | 'ko';

function createLegacyRng(seed = 0x51a7b3c9): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function vary(base: number, spread: number, rand: () => number): number {
  return base * (1 + (rand() * 2 - 1) * spread);
}

const noiseBufferCache = new WeakMap<AudioContext, AudioBuffer>();

function getSharedNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const cached = noiseBufferCache.get(ctx);
  if (cached) return cached;

  const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
  const length = Math.floor(sampleRate * 1.0);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  const rand = createLegacyRng(0x9e3779b1);
  for (let i = 0; i < length; i += 1) {
    data[i] = rand() * 2 - 1;
  }
  noiseBufferCache.set(ctx, buffer);
  return buffer;
}

function scheduleTone(
  ctx: AudioContext,
  dest: AudioNode,
  opts: {
    type: OscillatorType;
    startFreq: number;
    endFreq?: number;
    startTime: number;
    duration: number;
    peakGain: number;
    attack?: number;
    expFreq?: boolean;
  }
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type;

  const t0 = opts.startTime;
  const dur = Math.max(0.015, opts.duration);
  const attack = Math.min(dur * 0.45, Math.max(0.001, opts.attack ?? 0.003));
  const tEnd = t0 + dur;

  osc.frequency.setValueAtTime(Math.max(20, opts.startFreq), t0);
  if (opts.endFreq !== undefined && opts.endFreq !== opts.startFreq) {
    const safeEnd = Math.max(20, opts.endFreq);
    if (opts.expFreq !== false) {
      osc.frequency.exponentialRampToValueAtTime(safeEnd, tEnd);
    } else {
      osc.frequency.linearRampToValueAtTime(safeEnd, tEnd);
    }
  }

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(Math.max(0.0002, opts.peakGain), t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

  osc.connect(gain);
  gain.connect(dest);
  osc.start(t0);
  osc.stop(tEnd + 0.01);
}

function scheduleFilteredNoise(
  ctx: AudioContext,
  dest: AudioNode,
  opts: {
    filterType: BiquadFilterType;
    startFreq: number;
    endFreq?: number;
    q?: number;
    startTime: number;
    duration: number;
    peakGain: number;
    attack?: number;
    offsetSec?: number;
  }
): void {
  const src = ctx.createBufferSource();
  src.buffer = getSharedNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = opts.filterType;
  const gain = ctx.createGain();

  const t0 = opts.startTime;
  const dur = Math.max(0.015, opts.duration);
  const attack = Math.min(dur * 0.4, Math.max(0.002, opts.attack ?? 0.008));
  const tEnd = t0 + dur;

  filter.frequency.setValueAtTime(Math.max(40, opts.startFreq), t0);
  if (opts.endFreq !== undefined && opts.endFreq !== opts.startFreq) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), tEnd);
  }
  if (opts.q !== undefined) {
    filter.Q.setValueAtTime(opts.q, t0);
  }

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(Math.max(0.0002, opts.peakGain), t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(dest);

  const offset = (opts.offsetSec ?? 0) % Math.max(0.05, src.buffer.duration - dur);
  src.start(t0, Math.max(0, offset), dur + 0.01);
}

/**
 * Temporary fallback cue for `kep_window` when no user audio file is present.
 * Schedules an instant (<= 1ms attack) crystal-clear "ting" cue.
 */
export function synthesizeKepWindowCue(
  ctx: AudioContext,
  dest: AudioNode,
  rand: () => number,
  busGain = 1.0
): void {
  const now = ctx.currentTime;
  const f = vary(1760, 0.012, rand);
  const dur = vary(0.145, 0.04, rand);
  const gScale = Math.max(0, busGain);
  scheduleTone(ctx, dest, {
    type: 'sine',
    startFreq: f,
    startTime: now,
    duration: dur,
    peakGain: 0.34 * gScale,
    attack: 0.001,
  });
  scheduleTone(ctx, dest, {
    type: 'sine',
    startFreq: f * 2.0,
    startTime: now,
    duration: dur * 0.65,
    peakGain: 0.11 * gScale,
    attack: 0.001,
  });
}

/**
 * Legacy reference synthesizer (unused by runtime except `kepWindow` fallback).
 */
export function synthesizeLegacySfx(
  ctx: AudioContext,
  sfxBus: AudioNode,
  kind: LegacySfxKind,
  rand: () => number
): void {
  const now = ctx.currentTime;
  const noiseOffset = rand() * 0.5;

  switch (kind) {
    case 'whooshSmall': {
      const dur = vary(0.16, 0.10, rand);
      scheduleFilteredNoise(ctx, sfxBus, {
        filterType: 'bandpass',
        startFreq: vary(980, 0.08, rand),
        endFreq: vary(340, 0.08, rand),
        q: 1.8,
        startTime: now,
        duration: dur,
        peakGain: 0.28,
        attack: dur * 0.25,
        offsetSec: noiseOffset,
      });
      break;
    }

    case 'whooshLarge': {
      const dur = vary(0.24, 0.09, rand);
      scheduleFilteredNoise(ctx, sfxBus, {
        filterType: 'bandpass',
        startFreq: vary(720, 0.08, rand),
        endFreq: vary(210, 0.08, rand),
        q: 1.3,
        startTime: now,
        duration: dur,
        peakGain: 0.42,
        attack: dur * 0.2,
        offsetSec: noiseOffset,
      });
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: vary(220, 0.07, rand),
        endFreq: vary(95, 0.07, rand),
        startTime: now,
        duration: dur * 0.85,
        peakGain: 0.16,
        attack: 0.015,
      });
      break;
    }

    case 'hit': {
      const dur = vary(0.11, 0.08, rand);
      scheduleTone(ctx, sfxBus, {
        type: 'triangle',
        startFreq: vary(165, 0.07, rand),
        endFreq: vary(52, 0.07, rand),
        startTime: now,
        duration: dur,
        peakGain: 0.38,
        attack: 0.002,
      });
      scheduleFilteredNoise(ctx, sfxBus, {
        filterType: 'bandpass',
        startFreq: vary(2100, 0.08, rand),
        endFreq: vary(1200, 0.08, rand),
        q: 3.2,
        startTime: now,
        duration: dur * 0.75,
        peakGain: 0.24,
        attack: 0.002,
        offsetSec: noiseOffset,
      });
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: vary(1480, 0.06, rand),
        endFreq: vary(1120, 0.06, rand),
        startTime: now,
        duration: dur * 0.8,
        peakGain: 0.10,
        attack: 0.001,
      });
      break;
    }

    case 'hitCrit': {
      const dur = vary(0.16, 0.07, rand);
      scheduleTone(ctx, sfxBus, {
        type: 'triangle',
        startFreq: vary(195, 0.06, rand),
        endFreq: vary(46, 0.06, rand),
        startTime: now,
        duration: dur,
        peakGain: 0.52,
        attack: 0.002,
      });
      scheduleFilteredNoise(ctx, sfxBus, {
        filterType: 'bandpass',
        startFreq: vary(2600, 0.08, rand),
        endFreq: vary(1350, 0.08, rand),
        q: 2.6,
        startTime: now,
        duration: dur * 0.85,
        peakGain: 0.34,
        attack: 0.002,
        offsetSec: noiseOffset,
      });
      const kengBase = vary(2420, 0.04, rand);
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: kengBase,
        endFreq: kengBase * 0.985,
        startTime: now,
        duration: vary(0.28, 0.07, rand),
        peakGain: 0.22,
        attack: 0.001,
      });
      scheduleTone(ctx, sfxBus, {
        type: 'triangle',
        startFreq: kengBase * 1.52,
        endFreq: kengBase * 1.49,
        startTime: now,
        duration: vary(0.22, 0.07, rand),
        peakGain: 0.12,
        attack: 0.001,
      });
      break;
    }

    case 'kepWindow':
      synthesizeKepWindowCue(ctx, sfxBus, rand);
      break;

    case 'kep': {
      scheduleFilteredNoise(ctx, sfxBus, {
        filterType: 'highpass',
        startFreq: vary(2400, 0.07, rand),
        q: 1.5,
        startTime: now,
        duration: 0.032,
        peakGain: 0.36,
        attack: 0.001,
        offsetSec: noiseOffset,
      });
      scheduleTone(ctx, sfxBus, {
        type: 'triangle',
        startFreq: vary(920, 0.05, rand),
        endFreq: vary(320, 0.05, rand),
        startTime: now,
        duration: 0.038,
        peakGain: 0.28,
        attack: 0.001,
      });
      const chimeFreq = vary(1318.5, 0.03, rand);
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: chimeFreq,
        endFreq: chimeFreq * 1.25,
        startTime: now + 0.015,
        duration: vary(0.12, 0.06, rand),
        peakGain: 0.26,
        attack: 0.002,
      });
      break;
    }

    case 'whiff': {
      const dur = vary(0.16, 0.08, rand);
      scheduleTone(ctx, sfxBus, {
        type: 'triangle',
        startFreq: vary(215, 0.06, rand),
        endFreq: vary(88, 0.06, rand),
        startTime: now,
        duration: dur,
        peakGain: 0.28,
        attack: 0.004,
      });
      scheduleFilteredNoise(ctx, sfxBus, {
        filterType: 'lowpass',
        startFreq: vary(420, 0.08, rand),
        endFreq: 160,
        q: 1.0,
        startTime: now,
        duration: dur,
        peakGain: 0.16,
        attack: 0.005,
        offsetSec: noiseOffset,
      });
      break;
    }

    case 'kepRelease': {
      const boomDur = vary(0.46, 0.06, rand);
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: vary(115, 0.05, rand),
        endFreq: vary(32, 0.05, rand),
        startTime: now,
        duration: boomDur,
        peakGain: 0.62,
        attack: 0.003,
      });
      scheduleFilteredNoise(ctx, sfxBus, {
        filterType: 'lowpass',
        startFreq: vary(1600, 0.08, rand),
        endFreq: 210,
        q: 1.1,
        startTime: now,
        duration: boomDur * 0.9,
        peakGain: 0.45,
        attack: 0.004,
        offsetSec: noiseOffset,
      });
      const bellRoot = vary(528, 0.03, rand);
      const bellDur = vary(0.85, 0.06, rand);
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: bellRoot,
        startTime: now + 0.01,
        duration: bellDur,
        peakGain: 0.24,
        attack: 0.003,
      });
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: bellRoot * 1.5,
        startTime: now + 0.01,
        duration: bellDur * 0.78,
        peakGain: 0.14,
        attack: 0.003,
      });
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: bellRoot * 2.38,
        startTime: now + 0.01,
        duration: bellDur * 0.55,
        peakGain: 0.09,
        attack: 0.003,
      });
      break;
    }

    case 'slam66': {
      const dur = vary(0.44, 0.07, rand);
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: vary(105, 0.06, rand),
        endFreq: vary(36, 0.06, rand),
        startTime: now,
        duration: dur,
        peakGain: 0.48,
        attack: 0.003,
      });
      scheduleFilteredNoise(ctx, sfxBus, {
        filterType: 'lowpass',
        startFreq: vary(900, 0.08, rand),
        endFreq: 140,
        q: 1.4,
        startTime: now,
        duration: dur,
        peakGain: 0.38,
        attack: 0.004,
        offsetSec: noiseOffset,
      });
      scheduleFilteredNoise(ctx, sfxBus, {
        filterType: 'bandpass',
        startFreq: vary(190, 0.08, rand),
        endFreq: 95,
        q: 2.2,
        startTime: now + 0.06,
        duration: dur * 0.75,
        peakGain: 0.24,
        attack: 0.02,
        offsetSec: (noiseOffset + 0.23) % 0.5,
      });
      break;
    }

    case 'potionHp': {
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: vary(2680, 0.04, rand),
        startTime: now,
        duration: 0.065,
        peakGain: 0.12,
        attack: 0.002,
      });
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: vary(330, 0.06, rand),
        endFreq: vary(640, 0.06, rand),
        startTime: now + 0.025,
        duration: vary(0.085, 0.06, rand),
        peakGain: 0.22,
        attack: 0.008,
      });
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: vary(430, 0.06, rand),
        endFreq: vary(810, 0.06, rand),
        startTime: now + 0.09,
        duration: vary(0.095, 0.06, rand),
        peakGain: 0.20,
        attack: 0.008,
      });
      break;
    }

    case 'footstep': {
      const dur = vary(0.055, 0.10, rand);
      scheduleFilteredNoise(ctx, sfxBus, {
        filterType: 'bandpass',
        startFreq: vary(2350, 0.10, rand),
        endFreq: vary(1450, 0.08, rand),
        q: 1.6,
        startTime: now,
        duration: dur,
        peakGain: 0.12,
        attack: 0.003,
        offsetSec: noiseOffset,
      });
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: vary(120, 0.08, rand),
        endFreq: 65,
        startTime: now,
        duration: dur * 0.75,
        peakGain: 0.06,
        attack: 0.002,
      });
      break;
    }

    case 'ko': {
      const root = vary(196, 0.03, rand);
      const dur = vary(1.05, 0.06, rand);
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: root,
        endFreq: root * 0.985,
        startTime: now,
        duration: dur,
        peakGain: 0.36,
        attack: 0.006,
      });
      scheduleTone(ctx, sfxBus, {
        type: 'triangle',
        startFreq: root * 1.54,
        endFreq: root * 1.52,
        startTime: now,
        duration: dur * 0.8,
        peakGain: 0.16,
        attack: 0.006,
      });
      scheduleTone(ctx, sfxBus, {
        type: 'sine',
        startFreq: root * 2.41,
        startTime: now,
        duration: dur * 0.55,
        peakGain: 0.10,
        attack: 0.004,
      });
      scheduleFilteredNoise(ctx, sfxBus, {
        filterType: 'bandpass',
        startFreq: vary(850, 0.06, rand),
        endFreq: 380,
        q: 2.0,
        startTime: now,
        duration: 0.18,
        peakGain: 0.18,
        attack: 0.004,
        offsetSec: noiseOffset,
      });
      break;
    }
  }
}
