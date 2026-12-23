import { Module } from '@nestjs/common';
import { SourcesModule } from '../catalog/sources.module';
import { NotifyModule } from '../notify/notify.module';
import { StorageModule } from '../storage/storage.module';
import { StudioEventAccess } from './studio-event-access';
import { StudioExecutorController } from './studio-executor.controller';
import { StudioExecutorService } from './studio-executor.service';
import { StudioEventController } from './studio-event.controller';
import { StudioEventService } from './studio-event.service';
import { StudioGeocodeController } from './studio-geocode.controller';
import { StudioGeocodeService } from './studio-geocode.service';

@Module({
  imports: [StorageModule, SourcesModule, NotifyModule],
  controllers: [StudioExecutorController, StudioEventController, StudioGeocodeController],
  providers: [StudioEventAccess, StudioExecutorService, StudioEventService, StudioGeocodeService],
})
export class StudioEventModule {}
