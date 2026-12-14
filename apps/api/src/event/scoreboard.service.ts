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
  BoutRecentActionDto, PublicScoreboardBoutDto, SCORE_ACTION_KINDS, ScoreboardBoutDto, ScoreboardPageDto,
} from './scoreboard.dto';

const athleteSelect = { orgId: true, lastName: true } satisfies Prisma.AthleteSelect;
export const scoreboardBoutSelect = {
  id: true,
  scoreboardRevision: true,
  periodNumber: true, periodSeconds: true, remainingMs: true, clockStartedAt: true,
  venue: { select: { number: true } },
  redAthlete: { select: athleteSelect },
  blueAthlete: { select: athleteSelect },
  redScore: true,
  blueScore: true,
  startedAt: true,
  endedAt: true,
} satisfies Prisma.BoutSelect;

export type ScoreboardBout = Prisma.BoutGetPayload<{ select: typeof scoreboardBoutSelect }>;

export function toScoreboardBout(row: ScoreboardBout, orgId: string): ScoreboardBoutDto {
  return {
    id: row.id,
    revision: row.scoreboardRevision,
    clock: boutStatus(row) === 'live' && row.periodNumber ? clockSnapshot(row) : undefined,
    venueNumber: row.venue.number,
    redLastName: row.redAthlete?.orgId === orgId ? row.redAthlete.lastName : null,
    blueLastName: row.blueAthlete?.orgId === orgId ? row.blueAthlete.lastName : null,
    redScore: row.redScore,
    blueScore: row.blueScore,
    status: boutStatus(row),
    startedAt: row.startedAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
  };
}

export const recentScoreActions = {
  orderBy: { revision: 'desc' },
  take: 3,
  select: { revision: true, kind: true, after: true },
} satisfies Prisma.Bout$scoreActionsArgs;

type ScoreActionRow = Prisma.BoutScoreActionGetPayload<{ select: typeof recentScoreActions.select }>;

export function toRecentScoreActions(rows: ScoreActionRow[], revision: number): BoutRecentActionDto[] {
  return rows.flatMap((row) => {
    const kind = SCORE_ACTION_KINDS.find((value) => value === row.kind);
    const score = row.after;
    if (!kind || row.revision > revision || !score || typeof score !== 'object' || Array.isArray(score)) return [];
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

  async publicBout(eventId: string, boutId: string): Promise<PublicScoreboardBoutDto | null> {
    const row = await this.prisma.bout.findFirst({
      where: { id: boutId, eventId, event: publicEventWhere, venue: { eventId } },
      select: { ...publicBoutSelect, event: { select: { orgId: true } } },
    });
    return row && toPublicBout(row, row.event.orgId);
  }
}
