import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Prisma, StudioTestPayment } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { yookassaIdempotencyWindowMs, YookassaService } from '../yookassa/yookassa.service';
import { boardAccessUntil } from './secretary-access-policy';
import { studioAssistantConfigured } from './studio-assistant.config';
import {
  planFor, plans, products, TestCheckoutDto, TestPaymentInputDto, TestPaymentsDto, TestProductDto,
} from './studio-test-payments.dto';
import { assistantBalance, testShop } from './studio-test-shop';
import { inStudioOrg } from './studio-transaction';

type Shop = NonNullable<ReturnType<typeof testShop>>;

async function manualBoardEnd(tx: Prisma.TransactionClient, orgId: string) {
  const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId }, select: { secretaryUntil: true } });
  return org.secretaryUntil;
}

function activeUntil(product: string, order: StudioTestPayment | undefined, manual: Date | null, at = new Date()) {
  const end = product === 'secretary' ? boardAccessUntil(manual, order)
    : assistantBalance(order) && order.validUntil;
  return end && end > at ? end : undefined;
}

function grant(order: StudioTestPayment, captured: Date, manual: Date | null) {
  const plan = planFor(order);
  if (!plan) unavailable();
  const previous = activeUntil(order.product, order, manual, captured);
  const end = new Date(previous ?? captured);
  // Дату считаем по моменту оплаты, даже если проверили её позже.
  if (plan.product === 'secretary' && !previous) end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() + plan.days);
  const access = { validUntil: end, accessId: previous ? order.accessId : null };
  if (plan.product === 'secretary') return access;
  const balance = previous && assistantBalance(order);
  return {
    ...access, answerLimit: (balance?.limit ?? 0) + plan.answers,
    // Пока шла оплата, в другом чате могли потратить ещё один ответ.
    ...(balance ? {} : { answersUsed: 0 }),
  };
}

function unavailable(): never {
  throw new NotFoundException('Тестовый магазин недоступен');
}

function status(order?: StudioTestPayment): TestProductDto['status'] {
  if (!order) return 'available';
  const plan = planFor(order);
  if (!plan && !(order.product === 'secretary' && order.status === 'succeeded')) return 'available';
  if (order.status === 'succeeded' && (!order.validUntil || order.validUntil.getTime() <= Date.now() ||
      assistantBalance(order)?.remaining === 0)) return 'available';
  if (!order.paymentId && Date.now() - order.createdAt.getTime() >= yookassaIdempotencyWindowMs) return 'available';
  if (order.status === 'succeeded' || order.status === 'canceled') return order.status;
  return 'pending';
}

@Injectable()
export class StudioTestPaymentsService {
  private readonly logger = new Logger(StudioTestPaymentsService.name);

  constructor(private readonly prisma: PrismaService, private readonly yookassa: YookassaService) {}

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
      const state = status(previous);
      if (state === 'pending') {
        if (previous.planId !== planId) throw new ConflictException('Уже начата оплата другого тарифа');
        return previous;
      }
      if (!input.renewFrom && state === 'succeeded') return previous;
      const manual = product === 'secretary' ? await manualBoardEnd(tx, orgId) : null;
      const until = activeUntil(product, previous, manual);
      // Старая форма или повтор после успешного платежа не могут открыть ещё один заказ.
      if (input.renewFrom && until?.getTime() !== Date.parse(input.renewFrom)) {
        throw new ConflictException('Срок доступа изменился. Проверьте обновлённые условия.');
      }
      if (!previous) return tx.studioTestPayment.create({ data: { ...key, planId } });
      const keep = activeUntil(product, previous, null);
      return tx.studioTestPayment.update({
        where: { id: previous.id, orgId },
        data: {
          id: randomUUID(), planId, status: 'pending', createdAt: new Date(), paymentId: null,
          accessId: keep ? previous.accessId ?? previous.id : null,
          answerLimit: keep ? assistantBalance(previous)?.limit ?? null : null,
          validUntil: keep ?? null, answersUsed: keep ? previous.answersUsed : 0,
        },
      });
    });
    if (order.status === 'succeeded') return {};
    const back = eventId && '/dashboard/events/' + encodeURIComponent(eventId)
      + (entry === 'integration' ? '?step=4' : '/secretary') + '#board-payment';
    return this.sync(order, back);
  }

  // Пользователь мог закрыть страницу ЮKassa после оплаты. Только читаем уже созданные платежи.
  @Cron('0 * * * * *', { waitForCompletion: true })
  async checkPending() {
    const orgId = process.env.YOOKASSA_TEST_ORG_ID;
    const shop = testShop(orgId);
    if (!shop) return;
    try {
      await this.refresh(orgId, shop);
    } catch {
      this.logger.warn('Не удалось проверить ожидающие тестовые платежи. Повторим в следующую минуту.');
    }
  }

  private async refresh(orgId: string, shop: Shop) {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId, isActive: true },
      select: { testPayments: { where: { orgId, shopId: shop.shopId, status: 'pending', paymentId: { not: null } } } },
    });
    if (!org) unavailable();
    await Promise.all(org.testPayments.filter(planFor).map(order => this.sync(order)));
  }

  async check(orgId: string): Promise<TestPaymentsDto> {
    const shop = testShop(orgId);
    if (!shop) unavailable();
    await this.refresh(orgId, shop);
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId, isActive: true },
      select: { secretaryUntil: true, testPayments: { where: { orgId, shopId: shop.shopId } } },
    });
    if (!org) unavailable();
    return {
      amountRub: plans[0].amountRub, secretaryDays: plans.find(plan => plan.product === 'secretary').days,
      plans, assistantConfigured: studioAssistantConfigured(),
      products: products.map(product => {
        const order = org.testPayments.find(item => item.product === product);
        const state = status(order);
        const until = activeUntil(product, order, org.secretaryUntil);
        return {
          product, status: state, planId: state !== 'available' ? planFor(order)?.id : undefined,
          validUntil: until?.toISOString(), answersRemaining: until && assistantBalance(order)?.remaining,
        };
      }),
    };
  }

  private async sync(order: StudioTestPayment, back?: string): Promise<TestCheckoutDto> {
    const plan = planFor(order);
    if (!plan) unavailable();
    const invoice = {
      orderId: order.id, shopId: order.shopId, amountKopecks: plan.amountRub * 100, createdAt: order.createdAt,
    };
    const payment = order.paymentId !== null
      ? await this.yookassa.getPayment(invoice, order.paymentId)
      : await this.yookassa.createPayment(invoice, {
        description: plan.product === 'assistant'
          ? `Лига Лайв · Тест ИИ-помощника · ${plan.days} дней · ${plan.answers} ответов`
          : `Лига Лайв · Тест борцовского табло · ${plan.days} дней`,
        returnPath: plan.product === 'assistant' ? '/dashboard#studio-assistant' : back ?? '/dashboard/events',
      });
    // При повторной проверке открытого счёта обновлять строку и блокировать организацию не нужно.
    if (order.paymentId && payment.status === 'pending') return { confirmationUrl: payment.url };
    // Просроченный ответ не меняет новую попытку и не продлевает уже выданный доступ.
    const updated = await inStudioOrg(this.prisma, order.orgId, async tx => {
      const manual = payment.status === 'succeeded' && order.product === 'secretary'
        ? await manualBoardEnd(tx, order.orgId) : null;
      return tx.studioTestPayment.updateMany({
        where: {
          id: order.id, orgId: order.orgId, status: 'pending', shopId: order.shopId,
          OR: [{ paymentId: null }, { paymentId: payment.id }],
        },
        data: {
          paymentId: payment.id, status: payment.status,
          ...(payment.status === 'succeeded' && grant(order, payment.captured, manual)),
        },
      });
    });
    return updated.count && payment.status === 'pending' ? { confirmationUrl: payment.url } : {};
  }
}
