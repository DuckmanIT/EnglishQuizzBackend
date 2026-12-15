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
  examDate: null,
  examName: null,
  daysUntilExam: null,
  speechVoice: null,
  speechRate: 1,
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

  it('stores the exam and the voice, and clears them', async () => {
    const res = await patch({
      examDate: '2028-02-29',
      examName: '  IELTS ',
      speechVoice: 'Google UK English Female',
      speechRate: 0.85,
    }).expect(200);
    expect(res.body).toEqual({
      ...DEFAULTS,
      examDate: '2028-02-29',
      examName: 'IELTS',
      daysUntilExam: expect.any(Number),
      speechVoice: 'Google UK English Female',
      speechRate: 0.85,
    });
    // Other changes leave them alone.
    const other = await patch({ soundVolume: 10 }).expect(200);
    expect(other.body).toEqual({ ...res.body, soundVolume: 10 });
    expect((await get(bob).expect(200)).body).toEqual(DEFAULTS);

    const cleared = await patch({
      examDate: null,
      examName: ' ',
      speechVoice: null,
      speechRate: 1,
      soundVolume: 70,
    }).expect(200);
    expect(cleared.body).toEqual(DEFAULTS);
  });

  describe('daysUntilExam', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("counts from the user's own date", async () => {
      // 00:30 on 17 December in Vietnam, still the 16th in Paris.
      vi.useFakeTimers({
        toFake: ['Date'],
        now: new Date('2026-12-16T17:30:00Z'),
      });
      alice = await loginAs(t, { sub: 'alice', email: 'alice@example.com' });
      const days = async (examDate: string) =>
        (await patch({ examDate }).expect(200)).body.daysUntilExam as number;
      expect(await days('2026-12-17')).toBe(0);
      expect(await days('2026-12-16')).toBe(-1);
      expect(await days('2027-01-01')).toBe(15);

      await t.prisma.user.update({
        where: { id: alice.userId },
        data: { timezone: 'Europe/Paris' },
      });
      expect((await get().expect(200)).body.daysUntilExam).toBe(16);
    });
  });

  it.each([
    [{ soundVolume: 101 }],
    [{ soundVolume: 1.5 }],
    [{ soundEnabled: null }],
    [{ soundEnabled: 'yes' }],
    [{ secondsPerQuestion: 4 }],
    [{ autoAdvanceDelayMs: 499 }],
    [{ userId: 'x' }],
    [{ examDate: '2027-02-29' }],
    [{ examDate: '2027-13-01' }],
    [{ examDate: '20/03/2027' }],
    [{ examDate: '2027-03-20T00:00:00Z' }],
    [{ examDate: '0000-01-01' }],
    [{ examDate: '' }],
    [{ examName: 'x'.repeat(61) }],
    [{ daysUntilExam: 3 }],
    [{ speechVoice: 'x'.repeat(201) }],
    [{ speechVoice: 5 }],
    [{ speechRate: 0.4 }],
    [{ speechRate: 1.6 }],
    [{ speechRate: null }],
  ])('rejects %j', async (body) => {
    await patch(body).expect(400);
  });

  it('401s once the account is gone', async () => {
    await t.prisma.user.delete({ where: { id: alice.userId } });
    const res = await patch({ autoAdvance: true }).expect(401);
    expect(res.body.code).toBe('AUTH_USER_NOT_FOUND');
  });
});
