// 31: "việc gần trước, việc xa sau" — one scoring rule for every choice of job a hard / superHard Tam Lộ bot makes
// between what it is doing here and something elsewhere. Pure helpers (no world access), numbers documented in
// docs/ai-tamlo-hard.md section 31.
//
//   score = value(kind) x distanceFactor(distance)            (+40% for the job the bot is doing now)
//   urgent jobs: value(kind) x TAM_LO_TASK_URGENT_MULT, never reduced by distance
//
// A bot switches only when the new job's score beats the current one (with its +40%), and through the 29 decision
// latch (>= 1s commitment; urgent jobs skip the wait).

export type TamLoTaskKind =
  | 'defendBase' // nexus / barracks / inner (last) tower really threatened (evaluateTamLoStructureThreat)
  | 'rescueAlly' // an ally about to die, reachable in time
  | 'bossContested' // an objective / own buff being taken by enemy heroes
  | 'bossBacHai' // G
  | 'imminentCombat' // 57: grouped with allies right next to visible enemies (likely combat here)
  | 'bossViking' // H
  | 'defendTower' // an outer tower under a non-urgent threat
  | 'pushTower' // team push plan / siege
  | 'gank'
  | 'ambush'
  | 'buffCamp' // Sơn tặc / Thực nhân hoa
  | 'camp' // other jungle camps
  | 'laneFarm'
  | 'shopRecall';

/** Base value of each job (before distance). Keep in sync with docs/ai-tamlo-hard.md section 31. */
export const TAM_LO_TASK_VALUE: Readonly<Record<TamLoTaskKind, number>> = {
  defendBase: 100,
  rescueAlly: 90,
  bossContested: 85,
  bossBacHai: 80,
  imminentCombat: 78,
  bossViking: 70,
  defendTower: 45,
  pushTower: 45,
  gank: 40,
  ambush: 40,
  buffCamp: 35,
  camp: 25,
  laneFarm: 20,
  shopRecall: 15,
};

/** Kinds that may be urgent (score x URGENT_MULT, no distance decay) when their urgency test holds. */
export const TAM_LO_URGENT_KINDS: ReadonlySet<TamLoTaskKind> = new Set<TamLoTaskKind>(['defendBase', 'rescueAlly', 'bossContested']);

/** Full value within this distance (m). */
export const TAM_LO_TASK_NEAR_M = 12;
/** Value falls linearly to FAR_FACTOR at this distance (m) and stays there. */
export const TAM_LO_TASK_FAR_M = 60;
export const TAM_LO_TASK_FAR_FACTOR = 0.5;
/** Bonus of the job the bot is doing now ("đang làm dở"). */
export const TAM_LO_TASK_CURRENT_BONUS = 0.4;
/** Urgent jobs: value x this, independent of distance (outranks any local job: 100 x 3 > 80 x 1.4). */
export const TAM_LO_TASK_URGENT_MULT = 3;

export function tamLoTaskDistanceFactor(distM: number): number {
  if (!(distM > TAM_LO_TASK_NEAR_M)) return 1;
  if (distM >= TAM_LO_TASK_FAR_M) return TAM_LO_TASK_FAR_FACTOR;
  const t = (distM - TAM_LO_TASK_NEAR_M) / (TAM_LO_TASK_FAR_M - TAM_LO_TASK_NEAR_M);
  return 1 - (1 - TAM_LO_TASK_FAR_FACTOR) * t;
}

export interface TamLoTaskOption {
  readonly kind: TamLoTaskKind;
  /** Distance from the bot to where the job is done (m). */
  readonly distM: number;
  /** The job the bot is doing now. */
  readonly current?: boolean;
  /** Urgency test passed (only honoured for TAM_LO_URGENT_KINDS). */
  readonly urgent?: boolean;
}

export function tamLoTaskScore(o: TamLoTaskOption): number {
  const v = TAM_LO_TASK_VALUE[o.kind];
  if (o.urgent === true && TAM_LO_URGENT_KINDS.has(o.kind)) return v * TAM_LO_TASK_URGENT_MULT;
  return v * tamLoTaskDistanceFactor(o.distM) * (o.current === true ? 1 + TAM_LO_TASK_CURRENT_BONUS : 1);
}

/**
 * Index of the best option (highest score). Ties keep the current job, then the earlier option. -1 for an empty list.
 */
export function pickTamLoTask(options: readonly TamLoTaskOption[]): number {
  let best = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < options.length; i += 1) {
    const o = options[i]!;
    const s = tamLoTaskScore(o);
    if (s > bestScore + 1e-9 || (Math.abs(s - bestScore) <= 1e-9 && o.current === true && options[best]?.current !== true)) {
      best = i;
      bestScore = s;
    }
  }
  return best;
}

/** True when `candidate` beats the job the bot is doing now (`current`, scored with its +40%). */
export function shouldSwitchTamLoTask(current: Omit<TamLoTaskOption, 'current'>, candidate: Omit<TamLoTaskOption, 'current'>): boolean {
  return tamLoTaskScore(candidate) > tamLoTaskScore({ ...current, current: true }) + 1e-9;
}
