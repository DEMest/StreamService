import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { MediamtxModule } from './mediamtx/mediamtx.module';
import { BridgeModule } from './bridge/bridge.module';
import { AdminModule } from './admin/admin.module';
import { OrgModule } from './org/org.module';
import { PublicModule } from './public/public.module';
import { ChatModule } from './chat/chat.module';
import { RecordingModule } from './recording/recording.module';
import { ThumbnailModule } from './thumbnail/thumbnail.module';
import { StreamModule } from './stream/stream.module';
import { StatsModule } from './stats/stats.module';
import { SeoModule } from './seo/seo.module';
import { SearchModule } from './search/search.module';
import { CapacityModule } from './capacity/capacity.module';
import { AdsModule } from './ads/ads.module';
import { ScoreboardModule } from './event/scoreboard.module';
import { PrometheusModule } from '@willsoto/nestjs-prometheus';
import { BoutHighlightsModule } from './event/bout-highlights.controller';
import { StudioChatModule } from './studio-assistant/studio-chat.module';
import { StudioEventModule } from './org/studio-event.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    PrismaModule,
    AuthModule,
    MediamtxModule,
    AdminModule,
    OrgModule,
    PublicModule,
    ChatModule,
    RecordingModule,
    ThumbnailModule,
    StreamModule,
    StatsModule,
    SeoModule,
    SearchModule,
    CapacityModule,
    AdsModule,
    ScoreboardModule,
    PrometheusModule.register(),
    StudioEventModule,
    StudioChatModule,
    BoutHighlightsModule,
    BridgeModule,
  ],
  controllers: [HealthController],
})
export class AppModule { }
