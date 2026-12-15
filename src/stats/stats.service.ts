import { BadRequestException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import type { SessionMode } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  addDays,
  daysBetween,
  localDate,
  startOfDayInTimeZone,
} from '../study/day.js';
import { studiedDeck } from '../study/deck-scope.js';
import { FULL_REWARD_CARDS } from '../study/session-rules.js';
import type {
  ForecastDto,
  ForecastQueryDto,
  HeatmapDto,
  HeatmapQueryDto,
  OverviewDto,
  PracticeStatsDto,
  PracticeStatsQueryDto,
} from './dto/stats.dto.js';
import { computeStreaks, SHIELD_DAYS } from './streak.js';
import { StudyCalendarService } from './study-calendar.service.js';

/** A card counts as well known once its review interval reaches this many days (Anki's "mature"). */
export const MATURE_INTERVAL_DAYS = 21;
const MAX_HEATMAP_DAYS = 400;

const round3 = (value: number) => Math.round(value * 1000) / 1000;

// Timestamps are stored as UTC "timestamp without time zone"; these turn them into local dates.
// The time zone comes from the user's profile, already validated as an IANA zone.

@Injectable()
export class StatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly calendar: StudyCalendarService,
  ) {}

  async overview(user: AuthUser): Promise<OverviewDto> {
    const timezone = await this.timezone(user);
    const now = new Date();
    const today = localDate(now, timezone);
    const since30d = new Date(now.getTime() - 30 * 86_400_000);

    const [cards, totalCards, totalReviews, reviewsToday, accuracy, calendar] =
      await Promise.all([
        this.prisma.$queryRaw<
          { studied: bigint; learning: bigint; mature: bigint; due: bigint }[]
        >`
        SELECT
          COUNT(*) FILTER (WHERE state <> 'NEW') AS studied,
          COUNT(*) FILTER (WHERE state IN ('LEARNING', 'RELEARNING')) AS learning,
          COUNT(*) FILTER (WHERE state = 'REVIEW' AND "scheduledDays" >= ${MATURE_INTERVAL_DAYS}) AS mature,
          COUNT(*) FILTER (WHERE state <> 'NEW' AND due <= ${now}) AS due
        FROM "CardProgress" WHERE "userId" = ${user.id}::uuid`,
        // Same scope as GET /study/summary.
        this.prisma.card.count({ where: { deck: studiedDeck(user.id) } }),
        this.prisma.reviewLog.count({ where: { userId: user.id } }),
        this.prisma.reviewLog.count({
          where: {
            userId: user.id,
            reviewedAt: { gte: startOfDayInTimeZone(now, timezone) },
          },
        }),
        this.prisma.reviewLog.groupBy({
          by: ['correct'],
          where: { userId: user.id, reviewedAt: { gte: since30d } },
          orderBy: { correct: 'asc' },
          _count: { _all: true },
        }),
        this.calendar.forUser(user.id, now),
      ]);

    const correct = accuracy.find((row) => row.correct)?._count._all ?? 0;
    const answered = accuracy.reduce((sum, row) => sum + row._count._all, 0);
    const { studyDays, shieldedDays } = calendar;
    const streaks = computeStreaks(studyDays, today, shieldedDays);
    const [counts] = cards;

    return {
      totalCards,
      studiedCards: Number(counts.studied),
      learningCards: Number(counts.learning),
      matureCards: Number(counts.mature),
      dueCards: Number(counts.due),
      totalReviews,
      reviewsToday,
      accuracy30d: answered ? round3(correct / answered) : null,
      currentStreak: streaks.current,
      longestStreak: streaks.longest,
      shieldedDays: shieldedDays.filter(
        (day) => daysBetween(day, today) < SHIELD_DAYS,
      ),
      studiedToday: studyDays.at(-1) === today,
    };
  }

  /** Completed sessions by mode. Sessions whose cards had all been deleted have no result to count. */
  async practice(
    user: AuthUser,
    query: PracticeStatsQueryDto,
  ): Promise<PracticeStatsDto> {
    const timezone = await this.timezone(user);
    const from = query.days
      ? addDays(localDate(new Date(), timezone), 1 - query.days)
      : null;
    const rows = await this.prisma.$queryRaw<
      {
        mode: SessionMode;
        sessions: number;
        accuracy: number;
        bestAccuracy: number | null;
        bestCorrect: number;
        bestScore: number | null;
        correct: number;
        questions: number;
        coins: number;
        last: Date;
      }[]
    >`
      SELECT mode,
        COUNT(*)::int AS sessions,
        SUM(accuracy) AS accuracy,
        MAX(accuracy) FILTER (WHERE "totalCount" >= ${FULL_REWARD_CARDS}) AS "bestAccuracy",
        MAX("correctCount") AS "bestCorrect",
        MAX(score) AS "bestScore",
        SUM("correctCount")::int AS correct,
        SUM("totalCount")::int AS questions,
        SUM("coinsEarned")::int AS coins,
        MAX("completedAt") AS last
      FROM (
        SELECT *, "correctCount"::float8 / "totalCount" AS accuracy
        FROM "StudySession"
        WHERE "userId" = ${user.id}::uuid AND "completedAt" IS NOT NULL AND "totalCount" > 0
          AND (${from}::date IS NULL
            OR (("completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone})::date >= ${from}::date)
      ) done
      GROUP BY mode
      ORDER BY sessions DESC, last DESC`;

    const sum = (pick: (row: (typeof rows)[number]) => number) =>
      rows.reduce((total, row) => total + pick(row), 0);
    const sessionCount = sum((row) => row.sessions);
    return {
      sessionCount,
      averageAccuracy: sessionCount
        ? round3(sum((row) => row.accuracy) / sessionCount)
        : null,
      totalCorrect: sum((row) => row.correct),
      totalQuestions: sum((row) => row.questions),
      totalCoins: sum((row) => row.coins),
      byMode: rows.map((row) => ({
        mode: row.mode,
        sessionCount: row.sessions,
        averageAccuracy: round3(row.accuracy / row.sessions),
        bestAccuracy: round3(row.bestAccuracy ?? 0),
        bestCorrectCount: row.bestCorrect,
        bestScore: row.bestScore,
        lastCompletedAt: row.last,
      })),
    };
  }

  async heatmap(user: AuthUser, query: HeatmapQueryDto): Promise<HeatmapDto> {
    const timezone = await this.timezone(user);
    const to = query.to ?? localDate(new Date(), timezone);
    const from = query.from ?? addDays(to, -364);
    const span = daysBetween(from, to);
    if (span < 0 || span >= MAX_HEATMAP_DAYS) {
      throw new BadRequestException({
        code: 'STATS_INVALID_RANGE',
        message: `from must be on or before to, and the range at most ${MAX_HEATMAP_DAYS} days`,
      });
    }

    // Coarse UTC bounds (±1 day covers every time zone) let the (userId, reviewedAt) index do the work.
    const lower = new Date(`${addDays(from, -1)}T00:00:00Z`);
    const upper = new Date(`${addDays(to, 2)}T00:00:00Z`);
    const rows = await this.prisma.$queryRaw<{ date: string; count: bigint }[]>`
      SELECT to_char(local_day, 'YYYY-MM-DD') AS date, COUNT(*) AS count
      FROM (
        SELECT (("reviewedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone})::date AS local_day
        FROM "ReviewLog"
        WHERE "userId" = ${user.id}::uuid AND "reviewedAt" >= ${lower} AND "reviewedAt" < ${upper}
      ) reviews
      WHERE local_day BETWEEN ${from}::date AND ${to}::date
      GROUP BY local_day
      ORDER BY local_day`;

    const days = rows.map((row) => ({
      date: row.date,
      count: Number(row.count),
    }));
    return {
      from,
      to,
      days,
      total: days.reduce((sum, day) => sum + day.count, 0),
    };
  }

  async forecast(
    user: AuthUser,
    query: ForecastQueryDto,
  ): Promise<ForecastDto> {
    const timezone = await this.timezone(user);
    const now = new Date();
    const today = localDate(now, timezone);
    const last = addDays(today, query.days - 1);
    const upper = new Date(`${addDays(last, 2)}T00:00:00Z`);

    const rows = await this.prisma.$queryRaw<{ date: string; count: bigint }[]>`
      SELECT to_char(GREATEST(local_day, ${today}::date), 'YYYY-MM-DD') AS date, COUNT(*) AS count
      FROM (
        SELECT ((cp.due AT TIME ZONE 'UTC') AT TIME ZONE ${timezone})::date AS local_day
        FROM "CardProgress" cp
        JOIN "Card" c ON c.id = cp."cardId"
        JOIN "Deck" d ON d.id = c."deckId"
        WHERE cp."userId" = ${user.id}::uuid
          AND cp.state <> 'NEW'
          AND cp.due < ${upper}
          AND (d."ownerId" = ${user.id}::uuid OR d.source = 'SYSTEM' OR d.visibility <> 'PRIVATE')
      ) due_cards
      WHERE local_day <= ${last}::date
      GROUP BY 1
      ORDER BY 1`;

    const counts = new Map(rows.map((row) => [row.date, Number(row.count)]));
    return {
      days: Array.from({ length: query.days }, (_, i) => {
        const date = addDays(today, i);
        return { date, count: counts.get(date) ?? 0 };
      }),
    };
  }

  private async timezone(user: AuthUser): Promise<string> {
    const profile = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { timezone: true },
    });
    return profile?.timezone ?? 'Asia/Ho_Chi_Minh';
  }
}
