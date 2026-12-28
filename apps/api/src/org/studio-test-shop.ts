import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ServiceUnavailableException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { Product } from './studio-test-payments.dto';

export type TestOrder = {
  id: string;
  product: Product;
  createdAt: number;
  status: 'pending' | 'succeeded' | 'canceled';
  paymentId?: string;
  validUntil?: number;
};

export function testShop(orgId: string) {
  if (process.env.NODE_ENV === 'production' || !orgId || orgId !== process.env.YOOKASSA_TEST_ORG_ID) return null;
  const shopId = process.env.YOOKASSA_TEST_SHOP_ID?.trim();
  const key = process.env.YOOKASSA_TEST_SECRET_KEY?.trim();
  const site = process.env.SITE_URL?.trim().replace(/\/$/, '');
  if (!shopId || !/^\d+$/.test(shopId) || !key?.startsWith('test_') ||
      !site || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(site)) return null;
  return { orgId, shopId, key, site };
}

export type TestShop = NonNullable<ReturnType<typeof testShop>>;

// По одному маленькому файлу на подключение. API и помощник локального стенда
// читают один каталог. В production до файловой системы не доходим.
function filename({ orgId, shopId }: TestShop, product: Product) {
  const hash = createHash('sha256').update(JSON.stringify([orgId, shopId, product])).digest('hex');
  return join(homedir(), '.liga-live', 'yookassa-test', hash + '.json');
}

function storageError(): never {
  throw new ServiceUnavailableException('Не удалось прочитать или сохранить тестовый платёж');
}

export function readOrder(shop: TestShop, product: Product): TestOrder | undefined {
  try {
    const data = JSON.parse(readFileSync(filename(shop, product), 'utf8'));
    const expires = data.status === 'succeeded' && product === 'secretary';
    const validPaymentId = typeof data.paymentId === 'string' && /^[\w-]{1,128}$/.test(data.paymentId);
    if (data.orgId !== shop.orgId || data.shopId !== shop.shopId || data.product !== product ||
        !isUUID(data.id, '4') || !Number.isSafeInteger(data.createdAt) ||
        !['pending', 'succeeded', 'canceled'].includes(data.status) ||
        (!validPaymentId && (data.status !== 'pending' || data.paymentId !== undefined)) ||
        (expires ? !(data.validUntil > data.createdAt && new Date(data.validUntil).getTime() === data.validUntil)
          : data.validUntil !== undefined)) {
      storageError();
    }
    return data;
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    storageError();
  }
}

// Вызывается под блокировкой организации. Замена через rename не оставляет
// читателям частично записанный заказ после перезапуска локального API.
export function saveOrder(shop: TestShop, order: TestOrder) {
  const path = filename(shop, order.product);
  const tmp = path + '.' + randomUUID();
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const data = JSON.stringify({ ...order, orgId: shop.orgId, shopId: shop.shopId });
    writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
    renameSync(tmp, path);
    return order;
  } catch {
    storageError();
  }
}

export function testAccess(orgId: string, product: Product) {
  const shop = testShop(orgId);
  if (!shop) return;
  try {
    const order = readOrder(shop, product);
    if (order?.status === 'succeeded') return order;
  } catch {
    // Сбой тестового магазина не должен мешать доступам, выданным вручную.
    return;
  }
}
