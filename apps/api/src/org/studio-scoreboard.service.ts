import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiException } from '../common/api/api-error';
import { CursorQueryDto, decodeCursor, toCursorPage } from '../common/api/cursor';
import { clockSnapshot, type ClockState } from '../event/bout-clock';
import { boutStatus } from '../event/bout-status';
import { EVENT_ID_PATTERN, EventVenueParamsDto } from '../event/event-feed.dto';
import { EventLifecycleService, eventStateSelect } from '../event/event-lifecycle.service';
import { eventStatus } from '../event/event-status';
import { ScoreboardGateway } from '../event/scoreboard.gateway';
import { toScoreboardBout } from '../event/scoreboard.service';
import { PrismaService } from '../prisma/prisma.service';
import { boutInterruption } from '../recording/bout-recording-path';
import {
  StudioBoutDto, StudioEventDto, StudioEventsDto, StudioScoreActionDto, StudioScoreboardDto,
} from './studio-scoreboard.dto';
import { deskExecutorSelect, deskPermissions, SecretaryActor, secretaryEnabled, secretarySelect } from './secretary-access-policy';
import {
  SecretaryActionDto, SecretaryBoutDto, SecretaryBoutParamsDto, SecretaryParticipantsDto, SecretaryQuickStartDto,
} from './secretary.dto';
import { type EventAccess, executorFilter, type StudioScope } from './studio-event-access';
import {
  RecordedScore, ScoreState, StudioBout, recordScore, recordWrestlingScore, restoreScore, restoreWrestlingScore,
  studioBoutSelect, toSecretaryBout, undoCandidate, wrestlingUndo,
} from './studio-score-state';
import { nextWrestlingScore } from './wrestling-score';

const actionBoutSelect = { ...studioBoutSelect, arenaNumber: true } satisfies Prisma.BoutSelect;
const studioResultSelect = {
  ...actionBoutSelect,
  recordings: {
    select: {
      startedAt: true, endedAt: true, manifestPath: true, nextAttemptAt: true,
      broadcast: { select: { stream: { select: { orgId: true } } } },
    },
  },
} satisfies Prisma.BoutSelect;

type StudioResult = Prisma.BoutGetPayload<{ select: typeof studioResultSelect }>;
type SecretaryCommand = {
  actor: SecretaryActor;
  venueId: string;
  action: SecretaryActionDto | (SecretaryParticipantsDto & { kind: 'participants' });
  quick?: { redLabel: string | null; blueLabel: string | null; weightClass: string | null };
};
type Command = SecretaryCommand | (EventAccess & { action: StudioScoreActionDto });
type LockedVenue = { scoreSource: string; id: string; orgId: string; secretaryAccountId: string | null; assignmentVersion: number };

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
  if (job.manifestPath) return boutInterruption(job.manifestPath) ? 'partial' : 'ready';
  return job.nextAttemptAt ? 'processing' : 'unavailable';
}

function waitingForArena(bout: Prisma.BoutGetPayload<{ select: typeof actionBoutSelect }>, orgId: string) {
  return bout.arenaNumber !== null && boutStatus(bout) === 'waiting' &&
    (bout.redAthlete?.orgId !== orgId || bout.blueAthlete?.orgId !== orgId);
}

function toStudioBout(bout: StudioResult, orgId: string, canStart: boolean, source?: ClipSource): StudioBoutDto {
  const undo = undoCandidate(bout);
  const canUndo = !!undo && (canStart || boutStatus(restoreScore(undo.before as RecordedScore)) !== 'live');
  return {
    ...toScoreboardBout(bout, orgId), canUndo, clipStatus: clipStatus(bout, orgId, source),
    ...(waitingForArena(bout, orgId) && { waitingForArena: true }),
  };
}

function toStudioEvent(event: Prisma.EventGetPayload<{ select: typeof eventStateSelect }>): StudioEventDto {
  return { id: event.id, title: event.title || 'Турнир без названия', isPublished: event.publishedAt !== null, status: eventStatus(event) };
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

// Для записи баллов и передачи прав порядок один и тот же — ковёр, затем турнир.
// Доступ проверяется повторно после ожидания блокировок.
async function lockVenue(tx: Prisma.TransactionClient, eventId: string, boutId: string, command: Command) {
  const orgId = 'actor' in command ? command.actor.orgId : command.orgId;
  const accountId = 'actor' in command ? command.actor.accountId : null;
  const quick = 'actor' in command && command.quick;
  const scope = Prisma.sql`
    FROM "Venue" v
    JOIN "Event" e ON e.id = v."eventId"
    JOIN "Organization" o ON o.id = e."orgId"
    WHERE e.id = ${eventId} AND o."isActive"
      ${'actor' in command ? Prisma.sql`AND v.id = ${command.venueId}` : Prisma.empty}
      AND (o.id = ${orgId ?? null} OR EXISTS (
        SELECT 1 FROM "ExecutorEvent" grant_event JOIN "StudioExecutor" x ON x.id = grant_event."executorId"
        WHERE grant_event."eventId" = e.id AND x."orgId" = o.id AND x."accountId" = ${orgId ? null : accountId ?? null}
      ) OR
        (v."secretaryAccountId" = ${accountId ?? null} AND e."endedAt" IS NULL AND e."publishedAt" IS NOT NULL))
  `;
  if (quick) {
    // Как в StudioEventService.inOrg, выдаём номер в очереди последовательно с ручным вводом и импортом.
    await tx.$queryRaw`SELECT o.id ${scope} FOR NO KEY UPDATE OF o`;
  }
  const [venue] = await tx.$queryRaw<LockedVenue[]>`
    SELECT v.id, v."scoreSource", e."orgId", v."secretaryAccountId", v."assignmentVersion" ${scope}
    ${quick ? Prisma.empty : Prisma.sql`AND EXISTS (
      SELECT 1 FROM "Bout" b WHERE b.id = ${boutId} AND b."venueId" = v.id AND b."eventId" = e.id
    )`}
    FOR NO KEY UPDATE OF v
  `;
  if (!venue) boutNotFound();
  await tx.$queryRaw`
    SELECT id FROM "Event" WHERE id = ${eventId} AND "orgId" = ${venue.orgId} FOR NO KEY UPDATE
  `;
  return venue;
}

function checkSecretary(
  { actor, action }: SecretaryCommand, venue: LockedVenue,
  event: Parameters<typeof secretaryEnabled>[0] & {
    publishedAt: Date | null; startedAt: Date | null; endedAt: Date | null;
    executors?: { canAssignSecretaries: boolean }[];
  },
) {
  const { organizer } = deskPermissions(actor, venue.orgId, event.executors);
  const assigned = actor.accountId && actor.accountId === venue.secretaryAccountId;
  if (!organizer && (!assigned || !event.publishedAt || event.endedAt || !secretaryEnabled(event))) boutNotFound();
  if (!secretaryEnabled(event)) {
    throw new ApiException(HttpStatus.CONFLICT, 'SECRETARY_DISABLED', 'Проверьте подписку и профиль турнира.');
  }
  if (action.kind === 'correct' && !organizer) {
    throw new ApiException(HttpStatus.FORBIDDEN, 'ORGANIZER_REQUIRED', 'Исправить итог может только организатор.');
  }
  const archiveEdit = organizer && event.endedAt && action.kind === 'participants';
  if (action.assignmentVersion !== venue.assignmentVersion ||
      (!archiveEdit && action.kind !== 'correct' && venue.secretaryAccountId && !assigned)) {
    throw new ApiException(HttpStatus.CONFLICT, 'ASSIGNMENT_CHANGED', 'Проверьте ответственного на ковре.');
  }
  if (event.endedAt && !archiveEdit) throw new ApiException(HttpStatus.CONFLICT, 'EVENT_FINISHED', 'Турнир завершён.');
  if (!event.publishedAt || !event.startedAt) {
    throw new ApiException(HttpStatus.CONFLICT, 'EVENT_NOT_STARTED', 'Сначала организатор должен начать турнир.');
  }
}

async function prepareSecretaryAction(
  tx: Prisma.TransactionClient, command: SecretaryCommand, current: StudioBout, orgId: string,
) {
  const { action, actor } = command;
  const { actorId } = actor;
  const source = actor.accountId ? 'secretary_account' : 'secretary_org';
  const commandId = action.commandId.toLowerCase();
  const payload = { ...action, ...command.quick, commandId };
  const canonical = JSON.stringify(payload, Object.keys(payload).sort());
  const commandHash = createHash('sha256').update(canonical).digest('hex');
  const previous = await tx.boutScoreAction.findUnique({
    where: { boutId_commandId: { boutId: current.id, commandId } },
    select: { commandHash: true, actorId: true, source: true },
  });
  if (previous) {
    if (previous.commandHash !== commandHash || previous.actorId !== actorId || previous.source !== source) {
      throw new ApiException(HttpStatus.CONFLICT, 'COMMAND_CONFLICT', 'Этот идентификатор команды уже использован.');
    }
    return null;
  }
  if (current.scoreboardRevision !== action.revision) revisionConflict();
  if (action.kind === 'participants') {
    if (!current.quickStart) invalidAction('Уточнить подписи можно только у быстрой схватки.');
    const labels = { redLabel: action.redLabel.trim() || null, blueLabel: action.blueLabel.trim() || null };
    if (labels.redLabel === current.redLabel && labels.blueLabel === current.blueLabel) {
      invalidAction('Подписи участников не изменились.');
    }
    const score = recordWrestlingScore(current);
    return {
      labels,
      journal: {
        kind: action.kind, actorId, source, commandId, commandHash, label: 'Уточнение участников',
        before: { ...score, redLabel: current.redLabel, blueLabel: current.blueLabel },
        after: { ...score, ...labels },
      },
    };
  }
  if (!command.quick && boutStatus(current) === 'waiting' &&
      (current.redAthlete?.orgId !== orgId || current.blueAthlete?.orgId !== orgId)) {
    invalidAction('Укажите обоих участников схватки.');
  }
  const undo = action.kind === 'undo' ? wrestlingUndo(current) : undefined;
  const { next, label } = nextWrestlingScore(current, action, undo && restoreWrestlingScore(undo.before));
  // Подборка лучших моментов учитывает только реальные приёмы.
  const reason = action.reason?.trim();
  const kind = action.kind !== 'score' ? action.kind
    : action.points === -1 ? 'adjustment' : reason === 'action' ? 'score' : 'penalty';
  return {
    next,
    journal: {
      kind, actorId, source, commandId, commandHash, label: undo ? `Отмена · ${undo.label}` : label,
      before: recordWrestlingScore(current), undoesActionId: undo?.id,
      after: { ...recordWrestlingScore(next), corner: action.corner, points: action.points, reason },
    },
  };
}

function prepareStudioAction(current: StudioBout, action: StudioScoreActionDto, actorId?: string) {
  if (current.scoreboardRevision !== action.revision) revisionConflict();
  const undo = action.kind === 'undo' ? undoCandidate(current) : undefined;
  const next = nextScore(current, action, undo);
  return {
    next,
    journal: {
      kind: action.kind, source: 'studio', actorId, before: recordScore(current), after: recordScore(next), undoesActionId: undo?.id,
    },
  };
}

export async function bindBoutRecording(
  tx: Prisma.TransactionClient, orgId: string, eventId: string, current: StudioBout, next: ScoreState,
) {
  const boutId = current.id;
  const [source] = boutStatus(next) === 'waiting' || (next.startedAt && !current.startedAt)
    ? await clipSources(tx, orgId, eventId, current.venueId) : [];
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
  if (next.startedAt && current.endedAt?.getTime() !== next.endedAt?.getTime()) {
    await tx.boutRecording.updateMany({
      where: { boutId, startedAt: next.startedAt },
      data: { endedAt: next.endedAt, nextAttemptAt: next.endedAt, manifestPath: null },
    });
  }
  return { source, clipSkipped };
}

@Injectable()
export class StudioScoreboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scoreboard: ScoreboardGateway,
    private readonly lifecycle: EventLifecycleService,
  ) {}

  async listEvents(scope: StudioScope, query: CursorQueryDto): Promise<StudioEventsDto> {
    const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor, readEventId);
    const rows = await this.prisma.event.findMany({
      where: {
        ...('orgId' in scope ? scope : executorFilter(scope.executorAccountId)),
        org: { isActive: true }, id: cursor && { lt: cursor.id },
      },
      select: eventStateSelect,
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    return toCursorPage(rows.map(toStudioEvent), query.limit, ({ id }) => ({ id }));
  }

  async getEvent({ orgId, executorAccountId }: EventAccess, eventId: string): Promise<StudioScoreboardDto> {
    const event = await this.prisma.event.findFirst({
      where: { id: eventId, orgId, ...executorFilter(executorAccountId), org: { isActive: true } },
      select: {
        ...eventStateSelect, secretaryProfile: true,
        venues: {
          select: {
            id: true, number: true, name: true, scoreSource: true,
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
      ...(event.secretaryProfile && { secretaryEnabled: true }),
      venues: event.venues.map(({ bouts, scoreSource, ...venue }) => ({
        ...(scoreSource !== 'legacy' && { scoreSource }),
        ...venue, bouts: bouts.map((bout) => toStudioBout(bout, orgId, canStart, sources.get(venue.id))),
      })),
    };
  }

  async changeEventStatus(scope: EventAccess, eventId: string, action: 'start' | 'finish'): Promise<StudioEventDto> {
    return toStudioEvent(await this.lifecycle.changeStatus({ ...scope, eventId }, action));
  }

  async applyAction(scope: EventAccess, eventId: string, boutId: string, action: StudioScoreActionDto): Promise<StudioBoutDto> {
    const { bout, canStart, source } = await this.writeAction(eventId, boutId, { ...scope, action });
    return toStudioBout(bout, scope.orgId, canStart, source);
  }

  async applySecretaryAction(
    actor: SecretaryActor, { eventId, venueId, boutId }: SecretaryBoutParamsDto, action: SecretaryActionDto,
  ): Promise<SecretaryBoutDto> {
    const { bout, orgId } = await this.writeAction(eventId, boutId, { actor, venueId, action });
    return toSecretaryBout(bout, orgId);
  }

  async quickStart(
    actor: SecretaryActor, { eventId, venueId }: EventVenueParamsDto, input: SecretaryQuickStartDto,
  ): Promise<SecretaryBoutDto> {
    const { commandId, assignmentVersion } = input;
    // При повторной доставке находим ту же схватку, не раскрывая UUID команды в публичном ID.
    const boutId = createHash('sha256').update([eventId, venueId, commandId.toLowerCase()].join('/')).digest('hex');
    const { bout, orgId } = await this.writeAction(eventId, boutId, {
      actor, venueId, action: { kind: 'start', revision: 0, commandId, assignmentVersion },
      quick: {
        redLabel: input.redLabel?.trim() || null, blueLabel: input.blueLabel?.trim() || null,
        weightClass: input.weightClass?.trim() || null,
      },
    });
    return toSecretaryBout(bout, orgId);
  }

  async setParticipants(
    actor: SecretaryActor, { eventId, venueId, boutId }: SecretaryBoutParamsDto, input: SecretaryParticipantsDto,
  ): Promise<SecretaryBoutDto> {
    const { bout, orgId } = await this.writeAction(eventId, boutId, {
      actor, venueId, action: { ...input, kind: 'participants' },
    });
    return toSecretaryBout(bout, orgId);
  }

  private async writeAction(eventId: string, boutId: string, command: Command) {
    const result = await this.prisma.$transaction(async (tx) => {
      const venue = await lockVenue(tx, eventId, boutId, command);
      const { orgId } = venue;
      const executorAccountId = 'actor' in command ? undefined : command.executorAccountId;
      const where = {
        id: boutId, eventId, venueId: venue.id, event: { orgId, ...executorFilter(executorAccountId), org: { isActive: true } },
      };
      const event = await tx.event.findFirst({
        where: { id: eventId, ...where.event },
        select: {
          ...eventStateSelect, ...secretarySelect,
          executors: 'actor' in command ? deskExecutorSelect(command.actor) : false,
        },
      });
      if (!event) boutNotFound();
      if (venue.scoreSource === 'uww' || (venue.scoreSource === 'manual' && 'actor' in command)) {
        throw new ApiException(HttpStatus.CONFLICT, 'SOURCE_CHANGED', 'На ковре выбран другой источник счёта.');
      }
      if ('actor' in command) {
        checkSecretary(command, venue, event);
      } else if (venue.scoreSource === 'secretary' || (venue.scoreSource === 'legacy' && event.secretaryProfile)) {
        // До первого старта организатор может явно выключить профиль и отозвать назначения.
        throw new ApiException(HttpStatus.CONFLICT, 'SECRETARY_REQUIRED', 'Откройте пульт «Секретарь».');
      }
      let current = await tx.bout.findFirst({ where, select: actionBoutSelect });
      if ('actor' in command && command.quick) {
        if (current && !current.quickStart) boutNotFound();
        if (!current) {
          const scope = { eventId, venueId: venue.id };
          const { _max } = await tx.bout.aggregate({ where: scope, _max: { sequence: true } });
          current = await tx.bout.create({
            data: { id: boutId, ...scope, ...command.quick, quickStart: true, sequence: (_max.sequence ?? 0) + 1 },
            select: actionBoutSelect,
          });
        }
      }
      if (!current) boutNotFound();
      if (!('actor' in command)) {
        const { action } = command;
        if (current.scoreboardRevision !== action.revision) revisionConflict();
        if (action.durationSeconds !== undefined && action.kind !== 'resetClock' && action.kind !== 'nextPeriod') {
          invalidAction('Длительность задаётся при сбросе или смене периода.');
        }
        if (['resumeClock', 'pauseClock', 'resetClock', 'nextPeriod'].includes(action.kind)) {
          if (boutStatus(current) !== 'live' || event.endedAt || !event.publishedAt) {
            invalidAction('Таймер доступен только во время схватки опубликованного турнира.');
          }
          // Триггер версии отслеживает только счёт и границы схватки.
          const result = await tx.bout.updateMany({
            where: { ...where, scoreboardRevision: action.revision },
            data: { ...changeClock(current, action), scoreboardRevision: { increment: 1 } },
          });
          if (!result.count) revisionConflict();
          const bout = await tx.bout.findFirstOrThrow({ where, select: studioResultSelect });
          return { bout, orgId, source: undefined, publish: true, statusChanged: false, canStart: true };
        }
      }
      const change = 'actor' in command
        ? await prepareSecretaryAction(tx, command, current, orgId)
        : prepareStudioAction(current, command.action, executorAccountId);
      const canStart = Boolean(event.publishedAt && !event.endedAt);
      if (!change) {
        const bout = await tx.bout.findFirstOrThrow({ where, select: studioResultSelect });
        return { bout, orgId, canStart, source: undefined, publish: false, statusChanged: false };
      }
      const { journal } = change;
      const next = 'labels' in change ? current : change.next;
      const currentStatus = boutStatus(current);
      const nextStatus = boutStatus(next);
      if (waitingForArena(current, orgId)) invalidAction('Дождитесь обоих участников схватки из Arena.');
      const walkover = 'actor' in command && command.action.kind === 'finish' && !next.startedAt;
      if ((currentStatus !== 'live' && nextStatus === 'live') || walkover) {
        const occupied = await tx.bout.findFirst({
          where: { eventId, venueId: venue.id, id: { not: boutId }, startedAt: { not: null }, endedAt: null },
          select: { id: true },
        });
        if (occupied) {
          throw new ApiException(HttpStatus.CONFLICT, 'VENUE_BOUT_LIVE', 'На этом ковре уже идёт другая схватка.');
        }
        if ('actor' in command) {
          if (!event.secretaryStartedAt) {
            await tx.event.update({
              where: { id: eventId, orgId }, data: { secretaryStartedAt: next.startedAt ?? next.endedAt },
            });
          }
        } else {
          await this.lifecycle.startWithBout(tx, { eventId, orgId, executorAccountId, startedAt: next.startedAt });
        }
      }

      // Триггер повышает версию при смене счёта. Для подписей меняем её явно,
      // не переписывая баллы, победителя и границы записи.
      const [updated] = await tx.bout.updateManyAndReturn({
        where: { ...where, scoreboardRevision: command.action.revision },
        data: 'labels' in change ? { ...change.labels, scoreboardRevision: { increment: 1 } } : {
          ...change.next,
          ...(currentStatus === 'live' && nextStatus !== 'live' && {
            clockStartedAt: null, remainingMs: clockSnapshot(current).remainingMs,
          }),
          ...(nextStatus === 'waiting' && { periodNumber: 1, remainingMs: current.periodSeconds * 1000 }),
        },

        select: { scoreboardRevision: true },
      });
      if (!updated) revisionConflict();
      const { source, clipSkipped } = await bindBoutRecording(tx, orgId, eventId, current, next);
      await tx.boutScoreAction.create({
        data: {
          ...journal, boutId, revision: updated.scoreboardRevision, after: { ...journal.after, clipSkipped },
        },
      });
      const bout = await tx.bout.findFirstOrThrow({ where, select: studioResultSelect });
      return {
        bout, orgId, source, canStart, publish: true, statusChanged: currentStatus !== nextStatus,
      };
    }, { isolationLevel: 'ReadCommitted' });
    if (result.publish) {
      await this.scoreboard.publishBoutUpdate(eventId, boutId, result.statusChanged ? 'bout_status' : 'bout_score');
    }
    return result;
  }
}
