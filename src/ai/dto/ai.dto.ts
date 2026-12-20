import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MAX_AI_WORDS, PARTS_OF_SPEECH } from '../ai-provider.js';

const trim = (value: unknown) =>
  typeof value === 'string' ? value.trim() : value;

export class GenerateWordsDto {
  @ApiProperty({
    minLength: 1,
    maxLength: 2000,
    description: 'A topic (English or Vietnamese) or an English passage',
    example: 'IELTS environment, 10 words',
  })
  @Transform(({ value }) => trim(value))
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  text: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_AI_WORDS,
    description:
      'Words wanted; the AI may return fewer. Ignored with selectedWords',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_AI_WORDS)
  count?: number;

  @ApiPropertyOptional({
    type: [String],
    minItems: 1,
    maxItems: MAX_AI_WORDS,
    description:
      'Words or phrases highlighted in the passage, at most 100 characters each: only these are returned',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value) ? value.map(trim) : value,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_AI_WORDS)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(100, { each: true })
  selectedWords?: string[];
}

export class AiQuotaDto {
  @ApiProperty({ description: 'False when the server has no AI key' })
  configured: boolean;

  @ApiProperty({ description: 'Successful calls allowed per day' })
  limit: number;

  @ApiProperty()
  used: number;

  @ApiProperty()
  remaining: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: "The user's next midnight",
  })
  resetsAt: Date;
}

export class AiWordDto {
  @ApiProperty()
  term: string;

  @ApiProperty({ type: String, nullable: true })
  phonetic: string | null;

  @ApiProperty({
    enum: PARTS_OF_SPEECH,
    enumName: 'PartOfSpeech',
    nullable: true,
  })
  partOfSpeech: (typeof PARTS_OF_SPEECH)[number] | null;

  @ApiProperty({ description: 'Meaning in Vietnamese' })
  definition: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'A Vietnamese sentence with the term left in English, shown on the front of the card',
  })
  context: string | null;

  @ApiProperty({ type: String, nullable: true })
  example: string | null;

  @ApiProperty({ type: String, nullable: true })
  exampleTrans: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The selected word this comes from; null without selectedWords',
  })
  sourceWord: string | null;
}

export class AiWordsDto {
  @ApiProperty({
    type: [AiWordDto],
    description: 'Drafts to preview; nothing is saved',
  })
  words: AiWordDto[];

  @ApiProperty({
    type: [String],
    description: 'Selected words the AI returned nothing for',
  })
  missingWords: string[];

  @ApiProperty({ type: AiQuotaDto })
  quota: AiQuotaDto;
}
