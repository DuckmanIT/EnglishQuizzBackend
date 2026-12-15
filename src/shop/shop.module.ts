import { Module } from '@nestjs/common';
import { StatsModule } from '../stats/stats.module.js';
import { ShopController } from './shop.controller.js';
import { ShopService } from './shop.service.js';

@Module({
  imports: [StatsModule],
  controllers: [ShopController],
  providers: [ShopService],
})
export class ShopModule {}
