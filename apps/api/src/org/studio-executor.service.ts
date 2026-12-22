import {
  BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { eventData } from './studio-draft';
import type {
  StudioAccessDto, StudioExecutorAcceptedDto, StudioExecutorInputDto, StudioExecutorPatchDto, StudioExecutorUpdatedDto,
} from './studio-event.dto';
import { inStudioOrg } from './studio-transaction';

type Tx = Prisma.TransactionClient;
const LINK_TTL = 24 * 60 * 60 * 1000;
const grants = {
  events: { select: { eventId: true, canAssignSecretaries: true } },
  streams: { select: { streamId: true } },
} satisfies Prisma.StudioExecutorSelect;

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function invitation(nickname: string) {
  const token = randomBytes(32).toString('base64url');
  const link = new URL('/profile', process.env.SITE_URL?.trim() || 'https://liga-live.ru');
  link.hash = new URLSearchParams({ executorInvitation: token, nickname }).toString();
  const expiresAt = new Date(Date.now() + LINK_TTL);
  return {
    data: { tokenHash: digest(token), expiresAt },
    response: { link: link.href, expiresAt: expiresAt.toISOString() },
  };
}

function requireOrg(orgId: string) {
  if (!orgId) throw new UnauthorizedException('Сессия организации не найдена');
}

function missingInvitation() {
  return new NotFoundException('Ссылка уже использована, отозвана или истекла. Попросите у организатора новую.');
}

async function member(tx: Tx, orgId: string, id: string, version?: number) {
  const row = await tx.studioExecutor.findUnique({
    where: { id, orgId }, select: { nickname: true, accountId: true, version: true, ...grants },
  });
  if (!row) throw new NotFoundException('Исполнитель не найден');
  if (version !== undefined && row.version !== version) {
    throw new ConflictException('Права уже изменились. Обновите список исполнителей.');
  }
  return row;
}

// Запись счёта и назначение секретарей проверяют права под блокировкой турнира.
async function lockEvents(tx: Tx, orgId: string, ids: string[]) {
  if (!ids.length) return;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Event" WHERE "orgId" = ${orgId} AND id IN (${Prisma.join(ids)})
    ORDER BY id FOR NO KEY UPDATE
  `;
  if (rows.length !== ids.length) throw new NotFoundException('Турнир не найден');
}

async function selection(tx: Tx, orgId: string, input: StudioExecutorInputDto, previous?: { eventId: string }[]) {
  // Старый клиент присылал только ник (новый черновик) или ник и eventId.
  const legacy = !previous && input.events === undefined && input.streamIds === undefined && input.createDraft === undefined;
  if (input.eventId && !legacy) throw new BadRequestException('Укажите турниры одним списком');
  const events = input.eventId
    ? [{ eventId: input.eventId, canAssignSecretaries: true }]
    : [...(input.events ?? [])];
  const streamIds = input.streamIds ?? [];
  const createDraft = input.createDraft || (legacy && !input.eventId);
  if (!events.length && !streamIds.length && !createDraft) {
    throw new BadRequestException('Выберите хотя бы один турнир или трансляцию');
  }
  await lockEvents(tx, orgId, [...new Set([...(previous ?? []), ...events].map(e => e.eventId))]);
  if (streamIds.length && await tx.stream.count({ where: { orgId, id: { in: streamIds } } }) !== streamIds.length) {
    throw new NotFoundException('Трансляция не найдена');
  }
  if (createDraft) {
    const draft = await tx.event.create({ data: { ...eventData({}), orgId }, select: { id: true } });
    events.push({ eventId: draft.id, canAssignSecretaries: legacy || !!input.draftCanAssignSecretaries });
  }
  return { events, streams: streamIds.map(streamId => ({ streamId })) };
}

// Отзываем только подключение, созданное этим человеком для снятого турнира.
// Повторное назначение не должно вернуть старому компьютеру доступ к табло.
async function revokeExecutorBridge(tx: Tx, orgId: string, accountId: string | null, eventIds: string[]) {
  if (!accountId || !eventIds.length) return;
  await tx.bridgeConnection.updateMany({
    where: { issuedBy: accountId, eventId: { in: eventIds }, event: { orgId } },
    data: { tokenHash: null, codeHash: null, codeExpiresAt: null, issuedBy: null, importVersion: 0 },
  });
}

@Injectable()
export class StudioExecutorService {
  constructor(private readonly prisma: PrismaService) {}

  async list(orgId: string): Promise<StudioAccessDto> {
    requireOrg(orgId);
    const where = { orgId, org: { isActive: true } };
    const [executors, events, streams] = await this.prisma.$transaction([
      this.prisma.studioExecutor.findMany({
        where, orderBy: [{ nickname: 'asc' }, { id: 'asc' }],
        select: {
          id: true, nickname: true, accountId: true, expiresAt: true, version: true,
          account: { select: { displayName: true } }, ...grants,
        },
      }),
      this.prisma.event.findMany({
        where, select: { id: true, title: true, startsOn: true, createdAt: true }, orderBy: { id: 'desc' },
      }),
      this.prisma.stream.findMany({
        where, select: { id: true, name: true, slug: true, isPublic: true }, orderBy: { slug: 'asc' },
      }),
    ], { isolationLevel: 'RepeatableRead' });
    return {
      executors: executors.map(({ account, expiresAt, streams, ...row }) => ({
        ...row, displayName: account?.displayName ?? null, expiresAt: expiresAt?.toISOString() ?? null,
        streamIds: streams.map(s => s.streamId),
      })),
      events: events.map(({ id, title, startsOn, createdAt }) => ({
        id, title, startsOn: (startsOn ?? createdAt).toISOString().slice(0, 10), datesPending: !startsOn,
      })),
      streams,
    };
  }

  async invite(orgId: string, input: StudioExecutorInputDto) {
    requireOrg(orgId);
    return inStudioOrg(this.prisma, orgId, async tx => {
      const { events, streams } = await selection(tx, orgId, input);
      const { data, response } = invitation(input.nickname);
      const row = await tx.studioExecutor.create({
        data: { orgId, nickname: input.nickname, ...data, events: { create: events }, streams: { create: streams } },
        select: { id: true },
      });
      return { id: events[0]?.eventId ?? row.id, ...response };
    });
  }

  async update(orgId: string, id: string, input: StudioExecutorPatchDto): Promise<StudioExecutorUpdatedDto> {
    requireOrg(orgId);
    return inStudioOrg(this.prisma, orgId, async tx => {
      const current = await member(tx, orgId, id, input.version);
      const { events, streams } = await selection(tx, orgId, input, current.events);
      // Владелец старой ссылки не должен получить изменённые права, особенно ключи трансляции.
      const replacement = current.accountId ? null : invitation(input.nickname);
      const retained = new Set(events.map(e => e.eventId));
      await revokeExecutorBridge(tx, orgId, current.accountId, current.events.map(e => e.eventId).filter(id => !retained.has(id)));
      await tx.studioExecutor.update({
        where: { id, orgId },
        data: {
          nickname: input.nickname, version: { increment: 1 }, ...replacement?.data,
          events: { deleteMany: {}, create: events }, streams: { deleteMany: {}, create: streams },
        },
      });
      return replacement ? { invitation: { id: events[0]?.eventId ?? id, ...replacement.response } } : {};
    });
  }

  async remove(orgId: string, id: string, version: number) {
    requireOrg(orgId);
    await inStudioOrg(this.prisma, orgId, async tx => {
      const current = await member(tx, orgId, id, version);
      const ids = current.events.map(e => e.eventId);
      await lockEvents(tx, orgId, ids);
      await revokeExecutorBridge(tx, orgId, current.accountId, ids);
      await tx.studioExecutor.delete({ where: { id, orgId } });
    });
  }

  // Старый маршрут не указывает человека. Не отзываем чужой доступ при нескольких исполнителях.
  async revoke(orgId: string, eventId: string) {
    requireOrg(orgId);
    await inStudioOrg(this.prisma, orgId, async tx => {
      await lockEvents(tx, orgId, [eventId]);
      const rows = await tx.executorEvent.findMany({
        where: { eventId, executor: { orgId } }, select: { executorId: true }, take: 2,
      });
      if (rows.length > 1) throw new ConflictException('Выберите исполнителя в разделе «Доступы»');
      if (!rows.length) return;
      const id = rows[0].executorId;
      const current = await member(tx, orgId, id);
      await revokeExecutorBridge(tx, orgId, current.accountId, [eventId]);
      if (current.events.length === 1 && !current.streams.length) {
        await tx.studioExecutor.delete({ where: { id, orgId } });
      } else {
        await tx.studioExecutor.update({
          where: { id, orgId }, data: { events: { deleteMany: { eventId } }, version: { increment: 1 } },
        });
      }
    });
  }

  async accept(accountId: string, token: string): Promise<StudioExecutorAcceptedDto> {
    const tokenHash = digest(token);
    const invitation = await this.prisma.studioExecutor.findUnique({
      where: { tokenHash, org: { isActive: true } }, select: { orgId: true },
    });
    if (!invitation) throw missingInvitation();
    const { orgId } = invitation;
    return inStudioOrg(this.prisma, orgId, async tx => {
      // Ссылка могла быть отозвана, перевыпущена или погашена, пока ждали блокировку.
      const row = await tx.studioExecutor.findUnique({
        where: { tokenHash, orgId, expiresAt: { gt: new Date() } }, select: { id: true, ...grants },
      });
      if (!row || (!row.events.length && !row.streams.length)) throw missingInvitation();
      const existing = await tx.studioExecutor.findUnique({
        where: { orgId_accountId: { orgId, accountId } }, select: { id: true },
      });
      if (existing) {
        // Повторное приглашение дополняет права того же человека без второй карточки.
        await lockEvents(tx, orgId, row.events.map(e => e.eventId));
        await tx.studioExecutor.update({
          where: { id: existing.id, orgId },
          data: {
            version: { increment: 1 },
            events: { createMany: { data: row.events, skipDuplicates: true } },
            streams: { createMany: { data: row.streams, skipDuplicates: true } },
          },
        });
        const assignable = row.events.filter(e => e.canAssignSecretaries).map(e => e.eventId);
        if (assignable.length) await tx.executorEvent.updateMany({
          where: { executorId: existing.id, eventId: { in: assignable }, event: { orgId } },
          data: { canAssignSecretaries: true },
        });
        await tx.studioExecutor.delete({ where: { id: row.id, orgId } });
      } else {
        await tx.studioExecutor.update({
          where: { id: row.id, orgId }, data: { accountId, tokenHash: null, expiresAt: null, version: { increment: 1 } },
        });
      }
      if (!row.events.length) return { id: row.streams[0].streamId, section: 'channels' };
      const id = row.events[0].eventId;
      return row.events.length > 1 ? { id, section: 'events' } : { id };
    });
  }
}
