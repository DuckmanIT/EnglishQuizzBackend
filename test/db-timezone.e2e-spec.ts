import request from 'supertest';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
  withSrs,
} from './helpers.js';

// Hoisted above the imports: ConfigModule reads the environment when AppModule is imported.
// Timestamps are stored in UTC without a zone, so SQL now() would be 7 hours off on such a server.
vi.hoisted(() => {
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set('options', '-c timezone=Asia/Ho_Chi_Minh');
  process.env.DATABASE_URL = url.href;
});

const HOUR = 60 * 60 * 1000;

describe('Due cards when Postgres does not run in UTC (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    await t.app.close();
  });

  it('counts the same cards as due everywhere', async () => {
    const [{ zone }] = await t.prisma.$queryRaw<{ zone: string }[]>`
      SELECT current_setting('timezone') AS zone`;
    expect(zone).toBe('Asia/Ho_Chi_Minh');

    const { userId, auth } = await loginAs(t);
    const deck = await t.prisma.deck.create({
      data: {
        ownerId: userId,
        title: 'Deck',
        frontLang: 'en',
        backLang: 'vi',
        cardCount: 2,
        cards: {
          create: ['past', 'soon'].map((term, position) => ({
            term,
            definition: term,
            position,
          })),
        },
      },
      include: { cards: { orderBy: { position: 'asc' } } },
    });
    await t.prisma.cardProgress.createMany({
      data: deck.cards.map(({ id }, index) =>
        withSrs({
          userId,
          cardId: id,
          state: 'REVIEW',
          due: new Date(Date.now() + (index ? HOUR : -HOUR)),
        }),
      ),
    });

    const get = async (path: string) =>
      (
        await request(t.app.getHttpServer())
          .get(`/api/v1${path}`)
          .set('Authorization', auth)
          .expect(200)
      ).body;
    expect(await get('/study/summary')).toMatchObject({
      totalDue: 1,
      decks: [{ deckId: deck.id, dueCount: 1 }],
    });
    expect((await get('/study/queue')).dueCount).toBe(1);
    expect((await get('/stats/overview')).dueCards).toBe(1);
  });
});
