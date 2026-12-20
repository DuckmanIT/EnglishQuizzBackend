import { randomUUID } from 'node:crypto';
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

describe('Words across decks and card notes (e2e)', () => {
  let t: TestApp;
  let alice: { userId: string; auth: string };
  let bob: { userId: string; auth: string };
  let clock: number;
  const http = () => request(t.app.getHttpServer());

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
    clock = Date.now() - 10 * DAY;
  });

  /** Creates a deck; each card is a term or [term, definition], each newer than the one before. */
  const deckOf = (
    ownerId: string | null,
    cards: (string | [string, string])[],
    extra: Partial<Prisma.DeckUncheckedCreateInput> = {},
  ) =>
    t.prisma.deck.create({
      data: {
        ownerId,
        title: 'Deck',
        frontLang: 'en',
        backLang: 'vi',
        cardCount: cards.length,
        ...extra,
        cards: {
          create: cards.map((card, position) => {
            const [term, definition] = Array.isArray(card)
              ? card
              : [card, `nghĩa ${card}`];
            clock += 1000;
            return { term, definition, position, createdAt: new Date(clock) };
          }),
        },
      },
      include: { cards: { orderBy: { position: 'asc' } } },
    });

  const study = async (
    term: string,
    data: Partial<Prisma.CardProgressUncheckedCreateInput> & {
      due?: Date;
    } = {},
    userId = alice.userId,
  ) => {
    const card = await t.prisma.card.findFirstOrThrow({ where: { term } });
    await t.prisma.cardProgress.create({
      data: withSrs({
        userId,
        cardId: card.id,
        state: 'REVIEW',
        scheduledDays: 5,
        due: new Date(Date.now() + DAY),
        reps: 1,
        ...data,
      }),
    });
  };

  const words = (
    query: Record<string, string | number> = {},
    auth = alice.auth,
  ) => http().get('/api/v1/cards').query(query).set('Authorization', auth);
  const terms = async (
    query: Record<string, string | number> = {},
    auth = alice.auth,
  ): Promise<string[]> => {
    const res = await words(query, auth).expect(200);
    const list = res.body.items.map((i: { term: string }) => i.term);
    expect(res.body.total).toBe(list.length);
    return list;
  };

  describe('GET /cards', () => {
    it('lists words of all my decks, newest first, with the full shape', async () => {
      const deck = await deckOf(alice.userId, ['one'], { title: 'Mine' });
      await deckOf(alice.userId, ['two', 'three']);
      await study('one', { scheduledDays: 21, lapses: 1 });

      const res = await words().expect(200);
      expect(res.body).toMatchObject({
        page: 1,
        pageSize: 50,
        total: 3,
        counts: { total: 3, mastered: 1, learned: 0 },
      });
      expect(res.body.items.map((i: { term: string }) => i.term)).toEqual([
        'three',
        'two',
        'one',
      ]);
      expect(res.body.items[0]).toMatchObject({
        progress: null,
        isMastered: false,
      });
      expect(res.body.items[2]).toEqual({
        id: deck.cards[0].id,
        deckId: deck.id,
        deckTitle: 'Mine',
        deckIcon: null,
        isOwner: true,
        isMastered: true,
        isLearned: false,
        term: 'one',
        definition: 'nghĩa one',
        phonetic: null,
        partOfSpeech: null,
        context: null,
        example: null,
        exampleTrans: null,
        note: null,
        imageUrl: null,
        audioUrl: null,
        position: 0,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        progress: {
          state: 'REVIEW',
          due: '9999-12-31T00:00:00.000Z', // level 5: never due again
          lastReview: null,
          reps: 1,
          lapses: 1,
          srsLevel: 5,
          nextReviewAt: null,
        },
      });
    });

    it("never shows words of someone else's private deck", async () => {
      const secret = await deckOf(bob.userId, ['secret', 'secret two']);
      // Alice studied it while it was shared; it has been private since.
      await study('secret', { scheduledDays: 30 });

      const queries: Record<string, string>[] = [
        {},
        { q: 'secret' },
        { status: 'mastered' },
        { status: 'new' },
      ];
      for (const query of queries) {
        expect(await terms(query)).toEqual([]);
      }
      const res = await words().expect(200);
      expect(res.body.counts).toEqual({ total: 0, mastered: 0, learned: 0 });
      const denied = await words({ deckId: secret.id }).expect(404);
      expect(denied.body.code).toBe('DECK_NOT_FOUND');
      expect(await terms({}, bob.auth)).toHaveLength(2);
    });

    it('includes shared and system decks only once I have studied them', async () => {
      await deckOf(bob.userId, ['s1', 's2'], { visibility: 'PUBLIC' });
      const system = await deckOf(null, ['sys'], {
        source: 'SYSTEM',
        visibility: 'PUBLIC',
      });
      expect(await terms()).toEqual([]);
      expect(await terms({ deckId: system.id })).toEqual([]);

      await study('s1');
      expect(await terms()).toEqual(['s2', 's1']);
      const res = await words().expect(200);
      expect(res.body.items[0].isOwner).toBe(false);
      // The overview counts the same words.
      const overview = await http()
        .get('/api/v1/stats/overview')
        .set('Authorization', alice.auth)
        .expect(200);
      expect(res.body.counts).toEqual({
        total: overview.body.totalCards,
        mastered: overview.body.matureCards,
        learned: 0,
      });
    });

    it('searches term and definition in any case, taking wildcards literally', async () => {
      await deckOf(alice.userId, [
        ['Apple', 'quả táo'],
        ['pear', 'quả lê'],
        ['100%', 'trọn vẹn'],
        ['snake_case', 'kiểu viết'],
        ['back\\slash', 'gạch chéo'],
      ]);
      expect(await terms({ q: 'aPPl' })).toEqual(['Apple']);
      expect(await terms({ q: '  QUẢ ' })).toEqual(['pear', 'Apple']);
      expect(await terms({ q: 'QUẢ'.normalize('NFD') })).toHaveLength(2);
      expect(await terms({ q: '%' })).toEqual(['100%']);
      expect(await terms({ q: '_' })).toEqual(['snake_case']);
      expect(await terms({ q: '\\' })).toEqual(['back\\slash']);
      expect(await terms({ q: 'nothing' })).toEqual([]);
      expect(await terms({ q: ' ' })).toHaveLength(5);
    });

    it('filters by each status, with counts that only follow the deck', async () => {
      const deck = await deckOf(alice.userId, [
        'never',
        'mastered',
        'mastered due',
        'almost',
        'learning due',
        'state new',
      ]);
      const past = new Date(Date.now() - DAY);
      await study('mastered', { scheduledDays: 21 });
      await study('mastered due', { scheduledDays: 40, due: past });
      await study('almost', { scheduledDays: 14 }); // level 4
      await study('learning due', { state: 'LEARNING', due: past });
      await study('state new', { state: 'NEW', due: past, reps: 0 });
      // Bob's progress on the same card changes nothing for Alice.
      await study('never', { scheduledDays: 99, due: past }, bob.userId);

      const sorted = async (status: string) => (await terms({ status })).sort();
      expect(await sorted('all')).toHaveLength(6);
      expect(await sorted('mastered')).toEqual(['mastered', 'mastered due']);
      expect(await sorted('unmastered')).toEqual([
        'almost',
        'learning due',
        'never',
        'state new',
      ]);
      // Level 5 without a review cycle is never due; any progress row is in the SRS (level 0 here).
      expect(await sorted('due')).toEqual(['learning due', 'state new']);
      expect(await sorted('new')).toEqual(['never']);

      await deckOf(alice.userId, ['mastered elsewhere']);
      await study('mastered elsewhere', { scheduledDays: 50 });
      const res = await words({
        status: 'mastered',
        deckId: deck.id,
        q: 'due',
      }).expect(200);
      expect(res.body.items).toMatchObject([
        { term: 'mastered due', isMastered: true },
      ]);
      expect(res.body.total).toBe(1);
      expect(res.body.counts).toEqual({ total: 6, mastered: 2, learned: 0 });
      const all = await words({ status: 'mastered', q: 'due' }).expect(200);
      expect(all.body.counts).toEqual({ total: 7, mastered: 3, learned: 0 });
    });

    it('counts the words marked as learned, apart from the SRS level', async () => {
      const deck = await deckOf(alice.userId, ['a', 'b', 'c']);
      await deckOf(alice.userId, ['d']);
      await study('a', { scheduledDays: 21 }); // mastered, not marked
      const ids = await t.prisma.card.findMany({
        where: { term: { in: ['b', 'c', 'd'] } },
        select: { id: true },
      });
      await http()
        .patch('/api/v1/cards/learned')
        .set('Authorization', alice.auth)
        .send({ items: ids.map(({ id }) => ({ cardId: id, isLearned: true })) })
        .expect(200);
      // Bob's flags change nothing for Alice.
      await t.prisma.learnedCard.create({
        data: { userId: bob.userId, cardId: deck.cards[0].id },
      });

      const all = await words().expect(200);
      expect(all.body.counts).toEqual({ total: 4, mastered: 1, learned: 3 });
      const one = await words({ deckId: deck.id, q: 'zzz' }).expect(200);
      expect(one.body.counts).toEqual({ total: 3, mastered: 1, learned: 2 });
    });

    it('pages through the words in a stable order', async () => {
      const deck = await deckOf(alice.userId, ['a', 'b', 'c', 'd', 'e']);
      // Same creation time, as after an import: the id decides.
      await t.prisma.card.updateMany({
        where: { deckId: deck.id },
        data: { createdAt: new Date() },
      });
      const ids: string[] = [];
      for (const page of [1, 2, 3]) {
        const res = await words({ page, pageSize: 2 }).expect(200);
        expect(res.body).toMatchObject({ page, pageSize: 2, total: 5 });
        ids.push(...res.body.items.map((i: { id: string }) => i.id));
      }
      expect(ids).toEqual(deck.cards.map(({ id }) => id).sort());
    });

    it('validates the query', async () => {
      await words({ q: 'x'.repeat(100) }).expect(200);
      await words({ pageSize: 100 }).expect(200);
      await words({ q: 'x'.repeat(101) }).expect(400);
      await words({ status: 'nope' }).expect(400);
      await words({ deckId: 'nope' }).expect(400);
      await words({ page: 0 }).expect(400);
      await words({ pageSize: 101 }).expect(400);
      await words({ deckId: randomUUID() }).expect(404);
      await http().get('/api/v1/cards').expect(401);
    });
  });

  describe('notes', () => {
    it('saves, edits, clears, imports and clones notes', async () => {
      const deck = await deckOf(alice.userId, []);
      const as = (req: request.Test) => req.set('Authorization', alice.auth);
      const added = await as(http().post(`/api/v1/decks/${deck.id}/cards`))
        .send({
          cards: [
            { term: 'a', definition: 'A', note: '  hay nhầm với b ' },
            { term: 'b', definition: 'B' },
          ],
        })
        .expect(201);
      expect(added.body.map((c: { note: unknown }) => c.note)).toEqual([
        'hay nhầm với b',
        null,
      ]);

      const patch = (body: object) =>
        as(http().patch(`/api/v1/cards/${added.body[1].id}`)).send(body);
      expect((await patch({ note: 'mới' }).expect(200)).body.note).toBe('mới');
      expect((await patch({ term: 'b2' }).expect(200)).body.note).toBe('mới');
      expect((await patch({ note: '' }).expect(200)).body.note).toBeNull();
      await patch({ note: 'x'.repeat(500) }).expect(200);
      await patch({ note: 'x'.repeat(501) }).expect(400);
      await patch({ note: null }).expect(200);

      const imported = await as(
        http().post(`/api/v1/decks/${deck.id}/cards/import`),
      )
        .send({
          content: 'Từ\tNghĩa\tGhi chú\nc\tC\tghi chú c\nd\tD\t',
          hasHeader: true,
        })
        .expect(200);
      expect(imported.body.cards[0].note).toBe('ghi chú c');

      const copy = await as(
        http().post(`/api/v1/decks/${deck.id}/clone`),
      ).expect(201);
      const cards = await as(
        http().get(`/api/v1/decks/${copy.body.id}/cards`),
      ).expect(200);
      expect(
        cards.body.items.map((c: { term: string; note: unknown }) => [
          c.term,
          c.note,
        ]),
      ).toEqual([
        ['a', 'hay nhầm với b'],
        ['b2', null],
        ['c', 'ghi chú c'],
        ['d', null],
      ]);
    });
  });
});
