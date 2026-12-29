import { describe, expect, it } from 'vitest';
import { formatTamLoScoreboardName } from '../ScoreboardScreen';

describe('67: Tam Lo scoreboard name format', () => {
  it('formats human player as "PlayerName (HeroName)" and bot as "BotName + Difficulty (HeroName)"', () => {
    expect(formatTamLoScoreboardName({ name: 'Toàn', characterId: 'thietThuong', tier: 'human' })).toBe(
      'Toàn (Thương Khách)'
    );
    expect(formatTamLoScoreboardName({ name: 'Máy Khó 1', characterId: 'kiemKhach', tier: 'hard' })).toBe(
      'Máy Khó 1 (Kiếm Khách)'
    );
    expect(formatTamLoScoreboardName({ name: 'Máy 2', characterId: 'quyenSu', tier: 'superHard' })).toBe(
      'Máy 2 Siêu khó (Quyền Sư)'
    );
    expect(formatTamLoScoreboardName({ name: 'Bot', characterId: 'daiPhu', tier: 'normal' })).toBe(
      'Bot Thường (Đại Phu)'
    );
  });
});
