import request from 'supertest';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
} from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;

interface Question {
  cardId: string;
  mode: string;
  srsLevel: number | null;
  srsType?: string;
  maxHints?: number;
  choices?: string[];
  prompt: { text: string; context?: string };
}

interface Session {
  id: string | null;
  mode: string;
  isSrs: boolean;
  questions: Question[];
}

describe('SRS levels (e2e)', () => {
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

  const http = () => request(t.app.getHttpServer());
  const post = (path: string, body?: object, user = alice) =>
    http().post(`/api/v1${path}`).set('Authorization', user.auth).send(body);
  const put = (path: string, body?: object) =>
    http().put(`/api/v1${path}`).set('Authorization', alice.auth).send(body);
  const patch = (path: string, body?: object) =>
    http().patch(`/api/v1${path}`).set('Authorization', alice.auth).send(body);
  const get = (path: string) =>
    http().get(`/api/v1${path}`).set('Authorization', alice.auth);

  const deckWith = (terms: string[], ownerId = alice.userId) =>
    t.prisma.deck.create({
      data: {
        ownerId,
        title: 'Deck',
        frontLang: 'en',
        backLang: 'vi',
        cardCount: terms.length,
        cards: {
          create: terms.map((term, position) => ({
            term,
            definition: `nghĩa ${term}`,
            context: `Câu có ${term} ở giữa.`,
            position,
          })),
        },
      },
      include: { cards: { orderBy: { position: 'asc' } } },
    });

  /** Puts a card at `level`, next review `dueIn` from now (null = never). */
  const atLevel = (cardId: string, srsLevel: number, dueIn: number | null) =>
    t.prisma.cardProgress.create({
      data: {
        userId: alice.userId,
        cardId,
        srsLevel,
        srsLevelAt: new Date(Date.now() - DAY),
        nextReviewAt: dueIn === null ? null : new Date(Date.now() + dueIn),
      },
    });
  const progressOf = (cardId: string) =>
    t.prisma.cardProgress.findUnique({
      where: { userId_cardId: { userId: alice.userId, cardId } },
    });

  describe('settings', () => {
    it('defaults to 0 and recomputes every level-5 word when changed', async () => {
      const { cards } = await deckWith(['a', 'b', 'c']);
      await atLevel(cards[0].id, 5, null);
      await atLevel(cards[1].id, 5, null);
      await atLevel(cards[2].id, 4, DAY);
      expect((await get('/study/srs/settings').expect(200)).body).toEqual({
        level5ReviewDays: 0,
      });

      const res = await put('/study/srs/settings', {
        level5ReviewDays: 30,
      }).expect(200);
      expect(res.body).toEqual({ level5ReviewDays: 30, recomputed: 2 });
      const five = await progressOf(cards[0].id);
      expect(five!.nextReviewAt!.getTime()).toBe(
        five!.srsLevelAt.getTime() + 30 * DAY,
      );
      expect((await progressOf(cards[2].id))!.srsLevel).toBe(4);
      expect((await get('/study/srs/settings').expect(200)).body).toEqual({
        level5ReviewDays: 30,
      });

      await put('/study/srs/settings', { level5ReviewDays: 0 }).expect(200);
      expect((await progressOf(cards[1].id))!.nextReviewAt).toBeNull();
      await put('/study/srs/settings', { level5ReviewDays: 20 }).expect(400);
    });
  });

  describe('overview', () => {
    it('counts words per level and lists them 10 a page, with filters', async () => {
      const mine = await deckWith(
        Array.from({ length: 12 }, (_, i) => `w${i}`),
      );
      const ids = mine.cards.map(({ id }) => id);
      await atLevel(ids[0], 0, -DAY);
      await atLevel(ids[1], 0, 0);
      await atLevel(ids[2], 1, -DAY); // due
      await atLevel(ids[3], 2, DAY);
      await atLevel(ids[4], 3, -2 * DAY); // due
      await atLevel(ids[5], 5, null);
      for (const id of ids.slice(6, 11)) await atLevel(id, 4, 3 * DAY);
      const other = await deckWith(['x']);
      await atLevel(other.cards[0].id, 1, DAY);

      const counts = await get('/study/srs/counts').expect(200);
      expect(counts.body).toEqual({
        levels: [
          { level: 0, count: 2, dueCount: 2 },
          { level: 1, count: 2, dueCount: 1 },
          { level: 2, count: 1, dueCount: 0 },
          { level: 3, count: 1, dueCount: 1 },
          { level: 4, count: 5, dueCount: 0 },
          { level: 5, count: 1, dueCount: 0 },
        ],
        total: 12,
        dueCount: 4,
        level0Count: 2,
      });
      const one = await get(`/study/srs/counts?deckId=${other.id}`).expect(200);
      expect(one.body).toMatchObject({ total: 1, dueCount: 0 });

      const page = await get('/study/srs/words').expect(200);
      expect(page.body).toMatchObject({ page: 1, pageSize: 10, total: 12 });
      expect(page.body.items).toHaveLength(10);
      expect(page.body.items[0]).toMatchObject({
        term: 'w4',
        srsLevel: 3,
        isDue: true,
        isLearned: false,
      });
      const last = await get('/study/srs/words?page=2').expect(200);
      expect(last.body.items.at(-1)).toMatchObject({
        term: 'w5',
        srsLevel: 5,
        nextReviewAt: null,
        isDue: false,
      });

      const terms = async (query: string) =>
        (await get(`/study/srs/words?${query}`).expect(200)).body.items
          .map((w: { term: string }) => w.term)
          .sort();
      expect(await terms('dueOnly=true')).toEqual(['w0', 'w1', 'w2', 'w4']);
      expect(await terms('level=1')).toEqual(['w2', 'x']);
      expect(await terms(`level=1&deckId=${mine.id}`)).toEqual(['w2']);
      expect(await terms('q=W1')).toEqual(['w1', 'w10']);
      await get('/study/srs/words?level=6').expect(400);
    });

    it('sets a level by hand, adding the word to the SRS', async () => {
      const { cards } = await deckWith(['a']);
      const res = await patch('/study/srs/level', {
        cardId: cards[0].id,
        level: 3,
      }).expect(200);
      expect(res.body).toMatchObject({
        cardId: cards[0].id,
        srsLevel: 3,
        isDue: false,
      });
      const days =
        (new Date(res.body.nextReviewAt).getTime() - Date.now()) / DAY;
      expect(days).toBeGreaterThan(6.9);
      expect(days).toBeLessThanOrEqual(7);

      const zero = await patch('/study/srs/level', {
        cardId: cards[0].id,
        level: 0,
      }).expect(200);
      expect(zero.body).toMatchObject({ srsLevel: 0, isDue: true });

      const secret = await deckWith(['s'], bob.userId);
      const hidden = await patch('/study/srs/level', {
        cardId: secret.cards[0].id,
        level: 1,
      }).expect(404);
      expect(hidden.body.code).toBe('CARD_NOT_FOUND');
      await patch('/study/srs/level', {
        cardId: cards[0].id,
        level: 6,
      }).expect(400);
    });
  });

  describe('SRS review', () => {
    it('takes due words only, with the question type of each level', async () => {
      const { id: deckId, cards } = await deckWith([
        'l0',
        'l1',
        'l2',
        'l3',
        'l5',
        'later',
        'new',
      ]);
      await atLevel(cards[0].id, 0, 0);
      await atLevel(cards[1].id, 1, -DAY);
      await atLevel(cards[2].id, 2, -2 * DAY);
      await atLevel(cards[3].id, 3, -3 * DAY);
      await atLevel(cards[4].id, 5, null);
      await atLevel(cards[5].id, 1, DAY);

      const session: Session = (
        await post('/study/srs/sessions', { deckId }).expect(200)
      ).body;
      expect(session).toMatchObject({ mode: 'MIXED', isSrs: true });
      expect(
        session.questions.map((q) => [
          q.prompt.text === 'nghĩa l2' || q.prompt.text === 'nghĩa l3'
            ? q.cardId === cards[2].id
              ? 'l2'
              : 'l3'
            : q.prompt.text,
          q.srsLevel,
          q.srsType,
          q.mode,
        ]),
      ).toEqual([
        ['l3', 3, 'LISTEN', 'DICTATION'],
        ['l2', 2, 'TYPE', 'TYPE_ANSWER'],
        ['l1', 1, 'QUIZ', 'MULTIPLE_CHOICE'],
        ['l0', 0, 'QUIZ', 'MULTIPLE_CHOICE'],
      ]);
      // No hints from level 3.
      expect(session.questions.map((q) => q.maxHints)).toEqual([
        0,
        3,
        undefined,
        undefined,
      ]);
      const refused = await post('/study/hints', {
        sessionId: session.id,
        cardId: cards[3].id,
      }).expect(409);
      expect(refused.body.code).toBe('STUDY_HINT_LIMIT');

      const filtered = await post('/study/srs/sessions', {
        level: 1,
        limit: 1,
        stepTypes: ['CONTEXT', 'CONTEXT', 'TYPE', 'LISTEN', 'LISTEN'],
      }).expect(200);
      // Under 4 words: flashcards.
      expect(filtered.body.mode).toBe('FLIP');
      expect(filtered.body.questions).toMatchObject([
        { cardId: cards[1].id, srsType: 'CARD', mode: 'FLIP' },
      ]);
      const contexts = await post('/study/srs/sessions', {
        stepTypes: ['CONTEXT', 'CONTEXT', 'TYPE', 'LISTEN', 'LISTEN'],
      }).expect(200);
      expect(contexts.body.questions.map((q: Question) => q.srsType)).toEqual([
        'LISTEN',
        'TYPE',
        'CONTEXT',
        'CONTEXT',
      ]);
      expect(contexts.body.questions[3].prompt.context).toBe(
        'Câu có l0 ở giữa.',
      );
      await post('/study/srs/sessions', { stepTypes: ['QUIZ'] }).expect(400);
      await post('/study/srs/sessions', { limit: 101 }).expect(400);
    });

    it('moves the level one up when right, one down when wrong, right away', async () => {
      const { cards } = await deckWith(['a', 'b', 'c', 'd']);
      for (const [i, level] of [0, 2, 3, 5].entries()) {
        await atLevel(cards[i].id, level, -DAY);
      }
      const session: Session = (
        await post('/study/srs/sessions', {
          stepTypes: ['QUIZ', 'QUIZ', 'QUIZ', 'QUIZ', 'QUIZ'],
        }).expect(200)
      ).body;
      const reply = async (i: number, correct: boolean) =>
        (
          await post('/study/answers', {
            sessionId: session.id,
            cardId: cards[i].id,
            mode: 'MULTIPLE_CHOICE',
            answer: correct ? `nghĩa ${cards[i].term}` : 'sai',
          }).expect(200)
        ).body;

      const a = await reply(0, true);
      expect(a).toMatchObject({
        srsLevel: 1,
        previousSrsLevel: 0,
        rescheduled: true,
        isDue: false,
        coins: 10,
      });
      const days = (new Date(a.nextReviewAt).getTime() - Date.now()) / DAY;
      expect(days).toBeGreaterThan(0.99);
      expect(await reply(1, false)).toMatchObject({
        srsLevel: 1,
        previousSrsLevel: 2,
        coins: 0,
      });
      expect(await reply(2, true)).toMatchObject({ srsLevel: 4 });
      const top = await reply(3, true);
      expect(top).toMatchObject({ srsLevel: 5, nextReviewAt: null });
      // A second answer to the same word changes nothing.
      expect(await reply(0, false)).toMatchObject({
        srsLevel: 1,
        coins: 0,
        rescheduled: false,
      });
      expect((await progressOf(cards[1].id))!.srsLevel).toBe(1);

      // Leaving without saving keeps the levels; saving pays the coins.
      const done = await post(`/study/sessions/${session.id}/complete`).expect(
        200,
      );
      expect(done.body).toMatchObject({
        correctCount: 3,
        totalCount: 4,
        coinsEarned: 30,
      });
    });

    it('flashcards take the level the learner picks', async () => {
      const { cards } = await deckWith(['a', 'b']);
      await atLevel(cards[0].id, 2, -DAY);
      await atLevel(cards[1].id, 3, -DAY);
      const session: Session = (
        await post('/study/srs/sessions', {}).expect(200)
      ).body;
      expect(session.mode).toBe('FLIP');
      const pick = (i: number, srsLevel?: number) =>
        post('/study/answers', {
          sessionId: session.id,
          cardId: cards[i].id,
          mode: 'FLIP',
          srsLevel,
        });
      const missing = await pick(0).expect(400);
      expect(missing.body.code).toBe('STUDY_RATING_REQUIRED');
      expect((await pick(0, 4).expect(200)).body).toMatchObject({
        correct: true,
        srsLevel: 4,
        previousSrsLevel: 2,
        coins: 10,
      });
      // Lower than before: counted wrong.
      expect((await pick(1, 1).expect(200)).body).toMatchObject({
        correct: false,
        srsLevel: 1,
        coins: 0,
      });
    });

    it('lets the learner correct an answer, moving coins and level', async () => {
      const { cards } = await deckWith(['a', 'b', 'c', 'd']);
      for (const card of cards) await atLevel(card.id, 2, -DAY);
      const session: Session = (
        await post('/study/srs/sessions', {
          stepTypes: ['QUIZ', 'QUIZ', 'QUIZ', 'QUIZ', 'QUIZ'],
        }).expect(200)
      ).body;
      const answers = [];
      for (const [i, card] of cards.entries()) {
        const res = await post('/study/answers', {
          sessionId: session.id,
          cardId: card.id,
          mode: 'MULTIPLE_CHOICE',
          answer: i === 1 ? 'sai' : `nghĩa ${card.term}`,
        }).expect(200);
        answers.push(res.body);
      }
      expect(answers.map((a) => a.coins)).toEqual([10, 0, 10, 10]);
      expect(answers[3].sessionCoins).toBe(30);

      const fixed = await patch(`/study/answers/${answers[1].answerId}`, {
        correct: true,
      }).expect(200);
      expect(fixed.body).toMatchObject({
        correct: true,
        coins: 10,
        streak: 2,
        srsLevel: 3,
        previousSrsLevel: 2,
        sessionCoins: 44, // 10, 10, 12, 12
      });
      expect((await progressOf(cards[1].id))!.srsLevel).toBe(3);
      const wrong = await patch(`/study/answers/${answers[0].answerId}`, {
        correct: false,
      }).expect(200);
      expect(wrong.body).toMatchObject({ coins: 0, srsLevel: 1 });

      const done = await post(`/study/sessions/${session.id}/complete`).expect(
        200,
      );
      expect(done.body).toMatchObject({ correctCount: 3, coinsEarned: 32 });
      const late = await patch(`/study/answers/${answers[0].answerId}`, {
        correct: true,
      }).expect(409);
      expect(late.body.code).toBe('STUDY_SESSION_COMPLETED');
      const foreign = await http()
        .patch(`/api/v1/study/answers/${answers[0].answerId}`)
        .set('Authorization', bob.auth)
        .send({ correct: true })
        .expect(404);
      expect(foreign.body.code).toBe('STUDY_ANSWER_NOT_FOUND');
    });

    it('feeds the due counts of the home page and stats', async () => {
      const { id: deckId, cards } = await deckWith(['a', 'b', 'c']);
      await atLevel(cards[0].id, 0, 0);
      await atLevel(cards[1].id, 3, -DAY);
      await atLevel(cards[2].id, 5, null);
      const summary = await get('/study/summary').expect(200);
      expect(summary.body.decks).toMatchObject([
        { deckId, dueCount: 2, newCount: 0 },
      ]);
      const overview = await get('/stats/overview').expect(200);
      expect(overview.body).toMatchObject({
        studiedCards: 3,
        learningCards: 1,
        matureCards: 1,
        dueCards: 2,
      });
      const deck = await get(`/decks/${deckId}`).expect(200);
      expect(deck.body.progress).toEqual({
        newCount: 0,
        learningCount: 1,
        reviewCount: 2,
        dueCount: 2,
      });
    });
  });
});
