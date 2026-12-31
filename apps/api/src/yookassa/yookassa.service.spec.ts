import { randomUUID } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import axios from 'axios';
import { yookassaShop } from './yookassa.config';
import { YookassaService } from './yookassa.service';

describe('Общий магазин ЮKassa', () => {
  const service = new YookassaService();
  const shopId = '12345';
  const key = 'test_' + randomUUID();
  const site = 'http://localhost:3000';
  const api = 'https://api.yookassa.ru/v3';
  const order = { orderId: randomUUID(), shopId, amountKopecks: 1205, createdAt: new Date() };
  const checkout = { description: 'Тестовая покупка', returnPath: '/orders?paid=1#status' };
  const amount = { value: '12.05', currency: 'RUB' };
  const payment = {
    id: randomUUID(), test: true, recipient: { account_id: shopId }, metadata: { order_id: order.orderId },
    amount, status: 'pending', confirmation: { type: 'redirect', confirmation_url: 'https://yookassa.ru/pay' },
  };
  const get = jest.spyOn(axios, 'get');
  const post = jest.spyOn(axios, 'post');

  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      NODE_ENV: 'test', SITE_URL: site, YOOKASSA_TEST_SHOP_ID: shopId, YOOKASSA_TEST_SECRET_KEY: key,
    });
    get.mockReset().mockResolvedValue({ data: { account_id: shopId, test: true, status: 'enabled' } });
    post.mockReset().mockResolvedValue({ data: payment });
  });
  afterAll(() => jest.restoreAllMocks());

  it('создаёт платёж без данных Студии и проверяет его в том же магазине', async () => {
    expect(yookassaShop()).toEqual({ shopId, enabled: true });
    const options = { auth: { username: shopId, password: key }, timeout: 8000, maxRedirects: 0 };
    const result = await service.createPayment(order, checkout);
    expect(result).toEqual({ id: payment.id, status: 'pending', url: payment.confirmation.confirmation_url });
    expect(get).toHaveBeenCalledWith(api + '/me', options);
    expect(post).toHaveBeenCalledWith(api + '/payments', {
      amount, capture: true, description: checkout.description, metadata: { order_id: order.orderId },
      confirmation: { type: 'redirect', return_url: site + checkout.returnPath },
    }, { ...options, headers: { 'Idempotence-Key': order.orderId } });

    get.mockResolvedValue({ data: { ...payment, status: 'succeeded', paid: true } });
    expect(await service.getPayment(order, result.id)).toEqual({
      id: payment.id, status: 'succeeded', captured: order.createdAt,
    });
    expect(get).toHaveBeenLastCalledWith(api + '/payments/' + result.id, options);
    await expect(service.getPayment({ ...order, orderId: randomUUID() }, result.id))
      .rejects.toThrow(ServiceUnavailableException);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('принимает только прямые HTTPS-ссылки на оплату', async () => {
    for (const url of ['blob:https://yookassa.ru/id', 'https://user@yoomoney.ru/pay', 'http://yookassa.ru/pay']) {
      get.mockResolvedValueOnce({ data: {
        ...payment, confirmation: { type: 'redirect', confirmation_url: url },
      } });
      await expect(service.getPayment(order, payment.id)).rejects.toThrow(ServiceUnavailableException);
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('не отправляет запросы с неверными реквизитами, суммой или внешним адресом возврата', async () => {
    for (const change of [{ shopId: '77' }, { orderId: '' }, { amountKopecks: 0 }, { amountKopecks: 1.5 }]) {
      await expect(service.createPayment({ ...order, ...change }, checkout)).rejects.toThrow(ServiceUnavailableException);
    }
    for (const returnPath of ['https://other.invalid', '//other.invalid', '/\\other.invalid']) {
      await expect(service.createPayment(order, { ...checkout, returnPath })).rejects.toThrow(ServiceUnavailableException);
    }
    await expect(service.getPayment(order, '../me')).rejects.toThrow(ServiceUnavailableException);
    delete process.env.YOOKASSA_TEST_SECRET_KEY;
    await expect(service.getPayment(order, payment.id)).rejects.toThrow(ServiceUnavailableException);
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
});
