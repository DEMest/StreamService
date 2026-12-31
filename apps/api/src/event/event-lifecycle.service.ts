import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { ApiException } from '../common/api/api-error';
import { executorFilter } from '../org/studio-event-access';
import { PrismaService } from '../prisma/prisma.service';
import { publicEventWhere } from './event-visibility';

export const eventStateSelect = {
  id: true, title: true, publishedAt: true, startedAt: true, endedAt: true,
} satisfies Prisma.EventSelect;

type EventState = Prisma.EventGetPayload<{ select: typeof eventStateSelect }>;
type OwnedEvent = { eventId: string; orgId: string; executorAccountId?: string };

// Если пульт уже использовали, итог последней пары нужен даже после истечения подписки.
const canFinish = {
  OR: [
    { secretaryStartedAt: null },
    { bouts: { none: { startedAt: { not: null }, endedAt: null } } },
  ],
} satisfies Prisma.EventWhereInput;

function calendarDay(now: Date, timeZone: string | null): string {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      }).formatToParts(now);
      const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
      return `${part('year')}-${part('month')}-${part('day')}`;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return now.toISOString().slice(0, 10);
}

@Injectable()
export class EventLifecycleService {
  private readonly logger = new Logger(EventLifecycleService.name);

  constructor(private readonly prisma: PrismaService) {}

  onStreamPublished({ streamId, orgId }: { streamId: string; orgId: string }): void {
    const startedAt = new Date();
    // Планируем запись после выхода из mutex MediaMTX.
    setImmediate(() => {
      void this.prisma.event.updateMany({
        where: {
          ...publicEventWhere, orgId, startedAt: null, endedAt: null,
          venues: { some: { streamId } },
        },
        data: { startedAt },
      }).catch((error) => this.logger.warn(`Не удалось начать турниры потока ${streamId}: ${error}`));
    });
  }

  async startWithBout(
    tx: Prisma.TransactionClient, { startedAt, ...scope }: OwnedEvent & { startedAt: Date },
  ): Promise<void> {
    await this.start(tx, scope, startedAt);
  }

  changeStatus(scope: OwnedEvent, action: 'start' | 'finish'): Promise<EventState> {
    return this.prisma.$transaction(async (tx) => {
      if (action === 'start') return this.start(tx, scope);

      const event = await this.lockPublishedEvent(tx, scope);
      if (event.endedAt) return event;
      if (!event.startedAt) {
        throw new ApiException(HttpStatus.CONFLICT, 'EVENT_NOT_STARTED', 'Сначала начните турнир');
      }
      const endedAt = new Date(Math.max(Date.now(), event.startedAt.getTime()));
      const [finished] = await tx.event.updateManyAndReturn({
        where: { id: scope.eventId, orgId: scope.orgId, ...canFinish }, data: { endedAt }, select: eventStateSelect,
      });
      if (!finished) {
        throw new ApiException(HttpStatus.CONFLICT, 'EVENT_BOUT_LIVE', 'Сначала завершите схватки на всех коврах');
      }
      return finished;
    });
  }

  private async start(tx: Prisma.TransactionClient, scope: OwnedEvent, startedAt?: Date): Promise<EventState> {
    const event = await this.lockPublishedEvent(tx, scope);
    if (event.endedAt) {
      throw new ApiException(HttpStatus.CONFLICT, 'EVENT_FINISHED', 'Турнир уже завершён');
    }
    if (event.startedAt) return event;
    return tx.event.update({
      where: { id: scope.eventId, orgId: scope.orgId }, data: { startedAt: startedAt ?? new Date() },
      select: eventStateSelect,
    });
  }

  private async lockEvent(
    tx: Prisma.TransactionClient, { eventId, orgId, executorAccountId }: OwnedEvent,
  ): Promise<EventState | undefined> {
    // Проверяем схватки отдельным запросом после блокировки. Пока ждали Event,
    // пульт мог записать старт пары, который ещё не виден в снимке этого SELECT.
    const [event] = await tx.$queryRaw<EventState[]>`
      SELECT e.id, e.title, e."publishedAt", e."startedAt", e."endedAt"
      FROM "Event" e JOIN "Organization" o ON o.id = e."orgId"
      WHERE e.id = ${eventId} AND e."orgId" = ${orgId} AND o."isActive"
      FOR NO KEY UPDATE OF e
    `;
    // Назначение тоже могло измениться в ожидании блокировки турнира.
    if (event && executorAccountId && !await tx.event.findUnique({
      where: { id: eventId, orgId, ...executorFilter(executorAccountId) }, select: { id: true },
    })) return;
    return event;
  }

  private async lockPublishedEvent(tx: Prisma.TransactionClient, scope: OwnedEvent): Promise<EventState> {
    const event = await this.lockEvent(tx, scope);
    if (!event) throw new ApiException(HttpStatus.NOT_FOUND, 'EVENT_NOT_FOUND', 'Турнир не найден');
    if (!event.publishedAt) {
      throw new ApiException(HttpStatus.CONFLICT, 'EVENT_NOT_PUBLISHED', 'Сначала опубликуйте турнир');
    }
    return event;
  }

  @Cron('0 * * * * *', { waitForCompletion: true })
  closeExpiredEvents(): Promise<void> {
    return this.finishExpired(new Date());
  }

  async finishExpired(now: Date): Promise<void> {
    const utcDay = calendarDay(now, null);
    // В самом восточном часовом поясе сегодня не позже завтрашнего дня UTC.
    const candidates = await this.prisma.event.findMany({
      where: { ...publicEventWhere, endedAt: null, endsOn: { lte: new Date(utcDay) } },
      select: { id: true, orgId: true, endsOn: true, timeZone: true, startedAt: true },
    });
    for (const { id, orgId, endsOn, timeZone, startedAt } of candidates) {
      if (endsOn.toISOString().slice(0, 10) >= calendarDay(now, timeZone)) continue;
      const endedAt = startedAt && startedAt > now ? startedAt : now;
      await this.prisma.$transaction(async tx => {
        const event = await this.lockEvent(tx, { eventId: id, orgId });
        if (!event?.publishedAt || event.endedAt) return;
        await tx.event.updateMany({
          where: {
            ...publicEventWhere, ...canFinish, id, orgId, endedAt: null, endsOn, timeZone, startedAt,
            venues: { none: { stream: { orgId, isLive: true } } },
          },
          data: { endedAt },
        });
      });
    }
  }
}
