import type { ConfigService } from '@nestjs/config';
import { validateEnv, type Env } from '../config/env.js';
import { UnconfiguredAiProvider } from './ai-provider.js';
import { createAiProvider } from './ai.module.js';
import { AnthropicAiProvider } from './anthropic-ai-provider.js';
import { FakeAiProvider } from './fake-ai-provider.js';

const create = (extra: Record<string, string>) => {
  const env = validateEnv({
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
    ...extra,
  });
  return createAiProvider({
    get: (key: keyof Env) => env[key],
  } as unknown as ConfigService<Env, true>);
};

describe('createAiProvider', () => {
  it('needs a key for the real provider', () => {
    expect(create({})).toBeInstanceOf(UnconfiguredAiProvider);
    expect(create({ AI_API_KEY: ' ' })).toBeInstanceOf(UnconfiguredAiProvider);
    const real = create({ AI_API_KEY: 'key' });
    expect(real).toBeInstanceOf(AnthropicAiProvider);
    expect(real.configured).toBe(true);
  });

  it('uses the fake only outside production', () => {
    expect(create({ AI_PROVIDER: 'fake' })).toBeInstanceOf(FakeAiProvider);
    const prod = create({ AI_PROVIDER: 'fake', NODE_ENV: 'production' });
    expect(prod.configured).toBe(false);
  });
});
