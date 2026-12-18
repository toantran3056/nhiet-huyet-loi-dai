/**
 * 26b: team colour picker shared by overhead HP bars, minion bars and the Tam Lộ roster.
 * Tam Lộ colours by FACTION (Blue team = blue, Red team = red) whichever side the local player is on;
 * other modes keep the relative scheme (allies blue, enemies red). The own hero keeps its green highlight.
 */
export type TeamBarColor = 'self' | 'blue' | 'red';

export interface TeamBarColorInput {
  readonly mode?: string | undefined;
  /** Absolute team of the bar's owner (0 = Blue, 1 = Red). */
  readonly teamId: number;
  /** Owner is on the local player's team. */
  readonly isAlly: boolean;
  readonly isSelf?: boolean;
}

export function pickTeamBarColor(o: TeamBarColorInput): TeamBarColor {
  if (o.isSelf) return 'self';
  if (o.mode === 'tamLo') return o.teamId === 1 ? 'red' : 'blue';
  return o.isAlly ? 'blue' : 'red';
}

/** CSS gradients for DOM HP bars. */
export const TEAM_BAR_GRADIENT: Readonly<Record<TeamBarColor, string>> = {
  self: 'linear-gradient(90deg, #16a34a 0%, #4ade80 100%)',
  blue: 'linear-gradient(90deg, #0284c7 0%, #38bdf8 100%)',
  red: 'linear-gradient(90deg, #dc2626 0%, #f87171 100%)',
};

/** Flat colours for WebGL bars / canvas. */
export const TEAM_BAR_HEX: Readonly<Record<TeamBarColor, number>> = {
  self: 0x4ade80,
  blue: 0x38bdf8,
  red: 0xf87171,
};
