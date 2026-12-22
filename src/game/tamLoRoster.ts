import { t } from '../i18n';
import { TAM_LO_TEAM_SIZE, buildTamLoRoster } from '../sim';
import type { FighterTier, TlcRosterPlayerInput, TlcRosterSlot } from '../sim/types';
import type { AiDifficulty } from './flow';

/**
 * Tam Lộ 5v5 roster shared by offline matches and the online server: humans keep their pick, every empty slot is a bot.
 * 16aq: every bot plays at `difficulty`; in 'hard' matches the roster's superHard slot stays superHard. The roster name
 * carries a TLC tier label, so it is rewritten to the tier the bot really plays at.
 */
export function buildTamLoMatchRoster(
  players: readonly TlcRosterPlayerInput[],
  seed: number,
  difficulty: AiDifficulty
): TlcRosterSlot[] {
  return buildTamLoRoster(players, seed, TAM_LO_TEAM_SIZE).map((slot) => {
    if (slot.isHuman) return slot;
    const tier: FighterTier = difficulty === 'hard' && slot.tier === 'superHard' ? 'superHard' : difficulty;
    const name = slot.name.replace(
      /Siêu khó|Khó|Thường|Dễ/,
      t(`tlc.tier.${tier}` as Parameters<typeof t>[0])
    );
    return { ...slot, tier, name };
  });
}
