import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/auth-user.js';
import {
  CreateFolderDto,
  FolderDetailDto,
  FolderDto,
  FolderListDto,
  UpdateFolderDto,
} from './dto/folder.dto.js';
import { FoldersService } from './folders.service.js';

@ApiTags('folders')
@ApiBearerAuth()
@Controller('folders')
export class FoldersController {
  constructor(private readonly folders: FoldersService) {}

  @Get()
  @ApiOkResponse({ type: FolderListDto, description: "The caller's folders" })
  list(@CurrentUser() user: AuthUser): Promise<FolderListDto> {
    return this.folders.list(user);
  }

  @Post()
  @ApiCreatedResponse({ type: FolderDto })
  @ApiUnprocessableEntityResponse({ description: 'FOLDER_LIMIT' })
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateFolderDto,
  ): Promise<FolderDto> {
    return this.folders.create(user, dto);
  }

  @Get(':id')
  @ApiOkResponse({ type: FolderDetailDto })
  @ApiNotFoundResponse({ description: 'FOLDER_NOT_FOUND' })
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<FolderDetailDto> {
    return this.folders.get(user, id);
  }

  @Patch(':id')
  @ApiOkResponse({ type: FolderDto })
  @ApiForbiddenResponse({ description: 'FOLDER_FORBIDDEN' })
  @ApiNotFoundResponse({ description: 'FOLDER_NOT_FOUND' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFolderDto,
  ): Promise<FolderDto> {
    return this.folders.update(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'The decks inside are kept' })
  @ApiForbiddenResponse({ description: 'FOLDER_FORBIDDEN' })
  @ApiNotFoundResponse({ description: 'FOLDER_NOT_FOUND' })
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.folders.remove(user, id);
  }

  @Post(':id/clone')
  @ApiCreatedResponse({
    type: FolderDetailDto,
    description: 'A private copy with the decks the caller can see',
  })
  @ApiNotFoundResponse({ description: 'FOLDER_NOT_FOUND' })
  @ApiUnprocessableEntityResponse({ description: 'FOLDER_LIMIT' })
  clone(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<FolderDetailDto> {
    return this.folders.clone(user, id);
  }
}
