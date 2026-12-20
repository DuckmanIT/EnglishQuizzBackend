import {
  ForbiddenException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import {
  DecksService,
  folderNotFound,
  toDeckDto,
} from '../decks/decks.service.js';
import type { Deck, Folder, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicUserSelect, toPublicUser } from '../users/public-user.js';
import type {
  CreateFolderDto,
  FolderCrumbDto,
  FolderDetailDto,
  FolderDto,
  FolderListDto,
  FolderTreeDto,
  FolderTreeNodeDto,
  UpdateFolderDto,
} from './dto/folder.dto.js';
import {
  byTitle,
  canSee,
  FolderForest,
  MAX_FOLDER_DEPTH,
  type FolderStats,
} from './folder-tree.js';

const MAX_FOLDERS = 200;

/** Decks others can see inside a shared folder. Sharing the folder does not share private decks. */
const SHARED_DECK = {
  visibility: { not: 'PRIVATE' },
} satisfies Prisma.DeckWhereInput;

export const folderInclude = {
  owner: { select: publicUserSelect },
} satisfies Prisma.FolderInclude;

type FolderRow = Prisma.FolderGetPayload<{ include: typeof folderInclude }>;

@Injectable()
export class FoldersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly decks: DecksService,
  ) {}

  /** Every folder of the caller, at every level. */
  async list(user: AuthUser): Promise<FolderListDto> {
    const [folders, forest] = await Promise.all([
      this.prisma.folder.findMany({
        where: { ownerId: user.id },
        include: folderInclude,
        orderBy: [{ title: 'asc' }, { id: 'asc' }],
      }),
      this.forest([user.id]),
    ]);
    return {
      items: folders.map((folder) =>
        toFolderDto(folder, user, forest.stats(folder.id, user.id)),
      ),
    };
  }

  /** The caller's folders as a tree, with the decks in each and those in no folder. */
  async tree(user: AuthUser): Promise<FolderTreeDto> {
    const [folders, decks, forest] = await Promise.all([
      this.prisma.folder.findMany({
        where: { ownerId: user.id },
        include: folderInclude,
      }),
      this.prisma.deck.findMany({ where: { ownerId: user.id } }),
      this.forest([user.id]),
    ]);
    const decksIn = new Map<string | null, Deck[]>();
    for (const deck of decks) {
      const key =
        deck.folderId && forest.get(deck.folderId) ? deck.folderId : null;
      decksIn.set(key, [...(decksIn.get(key) ?? []), deck]);
    }
    const childrenOf = new Map<string | null, FolderRow[]>();
    for (const folder of folders) {
      const key =
        folder.parentId && forest.get(folder.parentId) ? folder.parentId : null;
      childrenOf.set(key, [...(childrenOf.get(key) ?? []), folder]);
    }
    const deckDtos = (key: string | null) =>
      (decksIn.get(key) ?? [])
        .sort(byTitle)
        .map((deck) => toDeckDto(deck, user));
    const node = (folder: FolderRow, seen: Set<string>): FolderTreeNodeDto => ({
      ...toFolderDto(folder, user, forest.stats(folder.id, user.id)),
      children: (childrenOf.get(folder.id) ?? [])
        .filter((child) => !seen.has(child.id))
        .sort(byTitle)
        .map((child) => node(child, new Set(seen).add(child.id))),
      decks: deckDtos(folder.id),
    });
    return {
      folders: (childrenOf.get(null) ?? [])
        .sort(byTitle)
        .map((folder) => node(folder, new Set([folder.id]))),
      decks: deckDtos(null),
    };
  }

  async create(
    user: AuthUser,
    { parentId, ...data }: CreateFolderDto,
  ): Promise<FolderDto> {
    const id = await this.prisma.$transaction(async (tx) => {
      await lockOwner(tx, user.id);
      await this.checkLimit(tx, user, 1);
      if (parentId) {
        const forest = await this.forest([user.id], tx);
        const parent = forest.get(parentId);
        if (!parent) throw folderNotFound();
        if (forest.depth(parentId) >= MAX_FOLDER_DEPTH) throw tooDeep();
      }
      const folder = await tx.folder.create({
        data: { ...data, parentId: parentId ?? null, ownerId: user.id },
      });
      return folder.id;
    });
    return this.dto(user, id);
  }

  async get(user: AuthUser, id: string): Promise<FolderDetailDto> {
    const source = await this.findReadable(user, id);
    const isOwner = source.ownerId === user.id;
    const forest = await this.forest([source.ownerId]);
    const childIds = forest.visibleChildren(id, user.id).map(({ id }) => id);
    const [{ decks, ...folder }, children, ancestors] = await Promise.all([
      this.prisma.folder.findUniqueOrThrow({
        where: { id },
        include: {
          ...folderInclude,
          decks: {
            where: isOwner ? {} : SHARED_DECK,
            orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          },
        },
      }),
      this.prisma.folder.findMany({
        where: { id: { in: childIds } },
        include: folderInclude,
      }),
      this.prisma.folder.findMany({
        where: { id: { in: forest.ancestors(id).map(({ id }) => id) } },
        select: { id: true, title: true },
      }),
    ]);
    return {
      ...toFolderDto(folder, user, forest.stats(id, user.id)),
      decks: decks.map((deck) => toDeckDto(deck, user)),
      privateDeckCount: decks.filter((deck) => deck.visibility === 'PRIVATE')
        .length,
      children: children
        .sort(byTitle)
        .map((child) =>
          toFolderDto(child, user, forest.stats(child.id, user.id)),
        ),
      breadcrumb: breadcrumb(forest, id, user.id, ancestors),
    };
  }

  async update(
    user: AuthUser,
    id: string,
    { applyToDecks, parentId, ...data }: UpdateFolderDto,
  ): Promise<FolderDto> {
    await this.findEditable(user, id);
    await this.prisma.$transaction(async (tx) => {
      if (parentId !== undefined) {
        await lockOwner(tx, user.id);
        await this.checkMove(tx, user, id, parentId);
      }
      const updated = await tx.folder.update({
        where: { id },
        data: {
          ...data,
          ...(parentId !== undefined ? { parentId } : {}),
        },
      });
      if (applyToDecks) {
        const { visibility } = updated;
        await tx.deck.updateMany({
          where: { folderId: id, visibility: { not: visibility } },
          data: {
            visibility,
            publishedAt: visibility === 'PUBLIC' ? new Date() : undefined,
          },
        });
      }
    });
    return this.dto(user, id);
  }

  /** Subfolders and decks move up to the parent (or to the top level); nothing else is deleted. */
  async remove(user: AuthUser, id: string): Promise<void> {
    await this.findEditable(user, id);
    await this.prisma.$transaction(async (tx) => {
      await lockOwner(tx, user.id);
      const folder = await tx.folder.findUnique({ where: { id } });
      if (!folder) return; // deleted meanwhile
      await tx.folder.updateMany({
        where: { parentId: id },
        data: { parentId: folder.parentId },
      });
      await tx.deck.updateMany({
        where: { folderId: id },
        data: { folderId: folder.parentId },
      });
      await tx.folder.delete({ where: { id } });
    });
  }

  /**
   * Copies a readable folder with every subfolder the caller can see and the decks the caller can
   * see in each, all private, keeping the tree. The copy lands at the caller's top level.
   */
  async clone(user: AuthUser, id: string): Promise<FolderDetailDto> {
    const source = await this.findReadable(user, id);
    return this.copyTree(user, source, user.id);
  }

  /**
   * Copies a folder as its owner sees it, private subfolders and decks included: for a class
   * resource the owner chose to share. The caller must have checked access already.
   */
  async cloneWhole(user: AuthUser, id: string): Promise<FolderDetailDto> {
    const source = await this.prisma.folder.findUnique({ where: { id } });
    if (!source) throw folderNotFound();
    return this.copyTree(user, source, source.ownerId);
  }

  /** Copies what viewerId may see of the folder's tree to the caller's top level. */
  private async copyTree(
    user: AuthUser,
    source: Folder,
    viewerId: string,
  ): Promise<FolderDetailDto> {
    const id = source.id;
    const forest = await this.forest([source.ownerId]);
    const subtree = forest.visibleSubtree(id, viewerId);
    const ids = subtree.map(({ id }) => id);
    const [folders, decks] = await Promise.all([
      this.prisma.folder.findMany({ where: { id: { in: ids } } }),
      this.prisma.deck.findMany({
        where: {
          folderId: { in: ids },
          ...(source.ownerId === viewerId ? {} : SHARED_DECK),
        },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }], // keeps the order of the copies
      }),
    ]);
    const rows = new Map(folders.map((folder) => [folder.id, folder]));
    const copyId = await this.prisma.$transaction(
      async (tx) => {
        await lockOwner(tx, user.id);
        await this.checkLimit(tx, user, subtree.length);
        const copies = new Map<string, string>();
        for (const { id: sourceId, parentId } of subtree) {
          const row = rows.get(sourceId);
          if (!row) continue; // deleted meanwhile
          const copy = await tx.folder.create({
            data: {
              ownerId: user.id,
              parentId:
                sourceId === id ? null : (copies.get(parentId!) ?? null),
              title: row.title,
              description: row.description,
            },
          });
          copies.set(sourceId, copy.id);
        }
        for (const deck of decks) {
          await this.decks.copy(
            tx,
            user,
            deck,
            copies.get(deck.folderId!) ?? null,
          );
        }
        return copies.get(id)!;
      },
      { timeout: 60_000 },
    );
    return this.get(user, copyId);
  }

  /** The folders of these owners with the decks in them. */
  async forest(
    ownerIds: string[],
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<FolderForest> {
    const [folders, decks] = await Promise.all([
      db.folder.findMany({
        where: { ownerId: { in: ownerIds } },
        select: { id: true, parentId: true, ownerId: true, visibility: true },
      }),
      db.deck.findMany({
        where: { folder: { ownerId: { in: ownerIds } } },
        select: { folderId: true, visibility: true, cardCount: true },
      }),
    ]);
    return new FolderForest(folders, decks);
  }

  private async dto(user: AuthUser, id: string): Promise<FolderDto> {
    const [folder, forest] = await Promise.all([
      this.prisma.folder.findUniqueOrThrow({
        where: { id },
        include: folderInclude,
      }),
      this.forest([user.id]),
    ]);
    return toFolderDto(folder, user, forest.stats(id, user.id));
  }

  private async checkMove(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    id: string,
    parentId: string | null,
  ): Promise<void> {
    if (!parentId) return; // the top level always fits
    const forest = await this.forest([user.id], tx);
    if (parentId === id || forest.descendantIds(id).has(parentId)) {
      throw new UnprocessableEntityException({
        code: 'FOLDER_CYCLE',
        message:
          'A folder cannot be moved into itself or one of its subfolders',
      });
    }
    if (!forest.get(parentId)) throw folderNotFound();
    if (forest.depth(parentId) + forest.height(id) > MAX_FOLDER_DEPTH) {
      throw tooDeep();
    }
  }

  private async findReadable(user: AuthUser, id: string): Promise<Folder> {
    const folder = await this.prisma.folder.findUnique({ where: { id } });
    if (!folder || !canSee(user.id, folder)) throw folderNotFound();
    return folder;
  }

  private async findEditable(user: AuthUser, id: string): Promise<void> {
    const folder = await this.findReadable(user, id);
    if (folder.ownerId !== user.id) {
      throw new ForbiddenException({
        code: 'FOLDER_FORBIDDEN',
        message: 'Only the owner can change this folder',
      });
    }
  }

  private async checkLimit(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    adding: number,
  ): Promise<void> {
    const count = await tx.folder.count({ where: { ownerId: user.id } });
    if (count + adding > MAX_FOLDERS) {
      throw new UnprocessableEntityException({
        code: 'FOLDER_LIMIT',
        message: `At most ${MAX_FOLDERS} folders per user`,
      });
    }
  }
}

/** Serializes the changes to one user's folder tree, so two moves cannot build a cycle. */
async function lockOwner(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
}

function tooDeep() {
  return new UnprocessableEntityException({
    code: 'FOLDER_TOO_DEEP',
    message: `Folders can be nested at most ${MAX_FOLDER_DEPTH} levels deep`,
  });
}

/** Ancestors the viewer can open: all for the owner, else the unbroken non-private chain above. */
function breadcrumb(
  forest: FolderForest,
  id: string,
  viewerId: string,
  titles: { id: string; title: string }[],
): FolderCrumbDto[] {
  const titleOf = new Map(titles.map((row) => [row.id, row.title]));
  const crumbs: FolderCrumbDto[] = [];
  for (const ancestor of forest.ancestors(id).reverse()) {
    const title = titleOf.get(ancestor.id);
    if (!canSee(viewerId, ancestor) || title === undefined) break;
    crumbs.unshift({ id: ancestor.id, title });
  }
  return crumbs;
}

export function toFolderDto(
  folder: FolderRow,
  user: AuthUser,
  stats: FolderStats,
): FolderDto {
  return {
    id: folder.id,
    parentId: folder.parentId,
    title: folder.title,
    description: folder.description,
    visibility: folder.visibility,
    ...stats,
    isOwner: folder.ownerId === user.id,
    author: toPublicUser(folder.owner),
    createdAt: folder.createdAt,
    updatedAt: folder.updatedAt,
  };
}
