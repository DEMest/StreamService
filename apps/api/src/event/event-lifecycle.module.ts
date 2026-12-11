import { Module } from '@nestjs/common';
import { NotifyModule } from '../notify/notify.module';
import { EventLifecycleService } from './event-lifecycle.service';
import { TournamentStartEmailService } from './tournament-start-email.service';

@Module({
  imports: [NotifyModule],
  providers: [EventLifecycleService, TournamentStartEmailService],
  exports: [EventLifecycleService],
})
export class EventLifecycleModule {}
