import { Module } from '@nestjs/common';
import { DecksModule } from '../decks/decks.module.js';
import { FoldersModule } from '../folders/folders.module.js';
import { CommunityController } from './community.controller.js';
import { CommunityService } from './community.service.js';

@Module({
  imports: [DecksModule, FoldersModule],
  controllers: [CommunityController],
  providers: [CommunityService],
})
export class CommunityModule {}
