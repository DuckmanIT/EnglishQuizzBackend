import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/auth-user.js';
import { SettingsDto, UpdateSettingsDto } from './dto/settings.dto.js';
import { SettingsService } from './settings.service.js';

@ApiTags('users')
@ApiBearerAuth()
@Controller('me/settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @ApiOkResponse({ type: SettingsDto })
  get(@CurrentUser() user: AuthUser): Promise<SettingsDto> {
    return this.settings.get(user);
  }

  @Patch()
  @ApiOkResponse({ type: SettingsDto, description: 'All settings, updated' })
  update(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateSettingsDto,
  ): Promise<SettingsDto> {
    return this.settings.update(user, dto);
  }
}
