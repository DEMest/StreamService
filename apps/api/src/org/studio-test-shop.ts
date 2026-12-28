import type { StudioTestPayment } from '@prisma/client';
import { planFor, type Product } from './studio-test-payments.dto';

// Чату достаточно идентификаторов. Ключ магазина есть только у API, создающего платежи.
export function testShopIdentity(orgId: string) {
  if (!orgId || orgId !== process.env.YOOKASSA_TEST_ORG_ID) return null;
  const shopId = process.env.YOOKASSA_TEST_SHOP_ID?.trim();
  const site = process.env.SITE_URL?.trim().replace(/\/$/, '');
  if (!shopId || !/^\d+$/.test(shopId) || !site) return null;
  const allowed = process.env.NODE_ENV === 'production'
    ? site === 'https://liga-live.ru'
    : /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(site);
  return allowed ? { shopId, site } : null;
}

export function testShop(orgId: string) {
  const identity = testShopIdentity(orgId);
  const key = process.env.YOOKASSA_TEST_SECRET_KEY?.trim();
  return identity && key?.startsWith('test_') ? { ...identity, key } : null;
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
