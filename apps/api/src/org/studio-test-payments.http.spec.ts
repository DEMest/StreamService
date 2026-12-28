import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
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
const amount = { value: '10.00', currency: 'RUB' };
const confirmationUrl = 'https://yoomoney.ru/checkout/payments/test';

describePostgres('Тестовый магазин Студии через HTTP и PostgreSQL', () => {
  const schema = 'test_shop_' + randomUUID().replaceAll('-', '');
  let home: string;
  let prisma: PrismaClient;
  let app: INestApplication;
  let base: string;
  let jwt: JwtService;
  let orgId: string;
  let token: string;
  let paymentId: string;
  let orderId: string;
  const get = jest.spyOn(axios, 'get');
  const post = jest.spyOn(axios, 'post');

  beforeAll(async () => {
    home = mkdtempSync(join(os.tmpdir(), 'studio-payments-'));
    jest.spyOn(os, 'homedir').mockReturnValue(home);
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaClient({ datasourceUrl: url.href });
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: randomUUID() })],
      controllers: [StudioTestPaymentsController, SecretaryAccessController, StudioEventController],
      providers: [
        StudioTestPaymentsService, SecretaryAccessService, StudioEventService, StudioEventAccess,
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
    if (home) rmSync(home, { recursive: true, force: true });
    await app?.close();
    if (prisma) {
      try { await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`); }
      finally { await prisma.$disconnect(); }
    }
  });

  function payment(overrides = {}) {
    return { data: {
      id: paymentId, recipient: { account_id: shopId }, test: true, amount, metadata: { order_id: orderId },
      status: 'pending', paid: false, confirmation: { type: 'redirect', confirmation_url: confirmationUrl },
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
  const start = (product = 'assistant') => request(path, 'POST', { product, expectedOrgId: orgId });
  const check = () => request(path + '/check', 'POST');
  const assistant = () => request('/v1/org/events/assistant/status').then(r => r.json());

  it('хранит только состояние теста вне БД и закрывает доступ при повреждении файла', async () => {
    await start();
    get.mockResolvedValueOnce(payment({ status: 'succeeded', paid: true }));
    await check();
    expect(await assistant()).toEqual({ enabled: true });
    const dir = join(home, '.liga-live', 'yookassa-test');
    const files = readdirSync(dir).map(name => join(dir, name));
    const file = files.find(name => readFileSync(name, 'utf8').includes(orderId));
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, 'utf8')).not.toContain(process.env.YOOKASSA_TEST_SECRET_KEY);
    process.env.YOOKASSA_TEST_SHOP_ID = '98765';
    expect(await assistant()).toEqual({ enabled: false });
    process.env.YOOKASSA_TEST_SHOP_ID = shopId;
    writeFileSync(file, '{');
    expect(await assistant()).toEqual({ enabled: false });
    expect((await start()).status).toBe(503);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('переходит на страницу ЮKassa и открывает чат только после проверки успешного платежа', async () => {
    const result = await request(path, 'POST', { product: 'assistant', expectedOrgId: orgId, amount: 1, returnUrl: 'bad' });
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ confirmationUrl });
    expect(post).toHaveBeenCalledWith(provider + '/payments', expect.objectContaining({
      amount, capture: true, confirmation: { type: 'redirect', return_url: origin + '/dashboard#test-payments' },
      metadata: { order_id: expect.any(String) },
    }), expect.objectContaining({ headers: { 'Idempotence-Key': orderId } }));
    expect(await assistant()).toEqual({ enabled: false });
    get.mockResolvedValueOnce(payment({ status: 'succeeded', paid: true }));
    expect((await (await check()).json()).products).toContainEqual({ product: 'assistant', status: 'succeeded' });
    expect(await assistant()).toEqual({ enabled: true });
    delete process.env.DEEPSEEK_API_KEY;
    expect(await assistant()).toEqual({ enabled: false });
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
    expect((await start('secretary')).status).toBe(200);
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
    expect(await assistant()).toEqual({ enabled: false });
    delete process.env.YOOKASSA_TEST_ORG_ID;
    expect(await access()).toMatchObject({ enabled: false, secretaryUntil: null });
    const later = new Date('2099-01-01');
    await prisma.organization.update({ where: { id: orgId }, data: { secretaryUntil: later } });
    process.env.YOOKASSA_TEST_ORG_ID = orgId;
    expect(await access()).toMatchObject({ enabled: true, secretaryUntil: later.toISOString() });
  });

  it('не создаёт заказы за другую организацию, без прав, с чужого сайта или в production', async () => {
    const body = { product: 'assistant', expectedOrgId: orgId };
    const outsider = await prisma.organization.create({ data: { name: 'other', slug: 'other', passwordHash: 'fixture' } });
    const other = jwt.sign({ sub: outsider.id, orgId: outsider.id, role: 'org_admin' });
    const reader = await prisma.user.create({ data: { login: 'viewer', role: 'ad_manager', passwordHash: 'fixture' } });
    const viewer = jwt.sign({ sub: reader.id, role: reader.role });
    expect((await request(path, 'POST', body, '')).status).toBe(401);
    expect((await request(path, 'POST', body, viewer)).status).toBe(403);
    expect((await request(path, 'POST', body, token, 'https://other.invalid')).status).toBe(403);
    expect((await request(path, 'POST', body, other)).status).toBe(404);
    expect((await request(path, 'POST', { ...body, expectedOrgId: 'other' })).status).toBe(404);
    expect((await start('unknown')).status).toBe(400);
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

  it('проверяет тип магазина до создания платежа и не возвращает реквизиты при сбое', async () => {
    get.mockResolvedValueOnce({ data: { account_id: shopId, test: false, status: 'enabled' } });
    expect((await start()).status).toBe(503);
    expect(post).not.toHaveBeenCalled();
    post.mockRejectedValueOnce(new Error(process.env.YOOKASSA_TEST_SECRET_KEY));
    const failed = await start();
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain(process.env.YOOKASSA_TEST_SECRET_KEY);
    expect((await (await check()).json()).products).toContainEqual({ product: 'assistant', status: 'available' });
    expect((await start()).status).toBe(200);
    expect(post.mock.calls[0][2].headers).toEqual({ 'Idempotence-Key': orderId });
    expect(await (await start()).json()).toEqual({ confirmationUrl });
    expect(post).toHaveBeenCalledTimes(2);
    const previous = orderId;
    get.mockResolvedValueOnce(payment({ status: 'canceled' }));
    expect((await (await check()).json()).products).toContainEqual({ product: 'assistant', status: 'canceled' });
    expect(await assistant()).toEqual({ enabled: false });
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
      expect(await assistant()).toEqual({ enabled: false });
    }
    get.mockResolvedValueOnce(payment({
      confirmation: { type: 'redirect', confirmation_url: 'https://yoomoney.ru.example.com/pay' },
    }));
    expect((await start()).status).toBe(503);
    get.mockResolvedValueOnce(payment({ status: 'succeeded', paid: true }));
    await check();
    expect(await assistant()).toEqual({ enabled: true });
    process.env.NODE_ENV = 'production';
    expect(await assistant()).toEqual({ enabled: false });
  });
});
