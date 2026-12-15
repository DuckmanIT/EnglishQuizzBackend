import { generateJoinCode, normalizeJoinCode } from './join-code.js';

describe('join codes', () => {
  it('generates 8 unambiguous characters that normalize to themselves', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateJoinCode();
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
      expect(normalizeJoinCode(code)).toBe(code);
    }
  });

  it('ignores case, spaces and any kind of hyphen', () => {
    expect(normalizeJoinCode(' abcd-2345 ')).toBe('ABCD2345');
    expect(normalizeJoinCode('AB CD–23\t45')).toBe('ABCD2345');
  });

  it.each([
    '',
    'ABCD234',
    'ABCD23456',
    'ABCD234!',
    'ABCD234\u0000',
    'ĐBCD2345',
  ])('rejects %j', (input) => {
    expect(normalizeJoinCode(input)).toBeNull();
  });
});
