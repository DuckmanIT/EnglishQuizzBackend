import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/auth-user.js';
import {
  ListPathsQueryDto,
  PathDetailDto,
  PathListDto,
} from './dto/path.dto.js';
import { PathsService } from './paths.service.js';

@ApiTags('paths')
@ApiBearerAuth()
@Controller('paths')
export class PathsController {
  constructor(private readonly paths: PathsService) {}

  @Get()
  @ApiOkResponse({ type: PathListDto })
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListPathsQueryDto,
  ): Promise<PathListDto> {
    return this.paths.list(user, query);
  }

  @Get(':slug')
  @ApiOkResponse({ type: PathDetailDto })
  @ApiNotFoundResponse({ description: 'PATH_NOT_FOUND' })
  get(
    @CurrentUser() user: AuthUser,
    @Param('slug') slug: string,
  ): Promise<PathDetailDto> {
    return this.paths.get(user, slug);
  }

  @Put(':slug/pin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Pinned; repeating has no effect' })
  @ApiNotFoundResponse({ description: 'PATH_NOT_FOUND' })
  pin(
    @CurrentUser() user: AuthUser,
    @Param('slug') slug: string,
  ): Promise<void> {
    return this.paths.pin(user, slug);
  }

  @Delete(':slug/pin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Unpinned; repeating has no effect' })
  @ApiNotFoundResponse({ description: 'PATH_NOT_FOUND' })
  unpin(
    @CurrentUser() user: AuthUser,
    @Param('slug') slug: string,
  ): Promise<void> {
    return this.paths.unpin(user, slug);
  }
}
