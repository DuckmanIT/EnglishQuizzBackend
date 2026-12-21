import { createHash, randomBytes } from 'node:crypto';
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
  ReviewLog,
  StudySession,
} from '../generated/prisma/client.js';
import type { SessionMode, StudyMode } from '../generated/prisma/enums.js';
import { textSearch } from '../common/search.js';
import { pathNotFound } from '../paths/paths.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  firstMeaning,
  gradeChoice,
  gradeEnglish,
  gradeExact,
  gradeSentenceExact,
  gradeSpoken,
  gradeTyped,
  gradeVietnamese,
  vietnameseAnswers,
  maskExample,
  normalizeAnswer,
  stripPosTag,
  type GradedAnswer,
} from './answer-check.js';
import { newPrefixSalt, PREFIX_CAP, prefixHashes } from './prefix-hashes.js';
import { startOfDayInTimeZone } from './day.js';
import { readableDeck, studiedDeck } from './deck-scope.js';
import type {
  AnswerResultDto,
  CreateSessionDto,
  HintDto,
  LeftOutDto,
  LearnedFilter,
  PracticeBatchDto,
  PracticeCountQueryDto,
  PracticeOrder,
  PromptDto,
  RequestHintDto,
  SessionQuestionDto,
  SrsType,
  StudyQueueDto,
  StudyQueueQueryDto,
  StudySessionDto,
  StudySummaryDto,
  SubmitAnswerDto,
} from './dto/study.dto.js';
import {
  letterHint,
  letterPositions,
  lettersOf,
  maskedHint,
  revealMore,
  sentenceWordCount,
  starPattern,
  TYPED_HINTS,
} from './hints.js';
import { level5Days, loadTally } from './session-tally.js';
import {
  comboAfter,
  firstAnswers,
  answerPoints,
  fitsMode,
  HINT_MODES,
  matchBoards,
  queueLeftOut,
  questionModes,
  SCORED_MODES,
  SPECIAL_MODES,
  srsQuestionTypes,
} from './session-rules.js';
import {
  dueSql,
  dueWhere,
  isDue,
  legacySchedule,
  levelAfter,
  nextReviewAt,
  SRS_NO_HINT_LEVEL,
} from './srs.js';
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
  practice?: PracticeBatchDto;
  /** The order is kept: MATCH boards are cut from it without shuffling. */
  replay?: boolean;
}

/** What createSrsSession passes to the shared session builder. */
interface SrsPlan {
  types: SrsType[];
  modes: StudyMode[];
  allCards: boolean;
}

export interface SrsSessionRequest {
  deckId?: string;
  level?: number;
  q?: string;
  limit?: number;
  stepTypes?: SrsType[];
}

const MULTIPLE_CHOICE_OPTIONS = 4;
const DEFAULT_SESSION_LIMIT = 20;

@Injectable()
export class StudyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly decks: DecksService,
  ) {}

  async queue(
    user: AuthUser,
    query: StudyQueueQueryDto,
  ): Promise<StudyQueueDto> {
    const [queue, cycle] = await Promise.all([
      this.buildQueue(user, query, query.limit),
      level5Days(this.prisma, user.id),
    ]);
    return {
      items: queue.entries.map(({ card, progress }) => {
        const { state, due } = legacySchedule(progress, cycle);
        return {
          card: toCardDto(card),
          state,
          due,
          isNew: !progress,
          srsLevel: progress?.srsLevel ?? null,
          nextReviewAt: progress?.nextReviewAt ?? null,
        };
      }),
      dueCount: queue.dueCount,
      newRemainingToday: queue.newRemainingToday,
    };
  }

  async createSession(
    user: AuthUser,
    dto: CreateSessionDto,
  ): Promise<StudySessionDto> {
    const selection = await this.selectCards(user, dto);
    const modes = questionModes(
      dto.mode,
      selection.entries.map(({ progress }) => ({ isNew: !progress })),
    );
    return this.startSession(user, dto.mode, selection, modes);
  }

  /** An SRS review: due words only, each with the question type of its level. */
  async createSrsSession(
    user: AuthUser,
    request: SrsSessionRequest,
  ): Promise<StudySessionDto> {
    const scope = await this.srsScope(user, request.deckId);
    const rows = await this.prisma.cardProgress.findMany({
      where: {
        userId: user.id,
        ...dueWhere(new Date()),
        srsLevel: request.level,
        card: {
          AND: [
            scope,
            request.q ? textSearch(request.q, ['term', 'definition']) : {},
          ],
        },
      },
      include: { card: { include: { deck: true } } },
      orderBy: [{ nextReviewAt: 'asc' }, { cardId: 'asc' }],
      take: request.limit ?? DEFAULT_SESSION_LIMIT,
    });
    const entries = rows.map(({ card, ...progress }) => ({ card, progress }));
    const plan = srsQuestionTypes(
      entries.map(({ card, progress }) => ({
        srsLevel: progress.srsLevel,
        hasContext: !!card.context,
      })),
      request.stepTypes,
    );
    return this.startSession(
      user,
      plan.allCards ? 'FLIP' : 'MIXED',
      { entries, isPractice: false, leftOut: null, deckId: request.deckId },
      plan.modes,
      plan,
    );
  }

  /** Decks of the SRS pages: one readable deck, or my decks and decks I study. */
  async srsScope(
    user: AuthUser,
    deckId?: string,
  ): Promise<Prisma.CardWhereInput> {
    if (!deckId) return { deck: studiedDeck(user.id) };
    await this.decks.findReadable(user, deckId);
    return { deckId };
  }

  private async startSession(
    user: AuthUser,
    sessionMode: SessionMode,
    selection: Selection,
    modes: StudyMode[],
    srs?: SrsPlan,
  ): Promise<StudySessionDto> {
    let { entries } = selection;
    let boards: QueueEntry[][] | undefined;
    if (sessionMode === 'MATCH') {
      const ordered = selection.replay ? entries : shuffle(entries);
      boards = matchBoards(
        ordered.map((entry) => ({
          ...entry,
          term: entry.card.term,
          definition: entry.card.definition,
        })),
      );
      entries = boards.flat();
    }
    const distractors = await this.distractorPools(
      entries.filter(
        (_, i) => modes[i] === 'MULTIPLE_CHOICE' || modes[i] === 'QUICK_CHOICE',
      ),
    );
    const questions = entries.map((entry, i) =>
      this.question(entry, modes[i], distractors, srs?.types[i]),
    );

    const session = questions.length
      ? await this.prisma.studySession.create({
          data: {
            userId: user.id,
            deckId: selection.deckId,
            pathId: selection.pathId,
            mode: sessionMode,
            isPractice: selection.isPractice,
            isSrs: !!srs,
            cardIds: questions.map(({ cardId }) => cardId),
          },
          select: { id: true },
        })
      : null;

    return {
      id: session?.id ?? null,
      mode: sessionMode,
      isPractice: selection.isPractice,
      isSrs: !!srs,
      questions,
      matchChoices:
        sessionMode === 'MATCH'
          ? shuffle(entries.map(({ card }) => card.definition))
          : undefined,
      matchBoards: boards?.map((board) =>
        shuffle(board.map(({ card }) => card.definition)),
      ),
      practice: selection.practice,
      leftOut: selection.leftOut,
    };
  }

  private question(
    { card, progress }: QueueEntry,
    mode: StudyMode,
    distractors: Map<string, string[]>,
    srsType?: SrsType,
  ): SessionQuestionDto {
    const term = stripPosTag(card.term);
    const noHints =
      srsType !== undefined && (progress?.srsLevel ?? 0) >= SRS_NO_HINT_LEVEL;
    const typedHints = (answer: string) =>
      noHints || letterPositions(answer).length === 0 ? 0 : TYPED_HINTS;
    const base = {
      mode,
      cardId: card.id,
      deckId: card.deckId,
      isNew: !progress,
      partOfSpeech: card.partOfSpeech,
      exampleMasked: card.example ? maskExample(card.example, card.term) : null,
      exampleTrans: card.exampleTrans,
      srsLevel: progress?.srsLevel ?? null,
      srsType,
    };
    const termPrompt: PromptDto = {
      text: card.term,
      phonetic: card.phonetic ?? undefined,
      audioUrl: card.audioUrl ?? undefined,
      lang: card.deck.frontLang,
      // Never on the definition side: the sentence holds the answer.
      context: card.context ?? undefined,
    };
    // Typed answers: what is typed can be checked as a prefix, without the answer itself.
    const prefixes = (answers: string[], reverse?: string[]) => {
      const salt = newPrefixSalt();
      return {
        prefixSalt: salt,
        prefixCap: PREFIX_CAP,
        prefixHashes: prefixHashes(answers, salt),
        ...(reverse && { prefixHashesReverse: prefixHashes(reverse, salt) }),
      };
    };
    const definitionPrompt: PromptDto = {
      text: card.definition,
      imageUrl: card.imageUrl ?? undefined,
    };
    switch (mode) {
      case 'FLIP':
        return { ...base, prompt: termPrompt, card: toCardDto(card) };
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
      case 'TYPE_ANSWER': {
        const meaning = firstMeaning(card.definition);
        return {
          ...base,
          prompt: definitionPrompt,
          answerLength: [...term].length,
          pattern: letterHint(term),
          maxHints: typedHints(term),
          promptReverse: termPrompt,
          patternReverse: letterHint(meaning),
          ...prefixes([term], vietnameseAnswers(card.definition)),
        };
      }
      case 'RHYTHM_TYPE':
        return { ...base, prompt: definitionPrompt, card: toCardDto(card) };
      case 'WORD_BUILD':
        return {
          ...base,
          prompt: definitionPrompt,
          letters: shuffle(lettersOf(card.term)),
          pattern: letterHint(card.term),
        };
      case 'TRANSLATE': {
        const example = card.example ?? '';
        return {
          ...base,
          prompt: { text: card.exampleTrans ?? '' },
          keyword: card.term,
          pattern: starPattern(example),
          maxHints: Math.min(TYPED_HINTS, sentenceWordCount(example)),
          promptReverse: { text: example, lang: card.deck.frontLang },
          patternReverse: starPattern(card.exampleTrans ?? ''),
          ...prefixes([example], [card.exampleTrans ?? '']),
        };
      }
      case 'DICTATION':
        return {
          ...base,
          prompt: {
            text: card.definition, // shown as a hint
            audioUrl: card.audioUrl ?? undefined,
            speakText: card.audioUrl ? undefined : card.term,
            lang: card.deck.frontLang,
            // Holds the answer in English: the frontend blanks the term out.
            context: card.context ?? undefined,
          },
          answerLength: [...term].length,
          pattern: letterHint(term),
          maxHints: typedHints(term),
          ...prefixes([term]),
        };
    }
  }

  async submitAnswer(
    user: AuthUser,
    dto: SubmitAnswerDto,
  ): Promise<AnswerResultDto> {
    const card = await this.findCard(user, dto.cardId);
    const session = dto.sessionId
      ? await this.openSession(user, dto.sessionId, dto.cardId, [dto.mode])
      : null;
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const cycle = await level5Days(tx, user.id);
      let hintsUsed = dto.hintsUsed ?? 0;
      let points: number | null = null;
      let decidedBefore = false;
      if (session) {
        await lockOpenSession(tx, session.id);
        if (HINT_MODES.includes(dto.mode)) {
          const given = await tx.studyHint.findUnique({
            where: {
              sessionId_cardId: { sessionId: session.id, cardId: card.id },
            },
            select: { count: true },
          });
          hintsUsed = Math.max(hintsUsed, given?.count ?? 0);
        }
        decidedBefore = (await loadTally(tx, session.id)).cards.has(card.id);
      }
      hintsUsed = Math.min(hintsUsed, TYPED_HINTS);

      const key = { userId_cardId: { userId: user.id, cardId: card.id } };
      const progress = await tx.cardProgress.findUnique({ where: key });
      const srsReview = !!session?.isSrs && !decidedBefore;
      const { expected, graded } = gradeAnswer(card, dto, {
        srsReview,
        level: progress?.srsLevel ?? 0,
      });

      if (session && SCORED_MODES.includes(session.mode)) {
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

      // A MATCH pair answered wrong can be tried again, so it doesn't move the level.
      const settles =
        dto.mode !== 'MATCH' || graded.correct || dto.answer === '';
      let after = progress;
      let srsLevelBefore: number | null = null;
      if (srsReview && settles) {
        srsLevelBefore = progress?.srsLevel ?? 0;
        const level =
          dto.mode === 'FLIP' && dto.srsLevel !== undefined
            ? dto.srsLevel
            : levelAfter(srsLevelBefore, graded.correct);
        const srs = {
          srsLevel: level,
          srsLevelAt: now,
          nextReviewAt: nextReviewAt(level, now, cycle),
          lastReview: now,
        };
        after = await tx.cardProgress.upsert({
          where: key,
          create: { userId: user.id, cardId: card.id, ...srs, reps: 1 },
          update: {
            ...srs,
            reps: { increment: 1 },
            lapses: graded.correct ? undefined : { increment: 1 },
          },
        });
      } else if (!progress) {
        // Practice never moves the level; it only brings new words into the SRS.
        after = await tx.cardProgress.create({
          data: {
            userId: user.id,
            cardId: card.id,
            srsLevel: 0,
            srsLevelAt: now,
            nextReviewAt: now,
            lastReview: now,
            reps: 1,
          },
        });
      }

      const log = await tx.reviewLog.create({
        data: {
          userId: user.id,
          cardId: card.id,
          sessionId: dto.sessionId,
          mode: dto.mode,
          prevState: legacySchedule(progress, cycle).state,
          rating: graded.correct ? 'GOOD' : 'AGAIN',
          correct: graded.correct,
          answer: dto.answer,
          durationMs: dto.durationMs,
          points,
          hintsUsed,
          srsLevelBefore,
          reviewedAt: now,
        },
      });
      const tally = session ? await loadTally(tx, session.id) : null;
      return answerResult({
        log,
        card,
        progress: after,
        previousLevel: progress?.srsLevel ?? null,
        tally,
        expected,
        distance: graded.distance,
        cycle,
        now,
      });
    });
  }

  /** "I was right" / "count it wrong": changes the answer, its coins and, in an SRS review, the level. */
  async correctAnswer(
    user: AuthUser,
    answerId: string,
    correct: boolean,
  ): Promise<AnswerResultDto> {
    const found = await this.prisma.reviewLog.findFirst({
      where: { id: answerId, userId: user.id, sessionId: { not: null } },
      include: { card: { include: { deck: true } }, session: true },
    });
    if (!found?.session || !canRead(user, found.card.deck)) {
      throw answerNotFound();
    }
    const { card, session } = found;
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      await lockOpenSession(tx, session.id);
      const cycle = await level5Days(tx, user.id);
      const log = await tx.reviewLog.update({
        where: { id: answerId },
        data: { correct, rating: correct ? 'GOOD' : 'AGAIN' },
      });
      const key = { userId_cardId: { userId: user.id, cardId: card.id } };
      let progress = await tx.cardProgress.findUnique({ where: key });
      if (session.isSrs && log.srsLevelBefore !== null && progress) {
        const level = levelAfter(log.srsLevelBefore, correct);
        progress = await tx.cardProgress.update({
          where: key,
          data: {
            srsLevel: level,
            srsLevelAt: now,
            nextReviewAt: nextReviewAt(level, now, cycle),
          },
        });
      }
      return answerResult({
        log,
        card,
        progress,
        previousLevel: log.srsLevelBefore,
        tally: await loadTally(tx, session.id),
        expected: expectedOf(card, log.mode),
        distance: undefined,
        cycle,
        now,
      });
    });
  }

  /** A MATCH timer ran out: a wrong move tied to no word, which only breaks the coin streak. */
  async matchMiss(
    user: AuthUser,
    sessionId: string,
  ): Promise<{ streak: number; sessionCoins: number }> {
    const session = await this.prisma.studySession.findFirst({
      where: { id: sessionId, userId: user.id },
    });
    if (!session) throw sessionNotFound();
    if (session.mode !== 'MATCH') throw sessionMismatch();
    return this.prisma.$transaction(async (tx) => {
      await lockOpenSession(tx, session.id);
      await tx.studyMiss.create({ data: { sessionId } });
      const tally = await loadTally(tx, sessionId);
      return { streak: tally.streak, sessionCoins: tally.coins };
    });
  }

  /**
   * Reveals more of the answer and remembers it. Words: letters at random places, 1, then 2, then half.
   * Sentences: the next whole word.
   */
  async hint(user: AuthUser, dto: RequestHintDto): Promise<HintDto> {
    const session = await this.openSession(
      user,
      dto.sessionId,
      dto.cardId,
      HINT_MODES,
    );
    const card = await this.findCard(user, dto.cardId);
    const reverse = dto.direction === 'EN_VI';
    const isSentence = session.mode === 'TRANSLATE';
    const answer = isSentence
      ? ((reverse ? card.exampleTrans : card.example) ?? '')
      : reverse && session.mode !== 'DICTATION'
        ? firstMeaning(card.definition)
        : stripPosTag(card.term);
    const max = isSentence
      ? Math.min(TYPED_HINTS, sentenceWordCount(answer))
      : letterPositions(answer).length > 0
        ? TYPED_HINTS
        : 0;

    return this.prisma.$transaction(async (tx) => {
      await lockOpenSession(tx, session.id);
      if (max === 0) throw hintLimit();
      if (session.isSrs) {
        const progress = await tx.cardProgress.findUnique({
          where: { userId_cardId: { userId: user.id, cardId: card.id } },
          select: { srsLevel: true },
        });
        if ((progress?.srsLevel ?? 0) >= SRS_NO_HINT_LEVEL) throw hintLimit();
      }
      await tx.$executeRaw`
        INSERT INTO "StudyHint" ("sessionId", "cardId", count, positions)
        VALUES (${session.id}::uuid, ${card.id}::uuid, 0, ARRAY[]::INTEGER[])
        ON CONFLICT ("sessionId", "cardId") DO NOTHING`;
      // Locks the row, so hints asked for together are counted one after the other.
      const [row] = await tx.$queryRaw<
        { count: number; positions: number[] | null }[]
      >`
        SELECT count, positions FROM "StudyHint"
        WHERE "sessionId" = ${session.id}::uuid AND "cardId" = ${card.id}::uuid
        FOR UPDATE`;
      const used = row.count + 1;
      if (used > max) throw hintLimit();
      const positions = isSentence
        ? []
        : revealMore(answer, row.positions ?? [], used);
      await tx.studyHint.update({
        where: {
          sessionId_cardId: { sessionId: session.id, cardId: card.id },
        },
        data: { count: used, positions },
      });
      const hint = isSentence
        ? starPattern(answer, used)
        : maskedHint(answer, positions);
      return { hint, used, remaining: max - used };
    });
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
    if (!session.cardIds.includes(cardId) || !allowed) throw sessionMismatch();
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
        COUNT(cp."cardId") FILTER (WHERE ${dueSql('cp', new Date())}) AS "dueCount",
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

  /** "N words ready" of the practice page. */
  async practiceCount(
    user: AuthUser,
    query: PracticeCountQueryDto,
  ): Promise<{ total: number }> {
    const candidates = await this.practiceCandidates(user, {
      deckIds: query.deckIds,
      learned: query.learned ?? 'UNLEARNED',
      mode: query.mode,
      order: 'SEQUENTIAL',
      seed: '',
    });
    return { total: candidates.length };
  }

  private async selectCards(
    user: AuthUser,
    dto: CreateSessionDto,
  ): Promise<Selection> {
    const { deckId, pathId, pool, replayOf, limit } = dto;
    const practiceOnly =
      dto.deckIds ?? dto.learned ?? dto.order ?? dto.seed ?? dto.after;
    if (dto.wrongOnly && !replayOf) {
      throw scopeConflict('wrongOnly needs replayOf');
    }
    if (replayOf) {
      if (deckId ?? pathId ?? pool ?? limit ?? practiceOnly) {
        throw scopeConflict(
          'replayOf cannot be combined with deckId, pathId, pool, limit or the practice filters',
        );
      }
      return this.replayedCards(user, replayOf, dto.mode, !!dto.wrongOnly);
    }
    const take = limit ?? DEFAULT_SESSION_LIMIT;
    const chosen = pool ?? (SPECIAL_MODES.includes(dto.mode) ? 'ALL' : 'QUEUE');
    if (chosen === 'PRACTICE') {
      if (deckId ?? pathId) {
        throw scopeConflict(
          'pool PRACTICE takes deckIds, not deckId or pathId',
        );
      }
      return this.practiceBatch(user, dto, take);
    }
    if (practiceOnly) {
      throw scopeConflict(
        'deckIds, learned, order, seed and after need pool PRACTICE',
      );
    }
    const { entries, leftOut } =
      chosen === 'ALL'
        ? await this.buildPracticeQueue(user, dto, take)
        : await this.buildQueue(user, dto, take);
    return { entries, isPractice: chosen === 'ALL', deckId, pathId, leftOut };
  }

  /** One batch of the practice page: decks, learned filter, order, and a cursor for the next one. */
  private async practiceBatch(
    user: AuthUser,
    dto: CreateSessionDto,
    limit: number,
  ): Promise<Selection> {
    const order = dto.order ?? 'RANDOM';
    const seed = dto.seed ?? randomBytes(6).toString('hex');
    const candidates = await this.practiceCandidates(user, {
      deckIds: dto.deckIds,
      learned: dto.learned ?? 'UNLEARNED',
      mode: dto.mode,
      order,
      seed,
    });
    const rest = dto.after
      ? candidates.filter(({ key }) => key > dto.after!)
      : candidates;
    const picked = rest.slice(0, limit);
    const ids = picked.map(({ id }) => id);
    const [cards, progress] = await Promise.all([
      this.prisma.card.findMany({
        where: { id: { in: ids } },
        include: { deck: true },
      }),
      this.prisma.cardProgress.findMany({
        where: { userId: user.id, cardId: { in: ids } },
      }),
    ]);
    const cardById = new Map(cards.map((card) => [card.id, card]));
    const progressById = new Map(progress.map((p) => [p.cardId, p]));
    const entries = ids.flatMap((id) => {
      const card = cardById.get(id);
      return card ? [{ card, progress: progressById.get(id) ?? null }] : [];
    });
    const sessionLimit = candidates.length - entries.length;
    return {
      entries,
      isPractice: true,
      deckId: dto.deckIds?.length === 1 ? dto.deckIds[0] : undefined,
      leftOut: {
        total: sessionLimit,
        notDue: 0,
        dailyNewLimit: 0,
        sessionLimit,
      },
      practice: {
        seed,
        nextCursor:
          rest.length > picked.length ? (picked.at(-1)?.key ?? null) : null,
        total: candidates.length,
      },
    };
  }

  /**
   * Every card of the practice decks that matches the filter and the mode, sorted by its key: a hash
   * of the seed and the card (RANDOM), or deck order then card order (SEQUENTIAL).
   */
  private async practiceCandidates(
    user: AuthUser,
    options: {
      deckIds?: string[];
      learned: LearnedFilter;
      mode?: SessionMode;
      order: PracticeOrder;
      seed: string;
    },
  ): Promise<{ id: string; key: string }[]> {
    let deckIds = options.deckIds ? [...new Set(options.deckIds)] : undefined;
    if (deckIds) {
      for (const id of deckIds) await this.decks.findReadable(user, id);
    } else {
      const decks = await this.prisma.deck.findMany({
        where: studiedDeck(user.id),
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });
      deckIds = decks.map(({ id }) => id);
    }
    const learned =
      options.learned === 'ALL'
        ? {}
        : options.learned === 'LEARNED'
          ? { learned: { some: { userId: user.id } } }
          : { learned: { none: { userId: user.id } } };
    const cards = await this.prisma.card.findMany({
      where: { deckId: { in: deckIds }, ...learned },
      select: {
        id: true,
        deckId: true,
        position: true,
        term: true,
        example: true,
        exampleTrans: true,
      },
    });
    const deckIndex = new Map(deckIds.map((id, i) => [id, i]));
    const pad = (value: number, width: number) =>
      String(Math.max(value, 0)).padStart(width, '0');
    return cards
      .filter((card) => !options.mode || fitsMode(options.mode, card))
      .map((card) => ({
        id: card.id,
        key:
          options.order === 'RANDOM'
            ? createHash('sha1')
                .update(`${options.seed}:${card.id}`)
                .digest('hex')
            : `${pad(deckIndex.get(card.deckId) ?? 0, 3)}:${pad(card.position, 10)}:${card.id}`,
      }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  /**
   * The cards of an older session, in the same order, without those gone, no longer readable or
   * unfit for the mode; with `wrongOnly`, only those first answered wrong there.
   */
  private async replayedCards(
    user: AuthUser,
    sessionId: string,
    mode: SessionMode,
    wrongOnly: boolean,
  ): Promise<Selection> {
    const session = await this.prisma.studySession.findFirst({
      where: { id: sessionId, userId: user.id },
    });
    if (!session) throw sessionNotFound();
    let ids = session.cardIds;
    if (wrongOnly) {
      const { cards } = await loadTally(this.prisma, session.id);
      ids = ids.filter((id) => cards.get(id) === false);
    }
    const cards = await this.prisma.card.findMany({
      where: { id: { in: ids }, deck: readableDeck(user.id) },
      include: {
        deck: true,
        progress: { where: { userId: user.id } },
      },
    });
    const byId = new Map(cards.map((card) => [card.id, card]));
    const entries = ids.flatMap((id) => {
      const found = byId.get(id);
      if (!found || !fitsMode(mode, found)) return [];
      const { progress, ...card } = found;
      return [{ card, progress: progress[0] ?? null }];
    });
    return {
      entries,
      isPractice: true,
      leftOut: null,
      replay: true,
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
      orderBy: [{ nextReviewAt: 'asc' }, { cardId: 'asc' }],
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
   * Due words (longest due first), then new cards up to the daily new-card allowance.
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
          orderBy: [{ nextReviewAt: 'asc' }, { cardId: 'asc' }],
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
   * Checks the scope and returns its words in the SRS, the due ones among them, and its new cards.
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
      throw scopeConflict('Send either deckId or pathId, not both');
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
      due: { ...studied, ...dueWhere(new Date()) },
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

function sessionMismatch() {
  return new BadRequestException({
    code: 'STUDY_SESSION_MISMATCH',
    message: 'This card or mode does not belong to the study session',
  });
}

function scopeConflict(message: string) {
  return new BadRequestException({ code: 'STUDY_SCOPE_CONFLICT', message });
}

function hintLimit() {
  return new ConflictException({
    code: 'STUDY_HINT_LIMIT',
    message: 'No hints left for this question',
  });
}

function answerNotFound() {
  return new NotFoundException({
    code: 'STUDY_ANSWER_NOT_FOUND',
    message: 'Answer not found',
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

function answerResult({
  log,
  card,
  progress,
  previousLevel,
  tally,
  expected,
  distance,
  cycle,
  now,
}: {
  log: ReviewLog;
  card: CardWithDeck;
  progress: CardProgress | null;
  previousLevel: number | null;
  tally: Awaited<ReturnType<typeof loadTally>> | null;
  expected: string;
  distance: number | undefined;
  cycle: number;
  now: Date;
}): AnswerResultDto {
  const event = tally?.events.get(log.id);
  const legacy = legacySchedule(progress, cycle);
  return {
    answerId: log.id,
    correct: log.correct,
    coins: event?.coins ?? 0,
    streak: event?.streak ?? 0,
    sessionCoins: tally?.coins ?? 0,
    srsLevel: progress?.srsLevel ?? null,
    previousSrsLevel: previousLevel,
    nextReviewAt: progress?.nextReviewAt ?? null,
    isDue: progress ? isDue(progress, now) : false,
    expected,
    distance,
    points: log.points,
    rating: log.correct ? 'GOOD' : 'AGAIN',
    rescheduled: log.srsLevelBefore !== null,
    state: legacy.state,
    due: legacy.due ?? now,
    scheduledDays: legacy.scheduledDays,
    card: toCardDto(card),
  };
}

function expectedOf(card: Card, mode: StudyMode): string {
  switch (mode) {
    case 'TYPE_ANSWER':
    case 'DICTATION':
    case 'RHYTHM_TYPE':
    case 'WORD_BUILD':
    case 'PRONUNCIATION':
      return card.term;
    case 'TRANSLATE':
      return card.example ?? '';
    default:
      return card.definition;
  }
}

function gradeAnswer(
  card: Card,
  dto: SubmitAnswerDto,
  srs: { srsReview: boolean; level: number },
): { expected: string; graded: GradedAnswer } {
  const reverse = dto.direction === 'EN_VI';
  if (dto.mode === 'FLIP') {
    if (srs.srsReview && dto.srsLevel !== undefined) {
      const correct = dto.srsLevel > 0 && dto.srsLevel >= srs.level;
      return {
        expected: card.definition,
        graded: { correct, rating: correct ? 'GOOD' : 'AGAIN' },
      };
    }
    if (!dto.rating) {
      throw new BadRequestException({
        code: 'STUDY_RATING_REQUIRED',
        message: 'rating (or srsLevel in an SRS session) is required for FLIP',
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
      return reverse
        ? { expected: definition, graded: gradeVietnamese(answer, definition) }
        : { expected: term, graded: gradeEnglish(answer, term) };
    case 'DICTATION':
      return { expected: term, graded: gradeEnglish(answer, term) };
    case 'RHYTHM_TYPE':
      return { expected: term, graded: gradeTyped(answer, term) };
    case 'WORD_BUILD':
      return { expected: term, graded: gradeExact(answer, term) };
    case 'PRONUNCIATION': {
      const heard = [answer, ...(dto.alternatives ?? [])];
      return { expected: term, graded: gradeSpoken(heard, term) };
    }
    case 'TRANSLATE': {
      const expected = (reverse ? card.exampleTrans : card.example) ?? '';
      return {
        expected,
        graded: gradeSentenceExact(answer, expected, reverse ? 'vi' : 'en'),
      };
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
