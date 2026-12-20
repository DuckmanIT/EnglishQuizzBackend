import request from 'supertest';
import { AiProvider, AiProviderError } from '../src/ai/ai-provider.js';
import { localDate } from '../src/study/day.js';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
} from './helpers.js';

const LIMIT = 3; // AI_DAILY_LIMIT in test-env.ts
const TIME_ZONE = 'Asia/Ho_Chi_Minh';

describe('AI words (e2e)', () => {
  let t: TestApp;
  let alice: { userId: string; auth: string };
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
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const generate = (body: object, auth = alice.auth) =>
    http().post('/api/v1/ai/words').set('Authorization', auth).send(body);
  const quota = async (auth = alice.auth) =>
    (
      await http()
        .get('/api/v1/ai/words/quota')
        .set('Authorization', auth)
        .expect(200)
    ).body;

  it('returns drafts that can be saved through the card API', async () => {
    const res = await generate({ text: ' environment ', count: 4 }).expect(200);
    expect(res.body.words).toHaveLength(4);
    expect(res.body.words[0]).toEqual({
      term: 'river',
      phonetic: '/ˈrɪvə/',
      partOfSpeech: 'noun',
      definition: 'con sông',
      context: expect.stringContaining('river'),
      example: expect.stringContaining('river'),
      exampleTrans: expect.any(String),
      sourceWord: null,
    });
    expect(res.body.missingWords).toEqual([]);
    expect(await t.prisma.card.count()).toBe(0);

    const deck = await http()
      .post('/api/v1/decks')
      .set('Authorization', alice.auth)
      .send({ title: 'AI', frontLang: 'en', backLang: 'vi' })
      .expect(201);
    const cards = res.body.words.map((word: object) => ({
      ...word,
      sourceWord: undefined, // left out of the JSON
    }));
    await http()
      .post(`/api/v1/decks/${deck.body.id}/cards`)
      .set('Authorization', alice.auth)
      .send({ cards })
      .expect(201);
    expect(await t.prisma.card.count()).toBe(4);
  });

  it('makes exactly the selected words; nulls are accepted when saving', async () => {
    const res = await generate({
      text: 'We must mitigate our carbon footprint.',
      selectedWords: [' mitigate ', 'carbon footprint'],
      count: 1,
    }).expect(200);
    expect(
      res.body.words.map((w: { term: string; sourceWord: string }) => [
        w.term,
        w.sourceWord,
      ]),
    ).toEqual([
      ['mitigate', 'mitigate'],
      ['carbon footprint', 'carbon footprint'],
    ]);
    expect(res.body.words[0].phonetic).toBeNull();
  });

  it('reports selected words the model left out', async () => {
    vi.spyOn(t.app.get(AiProvider), 'generateWords').mockResolvedValue([
      { term: 'one', definition: 'một', sourceWord: 'one' },
    ]);
    const res = await generate({
      text: 'one two',
      selectedWords: ['one', 'two'],
    }).expect(200);
    expect(res.body.words).toHaveLength(1);
    expect(res.body.missingWords).toEqual(['two']);
  });

  describe('daily limit', () => {
    it('counts successful calls per user and resets at local midnight', async () => {
      const bob = await loginAs(t, { sub: 'bob', email: 'bob@example.com' });
      const before = await quota();
      expect(before).toMatchObject({
        configured: true,
        limit: LIMIT,
        used: 0,
        remaining: LIMIT,
      });
      const resetsAt = new Date(before.resetsAt);
      const inMs = resetsAt.getTime() - Date.now();
      expect(inMs).toBeGreaterThan(0);
      expect(inMs).toBeLessThanOrEqual(24 * 3_600_000);
      expect(resetsAt.toISOString()).toMatch(/T17:00:00\.000Z$/); // UTC+7

      for (let used = 1; used <= LIMIT; used++) {
        const res = await generate({ text: 'x' }).expect(200);
        expect(res.body.quota).toMatchObject({
          used,
          remaining: LIMIT - used,
          resetsAt: before.resetsAt,
        });
      }
      const blocked = await generate({ text: 'x' }).expect(429);
      expect(blocked.body.code).toBe('AI_DAILY_LIMIT');
      expect(await quota()).toMatchObject({ used: LIMIT, remaining: 0 });
      await generate({ text: 'x' }, bob.auth).expect(200);

      // Yesterday's calls don't count today.
      await t.prisma.usageCounter.updateMany({
        where: {
          userId: alice.userId,
          key: `ai_words:${localDate(new Date(), TIME_ZONE)}`,
        },
        data: { key: 'ai_words:2000-01-01' },
      });
      await generate({ text: 'x' }).expect(200);
    });

    it('holds when requests arrive together', async () => {
      const results = await Promise.all(
        Array.from({ length: LIMIT + 3 }, () => generate({ text: 'x' })),
      );
      expect(results.filter((r) => r.status === 200)).toHaveLength(LIMIT);
      expect(results.filter((r) => r.status === 429)).toHaveLength(3);
      expect((await quota()).used).toBe(LIMIT);
    });

    it('does not charge failed calls', async () => {
      const failed = await generate({ text: 'a #fail' }).expect(502);
      expect(failed.body).toMatchObject({ statusCode: 502, code: 'AI_FAILED' });
      const empty = await generate({ text: 'an #empty one' }).expect(422);
      expect(empty.body.code).toBe('AI_NO_WORDS');

      const spy = vi.spyOn(t.app.get(AiProvider), 'generateWords');
      spy.mockRejectedValueOnce(new AiProviderError('timeout', 'slow'));
      const slow = await generate({ text: 'x' }).expect(504);
      expect(slow.body.code).toBe('AI_TIMEOUT');
      spy.mockResolvedValueOnce({ not: 'a list' });
      expect((await generate({ text: 'x' }).expect(502)).body.code).toBe(
        'AI_FAILED',
      );
      spy.mockRejectedValueOnce(new Error('a bug'));
      await generate({ text: 'x' }).expect(502);
      await generate({ text: '' }).expect(400);

      expect(await quota()).toMatchObject({ used: 0, remaining: LIMIT });
    });
  });

  it('validates the input', async () => {
    const spy = vi.spyOn(t.app.get(AiProvider), 'generateWords');
    for (const body of [
      {},
      { text: '   ' },
      { text: 5 },
      { text: 'x'.repeat(2001) },
      { text: 'x', count: 0 },
      { text: 'x', count: 51 },
      { text: 'x', count: 1.5 },
      { text: 'x', selectedWords: [] },
      { text: 'x', selectedWords: 'word' },
      { text: 'x', selectedWords: ['ok', ' '] },
      { text: 'x', selectedWords: [1] },
      { text: 'x', selectedWords: ['x'.repeat(101)] },
      { text: 'x', selectedWords: Array(51).fill('a') },
      { text: 'x', model: 'other' },
    ]) {
      await generate(body).expect(400);
    }
    expect(spy).not.toHaveBeenCalled();
    await generate({ text: 'x'.repeat(2000), count: 50 }).expect(200);
    await http().post('/api/v1/ai/words').send({ text: 'x' }).expect(401);
    await http().get('/api/v1/ai/words/quota').expect(401);
  });
});
