import { ApiProperty } from '@nestjs/swagger';
import { Plan, Role } from '../../generated/prisma/enums.js';

export class MeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  email: string;

  @ApiProperty({ type: String, nullable: true })
  displayName: string | null;

  @ApiProperty({ type: String, nullable: true })
  avatarUrl: string | null;

  @ApiProperty({ example: 'vi', description: 'ISO 639-1' })
  nativeLang: string;

  @ApiProperty({ type: [String], example: ['en'] })
  targetLangs: string[];

  @ApiProperty({ enum: Role, enumName: 'Role' })
  role: Role;

  @ApiProperty({ example: 'Asia/Ho_Chi_Minh' })
  timezone: string;

  @ApiProperty({ example: 20 })
  dailyNewLimit: number;

  @ApiProperty({ example: 135, description: 'Coins earned minus coins spent' })
  coinBalance: number;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'avatar-kite',
    description: 'Equipped shop avatar; show it instead of avatarUrl',
  })
  avatarId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'bg-rain',
    description: 'Equipped shop background',
  })
  backgroundId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'meme-correct-cat',
    description: 'Equipped meme after a right answer',
  })
  correctMemeId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'meme-wrong-duck',
    description: 'Equipped meme after a wrong answer',
  })
  wrongMemeId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'sound-wrong-boing',
    description: 'Equipped sound on a wrong answer',
  })
  wrongSoundId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'sound-typing-wood',
    description: 'Equipped sound on each key in the typed modes',
  })
  typingSoundId: string | null;

  @ApiProperty({ enum: Plan, enumName: 'Plan' })
  plan: Plan;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  planExpiresAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}
