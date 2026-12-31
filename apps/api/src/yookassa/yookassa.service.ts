import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import axios from 'axios';
import { yookassaCredentials } from './yookassa.config';

const api = 'https://api.yookassa.ru/v3';
const paymentIdPattern = /^[\w-]{1,128}$/;
export const yookassaIdempotencyWindowMs = 24 * 60 * 60 * 1000;

export type YookassaOrder = {
  // Идентификатор попытки должен быть уникален для всего магазина и сохранён до первого запроса.
  orderId: string;
  shopId: string;
  amountKopecks: number;
  createdAt: Date;
};

type Checkout = { description: string; returnPath: string };
export type YookassaPayment =
  | { id: string; status: 'pending'; url: string }
  | { id: string; status: 'succeeded'; captured: Date }
  | { id: string; status: 'canceled' };

function unavailable(): never {
  throw new ServiceUnavailableException('Не удалось проверить тестовый платёж ЮKassa. Повторите попытку.');
}

function confirmationUrl(value: unknown) {
  if (typeof value !== 'string' || !URL.canParse(value)) unavailable();
  const url = new URL(value);
  if (url.protocol !== 'https:' || !['https://yoomoney.ru', 'https://yookassa.ru'].includes(url.origin) ||
      url.username || url.password) unavailable();
  return url.href;
}

function returnUrl(site: string, path: string) {
  if (!path.startsWith('/') || path.startsWith('//')) unavailable();
  const url = new URL(path, site);
  if (url.origin !== new URL(site).origin || url.username || url.password) unavailable();
  return url.href;
}

@Injectable()
export class YookassaService {
  createPayment(order: YookassaOrder, { description, returnPath }: Checkout) {
    return this.request(order, { description, returnPath });
  }

  getPayment(order: YookassaOrder, paymentId: string) {
    return this.request(order, { paymentId });
  }

  private async request(order: YookassaOrder, action: Checkout | { paymentId: string }): Promise<YookassaPayment> {
    const shop = yookassaCredentials();
    const { orderId, amountKopecks } = order;
    if (!shop || shop.shopId !== order.shopId || typeof orderId !== 'string' || !/^[\w-]{1,64}$/.test(orderId) ||
        !Number.isSafeInteger(amountKopecks) || amountKopecks <= 0) unavailable();
    const value = Math.floor(amountKopecks / 100) + '.' + String(amountKopecks % 100).padStart(2, '0');
    const amount = { value, currency: 'RUB' };
    const options = { auth: { username: shop.shopId, password: shop.key }, timeout: 8000, maxRedirects: 0 };
    try {
      let payment;
      if ('paymentId' in action) {
        if (typeof action.paymentId !== 'string' || !paymentIdPattern.test(action.paymentId)) unavailable();
        payment = (await axios.get(api + '/payments/' + encodeURIComponent(action.paymentId), options)).data;
      } else {
        const return_url = returnUrl(shop.site, action.returnPath);
        const { data } = await axios.get(api + '/me', options);
        if (data.test !== true || data.account_id !== shop.shopId || data.status !== 'enabled') unavailable();
        payment = (await axios.post(api + '/payments', {
          amount, capture: true, description: action.description,
          confirmation: { type: 'redirect', return_url },
          metadata: { order_id: orderId },
        }, { ...options, headers: { 'Idempotence-Key': orderId } })).data;
      }
      if (payment.test !== true || payment.recipient?.account_id !== shop.shopId ||
          typeof payment.id !== 'string' || !paymentIdPattern.test(payment.id) ||
          ('paymentId' in action && action.paymentId !== payment.id) ||
          payment.metadata?.order_id !== orderId || payment.amount?.currency !== amount.currency ||
          payment.amount.value !== amount.value) unavailable();

      const id: string = payment.id;
      if (payment.status === 'canceled') return { id, status: 'canceled' };
      if (payment.status === 'succeeded' && payment.paid === true &&
          (!payment.refunded_amount || payment.refunded_amount.value === '0.00')) {
        const captured = new Date(payment.captured_at ?? order.createdAt);
        if (!Number.isFinite(captured.getTime())) unavailable();
        return { id, status: 'succeeded', captured };
      }
      if (payment.status !== 'pending' || payment.confirmation?.type !== 'redirect') unavailable();
      return { id, status: 'pending', url: confirmationUrl(payment.confirmation.confirmation_url) };
    } catch {
      // Ошибка Axios содержит заголовки авторизации и тело ответа провайдера.
      unavailable();
    }
  }
}
