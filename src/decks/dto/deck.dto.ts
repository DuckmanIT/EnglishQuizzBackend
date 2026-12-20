import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/pagination.js';
import { IsOptionalNotNull, LANG_CODE, trim } from '../../common/validation.js';
import { DeckSource, Visibility } from '../../generated/prisma/enums.js';
import { PublicUserDto } from '../../users/public-user.js';
import { DECK_ICONS } from '../deck-icons.js';

export class CreateDeckDto {
  @ApiProperty({
    minLength: 1,
    maxLength: 100,
    example: 'IELTS Reading – Unit 1',
  })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  title: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ example: 'en', description: 'Language of the front (term)' })
  @Matches(LANG_CODE, { message: 'frontLang must be an ISO 639 code' })
  frontLang: string;

  @ApiProperty({
    example: 'vi',
    description: 'Language of the back (definition)',
  })
  @Matches(LANG_CODE, { message: 'backLang must be an ISO 639 code' })
  backLang: string;

  @ApiPropertyOptional({
    enum: Visibility,
    enumName: 'Visibility',
    default: Visibility.PRIVATE,
  })
  @IsOptionalNotNull()
  @IsEnum(Visibility)
  visibility?: Visibility;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "One of the caller's folders; null = no folder",
  })
  @IsOptional()
  @IsUUID()
  folderId?: string | null;

  @ApiPropertyOptional({ format: 'uri' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  coverUrl?: string;

  @ApiPropertyOptional({
    enum: DECK_ICONS,
    enumName: 'DeckIcon',
    nullable: true,
    description: 'null = no icon chosen (the default book)',
  })
  @IsOptional()
  @IsIn(DECK_ICONS)
  icon?: string | null;
}

export class UpdateDeckDto extends PartialType(CreateDeckDto, {
  skipNullProperties: false,
}) {}

/** folderId value for "decks without a folder". */
export const NO_FOLDER = 'none';

export class ListDecksQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Search in the title' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ example: 'en' })
  @IsOptional()
  @Matches(LANG_CODE, { message: 'frontLang must be an ISO 639 code' })
  frontLang?: string;

  @ApiPropertyOptional({
    description: `A folder id, or "${NO_FOLDER}" for decks without a folder`,
  })
  @ValidateIf(
    (_, value) => value !== undefined && value !== NO_FOLDER, // replaces @IsOptional
  )
  @IsUUID()
  folderId?: string;
}

export class DeckDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Always null unless the caller owns the deck',
  })
  folderId: string | null;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  @ApiProperty({ example: 'en' })
  frontLang: string;

  @ApiProperty({ example: 'vi' })
  backLang: string;

  @ApiProperty({ enum: DeckSource, enumName: 'DeckSource' })
  source: DeckSource;

  @ApiProperty({ enum: Visibility, enumName: 'Visibility' })
  visibility: Visibility;

  @ApiProperty({ type: String, nullable: true })
  coverUrl: string | null;

  @ApiProperty({
    enum: DECK_ICONS,
    enumName: 'DeckIcon',
    nullable: true,
    description: 'null = no icon chosen: show the default book',
  })
  icon: string | null;

  @ApiProperty()
  cardCount: number;

  @ApiProperty({
    description: 'True when the caller owns this deck and can edit it',
  })
  isOwner: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;
}

export class DeckProgressDto {
  @ApiProperty({ description: 'Cards never studied' })
  newCount: number;

  @ApiProperty({ description: 'Cards in (re)learning' })
  learningCount: number;

  @ApiProperty({ description: 'Cards in long-term review' })
  reviewCount: number;

  @ApiProperty({ description: 'Studied cards due now' })
  dueCount: number;
}

export class DeckDetailDto extends DeckDto {
  @ApiProperty({ type: DeckProgressDto, description: "The caller's progress" })
  progress: DeckProgressDto;

  @ApiProperty({
    type: PublicUserDto,
    nullable: true,
    description: 'null for system decks',
  })
  author: PublicUserDto | null;

  @ApiProperty()
  voteCount: number;

  @ApiProperty({ description: 'Whether the caller voted for it' })
  hasVoted: boolean;
}

export class DeckListDto {
  @ApiProperty({ type: [DeckDto] })
  items: DeckDto[];

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty()
  total: number;
}
