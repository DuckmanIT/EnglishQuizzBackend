import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { computeStreaks } from '../stats/streak.js';
import { StudyCalendarService } from '../stats/study-calendar.service.js';
import { addDays, localDate, startOfWeek } from '../study/day.js';
import { publicUserSelect, toPublicUser } from '../users/public-user.js';
import { userGone } from '../users/users.service.js';
import type {
  LeaderboardDto,
  LeaderboardQueryDto,
} from './dto/leaderboard.dto.js';
import { rank } from './ranking.js';

const MAX_ROWS = 50;
/** Shorter sessions don't count, so the board can't be climbed one word at a time. */
const MIN_QUESTIONS = 5;

@Injectable()
export class LeaderboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly calendar: StudyCalendarService,
  ) {}

  async get(
    me: AuthUser,
    { metric, period }: LeaderboardQueryDto,
  ): Promise<LeaderboardDto> {
    const now = new Date();
    const caller = await this.prisma.user.findUnique({
      where: { id: me.id },
      select: { timezone: true },
    });
    if (!caller) throw userGone();
    const weekStart =
      period === 'week' ? startOfWeek(localDate(now, caller.timezone)) : null;

    const values =
      metric === 'sessions'
        ? await this.sessionCounts(weekStart, caller.timezone)
        : await this.longestStreaks(now, weekStart);
    const users = await this.prisma.user.findMany({
      select: publicUserSelect,
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }], // the order within a tie
    });
    const rows = rank(
      users
        .map((user) => ({ user, value: values.get(user.id) ?? 0 }))
        .filter(({ user, value }) => value > 0 || user.id === me.id)
        .sort((a, b) => b.value - a.value),
    );

    return {
      metric,
      period,
      weekStart,
      items: rows
        .filter(({ user }, i) => i < MAX_ROWS || user.id === me.id)
        .map((row) => ({
          rank: row.rank,
          user: toPublicUser(row.user),
          value: row.value,
          isMe: row.user.id === me.id,
        })),
    };
  }

  private async sessionCounts(
    weekStart: string | null,
    timezone: string,
  ): Promise<Map<string, number>> {
    // Postgres finds the UTC instant of Monday 00:00 local time, also if the clocks change mid-week.
    const rows = await this.prisma.$queryRaw<
      { userId: string; count: bigint }[]
    >`
      SELECT "userId", COUNT(*) AS count
      FROM "StudySession"
      WHERE "completedAt" IS NOT NULL
        AND "totalCount" >= ${MIN_QUESTIONS}
        AND (
          ${weekStart}::text IS NULL
          OR "completedAt" >= (${weekStart}::timestamp AT TIME ZONE ${timezone}) AT TIME ZONE 'UTC'
        )
      GROUP BY "userId"`;
    return new Map(rows.map((row) => [row.userId, Number(row.count)]));
  }

  /** Each user's days are in their own time zone, so the board agrees with their own statistics. */
  private async longestStreaks(
    now: Date,
    weekStart: string | null,
  ): Promise<Map<string, number>> {
    const calendars = await this.calendar.forEveryone(now);
    const inPeriod = (day: string) =>
      !weekStart || (day >= weekStart && day <= addDays(weekStart, 6));
    return new Map(
      [...calendars].map(([userId, { today, studyDays, shieldedDays }]) => [
        userId,
        computeStreaks(
          studyDays.filter(inPeriod),
          today,
          shieldedDays.filter(inPeriod),
        ).longest,
      ]),
    );
  }
}
