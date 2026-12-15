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
  AnswerResultDto,
  CompleteSessionDto,
  CreateSessionDto,
  SessionHistoryDto,
  SessionHistoryQueryDto,
  StudyQueueDto,
  StudyQueueQueryDto,
  StudySessionDto,
  StudySummaryDto,
  SubmitAnswerDto,
} from './dto/study.dto.js';
import { StudySessionsService } from './study-sessions.service.js';
import { StudyService } from './study.service.js';

@ApiTags('study')
@ApiBearerAuth()
@Controller('study')
export class StudyController {
  constructor(
    private readonly study: StudyService,
    private readonly sessions: StudySessionsService,
  ) {}

  @Get('summary')
  @ApiOkResponse({
    type: StudySummaryDto,
    description: 'Due/new counts per deck, for the dashboard',
  })
  summary(@CurrentUser() user: AuthUser): Promise<StudySummaryDto> {
    return this.study.summary(user);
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
      'Questions for the given mode, built from the queue. Answers are not included.',
  })
  @ApiBadRequestResponse({ description: 'STUDY_SCOPE_CONFLICT' })
  @ApiNotFoundResponse({ description: 'DECK_NOT_FOUND | PATH_NOT_FOUND' })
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
      'Awards the coins once every card of the session is answered. Repeating the call returns the same result without paying again.',
  })
  @ApiNotFoundResponse({ description: 'STUDY_SESSION_NOT_FOUND' })
  @ApiConflictResponse({ description: 'STUDY_SESSION_INCOMPLETE' })
  completeSession(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CompleteSessionDto> {
    return this.sessions.complete(user, id);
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
