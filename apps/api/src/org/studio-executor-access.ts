import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { needsConsent } from '../auth/account-identity';
import { personalAccount } from '../auth/invitations';
import { eventData } from './studio-draft';
import type { StudioExecutorInputDto } from './studio-event.dto';

export type Tx = Prisma.TransactionClient;
export type Person = { id: string; email: string };
export const grants = {
  events: { select: { eventId: true, canAssignSecretaries: true, canUseAssistant: true } },
  streams: { select: { streamId: true } },
} satisfies Prisma.StudioExecutorSelect;
type Grants = Prisma.StudioExecutorGetPayload<{ select: typeof grants }>;
type Member = Awaited<ReturnType<typeof member>>;

export function missingInvitation() {
  return new NotFoundException('Приглашение недоступно. Проверьте аккаунт или попросите организатора прислать новое.');
}

export async function organizer(tx: Tx, orgId: string, actorId: string) {
  // При входе по старому логину организации sub совпадает с orgId.
  if (actorId !== orgId && !await tx.organization.findUnique({
    where: { id: orgId, ownerAccountId: actorId, isActive: true }, select: { id: true },
  })) throw missingInvitation();
}

export async function member(tx: Tx, orgId: string, id: string, version?: number) {
  const row = await tx.studioExecutor.findUnique({
    where: { id, orgId },
    select: {
      id: true, orgId: true, accountId: true, nickname: true, version: true, expiresAt: true, ...grants,
      invitation: true, account: { select: { email: true } },
    },
  });
  if (!row) throw new NotFoundException('Исполнитель не найден');
  if (version !== undefined && row.version !== version) {
    throw new ConflictException('Права уже изменились. Обновите список исполнителей.');
  }
  return row;
}

// Запись счёта и назначение секретарей проверяют права под блокировкой турнира.
export async function lockEvents(tx: Tx, orgId: string, ids: string[]) {
  if (!ids.length) return;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Event" WHERE "orgId" = ${orgId} AND id IN (${Prisma.join(ids)})
    ORDER BY id FOR NO KEY UPDATE
  `;
  if (rows.length !== ids.length) throw new NotFoundException('Турнир не найден');
}

async function lockStreams(tx: Tx, orgId: string, ids: string[]) {
  if (!ids.length) return;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Stream" WHERE "orgId" = ${orgId} AND id IN (${Prisma.join(ids)})
    ORDER BY id FOR SHARE
  `;
  if (rows.length !== ids.length) throw new NotFoundException('Трансляция не найдена');
}

export async function selection(tx: Tx, orgId: string, input: StudioExecutorInputDto, previous?: Member) {
  // Старый клиент присылал только ник (новый черновик) или ник и eventId.
  const legacy = !previous && input.events === undefined && input.streamIds === undefined && input.createDraft === undefined;
  if (input.eventId && !legacy) throw new BadRequestException('Укажите турниры одним списком');
  // В старой форме нет поля ИИ. Смена ника или секретарей не должна сбрасывать выданное разрешение.
  const granted = new Set(previous?.events.filter(e => e.canUseAssistant).map(e => e.eventId));
  const events = input.eventId
    ? [{ eventId: input.eventId, canAssignSecretaries: true, canUseAssistant: false }]
    : (input.events ?? []).map(({ eventId, canAssignSecretaries, canUseAssistant }) => ({
      eventId, canAssignSecretaries, canUseAssistant: canUseAssistant ?? granted.has(eventId),
    }));
  const streamIds = input.streamIds ?? [];
  const createDraft = input.createDraft || (legacy && !input.eventId);
  if (!events.length && !streamIds.length && !createDraft) {
    throw new BadRequestException('Выберите хотя бы один турнир или трансляцию');
  }
  await lockEvents(tx, orgId, [...new Set([...(previous?.events ?? []), ...events].map(e => e.eventId))]);
  await lockStreams(tx, orgId, streamIds);
  if (createDraft) {
    const draft = await tx.event.create({ data: { ...eventData({}), orgId }, select: { id: true } });
    events.push({
      eventId: draft.id, canAssignSecretaries: legacy || !!input.draftCanAssignSecretaries,
      canUseAssistant: !!input.draftCanUseAssistant,
    });
  }
  return { events, streams: streamIds.map(streamId => ({ streamId })) };
}

function snapshot(rights: Grants) {
  return { events: rights.events.map(e => ({ ...e })), streamIds: rights.streams.map(s => s.streamId) };
}

export async function audit(
  tx: Tx, orgId: string, executorId: string, actorId: string, recipientId: string | null,
  kind: string, rights: Grants, previous?: Grants,
) {
  const { id } = await tx.executorAudit.create({
    data: {
      orgId, executorId, actorId, recipientId, kind,
      details: { ...snapshot(rights), ...(previous && { previous: snapshot(previous) }) },
    }, select: { id: true },
  });
  return id;
}

export const pendingSecretaries = (orgId: string) => ({
  event: { orgId }, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() },
  OR: [{ issuerKind: 'executor' }, { issuerKind: null }],
});

// Сохраняем назначения на ковры. Подключение Bridge снимается только вместе с самим турниром.
export async function changeRights(
  tx: Tx, current: Member, actorId: string, kind: 'update' | 'leave' | 'remove' | 'revoke',
  next: Grants = { events: [], streams: [] },
) {
  const { orgId, accountId, account } = current;
  if (!accountId || !account) return;
  const retained = new Map(next.events.map(e => [e.eventId, e.canAssignSecretaries]));
  const removed = current.events.filter(e => !retained.has(e.eventId)).map(e => e.eventId);
  const revoked = current.events.filter(e => e.canAssignSecretaries && !retained.get(e.eventId)).map(e => e.eventId);
  if (removed.length) await tx.bridgeConnection.updateMany({
    where: { issuedBy: accountId, eventId: { in: removed }, event: { orgId } },
    data: { tokenHash: null, codeHash: null, codeExpiresAt: null, issuedBy: null, importVersion: 0 },
  });
  if (revoked.length) {
    const cancelled = await tx.secretaryInvitation.updateManyAndReturn({
      where: { ...pendingSecretaries(orgId), eventId: { in: revoked }, actorId: accountId },
      data: { revokedAt: new Date() }, select: { eventId: true, id: true },
    });
    if (cancelled.length) await tx.secretaryAudit.createMany({
      data: cancelled.map(({ id, eventId }) => ({
        eventId, actorId, kind: 'cancel',
        details: { invitationId: id, executorId: current.id, actorType: actorId === orgId ? 'organization' : 'account' },
      })),
    });
  }
  await tx.studioExecutor.deleteMany({
    where: {
      orgId, accountId: null,
      invitation: { is: { OR: [{ targetId: accountId }, { requestedById: accountId }, { email: account.email }] } },
    },
  });
  await audit(tx, orgId, current.id, actorId, accountId, kind, next, current);
}

export async function close(tx: Tx, row: Member, actorId: string, kind: 'leave' | 'remove' | 'reject' | 'decline' | 'withdraw' | 'revoke' | 'failed') {
  if (row.accountId) {
    if (kind !== 'leave' && kind !== 'remove' && kind !== 'revoke') throw missingInvitation();
    await lockEvents(tx, row.orgId, row.events.map(e => e.eventId));
    await changeRights(tx, row, actorId, kind);
  } else {
    const recipient = row.invitation?.requestedById ?? row.invitation?.targetId ?? (kind === 'decline' ? actorId : null);
    await audit(tx, row.orgId, row.id, actorId, recipient, 'invitation-' + kind, row);
  }
  await tx.studioExecutor.delete({ where: { id: row.id, orgId: row.orgId } });
}

function sameRights(a: Grants, b: Grants) {
  const events = new Map(a.events.map(e => [e.eventId, e]));
  const streams = new Set(a.streams.map(s => s.streamId));
  return events.size === b.events.length && streams.size === b.streams.length &&
    b.events.every(e => {
      const current = events.get(e.eventId);
      return current?.canAssignSecretaries === e.canAssignSecretaries && current.canUseAssistant === e.canUseAssistant;
    }) && b.streams.every(s => streams.has(s.streamId));
}

export async function validateRequest(tx: Tx, row: Member, accountId: string) {
  const { orgId, invitation } = row;
  if (!invitation || row.accountId || !row.expiresAt || row.expiresAt <= new Date()) throw missingInvitation();
  if ((!row.events.length && !row.streams.length) || invitation.eventCount !== row.events.length ||
      invitation.streamCount !== row.streams.length) {
    throw new ConflictException('Набор турниров или трансляций изменился. Нужно новое приглашение.');
  }
  await organizer(tx, orgId, invitation.actorId);
  await lockEvents(tx, orgId, row.events.map(e => e.eventId));
  await lockStreams(tx, orgId, row.streams.map(s => s.streamId));
  const recipient = await tx.account.findUnique({
    where: { id: accountId, ...personalAccount, ...(invitation.email && { email: invitation.email }) },
    select: { consentAt: true, consentVersion: true, publicId: true },
  });
  if (!recipient || needsConsent(recipient)) throw missingInvitation();
  if (!invitation.targetId && !invitation.email && !recipient.publicId) {
    throw new ConflictException('ID появится автоматически. Откройте ссылку после переноса аккаунта.');
  }
  // Открытая ссылка могла быть выпущена до полного отзыва, когда адресат ещё не был известен.
  const revoked = await tx.executorAudit.findFirst({
    where: {
      orgId, recipientId: accountId, id: { gt: invitation.issuedAtRevision },
      kind: { in: ['update', 'remove', 'leave', 'revoke'] },
    }, select: { id: true },
  });
  if (revoked || row.expiresAt <= new Date()) throw missingInvitation();
}

export async function activate(tx: Tx, row: Member, accountId: string, actorId: string) {
  const { orgId, id } = row;
  await validateRequest(tx, row, accountId);
  const existing = await tx.studioExecutor.findUnique({
    where: { orgId_accountId: { orgId, accountId } }, select: { id: true, ...grants },
  });
  if (existing) {
    if (!sameRights(existing, row)) {
      throw new ConflictException('У исполнителя уже есть другие права. Организатор может сверить их в «Настроить».');
    }
    await tx.studioExecutor.delete({ where: { id, orgId } });
  } else {
    await tx.studioExecutor.update({
      where: { id, orgId }, data: {
        accountId, expiresAt: null, version: { increment: 1 }, invitation: { delete: true },
      },
    });
  }
  const action = existing ? 'duplicate' : row.invitation.requestedById ? 'approve' : 'accept';
  await audit(tx, orgId, existing?.id ?? id, actorId, accountId, action, row);
}
