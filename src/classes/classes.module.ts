import { Module } from '@nestjs/common';
import { DecksModule } from '../decks/decks.module.js';
import { FoldersModule } from '../folders/folders.module.js';
import { ClassProgressService } from './class-progress.service.js';
import { ClassesController } from './classes.controller.js';
import { ClassesService } from './classes.service.js';

@Module({
  imports: [DecksModule, FoldersModule],
  controllers: [ClassesController],
  providers: [ClassesService, ClassProgressService],
})
export class ClassesModule {}
