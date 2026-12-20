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
    { metric, period, limit }: LeaderboardQueryDto,
  ): Promise<LeaderboardDto> {
    const now = new Date();
    const caller = await this.prisma.user.findUnique({
      where: { id: me.id },
      select: { timezone: true },
    });
    if (!caller) throw userGone();
    const weekStart =
      period === 'week' && metric !== 'currentStreak'
        ? startOfWeek(localDate(now, caller.timezone))
        : null;

    const values =
      metric === 'sessions'
        ? await this.sessionCounts(weekStart, caller.timezone)
        : await this.streaks(now, weekStart, metric === 'currentStreak');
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

    const items = rows
      .filter(({ user }, i) => i < limit || user.id === me.id)
      .map((row) => ({
        rank: row.rank,
        user: toPublicUser(row.user),
        value: row.value,
        isMe: row.user.id === me.id,
      }));
    const mine = items.find((row) => row.isMe);
    if (!mine) throw userGone();
    return { metric, period, weekStart, items, me: mine };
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
  private async streaks(
    now: Date,
    weekStart: string | null,
    current: boolean,
  ): Promise<Map<string, number>> {
    const calendars = await this.calendar.forEveryone(now);
    const inPeriod = (day: string) =>
      !weekStart || (day >= weekStart && day <= addDays(weekStart, 6));
    return new Map(
      [...calendars].map(([userId, { today, studyDays, shieldedDays }]) => [
        userId,
        current
          ? computeStreaks(studyDays, today, shieldedDays).current
          : computeStreaks(
              studyDays.filter(inPeriod),
              today,
              shieldedDays.filter(inPeriod),
            ).longest,
      ]),
    );
  }
}
