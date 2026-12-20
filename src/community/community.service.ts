import { BadRequestException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { paginationArgs } from '../common/pagination.js';
import { textSearch } from '../common/search.js';
import { DecksService, toDeckDto } from '../decks/decks.service.js';
import {
  folderInclude,
  FoldersService,
  toFolderDto,
} from '../folders/folders.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicUserSelect, toPublicUser } from '../users/public-user.js';
import type {
  CommunityDeckListDto,
  CommunityFolderListDto,
  CommunitySort,
  DeckVoteDto,
  ListCommunityDecksQueryDto,
  ListCommunityFoldersQueryDto,
} from './dto/community.dto.js';

const NEWEST: Prisma.DeckOrderByWithRelationInput[] = [
  { publishedAt: { sort: 'desc', nulls: 'last' } },
  { createdAt: 'desc' },
  { id: 'asc' },
];
const ORDER: Record<CommunitySort, Prisma.DeckOrderByWithRelationInput[]> = {
  featured: [{ votes: { _count: 'desc' } }, ...NEWEST],
  newest: NEWEST,
};

/** Public decks and folders of every user, and the votes on those decks. */
@Injectable()
export class CommunityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly decks: DecksService,
    private readonly folders: FoldersService,
  ) {}

  async listDecks(
    user: AuthUser,
    query: ListCommunityDecksQueryDto,
  ): Promise<CommunityDeckListDto> {
    const where: Prisma.DeckWhereInput = {
      visibility: 'PUBLIC',
      ownerId: { not: null }, // system decks are listed as learning paths
      frontLang: query.frontLang,
      ...matches(query.q),
    };
    const [decks, total] = await this.prisma.$transaction([
      this.prisma.deck.findMany({
        where,
        include: {
          owner: { select: publicUserSelect },
          votes: { where: { userId: user.id } },
          _count: { select: { votes: true } },
        },
        orderBy: ORDER[query.sort],
        ...paginationArgs(query),
      }),
      this.prisma.deck.count({ where }),
    ]);
    return {
      items: decks.map(({ owner, votes, _count, ...deck }) => ({
        ...toDeckDto(deck, user),
        author: toPublicUser(owner!), // ownerId is not null
        voteCount: _count.votes,
        hasVoted: votes.length > 0,
        publishedAt: deck.publishedAt,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async listFolders(
    user: AuthUser,
    query: ListCommunityFoldersQueryDto,
  ): Promise<CommunityFolderListDto> {
    const where: Prisma.FolderWhereInput = {
      visibility: 'PUBLIC',
      // A public subfolder of a public folder is reached by opening its parent.
      AND: [
        {
          OR: [
            { parentId: null },
            { parent: { visibility: { not: 'PUBLIC' } } },
          ],
        },
        matches(query.q),
      ],
    };
    const [folders, total] = await this.prisma.$transaction([
      this.prisma.folder.findMany({
        where,
        include: folderInclude,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        ...paginationArgs(query),
      }),
      this.prisma.folder.count({ where }),
    ]);
    const forest = await this.folders.forest([
      ...new Set(folders.map((folder) => folder.ownerId)),
    ]);
    return {
      items: folders.map((folder) =>
        toFolderDto(folder, user, forest.stats(folder.id, user.id)),
      ),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async vote(user: AuthUser, deckId: string): Promise<DeckVoteDto> {
    const deck = await this.decks.findReadable(user, deckId);
    if (deck.ownerId === user.id) {
      throw new BadRequestException({
        code: 'DECK_VOTE_OWN',
        message: 'You cannot vote for your own deck',
      });
    }
    if (!deck.ownerId || deck.visibility !== 'PUBLIC') {
      throw new BadRequestException({
        code: 'DECK_NOT_PUBLIC',
        message: 'Only public decks can be voted for',
      });
    }
    await this.prisma.deckVote.createMany({
      data: { deckId, userId: user.id },
      skipDuplicates: true,
    });
    return this.votes(deckId, true);
  }

  async unvote(user: AuthUser, deckId: string): Promise<DeckVoteDto> {
    await this.decks.findReadable(user, deckId);
    await this.prisma.deckVote.deleteMany({
      where: { deckId, userId: user.id },
    });
    return this.votes(deckId, false);
  }

  private async votes(deckId: string, hasVoted: boolean): Promise<DeckVoteDto> {
    return {
      voteCount: await this.prisma.deckVote.count({ where: { deckId } }),
      hasVoted,
    };
  }
}

function matches(text: string | undefined) {
  return text ? textSearch(text, ['title', 'description']) : {};
}
