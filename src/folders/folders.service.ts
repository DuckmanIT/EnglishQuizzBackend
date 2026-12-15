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
import type { Folder, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicUserSelect, toPublicUser } from '../users/public-user.js';
import type {
  CreateFolderDto,
  FolderDetailDto,
  FolderDto,
  FolderListDto,
  UpdateFolderDto,
} from './dto/folder.dto.js';

const MAX_FOLDERS = 200;

/** Decks others can see inside a shared folder. Sharing the folder does not share private decks. */
const SHARED_DECK = {
  visibility: { not: 'PRIVATE' },
} satisfies Prisma.DeckWhereInput;

export const sharedFolderInclude = {
  owner: { select: publicUserSelect },
  _count: { select: { decks: { where: SHARED_DECK } } },
} satisfies Prisma.FolderInclude;

const ownFolderInclude = {
  owner: { select: publicUserSelect },
  _count: { select: { decks: true } },
} satisfies Prisma.FolderInclude;

type FolderRow = Prisma.FolderGetPayload<{ include: typeof ownFolderInclude }>;

@Injectable()
export class FoldersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly decks: DecksService,
  ) {}

  async list(user: AuthUser): Promise<FolderListDto> {
    const folders = await this.prisma.folder.findMany({
      where: { ownerId: user.id },
      include: ownFolderInclude,
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
    });
    return { items: folders.map((folder) => toFolderDto(folder, user)) };
  }

  async create(user: AuthUser, dto: CreateFolderDto): Promise<FolderDto> {
    await this.checkLimit(user);
    const folder = await this.prisma.folder.create({
      data: { ...dto, ownerId: user.id },
      include: ownFolderInclude,
    });
    return toFolderDto(folder, user);
  }

  async get(user: AuthUser, id: string): Promise<FolderDetailDto> {
    const { ownerId } = await this.findReadable(user, id);
    const isOwner = ownerId === user.id;
    const { decks, ...folder } = await this.prisma.folder.findUniqueOrThrow({
      where: { id },
      include: {
        ...(isOwner ? ownFolderInclude : sharedFolderInclude),
        decks: {
          where: isOwner ? {} : SHARED_DECK,
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        },
      },
    });
    return {
      ...toFolderDto(folder, user),
      decks: decks.map((deck) => toDeckDto(deck, user)),
      privateDeckCount: decks.filter((deck) => deck.visibility === 'PRIVATE')
        .length,
    };
  }

  async update(
    user: AuthUser,
    id: string,
    { applyToDecks, ...data }: UpdateFolderDto,
  ): Promise<FolderDto> {
    await this.findEditable(user, id);
    const folder = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.folder.update({
        where: { id },
        data,
        include: ownFolderInclude,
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
      return updated;
    });
    return toFolderDto(folder, user);
  }

  /** The decks stay; the foreign key moves them out of the folder. */
  async remove(user: AuthUser, id: string): Promise<void> {
    await this.findEditable(user, id);
    await this.prisma.folder.delete({ where: { id } });
  }

  /** Copies a readable folder and the decks the caller can see in it, all private. */
  async clone(user: AuthUser, id: string): Promise<FolderDetailDto> {
    const source = await this.findReadable(user, id);
    await this.checkLimit(user);
    const decks = await this.prisma.deck.findMany({
      where: {
        folderId: id,
        ...(source.ownerId === user.id ? {} : SHARED_DECK),
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }], // keeps the order of the copies
    });
    const copyId = await this.prisma.$transaction(
      async (tx) => {
        const copy = await tx.folder.create({
          data: {
            ownerId: user.id,
            title: source.title,
            description: source.description,
          },
        });
        for (const deck of decks) {
          await this.decks.copy(tx, user, deck, copy.id);
        }
        return copy.id;
      },
      { timeout: 60_000 },
    );
    return this.get(user, copyId);
  }

  private async findReadable(user: AuthUser, id: string): Promise<Folder> {
    const folder = await this.prisma.folder.findUnique({ where: { id } });
    if (
      !folder ||
      (folder.ownerId !== user.id && folder.visibility === 'PRIVATE')
    ) {
      throw folderNotFound();
    }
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

  private async checkLimit(user: AuthUser): Promise<void> {
    const count = await this.prisma.folder.count({
      where: { ownerId: user.id },
    });
    if (count >= MAX_FOLDERS) {
      throw new UnprocessableEntityException({
        code: 'FOLDER_LIMIT',
        message: `At most ${MAX_FOLDERS} folders per user`,
      });
    }
  }
}

export function toFolderDto(folder: FolderRow, user: AuthUser): FolderDto {
  return {
    id: folder.id,
    title: folder.title,
    description: folder.description,
    visibility: folder.visibility,
    deckCount: folder._count.decks,
    isOwner: folder.ownerId === user.id,
    author: toPublicUser(folder.owner),
    createdAt: folder.createdAt,
    updatedAt: folder.updatedAt,
  };
}
