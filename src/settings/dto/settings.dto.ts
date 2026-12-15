import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { IsOptionalNotNull } from '../../common/validation.js';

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
}
