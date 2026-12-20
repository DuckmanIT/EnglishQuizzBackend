import { Module } from '@nestjs/common';
import { DecksModule } from '../decks/decks.module.js';
import { SrsService } from './srs.service.js';
import { StudyLevelsService } from './study-levels.service.js';
import { StudySessionsService } from './study-sessions.service.js';
import { StudyController } from './study.controller.js';
import { StudyService } from './study.service.js';

@Module({
  imports: [DecksModule],
  controllers: [StudyController],
  providers: [
    StudyService,
    StudySessionsService,
    StudyLevelsService,
    SrsService,
  ],
})
export class StudyModule {}
