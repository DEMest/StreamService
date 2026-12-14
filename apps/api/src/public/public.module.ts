import { Module } from '@nestjs/common';
import { PublicController } from './public.controller';
import { PublicStreamsController } from './public-streams.controller';
import { PublicService } from './public.service';
import { ThumbnailModule } from '../thumbnail/thumbnail.module';
import { ContactModule } from '../contact/contact.module';
import { FeedbackModule } from '../feedback/feedback.module';
import { StorageModule } from '../storage/storage.module';
import { EventFeedController } from '../event/event-feed.controller';
import { EventFeedService } from '../event/event-feed.service';
import { EventMapController } from '../event/event-map.controller';
import { EventMapService } from '../event/event-map.service';
import { TournamentEngagementController } from '../event/tournament-engagement.controller';
import { TournamentEngagementService } from '../event/tournament-engagement.service';

@Module({
  imports: [ThumbnailModule, ContactModule, FeedbackModule, StorageModule],
  controllers: [PublicController, PublicStreamsController, EventFeedController, EventMapController, TournamentEngagementController],
  providers: [PublicService, EventFeedService, EventMapService, TournamentEngagementService],
})
export class PublicModule {}
