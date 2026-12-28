import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { StudioTestPayment } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { studioAssistantConfigured } from './studio-assistant.config';
import {
  planFor, plans, products, TestCheckoutDto, TestPaymentInputDto, TestPaymentsDto, TestProductDto,
} from './studio-test-payments.dto';
import { testShop } from './studio-test-shop';
import { inStudioOrg } from './studio-transaction';
import { testPayment } from './yookassa-test';

const idempotencyWindowMs = 24 * 60 * 60 * 1000;

function endOfSubscription(order: StudioTestPayment, captured: Date) {
  const plan = planFor(order);
  if (!plan) unavailable();
  const end = new Date(captured);
  // У «Секретаря» граница дня UTC как в админке. У ИИ срок отсчитывается с момента оплаты.
  if (plan.product === 'secretary') end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() + plan.days);
  return end;
}

function unavailable(): never {
  throw new NotFoundException('Тестовый магазин недоступен');
}

function status(order?: StudioTestPayment): TestProductDto['status'] {
  if (!order) return 'available';
  const plan = planFor(order);
  if (!plan && !(order.product === 'secretary' && order.status === 'succeeded')) return 'available';
  if (order.status === 'succeeded' && (!order.validUntil || order.validUntil.getTime() <= Date.now() ||
      (plan?.product === 'assistant' && order.answersUsed >= plan.answers))) return 'available';
  if (!order.paymentId && Date.now() - order.createdAt.getTime() >= idempotencyWindowMs) return 'available';
  if (order.status === 'succeeded' || order.status === 'canceled') return order.status;
  return 'pending';
}

@Injectable()
export class StudioTestPaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async checkout(orgId: string, input: TestPaymentInputDto): Promise<TestCheckoutDto> {
    const { product, expectedOrgId, planId = plans.find(plan => plan.product === product)?.id } = input;
    const shop = testShop(orgId);
    if (!shop || expectedOrgId !== orgId) unavailable();
    if (!planFor({ product, planId })) throw new BadRequestException('Выберите тариф для этого подключения');
    const { entry, eventId } = input;
    if (product === 'assistant' && (eventId || entry)) throw new BadRequestException('Для ИИ турнир не требуется');
    if (product === 'secretary' && !eventId && (entry || input.planId || process.env.NODE_ENV === 'production')) {
      throw new BadRequestException('Откройте подключение табло в турнире');
    }

    // Сохраняем ключ идемпотентности до запроса. Сетевой вызов не держит блокировку организации.
    const order = await inStudioOrg(this.prisma, orgId, async tx => {
      if (eventId && !await tx.event.findUnique({ where: { id: eventId, orgId, endedAt: null }, select: { id: true } })) {
        throw new NotFoundException('Турнир не найден');
      }
      const key = { orgId, shopId: shop.shopId, product };
      const previous = await tx.studioTestPayment.findUnique({ where: { orgId_shopId_product: key } });
      if (!previous) return tx.studioTestPayment.create({ data: { ...key, planId } });
      if (status(previous) === 'succeeded') return previous;
      if (status(previous) === 'pending' && planFor(previous)) {
        if (previous.planId !== planId) throw new ConflictException('Уже начата оплата другого тарифа');
        return previous;
      }
      return tx.studioTestPayment.update({
        where: { id: previous.id, orgId },
        // Срок и счётчик исчерпанного пакета остаются до подтверждения нового платежа.
        data: {
          id: randomUUID(), planId, status: 'pending', createdAt: new Date(), paymentId: null,
        },
      });
    });
    if (order.status === 'succeeded') return {};
    const back = eventId && '/dashboard/events/' + encodeURIComponent(eventId)
      + (entry === 'integration' ? '?step=4' : '/secretary') + '#board-payment';
    return this.sync(shop, order, back);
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
    await Promise.all(org.testPayments.filter(planFor).map(order => this.sync(shop, order)));
    const orders = await this.prisma.studioTestPayment.findMany({ where });
    return {
      amountRub: plans[0].amountRub, secretaryDays: plans.find(plan => plan.product === 'secretary').days,
      plans, assistantConfigured: studioAssistantConfigured(),
      products: products.map(product => {
        const order = orders.find(item => item.product === product);
        const state = status(order);
        if (state === 'available') return { product, status: state };
        return { product, status: state, planId: planFor(order)?.id,
          validUntil: state === 'succeeded' ? order.validUntil?.toISOString() : undefined };
      }),
    };
  }

  private async sync(shop: ReturnType<typeof testShop>, order: StudioTestPayment, back?: string): Promise<TestCheckoutDto> {
    const payment = await testPayment(shop, order, back);
    // Просроченный ответ не меняет новую попытку и не продлевает уже выданный доступ.
    const updated = await this.prisma.studioTestPayment.updateMany({
      where: {
        id: order.id, orgId: order.orgId, status: 'pending', org: { isActive: true },
        OR: [{ paymentId: null }, { paymentId: payment.id }],
      },
      data: {
        paymentId: payment.id, status: payment.status,
        ...(payment.status === 'succeeded' && { validUntil: endOfSubscription(order, payment.captured), answersUsed: 0 }),
      },
    });
    return updated.count && payment.status === 'pending' ? { confirmationUrl: payment.url } : {};
  }
}
