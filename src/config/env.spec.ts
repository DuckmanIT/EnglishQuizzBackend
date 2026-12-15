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

describe('AI settings', () => {
  it.each([undefined, '', ' '])('use the defaults when %j', (value) => {
    const env = validateEnv({
      ...base,
      AI_PROVIDER: value,
      AI_API_KEY: value,
      AI_MODEL: value,
      AI_DAILY_LIMIT: value,
      AI_TIMEOUT_SECONDS: value,
      AI_MAX_OUTPUT_TOKENS: value,
    });
    expect(env).toMatchObject({
      AI_PROVIDER: 'anthropic',
      AI_API_KEY: '',
      AI_MODEL: 'claude-haiku-5-5',
      AI_DAILY_LIMIT: 20,
      AI_TIMEOUT_SECONDS: 90,
      AI_MAX_OUTPUT_TOKENS: 16_000,
    });
  });

  it('reads the limit, and refuses nonsense', () => {
    const limit = (value: string) =>
      validateEnv({ ...base, AI_DAILY_LIMIT: value }).AI_DAILY_LIMIT;
    expect(limit('5')).toBe(5);
    expect(limit('0')).toBe(0);
    expect(() => limit('-1')).toThrow(/AI_DAILY_LIMIT/);
    expect(() => limit('many')).toThrow(/AI_DAILY_LIMIT/);
    expect(() => validateEnv({ ...base, AI_PROVIDER: 'other' })).toThrow(
      /AI_PROVIDER/,
    );
  });
});
