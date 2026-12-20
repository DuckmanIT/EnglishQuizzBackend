import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
  withSrs,
} from './helpers.js';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
interface Person {
  userId: string;
  auth: string;
}

const HOUR = 60 * 60 * 1000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);

/** For requests sent at the same time, where either may win. */
const statuses = (results: { status: number }[]) =>
  results.map((res) => res.status).sort((a, b) => a - b);

describe('Classes (e2e)', () => {
  let t: TestApp;
  let owner: Person;
  let member: Person;
  let other: Person; // a second member
  let outsider: Person;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.app.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    const login = (name: string) =>
      loginAs(t, { sub: name, email: `${name}@example.com`, name });
    owner = await login('owner');
    member = await login('member');
    other = await login('other');
    outsider = await login('outsider');
  });

  const call = (who: Person, method: Method, path: string, body?: object) => {
    const req = request(t.app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', who.auth);
    return body ? req.send(body) : req;
  };

  const createClass = async (who = owner, name = 'Lớp A') =>
    (await call(who, 'post', '/classes', { name }).expect(201)).body as {
      id: string;
      joinCode: string;
    };

  const join = (who: Person, code: string) =>
    call(who, 'post', '/classes/join', { code });

  /** A class with `member` and `other` in it. */
  const classWithMembers = async () => {
    const created = await createClass();
    await join(member, created.joinCode).expect(200);
    await join(other, created.joinCode).expect(200);
    return created;
  };

  const createDeck = (
    ownerId: string | null,
    cardCount: number,
    visibility: 'PRIVATE' | 'UNLISTED' | 'PUBLIC' = 'UNLISTED',
  ) =>
    t.prisma.deck.create({
      data: {
        ownerId,
        source: ownerId ? 'USER' : 'SYSTEM',
        title: 'Words',
        frontLang: 'en',
        backLang: 'vi',
        visibility,
        cardCount,
        cards: {
          create: Array.from({ length: cardCount }, (_, i) => ({
            term: `w${i}`,
            definition: `d${i}`,
            position: i,
          })),
        },
      },
      include: { cards: { orderBy: { position: 'asc' } } },
    });

  const createPath = (deckIds: string[], isSystem = true) =>
    t.prisma.learningPath.create({
      data: {
        slug: `path-${randomUUID()}`,
        title: 'Path',
        language: 'en',
        isSystem,
        items: {
          create: deckIds.map((deckId, position) => ({ deckId, position })),
        },
      },
    });

  /** Studies a card once at each given time; the progress row is what FSRS would leave behind. */
  const study = async (
    who: Person,
    cardId: string,
    times: Date[],
    scheduledDays = 1,
  ) => {
    await t.prisma.cardProgress.create({
      data: withSrs({
        userId: who.userId,
        cardId,
        state: 'REVIEW',
        scheduledDays,
        due: new Date(),
      }),
    });
    await t.prisma.reviewLog.createMany({
      data: times.map((reviewedAt) => ({
        userId: who.userId,
        cardId,
        mode: 'FLIP' as const,
        rating: 'GOOD' as const,
        correct: true,
        reviewedAt,
      })),
    });
  };

  const assign = async (classId: string, body: object) =>
    (
      await call(owner, 'post', `/classes/${classId}/assignments`, body).expect(
        201,
      )
    ).body;

  describe('creating and joining', () => {
    it('creates a class with the owner as its first member', async () => {
      const res = await call(owner, 'post', '/classes', {
        name: '  Lớp A ',
        description: null,
      }).expect(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        name: 'Lớp A',
        description: null,
        owner: expect.objectContaining({
          id: owner.userId,
          displayName: 'owner',
        }),
        isOwner: true,
        memberCount: 1,
        assignmentCount: 0,
        resourceCount: 0,
        joinCode: expect.stringMatching(/^[A-Z0-9]{8}$/),
        createdAt: expect.any(String),
        members: [
          {
            user: expect.objectContaining({ id: owner.userId }),
            role: 'OWNER',
            joinedAt: expect.any(String),
          },
        ],
        assignments: [],
        resources: [],
      });
    });

    it('joins with a loosely typed code, any number of times', async () => {
      const { id, joinCode } = await createClass();
      const typed = ` ${joinCode.slice(0, 4).toLowerCase()}-${joinCode.slice(4)} `;
      const first = await join(member, typed).expect(200);
      expect(first.body).toMatchObject({
        id,
        isOwner: false,
        memberCount: 2,
        joinCode: null,
      });
      const again = await join(member, joinCode).expect(200);
      expect(again.body.memberCount).toBe(2);
      const asOwner = await join(owner, joinCode).expect(200);
      expect(asOwner.body).toMatchObject({ isOwner: true, memberCount: 2 });
    });

    it('rejects wrong and replaced codes', async () => {
      const { id, joinCode } = await createClass();
      for (const code of ['', 'nope', 'ZZZZZZZZ', 'ABCD234\u0000']) {
        const res = await join(member, code).expect(404);
        expect(res.body.code).toBe('CLASS_CODE_INVALID');
      }
      const renewed = await call(owner, 'post', `/classes/${id}/code`).expect(
        200,
      );
      expect(renewed.body.joinCode).not.toBe(joinCode);
      await join(member, joinCode).expect(404);
      await join(member, renewed.body.joinCode).expect(200);
    });

    it('lists owned and joined classes, newest first, with the code only for the owner', async () => {
      const mine = await createClass(member, 'Mine');
      const joined = await createClass(owner, 'Joined');
      await createClass(outsider, 'Unrelated');
      await join(member, joined.joinCode).expect(200);

      const { body } = await call(member, 'get', '/classes').expect(200);
      expect(body.items).toEqual([
        expect.objectContaining({
          id: joined.id,
          isOwner: false,
          joinCode: null,
        }),
        expect.objectContaining({
          id: mine.id,
          isOwner: true,
          joinCode: mine.joinCode,
        }),
      ]);
    });

    it('holds 50 people, even when two take the last place at once', async () => {
      const { id, joinCode } = await createClass();
      const users = Array.from({ length: 48 }, (_, i) => ({
        id: randomUUID(),
        email: `u${i}@example.com`,
      }));
      await t.prisma.user.createMany({ data: users });
      await t.prisma.classMember.createMany({
        data: users.map((user) => ({ classId: id, userId: user.id })),
      });

      const results = await Promise.all([
        join(member, joinCode),
        join(other, joinCode),
      ]);
      expect(statuses(results)).toEqual([200, 409]);
      expect(results.find((res) => res.status === 409)?.body.code).toBe(
        'CLASS_FULL',
      );
      expect(await t.prisma.classMember.count()).toBe(50);
      // People already inside are not turned away.
      await join(owner, joinCode).expect(200);
    });

    it('allows 20 owned classes', async () => {
      await t.prisma.classroom.createMany({
        data: Array.from({ length: 19 }, (_, i) => ({
          ownerId: owner.userId,
          name: `c${i}`,
          joinCode: `CODE${i}`,
        })),
      });
      const results = await Promise.all(
        [1, 2].map(() => call(owner, 'post', '/classes', { name: 'x' })),
      );
      expect(statuses(results)).toEqual([201, 422]);
      expect(results.find((res) => res.status === 422)?.body.code).toBe(
        'CLASS_LIMIT',
      );
    });

    it('validates the body', async () => {
      const { id } = await createClass();
      for (const body of [
        {},
        { name: '  ' },
        { name: null },
        { name: 'x'.repeat(81) },
        { name: 'x', description: 'x'.repeat(501) },
        { name: 'x', joinCode: 'ABCD2345' },
      ]) {
        await call(owner, 'post', '/classes', body).expect(400);
      }
      await call(owner, 'patch', `/classes/${id}`, { name: null }).expect(400);
      await call(owner, 'post', '/classes/join', {}).expect(400);
    });
  });

  describe('access', () => {
    let classId: string;
    let joinCode: string;
    let assignmentId: string;
    let deckId: string;

    /** Every route of one class. `ownerOnly` routes are 403 for plain members. */
    const routes = (): {
      method: Method;
      path: string;
      body?: object;
      ownerOnly?: boolean;
    }[] => {
      const base = `/classes/${classId}`;
      const assignment = `${base}/assignments/${assignmentId}`;
      const ownerOnly = true;
      return [
        { method: 'get', path: base },
        { method: 'post', path: `${base}/leave` },
        { method: 'get', path: `${base}/progress`, ownerOnly },
        { method: 'patch', path: base, body: { name: 'Hacked' }, ownerOnly },
        { method: 'post', path: `${base}/code`, ownerOnly },
        {
          method: 'post',
          path: `${base}/assignments`,
          body: { deckId },
          ownerOnly,
        },
        {
          method: 'patch',
          path: assignment,
          body: { note: 'Hacked' },
          ownerOnly,
        },
        { method: 'delete', path: assignment, ownerOnly },
        {
          method: 'delete',
          path: `${base}/members/${other.userId}`,
          ownerOnly,
        },
        {
          method: 'delete',
          path: `${base}/members/${member.userId}`,
          ownerOnly,
        },
        { method: 'delete', path: base, ownerOnly },
      ];
    };

    const snapshot = async () => ({
      classes: await t.prisma.classroom.findMany(),
      members: await t.prisma.classMember.findMany({
        orderBy: { userId: 'asc' },
      }),
      assignments: await t.prisma.classAssignment.findMany(),
    });

    const expectLockedOut = async (who: Person) => {
      const before = await snapshot();
      for (const { method, path, body } of routes()) {
        const res = await call(who, method, path, body);
        expect([method, path, res.status, res.body.code]).toEqual([
          method,
          path,
          404,
          'CLASS_NOT_FOUND',
        ]);
      }
      expect(await snapshot()).toEqual(before);
      const list = await call(who, 'get', '/classes').expect(200);
      expect(list.body.items).toEqual([]);
    };

    const removeMember = () =>
      call(owner, 'delete', `/classes/${classId}/members/${member.userId}`);

    beforeEach(async () => {
      ({ id: classId, joinCode } = await classWithMembers());
      deckId = (await createDeck(owner.userId, 2)).id;
      assignmentId = (await assign(classId, { deckId })).id;
    });

    it('needs a signed-in user', async () => {
      for (const { method, path } of routes()) {
        await request(t.app.getHttpServer())
          [method](`/api/v1${path}`)
          .expect(401);
      }
    });

    it('hides the class from outsiders on every route', async () => {
      await expectLockedOut(outsider);
    });

    it('looks the same to outsiders as a class that does not exist', async () => {
      const real = await call(outsider, 'get', `/classes/${classId}`);
      const missing = await call(outsider, 'get', `/classes/${randomUUID()}`);
      expect(real.body).toEqual(missing.body);
    });

    it('refuses owner actions by members and changes nothing', async () => {
      const before = await snapshot();
      for (const { method, path, body } of routes().filter(
        (route) => route.ownerOnly,
      )) {
        const res = await call(member, method, path, body);
        expect([method, path, res.status, res.body.code]).toEqual([
          method,
          path,
          403,
          'CLASS_FORBIDDEN',
        ]);
      }
      expect(await snapshot()).toEqual(before);
    });

    it('does not treat an app admin as the owner', async () => {
      await t.prisma.user.update({
        where: { id: outsider.userId },
        data: { role: 'ADMIN' },
      });
      const admin = await loginAs(t, {
        sub: 'outsider',
        email: 'outsider@example.com',
      });
      await expectLockedOut(admin);
    });

    it('locks out a removed member at once, keeping their own study progress', async () => {
      const cards = await t.prisma.card.findMany({ where: { deckId } });
      await study(member, cards[0].id, [ago(1)]);
      await removeMember().expect(204);

      await expectLockedOut(member);
      const progress = await call(
        owner,
        'get',
        `/classes/${classId}/progress`,
      ).expect(200);
      expect(
        progress.body.members.map((m: { user: { id: string } }) => m.user.id),
      ).toEqual([other.userId]);
      expect(
        await t.prisma.cardProgress.count({ where: { userId: member.userId } }),
      ).toBe(1);

      const again = await removeMember().expect(404);
      expect(again.body.code).toBe('CLASS_MEMBER_NOT_FOUND');
    });

    it('keeps a removed member out once the code is replaced', async () => {
      await removeMember().expect(204);
      await call(owner, 'post', `/classes/${classId}/code`).expect(200);
      await join(member, joinCode).expect(404);
      await expectLockedOut(member);
    });

    it('locks out someone who left', async () => {
      await call(member, 'post', `/classes/${classId}/leave`).expect(204);
      await expectLockedOut(member);
      // The others are unaffected.
      const res = await call(other, 'get', `/classes/${classId}`).expect(200);
      expect(res.body.memberCount).toBe(2);
    });

    it('keeps the owner in the class', async () => {
      for (const [method, path] of [
        ['post', `/classes/${classId}/leave`],
        ['delete', `/classes/${classId}/members/${owner.userId}`],
      ] as const) {
        const res = await call(owner, method, path).expect(409);
        expect(res.body.code).toBe('CLASS_OWNER_CANNOT_LEAVE');
      }
    });

    it('does not let the owner of another class reach in', async () => {
      const own = await createClass(outsider, 'Own');
      const foreign = `/classes/${own.id}/assignments/${assignmentId}`;
      for (const req of [
        () => call(outsider, 'patch', foreign, { note: 'Hacked' }),
        () => call(outsider, 'delete', foreign),
      ]) {
        const res = await req().expect(404);
        expect(res.body.code).toBe('CLASS_ASSIGNMENT_NOT_FOUND');
      }
      const res = await call(
        outsider,
        'delete',
        `/classes/${own.id}/members/${member.userId}`,
      ).expect(404);
      expect(res.body.code).toBe('CLASS_MEMBER_NOT_FOUND');
      expect(await t.prisma.classAssignment.count()).toBe(1);
      expect(await t.prisma.classMember.count({ where: { classId } })).toBe(3);
    });

    it('shows members names but no emails, code or progress of others', async () => {
      const cards = await t.prisma.card.findMany({ where: { deckId } });
      for (const card of cards) await study(other, card.id, [ago(1)]);

      const res = await call(member, 'get', `/classes/${classId}`).expect(200);
      expect(
        res.body.members.map(
          (m: { role: string; user: { displayName: string } }) => [
            m.user.displayName,
            m.role,
          ],
        ),
      ).toEqual([
        ['owner', 'OWNER'],
        ['member', 'MEMBER'],
        ['other', 'MEMBER'],
      ]);
      expect(res.body.joinCode).toBeNull();
      expect(JSON.stringify(res.body)).not.toContain('@example.com');
      expect(JSON.stringify(res.body)).not.toContain(joinCode);
      expect(res.body.assignments[0].myProgress.studiedCount).toBe(0);
    });

    it('shows the equipped shop avatar wherever a person appears', async () => {
      const equip = (who: Person, avatarId: string) =>
        call(who, 'put', '/me/equipment', { avatarId }).expect(200);
      await equip(owner, 'avatar-snail');
      await equip(member, 'avatar-cloud');
      const avatars = (rows: { user: { id: string; avatarId: unknown } }[]) =>
        rows.map(({ user }) => [user.id, user.avatarId]);

      const detail = await call(other, 'get', `/classes/${classId}`);
      expect(detail.body.owner.avatarId).toBe('avatar-snail');
      expect(avatars(detail.body.members)).toEqual([
        [owner.userId, 'avatar-snail'],
        [member.userId, 'avatar-cloud'],
        [other.userId, null],
      ]);
      const list = await call(other, 'get', '/classes');
      expect(list.body.items[0].owner.avatarId).toBe('avatar-snail');
      const progress = await call(owner, 'get', `/classes/${classId}/progress`);
      expect(avatars(progress.body.members)).toEqual([
        [member.userId, 'avatar-cloud'],
        [other.userId, null],
      ]);
    });

    it('lets the owner edit and delete, keeping decks and progress', async () => {
      const cards = await t.prisma.card.findMany({ where: { deckId } });
      await study(member, cards[0].id, [ago(1)]);

      const edited = await call(owner, 'patch', `/classes/${classId}`, {
        description: 'Mới',
      }).expect(200);
      expect(edited.body).toMatchObject({ name: 'Lớp A', description: 'Mới' });

      await call(owner, 'delete', `/classes/${classId}`).expect(204);
      await call(member, 'get', `/classes/${classId}`).expect(404);
      await join(member, joinCode).expect(404);
      expect(await t.prisma.deck.count()).toBe(1);
      expect(await t.prisma.cardProgress.count()).toBe(1);
    });
  });

  describe('assignments', () => {
    let classId: string;

    beforeEach(async () => {
      ({ id: classId } = await classWithMembers());
    });

    const tryAssign = (body: object) =>
      call(owner, 'post', `/classes/${classId}/assignments`, body);

    it('assigns a deck and a path', async () => {
      const deck = await createDeck(owner.userId, 2);
      const system = await createDeck(null, 3, 'PRIVATE'); // system decks are always readable
      const path = await createPath([deck.id, system.id]);

      expect(
        await assign(classId, {
          deckId: deck.id,
          note: ' Học kỹ ',
          dueAt: '2030-01-05T23:59:59+07:00',
        }),
      ).toEqual({
        id: expect.any(String),
        type: 'DECK',
        deckId: deck.id,
        pathId: null,
        pathSlug: null,
        title: 'Words',
        deckIcon: null,
        isAvailable: true,
        note: 'Học kỹ',
        dueAt: '2030-01-05T16:59:59.000Z',
        createdAt: expect.any(String),
        myProgress: {
          cardCount: 2,
          studiedCount: 0,
          masteredCount: 0,
          progressPercent: 0,
          isCompleted: false,
          completedAt: null,
          isLate: false,
        },
      });
      expect(await assign(classId, { pathId: path.id })).toMatchObject({
        type: 'PATH',
        deckId: null,
        pathId: path.id,
        pathSlug: path.slug,
        title: 'Path',
        isAvailable: true,
        dueAt: null,
        myProgress: { cardCount: 5 },
      });
      expect(await assign(classId, { deckId: system.id })).toMatchObject({
        isAvailable: true,
      });
    });

    it('refuses targets the class could not study', async () => {
      const mine = await createDeck(owner.userId, 1, 'PRIVATE');
      const theirs = await createDeck(outsider.userId, 1, 'PRIVATE');
      const shared = await createDeck(outsider.userId, 1);
      const personal = await createPath([shared.id], false);
      const both = { deckId: shared.id, pathId: personal.id };
      const cases: [object, number, string][] = [
        [{}, 400, 'CLASS_ASSIGNMENT_TARGET'],
        [{ deckId: null, pathId: null }, 400, 'CLASS_ASSIGNMENT_TARGET'],
        [both, 400, 'CLASS_ASSIGNMENT_TARGET'],
        [{ deckId: mine.id }, 400, 'CLASS_DECK_PRIVATE'],
        [{ deckId: theirs.id }, 404, 'DECK_NOT_FOUND'],
        [{ deckId: randomUUID() }, 404, 'DECK_NOT_FOUND'],
        [{ pathId: randomUUID() }, 404, 'PATH_NOT_FOUND'],
        [{ pathId: personal.id }, 404, 'PATH_NOT_FOUND'],
      ];
      for (const [body, status, code] of cases) {
        const res = await tryAssign(body);
        expect([body, res.status, res.body.code]).toEqual([body, status, code]);
      }
      // Private decks are not shared behind the owner's back.
      const deck = await t.prisma.deck.findUnique({ where: { id: mine.id } });
      expect(deck?.visibility).toBe('PRIVATE');
      await assign(classId, { deckId: shared.id });
    });

    it('assigns the same deck once, even when sent twice at the same time', async () => {
      const deck = await createDeck(owner.userId, 1);
      const results = await Promise.all([
        tryAssign({ deckId: deck.id }),
        tryAssign({ deckId: deck.id }),
      ]);
      expect(statuses(results)).toEqual([201, 409]);
      expect(results.find((res) => res.status === 409)?.body.code).toBe(
        'CLASS_ALREADY_ASSIGNED',
      );
      // Another class can still use it, and so can this one after removing the first.
      const second = await createClass();
      await assign(second.id, { deckId: deck.id });
      const created = results.find((res) => res.status === 201);
      await call(
        owner,
        'delete',
        `/classes/${classId}/assignments/${created?.body.id}`,
      ).expect(204);
      await assign(classId, { deckId: deck.id });
    });

    it('holds 100 assignments', async () => {
      const decks = Array.from({ length: 100 }, () => ({
        id: randomUUID(),
        ownerId: owner.userId,
        title: 'x',
        frontLang: 'en',
        backLang: 'vi',
        visibility: 'UNLISTED' as const,
      }));
      await t.prisma.deck.createMany({ data: decks });
      await t.prisma.classAssignment.createMany({
        data: decks.map((deck) => ({ classId, deckId: deck.id })),
      });
      const deck = await createDeck(owner.userId, 1);
      const res = await tryAssign({ deckId: deck.id }).expect(422);
      expect(res.body.code).toBe('CLASS_ASSIGNMENT_LIMIT');
    });

    it('validates note and dueAt', async () => {
      const { id: deckId } = await createDeck(owner.userId, 1);
      for (const extra of [
        { note: 'x'.repeat(501) },
        { dueAt: '2030-01-05' },
        { dueAt: '2030-01-05T23:59:59' }, // no time zone
        { dueAt: '2030-02-30T00:00:00Z' },
        { dueAt: '2030-W01-1T00:00:00Z' },
        { dueAt: 'tomorrow' },
        { dueAt: '' },
        { dueAt: 1893456000000 },
      ]) {
        const res = await tryAssign({ deckId, ...extra });
        expect([extra, res.status]).toEqual([extra, 400]);
      }
    });

    it('edits only what is sent, clears with null, and never changes the target', async () => {
      const { id: deckId } = await createDeck(owner.userId, 1);
      const { id } = await assign(classId, {
        deckId,
        note: 'a',
        dueAt: '2030-01-05T00:00:00Z',
      });
      const patch = (body: object) =>
        call(owner, 'patch', `/classes/${classId}/assignments/${id}`, body);
      const cleared = await patch({ note: null }).expect(200);
      expect(cleared.body).toMatchObject({
        note: null,
        dueAt: '2030-01-05T00:00:00.000Z',
      });
      const both = await patch({ note: 'b', dueAt: null }).expect(200);
      expect(both.body).toMatchObject({ note: 'b', dueAt: null });
      await patch({ deckId }).expect(400);
    });

    it('sorts by deadline, without a deadline last', async () => {
      const ids: string[] = [];
      for (const dueAt of [
        null,
        '2030-03-01T00:00:00Z',
        '2030-01-01T00:00:00Z',
      ]) {
        const { id: deckId } = await createDeck(owner.userId, 1);
        ids.push((await assign(classId, { deckId, dueAt })).id);
      }
      const res = await call(member, 'get', `/classes/${classId}`).expect(200);
      expect(res.body.assignments.map((a: { id: string }) => a.id)).toEqual([
        ids[2],
        ids[1],
        ids[0],
      ]);
    });

    it('counts a member studying an assigned unlisted deck', async () => {
      const { id: deckId } = await createDeck(owner.userId, 2);
      await assign(classId, { deckId });
      const session = await call(member, 'post', '/study/sessions', {
        deckId,
        mode: 'FLIP',
      }).expect(200);
      expect(session.body.questions).toHaveLength(2);
      for (const { cardId } of session.body.questions) {
        await call(member, 'post', '/study/answers', {
          sessionId: session.body.id,
          cardId,
          mode: 'FLIP',
          rating: 'GOOD',
        }).expect(200);
      }
      const res = await call(member, 'get', `/classes/${classId}`).expect(200);
      const { myProgress } = res.body.assignments[0];
      expect(myProgress).toMatchObject({
        studiedCount: 2,
        progressPercent: 100,
        isCompleted: true,
        isLate: false,
      });
      expect(
        Math.abs(Date.now() - Date.parse(myProgress.completedAt)),
      ).toBeLessThan(60_000);
    });

    it('hides a deck made private again from everyone but its owner', async () => {
      const deck = await createDeck(other.userId, 2);
      const { id } = await assign(classId, { deckId: deck.id });
      await study(member, deck.cards[0].id, [ago(1)]);
      await call(other, 'patch', `/decks/${deck.id}`, {
        visibility: 'PRIVATE',
      }).expect(200);

      for (const who of [owner, member]) {
        const res = await call(who, 'get', `/classes/${classId}`).expect(200);
        expect(res.body.assignments).toEqual([
          expect.objectContaining({
            id,
            type: 'DECK',
            deckId: null,
            title: null,
            isAvailable: false,
            myProgress: null,
          }),
        ]);
      }
      const asDeckOwner = await call(other, 'get', `/classes/${classId}`);
      expect(asDeckOwner.body.assignments[0]).toMatchObject({
        deckId: deck.id,
        title: 'Words',
        isAvailable: false,
        myProgress: null,
      });
      const progress = await call(
        owner,
        'get',
        `/classes/${classId}/progress`,
      ).expect(200);
      expect(progress.body.assignments).toHaveLength(1);
      expect(progress.body.members).toHaveLength(2);
      for (const row of progress.body.members) expect(row.progress).toEqual([]);

      // Being in the class gives no access to the private deck itself.
      await call(member, 'get', `/decks/${deck.id}`).expect(404);
    });

    it('drops the assignment when its deck is deleted', async () => {
      const { id: deckId } = await createDeck(owner.userId, 1);
      await assign(classId, { deckId });
      await call(owner, 'delete', `/decks/${deckId}`).expect(204);
      const res = await call(member, 'get', `/classes/${classId}`).expect(200);
      expect(res.body).toMatchObject({ assignmentCount: 0, assignments: [] });
    });
  });

  describe('progress', () => {
    it('reports each member on each assignment, without the owner', async () => {
      const { id: classId } = await classWithMembers();
      const one = await createDeck(owner.userId, 2);
      const two = await createDeck(null, 1);
      const path = await createPath([one.id, two.id]);
      const deckTask = await assign(classId, {
        deckId: one.id,
        dueAt: ago(5).toISOString(),
      });
      const pathTask = await assign(classId, { pathId: path.id });

      // member: finished the deck before the deadline; the later repeats don't matter.
      await study(member, one.cards[0].id, [ago(10), ago(1)], 30);
      await study(member, one.cards[1].id, [ago(8), ago(1)]);
      // other: finished it late, and the rest of the path too.
      await study(other, one.cards[0].id, [ago(10)]);
      await study(other, one.cards[1].id, [ago(3)]);
      await study(other, two.cards[0].id, [ago(2)]);
      // Never mixed into the members' numbers.
      await study(owner, one.cards[0].id, [ago(1)]);
      await study(outsider, two.cards[0].id, [ago(1)]);

      const { body } = await call(
        owner,
        'get',
        `/classes/${classId}/progress`,
      ).expect(200);
      expect(body.assignments.map((a: { id: string }) => a.id)).toEqual([
        deckTask.id,
        pathTask.id,
      ]);
      expect(body.assignments[0].myProgress).toMatchObject({
        studiedCount: 1,
        progressPercent: 50,
        isLate: true,
      });
      expect(JSON.stringify(body)).not.toContain('@example.com');

      const hoursAgo = (value: string) =>
        Math.round((Date.now() - Date.parse(value)) / HOUR);
      const [first, second] = body.members;
      expect(first.user.id).toBe(member.userId);
      expect(first.progress).toEqual([
        {
          assignmentId: deckTask.id,
          cardCount: 2,
          studiedCount: 2,
          masteredCount: 1,
          progressPercent: 100,
          isCompleted: true,
          completedAt: expect.any(String),
          isLate: false,
        },
        {
          assignmentId: pathTask.id,
          cardCount: 3,
          studiedCount: 2,
          masteredCount: 1,
          progressPercent: 66,
          isCompleted: false,
          completedAt: null,
          isLate: false,
        },
      ]);
      expect(hoursAgo(first.progress[0].completedAt)).toBe(8);

      expect(second.user.id).toBe(other.userId);
      expect(second.progress).toMatchObject([
        { isCompleted: true, isLate: true },
        { isCompleted: true, isLate: false, progressPercent: 100 },
      ]);
      expect(hoursAgo(second.progress[0].completedAt)).toBe(3);
      expect(hoursAgo(second.progress[1].completedAt)).toBe(2);
    });

    it('works for a class without members or assignments', async () => {
      const { id } = await createClass();
      const res = await call(owner, 'get', `/classes/${id}/progress`);
      expect([res.status, res.body]).toEqual([
        200,
        { assignments: [], members: [] },
      ]);
    });
  });
});
