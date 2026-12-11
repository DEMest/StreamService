import { Module } from '@nestjs/common';
import { OrgService } from './org.service';
import { OrgController } from './org.controller';
import { MediamtxWebhookController } from './mediamtx-webhook.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { StreamModule } from '../stream/stream.module';
import { RecordingModule } from '../recording/recording.module';
import { ChatModule } from '../chat/chat.module';
import { StorageModule } from '../storage/storage.module';
import { EventLifecycleModule } from '../event/event-lifecycle.module';
import { ScoreboardModule } from '../event/scoreboard.module';
import { StudioScoreboardController } from './studio-scoreboard.controller';
import { StudioScoreboardService } from './studio-scoreboard.service';

@Module({
  imports: [PrismaModule, StreamModule, RecordingModule, ChatModule, StorageModule, ScoreboardModule, EventLifecycleModule],
  providers: [OrgService, StudioScoreboardService],
  controllers: [OrgController, MediamtxWebhookController, StudioScoreboardController],
  exports: [OrgService],
})
export class OrgModule {}
