import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../auth/auth-user.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { localDate, startOfDayInTimeZone } from '../study/day.js';
import {
  AiProvider,
  AiProviderError,
  type AiErrorReason,
} from './ai-provider.js';
import type { AiQuotaDto, AiWordsDto, GenerateWordsDto } from './dto/ai.dto.js';
import { cleanWords, type CleanWords } from './word-drafts.js';

const HOUR_MS = 3_600_000;

interface Day {
  key: string;
  resetsAt: Date;
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly dailyLimit: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly provider: AiProvider,
    config: ConfigService<Env, true>,
  ) {
    this.dailyLimit = config.get('AI_DAILY_LIMIT', { infer: true });
  }

  async quota(user: AuthUser): Promise<AiQuotaDto> {
    const day = await this.today(user);
    const counter = await this.prisma.usageCounter.findUnique({
      where: { userId_key: { userId: user.id, key: day.key } },
    });
    return this.toQuota(day, counter?.count ?? 0);
  }

  async generateWords(
    user: AuthUser,
    input: GenerateWordsDto,
  ): Promise<AiWordsDto> {
    if (!this.provider.configured) {
      throw aiError(503, 'AI_NOT_CONFIGURED', 'AI is not configured');
    }
    const day = await this.today(user);
    const used = await this.reserve(user, day);
    try {
      const result = await this.askProvider(input);
      return { ...result, quota: this.toQuota(day, used) };
    } catch (error) {
      await this.refund(user, day);
      throw error;
    }
  }

  private async askProvider(input: GenerateWordsDto): Promise<CleanWords> {
    let result: CleanWords;
    try {
      result = cleanWords(await this.provider.generateWords(input), input);
    } catch (error) {
      if (error instanceof AiProviderError) throw toHttpError(error.reason);
      this.logger.error('Unusable answer from the AI provider');
      throw toHttpError('failed');
    }
    if (result.words.length === 0) throw toHttpError('no-words');
    return result;
  }

  /**
   * Takes one call from today's allowance before asking the provider, so parallel requests can't go
   * over the limit. Returns the calls used so far, this one included.
   */
  private async reserve(user: AuthUser, { key }: Day): Promise<number> {
    const rows =
      this.dailyLimit > 0
        ? await this.prisma.$queryRaw<{ count: number }[]>`
            INSERT INTO "UsageCounter" AS u ("userId", key, count)
            VALUES (${user.id}::uuid, ${key}, 1)
            ON CONFLICT ("userId", key) DO UPDATE SET count = u.count + 1
              WHERE u.count < ${this.dailyLimit}
            RETURNING count`
        : [];
    if (rows.length === 0) {
      throw aiError(
        429,
        'AI_DAILY_LIMIT',
        `You have used all ${this.dailyLimit} AI calls for today`,
      );
    }
    return rows[0].count;
  }

  private async refund(user: AuthUser, { key }: Day): Promise<void> {
    await this.prisma.usageCounter
      .updateMany({
        where: { userId: user.id, key, count: { gt: 0 } },
        data: { count: { decrement: 1 } },
      })
      // The caller should still see why the call failed.
      .catch((error: unknown) =>
        this.logger.error(`Could not refund an AI call: ${String(error)}`),
      );
  }

  private async today(user: AuthUser): Promise<Day> {
    const profile = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { timezone: true },
    });
    if (!profile) {
      throw aiError(401, 'AUTH_USER_NOT_FOUND', 'User no longer exists');
    }
    const { timezone } = profile;
    const now = new Date();
    const start = startOfDayInTimeZone(now, timezone);
    return {
      key: `ai_words:${localDate(now, timezone)}`,
      // 26 hours later is early the next day, even when the clocks change.
      resetsAt: startOfDayInTimeZone(
        new Date(start.getTime() + 26 * HOUR_MS),
        timezone,
      ),
    };
  }

  private toQuota({ resetsAt }: Day, used: number): AiQuotaDto {
    return {
      configured: this.provider.configured,
      limit: this.dailyLimit,
      used,
      remaining: Math.max(0, this.dailyLimit - used),
      resetsAt,
    };
  }
}

function toHttpError(reason: AiErrorReason): HttpException {
  switch (reason) {
    case 'timeout':
      return aiError(504, 'AI_TIMEOUT', 'The AI took too long to answer');
    case 'failed':
      return aiError(502, 'AI_FAILED', 'The AI could not answer, try later');
    case 'no-words':
      return aiError(422, 'AI_NO_WORDS', 'No words could be made from this');
  }
}

function aiError(status: HttpStatus, code: string, message: string) {
  return new HttpException({ code, message }, status);
}
