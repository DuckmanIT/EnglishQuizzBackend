import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { PublicUserDto } from '../../users/public-user.js';

export const METRICS = ['sessions', 'streak'] as const;
export type LeaderboardMetric = (typeof METRICS)[number];
export const PERIODS = ['week', 'all'] as const;
export type LeaderboardPeriod = (typeof PERIODS)[number];

export class LeaderboardQueryDto {
  @ApiPropertyOptional({
    enum: METRICS,
    enumName: 'LeaderboardMetric',
    default: 'sessions',
  })
  @IsIn(METRICS)
  metric: LeaderboardMetric = 'sessions';

  @ApiPropertyOptional({
    enum: PERIODS,
    enumName: 'LeaderboardPeriod',
    default: 'week',
  })
  @IsIn(PERIODS)
  period: LeaderboardPeriod = 'week';
}

export class LeaderboardRowDto {
  @ApiProperty({ description: 'Equal values share a rank: 1, 2, 2, 4' })
  rank: number;

  @ApiProperty({ type: PublicUserDto })
  user: PublicUserDto;

  @ApiProperty({
    description:
      'sessions: finished sessions of 5+ questions. streak: longest run of study days',
  })
  value: number;

  @ApiProperty()
  isMe: boolean;
}

export class LeaderboardDto {
  @ApiProperty({ enum: METRICS, enumName: 'LeaderboardMetric' })
  metric: LeaderboardMetric;

  @ApiProperty({ enum: PERIODS, enumName: 'LeaderboardPeriod' })
  period: LeaderboardPeriod;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-12-14',
    description:
      "This week's Monday in the caller's time zone; null when period = all",
  })
  weekStart: string | null;

  @ApiProperty({
    type: [LeaderboardRowDto],
    description:
      'At most 50 users with a value above 0. The caller is always included, after the 50th if need be',
  })
  items: LeaderboardRowDto[];
}
