import { randomUUID } from 'node:crypto';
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
const DAY = 24 * 60 * 60 * 1000;

interface Question {
  cardId: string;
  mode: string;
  isNew: boolean;
  card?: { term: string };
  previews?: object;
  choices?: string[];
  answerLength?: number;
}

interface Session {
  id: string;
  mode: string;
  questions: Question[];
  matchChoices?: string[];
}

describe('Study sessions and coins (e2e)', () => {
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

  const deckWith = (
    ownerId: string,
    count: number,
    visibility: 'PRIVATE' | 'PUBLIC' = 'PRIVATE',
  ) =>
    t.prisma.deck.create({
      data: {
        ownerId,
        title: `Deck of ${count}`,
        frontLang: 'en',
        backLang: 'vi',
        visibility,
        cardCount: count,
        cards: {
          create: Array.from({ length: count }, (_, i) => ({
            term: `term${i}`,
            definition: `nghĩa ${i}`,
            position: i,
          })),
        },
      },
      include: { cards: { orderBy: { position: 'asc' } } },
    });

  const start = async (
    body: Record<string, unknown>,
    auth = alice.auth,
  ): Promise<Session> =>
    (
      await http()
        .post('/api/v1/study/sessions')
        .set('Authorization', auth)
        .send(body)
        .expect(200)
    ).body;

  const answer = (body: Record<string, unknown>, auth = alice.auth) =>
    http().post('/api/v1/study/answers').set('Authorization', auth).send(body);

  const flip = (
    session: Session,
    cardId: string,
    rating: 'GOOD' | 'AGAIN' = 'GOOD',
  ) => answer({ sessionId: session.id, cardId, mode: 'FLIP', rating });

  const complete = (id: string, auth = alice.auth) =>
    http()
      .post(`/api/v1/study/sessions/${id}/complete`)
      .set('Authorization', auth);

  const history = async (query = '', auth = alice.auth) =>
    (
      await http()
        .get(`/api/v1/study/sessions${query}`)
        .set('Authorization', auth)
        .expect(200)
    ).body.items;

  const balance = async (auth = alice.auth): Promise<number> =>
    (await http().get('/api/v1/me').set('Authorization', auth).expect(200)).body
      .coinBalance;

  /** Starts a FLIP session on a new deck and answers every card. */
  async function finishedFlip(count: number) {
    const deck = await deckWith(alice.userId, count);
    const session = await start({ deckId: deck.id, mode: 'FLIP' });
    for (const q of session.questions) {
      await flip(session, q.cardId).expect(200);
    }
    return { deck, session };
  }

  describe('POST /study/sessions', () => {
    it('stores the session and tags every question with its mode', async () => {
      const deck = await deckWith(alice.userId, 3);
      const session = await start({ deckId: deck.id, mode: 'MATCH' });

      expect(session.mode).toBe('MATCH');
      expect(session.questions.map((q) => q.mode)).toEqual([
        'MATCH',
        'MATCH',
        'MATCH',
      ]);
      const stored = await t.prisma.studySession.findUniqueOrThrow({
        where: { id: session.id },
      });
      expect(stored).toMatchObject({
        userId: alice.userId,
        deckId: deck.id,
        mode: 'MATCH',
        cardIds: session.questions.map((q) => q.cardId),
        completedAt: null,
        coinsEarned: null,
      });
    });

    it('returns id null and stores nothing when there is nothing to study', async () => {
      const deck = await deckWith(alice.userId, 0);
      const session = await start({ deckId: deck.id, mode: 'MIXED' });
      expect(session).toEqual({
        id: null,
        mode: 'MIXED',
        isPractice: false,
        isSrs: false,
        questions: [],
        leftOut: { total: 0, notDue: 0, dailyNewLimit: 0, sessionLimit: 0 },
      });
      expect(await t.prisma.studySession.count()).toBe(0);
    });

    it('MIXED: modes depend on whether the card is new, each with the fields of its mode', async () => {
      const deck = await deckWith(alice.userId, 8);
      // The first four were studied and are due, oldest first.
      for (const [i, card] of deck.cards.slice(0, 4).entries()) {
        await t.prisma.cardProgress.create({
          data: withSrs({
            userId: alice.userId,
            cardId: card.id,
            state: 'REVIEW',
            due: new Date(Date.now() - (10 - i) * DAY),
            stability: 5,
            difficulty: 5,
            scheduledDays: 5,
            reps: 3,
            lastReview: new Date(Date.now() - 15 * DAY),
          }),
        });
      }

      const session = await start({ deckId: deck.id, mode: 'MIXED' });
      expect(session.matchChoices).toBeUndefined();
      expect(session.questions.map((q) => [q.isNew, q.mode])).toEqual([
        [false, 'MULTIPLE_CHOICE'],
        [false, 'TYPE_ANSWER'],
        [false, 'DICTATION'],
        [false, 'MULTIPLE_CHOICE'],
        [true, 'FLIP'],
        [true, 'MULTIPLE_CHOICE'],
        [true, 'FLIP'],
        [true, 'MULTIPLE_CHOICE'],
      ]);
      for (const q of session.questions) {
        expect(!!q.card).toBe(q.mode === 'FLIP');
        expect(q.previews).toBeUndefined();
        expect(q.choices?.length).toBe(
          q.mode === 'MULTIPLE_CHOICE' ? 4 : undefined,
        );
        expect(q.answerLength).toBe(
          ['TYPE_ANSWER', 'DICTATION'].includes(q.mode) ? 5 : undefined,
        );
      }

      // Play it through: the review log keeps each question's real mode.
      for (const q of session.questions) {
        const card = deck.cards.find((c) => c.id === q.cardId)!;
        const reply =
          q.mode === 'FLIP'
            ? { rating: 'GOOD' }
            : {
                answer:
                  q.mode === 'MULTIPLE_CHOICE' ? card.definition : card.term,
              };
        await answer({
          sessionId: session.id,
          cardId: q.cardId,
          mode: q.mode,
          ...reply,
        }).expect(200);
      }
      const logs = await t.prisma.reviewLog.findMany({
        where: { sessionId: session.id },
        orderBy: { reviewedAt: 'asc' },
      });
      expect(logs.map((log) => log.mode)).toEqual(
        session.questions.map((q) => q.mode),
      );
      const res = await complete(session.id).expect(200);
      // 10 coins each, +2 from the 3rd in a row, +5 from the 5th.
      expect(res.body).toMatchObject({
        coinsEarned: 104,
        correctCount: 8,
        totalCount: 8,
      });
    });
  });

  describe('POST /study/answers with a session', () => {
    it('still accepts clients that send no sessionId', async () => {
      const deck = await deckWith(alice.userId, 1);
      const session = await start({ deckId: deck.id, mode: 'FLIP' });
      await answer({
        cardId: deck.cards[0].id,
        mode: 'FLIP',
        rating: 'GOOD',
      }).expect(200);
      const log = await t.prisma.reviewLog.findFirstOrThrow();
      expect(log.sessionId).toBeNull();
      // …but that answer doesn't count towards the session.
      await complete(session.id).expect(409);
    });

    it('never accepts MIXED as the mode of an answer', async () => {
      const deck = await deckWith(alice.userId, 1);
      const session = await start({ deckId: deck.id, mode: 'MIXED' });
      await answer({
        sessionId: session.id,
        cardId: deck.cards[0].id,
        mode: 'MIXED',
        rating: 'GOOD',
      }).expect(400);
    });

    it('rejects unknown sessions, foreign sessions, foreign cards and wrong modes', async () => {
      const deck = await deckWith(alice.userId, 2);
      const shared = await deckWith(bob.userId, 1, 'PUBLIC');
      const session = await start({ deckId: deck.id, mode: 'FLIP' });
      const bobs = await start({ deckId: shared.id, mode: 'FLIP' }, bob.auth);
      const base = { mode: 'FLIP', rating: 'GOOD' };

      for (const body of [
        { ...base, sessionId: randomUUID(), cardId: deck.cards[0].id },
        { ...base, sessionId: bobs.id, cardId: shared.cards[0].id },
      ]) {
        const res = await answer(body).expect(404);
        expect(res.body.code).toBe('STUDY_SESSION_NOT_FOUND');
      }
      for (const body of [
        { ...base, sessionId: session.id, cardId: shared.cards[0].id },
        {
          sessionId: session.id,
          cardId: deck.cards[0].id,
          mode: 'TYPE_ANSWER',
          answer: 'term0',
        },
      ]) {
        const res = await answer(body).expect(400);
        expect(res.body.code).toBe('STUDY_SESSION_MISMATCH');
      }
      // Nothing was graded.
      expect(await t.prisma.reviewLog.count()).toBe(0);
      expect(await t.prisma.cardProgress.count()).toBe(0);
    });

    it('rejects answers after completion', async () => {
      const { session } = await finishedFlip(1);
      await complete(session.id).expect(200);
      const res = await flip(session, session.questions[0].cardId).expect(409);
      expect(res.body.code).toBe('STUDY_SESSION_COMPLETED');
      expect(await t.prisma.reviewLog.count()).toBe(1);
    });
  });

  describe('POST /study/sessions/:id/complete', () => {
    it('pays the reward and reports the score', async () => {
      const { session } = await finishedFlip(5);
      const res = await complete(session.id).expect(200);
      // 10 + 10 + 12 + 12 + 15: 10 coins per right answer plus the streak bonus.
      expect(res.body).toEqual({
        sessionId: session.id,
        coinsEarned: 59,
        coinsExpected: 59,
        coinsCapped: false,
        dailyCapReached: false,
        coinBalance: 59,
        correctCount: 5,
        totalCount: 5,
        score: null,
        isBestScore: false,
        completedAt: expect.stringMatching(/^\d{4}-.*Z$/),
      });
      expect(await balance()).toBe(59);
      expect(await t.prisma.coinTransaction.findMany()).toMatchObject([
        {
          userId: alice.userId,
          amount: 59,
          reason: 'STUDY_SESSION',
          sessionId: session.id,
        },
      ]);
    });

    it('needs every card answered, and can be retried afterwards', async () => {
      const deck = await deckWith(alice.userId, 2);
      const session = await start({ deckId: deck.id, mode: 'FLIP' });
      await flip(session, deck.cards[0].id).expect(200);

      const res = await complete(session.id).expect(409);
      expect(res.body.code).toBe('STUDY_SESSION_INCOMPLETE');
      expect(await balance()).toBe(0);
      expect(await history()).toEqual([]);

      await flip(session, deck.cards[1].id).expect(200);
      const done = await complete(session.id).expect(200);
      expect(done.body.coinsEarned).toBe(20);
    });

    it('counts the first answer of each card; wrong answers earn nothing', async () => {
      const deck = await deckWith(alice.userId, 2);
      const session = await start({ deckId: deck.id, mode: 'FLIP' });
      const [a, b] = deck.cards;
      await flip(session, a.id, 'AGAIN').expect(200);
      await flip(session, a.id, 'GOOD').expect(200);
      await flip(session, b.id, 'GOOD').expect(200);
      await flip(session, b.id, 'AGAIN').expect(200);

      const res = await complete(session.id).expect(200);
      expect(res.body).toMatchObject({
        correctCount: 1,
        totalCount: 2,
        coinsEarned: 10,
      });
    });

    it('ignores cards deleted during the session', async () => {
      const deck = await deckWith(alice.userId, 3);
      const session = await start({ deckId: deck.id, mode: 'FLIP' });
      await flip(session, deck.cards[0].id).expect(200);
      await flip(session, deck.cards[1].id).expect(200);
      await t.prisma.card.delete({ where: { id: deck.cards[2].id } });

      const res = await complete(session.id).expect(200);
      expect(res.body).toMatchObject({ totalCount: 2, coinsEarned: 20 });
    });

    it('returns the stored result on a repeat, even after cards were deleted', async () => {
      const { deck, session } = await finishedFlip(5);
      const first = await complete(session.id).expect(200);
      await t.prisma.card.delete({ where: { id: deck.cards[0].id } });

      const second = await complete(session.id).expect(200);
      expect(second.body).toEqual(first.body);
      expect(await t.prisma.coinTransaction.count()).toBe(1);
    });

    it('pays once when called concurrently', async () => {
      const { session } = await finishedFlip(5);
      const results = await Promise.all(
        Array.from({ length: 8 }, () => complete(session.id)),
      );
      for (const res of results) {
        expect(res.status).toBe(200);
        expect(res.body).toEqual(results[0].body);
      }
      expect(results[0].body).toMatchObject({
        coinsEarned: 59,
        coinBalance: 59,
      });
      expect(await balance()).toBe(59);
      expect(await t.prisma.coinTransaction.count()).toBe(1);
    });

    it('adds up two sessions completed at the same time', async () => {
      const one = await finishedFlip(5);
      const two = await finishedFlip(5);
      await Promise.all([
        complete(one.session.id).expect(200),
        complete(two.session.id).expect(200),
      ]);
      expect(await balance()).toBe(118);
    });

    it("hides other users' sessions", async () => {
      const { session } = await finishedFlip(1);
      for (const res of [
        await complete(session.id, bob.auth).expect(404),
        await complete(randomUUID()).expect(404),
      ]) {
        expect(res.body.code).toBe('STUDY_SESSION_NOT_FOUND');
      }
      await complete('not-a-uuid').expect(400);
      expect(await balance(bob.auth)).toBe(0);
      await complete(session.id).expect(200); // still open for its owner
    });
  });

  describe('GET /study/sessions', () => {
    it('lists my completed sessions, latest first', async () => {
      const older = await finishedFlip(5);
      const newer = await finishedFlip(1);
      await complete(older.session.id).expect(200);
      const last = await complete(newer.session.id).expect(200);
      await start({ deckId: older.deck.id, mode: 'FLIP' }); // not completed

      const items = await history();
      expect(items.map((i: { id: string }) => i.id)).toEqual([
        newer.session.id,
        older.session.id,
      ]);
      expect(items[0]).toEqual({
        id: newer.session.id,
        mode: 'FLIP',
        deckId: newer.deck.id,
        deckTitle: 'Deck of 1',
        pathId: null,
        pathTitle: null,
        totalCount: 1,
        correctCount: 1,
        coinsEarned: 10,
        score: null,
        completedAt: last.body.completedAt,
      });
      expect(await history('?limit=1')).toHaveLength(1);
      expect(await history('', bob.auth)).toEqual([]);
    });

    it('keeps the numbers after the deck and its cards are deleted', async () => {
      const { deck, session } = await finishedFlip(5);
      await complete(session.id).expect(200);
      await http()
        .delete(`/api/v1/decks/${deck.id}`)
        .set('Authorization', alice.auth)
        .expect(204);

      expect(await history()).toMatchObject([
        {
          id: session.id,
          deckId: null,
          deckTitle: null,
          totalCount: 5,
          correctCount: 5,
          coinsEarned: 59,
        },
      ]);
    });

    it('has no deck for a session across decks', async () => {
      await deckWith(alice.userId, 1);
      const session = await start({ mode: 'FLIP' });
      await flip(session, session.questions[0].cardId).expect(200);
      await complete(session.id).expect(200);
      expect(await history()).toMatchObject([
        { deckId: null, deckTitle: null },
      ]);
    });

    it('does not reveal a deck its owner has made private since', async () => {
      const shared = await deckWith(bob.userId, 1, 'PUBLIC');
      const session = await start({ deckId: shared.id, mode: 'FLIP' });
      await flip(session, shared.cards[0].id).expect(200);
      await complete(session.id).expect(200);
      expect((await history())[0].deckTitle).toBe('Deck of 1');

      await t.prisma.deck.update({
        where: { id: shared.id },
        data: { visibility: 'PRIVATE', title: 'Secret' },
      });
      expect(await history()).toMatchObject([
        { deckId: null, deckTitle: null, totalCount: 1 },
      ]);
    });

    it.each(['0', '51', 'x'])('rejects limit=%s', async (limit) => {
      await http()
        .get(`/api/v1/study/sessions?limit=${limit}`)
        .set('Authorization', alice.auth)
        .expect(400);
    });
  });

  it('deleting the account removes its sessions and coins', async () => {
    const { session } = await finishedFlip(1);
    await complete(session.id).expect(200);
    await http()
      .delete('/api/v1/me')
      .set('Authorization', alice.auth)
      .expect(204);
    expect(await t.prisma.studySession.count()).toBe(0);
    expect(await t.prisma.coinTransaction.count()).toBe(0);
  });
});
