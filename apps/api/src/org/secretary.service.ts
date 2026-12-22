import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { decodeCursor, toCursorPage } from '../common/api/cursor';
import { eventStateSelect } from '../event/event-lifecycle.service';
import { eventStatus } from '../event/event-status';
import { PrismaService } from '../prisma/prisma.service';
import { deskExecutorSelect, deskPermissions, SecretaryActor, secretaryEnabled, secretarySelect } from './secretary-access-policy';
import { SecretaryBoardDto, SecretaryBoutParamsDto, SecretaryHistoryDto, SecretaryHistoryQueryDto } from './secretary.dto';
import { RecordedScore, studioBoutSelect, toSecretaryBout } from './studio-score-state';
import { executorFilter } from './studio-event-access';
import { GRECO_POINTS, TECHNICAL_DIFFERENCE } from './wrestling-score';

// Владелец другой организации может одновременно вести ковёр как личный аккаунт.
// Пустой OR в Prisma не выбирает ничего, undefined в отдельном условии убрал бы ограничение.
function venueScope({ orgId, accountId }: SecretaryActor): Prisma.VenueWhereInput {
  const OR: Prisma.VenueWhereInput[] = [];
  if (orgId) OR.push({ event: { orgId } });
  else if (accountId) OR.push({ event: executorFilter(accountId) });
  if (accountId) OR.push({
    secretaryAccountId: accountId, event: { publishedAt: { not: null }, endedAt: null },
  });
  return { OR };
}

@Injectable()
export class SecretaryService {
  constructor(private readonly prisma: PrismaService) {}

  async board(actor: SecretaryActor, eventId: string): Promise<SecretaryBoardDto> {
    const scope = venueScope(actor);
    const OR: Prisma.EventWhereInput[] = [{ venues: { some: scope } }];
    if (actor.orgId) OR.push({ orgId: actor.orgId });
    else if (actor.accountId) OR.push(executorFilter(actor.accountId));
    const event = await this.prisma.$transaction(tx => tx.event.findFirst({
      where: { id: eventId, org: { isActive: true }, OR },
      select: {
        ...eventStateSelect, ...secretarySelect, orgId: true, executors: deskExecutorSelect(actor),
        venues: {
          where: scope, orderBy: { number: 'asc' },
          select: {
            id: true, number: true, name: true, assignmentVersion: true, secretaryAccountId: true, scoreSource: true,
            stream: { select: { orgId: true, isLive: true } },
            bouts: {
              where: { eventId }, select: studioBoutSelect,
              orderBy: [{ sequence: { sort: 'asc', nulls: 'last' } }, { scheduledAt: 'asc' }, { id: 'asc' }],
            },
          },
        },
      },
    }), { isolationLevel: 'RepeatableRead' });
    if (!event) throw new NotFoundException('Турнир не найден');
    const { organizer, canAssignSecretaries } = deskPermissions(actor, event.orgId, event.executors);
    const enabled = secretaryEnabled(event);
    if (!organizer && !enabled) throw new NotFoundException('Турнир не найден');
    return {
      id: eventId, title: event.title, status: eventStatus(event), isPublished: !!event.publishedAt,
      organizer, canAssignSecretaries, enabled, points: GRECO_POINTS, technicalDifference: TECHNICAL_DIFFERENCE,
      venues: !enabled ? [] : event.venues.map(({ bouts, stream, secretaryAccountId, scoreSource, ...venue }) => ({
        ...venue,
        ...(scoreSource !== 'legacy' && { scoreSource }),
        canWrite: scoreSource !== 'uww' && scoreSource !== 'manual' &&
          (secretaryAccountId ? secretaryAccountId === actor.accountId : organizer),
        video: stream?.orgId !== event.orgId ? 'none' : stream.isLive ? 'live' : 'offline',
        bouts: bouts.map(bout => toSecretaryBout(bout, event.orgId)),
      })),
    };
  }

  async history(
    actor: SecretaryActor, { eventId, venueId, boutId }: SecretaryBoutParamsDto,
    { commandId, cursor, limit }: SecretaryHistoryQueryDto,
  ): Promise<SecretaryHistoryDto> {
    const position = cursor === undefined ? undefined : decodeCursor(cursor, (value): value is { revision: number } =>
      !!value && typeof value === 'object' && 'boutId' in value && value.boutId === boutId &&
      'revision' in value && typeof value.revision === 'number' && Number.isInteger(value.revision) &&
      value.revision > 0 && value.revision <= 2147483647);
    const bout = await this.prisma.$transaction(tx => tx.bout.findFirst({
      where: {
        id: boutId, venueId, eventId, venue: { eventId, ...venueScope(actor) }, event: { org: { isActive: true } },
      },
      select: {
        event: { select: secretarySelect },
        scoreActions: {
          where: { commandId: commandId?.toLowerCase(), revision: position && { lt: position.revision } },
          select: { id: true, commandId: true, revision: true, createdAt: true, kind: true, label: true, after: true },
          orderBy: { revision: 'desc' }, take: limit + 1,
        },
      },
    }), { isolationLevel: 'RepeatableRead' });
    if (!bout || !secretaryEnabled(bout.event)) throw new NotFoundException('Схватка не найдена');
    const rows = bout.scoreActions.map(({ after, createdAt, kind, label, ...item }) => {
      const { redScore, blueScore } = after as RecordedScore;
      return { ...item, label: label ?? kind, createdAt: createdAt.toISOString(), redScore, blueScore };
    });
    return toCursorPage(rows, limit, ({ revision }) => ({ boutId, revision }));
  }
}
