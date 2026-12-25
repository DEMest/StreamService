import { Module } from '@nestjs/common';
import { register } from 'prom-client';
import { ArchiveCdnController } from './archive-cdn.controller';
import { ArchiveCdnMetrics } from './archive-cdn.metrics';
import { ArchiveCdnService } from './archive-cdn.service';
import { BoutRecordingService } from './bout-recording.service';
import { RecordingService } from './recording.service';
import { RecordingController } from './recording.controller';
import { LiveAccessCache } from './live-access-cache';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [StorageModule],
  controllers: [RecordingController, ArchiveCdnController],
  providers: [
    RecordingService, BoutRecordingService, LiveAccessCache, ArchiveCdnService,
    { provide: ArchiveCdnMetrics, useFactory: () => new ArchiveCdnMetrics(register) },
  ],
  exports: [RecordingService, LiveAccessCache],
})
export class RecordingModule {}
