import { Global, Module } from '@nestjs/common';
import { register } from 'prom-client';
import { StatsMetrics } from './stats.metrics';
import { StatsService } from './stats.service';

/**
 * Global: счётчик зрителей дёргается из RecordingController (модуль recording),
 * а снимок статистики отдаёт StreamController — заводить перекрёстные импорты
 * ради одного сервиса-синглтона с состоянием в памяти ни к чему.
 *
 * Prometheus пишет в тот же реестр, что отдаёт /metrics. Второй опрос MediaMTX не нужен.
 */
@Global()
@Module({
  providers: [
    { provide: StatsMetrics, useFactory: () => new StatsMetrics(register) },
    StatsService,
  ],
  exports: [StatsService],
})
export class StatsModule {}
