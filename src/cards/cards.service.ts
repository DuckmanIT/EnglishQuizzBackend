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
import { MATURE_INTERVAL_DAYS } from '../stats/stats.service.js';
import { studiedDeck } from '../study/deck-scope.js';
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
    const progress = await this.prisma.cardProgress.findMany({
      where: { userId: user.id, cardId: { in: cards.map((card) => card.id) } },
      select: {
        cardId: true,
        state: true,
        due: true,
        lastReview: true,
        reps: true,
        lapses: true,
      },
    });
    const byCard = new Map(
      progress.map(({ cardId, ...rest }) => [cardId, rest]),
    );

    return {
      items: cards.map((card) => ({
        ...toCardDto(card),
        progress: byCard.get(card.id) ?? null,
      })),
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

    const scope: Prisma.CardWhereInput = { deck: studiedDeck(user.id) };
    const where: Prisma.CardWhereInput = {
      AND: [
        scope,
        query.deckId ? { deckId: query.deckId } : {},
        query.q ? textSearch(query.q, ['term', 'definition']) : {},
        statusWhere(user.id, query.status),
      ],
    };
    const [cards, total, inScope, mastered] = await this.prisma.$transaction([
      this.prisma.card.findMany({
        where,
        include: { deck: true, progress: { where: { userId: user.id } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...paginationArgs(query),
      }),
      this.prisma.card.count({ where }),
      this.prisma.card.count({ where: scope }),
      this.prisma.card.count({
        where: { AND: [scope, statusWhere(user.id, 'mastered')] },
      }),
    ]);

    return {
      items: cards.map(({ progress: [progress], ...card }) =>
        toWordDto(user, card, progress),
      ),
      page: query.page,
      pageSize: query.pageSize,
      total,
      counts: { total: inScope, mastered },
    };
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
    state: 'REVIEW',
    scheduledDays: { gte: MATURE_INTERVAL_DAYS },
  };
  const studied: Prisma.CardProgressWhereInput = {
    userId,
    state: { not: 'NEW' },
  };
  switch (status) {
    case 'all':
      return {};
    case 'mastered':
      return { progress: { some: mastered } };
    case 'unmastered':
      return { progress: { none: mastered } };
    case 'due':
      return { progress: { some: { ...studied, due: { lte: new Date() } } } };
    case 'new':
      return { progress: { none: studied } };
  }
}

function toProgressDto(progress: CardProgress): CardProgressDto {
  const { state, due, lastReview, reps, lapses } = progress;
  return { state, due, lastReview, reps, lapses };
}

export function toWordDto(
  user: AuthUser,
  card: Card & { deck: Deck },
  progress?: CardProgress,
): WordDto {
  return {
    ...toCardDto(card),
    progress: progress ? toProgressDto(progress) : null,
    deckTitle: card.deck.title,
    isOwner: canEdit(user, card.deck),
    isMastered:
      progress?.state === 'REVIEW' &&
      progress.scheduledDays >= MATURE_INTERVAL_DAYS,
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
