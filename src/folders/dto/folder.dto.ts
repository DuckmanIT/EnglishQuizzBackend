import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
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

  @ApiProperty({ description: 'Decks the caller can see' })
  deckCount: number;

  @ApiProperty()
  isOwner: boolean;

  @ApiProperty({ type: PublicUserDto })
  author: PublicUserDto;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;
}

export class FolderDetailDto extends FolderDto {
  @ApiProperty({ type: [DeckDto], description: 'Decks the caller can see' })
  decks: DeckDto[];

  @ApiProperty({
    description: 'Private decks others do not see; always 0 for non-owners',
  })
  privateDeckCount: number;
}

export class FolderListDto {
  @ApiProperty({ type: [FolderDto] })
  items: FolderDto[];
}
