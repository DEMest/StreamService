import { Module } from '@nestjs/common';
import { CatalogCache } from './catalog-cache';
import { CatalogHttp } from './catalog-http';
import { HistoricalSource } from './historical.source';
import { UwwSource } from './uww.source';

@Module({
  providers: [CatalogCache, CatalogHttp, UwwSource, HistoricalSource],
  exports: [CatalogCache, UwwSource, HistoricalSource],
})
export class SourcesModule {}
