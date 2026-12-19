import { Module } from '@nestjs/common';
import { SourcesModule } from '../catalog/sources.module';
import { StorageModule } from '../storage/storage.module';
import { StudioEventController } from './studio-event.controller';
import { StudioEventService } from './studio-event.service';
import { StudioGeocodeController } from './studio-geocode.controller';
import { StudioGeocodeService } from './studio-geocode.service';

@Module({
  imports: [StorageModule, SourcesModule],
  controllers: [StudioEventController, StudioGeocodeController],
  providers: [StudioEventService, StudioGeocodeService],
})
export class StudioEventModule {}
