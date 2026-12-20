import request from 'supertest';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
} from './helpers.js';

const ALICE = { sub: 'alice', email: 'alice@example.com', name: 'Alice' };
const BOB = { sub: 'bob', email: 'bob@example.com', name: 'Bob' };

interface Item {
  id: string;
  isOwned: boolean;
  isEquipped: boolean;
}
interface Response {
  status: number;
  body: {
    code?: string;
    coinBalance: number;
    items: Item[];
    streakShield: object | null;
  };
}

describe('Shop (e2e)', () => {
  let t: TestApp;
  let alice: { userId: string; auth: string };
  let bob: { userId: string; auth: string };
  let cardId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.app.close();
  });

  beforeEach(async () => {
    // Noon on Wednesday 16 December in Vietnam. Only Date is faked, so timers and I/O still run.
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date('2026-12-16T05:00:00Z'),
    });
    await resetDatabase(t.prisma);
    alice = await loginAs(t, ALICE);
    bob = await loginAs(t, BOB);
    const deck = await t.prisma.deck.create({
      data: {
        title: 'Words',
        source: 'SYSTEM',
        frontLang: 'en',
        backLang: 'vi',
        cards: { create: { term: 'kite', definition: 'diều', position: 0 } },
      },
      include: { cards: true },
    });
    cardId = deck.cards[0].id;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const api = (
    method: 'get' | 'post' | 'put',
    path: string,
    auth = alice.auth,
  ) =>
    request(t.app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', auth);
  const buy = (id: string, auth = alice.auth) =>
    api('post', `/shop/items/${id}/purchase`, auth);
  const equip = (body: object, auth = alice.auth) =>
    api('put', '/me/equipment', auth).send(body);
  const item = (res: Response, id: string) =>
    res.body.items.find((i) => i.id === id)!;

  /** Gives coins the way a finished session does: ledger and balance together. */
  const giveCoins = async (amount: number, userId = alice.userId) => {
    await t.prisma.coinTransaction.create({
      data: { userId, amount, reason: 'STUDY_SESSION' },
    });
    await t.prisma.user.update({
      where: { id: userId },
      data: { coinBalance: { increment: amount } },
    });
  };
  const study = (at: string, userId = alice.userId) =>
    t.prisma.reviewLog.create({
      data: {
        userId,
        cardId,
        mode: 'FLIP',
        rating: 'GOOD',
        correct: true,
        reviewedAt: new Date(at),
      },
    });
  const shieldBoughtAt = (at: string, number = 1) =>
    t.prisma.shopPurchase.create({
      data: {
        userId: alice.userId,
        itemId: 'streak-shield',
        number,
        price: 100,
        createdAt: new Date(at),
      },
    });
  const overview = async () =>
    (await api('get', '/stats/overview').expect(200)).body as {
      currentStreak: number;
      longestStreak: number;
      shieldedDays: string[];
      studiedToday: boolean;
    };

  /** The balance must always be the sum of the ledger, and never negative. */
  const expectBalance = async (expected: number, userId = alice.userId) => {
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    const ledger = await t.prisma.coinTransaction.aggregate({
      where: { userId },
      _sum: { amount: true },
    });
    expect(user.coinBalance).toBe(expected);
    expect(ledger._sum.amount ?? 0).toBe(expected);
  };

  describe('GET /shop', () => {
    it('lists the catalogue; free items are owned by everyone', async () => {
      const res = await api('get', '/shop').expect(200);
      expect(res.body.coinBalance).toBe(0);
      expect(res.body.streakShield).toBeNull();
      expect(res.body.items).toHaveLength(40);
      expect(item(res, 'avatar-cactus')).toEqual({
        id: 'avatar-cactus',
        type: 'AVATAR',
        name: 'Xương Rồng Vui Tính',
        description: expect.any(String),
        price: 40,
        isOwned: false,
        isEquipped: false,
      });
      const owned = (res as Response).body.items.filter((i) => i.isOwned);
      expect(owned.map((i) => i.id).sort()).toEqual([
        'avatar-cloud',
        'avatar-snail',
        'bg-paper',
      ]);
    });

    it('needs a signed-in user', async () => {
      const server = t.app.getHttpServer();
      await request(server).get('/api/v1/shop').expect(401);
      await request(server)
        .post('/api/v1/shop/items/avatar-kite/purchase')
        .expect(401);
      await request(server).put('/api/v1/me/equipment').send({}).expect(401);
      await request(server).get('/api/v1/leaderboard').expect(401);
    });
  });

  describe('POST /shop/items/:id/purchase', () => {
    it('charges the price, records it and hands over the item', async () => {
      await giveCoins(100);
      const res = await buy('avatar-kite').expect(200);
      expect(res.body.coinBalance).toBe(20);
      expect(item(res, 'avatar-kite').isOwned).toBe(true);
      await expectBalance(20);

      const ledger = await t.prisma.coinTransaction.findFirstOrThrow({
        where: { reason: 'SHOP_PURCHASE' },
        include: { purchase: true },
      });
      expect(ledger.amount).toBe(-80);
      expect(ledger.purchase).toMatchObject({
        userId: alice.userId,
        itemId: 'avatar-kite',
        price: 80,
      });
      const me = await api('get', '/me').expect(200);
      expect(me.body.coinBalance).toBe(20);
    });

    it('belongs to the buyer only', async () => {
      await giveCoins(80);
      await giveCoins(50, bob.userId);
      await buy('avatar-kite').expect(200);

      const bobsShop = await api('get', '/shop', bob.auth).expect(200);
      expect(bobsShop.body.coinBalance).toBe(50);
      expect(item(bobsShop, 'avatar-kite').isOwned).toBe(false);
      const res = await equip({ avatarId: 'avatar-kite' }, bob.auth);
      expect([res.status, res.body.code]).toEqual([403, 'SHOP_NOT_OWNED']);
    });

    it('refuses unknown, owned, free and too expensive items without charging', async () => {
      await giveCoins(79);
      for (const [id, status, code] of [
        ['avatar-nope', 404, 'SHOP_ITEM_NOT_FOUND'],
        ['avatar-snail', 409, 'SHOP_ALREADY_OWNED'],
        ['avatar-kite', 409, 'SHOP_NOT_ENOUGH_COINS'],
      ] as const) {
        const res = await buy(id);
        expect([res.status, res.body.code]).toEqual([status, code]);
      }
      await expectBalance(79);

      await giveCoins(1);
      await buy('avatar-kite').expect(200); // exactly enough
      await giveCoins(200);
      const again = await buy('avatar-kite').expect(409);
      expect(again.body.code).toBe('SHOP_ALREADY_OWNED');
      await expectBalance(200);
    });

    it.each(['avatar-kite', 'streak-shield'])(
      'charges %s once when bought many times at once',
      async (id) => {
        await giveCoins(1000);
        const price = id === 'avatar-kite' ? 80 : 100;
        const results = await Promise.all(
          Array.from({ length: 10 }, () => buy(id)),
        );
        expect(results.filter((r) => r.status === 200)).toHaveLength(1);
        const refused = results.filter((r) => r.status !== 200);
        expect(
          new Set(refused.map((r) => `${r.status} ${r.body.code}`)),
        ).toEqual(new Set(['409 SHOP_ALREADY_OWNED']));
        await expectBalance(1000 - price);
        expect(await t.prisma.shopPurchase.count()).toBe(1);
      },
    );

    it('never goes below zero when different items are bought at once', async () => {
      await giveCoins(130); // enough for three of the four 40-coin avatars
      const results = await Promise.all(
        ['cactus', 'dumpling', 'flashcard', 'sprout'].map((key) =>
          buy(`avatar-${key}`),
        ),
      );
      expect(results.filter((r) => r.status === 200)).toHaveLength(3);
      expect(results.find((r) => r.status === 409)!.body.code).toBe(
        'SHOP_NOT_ENOUGH_COINS',
      );
      await expectBalance(10);
      expect(await t.prisma.shopPurchase.count()).toBe(3);
    });

    it('loses no coins when a session pays out at the same moment', async () => {
      await giveCoins(80);
      const session = await t.prisma.studySession.create({
        data: { userId: alice.userId, mode: 'FLIP', cardIds: [cardId] },
      });
      const log = await study('2026-12-16T04:00:00Z');
      await t.prisma.reviewLog.update({
        where: { id: log.id },
        data: { sessionId: session.id },
      });

      const [bought, completed] = await Promise.all([
        buy('avatar-kite'),
        api('post', `/study/sessions/${session.id}/complete`),
      ]);
      expect([bought.status, completed.status]).toEqual([200, 200]);
      await expectBalance(completed.body.coinsEarned);
    });

    it('is refused by the database itself if the balance would go negative', async () => {
      await giveCoins(10);
      await expect(
        t.prisma.user.update({
          where: { id: alice.userId },
          data: { coinBalance: { decrement: 11 } },
        }),
      ).rejects.toThrow('User_coinBalance_check');
    });

    it('goes away with the account', async () => {
      await giveCoins(80);
      await buy('avatar-kite').expect(200);
      await request(t.app.getHttpServer())
        .delete('/api/v1/me')
        .set('Authorization', alice.auth)
        .expect(204);
      expect(await t.prisma.shopPurchase.count()).toBe(0);
      const gone = await buy('avatar-kite').expect(401);
      expect(gone.body.code).toBe('AUTH_USER_NOT_FOUND');
    });
  });

  describe('PUT /me/equipment', () => {
    it('equips, keeps what is left out, and takes off with null', async () => {
      await giveCoins(60);
      await buy('bg-rain').expect(200);
      const res = await equip({
        avatarId: 'avatar-snail',
        backgroundId: 'bg-rain',
      }).expect(200);
      expect(item(res, 'avatar-snail').isEquipped).toBe(true);
      expect(item(res, 'bg-rain').isEquipped).toBe(true);

      await equip({ avatarId: 'avatar-cloud' }).expect(200);
      let me = await api('get', '/me').expect(200);
      expect(me.body).toMatchObject({
        avatarId: 'avatar-cloud',
        backgroundId: 'bg-rain',
      });

      const off = await equip({ avatarId: null }).expect(200);
      expect(item(off, 'avatar-cloud').isEquipped).toBe(false);
      me = await api('get', '/me').expect(200);
      expect(me.body).toMatchObject({
        avatarId: null,
        backgroundId: 'bg-rain',
      });
    });

    it('changes nothing when one of the two is refused', async () => {
      for (const [body, status, code] of [
        [{ avatarId: 'avatar-nope' }, 404, 'SHOP_ITEM_NOT_FOUND'],
        [{ avatarId: 'bg-paper' }, 400, 'SHOP_WRONG_SLOT'],
        [{ backgroundId: 'avatar-snail' }, 400, 'SHOP_WRONG_SLOT'],
        [{ avatarId: 'streak-shield' }, 400, 'SHOP_WRONG_SLOT'],
        [{ avatarId: 'avatar-kite' }, 403, 'SHOP_NOT_OWNED'],
        [
          { avatarId: 'avatar-snail', backgroundId: 'bg-rain' },
          403,
          'SHOP_NOT_OWNED',
        ],
        [{ avatarId: 5 }, 400, 'BAD_REQUEST'],
        [{ avatarId: '' }, 400, 'BAD_REQUEST'],
        [{ hatId: 'avatar-snail' }, 400, 'BAD_REQUEST'],
      ] as const) {
        const res = await equip(body);
        expect([body, res.status, res.body.code]).toEqual([body, status, code]);
      }
      const me = await api('get', '/me').expect(200);
      expect(me.body).toMatchObject({ avatarId: null, backgroundId: null });
    });

    it('shows the avatar to others on a public deck', async () => {
      await equip({ avatarId: 'avatar-snail' }).expect(200);
      const deck = await t.prisma.deck.create({
        data: {
          ownerId: alice.userId,
          title: 'Shared',
          frontLang: 'en',
          backLang: 'vi',
          visibility: 'PUBLIC',
        },
      });
      const res = await api('get', `/decks/${deck.id}`, bob.auth).expect(200);
      expect(res.body.author).toEqual({
        id: alice.userId,
        displayName: 'Alice',
        avatarUrl: expect.any(String),
        avatarId: 'avatar-snail',
      });
    });
  });

  describe('streak shield', () => {
    it('runs for 14 days from today in my time zone', async () => {
      await giveCoins(100);
      // 00:30 on the 17th in Vietnam, still the 16th in UTC.
      vi.setSystemTime(new Date('2026-12-16T17:30:00Z'));
      alice = await loginAs(t, ALICE);
      const res = await buy('streak-shield').expect(200);
      expect(res.body.streakShield).toEqual({
        startsOn: '2026-12-17',
        endsOn: '2026-12-30',
      });
      expect(item(res, 'streak-shield')).toMatchObject({
        isOwned: true,
        isEquipped: false,
      });
    });

    it('covers one missed day, then can be bought again', async () => {
      await giveCoins(100);
      await shieldBoughtAt('2026-12-12T05:00:00Z');
      for (const day of ['11', '12', '14', '15']) {
        await study(`2026-12-${day}T05:00:00Z`);
      }
      // The 13th is covered: 11, 12, (13), 14, 15.
      expect(await overview()).toMatchObject({
        currentStreak: 4,
        longestStreak: 4,
        shieldedDays: ['2026-12-13'],
        studiedToday: false,
      });

      const shop = await api('get', '/shop').expect(200);
      expect(shop.body.streakShield).toBeNull();
      const res = await buy('streak-shield').expect(200);
      expect(res.body.streakShield).toEqual({
        startsOn: '2026-12-16',
        endsOn: '2026-12-29',
      });
      await expectBalance(0);
      expect((await buy('streak-shield')).body.code).toBe('SHOP_ALREADY_OWNED');

      // The second one covers today once today is over, and nothing after that.
      vi.setSystemTime(new Date('2026-12-17T05:00:00Z'));
      alice = await loginAs(t, ALICE);
      expect(await overview()).toMatchObject({
        currentStreak: 4,
        shieldedDays: ['2026-12-13', '2026-12-16'],
      });
      vi.setSystemTime(new Date('2026-12-18T05:00:00Z'));
      alice = await loginAs(t, ALICE);
      expect(await overview()).toMatchObject({
        currentStreak: 0,
        longestStreak: 4,
      });
    });

    it('lists covered days for 14 days only, but the streak keeps them', async () => {
      await shieldBoughtAt('2026-12-01T05:00:00Z');
      await study('2026-12-01T05:00:00Z');
      for (let day = 3; day <= 16; day++) {
        await study(`2026-12-${String(day).padStart(2, '0')}T04:00:00Z`);
      }
      expect(await overview()).toMatchObject({
        currentStreak: 15,
        shieldedDays: [], // 2 December is 14 days ago
      });
    });

    it('follows the time zone of the profile', async () => {
      // Late evenings in Paris, already the next day in Vietnam.
      await shieldBoughtAt('2026-12-12T20:00:00Z'); // 12th in Paris, 13th in Vietnam
      await study('2026-12-12T20:00:00Z');
      await study('2026-12-14T08:00:00Z'); // the 14th in both
      await study('2026-12-15T20:00:00Z'); // 15th in Paris, 16th in Vietnam

      // Vietnam: 13, 14, (15), 16.
      expect(await overview()).toMatchObject({
        currentStreak: 3,
        shieldedDays: ['2026-12-15'],
        studiedToday: true,
      });

      // Paris: 12, (13), 14, 15.
      await t.prisma.user.update({
        where: { id: alice.userId },
        data: { timezone: 'Europe/Paris' },
      });
      expect(await overview()).toMatchObject({
        currentStreak: 3,
        shieldedDays: ['2026-12-13'],
        studiedToday: false,
      });
    });

    it("does nothing for someone else's streak", async () => {
      await shieldBoughtAt('2026-12-12T05:00:00Z');
      await study('2026-12-13T05:00:00Z', bob.userId);
      await study('2026-12-15T05:00:00Z', bob.userId);
      const res = await api('get', '/stats/overview', bob.auth).expect(200);
      expect(res.body).toMatchObject({ currentStreak: 1, shieldedDays: [] });
    });
  });

  describe('GET /leaderboard', () => {
    const board = async (query = '', auth = alice.auth) => {
      const { body } = await api('get', `/leaderboard${query}`, auth).expect(
        200,
      );
      return body as {
        weekStart: string | null;
        items: {
          rank: number;
          value: number;
          isMe: boolean;
          user: { displayName: string };
        }[];
      };
    };
    const rows = (b: Awaited<ReturnType<typeof board>>) =>
      b.items.map((r) => [r.rank, r.user.displayName, r.value]);
    const session = (userId: string, at: string | null, totalCount = 5) =>
      t.prisma.studySession.create({
        data: {
          userId,
          mode: 'FLIP',
          cardIds: [],
          totalCount,
          completedAt: at && new Date(at),
        },
      });

    it("starts the week at the caller's Monday midnight", async () => {
      await session(alice.userId, '2026-12-13T16:59:00Z'); // Sunday 23:59 in Vietnam
      await session(alice.userId, '2026-12-13T17:00:00Z'); // Monday 00:00
      await session(bob.userId, '2026-12-13T23:30:00Z');
      await session(bob.userId, '2026-12-15T10:00:00Z');
      await session(bob.userId, '2026-12-15T10:00:00Z', 4); // too short
      await session(bob.userId, null); // not finished

      const week = await board();
      expect(week).toMatchObject({
        metric: 'sessions',
        period: 'week',
        weekStart: '2026-12-14',
      });
      expect(rows(week)).toEqual([
        [1, 'Bob', 2],
        [2, 'Alice', 1],
      ]);
      expect(week.items.map((r) => r.isMe)).toEqual([false, true]);

      const all = await board('?period=all');
      expect(all.weekStart).toBeNull();
      expect(rows(all)).toEqual([
        [1, 'Alice', 2],
        [1, 'Bob', 2],
      ]);

      // In Paris Monday starts six hours later.
      await t.prisma.user.update({
        where: { id: alice.userId },
        data: { timezone: 'Europe/Paris' },
      });
      expect(rows(await board())).toEqual([
        [1, 'Bob', 2],
        [2, 'Alice', 0],
      ]);
    });

    it('ranks the longest streak of the week and of all time, shields included', async () => {
      // Alice: Friday to Monday, Tuesday shielded, Wednesday.
      for (const day of ['11', '12', '13', '14', '16']) {
        await study(`2026-12-${day}T04:00:00Z`);
      }
      await shieldBoughtAt('2026-12-14T04:00:00Z');
      for (const day of ['14', '15', '16']) {
        await study(`2026-12-${day}T04:00:00Z`, bob.userId);
      }

      expect(rows(await board('?metric=streak'))).toEqual([
        [1, 'Bob', 3],
        [2, 'Alice', 2],
      ]);
      expect(rows(await board('?metric=streak&period=all'))).toEqual([
        [1, 'Alice', 5],
        [2, 'Bob', 3],
      ]);
      expect((await overview()).longestStreak).toBe(5);
    });

    it('hides others at 0, shows me at 0, and never an email', async () => {
      const { body, text } = await api('get', '/leaderboard').expect(200);
      expect(body.items).toEqual([
        {
          rank: 1,
          value: 0,
          isMe: true,
          user: {
            id: alice.userId,
            displayName: 'Alice',
            avatarUrl: expect.any(String),
            avatarId: null,
          },
        },
      ]);
      expect(text).not.toContain('@example.com');
    });

    it('stops at 50 rows and adds me after them', async () => {
      const others = Array.from({ length: 55 }, (_, i) => ({
        id: crypto.randomUUID(),
        email: `user${i}@example.com`,
        displayName: `User ${i}`,
      }));
      await t.prisma.user.createMany({ data: others });
      await t.prisma.studySession.createMany({
        data: others.map(({ id }) => ({
          userId: id,
          mode: 'FLIP' as const,
          totalCount: 5,
          completedAt: new Date('2026-12-15T10:00:00Z'),
        })),
      });
      const { items } = await board();
      expect(items).toHaveLength(51);
      expect(items[49].rank).toBe(1);
      expect(items[50]).toMatchObject({ rank: 56, value: 0, isMe: true });
    });

    it('validates the query', async () => {
      for (const query of ['?metric=coins', '?period=month', '?metric=']) {
        const res = await api('get', `/leaderboard${query}`).expect(400);
        expect(res.body.code).toBe('BAD_REQUEST');
      }
    });
  });
});
