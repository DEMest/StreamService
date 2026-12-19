import { Module } from '@nestjs/common';
import { EventLifecycleModule } from '../event/event-lifecycle.module';
import { ScoreboardModule } from '../event/scoreboard.module';
import { StudioEventAccess } from '../org/studio-event-access';
import { BridgeController, StudioBridgeController } from './bridge.controller';
import { BridgeService } from './bridge.service';

@Module({
  imports: [ScoreboardModule, EventLifecycleModule],
  controllers: [BridgeController, StudioBridgeController],
  providers: [BridgeService, StudioEventAccess],
})
export class BridgeModule {}
