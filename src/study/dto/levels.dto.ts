import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { WordDto } from '../../cards/dto/card.dto.js';
import { PaginationQueryDto } from '../../common/pagination.js';
import { trim } from '../../common/validation.js';
import { LEVELS, type Level } from '../levels.js';

const LEVEL_NUMBERS = LEVELS.map(({ level }) => level);

export class StudyLevelsQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'One readable deck; omitted = my decks and decks I study',
  })
  @IsOptional()
  @IsUUID()
  deckId?: string;
}

export class StudyLevelDto {
  @ApiProperty({ minimum: 1, maximum: 6 })
  level: number;

  @ApiProperty({ description: 'Shortest review interval at this level' })
  minDays: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Longest review interval at this level; null = no limit',
  })
  maxDays: number | null;

  @ApiProperty()
  count: number;

  @ApiProperty()
  dueCount: number;
}

export class StudyLevelsDto {
  @ApiProperty({
    type: [StudyLevelDto],
    description:
      'Always six. 1 = (re)learning; levels 5 and 6 together are matureCards',
  })
  levels: StudyLevelDto[];

  @ApiProperty({ description: 'Sum of the six levels' })
  studiedCount: number;

  @ApiProperty({ description: 'Words in scope never studied' })
  newCount: number;

  @ApiProperty()
  dueCount: number;
}

export class LevelWordsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: LEVEL_NUMBERS, description: 'Default: all' })
  @IsOptional()
  @Type(() => Number)
  @IsIn(LEVEL_NUMBERS)
  level?: Level;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  deckId?: string;

  @ApiPropertyOptional({
    maxLength: 100,
    description: 'Text to find in the term or the definition, any case',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  override pageSize: number = 50;
}

export class LevelWordDto extends WordDto {
  @ApiProperty({ minimum: 1, maximum: 6 })
  level: number;
}

export class LevelWordsDto {
  @ApiProperty({
    type: [LevelWordDto],
    description: 'Studied words only, soonest due first',
  })
  items: LevelWordDto[];

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty()
  total: number;
}
