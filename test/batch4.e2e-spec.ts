import request from 'supertest';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
} from './helpers.js';

const ALICE = { sub: 'alice', email: 'alice@example.com', name: 'Alice' };
const BOB = { sub: 'bob', email: 'bob@example.com', name: 'Bob' };
const CAROL = { sub: 'carol', email: 'carol@example.com', name: 'Carol' };

type Login = { userId: string; auth: string };

describe('Batch 4: deck icons, bulk delete, class resources, leaderboards, shop effects (e2e)', () => {
  let t: TestApp;
  let alice: Login;
  let bob: Login;
  let carol: Login;

  const api = () => request(t.app.getHttpServer());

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
    carol = await loginAs(t, CAROL);
  });

  async function deckOf(
    who: Login,
    body: Record<string, unknown> = {},
    terms = ['one', 'two', 'three'],
  ): Promise<{ id: string; icon: string | null; cardIds: string[] }> {
    const deck = await api()
      .post('/api/v1/decks')
      .set('Authorization', who.auth)
      .send({ title: 'Deck', frontLang: 'en', backLang: 'vi', ...body })
      .expect(201);
    const cards = await api()
      .post(`/api/v1/decks/${deck.body.id}/cards`)
      .set('Authorization', who.auth)
      .send({
        cards: terms.map((term) => ({ term, definition: `${term} vi` })),
      })
      .expect(201);
    return {
      id: deck.body.id,
      icon: deck.body.icon,
      cardIds: (cards.body as { id: string }[]).map(({ id }) => id),
    };
  }

  describe('deck icon', () => {
    it('defaults to null, can be set, cleared, copied and shows on words', async () => {
      const plain = await deckOf(alice);
      expect(plain.icon).toBeNull();

      const deck = await deckOf(alice, { icon: '🎯' });
      expect(deck.icon).toBe('🎯');

      await api()
        .patch(`/api/v1/decks/${deck.id}`)
        .set('Authorization', alice.auth)
        .send({ icon: '💎', visibility: 'PUBLIC' })
        .expect(200)
        .expect(({ body }) => expect(body.icon).toBe('💎'));

      const words = await api()
        .get(`/api/v1/cards?deckId=${deck.id}`)
        .set('Authorization', alice.auth)
        .expect(200);
      expect(words.body.items[0].deckIcon).toBe('💎');

      const clone = await api()
        .post(`/api/v1/decks/${deck.id}/clone`)
        .set('Authorization', bob.auth)
        .expect(201);
      expect(clone.body.icon).toBe('💎');

      await api()
        .patch(`/api/v1/decks/${deck.id}`)
        .set('Authorization', alice.auth)
        .send({ icon: null })
        .expect(200)
        .expect(({ body }) => expect(body.icon).toBeNull());
    });

    it('rejects anything but the 12 icons', async () => {
      await api()
        .post('/api/v1/decks')
        .set('Authorization', alice.auth)
        .send({ title: 'X', frontLang: 'en', backLang: 'vi', icon: '🐍' })
        .expect(400);
    });
  });

  describe('POST /cards/bulk-delete', () => {
    it('deletes my cards across decks and keeps the counts right', async () => {
      const a = await deckOf(alice);
      const b = await deckOf(alice, {}, ['x', 'y']);
      const res = await api()
        .post('/api/v1/cards/bulk-delete')
        .set('Authorization', alice.auth)
        .send({
          cardIds: [a.cardIds[0], a.cardIds[0], a.cardIds[2], b.cardIds[1]],
        })
        .expect(200);
      expect(res.body).toEqual({ deleted: 3 });

      const decks = await t.prisma.deck.findMany({
        where: { id: { in: [a.id, b.id] } },
        include: { _count: { select: { cards: true } } },
      });
      for (const deck of decks) expect(deck.cardCount).toBe(deck._count.cards);
      expect(decks.find(({ id }) => id === a.id)?.cardCount).toBe(1);
    });

    it("deletes nothing when one card is someone else's", async () => {
      const mine = await deckOf(alice);
      const shared = await deckOf(bob, { visibility: 'PUBLIC' });
      const secret = await deckOf(bob);

      await api()
        .post('/api/v1/cards/bulk-delete')
        .set('Authorization', alice.auth)
        .send({ cardIds: [mine.cardIds[0], shared.cardIds[0]] })
        .expect(403)
        .expect(({ body }) => expect(body.code).toBe('DECK_FORBIDDEN'));
      await api()
        .post('/api/v1/cards/bulk-delete')
        .set('Authorization', alice.auth)
        .send({ cardIds: [mine.cardIds[0], secret.cardIds[0]] })
        .expect(404)
        .expect(({ body }) => expect(body.code).toBe('CARD_NOT_FOUND'));
      expect(await t.prisma.card.count()).toBe(9);
    });

    it('validates the body', async () => {
      await api()
        .post('/api/v1/cards/bulk-delete')
        .set('Authorization', alice.auth)
        .send({ cardIds: [] })
        .expect(400);
    });
  });

  describe('class resources', () => {
    let classId: string;

    beforeEach(async () => {
      const created = await api()
        .post('/api/v1/classes')
        .set('Authorization', alice.auth)
        .send({ name: 'IELTS' })
        .expect(201);
      classId = created.body.id;
      await api()
        .post('/api/v1/classes/join')
        .set('Authorization', bob.auth)
        .send({ code: created.body.joinCode })
        .expect(200);
    });

    it('shares a private deck that members copy', async () => {
      const deck = await deckOf(alice, { icon: '📕' });
      const added = await api()
        .post(`/api/v1/classes/${classId}/resources`)
        .set('Authorization', alice.auth)
        .send({ deckId: deck.id, note: 'Học trước thứ hai' })
        .expect(201);
      expect(added.body).toMatchObject({
        type: 'DECK',
        title: 'Deck',
        icon: '📕',
        deckId: deck.id,
        folderId: null,
        deckCount: 1,
        cardCount: 3,
        note: 'Học trước thứ hai',
      });

      await api()
        .post(`/api/v1/classes/${classId}/resources`)
        .set('Authorization', alice.auth)
        .send({ deckId: deck.id })
        .expect(409)
        .expect(({ body }) => expect(body.code).toBe('CLASS_RESOURCE_EXISTS'));

      const detail = await api()
        .get(`/api/v1/classes/${classId}`)
        .set('Authorization', bob.auth)
        .expect(200);
      expect(detail.body.resourceCount).toBe(1);
      expect(detail.body.resources).toHaveLength(1);

      const copy = await api()
        .post(`/api/v1/classes/${classId}/resources/${added.body.id}/copy`)
        .set('Authorization', bob.auth)
        .expect(201);
      expect(copy.body.type).toBe('DECK');
      expect(copy.body.folder).toBeNull();
      expect(copy.body.deck).toMatchObject({
        title: 'Deck',
        icon: '📕',
        cardCount: 3,
        visibility: 'PRIVATE',
        isOwner: true,
        folderId: null,
      });

      // Outsiders cannot copy; members cannot share or remove.
      await api()
        .post(`/api/v1/classes/${classId}/resources/${added.body.id}/copy`)
        .set('Authorization', carol.auth)
        .expect(404);
      await api()
        .delete(`/api/v1/classes/${classId}/resources/${added.body.id}`)
        .set('Authorization', bob.auth)
        .expect(403);
      await api()
        .delete(`/api/v1/classes/${classId}/resources/${added.body.id}`)
        .set('Authorization', alice.auth)
        .expect(204);
      await api()
        .post(`/api/v1/classes/${classId}/resources/${added.body.id}/copy`)
        .set('Authorization', bob.auth)
        .expect(404)
        .expect(({ body }) =>
          expect(body.code).toBe('CLASS_RESOURCE_NOT_FOUND'),
        );
    });

    it('shares a whole folder tree, private parts included', async () => {
      const root = await api()
        .post('/api/v1/folders')
        .set('Authorization', alice.auth)
        .send({ title: 'Root' })
        .expect(201);
      const child = await api()
        .post('/api/v1/folders')
        .set('Authorization', alice.auth)
        .send({ title: 'Child', parentId: root.body.id })
        .expect(201);
      await deckOf(alice, { folderId: root.body.id });
      await deckOf(alice, { folderId: child.body.id }, ['a', 'b']);

      const added = await api()
        .post(`/api/v1/classes/${classId}/resources`)
        .set('Authorization', alice.auth)
        .send({ folderId: root.body.id })
        .expect(201);
      expect(added.body).toMatchObject({
        type: 'FOLDER',
        title: 'Root',
        icon: null,
        deckCount: 2,
        cardCount: 5,
      });

      const copy = await api()
        .post(`/api/v1/classes/${classId}/resources/${added.body.id}/copy`)
        .set('Authorization', bob.auth)
        .expect(201);
      expect(copy.body.deck).toBeNull();
      expect(copy.body.folder).toMatchObject({
        title: 'Root',
        parentId: null,
        isOwner: true,
        deckCount: 2,
        cardCount: 5,
      });
      expect(copy.body.folder.children).toHaveLength(1);
      expect(
        await t.prisma.folder.count({ where: { ownerId: bob.userId } }),
      ).toBe(2);

      // Deleting the folder removes the resource.
      await api()
        .delete(`/api/v1/folders/${child.body.id}`)
        .set('Authorization', alice.auth)
        .expect(204);
      await api()
        .delete(`/api/v1/folders/${root.body.id}`)
        .set('Authorization', alice.auth)
        .expect(204);
      const detail = await api()
        .get(`/api/v1/classes/${classId}`)
        .set('Authorization', alice.auth)
        .expect(200);
      expect(detail.body.resources).toEqual([]);
    });

    it('shares a deck of a learning path', async () => {
      const deck = await t.prisma.deck.create({
        data: {
          title: 'Path deck',
          source: 'SYSTEM',
          frontLang: 'en',
          backLang: 'vi',
          cardCount: 1,
          cards: { create: { term: 'kite', definition: 'diều', position: 0 } },
        },
      });
      await t.prisma.learningPath.create({
        data: {
          slug: 'p1',
          title: 'Path one',
          language: 'en',
          items: { create: { deckId: deck.id, position: 0 } },
        },
      });
      const added = await api()
        .post(`/api/v1/classes/${classId}/resources`)
        .set('Authorization', alice.auth)
        .send({ pathDeckId: deck.id, pathSlug: 'p1' })
        .expect(201);
      expect(added.body).toMatchObject({
        type: 'PATH_DECK',
        title: 'Path deck',
        pathSlug: 'p1',
        pathTitle: 'Path one',
        cardCount: 1,
      });
      const copy = await api()
        .post(`/api/v1/classes/${classId}/resources/${added.body.id}/copy`)
        .set('Authorization', bob.auth)
        .expect(201);
      expect(copy.body.deck).toMatchObject({
        title: 'Path deck',
        source: 'USER',
      });
    });

    it('checks the target', async () => {
      const bobsDeck = await deckOf(bob);
      const send = (body: object) =>
        api()
          .post(`/api/v1/classes/${classId}/resources`)
          .set('Authorization', alice.auth)
          .send(body);
      await send({}).expect(400);
      await send({ deckId: bobsDeck.id, folderId: bobsDeck.id }).expect(400);
      await send({ pathDeckId: bobsDeck.id }).expect(400);
      await send({ deckId: bobsDeck.id })
        .expect(404)
        .expect(({ body }) => expect(body.code).toBe('DECK_NOT_FOUND'));
      await send({ folderId: bobsDeck.id })
        .expect(404)
        .expect(({ body }) => expect(body.code).toBe('FOLDER_NOT_FOUND'));
      await send({ pathDeckId: bobsDeck.id, pathSlug: 'nope' })
        .expect(404)
        .expect(({ body }) => expect(body.code).toBe('PATH_NOT_FOUND'));
      await api()
        .post(`/api/v1/classes/${classId}/resources`)
        .set('Authorization', bob.auth)
        .send({ deckId: bobsDeck.id })
        .expect(403);
    });
  });

  describe('GET /paths/:slug/leaderboard', () => {
    it('ranks by mastered then studied cards and returns me separately', async () => {
      const deck = await t.prisma.deck.create({
        data: {
          title: 'Path deck',
          source: 'SYSTEM',
          frontLang: 'en',
          backLang: 'vi',
          cardCount: 4,
          cards: {
            create: ['a', 'b', 'c', 'd'].map((term, position) => ({
              term,
              definition: term,
              position,
            })),
          },
        },
        include: { cards: true },
      });
      await t.prisma.learningPath.create({
        data: {
          slug: 'p1',
          title: 'Path one',
          language: 'en',
          items: { create: { deckId: deck.id, position: 0 } },
        },
      });
      const [c1, c2, c3] = deck.cards.map(({ id }) => id);
      await t.prisma.cardProgress.createMany({
        data: [
          { userId: alice.userId, cardId: c1, srsLevel: 5 },
          { userId: alice.userId, cardId: c2, srsLevel: 1 },
          { userId: bob.userId, cardId: c1, srsLevel: 5 },
          { userId: bob.userId, cardId: c2, srsLevel: 5 },
          { userId: bob.userId, cardId: c3, srsLevel: 0 },
        ],
      });

      const board = await api()
        .get('/api/v1/paths/p1/leaderboard')
        .set('Authorization', carol.auth)
        .expect(200);
      expect(board.body.cardCount).toBe(4);
      expect(
        board.body.items.map(
          (row: { rank: number; user: { displayName: string } }) => [
            row.rank,
            row.user.displayName,
          ],
        ),
      ).toEqual([
        [1, 'Bob'],
        [2, 'Alice'],
      ]);
      expect(board.body.items[0]).toMatchObject({
        masteredCount: 2,
        studiedCount: 3,
        progressPercent: 50,
        isMe: false,
      });
      expect(board.body.me).toMatchObject({
        rank: 3,
        masteredCount: 0,
        studiedCount: 0,
        isMe: true,
      });

      const top1 = await api()
        .get('/api/v1/paths/p1/leaderboard?limit=1')
        .set('Authorization', alice.auth)
        .expect(200);
      expect(top1.body.items).toHaveLength(1);
      expect(top1.body.me).toMatchObject({ rank: 2, isMe: true });

      await api()
        .get('/api/v1/paths/nope/leaderboard')
        .set('Authorization', alice.auth)
        .expect(404);
    });
  });

  describe('GET /leaderboard', () => {
    it('limits rows, returns me and ranks by the current streak', async () => {
      const now = new Date();
      const day = (ago: number) => new Date(now.getTime() - ago * 86_400_000);
      const deck = await deckOf(alice);
      // Alice studied today and yesterday; Bob studied 10 to 5 days ago (long but broken).
      const logs = [
        ...[0, 1].map((ago) => ({ userId: alice.userId, ago })),
        ...[10, 9, 8, 7, 6, 5].map((ago) => ({ userId: bob.userId, ago })),
      ];
      await t.prisma.reviewLog.createMany({
        data: logs.map(({ userId, ago }) => ({
          userId,
          cardId: deck.cardIds[0],
          mode: 'FLIP',
          rating: 'GOOD',
          correct: true,
          reviewedAt: day(ago),
        })),
      });

      const current = await api()
        .get('/api/v1/leaderboard?metric=currentStreak&limit=200')
        .set('Authorization', carol.auth)
        .expect(200);
      expect(current.body.weekStart).toBeNull();
      expect(
        current.body.items.map(
          (row: { user: { displayName: string }; value: number }) => [
            row.user.displayName,
            row.value,
          ],
        ),
      ).toEqual([
        ['Alice', 2],
        ['Carol', 0],
      ]);
      expect(current.body.me).toMatchObject({ rank: 2, value: 0, isMe: true });

      const longest = await api()
        .get('/api/v1/leaderboard?metric=streak&period=all&limit=1')
        .set('Authorization', carol.auth)
        .expect(200);
      expect(longest.body.items[0]).toMatchObject({ value: 6, rank: 1 });
      // The caller still comes after the limit.
      expect(longest.body.items.at(-1).isMe).toBe(true);
      expect(longest.body.me.isMe).toBe(true);

      await api()
        .get('/api/v1/leaderboard?limit=201')
        .set('Authorization', carol.auth)
        .expect(400);
    });
  });

  describe('shop effects', () => {
    async function giveCoins(who: Login, amount: number) {
      await t.prisma.$transaction([
        t.prisma.coinTransaction.create({
          data: { userId: who.userId, amount, reason: 'STUDY_SESSION' },
        }),
        t.prisma.user.update({
          where: { id: who.userId },
          data: { coinBalance: { increment: amount } },
        }),
      ]);
    }

    it('buys, applies and removes effect items, and shows them on /me', async () => {
      await giveCoins(alice, 1000);
      const shop = await api()
        .get('/api/v1/shop')
        .set('Authorization', alice.auth)
        .expect(200);
      const types = new Set(
        (shop.body.items as { type: string }[]).map(({ type }) => type),
      );
      for (const type of [
        'CORRECT_MEME',
        'WRONG_MEME',
        'WRONG_SOUND',
        'TYPING_SOUND',
      ]) {
        expect(types).toContain(type);
      }
      expect(shop.body.equipment).toEqual({
        avatarId: null,
        backgroundId: null,
        correctMemeId: null,
        wrongMemeId: null,
        wrongSoundId: null,
        typingSoundId: null,
      });

      await api()
        .put('/api/v1/me/equipment')
        .set('Authorization', alice.auth)
        .send({ correctMemeId: 'meme-correct-cat' })
        .expect(403)
        .expect(({ body }) => expect(body.code).toBe('SHOP_NOT_OWNED'));

      for (const id of ['meme-correct-cat', 'sound-typing-wood']) {
        await api()
          .post(`/api/v1/shop/items/${id}/purchase`)
          .set('Authorization', alice.auth)
          .expect(200);
      }

      await api()
        .put('/api/v1/me/equipment')
        .set('Authorization', alice.auth)
        .send({ wrongMemeId: 'meme-correct-cat' })
        .expect(400)
        .expect(({ body }) => expect(body.code).toBe('SHOP_WRONG_SLOT'));

      const applied = await api()
        .put('/api/v1/me/equipment')
        .set('Authorization', alice.auth)
        .send({
          correctMemeId: 'meme-correct-cat',
          typingSoundId: 'sound-typing-wood',
        })
        .expect(200);
      expect(applied.body.coinBalance).toBe(1000 - 250 - 100);
      expect(applied.body.equipment).toMatchObject({
        correctMemeId: 'meme-correct-cat',
        typingSoundId: 'sound-typing-wood',
      });
      const cat = (applied.body.items as { id: string }[]).find(
        ({ id }) => id === 'meme-correct-cat',
      );
      expect(cat).toMatchObject({ isOwned: true, isEquipped: true });

      const me = await api()
        .get('/api/v1/me')
        .set('Authorization', alice.auth)
        .expect(200);
      expect(me.body).toMatchObject({
        correctMemeId: 'meme-correct-cat',
        wrongMemeId: null,
        wrongSoundId: null,
        typingSoundId: 'sound-typing-wood',
      });

      const removed = await api()
        .put('/api/v1/me/equipment')
        .set('Authorization', alice.auth)
        .send({ correctMemeId: null })
        .expect(200);
      expect(removed.body.equipment).toMatchObject({
        correctMemeId: null,
        typingSoundId: 'sound-typing-wood',
      });
    });
  });
});
