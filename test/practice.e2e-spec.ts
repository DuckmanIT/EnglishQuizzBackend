import request from 'supertest';
import type { Prisma } from '../src/generated/prisma/client.js';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
  withSrs,
} from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;

interface Question {
  cardId: string;
  mode: string;
  isNew: boolean;
  previews?: object;
  pattern?: string;
  maxHints?: number;
}

describe('Free practice, hints, levels and practice stats (e2e)', () => {
  let t: TestApp;
  let alice: { userId: string; auth: string };
  let bob: { userId: string; auth: string };

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.app.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    alice = await loginAs(t, { sub: 'alice', email: 'alice@example.com' });
    bob = await loginAs(t, { sub: 'bob', email: 'bob@example.com' });
  });

  const get = (path: string, user = alice) =>
    request(t.app.getHttpServer())
      .get(`/api/v1${path}`)
      .set('Authorization', user.auth);
  const post = (path: string, body: object = {}, user = alice) =>
    request(t.app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Authorization', user.auth)
      .send(body);

  const deckWith = (
    terms: string[],
    extra: Partial<Prisma.DeckUncheckedCreateInput> = {},
  ) =>
    t.prisma.deck.create({
      data: {
        ownerId: alice.userId,
        title: 'Deck',
        frontLang: 'en',
        backLang: 'vi',
        cardCount: terms.length,
        cards: {
          create: terms.map((term, position) => ({
            term,
            definition: `nghĩa ${term}`,
            position,
          })),
        },
        ...extra,
      },
      include: { cards: { orderBy: { position: 'asc' } } },
    });

  const study = (
    cardId: string,
    {
      days = 5,
      dueIn = DAY,
      state = 'REVIEW' as 'REVIEW' | 'LEARNING' | 'RELEARNING',
      userId = alice.userId,
    } = {},
  ) =>
    t.prisma.cardProgress.create({
      data: withSrs({
        userId,
        cardId,
        state,
        scheduledDays: days,
        due: new Date(Date.now() + dueIn),
        stability: 5,
        difficulty: 5,
        reps: 2,
        lastReview: new Date(Date.now() - DAY),
      }),
    });

  const start = async (body: object, user = alice) =>
    (await post('/study/sessions', body, user).expect(200)).body as {
      id: string;
      isPractice: boolean;
      questions: Question[];
    };
  const answer = (sessionId: string, cardId: string, extra: object) =>
    post('/study/answers', { sessionId, cardId, ...extra });
  const finish = async (body: object) => {
    const session = await start(body);
    for (const { cardId } of session.questions) {
      await answer(session.id, cardId, {
        mode: 'FLIP',
        rating: 'GOOD',
      }).expect(200);
    }
    return session;
  };

  describe('pool ALL', () => {
    it('takes due, then studied, then new words, beyond the daily limit', async () => {
      await t.prisma.user.update({
        where: { id: alice.userId },
        data: { dailyNewLimit: 0 },
      });
      const { id: deckId, cards } = await deckWith(['a', 'b', 'c', 'd', 'e']);
      await study(cards[1].id);
      await study(cards[2].id, { dueIn: -DAY });
      await study(cards[3].id);

      const queue = await start({ deckId, mode: 'FLIP' });
      expect(queue.isPractice).toBe(false);
      expect(queue.questions.map((q) => q.cardId)).toEqual([cards[2].id]);

      const all = await start({ deckId, mode: 'FLIP', pool: 'ALL' });
      expect(all.isPractice).toBe(true);
      const ids = all.questions.map((q) => q.cardId);
      expect(ids[0]).toBe(cards[2].id);
      expect(ids.slice(1, 3).sort()).toEqual([cards[1].id, cards[3].id].sort());
      expect(ids.slice(3)).toEqual([cards[0].id, cards[4].id]);
      expect(all.questions.every((q) => q.previews === undefined)).toBe(true);
      const two = await start({
        deckId,
        mode: 'FLIP',
        pool: 'ALL',
        limit: 2,
      });
      expect(two.questions).toHaveLength(2);
    });

    it('never moves the SRS level outside an SRS review; new words enter at level 0', async () => {
      const { id: deckId, cards } = await deckWith(['later', 'due', 'new']);
      const later = await study(cards[0].id);
      const due = await study(cards[1].id, { dueIn: -DAY });
      const session = await start({ deckId, mode: 'FLIP', pool: 'ALL' });
      const reply = async (i: number, rating = 'AGAIN') =>
        (
          await answer(session.id, cards[i].id, {
            mode: 'FLIP',
            rating,
          }).expect(200)
        ).body;

      expect(await reply(0)).toMatchObject({
        correct: false,
        rating: 'AGAIN',
        rescheduled: false,
        srsLevel: 3,
        previousSrsLevel: 3,
        nextReviewAt: later.nextReviewAt?.toISOString(),
        state: 'REVIEW',
        scheduledDays: 7,
      });
      const key = { userId: alice.userId, cardId: cards[0].id };
      expect(
        await t.prisma.cardProgress.findUnique({
          where: { userId_cardId: key },
        }),
      ).toEqual(later);
      expect(await t.prisma.reviewLog.count({ where: key })).toBe(1);

      expect(await reply(1, 'GOOD')).toMatchObject({
        rescheduled: false,
        srsLevel: 3,
        isDue: true,
      });
      expect(
        await t.prisma.cardProgress.findUnique({
          where: {
            userId_cardId: { userId: alice.userId, cardId: cards[1].id },
          },
        }),
      ).toEqual(due);
      expect(await reply(2, 'GOOD')).toMatchObject({
        rescheduled: false,
        srsLevel: 0,
        previousSrsLevel: null,
        isDue: true,
        state: 'LEARNING',
      });
    });

    it('never moves the SRS level of answers sent without a session', async () => {
      const { cards } = await deckWith(['a']);
      await study(cards[0].id);
      const res = await post('/study/answers', {
        cardId: cards[0].id,
        mode: 'FLIP',
        rating: 'AGAIN',
      }).expect(200);
      expect(res.body).toMatchObject({
        rescheduled: false,
        srsLevel: 3,
        coins: 0,
      });
    });

    it('caps the coins of a day, also for sessions finished together', async () => {
      const { id: deckId } = await deckWith(['a', 'b', 'c', 'd', 'e']);
      const earlier = (completedAt: Date, coinsEarned: number) =>
        t.prisma.studySession.create({
          data: {
            userId: alice.userId,
            mode: 'FLIP',
            isPractice: true,
            coinsEarned,
            totalCount: 5,
            correctCount: 5,
            completedAt,
          },
        });
      // A session of 5 right answers earns 59 coins; 61 are left today.
      await earlier(new Date(Date.now() - 2 * DAY), 2000); // another day
      await earlier(new Date(), 1939);

      const body = { deckId, mode: 'FLIP', pool: 'ALL' };
      const sessions = [await finish(body), await finish(body)];
      const results = await Promise.all(
        sessions.map(({ id }) => post(`/study/sessions/${id}/complete`)),
      );
      const coins = results.map((r) => [
        r.body.coinsEarned,
        r.body.coinsCapped,
      ]);
      expect(coins).toHaveLength(2);
      expect(coins).toEqual(
        expect.arrayContaining([
          [2, true],
          [59, false],
        ]),
      );

      const third = await finish(body);
      for (let i = 0; i < 2; i++) {
        const res = await post(`/study/sessions/${third.id}/complete`);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
          coinsEarned: 0,
          coinsCapped: true,
          coinsExpected: 59,
          dailyCapReached: true,
          coinBalance: 61,
        });
      }
      const ledger = await t.prisma.coinTransaction.findMany({
        orderBy: { amount: 'asc' },
      });
      expect(ledger.map((c) => c.amount)).toEqual([2, 59]);
    });
  });

  describe('replayOf', () => {
    it('plays the same words again in any mode, without the ones gone', async () => {
      const { id: deckId, cards } = await deckWith(['a', 'b', 'c']);
      const shared = await deckWith(['x'], {
        ownerId: bob.userId,
        visibility: 'PUBLIC',
      });
      const first = await t.prisma.studySession.create({
        data: {
          userId: alice.userId,
          deckId,
          mode: 'FLIP',
          cardIds: [cards[2].id, shared.cards[0].id, cards[0].id, cards[1].id],
        },
      });
      await t.prisma.card.delete({ where: { id: cards[0].id } });
      await t.prisma.deck.update({
        where: { id: shared.id },
        data: { visibility: 'PRIVATE' },
      });

      const replay = await start({ replayOf: first.id, mode: 'TYPE_ANSWER' });
      expect(replay.isPractice).toBe(true);
      expect(replay.id).not.toBe(first.id);
      expect(replay.questions.map((q) => [q.cardId, q.mode])).toEqual([
        [cards[2].id, 'TYPE_ANSWER'],
        [cards[1].id, 'TYPE_ANSWER'],
      ]);
      expect(
        await t.prisma.studySession.findUnique({ where: { id: replay.id } }),
      ).toMatchObject({ deckId, isPractice: true });
    });

    it("rejects other people's sessions and mixed scopes", async () => {
      const { id: deckId } = await deckWith(['a']);
      const { id: replayOf } = await start({ deckId, mode: 'FLIP' });
      const res = await post(
        '/study/sessions',
        { replayOf, mode: 'FLIP' },
        bob,
      ).expect(404);
      expect(res.body.code).toBe('STUDY_SESSION_NOT_FOUND');
      for (const extra of [{ deckId }, { pool: 'ALL' }, { limit: 5 }]) {
        const conflict = await post('/study/sessions', {
          replayOf,
          mode: 'FLIP',
          ...extra,
        }).expect(400);
        expect(conflict.body.code).toBe('STUDY_SCOPE_CONFLICT');
      }
    });
  });

  describe('POST /study/hints', () => {
    const hint = (sessionId: string, cardId: string, user = alice) =>
      post('/study/hints', { sessionId, cardId }, user);

    it('reveals letters at random, 1 then 2 then half, and lowers the coins', async () => {
      const { id: deckId, cards } = await deckWith(['carbon copy', 'go', 'a']);
      const session = await start({ deckId, mode: 'TYPE_ANSWER' });
      expect(
        session.questions.map(({ pattern, maxHints }) => [pattern, maxHints]),
      ).toEqual([
        ['______ ____', 3],
        ['__', 3],
        ['_', 3],
      ]);
      const shown = (hint: string) => [...hint].filter((c) => /\p{L}/u.test(c));

      const first = await hint(session.id, cards[0].id).expect(200);
      expect(first.body).toMatchObject({ used: 1, remaining: 2 });
      expect(first.body.hint).toMatch(/^[a-z_]{6} [a-z_]{4}$/);
      expect(shown(first.body.hint)).toHaveLength(1);
      const burst = await Promise.all(
        Array.from({ length: 4 }, () => hint(session.id, cards[0].id)),
      );
      const ok = burst.filter((r) => r.status === 200);
      expect(ok).toHaveLength(2);
      expect(burst.filter((r) => r.status === 409)).toHaveLength(2);
      expect(burst.find((r) => r.status === 409)?.body.code).toBe(
        'STUDY_HINT_LIMIT',
      );
      const last = ok.find((r) => r.body.used === 3)!.body.hint as string;
      expect(shown(last)).toHaveLength(5); // ceil(10 / 2)
      // Letters once shown stay shown.
      for (const [i, c] of [...first.body.hint].entries()) {
        if (c !== '_') expect(last[i]).toBe(c);
      }
      const stored = await t.prisma.studyHint.findFirstOrThrow({
        where: { sessionId: session.id, cardId: cards[0].id },
      });
      expect(stored).toMatchObject({ count: 3 });
      expect(stored.positions).toHaveLength(5);

      // A one-letter word still has its 3 hints; the letter shows from the first.
      const short = await hint(session.id, cards[2].id).expect(200);
      expect(short.body).toEqual({ hint: 'a', used: 1, remaining: 2 });

      const reply = async (i: number, text: string, extra = {}) =>
        (
          await answer(session.id, cards[i].id, {
            mode: 'TYPE_ANSWER',
            answer: text,
            ...extra,
          }).expect(200)
        ).body;
      // 3 hints: 3 coins. The client may report more hints than it asked for, never fewer.
      expect(await reply(0, 'carbon copy', { hintsUsed: 0 })).toMatchObject({
        correct: true,
        coins: 3,
        streak: 1,
      });
      expect(await reply(1, 'go', { hintsUsed: 2 })).toMatchObject({
        correct: true,
        coins: 6,
        streak: 2,
        sessionCoins: 9,
      });
      expect(await reply(2, 'nope')).toMatchObject({
        correct: false,
        coins: 0,
        streak: 0,
      });
      expect(
        (
          await t.prisma.reviewLog.findMany({ orderBy: { reviewedAt: 'asc' } })
        ).map((log) => log.hintsUsed),
      ).toEqual([3, 2, 1]);

      await post(`/study/sessions/${session.id}/complete`).expect(200);
      const done = await hint(session.id, cards[1].id).expect(409);
      expect(done.body.code).toBe('STUDY_SESSION_COMPLETED');
    });

    it('a wrong answer after a hint is still AGAIN', async () => {
      const { id: deckId, cards } = await deckWith(['banana']);
      const session = await start({ deckId, mode: 'DICTATION' });
      await hint(session.id, cards[0].id).expect(200);
      const res = await answer(session.id, cards[0].id, {
        mode: 'DICTATION',
        answer: '',
      }).expect(200);
      expect(res.body).toMatchObject({ correct: false, rating: 'AGAIN' });
    });

    it('rejects other sessions, cards and modes', async () => {
      const { id: deckId, cards } = await deckWith(['banana']);
      const other = await deckWith(['orange']);
      const typed = await start({ deckId, mode: 'TYPE_ANSWER' });
      const flip = await start({ deckId, mode: 'FLIP' });
      for (const [sessionId, cardId, user, status, code] of [
        [typed.id, cards[0].id, bob, 404, 'STUDY_SESSION_NOT_FOUND'],
        [typed.id, other.cards[0].id, alice, 400, 'STUDY_SESSION_MISMATCH'],
        [flip.id, cards[0].id, alice, 400, 'STUDY_SESSION_MISMATCH'],
      ] as const) {
        const res = await hint(sessionId, cardId, user).expect(status);
        expect(res.body.code).toBe(code);
      }
    });
  });

  describe('GET /study/levels', () => {
    /** Two decks: mine (a–h) and one of Bob's that I study (x), plus one I don't. */
    const setup = async () => {
      const mine = await deckWith(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
      const ids = mine.cards.map(({ id }) => id);
      await study(ids[0], { state: 'LEARNING', days: 0, dueIn: -DAY });
      await study(ids[1], { state: 'RELEARNING', days: 30, dueIn: 1 });
      await study(ids[2], { days: 3, dueIn: 2 * DAY });
      await study(ids[3], { days: 4, dueIn: -2 * DAY });
      await study(ids[4], { days: 20, dueIn: 3 * DAY });
      await study(ids[5], { days: 21, dueIn: 4 * DAY });
      await study(ids[6], { days: 60, dueIn: 5 * DAY });
      const theirs = await deckWith(['x', 'y'], {
        ownerId: bob.userId,
        visibility: 'PUBLIC',
      });
      await study(theirs.cards[0].id, { days: 10, dueIn: 6 * DAY });
      const untouched = await deckWith(['z'], {
        ownerId: bob.userId,
        visibility: 'PUBLIC',
      });
      await study(ids[7], { userId: bob.userId });
      return { mine, theirs, untouched };
    };

    it('counts six levels over the decks I study, or one deck', async () => {
      const { theirs, untouched } = await setup();
      const all = await get('/study/levels').expect(200);
      expect(all.body).toEqual({
        levels: [
          // Page level n is SRS level n - 1.
          { level: 1, minDays: 0, maxDays: 0, count: 2, dueCount: 2 },
          { level: 2, minDays: 1, maxDays: 1, count: 0, dueCount: 0 },
          { level: 3, minDays: 3, maxDays: 3, count: 1, dueCount: 0 },
          { level: 4, minDays: 7, maxDays: 7, count: 1, dueCount: 1 },
          { level: 5, minDays: 14, maxDays: 14, count: 1, dueCount: 0 },
          { level: 6, minDays: 15, maxDays: null, count: 3, dueCount: 0 },
        ],
        studiedCount: 8,
        newCount: 2,
        dueCount: 3,
      });
      const overview = await get('/stats/overview').expect(200);
      expect(overview.body).toMatchObject({
        studiedCards: 8,
        matureCards: 3,
        dueCards: 3,
        totalCards: 10,
      });

      const one = await get(`/study/levels?deckId=${theirs.id}`).expect(200);
      expect(one.body).toMatchObject({ studiedCount: 1, newCount: 1 });
      const none = await get(`/study/levels?deckId=${untouched.id}`).expect(
        200,
      );
      expect(none.body).toMatchObject({ studiedCount: 0, newCount: 1 });
    });

    it('lists the words of a level, soonest due first', async () => {
      const { mine } = await setup();
      const words = async (query: string) => {
        const { body } = await get(`/study/levels/words${query}`).expect(200);
        return body.items.map((w: { term: string; level: number }) => [
          w.term,
          w.level,
        ]);
      };
      const all = await words('');
      expect(all.slice(0, 5)).toEqual([
        ['d', 4],
        ['a', 1],
        ['b', 1],
        ['c', 3],
        ['x', 5],
      ]);
      // Learned for good (no next review) last, in any order.
      expect(all.slice(5).sort()).toEqual([
        ['e', 6],
        ['f', 6],
        ['g', 6],
      ]);
      for (const [level, terms] of [
        [1, 'ab'],
        [2, ''],
        [3, 'c'],
        [4, 'd'],
        [5, 'x'],
        [6, 'efg'],
      ] as const) {
        expect((await words(`?level=${level}`)).sort()).toEqual(
          [...terms].map((term) => [term, level]),
        );
      }
      expect(await words(`?level=4&deckId=${mine.id}`)).toEqual([['d', 4]]);
      expect(await words('?q=NGH%C4%A8A%20F')).toEqual([['f', 6]]);

      const page = await get('/study/levels/words?pageSize=3&page=3').expect(
        200,
      );
      expect(page.body).toMatchObject({
        total: 8,
        page: 3,
        pageSize: 3,
        items: [
          { deckTitle: 'Deck', isOwner: true, isMastered: true },
          { deckTitle: 'Deck', isOwner: true, isMastered: true },
        ],
      });
      await get('/study/levels/words?level=7').expect(400);
    });

    it('404s on a private deck of someone else', async () => {
      const { id } = await deckWith(['a'], { ownerId: bob.userId });
      for (const path of ['/study/levels', '/study/levels/words']) {
        const res = await get(`${path}?deckId=${id}`).expect(404);
        expect(res.body.code).toBe('DECK_NOT_FOUND');
      }
    });
  });

  describe('GET /stats/practice', () => {
    const session = (
      data: Partial<Prisma.StudySessionUncheckedCreateInput> = {},
    ) =>
      t.prisma.studySession.create({
        data: {
          userId: alice.userId,
          mode: 'FLIP',
          coinsEarned: 5,
          totalCount: 10,
          correctCount: 8,
          completedAt: new Date(),
          ...data,
        },
      });

    it('is empty at first', async () => {
      expect((await get('/stats/practice').expect(200)).body).toEqual({
        sessionCount: 0,
        averageAccuracy: null,
        totalCorrect: 0,
        totalQuestions: 0,
        totalCoins: 0,
        byMode: [],
      });
    });

    it('sums up completed sessions per mode', async () => {
      const last = new Date(Date.now() - 1000);
      await session({ completedAt: new Date(Date.now() - 3000) });
      await session({
        totalCount: 2,
        correctCount: 2,
        coinsEarned: 2,
        completedAt: last,
      });
      await session({
        mode: 'MATCH',
        totalCount: 3,
        correctCount: 1,
        coinsEarned: 6,
      });
      await session({ completedAt: null, totalCount: null });
      await session({ totalCount: 0, correctCount: 0 });
      await session({ userId: bob.userId });

      const { body } = await get('/stats/practice').expect(200);
      expect(body).toEqual({
        sessionCount: 3,
        averageAccuracy: 0.711, // (0.8 + 1 + 1/3) / 3
        totalCorrect: 11,
        totalQuestions: 15,
        totalCoins: 13,
        byMode: [
          {
            mode: 'FLIP',
            sessionCount: 2,
            averageAccuracy: 0.9,
            bestAccuracy: 0.8, // the 2-question session is too short
            bestCorrectCount: 8,
            bestScore: null,
            lastCompletedAt: last.toISOString(),
          },
          {
            mode: 'MATCH',
            sessionCount: 1,
            averageAccuracy: 0.333,
            bestAccuracy: 0,
            bestCorrectCount: 1,
            bestScore: null,
            lastCompletedAt: expect.any(String),
          },
        ],
      });
    });

    it('counts days in my time zone, today included', async () => {
      await session();
      await session({ completedAt: new Date(Date.now() - 3 * DAY) });
      const count = async (query: string) =>
        (await get(`/stats/practice${query}`).expect(200)).body.sessionCount;
      expect(await count('')).toBe(2);
      expect(await count('?days=1')).toBe(1);
      expect(await count('?days=3')).toBe(1);
      expect(await count('?days=4')).toBe(2);
      await get('/stats/practice?days=0').expect(400);
    });
  });

  it('finds Vietnamese letters in any case even with database locale C', async () => {
    await deckWith(['nhà bếp', 'BẾP GA', 'Đường phố', 'bep']);
    const setCollation = (name: string) =>
      t.prisma.$executeRawUnsafe(
        `ALTER TABLE "Card" ALTER COLUMN term TYPE text COLLATE "${name}",
          ALTER COLUMN definition TYPE text COLLATE "${name}"`,
      );
    await setCollation('C');
    try {
      const find = async (q: string) =>
        (await get(`/cards?q=${encodeURIComponent(q)}`).expect(200)).body.items
          .map((w: { term: string }) => w.term)
          .sort();
      expect(await find('BẾP')).toEqual(['BẾP GA', 'nhà bếp']);
      expect(await find('bếp')).toEqual(['BẾP GA', 'nhà bếp']);
      expect(await find('đường PHỐ')).toEqual(['Đường phố']);
    } finally {
      await setCollation('default');
    }
  });
});
