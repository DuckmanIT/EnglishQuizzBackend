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
import type { SessionMode, StudyMode } from '../generated/prisma/enums.js';
import { pathNotFound } from '../paths/paths.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  gradeChoice,
  gradeExact,
  gradeSentence,
  gradeSpoken,
  gradeTyped,
  normalizeAnswer,
  type GradedAnswer,
} from './answer-check.js';
import { startOfDayInTimeZone } from './day.js';
import { readableDeck, studiedDeck } from './deck-scope.js';
import type {
  AnswerResultDto,
  CreateSessionDto,
  HintDto,
  LeftOutDto,
  RequestHintDto,
  SessionQuestionDto,
  StudyQueueDto,
  StudyQueueQueryDto,
  StudySessionDto,
  StudySummaryDto,
  SubmitAnswerDto,
} from './dto/study.dto.js';
import {
  letterHint,
  lettersOf,
  maxLetterHints,
  maxWordHints,
  wordHint,
} from './hints.js';
import { Scheduler } from './scheduler.js';
import {
  answerPoints,
  comboAfter,
  firstAnswers,
  fitsMode,
  HINT_MODES,
  NO_RECALL_MODES,
  queueLeftOut,
  questionModes,
  SCORED_MODES,
  SPECIAL_MODES,
} from './session-rules.js';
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
  leftOut: LeftOutDto;
}

/** What to study: one deck, one learning path, or (neither) everything the user studies. */
interface Scope {
  deckId?: string;
  pathId?: string;
  mode?: SessionMode;
}

/** A session's cards, with the scope to store on it. */
interface Selection extends Scope {
  entries: QueueEntry[];
  isPractice: boolean;
  /** null for a replay. */
  leftOut: LeftOutDto | null;
}

const MULTIPLE_CHOICE_OPTIONS = 4;
const DEFAULT_SESSION_LIMIT = 20;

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
    const { entries, isPractice, deckId, pathId, leftOut } =
      await this.selectCards(user, dto);
    const now = new Date();
    const modes = questionModes(
      dto.mode,
      entries.map(({ progress }) => ({ isNew: !progress })),
    );
    const distractors = await this.distractorPools(
      entries.filter(
        (_, i) => modes[i] === 'MULTIPLE_CHOICE' || modes[i] === 'QUICK_CHOICE',
      ),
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
          // Never on the definition side: the sentence holds the answer.
          context: card.context ?? undefined,
        };
        const definitionPrompt = {
          text: card.definition,
          imageUrl: card.imageUrl ?? undefined,
        };
        switch (mode) {
          case 'FLIP':
            return {
              ...base,
              prompt: termPrompt,
              card: toCardDto(card),
              previews: keepsSchedule(mode, isPractice, progress, now)
                ? undefined
                : this.scheduler.preview(
                    progress ?? this.scheduler.initial(now),
                    now,
                  ),
            };
          case 'MULTIPLE_CHOICE':
          case 'QUICK_CHOICE':
            return {
              ...base,
              prompt: termPrompt,
              choices: buildChoices(
                card.definition,
                distractors.get(card.deckId) ?? [],
              ),
            };
          case 'MATCH':
          case 'PRONUNCIATION':
            return { ...base, prompt: termPrompt };
          case 'TYPE_ANSWER':
            return {
              ...base,
              prompt: definitionPrompt,
              ...typedAnswerShape(card.term),
            };
          case 'RHYTHM_TYPE':
            return { ...base, prompt: definitionPrompt, card: toCardDto(card) };
          case 'WORD_BUILD':
            return {
              ...base,
              prompt: definitionPrompt,
              letters: shuffle(lettersOf(card.term)),
              pattern: letterHint(card.term),
            };
          case 'TRANSLATE':
            return {
              ...base,
              prompt: { text: card.exampleTrans ?? '' },
              keyword: card.term,
              maxHints: maxWordHints(card.example ?? ''),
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
      leftOut,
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

    const result = await this.prisma.$transaction(async (tx) => {
      let hinted = false;
      let points: number | null = null;
      if (session) {
        await lockOpenSession(tx, session.id);
        hinted =
          HINT_MODES.includes(dto.mode) &&
          (await tx.studyHint.count({
            where: { sessionId: session.id, cardId: card.id },
          })) > 0;
        if (SCORED_MODES.includes(session.mode)) {
          const earlier = firstAnswers(
            await tx.reviewLog.findMany({
              where: { sessionId: session.id },
              select: { cardId: true, correct: true },
              orderBy: { reviewedAt: 'asc' },
            }),
          );
          points = earlier.has(card.id)
            ? 0
            : answerPoints(
                graded.correct,
                dto.durationMs,
                comboAfter([...earlier.values()]),
              );
        }
      }

      const key = { userId_cardId: { userId: user.id, cardId: card.id } };
      const progress = await tx.cardProgress.findUnique({ where: key });
      const current = progress ?? this.scheduler.initial(now);
      const weakProof =
        hinted ||
        (NO_RECALL_MODES.includes(dto.mode) && current.state === 'NEW');
      const rating = weakProof && graded.correct ? 'HARD' : graded.rating;
      const rescheduled = !keepsSchedule(
        dto.mode,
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
          points,
          reviewedAt: now,
        },
      });
      const { state, due, scheduledDays } = next;
      return { rating, points, rescheduled, state, due, scheduledDays };
    });

    return {
      correct: graded.correct,
      expected,
      distance: graded.distance,
      ...result,
      card: toCardDto(card),
    };
  }

  /** Reveals one more letter (or word, for a sentence), and remembers it for the rating. */
  async hint(user: AuthUser, dto: RequestHintDto): Promise<HintDto> {
    const session = await this.openSession(
      user,
      dto.sessionId,
      dto.cardId,
      HINT_MODES,
    );
    const { term, example } = await this.findCard(user, dto.cardId);
    const isSentence = session.mode === 'TRANSLATE';
    const answer = isSentence ? (example ?? '') : term;
    const max = isSentence ? maxWordHints(answer) : maxLetterHints(answer);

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
    const hint = isSentence ? wordHint(answer, used) : letterHint(answer, used);
    return { hint, used, remaining: max - used };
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
    modes: SessionMode[],
  ): Promise<StudySession> {
    const session = await this.prisma.studySession.findFirst({
      where: { id: sessionId, userId: user.id },
    });
    if (!session) throw sessionNotFound();
    const allowed =
      session.mode === 'MIXED'
        ? modes.some((mode) => !SPECIAL_MODES.includes(mode))
        : modes.includes(session.mode);
    if (!session.cardIds.includes(cardId) || !allowed) {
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
      return this.replayedCards(user, replayOf, dto.mode);
    }
    const take = limit ?? DEFAULT_SESSION_LIMIT;
    const all =
      (pool ?? (SPECIAL_MODES.includes(dto.mode) ? 'ALL' : 'QUEUE')) === 'ALL';
    const { entries, leftOut } = all
      ? await this.buildPracticeQueue(user, dto, take)
      : await this.buildQueue(user, dto, take);
    // Due cards stay due in the no-recall modes, so the daily coin limit must apply to them too.
    const isPractice = all || NO_RECALL_MODES.includes(dto.mode);
    return { entries, isPractice, deckId, pathId, leftOut };
  }

  /**
   * The cards of an older session, in the same order, without those gone, no longer readable or
   * unfit for the mode.
   */
  private async replayedCards(
    user: AuthUser,
    sessionId: string,
    mode: SessionMode,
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
      if (!found || !fitsMode(mode, found)) return [];
      const { progress, ...card } = found;
      return [{ card, progress: progress[0] ?? null }];
    });
    return {
      entries,
      isPractice: true,
      leftOut: null,
      deckId: session.deckId ?? undefined,
      pathId: session.pathId ?? undefined,
    };
  }

  /** Every card in scope: due ones, then the other studied ones at random, then new ones, no daily limit. */
  private async buildPracticeQueue(
    user: AuthUser,
    scope: Scope,
    limit: number,
  ): Promise<{ entries: QueueEntry[]; leftOut: LeftOutDto }> {
    const { due, newCards, newCount, studied } = await this.resolveScope(
      user,
      scope,
    );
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
    const [studiedCount, newTotal] = await Promise.all([
      this.prisma.cardProgress.count({ where: studied }),
      newCount(),
    ]);
    const left = Math.max(studiedCount + newTotal - entries.length, 0);
    return {
      entries,
      leftOut: { total: left, notDue: 0, dailyNewLimit: 0, sessionLimit: left },
    };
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
    const { due, newCards, newCount, studied } = await this.resolveScope(
      user,
      scope,
    );
    const [entries, dueCount, newRemainingToday, studiedCount, newTotal] =
      await Promise.all([
        this.progressEntries({
          where: due,
          orderBy: { due: 'asc' },
          take: limit,
        }),
        this.prisma.cardProgress.count({ where: due }),
        this.newRemainingToday(user),
        this.prisma.cardProgress.count({ where: studied }),
        newCount(),
      ]);
    const newTake = Math.min(newRemainingToday, limit - entries.length);
    const fresh = newTake > 0 ? await newCards(newTake) : [];
    return {
      entries: [...entries, ...fresh.map((card) => ({ card, progress: null }))],
      dueCount,
      newRemainingToday,
      leftOut: queueLeftOut({
        dueCount,
        dueTaken: entries.length,
        studiedCount,
        newTotal,
        newTaken: fresh.length,
        newRemainingToday,
      }),
    };
  }

  /**
   * Checks the scope and returns its studied cards, the due ones among them, and its new cards.
   * With a deckId: that deck (must be readable). With a pathId: the decks of that path, new cards in
   * path order. With neither: due cards from any readable deck, new cards from my own decks and decks
   * I've started studying. With a mode: only cards that fit it.
   */
  private async resolveScope(
    user: AuthUser,
    { deckId, pathId, mode }: Scope,
  ): Promise<{
    studied: Prisma.CardProgressWhereInput;
    due: Prisma.CardProgressWhereInput;
    newCards: (take: number) => Promise<CardWithDeck[]>;
    newCount: () => Promise<number>;
  }> {
    if (deckId && pathId) {
      throw new BadRequestException({
        code: 'STUDY_SCOPE_CONFLICT',
        message: 'Send either deckId or pathId, not both',
      });
    }
    if (deckId) await this.decks.findReadable(user, deckId);
    if (pathId) await this.checkPath(pathId);

    const inScope: Prisma.CardWhereInput = deckId
      ? { deckId }
      : {
          deck: {
            ...readableDeck(user.id),
            pathItems: pathId ? { some: { pathId } } : undefined,
          },
        };
    const fits = await this.modeFilter(
      mode,
      deckId || pathId ? inScope : { deck: studiedDeck(user.id) },
    );
    const studied: Prisma.CardProgressWhereInput = {
      userId: user.id,
      state: { not: 'NEW' },
      card: { ...inScope, ...fits },
    };
    const fresh: Prisma.CardWhereInput = {
      progress: { none: { userId: user.id } },
      ...(pathId
        ? inScope
        : deckId
          ? { deckId }
          : { deck: studiedDeck(user.id) }),
      ...fits,
    };
    return {
      studied,
      due: { ...studied, due: { lte: new Date() } },
      newCards: (take) =>
        pathId
          ? this.newPathCards(user, pathId, take, fits)
          : this.prisma.card.findMany({
              where: fresh,
              include: { deck: true },
              orderBy: [{ deck: { createdAt: 'asc' } }, { position: 'asc' }],
              take,
            }),
      newCount: () => this.prisma.card.count({ where: fresh }),
    };
  }

  /** fitsMode as a database filter, for the cards matching `scope`. */
  private async modeFilter(
    mode: SessionMode | undefined,
    scope: Prisma.CardWhereInput,
  ): Promise<Prisma.CardWhereInput> {
    if (mode === 'TRANSLATE') {
      // NULL <> '' is not true either, so this covers both.
      return { example: { not: '' }, exampleTrans: { not: '' } };
    }
    if (mode !== 'WORD_BUILD') return {};
    // Postgres can't count letters the way lettersOf does; few words are unfit, so exclude those.
    const cards = await this.prisma.card.findMany({
      where: scope,
      select: { id: true, term: true, example: true, exampleTrans: true },
    });
    const unfit = cards.filter((card) => !fitsMode(mode, card));
    return { id: { notIn: unfit.map(({ id }) => id) } };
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
    fits: Prisma.CardWhereInput,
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
        where: { deckId, progress: { none: { userId: user.id } }, ...fits },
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

/** Studied cards keep their schedule in the no-recall modes, and in free practice until they are due. */
function keepsSchedule(
  mode: StudyMode,
  isPractice: boolean,
  progress: CardProgress | null,
  now: Date,
): boolean {
  if (!progress || progress.state === 'NEW') return false;
  return NO_RECALL_MODES.includes(mode) || (isPractice && progress.due > now);
}

function typedAnswerShape(term: string) {
  return {
    answerLength: [...term].length,
    pattern: letterHint(term),
    maxHints: maxLetterHints(term),
  };
}

function gradeAnswer(
  card: Card,
  dto: SubmitAnswerDto,
): { expected: string; graded: GradedAnswer } {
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
  const { answer } = dto;
  const { term, definition } = card;
  switch (dto.mode) {
    case 'TYPE_ANSWER':
    case 'DICTATION':
    case 'RHYTHM_TYPE':
      return { expected: term, graded: gradeTyped(answer, term) };
    case 'WORD_BUILD':
      return { expected: term, graded: gradeExact(answer, term) };
    case 'PRONUNCIATION': {
      const heard = [answer, ...(dto.alternatives ?? [])];
      return { expected: term, graded: gradeSpoken(heard, term) };
    }
    case 'TRANSLATE': {
      const expected = card.example ?? '';
      return { expected, graded: gradeSentence(answer, expected) };
    }
    case 'MULTIPLE_CHOICE':
    case 'MATCH':
      return {
        expected: definition,
        graded: gradeChoice(answer, definition, dto.durationMs),
      };
    case 'QUICK_CHOICE': // a race: being fast is no sign of an easy word
      return { expected: definition, graded: gradeChoice(answer, definition) };
  }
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
