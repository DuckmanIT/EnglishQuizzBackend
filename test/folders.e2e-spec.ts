import request from 'supertest';
import {
  createTestApp,
  loginAs,
  resetDatabase,
  type TestApp,
} from './helpers.js';

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

describe('Folders, sharing and community (e2e)', () => {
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
    alice = await loginAs(t, {
      sub: 'alice',
      email: 'alice@example.com',
      name: 'Alice',
    });
    bob = await loginAs(t, { sub: 'bob', email: 'bob@example.com' });
  });

  const call = (
    user: { auth: string },
    method: Method,
    path: string,
    body?: object,
  ) =>
    request(t.app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', user.auth)
      .send(body);

  const folder = async (body: object = {}, user = alice) =>
    (
      await call(user, 'post', '/folders', { title: 'IELTS', ...body }).expect(
        201,
      )
    ).body;
  const deck = async (body: object = {}, user = alice) =>
    (
      await call(user, 'post', '/decks', {
        title: 'Deck',
        frontLang: 'en',
        backLang: 'vi',
        ...body,
      }).expect(201)
    ).body;
  const titles = (body: { items: { title: string }[] }) =>
    body.items.map(({ title }) => title);

  describe('folders', () => {
    it('creates, lists by name, renames and describes', async () => {
      const ielts = await folder({ title: ' IELTS ', description: 'x' });
      expect(ielts).toEqual({
        id: expect.any(String),
        parentId: null,
        depth: 1,
        title: 'IELTS',
        description: 'x',
        visibility: 'PRIVATE',
        childCount: 0,
        deckCount: 0,
        cardCount: 0,
        directDeckCount: 0,
        isOwner: true,
        author: {
          id: alice.userId,
          displayName: 'Alice',
          avatarUrl: expect.any(String),
          avatarId: null,
        },
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
      await folder({ title: 'Basics' });
      await folder({ title: 'Bob' }, bob);
      const list = await call(alice, 'get', '/folders').expect(200);
      expect(titles(list.body)).toEqual(['Basics', 'IELTS']);

      const renamed = await call(alice, 'patch', `/folders/${ielts.id}`, {
        title: 'IELTS 7.0',
        description: null,
      }).expect(200);
      expect(renamed.body).toMatchObject({
        title: 'IELTS 7.0',
        description: null,
      });
    });

    it.each([
      [{ title: ' ' }],
      [{ title: null }],
      [{ title: 'x'.repeat(101) }],
      [{ visibility: null }],
      [{ visibility: 'SECRET' }],
      [{ ownerId: MISSING_ID }],
    ])('rejects %j', async (body) => {
      const { id } = await folder();
      await call(alice, 'patch', `/folders/${id}`, body).expect(400);
    });

    it('moves decks in and out, and filters the deck list', async () => {
      const a = await folder({ title: 'A' });
      const b = await folder({ title: 'B' });
      const inA = await deck({ title: 'in A', folderId: a.id });
      const loose = await deck({ title: 'loose' });
      expect(inA.folderId).toBe(a.id);
      expect(loose.folderId).toBeNull();

      const list = async (query: string) =>
        titles((await call(alice, 'get', `/decks${query}`).expect(200)).body);
      expect(await list(`?folderId=${a.id}`)).toEqual(['in A']);
      expect(await list('?folderId=none')).toEqual(['loose']);
      expect(await list('')).toHaveLength(2);

      const move = (folderId: string | null) =>
        call(alice, 'patch', `/decks/${inA.id}`, { folderId });
      expect((await move(b.id).expect(200)).body.folderId).toBe(b.id);
      expect(await list(`?folderId=${a.id}`)).toEqual([]);
      // Other edits leave it where it is.
      await call(alice, 'patch', `/decks/${inA.id}`, { title: 'x' });
      expect(await list(`?folderId=${b.id}`)).toEqual(['x']);
      expect((await move(null).expect(200)).body.folderId).toBeNull();

      await call(alice, 'get', '/decks?folderId=nope').expect(400);
      const unknown = await call(
        alice,
        'get',
        `/decks?folderId=${MISSING_ID}`,
      ).expect(404);
      expect(unknown.body.code).toBe('FOLDER_NOT_FOUND');
    });

    it("keeps a deck out of someone else's folder, even a public one", async () => {
      const theirs = await folder({ visibility: 'PUBLIC' }, bob);
      const mine = await deck();
      for (const res of [
        await call(alice, 'patch', `/decks/${mine.id}`, {
          folderId: theirs.id,
        }),
        await call(alice, 'get', `/decks?folderId=${theirs.id}`),
        await call(alice, 'post', '/decks', {
          title: 'x',
          frontLang: 'en',
          backLang: 'vi',
          folderId: theirs.id,
        }),
      ]) {
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('FOLDER_NOT_FOUND');
      }
    });

    it('keeps the decks when a folder is deleted', async () => {
      const { id } = await folder();
      const inside = await deck({ folderId: id });
      await call(alice, 'delete', `/folders/${id}`).expect(204);
      await call(alice, 'get', `/folders/${id}`).expect(404);
      const kept = await call(alice, 'get', `/decks/${inside.id}`).expect(200);
      expect(kept.body.folderId).toBeNull();
    });
  });

  describe('nested folders', () => {
    const sub = (parent: { id: string }, title: string, body: object = {}) =>
      folder({ title, parentId: parent.id, ...body });
    const move = (id: string, parentId: string | null, user = alice) =>
      call(user, 'patch', `/folders/${id}`, { parentId });
    const addCards = (deckId: string, count: number) =>
      call(alice, 'post', `/decks/${deckId}/cards`, {
        cards: Array.from({ length: count }, (_, i) => ({
          term: `w${i}`,
          definition: `d${i}`,
        })),
      }).expect(201);
    const parentOf = async (id: string) =>
      (await t.prisma.folder.findUniqueOrThrow({ where: { id } })).parentId;

    it('creates subfolders, shows them with a breadcrumb and totals the tree', async () => {
      const a = await folder({ title: 'A' });
      const b = await sub(a, 'B');
      const c = await sub(b, 'C');
      expect(b).toMatchObject({ parentId: a.id, depth: 2 });
      expect(c).toMatchObject({ parentId: b.id, depth: 3 });
      await addCards((await deck({ title: 'in A', folderId: a.id })).id, 2);
      await addCards((await deck({ title: 'in C', folderId: c.id })).id, 3);
      await deck({ title: 'in C too', folderId: c.id });

      const detail = await call(alice, 'get', `/folders/${a.id}`).expect(200);
      expect(detail.body).toMatchObject({
        childCount: 1,
        directDeckCount: 1,
        deckCount: 3,
        cardCount: 5,
        breadcrumb: [],
        children: [{ id: b.id, title: 'B', deckCount: 2, cardCount: 3 }],
      });
      expect(detail.body.decks.map((d: { title: string }) => d.title)).toEqual([
        'in A',
      ]);
      const deep = await call(alice, 'get', `/folders/${c.id}`).expect(200);
      expect(deep.body.breadcrumb).toEqual([
        { id: a.id, title: 'A' },
        { id: b.id, title: 'B' },
      ]);

      // The flat list has every level.
      const list = await call(alice, 'get', '/folders').expect(200);
      expect(titles(list.body)).toEqual(['A', 'B', 'C']);
    });

    it('returns the tree with the decks, by title', async () => {
      const b = await folder({ title: 'b' });
      const a = await folder({ title: 'A' });
      const child = await sub(a, 'child');
      await deck({ title: 'z', folderId: child.id });
      await deck({ title: 'Y', folderId: child.id });
      await deck({ title: 'loose' });
      await deck({ title: 'theirs' }, bob);
      const res = await call(alice, 'get', '/folders/tree').expect(200);
      expect(res.body).toMatchObject({
        folders: [
          {
            id: a.id,
            deckCount: 2,
            decks: [],
            children: [
              {
                id: child.id,
                children: [],
                decks: [{ title: 'Y' }, { title: 'z' }],
              },
            ],
          },
          { id: b.id, children: [], decks: [] },
        ],
        decks: [{ title: 'loose' }],
      });
      expect(res.body.decks).toHaveLength(1);
    });

    it('refuses a parent that is not mine and a sixth level', async () => {
      const theirs = await folder({ visibility: 'PUBLIC' }, bob);
      const notMine = await call(alice, 'post', '/folders', {
        title: 'x',
        parentId: theirs.id,
      }).expect(404);
      expect(notMine.body.code).toBe('FOLDER_NOT_FOUND');
      await call(alice, 'post', '/folders', {
        title: 'x',
        parentId: 'nope',
      }).expect(400);

      let parent = await folder({ title: '1' });
      for (let level = 2; level <= 5; level++) {
        parent = await sub(parent, String(level));
      }
      expect(parent.depth).toBe(5);
      const tooDeep = await call(alice, 'post', '/folders', {
        title: '6',
        parentId: parent.id,
      }).expect(422);
      expect(tooDeep.body.code).toBe('FOLDER_TOO_DEEP');
    });

    it('moves folders with everything inside, but never into themselves', async () => {
      const a = await folder({ title: 'A' });
      const b = await sub(a, 'B');
      const c = await sub(b, 'C');
      const other = await folder({ title: 'Other' });

      for (const target of [b.id, c.id]) {
        const res = await move(b.id, target).expect(422);
        expect(res.body.code).toBe('FOLDER_CYCLE');
      }
      const moved = await move(b.id, other.id).expect(200);
      expect(moved.body).toMatchObject({ parentId: other.id, depth: 2 });
      expect(await parentOf(c.id)).toBe(b.id);
      // A rename leaves it where it is; null moves it to the top level.
      await call(alice, 'patch', `/folders/${b.id}`, { title: 'B2' }).expect(
        200,
      );
      expect(await parentOf(b.id)).toBe(other.id);
      expect((await move(b.id, null).expect(200)).body.parentId).toBeNull();

      // Depth counts the whole branch being moved: B ─ C is two levels.
      let parent = await folder({ title: '1' });
      for (let level = 2; level <= 4; level++) {
        parent = await sub(parent, String(level));
      }
      const deep = await move(b.id, parent.id).expect(422);
      expect(deep.body.code).toBe('FOLDER_TOO_DEEP');
      await move(c.id, parent.id).expect(200);

      const theirs = await folder({}, bob);
      expect((await move(b.id, theirs.id).expect(404)).body.code).toBe(
        'FOLDER_NOT_FOUND',
      );
      await move(b.id, theirs.id, bob).expect(404);
    });

    it('moves subfolders and decks up to the parent on delete', async () => {
      const a = await folder({ title: 'A' });
      const b = await sub(a, 'B');
      const c = await sub(b, 'C');
      const inB = await deck({ folderId: b.id });
      await call(alice, 'delete', `/folders/${b.id}`).expect(204);
      expect(await parentOf(c.id)).toBe(a.id);
      const kept = await call(alice, 'get', `/decks/${inB.id}`).expect(200);
      expect(kept.body.folderId).toBe(a.id);

      // Deleting a top-level folder moves its content to the top level.
      await call(alice, 'delete', `/folders/${a.id}`).expect(204);
      expect(await parentOf(c.id)).toBeNull();
      const top = await call(alice, 'get', `/decks/${inB.id}`).expect(200);
      expect(top.body.folderId).toBeNull();
    });

    it('shares each subfolder by its own visibility', async () => {
      const top = await folder({ title: 'Top', visibility: 'PUBLIC' });
      const open = await sub(top, 'Open', { visibility: 'PUBLIC' });
      const hidden = await sub(top, 'Hidden');
      const inHidden = await sub(hidden, 'Inside hidden', {
        visibility: 'PUBLIC',
      });
      await addCards(
        (await deck({ folderId: open.id, visibility: 'PUBLIC' })).id,
        4,
      );
      await deck({ folderId: open.id }); // private
      await deck({ folderId: hidden.id, visibility: 'PUBLIC' });

      const seen = await call(bob, 'get', `/folders/${top.id}`).expect(200);
      expect(seen.body).toMatchObject({
        isOwner: false,
        childCount: 1,
        deckCount: 1,
        cardCount: 4,
        children: [{ id: open.id, deckCount: 1 }],
      });
      expect(seen.body.children).toHaveLength(1);
      await call(bob, 'get', `/folders/${hidden.id}`).expect(404);
      // A public folder inside a private one opens on its own, without the private ancestors.
      const lone = await call(bob, 'get', `/folders/${inHidden.id}`).expect(
        200,
      );
      expect(lone.body.breadcrumb).toEqual([]);
      const child = await call(bob, 'get', `/folders/${open.id}`).expect(200);
      expect(child.body.breadcrumb).toEqual([{ id: top.id, title: 'Top' }]);

      // The community lists the top of each public branch only.
      const listed = await call(bob, 'get', '/community/folders').expect(200);
      expect(titles(listed.body).sort()).toEqual(['Inside hidden', 'Top']);
      expect(listed.body.total).toBe(2);
      const searched = await call(
        bob,
        'get',
        '/community/folders?q=open',
      ).expect(200);
      expect(searched.body.total).toBe(0);
    });

    it('clones the whole visible tree, all private, at the top level', async () => {
      const top = await folder({ title: 'Top', visibility: 'PUBLIC' });
      const open = await sub(top, 'Open', { visibility: 'UNLISTED' });
      const deeper = await sub(open, 'Deeper', { visibility: 'PUBLIC' });
      const hidden = await sub(top, 'Hidden');
      await addCards(
        (await deck({ title: 'd', folderId: deeper.id, visibility: 'PUBLIC' }))
          .id,
        2,
      );
      await deck({ title: 'secret', folderId: deeper.id });
      await deck({ folderId: hidden.id, visibility: 'PUBLIC' });
      const into = await folder({ title: 'Mine' }, bob);

      const copy = await call(bob, 'post', `/folders/${top.id}/clone`).expect(
        201,
      );
      expect(copy.body).toMatchObject({
        title: 'Top',
        parentId: null,
        visibility: 'PRIVATE',
        isOwner: true,
        deckCount: 1,
        cardCount: 2,
        children: [{ title: 'Open', visibility: 'PRIVATE', childCount: 1 }],
      });
      const tree = await call(bob, 'get', '/folders/tree').expect(200);
      expect(tree.body.folders).toMatchObject([
        { id: into.id, children: [] },
        {
          id: copy.body.id,
          children: [
            {
              title: 'Open',
              children: [
                {
                  title: 'Deeper',
                  visibility: 'PRIVATE',
                  decks: [{ title: 'd', cardCount: 2, visibility: 'PRIVATE' }],
                },
              ],
            },
          ],
        },
      ]);
      expect(
        await t.prisma.folder.count({ where: { ownerId: bob.userId } }),
      ).toBe(4);

      // The owner copies everything, private parts included.
      const own = await call(alice, 'post', `/folders/${top.id}/clone`).expect(
        201,
      );
      expect(own.body).toMatchObject({ deckCount: 3, childCount: 2 });
    });

    it('counts every copied folder against the limit', async () => {
      const top = await folder({ title: 'Top', visibility: 'PUBLIC' });
      await sub(top, 'Child', { visibility: 'PUBLIC' });
      await t.prisma.folder.createMany({
        data: Array.from({ length: 199 }, (_, i) => ({
          ownerId: bob.userId,
          title: `f${i}`,
        })),
      });
      const res = await call(bob, 'post', `/folders/${top.id}/clone`).expect(
        422,
      );
      expect(res.body.code).toBe('FOLDER_LIMIT');
      expect(
        await t.prisma.folder.count({ where: { ownerId: bob.userId } }),
      ).toBe(199);
    });
  });

  describe('sharing', () => {
    const shared = async (visibility: string) => {
      const { id } = await folder({ visibility });
      await deck({ title: 'private', folderId: id });
      await deck({ title: 'link', folderId: id, visibility: 'UNLISTED' });
      await deck({ title: 'public', folderId: id, visibility: 'PUBLIC' });
      return id as string;
    };

    it('hides private folders completely', async () => {
      const id = await shared('PRIVATE');
      const attempts: [Method, string, object?][] = [
        ['get', `/folders/${id}`],
        ['patch', `/folders/${id}`, { title: 'x' }],
        ['delete', `/folders/${id}`],
        ['post', `/folders/${id}/clone`],
      ];
      for (const [method, path, body] of attempts) {
        const res = await call(bob, method, path, body).expect(404);
        expect(res.body.code).toBe('FOLDER_NOT_FOUND');
      }
    });

    it.each(['UNLISTED', 'PUBLIC'])(
      'shows a shared folder (%s) without its private decks',
      async (visibility) => {
        const id = await shared(visibility);
        const mine = await call(alice, 'get', `/folders/${id}`).expect(200);
        expect(mine.body).toMatchObject({ deckCount: 3, privateDeckCount: 1 });
        expect(mine.body.decks).toHaveLength(3);

        const theirs = await call(bob, 'get', `/folders/${id}`).expect(200);
        expect(theirs.body).toMatchObject({
          deckCount: 2,
          privateDeckCount: 0,
          isOwner: false,
        });
        const decks = theirs.body.decks as { title: string; folderId: null }[];
        expect(decks.map((d) => d.title).sort()).toEqual(['link', 'public']);
        expect(decks.every((d) => d.folderId === null)).toBe(true);
        expect(JSON.stringify(theirs.body)).not.toContain('@example.com');

        for (const [method, body] of [
          ['patch', { title: 'x' }],
          ['delete', undefined],
        ] as const) {
          const res = await call(bob, method, `/folders/${id}`, body).expect(
            403,
          );
          expect(res.body.code).toBe('FOLDER_FORBIDDEN');
        }
      },
    );

    it('changes the decks inside only when asked', async () => {
      const id = await shared('PRIVATE');
      const visibilities = async () =>
        (
          await t.prisma.deck.findMany({
            where: { folderId: id },
            orderBy: { title: 'asc' },
          })
        ).map((d) => d.visibility);
      await call(alice, 'patch', `/folders/${id}`, { visibility: 'PUBLIC' });
      expect(await visibilities()).toEqual(['UNLISTED', 'PRIVATE', 'PUBLIC']);
      await call(alice, 'patch', `/folders/${id}`, {
        applyToDecks: true,
      }).expect(200);
      expect(await visibilities()).toEqual(['PUBLIC', 'PUBLIC', 'PUBLIC']);
      const community = await call(bob, 'get', '/community/decks').expect(200);
      expect(
        community.body.items.every(
          (d: { publishedAt: string | null }) => d.publishedAt,
        ),
      ).toBe(true);
      await call(alice, 'patch', `/folders/${id}`, {
        visibility: 'PRIVATE',
        applyToDecks: true,
      }).expect(200);
      expect(await visibilities()).toEqual(['PRIVATE', 'PRIVATE', 'PRIVATE']);
    });

    it('clones a shared folder with the visible decks, all private', async () => {
      const id = await shared('UNLISTED');
      const source = await t.prisma.deck.findFirstOrThrow({
        where: { title: 'link' },
      });
      await call(alice, 'post', `/decks/${source.id}/cards`, {
        cards: [{ term: 'a', definition: 'A' }],
      }).expect(201);

      const copy = await call(bob, 'post', `/folders/${id}/clone`).expect(201);
      expect(copy.body).toMatchObject({
        title: 'IELTS',
        visibility: 'PRIVATE',
        isOwner: true,
        deckCount: 2,
        privateDeckCount: 2,
      });
      expect(copy.body.id).not.toBe(id);
      const link = copy.body.decks.find(
        (d: { title: string }) => d.title === 'link',
      );
      expect(link).toMatchObject({
        visibility: 'PRIVATE',
        cardCount: 1,
        folderId: copy.body.id,
      });
      await call(alice, 'get', `/decks/${link.id}`).expect(404);
      // Cloning your own folder copies the private decks too.
      const own = await call(alice, 'post', `/folders/${id}/clone`).expect(201);
      expect(own.body.deckCount).toBe(3);
    });
  });

  describe('community', () => {
    const list = async (query = '', user = bob) =>
      (await call(user, 'get', `/community/decks${query}`).expect(200)).body;

    it('lists only public decks, with the author and no email', async () => {
      await deck({ title: 'private' });
      await deck({ title: 'link', visibility: 'UNLISTED' });
      await deck({ title: 'public', visibility: 'PUBLIC' });
      await t.prisma.deck.create({
        data: {
          title: 'system',
          frontLang: 'en',
          backLang: 'vi',
          source: 'SYSTEM',
          visibility: 'PUBLIC',
        },
      });
      const body = await list();
      expect(body).toMatchObject({ page: 1, pageSize: 20, total: 1 });
      expect(body.items[0]).toMatchObject({
        title: 'public',
        isOwner: false,
        author: { id: alice.userId, displayName: 'Alice' },
        voteCount: 0,
        hasVoted: false,
        publishedAt: expect.any(String),
      });
      expect(JSON.stringify(body)).not.toContain('@example.com');
      expect((await list('', alice)).items[0].isOwner).toBe(true);
    });

    it('searches and sorts', async () => {
      const first = await deck({ title: 'Cooking', visibility: 'PUBLIC' });
      const second = await deck({ title: 'Travel' });
      await deck({
        title: 'Kanji 100%',
        description: 'du lịch Nhật',
        frontLang: 'ja',
        visibility: 'PUBLIC',
      });
      // Published last although created before "Kanji".
      await call(alice, 'patch', `/decks/${second.id}`, {
        visibility: 'PUBLIC',
      });
      await call(bob, 'put', `/decks/${first.id}/vote`).expect(200);

      expect(titles(await list('?sort=newest'))).toEqual([
        'Travel',
        'Kanji 100%',
        'Cooking',
      ]);
      expect(titles(await list())).toEqual(['Cooking', 'Travel', 'Kanji 100%']);
      expect(titles(await list('?q=DU%20L%E1%BB%8ACH'))).toEqual([
        'Kanji 100%',
      ]);
      expect(titles(await list('?q=%25'))).toEqual(['Kanji 100%']);
      expect(titles(await list('?frontLang=ja'))).toEqual(['Kanji 100%']);
      expect((await list('?pageSize=2&page=2')).items).toHaveLength(1);
      await call(bob, 'get', '/community/decks?sort=best').expect(400);
    });

    it('counts one vote per user', async () => {
      const { id } = await deck({ visibility: 'PUBLIC' });
      const carol = await loginAs(t, { sub: 'carol', email: 'c@example.com' });
      const votes = await Promise.all(
        Array.from({ length: 4 }, () => call(bob, 'put', `/decks/${id}/vote`)),
      );
      expect(votes.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      const second = await call(carol, 'put', `/decks/${id}/vote`).expect(200);
      expect(second.body).toEqual({ voteCount: 2, hasVoted: true });

      const detail = await call(bob, 'get', `/decks/${id}`).expect(200);
      expect(detail.body).toMatchObject({
        voteCount: 2,
        hasVoted: true,
        author: { displayName: 'Alice' },
      });
      for (let i = 0; i < 2; i++) {
        const res = await call(bob, 'delete', `/decks/${id}/vote`).expect(200);
        expect(res.body).toEqual({ voteCount: 1, hasVoted: false });
      }
    });

    it('refuses votes that make no sense', async () => {
      const mine = await deck({ visibility: 'PUBLIC' });
      const hidden = await deck();
      const link = await deck({ visibility: 'UNLISTED' });
      for (const [user, id, status, code] of [
        [alice, mine.id, 400, 'DECK_VOTE_OWN'],
        [bob, hidden.id, 404, 'DECK_NOT_FOUND'],
        [bob, link.id, 400, 'DECK_NOT_PUBLIC'],
      ] as const) {
        const res = await call(user, 'put', `/decks/${id}/vote`).expect(status);
        expect(res.body.code).toBe(code);
      }
    });

    it('lists public folders', async () => {
      const open = await folder({ title: 'Open', visibility: 'PUBLIC' });
      await deck({ folderId: open.id });
      await deck({ folderId: open.id, visibility: 'PUBLIC' });
      await folder({ title: 'Hidden' });
      await folder({ title: 'Link', visibility: 'UNLISTED' });
      const res = await call(bob, 'get', '/community/folders?q=OP').expect(200);
      expect(res.body).toMatchObject({
        total: 1,
        items: [{ title: 'Open', deckCount: 1, isOwner: false }],
      });
    });
  });

  describe('CSV export', () => {
    it('can be imported again unchanged, by anyone who can read the deck', async () => {
      const source = await deck({ visibility: 'UNLISTED' });
      const cards = [
        { term: '-ing', definition: 'đuôi "ing", hiện tại', note: '=ghi chú' },
        { term: 'b', definition: 'dòng 1\ndòng 2', phonetic: '/b/' },
      ];
      await call(alice, 'post', `/decks/${source.id}/cards`, { cards }).expect(
        201,
      );
      const csv = await call(bob, 'get', `/decks/${source.id}/export`).expect(
        200,
      );
      expect(csv.headers['content-type']).toBe('text/csv; charset=utf-8');

      const target = await deck({}, bob);
      const imported = await call(
        bob,
        'post',
        `/decks/${target.id}/cards/import`,
        { content: csv.text, hasHeader: true },
      ).expect(200);
      expect(imported.body.errors).toEqual([]);
      expect(imported.body.cards).toMatchObject(cards);
    });

    it('404s on a private deck of someone else', async () => {
      const { id } = await deck();
      const res = await call(bob, 'get', `/decks/${id}/export`).expect(404);
      expect(res.body.code).toBe('DECK_NOT_FOUND');
    });
  });
});
