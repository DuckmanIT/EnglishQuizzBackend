import { Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { toWordDto } from '../cards/cards.service.js';
import { paginationArgs } from '../common/pagination.js';
import { textSearch } from '../common/search.js';
import { canRead } from '../decks/decks.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  SrsCountsDto,
  SrsProgressDto,
  SrsSettingsDto,
  SrsSettingsResultDto,
  SrsWordsDto,
  SrsWordsQueryDto,
} from './dto/srs.dto.js';
import { level5Days } from './session-tally.js';
import {
  dueWhere,
  isDue,
  MAX_SRS_LEVEL,
  nextReviewAt,
  SRS_LEVELS,
} from './srs.js';
import { StudyService } from './study.service.js';

/** The SRS overview, its settings, and levels set by hand. */
@Injectable()
export class SrsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly study: StudyService,
  ) {}

  async settings(user: AuthUser): Promise<SrsSettingsDto> {
    return { level5ReviewDays: await level5Days(this.prisma, user.id) };
  }

  /** Saves the level-5 cycle and moves the next review of every level-5 word to match it. */
  async updateSettings(
    user: AuthUser,
    { level5ReviewDays }: SrsSettingsDto,
  ): Promise<SrsSettingsResultDto> {
    return this.prisma.$transaction(async (tx) => {
      await tx.userSettings.upsert({
        where: { userId: user.id },
        create: { userId: user.id, srsLevel5Days: level5ReviewDays },
        update: { srsLevel5Days: level5ReviewDays },
      });
      const recomputed =
        level5ReviewDays > 0
          ? await tx.$executeRaw`
              UPDATE "CardProgress"
              SET "nextReviewAt" = "srsLevelAt" + make_interval(days => ${level5ReviewDays}::int)
              WHERE "userId" = ${user.id}::uuid AND "srsLevel" = ${MAX_SRS_LEVEL}`
          : (
              await tx.cardProgress.updateMany({
                where: { userId: user.id, srsLevel: MAX_SRS_LEVEL },
                data: { nextReviewAt: null },
              })
            ).count;
      return { level5ReviewDays, recomputed };
    });
  }

  async counts(user: AuthUser, deckId?: string): Promise<SrsCountsDto> {
    const card = await this.study.srsScope(user, deckId);
    const where: Prisma.CardProgressWhereInput = { userId: user.id, card };
    const [all, due] = await Promise.all([
      this.prisma.cardProgress.groupBy({
        by: ['srsLevel'],
        where,
        _count: { _all: true },
      }),
      this.prisma.cardProgress.groupBy({
        by: ['srsLevel'],
        where: { ...where, ...dueWhere(new Date()) },
        _count: { _all: true },
      }),
    ]);
    const countAt = (groups: typeof all, level: number) =>
      groups.find((g) => g.srsLevel === level)?._count._all ?? 0;
    const levels = SRS_LEVELS.map((level) => ({
      level,
      count: countAt(all, level),
      dueCount: countAt(due, level),
    }));
    return {
      levels,
      total: levels.reduce((sum, { count }) => sum + count, 0),
      dueCount: levels.reduce((sum, { dueCount }) => sum + dueCount, 0),
      level0Count: levels[0].count,
    };
  }

  async words(user: AuthUser, query: SrsWordsQueryDto): Promise<SrsWordsDto> {
    const now = new Date();
    const where: Prisma.CardProgressWhereInput = {
      userId: user.id,
      srsLevel: query.level,
      ...(query.dueOnly ? dueWhere(now) : {}),
      card: {
        AND: [
          await this.study.srsScope(user, query.deckId),
          query.q ? textSearch(query.q, ['term', 'definition']) : {},
        ],
      },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.cardProgress.findMany({
        where,
        include: {
          card: {
            include: { deck: true, learned: { where: { userId: user.id } } },
          },
        },
        // Level 0 first among the due ones; "learned for good" (no date) last.
        orderBy: [
          { nextReviewAt: { sort: 'asc', nulls: 'last' } },
          { srsLevel: 'asc' },
          { cardId: 'asc' },
        ],
        ...paginationArgs(query),
      }),
      this.prisma.cardProgress.count({ where }),
    ]);
    return {
      items: rows.map(({ card: { learned, ...card }, ...progress }) => ({
        ...toWordDto(user, card, progress, learned.length > 0),
        srsLevel: progress.srsLevel,
        nextReviewAt: progress.nextReviewAt,
        isDue: isDue(progress, now),
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** Puts a word at a level by hand, adding it to the SRS if needed; its next review counts from now. */
  async setLevel(
    user: AuthUser,
    cardId: string,
    level: number,
  ): Promise<SrsProgressDto> {
    const card = await this.prisma.card.findUnique({
      where: { id: cardId },
      include: { deck: true },
    });
    if (!card || !canRead(user, card.deck)) {
      throw new NotFoundException({
        code: 'CARD_NOT_FOUND',
        message: 'Card not found',
      });
    }
    const now = new Date();
    const data = {
      srsLevel: level,
      srsLevelAt: now,
      nextReviewAt: nextReviewAt(
        level,
        now,
        await level5Days(this.prisma, user.id),
      ),
    };
    const progress = await this.prisma.cardProgress.upsert({
      where: { userId_cardId: { userId: user.id, cardId } },
      create: { userId: user.id, cardId, ...data },
      update: data,
    });
    return {
      cardId,
      srsLevel: progress.srsLevel,
      nextReviewAt: progress.nextReviewAt,
      isDue: isDue(progress, now),
    };
  }
}
