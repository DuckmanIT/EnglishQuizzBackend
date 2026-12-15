import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { toCardDto } from '../cards/cards.service.js';
import { canRead, DecksService } from '../decks/decks.service.js';
import type {
  Card,
  CardProgress,
  Deck,
  Prisma,
  StudySession,
} from '../generated/prisma/client.js';
import type { StudyMode } from '../generated/prisma/enums.js';
import { pathNotFound } from '../paths/paths.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { gradeChoice, gradeTyped, normalizeAnswer } from './answer-check.js';
import { startOfDayInTimeZone } from './day.js';
import { readableDeck, studiedDeck } from './deck-scope.js';
import type {
  AnswerResultDto,
  CreateSessionDto,
  HintDto,
  RequestHintDto,
  SessionQuestionDto,
  StudyQueueDto,
  StudyQueueQueryDto,
  StudySessionDto,
  StudySummaryDto,
  SubmitAnswerDto,
} from './dto/study.dto.js';
import { letterHint, maxLetterHints } from './hints.js';
import { Scheduler } from './scheduler.js';
import { questionModes } from './session-rules.js';
import { sessionNotFound } from './study-sessions.service.js';

type CardWithDeck = Card & { deck: Deck };

interface QueueEntry {
  card: CardWithDeck;
  progress: CardProgress | null;
}

interface Queue {
  entries: QueueEntry[];
  dueCount: number;
  newRemainingToday: number;
}

/** What to study: one deck, one learning path, or (neither) everything the user studies. */
interface Scope {
  deckId?: string;
  pathId?: string;
}

/** A session's cards, with the scope to store on it. */
interface Selection extends Scope {
  entries: QueueEntry[];
  isPractice: boolean;
}

const MULTIPLE_CHOICE_OPTIONS = 4;
const DEFAULT_SESSION_LIMIT = 20;
/** Modes where the term is typed, which are the ones with hints. */
const TYPED_MODES: StudyMode[] = ['TYPE_ANSWER', 'DICTATION'];

@Injectable()
export class StudyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly decks: DecksService,
    private readonly scheduler: Scheduler,
  ) {}

  async queue(
    user: AuthUser,
    query: StudyQueueQueryDto,
  ): Promise<StudyQueueDto> {
    const queue = await this.buildQueue(user, query, query.limit);
    return {
      items: queue.entries.map(({ card, progress }) => ({
        card: toCardDto(card),
        state: progress?.state ?? 'NEW',
        due: progress?.due ?? null,
        isNew: !progress,
      })),
      dueCount: queue.dueCount,
      newRemainingToday: queue.newRemainingToday,
    };
  }

  async createSession(
    user: AuthUser,
    dto: CreateSessionDto,
  ): Promise<StudySessionDto> {
    const { entries, isPractice, deckId, pathId } = await this.selectCards(
      user,
      dto,
    );
    const now = new Date();
    const modes = questionModes(
      dto.mode,
      entries.map(({ progress }) => ({ isNew: !progress })),
    );
    const distractors = await this.distractorPools(
      entries.filter((_, i) => modes[i] === 'MULTIPLE_CHOICE'),
    );

    const questions = entries.map(
      ({ card, progress }, i): SessionQuestionDto => {
        const mode = modes[i];
        const base = {
          mode,
          cardId: card.id,
          deckId: card.deckId,
          isNew: !progress,
        };
        const termPrompt = {
          text: card.term,
          phonetic: card.phonetic ?? undefined,
          audioUrl: card.audioUrl ?? undefined,
          lang: card.deck.frontLang,
        };
        switch (mode) {
          case 'FLIP':
            return {
              ...base,
              prompt: termPrompt,
              card: toCardDto(card),
              previews: keepsSchedule(isPractice, progress, now)
                ? undefined
                : this.scheduler.preview(
                    progress ?? this.scheduler.initial(now),
                    now,
                  ),
            };
          case 'MULTIPLE_CHOICE':
            return {
              ...base,
              prompt: termPrompt,
              choices: buildChoices(
                card.definition,
                distractors.get(card.deckId) ?? [],
              ),
            };
          case 'MATCH':
            return { ...base, prompt: termPrompt };
          case 'TYPE_ANSWER':
            return {
              ...base,
              prompt: {
                text: card.definition,
                imageUrl: card.imageUrl ?? undefined,
              },
              ...typedAnswerShape(card.term),
            };
          case 'DICTATION':
            return {
              ...base,
              prompt: {
                text: card.definition, // shown as a hint
                audioUrl: card.audioUrl ?? undefined,
                speakText: card.audioUrl ? undefined : card.term,
                lang: card.deck.frontLang,
              },
              ...typedAnswerShape(card.term),
            };
        }
      },
    );

    const session = questions.length
      ? await this.prisma.studySession.create({
          data: {
            userId: user.id,
            deckId,
            pathId,
            mode: dto.mode,
            isPractice,
            cardIds: questions.map(({ cardId }) => cardId),
          },
          select: { id: true },
        })
      : null;

    return {
      id: session?.id ?? null,
      mode: dto.mode,
      isPractice,
      questions,
      matchChoices:
        dto.mode === 'MATCH'
          ? shuffle(entries.map(({ card }) => card.definition))
          : undefined,
    };
  }

  async submitAnswer(
    user: AuthUser,
    dto: SubmitAnswerDto,
  ): Promise<AnswerResultDto> {
    const card = await this.findCard(user, dto.cardId);
    const session = dto.sessionId
      ? await this.openSession(user, dto.sessionId, dto.cardId, [dto.mode])
      : null;

    const { expected, graded } = gradeAnswer(card, dto);
    const now = new Date();

    const { rating, rescheduled, next } = await this.prisma.$transaction(
      async (tx) => {
        let rating = graded.rating;
        if (session) {
          await lockOpenSession(tx, session.id);
          const hinted =
            TYPED_MODES.includes(dto.mode) &&
            (await tx.studyHint.count({
              where: { sessionId: session.id, cardId: card.id },
            })) > 0;
          if (hinted && graded.correct) rating = 'HARD';
        }

        const key = { userId_cardId: { userId: user.id, cardId: card.id } };
        const progress = await tx.cardProgress.findUnique({ where: key });
        const current = progress ?? this.scheduler.initial(now);
        const rescheduled = !keepsSchedule(
          session?.isPractice ?? false,
          progress,
          now,
        );
        const next = rescheduled
          ? this.scheduler.next(current, rating, now)
          : current;
        if (rescheduled) {
          await tx.cardProgress.upsert({
            where: key,
            create: { userId: user.id, cardId: card.id, ...next },
            update: next,
          });
        }
        await tx.reviewLog.create({
          data: {
            userId: user.id,
            cardId: card.id,
            sessionId: dto.sessionId,
            mode: dto.mode,
            prevState: current.state,
            rating,
            correct: graded.correct,
            answer: dto.answer,
            durationMs: dto.durationMs,
            reviewedAt: now,
          },
        });
        return { rating, rescheduled, next };
      },
    );

    return {
      correct: graded.correct,
      rating,
      expected,
      distance: graded.distance,
      rescheduled,
      state: next.state,
      due: next.due,
      scheduledDays: next.scheduledDays,
    };
  }

  /** Reveals one more letter of a typed answer, and remembers it for the rating. */
  async hint(user: AuthUser, dto: RequestHintDto): Promise<HintDto> {
    const session = await this.openSession(
      user,
      dto.sessionId,
      dto.cardId,
      TYPED_MODES,
    );
    const { term } = await this.findCard(user, dto.cardId);
    const max = maxLetterHints(term);

    const used = await this.prisma.$transaction(async (tx) => {
      await lockOpenSession(tx, session.id);
      if (max === 0) throw hintLimit();
      // One statement, so requests sent together can't go over the limit.
      const rows = await tx.$queryRaw<{ count: number }[]>`
        INSERT INTO "StudyHint" ("sessionId", "cardId", count)
        VALUES (${session.id}::uuid, ${dto.cardId}::uuid, 1)
        ON CONFLICT ("sessionId", "cardId") DO UPDATE
          SET count = "StudyHint".count + 1 WHERE "StudyHint".count < ${max}
        RETURNING count`;
      if (rows.length === 0) throw hintLimit();
      return rows[0].count;
    });
    return { hint: letterHint(term, used), used, remaining: max - used };
  }

  private async findCard(user: AuthUser, id: string): Promise<CardWithDeck> {
    const card = await this.prisma.card.findUnique({
      where: { id },
      include: { deck: true },
    });
    if (!card || !canRead(user, card.deck)) {
      throw new NotFoundException({
        code: 'CARD_NOT_FOUND',
        message: 'Card not found',
      });
    }
    return card;
  }

  /** The caller's unfinished session, which must hold the card and allow one of the modes. */
  private async openSession(
    user: AuthUser,
    sessionId: string,
    cardId: string,
    modes: StudyMode[],
  ): Promise<StudySession> {
    const session = await this.prisma.studySession.findFirst({
      where: { id: sessionId, userId: user.id },
    });
    if (!session) throw sessionNotFound();
    if (
      !session.cardIds.includes(cardId) ||
      (session.mode !== 'MIXED' && !modes.includes(session.mode))
    ) {
      throw new BadRequestException({
        code: 'STUDY_SESSION_MISMATCH',
        message: 'This card or mode does not belong to the study session',
      });
    }
    if (session.completedAt) throw sessionCompleted();
    return session;
  }

  async summary(user: AuthUser): Promise<StudySummaryDto> {
    const rows = await this.prisma.$queryRaw<
      {
        deckId: string;
        title: string;
        cardCount: number;
        dueCount: bigint;
        studiedCount: bigint;
      }[]
    >`
      SELECT d.id AS "deckId", d.title, d."cardCount",
        COUNT(cp."cardId") FILTER (WHERE cp.state <> 'NEW' AND cp.due <= ${new Date()}) AS "dueCount",
        COUNT(cp."cardId") AS "studiedCount"
      FROM "Deck" d
      LEFT JOIN "Card" c ON c."deckId" = d.id
      LEFT JOIN "CardProgress" cp ON cp."cardId" = c.id AND cp."userId" = ${user.id}::uuid
      WHERE (d."ownerId" = ${user.id}::uuid OR d.source = 'SYSTEM' OR d.visibility <> 'PRIVATE')
        AND (
          d."ownerId" = ${user.id}::uuid
          OR EXISTS (
            SELECT 1 FROM "CardProgress" p JOIN "Card" pc ON pc.id = p."cardId"
            WHERE pc."deckId" = d.id AND p."userId" = ${user.id}::uuid
          )
        )
      GROUP BY d.id
      ORDER BY "dueCount" DESC, d."updatedAt" DESC`;

    const decks = rows.map((row) => ({
      deckId: row.deckId,
      title: row.title,
      dueCount: Number(row.dueCount),
      newCount: Math.max(row.cardCount - Number(row.studiedCount), 0),
    }));
    return {
      decks,
      totalDue: decks.reduce((sum, deck) => sum + deck.dueCount, 0),
      newRemainingToday: await this.newRemainingToday(user),
    };
  }

  private async selectCards(
    user: AuthUser,
    dto: CreateSessionDto,
  ): Promise<Selection> {
    const { deckId, pathId, pool, replayOf, limit } = dto;
    if (replayOf) {
      if (deckId ?? pathId ?? pool ?? limit) {
        throw new BadRequestException({
          code: 'STUDY_SCOPE_CONFLICT',
          message:
            'replayOf cannot be combined with deckId, pathId, pool or limit',
        });
      }
      return this.replayedCards(user, replayOf);
    }
    const take = limit ?? DEFAULT_SESSION_LIMIT;
    const isPractice = pool === 'ALL';
    const { entries } = isPractice
      ? await this.buildPracticeQueue(user, dto, take)
      : await this.buildQueue(user, dto, take);
    return { entries, isPractice, deckId, pathId };
  }

  /** The cards of an older session, in the same order, without those gone or no longer readable. */
  private async replayedCards(
    user: AuthUser,
    sessionId: string,
  ): Promise<Selection> {
    const session = await this.prisma.studySession.findFirst({
      where: { id: sessionId, userId: user.id },
    });
    if (!session) throw sessionNotFound();
    const cards = await this.prisma.card.findMany({
      where: { id: { in: session.cardIds }, deck: readableDeck(user.id) },
      include: {
        deck: true,
        progress: { where: { userId: user.id, state: { not: 'NEW' } } },
      },
    });
    const byId = new Map(cards.map((card) => [card.id, card]));
    const entries = session.cardIds.flatMap((id) => {
      const found = byId.get(id);
      if (!found) return [];
      const { progress, ...card } = found;
      return [{ card, progress: progress[0] ?? null }];
    });
    return {
      entries,
      isPractice: true,
      deckId: session.deckId ?? undefined,
      pathId: session.pathId ?? undefined,
    };
  }

  /** Every card in scope: due ones, then the other studied ones at random, then new ones, no daily limit. */
  private async buildPracticeQueue(
    user: AuthUser,
    scope: Scope,
    limit: number,
  ): Promise<{ entries: QueueEntry[] }> {
    const { due, newCards, studied } = await this.resolveScope(user, scope);
    const entries = await this.progressEntries({
      where: due,
      orderBy: { due: 'asc' },
      take: limit,
    });
    if (entries.length < limit) {
      const later = await this.prisma.cardProgress.findMany({
        where: { ...studied, NOT: due },
        select: { cardId: true },
      });
      const picked = shuffle(later.map(({ cardId }) => cardId)).slice(
        0,
        limit - entries.length,
      );
      const found = await this.progressEntries({
        where: { userId: user.id, cardId: { in: picked } },
      });
      entries.push(...shuffle(found));
    }
    if (entries.length < limit) {
      const fresh = await newCards(limit - entries.length);
      entries.push(...fresh.map((card) => ({ card, progress: null })));
    }
    return { entries };
  }

  private async progressEntries(
    args: Pick<Prisma.CardProgressFindManyArgs, 'where' | 'orderBy' | 'take'>,
  ): Promise<QueueEntry[]> {
    const rows = await this.prisma.cardProgress.findMany({
      ...args,
      include: { card: { include: { deck: true } } },
    });
    return rows.map(({ card, ...progress }) => ({ card, progress }));
  }

  /**
   * Due reviews (oldest first), then new cards up to the daily new-card allowance.
   */
  private async buildQueue(
    user: AuthUser,
    scope: Scope,
    limit: number,
  ): Promise<Queue> {
    const { due, newCards } = await this.resolveScope(user, scope);
    const [entries, dueCount, newRemainingToday] = await Promise.all([
      this.progressEntries({
        where: due,
        orderBy: { due: 'asc' },
        take: limit,
      }),
      this.prisma.cardProgress.count({ where: due }),
      this.newRemainingToday(user),
    ]);
    const newTake = Math.min(newRemainingToday, limit - entries.length);
    const fresh = newTake > 0 ? await newCards(newTake) : [];
    return {
      entries: [...entries, ...fresh.map((card) => ({ card, progress: null }))],
      dueCount,
      newRemainingToday,
    };
  }

  /**
   * Checks the scope and returns its studied cards, the due ones among them, and its new cards.
   * With a deckId: that deck (must be readable). With a pathId: the decks of that path, new cards in
   * path order. With neither: due cards from any readable deck, new cards from my own decks and decks
   * I've started studying.
   */
  private async resolveScope(
    user: AuthUser,
    { deckId, pathId }: Scope,
  ): Promise<{
    studied: Prisma.CardProgressWhereInput;
    due: Prisma.CardProgressWhereInput;
    newCards: (take: number) => Promise<CardWithDeck[]>;
  }> {
    if (deckId && pathId) {
      throw new BadRequestException({
        code: 'STUDY_SCOPE_CONFLICT',
        message: 'Send either deckId or pathId, not both',
      });
    }
    if (deckId) await this.decks.findReadable(user, deckId);
    if (pathId) await this.checkPath(pathId);

    const studied: Prisma.CardProgressWhereInput = {
      userId: user.id,
      state: { not: 'NEW' },
      card: deckId
        ? { deckId }
        : {
            deck: {
              ...readableDeck(user.id),
              pathItems: pathId ? { some: { pathId } } : undefined,
            },
          },
    };
    return {
      studied,
      due: { ...studied, due: { lte: new Date() } },
      newCards: (take) =>
        pathId
          ? this.newPathCards(user, pathId, take)
          : this.prisma.card.findMany({
              where: {
                progress: { none: { userId: user.id } },
                ...(deckId ? { deckId } : { deck: studiedDeck(user.id) }),
              },
              include: { deck: true },
              orderBy: [{ deck: { createdAt: 'asc' } }, { position: 'asc' }],
              take,
            }),
    };
  }

  private async checkPath(pathId: string): Promise<void> {
    const path = await this.prisma.learningPath.findFirst({
      where: { id: pathId, isSystem: true },
      select: { id: true },
    });
    if (!path) throw pathNotFound();
  }

  /** Cards of the path never studied, deck by deck in path order, which Prisma can't sort by. */
  private async newPathCards(
    user: AuthUser,
    pathId: string,
    take: number,
  ): Promise<CardWithDeck[]> {
    const items = await this.prisma.pathItem.findMany({
      where: { pathId, deck: readableDeck(user.id) },
      orderBy: [{ position: 'asc' }, { deckId: 'asc' }],
      select: { deckId: true },
    });
    const cards: CardWithDeck[] = [];
    for (const { deckId } of items) {
      if (cards.length >= take) break;
      const found = await this.prisma.card.findMany({
        where: { deckId, progress: { none: { userId: user.id } } },
        include: { deck: true },
        orderBy: { position: 'asc' },
        take: take - cards.length,
      });
      cards.push(...found);
    }
    return cards;
  }

  private async newRemainingToday(user: AuthUser): Promise<number> {
    const profile = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { dailyNewLimit: true, timezone: true },
    });
    if (!profile) return 0;
    const introducedToday = await this.prisma.reviewLog.count({
      where: {
        userId: user.id,
        prevState: 'NEW',
        reviewedAt: { gte: startOfDayInTimeZone(new Date(), profile.timezone) },
      },
    });
    return Math.max(profile.dailyNewLimit - introducedToday, 0);
  }

  /** A random sample of definitions per deck, used as wrong options. */
  private async distractorPools(
    entries: QueueEntry[],
  ): Promise<Map<string, string[]>> {
    const deckIds = [...new Set(entries.map(({ card }) => card.deckId))];
    const pools = await Promise.all(
      deckIds.map(async (id) => {
        const rows = await this.prisma.$queryRaw<{ definition: string }[]>`
          SELECT definition FROM "Card" WHERE "deckId" = ${id}::uuid ORDER BY random() LIMIT 50`;
        return [id, rows.map((row) => row.definition)] as const;
      }),
    );
    return new Map(pools);
  }
}

function sessionCompleted() {
  return new ConflictException({
    code: 'STUDY_SESSION_COMPLETED',
    message: 'This study session is already completed',
  });
}

function hintLimit() {
  return new ConflictException({
    code: 'STUDY_HINT_LIMIT',
    message: 'No hints left for this question',
  });
}

/** Shared lock: the session can't be completed until this transaction ends. */
async function lockOpenSession(
  tx: Prisma.TransactionClient,
  sessionId: string,
): Promise<void> {
  const open = await tx.$queryRaw<unknown[]>`
    SELECT id FROM "StudySession"
    WHERE id = ${sessionId}::uuid AND "completedAt" IS NULL FOR SHARE`;
  if (open.length === 0) throw sessionCompleted();
}

/** Free practice leaves the schedule of studied cards alone until they are due. */
function keepsSchedule(
  isPractice: boolean,
  progress: CardProgress | null,
  now: Date,
): boolean {
  return (
    isPractice &&
    progress !== null &&
    progress.state !== 'NEW' &&
    progress.due > now
  );
}

function typedAnswerShape(term: string) {
  return {
    answerLength: [...term].length,
    pattern: letterHint(term),
    maxHints: maxLetterHints(term),
  };
}

function gradeAnswer(card: Card, dto: SubmitAnswerDto) {
  if (dto.mode === 'FLIP') {
    if (!dto.rating) {
      throw new BadRequestException({
        code: 'STUDY_RATING_REQUIRED',
        message: 'rating is required for FLIP',
      });
    }
    return {
      expected: card.definition,
      graded: { correct: dto.rating !== 'AGAIN', rating: dto.rating },
    };
  }

  if (dto.answer === undefined) {
    throw new BadRequestException({
      code: 'STUDY_ANSWER_REQUIRED',
      message: `answer is required for ${dto.mode}`,
    });
  }
  return TYPED_MODES.includes(dto.mode)
    ? { expected: card.term, graded: gradeTyped(dto.answer, card.term) }
    : {
        expected: card.definition,
        graded: gradeChoice(dto.answer, card.definition, dto.durationMs),
      };
}

/** The correct definition plus up to 3 different ones, shuffled. */
function buildChoices(correct: string, pool: string[]): string[] {
  const seen = new Set([normalizeAnswer(correct)]);
  const wrong: string[] = [];
  for (const option of shuffle(pool)) {
    const key = normalizeAnswer(option);
    if (seen.has(key)) continue;
    seen.add(key);
    wrong.push(option);
    if (wrong.length === MULTIPLE_CHOICE_OPTIONS - 1) break;
  }
  return shuffle([correct, ...wrong]);
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
