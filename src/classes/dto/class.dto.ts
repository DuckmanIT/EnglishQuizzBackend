import {
  ApiProperty,
  ApiPropertyOptional,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { trim } from '../../common/validation.js';
import { DeckDto } from '../../decks/dto/deck.dto.js';
import { FolderDetailDto } from '../../folders/dto/folder.dto.js';
import { ClassResourceType } from '../../generated/prisma/enums.js';
import { PublicUserDto } from '../../users/public-user.js';

/** A full ISO 8601 instant; without a time zone the deadline would depend on the server's clock. */
const INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

const ASSIGNMENT_TYPES = ['DECK', 'PATH'] as const;
const CLASS_ROLES = ['OWNER', 'MEMBER'] as const;

export class CreateClassDto {
  @ApiProperty({ minLength: 1, maxLength: 80, example: 'IELTS cuối tuần' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name: string;

  @ApiPropertyOptional({ type: String, maxLength: 500, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string | null;
}

export class UpdateClassDto extends PartialType(CreateClassDto, {
  skipNullProperties: false,
}) {}

export class JoinClassDto {
  @ApiProperty({
    maxLength: 50,
    example: 'ABCD-2345',
    description: 'Case, spaces and hyphens are ignored',
  })
  @IsString()
  @MaxLength(50)
  code: string;
}

export class CreateAssignmentDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Send exactly one of deckId and pathId',
  })
  @IsOptional()
  @IsUUID()
  deckId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  pathId?: string;

  @ApiPropertyOptional({ type: String, maxLength: 500, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string | null;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Must include a time zone',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(INSTANT, { message: 'dueAt must be a date-time with a time zone' })
  dueAt?: string | null;
}

export class UpdateAssignmentDto extends PickType(CreateAssignmentDto, [
  'note',
  'dueAt',
] as const) {}

export class ClassDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  @ApiProperty({ type: PublicUserDto })
  owner: PublicUserDto;

  @ApiProperty()
  isOwner: boolean;

  @ApiProperty({ description: 'Includes the owner' })
  memberCount: number;

  @ApiProperty()
  assignmentCount: number;

  @ApiProperty({ description: 'Shared folders and decks (resources)' })
  resourceCount: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: '8 characters; null unless the caller owns the class',
  })
  joinCode: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

export class ClassListDto {
  @ApiProperty({ type: [ClassDto] })
  items: ClassDto[];
}

export class ClassMemberDto {
  @ApiProperty({ type: PublicUserDto })
  user: PublicUserDto;

  @ApiProperty({ enum: CLASS_ROLES, enumName: 'ClassRole' })
  role: (typeof CLASS_ROLES)[number];

  @ApiProperty({ type: String, format: 'date-time' })
  joinedAt: Date;
}

export class AssignmentProgressDto {
  @ApiProperty()
  cardCount: number;

  @ApiProperty({ description: 'Cards studied at least once' })
  studiedCount: number;

  @ApiProperty({ description: 'Cards with a review interval of 21+ days' })
  masteredCount: number;

  @ApiProperty({ description: 'studiedCount / cardCount, rounded down' })
  progressPercent: number;

  @ApiProperty({ description: 'Every card studied at least once' })
  isCompleted: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the last card was studied for the first time',
  })
  completedAt: Date | null;

  @ApiProperty({
    description: 'Completed after the deadline, or overdue and not completed',
  })
  isLate: boolean;
}

export class AssignmentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ASSIGNMENT_TYPES, enumName: 'AssignmentType' })
  type: (typeof ASSIGNMENT_TYPES)[number];

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'null for a path, or when the caller can no longer see it',
  })
  deckId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  pathId: string | null;

  @ApiProperty({ type: String, nullable: true })
  pathSlug: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'null when the caller can no longer see the deck',
  })
  title: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The deck's icon (DeckIcon); null for a path or the default book",
  })
  deckIcon: string | null;

  @ApiProperty({
    description: 'False once the deck is private: the class cannot study it',
  })
  isAvailable: boolean;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  dueAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({
    type: AssignmentProgressDto,
    nullable: true,
    description: "The caller's progress; null when isAvailable is false",
  })
  myProgress: AssignmentProgressDto | null;
}

export class CreateResourceDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'One of my folders (with everything below it). Send exactly one of folderId, deckId, pathDeckId',
  })
  @IsOptional()
  @IsUUID()
  folderId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'One of my decks' })
  @IsOptional()
  @IsUUID()
  deckId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'A deck of the learning path pathSlug',
  })
  @IsOptional()
  @IsUUID()
  pathDeckId?: string;

  @ApiPropertyOptional({ description: 'Required with pathDeckId' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  pathSlug?: string;

  @ApiPropertyOptional({ type: String, maxLength: 500, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class ClassResourceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ClassResourceType, enumName: 'ClassResourceType' })
  type: ClassResourceType;

  @ApiProperty()
  title: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Deck icon (DeckIcon); null for a folder or the default book',
  })
  icon: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  folderId: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  deckId: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'PATH_DECK only' })
  pathSlug: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'PATH_DECK only' })
  pathTitle: string | null;

  @ApiProperty({
    description: 'FOLDER: decks in it and in every subfolder; otherwise 1',
  })
  deckCount: number;

  @ApiProperty()
  cardCount: number;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}

export class CopyResourceResultDto {
  @ApiProperty({ enum: ClassResourceType, enumName: 'ClassResourceType' })
  type: ClassResourceType;

  @ApiProperty({
    type: DeckDto,
    nullable: true,
    description: 'The new private deck (DECK, PATH_DECK)',
  })
  deck: DeckDto | null;

  @ApiProperty({
    type: FolderDetailDto,
    nullable: true,
    description: 'The new private folder, at my top level (FOLDER)',
  })
  folder: FolderDetailDto | null;
}

export class ClassDetailDto extends ClassDto {
  @ApiProperty({
    type: [ClassResourceDto],
    description: 'Newest first',
  })
  resources: ClassResourceDto[];

  @ApiProperty({ type: [ClassMemberDto], description: 'The owner comes first' })
  members: ClassMemberDto[];

  @ApiProperty({
    type: [AssignmentDto],
    description: 'Nearest deadline first, no deadline last',
  })
  assignments: AssignmentDto[];
}

export class JoinCodeDto {
  @ApiProperty()
  joinCode: string;
}

export class MemberAssignmentProgressDto extends AssignmentProgressDto {
  @ApiProperty({ format: 'uuid' })
  assignmentId: string;
}

export class MemberProgressDto {
  @ApiProperty({ type: PublicUserDto })
  user: PublicUserDto;

  @ApiProperty({
    type: [MemberAssignmentProgressDto],
    description: 'In the order of assignments, without the unavailable ones',
  })
  progress: MemberAssignmentProgressDto[];
}

export class ClassProgressDto {
  @ApiProperty({ type: [AssignmentDto] })
  assignments: AssignmentDto[];

  @ApiProperty({ type: [MemberProgressDto], description: 'Without the owner' })
  members: MemberProgressDto[];
}
