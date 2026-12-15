import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { PATH_GROUP_IDS } from '../path-groups.js';

export class ListPathsQueryDto {
  @ApiPropertyOptional({ enum: PATH_GROUP_IDS, enumName: 'PathGroupId' })
  @IsOptional()
  @IsIn(PATH_GROUP_IDS)
  group?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Only the paths I pinned, most recently pinned first',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  pinned?: boolean;
}

export class PathGroupDto {
  @ApiProperty({ enum: PATH_GROUP_IDS, enumName: 'PathGroupId' })
  id: string;

  @ApiProperty({ example: 'IELTS', description: 'Vietnamese name' })
  title: string;

  @ApiProperty({ description: '0 for a group without paths yet' })
  pathCount: number;
}

/** The caller's progress over a set of cards (one deck, or a whole path). */
export class PathProgressDto {
  @ApiProperty()
  cardCount: number;

  @ApiProperty({ description: 'Cards studied at least once' })
  studiedCount: number;

  @ApiProperty({
    description:
      'Well-known cards: in review with an interval of 21+ days (same as matureCards in /stats/overview)',
  })
  masteredCount: number;

  @ApiProperty({ description: 'Studied cards due now' })
  dueCount: number;

  @ApiProperty({
    minimum: 0,
    maximum: 100,
    description:
      'masteredCount / cardCount, rounded down: 100 only when every card is mastered',
  })
  progressPercent: number;
}

export class PathDto extends PathProgressDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'ielts-co-ban-theo-chu-de' })
  slug: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  @ApiProperty({ enum: PATH_GROUP_IDS, enumName: 'PathGroupId' })
  group: string;

  @ApiProperty({ type: String, nullable: true, example: 'B1-B2' })
  level: string | null;

  @ApiProperty({ minimum: 1, maximum: 5 })
  difficulty: number;

  @ApiProperty()
  deckCount: number;

  @ApiProperty()
  isPinned: boolean;
}

export class PathListDto {
  @ApiProperty({
    type: [PathGroupDto],
    description: 'Every group in display order, whatever the filters',
  })
  groups: PathGroupDto[];

  @ApiProperty({ type: [PathDto] })
  items: PathDto[];
}

export class PathDeckDto extends PathProgressDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Deck id: study it with POST /study/sessions { deckId }',
  })
  id: string;

  @ApiProperty({ minimum: 1, description: '1, 2, 3… in study order' })
  position: number;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;
}

export class PathDetailDto extends PathDto {
  @ApiProperty({ type: [PathDeckDto] })
  decks: PathDeckDto[];
}
