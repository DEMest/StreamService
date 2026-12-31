import { BadRequestException, HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiException } from '../common/api/api-error';
import { type EventAccess, executorFilter } from '../org/studio-event-access';
import { PrismaService } from '../prisma/prisma.service';
import { boutInterruption } from '../recording/bout-recording-path';
import { BoutHighlightDto, MAX_BOUT_HIGHLIGHTS, PublicBoutHighlightsDto, StudioBoutHighlightsDto } from './bout-highlights.dto';
import { publicEventWhere } from './event-visibility';

const boutSelect = {
  id: true, startedAt: true, endedAt: true, highlightActionIds: true,
  event: { select: { orgId: true } },
} satisfies Prisma.BoutSelect;
type Bout = Prisma.BoutGetPayload<{ select: typeof boutSelect }>;

function readScore(value: Prisma.JsonValue) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { redScore, blueScore } = value;
  if (typeof redScore !== 'number' || typeof blueScore !== 'number'
    || !Number.isSafeInteger(redScore) || !Number.isSafeInteger(blueScore)
    || redScore < 0 || blueScore < 0) return null;
  return { redScore, blueScore };
}

async function candidates(db: Prisma.TransactionClient, bout: Bout): Promise<BoutHighlightDto[]> {
  const { startedAt, endedAt } = bout;
  if (!startedAt || !endedAt || endedAt <= startedAt) return [];

  // Изменение счёта при старте/финише, отмена и правки сразу двух углов
  // не привязаны к одному оценённому действию на видео.
  const actions = await db.boutScoreAction.findMany({
    where: { boutId: bout.id, kind: 'score', undoneBy: null, createdAt: { gte: startedAt, lte: endedAt } },
    select: { id: true, before: true, after: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { revision: 'asc' }],
  });
  const result = actions.flatMap(({ id, before, after, createdAt }): BoutHighlightDto[] => {
    const previous = readScore(before);
    const next = readScore(after);
    if (!previous || !next) return [];
    const red = next.redScore - previous.redScore;
    const blue = next.blueScore - previous.blueScore;
    if (!(red > 0 && blue === 0) && !(blue > 0 && red === 0)) return [];

    return [{
      actionId: id,
      points: Math.max(red, blue),
      corner: red > 0 ? 'red' : 'blue',
      startsAt: new Date(Math.max(startedAt.getTime(), createdAt.getTime() - 10_000)).toISOString(),
      endsAt: new Date(Math.min(endedAt.getTime(), createdAt.getTime() + 5_000)).toISOString(),
    }];
  });
  return result.sort((a, b) => b.points - a.points);
}

function selection(bout: Bout): string[] | null {
  const ids = bout.highlightActionIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string').slice(0, MAX_BOUT_HIGHLIGHTS) : null;
}

function selected(items: BoutHighlightDto[], ids: string[] | null): BoutHighlightDto[] {
  if (ids === null) return items.slice(0, MAX_BOUT_HIGHLIGHTS);
  const byId = new Map(items.map((item) => [item.actionId, item]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

async function getBout(db: Prisma.TransactionClient, eventId: string, boutId: string, access?: EventAccess): Promise<Bout> {
  const bout = await db.bout.findFirst({
    where: {
      id: boutId, eventId, venue: { eventId },
      event: access === undefined ? publicEventWhere : {
        orgId: access.orgId, ...executorFilter(access.executorAccountId), org: { isActive: true },
      },
    },
    select: boutSelect,
  });
  if (!bout) throw new ApiException(HttpStatus.NOT_FOUND, 'BOUT_NOT_FOUND', 'Схватка не найдена');
  return bout;
}

async function publicRecordingEnd(db: Prisma.TransactionClient, bout: Bout): Promise<Date | undefined> {
  if (!bout.startedAt || !bout.endedAt || bout.endedAt <= bout.startedAt) return;
  const recording = await db.boutRecording.findFirst({
    where: {
      boutId: bout.id, startedAt: bout.startedAt, endedAt: bout.endedAt, manifestPath: { not: null },
      broadcast: { stream: { orgId: bout.event.orgId, isPublic: true } },
    },
    select: { manifestPath: true },
  });
  if (!recording?.manifestPath) return;
  return boutInterruption(recording.manifestPath) ?? bout.endedAt;
}

@Injectable()
export class BoutHighlightsService {
  constructor(private readonly prisma: PrismaService) {}

  publicHighlights(eventId: string, boutId: string): Promise<PublicBoutHighlightsDto> {
    return this.prisma.$transaction(async (db) => {
      const bout = await getBout(db, eventId, boutId);
      const endedAt = await publicRecordingEnd(db, bout);
      if (!endedAt) return { recordingAvailable: false, highlights: [] };
      // Ограничиваем и сами действия, и пять секунд видео после начисления баллов.
      const highlights = selected(await candidates(db, { ...bout, endedAt }), selection(bout));
      return { recordingAvailable: true, highlights };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  studioHighlights(access: EventAccess, eventId: string, boutId: string): Promise<StudioBoutHighlightsDto> {
    return this.prisma.$transaction(async (db) => {
      const bout = await getBout(db, eventId, boutId, access);
      const items = await candidates(db, bout);
      const actionIds = selection(bout);
      return { actionIds, candidates: items, highlights: selected(items, actionIds) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  updateSelection(access: EventAccess, eventId: string, boutId: string, actionIds: string[] | null): Promise<StudioBoutHighlightsDto> {
    return this.prisma.$transaction(async (db) => {
      const { orgId, executorAccountId } = access;
      // Табло пишет действие и состояние схватки одной транзакцией. Отмена
      // либо видна при проверке выбора, либо выполнится уже после сохранения.
      const [locked] = await db.$queryRaw<{ id: string }[]>`
        SELECT b.id FROM "Bout" b
        JOIN "Venue" v ON v.id = b."venueId" AND v."eventId" = b."eventId"
        JOIN "Event" e ON e.id = b."eventId"
        JOIN "Organization" o ON o.id = e."orgId"
        WHERE b.id = ${boutId} AND e.id = ${eventId} AND o.id = ${orgId} AND o."isActive"
        FOR NO KEY UPDATE OF b
      `;
      if (!locked) throw new ApiException(HttpStatus.NOT_FOUND, 'BOUT_NOT_FOUND', 'Схватка не найдена');
      const bout = await getBout(db, eventId, boutId, access);
      const items = await candidates(db, bout);
      const highlights = selected(items, actionIds);
      if (actionIds && highlights.length !== actionIds.length) {
        throw new BadRequestException('Выберите действия из списка моментов этой схватки');
      }
      const saved = await db.bout.updateMany({
        where: { id: boutId, eventId, event: { orgId, ...executorFilter(executorAccountId), org: { isActive: true } } },
        data: { highlightActionIds: actionIds ?? Prisma.DbNull },
      });
      if (!saved.count) throw new ApiException(HttpStatus.NOT_FOUND, 'BOUT_NOT_FOUND', 'Схватка не найдена');
      return { actionIds, candidates: items, highlights };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }
}
