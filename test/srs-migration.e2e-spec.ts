import { readFileSync } from 'node:fs';
import pg from 'pg';
import type { CardState } from '../src/generated/prisma/enums.js';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
} from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const MIGRATION = readFileSync(
  new URL(
    '../prisma/migrations/20261220120000_srs_levels/migration.sql',
    import.meta.url,
  ),
  'utf8',
);

describe('srs_levels migration (e2e)', () => {
  let t: TestApp;
  let db: pg.Client;

  beforeAll(async () => {
    t = await createTestApp();
    db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
  });

  afterAll(async () => {
    await db.end();
    await t.app.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
  });

  /** Runs the whole migration file, as `prisma migrate deploy` would. */
  const migrate = () => db.query(MIGRATION);

  it('maps FSRS progress to SRS levels, keeps due dates, and can run again', async () => {
    const { userId } = await loginAs(t, { sub: 'alice', email: 'a@x.io' });
    const terms = [
      'new',
      'learning',
      'relearning',
      'one day',
      'three days',
      'seven days',
      'two weeks',
      'long',
      'already done',
    ];
    const deck = await t.prisma.deck.create({
      data: {
        ownerId: userId,
        title: 'Deck',
        frontLang: 'en',
        backLang: 'vi',
        cards: {
          create: terms.map((term, position) => ({
            term,
            definition: term,
            position,
          })),
        },
      },
      include: { cards: { orderBy: { position: 'asc' } } },
    });
    const due = new Date(Date.now() + 2 * DAY);
    const lastReview = new Date(Date.now() - DAY);
    const fsrs: [CardState, number][] = [
      ['NEW', 0],
      ['LEARNING', 0],
      ['RELEARNING', 30],
      ['REVIEW', 1],
      ['REVIEW', 3],
      ['REVIEW', 7],
      ['REVIEW', 14],
      ['REVIEW', 15],
    ];
    await t.prisma.cardProgress.createMany({
      data: fsrs.map(([state, scheduledDays], i) => ({
        userId,
        cardId: deck.cards[i].id,
        state,
        scheduledDays,
        due,
        lastReview,
      })),
    });
    // Rows from before the migration have no SRS columns filled in yet.
    await db.query(`
      ALTER TABLE "CardProgress" ALTER COLUMN "srsLevel" DROP NOT NULL;
      ALTER TABLE "CardProgress" ALTER COLUMN "srsLevelAt" DROP NOT NULL;
      UPDATE "CardProgress" SET "srsLevel" = NULL, "nextReviewAt" = NULL, "srsLevelAt" = NULL;`);

    await migrate();

    const rows = await t.prisma.cardProgress.findMany({
      include: { card: { select: { position: true } } },
      orderBy: { card: { position: 'asc' } },
    });
    expect(
      rows.map((row) => [row.srsLevel, row.nextReviewAt?.getTime() ?? null]),
    ).toEqual([
      [0, due.getTime()],
      [0, due.getTime()],
      [0, due.getTime()],
      [1, due.getTime()],
      [2, due.getTime()],
      [3, due.getTime()],
      [4, due.getTime()],
      [5, null], // level-5 cycle 0 by default: learned
    ]);
    expect(
      rows.every((row) => row.srsLevelAt.getTime() === lastReview.getTime()),
    ).toBe(true);

    // A row written after the migration is left alone when it runs again.
    const later = await t.prisma.cardProgress.create({
      data: {
        userId,
        cardId: deck.cards[8].id,
        state: 'NEW',
        srsLevel: 3,
        nextReviewAt: due,
      },
    });
    await migrate();
    expect(
      await t.prisma.cardProgress.findUniqueOrThrow({
        where: { userId_cardId: { userId, cardId: later.cardId } },
      }),
    ).toEqual(later);
    expect(
      (
        await t.prisma.cardProgress.findMany({
          orderBy: { card: { position: 'asc' } },
        })
      )
        .slice(0, 8)
        .map((row) => row.srsLevel),
    ).toEqual([0, 0, 0, 1, 2, 3, 4, 5]);

    // The columns are back to NOT NULL with defaults.
    const columns = await db.query<{
      column_name: string;
      is_nullable: string;
    }>(
      `SELECT column_name, is_nullable FROM information_schema.columns
       WHERE table_name = 'CardProgress' AND column_name IN ('srsLevel', 'srsLevelAt')
       ORDER BY column_name`,
    );
    expect(columns.rows).toEqual([
      { column_name: 'srsLevel', is_nullable: 'NO' },
      { column_name: 'srsLevelAt', is_nullable: 'NO' },
    ]);
  });
});
