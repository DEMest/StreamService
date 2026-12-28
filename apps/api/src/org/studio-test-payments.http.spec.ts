import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import axios from 'axios';
import * as cookieParser from 'cookie-parser';
import { AccountSessionsService } from '../auth/account-sessions.service';
import { SessionAccessService } from '../auth/session-access.service';
import { configureApi } from '../common/api/configure-api';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { StudioChatController } from '../studio-assistant/studio-chat.controller';
import { StudioChatService } from '../studio-assistant/studio-chat.service';
import { SecretaryAccessController } from './secretary-access.controller';
import { SecretaryAccessService } from './secretary-access.service';
import { StudioEventAccess } from './studio-event-access';
import { StudioEventController } from './studio-event.controller';
import { StudioEventService } from './studio-event.service';
import { StudioTestPaymentsController } from './studio-test-payments.controller';
import { StudioTestPaymentsService } from './studio-test-payments.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const origin = 'http://localhost:3000';
const path = '/v1/org/test-payments';
const provider = 'https://api.yookassa.ru/v3';
const shopId = '12345';
const prices = {
  'assistant-week': { value: '299.00', currency: 'RUB' },
  'assistant-month': { value: '999.00', currency: 'RUB' },
  'secretary-month': { value: '499.00', currency: 'RUB' },
};
const amount = prices['assistant-week'];
const confirmationUrl = 'https://yoomoney.ru/checkout/payments/test';

describePostgres('Тестовый магазин Студии через HTTP и PostgreSQL', () => {
  const schema = 'test_shop_' + randomUUID().replaceAll('-', '');
  let prisma: PrismaClient;
  let app: INestApplication;
  let base: string;
  let jwt: JwtService;
  let orgId: string;
  let token: string;
  let paymentId: string;
  let orderId: string;
  let planId: keyof typeof prices;
  const get = jest.spyOn(axios, 'get');
  const post = jest.spyOn(axios, 'post');

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaClient({ datasourceUrl: url.href });
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: randomUUID() })],
      controllers: [StudioChatController, StudioTestPaymentsController, SecretaryAccessController, StudioEventController],
      providers: [
        StudioChatService, StudioTestPaymentsService, SecretaryAccessService, StudioEventService, StudioEventAccess,
        AccountSessionsService, SessionAccessService,
        { provide: PrismaService, useValue: prisma }, { provide: MailService, useValue: {} },
        { provide: S3Service, useValue: {} }, { provide: ImageService, useValue: {} },
      ],
    }).compile();
    jwt = moduleRef.get(JwtService);
    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
    if (prisma) {
      try { await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`); }
      finally { await prisma.$disconnect(); }
    }
  });

  function payment(overrides = {}) {
    return { data: {
      id: paymentId, recipient: { account_id: shopId }, test: true, amount: prices[planId], metadata: { order_id: orderId },
      status: 'pending', paid: false, captured_at: new Date().toISOString(), confirmation: { type: 'redirect', confirmation_url: confirmationUrl },
      ...overrides,
    } };
  }

  beforeEach(async () => {
    const slug = randomUUID();
    orgId = (await prisma.organization.create({ data: { name: slug, slug, passwordHash: 'fixture' } })).id;
    token = jwt.sign({ sub: orgId, orgId, role: 'org_admin' });
    jest.replaceProperty(process, 'env', {
      ...process.env, NODE_ENV: 'test', SITE_URL: origin, DEEPSEEK_API_KEY: 'test-only',
      YOOKASSA_TEST_ORG_ID: orgId, YOOKASSA_TEST_SHOP_ID: shopId, YOOKASSA_TEST_SECRET_KEY: 'test_' + randomUUID(),
    });
    paymentId = randomUUID();
    get.mockReset().mockImplementation(async url => {
      if (url === provider + '/me') return { data: { account_id: shopId, test: true, status: 'enabled' } };
      if (url === provider + '/payments/' + paymentId) return payment();
      throw new Error('Неожиданный запрос');
    });
    post.mockReset().mockImplementation(async (_url, data: any) => {
      orderId = data.metadata.order_id;
      return payment();
    });
  });

  function request(url: string, method = 'GET', body?: object, session = token, source = origin) {
    return fetch(base + url, {
      method, headers: { Cookie: 'access_token=' + session, Origin: source, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  }
  const start = (id: keyof typeof prices = 'assistant-week', extra = {}) => {
    planId = id;
    return request(path, 'POST', { product: id.split('-')[0], planId, expectedOrgId: orgId, ...extra });
  };
  const check = () => request(path + '/check', 'POST');
  const assistant = () => request('/v1/org/events/assistant/status').then(r => r.json());

  it('переходит на страницу ЮKassa и открывает чат только после проверки успешного платежа', async () => {
    planId = 'assistant-week';
    const result = await request(path, 'POST', { product: 'assistant', planId, expectedOrgId: orgId, amount: 1, returnUrl: 'bad' });
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ confirmationUrl });
    expect(post).toHaveBeenCalledWith(provider + '/payments', expect.objectContaining({
      amount, capture: true, confirmation: { type: 'redirect', return_url: origin + '/dashboard#studio-assistant' },
      metadata: { order_id: expect.any(String) },
    }), expect.objectContaining({ headers: { 'Idempotence-Key': orderId } }));
    expect(await assistant()).toMatchObject({ enabled: false });
    const captured = Date.now() - 3_600_000;
    get.mockResolvedValueOnce(payment({ status: 'succeeded', paid: true, captured_at: new Date(captured).toISOString() }));
    const until = new Date(captured + 7 * 86_400_000).toISOString();
    expect((await (await check()).json()).products).toContainEqual({
      product: 'assistant', planId, status: 'succeeded', validUntil: until, answersRemaining: 100,
    });
    expect(await assistant()).toMatchObject({ testPaymentsEnabled: true, validUntil: until });
    expect(await assistant()).toMatchObject({ enabled: true, answerLimit: 100, answersRemaining: 100 });
    delete process.env.DEEPSEEK_API_KEY;
    expect(await assistant()).toMatchObject({ enabled: false });
  });

  it('подключает «Секретаря» на 30 дней один раз, не трогает чат и не заменяет ручную подписку', async () => {
    const now = new Date();
    const event = await prisma.event.create({ data: {
      orgId, sport: 'Борьба', level: 'local', title: 'Кубок', startsOn: now, endsOn: now,
    } });
    const url = '/v1/org/events/' + event.id;
    const access = () => request(url + '/secretaries').then(r => r.json());
    const enable = () => request(url + '/secretary-profile', 'PUT', { profile: 'greco-roman-v1' });
    expect((await enable()).status).toBe(409);
    expect((await start('secretary-month', { eventId: 'unknown' })).status).toBe(404);
    expect((await start('secretary-month', { eventId: '../other' })).status).toBe(400);
    expect((await start('secretary-month', { eventId: event.id, entry: 'integration' })).status).toBe(200);
    expect(post).toHaveBeenCalledWith(provider + '/payments', expect.objectContaining({
      amount: prices['secretary-month'], confirmation: { type: 'redirect', return_url: origin + '/dashboard/events/' + event.id + '?step=4#board-payment' },
    }), expect.anything());
    get.mockImplementation(async () => payment({ status: 'succeeded', paid: true }));
    await Promise.all([check(), check()]);
    const first = await access();
    expect(first.canActivate).toBe(true);
    const end = new Date(first.secretaryUntil);
    expect(end.toISOString()).toMatch(/T00:00:00\.000Z$/);
    expect(end.getTime()).toBeGreaterThanOrEqual(now.getTime() + 29 * 86_400_000);
    expect(end.getTime()).toBeLessThanOrEqual(Date.now() + 30 * 86_400_000);
    expect((await enable()).status).toBe(204);
    await check();
    expect(await access()).toMatchObject({ enabled: true, secretaryUntil: first.secretaryUntil });
    expect(await assistant()).toMatchObject({ enabled: false });
    delete process.env.YOOKASSA_TEST_ORG_ID;
    expect(await access()).toMatchObject({ enabled: false, secretaryUntil: null });
    const later = new Date('2099-01-01');
    await prisma.organization.update({ where: { id: orgId }, data: { secretaryUntil: later } });
    process.env.YOOKASSA_TEST_ORG_ID = orgId;
    expect(await access()).toMatchObject({ enabled: true, secretaryUntil: later.toISOString() });
  });

  it('возвращает только к своему турниру и не принимает произвольный путь возврата', async () => {
    const other = await prisma.organization.create({ data: { name: randomUUID(), slug: randomUUID(), passwordHash: 'fixture' } });
    const data = { sport: 'Борьба', level: 'local', title: 'Кубок' };
    const event = await prisma.event.create({ data: { orgId, ...data } });
    const foreign = await prisma.event.create({ data: { orgId: other.id, ...data } });
    expect((await start('secretary-month', { eventId: foreign.id })).status).toBe(404);
    expect((await start('secretary-month', { eventId: event.id, entry: 'https://other.invalid' })).status).toBe(400);
    expect((await start('assistant-week', { eventId: event.id })).status).toBe(400);
    expect(post).not.toHaveBeenCalled();
    expect((await start('secretary-month', { eventId: event.id, entry: 'secretary' })).status).toBe(200);
    expect(post).toHaveBeenCalledWith(provider + '/payments', expect.objectContaining({
      confirmation: { type: 'redirect', return_url: origin + '/dashboard/events/' + event.id + '/secretary#board-payment' },
    }), expect.anything());
  });

  it('не создаёт заказы за другую организацию, без прав, с чужого сайта или в production на localhost', async () => {
    const body = { product: 'assistant', planId: 'assistant-week', expectedOrgId: orgId };
    const outsider = await prisma.organization.create({ data: { name: 'other', slug: 'other', passwordHash: 'fixture' } });
    const other = jwt.sign({ sub: outsider.id, orgId: outsider.id, role: 'org_admin' });
    const reader = await prisma.user.create({ data: { login: 'viewer', role: 'ad_manager', passwordHash: 'fixture' } });
    const viewer = jwt.sign({ sub: reader.id, role: reader.role });
    expect((await request(path, 'POST', body, '')).status).toBe(401);
    expect((await request(path, 'POST', body, viewer)).status).toBe(403);
    expect((await request(path, 'POST', body, token, 'https://other.invalid')).status).toBe(403);
    expect((await request(path, 'POST', body, other)).status).toBe(404);
    expect((await request(path, 'POST', { ...body, expectedOrgId: 'other' })).status).toBe(404);
    expect((await request(path, 'POST', { ...body, product: 'unknown' })).status).toBe(400);
    expect((await request(path, 'POST', { ...body, planId: 'secretary-month' })).status).toBe(400);
    expect((await request(path, 'POST', { ...body, planId: 'unknown' })).status).toBe(400);
    expect((await request(path, 'POST', { ...body, planId: null })).status).toBe(400);
    process.env.NODE_ENV = 'production';
    expect((await start()).status).toBe(404);
    process.env.NODE_ENV = 'test';
    process.env.YOOKASSA_TEST_SECRET_KEY = 'not-a-test-key';
    expect((await start()).status).toBe(404);
    await prisma.organization.update({ where: { id: orgId }, data: { legacyLoginEnabled: false } });
    expect((await check()).status).toBe(401);
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('на сайте работает только для тестовой организации и не подменяет незавершённый тариф', async () => {
    process.env.NODE_ENV = 'production';
    process.env.SITE_URL = 'https://liga-live.ru.example.com';
    expect((await start()).status).toBe(404);
    process.env.SITE_URL = 'https://liga-live.ru';
    expect(await assistant()).toEqual({ enabled: false, testPaymentsEnabled: true });
    const data = await (await check()).json();
    expect(data.plans).toEqual([
      { id: 'assistant-week', product: 'assistant', amountRub: 299, days: 7, answers: 100 },
      { id: 'assistant-month', product: 'assistant', amountRub: 999, days: 30, answers: 500 },
      { id: 'secretary-month', product: 'secretary', amountRub: 499, days: 30 },
    ]);
    expect((await start('assistant-month')).status).toBe(200);
    expect(post).toHaveBeenCalledWith(provider + '/payments', expect.objectContaining({
      amount: prices['assistant-month'], confirmation: {
        type: 'redirect', return_url: 'https://liga-live.ru/dashboard#studio-assistant',
      },
    }), expect.anything());
    expect((await start()).status).toBe(409);
    expect(post).toHaveBeenCalledTimes(1);
    planId = 'assistant-month';
    const now = Date.now();
    get.mockResolvedValueOnce(payment({ status: 'succeeded', paid: true, captured_at: new Date(now).toISOString() }));
    await check();
    expect(await assistant()).toMatchObject({
      enabled: true, answerLimit: 500, answersRemaining: 500, validUntil: new Date(now + 30 * 86_400_000).toISOString(),
    });
    expect(await (await start()).json()).toEqual({});
    expect(post).toHaveBeenCalledTimes(1);
    delete process.env.YOOKASSA_TEST_ORG_ID;
    expect(await assistant()).toEqual({ enabled: false });
    expect((await start()).status).toBe(404);
  });

  const chat = '/v1/org/events/assistant/chat';
  const ask = (version: number, extra = {}, url = chat) => request(url, 'POST', {
    expectedOrgId: orgId, section: 'studio', version, prompt: 'Готовим турнир', ...extra,
  });
  const reply = { data: { choices: [{ finish_reason: 'stop', message: { content: 'Сколько будет ковров?' } }] } };

  async function activate(answersUsed = 0) {
    expect((await start()).status).toBe(200);
    get.mockResolvedValueOnce(payment({ status: 'succeeded', paid: true }));
    expect((await check()).status).toBe(200);
    await prisma.studioTestPayment.update({ where: { id: orderId, orgId }, data: { answersUsed } });
    post.mockReset().mockResolvedValue(reply);
  }

  function newAttempt() {
    paymentId = randomUUID();
    post.mockImplementationOnce(async (_url, data: any) => {
      orderId = data.metadata.order_id;
      return payment();
    });
  }

  const settle = (captured = new Date()) => payment({ status: 'succeeded', paid: true, captured_at: captured.toISOString() });
  const plusDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString();

  it('прибавляет 100 ответов к оставшимся 80 и 7 дней к прежнему сроку ровно один раз', async () => {
    await activate(20);
    const { validUntil } = await assistant();
    const first = orderId;
    expect((await start('assistant-week', { renewFrom: 'wrong' })).status).toBe(400);
    expect((await start('assistant-week', { renewFrom: plusDays(validUntil, 30) })).status).toBe(409);
    expect(post).not.toHaveBeenCalled();
    newAttempt();
    expect(await (await start('assistant-week', { renewFrom: validUntil })).json()).toEqual({ confirmationUrl });
    expect(orderId).not.toBe(first);
    expect(await assistant()).toMatchObject({ validUntil, answersRemaining: 80, paymentPending: true });
    expect(await (await start('assistant-week', { renewFrom: validUntil })).json()).toEqual({ confirmationUrl });
    expect(post).toHaveBeenCalledTimes(1);
    const paid = settle();
    get.mockResolvedValueOnce(paid).mockResolvedValueOnce(paid);
    await Promise.all([check(), check()]);
    expect(await assistant()).toMatchObject({
      validUntil: plusDays(validUntil, 7), answersRemaining: 180, answerLimit: 200,
    });
    expect((await start('assistant-week', { renewFrom: validUntil })).status).toBe(409);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('продолжает считать ответы во время смены тарифа и сохраняет старый пакет при отмене', async () => {
    await activate(20);
    const { validUntil } = await assistant();
    newAttempt();
    await start('assistant-month', { renewFrom: validUntil });
    expect((await ask(0)).status).toBe(200);
    expect(await assistant()).toMatchObject({ answerLimit: 100, answersRemaining: 79, validUntil });
    get.mockResolvedValueOnce(payment({ status: 'canceled' }));
    await check();
    expect((await ask(1)).status).toBe(200);
    expect(await assistant()).toEqual({
      enabled: true, testPaymentsEnabled: true, validUntil, answerLimit: 100, answersRemaining: 78,
    });
    newAttempt();
    await start('assistant-month', { renewFrom: validUntil });
    get.mockImplementationOnce(async () => {
      expect((await ask(2)).status).toBe(200);
      return settle();
    });
    await check();
    expect(await assistant()).toMatchObject({ answerLimit: 600, answersRemaining: 577, validUntil: plusDays(validUntil, 30) });
  });

  it('не переносит остаток, если ЮKassa приняла оплату уже по окончании доступа', async () => {
    await activate(20);
    const { validUntil } = await assistant();
    newAttempt();
    await start('assistant-month', { renewFrom: validUntil });
    const later = new Date(plusDays(validUntil, 1));
    get.mockResolvedValueOnce(settle(later));
    await check();
    expect(await assistant()).toMatchObject({ answersRemaining: 500, answerLimit: 500, validUntil: plusDays(validUntil, 31) });
  });

  it('сохраняет ответ, начатый до оплаты, и учитывает его ровно один раз после продления прежнего пакета', async () => {
    await activate(20);
    const { validUntil } = await assistant();
    // Такой пакет куплен до появления отдельного общего лимита.
    await prisma.studioTestPayment.update({ where: { id: orderId, orgId }, data: { answerLimit: null } });
    post.mockImplementationOnce(async () => {
      newAttempt();
      expect((await start('assistant-month', { renewFrom: validUntil })).status).toBe(200);
      get.mockResolvedValueOnce(settle());
      await check();
      return reply;
    });
    expect((await ask(0)).status).toBe(200);
    expect(await assistant()).toMatchObject({ answerLimit: 600, answersRemaining: 579, validUntil: plusDays(validUntil, 30) });
  });

  it('подтверждает уже созданное продление и без возврата на сайт, не выставляет новый счёт', async () => {
    await activate(20);
    const { validUntil } = await assistant();
    newAttempt();
    expect((await start('assistant-week', { renewFrom: validUntil })).status).toBe(200);
    const service = app.get(StudioTestPaymentsService);
    get.mockResolvedValueOnce(settle());
    await service.checkPending();
    expect(await assistant()).toMatchObject({ answersRemaining: 180, validUntil: plusDays(validUntil, 7) });
    get.mockClear();
    await service.checkPending();
    expect(get).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('продлевает табло и UWW от более поздней границы, не меняет ручную подписку и не отключает пульт', async () => {
    const event = await prisma.event.create({ data: { orgId, sport: 'Борьба', level: 'local', title: 'Кубок' } });
    const access = () => request('/v1/org/events/' + event.id + '/secretaries').then(r => r.json());
    const manual = new Date('2086-01-01T00:00:00.000Z');
    await prisma.organization.update({ where: { id: orgId }, data: { secretaryUntil: manual } });
    const product = async () => (await (await check()).json()).products.find(p => p.product === 'secretary');
    const buy = (renewFrom: string) => start('secretary-month', { eventId: event.id, entry: 'integration', renewFrom });
    expect(await product()).toMatchObject({ validUntil: manual.toISOString() });
    expect((await buy(manual.toISOString())).status).toBe(200);
    get.mockResolvedValueOnce(settle());
    const first = plusDays(manual.toISOString(), 30);
    expect(await product()).toMatchObject({ validUntil: first, status: 'succeeded' });
    expect((await prisma.organization.findUnique({ where: { id: orgId } })).secretaryUntil).toEqual(manual);
    newAttempt();
    expect((await buy(first)).status).toBe(200);
    expect(await access()).toMatchObject({ secretaryUntil: first, canActivate: true });
    get.mockResolvedValueOnce(payment({ status: 'canceled' }));
    await check();
    expect(await access()).toMatchObject({ secretaryUntil: first, canActivate: true });
    newAttempt();
    await buy(first);
    get.mockResolvedValueOnce(settle());
    expect(await product()).toMatchObject({ validUntil: plusDays(first, 30) });
    expect((await buy(first)).status).toBe(409);
    expect(await assistant()).toMatchObject({ enabled: false });
  });

  it('считает только сохранённые ответы, даёт перечитать последний и купить следующий пакет', async () => {
    await activate(98);
    post.mockRejectedValueOnce(new Error('timeout'));
    expect((await ask(0)).status).toBe(503);
    expect(await assistant()).toMatchObject({ answersRemaining: 2 });
    expect((await ask(0)).status).toBe(200);
    expect((await ask(0)).status).toBe(409);
    expect(await assistant()).toMatchObject({ answersRemaining: 1 });
    const direct = () => request('/v1/org/events/assistant', 'POST', { prompt: 'Готовим турнир' });
    expect((await direct()).status).toBe(200);
    expect(await assistant()).toMatchObject({ enabled: true, answersRemaining: 0 });
    expect(await (await request(chat)).json()).toMatchObject({ version: 1, messages: expect.any(Array) });
    expect((await ask(1)).status).toBe(403);
    expect((await direct()).status).toBe(403);
    expect(post).toHaveBeenCalledTimes(3);
    const old = orderId;
    newAttempt();
    expect((await start('assistant-month')).status).toBe(200);
    expect(orderId).not.toBe(old);
    expect(await assistant()).toMatchObject({ enabled: true, paymentPending: true, answerLimit: 100, answersRemaining: 0 });
    expect((await request(chat)).status).toBe(200);
    expect((await ask(1)).status).toBe(403);
    get.mockResolvedValueOnce(payment({ status: 'succeeded', paid: true }));
    await check();
    expect(await assistant()).toMatchObject({ enabled: true, answersRemaining: 500 });
    expect((await request(chat)).status).toBe(200);
  });

  it('после отмены продления оставляет только историю до конца уже оплаченного срока', async () => {
    await activate(100);
    const { validUntil } = await assistant();
    newAttempt();
    expect((await start('assistant-month')).status).toBe(200);
    get.mockResolvedValueOnce(payment({ status: 'canceled' }));
    expect((await (await check()).json()).products).toContainEqual({
      product: 'assistant', status: 'canceled', planId: 'assistant-month', validUntil, answersRemaining: 0,
    });
    expect(await assistant()).toEqual({ enabled: true, testPaymentsEnabled: true, validUntil, answerLimit: 100, answersRemaining: 0 });
    expect((await request(chat)).status).toBe(200);
    expect((await ask(0)).status).toBe(403);
    await prisma.studioTestPayment.update({ where: { id: orderId, orgId }, data: { validUntil: new Date(0) } });
    expect((await request(chat)).status).toBe(403);
  });

  it('при двух одновременных запросах в разных диалогах сохраняет только один последний ответ', async () => {
    await activate(99);
    const url = chat + '/sessions';
    const { sessionId } = await (await request(url, 'POST', { expectedOrgId: orgId })).json();
    let concurrent: number;
    post.mockImplementationOnce(async () => {
      concurrent = (await ask(0, {}, url + '/' + sessionId)).status;
      return reply;
    });
    expect((await ask(0)).status).toBe(403);
    expect(concurrent).toBe(200);
    expect(await (await request(chat)).json()).toMatchObject({ version: 0, messages: [] });
    expect(await assistant()).toMatchObject({ answersRemaining: 0 });
    expect((await prisma.studioTestPayment.findUnique({ where: { id: orderId, orgId } })).answersUsed).toBe(100);
  });

  it('после последнего ответа разрешает подтвердить уже предложенные схватки без списания', async () => {
    await activate(99);
    const now = new Date();
    const { id: eventId } = await prisma.event.create({ data: {
      orgId, sport: 'Борьба', level: 'local', title: 'Кубок', startsOn: now, endsOn: now,
      venues: { create: { number: 1 } },
    } });
    const prompt = 'Добавь схватки, слева синий, справа красный\nИванов — Петров';
    expect(await (await ask(0, { prompt, eventId })).json()).toMatchObject({ canConfirmBouts: true });
    expect(await assistant()).toMatchObject({ answersRemaining: 0 });
    expect((await ask(1, { prompt: 'Подтверждаю', eventId })).status).toBe(200);
    expect(await assistant()).toMatchObject({ answersRemaining: 0 });
    expect(post).not.toHaveBeenCalled();
  });

  it('не списывает запоздалый ответ с другого пакета и сохраняет ручной доступ без лимита', async () => {
    await activate();
    const next = randomUUID();
    post.mockImplementationOnce(async () => {
      await prisma.studioTestPayment.update({ where: { id: orderId, orgId }, data: { id: next } });
      return reply;
    });
    expect((await ask(0)).status).toBe(409);
    expect(await assistant()).toMatchObject({ answersRemaining: 100 });
    await prisma.organization.update({ where: { id: orgId }, data: { studioAssistantEnabled: true } });
    expect(await assistant()).toEqual({ enabled: true, testPaymentsEnabled: true });
    expect((await ask(0)).status).toBe(200);
    await prisma.organization.update({ where: { id: orgId }, data: { studioAssistantEnabled: false } });
    expect(await assistant()).toMatchObject({ answersRemaining: 100 });
    await prisma.studioTestPayment.update({ where: { id: next, orgId }, data: { validUntil: new Date(0) } });
    expect((await ask(1)).status).toBe(403);
    expect(await assistant()).toMatchObject({ enabled: false });
    expect((await (await check()).json()).products).toContainEqual(
      expect.objectContaining({ product: 'assistant', status: 'available' }));
  });

  it('проверяет тип магазина до создания платежа и не возвращает реквизиты при сбое', async () => {
    get.mockResolvedValueOnce({ data: { account_id: shopId, test: false, status: 'enabled' } });
    expect((await start()).status).toBe(503);
    expect(post).not.toHaveBeenCalled();
    post.mockRejectedValueOnce(new Error(process.env.YOOKASSA_TEST_SECRET_KEY));
    const failed = await start();
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain(process.env.YOOKASSA_TEST_SECRET_KEY);
    expect((await (await check()).json()).products).toContainEqual({ product: 'assistant', status: 'pending', planId });
    expect((await start()).status).toBe(200);
    expect(post.mock.calls[0][2].headers).toEqual({ 'Idempotence-Key': orderId });
    expect(await (await start()).json()).toEqual({ confirmationUrl });
    expect(post).toHaveBeenCalledTimes(2);
    const previous = orderId;
    get.mockResolvedValueOnce(payment({ status: 'canceled' }));
    expect((await (await check()).json()).products).toContainEqual(expect.objectContaining({ product: 'assistant', status: 'canceled' }));
    expect(await assistant()).toMatchObject({ enabled: false });
    paymentId = randomUUID();
    await start();
    expect(orderId).not.toBe(previous);
  });

  it('не открывает доступ по неподтверждённому платежу или подменённым реквизитам', async () => {
    await start();
    for (const mismatch of [
      { test: false }, { id: randomUUID() }, { metadata: { order_id: randomUUID() } },
      { recipient: { account_id: 'other' } }, { amount: { ...amount, value: '1.00' } },
      { amount: { ...amount, currency: 'USD' } }, { paid: false }, { refunded_amount: amount },
    ]) {
      get.mockResolvedValueOnce(payment({ status: 'succeeded', paid: true, ...mismatch }));
      expect((await check()).status).toBe(503);
      expect(await assistant()).toMatchObject({ enabled: false });
    }
    get.mockResolvedValueOnce(payment({
      confirmation: { type: 'redirect', confirmation_url: 'https://yoomoney.ru.example.com/pay' },
    }));
    expect((await start()).status).toBe(503);
    get.mockResolvedValueOnce(payment({ status: 'succeeded', paid: true }));
    await check();
    expect(await assistant()).toMatchObject({ enabled: true, answerLimit: 100, answersRemaining: 100 });
    process.env.NODE_ENV = 'production';
    expect(await assistant()).toMatchObject({ enabled: false });
  });
});
