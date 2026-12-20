import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import {
  canRead,
  DecksService,
  folderNotFound,
  toDeckDto,
} from '../decks/decks.service.js';
import { FoldersService } from '../folders/folders.service.js';
import type { Classroom, Deck, Prisma } from '../generated/prisma/client.js';
import { pathNotFound } from '../paths/paths.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicUserSelect, toPublicUser } from '../users/public-user.js';
import { ClassProgressService } from './class-progress.service.js';
import type {
  AssignmentDto,
  ClassDetailDto,
  ClassDto,
  ClassListDto,
  ClassProgressDto,
  ClassResourceDto,
  CopyResourceResultDto,
  CreateAssignmentDto,
  CreateResourceDto,
  CreateClassDto,
  JoinCodeDto,
  UpdateAssignmentDto,
  UpdateClassDto,
} from './dto/class.dto.js';
import { generateJoinCode, normalizeJoinCode } from './join-code.js';
import { toProgress } from './progress.js';

const MAX_OWNED_CLASSES = 20;
const MAX_MEMBERS = 50; // the owner included
const MAX_ASSIGNMENTS = 100;
const MAX_RESOURCES = 100;

const classInclude = {
  owner: { select: publicUserSelect },
  _count: { select: { members: true, assignments: true, resources: true } },
} satisfies Prisma.ClassroomInclude;

const assignmentInclude = {
  deck: true,
  path: true,
} satisfies Prisma.ClassAssignmentInclude;

const ASSIGNMENT_ORDER = [
  { dueAt: { sort: 'asc', nulls: 'last' } },
  { createdAt: 'asc' },
  { id: 'asc' },
] satisfies Prisma.ClassAssignmentOrderByWithRelationInput[];

const MEMBER_ORDER = [
  { joinedAt: 'asc' },
  { userId: 'asc' },
] satisfies Prisma.ClassMemberOrderByWithRelationInput[];

const resourceInclude = {
  deck: true,
  folder: { select: { title: true, ownerId: true } },
  path: { select: { slug: true, title: true } },
} satisfies Prisma.ClassResourceInclude;

type ResourceRow = Prisma.ClassResourceGetPayload<{
  include: typeof resourceInclude;
}>;

type ClassRow = Prisma.ClassroomGetPayload<{ include: typeof classInclude }>;
type AssignmentRow = Prisma.ClassAssignmentGetPayload<{
  include: typeof assignmentInclude;
}>;

@Injectable()
export class ClassesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly decks: DecksService,
    private readonly progress: ClassProgressService,
    private readonly folders: FoldersService,
  ) {}

  async list(user: AuthUser): Promise<ClassListDto> {
    const classes = await this.prisma.classroom.findMany({
      where: { members: { some: { userId: user.id } } },
      include: classInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return { items: classes.map((row) => toClassDto(row, user)) };
  }

  async create(user: AuthUser, dto: CreateClassDto): Promise<ClassDetailDto> {
    const { id } = await this.prisma.$transaction(async (tx) => {
      // Creating two classes at once must not get past the limit.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id}::uuid FOR NO KEY UPDATE`;
      const owned = await tx.classroom.count({ where: { ownerId: user.id } });
      if (owned >= MAX_OWNED_CLASSES) {
        throw new UnprocessableEntityException({
          code: 'CLASS_LIMIT',
          message: `At most ${MAX_OWNED_CLASSES} classes per owner`,
        });
      }
      return tx.classroom.create({
        data: {
          name: dto.name,
          description: dto.description,
          ownerId: user.id,
          joinCode: generateJoinCode(),
          members: { create: { userId: user.id } },
        },
      });
    });
    return this.get(user, id);
  }

  async join(user: AuthUser, input: string): Promise<ClassDetailDto> {
    const code = normalizeJoinCode(input);
    if (!code) throw codeInvalid();
    const classId = await this.prisma.$transaction(async (tx) => {
      // The lock serializes joins (for the member limit) and re-checks a code that is being replaced.
      const [found] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Classroom" WHERE "joinCode" = ${code} FOR NO KEY UPDATE`;
      if (!found) throw codeInvalid();
      const key = { classId: found.id, userId: user.id };
      const member = await tx.classMember.findUnique({
        where: { classId_userId: key },
      });
      if (member) return found.id;

      const count = await tx.classMember.count({
        where: { classId: found.id },
      });
      if (count >= MAX_MEMBERS) {
        throw new ConflictException({
          code: 'CLASS_FULL',
          message: `This class already has ${MAX_MEMBERS} people`,
        });
      }
      await tx.classMember.create({ data: key });
      return found.id;
    });
    return this.get(user, classId);
  }

  async get(user: AuthUser, id: string): Promise<ClassDetailDto> {
    const row = await this.prisma.classroom.findFirst({
      where: { id, members: { some: { userId: user.id } } },
      include: {
        ...classInclude,
        members: {
          include: { user: { select: publicUserSelect } },
          orderBy: MEMBER_ORDER,
        },
        assignments: { include: assignmentInclude, orderBy: ASSIGNMENT_ORDER },
        resources: {
          include: resourceInclude,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        },
      },
    });
    if (!row) throw classNotFound();

    const members = row.members.map((member) => ({
      user: toPublicUser(member.user),
      role:
        member.userId === row.ownerId
          ? ('OWNER' as const)
          : ('MEMBER' as const),
      joinedAt: member.joinedAt,
    }));
    return {
      ...toClassDto(row, user),
      members: [
        ...members.filter(({ role }) => role === 'OWNER'),
        ...members.filter(({ role }) => role === 'MEMBER'),
      ],
      assignments: await this.toAssignmentDtos(user, row.assignments),
      resources: await this.toResourceDtos(row.resources),
    };
  }

  /** The owner shares one of their folders or decks, or a deck of a learning path. */
  async addResource(
    user: AuthUser,
    id: string,
    dto: CreateResourceDto,
  ): Promise<ClassResourceDto> {
    await this.findOwned(user, id);
    const target = await this.findResourceTarget(user, dto);
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Classroom" WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
      const duplicate = await tx.classResource.count({
        where: target.folderId
          ? { classId: id, folderId: target.folderId }
          : { classId: id, deckId: target.deckId },
      });
      if (duplicate > 0) {
        throw new ConflictException({
          code: 'CLASS_RESOURCE_EXISTS',
          message: 'This folder or deck is already shared in the class',
        });
      }
      const count = await tx.classResource.count({ where: { classId: id } });
      if (count >= MAX_RESOURCES) {
        throw new UnprocessableEntityException({
          code: 'CLASS_RESOURCE_LIMIT',
          message: `At most ${MAX_RESOURCES} resources per class`,
        });
      }
      return tx.classResource.create({
        data: { classId: id, ...target, note: dto.note || null },
        include: resourceInclude,
      });
    });
    const [resource] = await this.toResourceDtos([created]);
    return resource;
  }

  async removeResource(
    user: AuthUser,
    id: string,
    resourceId: string,
  ): Promise<void> {
    await this.findOwned(user, id);
    const { count } = await this.prisma.classResource.deleteMany({
      where: { id: resourceId, classId: id },
    });
    if (count === 0) throw resourceNotFound();
  }

  /** Any member copies a resource into their own account, as a private deck or folder tree. */
  async copyResource(
    user: AuthUser,
    id: string,
    resourceId: string,
  ): Promise<CopyResourceResultDto> {
    await this.findJoined(user, id);
    const resource = await this.prisma.classResource.findFirst({
      where: { id: resourceId, classId: id },
      include: { deck: true },
    });
    if (!resource) throw resourceNotFound();
    if (resource.type === 'FOLDER') {
      const folder = await this.folders.cloneWhole(user, resource.folderId!);
      return { type: resource.type, deck: null, folder };
    }
    const copy = await this.prisma.$transaction((tx) =>
      this.decks.copy(tx, user, resource.deck!, null),
    );
    return { type: resource.type, deck: toDeckDto(copy, user), folder: null };
  }

  async update(
    user: AuthUser,
    id: string,
    dto: UpdateClassDto,
  ): Promise<ClassDetailDto> {
    await this.findOwned(user, id);
    await this.prisma.classroom.update({
      where: { id },
      data: { name: dto.name, description: dto.description },
    });
    return this.get(user, id);
  }

  /** Members and assignments cascade; decks and everyone's study progress stay. */
  async remove(user: AuthUser, id: string): Promise<void> {
    await this.findOwned(user, id);
    await this.prisma.classroom.delete({ where: { id } });
  }

  async renewCode(user: AuthUser, id: string): Promise<JoinCodeDto> {
    await this.findOwned(user, id);
    return this.prisma.classroom.update({
      where: { id },
      data: { joinCode: generateJoinCode() },
      select: { joinCode: true },
    });
  }

  async leave(user: AuthUser, id: string): Promise<void> {
    const { ownerId } = await this.findJoined(user, id);
    if (ownerId === user.id) throw ownerCannotLeave();
    await this.prisma.classMember.deleteMany({
      where: { classId: id, userId: user.id },
    });
  }

  async removeMember(
    user: AuthUser,
    id: string,
    userId: string,
  ): Promise<void> {
    await this.findOwned(user, id);
    if (userId === user.id) throw ownerCannotLeave();
    const { count } = await this.prisma.classMember.deleteMany({
      where: { classId: id, userId },
    });
    if (count === 0) {
      throw new NotFoundException({
        code: 'CLASS_MEMBER_NOT_FOUND',
        message: 'This person is not in the class',
      });
    }
  }

  async assign(
    user: AuthUser,
    id: string,
    dto: CreateAssignmentDto,
  ): Promise<AssignmentDto> {
    await this.findOwned(user, id);
    const target = await this.findTarget(user, dto);

    const created = await this.prisma.$transaction(async (tx) => {
      // Serializes assigning, for the limit and the duplicate check.
      await tx.$queryRaw`SELECT id FROM "Classroom" WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
      const duplicate = await tx.classAssignment.count({
        where: { classId: id, ...target },
      });
      if (duplicate > 0) {
        throw new ConflictException({
          code: 'CLASS_ALREADY_ASSIGNED',
          message: 'This deck or path is already assigned in the class',
        });
      }
      const count = await tx.classAssignment.count({ where: { classId: id } });
      if (count >= MAX_ASSIGNMENTS) {
        throw new UnprocessableEntityException({
          code: 'CLASS_ASSIGNMENT_LIMIT',
          message: `At most ${MAX_ASSIGNMENTS} assignments per class`,
        });
      }
      return tx.classAssignment.create({
        data: {
          classId: id,
          ...target,
          note: dto.note,
          dueAt: toDate(dto.dueAt),
        },
        include: assignmentInclude,
      });
    });
    return this.toAssignmentDto(user, created);
  }

  async updateAssignment(
    user: AuthUser,
    id: string,
    assignmentId: string,
    dto: UpdateAssignmentDto,
  ): Promise<AssignmentDto> {
    await this.findOwned(user, id);
    await this.checkAssignment(id, assignmentId);
    const updated = await this.prisma.classAssignment.update({
      where: { id: assignmentId },
      data: { note: dto.note, dueAt: toDate(dto.dueAt) },
      include: assignmentInclude,
    });
    return this.toAssignmentDto(user, updated);
  }

  async removeAssignment(
    user: AuthUser,
    id: string,
    assignmentId: string,
  ): Promise<void> {
    await this.findOwned(user, id);
    await this.checkAssignment(id, assignmentId);
    await this.prisma.classAssignment.delete({ where: { id: assignmentId } });
  }

  /** Everyone's progress, for the owner only. */
  async classProgress(user: AuthUser, id: string): Promise<ClassProgressDto> {
    await this.findOwned(user, id);
    const [assignments, members] = await Promise.all([
      this.prisma.classAssignment.findMany({
        where: { classId: id },
        include: assignmentInclude,
        orderBy: ASSIGNMENT_ORDER,
      }),
      this.prisma.classMember.findMany({
        where: { classId: id, userId: { not: user.id } },
        include: { user: { select: publicUserSelect } },
        orderBy: MEMBER_ORDER,
      }),
    ]);
    const available = assignments.filter(isAvailable);
    const countsOf = await this.progress.counts(
      available.map((assignment) => assignment.id),
      members.map(({ userId }) => userId),
    );
    const now = new Date();
    return {
      assignments: await this.toAssignmentDtos(user, assignments),
      members: members.map((member) => ({
        user: toPublicUser(member.user),
        progress: available.map((assignment) => ({
          assignmentId: assignment.id,
          ...toProgress(
            countsOf(assignment.id, member.userId),
            assignment.dueAt,
            now,
          ),
        })),
      })),
    };
  }

  /** 404 unless the caller is in the class, so outsiders can't tell whether it exists. */
  private async findJoined(user: AuthUser, id: string): Promise<Classroom> {
    const classroom = await this.prisma.classroom.findFirst({
      where: { id, members: { some: { userId: user.id } } },
    });
    if (!classroom) throw classNotFound();
    return classroom;
  }

  /** Like findJoined, plus 403 for members who don't own the class. */
  private async findOwned(user: AuthUser, id: string): Promise<Classroom> {
    const classroom = await this.findJoined(user, id);
    if (classroom.ownerId !== user.id) {
      throw new ForbiddenException({
        code: 'CLASS_FORBIDDEN',
        message: 'Only the owner of the class can do this',
      });
    }
    return classroom;
  }

  /** The assignment must belong to this class, not just exist. */
  private async checkAssignment(classId: string, id: string): Promise<void> {
    const count = await this.prisma.classAssignment.count({
      where: { id, classId },
    });
    if (count === 0) {
      throw new NotFoundException({
        code: 'CLASS_ASSIGNMENT_NOT_FOUND',
        message: 'Assignment not found in this class',
      });
    }
  }

  private async findTarget(
    user: AuthUser,
    { deckId, pathId }: CreateAssignmentDto,
  ): Promise<{ deckId: string } | { pathId: string }> {
    if (deckId && !pathId) {
      const deck = await this.decks.findReadable(user, deckId);
      if (!isShared(deck)) {
        throw new BadRequestException({
          code: 'CLASS_DECK_PRIVATE',
          message: 'Share the deck (unlisted or public) before assigning it',
        });
      }
      return { deckId };
    }
    if (pathId && !deckId) {
      const path = await this.prisma.learningPath.findFirst({
        where: { id: pathId, isSystem: true },
        select: { id: true },
      });
      if (!path) throw pathNotFound();
      return { pathId };
    }
    throw new BadRequestException({
      code: 'CLASS_ASSIGNMENT_TARGET',
      message: 'Send exactly one of deckId and pathId',
    });
  }

  private async findResourceTarget(
    user: AuthUser,
    { folderId, deckId, pathDeckId, pathSlug }: CreateResourceDto,
  ): Promise<{
    type: 'FOLDER' | 'DECK' | 'PATH_DECK';
    folderId?: string;
    deckId?: string;
    pathId?: string;
  }> {
    const sent = [folderId, deckId, pathDeckId].filter(Boolean).length;
    if (sent !== 1 || (pathDeckId && !pathSlug)) {
      throw new BadRequestException({
        code: 'CLASS_RESOURCE_TARGET',
        message:
          'Send exactly one of folderId, deckId and pathDeckId (with pathSlug)',
      });
    }
    if (folderId) {
      const found = await this.prisma.folder.count({
        where: { id: folderId, ownerId: user.id },
      });
      if (!found) throw folderNotFound();
      return { type: 'FOLDER', folderId };
    }
    if (deckId) {
      const found = await this.prisma.deck.count({
        where: { id: deckId, ownerId: user.id },
      });
      if (!found) throw deckNotFound();
      return { type: 'DECK', deckId };
    }
    const path = await this.prisma.learningPath.findFirst({
      where: { slug: pathSlug, isSystem: true },
      select: { id: true, items: { where: { deckId: pathDeckId } } },
    });
    if (!path) throw pathNotFound();
    if (path.items.length === 0) throw deckNotFound();
    return { type: 'PATH_DECK', deckId: pathDeckId, pathId: path.id };
  }

  private async toResourceDtos(
    resources: ResourceRow[],
  ): Promise<ClassResourceDto[]> {
    const owners = [
      ...new Set(
        resources.flatMap(({ folder }) => (folder ? [folder.ownerId] : [])),
      ),
    ];
    const forest = owners.length ? await this.folders.forest(owners) : null;
    return resources.map((resource) => {
      const { deck, folder, path } = resource;
      const stats =
        folder && forest
          ? forest.stats(resource.folderId!, folder.ownerId)
          : { deckCount: 1, cardCount: deck?.cardCount ?? 0 };
      return {
        id: resource.id,
        type: resource.type,
        title: folder?.title ?? deck?.title ?? '',
        icon: deck?.icon ?? null,
        folderId: resource.folderId,
        deckId: resource.deckId,
        pathSlug: path?.slug ?? null,
        pathTitle: path?.title ?? null,
        deckCount: stats.deckCount,
        cardCount: stats.cardCount,
        note: resource.note,
        createdAt: resource.createdAt,
      };
    });
  }

  private async toAssignmentDto(
    user: AuthUser,
    assignment: AssignmentRow,
  ): Promise<AssignmentDto> {
    const [dto] = await this.toAssignmentDtos(user, [assignment]);
    return dto;
  }

  private async toAssignmentDtos(
    user: AuthUser,
    assignments: AssignmentRow[],
  ): Promise<AssignmentDto[]> {
    const countsOf = await this.progress.counts(
      assignments.filter(isAvailable).map(({ id }) => id),
      [user.id],
    );
    const now = new Date();
    return assignments.map((assignment) => {
      const { deck, path } = assignment;
      // The owner of a deck made private again still sees which one it is, to be able to share it.
      const visibleDeck = deck && canRead(user, deck) ? deck : null;
      const available = isAvailable(assignment);
      return {
        id: assignment.id,
        type: path ? 'PATH' : 'DECK',
        deckId: visibleDeck?.id ?? null,
        pathId: path?.id ?? null,
        pathSlug: path?.slug ?? null,
        title: path?.title ?? visibleDeck?.title ?? null,
        deckIcon: visibleDeck?.icon ?? null,
        isAvailable: available,
        note: assignment.note,
        dueAt: assignment.dueAt,
        createdAt: assignment.createdAt,
        myProgress: available
          ? toProgress(countsOf(assignment.id, user.id), assignment.dueAt, now)
          : null,
      };
    });
  }
}

/** Readable by everyone, not just by its owner. */
function isShared(deck: Deck): boolean {
  return deck.source === 'SYSTEM' || deck.visibility !== 'PRIVATE';
}

/** Whether the class as a whole can study it; the same answer for every member. */
function isAvailable({ deck }: AssignmentRow): boolean {
  return deck === null || isShared(deck);
}

/** Keeps undefined (leave as is) apart from null (clear). */
function toDate(value: string | null | undefined): Date | null | undefined {
  return value ? new Date(value) : (value as null | undefined);
}

function classNotFound() {
  return new NotFoundException({
    code: 'CLASS_NOT_FOUND',
    message: 'Class not found',
  });
}

function resourceNotFound() {
  return new NotFoundException({
    code: 'CLASS_RESOURCE_NOT_FOUND',
    message: 'Resource not found in this class',
  });
}

function deckNotFound() {
  return new NotFoundException({
    code: 'DECK_NOT_FOUND',
    message: 'Deck not found',
  });
}

function codeInvalid() {
  return new NotFoundException({
    code: 'CLASS_CODE_INVALID',
    message: 'No class uses this code',
  });
}

function ownerCannotLeave() {
  return new ConflictException({
    code: 'CLASS_OWNER_CANNOT_LEAVE',
    message: 'The owner cannot leave the class; delete it instead',
  });
}

function toClassDto(row: ClassRow, user: AuthUser): ClassDto {
  const isOwner = row.ownerId === user.id;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    owner: toPublicUser(row.owner),
    isOwner,
    memberCount: row._count.members,
    assignmentCount: row._count.assignments,
    resourceCount: row._count.resources,
    joinCode: isOwner ? row.joinCode : null,
    createdAt: row.createdAt,
  };
}
