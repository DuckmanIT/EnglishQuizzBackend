import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBearerAuth,
  ApiGatewayTimeoutResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/auth-user.js';
import { AiService } from './ai.service.js';
import { AiQuotaDto, AiWordsDto, GenerateWordsDto } from './dto/ai.dto.js';

@ApiTags('ai')
@ApiBearerAuth()
@Controller('ai/words')
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Get('quota')
  @ApiOkResponse({ type: AiQuotaDto })
  quota(@CurrentUser() user: AuthUser): Promise<AiQuotaDto> {
    return this.ai.quota(user);
  }

  @Post()
  @HttpCode(200)
  @ApiOkResponse({
    type: AiWordsDto,
    description:
      'Draft words, not saved. Failed calls do not count towards the daily limit',
  })
  @ApiUnprocessableEntityResponse({ description: 'AI_NO_WORDS' })
  @ApiTooManyRequestsResponse({ description: 'AI_DAILY_LIMIT' })
  @ApiBadGatewayResponse({ description: 'AI_FAILED' })
  @ApiServiceUnavailableResponse({ description: 'AI_NOT_CONFIGURED' })
  @ApiGatewayTimeoutResponse({ description: 'AI_TIMEOUT' })
  generate(
    @CurrentUser() user: AuthUser,
    @Body() dto: GenerateWordsDto,
  ): Promise<AiWordsDto> {
    return this.ai.generateWords(user, dto);
  }
}
