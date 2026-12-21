import request from 'supertest';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
  withSrs,
} from './helpers.js';

const ALICE = { sub: 'alice', email: 'alice@example.com' };
const BOB = { sub: 'bob', email: 'bob@example.com' };
const WORDS = ['cat', 'dog', 'bird', 'fish', 'horse'];
const DAY = 24 * 60 * 60 * 1000;

interface Question {
  cardId: string;
  deckId: string;
  isNew: boolean;
  prompt: { text: string; speakText?: string; lang?: string };
  card?: { definition: string };
  previews?: Record<string, string>;
  choices?: string[];
  answerLength?: number;
}

describe('Study (e2e)', () => {
  let t: TestApp;
  let alice: { userId: string; auth: string };
  let bob: { userId: string; auth: string };
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.app.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    alice = await loginAs(t, ALICE);
    bob = await loginAs(t, BOB);
  });

  async function deckWith(
    ownerId: string | null,
    words = WORDS,
    extra: Record<string, unknown> = {},
  ) {
    return t.prisma.deck.create({
      data: {
        ownerId,
        title: `Deck ${Math.random()}`,
        frontLang: 'en',
        backLang: 'vi',
        cardCount: words.length,
        ...extra,
        cards: {
          create: words.map((term, position) => ({
            term,
            definition: `${term} (vi)`,
            position,
          })),
        },
      },
      include: { cards: { orderBy: { position: 'asc' } } },
    });
  }

  const session = (auth: string, body: Record<string, unknown>) =>
    http().post('/api/v1/study/sessions').set('Authorization', auth).send(body);

  const answer = (auth: string, body: Record<string, unknown>) =>
    http().post('/api/v1/study/answers').set('Authorization', auth).send(body);

  /** Gives Alice a progress row for `cardId` that is due `dueInMs` from now. */
  const progress = (
    cardId: string,
    dueInMs: number,
    state = 'REVIEW' as const,
  ) =>
    t.prisma.cardProgress.create({
      data: withSrs({
        userId: alice.userId,
        cardId,
        state,
        due: new Date(Date.now() + dueInMs),
        stability: 5,
        difficulty: 5,
        scheduledDays: 5,
        reps: 3,
        lastReview: new Date(Date.now() - 5 * DAY),
      }),
    });

  describe('GET /study/queue', () => {
    it('serves new cards in deck order, capped by the daily new-card limit', async () => {
      const deck = await deckWith(alice.userId);
      await t.prisma.user.update({
        where: { id: alice.userId },
        data: { dailyNewLimit: 3 },
      });

      const res = await http()
        .get(`/api/v1/study/queue?deckId=${deck.id}`)
        .set('Authorization', alice.auth)
        .expect(200);

      expect(res.body.newRemainingToday).toBe(3);
      expect(res.body.dueCount).toBe(0);
      expect(
        res.body.items.map((i: { card: { term: string } }) => i.card.term),
      ).toEqual(['cat', 'dog', 'bird']);
      expect(res.body.items[0]).toMatchObject({
        isNew: true,
        state: 'NEW',
        due: null,
      });
    });

    it('puts due reviews first (oldest first), skips cards not yet due', async () => {
      const deck = await deckWith(alice.userId);
      const [cat, dog, bird] = deck.cards;
      await progress(cat.id, -1 * DAY);
      await progress(dog.id, -3 * DAY);
      await progress(bird.id, +2 * DAY); // not due

      const res = await http()
        .get(`/api/v1/study/queue?deckId=${deck.id}`)
        .set('Authorization', alice.auth)
        .expect(200);

      expect(res.body.dueCount).toBe(2);
      expect(
        res.body.items.map((i: { card: { term: string } }) => i.card.term),
      ).toEqual(['dog', 'cat', 'fish', 'horse']);
    });

    it('counts all due cards even when the page is smaller', async () => {
      const deck = await deckWith(alice.userId);
      for (const card of deck.cards) await progress(card.id, -DAY);
      const res = await http()
        .get(`/api/v1/study/queue?deckId=${deck.id}&limit=2`)
        .set('Authorization', alice.auth)
        .expect(200);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.dueCount).toBe(5);
    });

    it('lets me study a system deck directly, without cloning it', async () => {
      const deck = await deckWith(null, WORDS, { source: 'SYSTEM' });
      const res = await http()
        .get(`/api/v1/study/queue?deckId=${deck.id}`)
        .set('Authorization', alice.auth)
        .expect(200);
      expect(res.body.items).toHaveLength(5);
    });

    it("hides other users' private decks", async () => {
      const deck = await deckWith(bob.userId);
      await http()
        .get(`/api/v1/study/queue?deckId=${deck.id}`)
        .set('Authorization', alice.auth)
        .expect(404);
    });

    it('across decks: due cards from decks I study, new cards from my decks and decks I started', async () => {
      await deckWith(alice.userId, ['one']);
      const bobsPublic = await deckWith(bob.userId, ['pub1', 'pub2'], {
        visibility: 'PUBLIC',
      });
      const untouchedPublic = await deckWith(bob.userId, ['nope'], {
        visibility: 'PUBLIC',
      });
      await progress(bobsPublic.cards[0].id, -DAY);

      const res = await http()
        .get('/api/v1/study/queue')
        .set('Authorization', alice.auth)
        .expect(200);
      const terms = res.body.items.map(
        (i: { card: { term: string } }) => i.card.term,
      );
      expect(terms[0]).toBe('pub1'); // due first
      expect(terms).toEqual(expect.arrayContaining(['one', 'pub2']));
      expect(terms).not.toContain(untouchedPublic.cards[0].term);
    });
  });

  describe('words left out of a session', () => {
    const many = Array.from({ length: 23 }, (_, i) => `word${i}`);

    it('a 23-word deck: 20 by default (daily new limit), all 23 with pool ALL', async () => {
      const deck = await deckWith(alice.userId, many);
      const queue = await session(alice.auth, {
        deckId: deck.id,
        mode: 'TYPE_ANSWER',
      }).expect(200);
      expect(queue.body.questions).toHaveLength(20);
      expect(queue.body.leftOut).toEqual({
        total: 3,
        notDue: 0,
        dailyNewLimit: 3,
        sessionLimit: 0,
      });

      const all = await session(alice.auth, {
        deckId: deck.id,
        mode: 'TYPE_ANSWER',
        pool: 'ALL',
        limit: 100,
      }).expect(200);
      expect(all.body.questions).toHaveLength(23);
      expect(all.body.leftOut).toEqual({
        total: 0,
        notDue: 0,
        dailyNewLimit: 0,
        sessionLimit: 0,
      });

      const cut = await session(alice.auth, {
        deckId: deck.id,
        mode: 'FLIP',
        pool: 'ALL',
        limit: 10,
      }).expect(200);
      expect(cut.body.leftOut).toMatchObject({ total: 13, sessionLimit: 13 });

      await session(alice.auth, {
        deckId: deck.id,
        mode: 'FLIP',
        limit: 201,
      }).expect(400);
    });

    it('splits the reasons: not due, daily new limit, session limit', async () => {
      const deck = await deckWith(alice.userId); // cat dog bird fish horse
      const [cat, dog] = deck.cards;
      await progress(cat.id, -DAY);
      await progress(dog.id, DAY);
      await t.prisma.user.update({
        where: { id: alice.userId },
        data: { dailyNewLimit: 1 },
      });

      const res = await session(alice.auth, {
        deckId: deck.id,
        mode: 'MULTIPLE_CHOICE',
        limit: 1,
      }).expect(200);
      expect(res.body.questions.map((q: Question) => q.cardId)).toEqual([
        cat.id,
      ]);
      // bird, fish, horse are new: 1 allowed today but no room left, 2 over the allowance.
      expect(res.body.leftOut).toEqual({
        total: 4,
        notDue: 1,
        dailyNewLimit: 2,
        sessionLimit: 1,
      });
    });

    it('has no leftOut for a replay', async () => {
      const deck = await deckWith(alice.userId);
      const first = await session(alice.auth, {
        deckId: deck.id,
        mode: 'FLIP',
      }).expect(200);
      const replay = await session(alice.auth, {
        replayOf: first.body.id,
        mode: 'FLIP',
      }).expect(200);
      expect(replay.body.leftOut).toBeNull();
    });
  });

  describe('context sentence', () => {
    it('is shown with the term, never with the definition, and comes back with the answer', async () => {
      const context = 'Khi handle cái hộp này, hãy nhẹ tay.';
      const deck = await deckWith(alice.userId, ['handle']);
      await t.prisma.card.updateMany({
        where: { deckId: deck.id },
        data: { context },
      });

      const choice = await session(alice.auth, {
        deckId: deck.id,
        mode: 'MULTIPLE_CHOICE',
      }).expect(200);
      expect(choice.body.questions[0].prompt).toMatchObject({
        text: 'handle',
        context,
      });

      const typed = await session(alice.auth, {
        deckId: deck.id,
        mode: 'TYPE_ANSWER',
      }).expect(200);
      const q = typed.body.questions[0];
      expect(q.prompt.context).toBeUndefined();
      expect(q.card).toBeUndefined();

      const dictation = await session(alice.auth, {
        deckId: deck.id,
        mode: 'DICTATION',
      }).expect(200);
      expect(dictation.body.questions[0].prompt).toMatchObject({
        text: 'handle (vi)',
        context,
      });

      const result = await answer(alice.auth, {
        cardId: q.cardId,
        sessionId: typed.body.id,
        mode: 'TYPE_ANSWER',
        answer: 'handle',
      }).expect(200);
      expect(result.body).toMatchObject({
        correct: true,
        card: { term: 'handle', definition: 'handle (vi)', context },
      });
    });
  });

  describe('sessions and answers', () => {
    it('FLIP: returns the card; the answer brings a new card into the SRS at level 0', async () => {
      const deck = await deckWith(alice.userId);
      const res = await session(alice.auth, {
        deckId: deck.id,
        mode: 'FLIP',
        limit: 2,
      }).expect(200);
      const q: Question = res.body.questions[0];

      expect(res.body.questions).toHaveLength(2);
      expect(q.prompt.text).toBe('cat');
      expect(q.card?.definition).toBe('cat (vi)');
      expect(q.previews).toBeUndefined();

      const missing = await answer(alice.auth, {
        cardId: q.cardId,
        mode: 'FLIP',
      }).expect(400);
      expect(missing.body.code).toBe('STUDY_RATING_REQUIRED');

      const result = await answer(alice.auth, {
        cardId: q.cardId,
        mode: 'FLIP',
        rating: 'GOOD',
        durationMs: 4200,
      }).expect(200);
      expect(result.body).toMatchObject({
        correct: true,
        rating: 'GOOD',
        expected: 'cat (vi)',
        state: 'LEARNING',
        srsLevel: 0,
        previousSrsLevel: null,
        isDue: true,
        coins: 0, // outside a session
      });

      const log = await t.prisma.reviewLog.findFirstOrThrow({
        where: { cardId: q.cardId },
      });
      expect(log).toMatchObject({
        prevState: 'NEW',
        rating: 'GOOD',
        mode: 'FLIP',
        durationMs: 4200,
      });
      const row = await t.prisma.cardProgress.findUniqueOrThrow({
        where: { userId_cardId: { userId: alice.userId, cardId: q.cardId } },
      });
      expect(row.reps).toBe(1);
    });

    it('MULTIPLE_CHOICE: four distinct options including the right one, and no answer key', async () => {
      const deck = await deckWith(alice.userId);
      const res = await session(alice.auth, {
        deckId: deck.id,
        mode: 'MULTIPLE_CHOICE',
        limit: 1,
      }).expect(200);
      const q: Question = res.body.questions[0];

      expect(q.prompt.text).toBe('cat');
      expect(q.choices).toHaveLength(4);
      expect(new Set(q.choices).size).toBe(4);
      expect(q.choices).toContain('cat (vi)');
      expect(q.card).toBeUndefined();
      expect(q.previews).toBeUndefined();

      const fast = await answer(alice.auth, {
        cardId: q.cardId,
        mode: 'MULTIPLE_CHOICE',
        answer: 'cat (vi)',
        durationMs: 1500,
      }).expect(200);
      expect(fast.body).toMatchObject({ correct: true, rating: 'GOOD' });
    });

    it('MULTIPLE_CHOICE: a wrong choice is rated AGAIN and reveals the answer', async () => {
      const deck = await deckWith(alice.userId);
      const res = await answer(alice.auth, {
        cardId: deck.cards[0].id,
        mode: 'MULTIPLE_CHOICE',
        answer: 'dog (vi)',
      }).expect(200);
      expect(res.body).toMatchObject({
        correct: false,
        rating: 'AGAIN',
        expected: 'cat (vi)',
        state: 'LEARNING',
      });
    });

    it('MULTIPLE_CHOICE: small decks get fewer options', async () => {
      const deck = await deckWith(alice.userId, ['yes', 'no']);
      const res = await session(alice.auth, {
        deckId: deck.id,
        mode: 'MULTIPLE_CHOICE',
      }).expect(200);
      expect(res.body.questions[0].choices).toHaveLength(2);
    });

    it('requires an answer for non-FLIP modes', async () => {
      const deck = await deckWith(alice.userId);
      const res = await answer(alice.auth, {
        cardId: deck.cards[0].id,
        mode: 'TYPE_ANSWER',
      }).expect(400);
      expect(res.body.code).toBe('STUDY_ANSWER_REQUIRED');
    });

    it('TYPE_ANSWER: prompts with the definition; any case, but no typo', async () => {
      const deck = await deckWith(alice.userId, ['environment']);
      const res = await session(alice.auth, {
        deckId: deck.id,
        mode: 'TYPE_ANSWER',
      }).expect(200);
      const q: Question = res.body.questions[0];
      expect(q.prompt.text).toBe('environment (vi)');
      expect(q.answerLength).toBe(11);

      const result = await answer(alice.auth, {
        cardId: q.cardId,
        mode: 'TYPE_ANSWER',
        answer: 'Enviroment',
      }).expect(200);
      expect(result.body).toMatchObject({
        correct: false,
        rating: 'AGAIN',
        distance: 1,
        expected: 'environment',
      });
      const right = await answer(alice.auth, {
        cardId: q.cardId,
        mode: 'TYPE_ANSWER',
        answer: ' ENVIRONMENT ',
      }).expect(200);
      expect(right.body).toMatchObject({ correct: true, distance: 0 });
    });

    it('DICTATION: without recorded audio, gives text for speech synthesis', async () => {
      const deck = await deckWith(alice.userId, ['horse']);
      const res = await session(alice.auth, {
        deckId: deck.id,
        mode: 'DICTATION',
      }).expect(200);
      expect(res.body.questions[0].prompt).toMatchObject({
        text: 'horse (vi)',
        speakText: 'horse',
        lang: 'en',
      });
    });

    it('MATCH: prompts with terms and gives all definitions shuffled', async () => {
      const deck = await deckWith(alice.userId);
      const res = await session(alice.auth, {
        deckId: deck.id,
        mode: 'MATCH',
      }).expect(200);
      expect(
        res.body.questions.map((q: Question) => q.prompt.text).sort(),
      ).toEqual([...WORDS].sort());
      expect(res.body.matchBoards).toHaveLength(1);
      expect(([...res.body.matchBoards[0]] as string[]).sort()).toEqual(
        WORDS.map((w) => `${w} (vi)`).sort(),
      );
      expect(res.body.matchChoices).toHaveLength(WORDS.length);
      expect(res.body.matchChoices).toEqual(
        expect.arrayContaining(WORDS.map((w) => `${w} (vi)`)),
      );
    });

    it("refuses answers for cards in others' private decks", async () => {
      const deck = await deckWith(bob.userId);
      const res = await answer(alice.auth, {
        cardId: deck.cards[0].id,
        mode: 'FLIP',
        rating: 'GOOD',
      }).expect(404);
      expect(res.body.code).toBe('CARD_NOT_FOUND');
    });

    it('a card studied outside SRS stays due at level 0, and new cards studied today use up the daily limit', async () => {
      const deck = await deckWith(alice.userId);
      await t.prisma.user.update({
        where: { id: alice.userId },
        data: { dailyNewLimit: 2 },
      });

      await answer(alice.auth, {
        cardId: deck.cards[0].id,
        mode: 'FLIP',
        rating: 'EASY',
      }).expect(200);

      const res = await http()
        .get(`/api/v1/study/queue?deckId=${deck.id}`)
        .set('Authorization', alice.auth)
        .expect(200);
      expect(res.body.newRemainingToday).toBe(1);
      expect(
        res.body.items.map((i: { card: { term: string } }) => i.card.term),
      ).toEqual(['cat', 'dog']);
      expect(res.body.items[0]).toMatchObject({ srsLevel: 0, isNew: false });
    });

    it("resets the daily new-card allowance at the user's local midnight", async () => {
      const deck = await deckWith(alice.userId);
      await t.prisma.user.update({
        where: { id: alice.userId },
        data: { dailyNewLimit: 2 },
      });
      // A new card studied 2 days ago doesn't count against today.
      await t.prisma.reviewLog.create({
        data: {
          userId: alice.userId,
          cardId: deck.cards[0].id,
          mode: 'FLIP',
          prevState: 'NEW',
          rating: 'GOOD',
          correct: true,
          reviewedAt: new Date(Date.now() - 2 * DAY),
        },
      });
      const res = await http()
        .get(`/api/v1/study/queue?deckId=${deck.id}`)
        .set('Authorization', alice.auth)
        .expect(200);
      expect(res.body.newRemainingToday).toBe(2);
    });
  });

  describe('GET /study/summary', () => {
    it('lists due and new counts per deck I own or study', async () => {
      const mine = await deckWith(alice.userId);
      const system = await deckWith(null, ['hello', 'bye'], {
        source: 'SYSTEM',
      });
      await deckWith(null, ['never'], { source: 'SYSTEM' }); // not started → not listed
      await progress(mine.cards[0].id, -DAY);
      await progress(mine.cards[1].id, +DAY);
      await progress(system.cards[0].id, -DAY);
      await progress(system.cards[1].id, -2 * DAY);

      const res = await http()
        .get('/api/v1/study/summary')
        .set('Authorization', alice.auth)
        .expect(200);

      expect(res.body.totalDue).toBe(3);
      expect(res.body.newRemainingToday).toBe(20);
      expect(res.body.decks).toEqual([
        { deckId: system.id, title: system.title, dueCount: 2, newCount: 0 },
        { deckId: mine.id, title: mine.title, dueCount: 1, newCount: 3 },
      ]);
    });
  });
});
