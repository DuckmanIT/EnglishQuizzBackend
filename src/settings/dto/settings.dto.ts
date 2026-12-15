import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { IsOptionalNotNull, trim } from '../../common/validation.js';

@ValidatorConstraint({ name: 'isCalendarDate' })
class IsCalendarDate implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) {
      return false;
    }
    // 2026-02-30 either fails to parse or becomes another day.
    const date = new Date(`${value}T00:00:00Z`);
    return (
      !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
    );
  }

  defaultMessage(): string {
    return 'examDate must be a real date as YYYY-MM-DD, from 2000 to 2099';
  }
}

/** Trims; an emptied text field clears the setting, like null. */
const trimToNull = (params: { value: unknown }) => {
  const value = trim(params);
  return value === '' ? null : value;
};

export class SettingsDto {
  @ApiProperty({ default: true })
  soundEnabled: boolean;

  @ApiProperty({ minimum: 0, maximum: 100, default: 70 })
  soundVolume: number;

  @ApiProperty({
    type: Number,
    minimum: 5,
    maximum: 300,
    nullable: true,
    default: null,
    description:
      'null = no limit. The client runs the clock: when time is up it sends an empty answer (AGAIN for FLIP).',
  })
  secondsPerQuestion: number | null;

  @ApiProperty({ default: false })
  autoAdvance: boolean;

  @ApiProperty({ minimum: 500, maximum: 10000, default: 1500 })
  autoAdvanceDelayMs: number;

  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    example: '2027-03-20',
  })
  examDate: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'IELTS' })
  examName: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      "Days from today in the user's time zone: 0 = today, negative = past",
  })
  daysUntilExam: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Browser voice name; use the default voice on devices without it. null = automatic',
  })
  speechVoice: string | null;

  @ApiProperty({ minimum: 0.5, maximum: 1.5, default: 1 })
  speechRate: number;
}

export class UpdateSettingsDto {
  @ApiPropertyOptional()
  @IsOptionalNotNull()
  @IsBoolean()
  soundEnabled?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(100)
  soundVolume?: number;

  @ApiPropertyOptional({
    type: Number,
    minimum: 5,
    maximum: 300,
    nullable: true,
    description: 'null removes the limit',
  })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(300)
  secondsPerQuestion?: number | null;

  @ApiPropertyOptional()
  @IsOptionalNotNull()
  @IsBoolean()
  autoAdvance?: boolean;

  @ApiPropertyOptional({ minimum: 500, maximum: 10000 })
  @IsOptionalNotNull()
  @IsInt()
  @Min(500)
  @Max(10000)
  autoAdvanceDelayMs?: number;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    example: '2027-03-20',
    description: 'null removes the exam date',
  })
  @IsOptional()
  @Validate(IsCalendarDate)
  examDate?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 60, nullable: true })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(60)
  examName?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 200, nullable: true })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(200)
  speechVoice?: string | null;

  @ApiPropertyOptional({ minimum: 0.5, maximum: 1.5 })
  @IsOptionalNotNull()
  @IsNumber()
  @Min(0.5)
  @Max(1.5)
  speechRate?: number;
}
