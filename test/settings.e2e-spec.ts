import request from 'supertest';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
} from './helpers.js';

const DEFAULTS = {
  soundEnabled: true,
  soundVolume: 70,
  secondsPerQuestion: null,
  autoAdvance: false,
  autoAdvanceDelayMs: 1500,
};

describe('Practice settings (e2e)', () => {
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

  const get = (user = alice) =>
    request(t.app.getHttpServer())
      .get('/api/v1/me/settings')
      .set('Authorization', user.auth);
  const patch = (body: object, user = alice) =>
    request(t.app.getHttpServer())
      .patch('/api/v1/me/settings')
      .set('Authorization', user.auth)
      .send(body);

  it('starts with the defaults, also in the database', async () => {
    expect((await get().expect(200)).body).toEqual(DEFAULTS);
    expect((await patch({}).expect(200)).body).toEqual(DEFAULTS);
    expect(await t.prisma.userSettings.count()).toBe(1);
  });

  it('changes only what is sent, for the caller only', async () => {
    await patch({ soundVolume: 0, secondsPerQuestion: 30 }).expect(200);
    const second = await patch({ autoAdvance: true }).expect(200);
    const expected = {
      ...DEFAULTS,
      soundVolume: 0,
      secondsPerQuestion: 30,
      autoAdvance: true,
    };
    expect(second.body).toEqual(expected);
    expect((await get().expect(200)).body).toEqual(expected);
    expect((await get(bob).expect(200)).body).toEqual(DEFAULTS);

    const cleared = await patch({ secondsPerQuestion: null }).expect(200);
    expect(cleared.body.secondsPerQuestion).toBeNull();
  });

  it.each([
    [{ soundVolume: 101 }],
    [{ soundVolume: 1.5 }],
    [{ soundEnabled: null }],
    [{ soundEnabled: 'yes' }],
    [{ secondsPerQuestion: 4 }],
    [{ autoAdvanceDelayMs: 499 }],
    [{ userId: 'x' }],
  ])('rejects %j', async (body) => {
    await patch(body).expect(400);
  });

  it('401s once the account is gone', async () => {
    await t.prisma.user.delete({ where: { id: alice.userId } });
    const res = await patch({ autoAdvance: true }).expect(401);
    expect(res.body.code).toBe('AUTH_USER_NOT_FOUND');
  });
});
