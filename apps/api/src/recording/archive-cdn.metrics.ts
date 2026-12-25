import { Counter, Histogram, Registry } from 'prom-client';

/** Только фиксированные метки. Идентификаторы записей и подписанные пути здесь не нужны. */
export class ArchiveCdnMetrics {
  readonly head: Histogram<'source'>;
  readonly blocks: Histogram<'result'>;
  readonly bytes: Counter;

  constructor(registry: Registry) {
    this.head = new Histogram({
      name: 'archive_cdn_head_seconds',
      help: 'Время проверки версии в S3 при сборке плейлиста или запросе HEAD к источнику.',
      labelNames: ['source'],
      registers: [registry],
    });
    this.blocks = new Histogram({
      name: 'archive_cdn_origin_block_seconds',
      help: 'Время запроса фрагмента на источнике, включая проверку версии и передачу.',
      labelNames: ['result'],
      registers: [registry],
    });
    this.bytes = new Counter({
      name: 'archive_cdn_origin_bytes_total',
      help: 'Байты полностью отданных источником фрагментов MP4.',
      registers: [registry],
    });
  }
}
