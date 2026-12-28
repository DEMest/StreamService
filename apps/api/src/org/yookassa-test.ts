import { ServiceUnavailableException } from '@nestjs/common';
import type { StudioTestPayment } from '@prisma/client';
import axios from 'axios';
import type { testShop } from './studio-test-shop';

const api = 'https://api.yookassa.ru/v3';
export const amountRub = 10;
const amount = { value: amountRub.toFixed(2), currency: 'RUB' };
type Shop = NonNullable<ReturnType<typeof testShop>>;

function unavailable(): never {
  throw new ServiceUnavailableException('Не удалось проверить тестовый платёж ЮKassa. Повторите попытку.');
}

function confirmationUrl(value: unknown) {
  if (typeof value !== 'string' || !URL.canParse(value)) unavailable();
  const url = new URL(value);
  if (!['https://yoomoney.ru', 'https://yookassa.ru'].includes(url.origin) || url.username || url.password) unavailable();
  return url.href;
}

export async function testPayment(shop: Shop, order: StudioTestPayment) {
  const options = { auth: { username: shop.shopId, password: shop.key }, timeout: 8000, maxRedirects: 0 };
  try {
    let payment;
    if (order.paymentId) {
      payment = (await axios.get(api + '/payments/' + encodeURIComponent(order.paymentId), options)).data;
    } else {
      const { data } = await axios.get(api + '/me', options);
      if (data.test !== true || data.account_id !== shop.shopId || data.status !== 'enabled') unavailable();
      payment = (await axios.post(api + '/payments', {
        amount, capture: true,
        description: order.product === 'assistant' ? 'Лига Лайв · Тест ИИ-помощника' : 'Лига Лайв · Тест борцовского табло',
        confirmation: { type: 'redirect', return_url: shop.site + '/dashboard#test-payments' },
        metadata: { order_id: order.id },
      }, { ...options, headers: { 'Idempotence-Key': order.id } })).data;
    }
    if (payment.test !== true || payment.recipient?.account_id !== shop.shopId ||
        typeof payment.id !== 'string' || !/^[\w-]{1,128}$/.test(payment.id) ||
        (order.paymentId && order.paymentId !== payment.id) ||
        payment.metadata?.order_id !== order.id || payment.amount?.currency !== amount.currency ||
        payment.amount.value !== amount.value) unavailable();

    const id: string = payment.id;
    if (payment.status === 'canceled') return { id, status: 'canceled' } as const;
    if (payment.status === 'succeeded' && payment.paid === true &&
        (!payment.refunded_amount || payment.refunded_amount.value === '0.00')) {
      return { id, status: 'succeeded' } as const;
    }
    if (payment.status !== 'pending' || payment.confirmation?.type !== 'redirect') unavailable();
    return { id, status: 'pending', url: confirmationUrl(payment.confirmation.confirmation_url) } as const;
  } catch {
    // Ошибка Axios содержит заголовки авторизации и тело ответа провайдера.
    unavailable();
  }
}
