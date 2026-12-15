import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { AiProvider, UnconfiguredAiProvider } from './ai-provider.js';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';
import { AnthropicAiProvider } from './anthropic-ai-provider.js';
import { FakeAiProvider } from './fake-ai-provider.js';

export function createAiProvider(config: ConfigService<Env, true>): AiProvider {
  if (config.get('AI_PROVIDER', { infer: true }) === 'fake') {
    if (config.get('NODE_ENV', { infer: true }) !== 'production') {
      return new FakeAiProvider();
    }
    // Sample words must not pass for real ones, but this is no reason to stop the whole API.
    new Logger('AiModule').warn(
      'AI_PROVIDER=fake is ignored in production: AI is off',
    );
    return new UnconfiguredAiProvider();
  }
  const apiKey = config.get('AI_API_KEY', { infer: true });
  if (!apiKey) return new UnconfiguredAiProvider();
  return new AnthropicAiProvider({
    apiKey,
    model: config.get('AI_MODEL', { infer: true }),
    timeoutMs: config.get('AI_TIMEOUT_SECONDS', { infer: true }) * 1000,
    maxOutputTokens: config.get('AI_MAX_OUTPUT_TOKENS', { infer: true }),
  });
}

@Module({
  controllers: [AiController],
  providers: [
    AiService,
    {
      provide: AiProvider,
      inject: [ConfigService],
      useFactory: createAiProvider,
    },
  ],
})
export class AiModule {}
