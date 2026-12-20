import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import {
  paginationArgs,
  type PaginationQueryDto,
} from '../common/pagination.js';
import { textSearch } from '../common/search.js';
import {
  canEdit,
  canRead,
  DecksService,
  MAX_CARDS_PER_DECK,
} from '../decks/decks.service.js';
import type {
  Card,
  CardProgress,
  Deck,
  Prisma,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { readableDeck, studiedDeck } from '../study/deck-scope.js';
import {
  dueWhere,
  legacySchedule,
  MASTERED_LEVEL,
  NEVER_DUE,
} from '../study/srs.js';
import { toCardCsv } from './card-export.js';
import { CardImportParseError, parseCardImport } from './card-import.js';
import type {
  CardDto,
  CardInputDto,
  CardListDto,
  CardProgressDto,
  ImportCardsDto,
  ImportResultDto,
  ListWordsQueryDto,
  UpdateCardDto,
  WordDto,
  WordListDto,
  WordStatus,
} from './dto/card.dto.js';

export const MAX_IMPORT_ROWS = 2000;

const OPTIONAL_FIELDS = [
  'phonetic',
  'partOfSpeech',
  'context',
  'example',
  'exampleTrans',
  'note',
  'imageUrl',
  'audioUrl',
] as const;

@Injectable()
export class CardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly decks: DecksService,
  ) {}

  async list(
    user: AuthUser,
    deckId: string,
    query: PaginationQueryDto,
  ): Promise<CardListDto> {
    await this.decks.findReadable(user, deckId);
    const [cards, total] = await this.prisma.$transaction([
      this.prisma.card.findMany({
        where: { deckId },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        ...paginationArgs(query),
      }),
      this.prisma.card.count({ where: { deckId } }),
    ]);

    // Progress is per user: only the caller's rows, only for this page of cards.
    const ids = cards.map((card) => card.id);
    const [progress, learned] = await Promise.all([
      this.prisma.cardProgress.findMany({
        where: { userId: user.id, cardId: { in: ids } },
      }),
      this.prisma.learnedCard.findMany({
        where: { userId: user.id, cardId: { in: ids } },
        select: { cardId: true },
      }),
    ]);
    const byCard = new Map(progress.map((row) => [row.cardId, row]));
    const learnedIds = new Set(learned.map(({ cardId }) => cardId));

    return {
      items: cards.map((card) => {
        const row = byCard.get(card.id);
        return {
          ...toCardDto(card),
          progress: row ? toProgressDto(row) : null,
          isLearned: learnedIds.has(card.id),
        };
      }),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** Words across every deck in the same scope as GET /stats/overview. */
  async listWords(
    user: AuthUser,
    query: ListWordsQueryDto,
  ): Promise<WordListDto> {
    if (query.deckId) await this.decks.findReadable(user, query.deckId);

    const scope: Prisma.CardWhereInput = {
      AND: [
        { deck: studiedDeck(user.id) },
        query.deckId ? { deckId: query.deckId } : {},
      ],
    };
    const where: Prisma.CardWhereInput = {
      AND: [
        scope,
        query.q ? textSearch(query.q, ['term', 'definition']) : {},
        statusWhere(user.id, query.status),
      ],
    };
    const [cards, total, inScope, mastered, learned] =
      await this.prisma.$transaction([
        this.prisma.card.findMany({
          where,
          include: {
            deck: true,
            progress: { where: { userId: user.id } },
            learned: { where: { userId: user.id } },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...paginationArgs(query),
        }),
        this.prisma.card.count({ where }),
        this.prisma.card.count({ where: scope }),
        this.prisma.card.count({
          where: { AND: [scope, statusWhere(user.id, 'mastered')] },
        }),
        this.prisma.card.count({
          where: { AND: [scope, { learned: { some: { userId: user.id } } }] },
        }),
      ]);

    return {
      items: cards.map(({ progress: [progress], learned, ...card }) =>
        toWordDto(user, card, progress, learned.length > 0),
      ),
      page: query.page,
      pageSize: query.pageSize,
      total,
      counts: { total: inScope, mastered, learned },
    };
  }

  /** Marks words as learned or not; every card must be readable, or nothing changes. */
  async setLearned(
    user: AuthUser,
    items: { cardId: string; isLearned: boolean }[],
  ): Promise<{ updated: number }> {
    const ids = [...new Set(items.map(({ cardId }) => cardId))];
    const readable = await this.prisma.card.count({
      where: { id: { in: ids }, deck: readableDeck(user.id) },
    });
    if (readable !== ids.length) {
      throw new NotFoundException({
        code: 'CARD_NOT_FOUND',
        message: 'Card not found',
      });
    }
    // The last flag sent for a card wins.
    const flags = new Map(
      items.map(({ cardId, isLearned }) => [cardId, isLearned]),
    );
    const learned = ids.filter((id) => flags.get(id));
    const unlearned = ids.filter((id) => !flags.get(id));
    await this.prisma.$transaction([
      this.prisma.learnedCard.createMany({
        data: learned.map((cardId) => ({ userId: user.id, cardId })),
        skipDuplicates: true,
      }),
      this.prisma.learnedCard.deleteMany({
        where: { userId: user.id, cardId: { in: unlearned } },
      }),
    ]);
    return { updated: ids.length };
  }

  /** The whole deck as CSV, ready to be imported again with a header row. */
  async export(user: AuthUser, deckId: string): Promise<string> {
    await this.decks.findReadable(user, deckId);
    const cards = await this.prisma.card.findMany({
      where: { deckId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    return toCardCsv(cards);
  }

  async add(
    user: AuthUser,
    deckId: string,
    inputs: CardInputDto[],
  ): Promise<CardDto[]> {
    await this.decks.findEditable(user, deckId);
    return this.append(deckId, inputs);
  }

  async import(
    user: AuthUser,
    deckId: string,
    dto: ImportCardsDto,
  ): Promise<ImportResultDto> {
    await this.decks.findEditable(user, deckId);

    let parsed;
    try {
      parsed = parseCardImport(dto.content, {
        delimiter: dto.delimiter,
        hasHeader: dto.hasHeader,
      });
    } catch (error) {
      if (!(error instanceof CardImportParseError)) throw error;
      throw new BadRequestException({
        code: 'IMPORT_PARSE_ERROR',
        message: `Could not read the file: ${error.message}`,
      });
    }

    if (parsed.cards.length > MAX_IMPORT_ROWS) {
      throw new HttpException(
        {
          code: 'IMPORT_TOO_LARGE',
          message: `At most ${MAX_IMPORT_ROWS} cards per import (got ${parsed.cards.length})`,
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    if (!dto.dryRun && parsed.cards.length > 0) {
      await this.append(
        deckId,
        parsed.cards.map(({ line: _line, ...card }) => card),
      );
    }
    return {
      delimiter: parsed.delimiter,
      importedCount: dto.dryRun ? 0 : parsed.cards.length,
      cards: parsed.cards,
      errors: parsed.errors,
    };
  }

  async update(
    user: AuthUser,
    cardId: string,
    dto: UpdateCardDto,
  ): Promise<CardDto> {
    await this.findEditable(user, cardId);
    const card = await this.prisma.card.update({
      where: { id: cardId },
      data: emptyToNull(dto),
    });
    return toCardDto(card);
  }

  async remove(user: AuthUser, cardId: string): Promise<void> {
    const card = await this.findEditable(user, cardId);
    await this.prisma.$transaction([
      this.prisma.card.delete({ where: { id: cardId } }),
      this.prisma.deck.update({
        where: { id: card.deckId },
        data: { cardCount: { decrement: 1 } },
      }),
    ]);
  }

  /** Deletes cards of the caller's decks; every card must be editable, or nothing is deleted. */
  async removeMany(
    user: AuthUser,
    cardIds: string[],
  ): Promise<{ deleted: number }> {
    const ids = [...new Set(cardIds)];
    const cards = await this.prisma.card.findMany({
      where: { id: { in: ids } },
      select: { id: true, deckId: true, deck: true },
    });
    if (
      cards.length !== ids.length ||
      cards.some(({ deck }) => !canRead(user, deck))
    ) {
      throw new NotFoundException({
        code: 'CARD_NOT_FOUND',
        message: 'Card not found',
      });
    }
    if (cards.some(({ deck }) => !canEdit(user, deck))) {
      throw new ForbiddenException({
        code: 'DECK_FORBIDDEN',
        message: 'Only the owner can change this deck; clone it to edit a copy',
      });
    }
    const perDeck = new Map<string, number>();
    for (const { deckId } of cards) {
      perDeck.set(deckId, (perDeck.get(deckId) ?? 0) + 1);
    }
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.card.deleteMany({
        where: { id: { in: ids } },
      });
      if (count !== ids.length) {
        // Some were deleted meanwhile: recount those decks instead of guessing.
        for (const deckId of perDeck.keys()) {
          await tx.deck.update({
            where: { id: deckId },
            data: { cardCount: await tx.card.count({ where: { deckId } }) },
          });
        }
      } else {
        for (const [deckId, removed] of perDeck) {
          await tx.deck.update({
            where: { id: deckId },
            data: { cardCount: { decrement: removed } },
          });
        }
      }
      return { deleted: count };
    });
  }

  /** Appends cards at the end of the deck and keeps Deck.cardCount in sync. */
  private async append(
    deckId: string,
    inputs: CardInputDto[],
  ): Promise<CardDto[]> {
    return this.prisma.$transaction(async (tx) => {
      // Updating the deck row first locks it, so concurrent appends to the same deck
      // serialize here and can't both pass the limit check or reuse positions.
      const deck = await tx.deck.update({
        where: { id: deckId },
        data: { cardCount: { increment: inputs.length } },
      });
      if (deck.cardCount > MAX_CARDS_PER_DECK) {
        throw new HttpException(
          {
            code: 'DECK_CARD_LIMIT',
            message: `A deck can hold at most ${MAX_CARDS_PER_DECK} cards`,
          },
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      const { _max } = await tx.card.aggregate({
        where: { deckId },
        _max: { position: true },
      });
      const start = (_max.position ?? -1) + 1;
      const cards = await tx.card.createManyAndReturn({
        data: inputs.map((input, index) => ({
          ...emptyToNull(input),
          term: input.term,
          definition: input.definition,
          deckId,
          position: start + index,
        })),
      });
      return cards.sort((a, b) => a.position - b.position).map(toCardDto);
    });
  }

  private async findEditable(user: AuthUser, cardId: string): Promise<Card> {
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
    if (!canEdit(user, card.deck)) {
      throw new ForbiddenException({
        code: 'DECK_FORBIDDEN',
        message: 'Only the owner can change this deck; clone it to edit a copy',
      });
    }
    return card;
  }
}

function statusWhere(
  userId: string,
  status: WordStatus,
): Prisma.CardWhereInput {
  const mastered: Prisma.CardProgressWhereInput = {
    userId,
    srsLevel: MASTERED_LEVEL,
  };
  const studied: Prisma.CardProgressWhereInput = { userId };
  switch (status) {
    case 'all':
      return {};
    case 'mastered':
      return { progress: { some: mastered } };
    case 'unmastered':
      return { progress: { none: mastered } };
    case 'due':
      return { progress: { some: { ...studied, ...dueWhere(new Date()) } } };
    case 'new':
      return { progress: { none: studied } };
  }
}

function toProgressDto(progress: CardProgress): CardProgressDto {
  const { lastReview, reps, lapses, srsLevel, nextReviewAt } = progress;
  // The level-5 cycle only changes the deprecated scheduledDays, which this DTO doesn't have.
  const { state, due } = legacySchedule(progress, 0);
  return {
    state,
    due: due ?? NEVER_DUE,
    lastReview,
    reps,
    lapses,
    srsLevel,
    nextReviewAt,
  };
}

export function toWordDto(
  user: AuthUser,
  card: Card & { deck: Deck },
  progress?: CardProgress,
  isLearned = false,
): WordDto {
  return {
    ...toCardDto(card),
    progress: progress ? toProgressDto(progress) : null,
    deckTitle: card.deck.title,
    deckIcon: card.deck.icon,
    isOwner: canEdit(user, card.deck),
    isMastered: progress?.srsLevel === MASTERED_LEVEL,
    isLearned,
  };
}

/** An empty optional field means "clear it". */
function emptyToNull<T extends Partial<CardInputDto>>(input: T): T {
  const output = { ...input };
  for (const field of OPTIONAL_FIELDS) {
    if (output[field] === '') (output as Record<string, unknown>)[field] = null;
  }
  return output;
}

export function toCardDto(card: Card): CardDto {
  return {
    id: card.id,
    deckId: card.deckId,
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
    position: card.position,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
  };
}
