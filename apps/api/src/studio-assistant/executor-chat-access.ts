import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export type ExecutorChatKey = { accountId: string; eventId: string; executorId: string };
export type ExecutorChatAccess = Awaited<ReturnType<typeof executorChatAccess>>;

// Организацию определяем по действующему назначению личного аккаунта.
// ID из открытой вкладки только сужает доступ при смене аккаунта или повторной выдаче прав.
export async function executorChatAccess(
  db: Prisma.TransactionClient, { accountId, eventId, executorId }: Omit<ExecutorChatKey, 'executorId'> & { executorId?: string },
) {
  const row = await db.executorEvent.findFirst({
    where: { eventId, executorId, canUseAssistant: true, executor: { accountId }, event: { org: { isActive: true } } },
    select: {
      executorId: true, executor: { select: { orgId: true, version: true } },
      event: { select: { orgId: true, title: true, publishedAt: true, startedAt: true, endedAt: true } },
    },
  });
  if (!row || row.executor.orgId !== row.event.orgId) throw new NotFoundException('Турнир не найден');
  const { orgId, title, publishedAt, startedAt, endedAt } = row.event;
  return {
    orgId, accountId, executorId: row.executorId, version: row.executor.version,
    eventId, title, editable: !publishedAt && !startedAt && !endedAt,
  };
}

// Под блокировкой организации проверяем и отзыв, и отзыв с повторной выдачей за время ответа.
export async function recheckExecutorChat(tx: Prisma.TransactionClient, initial: ExecutorChatAccess) {
  const current = await executorChatAccess(tx, initial);
  if (current.orgId !== initial.orgId || current.version !== initial.version) {
    throw new ConflictException('Права исполнителя изменились. Откройте чат заново.');
  }
  return current;
}

export function executorChatWhere({ orgId, accountId, eventId, executorId }: ExecutorChatAccess) {
  return {
    executorId, eventId, event: { orgId },
    executor: { orgId, accountId, events: { some: { eventId, canUseAssistant: true } } },
  };
}
