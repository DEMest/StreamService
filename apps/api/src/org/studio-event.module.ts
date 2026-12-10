import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { StudioEventController } from './studio-event.controller';
import { StudioEventService } from './studio-event.service';
import { StudioGeocodeController } from './studio-geocode.controller';
import { StudioGeocodeService } from './studio-geocode.service';

@Module({
  imports: [StorageModule],
  controllers: [StudioEventController, StudioGeocodeController],
  providers: [StudioEventService, StudioGeocodeService],
})
export class StudioEventModule {}
