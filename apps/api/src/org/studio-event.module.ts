import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { StudioEventController } from './studio-event.controller';
import { StudioEventService } from './studio-event.service';

@Module({
  imports: [StorageModule],
  controllers: [StudioEventController],
  providers: [StudioEventService],
})
export class StudioEventModule {}
