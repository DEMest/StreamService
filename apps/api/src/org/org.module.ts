import { Module } from '@nestjs/common';
import { NotifyModule } from '../notify/notify.module';
import { YookassaModule } from '../yookassa/yookassa.module';
import { StudioEventAccess } from './studio-event-access';
import { SecretaryAccessController } from './secretary-access.controller';
import { SecretaryAccessService } from './secretary-access.service';
import { SecretaryController } from './secretary.controller';
import { SecretaryService } from './secretary.service';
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
import { StudioTestPaymentsController } from './studio-test-payments.controller';
import { StudioTestPaymentsService } from './studio-test-payments.service';

@Module({
  imports: [
    PrismaModule, StreamModule, RecordingModule, ChatModule, StorageModule, ScoreboardModule, EventLifecycleModule, NotifyModule,
    YookassaModule,
  ],
  providers: [
    StudioEventAccess, OrgService, StudioScoreboardService, SecretaryAccessService, SecretaryService, StudioTestPaymentsService,
  ],
  controllers: [
    OrgController, MediamtxWebhookController, StudioScoreboardController, SecretaryAccessController, SecretaryController,
    StudioTestPaymentsController,
  ],
  exports: [OrgService],
})
export class OrgModule {}
