import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../auth/auth-user.js';
import type { Env } from '../config/env.js';
import { canRead } from '../decks/decks.service.js';
import type { Prisma, StudySession } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CompleteSessionDto,
  CompleteSessionOptionsDto,
  SessionHistoryDto,
  SessionHistoryQueryDto,
} from './dto/study.dto.js';
import { startOfDayInTimeZone } from './day.js';
import { firstAnswers, SCORED_MODES } from './session-rules.js';
import { loadTally } from './session-tally.js';

/** Finished sessions: the coin reward and the practice history. */
@Injectable()
export class StudySessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * "Save & finish": pays the coins of the answers (once, within the daily limit) and saves the learned
   * flags. With `early`, the session ends with the cards answered so far. Safe to repeat: later calls
   * return the stored result and change nothing.
   */
  async complete(
    user: AuthUser,
    id: string,
    { early = false, learned = [] }: CompleteSessionOptionsDto = {},
  ): Promise<CompleteSessionDto> {
    return this.prisma.$transaction(async (tx) => {
      // Claiming the row first makes a concurrent call wait here, then see count 0.
      // If the session turns out to be incomplete, the rollback releases the claim.
      const { count } = await tx.studySession.updateMany({
        where: { id, userId: user.id, completedAt: null },
        data: { completedAt: new Date() },
      });
      const session = await tx.studySession.findFirst({
        where: { id, userId: user.id },
      });
      if (!session) throw sessionNotFound();
      if (count === 0) {
        const { coinBalance } = await tx.user.findUniqueOrThrow({
          where: { id: user.id },
          select: { coinBalance: true },
        });
        return this.toCompleteDto(tx, session, coinBalance);
      }

      const { coins: reward, ...result } = await this.result(
        tx,
        session,
        early,
      );
      const coinsEarned = Math.min(
        reward,
        await this.dailyCoinsLeft(tx, user.id),
      );
      const completed = await tx.studySession.update({
        where: { id },
        data: {
          ...result,
          coinsEarned,
          coinsExpected: reward,
          coinsCapped: coinsEarned < reward,
        },
      });
      await this.saveLearned(tx, user.id, session.cardIds, learned);
      if (coinsEarned > 0) {
        await tx.coinTransaction.create({
          data: {
            userId: user.id,
            amount: coinsEarned,
            reason: 'STUDY_SESSION',
            sessionId: id,
          },
        });
      }
      const { coinBalance } = await tx.user.update({
        where: { id: user.id },
        data: { coinBalance: { increment: coinsEarned } },
        select: { coinBalance: true },
      });
      return this.toCompleteDto(tx, completed, coinBalance);
    });
  }

  private async toCompleteDto(
    tx: Prisma.TransactionClient,
    session: StudySession,
    coinBalance: number,
  ): Promise<CompleteSessionDto> {
    const result = storedResult(session);
    let isBestScore = false;
    if (session.score) {
      const { _max } = await tx.studySession.aggregate({
        where: {
          userId: session.userId,
          mode: session.mode,
          completedAt: { lt: result.completedAt },
        },
        _max: { score: true },
      });
      isBestScore = session.score > (_max.score ?? 0);
    }
    return {
      sessionId: session.id,
      coinBalance,
      coinsCapped: session.coinsCapped,
      dailyCapReached: session.coinsCapped,
      coinsExpected: session.coinsExpected ?? result.coinsEarned,
      isBestScore,
      ...result,
    };
  }

  async history(
    user: AuthUser,
    query: SessionHistoryQueryDto,
  ): Promise<SessionHistoryDto> {
    const sessions = await this.prisma.studySession.findMany({
      where: { userId: user.id, completedAt: { not: null } },
      include: { deck: true, path: { select: { title: true } } },
      orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    return {
      items: sessions.map((session) => {
        // A deck its owner has since made private is treated like a deleted one.
        const deck =
          session.deck && canRead(user, session.deck) ? session.deck : null;
        return {
          id: session.id,
          mode: session.mode,
          deckId: deck?.id ?? null,
          deckTitle: deck?.title ?? null,
          pathId: session.pathId,
          pathTitle: session.path?.title ?? null,
          ...storedResult(session),
        };
      }),
    };
  }

  /** The learned flags of the result screen, for cards of the session only. */
  private async saveLearned(
    tx: Prisma.TransactionClient,
    userId: string,
    cardIds: string[],
    flags: { cardId: string; isLearned: boolean }[],
  ): Promise<void> {
    const inSession = new Set(cardIds);
    const valid = flags.filter(({ cardId }) => inSession.has(cardId));
    const learned = valid.filter((f) => f.isLearned).map((f) => f.cardId);
    const unlearned = valid.filter((f) => !f.isLearned).map((f) => f.cardId);
    if (learned.length) {
      // Cards deleted since the session started would break the foreign key.
      const existing = await tx.card.findMany({
        where: { id: { in: learned } },
        select: { id: true },
      });
      await tx.learnedCard.createMany({
        data: existing.map(({ id }) => ({ userId, cardId: id })),
        skipDuplicates: true,
      });
    }
    if (unlearned.length) {
      await tx.learnedCard.deleteMany({
        where: { userId, cardId: { in: unlearned } },
      });
    }
  }

  /** What study can still earn today. Locks the user, so sessions finishing together add up. */
  private async dailyCoinsLeft(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<number> {
    const [{ timezone }] = await tx.$queryRaw<{ timezone: string }[]>`
      SELECT timezone FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const { _sum } = await tx.studySession.aggregate({
      where: {
        userId,
        completedAt: { gte: startOfDayInTimeZone(new Date(), timezone) },
      },
      _sum: { coinsEarned: true },
    });
    const cap = this.config.get('DAILY_COIN_CAP', { infer: true });
    return Math.max(cap - (_sum.coinsEarned ?? 0), 0);
  }

  /**
   * Counts the cards that still exist and were answered: right when their deciding answer was (see
   * tallySession). All must be answered, or at least one when the session ends early.
   */
  private async result(
    tx: Prisma.TransactionClient,
    session: StudySession,
    early: boolean,
  ): Promise<{
    totalCount: number;
    correctCount: number;
    score: number | null;
    coins: number;
  }> {
    const cards = await tx.card.findMany({
      where: { id: { in: session.cardIds } },
      select: { id: true },
    });
    // Logs go with their card, so these all belong to cards that still exist.
    const tally = await loadTally(tx, session.id);
    const answered = tally.answered.size;

    const missing = cards.length - answered;
    if (missing > 0 && !(early && answered > 0)) {
      throw new ConflictException({
        code: 'STUDY_SESSION_INCOMPLETE',
        message: `${missing} card(s) of this session have not been answered yet`,
      });
    }
    let score: number | null = null;
    if (SCORED_MODES.includes(session.mode)) {
      const logs = await tx.reviewLog.findMany({
        where: { sessionId: session.id },
        select: { cardId: true, points: true },
        orderBy: { reviewedAt: 'asc' },
      });
      score = [...firstAnswers(logs).values()].reduce(
        (sum, { points }) => sum + (points ?? 0),
        0,
      );
    }
    return {
      totalCount: answered,
      correctCount: [...tally.cards.values()].filter(Boolean).length,
      score,
      coins: tally.coins,
    };
  }
}

export function sessionNotFound() {
  return new NotFoundException({
    code: 'STUDY_SESSION_NOT_FOUND',
    message: 'Study session not found',
  });
}

/** The fields written together on completion; the fallbacks only satisfy the nullable columns. */
function storedResult(session: StudySession) {
  return {
    totalCount: session.totalCount ?? 0,
    correctCount: session.correctCount ?? 0,
    coinsEarned: session.coinsEarned ?? 0,
    score: session.score,
    completedAt: session.completedAt ?? session.createdAt,
  };
}
