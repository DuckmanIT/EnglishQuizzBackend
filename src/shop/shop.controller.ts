import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/auth-user.js';
import { ShopDto, UpdateEquipmentDto } from './dto/shop.dto.js';
import { ShopService } from './shop.service.js';

@ApiTags('shop')
@ApiBearerAuth()
@Controller()
export class ShopController {
  constructor(private readonly shop: ShopService) {}

  @Get('shop')
  @ApiOkResponse({ type: ShopDto })
  get(@CurrentUser() user: AuthUser): Promise<ShopDto> {
    return this.shop.get(user);
  }

  @Post('shop/items/:id/purchase')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ShopDto })
  @ApiNotFoundResponse({ description: 'SHOP_ITEM_NOT_FOUND' })
  @ApiConflictResponse({
    description: 'SHOP_ALREADY_OWNED, SHOP_NOT_ENOUGH_COINS',
  })
  purchase(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ): Promise<ShopDto> {
    return this.shop.purchase(user, id);
  }

  @Put('me/equipment')
  @ApiOkResponse({ type: ShopDto })
  @ApiBadRequestResponse({ description: 'SHOP_WRONG_SLOT' })
  @ApiForbiddenResponse({ description: 'SHOP_NOT_OWNED' })
  @ApiNotFoundResponse({ description: 'SHOP_ITEM_NOT_FOUND' })
  equip(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateEquipmentDto,
  ): Promise<ShopDto> {
    return this.shop.equip(user, dto);
  }
}
