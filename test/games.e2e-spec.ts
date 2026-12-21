import request from 'supertest';
import { hashPrefix } from '../src/study/prefix-hashes.js';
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
  prompt: { text: string };
  card?: { term: string };
  choices?: string[];
  letters?: string[];
  pattern?: string;
  keyword?: string;
  maxHints?: number;
  prefixSalt?: string;
  prefixHashes?: string[];
  prefixHashesReverse?: string[];
}

describe('Games, translation and pronunciation (e2e)', () => {
  let t: TestApp;
  let alice: { userId: string; auth: string };

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.app.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    alice = await loginAs(t, { sub: 'alice', email: 'alice@example.com' });
  });

  const post = (path: string, body?: object) =>
    request(t.app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Authorization', alice.auth)
      .send(body);
  const get = async (path: string) =>
    (
      await request(t.app.getHttpServer())
        .get(`/api/v1${path}`)
        .set('Authorization', alice.auth)
        .expect(200)
    ).body;

  type CardData = Partial<Prisma.CardCreateWithoutDeckInput> & { term: string };
  const deckWith = (cards: CardData[]) =>
    t.prisma.deck.create({
      data: {
        ownerId: alice.userId,
        title: 'Deck',
        frontLang: 'en',
        backLang: 'vi',
        cardCount: cards.length,
        cards: {
          create: cards.map((card, position) => ({
            definition: `nghĩa ${card.term}`,
            position,
            ...card,
          })),
        },
      },
      include: { cards: { orderBy: { position: 'asc' } } },
    });

  const study = (cardId: string, dueIn: number) =>
    t.prisma.cardProgress.create({
      data: withSrs({
        userId: alice.userId,
        cardId,
        state: 'REVIEW',
        scheduledDays: 5,
        due: new Date(Date.now() + dueIn),
        stability: 5,
        difficulty: 5,
        reps: 2,
        lastReview: new Date(Date.now() - DAY),
      }),
    });

  const start = async (body: object) =>
    (await post('/study/sessions', body).expect(200)).body as {
      id: string;
      isPractice: boolean;
      questions: Question[];
    };
  const answer = async (body: object) =>
    (await post('/study/answers', body).expect(200)).body;
  const complete = (id: string, body?: object) =>
    post(`/study/sessions/${id}/complete`, body);

  describe('questions', () => {
    it('RHYTHM_TYPE shows the meaning and the word', async () => {
      const { id: deckId } = await deckWith([{ term: 'river' }]);
      const session = await start({ deckId, mode: 'RHYTHM_TYPE' });
      expect(session.isPractice).toBe(true);
      expect(session.questions[0]).toMatchObject({
        mode: 'RHYTHM_TYPE',
        prompt: { text: 'nghĩa river' },
        card: { term: 'river' },
      });
    });

    it('QUICK_CHOICE offers four meanings', async () => {
      const { id: deckId } = await deckWith(
        ['a', 'b', 'c', 'd', 'e'].map((term) => ({ term })),
      );
      const { questions } = await start({ deckId, mode: 'QUICK_CHOICE' });
      expect(questions).toHaveLength(5);
      for (const q of questions) {
        expect(q.choices).toHaveLength(4);
        expect(q.choices).toContain(`nghĩa ${q.prompt.text}`);
        expect(q.card).toBeUndefined();
      }
    });

    it('WORD_BUILD gives shuffled letters, for words that fit only', async () => {
      const { id: deckId } = await deckWith([
        { term: 'go' },
        { term: 'Up-to-date', definition: 'mới nhất' },
        { term: 'a very long expression indeed' },
        { term: 'sun' },
      ]);
      const session = await start({ deckId, mode: 'WORD_BUILD', limit: 2 });
      expect(session.questions.map((q) => q.pattern)).toEqual([
        '__-__-____',
        '___',
      ]);
      const [first] = session.questions;
      expect(first.letters?.toSorted().join('')).toBe('adeopttu');
      expect(first).not.toHaveProperty('answerLength');
      expect(JSON.stringify(first)).not.toContain('Up-to-date');

      // A replay in this mode drops the unfit words too.
      const flip = await start({ deckId, mode: 'FLIP' });
      const replay = await start({ replayOf: flip.id, mode: 'WORD_BUILD' });
      expect(replay.questions).toHaveLength(2);
    });

    it('TRANSLATE needs an example with its translation', async () => {
      const { id: deckId } = await deckWith([
        { term: 'no example' },
        { term: 'half', example: 'Half.', exampleTrans: '' },
        {
          term: 'river',
          example: 'The river is very deep here.',
          exampleTrans: 'Sông ở đây rất sâu.',
        },
      ]);
      const { questions } = await start({ deckId, mode: 'TRANSLATE' });
      expect(questions).toEqual([
        {
          mode: 'TRANSLATE',
          cardId: expect.any(String),
          deckId,
          isNew: true,
          prompt: { text: 'Sông ở đây rất sâu.' },
          keyword: 'river',
          maxHints: 3,
          pattern: '*** ***** ** **** **** ****.',
          promptReverse: { text: 'The river is very deep here.', lang: 'en' },
          patternReverse: '**** * *** *** ***.',
          prefixSalt: expect.any(String),
          prefixCap: 40,
          prefixHashes: expect.any(Array),
          prefixHashesReverse: expect.any(Array),
          partOfSpeech: null,
          exampleMasked: 'The _____ is very deep here.',
          exampleTrans: 'Sông ở đây rất sâu.',
          srsLevel: null,
        },
      ]);
      // What is typed can be checked as a prefix, in either direction, never the whole text.
      const [question] = questions;
      const salt = question.prefixSalt!;
      expect(question.prefixHashes).toContain(hashPrefix(salt, 'the river'));
      expect(question.prefixHashes).not.toContain(
        hashPrefix(salt, 'the rover'),
      );
      expect(question.prefixHashesReverse).toContain(
        hashPrefix(salt, 'song o day'),
      );

      const { id: plain } = await deckWith([{ term: 'x' }]);
      const none = await start({ deckId: plain, mode: 'TRANSLATE' });
      expect(none).toMatchObject({ id: null, questions: [] });
    });

    it('studies a whole path and everything, filtered the same way', async () => {
      const { id: deckId } = await deckWith([{ term: 'go' }, { term: 'sun' }]);
      const path = await t.prisma.learningPath.create({
        data: {
          slug: 'p',
          title: 'P',
          language: 'en',
          items: { create: { deckId, position: 0 } },
        },
      });
      for (const scope of [{ pathId: path.id }, {}]) {
        const { questions } = await start({ ...scope, mode: 'WORD_BUILD' });
        expect(questions.map((q) => q.pattern)).toEqual(['___']);
      }
    });
  });

  describe('grading and schedule', () => {
    it.each(['RHYTHM_TYPE', 'TRANSLATE', 'PRONUNCIATION'])(
      '%s never moves a studied word, even a due one',
      async (mode) => {
        const { id: deckId, cards } = await deckWith([
          { term: 'river', example: 'I see a river.', exampleTrans: 'x' },
        ]);
        const before = await study(cards[0].id, -DAY);
        const session = await start({ deckId, mode, pool: 'QUEUE' });
        expect(session.isPractice).toBe(false);
        const text = mode === 'TRANSLATE' ? 'I see a river' : 'river';
        for (const reply of [text, 'nonsense here']) {
          expect(
            await answer({
              sessionId: session.id,
              cardId: cards[0].id,
              mode,
              answer: reply,
            }),
          ).toMatchObject({
            correct: reply === text,
            rescheduled: false,
            due: before.due.toISOString(),
          });
        }
        expect(await t.prisma.cardProgress.findMany()).toEqual([before]);
      },
    );

    it.each(['RHYTHM_TYPE', 'PRONUNCIATION'])(
      '%s brings a new word into the SRS at level 0',
      async (mode) => {
        const { cards } = await deckWith([{ term: 'river' }]);
        const reply = { cardId: cards[0].id, mode, answer: 'river' };
        expect(await answer(reply)).toMatchObject({
          correct: true,
          rating: 'GOOD',
          rescheduled: false,
          srsLevel: 0,
          previousSrsLevel: null,
          points: null,
        });
        expect(await answer(reply)).toMatchObject({
          srsLevel: 0,
          previousSrsLevel: 0,
        });
      },
    );

    it('QUICK_CHOICE never rates EASY, WORD_BUILD accepts no typo', async () => {
      const { cards } = await deckWith([{ term: 'carbon footprint' }]);
      const cardId = cards[0].id;
      expect(
        await answer({
          cardId,
          mode: 'QUICK_CHOICE',
          answer: 'nghĩa carbon footprint',
          durationMs: 200,
        }),
      ).toMatchObject({ rating: 'GOOD', rescheduled: false });
      expect(
        await answer({
          cardId,
          mode: 'WORD_BUILD',
          answer: 'carbon footpritn',
        }),
      ).toMatchObject({ correct: false, expected: 'carbon footprint' });
    });

    it('PRONUNCIATION accepts an alternative', async () => {
      const { cards } = await deckWith([{ term: 'suite' }]);
      const reply = {
        cardId: cards[0].id,
        mode: 'PRONUNCIATION',
        answer: 'sweet',
      };
      expect(await answer(reply)).toMatchObject({ correct: false });
      expect(
        await answer({ ...reply, alternatives: ['sweets', 'suite'] }),
      ).toMatchObject({ correct: true, distance: 0 });
      await post('/study/answers', {
        ...reply,
        alternatives: Array(6).fill('x'),
      }).expect(400);
    });

    it('TRANSLATE gives hints word by word, as stars', async () => {
      const { id: deckId, cards } = await deckWith([
        {
          term: 'river',
          example: 'The river is very deep here.',
          exampleTrans: 'Sông ở đây rất sâu.',
        },
      ]);
      const session = await start({ deckId, mode: 'TRANSLATE' });
      const body = { sessionId: session.id, cardId: cards[0].id };
      const hints: string[] = [];
      for (let i = 0; i < 3; i++) {
        hints.push((await post('/study/hints', body).expect(200)).body.hint);
      }
      expect(hints).toEqual([
        'The ***** ** **** **** ****.',
        'The river ** **** **** ****.',
        'The river is **** **** ****.',
      ]);
      await post('/study/hints', body).expect(409);
      expect(
        await answer({
          ...body,
          mode: 'TRANSLATE',
          answer: 'the river is very deep here',
        }),
      ).toMatchObject({
        correct: true,
        rating: 'GOOD',
        coins: 4, // 3 hints
        expected: 'The river is very deep here.',
      });
    });

    it('MIXED sessions refuse these modes', async () => {
      const { id: deckId, cards } = await deckWith([{ term: 'river' }]);
      const { id } = await start({ deckId, mode: 'MIXED' });
      const res = await post('/study/answers', {
        sessionId: id,
        cardId: cards[0].id,
        mode: 'RHYTHM_TYPE',
        answer: 'river',
      }).expect(400);
      expect(res.body.code).toBe('STUDY_SESSION_MISMATCH');
    });
  });

  describe('score', () => {
    const terms = ['one', 'two', 'three', 'four', 'five', 'six'];
    const play = async (
      replies: [index: number, ok: boolean, durationMs?: number][],
      mode = 'WORD_BUILD',
    ) => {
      const { id: deckId, cards } = await deckWith(
        terms.map((term) => ({ term })),
      );
      const session = await start({ deckId, mode });
      const points: number[] = [];
      for (const [i, ok, durationMs] of replies) {
        const result = await answer({
          sessionId: session.id,
          cardId: cards[i].id,
          mode,
          answer: ok ? terms[i] : 'nope',
          durationMs,
        });
        points.push(result.points);
      }
      return { session, cards, points };
    };

    it('adds speed and combo, first answers only', async () => {
      const { session, points } = await play([
        [0, true, 0],
        [1, true, 5000],
        [2, false, 0],
        [2, true, 0], // again: no points, and the combo stays broken
        [3, true],
        [4, true, 20_000],
        [5, true, 10_000],
      ]);
      expect(points).toEqual([150, 135, 0, 0, 100, 110, 120]);

      const res = await complete(session.id).expect(200);
      expect(res.body).toMatchObject({
        score: 615,
        isBestScore: true,
        correctCount: 5,
        totalCount: 6,
        coinsEarned: 52, // 10 per right answer, +2 for the 3rd in a row
      });
      const [item] = (await get('/study/sessions')).items;
      expect(item).toMatchObject({ mode: 'WORD_BUILD', score: 615 });
    });

    it('ends early with the words answered, and tells the best score', async () => {
      const first = await play([
        [0, true],
        [1, false],
      ]);
      const missing = await complete(first.session.id).expect(409);
      expect(missing.body.code).toBe('STUDY_SESSION_INCOMPLETE');
      for (let i = 0; i < 2; i++) {
        const res = await complete(first.session.id, { early: true });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
          score: 100,
          isBestScore: true,
          totalCount: 2,
          correctCount: 1,
          coinsEarned: 10,
          coinBalance: 10,
        });
      }

      const worse = await play([[0, false]]);
      const bad = await complete(worse.session.id, { early: true });
      expect(bad.body).toMatchObject({ score: 0, isBestScore: false });
      const equal = await play([[0, true]]);
      const same = await complete(equal.session.id, { early: true });
      expect(same.body).toMatchObject({ score: 100, isBestScore: false });
      // Records are kept per mode.
      const other = await play([[0, true]], 'RHYTHM_TYPE');
      const best = await complete(other.session.id, { early: true });
      expect(best.body).toMatchObject({ score: 100, isBestScore: true });

      const { byMode } = await get('/stats/practice');
      expect(
        byMode.map((m: { mode: string; bestScore: number }) => [
          m.mode,
          m.bestScore,
        ]),
      ).toEqual([
        ['WORD_BUILD', 100],
        ['RHYTHM_TYPE', 100],
      ]);
    });

    it('cannot end early without an answer; other modes end early too, without a score', async () => {
      const { session } = await play([]);
      const empty = await complete(session.id, { early: true }).expect(409);
      expect(empty.body.code).toBe('STUDY_SESSION_INCOMPLETE');

      const { id: deckId, cards } = await deckWith([
        { term: 'a' },
        { term: 'b' },
      ]);
      const spoken = await start({ deckId, mode: 'PRONUNCIATION' });
      const result = await answer({
        sessionId: spoken.id,
        cardId: cards[0].id,
        mode: 'PRONUNCIATION',
        answer: 'a',
      });
      expect(result.points).toBeNull();
      await complete(spoken.id, { early: 'yes' }).expect(400);
      await complete(spoken.id).expect(409);
      const done = await complete(spoken.id, { early: true }).expect(200);
      expect(done.body).toMatchObject({
        score: null,
        isBestScore: false,
        totalCount: 1,
        coinsEarned: 0, // no coins for pronunciation
      });
    });
  });
});
