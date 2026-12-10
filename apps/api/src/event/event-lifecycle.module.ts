import { Module } from '@nestjs/common';
import { EventLifecycleService } from './event-lifecycle.service';

@Module({
  providers: [EventLifecycleService],
  exports: [EventLifecycleService],
})
export class EventLifecycleModule {}
