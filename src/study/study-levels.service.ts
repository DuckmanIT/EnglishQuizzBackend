import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { toWordDto } from '../cards/cards.service.js';
import { paginationArgs } from '../common/pagination.js';
import { textSearch } from '../common/search.js';
import { DecksService } from '../decks/decks.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { studiedDeck } from './deck-scope.js';
import type {
  LevelWordsDto,
  LevelWordsQueryDto,
  StudyLevelsDto,
} from './dto/levels.dto.js';
import { atLevel, levelOf, LEVELS } from './levels.js';
import { dueWhere } from './srs.js';

/** The spaced-repetition page: my studied words grouped by how well I know them. */
@Injectable()
export class StudyLevelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly decks: DecksService,
  ) {}

  async levels(user: AuthUser, deckId?: string): Promise<StudyLevelsDto> {
    const card = await this.scope(user, deckId);
    const studied: Prisma.CardProgressWhereInput = { userId: user.id, card };
    const [all, due, newCount] = await Promise.all([
      this.prisma.cardProgress.groupBy({
        by: ['srsLevel'],
        where: studied,
        _count: { _all: true },
      }),
      this.prisma.cardProgress.groupBy({
        by: ['srsLevel'],
        where: { ...studied, ...dueWhere(new Date()) },
        _count: { _all: true },
      }),
      this.prisma.card.count({
        where: { ...card, progress: { none: { userId: user.id } } },
      }),
    ]);

    const countAt = (groups: typeof all, level: number) =>
      groups
        .filter((g) => levelOf(g.srsLevel) === level)
        .reduce((sum, g) => sum + g._count._all, 0);
    const levels = LEVELS.map((level) => ({
      ...level,
      count: countAt(all, level.level),
      dueCount: countAt(due, level.level),
    }));
    return {
      levels,
      studiedCount: levels.reduce((sum, { count }) => sum + count, 0),
      newCount,
      dueCount: levels.reduce((sum, { dueCount }) => sum + dueCount, 0),
    };
  }

  async words(
    user: AuthUser,
    query: LevelWordsQueryDto,
  ): Promise<LevelWordsDto> {
    const where: Prisma.CardProgressWhereInput = {
      userId: user.id,
      ...(query.level ? atLevel(query.level) : {}),
      card: {
        AND: [
          await this.scope(user, query.deckId),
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
        orderBy: [
          { nextReviewAt: { sort: 'asc', nulls: 'last' } },
          { cardId: 'asc' },
        ],
        ...paginationArgs(query),
      }),
      this.prisma.cardProgress.count({ where }),
    ]);
    return {
      items: rows.map(({ card: { learned, ...card }, ...progress }) => ({
        ...toWordDto(user, card, progress, learned.length > 0),
        level: levelOf(progress.srsLevel),
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** One readable deck, or every deck counted by GET /stats/overview. */
  private async scope(user: AuthUser, deckId?: string) {
    if (!deckId) return { deck: studiedDeck(user.id) };
    await this.decks.findReadable(user, deckId);
    return { deckId };
  }
}
