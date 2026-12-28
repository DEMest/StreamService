import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { StudioTestPayment } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { studioAssistantConfigured } from './studio-assistant.config';
import { products, TestCheckoutDto, TestPaymentInputDto, TestPaymentsDto, TestProductDto } from './studio-test-payments.dto';
import { testShop } from './studio-test-shop';
import { inStudioOrg } from './studio-transaction';
import { amountRub, testPayment } from './yookassa-test';

const secretaryDays = 30;
const idempotencyWindowMs = 24 * 60 * 60 * 1000;

function endOfSubscription() {
  // Как в админке, граница исключающая. День подключения — первый оплаченный день UTC.
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() + secretaryDays);
  return end;
}

function unavailable(): never {
  throw new NotFoundException('Тестовый магазин недоступен');
}

function status(order?: StudioTestPayment): TestProductDto['status'] {
  if (!order?.paymentId || (order.validUntil && order.validUntil.getTime() <= Date.now())) return 'available';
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
    const order = await inStudioOrg(this.prisma, orgId, async tx => {
      const key = { orgId, shopId: shop.shopId, product };
      const previous = await tx.studioTestPayment.findUnique({ where: { orgId_shopId_product: key } });
      if (!previous) return tx.studioTestPayment.create({ data: key });
      if (status(previous) === 'succeeded') return previous;
      if (previous.status === 'pending' &&
          (previous.paymentId || Date.now() - previous.createdAt.getTime() < idempotencyWindowMs)) {
        return previous;
      }
      return tx.studioTestPayment.update({
        where: { id: previous.id, orgId },
        data: { id: randomUUID(), status: 'pending', createdAt: new Date(), paymentId: null, validUntil: null },
      });
    });
    if (order.status === 'succeeded') return {};
    return this.sync(shop, order);
  }

  async check(orgId: string): Promise<TestPaymentsDto> {
    const shop = testShop(orgId);
    if (!shop) unavailable();
    const where = { orgId, shopId: shop.shopId };
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId, isActive: true },
      select: { testPayments: { where: { ...where, status: 'pending', paymentId: { not: null } } } },
    });
    if (!org) unavailable();
    await Promise.all(org.testPayments.map(order => this.sync(shop, order)));
    const orders = await this.prisma.studioTestPayment.findMany({ where });
    return {
      amountRub, secretaryDays, assistantConfigured: studioAssistantConfigured(),
      products: products.map(product => {
        const order = orders.find(item => item.product === product);
        return { product, status: status(order), validUntil: order?.validUntil?.toISOString() };
      }),
    };
  }

  private async sync(shop: ReturnType<typeof testShop>, order: StudioTestPayment): Promise<TestCheckoutDto> {
    const payment = await testPayment(shop, order);
    // Просроченный ответ не меняет новую попытку и не продлевает уже выданный доступ.
    const updated = await this.prisma.studioTestPayment.updateMany({
      where: {
        id: order.id, orgId: order.orgId, status: 'pending', org: { isActive: true },
        OR: [{ paymentId: null }, { paymentId: payment.id }],
      },
      data: {
        paymentId: payment.id, status: payment.status,
        validUntil: payment.status === 'succeeded' && order.product === 'secretary'
          ? endOfSubscription() : null,
      },
    });
    return updated.count && payment.status === 'pending' ? { confirmationUrl: payment.url } : {};
  }
}
