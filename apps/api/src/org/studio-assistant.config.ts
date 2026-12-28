import { ConflictException, ForbiddenException, HttpStatus, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ApiException } from '../common/api/api-error';
import { assistantBalance, confirmedPayment, testAccess, testAccessSelect, testShop } from './studio-test-shop';

export function studioAssistantConfigured(): boolean {
  return Boolean(process.env.DEEPSEEK_API_KEY?.trim());
}

async function assistantAccess(db: Prisma.TransactionClient, orgId: string) {
  const org = await db.organization.findUnique({
    where: { id: orgId, isActive: true },
    select: { studioAssistantEnabled: true, ...testAccessSelect },
  });
  if (!org) throw new NotFoundException('Организация не найдена');
  const order = testAccess(org, 'assistant');
  const balance = assistantBalance(order);
  const grant = !org.studioAssistantEnabled && balance && order.validUntil.getTime() > Date.now()
    ? { id: order.accessId ?? order.id, orderId: order.id, shopId: order.shopId, validUntil: order.validUntil.toISOString(),
      paymentPending: order.status === 'pending',
      answerLimit: balance.limit, answersRemaining: balance.remaining }
    : undefined;
  const enabled = studioAssistantConfigured() && (org.studioAssistantEnabled || !!grant);
  return { enabled, grant };
}

export async function assistantStatus(db: Prisma.TransactionClient, orgId: string) {
  const { enabled, grant } = await assistantAccess(db, orgId);
  return {
    enabled,
    ...(testShop(orgId) && { testPaymentsEnabled: true }),
    ...(grant?.paymentPending && { paymentPending: true }),
    ...(grant && { validUntil: grant.validUntil, answerLimit: grant.answerLimit, answersRemaining: grant.answersRemaining }),
  };
}

// При нуле ответов можно читать историю и подтвердить уже предложенные схватки.
export async function requireAssistant(db: Prisma.TransactionClient, orgId: string) {
  const { enabled, grant } = await assistantAccess(db, orgId);
  if (!enabled) throw new ForbiddenException('Помощник не подключён для этой организации');
  return grant;
}

type Grant = Awaited<ReturnType<typeof requireAssistant>>;

export function requireAnswer(grant: Grant) {
  if (grant?.answersRemaining === 0) {
    throw new ApiException(HttpStatus.FORBIDDEN, 'ASSISTANT_LIMIT_REACHED', 'Ответы закончились. Выберите новый пакет.');
  }
}

// Выполняется в транзакции записи ответа. Медленный запрос не должен расходовать новый пакет.
export async function consumeAnswer(tx: Prisma.TransactionClient, orgId: string, initial: Grant, current: Grant) {
  if (!current) return;
  if (initial?.id !== current.id) throw new ConflictException('Пакет ответов изменился. Повторите запрос.');
  requireAnswer(current);
  const result = await tx.studioTestPayment.updateMany({
    where: {
      id: current.orderId, orgId, shopId: current.shopId, product: 'assistant', ...confirmedPayment,
      validUntil: { gt: new Date() }, answersUsed: { lt: current.answerLimit },
    },
    data: { answersUsed: { increment: 1 } },
  });
  if (!result.count) throw new ConflictException('Пакет ответов изменился. Повторите запрос.');
}
