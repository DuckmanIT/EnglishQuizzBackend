import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { canRead } from '../decks/decks.service.js';
import type { Prisma, StudySession } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CompleteSessionDto,
  SessionHistoryDto,
  SessionHistoryQueryDto,
} from './dto/study.dto.js';
import { startOfDayInTimeZone } from './day.js';
import {
  firstAnswers,
  PRACTICE_DAILY_COINS,
  SCORED_MODES,
  sessionReward,
} from './session-rules.js';

/** Finished sessions: the coin reward and the practice history. */
@Injectable()
export class StudySessionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Pays out a fully answered session. With `early`, a scored game ends with the cards answered so
   * far. Safe to repeat: later calls return the stored result.
   */
  async complete(
    user: AuthUser,
    id: string,
    { early = false }: { early?: boolean } = {},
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

      const endsEarly = early && SCORED_MODES.includes(session.mode);
      const result = await this.result(tx, session, endsEarly);
      const reward = sessionReward(
        session.mode,
        endsEarly ? result.totalCount : session.cardIds.length,
      );
      const coinsEarned = session.isPractice
        ? Math.min(reward, await this.practiceCoinsLeft(tx, user.id))
        : reward;
      const completed = await tx.studySession.update({
        where: { id },
        data: {
          ...result,
          coinsEarned,
          coinsCapped: coinsEarned < reward,
        },
      });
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

  /** What free practice can still earn today. Locks the user, so sessions finishing together add up. */
  private async practiceCoinsLeft(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<number> {
    const [{ timezone }] = await tx.$queryRaw<{ timezone: string }[]>`
      SELECT timezone FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const { _sum } = await tx.studySession.aggregate({
      where: {
        userId,
        isPractice: true,
        completedAt: { gte: startOfDayInTimeZone(new Date(), timezone) },
      },
      _sum: { coinsEarned: true },
    });
    return Math.max(PRACTICE_DAILY_COINS - (_sum.coinsEarned ?? 0), 0);
  }

  /**
   * Counts the cards that still exist, by the first answer given to each. All must be answered, or at
   * least one when the session ends early.
   */
  private async result(
    tx: Prisma.TransactionClient,
    session: StudySession,
    endsEarly: boolean,
  ): Promise<{
    totalCount: number;
    correctCount: number;
    score: number | null;
  }> {
    const cards = await tx.card.findMany({
      where: { id: { in: session.cardIds } },
      select: { id: true },
    });
    const logs = await tx.reviewLog.findMany({
      where: { sessionId: session.id },
      select: { cardId: true, correct: true, points: true },
      orderBy: { reviewedAt: 'asc' },
    });
    // Logs go with their card, so these all belong to cards that still exist.
    const answers = [...firstAnswers(logs).values()];

    const missing = cards.length - answers.length;
    if (missing > 0 && !(endsEarly && answers.length > 0)) {
      throw new ConflictException({
        code: 'STUDY_SESSION_INCOMPLETE',
        message: `${missing} card(s) of this session have not been answered yet`,
      });
    }
    return {
      totalCount: answers.length,
      correctCount: answers.filter(({ correct }) => correct).length,
      score: SCORED_MODES.includes(session.mode)
        ? answers.reduce((sum, { points }) => sum + (points ?? 0), 0)
        : null,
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
