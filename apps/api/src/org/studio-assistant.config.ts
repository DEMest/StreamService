import { ConflictException, ForbiddenException, HttpStatus, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ApiException } from '../common/api/api-error';
import { planFor } from './studio-test-payments.dto';
import { testAccess, testAccessSelect, testShop } from './studio-test-shop';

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
  const plan = order && planFor(order);
  const grant = !org.studioAssistantEnabled && plan?.product === 'assistant' && order.validUntil?.getTime() > Date.now()
    ? { id: order.id, shopId: order.shopId, planId: plan.id, validUntil: order.validUntil.toISOString(),
      paymentPending: order.status === 'pending',
      answerLimit: order.status === 'succeeded' ? plan.answers : order.answersUsed,
      answersRemaining: order.status === 'succeeded' ? Math.max(0, plan.answers - order.answersUsed) : 0 }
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
      id: current.id, orgId, shopId: current.shopId, planId: current.planId, product: 'assistant',
      status: 'succeeded', validUntil: { gt: new Date() }, answersUsed: { lt: current.answerLimit },
    },
    data: { answersUsed: { increment: 1 } },
  });
  if (!result.count) throw new ConflictException('Пакет ответов изменился. Повторите запрос.');
}
