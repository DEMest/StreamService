import { ScoreboardModule } from '../event/scoreboard.module';
import { Module } from '@nestjs/common';
import { AthleteCatalogController } from '../catalog/athlete-catalog.controller';
import { AthleteCatalogService } from '../catalog/athlete-catalog.service';
import { CatalogGeoService } from '../catalog/catalog-geo.service';
import { CatalogService } from '../catalog/catalog.service';
import { SourcesModule } from '../catalog/sources.module';
import { PublicController } from './public.controller';
import { PublicStreamsController } from './public-streams.controller';
import { PublicService } from './public.service';
import { ThumbnailModule } from '../thumbnail/thumbnail.module';
import { ContactModule } from '../contact/contact.module';
import { FeedbackModule } from '../feedback/feedback.module';
import { StorageModule } from '../storage/storage.module';
import { GlobalBoutsController, EventFeedController } from '../event/event-feed.controller';
import { BoutCommentsController } from '../event/bout-comments.controller';
import { BoutCommentsService } from '../event/bout-comments.service';
import { LiveEventsController } from '../event/live-events.controller';
import { EventFeedService } from '../event/event-feed.service';
import { EventMapController } from '../event/event-map.controller';
import { EventMapService } from '../event/event-map.service';
import { TournamentEngagementController } from '../event/tournament-engagement.controller';
import { TournamentEngagementService } from '../event/tournament-engagement.service';

@Module({
  imports: [ScoreboardModule, ThumbnailModule, ContactModule, FeedbackModule, StorageModule, SourcesModule],
  controllers: [LiveEventsController, PublicController, PublicStreamsController, GlobalBoutsController, EventFeedController, EventMapController, TournamentEngagementController,
    AthleteCatalogController, BoutCommentsController],
  providers: [PublicService, EventFeedService, EventMapService, TournamentEngagementService, CatalogService,
    CatalogGeoService, AthleteCatalogService, BoutCommentsService],
  exports: [CatalogService, AthleteCatalogService],
})
export class PublicModule {}
