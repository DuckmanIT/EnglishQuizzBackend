import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { STREAK_SHIELD_ID } from '../shop/catalogue.js';
import { localDate } from '../study/day.js';
import { resolveShields, type Shield } from './streak.js';

/** The days that make up a user's streak, all in that user's own time zone. */
export interface StudyCalendar {
  today: string;
  /** Days with at least one review, ascending. */
  studyDays: string[];
  /** Missed days covered by a streak shield, ascending. */
  shieldedDays: string[];
  shields: Shield[];
}

/**
 * Only the purchase of a shield is stored. Which day it covered follows from the study days,
 * so the two always agree, also after the user changes time zone.
 */
@Injectable()
export class StudyCalendarService {
  constructor(private readonly prisma: PrismaService) {}

  async forUser(
    userId: string,
    now: Date,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<StudyCalendar> {
    const calendars = await this.load(now, db, userId);
    return (
      calendars.get(userId) ?? {
        today: localDate(now, 'Asia/Ho_Chi_Minh'),
        studyDays: [],
        shieldedDays: [],
        shields: [],
      }
    );
  }

  /** Every account, by user id. */
  forEveryone(now: Date): Promise<Map<string, StudyCalendar>> {
    return this.load(now, this.prisma);
  }

  private async load(
    now: Date,
    db: Prisma.TransactionClient,
    userId?: string,
  ): Promise<Map<string, StudyCalendar>> {
    const users = await db.user.findMany({
      where: { id: userId },
      select: {
        id: true,
        timezone: true,
        shopPurchases: {
          where: { itemId: STREAK_SHIELD_ID },
          orderBy: { number: 'asc' },
          select: { createdAt: true },
        },
      },
    });
    const onlyUser = userId
      ? Prisma.sql`WHERE r."userId" = ${userId}::uuid`
      : Prisma.empty;
    const rows = await db.$queryRaw<{ userId: string; day: string }[]>`
      SELECT DISTINCT
        r."userId",
        to_char((r."reviewedAt" AT TIME ZONE 'UTC') AT TIME ZONE u.timezone, 'YYYY-MM-DD') AS day
      FROM "ReviewLog" r
      JOIN "User" u ON u.id = r."userId"
      ${onlyUser}
      ORDER BY day`;
    const daysByUser = new Map<string, string[]>(
      users.map(({ id }) => [id, []]),
    );
    for (const { userId: id, day } of rows) daysByUser.get(id)?.push(day);

    return new Map(
      users.map(({ id, timezone, shopPurchases }) => {
        const today = localDate(now, timezone);
        const studyDays = daysByUser.get(id) ?? [];
        const shields = resolveShields(
          shopPurchases.map(({ createdAt }) => localDate(createdAt, timezone)),
          studyDays,
          today,
        );
        const shieldedDays = shields
          .flatMap(({ usedOn }) => usedOn ?? [])
          .sort();
        return [id, { today, studyDays, shieldedDays, shields }];
      }),
    );
  }
}
