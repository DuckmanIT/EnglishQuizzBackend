import { Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import type { LearningPath } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MATURE_INTERVAL_DAYS } from '../stats/stats.service.js';
import type {
  ListPathsQueryDto,
  PathDetailDto,
  PathDto,
  PathListDto,
  PathProgressDto,
} from './dto/path.dto.js';
import { PATH_GROUP_IDS, PATH_GROUPS } from './path-groups.js';

type Counts = Omit<PathProgressDto, 'progressPercent'>;

interface DeckRow extends Counts {
  pathId: string;
  deckId: string;
  title: string;
  description: string | null;
}

/** Built-in learning paths. The per-user progress is computed from CardProgress, nothing is stored. */
@Injectable()
export class PathsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AuthUser, query: ListPathsQueryDto): Promise<PathListDto> {
    const paths = await this.prisma.learningPath.findMany({
      where: { isSystem: true },
      include: { enrollments: { where: { userId: user.id } } },
      orderBy: [{ position: 'asc' }, { title: 'asc' }],
    });

    const selected = paths.filter(
      (path) =>
        (!query.group || path.groupId === query.group) &&
        (!query.pinned || path.enrollments.length > 0),
    );
    if (query.pinned) {
      const pinnedAt = (path: (typeof paths)[number]) =>
        path.enrollments[0].startedAt.getTime();
      selected.sort((a, b) => pinnedAt(b) - pinnedAt(a));
    } else {
      const order = (path: LearningPath) =>
        PATH_GROUP_IDS.indexOf(path.groupId);
      selected.sort((a, b) => order(a) - order(b)); // stable: keeps the order within a group
    }

    const decks = await this.deckRows(
      user,
      selected.map(({ id }) => id),
    );
    return {
      groups: PATH_GROUPS.map(({ id, title }) => ({
        id,
        title,
        pathCount: paths.filter((path) => path.groupId === id).length,
      })),
      items: selected.map((path) =>
        toPathDto(
          path,
          decks.filter((deck) => deck.pathId === path.id),
          path.enrollments.length > 0,
        ),
      ),
    };
  }

  async get(user: AuthUser, slug: string): Promise<PathDetailDto> {
    const path = await this.prisma.learningPath.findFirst({
      where: { slug, isSystem: true },
      include: { enrollments: { where: { userId: user.id } } },
    });
    if (!path) throw pathNotFound();
    const decks = await this.deckRows(user, [path.id]);
    return {
      ...toPathDto(path, decks, path.enrollments.length > 0),
      decks: decks.map((deck, index) => ({
        id: deck.deckId,
        position: index + 1,
        title: deck.title,
        description: deck.description,
        ...toProgress(deck),
      })),
    };
  }

  async pin(user: AuthUser, slug: string): Promise<void> {
    const pathId = await this.pathId(slug);
    await this.prisma.userPathEnrollment.createMany({
      data: { userId: user.id, pathId },
      skipDuplicates: true, // pinning again keeps the original position
    });
  }

  async unpin(user: AuthUser, slug: string): Promise<void> {
    const pathId = await this.pathId(slug);
    await this.prisma.userPathEnrollment.deleteMany({
      where: { userId: user.id, pathId },
    });
  }

  private async pathId(slug: string): Promise<string> {
    const path = await this.prisma.learningPath.findFirst({
      where: { slug, isSystem: true },
      select: { id: true },
    });
    if (!path) throw pathNotFound();
    return path.id;
  }

  /** The decks of the given paths in study order, with the caller's progress on each. */
  private async deckRows(
    user: AuthUser,
    pathIds: string[],
  ): Promise<DeckRow[]> {
    if (pathIds.length === 0) return [];
    return this.prisma.$queryRaw<DeckRow[]>`
      SELECT pi."pathId", d.id AS "deckId", d.title, d.description,
        COUNT(c.id)::int AS "cardCount",
        COUNT(*) FILTER (WHERE cp.state <> 'NEW')::int AS "studiedCount",
        COUNT(*) FILTER (WHERE cp.state = 'REVIEW' AND cp."scheduledDays" >= ${MATURE_INTERVAL_DAYS})::int AS "masteredCount",
        COUNT(*) FILTER (WHERE cp.state <> 'NEW' AND cp.due <= ${new Date()})::int AS "dueCount"
      FROM "PathItem" pi
      JOIN "Deck" d ON d.id = pi."deckId"
      LEFT JOIN "Card" c ON c."deckId" = d.id
      LEFT JOIN "CardProgress" cp ON cp."cardId" = c.id AND cp."userId" = ${user.id}::uuid
      WHERE pi."pathId" = ANY(${pathIds}::uuid[])
      GROUP BY pi."pathId", pi.position, d.id
      ORDER BY pi.position, d.id`;
  }
}

export function pathNotFound() {
  return new NotFoundException({
    code: 'PATH_NOT_FOUND',
    message: 'Learning path not found',
  });
}

function toPathDto(
  path: LearningPath,
  decks: DeckRow[],
  isPinned: boolean,
): PathDto {
  const sum = (key: keyof Counts) =>
    decks.reduce((total, deck) => total + deck[key], 0);
  return {
    id: path.id,
    slug: path.slug,
    title: path.title,
    description: path.description,
    group: path.groupId,
    level: path.level,
    difficulty: path.difficulty,
    deckCount: decks.length,
    ...toProgress({
      cardCount: sum('cardCount'),
      studiedCount: sum('studiedCount'),
      masteredCount: sum('masteredCount'),
      dueCount: sum('dueCount'),
    }),
    isPinned,
  };
}

function toProgress(counts: Counts): PathProgressDto {
  const { cardCount, studiedCount, masteredCount, dueCount } = counts;
  return {
    cardCount,
    studiedCount,
    masteredCount,
    dueCount,
    progressPercent: cardCount
      ? Math.floor((masteredCount / cardCount) * 100)
      : 0,
  };
}
