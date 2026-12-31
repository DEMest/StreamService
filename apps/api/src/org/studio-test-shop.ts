import type { StudioTestPayment } from '@prisma/client';
import { yookassaShop } from '../yookassa/yookassa.config';
import { planFor, type Product } from './studio-test-payments.dto';

export function testShopIdentity(orgId: string) {
  if (!orgId || orgId !== process.env.YOOKASSA_TEST_ORG_ID) return null;
  return yookassaShop();
}

export function testShop(orgId: string) {
  const identity = testShopIdentity(orgId);
  return identity?.enabled ? identity : null;
}

const accessFields = {
  id: true, orgId: true, shopId: true, product: true, planId: true, status: true, validUntil: true,
  accessId: true, answerLimit: true, answersUsed: true,
} as const;
type Payment = Pick<StudioTestPayment, keyof typeof accessFields>;

// Состояние относится к последнему заказу. Во время продления прежнее право остаётся на месте.
export const confirmedPayment = { OR: [{ status: 'succeeded' }, { accessId: { not: null } }] };

export const testAccessSelect = {
  testPayments: {
    where: { OR: [
      ...confirmedPayment.OR,
      // При старом продлении исчерпанного пакета сохранялась только история.
      { product: 'assistant', answersUsed: { gt: 0 }, validUntil: { not: null } },
    ] },
    select: accessFields,
  },
};

export type TestAccessOrg = {
  testPayments?: Payment[];
};

export function testAccess(org: TestAccessOrg, product: Product) {
  return org.testPayments?.find(row => row.product === product && testShopIdentity(row.orgId)?.shopId === row.shopId);
}

export function assistantBalance(order?: Payment) {
  const plan = order && planFor(order);
  if (plan?.product !== 'assistant' || !order.validUntil) return;
  const limit = order.answerLimit ?? (order.status === 'succeeded' ? plan.answers : order.answersUsed);
  if (!limit) return;
  return { limit, remaining: Math.max(0, limit - order.answersUsed) };
}
