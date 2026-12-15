import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/pagination.js';
import { LANG_CODE, trim } from '../../common/validation.js';
import { DeckDto } from '../../decks/dto/deck.dto.js';
import { FolderDto } from '../../folders/dto/folder.dto.js';
import { PublicUserDto } from '../../users/public-user.js';

export const COMMUNITY_SORTS = ['featured', 'newest'] as const;
export type CommunitySort = (typeof COMMUNITY_SORTS)[number];

export class ListCommunityFoldersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    maxLength: 100,
    description: 'Text to find in the title or description, any case',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class ListCommunityDecksQueryDto extends ListCommunityFoldersQueryDto {
  @ApiPropertyOptional({
    enum: COMMUNITY_SORTS,
    enumName: 'CommunitySort',
    default: 'featured',
    description: 'featured: most votes first; newest: latest published first',
  })
  @IsOptional()
  @IsIn(COMMUNITY_SORTS)
  sort: CommunitySort = 'featured';

  @ApiPropertyOptional({ example: 'en' })
  @IsOptional()
  @Matches(LANG_CODE, { message: 'frontLang must be an ISO 639 code' })
  frontLang?: string;
}

export class CommunityDeckDto extends DeckDto {
  @ApiProperty({ type: PublicUserDto })
  author: PublicUserDto;

  @ApiProperty()
  voteCount: number;

  @ApiProperty({ description: 'Whether the caller voted for it' })
  hasVoted: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Last time it became public; null if that was before this was recorded',
  })
  publishedAt: Date | null;
}

export class CommunityDeckListDto {
  @ApiProperty({ type: [CommunityDeckDto] })
  items: CommunityDeckDto[];

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty()
  total: number;
}

export class CommunityFolderListDto {
  @ApiProperty({ type: [FolderDto] })
  items: FolderDto[];

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty()
  total: number;
}

export class DeckVoteDto {
  @ApiProperty()
  voteCount: number;

  @ApiProperty()
  hasVoted: boolean;
}
