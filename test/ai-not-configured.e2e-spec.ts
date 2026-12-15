import request from 'supertest';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
} from './helpers.js';

// Hoisted above the imports: ConfigModule reads the environment when AppModule is imported.
vi.hoisted(() => {
  process.env.AI_PROVIDER = 'anthropic';
  process.env.AI_API_KEY = '';
});

describe('AI without a key (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    await t.app.close();
  });

  it('answers 503 while the rest of the app works', async () => {
    const { auth } = await loginAs(t);
    const http = request(t.app.getHttpServer());
    const quota = () =>
      http.get('/api/v1/ai/words/quota').set('Authorization', auth).expect(200);
    expect((await quota()).body.configured).toBe(false);

    const res = await http
      .post('/api/v1/ai/words')
      .set('Authorization', auth)
      .send({ text: 'environment' })
      .expect(503);
    expect(res.body.code).toBe('AI_NOT_CONFIGURED');
    expect((await quota()).body.used).toBe(0);
    await http.get('/api/v1/decks').set('Authorization', auth).expect(200);
  });
});
