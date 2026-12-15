import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { SHOP_ITEM_TYPES, type ShopItemType } from '../catalogue.js';

export class ShopItemDto {
  @ApiProperty({ example: 'avatar-kite' })
  id: string;

  @ApiProperty({ enum: SHOP_ITEM_TYPES, enumName: 'ShopItemType' })
  type: ShopItemType;

  @ApiProperty()
  name: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ description: 'In coins; 0 = free, everyone owns it' })
  price: number;

  @ApiProperty({ description: 'For STREAK_SHIELD: one is active now' })
  isOwned: boolean;

  @ApiProperty()
  isEquipped: boolean;
}

export class StreakShieldDto {
  @ApiProperty({ example: '2026-12-16' })
  startsOn: string;

  @ApiProperty({ example: '2026-12-29', description: 'Last protected day' })
  endsOn: string;
}

export class ShopDto {
  @ApiProperty()
  coinBalance: number;

  @ApiProperty({ type: [ShopItemDto] })
  items: ShopItemDto[];

  @ApiProperty({
    type: StreakShieldDto,
    nullable: true,
    description: 'The active, still unused shield',
  })
  streakShield: StreakShieldDto | null;
}

export class UpdateEquipmentDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'avatar-kite',
    description: 'null takes it off; leave out to keep the current one',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  avatarId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'bg-rain',
    description: 'null takes it off; leave out to keep the current one',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  backgroundId?: string | null;
}
