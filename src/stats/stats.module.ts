import { Module } from '@nestjs/common';
import { StatsController } from './stats.controller.js';
import { StatsService } from './stats.service.js';
import { StudyCalendarService } from './study-calendar.service.js';

@Module({
  controllers: [StatsController],
  providers: [StatsService, StudyCalendarService],
  exports: [StudyCalendarService],
})
export class StatsModule {}
