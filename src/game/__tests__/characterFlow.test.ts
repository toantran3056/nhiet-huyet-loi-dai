import { describe, expect, it } from 'vitest';
import { createFlowMachine } from '../flow';
import { buildMatchParticipants } from '../match';

const names = ['p', 'o'] as const;

describe('9o picked characters reach the match', () => {
  it('flow keeps playerCharacter / opponentCharacter / bot lists through ENTER_MATCH', () => {
    const flow = createFlowMachine('select');
    flow.dispatch({
      type: 'ENTER_MATCH',
      config: { playerCharacter: 'cungThu', opponentCharacter: 'ninja', blueBotCharacters: ['quyenSu'], redBotCharacters: ['kiemKhach', 'bogus'] },
    });
    const c = flow.config;
    expect(c.playerCharacter).toBe('cungThu');
    expect(c.opponentCharacter).toBe('ninja');
    expect(c.blueBotCharacters).toEqual(['quyenSu', 'thietThuong', 'thietThuong', 'thietThuong']);
    expect(c.redBotCharacters).toEqual(['kiemKhach', 'thietThuong', 'thietThuong', 'thietThuong', 'thietThuong']);
  });

  it('defaults to Thiết Thương everywhere', () => {
    const c = createFlowMachine('select').config;
    expect(c.playerCharacter).toBe('thietThuong');
    expect(c.opponentCharacter).toBe('thietThuong');
  });

  it('solo participants use the chosen characters', () => {
    const cfg = createFlowMachine('select', { playerCharacter: 'cungThu', opponentCharacter: 'quyenSu' }).config;
    const list = buildMatchParticipants(cfg, names[0], names[1], 'azure', 'crimson');
    expect(list.map((p) => p.init.characterId)).toEqual(['cungThu', 'quyenSu']);
  });

  it('team participants use per-slot bot characters', () => {
    const cfg = createFlowMachine('select', {
      mode: 'team',
      teamSize: 3,
      playerCharacter: 'ninja',
      blueBotCharacters: ['cungThu', 'quyenSu'],
      redBotCharacters: ['kiemKhach', 'ninja', 'cungThu'],
    }).config;
    const list = buildMatchParticipants(cfg, names[0], names[1], 'azure', 'crimson');
    expect(list.map((p) => p.init.characterId)).toEqual(['ninja', 'cungThu', 'quyenSu', 'kiemKhach', 'ninja', 'cungThu']);
    expect(list.map((p) => p.variant)).toEqual(['azure', 'azure', 'azure', 'crimson', 'crimson', 'crimson']);
  });
});
