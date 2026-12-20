import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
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
  CreateSrsSessionDto,
  SetSrsLevelDto,
  SrsCountsDto,
  SrsProgressDto,
  SrsScopeQueryDto,
  SrsSettingsDto,
  SrsSettingsResultDto,
  SrsWordsDto,
  SrsWordsQueryDto,
} from './dto/srs.dto.js';
import {
  AnswerResultDto,
  CorrectAnswerDto,
  MatchMissDto,
  PracticeCountDto,
  PracticeCountQueryDto,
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
import { SrsService } from './srs.service.js';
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
    private readonly srs: SrsService,
  ) {}

  @Get('srs/settings')
  @ApiOkResponse({ type: SrsSettingsDto })
  srsSettings(@CurrentUser() user: AuthUser): Promise<SrsSettingsDto> {
    return this.srs.settings(user);
  }

  @Put('srs/settings')
  @ApiOkResponse({
    type: SrsSettingsResultDto,
    description:
      'Saves the level-5 review cycle and recomputes the next review of every level-5 word',
  })
  updateSrsSettings(
    @CurrentUser() user: AuthUser,
    @Body() dto: SrsSettingsDto,
  ): Promise<SrsSettingsResultDto> {
    return this.srs.updateSettings(user, dto);
  }

  @Get('srs/counts')
  @ApiOkResponse({
    type: SrsCountsDto,
    description: 'Words per SRS level, and how many are due',
  })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  srsCounts(
    @CurrentUser() user: AuthUser,
    @Query() query: SrsScopeQueryDto,
  ): Promise<SrsCountsDto> {
    return this.srs.counts(user, query.deckId);
  }

  @Get('srs/words')
  @ApiOkResponse({ type: SrsWordsDto })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  srsWords(
    @CurrentUser() user: AuthUser,
    @Query() query: SrsWordsQueryDto,
  ): Promise<SrsWordsDto> {
    return this.srs.words(user, query);
  }

  @Patch('srs/level')
  @ApiOkResponse({
    type: SrsProgressDto,
    description:
      'Sets the SRS level of a word by hand; adds it to the SRS if needed',
  })
  @ApiNotFoundResponse({ description: 'CARD_NOT_FOUND' })
  setSrsLevel(
    @CurrentUser() user: AuthUser,
    @Body() dto: SetSrsLevelDto,
  ): Promise<SrsProgressDto> {
    return this.srs.setLevel(user, dto.cardId, dto.level);
  }

  @Post('srs/sessions')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: StudySessionDto,
    description:
      'An SRS review of due words. Each question carries srsLevel and srsType; all FLIP when under 4 words or a step is CARD',
  })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  createSrsSession(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateSrsSessionDto,
  ): Promise<StudySessionDto> {
    return this.study.createSrsSession(user, dto);
  }

  @Get('practice/count')
  @ApiOkResponse({
    type: PracticeCountDto,
    description:
      '"N words ready" of the practice page: words of the decks matching the filter and the mode',
  })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND' })
  practiceCount(
    @CurrentUser() user: AuthUser,
    @Query() query: PracticeCountQueryDto,
  ): Promise<PracticeCountDto> {
    return this.study.practiceCount(user, query);
  }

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
      '"Save & finish": pays the coins of the answers (within the daily limit) and saves the learned flags, once every card is answered or early with at least one. Repeating the call returns the same result without paying again.',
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

  @Post('sessions/:id/match-miss')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: MatchMissDto,
    description:
      'A MATCH timer ran out: breaks the coin streak, changes no word',
  })
  @ApiBadRequestResponse({ description: 'STUDY_SESSION_MISMATCH' })
  @ApiNotFoundResponse({ description: 'STUDY_SESSION_NOT_FOUND' })
  @ApiConflictResponse({ description: 'STUDY_SESSION_COMPLETED' })
  matchMiss(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MatchMissDto> {
    return this.study.matchMiss(user, id);
  }

  @Patch('answers/:id')
  @ApiOkResponse({
    type: AnswerResultDto,
    description:
      '"I was right" / "count it wrong": recomputes the coins, the streak and, in an SRS review, the level',
  })
  @ApiNotFoundResponse({ description: 'STUDY_ANSWER_NOT_FOUND' })
  @ApiConflictResponse({ description: 'STUDY_SESSION_COMPLETED' })
  correctAnswer(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CorrectAnswerDto,
  ): Promise<AnswerResultDto> {
    return this.study.correctAnswer(user, id, dto.correct);
  }

  @Post('hints')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: HintDto,
    description:
      'Shows more letters at random places (1, 2, then half), or one more word for TRANSLATE. Hints lower the coins of the answer.',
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
