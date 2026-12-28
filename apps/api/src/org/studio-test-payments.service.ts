import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { studioAssistantConfigured } from './studio-assistant.config';
import { products, TestCheckoutDto, TestPaymentInputDto, TestPaymentsDto, TestProductDto } from './studio-test-payments.dto';
import { readOrder, saveOrder, testShop, type TestOrder, type TestShop } from './studio-test-shop';
import { inStudioOrg } from './studio-transaction';
import { amountRub, testPayment } from './yookassa-test';

const secretaryDays = 30;
const idempotencyWindowMs = 24 * 60 * 60 * 1000;

function endOfSubscription() {
  // Как в админке, граница исключающая. День подключения — первый оплаченный день UTC.
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() + secretaryDays);
  return end.getTime();
}

function unavailable(): never {
  throw new NotFoundException('Тестовый магазин недоступен');
}

function status(order?: TestOrder): TestProductDto['status'] {
  if (!order?.paymentId || (order.validUntil && order.validUntil <= Date.now())) return 'available';
  if (order.status === 'succeeded' || order.status === 'canceled') return order.status;
  return 'pending';
}

@Injectable()
export class StudioTestPaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async checkout(orgId: string, { product, expectedOrgId }: TestPaymentInputDto): Promise<TestCheckoutDto> {
    const shop = testShop(orgId);
    if (!shop || expectedOrgId !== orgId) unavailable();

    // Сохраняем ключ идемпотентности до запроса. Сетевой вызов не держит блокировку организации.
    const order = await inStudioOrg(this.prisma, orgId, async () => {
      const previous = readOrder(shop, product);
      if (status(previous) === 'succeeded') return previous;
      if (previous?.status === 'pending' &&
          (previous.paymentId || Date.now() - previous.createdAt < idempotencyWindowMs)) {
        return previous;
      }
      return saveOrder(shop, { id: randomUUID(), product, status: 'pending', createdAt: Date.now() });
    });
    if (order.status === 'succeeded') return {};
    return this.sync(shop, order);
  }

  async check(orgId: string): Promise<TestPaymentsDto> {
    const shop = testShop(orgId);
    if (!shop) unavailable();
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId, isActive: true }, select: { id: true },
    });
    if (!org) unavailable();
    await Promise.all(products.map(async product => {
      const order = readOrder(shop, product);
      if (order?.status === 'pending' && order.paymentId) return this.sync(shop, order);
    }));
    return {
      amountRub, secretaryDays, assistantConfigured: studioAssistantConfigured(),
      products: products.map(product => {
        const order = readOrder(shop, product);
        const validUntil = order?.validUntil ? new Date(order.validUntil).toISOString() : undefined;
        return { product, status: status(order), validUntil };
      }),
    };
  }

  private async sync(shop: TestShop, order: TestOrder): Promise<TestCheckoutDto> {
    const payment = await testPayment(shop, order);
    // Просроченный ответ не меняет новую попытку и не продлевает уже выданный доступ.
    return inStudioOrg(this.prisma, shop.orgId, async () => {
      const current = readOrder(shop, order.product);
      if (current?.id !== order.id || current.status !== 'pending' ||
          (current.paymentId && current.paymentId !== payment.id)) return {};
      saveOrder(shop, {
        ...current, paymentId: payment.id, status: payment.status,
        validUntil: payment.status === 'succeeded' && order.product === 'secretary'
          ? endOfSubscription() : undefined,
      });
      return payment.status === 'pending' ? { confirmationUrl: payment.url } : {};
    });
  }
}
