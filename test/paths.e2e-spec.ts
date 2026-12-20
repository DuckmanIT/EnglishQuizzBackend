import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import {
  parseSeedPath,
  readSeedPaths,
  seedPath,
  type SeedPath,
} from '../prisma/seed/seed-paths.js';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
  withSrs,
} from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;

const card = (term: string, extra: Record<string, unknown> = {}) => ({
  term,
  partOfSpeech: 'noun',
  phonetic: '/x/',
  definition: `${term} (vi)`,
  example: `A ${term}.`,
  exampleTrans: `Một ${term}.`,
  ...extra,
});

/** A path with decks "one" (a1–a3) and "two" (b1–b2) unless overridden. */
const seedFile = (extra: Record<string, unknown> = {}): SeedPath =>
  parseSeedPath(
    {
      slug: 'demo',
      group: 'ielts',
      title: 'Demo',
      description: null,
      language: 'en',
      level: 'B1',
      difficulty: 2,
      position: 1,
      decks: [
        {
          key: 'one',
          title: 'One',
          description: 'Một',
          cards: ['a1', 'a2', 'a3'].map((term) => card(term)),
        },
        {
          key: 'two',
          title: 'Two',
          description: null,
          cards: ['b1', 'b2'].map((term) => card(term)),
        },
      ],
      ...extra,
    },
    'demo.json',
  );

describe('Learning paths (e2e)', () => {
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
    alice = await loginAs(t, { sub: 'alice', email: 'alice@example.com' });
    bob = await loginAs(t, { sub: 'bob', email: 'bob@example.com' });
  });

  const get = (path: string, auth = alice.auth) =>
    http().get(`/api/v1${path}`).set('Authorization', auth);
  const detail = async (slug = 'demo', auth = alice.auth) =>
    (await get(`/paths/${slug}`, auth).expect(200)).body;
  const slugs = (body: { items: { slug: string }[] }) =>
    body.items.map(({ slug }) => slug);
  const cardId = async (term: string) =>
    (await t.prisma.card.findFirstOrThrow({ where: { term } })).id;

  const progress = async (
    term: string,
    data: { state?: 'LEARNING' | 'REVIEW'; days?: number; dueIn?: number } = {},
  ) =>
    t.prisma.cardProgress.create({
      data: withSrs({
        userId: alice.userId,
        cardId: await cardId(term),
        state: data.state ?? 'REVIEW',
        scheduledDays: data.days ?? 5,
        due: new Date(Date.now() + (data.dueIn ?? DAY)),
        stability: 5,
        difficulty: 5,
        reps: 2,
        lastReview: new Date(Date.now() - DAY),
      }),
    });

  describe('GET /paths', () => {
    it('lists all eight groups even without any path', async () => {
      const res = await get('/paths').expect(200);
      expect(res.body.items).toEqual([]);
      expect(res.body.groups).toEqual([
        { id: 'level', title: 'Theo level', pathCount: 0 },
        { id: 'thpt', title: 'THPT', pathCount: 0 },
        { id: 'ielts', title: 'IELTS', pathCount: 0 },
        { id: 'ielts-advanced', title: 'IELTS Nâng cao', pathCount: 0 },
        { id: 'toeic', title: 'TOEIC', pathCount: 0 },
        {
          id: 'celebrity',
          title: 'Người nổi tiếng khuyên dùng',
          pathCount: 0,
        },
        {
          id: 'professional',
          title: 'Người đi làm & Chuyên ngành',
          pathCount: 0,
        },
        { id: 'school', title: 'THCS & Tiểu học', pathCount: 0 },
      ]);
      const empty = await get('/paths?group=toeic').expect(200);
      expect(empty.body.items).toEqual([]);
    });

    it('orders by group then position, and filters by group', async () => {
      for (const [slug, group, position] of [
        ['z-toeic', 'toeic', 1],
        ['b-ielts', 'ielts', 2],
        ['a-ielts', 'ielts', 3],
        ['y-level', 'level', 9],
      ] as const) {
        await seedPath(t.prisma, seedFile({ slug, group, position }));
      }
      const all = await get('/paths').expect(200);
      expect(slugs(all.body)).toEqual([
        'y-level',
        'b-ielts',
        'a-ielts',
        'z-toeic',
      ]);

      const ielts = await get('/paths?group=ielts').expect(200);
      expect(slugs(ielts.body)).toEqual(['b-ielts', 'a-ielts']);
      // The counts ignore the filter.
      expect(ielts.body.groups).toEqual(all.body.groups);
      expect(
        all.body.groups.map((g: { pathCount: number }) => g.pathCount),
      ).toEqual([1, 0, 2, 0, 1, 0, 0, 0]);
    });

    it('rejects unknown groups, bad flags and anonymous callers', async () => {
      await get('/paths?group=nope').expect(400);
      await get('/paths?pinned=maybe').expect(400);
      await http().get('/api/v1/paths').expect(401);
    });

    it("hides other people's personal paths", async () => {
      await t.prisma.learningPath.create({
        data: {
          slug: 'personal',
          title: 'Personal',
          language: 'en',
          isSystem: false,
          ownerId: bob.userId,
        },
      });
      expect((await get('/paths').expect(200)).body.items).toEqual([]);
      const res = await get('/paths/personal').expect(404);
      expect(res.body.code).toBe('PATH_NOT_FOUND');
    });
  });

  describe('progress', () => {
    it('counts studied, mastered and due cards per deck and for the path', async () => {
      await seedPath(t.prisma, seedFile());
      await progress('a1', { days: 30 }); // SRS level 5: mastered
      await progress('a2', { days: 14, dueIn: -DAY }); // level 4, due
      await progress('a3', { state: 'LEARNING', days: 40, dueIn: -DAY }); // level 0: due
      await progress('b1', { days: 10 }); // level 4, studied only

      const body = await detail();
      expect(body).toMatchObject({
        slug: 'demo',
        title: 'Demo',
        description: null,
        group: 'ielts',
        level: 'B1',
        difficulty: 2,
        deckCount: 2,
        cardCount: 5,
        studiedCount: 4,
        masteredCount: 1,
        dueCount: 2,
        progressPercent: 20,
        isPinned: false,
      });
      expect(body.decks).toEqual([
        {
          id: expect.any(String),
          position: 1,
          title: 'One',
          description: 'Một',
          cardCount: 3,
          studiedCount: 3,
          masteredCount: 1,
          dueCount: 2,
          progressPercent: 33, // rounded down
        },
        {
          id: expect.any(String),
          position: 2,
          title: 'Two',
          description: null,
          cardCount: 2,
          studiedCount: 1,
          masteredCount: 0,
          dueCount: 0,
          progressPercent: 0,
        },
      ]);

      const { decks, ...summary } = body;
      expect(decks).toHaveLength(2);
      expect((await get('/paths').expect(200)).body.items).toEqual([summary]);
      // Bob has his own progress.
      expect(await detail('demo', bob.auth)).toMatchObject({
        studiedCount: 0,
        progressPercent: 0,
      });
    });
  });

  describe('pins', () => {
    const pin = (method: 'put' | 'delete', slug: string) =>
      http()
        [method](`/api/v1/paths/${slug}/pin`)
        .set('Authorization', alice.auth);

    it('pins per user, most recent first, and is repeatable', async () => {
      for (const slug of ['p1', 'p2', 'p3'])
        await seedPath(t.prisma, seedFile({ slug }));
      await pin('put', 'p1').expect(204);
      await pin('put', 'p3').expect(204);
      await pin('put', 'p1').expect(204); // keeps its place

      const pinned = await get('/paths?pinned=true').expect(200);
      expect(slugs(pinned.body)).toEqual(['p3', 'p1']);
      expect((await detail('p1')).isPinned).toBe(true);
      expect((await detail('p1', bob.auth)).isPinned).toBe(false);
      expect(
        slugs((await get('/paths?pinned=true', bob.auth).expect(200)).body),
      ).toEqual([]);

      await pin('delete', 'p3').expect(204);
      await pin('delete', 'p3').expect(204);
      expect(slugs((await get('/paths?pinned=true').expect(200)).body)).toEqual(
        ['p1'],
      );
      expect(
        slugs((await get('/paths?pinned=false').expect(200)).body),
      ).toHaveLength(3);
    });

    it('404s on unknown paths', async () => {
      for (const method of ['put', 'delete'] as const) {
        const res = await pin(method, 'nope').expect(404);
        expect(res.body.code).toBe('PATH_NOT_FOUND');
      }
    });
  });

  describe('studying', () => {
    const start = (body: Record<string, unknown>) =>
      http()
        .post('/api/v1/study/sessions')
        .set('Authorization', alice.auth)
        .send(body);

    it('studies a whole path: due cards first, then new ones in path order', async () => {
      // Deck "two" is created first, so creation order and path order differ.
      const [one, two] = seedFile().decks;
      await seedPath(t.prisma, seedFile({ decks: [two, one] }));
      await seedPath(t.prisma, seedFile({ decks: [one, two] }));
      await progress('b2', { dueIn: -DAY });
      await seedPath(t.prisma, seedFile({ slug: 'other' }));
      // A due card outside the path must not show up.
      const mine = await t.prisma.deck.create({
        data: {
          ownerId: alice.userId,
          title: 'Mine',
          frontLang: 'en',
          backLang: 'vi',
          cardCount: 1,
          cards: { create: { term: 'mine', definition: 'm', position: 0 } },
        },
      });
      await progress('mine', { dueIn: -2 * DAY });

      const { id: pathId, decks } = await detail();

      const res = await start({ pathId, mode: 'FLIP', limit: 4 }).expect(200);
      const texts = res.body.questions.map(
        (q: { prompt: { text: string } }) => q.prompt.text,
      );
      expect(texts).toEqual(['b2', 'a1', 'a2', 'a3']);
      const deckIds = res.body.questions.map(
        (q: { deckId: string }) => q.deckId,
      );
      expect(deckIds).not.toContain(mine.id);
      for (const id of deckIds) {
        expect(decks.map((d: { id: string }) => d.id)).toContain(id);
      }

      const queue = await get(`/study/queue?pathId=${pathId}&limit=1`).expect(
        200,
      );
      expect(queue.body.items).toHaveLength(1);

      // Finish it: the history shows the path.
      for (const q of res.body.questions) {
        await http()
          .post('/api/v1/study/answers')
          .set('Authorization', alice.auth)
          .send({
            sessionId: res.body.id,
            cardId: q.cardId,
            mode: 'FLIP',
            rating: 'GOOD',
          })
          .expect(200);
      }
      await http()
        .post(`/api/v1/study/sessions/${res.body.id}/complete`)
        .set('Authorization', alice.auth)
        .expect(200);
      const history = await get('/study/sessions').expect(200);
      expect(history.body.items).toMatchObject([
        { deckId: null, deckTitle: null, pathId, pathTitle: 'Demo' },
      ]);
      expect((await detail()).studiedCount).toBe(4);
    });

    it('respects the daily new-card limit across decks of the path', async () => {
      await seedPath(t.prisma, seedFile());
      await t.prisma.user.update({
        where: { id: alice.userId },
        data: { dailyNewLimit: 4 },
      });
      const { id: pathId } = await detail();
      const res = await start({ pathId, mode: 'MATCH' }).expect(200);
      // MATCH shuffles the words of the session.
      expect(
        res.body.questions
          .map((q: { prompt: { text: string } }) => q.prompt.text)
          .sort(),
      ).toEqual(['a1', 'a2', 'a3', 'b1']);
    });

    it('studies a single deck of the path without cloning it', async () => {
      await seedPath(t.prisma, seedFile());
      const { decks } = await detail();
      const res = await start({ deckId: decks[1].id, mode: 'MIXED' }).expect(
        200,
      );
      expect(res.body.questions).toHaveLength(2);
      await get(`/decks/${decks[1].id}/cards`).expect(200);
    });

    it('validates the scope', async () => {
      await seedPath(t.prisma, seedFile());
      const { id: pathId, decks } = await detail();
      const both = await start({
        pathId,
        deckId: decks[0].id,
        mode: 'FLIP',
      }).expect(400);
      expect(both.body.code).toBe('STUDY_SCOPE_CONFLICT');
      const unknown = await start({
        pathId: randomUUID(),
        mode: 'FLIP',
      }).expect(404);
      expect(unknown.body.code).toBe('PATH_NOT_FOUND');
    });
  });

  describe('seed', () => {
    const counts = async () => ({
      paths: await t.prisma.learningPath.count(),
      decks: await t.prisma.deck.count(),
      items: await t.prisma.pathItem.count(),
      cards: await t.prisma.card.count(),
    });

    it('loads the real files, and a second run changes nothing', async () => {
      const files = readSeedPaths();
      for (const file of files) await seedPath(t.prisma, file);
      const before = await counts();
      const deckSizes = files.map(({ decks }) =>
        decks.map((d) => d.cards.length),
      );
      expect(before).toEqual({
        paths: files.length,
        decks: deckSizes.flat().length,
        items: deckSizes.flat().length,
        cards: deckSizes.flat().reduce((sum, size) => sum + size, 0),
      });
      for (const file of files) {
        expect(await seedPath(t.prisma, file)).toEqual({
          slug: file.slug,
          created: 0,
          updated: 0,
          deleted: 0,
          kept: 0,
        });
      }
      expect(await counts()).toEqual(before);
      for (const [i, { slug }] of files.entries()) {
        const body = await detail(slug);
        expect(
          body.decks.map((d: { cardCount: number }) => d.cardCount),
        ).toEqual(deckSizes[i]);
      }
    });

    it('extends the basic IELTS path already in production without losing progress', async () => {
      const v1 = parseSeedPath(
        JSON.parse(readFileSync('test/fixtures/ielts-basic-v1.json', 'utf8')),
        'ielts-basic-v1.json',
      );
      await seedPath(t.prisma, v1);
      const before = await detail(v1.slug);
      const oldCards = await t.prisma.card.findMany();
      expect(oldCards).toHaveLength(30);

      // Every old card studied through the API, so progress, logs and a finished session exist.
      await t.prisma.user.update({
        where: { id: alice.userId },
        data: { dailyNewLimit: 100 },
      });
      const post = (path: string, body: Record<string, unknown> = {}) =>
        http()
          .post(`/api/v1${path}`)
          .set('Authorization', alice.auth)
          .send(body)
          .expect(200);
      const session = (
        await post('/study/sessions', {
          pathId: before.id,
          mode: 'FLIP',
          limit: 30,
        })
      ).body;
      expect(session.questions).toHaveLength(30);
      for (const { cardId } of session.questions) {
        await post('/study/answers', {
          sessionId: session.id,
          cardId,
          mode: 'FLIP',
          rating: 'GOOD',
        });
      }
      await post(`/study/sessions/${session.id}/complete`);
      const studied = async () => ({
        progress: await t.prisma.cardProgress.findMany({
          orderBy: { cardId: 'asc' },
        }),
        logs: await t.prisma.reviewLog.findMany({ orderBy: { id: 'asc' } }),
      });
      const studiedBefore = await studied();
      expect(studiedBefore.progress).toHaveLength(30);

      const latest = readSeedPaths().find(({ slug }) => slug === v1.slug);
      const report = await seedPath(t.prisma, latest as SeedPath);
      const size = latest!.decks.flatMap(({ cards }) => cards).length;
      expect(report).toMatchObject({ created: size - 30, deleted: 0, kept: 0 });

      expect(await studied()).toEqual(studiedBefore);
      const after = await detail(v1.slug);
      expect(after).toMatchObject({
        id: before.id,
        cardCount: size,
        studiedCount: 30,
      });
      const ids = (body: { decks: { id: string }[] }) =>
        body.decks.map(({ id }) => id);
      expect(ids(after).slice(0, 3)).toEqual(ids(before));
      const newIds = (await t.prisma.card.findMany()).map(({ id }) => id);
      expect(newIds).toHaveLength(size);
      expect(newIds).toEqual(
        expect.arrayContaining(oldCards.map(({ id }) => id)),
      );
    });

    it('applies edits in place and keeps progress, pins and studied cards', async () => {
      await seedPath(t.prisma, seedFile());
      await progress('a1');
      await progress('a2');
      await t.prisma.userPathEnrollment.create({
        data: {
          userId: alice.userId,
          pathId: (await detail()).id,
        },
      });
      const a1 = await cardId('a1');
      const before = await detail();

      // a1 → typo fixed through `key`; a2 (studied) and a3 (not studied) removed; a4 added;
      // deck two moved first.
      const report = await seedPath(
        t.prisma,
        seedFile({
          title: 'Demo 2',
          decks: [
            seedFile().decks[1],
            {
              key: 'one',
              title: 'One',
              description: null,
              cards: [card('a4'), card('a1-fixed', { key: 'a1' })],
            },
          ],
        }),
      );
      expect(report).toMatchObject({
        created: 1,
        updated: 1,
        deleted: 1,
        kept: 1,
      });

      const after = await detail();
      expect(after).toMatchObject({
        id: before.id,
        title: 'Demo 2',
        isPinned: true,
        studiedCount: 2,
        cardCount: 5,
      });
      expect(after.decks.map((d: { title: string }) => d.title)).toEqual([
        'Two',
        'One',
      ]);
      const cards = await t.prisma.card.findMany({
        where: { deckId: after.decks[1].id },
        orderBy: { position: 'asc' },
      });
      expect(cards.map((c) => [c.term, c.position])).toEqual([
        ['a4', 0],
        ['a1-fixed', 1],
        ['a2', 2],
      ]);
      expect(cards[1].id).toBe(a1);
      const deck = await t.prisma.deck.findUniqueOrThrow({
        where: { id: after.decks[1].id },
      });
      expect(deck.cardCount).toBe(3);
    });

    it('unlinks a dropped deck without deleting it', async () => {
      await seedPath(t.prisma, seedFile());
      await progress('b1');
      await seedPath(t.prisma, seedFile({ decks: [seedFile().decks[0]] }));
      expect((await detail()).deckCount).toBe(1);
      expect(await t.prisma.deck.count()).toBe(2);
      expect(await t.prisma.cardProgress.count()).toBe(1);
    });

    it.each([
      [{ group: 'nope' }],
      [{ difficulty: 6 }],
      [{ decks: [] }],
      [{ typo: true }],
      [
        {
          decks: [
            {
              key: 'one',
              title: 'One',
              description: null,
              cards: [card('Same'), card('same')],
            },
          ],
        },
      ],
    ])('rejects an invalid file %#', (extra) => {
      expect(() => seedFile(extra)).toThrow(/Invalid demo\.json/);
    });
  });
});
