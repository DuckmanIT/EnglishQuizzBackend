import request from 'supertest';
import { hashToken } from '../src/auth/auth.service.js';
import {
  createTestApp,
  fakeGoogleToken,
  getCookie,
  resetDatabase,
  type TestApp,
} from './helpers.js';

// Hoisted above the imports: ConfigModule reads the environment when AppModule is imported.
vi.hoisted(() => {
  process.env.AUTH_ALLOWED_EMAILS = ' Alice@Example.com , carol@example.com';
});

const COOKIE = 'eq_refresh';

describe('AUTH_ALLOWED_EMAILS (e2e)', () => {
  let t: TestApp;
  const http = () => request(t.app.getHttpServer());

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.app.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
  });

  const login = (sub: string, email: string) =>
    http()
      .post('/api/v1/auth/google')
      .send({ idToken: fakeGoogleToken({ sub, email }) });

  const refreshWith = (token: string) =>
    http().post('/api/v1/auth/refresh').set('Cookie', `${COOKIE}=${token}`);

  /** An account with live sessions from before the allowlist existed. */
  const existingUser = (sub: string, email: string, tokens: string[]) =>
    t.prisma.user.create({
      data: {
        email,
        identities: { create: { provider: 'GOOGLE', providerId: sub } },
        refreshTokens: {
          create: tokens.map((token) => ({
            tokenHash: hashToken(token),
            expiresAt: new Date(Date.now() + 86_400_000),
          })),
        },
      },
    });

  it('lets a listed email sign in and refresh, whatever the letter case', async () => {
    const res = await login('alice', 'ALICE@example.COM').expect(200);
    const cookie = getCookie(res.headers['set-cookie'], COOKIE)!;
    await refreshWith(cookie.value).expect(200);
  });

  it('rejects other emails without creating an account or a cookie', async () => {
    const res = await login('mallory', 'mallory@example.com').expect(403);
    expect(res.body).toMatchObject({
      statusCode: 403,
      code: 'AUTH_EMAIL_NOT_ALLOWED',
    });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(await t.prisma.user.count()).toBe(0);
  });

  it('rejects an existing account that is not listed', async () => {
    await existingUser('bob', 'bob@example.com', []);
    await login('bob', 'bob@example.com').expect(403);
    // Same Google account after its email changed to a listed one: refresh would still fail.
    await login('bob', 'carol@example.com').expect(403);
    expect(await t.prisma.refreshToken.count()).toBe(0);
  });

  it('stops refreshing old sessions of an email that is not listed, and revokes them all', async () => {
    await existingUser('bob', 'bob@example.com', ['phone', 'laptop']);
    const res = await refreshWith('phone').expect(401);
    expect(res.body.code).toBe('AUTH_INVALID_REFRESH_TOKEN');
    expect(
      await t.prisma.refreshToken.count({ where: { revokedAt: null } }),
    ).toBe(0);
    await refreshWith('laptop').expect(401);
  });

  it('keeps old sessions of a listed email alive', async () => {
    await existingUser('carol', 'carol@example.com', ['phone']);
    await refreshWith('phone').expect(200);
  });
});
