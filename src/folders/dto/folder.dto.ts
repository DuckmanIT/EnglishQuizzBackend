import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsOptionalNotNull, trim } from '../../common/validation.js';
import { DeckDto } from '../../decks/dto/deck.dto.js';
import { Visibility } from '../../generated/prisma/enums.js';
import { PublicUserDto } from '../../users/public-user.js';

export class CreateFolderDto {
  @ApiProperty({ minLength: 1, maxLength: 100, example: 'IELTS' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  title: string;

  @ApiPropertyOptional({ type: String, maxLength: 500, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({
    enum: Visibility,
    enumName: 'Visibility',
    default: Visibility.PRIVATE,
    description:
      'Independent of the decks inside: private decks stay hidden in a shared folder',
  })
  @IsOptionalNotNull()
  @IsEnum(Visibility)
  visibility?: Visibility;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      "One of the caller's folders to put this one in; null = top level. On update, moves the folder with everything in it",
  })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;
}

export class UpdateFolderDto extends PartialType(CreateFolderDto, {
  skipNullProperties: false,
}) {
  @ApiPropertyOptional({
    description:
      "Also give every deck now in the folder the folder's visibility",
  })
  @IsOptional()
  @IsBoolean()
  applyToDecks?: boolean;
}

export class FolderDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  @ApiProperty({ enum: Visibility, enumName: 'Visibility' })
  visibility: Visibility;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Parent folder; null = top level',
  })
  parentId: string | null;

  @ApiProperty({ description: 'Level of the folder: 1 = top level, at most 5' })
  depth: number;

  @ApiProperty({ description: 'Direct subfolders the caller can see' })
  childCount: number;

  @ApiProperty({
    description:
      'Decks the caller can see in this folder and all the subfolders they can see',
  })
  deckCount: number;

  @ApiProperty({ description: 'Cards in the decks counted by deckCount' })
  cardCount: number;

  @ApiProperty({
    description: 'Decks the caller can see directly in this folder',
  })
  directDeckCount: number;

  @ApiProperty()
  isOwner: boolean;

  @ApiProperty({ type: PublicUserDto })
  author: PublicUserDto;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;
}

export class FolderCrumbDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;
}

export class FolderDetailDto extends FolderDto {
  @ApiProperty({
    type: [DeckDto],
    description: 'Decks the caller can see directly in this folder',
  })
  decks: DeckDto[];

  @ApiProperty({
    type: [FolderDto],
    description: 'Direct subfolders the caller can see, by title',
  })
  children: FolderDto[];

  @ApiProperty({
    type: [FolderCrumbDto],
    description:
      'Ancestors from the top level down to the parent ([] at the top level). Others only get the unbroken chain of non-private ancestors above the folder',
  })
  breadcrumb: FolderCrumbDto[];

  @ApiProperty({
    description: 'Private decks others do not see; always 0 for non-owners',
  })
  privateDeckCount: number;
}

export class FolderListDto {
  @ApiProperty({ type: [FolderDto] })
  items: FolderDto[];
}

export class FolderTreeNodeDto extends FolderDto {
  @ApiProperty({
    type: () => [FolderTreeNodeDto],
    description: 'Subfolders, by title',
  })
  children: FolderTreeNodeDto[];

  @ApiProperty({
    type: [DeckDto],
    description: 'Decks directly in this folder, by title',
  })
  decks: DeckDto[];
}

export class FolderTreeDto {
  @ApiProperty({
    type: [FolderTreeNodeDto],
    description: 'Top-level folders, by title',
  })
  folders: FolderTreeNodeDto[];

  @ApiProperty({
    type: [DeckDto],
    description: 'Decks in no folder, by title',
  })
  decks: DeckDto[];
}
