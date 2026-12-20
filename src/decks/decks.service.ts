import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { paginationArgs } from '../common/pagination.js';
import { textSearch } from '../common/search.js';
import type { Deck, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicUserSelect, toPublicUser } from '../users/public-user.js';
import {
  NO_FOLDER,
  type CreateDeckDto,
  type DeckDetailDto,
  type DeckDto,
  type DeckListDto,
  type ListDecksQueryDto,
  type UpdateDeckDto,
} from './dto/deck.dto.js';

export const MAX_CARDS_PER_DECK = 5000;

/** Anyone can read system decks and non-private decks; private decks only by their owner. */
export function canRead(user: AuthUser, deck: Deck): boolean {
  return (
    deck.ownerId === user.id ||
    deck.source === 'SYSTEM' ||
    deck.visibility !== 'PRIVATE'
  );
}

/** Owners edit their decks; admins also curate system decks. */
export function canEdit(user: AuthUser, deck: Deck): boolean {
  return (
    deck.ownerId === user.id ||
    (deck.source === 'SYSTEM' && user.role === 'ADMIN')
  );
}

@Injectable()
export class DecksService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AuthUser, query: ListDecksQueryDto): Promise<DeckListDto> {
    const folderId = query.folderId === NO_FOLDER ? null : query.folderId;
    await this.checkFolder(user.id, folderId);
    const where: Prisma.DeckWhereInput = {
      ownerId: user.id,
      folderId,
      frontLang: query.frontLang,
      ...(query.q ? textSearch(query.q, ['title']) : {}),
    };
    const [decks, total] = await this.prisma.$transaction([
      this.prisma.deck.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        ...paginationArgs(query),
      }),
      this.prisma.deck.count({ where }),
    ]);
    return {
      items: decks.map((deck) => toDeckDto(deck, user)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async create(user: AuthUser, dto: CreateDeckDto): Promise<DeckDto> {
    await this.checkFolder(user.id, dto.folderId);
    const deck = await this.prisma.deck.create({
      data: {
        ...dto,
        ownerId: user.id,
        source: 'USER',
        publishedAt: dto.visibility === 'PUBLIC' ? new Date() : undefined,
      },
    });
    return toDeckDto(deck, user);
  }

  async get(user: AuthUser, id: string): Promise<DeckDetailDto> {
    const deck = await this.findReadable(user, id);
    const [progress, author, voteCount, myVotes] = await Promise.all([
      this.progress(user, deck),
      deck.ownerId
        ? this.prisma.user.findUnique({
            where: { id: deck.ownerId },
            select: publicUserSelect,
          })
        : null,
      this.prisma.deckVote.count({ where: { deckId: id } }),
      this.prisma.deckVote.count({ where: { deckId: id, userId: user.id } }),
    ]);
    return {
      ...toDeckDto(deck, user),
      progress,
      author: author && toPublicUser(author),
      voteCount,
      hasVoted: myVotes > 0,
    };
  }

  async update(
    user: AuthUser,
    id: string,
    dto: UpdateDeckDto,
  ): Promise<DeckDto> {
    const { ownerId, visibility } = await this.findEditable(user, id);
    await this.checkFolder(ownerId, dto.folderId);
    const published = dto.visibility === 'PUBLIC' && visibility !== 'PUBLIC';
    const deck = await this.prisma.deck.update({
      where: { id },
      data: { ...dto, publishedAt: published ? new Date() : undefined },
    });
    return toDeckDto(deck, user);
  }

  async remove(user: AuthUser, id: string): Promise<void> {
    await this.findEditable(user, id);
    await this.prisma.deck.delete({ where: { id } }); // cards and progress cascade
  }

  /** Copies a readable deck (system, public, unlisted or own) into a new private deck of the caller. */
  async clone(user: AuthUser, id: string): Promise<DeckDto> {
    const source = await this.findReadable(user, id);
    const copy = await this.prisma.$transaction((tx) =>
      this.copy(tx, user, source, null),
    );
    return toDeckDto(copy, user);
  }

  /** Copies a deck the caller was already allowed to read. */
  async copy(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    source: Deck,
    folderId: string | null,
  ): Promise<Deck> {
    const cards = await tx.card.findMany({
      where: { deckId: source.id },
      orderBy: { position: 'asc' },
    });
    const deck = await tx.deck.create({
      data: {
        ownerId: user.id,
        folderId,
        title: source.title,
        description: source.description,
        frontLang: source.frontLang,
        backLang: source.backLang,
        coverUrl: source.coverUrl,
        source: 'USER',
        visibility: 'PRIVATE',
        cardCount: cards.length,
      },
    });
    await tx.card.createMany({
      data: cards.map((card, index) => ({
        deckId: deck.id,
        term: card.term,
        definition: card.definition,
        phonetic: card.phonetic,
        partOfSpeech: card.partOfSpeech,
        context: card.context,
        example: card.example,
        exampleTrans: card.exampleTrans,
        note: card.note,
        imageUrl: card.imageUrl,
        audioUrl: card.audioUrl,
        position: index,
      })),
    });
    return deck;
  }

  /** A deck can only be put in a folder of its own owner. */
  private async checkFolder(
    ownerId: string | null,
    folderId: string | null | undefined,
  ): Promise<void> {
    if (!folderId) return;
    const found = ownerId
      ? await this.prisma.folder.count({ where: { id: folderId, ownerId } })
      : 0;
    if (!found) throw folderNotFound();
  }

  /** 404 unless the caller may read the deck; private decks of others look like they don't exist. */
  async findReadable(user: AuthUser, id: string): Promise<Deck> {
    const deck = await this.prisma.deck.findUnique({ where: { id } });
    if (!deck || !canRead(user, deck)) {
      throw new NotFoundException({
        code: 'DECK_NOT_FOUND',
        message: 'Deck not found',
      });
    }
    return deck;
  }

  /** Like findReadable, plus 403 when the caller can see the deck but not change it. */
  async findEditable(user: AuthUser, id: string): Promise<Deck> {
    const deck = await this.findReadable(user, id);
    if (!canEdit(user, deck)) {
      throw new ForbiddenException({
        code: 'DECK_FORBIDDEN',
        message: 'Only the owner can change this deck; clone it to edit a copy',
      });
    }
    return deck;
  }

  private async progress(user: AuthUser, deck: Deck) {
    const where: Prisma.CardProgressWhereInput = {
      userId: user.id,
      card: { deckId: deck.id },
    };
    const [byState, dueCount] = await this.prisma.$transaction([
      this.prisma.cardProgress.groupBy({
        by: ['state'],
        where,
        orderBy: { state: 'asc' },
        _count: { _all: true },
      }),
      this.prisma.cardProgress.count({
        where: { ...where, state: { not: 'NEW' }, due: { lte: new Date() } },
      }),
    ]);

    const count = (state: string) =>
      byState.find((row) => row.state === state)?._count._all ?? 0;
    const learningCount = count('LEARNING') + count('RELEARNING');
    const reviewCount = count('REVIEW');
    return {
      newCount: Math.max(deck.cardCount - learningCount - reviewCount, 0),
      learningCount,
      reviewCount,
      dueCount,
    };
  }
}

export function folderNotFound() {
  return new NotFoundException({
    code: 'FOLDER_NOT_FOUND',
    message: 'Folder not found',
  });
}

export function toDeckDto(deck: Deck, user: AuthUser): DeckDto {
  return {
    id: deck.id,
    folderId: deck.ownerId === user.id ? deck.folderId : null,
    title: deck.title,
    description: deck.description,
    frontLang: deck.frontLang,
    backLang: deck.backLang,
    source: deck.source,
    visibility: deck.visibility,
    coverUrl: deck.coverUrl,
    cardCount: deck.cardCount,
    isOwner: canEdit(user, deck),
    createdAt: deck.createdAt,
    updatedAt: deck.updatedAt,
  };
}
