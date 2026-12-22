import { Module } from '@nestjs/common';
import { EventLifecycleModule } from '../event/event-lifecycle.module';
import { ScoreboardModule } from '../event/scoreboard.module';
import { StudioEventAccess } from '../org/studio-event-access';
import { StorageModule } from '../storage/storage.module';
import { BridgeController, PublicOverlayController, StudioBridgeController } from './bridge.controller';
import { BridgeService } from './bridge.service';

@Module({
  imports: [ScoreboardModule, EventLifecycleModule, StorageModule],
  controllers: [BridgeController, StudioBridgeController, PublicOverlayController],
  providers: [BridgeService, StudioEventAccess],
})
export class BridgeModule {}
