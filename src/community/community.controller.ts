import {
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/auth-user.js';
import { CommunityService } from './community.service.js';
import {
  CommunityDeckListDto,
  CommunityFolderListDto,
  DeckVoteDto,
  ListCommunityDecksQueryDto,
  ListCommunityFoldersQueryDto,
} from './dto/community.dto.js';

@ApiTags('community')
@ApiBearerAuth()
@Controller()
export class CommunityController {
  constructor(private readonly community: CommunityService) {}

  @Get('community/decks')
  @ApiOkResponse({ type: CommunityDeckListDto })
  listDecks(
    @CurrentUser() user: AuthUser,
    @Query() query: ListCommunityDecksQueryDto,
  ): Promise<CommunityDeckListDto> {
    return this.community.listDecks(user, query);
  }

  @Get('community/folders')
  @ApiOkResponse({ type: CommunityFolderListDto })
  listFolders(
    @CurrentUser() user: AuthUser,
    @Query() query: ListCommunityFoldersQueryDto,
  ): Promise<CommunityFolderListDto> {
    return this.community.listFolders(user, query);
  }

  @Put('decks/:id/vote')
  @ApiOkResponse({ type: DeckVoteDto })
  @ApiBadRequestResponse({ description: 'DECK_VOTE_OWN | DECK_NOT_PUBLIC' })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  vote(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DeckVoteDto> {
    return this.community.vote(user, id);
  }

  @Delete('decks/:id/vote')
  @ApiOkResponse({ type: DeckVoteDto })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  unvote(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DeckVoteDto> {
    return this.community.unvote(user, id);
  }
}
