import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ApiException } from '../common/api/api-error';
import { CursorQueryDto, decodeCursor, toCursorPage } from '../common/api/cursor';
import { clockSnapshot, type ClockState } from '../event/bout-clock';
import { boutStatus } from '../event/bout-status';
import { EVENT_ID_PATTERN } from '../event/event-feed.dto';
import { EventLifecycleService, eventStateSelect } from '../event/event-lifecycle.service';
import { eventStatus } from '../event/event-status';
import { ScoreboardGateway } from '../event/scoreboard.gateway';
import { scoreboardBoutSelect, toScoreboardBout, type ScoreboardBout } from '../event/scoreboard.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  StudioBoutDto, StudioEventDto, StudioEventsDto, StudioScoreActionDto, StudioScoreboardDto,
} from './studio-scoreboard.dto';

const studioBoutSelect = {
  ...scoreboardBoutSelect,
  scoreActions: {
    where: { kind: { not: 'undo' }, undoneBy: null },
    orderBy: { revision: 'desc' },
    take: 1,
    select: { id: true, before: true, after: true },
  },
} satisfies Prisma.BoutSelect;

type StudioBout = Prisma.BoutGetPayload<{ select: typeof studioBoutSelect }>;
type ScoreState = Pick<ScoreboardBout, 'redScore' | 'blueScore' | 'startedAt' | 'endedAt'>;

function recordScore({ redScore, blueScore, startedAt, endedAt }: ScoreState) {
  return { redScore, blueScore, startedAt: startedAt?.toISOString() ?? null, endedAt: endedAt?.toISOString() ?? null };
}

type RecordedScore = ReturnType<typeof recordScore>;

function restoreScore(score: RecordedScore): ScoreState {
  const { redScore, blueScore, startedAt, endedAt } = score;
  return {
    redScore, blueScore,
    startedAt: startedAt ? new Date(startedAt) : null,
    endedAt: endedAt ? new Date(endedAt) : null,
  };
}

function sameScore(current: RecordedScore, previous: RecordedScore): boolean {
  return current.redScore === previous.redScore && current.blueScore === previous.blueScore
    && current.startedAt === previous.startedAt && current.endedAt === previous.endedAt;
}

function undoCandidate(bout: StudioBout) {
  const action = bout.scoreActions[0];
  // Запись извне могла изменить счёт с момента последнего действия в Студии.
  return action && sameScore(recordScore(bout), action.after as RecordedScore) ? action : undefined;
}

function toStudioBout(bout: StudioBout, orgId: string, canStart: boolean): StudioBoutDto {
  const undo = undoCandidate(bout);
  const canUndo = !!undo && (canStart || boutStatus(restoreScore(undo.before as RecordedScore)) !== 'live');
  return { ...toScoreboardBout(bout, orgId), canUndo };
}

function toStudioEvent(event: Prisma.EventGetPayload<{ select: typeof eventStateSelect }>): StudioEventDto {
  return { id: event.id, title: event.title, isPublished: event.publishedAt !== null, status: eventStatus(event) };
}

function invalidAction(message: string): never {
  throw new ApiException(HttpStatus.BAD_REQUEST, 'INVALID_SCORE_ACTION', message);
}

function revisionConflict(): never {
  throw new ApiException(HttpStatus.CONFLICT, 'SCOREBOARD_CHANGED', 'Счёт уже изменился. Проверьте обновлённое табло.');
}

function boutNotFound(): never {
  throw new ApiException(HttpStatus.NOT_FOUND, 'BOUT_NOT_FOUND', 'Схватка не найдена');
}

export function changeClock(row: ClockState, action: StudioScoreActionDto, now = new Date()): Partial<ClockState> {
  const clock = clockSnapshot(row, now.getTime());
  if (action.redScore !== undefined || action.blueScore !== undefined) invalidAction('Передайте счёт отдельно.');
  switch (action.kind) {
    case 'resumeClock':
      if (clock.running || !clock.remainingMs) invalidAction('Таймер уже идёт или период завершён.');
      return { clockStartedAt: now };
    case 'pauseClock':
      if (!row.clockStartedAt) invalidAction('Таймер остановлен.');
      return { clockStartedAt: null, remainingMs: clock.remainingMs };
    case 'resetClock':
    case 'nextPeriod': {
      const seconds = action.durationSeconds ?? row.periodSeconds;
      return {
        clockStartedAt: null, periodSeconds: seconds, remainingMs: seconds * 1000,
        periodNumber: row.periodNumber + (action.kind === 'nextPeriod' ? 1 : 0),
      };
    }
    default: return invalidAction('Неизвестная команда таймера.');
  }
}

function nextScore(bout: StudioBout, action: StudioScoreActionDto, undo: ReturnType<typeof undoCandidate>): ScoreState {
  const { kind, redScore, blueScore } = action;
  const status = boutStatus(bout);
  const hasScore = redScore !== undefined && blueScore !== undefined;
  if ((redScore === undefined) !== (blueScore === undefined)) invalidAction('Укажите счёт обоих участников.');
  if (hasScore && (kind === 'start' || kind === 'undo')) invalidAction('Для этого действия счёт не передаётся.');

  switch (kind) {
    default: return invalidAction('Неизвестное действие со счётом.');
    case 'undo':
      if (!undo) invalidAction('Нет действия, которое можно отменить.');
      return restoreScore(undo.before as RecordedScore);
    case 'start':
      if (status !== 'waiting') invalidAction('Схватка уже началась или завершилась.');
      return { redScore: bout.redScore, blueScore: bout.blueScore, startedAt: new Date(), endedAt: null };
    case 'score':
      if (status !== 'live') invalidAction('Менять текущий счёт можно во время схватки.');
      if (!hasScore) invalidAction('Укажите счёт обоих участников.');
      if (redScore === bout.redScore && blueScore === bout.blueScore) invalidAction('Счёт не изменился.');
      return { redScore, blueScore, startedAt: bout.startedAt, endedAt: bout.endedAt };
    case 'finish':
      if (status === 'finished') invalidAction('Схватка уже завершилась.');
      if (!hasScore && status === 'waiting') invalidAction('Укажите итоговый счёт обоих участников.');
      return {
        redScore: redScore ?? bout.redScore,
        blueScore: blueScore ?? bout.blueScore,
        startedAt: bout.startedAt,
        endedAt: new Date(Math.max(Date.now(), bout.startedAt?.getTime() ?? 0)),
      };
  }
}

function readEventId(value: unknown): value is { id: string } {
  if (!value || typeof value !== 'object' || !('id' in value)) return false;
  return typeof value.id === 'string' && EVENT_ID_PATTERN.test(value.id);
}

@Injectable()
export class StudioScoreboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scoreboard: ScoreboardGateway,
    private readonly lifecycle: EventLifecycleService,
  ) {}

  async listEvents(orgId: string, query: CursorQueryDto): Promise<StudioEventsDto> {
    const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor, readEventId);
    const rows = await this.prisma.event.findMany({
      where: { orgId, org: { isActive: true }, id: cursor && { lt: cursor.id } },
      select: eventStateSelect,
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    return toCursorPage(rows.map(toStudioEvent), query.limit, ({ id }) => ({ id }));
  }

  async getEvent(orgId: string, eventId: string): Promise<StudioScoreboardDto> {
    const event = await this.prisma.event.findFirst({
      where: { id: eventId, orgId, org: { isActive: true } },
      select: {
        ...eventStateSelect,
        venues: {
          select: {
            id: true, number: true, name: true,
            bouts: {
              where: { eventId },
              select: studioBoutSelect,
              orderBy: [{ sequence: { sort: 'asc', nulls: 'last' } }, { scheduledAt: 'asc' }, { id: 'asc' }],
            },
          },
          orderBy: { number: 'asc' },
        },
      },
    });
    if (!event) throw new ApiException(HttpStatus.NOT_FOUND, 'EVENT_NOT_FOUND', 'Турнир не найден');
    const canStart = Boolean(event.publishedAt && !event.endedAt);
    return {
      ...toStudioEvent(event),
      venues: event.venues.map(({ bouts, ...venue }) => ({
        ...venue, bouts: bouts.map((bout) => toStudioBout(bout, orgId, canStart)),
      })),
    };
  }

  async changeEventStatus(orgId: string, eventId: string, action: 'start' | 'finish'): Promise<StudioEventDto> {
    return toStudioEvent(await this.lifecycle.changeStatus({ orgId, eventId }, action));
  }

  async applyAction(orgId: string, eventId: string, boutId: string, action: StudioScoreActionDto): Promise<StudioBoutDto> {
    const { bout, statusChanged, canStart } = await this.prisma.$transaction(async (tx) => {
      // Ревизия защищает одну схватку. Блокировка ковра сериализует действия
      // над всеми его схватками, включая отмену завершения.
      const [venue] = await tx.$queryRaw<{ id: string }[]>`
        SELECT v.id FROM "Venue" v
        JOIN "Bout" b ON b."venueId" = v.id AND b."eventId" = v."eventId"
        JOIN "Event" e ON e.id = b."eventId"
        JOIN "Organization" o ON o.id = e."orgId"
        WHERE b.id = ${boutId} AND e.id = ${eventId} AND o.id = ${orgId} AND o."isActive"
        FOR NO KEY UPDATE OF v
      `;
      if (!venue) boutNotFound();
      const where = { id: boutId, eventId, venueId: venue.id, event: { orgId, org: { isActive: true } } };
      const current = await tx.bout.findFirst({
        where, select: { ...studioBoutSelect, event: { select: { publishedAt: true, endedAt: true } } },
      });
      if (!current) boutNotFound();
      if (current.scoreboardRevision !== action.revision) revisionConflict();
      if (action.durationSeconds !== undefined && action.kind !== 'resetClock' && action.kind !== 'nextPeriod') {
        invalidAction('Длительность задаётся при сбросе или смене периода.');
      }
      if (['resumeClock', 'pauseClock', 'resetClock', 'nextPeriod'].includes(action.kind)) {
        if (boutStatus(current) !== 'live' || current.event.endedAt || !current.event.publishedAt) {
          invalidAction('Таймер доступен только во время схватки опубликованного турнира.');
        }
        // Триггер версии отслеживает только счёт и границы схватки.
        const result = await tx.bout.updateMany({
          where: { ...where, scoreboardRevision: action.revision },
          data: { ...changeClock(current, action), scoreboardRevision: { increment: 1 } },
        });
        if (!result.count) revisionConflict();
        const bout = await tx.bout.findFirstOrThrow({ where, select: studioBoutSelect });
        return { bout, statusChanged: false, canStart: true };
      }
      const undo = action.kind === 'undo' ? undoCandidate(current) : undefined;
      const next = nextScore(current, action, undo);
      const currentStatus = boutStatus(current);
      const nextStatus = boutStatus(next);
      if (currentStatus !== 'live' && nextStatus === 'live' && next.startedAt) {
        const occupied = await tx.bout.findFirst({
          where: { eventId, venueId: venue.id, id: { not: boutId }, startedAt: { not: null }, endedAt: null },
          select: { id: true },
        });
        if (occupied) {
          throw new ApiException(HttpStatus.CONFLICT, 'VENUE_BOUT_LIVE', 'На этом ковре уже идёт другая схватка.');
        }
        await this.lifecycle.startWithBout(tx, { eventId, orgId, startedAt: next.startedAt });
      }

      // Триггер повышает версию вместе со счётом. Из двух запросов с одной
      // версией только один меняет строку и попадает в журнал.
      const [updated] = await tx.bout.updateManyAndReturn({
        where: { ...where, scoreboardRevision: action.revision },
        data: {
          ...next,
          ...(currentStatus === 'live' && nextStatus !== 'live' && {
            clockStartedAt: null, remainingMs: clockSnapshot(current).remainingMs,
          }),
          ...(nextStatus === 'waiting' && { periodNumber: 1, remainingMs: current.periodSeconds * 1000 }),
        },
        select: { scoreboardRevision: true },
      });
      if (!updated) revisionConflict();
      await tx.boutScoreAction.create({
        data: {
          boutId, kind: action.kind, source: 'studio', revision: updated.scoreboardRevision,
          before: recordScore(current), after: recordScore(next), undoesActionId: undo?.id,
        },
      });
      if (next.startedAt && !current.startedAt) {
        const [source] = await tx.$queryRaw<{ broadcastId: string; quad: number | null }[]>`
          SELECT b.id AS "broadcastId", CASE WHEN s."feedMode" = 'composite' THEN v.quad END AS quad
          FROM "Venue" v JOIN "Stream" s ON s.id = v."streamId"
          JOIN "Broadcast" b ON b.id = s."currentBroadcastId" AND b."streamId" = s.id
          WHERE v.id = ${venue.id} AND s."orgId" = ${orgId} AND s."isLive" AND s."recordingEnabled"
            AND b."endedAt" IS NULL
          FOR KEY SHARE OF b
        `;
        if (source) {
          await tx.boutRecording.upsert({
            where: { boutId_startedAt: { boutId, startedAt: next.startedAt } },
            create: { boutId, startedAt: next.startedAt, ...source },
            update: { ...source, endedAt: null, manifestPath: null, nextAttemptAt: null },
          });
        }
      }
      if (next.startedAt && current.endedAt?.getTime() !== next.endedAt?.getTime()) {
        await tx.boutRecording.updateMany({
          where: { boutId, startedAt: next.startedAt },
          data: { endedAt: next.endedAt, nextAttemptAt: next.endedAt, manifestPath: null },
        });
      }
      const bout = await tx.bout.findFirstOrThrow({ where, select: studioBoutSelect });
      return {
        bout, statusChanged: currentStatus !== nextStatus,
        canStart: Boolean(current.event.publishedAt && !current.event.endedAt),
      };
    }, { isolationLevel: 'ReadCommitted' });
    await this.scoreboard.publishBoutUpdate(eventId, boutId, statusChanged ? 'bout_status' : 'bout_score');
    return toStudioBout(bout, orgId, canStart);
  }
}
