import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/auth-user.js';
import {
  LevelWordsDto,
  LevelWordsQueryDto,
  StudyLevelsDto,
  StudyLevelsQueryDto,
} from './dto/levels.dto.js';
import {
  AnswerResultDto,
  CompleteSessionDto,
  CompleteSessionOptionsDto,
  CreateSessionDto,
  HintDto,
  RequestHintDto,
  SessionHistoryDto,
  SessionHistoryQueryDto,
  StudyQueueDto,
  StudyQueueQueryDto,
  StudySessionDto,
  StudySummaryDto,
  SubmitAnswerDto,
} from './dto/study.dto.js';
import { StudyLevelsService } from './study-levels.service.js';
import { StudySessionsService } from './study-sessions.service.js';
import { StudyService } from './study.service.js';

@ApiTags('study')
@ApiBearerAuth()
@Controller('study')
export class StudyController {
  constructor(
    private readonly study: StudyService,
    private readonly sessions: StudySessionsService,
    private readonly studyLevels: StudyLevelsService,
  ) {}

  @Get('summary')
  @ApiOkResponse({
    type: StudySummaryDto,
    description: 'Due/new counts per deck, for the dashboard',
  })
  summary(@CurrentUser() user: AuthUser): Promise<StudySummaryDto> {
    return this.study.summary(user);
  }

  @Get('levels')
  @ApiOkResponse({ type: StudyLevelsDto })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  levels(
    @CurrentUser() user: AuthUser,
    @Query() query: StudyLevelsQueryDto,
  ): Promise<StudyLevelsDto> {
    return this.studyLevels.levels(user, query.deckId);
  }

  @Get('levels/words')
  @ApiOkResponse({ type: LevelWordsDto })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  levelWords(
    @CurrentUser() user: AuthUser,
    @Query() query: LevelWordsQueryDto,
  ): Promise<LevelWordsDto> {
    return this.studyLevels.words(user, query);
  }

  @Get('queue')
  @ApiOkResponse({ type: StudyQueueDto })
  @ApiBadRequestResponse({ description: 'STUDY_SCOPE_CONFLICT' })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND | PATH_NOT_FOUND' })
  queue(
    @CurrentUser() user: AuthUser,
    @Query() query: StudyQueueQueryDto,
  ): Promise<StudyQueueDto> {
    return this.study.queue(user, query);
  }

  @Post('sessions')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: StudySessionDto,
    description:
      'Questions for the given mode, from the queue, from every word in scope (pool ALL) or from an older session (replayOf). Answers are not included.',
  })
  @ApiBadRequestResponse({ description: 'STUDY_SCOPE_CONFLICT' })
  @ApiNotFoundResponse({
    description: 'DECK_NOT_FOUND | PATH_NOT_FOUND | STUDY_SESSION_NOT_FOUND',
  })
  createSession(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateSessionDto,
  ): Promise<StudySessionDto> {
    return this.study.createSession(user, dto);
  }

  @Get('sessions')
  @ApiOkResponse({
    type: SessionHistoryDto,
    description: 'My completed sessions, latest first',
  })
  sessionHistory(
    @CurrentUser() user: AuthUser,
    @Query() query: SessionHistoryQueryDto,
  ): Promise<SessionHistoryDto> {
    return this.sessions.history(user, query);
  }

  @Post('sessions/:id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: CompleteSessionDto,
    description:
      'Awards the coins once every card of the session is answered (or early, in a game). Repeating the call returns the same result without paying again.',
  })
  @ApiNotFoundResponse({ description: 'STUDY_SESSION_NOT_FOUND' })
  @ApiConflictResponse({ description: 'STUDY_SESSION_INCOMPLETE' })
  completeSession(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() options: CompleteSessionOptionsDto,
  ): Promise<CompleteSessionDto> {
    return this.sessions.complete(user, id, options);
  }

  @Post('hints')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: HintDto,
    description:
      'Shows one more letter, or one more word for TRANSLATE. A correct answer after a hint is rated HARD at most.',
  })
  @ApiBadRequestResponse({ description: 'STUDY_SESSION_MISMATCH' })
  @ApiNotFoundResponse({
    description: 'CARD_NOT_FOUND | STUDY_SESSION_NOT_FOUND',
  })
  @ApiConflictResponse({
    description: 'STUDY_HINT_LIMIT | STUDY_SESSION_COMPLETED',
  })
  hint(
    @CurrentUser() user: AuthUser,
    @Body() dto: RequestHintDto,
  ): Promise<HintDto> {
    return this.study.hint(user, dto);
  }

  @Post('answers')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: AnswerResultDto })
  @ApiBadRequestResponse({
    description:
      'STUDY_RATING_REQUIRED | STUDY_ANSWER_REQUIRED | STUDY_SESSION_MISMATCH',
  })
  @ApiNotFoundResponse({
    description: 'CARD_NOT_FOUND | STUDY_SESSION_NOT_FOUND',
  })
  @ApiConflictResponse({ description: 'STUDY_SESSION_COMPLETED' })
  submitAnswer(
    @CurrentUser() user: AuthUser,
    @Body() dto: SubmitAnswerDto,
  ): Promise<AnswerResultDto> {
    return this.study.submitAnswer(user, dto);
  }
}
