import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as cookieParser from 'cookie-parser';
import * as sharp from 'sharp';
import { configureApi } from '../common/api/configure-api';
import { version as consentVersion } from '../common/legal-version.json';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../storage/s3.service';
import { CurrentAccountId, AccountGuard } from './account-identity';
import * as ids from './account-public-id';
import * as geo from './geo-country';
import { SessionDto } from './auth.dto';
import { AuthModule } from './auth.module';
import { JwtAuthGuard } from './jwt-auth.guard';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

@Controller('identity-probe')
class IdentityProbeController {
  @Get()
  @UseGuards(JwtAuthGuard, AccountGuard)
  viewer(@CurrentAccountId() accountId: string) {
    return { accountId };
  }

  @Get('studio')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('org_admin')
  studio() {
    return { ok: true };
  }
}

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const password = 'viewer-test-password';
const registration = { password, displayName: '  Зритель  ', consentVersion, consent: true };

describePostgres('аккаунт через HTTP и PostgreSQL', () => {
  const schema = `account_${randomUUID().replaceAll('-', '')}`;
  const emailLinks = new Map<string, URL>();
  const images = new Map<string, Buffer>();
  const mail = {
    canSendToRecipient: () => true,
    sendTo: jest.fn(async (to: string, _subject: string, body: string) => {
      emailLinks.set(to, new URL(body.split('\n').at(-1)!));
      return true;
    }),
  };
  let prisma: PrismaClient;
  let app: INestApplication;
  let base: string;
  let dbEnv: NodeJS.ProcessEnv;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    dbEnv = { ...process.env, DATABASE_URL: url.href };
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { env: dbEnv });
    prisma = new PrismaClient({ datasourceUrl: url.href });
    const moduleRef = await Test.createTestingModule({
      imports: [AuthModule],
      controllers: [IdentityProbeController],
    })
      .overrideProvider(MailService).useValue(mail)
      .overrideProvider(S3Service).useValue({
        putObject: async (key: string, value: Buffer) => { images.set(key, value); },
        getObjectBuffer: async (key: string) => images.get(key) ?? null,
        deleteObject: async (key: string) => { images.delete(key); },
      })
      .useMocker((token) => token === PrismaService ? prisma : undefined)
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      try {
        await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await prisma.$disconnect();
      }
    }
  });

  function post(path: string, body: object, headers?: Record<string, string>) {
    return fetch(base + '/v1/auth/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  }

  function bearer(accessToken: string) {
    return { Authorization: `Bearer ${accessToken}` };
  }

  function login(login: string, pass = password) {
    return post('login', { login, password: pass }, { 'X-Client': 'app' });
  }

  function linkToken(email: string, key: 'verifyEmail' | 'resetPassword'): string {
    const url = emailLinks.get(email)!;
    expect(url.pathname).toBe('/profile');
    expect(url.search).toBe('');
    return new URLSearchParams(url.hash.slice(1)).get(key)!;
  }

  function cookies(response: Response) {
    return response.headers.getSetCookie().map((cookie) => cookie.split(';', 1)[0]).join('; ');
  }

  // Между запросами входа сервер должен обрабатывать закрытие простаивающих HTTP-соединений.
  async function migrateOwners(...args: string[]) {
    const { stdout } = await promisify(execFile)(process.execPath, [
      require.resolve('ts-node/dist/bin.js'), '--project', '../../prisma/tsconfig.seed.json',
      '../../prisma/data/004-backfill-account-owners.ts', ...args,
    ], { env: dbEnv });
    return stdout;
  }

  function bindMainAdmin(login: string) {
    return promisify(execFile)(process.execPath, [
      require.resolve('ts-node/dist/bin.js'), '--project', '../../prisma/tsconfig.seed.json',
      '../../prisma/data/005-bind-main-admin-id.ts',
    ], { env: { ...dbEnv, SUPERADMIN_LOGIN: login } });
  }

  it('привязывает служебный ID один раз и показывает только его владельцу с действующей ролью', async () => {
    const passwordHash = await bcrypt.hash(password, 4);
    const admin = await prisma.user.create({ data: { login: 'main-admin', role: 'superadmin', passwordHash } });
    const other = await prisma.user.create({ data: { login: 'second-admin', role: 'superadmin', passwordHash } });
    const ads = await prisma.user.create({ data: { login: 'ads-staff', role: 'ad_manager', passwordHash } });
    const staffId = '000000000000000';
    const me = async (headers: Record<string, string>) => {
      const response = await fetch(base + '/v1/auth/me', { headers });
      expect(response.status).toBe(200);
      return response.json();
    };
    const cookie = cookies(await post('login', { login: admin.login, password }));
    expect(await me({ cookie })).not.toHaveProperty('staffId');
    await expect(bindMainAdmin('')).rejects.toThrow('SUPERADMIN_LOGIN');
    await expect(bindMainAdmin('MAIN-ADMIN')).rejects.toThrow('остаётся в резерве');
    await expect(bindMainAdmin(ads.login)).rejects.toThrow('остаётся в резерве');
    expect(await prisma.mainAdminIdentity.count()).toBe(0);

    await Promise.all([bindMainAdmin(admin.login), bindMainAdmin(admin.login)]);
    await prisma.user.update({ where: { id: admin.id }, data: { login: 'renamed-admin' } });
    await bindMainAdmin(other.login);
    expect(await prisma.mainAdminIdentity.findMany()).toEqual([{ userId: admin.id, staffId }]);
    await expect(prisma.mainAdminIdentity.update({
      where: { staffId }, data: { userId: other.id },
    })).rejects.toThrow('Резерв публичного ID');
    await expect(prisma.mainAdminIdentity.delete({ where: { staffId } })).rejects.toThrow('Резерв публичного ID');
    await expect(prisma.user.delete({ where: { id: admin.id } })).rejects.toMatchObject({ code: 'P2003' });

    expect(await me({ cookie })).toMatchObject({ sub: admin.id, role: 'superadmin', staffId });
    const ownerSession = await (await login('renamed-admin')).json();
    expect(ownerSession).not.toHaveProperty('staffId');
    expect(await me(bearer(ownerSession.accessToken))).toMatchObject({ sub: admin.id, staffId });
    for (const user of [other, ads]) {
      const session = await (await login(user.login)).json();
      expect(await me(bearer(session.accessToken))).not.toHaveProperty('staffId');
    }
    await prisma.user.update({ where: { id: admin.id }, data: { role: 'ad_manager' } });
    expect((await fetch(base + '/v1/auth/me', { headers: { cookie } })).status).toBe(401);
    const changed = await (await login('renamed-admin')).json();
    expect(await me(bearer(changed.accessToken))).not.toHaveProperty('staffId');
  }, 60000);

  describe('Переход из профиля в служебный кабинет', () => {
    beforeEach(() => {
      jest.replaceProperty(process, 'env', { ...process.env, SITE_URL: 'https://site.test/' });
    });
    afterEach(() => jest.restoreAllMocks());

    it.each([
      ['superadmin', 'admin'],
      ['ad_manager', 'ads'],
    ])('обменивает код %s ровно один раз и отдаёт JWT только в cookie', async (role, panel) => {
      const user = await prisma.user.create({ data: { login: panel, role, passwordHash: await bcrypt.hash(password, 4) } });
      const cookie = cookies(await post('login', { login: user.login, password }));
      const issue = await post('panel-ticket', {}, { cookie, 'X-Forwarded-Host': 'other.test' });
      expect(issue.status).toBe(200);
      expect(issue.headers.get('cache-control')).toContain('no-store');
      const result = await issue.json();
      expect(result).toEqual({ origin: `https://${panel}.site.test`, ticket: expect.stringMatching(/^[\w-]{43}$/) });
      const body = { ticket: result.ticket, role };
      expect((await post('panel-session', body, { Origin: 'https://site.test' })).status).toBe(403);
      const other = role === 'superadmin' ? 'ad_manager' : 'superadmin';
      expect((await post('panel-session', { ...body, role: other })).status).toBe(401);

      const exchange = () => post('panel-session', body, { 'X-Client': 'app' });
      const attempts = await Promise.all([exchange(), exchange()]);
      expect(attempts.map(res => res.status).sort()).toEqual([200, 401]);
      expect(attempts.find(res => !res.ok)!.headers.has('set-cookie')).toBe(false);
      const session = attempts.find(res => res.ok)!;
      await expect(session.json()).resolves.toEqual({ role, login: user.login, orgId: null });
      expect(session.headers.getSetCookie()).toEqual([
        expect.stringMatching(/^access_token=.+HttpOnly/),
        expect.stringMatching(/^refresh_token=.+HttpOnly/),
      ]);
      expect(session.headers.get('set-cookie')).not.toMatch(/domain=/i);
      const me = await fetch(base + '/v1/auth/me', { headers: { cookie: cookies(session) } });
      await expect(me.json()).resolves.toMatchObject({ role, sub: user.id });
    });

    it.each(['сайта', 'кабинета'])('выход со стороны %s закрывает связанный вход на обоих доменах', async side => {
      const login = 'linked-' + side;
      const role = 'superadmin';
      await prisma.user.create({ data: { login, role, passwordHash: await bcrypt.hash(password, 4) } });
      const signIn = async () => cookies(await post('login', { login, password }));
      const site = await signIn();
      const independent = await signIn();
      const issue = async () => (await post('panel-ticket', {}, { cookie: site })).json();
      const { ticket } = await issue();
      const panel = cookies(await post('panel-session', { ticket, role }));
      const pending = await issue();
      const me = (cookie: string) => fetch(base + '/v1/auth/me', { headers: { cookie } });
      const renew = (cookie: string) => post('refresh', {}, { cookie });
      const renewed = cookies(await renew(panel));
      const identity = await me(renewed);
      expect(identity.status).toBe(200);
      expect(await identity.json()).not.toHaveProperty('staffSessionId');
      expect((await post('logout', {}, { cookie: side === 'сайта' ? site : renewed })).status).toBe(200);
      for (const cookie of [site, panel, renewed]) {
        expect((await me(cookie)).status).toBe(401);
        expect((await renew(cookie)).status).toBe(401);
      }
      expect((await post('panel-session', { ticket: pending.ticket, role })).status).toBe(401);
      expect((await renew(independent)).status).toBe(200);
      expect((await me(independent)).status).toBe(200);
    });

    it('обновляет старые cookie без идентификатора сессии перед переходом', async () => {
      const name = 'legacy-manager';
      const user = await prisma.user.create({ data: { login: name, role: 'ad_manager', passwordHash: await bcrypt.hash(password, 4) } });
      // Прежний формат без staffSessionId может остаться только от предыдущей версии.
      const jwt = app.get(JwtService);
      const accessToken = jwt.sign({ sub: user.id, role: user.role, type: 'access' });
      const refreshToken = jwt.sign({ sub: user.id, role: user.role, type: 'refresh' });
      const cookie = `access_token=${accessToken}; refresh_token=${refreshToken}`;
      expect((await fetch(base + '/v1/auth/me', { headers: { cookie } })).status).toBe(200);
      expect((await post('panel-ticket', {}, { cookie })).status).toBe(401);
      const refreshed = await post('refresh', {}, { cookie });
      expect(refreshed.status).toBe(200);
      expect((await post('panel-ticket', {}, { cookie: cookies(refreshed) })).status).toBe(200);
    });

    it('отклоняет истёкший код и проверяет роль заново при обмене', async () => {
      const login = 'former-manager';
      const role = 'ad_manager';
      const user = await prisma.user.create({ data: { login, role, passwordHash: await bcrypt.hash(password, 4) } });
      const cookie = cookies(await post('login', { login, password }));
      const issue = async () => (await post('panel-ticket', {}, { cookie })).json();
      const expired = await issue();
      const where = { session: { userId: user.id } };
      const record = await prisma.panelTicket.findFirstOrThrow({ where });
      expect(record.tokenHash).not.toBe(expired.ticket);
      await prisma.panelTicket.update({ where: { tokenHash: record.tokenHash }, data: { expiresAt: new Date(0) } });
      expect((await post('panel-session', { ticket: expired.ticket, role })).status).toBe(401);

      const { ticket } = await issue();
      expect(await prisma.panelTicket.count({ where })).toBe(1);
      await prisma.user.update({ where: { id: user.id }, data: { role: 'superadmin' } });
      expect((await post('panel-session', { ticket, role })).status).toBe(401);
      expect((await post('panel-ticket', {}, { cookie })).status).toBe(401);
    });

    it('требует полную сессию сайта и настроенный HTTPS-адрес', async () => {
      const login = 'staff';
      await prisma.user.create({ data: { login, passwordHash: await bcrypt.hash(password, 4) } });
      const session = await post('login', { login, password });
      const access = cookies(session).split(';')[0];
      expect((await post('panel-ticket', {}, { cookie: access })).status).toBe(401);
      process.env.SITE_URL = 'http://site.test';
      expect((await post('panel-ticket', {}, { cookie: cookies(session) })).status).toBe(503);
      expect((await post('panel-session', { ticket: 'invalid', role: 'org_admin' })).status).toBe(400);
    });
  });

  it('требует согласие и пароль регистрации, подтверждает адрес один раз и удерживает cookie-сессию', async () => {
    const email = 'viewer@example.com';
    const register = (values: object = {}) => post('register', { ...registration, email: ' Viewer@Example.COM ', ...values });

    expect((await register({ consent: false })).status).toBe(400);
    expect((await register({ consentVersion: 'old-version' })).status).toBe(409);
    expect(await prisma.account.count({ where: { email } })).toBe(0);
    expect((await register()).status).toBe(202);
    const persisted = await prisma.account.findUniqueOrThrow({ where: { email } });
    expect(persisted).toMatchObject({ consentVersion, consentAt: expect.any(Date), emailVerifiedAt: null, publicId: null });
    expect(persisted.passwordHash).not.toBe(password);
    expect((await login(email)).status).toBe(403);

    const token = linkToken(email, 'verifyEmail');
    expect(persisted.verifyTokenHash).not.toBe(token);
    expect((await register({ password: 'other-password' })).status).toBe(202);
    expect(linkToken(email, 'verifyEmail')).toBe(token);
    expect((await post('verify-email', { token, password: 'other-password' })).status).toBe(400);

    const verify = await post('verify-email', { token, password });
    expect(verify.status).toBe(200);
    expect(verify.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^access_token=.+HttpOnly/),
      expect.stringMatching(/^refresh_token=.+HttpOnly/),
    ]);
    await expect(verify.json()).resolves.toMatchObject({
      login: email, role: 'account', orgId: null,
      account: { id: persisted.id, needsConsent: false, needsContextSelection: false, organizations: [] },
    });
    expect((await post('verify-email', { token, password })).status).toBe(400);

    const { publicId } = await prisma.account.findUniqueOrThrow({ where: { email } });
    expect(publicId).toMatch(/^00011\d{10}$/);
    expect((await register()).status).toBe(202);
    expect(await prisma.account.findUnique({ where: { email } })).toMatchObject({ id: persisted.id, publicId });
    const reopened = await fetch(base + '/v1/auth/me', { headers: { cookie: cookies(verify) } });
    const me = await reopened.json();
    expect(me).toMatchObject({ sub: persisted.id, accountId: persisted.id });
    expect(me).not.toHaveProperty('publicId');
    expect(me).not.toHaveProperty('account.publicId');
    const refreshed = await post('refresh', {}, { cookie: cookies(verify) });
    expect(refreshed.status).toBe(200);
    expect((await post('refresh', {}, { cookie: cookies(verify) })).status).toBe(401);

    const profile = await fetch(base + '/v1/me', { headers: { cookie: cookies(refreshed) } });
    await expect(profile.json()).resolves.toEqual({
      id: persisted.id, email, displayName: 'Зритель', avatarUrl: null, publicId, publicProfile: false,
    });
    expect((await post('logout', {}, { cookie: cookies(refreshed) })).status).toBe(200);
    expect((await post('refresh', {}, { cookie: cookies(refreshed) })).status).toBe(401);
    expect((await fetch(base + '/v1/me', { headers: { cookie: cookies(refreshed) } })).status).toBe(401);
  });

  it('даёт изменить подсказку по IP и отклоняет неверную страну без погашения ссылки', async () => {
    const suggestion = jest.spyOn(geo, 'suggestedCountry')
      .mockResolvedValueOnce({ suggestedCountry: '643', countrySource: 'db-ip' }).mockResolvedValueOnce(undefined);
    try {
      const options = await fetch(base + '/v1/auth/id-countries');
      expect(options.headers.get('cache-control')).toContain('no-store');
      const { countries, suggestedCountry, countrySource } = await options.json();
      expect(countries).toContainEqual({ code: '051', name: 'Армения' });
      expect(countries).not.toContainEqual(expect.objectContaining({ code: '983' }));
      expect(suggestedCountry).toBe('643');
      expect(countrySource).toBe('db-ip');
      const unavailable = await fetch(base + '/v1/auth/id-countries');
      const fallback = await unavailable.json();
      expect(fallback).not.toHaveProperty('suggestedCountry');
      expect(fallback).not.toHaveProperty('countrySource');
    } finally {
      suggestion.mockRestore();
    }
    const email = 'chosen@example.test';
    await post('register', { ...registration, email, countryCode: '643' });
    const token = linkToken(email, 'verifyEmail');
    for (const countryCode of [null, 51, '51', '983', '001', 'ZZZ']) {
      expect((await post('verify-email', { token, password, countryCode })).status).toBe(400);
    }
    await expect(prisma.account.findUniqueOrThrow({ where: { email } }))
      .resolves.toMatchObject({ emailVerifiedAt: null, publicId: null });
    const attempts = await Promise.all([1, 2].map(() => post('verify-email', { token, password, countryCode: '051' })));
    expect(attempts.map(result => result.status).sort()).toEqual([200, 400]);
    const { publicId } = await prisma.account.findUniqueOrThrow({ where: { email } });
    expect(publicId).toMatch(/^05111\d{10}$/);
    expect(ids.normalizeAccountPublicId(publicId)).toBe(publicId);
  });

  it('сохраняет подтверждение для повтора при исчерпании попыток выдачи номера', async () => {
    const email = 'collision@example.test';
    await post('register', { ...registration, email });
    const token = linkToken(email, 'verifyEmail');
    const created = await prisma.account.findUniqueOrThrow({ where: { email } });
    const taken = ids.generateAccountPublicId('051', created.createdAt, 9876543);
    await prisma.accountPublicIdReservation.create({ data: { publicId: taken } });
    const generator = jest.spyOn(ids, 'generateAccountPublicId').mockReturnValue(taken);
    try {
      expect((await post('verify-email', { token, password, countryCode: '051' })).status).toBe(503);
      expect(generator).toHaveBeenCalledTimes(10);
      await expect(prisma.account.findUniqueOrThrow({ where: { email } })).resolves.toMatchObject({
        publicId: null, emailVerifiedAt: null, verifyTokenHash: created.verifyTokenHash,
      });
    } finally {
      generator.mockRestore();
    }
    expect((await post('verify-email', { token, password, countryCode: '051' })).status).toBe(200);
  });

  it('при подтверждении почты во время переноса выдаёт 643 только старому личному аккаунту', async () => {
    for (const old of [true, false]) {
      const email = `transfer-${old}@example.test`;
      await post('register', { ...registration, email });
      const { id } = await prisma.account.findUniqueOrThrow({ where: { email } });
      if (old) await prisma.accountIdBackfill.create({ data: { accountId: id, serial: 1234567 } });
      const token = linkToken(email, 'verifyEmail');
      const confirmation = await post('verify-email', { token, password, countryCode: '051' }, { 'X-Client': 'app' });
      expect(confirmation.status).toBe(200);
      const profile = await fetch(base + '/v1/me', { headers: bearer((await confirmation.json()).accessToken) });
      expect((await profile.json()).publicId).toMatch(old ? /^64311\d{2}1234567/ : /^05111/);
    }
  });

  it('выдаёт старым личным аккаунтам 643, техническим 000 и сохраняет сессии и готовые ID', async () => {
    const run = (...args: string[]) => promisify(execFile)(process.execPath, [
      require.resolve('ts-node/dist/bin.js'), '--project', '../../prisma/tsconfig.seed.json',
      '../../prisma/data/006-backfill-account-public-ids.ts', ...args,
    ], { env: dbEnv });
    const before = '2025-01-01T00:00:00Z';
    const data = {
      displayName: 'Иван', passwordHash: await bcrypt.hash(password, 4), consentAt: new Date(), consentVersion,
      createdAt: new Date('2024-01-10T00:00:00Z'), emailVerifiedAt: new Date(),
    };
    const owner = await prisma.account.create({ data: { ...data, email: 'existing@example.test' } });
    const technical = await prisma.account.create({ data: { ...data, email: 'existing@LEGACY.local', emailVerifiedAt: null } });
    const assigned = await prisma.account.create({ data: {
      ...data, email: 'already-assigned@example.test', publicId: ids.generateAccountPublicId('051', data.createdAt, 24680),
    } });
    const unverified = 'old-unverified@example.test';
    await post('register', { ...registration, email: unverified });
    await prisma.account.update({ where: { email: unverified }, data: { createdAt: data.createdAt } });
    const currentEmail = 'new-unverified@example.test';
    await post('register', { ...registration, email: currentEmail });
    await expect(run('prepare', '2024-02-31T00:00:00Z')).rejects.toThrow('границ');
    await expect(run('prepare', '2099-01-01T00:00:00Z')).rejects.toThrow('границ');
    const prepare = async () => JSON.parse((await run('prepare', before)).stdout);
    expect(await prepare()).toEqual({ prepared: 3 });
    const plans = () => prisma.accountIdBackfill.findMany({ orderBy: { accountId: 'asc' } });
    const initial = await plans();
    expect(await prepare()).toEqual({ prepared: 0 });
    expect(await plans()).toEqual(initial);
    const session = await (await login(owner.email)).json();
    const headers = bearer(session.accessToken);
    expect(session.account.needsPublicId).toBe(true);
    expect((await post('public-id', { accountId: owner.id, countryCode: '051' }, headers)).status).toBe(404);
    const finish = async () => JSON.parse((await run('finish')).stdout);
    expect(await finish()).toMatchObject({ processed: 3, errors: 0 });
    expect(await finish()).toMatchObject({ processed: 0, errors: 0 });
    const profile = await fetch(base + '/v1/me', { headers });
    const serial = initial.find(plan => plan.accountId === owner.id)!.serial;
    expect((await profile.json()).publicId).toBe(ids.generateAccountPublicId('643', owner.createdAt, serial));
    await expect(prisma.account.findUniqueOrThrow({ where: { id: technical.id } })).resolves.toMatchObject({
      publicId: ids.generateAccountPublicId('000', technical.createdAt, initial.find(plan => plan.accountId === technical.id)!.serial),
    });
    await expect(prisma.account.findUniqueOrThrow({ where: { id: assigned.id } })).resolves.toMatchObject({
      publicId: assigned.publicId,
    });
    const me = await fetch(base + '/v1/auth/me', { headers });
    expect(me.status).toBe(200);
    expect((await me.json()).account).not.toHaveProperty('needsPublicId');
    const token = linkToken(unverified, 'verifyEmail');
    const { publicId } = await prisma.account.findUniqueOrThrow({ where: { email: unverified } });
    expect(publicId).toMatch(/^6431124/);
    expect((await post('verify-email', { token, password, countryCode: '051' })).status).toBe(200);
    await expect(prisma.account.findUniqueOrThrow({ where: { email: unverified } })).resolves.toMatchObject({ publicId });
    await expect(prisma.account.findUniqueOrThrow({ where: { email: currentEmail } })).resolves.toMatchObject({ publicId: null });
  }, 50_000);

  it('не раскрывает наличие адреса и отзывает обе сессии при однократном сбросе пароля', async () => {
    const email = 'reset@example.com';
    await post('register', { ...registration, email });
    const confirm = await post('verify-email', { token: linkToken(email, 'verifyEmail'), password }, { 'X-Client': 'app' });
    const first: SessionDto = await confirm.json();
    const second: SessionDto = await (await login(email)).json();

    const [existing, missing] = await Promise.all([
      post('forgot-password', { email }), post('forgot-password', { email: 'unknown@example.com' }),
    ]);
    expect(existing.status).toBe(202);
    expect(missing.status).toBe(202);
    expect(await missing.json()).toEqual(await existing.json());
    expect(emailLinks.has('unknown@example.com')).toBe(false);

    const token = linkToken(email, 'resetPassword');
    const nextPassword = 'updated-test-password';
    const resets = await Promise.all([
      post('reset-password', { token, password: nextPassword }),
      post('reset-password', { token, password: nextPassword }),
    ]);
    expect(resets.map((response) => response.status).sort()).toEqual([200, 400]);
    for (const session of [first, second]) {
      expect((await fetch(base + '/v1/me', { headers: bearer(session.accessToken!) })).status).toBe(401);
      expect((await post('refresh', { refreshToken: session.refreshToken })).status).toBe(401);
    }
    expect((await login(email)).status).toBe(401);
    expect((await login(email, nextPassword)).status).toBe(200);
  });

  it('переносит владельца, помнит контекст и сохраняет старый вход организации', async () => {
    const [org, other] = await Promise.all(['club', 'other'].map(async (slug) => prisma.organization.create({
      data: { slug, name: slug, passwordHash: await bcrypt.hash(password, 4) },
    })));
    expect((await login('club')).status).toBe(200);
    expect(await migrateOwners()).toContain('2');
    expect(await migrateOwners()).toContain('0');
    expect((await login('club')).status).toBe(200);

    const migrated: SessionDto = await (await login('club@legacy.local')).json();
    expect(migrated).toMatchObject({ account: { needsConsent: true, needsContextSelection: true }, role: 'account' });
    await expect(prisma.account.findUniqueOrThrow({ where: { id: migrated.account.id } }))
      .resolves.toMatchObject({ publicId: expect.stringMatching(/^00011\d{10}$/) });
    expect(migrated.account).not.toHaveProperty('needsPublicId');
    expect(migrated.account.technical).toBe(true);
    expect((await fetch(base + '/identity-probe', { headers: bearer(migrated.accessToken!) })).status).toBe(403);
    expect((await post('consent', { consent: true, consentVersion }, bearer(migrated.accessToken!))).status).toBe(200);
    expect((await post('context', { orgId: other.id }, bearer(migrated.accessToken!))).status).toBe(404);

    const email = 'owner@example.com';
    await post('register', { ...registration, email });
    const confirm = await post('verify-email', { token: linkToken(email, 'verifyEmail'), password }, { 'X-Client': 'app' });
    const owner: SessionDto = await confirm.json();
    await migrateOwners('assign', org.slug, email);
    expect((await login('club@legacy.local')).status).toBe(401);
    expect((await login('club')).status).toBe(200);
    const selected = await post('context', { orgId: org.id }, bearer(owner.accessToken!));
    expect(selected.status).toBe(200);
    const result: SessionDto = await selected.json();
    expect(result).toMatchObject({
      role: 'org_admin', orgId: org.id, accessToken: expect.any(String),
      account: { id: owner.account!.id, needsContextSelection: false, organizations: [{ id: org.id }] },
    });
    const ownerHeaders = bearer(result.accessToken!);
    expect((await fetch(base + '/identity-probe/studio', { headers: ownerHeaders })).status).toBe(200);
    await expect((await fetch(base + '/identity-probe', { headers: ownerHeaders })).json())
      .resolves.toEqual({ accountId: owner.account!.id });
    await expect((await login(email)).json()).resolves.toMatchObject({ role: 'org_admin', orgId: org.id });
    await expect((await post('refresh', { refreshToken: owner.refreshToken })).json())
      .resolves.toMatchObject({ role: 'org_admin', orgId: org.id });
    await prisma.organization.update({ where: { id: org.id }, data: { isActive: false } });
    expect((await fetch(base + '/identity-probe/studio', { headers: ownerHeaders })).status).toBe(401);
    await expect((await login(email)).json()).resolves.toMatchObject({ role: 'account', orgId: null });
  }, 45_000);

  it('публикует только имя, ID и фото по согласию и ограничивает поиск знакомых организацией', async () => {
    const email = 'avatar@example.com';
    await post('register', { ...registration, email });
    const verify = await post('verify-email', { token: linkToken(email, 'verifyEmail'), password }, { 'X-Client': 'app' });
    const session: SessionDto = await verify.json();
    const headers = bearer(session.accessToken!);
    const rename = await fetch(base + '/v1/me', {
      method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Новое имя' }),
    });
    await expect(rename.json()).resolves.toMatchObject({ displayName: 'Новое имя' });

    const image = await sharp({ create: { width: 8, height: 6, channels: 3, background: '#ff0000' } }).png().toBuffer();
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(image)], { type: 'image/png' }), 'avatar.png');
    expect((await fetch(base + '/v1/me/avatar', { method: 'PUT', headers, body: form })).status).toBe(200);
    expect((await fetch(base + '/v1/me/avatar')).status).toBe(401);
    const avatar = await fetch(base + '/v1/me/avatar', { headers });
    expect(avatar.headers.get('Content-Type')).toBe('image/jpeg');
    expect(await sharp(Buffer.from(await avatar.arrayBuffer())).metadata()).toMatchObject({ width: 320, height: 320 });
    const accountId = session.account.id;
    const { publicId } = await prisma.account.findUniqueOrThrow({ where: { id: accountId } });
    const path = base + '/v1/public/profiles/' + publicId;
    const visibility = (visible: boolean, adult?: boolean, id = publicId) => fetch(base + '/v1/me/visibility', {
      method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ publicId: id, visible, adult }),
    });
    expect((await fetch(path)).status).toBe(404);
    expect((await fetch(path + '/avatar')).status).toBe(404);
    expect((await visibility(true)).status).toBe(400);
    expect((await visibility(true, false)).status).toBe(400);
    expect((await visibility(true, true, ids.MAIN_ADMIN_PUBLIC_ID)).status).toBe(409);
    expect((await visibility(true, true)).status).toBe(204);
    const card = { publicId, displayName: 'Новое имя', avatarUrl: '/api/v1/public/profiles/' + publicId + '/avatar' };
    const response = await fetch(path);
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
    expect(response.headers.get('cache-control')).toContain('no-store');
    await expect(response.json()).resolves.toEqual(card);
    expect((await fetch(path + '/avatar')).headers.get('Content-Type')).toBe('image/jpeg');
    expect((await fetch(base + '/v1/public/profiles/' + ids.MAIN_ADMIN_PUBLIC_ID)).status).toBe(404);
    const actors = await Promise.all(['known', 'unknown'].map(async slug => {
      const { id } = await prisma.organization.create({ data: { slug, name: slug, passwordHash: await bcrypt.hash(password, 4) } });
      const { accessToken } = await (await login(slug)).json();
      return { id, headers: bearer(accessToken) };
    }));
    await prisma.studioExecutor.create({ data: { accountId, orgId: actors[0].id, nickname: 'Оператор' } });
    const known = (auth: Record<string, string>, name: string) => fetch(base + '/v1/org/invitation-recipients', {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    });
    expect((await known(headers, 'оператор')).status).toBe(404);
    await expect((await known(actors[0].headers, 'оператор')).json()).resolves.toEqual([card]);
    await expect((await known(actors[0].headers, 'новое')).json()).resolves.toEqual([card]);
    await expect((await known(actors[1].headers, 'новое')).json()).resolves.toEqual([]);
    await expect((await known(actors[0].headers, '%%')).json()).resolves.toEqual([]);
    const paused = jest.replaceProperty(process, 'env', { ...process.env, ACCOUNT_INVITATIONS_PAUSED: 'true' });
    try {
      expect((await known(actors[0].headers, 'оператор')).status).toBe(503);
      expect((await fetch(path)).status).toBe(503);
      expect((await visibility(false)).status).toBe(204);
      expect((await visibility(true, true)).status).toBe(503);
    } finally { paused.restore(); }
    await expect((await known(actors[0].headers, 'оператор')).json()).resolves.toEqual([]);
    expect((await fetch(path + '/avatar')).status).toBe(404);
    expect((await fetch(path)).status).toBe(404);
    expect((await fetch(base + '/v1/me/avatar', { method: 'DELETE', headers })).status).toBe(200);
    expect((await fetch(base + '/v1/me/avatar', { headers })).status).toBe(404);
    expect(images.size).toBe(0);
  });

  it('не показывает неподтверждённые и технические аккаунты даже при ошибочном флаге публикации', async () => {
    const createdAt = new Date();
    for (const [serial, email] of ['pending@example.test', 'owner@LEGACY.local'].entries()) {
      const publicId = ids.generateAccountPublicId('051', createdAt, serial);
      await prisma.account.create({ data: {
        email, createdAt, publicId, publicProfile: true, emailVerifiedAt: serial ? createdAt : null,
        passwordHash: 'fixture', displayName: 'Скрытый профиль', avatarPath: 'images/fixture.jpg',
      } });
      const path = base + '/v1/public/profiles/' + publicId;
      expect((await fetch(path)).status).toBe(404);
      expect((await fetch(path + '/avatar')).status).toBe(404);
    }
  });

  it('считает недоступные карточки и фото в одном лимите на адрес', async () => {
    const address = jest.spyOn(geo, 'connectionIp').mockReturnValue('192.0.2.58');
    const path = base + '/v1/public/profiles/' + ids.MAIN_ADMIN_PUBLIC_ID;
    try {
      for (let i = 0; i < 60; i++) expect((await fetch(path + (i % 2 ? '/avatar' : ''))).status).toBe(404);
      expect((await fetch(path)).status).toBe(429);
      address.mockReturnValue('192.0.2.59');
      expect((await fetch(path)).status).toBe(404);
    } finally { address.mockRestore(); }
  });
});
