import request from 'supertest';
import type { Prisma } from '../src/generated/prisma/client.js';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
} from './helpers.js';

interface Question {
  cardId: string;
  mode: string;
  prompt: { text: string };
  promptReverse?: { text: string };
  pattern?: string;
  patternReverse?: string;
  partOfSpeech: string | null;
  exampleMasked: string | null;
  exampleTrans: string | null;
  srsLevel: number | null;
}

interface Session {
  id: string | null;
  questions: Question[];
  matchBoards?: string[][];
  practice?: { seed: string; nextCursor: string | null; total: number };
  leftOut: { total: number; sessionLimit: number } | null;
}

describe('Practice page, learned flags and coins (e2e)', () => {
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
  const get = (path: string, user = alice) =>
    http().get(`/api/v1${path}`).set('Authorization', user.auth);
  const start = async (body: object) =>
    (await post('/study/sessions', body).expect(200)).body as Session;

  type CardData = Partial<Prisma.CardCreateWithoutDeckInput>;
  const deckWith = (
    terms: (string | (CardData & { term: string }))[],
    ownerId = alice.userId,
    title = 'Deck',
  ) =>
    t.prisma.deck.create({
      data: {
        ownerId,
        title,
        frontLang: 'en',
        backLang: 'vi',
        cardCount: terms.length,
        cards: {
          create: terms.map((item, position) => {
            const card = typeof item === 'string' ? { term: item } : item;
            return { definition: `nghĩa ${card.term}`, position, ...card };
          }),
        },
      },
      include: { cards: { orderBy: { position: 'asc' } } },
    });
  const termsOf = (
    session: Session,
    deck: { cards: { id: string; term: string }[] },
  ) =>
    session.questions.map(
      (q) => deck.cards.find((c) => c.id === q.cardId)?.term,
    );

  describe('practice batches', () => {
    it('filters by learned flag, keeps the card order, and pages with a cursor', async () => {
      const one = await deckWith(
        ['a', 'b', 'c', 'd', 'e'],
        alice.userId,
        'One',
      );
      const two = await deckWith(['x', 'y'], alice.userId, 'Two');
      const flags = await http()
        .patch('/api/v1/cards/learned')
        .set('Authorization', alice.auth)
        .send({
          items: [
            { cardId: one.cards[1].id, isLearned: true },
            { cardId: two.cards[0].id, isLearned: true },
          ],
        })
        .expect(200);
      expect(flags.body).toEqual({ updated: 2 });

      const count = async (query: string) =>
        (await get(`/study/practice/count?${query}`).expect(200)).body.total;
      const both = `deckIds=${two.id}&deckIds=${one.id}`;
      expect(await count(both)).toBe(5);
      expect(await count(`${both}&learned=LEARNED`)).toBe(2);
      expect(await count(`${both}&learned=ALL`)).toBe(7);
      expect(await count(`deckIds=${one.id}`)).toBe(4);
      expect(await count('')).toBe(5); // every deck of mine
      expect(await count(`${both}&mode=TRANSLATE`)).toBe(0);

      const body = {
        mode: 'FLIP',
        pool: 'PRACTICE',
        deckIds: [two.id, one.id],
        order: 'SEQUENTIAL',
        limit: 2,
      };
      const first = await start(body);
      expect(termsOf(first, { cards: [...one.cards, ...two.cards] })).toEqual([
        'y',
        'a',
      ]);
      expect(first.practice).toMatchObject({ total: 5 });
      expect(first.leftOut).toMatchObject({ total: 3, sessionLimit: 3 });
      const second = await start({
        ...body,
        after: first.practice!.nextCursor,
      });
      expect(termsOf(second, one)).toEqual(['c', 'd']);
      const third = await start({
        ...body,
        after: second.practice!.nextCursor,
      });
      expect(termsOf(third, one)).toEqual(['e']);
      expect(third.practice!.nextCursor).toBeNull();

      const learned = await start({ ...body, learned: 'LEARNED', limit: 10 });
      expect(learned.questions).toHaveLength(2);
    });

    it('keeps one random order for a seed', async () => {
      const deck = await deckWith(
        Array.from({ length: 12 }, (_, i) => `w${i}`),
      );
      const body = { mode: 'MULTIPLE_CHOICE', pool: 'PRACTICE', limit: 5 };
      const first = await start(body);
      const { seed } = first.practice!;
      expect(seed).toEqual(expect.any(String));
      const again = await start({ ...body, seed });
      expect(again.questions.map((q) => q.cardId)).toEqual(
        first.questions.map((q) => q.cardId),
      );
      const next = await start({
        ...body,
        seed,
        after: first.practice!.nextCursor,
      });
      const last = await start({
        ...body,
        seed,
        after: next.practice!.nextCursor,
      });
      const all = [first, next, last].flatMap((s) =>
        s.questions.map((q) => q.cardId),
      );
      expect(all).toHaveLength(12);
      expect(new Set(all)).toEqual(new Set(deck.cards.map((c) => c.id)));
      expect(last.practice!.nextCursor).toBeNull();
    });

    it('checks the decks and the scope', async () => {
      const secret = await deckWith(['s'], bob.userId);
      const res = await post('/study/sessions', {
        mode: 'FLIP',
        pool: 'PRACTICE',
        deckIds: [secret.id],
      }).expect(404);
      expect(res.body.code).toBe('DECK_NOT_FOUND');
      const mine = await deckWith(['a']);
      for (const body of [
        { mode: 'FLIP', pool: 'PRACTICE', deckId: mine.id },
        { mode: 'FLIP', deckIds: [mine.id] },
      ]) {
        const conflict = await post('/study/sessions', body).expect(400);
        expect(conflict.body.code).toBe('STUDY_SCOPE_CONFLICT');
      }
      await post('/study/sessions', {
        mode: 'FLIP',
        pool: 'PRACTICE',
        deckIds: Array.from({ length: 11 }, () => mine.id),
      }).expect(400);
      await post('/study/sessions', {
        mode: 'FLIP',
        pool: 'PRACTICE',
        limit: 201,
      }).expect(400);
      const learned = await http()
        .patch('/api/v1/cards/learned')
        .set('Authorization', alice.auth)
        .send({ items: [{ cardId: secret.cards[0].id, isLearned: true }] })
        .expect(404);
      expect(learned.body.code).toBe('CARD_NOT_FOUND');
    });
  });

  describe('Save & finish', () => {
    it('saves the learned flags with the coins, once', async () => {
      const deck = await deckWith(['a', 'b', 'c']);
      const other = await deckWith(['z']);
      await http()
        .patch('/api/v1/cards/learned')
        .set('Authorization', alice.auth)
        .send({ items: [{ cardId: deck.cards[2].id, isLearned: true }] })
        .expect(200);
      const session = await start({
        mode: 'MULTIPLE_CHOICE',
        pool: 'PRACTICE',
        deckIds: [deck.id],
        learned: 'ALL',
        order: 'SEQUENTIAL',
      });
      for (const [i, q] of session.questions.entries()) {
        await post('/study/answers', {
          sessionId: session.id,
          cardId: q.cardId,
          mode: 'MULTIPLE_CHOICE',
          answer: i === 2 ? 'sai' : `nghĩa ${deck.cards[i].term}`,
        }).expect(200);
      }
      const save = (learned: object[]) =>
        post(`/study/sessions/${session.id}/complete`, { learned });
      const done = await save([
        { cardId: deck.cards[0].id, isLearned: true },
        { cardId: deck.cards[1].id, isLearned: false },
        { cardId: deck.cards[2].id, isLearned: false },
        { cardId: other.cards[0].id, isLearned: true }, // not in the session
      ]).expect(200);
      expect(done.body).toMatchObject({
        coinsEarned: 20,
        coinsExpected: 20,
        dailyCapReached: false,
        coinBalance: 20,
        correctCount: 2,
        totalCount: 3,
      });
      const learnedIds = async () =>
        (await t.prisma.learnedCard.findMany()).map((l) => l.cardId).sort();
      expect(await learnedIds()).toEqual([deck.cards[0].id]);

      // A retry returns the same result and changes nothing.
      const again = await save([
        { cardId: deck.cards[1].id, isLearned: true },
      ]).expect(200);
      expect(again.body).toEqual(done.body);
      expect(await learnedIds()).toEqual([deck.cards[0].id]);

      const words = await get(`/decks/${deck.id}/cards`).expect(200);
      expect(
        words.body.items.map((c: { isLearned: boolean }) => c.isLearned),
      ).toEqual([true, false, false]);
    });

    it('ends early with the answered words, in any mode', async () => {
      const deck = await deckWith(['a', 'b', 'c']);
      const session = await start({ deckId: deck.id, mode: 'MIXED' });
      const res = await post(`/study/sessions/${session.id}/complete`, {
        early: true,
      }).expect(409);
      expect(res.body.code).toBe('STUDY_SESSION_INCOMPLETE');
      const q = session.questions[0];
      const card = deck.cards.find((c) => c.id === q.cardId)!;
      await post('/study/answers', {
        sessionId: session.id,
        cardId: q.cardId,
        mode: q.mode,
        rating: 'GOOD',
        answer: q.mode === 'FLIP' ? undefined : card.definition,
      }).expect(200);
      const done = await post(`/study/sessions/${session.id}/complete`, {
        early: true,
      }).expect(200);
      expect(done.body).toMatchObject({
        totalCount: 1,
        correctCount: 1,
        coinsEarned: 10,
      });
    });

    it('replays only the words first answered wrong', async () => {
      const deck = await deckWith(['a', 'b', 'c', 'd']);
      const session = await start({ deckId: deck.id, mode: 'TYPE_ANSWER' });
      for (const q of session.questions) {
        const card = deck.cards.find((c) => c.id === q.cardId)!;
        const wrong = ['b', 'd'].includes(card.term);
        await post('/study/answers', {
          sessionId: session.id,
          cardId: q.cardId,
          mode: 'TYPE_ANSWER',
          answer: wrong ? 'nope' : card.term,
        }).expect(200);
      }
      await post(`/study/sessions/${session.id}/complete`).expect(200);
      const retry = await start({
        mode: 'TYPE_ANSWER',
        replayOf: session.id,
        wrongOnly: true,
      });
      expect(termsOf(retry, deck)).toEqual(['b', 'd']);
      const conflict = await post('/study/sessions', {
        mode: 'TYPE_ANSWER',
        deckId: deck.id,
        wrongOnly: true,
      }).expect(400);
      expect(conflict.body.code).toBe('STUDY_SCOPE_CONFLICT');
    });
  });

  describe('typing directions and question details', () => {
    it('gives both directions and grades each answer by its own', async () => {
      const deck = await deckWith([
        {
          term: 'handle (v)',
          definition: 'cầm, xử lý; điều khiển (máy)',
          partOfSpeech: 'verb',
          example: 'Handle it with care, she handles it well.',
          exampleTrans: 'Cầm nó cẩn thận.',
        },
      ]);
      const session = await start({ deckId: deck.id, mode: 'TYPE_ANSWER' });
      const [q] = session.questions;
      expect(q).toMatchObject({
        prompt: { text: 'cầm, xử lý; điều khiển (máy)' },
        pattern: '______',
        promptReverse: { text: 'handle (v)' },
        patternReverse: '___',
        partOfSpeech: 'verb',
        exampleMasked: '______ it with care, she handles it well.',
        exampleTrans: 'Cầm nó cẩn thận.',
        srsLevel: null,
      });
      const reply = async (answer: string, direction?: string) =>
        (
          await post('/study/answers', {
            sessionId: session.id,
            cardId: q.cardId,
            mode: 'TYPE_ANSWER',
            answer,
            direction,
          }).expect(200)
        ).body;
      expect(await reply('xu ly', 'EN_VI')).toMatchObject({
        correct: true,
        expected: 'cầm, xử lý; điều khiển (máy)',
      });
      expect(await reply('HANDLE')).toMatchObject({
        correct: true,
        expected: 'handle (v)',
      });
      expect(await reply('cầm', 'VI_EN')).toMatchObject({ correct: false });

      const hint = await post('/study/hints', {
        sessionId: session.id,
        cardId: q.cardId,
        direction: 'EN_VI',
      }).expect(200);
      expect(hint.body.hint).toMatch(/^[_cầm]{3}$/);
    });

    it('splits MATCH into boards; a wrong pair can be retried, timeouts break the streak', async () => {
      const deck = await deckWith(
        Array.from({ length: 10 }, (_, i) => `w${i}`),
      );
      const session = await start({ deckId: deck.id, mode: 'MATCH' });
      expect(session.matchBoards!.map((b) => b.length)).toEqual([8, 2]);
      const firstBoard = session.questions
        .slice(0, 8)
        .map((q) => `nghĩa ${deck.cards.find((c) => c.id === q.cardId)!.term}`)
        .sort();
      expect([...session.matchBoards![0]].sort()).toEqual(firstBoard);

      const pair = async (i: number, answer: string) =>
        (
          await post('/study/answers', {
            sessionId: session.id,
            cardId: session.questions[i].cardId,
            mode: 'MATCH',
            answer,
          }).expect(200)
        ).body;
      const right = (i: number) =>
        `nghĩa ${deck.cards.find((c) => c.id === session.questions[i].cardId)!.term}`;

      expect(await pair(0, right(0))).toMatchObject({ coins: 10, streak: 1 });
      expect(await pair(1, right(2))).toMatchObject({
        correct: false,
        coins: 0,
        streak: 0,
      });
      expect(await pair(1, right(1))).toMatchObject({ coins: 10, streak: 1 });
      expect(await pair(2, right(2))).toMatchObject({ coins: 10, streak: 2 });
      const miss = await post(
        `/study/sessions/${session.id}/match-miss`,
      ).expect(200);
      expect(miss.body).toEqual({ streak: 0, sessionCoins: 30 });
      expect(await pair(3, right(3))).toMatchObject({ streak: 1 });
      expect(await pair(4, '')).toMatchObject({ correct: false, coins: 0 });
      // Decided: a later right pair earns nothing.
      expect(await pair(4, right(4))).toMatchObject({ coins: 0 });

      const done = await post(`/study/sessions/${session.id}/complete`, {
        early: true,
      }).expect(200);
      expect(done.body).toMatchObject({
        totalCount: 5,
        correctCount: 4,
        coinsEarned: 40,
      });
      const after = await post(
        `/study/sessions/${session.id}/match-miss`,
      ).expect(409);
      expect(after.body.code).toBe('STUDY_SESSION_COMPLETED');
      const flip = await start({ deckId: deck.id, mode: 'FLIP' });
      const mismatch = await post(
        `/study/sessions/${flip.id}/match-miss`,
      ).expect(400);
      expect(mismatch.body.code).toBe('STUDY_SESSION_MISMATCH');
    });
  });
});
