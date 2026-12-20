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
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/auth-user.js';
import { PaginationQueryDto } from '../common/pagination.js';
import { CardsService } from './cards.service.js';
import {
  BulkDeleteCardsDto,
  BulkDeleteCardsResultDto,
  CardDto,
  CardListDto,
  SetLearnedDto,
  SetLearnedResultDto,
  CreateCardsDto,
  ImportCardsDto,
  ImportResultDto,
  ListWordsQueryDto,
  UpdateCardDto,
  WordListDto,
} from './dto/card.dto.js';

@ApiTags('cards')
@ApiBearerAuth()
@Controller()
export class CardsController {
  constructor(private readonly cards: CardsService) {}

  @Get('cards')
  @ApiOkResponse({
    type: WordListDto,
    description:
      'Words across decks, newest first. Scope as in /stats/overview: my decks, plus readable decks I have studied',
  })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  listWords(
    @CurrentUser() user: AuthUser,
    @Query() query: ListWordsQueryDto,
  ): Promise<WordListDto> {
    return this.cards.listWords(user, query);
  }

  @Get('decks/:deckId/cards')
  @ApiOkResponse({ type: CardListDto })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  list(
    @CurrentUser() user: AuthUser,
    @Param('deckId', ParseUUIDPipe) deckId: string,
    @Query() query: PaginationQueryDto,
  ): Promise<CardListDto> {
    return this.cards.list(user, deckId, query);
  }

  @Get('decks/:deckId/export')
  @ApiProduces('text/csv')
  @ApiOkResponse({
    schema: { type: 'string' },
    description:
      'All cards with a header row. Import it again with hasHeader: true',
  })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  async export(
    @CurrentUser() user: AuthUser,
    @Param('deckId', ParseUUIDPipe) deckId: string,
  ): Promise<StreamableFile> {
    // Not @Header(): those are set before the handler runs, so errors would be sent as CSV too.
    return new StreamableFile(
      Buffer.from(await this.cards.export(user, deckId)),
      {
        type: 'text/csv; charset=utf-8',
        disposition: 'attachment; filename="deck.csv"',
      },
    );
  }

  @Post('decks/:deckId/cards')
  @ApiCreatedResponse({
    type: [CardDto],
    description: 'Appended at the end of the deck',
  })
  @ApiForbiddenResponse({ description: 'DECK_FORBIDDEN' })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  @ApiUnprocessableEntityResponse({ description: 'DECK_CARD_LIMIT' })
  add(
    @CurrentUser() user: AuthUser,
    @Param('deckId', ParseUUIDPipe) deckId: string,
    @Body() dto: CreateCardsDto,
  ): Promise<CardDto[]> {
    return this.cards.add(user, deckId, dto.cards);
  }

  @Post('decks/:deckId/cards/import')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ImportResultDto })
  @ApiBadRequestResponse({ description: 'IMPORT_PARSE_ERROR' })
  @ApiForbiddenResponse({ description: 'DECK_FORBIDDEN' })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  @ApiUnprocessableEntityResponse({
    description: 'IMPORT_TOO_LARGE | DECK_CARD_LIMIT',
  })
  import(
    @CurrentUser() user: AuthUser,
    @Param('deckId', ParseUUIDPipe) deckId: string,
    @Body() dto: ImportCardsDto,
  ): Promise<ImportResultDto> {
    return this.cards.import(user, deckId, dto);
  }

  // Declared before cards/:id, which would otherwise take "learned" as an id.
  @Patch('cards/learned')
  @ApiOkResponse({
    type: SetLearnedResultDto,
    description:
      'Marks words as learned ("Đã thuộc") or not; independent of the SRS level',
  })
  @ApiNotFoundResponse({ description: 'CARD_NOT_FOUND (nothing changed)' })
  setLearned(
    @CurrentUser() user: AuthUser,
    @Body() dto: SetLearnedDto,
  ): Promise<SetLearnedResultDto> {
    return this.cards.setLearned(user, dto.items);
  }

  @Post('cards/bulk-delete')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: BulkDeleteCardsResultDto,
    description:
      'Deletes words of my decks for good; all or nothing. Deck card counts follow',
  })
  @ApiForbiddenResponse({ description: 'DECK_FORBIDDEN (nothing deleted)' })
  @ApiNotFoundResponse({ description: 'CARD_NOT_FOUND (nothing deleted)' })
  removeMany(
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkDeleteCardsDto,
  ): Promise<BulkDeleteCardsResultDto> {
    return this.cards.removeMany(user, dto.cardIds);
  }

  @Patch('cards/:id')
  @ApiOkResponse({ type: CardDto })
  @ApiForbiddenResponse({ description: 'DECK_FORBIDDEN' })
  @ApiNotFoundResponse({ description: 'CARD_NOT_FOUND' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCardDto,
  ): Promise<CardDto> {
    return this.cards.update(user, id, dto);
  }

  @Delete('cards/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ description: 'DECK_FORBIDDEN' })
  @ApiNotFoundResponse({ description: 'CARD_NOT_FOUND' })
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.cards.remove(user, id);
  }
}
