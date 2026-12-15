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
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/auth-user.js';
import { ClassesService } from './classes.service.js';
import {
  AssignmentDto,
  ClassDetailDto,
  ClassListDto,
  ClassProgressDto,
  CreateAssignmentDto,
  CreateClassDto,
  JoinClassDto,
  JoinCodeDto,
  UpdateAssignmentDto,
  UpdateClassDto,
} from './dto/class.dto.js';

@ApiTags('classes')
@ApiBearerAuth()
@Controller('classes')
export class ClassesController {
  constructor(private readonly classes: ClassesService) {}

  @Get()
  @ApiOkResponse({
    type: ClassListDto,
    description: 'Classes the caller owns or joined',
  })
  list(@CurrentUser() user: AuthUser): Promise<ClassListDto> {
    return this.classes.list(user);
  }

  @Post()
  @ApiCreatedResponse({ type: ClassDetailDto })
  @ApiUnprocessableEntityResponse({ description: 'CLASS_LIMIT' })
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateClassDto,
  ): Promise<ClassDetailDto> {
    return this.classes.create(user, dto);
  }

  @Post('join')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ClassDetailDto,
    description: 'Also when already in the class',
  })
  @ApiNotFoundResponse({ description: 'CLASS_CODE_INVALID' })
  @ApiConflictResponse({ description: 'CLASS_FULL' })
  join(
    @CurrentUser() user: AuthUser,
    @Body() dto: JoinClassDto,
  ): Promise<ClassDetailDto> {
    return this.classes.join(user, dto.code);
  }

  @Get(':id')
  @ApiOkResponse({ type: ClassDetailDto })
  @ApiNotFoundResponse({ description: 'CLASS_NOT_FOUND' })
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClassDetailDto> {
    return this.classes.get(user, id);
  }

  @Patch(':id')
  @ApiOkResponse({ type: ClassDetailDto })
  @ApiForbiddenResponse({ description: 'CLASS_FORBIDDEN' })
  @ApiNotFoundResponse({ description: 'CLASS_NOT_FOUND' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClassDto,
  ): Promise<ClassDetailDto> {
    return this.classes.update(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Decks and study progress are kept' })
  @ApiForbiddenResponse({ description: 'CLASS_FORBIDDEN' })
  @ApiNotFoundResponse({ description: 'CLASS_NOT_FOUND' })
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.classes.remove(user, id);
  }

  @Post(':id/code')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: JoinCodeDto,
    description: 'A new code; the old one stops working',
  })
  @ApiForbiddenResponse({ description: 'CLASS_FORBIDDEN' })
  @ApiNotFoundResponse({ description: 'CLASS_NOT_FOUND' })
  renewCode(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<JoinCodeDto> {
    return this.classes.renewCode(user, id);
  }

  @Post(':id/leave')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'CLASS_NOT_FOUND' })
  @ApiConflictResponse({ description: 'CLASS_OWNER_CANNOT_LEAVE' })
  leave(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.classes.leave(user, id);
  }

  @Delete(':id/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ description: 'CLASS_FORBIDDEN' })
  @ApiNotFoundResponse({
    description: 'CLASS_NOT_FOUND | CLASS_MEMBER_NOT_FOUND',
  })
  @ApiConflictResponse({ description: 'CLASS_OWNER_CANNOT_LEAVE' })
  removeMember(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    return this.classes.removeMember(user, id, userId);
  }

  @Post(':id/assignments')
  @ApiCreatedResponse({ type: AssignmentDto })
  @ApiBadRequestResponse({
    description: 'CLASS_ASSIGNMENT_TARGET | CLASS_DECK_PRIVATE',
  })
  @ApiForbiddenResponse({ description: 'CLASS_FORBIDDEN' })
  @ApiNotFoundResponse({
    description: 'CLASS_NOT_FOUND | DECK_NOT_FOUND | PATH_NOT_FOUND',
  })
  @ApiConflictResponse({ description: 'CLASS_ALREADY_ASSIGNED' })
  @ApiUnprocessableEntityResponse({ description: 'CLASS_ASSIGNMENT_LIMIT' })
  assign(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateAssignmentDto,
  ): Promise<AssignmentDto> {
    return this.classes.assign(user, id, dto);
  }

  @Patch(':id/assignments/:assignmentId')
  @ApiOkResponse({ type: AssignmentDto })
  @ApiForbiddenResponse({ description: 'CLASS_FORBIDDEN' })
  @ApiNotFoundResponse({
    description: 'CLASS_NOT_FOUND | CLASS_ASSIGNMENT_NOT_FOUND',
  })
  updateAssignment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Body() dto: UpdateAssignmentDto,
  ): Promise<AssignmentDto> {
    return this.classes.updateAssignment(user, id, assignmentId, dto);
  }

  @Delete(':id/assignments/:assignmentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  @ApiForbiddenResponse({ description: 'CLASS_FORBIDDEN' })
  @ApiNotFoundResponse({
    description: 'CLASS_NOT_FOUND | CLASS_ASSIGNMENT_NOT_FOUND',
  })
  removeAssignment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
  ): Promise<void> {
    return this.classes.removeAssignment(user, id, assignmentId);
  }

  @Get(':id/progress')
  @ApiOkResponse({ type: ClassProgressDto })
  @ApiForbiddenResponse({ description: 'CLASS_FORBIDDEN' })
  @ApiNotFoundResponse({ description: 'CLASS_NOT_FOUND' })
  progress(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ClassProgressDto> {
    return this.classes.classProgress(user, id);
  }
}
