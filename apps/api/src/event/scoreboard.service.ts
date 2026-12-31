import type { TimingDto } from '../bridge/bridge.dto';
import { publicOverlay } from '../bridge/overlay';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ApiException } from '../common/api/api-error';
import { CursorQueryDto, decodeCursor, toCursorPage } from '../common/api/cursor';
import { PrismaService } from '../prisma/prisma.service';
import { clockSnapshot } from './bout-clock';
import { boutStatus } from './bout-status';
import { EVENT_ID_PATTERN } from './event-feed.dto';
import { publicEventWhere } from './event-visibility';
import {
  BOUT_CORNERS, BoutRecentActionDto, PublicScoreboardBoutDto, SCORE_ACTION_KINDS, ScoreboardBoutDto,
  ScoreboardPageDto, VICTORY_METHODS,
} from './scoreboard.dto';

export const boutResultSelect = {
  id: true,
  venueId: true,
  quickStart: true,
  redLabel: true,
  blueLabel: true,
  scoreboardRevision: true,
  redScore: true,
  blueScore: true,
  redWarnings: true,
  blueWarnings: true,
  leader: true,
  winner: true,
  victoryMethod: true,
  startedAt: true,
  endedAt: true,
} satisfies Prisma.BoutSelect;

// Табло, лента и карточка спортсмена получают только публичные поля, без оснований и авторов.
export function toBoutResult(row: Prisma.BoutGetPayload<{ select: typeof boutResultSelect }>) {
  return {
    id: row.id,
    venueId: row.venueId,
    revision: row.scoreboardRevision,
    redScore: row.redScore,
    blueScore: row.blueScore,
    redWarnings: row.redWarnings,
    blueWarnings: row.blueWarnings,
    leader: BOUT_CORNERS.find(corner => corner === row.leader) ?? null,
    winner: BOUT_CORNERS.find(corner => corner === row.winner) ?? null,
    victoryMethod: VICTORY_METHODS.find(method => method === row.victoryMethod) ?? null,
    status: boutStatus(row),
    startedAt: row.startedAt,
    endedAt: row.endedAt,
  };
}

const athleteSelect = { id: true, orgId: true, lastName: true } satisfies Prisma.AthleteSelect;
export const scoreboardBoutSelect = {
  ...boutResultSelect,
  periodNumber: true, periodSeconds: true, remainingMs: true, clockStartedAt: true,
  venue: { select: { number: true, scoreSource: true } },
  redAthlete: { select: athleteSelect },
  blueAthlete: { select: athleteSelect },
} satisfies Prisma.BoutSelect;

export type ScoreboardBout = Prisma.BoutGetPayload<{ select: typeof scoreboardBoutSelect }>;

export function toScoreboardBout(row: ScoreboardBout, orgId: string): ScoreboardBoutDto {
  const red = row.redAthlete?.orgId === orgId ? row.redAthlete : null;
  const blue = row.blueAthlete?.orgId === orgId ? row.blueAthlete : null;
  return {
    ...toBoutResult(row),
    clock: boutStatus(row) === 'live' && row.periodNumber && !['uww', 'secretary'].includes(row.venue.scoreSource)
      ? clockSnapshot(row) : undefined,
    venueNumber: row.venue.number,
    redAthleteId: red?.id ?? null,
    blueAthleteId: blue?.id ?? null,
    redLastName: red?.lastName ?? (row.quickStart ? row.redLabel : null),
    blueLastName: blue?.lastName ?? (row.quickStart ? row.blueLabel : null),
    startedAt: row.startedAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
  };
}

export const recentScoreActions = {
  where: { kind: { not: 'participants' } },
  orderBy: { revision: 'desc' },
  take: 3,
  select: { revision: true, kind: true, after: true },
} satisfies Prisma.Bout$scoreActionsArgs;

type ScoreActionRow = Prisma.BoutScoreActionGetPayload<{ select: typeof recentScoreActions.select }>;

export function toRecentScoreActions(rows: ScoreActionRow[], revision: number): BoutRecentActionDto[] {
  // Уточнение подписей повышает версию, но не должно возвращать на табло исправленный «Итог».
  const correction = rows.find(row => row.revision <= revision && row.kind === 'correct');
  return rows.flatMap((row) => {
    if (row.revision > revision || (correction && row.revision <= correction.revision)) return [];
    const kind = SCORE_ACTION_KINDS.find((value) => value === row.kind);
    const score = row.after;
    if (!kind || !score || typeof score !== 'object' || Array.isArray(score)) return [];
    const { redScore, blueScore } = score;
    if (typeof redScore !== 'number' || typeof blueScore !== 'number') return [];
    return [{ revision: row.revision, kind, redScore, blueScore }];
  });
}

const publicBoutSelect = {
  ...scoreboardBoutSelect,
  scoreActions: recentScoreActions,
} satisfies Prisma.BoutSelect;

type PublicBoutRow = Prisma.BoutGetPayload<{ select: typeof publicBoutSelect }>;

function toPublicBout(row: PublicBoutRow, orgId: string): PublicScoreboardBoutDto {
  return {
    ...toScoreboardBout(row, orgId),
    recentActions: toRecentScoreActions(row.scoreActions, row.scoreboardRevision),
  };
}

@Injectable()
export class ScoreboardService {
  constructor(private readonly prisma: PrismaService) {}

  // Оперативные контрольные снимки дополняют сохранённые события после рестарта API.
  private readonly latest = new Map<string, TimingDto[]>();

  remember(point: TimingDto) {
    const history = this.latest.get(point.venueId) ?? [];
    this.latest.set(point.venueId, [...history.filter(p => p.at >= point.at - 120000), point].slice(-256));
    if (this.latest.size > 512) this.latest.delete(this.latest.keys().next().value);
  }

  async current(eventId: string, since?: number) {
    const serverTime = Date.now();
    const event = await this.prisma.event.findFirst({
      where: { id: eventId, ...publicEventWhere },
      select: { orgId: true, venues: { select: {
        id: true, eventId: true, name: true, assignmentVersion: true, scoreSource: true, overlayDelayMs: true,
        overlayEnabled: true, overlayStyle: true, overlayLogoPath: true, overlayBackgroundPath: true,
      } } },
    });
    if (!event) throw new ApiException(HttpStatus.NOT_FOUND, 'EVENT_NOT_FOUND', 'Турнир не найден');
    // По две следующие пары и последняя завершённая на каждом ковре. Не обходим
    // все страницы турнира ради восстановления одного сокета.
    const surrounding = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT b.id FROM "Venue" v CROSS JOIN LATERAL (
        (SELECT id FROM "Bout" WHERE "venueId" = v.id AND "eventId" = v."eventId"
          AND "startedAt" IS NULL AND "endedAt" IS NULL ORDER BY sequence, "scheduledAt", id LIMIT 2)
        UNION ALL
        (SELECT id FROM "Bout" WHERE "venueId" = v.id AND "eventId" = v."eventId"
          AND "endedAt" IS NOT NULL ORDER BY "endedAt" DESC LIMIT 1)
      ) b WHERE v."eventId" = ${eventId}
    `;
    const from = Math.min(serverTime, since ?? serverTime);
    const changed = since ? await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT b.id FROM "BoutScoreAction" a JOIN "Bout" b ON b.id = a."boutId"
      WHERE b."eventId" = ${eventId} AND a."createdAt" >= ${new Date(from - 2000)}
      GROUP BY b.id ORDER BY max(a."createdAt") DESC LIMIT 100
    ` : [];
    const bouts = await this.prisma.bout.findMany({
      where: {
        eventId, venue: { eventId }, event: publicEventWhere,
        OR: [{ startedAt: { not: null }, endedAt: null }, { id: { in: [...surrounding, ...changed].map(b => b.id) } }],
      },
      select: publicBoutSelect, orderBy: [{ sequence: 'asc' }, { id: 'asc' }],
    });
    const timing: TimingDto[] = [];
    const cutoff = Math.max(serverTime - 120000, since ? from - 2000 : 0);
    const overlays = event.venues.filter(v => v.scoreSource === 'uww').map(publicOverlay);
    const ids = overlays.map(v => v.venueId);
    // Включаем опорный снимок до границы окна, если секундомер давно остановлен.
    if (ids.length) {
      const rows = await this.prisma.$queryRaw<{ state: TimingDto }[]>`
        SELECT p.state FROM "Venue" v CROSS JOIN LATERAL (
          (SELECT state FROM "TimingPoint" WHERE "venueId" = v.id AND at >= ${new Date(cutoff)}
            ORDER BY at DESC LIMIT 256)
          UNION ALL
          (SELECT state FROM "TimingPoint" WHERE "venueId" = v.id AND at < ${new Date(cutoff)}
            ORDER BY at DESC LIMIT 1)
        ) p WHERE v."eventId" = ${eventId} AND v."scoreSource" = 'uww'
      `;
      for (const id of ids) {
        const points = new Map<number, TimingDto>();
        for (const { state } of rows) if (state.venueId === id) points.set(state.at, state);
        for (const point of this.latest.get(id) ?? []) points.set(point.at, point);
        const ordered = [...points.values()].sort((a, b) => a.at - b.at);
        const anchor = ordered.filter(p => p.at < cutoff).pop();
        const venue = event.venues.find(v => v.id === id);
        if (anchor) timing.push({ ...anchor, overlay: venue.overlayEnabled, delayMs: venue.overlayDelayMs });
        timing.push(...ordered.filter(p => p.at >= cutoff)
          .map(p => ({ ...p, overlay: venue.overlayEnabled, delayMs: venue.overlayDelayMs })));
      }
    }
    return { serverTime, timingVenueIds: ids, overlays, items: bouts.map(b => toPublicBout(b, event.orgId)), timing };
  }

  async isPublic(eventId: string): Promise<boolean> {
    const event = await this.prisma.event.findFirst({
      where: { id: eventId, ...publicEventWhere },
      select: { id: true },
    });
    return event !== null;
  }

  async snapshot(eventId: string, query: CursorQueryDto): Promise<ScoreboardPageDto> {
    const cursor = query.cursor === undefined ? undefined : decodeCursor(
      query.cursor,
      (value): value is { eventId: string; id: string } => {
        if (!value || typeof value !== 'object') return false;
        const position = value as { eventId?: unknown; id?: unknown };
        return position.eventId === eventId && typeof position.id === 'string' && EVENT_ID_PATTERN.test(position.id);
      },
    );
    const event = await this.prisma.event.findFirst({
      where: { id: eventId, ...publicEventWhere },
      select: {
        orgId: true,
        bouts: {
          where: { venue: { eventId }, ...(cursor && { id: { gt: cursor.id } }) },
          select: publicBoutSelect,
          orderBy: { id: 'asc' },
          take: query.limit + 1,
        },
      },
    });
    if (!event) throw new ApiException(HttpStatus.NOT_FOUND, 'EVENT_NOT_FOUND', 'Турнир не найден');

    return toCursorPage(event.bouts.map((row) => toPublicBout(row, event.orgId)), query.limit,
      (last) => ({ eventId, id: last.id }));
  }

  async publicBouts(eventId: string, ids: string[]) {
    if (!ids.length) return [];
    const rows = await this.prisma.bout.findMany({
      where: { id: { in: ids }, eventId, event: publicEventWhere, venue: { eventId } },
      select: { ...publicBoutSelect, event: { select: { orgId: true } } },
    });
    return rows.map(row => toPublicBout(row, row.event.orgId));
  }

  async publicBout(eventId: string, boutId: string): Promise<PublicScoreboardBoutDto | null> {
    const row = await this.prisma.bout.findFirst({
      where: { id: boutId, eventId, event: publicEventWhere, venue: { eventId } },
      select: { ...publicBoutSelect, event: { select: { orgId: true } } },
    });
    return row && toPublicBout(row, row.event.orgId);
  }
}
