import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { once } from 'node:events';
import { io } from 'socket.io-client';
import { JwtService } from '@nestjs/jwt';
import { ChatGateway } from '../chat/chat.gateway';
import { ChatService } from '../chat/chat.service';
import { Test } from '@nestjs/testing';
import { Prisma, PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as cookieParser from 'cookie-parser';
import { configureApi } from '../common/api/configure-api';
import { version as consentVersion } from '../common/legal-version.json';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../storage/s3.service';
import { generateAccountPublicId } from './account-public-id';
import { register } from 'prom-client';
import { applyRollout, readiness } from './email-rollout';
import { AuthService } from './auth.service';
import { AuthModule } from './auth.module';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const password = 'example-test-password';
const client = { 'X-Client': 'app' };
const bearer = (accessToken: string) => ({ Authorization: 'Bearer ' + accessToken });
const cookie = (response: Response) => ({
  Cookie: response.headers.getSetCookie().map(value => value.split(';')[0]).join('; '),
});

describePostgres('защита входа через HTTP и PostgreSQL', () => {
  const schema = 'protection_' + randomUUID().replaceAll('-', '');
  const sent = new Map<string, { subject: string; text: string; html: string }>();
  const sendTo = jest.fn(async (to: string, subject: string, text: string, html?: string) => {
    sent.set(to, { subject, text, html: html ?? '' });
    return true;
  });
  const oldKey = process.env.AUTH_EMAIL_SECRET;
  const passwordHash = bcrypt.hashSync(password, 4);
  let prisma: PrismaClient;
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    process.env.AUTH_EMAIL_SECRET = randomBytes(32).toString('hex');
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaClient({ datasourceUrl: url.href });
    const moduleRef = await Test.createTestingModule({
      imports: [AuthModule],
      providers: [ChatGateway, { provide: ChatService, useValue: { resolveStreamId: async () => null } }],
    })
      .overrideProvider(MailService).useValue({ canSendToRecipient: () => true, sendTo })
      .overrideProvider(S3Service).useValue({})
      .useMocker(token => token === PrismaService ? prisma : undefined)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl() + '/v1/auth/';
  });

  afterAll(async () => {
    if (oldKey === undefined) delete process.env.AUTH_EMAIL_SECRET;
    else process.env.AUTH_EMAIL_SECRET = oldKey;
    await app?.close();
    if (prisma) {
      try {
        await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await prisma.$disconnect();
      }
    }
  });

  function post(path: string, body: object, headers: Record<string, string> = {}) {
    return fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body) });
  }

  function account(email: string) {
    return prisma.account.create({ data: {
      displayName: 'Оператор', email, passwordHash, emailVerifiedAt: new Date(),
      consentVersion, consentAt: new Date(), emailLoginRequired: true,
    } });
  }

  function code(email: string) {
    const message = sent.get(email)!;
    const value = message.text.match(/^\d{6}$/m)?.[0];
    expect(value).toBeDefined();
    expect(message.html).toContain(value);
    expect(message.subject).not.toMatch(/\d/);
    expect(message.html.match(/<div style="display:none[^>]*>([^<]*)<\/div>/)?.[1]).not.toMatch(/\d/);
    return value!;
  }

  it('подтверждает пароль и одно письмо ровно один раз, старый вход не обходит код', async () => {
    const login = 'one@example.com';
    await account(login);
    const old = await post('login', { login, password }, client);
    expect(old.status).toBe(403);
    expect(await old.json()).toMatchObject({ code: 'EMAIL_CODE_REQUIRED' });
    expect((await post('sign-in/start', { login, password: 'wrong' }, client)).status).toBe(401);
    expect(sent.has(login)).toBe(false);
    const pending = await post('sign-in/start', { login, password }, client);
    expect(pending.status).toBe(202);
    expect(pending.headers.getSetCookie()).toHaveLength(0);
    const data = await pending.json();
    expect(data.accessToken).toBeUndefined();
    expect(data.refreshToken).toBeUndefined();
    expect(data.canTrust).toBe(true);
    const input = { challengeId: data.challengeId, code: code(login), clientKey: data.clientKey };
    expect((await post('sign-in/verify', input)).status).toBe(400);
    const responses = await Promise.all([1, 2].map(() => post('sign-in/verify', input, client)));
    expect(responses.map(r => r.status).sort()).toEqual([200, 400]);
    const session = await responses.find(r => r.ok)!.json();
    expect(session.refreshToken).toBeTruthy();
    expect((await fetch(base + 'me', { headers: bearer(session.accessToken) })).status).toBe(200);
  });

  it('новый код заменяет прежний и не меняет сессию до проверки', async () => {
    const login = 'repeat@example.com';
    await account(login);
    const start = await post('sign-in/start', { login, password });
    const headers = cookie(start);
    expect(headers.Cookie).not.toContain('access_token');
    const { challengeId } = await start.json();
    const first = code(login);
    const resend = () => post('sign-in/resend', { challengeId }, headers);
    const limited = await resend();
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 61_000);
    try {
      expect((await resend()).status).toBe(202);
      const next = code(login);
      expect(next).not.toEqual(first);
      const verify = (value: string) => post('sign-in/verify', { challengeId, code: value }, headers);
      expect((await verify(first)).status).toBe(400);
      expect((await verify(next)).status).toBe(200);
    } finally { clock.mockRestore(); }
  });

  it('не сбрасывает лимит ошибок новым входом и отклоняет просроченный код', async () => {
    const login = 'limit@example.com';
    await account(login);
    const start = () => post('sign-in/start', { login, password });
    const first = await start();
    const wrong = code(login) === '000000' ? '111111' : '000000';
    const second = await start();
    const { challengeId } = await first.json();
    for (let i = 0; i < 5; i++) {
      const response = await post('sign-in/verify', { challengeId, code: wrong }, cookie(first));
      expect(response.status).toBe(400);
    }
    const input = { challengeId: (await second.json()).challengeId, code: code(login) };
    expect((await post('sign-in/verify', input, cookie(second))).status).toBe(429);
    expect((await start()).status).toBe(429);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000);
    try {
      expect((await post('sign-in/verify', input, cookie(second))).status).toBe(400);
    } finally { clock.mockRestore(); }
  });

  it('не выдаёт сессию при отказе SMTP', async () => {
    const login = 'smtp@example.com';
    await account(login);
    sendTo.mockResolvedValueOnce(false);
    const result = await post('sign-in/start', { login, password });
    expect(result.status).toBe(503);
    expect(result.headers.has('set-cookie')).toBe(false);
  });

  it('уточняет ОС и завершает сессии приложения для организации и сотрудника вместе с обоими JWT', async () => {
    await prisma.organization.create({ data: { name: 'Студия', slug: 'org-session', passwordHash } });
    await prisma.user.create({ data: { login: 'staff-session', passwordHash, role: 'ad_manager' } });
    for (const login of ['org-session', 'staff-session']) {
      const result = await post('login', { login, password }, client);
      const { accessToken, refreshToken } = await result.json();
      const me = () => fetch(base + 'me', { headers: bearer(accessToken) });
      expect((await me()).status).toBe(200);
      const list = await fetch(base + 'devices', { headers: { ...bearer(accessToken), 'User-Agent': 'Android 14' } });
      expect(await list.json()).toMatchObject({ devices: [{ current: true, clientLabel: 'Приложение · Android' }] });
      expect((await post('logout', { refreshToken })).status).toBe(200);
      expect((await me()).status).toBe(401);
      expect((await post('refresh', { refreshToken })).status).toBe(401);
    }
  });

  it('снимает полномочия в уже открытом Socket.io и отклоняет старую пару после переключения', async () => {
    const org = await prisma.organization.create({ data: { name: 'Чат', slug: 'chat-session', passwordHash } });
    const jwt = app.get(JwtService);
    const old = { sub: org.id, orgId: org.id, role: 'org_admin', orgSlug: org.slug };
    const legacy = bearer(jwt.sign({ ...old, type: 'access' }));
    expect((await fetch(base + 'me', { headers: legacy })).status).toBe(200);
    await prisma.authRollout.create({ data: { name: 'sessions' } });
    expect((await fetch(base + 'me', { headers: legacy })).status).toBe(401);
    expect((await post('refresh', { refreshToken: jwt.sign({ ...old, type: 'refresh' }) })).status).toBe(401);
    const login = await post('login', { login: org.slug, password }, client);
    const { accessToken, refreshToken } = await login.json();
    const socket = io(new URL(base).origin + '/chat', {
      transports: ['websocket'], auth: { token: accessToken }, reconnection: false,
    });
    try {
      expect((await once(socket as any, 'auth'))[0]).toMatchObject({ authenticated: true });
      expect((await post('logout', { refreshToken })).status).toBe(200);
      const lost = once(socket as any, 'auth', { signal: AbortSignal.timeout(2000) });
      socket.emit('join', { orgSlug: org.slug });
      expect((await lost)[0]).toMatchObject({ authenticated: false });
    } finally { socket.close(); }
  });

  async function appLogin(login: string, address = login, trust = true) {
    const pending = await post('sign-in/start', { login, password }, client);
    expect(pending.status).toBe(202);
    const { challengeId, clientKey } = await pending.json();
    const verified = await post('sign-in/verify', { challengeId, clientKey, code: code(address), trust }, client);
    expect(verified.status).toBe(200);
    return verified.json();
  }

  it('проверяет точную границу 30 суток, смену аккаунта и повторный вход на том же устройстве', async () => {
    const login = 'trusted@example.com';
    const another = 'other@example.com';
    await account(login);
    await account(another);
    const first = await appLogin(login);
    expect(first.deviceToken).toMatch(/^[\w-]{43}$/);
    const start = (email: string) => post('sign-in/start', { login: email, password, deviceToken: first.deviceToken }, client);
    expect((await start(another)).status).toBe(202);
    await post('logout', { refreshToken: first.refreshToken });
    const day = 86_400_000;
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 29 * day);
    try {
      const result = await start(login);
      expect(result.status).toBe(200);
      const refreshed = await post('refresh', { refreshToken: (await result.json()).refreshToken });
      expect(refreshed.status).toBe(200);
      const { accessToken, refreshToken } = await refreshed.json();
      clock.mockReturnValue(now + 30 * day);
      expect((await post('refresh', { refreshToken })).status).toBe(403);
      expect((await fetch(base + 'me', { headers: bearer(accessToken) })).ok).toBe(false);
      expect((await start(login)).status).toBe(202);
    } finally { clock.mockRestore(); }
  });

  it('определяет устройство старого сеанса при первом запросе, не затрагивая другие входы', async () => {
    const owner = await account('old-devices@example.com');
    const first = await appLogin(owner.email, owner.email, false);
    const second = await appLogin(owner.email, owner.email, false);
    const migrated = new Date(Date.now() - 60_000);
    await prisma.accountSession.updateMany({
      where: { accountId: owner.id }, data: { clientLabel: 'Устройство', lastSeenAt: migrated },
    });
    const list = async (token: string, agent: string) => {
      const result = await fetch(base + 'devices', { headers: { ...bearer(token), 'User-Agent': agent } });
      expect(result.status).toBe(200);
      return (await result.json()).devices;
    };
    const [current, unknown] = await list(first.accessToken, 'Mozilla/5.0 (Macintosh) Chrome/131.0');
    expect(current).toMatchObject({ current: true, clientLabel: 'Chrome · macOS' });
    expect(Date.parse(current.lastSeenAt)).toBeGreaterThan(migrated.getTime());
    expect(unknown).toMatchObject({ current: false, detailsPending: true, lastSeenAt: migrated.toISOString() });

    const [other, previous] = await list(second.accessToken, 'Mozilla/5.0 (iPhone) Safari/605.1');
    expect(other).toMatchObject({ current: true, clientLabel: 'Safari · iOS' });
    expect(other.detailsPending).toBeFalsy();
    expect(previous).toMatchObject({ current: false, clientLabel: 'Chrome · macOS' });
    const [repeated] = await list(first.accessToken, 'Firefox/123.0');
    expect(repeated).toMatchObject({ clientLabel: 'Chrome · macOS', lastSeenAt: current.lastSeenAt });
  });

  it('показывает сеансы только своего профиля и сохраняет текущее доверие при массовом выходе', async () => {
    const login = 'devices@example.com';
    await account(login);
    const first = await appLogin(login);
    const second = await appLogin(login);
    const saved = await appLogin(login);
    await post('logout', { refreshToken: saved.refreshToken });
    const headers = bearer(first.accessToken);
    const list = async () => {
      const result = await fetch(base + 'devices', { headers });
      expect(result.status).toBe(200);
      return (await result.json()).devices;
    };
    const devices = await list();
    expect(devices).toHaveLength(3);
    expect(devices.filter(d => d.current)).toHaveLength(1);
    expect(devices.filter(d => !d.active)).toHaveLength(1);
    expect(JSON.stringify(devices)).not.toContain(first.deviceToken);
    const other = devices.find(d => d.active && !d.current);
    const foreign = 'foreign@example.com';
    await account(foreign);
    const outside = await appLogin(foreign, foreign, false);
    expect((await post('devices/revoke', { id: other.id }, bearer(outside.accessToken))).status).toBe(404);

    const close = post('devices/revoke-others', {}, headers);
    await Promise.all([close, post('refresh', { refreshToken: second.refreshToken })]);
    expect((await close).status).toBe(200);
    expect((await list())).toHaveLength(1);
    expect((await fetch(base + 'me', { headers: bearer(second.accessToken) })).status).toBe(401);
    expect((await post('refresh', { refreshToken: first.refreshToken })).status).toBe(200);
    const start = (deviceToken: string) => post('sign-in/start', { login, password, deviceToken }, client);
    expect((await start(first.deviceToken)).status).toBe(200);
    expect((await start(second.deviceToken)).status).toBe(202);
    expect((await start(saved.deviceToken)).status).toBe(202);
  });

  it('при досрочной проверке требует новый код и при выборочном отзыве не задевает текущую сессию', async () => {
    const login = 'renew@example.com';
    await account(login);
    const first = await appLogin(login);
    const other = await appLogin(login);
    const headers = bearer(first.accessToken);
    const result = await fetch(base + 'devices', { headers });
    expect(result.status).toBe(200);
    const { devices } = await result.json();
    const id = devices.find(d => !d.current).id;
    expect((await post('devices/revoke', { id }, headers)).status).toBe(200);
    expect((await post('refresh', { refreshToken: other.refreshToken })).status).toBe(401);
    const renewal = await post('devices/renew', {}, headers);
    expect(renewal.status).toBe(202);
    const { challengeId } = await renewal.json();
    expect((await post('devices/resend', { challengeId }, headers)).status).toBe(429);
    const reply = await post('devices/confirm', { challengeId, code: code(login) }, { ...client, ...headers });
    expect(reply.status).toBe(200);
    const renewed = await reply.json();
    expect(renewed.deviceToken).not.toBe(first.deviceToken);
    expect((await post('sign-in/start', { login, password, deviceToken: renewed.deviceToken }, client)).status).toBe(200);
    expect((await post('devices/forget', {}, headers)).status).toBe(200);
    expect((await post('sign-in/start', { login, password, deviceToken: renewed.deviceToken }, client)).status).toBe(202);
  });

  it('потеря почты даёт только разовую смену адреса и закрывает все прежние входы', async () => {
    const login = 'recovery@example.com';
    const owner = await account(login);
    const session = await appLogin(login);
    const headers = bearer(session.accessToken);
    expect(session.recoveryCodes).toHaveLength(8);
    const input = { email: login, password, recoveryCode: session.recoveryCodes[0] };
    expect((await post('recovery/start', { ...input, password: 'bad-password' }, client)).ok).toBe(false);
    const results = await Promise.all([1, 2].map(() => post('recovery/start', input, client)));
    expect(results.map(r => r.status).sort()).toEqual([200, 400]);
    const grant = await results.find(r => r.ok)!.json();
    expect(grant.accessToken).toBeUndefined();
    const email = 'new-owner@example.com';
    const taken = 'occupied@example.com';
    await account(taken);
    expect((await post('recovery/address', { grant: grant.grant, email: taken }, client)).status).toBe(409);
    const send = async () => post('recovery/address', { grant: grant.grant, email }, client);
    sendTo.mockResolvedValueOnce(false);
    expect((await send()).status).toBe(503);
    expect((await fetch(base + 'me', { headers })).status).toBe(200);
    const pending = await send();
    expect(pending.status).toBe(202);
    const { challengeId } = await pending.json();
    const resend = () => post('recovery/resend-address', { grant: grant.grant, challengeId }, client);
    expect((await resend()).status).toBe(429);
    const previous = code(email);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    try {
      expect((await resend()).status).toBe(202);
      expect(code(email)).not.toEqual(previous);
      expect((await post('recovery/confirm', { grant: grant.grant, challengeId, code: previous }, client)).status).toBe(400);
    } finally { clock.mockRestore(); }
    const result = await post('recovery/confirm', { grant: grant.grant, challengeId, code: code(email) }, client);
    expect(result.status).toBe(200);
    expect(result.headers.has('set-cookie')).toBe(false);
    expect((await fetch(base + 'me', { headers })).status).toBe(401);
    expect((await post('refresh', { refreshToken: session.refreshToken })).status).toBe(401);
    expect((await post('recovery/start', { ...input, email, recoveryCode: session.recoveryCodes[1] }, client)).ok).toBe(false);
    const renewed = await appLogin(email);
    expect(renewed.account.id).toBe(owner.id);
    expect(renewed.recoveryCodes).toHaveLength(8);
    expect(renewed.recoveryCodes).not.toEqual(session.recoveryCodes);
  });

  it('для главного администратора закрепляет info и требует код после каждого ввода пароля', async () => {
    const login = 'principal';
    const admin = await prisma.user.create({ data: {
      login, passwordHash, role: 'superadmin', emailLoginRequired: true, email: 'previous@example.com',
      mainAdminIdentity: { create: {} },
    } });
    const main = 'info@liga-live.ru';
    const first = await appLogin(login, main);
    expect(first.deviceToken).toBeUndefined();
    expect(sent.has('previous@example.com')).toBe(false);
    const second = await post('sign-in/start', { login, password }, client);
    expect(second.status).toBe(202);
    expect((await second.json()).canTrust).toBe(false);
    const other = await prisma.user.create({ data: {
      login: 'other-staff', passwordHash, role: 'superadmin', emailLoginRequired: true,
      email: 'other-staff@example.com', emailVerifiedAt: new Date(),
    } });
    const ownSession = await appLogin(other.login, other.email!);
    expect(ownSession.deviceToken).toBeUndefined();
    await prisma.user.update({ where: { id: admin.id }, data: { role: 'ad_manager' } });
    expect((await fetch(base + 'me', { headers: bearer(first.accessToken) })).status).toBe(401);
    await prisma.user.update({ where: { id: admin.id }, data: { role: 'superadmin' } });
    expect((await post('refresh', { refreshToken: first.refreshToken })).status).toBe(401);
  });

  it('позволяет администратору назначить почту и активировать менеджера без передачи пароля', async () => {
    const login = 'staff-owner';
    await prisma.user.create({ data: { login, passwordHash } });
    const admin = await (await post('login', { login, password }, client)).json();
    const target = await prisma.user.create({ data: {
      login: 'new-manager', role: 'ad_manager', passwordHash, activationPending: true,
    } });
    const email = 'ads@example.com';
    const patch = (address: string) => fetch(new URL(base).origin + '/v1/admin/staff-email/' + target.id, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...bearer(admin.accessToken) },
      body: JSON.stringify({ email: address, password }),
    });
    expect((await patch(email)).status).toBe(200);
    expect((await post('login', { login: target.login, password }, client)).status).toBe(401);
    const newPassword = 'new-fixture-password';
    const response = await post('staff/activate', { login: target.login, email, password: newPassword }, client);
    expect(response.status).toBe(202);
    const { challengeId, clientKey } = await response.json();
    expect(sent.get(email)!.text).not.toContain(newPassword);
    expect((await post('staff/resend', { challengeId, clientKey }, client)).status).toBe(429);
    const activated = await post('staff/confirm', { challengeId, clientKey, code: code(email) }, client);
    expect(activated.status).toBe(200);
    expect((await patch('change@example.com')).status).toBe(409);
    expect((await post('sign-in/start', { login: target.login, password: newPassword }, client)).status).toBe(202);
  });

  it('привязка не меняет сессию пульта и отключает оба старых входа только вне эфира', async () => {
    await prisma.authRollout.create({ data: { name: 'organizations' } });
    const owner = await account('linked-owner@example.com');
    const technical = await prisma.account.create({ data: {
      email: 'legacy-club@legacy.local', displayName: 'Клуб', passwordHash, consentVersion, consentAt: new Date(),
    } });
    const org = await prisma.organization.create({ data: {
      slug: 'legacy-club', name: 'Клуб', passwordHash, ownerAccountId: technical.id,
    } });
    const sign = (login: string) => post('login', { login, password });
    const studio = cookie(await sign(org.slug));
    const legacy = cookie(await sign(technical.email));
    const me = (headers: Record<string, string>) => fetch(base + 'me', { headers });
    expect((await (await me(studio)).json()).organizationSecurity).toMatchObject({ action: 'bind' });
    const path = 'org-link/' + org.id + '/';
    const input = { email: '  Linked-Owner@example.com ', password, orgPassword: password };
    expect((await post('org-link/other/start', input, studio)).status).toBe(404);
    expect((await post(path + 'start', { ...input, password: 'bad-password' }, studio)).status).toBe(400);
    const start = await post(path + 'start', input, studio);
    expect(start.status).toBe(202);
    expect(start.headers.has('set-cookie')).toBe(false);
    const { challengeId } = await start.json();
    expect((await post(path + 'resend', { challengeId }, studio)).status).toBe(429);
    expect((await post(path + 'resend', { challengeId }, legacy)).ok).toBe(false);
    const confirmation = { challengeId, code: code(owner.email) };
    expect((await post(path + 'verify', confirmation, legacy)).ok).toBe(false);
    const verified = await post(path + 'verify', confirmation, studio);
    expect(verified.status).toBe(200);
    expect(verified.headers.has('set-cookie')).toBe(false);
    expect((await (await me(studio)).json()).sub).toBe(org.id);
    const { grant } = await verified.json();
    const stream = await prisma.stream.create({ data: { orgId: org.id, slug: 'mat', ingestKey: randomUUID() } });
    const broadcast = await prisma.broadcast.create({ data: {
      streamId: stream.id, title: 'Пауза', startedAt: new Date(), pausedAt: new Date(),
    } });
    const status = () => fetch(base + path + 'status', { headers: studio }).then(res => res.json());
    expect(await status()).toMatchObject({ busy: true });
    const finish = () => post(path + 'finish', { grant }, studio);
    expect((await finish()).status).toBe(409);
    expect((await me(legacy)).status).toBe(200);
    await prisma.broadcast.update({ where: { id: broadcast.id }, data: { endedAt: new Date() } });
    expect(await status()).toMatchObject({ busy: false });
    expect((await finish()).status).toBe(200);
    for (const headers of [studio, legacy]) {
      expect((await me(headers)).status).toBe(401);
      expect((await post('refresh', {}, headers)).status).toBe(401);
    }
    expect((await sign(org.slug)).status).toBe(401);
    expect((await sign(technical.email)).status).toBe(401);
    const profile = await appLogin(owner.email);
    expect(profile.account).toMatchObject({ id: owner.id, organizations: [{ id: org.id }] });
    await prisma.organization.update({ where: { id: org.id }, data: { ownerAccountId: null } });
    expect((await sign(org.slug)).status).toBe(401);
  });

  it('при двух претендентах только один завершает переход, новый профиль получает постоянный ID', async () => {
    await prisma.authRollout.upsert({ where: { name: 'organizations' }, create: { name: 'organizations' }, update: {} });
    const org = await prisma.organization.create({ data: { slug: 'race', name: 'Старт', passwordHash } });
    const path = 'org-link/' + org.id + '/';
    const prepare = async (email: string) => {
      const session = await post('login', { login: org.slug, password }, client);
      const headers = bearer((await session.json()).accessToken);
      const started = await post(path + 'start', {
        email, password, orgPassword: password, registration: { displayName: 'Оператор', consent: true, consentVersion, countryCode: '000' },
      }, headers);
      expect(started.status).toBe(202);
      const { challengeId } = await started.json();
      const verified = await post(path + 'verify', { challengeId, code: code(email) }, headers);
      expect(verified.status).toBe(200);
      const { grant } = await verified.json();
      return { email, finish: () => post(path + 'finish', { grant }, headers) };
    };
    const people = await Promise.all(['a-owner@example.com', 'b-owner@example.com'].map(prepare));
    const results = await Promise.all(people.map(person => person.finish()));
    expect(results.filter(result => result.ok)).toHaveLength(1);
    const winner = people[results.findIndex(result => result.ok)];
    const profile = await appLogin(winner.email);
    expect(profile.account.organizations.map(item => item.id)).toEqual([org.id]);
    expect(profile.account.needsPublicId).toBeUndefined();
  });

  it('назначенного владельца нельзя заменить через общий логин, переход сохраняет его личную сессию', async () => {
    await prisma.authRollout.upsert({ where: { name: 'organizations' }, create: { name: 'organizations' }, update: {} });
    const owner = await account('appointed@example.com');
    const org = await prisma.organization.create({ data: {
      slug: 'assigned', name: 'С владельцем', passwordHash, ownerAccountId: owner.id,
    } });
    const path = 'org-link/' + org.id + '/';
    const direct = cookie(await post('login', { login: org.slug, password }));
    expect((await post(path + 'start', {
      email: 'someone@example.com', password, orgPassword: password,
    }, direct)).ok).toBe(false);
    const profile = await appLogin(owner.email);
    const ctx = await post('context', { orgId: org.id }, bearer(profile.accessToken));
    const headers = bearer((await ctx.json()).accessToken);
    const started = await post(path + 'start', { password }, headers);
    expect(started.status).toBe(202);
    const { challengeId } = await started.json();
    const verified = await post(path + 'verify', { challengeId, code: code(owner.email) }, headers);
    const { grant } = await verified.json();
    expect((await post(path + 'finish', { grant }, headers)).status).toBe(200);
    expect((await fetch(base + 'me', { headers })).status).toBe(200);
    expect((await fetch(base + 'me', { headers: direct })).status).toBe(401);
  });

  it('новый клуб закрыт до принятия приглашения, ошибка доставки и чужой профиль не открывают доступ', async () => {
    await prisma.authRollout.upsert({ where: { name: 'organizations' }, create: { name: 'organizations' }, update: {} });
    const login = 'founder';
    await prisma.user.create({ data: { login, passwordHash } });
    const admin = bearer((await (await post('login', { login, password }, client)).json()).accessToken);
    const email = 'invited-owner@example.com';
    const slug = 'new-club';
    const path = '../admin/owner-invitations';
    sendTo.mockResolvedValueOnce(false);
    const created = await post(path, { slug, email: ' Invited-Owner@example.com ' }, admin);
    expect(created.status).toBe(201);
    const { orgId, delivered } = await created.json();
    expect(delivered).toBe(false);
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    expect(org).toMatchObject({ legacyLoginEnabled: false, ownerAccountId: null });
    expect(await prisma.stream.count({ where: { orgId } })).toBe(0);
    for (const login of [slug, slug + '@legacy.local']) {
      expect((await post('login', { login, password })).status).toBe(401);
    }
    const resend = () => post(path + '/' + orgId + '/resend', {}, admin);
    expect(await (await resend()).json()).toMatchObject({ delivered: true });
    expect(sent.get(email)!.text).toContain('/profile');
    const invitee = await account(email);
    const other = await account('wrong-owner@example.com');
    const first = await prisma.organization.create({ data: {
      name: 'Другой клуб', slug: 'first-club', ownerAccountId: invitee.id, passwordHash,
    } });
    const accept = (accessToken: string) => post('owner-invitations/' + orgId + '/accept', {}, bearer(accessToken));
    const wrong = await appLogin(other.email);
    expect((await accept(wrong.accessToken)).status).toBe(404);
    const { accessToken } = await appLogin(email);
    const pending = await fetch(base + 'owner-invitations', { headers: bearer(accessToken) });
    expect(await pending.json()).toMatchObject({ invitations: [{ orgId }] });
    const results = await Promise.all([accept(accessToken), accept(accessToken)]);
    expect(results.map(x => x.status).sort()).toEqual([200, 404]);
    expect((await resend()).status).toBe(404);
    const me = await (await fetch(base + 'me', { headers: bearer(accessToken) })).json();
    expect(me.account.organizations.map(item => item.id).sort()).toEqual([orgId, first.id].sort());
    expect(me.account.id).toBe(invitee.id);
  });

  it('новую организацию можно сразу назначить подтверждённому владельцу по ID', async () => {
    await prisma.authRollout.upsert({ where: { name: 'organizations' }, create: { name: 'organizations' }, update: {} });
    const login = 'creator';
    await prisma.user.create({ data: { login, passwordHash } });
    const admin = bearer((await (await post('login', { login, password }, client)).json()).accessToken);
    const owner = await account('new-id-owner@example.com');
    const publicId = generateAccountPublicId('000', owner.createdAt);
    await prisma.account.update({ where: { id: owner.id }, data: { publicId } });
    const path = '../admin/owner-invitations';
    const slug = 'by-id';
    expect((await post(path, { slug, publicId, email: owner.email }, admin)).status).toBe(400);
    expect((await post(path, { slug, publicId }, bearer((await appLogin(owner.email)).accessToken))).status).toBe(403);
    const response = await post(path, { slug, publicId }, admin);
    expect(response.status).toBe(201);
    expect(await prisma.organization.findUnique({ where: { slug } })).toMatchObject({
      ownerAccountId: owner.id, legacyLoginEnabled: false,
    });
  });

  it('после 30 суток разрешает подтвердить прежнюю сессию на месте только по запросу, даже без access', async () => {
    const email = 'resume@example.com';
    const owner = await account(email);
    const { refreshToken } = await appLogin(email, email, false);
    const other = await appLogin(email);
    expect((await post('devices/recheck', { refreshToken })).status).toBe(400);
    await prisma.accountSession.updateMany({ where: { accountId: owner.id }, data: { verifiedUntil: new Date(1) } });
    const before = sendTo.mock.calls.length;
    expect((await post('refresh', { refreshToken })).status).toBe(403);
    expect(sendTo.mock.calls).toHaveLength(before);
    const request = await post('devices/recheck', { refreshToken });
    expect(request.status).toBe(202);
    const { challengeId } = await request.json();
    expect((await post('devices/resend-check', { refreshToken, challengeId })).status).toBe(429);
    const confirm = (token: string) => post('devices/resume', { refreshToken: token, challengeId, code: code(email) });
    expect((await confirm(other.refreshToken)).ok).toBe(false);
    expect((await confirm(refreshToken)).status).toBe(200);
    expect((await post('refresh', { refreshToken })).status).toBe(200);
    expect((await post('refresh', { refreshToken: other.refreshToken })).status).toBe(403);
    expect((await confirm(refreshToken)).ok).toBe(false);
    expect((await post('logout', { refreshToken: other.refreshToken })).ok).toBe(true);
    expect((await post('devices/recheck', { refreshToken: other.refreshToken })).status).toBe(401);
  });

  it('подтверждает новую регистрацию и показывает резервные коды без второго письма и без доверия', async () => {
    await prisma.authRollout.create({ data: { name: 'accounts' } });
    const email = 'registered-protected@example.com';
    const input = { email, password, displayName: 'Надежда', consent: true, consentVersion };
    const before = sendTo.mock.calls.length;
    expect((await post('register', input)).status).toBe(202);
    const token = sent.get(email)!.text.split('#verifyEmail=')[1];
    const verified = await post('verify-email', { token, password }, { ...client, 'User-Agent': 'Android 14' });
    expect(verified.status).toBe(200);
    const session = await verified.json();
    expect(session.recoveryCodes).toHaveLength(8);
    expect(session.deviceToken).toBeUndefined();
    expect(session.refreshToken).toBeTruthy();
    const list = await fetch(base + 'devices', { headers: bearer(session.accessToken) });
    expect(await list.json()).toMatchObject({ devices: [{ current: true, clientLabel: 'Приложение · Android' }] });
    expect(sendTo.mock.calls).toHaveLength(before + 1);
    expect((await post('register', { ...input, email: '  Registered-Protected@Example.com  ', password: 'new-password' })).status).toBe(202);
    expect(await prisma.account.count({ where: { email } })).toBe(1);
    expect((await post('login', { login: email, password })).status).toBe(403);
    expect((await appLogin(email)).recoveryCodes).toBeUndefined();
  });

  it('отклоняет чужое назначение кода и считает доставки и проверки без личных меток', async () => {
    const email = 'metrics@example.com';
    await account(email);
    const { accessToken } = await appLogin(email);
    const headers = bearer(accessToken);
    expect((await post('recovery/begin', { password: 'mistyped', purpose: 'backup' }, headers)).status).toBe(400);
    const challenge = await (await post('recovery/begin', { password, purpose: 'backup' }, headers)).json();
    expect((await post('recovery/resend', { challengeId: challenge.challengeId, purpose: 'backup' }, headers)).status).toBe(429);
    const input = { challengeId: challenge.challengeId, code: code(email) };
    expect((await post('recovery/change', input, headers)).status).toBe(400);
    expect((await post('recovery/codes', input, headers)).status).toBe(200);
    const metrics = await register.metrics();
    expect(metrics).toContain('auth_email_delivery_seconds_count');
    expect(metrics).toContain('auth_email_checks_total');
    expect(metrics).toContain('auth_organizations{entry="shared"}');
    expect(metrics).not.toContain(email);
    expect(metrics).not.toContain(input.challengeId);
  });

  it('не завершает переход после отмены и истечения разрешения, проверяет отключение клуба', async () => {
    await prisma.authRollout.upsert({ where: { name: 'organizations' }, create: { name: 'organizations' }, update: {} });
    const owner = await account('rollback-club@example.com');
    const org = await prisma.organization.create({ data: { slug: 'rollback-club', name: 'Отмена', passwordHash } });
    const headers = cookie(await post('login', { login: org.slug, password }));
    const path = 'org-link/' + org.id + '/';
    async function prepare() {
      const start = await post(path + 'start', { email: owner.email, orgPassword: password, password }, headers);
      const { challengeId } = await start.json();
      const verified = await post(path + 'verify', { challengeId, code: code(owner.email) }, headers);
      return (await verified.json()).grant;
    }
    const finish = (grant: string) => post(path + 'finish', { grant }, headers);
    const first = await prepare();
    expect((await post(path + 'cancel', { grant: first }, headers)).status).toBe(200);
    expect((await finish(first)).status).toBe(400);
    const second = await prepare();
    await prisma.authGrant.updateMany({ where: { subject: 'account:' + owner.id }, data: { expiresAt: new Date(1) } });
    expect((await finish(second)).status).toBe(400);
    const third = await prepare();
    await prisma.organization.update({ where: { id: org.id }, data: { isActive: false } });
    expect((await finish(third)).status).toBe(401);
    expect(await prisma.organization.findUnique({ where: { id: org.id } })).toMatchObject({
      legacyLoginEnabled: true, ownerAccountId: null,
    });
  });

  async function waitForBlockedRequest(tx: Prisma.TransactionClient) {
    for (let i = 0; i < 80; i++) {
      await tx.$executeRaw`SELECT pg_stat_clear_snapshot()`;
      const [lock] = await tx.$queryRaw<{ blocked: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS blocked`;
      if (lock.blocked) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('Переход не дождался проверки эфира');
  }

  it('при старте эфира дожидается транзакции пульта и повторно проверяет открытый Broadcast', async () => {
    await prisma.authRollout.upsert({ where: { name: 'organizations' }, create: { name: 'organizations' }, update: {} });
    const owner = await account('parallel-broadcast@example.com');
    const org = await prisma.organization.create({ data: { slug: 'parallel-club', name: 'Помост', passwordHash } });
    const stream = await prisma.stream.create({ data: { slug: 'main', orgId: org.id, ingestKey: randomUUID() } });
    const headers = cookie(await post('login', { login: org.slug, password }));
    const path = 'org-link/' + org.id + '/';
    const start = await post(path + 'start', { email: owner.email, orgPassword: password, password }, headers);
    const { challengeId } = await start.json();
    const verified = await post(path + 'verify', { challengeId, code: code(owner.email) }, headers);
    const { grant } = await verified.json();
    let result: Promise<Response>;
    const id = await prisma.$transaction(async tx => {
      const broadcast = await tx.broadcast.create({ data: {
        streamId: stream.id, title: 'В эфире', startedAt: new Date(),
      } });
      result = post(path + 'finish', { grant }, headers);
      await waitForBlockedRequest(tx);
      return broadcast.id;
    });
    expect((await result!).status).toBe(409);
    await prisma.broadcast.update({ where: { id }, data: { endedAt: new Date() } });
    expect((await post(path + 'finish', { grant }, headers)).status).toBe(200);
    expect((await post(path + 'finish', { grant }, headers)).status).toBe(401);
    expect(await prisma.ownershipAudit.count({ where: { orgId: org.id, accountId: owner.id, result: 'completed' } })).toBe(1);
    expect((await prisma.stream.findUniqueOrThrow({ where: { id: stream.id } })).ingestKey).toBe(stream.ingestKey);
  });

  it('сверка не меняет владельцев, включение кода по ID не затрагивает соседнюю группу, пауза сохраняет защищённый вход', async () => {
    const env = jest.replaceProperty(process, 'env', {
      ...process.env, SMTP_HOST: 'mail.test', SMTP_USER: 'sender', SMTP_PASS: 'fake',
    });
    try {
      const create = (country: string) => prisma.account.create({ data: {
        publicId: generateAccountPublicId(country, new Date()), email: country + '@example.com', passwordHash,
        emailVerifiedAt: new Date(), displayName: 'Два профиля', consentAt: new Date(), consentVersion,
      } });
      const [one, two] = await Promise.all(['643', '000'].map(create));
      const org = await prisma.organization.create({ data: { slug: 'switch-club', name: 'Пилот', passwordHash } });
      const state = await readiness(prisma);
      expect(state.organizations.unassigned).toBeGreaterThan(0);
      expect(state.organizations.shared).toBeGreaterThan(0);
      expect(JSON.stringify(state)).not.toContain('@');
      expect(await readiness(prisma)).toEqual(state);
      const old = await (await post('login', { login: one.email, password }, client)).json();
      const stream = await prisma.stream.create({ data: {
        orgId: org.id, slug: 'live', ingestKey: randomUUID(), isLive: true,
      } });
      const apply = () => applyRollout(prisma, ['profiles', one.publicId!]);
      await expect(apply()).rejects.toThrow(/эфир/);
      await prisma.stream.update({ where: { id: stream.id }, data: { isLive: false } });
      await apply();
      await apply();
      expect((await post('refresh', { refreshToken: old.refreshToken })).status).toBe(401);
      const first = await appLogin(one.email);
      await applyRollout(prisma, ['pause']);
      await expect(applyRollout(prisma, ['profiles', two.publicId!])).rejects.toThrow(/пауз/);
      expect((await post('login', { login: two.email, password })).status).toBe(200);
      expect((await post('login', { login: one.email, password })).status).toBe(403);
      expect((await fetch(base + 'me', { headers: bearer(first.accessToken) })).status).toBe(200);
      expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).ownerAccountId).toBeNull();
      await applyRollout(prisma, ['resume']);
    } finally { env.restore(); }
  });

  it('обновляет письмо приложения с ведущим нулём без cookie, не позволяет сменить режим и продлевает вход', async () => {
    const login = 'reissue-app@example.com';
    await account(login);
    const response = await post('sign-in/start', { login, password }, client);
    const { challengeId, clientKey } = await response.json();
    const previous = code(login);
    const input = { challengeId, clientKey };
    expect((await post('sign-in/resend', input)).status).toBe(400);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    const fixed = previous === '004856' ? '004857' : '004856';
    const random = jest.spyOn(require('node:crypto'), 'randomInt').mockReturnValueOnce(Number(fixed));
    try {
      const resent = await post('sign-in/resend', input, client);
      expect(resent.status).toBe(202);
      expect(resent.headers.getSetCookie()).toHaveLength(0);
      expect(await resent.json()).toMatchObject({ challengeId });
      expect(code(login)).toEqual(fixed);
      expect((await post('sign-in/verify', { ...input, code: previous }, client)).status).toBe(400);
      const verified = await post('sign-in/verify', { ...input, code: fixed }, client);
      expect(verified.headers.getSetCookie()).toHaveLength(0);
      const { refreshToken } = await verified.json();
      expect(refreshToken).toBeTruthy();
      const renewed = await post('refresh', { refreshToken }, client);
      expect(renewed.status).toBe(200);
      expect(renewed.headers.getSetCookie()).toHaveLength(0);
      expect((await renewed.json()).refreshToken).not.toEqual(refreshToken);
    } finally { random.mockRestore(); clock.mockRestore(); }
  });

  it('не оставляет доверие при отказе создания сессии, массовый выход отменяет и незаконченный вход', async () => {
    const login = 'atomic-login@example.com';
    const person = await account(login);
    const first = await appLogin(login, login, false);
    const { challengeId, clientKey } = await (await post('sign-in/start', { login, password }, client)).json();
    const input = { challengeId, clientKey, code: code(login), trust: true };
    const fail = jest.spyOn(app.get(AuthService), 'open').mockRejectedValueOnce(new Error('Ошибка сохранения сессии'));
    try {
      expect((await post('sign-in/verify', input, client)).status).toBe(500);
    } finally { fail.mockRestore(); }
    const where = { subject: 'account:' + person.id };
    expect(await prisma.trustedDevice.count({ where })).toBe(0);
    expect((await post('devices/revoke-others', {}, bearer(first.accessToken))).status).toBe(200);
    expect((await post('sign-in/verify', input, client)).status).toBe(400);
    expect(await prisma.accountSession.count({ where: { accountId: person.id } })).toBe(1);
  });

  it('защищает отложенную регистрацию при подтверждении ссылки после запуска новых регистраций', async () => {
    const email = 'pending-link@example.com';
    const input = { email, password, displayName: 'Надежда', consent: true, consentVersion };
    await prisma.authRollout.deleteMany({ where: { name: 'accounts' } });
    expect((await post('register', input)).status).toBe(202);
    const token = sent.get(email)!.text.split('#verifyEmail=')[1];
    await prisma.authRollout.create({ data: { name: 'accounts' } });
    const verified = await post('verify-email', { token, password }, client);
    expect(verified.status).toBe(200);
    expect((await verified.json()).recoveryCodes).toHaveLength(8);
    expect((await post('login', { login: email, password })).status).toBe(403);
  });

  it('привязка второго клуба сохраняет ID, личный вход и назначения обоих клубов, включая приглашения', async () => {
    await prisma.authRollout.upsert({ where: { name: 'organizations' }, create: { name: 'organizations' }, update: {} });
    const owner = await account('two-clubs@example.com');
    const publicId = generateAccountPublicId('643', owner.createdAt);
    await prisma.account.update({ where: { id: owner.id }, data: { publicId } });
    const old = await prisma.organization.create({ data: {
      slug: 'double-club-a', name: 'Первый зал', ownerAccountId: owner.id, legacyLoginEnabled: false, passwordHash,
    } });
    const org = await prisma.organization.create({ data: { slug: 'double-club-b', name: 'Второй зал', passwordHash } });
    const worker = await account('operator-both@example.com');
    const event = await prisma.event.create({ data: {
      orgId: org.id, title: 'Первенство', sport: 'Борьба', level: 'regional',
    } });
    const mat = await prisma.venue.create({ data: { eventId: event.id, number: 1, secretaryAccountId: worker.id } });
    const stream = await prisma.stream.create({ data: { slug: 'main', orgId: org.id, ingestKey: randomUUID() } });
    const executor = await prisma.studioExecutor.create({ data: {
      nickname: 'Ирина', accountId: worker.id, orgId: org.id,
      events: { create: { eventId: event.id } }, streams: { create: { streamId: stream.id } },
    } });
    const invitation = await prisma.secretaryInvitation.create({ data: {
      eventId: event.id, actorId: org.id, email: 'secretary-invitation@example.com',
      venues: [], expiresAt: new Date(Date.now() + 60_000), tokenHash: randomUUID(),
    } });
    const [personal, employee] = await Promise.all([appLogin(owner.email), appLogin(worker.email)]);
    const read = async (token: string) => {
      const me = await fetch(base + 'me', { headers: bearer(token) });
      expect(me.status).toBe(200);
      return me.json();
    };
    const rights = await read(employee.accessToken);
    expect(rights.account).toMatchObject({ hasDelegatedStreams: true, hasDelegatedEvents: true });
    expect(rights.organizationSecurity).toBeUndefined();
    const headers = cookie(await post('login', { login: org.slug, password }));
    const path = 'org-link/' + org.id + '/';
    const start = await post(path + 'start', { email: owner.email, orgPassword: password, password }, headers);
    const { challengeId } = await start.json();
    const verified = await post(path + 'verify', { challengeId, code: code(owner.email) }, headers);
    const { grant } = await verified.json();
    expect((await post(path + 'finish', { grant }, headers)).status).toBe(200);
    expect((await read(employee.accessToken)).account).toEqual(rights.account);
    expect((await read(personal.accessToken)).account.organizations.map(row => row.id).sort()).toEqual([old.id, org.id].sort());
    expect((await prisma.account.findUniqueOrThrow({ where: { id: owner.id } })).publicId).toBe(publicId);
    expect(await prisma.venue.findUnique({ where: { id: mat.id } })).toEqual(mat);
    expect(await prisma.studioExecutor.findUnique({ where: { id: executor.id } })).toEqual(executor);
    expect(await prisma.secretaryInvitation.findUnique({ where: { id: invitation.id } })).toEqual(invitation);
    expect(await prisma.stream.findUnique({ where: { id: stream.id } })).toEqual(stream);
  });

  it('смена адреса требует отдельного подтверждения старого и нового ящика и не меняет служебную запись', async () => {
    const email = 'both-roles@example.com';
    const owner = await account(email);
    const staff = await prisma.user.create({ data: {
      login: 'same-address', passwordHash, role: 'ad_manager', email, emailVerifiedAt: new Date(), emailLoginRequired: true,
    } });
    const staffSession = await appLogin(staff.login, email);
    const first = await appLogin(email);
    const headers = { ...client, ...bearer(first.accessToken) };
    const old = await post('recovery/begin', { purpose: 'change', password }, headers);
    const challenge = await old.json();
    const change = await post('recovery/change', { challengeId: challenge.challengeId, code: code(email) }, headers);
    const { grant } = await change.json();
    expect(grant).toBeTruthy();
    const next = 'personal-new@example.com';
    const address = await post('recovery/address', { grant, email: next }, headers);
    const { challengeId } = await address.json();
    expect((await prisma.account.findUniqueOrThrow({ where: { id: owner.id } })).email).toBe(email);
    expect((await post('recovery/confirm', { grant, challengeId: challenge.challengeId, code: code(email) }, headers)).ok).toBe(false);
    expect((await post('recovery/confirm', { grant, challengeId, code: code(next) }, headers)).status).toBe(200);
    expect((await prisma.account.findUniqueOrThrow({ where: { id: owner.id } })).email).toBe(next);
    expect(sent.get(email)?.subject).toContain('изменена почта');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: staff.id } })).email).toBe(email);
    expect((await post('refresh', { refreshToken: staffSession.refreshToken })).status).toBe(200);
    expect((await post('refresh', { refreshToken: first.refreshToken })).status).toBe(401);
  });

  it('не закрепляет владельца, если сессия вышла во время ожидания проверки эфира', async () => {
    await prisma.authRollout.upsert({ where: { name: 'organizations' }, create: { name: 'organizations' }, update: {} });
    const owner = await account('interrupted-link@example.com');
    const org = await prisma.organization.create({ data: { slug: 'interrupted-club', name: 'Проверка', passwordHash } });
    const stream = await prisma.stream.create({ data: { slug: 'mat', orgId: org.id, ingestKey: randomUUID() } });
    const headers = cookie(await post('login', { login: org.slug, password }));
    const path = 'org-link/' + org.id + '/';
    const start = await post(path + 'start', { email: owner.email, orgPassword: password, password }, headers);
    const { challengeId } = await start.json();
    const verified = await post(path + 'verify', { challengeId, code: code(owner.email) }, headers);
    const { grant } = await verified.json();
    expect(verified.status).toBe(200);
    let finish: Promise<Response>;
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT id FROM "Stream" WHERE id = ${stream.id} FOR UPDATE`;
      finish = post(path + 'finish', { grant }, headers);
      await waitForBlockedRequest(tx);
      expect((await post('logout', {}, headers)).status).toBe(200);
    });
    expect((await finish!).status).toBe(401);
    expect(await prisma.organization.findUnique({ where: { id: org.id } })).toMatchObject({
      ownerAccountId: null, legacyLoginEnabled: true,
    });
  });
});
