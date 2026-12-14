import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiException } from '../common/api/api-error';
import { CursorQueryDto, decodeCursor, toCursorPage } from '../common/api/cursor';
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

const studioResultSelect = {
  ...studioBoutSelect,
  recordings: {
    select: {
      startedAt: true, endedAt: true, manifestPath: true, nextAttemptAt: true,
      broadcast: { select: { stream: { select: { orgId: true } } } },
    },
  },
} satisfies Prisma.BoutSelect;

type StudioBout = Prisma.BoutGetPayload<{ select: typeof studioBoutSelect }>;
type StudioResult = Prisma.BoutGetPayload<{ select: typeof studioResultSelect }>;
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

type ClipSource = {
  venueId: string;
  streamId: string | null;
  recordingEnabled: boolean | null;
  broadcastId: string | null;
  quad: number | null;
};

// Снимок для всех ковров и повторная проверка в транзакции старта используют
// одно условие. При старте сохраняем блокировку эфира до привязки записи.
function clipSources(db: Prisma.TransactionClient, orgId: string, eventId: string, venueId?: string) {
  return db.$queryRaw<ClipSource[]>`
    SELECT v.id AS "venueId", s.id AS "streamId", s."recordingEnabled",
      CASE WHEN s."feedMode" = 'composite' THEN v.quad END AS quad,
      (SELECT b.id FROM "Broadcast" b
       WHERE b.id = s."currentBroadcastId" AND b."streamId" = s.id AND s."isLive"
         AND b."endedAt" IS NULL AND b."pausedAt" IS NULL
       ${venueId ? Prisma.sql`FOR KEY SHARE` : Prisma.empty}) AS "broadcastId"
    FROM "Venue" v JOIN "Event" e ON e.id = v."eventId"
    LEFT JOIN "Stream" s ON s.id = v."streamId" AND s."orgId" = e."orgId"
    WHERE e.id = ${eventId} AND e."orgId" = ${orgId}
      ${venueId ? Prisma.sql`AND v.id = ${venueId}` : Prisma.empty}
  `;
}

function missingSource(source?: ClipSource) {
  if (!source?.streamId) return 'no_stream';
  if (!source.broadcastId) return 'offline';
  if (!source.recordingEnabled) return 'recording_off';
}

// Только причину пропуска нельзя восстановить из записи: поток могли
// включить или сменить уже после старта. Берём её из актуальной версии счёта.
function skippedAtStart(bout: StudioBout) {
  const after = undoCandidate(bout)?.after as { clipSkipped?: unknown } | undefined;
  const reason = after?.clipSkipped;
  if (reason === 'no_stream' || reason === 'offline' || reason === 'recording_off') return reason;
}

function clipStatus(bout: StudioResult, orgId: string, source?: ClipSource): StudioBoutDto['clipStatus'] {
  if (!bout.startedAt) return bout.endedAt ? 'no_start' : missingSource(source) ?? 'ready_to_start';
  const job = bout.recordings.find((item) => item.startedAt.getTime() === bout.startedAt?.getTime()
    && item.endedAt?.getTime() === bout.endedAt?.getTime() && item.broadcast.stream.orgId === orgId);
  if (!job) return skippedAtStart(bout) ?? 'unavailable';
  if (!bout.endedAt) return 'linked';
  if (job.manifestPath) return 'ready';
  return job.nextAttemptAt ? 'processing' : 'unavailable';
}

function toStudioBout(bout: StudioResult, orgId: string, canStart: boolean, source?: ClipSource): StudioBoutDto {
  const undo = undoCandidate(bout);
  const canUndo = !!undo && (canStart || boutStatus(restoreScore(undo.before as RecordedScore)) !== 'live');
  return { ...toScoreboardBout(bout, orgId), canUndo, clipStatus: clipStatus(bout, orgId, source) };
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

function nextScore(bout: StudioBout, action: StudioScoreActionDto, undo: ReturnType<typeof undoCandidate>): ScoreState {
  const { kind, redScore, blueScore } = action;
  const status = boutStatus(bout);
  const hasScore = redScore !== undefined && blueScore !== undefined;
  if ((redScore === undefined) !== (blueScore === undefined)) invalidAction('Укажите счёт обоих участников.');
  if (hasScore && (kind === 'start' || kind === 'undo')) invalidAction('Для этого действия счёт не передаётся.');

  switch (kind) {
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
              select: studioResultSelect,
              orderBy: [{ sequence: { sort: 'asc', nulls: 'last' } }, { scheduledAt: 'asc' }, { id: 'asc' }],
            },
          },
          orderBy: { number: 'asc' },
        },
      },
    });
    if (!event) throw new ApiException(HttpStatus.NOT_FOUND, 'EVENT_NOT_FOUND', 'Турнир не найден');
    const canStart = Boolean(event.publishedAt && !event.endedAt);
    const sources = new Map((await clipSources(this.prisma, orgId, eventId)).map((item) => [item.venueId, item]));
    return {
      ...toStudioEvent(event),
      venues: event.venues.map(({ bouts, ...venue }) => ({
        ...venue, bouts: bouts.map((bout) => toStudioBout(bout, orgId, canStart, sources.get(venue.id))),
      })),
    };
  }

  async changeEventStatus(orgId: string, eventId: string, action: 'start' | 'finish'): Promise<StudioEventDto> {
    return toStudioEvent(await this.lifecycle.changeStatus({ orgId, eventId }, action));
  }

  async applyAction(orgId: string, eventId: string, boutId: string, action: StudioScoreActionDto): Promise<StudioBoutDto> {
    const { bout, statusChanged, canStart, source } = await this.prisma.$transaction(async (tx) => {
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
        data: next,
        select: { scoreboardRevision: true },
      });
      if (!updated) revisionConflict();
      const [source] = nextStatus === 'waiting' || (next.startedAt && !current.startedAt)
        ? await clipSources(tx, orgId, eventId, venue.id) : [];
      let clipSkipped = next.startedAt ? skippedAtStart(current) : undefined;
      if (next.startedAt && !current.startedAt) {
        clipSkipped = missingSource(source);
        if (!clipSkipped && source?.broadcastId) {
          const binding = { broadcastId: source.broadcastId, quad: source.quad };
          await tx.boutRecording.upsert({
            where: { boutId_startedAt: { boutId, startedAt: next.startedAt } },
            create: { boutId, startedAt: next.startedAt, ...binding },
            update: { ...binding, endedAt: null, manifestPath: null, nextAttemptAt: null },
          });
        }
      }
      await tx.boutScoreAction.create({
        data: {
          boutId, kind: action.kind, source: 'studio', revision: updated.scoreboardRevision,
          before: recordScore(current), after: { ...recordScore(next), clipSkipped }, undoesActionId: undo?.id,
        },
      });
      if (next.startedAt && current.endedAt?.getTime() !== next.endedAt?.getTime()) {
        await tx.boutRecording.updateMany({
          where: { boutId, startedAt: next.startedAt },
          data: { endedAt: next.endedAt, nextAttemptAt: next.endedAt, manifestPath: null },
        });
      }
      const bout = await tx.bout.findFirstOrThrow({ where, select: studioResultSelect });
      return {
        bout, source, statusChanged: currentStatus !== nextStatus,
        canStart: Boolean(current.event.publishedAt && !current.event.endedAt),
      };
    }, { isolationLevel: 'ReadCommitted' });
    await this.scoreboard.publishBoutUpdate(eventId, boutId, statusChanged ? 'bout_status' : 'bout_score');
    return toStudioBout(bout, orgId, canStart, source);
  }
}
