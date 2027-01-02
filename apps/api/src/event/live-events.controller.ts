import { Controller, MessageEvent, Sse } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import { distinctUntilChanged, exhaustMap, interval, map, merge, Observable, shareReplay, timer } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { eventStatusWhereSql } from './event-status';
import { publicEventWhereSql } from './event-visibility';

@ApiTags('events')
@Controller('v1/public')
export class LiveEventsController {
  constructor(private readonly db: PrismaService) {}

  // Один снимок на процесс API независимо от числа слушателей. При отключении
  // последнего клиента refCount останавливает таймер и сбрасывает снимок.
  private readonly snapshots = timer(0, 2000).pipe(
    exhaustMap(async () => {
      const rows = await this.db.$queryRaw<{ id: string }[]>`
        SELECT DISTINCT e.id FROM "Stream" s
        JOIN "Venue" v ON v."streamId" = s.id
        JOIN "Event" e ON e.id = v."eventId" AND e."orgId" = s."orgId"
        JOIN "Organization" o ON o.id = e."orgId"
        WHERE s."isPublic" AND s."isLive" AND ${publicEventWhereSql} AND ${eventStatusWhereSql.live}
        ORDER BY e.id
      `;
      return JSON.stringify({ live: rows.map(row => row.id) });
    }),
    distinctUntilChanged(),
    map(data => ({ data })),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  @Sse('live-events')
  @ApiProduces('text/event-stream')
  @ApiOkResponse({
    description: 'Полный снимок в поле data: {"live":["eventId"]}. Пустой объект — проверка соединения.',
    schema: { type: 'string' },
  })
  @ApiOperation({ summary: 'SSE: идентификаторы публичных турниров с прямым эфиром при подключении и изменениях' })
  listen(): Observable<MessageEvent> {
    return merge(this.snapshots, interval(20000).pipe(map(() => ({ data: '{}' }))));
  }
}
