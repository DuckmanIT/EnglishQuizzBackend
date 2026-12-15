import { validateEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
};
const parse = (value?: string) =>
  validateEnv({ ...base, AUTH_ALLOWED_EMAILS: value }).AUTH_ALLOWED_EMAILS;

describe('AUTH_ALLOWED_EMAILS', () => {
  it.each([undefined, '', '   '])('means no restriction when %j', (value) => {
    expect(parse(value)).toBeNull();
  });

  it('trims, lower-cases and skips empty entries', () => {
    expect(parse(' Alice@Example.com ,bob@example.com,')).toEqual([
      'alice@example.com',
      'bob@example.com',
    ]);
  });

  it.each([',', ' , ', 'alice', 'alice@example.com;bob@example.com'])(
    'refuses to boot on %j instead of opening sign-in',
    (value) => {
      expect(() => parse(value)).toThrow(/AUTH_ALLOWED_EMAILS/);
    },
  );
});
