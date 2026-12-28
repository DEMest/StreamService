import type { StudioTestPayment } from '@prisma/client';
import type { Product } from './studio-test-payments.dto';

export function testShop(orgId: string) {
  if (process.env.NODE_ENV === 'production' || !orgId || orgId !== process.env.YOOKASSA_TEST_ORG_ID) return null;
  const shopId = process.env.YOOKASSA_TEST_SHOP_ID?.trim();
  const key = process.env.YOOKASSA_TEST_SECRET_KEY?.trim();
  const site = process.env.SITE_URL?.trim().replace(/\/$/, '');
  if (!shopId || !/^\d+$/.test(shopId) || !key?.startsWith('test_') ||
      !site || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(site)) return null;
  return { shopId, key, site };
}

// В production не читаем даже тестовые подключения. Проверяем магазин ещё раз
// при выдаче доступа, чтобы смена настроек сразу отключала прежний стенд.
export const testAccessSelect = {
  testPayments: process.env.NODE_ENV === 'production' ? false : {
    where: { status: 'succeeded' },
    select: { orgId: true, shopId: true, product: true, validUntil: true },
  },
} as const;

export type TestAccessOrg = {
  testPayments?: Pick<StudioTestPayment, 'orgId' | 'shopId' | 'product' | 'validUntil'>[];
};

export function testAccess(org: TestAccessOrg, product: Product) {
  return org.testPayments?.find(row => row.product === product && testShop(row.orgId)?.shopId === row.shopId);
}
