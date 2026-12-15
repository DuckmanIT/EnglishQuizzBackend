import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { MATURE_INTERVAL_DAYS } from '../stats/stats.service.js';
import type { ProgressCounts } from './progress.js';

/** Progress on assignments, computed from CardProgress and ReviewLog; nothing is stored. */
@Injectable()
export class ClassProgressService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * A lookup for the counts of every given user on every given assignment.
   * The caller decides who may see whose progress, and leaves out unavailable assignments.
   */
  async counts(
    assignmentIds: string[],
    userIds: string[],
  ): Promise<(assignmentId: string, userId: string) => ProgressCounts> {
    const [cards, studied] = await Promise.all([
      this.prisma.$queryRaw<{ assignmentId: string; cardCount: number }[]>`
        SELECT a.id AS "assignmentId", COUNT(*)::int AS "cardCount"
        FROM "ClassAssignment" a
        LEFT JOIN "PathItem" pi ON pi."pathId" = a."pathId"
        JOIN "Card" c ON c."deckId" = COALESCE(a."deckId", pi."deckId")
        WHERE a.id = ANY(${assignmentIds}::uuid[])
        GROUP BY a.id`,
      this.prisma.$queryRaw<
        (Omit<ProgressCounts, 'cardCount'> & {
          assignmentId: string;
          userId: string;
        })[]
      >`
        SELECT a.id AS "assignmentId", cp."userId",
          COUNT(*)::int AS "studiedCount",
          COUNT(*) FILTER (WHERE cp.state = 'REVIEW' AND cp."scheduledDays" >= ${MATURE_INTERVAL_DAYS})::int AS "masteredCount",
          MAX(first_review."at") AS "lastFirstStudiedAt"
        FROM "ClassAssignment" a
        LEFT JOIN "PathItem" pi ON pi."pathId" = a."pathId"
        JOIN "Card" c ON c."deckId" = COALESCE(a."deckId", pi."deckId")
        JOIN "CardProgress" cp ON cp."cardId" = c.id
          AND cp."userId" = ANY(${userIds}::uuid[]) AND cp.state <> 'NEW'
        CROSS JOIN LATERAL (
          SELECT MIN(r."reviewedAt") AS "at" FROM "ReviewLog" r
          WHERE r."cardId" = cp."cardId" AND r."userId" = cp."userId"
        ) first_review
        WHERE a.id = ANY(${assignmentIds}::uuid[])
        GROUP BY a.id, cp."userId"`,
    ]);

    const cardCounts = new Map(
      cards.map((row) => [row.assignmentId, row.cardCount]),
    );
    const key = (assignmentId: string, userId: string) =>
      `${assignmentId}:${userId}`;
    const byUser = new Map(
      studied.map((row) => [key(row.assignmentId, row.userId), row]),
    );
    return (assignmentId, userId) => {
      const row = byUser.get(key(assignmentId, userId));
      return {
        cardCount: cardCounts.get(assignmentId) ?? 0,
        studiedCount: row?.studiedCount ?? 0,
        masteredCount: row?.masteredCount ?? 0,
        lastFirstStudiedAt: row?.lastFirstStudiedAt ?? null,
      };
    };
  }
}
