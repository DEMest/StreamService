import { Counter, Histogram, Registry } from 'prom-client';

/** Только фиксированные метки. Идентификаторы записей и подписанные пути здесь не нужны. */
export class ArchiveCdnMetrics {
  readonly head: Histogram<'source'>;
  readonly blocks: Histogram<'result'>;
  readonly bytes: Counter;

  constructor(registry: Registry) {
    this.head = new Histogram({
      name: 'archive_cdn_head_seconds',
      help: 'Время проверки версии в S3 до перенаправления или чтения на источнике.',
      labelNames: ['source'],
      registers: [registry],
    });
    this.blocks = new Histogram({
      name: 'archive_cdn_origin_block_seconds',
      help: 'Время запроса блока на источнике, включая проверку версии и передачу.',
      labelNames: ['result'],
      registers: [registry],
    });
    this.bytes = new Counter({
      name: 'archive_cdn_origin_bytes_total',
      help: 'Байты полностью отданных источником блоков MP4.',
      registers: [registry],
    });
  }
}
