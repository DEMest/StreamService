import { Module } from '@nestjs/common';
import { ScoreboardController } from './scoreboard.controller';
import { ScoreboardGateway } from './scoreboard.gateway';
import { ScoreboardService } from './scoreboard.service';

@Module({
  controllers: [ScoreboardController],
  providers: [ScoreboardService, ScoreboardGateway],
  exports: [ScoreboardGateway],
})
export class ScoreboardModule {}
