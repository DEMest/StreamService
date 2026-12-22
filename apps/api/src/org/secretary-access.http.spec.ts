import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as cookieParser from 'cookie-parser';
import { AuthModule } from '../auth/auth.module';
import { configureApi } from '../common/api/configure-api';
import { version as consentVersion } from '../common/legal-version.json';
import { MailService } from '../notify/mail.service';
import { NotifyModule } from '../notify/notify.module';
import { PrismaService } from '../prisma/prisma.service';
import { S3Service } from '../storage/s3.service';
import { SecretaryAccessController } from './secretary-access.controller';
import { SecretaryAccessService } from './secretary-access.service';
import { StudioEventAccess } from './studio-event-access';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const origin = 'http://localhost:3000';
const profile = 'greco-roman-v1';
const password = randomUUID();
const accountPassword = randomUUID();
const date = new Date();
const past = new Date(date.getTime() - 3_600_000);
const future = new Date(date.getTime() + 3_600_000);
const event = { title: 'Турнир', sport: 'Борьба', level: 'local', startsOn: date, endsOn: date };

describePostgres('Назначения секретарей через HTTP и PostgreSQL', () => {
  const schema = 'secretary_access_' + randomUUID().replaceAll('-', '');
  const links = new Map<string, URL>();
  const mail = {
    canSendToRecipient: () => true,
    sendTo: jest.fn(async (to: string, _subject: string, body: string) => {
      links.set(to, new URL(body.split('\n').at(-1)!));
      return true;
    }),
  };
  let prisma: PrismaClient;
  let app: INestApplication;
  let base: string;
  let orgId: string;
  let organizer: string;
  let eventId: string;
  let url: string;
  let first: string;
  let second: string;
  let orgHash: string;
  let accountHash: string;

  beforeAll(async () => {
    jest.replaceProperty(process, 'env', { ...process.env, SITE_URL: origin, CORS_ORIGIN: origin });
    const connection = new URL(databaseUrl!);
    connection.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: connection.href },
    });
    prisma = new PrismaClient({ datasourceUrl: connection.href });
    const moduleRef = await Test.createTestingModule({
      imports: [AuthModule, NotifyModule],
      controllers: [SecretaryAccessController],
      providers: [SecretaryAccessService, StudioEventAccess],
    }).overrideProvider(MailService).useValue(mail)
      .overrideProvider(S3Service).useValue({})
      .useMocker(token => token === PrismaService ? prisma : undefined)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl() + '/v1';
    [orgHash, accountHash] = await Promise.all([bcrypt.hash(password, 4), bcrypt.hash(accountPassword, 4)]);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
    if (prisma) {
      try {
        await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await prisma.$disconnect();
      }
    }
  });

  function request(path: string, token: string, method = 'GET', body?: object, source = origin) {
    return fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json', 'X-Client': 'app', Origin: source, Cookie: `access_token=${token}`,
      },
      body: body && JSON.stringify(body),
    });
  }

  async function login(login: string, pass = accountPassword): Promise<string> {
    const response = await request('/auth/login', '', 'POST', { login, password: pass });
    expect(response.status).toBe(200);
    return (await response.json()).accessToken;
  }

  async function createAccount(displayName: string, pass = accountPassword) {
    const email = `${randomUUID()}@example.com`;
    const passwordHash = pass === accountPassword ? accountHash : await bcrypt.hash(pass, 4);
    const { id } = await prisma.account.create({
      data: { displayName, email, passwordHash, emailVerifiedAt: date, consentAt: date, consentVersion },
    });
    return { id, email, token: await login(email, pass) };
  }

  beforeEach(async () => {
    links.clear();
    mail.sendTo.mockClear();
    const slug = randomUUID();
    orgId = (await prisma.organization.create({
      data: { name: slug, slug, passwordHash: orgHash, secretaryUntil: future },
    })).id;
    organizer = await login(slug, password);
    eventId = (await prisma.event.create({ data: { ...event, orgId, secretaryProfile: profile } })).id;
    url = '/org/events/' + eventId;
    [first, second] = await Promise.all([1, 2].map(async number =>
      (await prisma.venue.create({ data: { eventId, number } })).id,
    ));
  });

  const roster = () => request(url + '/secretaries', organizer).then(response => response.json());
  const assignments = (token: string) => request('/me/secretary-events', token).then(response => response.json());
  const setProfile = (profile: string | null) => request(url + '/secretary-profile', organizer, 'PUT', { profile });
  const accept = (user: string, token: string) => request('/me/secretary-invitations/accept', user, 'POST', { token });
  const send = (email: string, venueIds: string[], user = organizer, pass = password) =>
    request(url + '/secretary-invitations', user, 'POST', { email, venueIds, password: pass, createAccount: true });
  const transfer = (venue: string, accountId: string | null, assignmentVersion: number, pass?: string) =>
    request(url + '/venues/' + venue + '/secretary', organizer, 'PUT', {
      accountId, assignmentVersion, password: pass,
    });

  async function invite(email: string, venueIds: string[]): Promise<string> {
    const response = await send(email, venueIds);
    expect(response.status).toBe(204);
    const link = links.get(email)!;
    expect(link.pathname).toBe('/profile');
    expect(link.search).toBe('');
    return new URLSearchParams(link.hash.slice(1)).get('secretaryInvitation')!;
  }

  it('отделяет право на модуль от афиши и эфира, блокирует смену профиля после первой схватки', async () => {
    expect((await request(url + '/secretaries', '')).status).toBe(401);
    await prisma.event.update({ where: { id: eventId }, data: { secretaryProfile: null, startedAt: date } });
    await prisma.organization.update({ where: { id: orgId }, data: { secretaryUntil: past } });
    expect(await roster()).toMatchObject({ enabled: false, locked: false, canActivate: false });
    expect((await setProfile(profile)).status).toBe(409);
    await prisma.organization.update({ where: { id: orgId }, data: { secretaryUntil: future } });
    expect((await setProfile('other')).status).toBe(400);
    const forged = await request(url + '/secretary-profile', organizer, 'PUT', { profile }, 'https://other.example');
    expect(forged.status).toBe(403);
    expect((await setProfile(profile)).status).toBe(204);
    expect(await roster()).toMatchObject({ enabled: true, secretaryProfile: profile });
    const other = await prisma.event.create({ data: { ...event, orgId } });
    const otherUrl = '/org/events/' + other.id + '/secretary-profile';
    expect((await request(otherUrl, organizer, 'PUT', { profile })).status).toBe(204);
    const foreign = await prisma.venue.create({ data: { eventId: other.id, number: 1 } });
    expect((await send('someone@example.com', [foreign.id])).status).toBe(404);
    expect((await send('someone@example.com', [])).status).toBe(400);
    expect((await send('someone@example.com', [first, first])).status).toBe(400);
    expect(mail.sendTo).not.toHaveBeenCalled();
    await prisma.bout.create({ data: { eventId, venueId: first, endedAt: date } });
    expect((await setProfile(null)).status).toBe(409);
    expect(await roster()).toMatchObject({ locked: true });
  });

  it('принимает приглашение только после регистрации с подтверждением адреса и без раскрытия черновика', async () => {
    const email = `${randomUUID()}@example.com`;
    const token = await invite(email, [first]);
    const stored = await prisma.secretaryInvitation.findFirstOrThrow({ where: { eventId } });
    expect(stored.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(await prisma.account.findUnique({ where: { email } })).toBeNull();
    const access = await roster();
    expect(access).toMatchObject({ invitations: [{ email, status: 'pending', venueIds: [first] }], secretaries: [] });
    expect(JSON.stringify(access)).not.toContain(stored.tokenHash);
    expect(JSON.stringify(access)).not.toContain(token);
    expect((await accept(organizer, token)).status).toBe(403);
    const stranger = await createAccount('Другой');
    expect((await accept(stranger.token, token)).status).toBe(404);
    const registration = { email, password: accountPassword, consent: true, consentVersion, displayName: 'Анна' };
    expect((await request('/auth/register', '', 'POST', registration)).status).toBe(202);
    const confirm = new URLSearchParams(links.get(email)!.hash.slice(1)).get('verifyEmail');
    const response = await request('/auth/verify-email', '', 'POST', { token: confirm, password: accountPassword });
    const { accessToken, account } = await response.json();
    expect((await accept(accessToken, token)).status).toBe(200);
    expect((await accept(accessToken, token)).status).toBe(404);
    expect((await request(url + '/secretaries', accessToken)).status).toBe(404);
    expect(await assignments(accessToken)).toMatchObject({
      items: [{ eventId, title: event.title, isPublished: false, venues: [] }],
    });
    await prisma.event.update({ where: { id: eventId }, data: { publishedAt: date } });
    expect((await assignments(accessToken)).items[0].venues).toEqual([{ id: first, name: null, number: 1 }]);
    expect((await roster()).venues[0]).toMatchObject({ secretaryAccountId: account.id, assignmentVersion: 1 });
    await prisma.account.update({ where: { id: account.id }, data: { consentVersion: 'old' } });
    expect((await request('/me/secretary-events', accessToken)).status).toBe(403);
    await prisma.account.update({ where: { id: account.id }, data: { consentVersion } });
    await prisma.venue.delete({ where: { id: first } });
    expect((await assignments(accessToken)).items).toEqual([]);
  });

  it('исполнитель управляет секретарями одного турнира по собственному паролю до отзыва доступа', async () => {
    const colleaguePassword = randomUUID();
    const colleague = await createAccount('Второй исполнитель', colleaguePassword);
    const executor = await createAccount('Исполнитель');
    const invited = await createAccount('Секретарь');
    const other = await prisma.event.create({ data: { ...event, orgId, secretaryProfile: profile } });
    await prisma.studioExecutor.create({
      data: { orgId, accountId: colleague.id, nickname: 'Второй', events: { create: { eventId, canAssignSecretaries: true } } },
    });
    const access = await prisma.studioExecutor.create({
      data: {
        orgId, accountId: executor.id, nickname: 'Исполнитель',
        events: { create: [{ eventId, canAssignSecretaries: true }, { eventId: other.id }] },
      },
    });
    const rosterUrl = url + '/secretaries';
    const profileUrl = url + '/secretary-profile';
    expect((await request(rosterUrl, executor.token)).status).toBe(200);
    expect((await request('/org/events/' + other.id + '/secretaries', executor.token)).status).toBe(404);
    expect((await request(profileUrl, executor.token, 'PUT', { profile: null })).status).toBe(204);
    expect((await request(profileUrl, executor.token, 'PUT', { profile })).status).toBe(204);
    expect((await send(invited.email, [first], executor.token, password)).status).toBe(403);
    expect((await send(invited.email, [first], executor.token, colleaguePassword)).status).toBe(403);
    expect((await send(invited.email, [first], executor.token, accountPassword)).status).toBe(204);
    expect(await prisma.secretaryAudit.findFirst({ where: { eventId, kind: 'invite' } })).toMatchObject({
      actorId: executor.id, details: { actorType: 'account' },
    });
    await prisma.executorEvent.update({
      where: { executorId_eventId: { executorId: access.id, eventId } }, data: { canAssignSecretaries: false },
    });
    expect((await request(rosterUrl, executor.token)).status).toBe(404);
    expect((await request(profileUrl, executor.token, 'PUT', { profile: null })).status).toBe(404);
    expect((await send(invited.email, [second], executor.token, accountPassword)).status).toBe(404);
    expect((await roster()).invitations).toHaveLength(1);
    expect(mail.sendTo).toHaveBeenCalledTimes(1);
  });

  it('проверяет право каждого исполнителя на просмотр и изменение назначений, даже при возврате ковра без пароля', async () => {
    const assistant = await createAccount('Помощник');
    const manager = await createAccount('Старший');
    const secretary = await createAccount('Секретарь');
    const invitee = await createAccount('Кандидат');
    await prisma.studioExecutor.create({
      data: { orgId, accountId: assistant.id, nickname: 'Помощник', events: { create: { eventId } } },
    });
    await prisma.studioExecutor.create({
      data: { orgId, accountId: manager.id, nickname: 'Старший', events: { create: { eventId, canAssignSecretaries: true } } },
    });
    expect((await accept(secretary.token, await invite(secretary.email, [first]))).status).toBe(200);
    await invite(invitee.email, [second]);
    const original = await roster();
    const invitation = original.invitations[0];
    const limited = (path: string, method = 'GET', body?: object) => request(url + path, assistant.token, method, body);
    expect((await limited('/secretaries')).status).toBe(404);
    expect((await limited('/secretary-profile', 'PUT', { profile: null })).status).toBe(404);
    expect((await send(invitee.email, [second], assistant.token, accountPassword)).status).toBe(404);
    expect((await limited('/secretary-invitations/' + invitation.id, 'DELETE')).status).toBe(404);
    expect((await limited('/venues/' + first + '/secretary', 'PUT', { accountId: null, assignmentVersion: 1 })).status).toBe(404);
    expect((await limited('/venues/' + second + '/secretary', 'PUT', {
      accountId: secretary.id, assignmentVersion: 0, password: accountPassword,
    })).status).toBe(404);
    expect((await limited('/secretaries/' + secretary.id, 'DELETE')).status).toBe(404);
    expect(await roster()).toEqual(original);
    expect(await (await request(url + '/secretaries', manager.token)).json()).toEqual(original);
    expect((await request(url + '/secretary-invitations/' + invitation.id, manager.token, 'DELETE')).status).toBe(204);
    expect((await request(url + '/secretaries/' + secretary.id, manager.token, 'DELETE')).status).toBe(204);
    expect((await roster()).invitations).toHaveLength(0);
    expect((await roster()).venues[0].secretaryAccountId).toBeNull();
  });

  it('проверяет пароль текущего контекста и разрешает личное назначение владельцу другой организации', async () => {
    const owner = await createAccount('Владелец');
    const invited = await createAccount('Секретарь');
    const slug = randomUUID();
    const org = await prisma.organization.create({
      data: { name: slug, slug, passwordHash: orgHash, ownerAccountId: invited.id },
    });
    await prisma.organization.update({ where: { id: orgId }, data: { ownerAccountId: owner.id } });
    async function select(token: string, orgId: string) {
      const response = await request('/auth/context', token, 'POST', { orgId });
      expect(response.status).toBe(200);
      const cookie = response.headers.getSetCookie().find(value => value.startsWith('access_token='));
      return cookie!.split(';')[0].slice('access_token='.length);
    }
    const admin = await select(owner.token, orgId);
    const other = await select(invited.token, org.id);
    expect((await send(invited.email, [first], admin, password)).status).toBe(403);
    expect((await send(invited.email, [first], other, accountPassword)).status).toBe(404);
    expect((await send(invited.email, [first], admin, accountPassword)).status).toBe(204);
    const token = new URLSearchParams(links.get(invited.email)!.hash.slice(1)).get('secretaryInvitation')!;
    expect((await accept(other, token)).status).toBe(200);
    expect((await assignments(other)).items[0].eventId).toBe(eventId);
    expect((await request(url + '/secretaries', other)).status).toBe(404);
    await prisma.organization.update({ where: { id: orgId }, data: { isActive: false } });
    expect((await assignments(other)).items).toEqual([]);
    expect((await request(url + '/secretaries', organizer)).status).toBe(404);
  });

  it('аннулирует заменённую, отозванную и просроченную ссылки, ограничивает частоту запросов', async () => {
    const user = await createAccount('Секретарь');
    const firstLink = await invite(user.email, [first]);
    const secondLink = await invite(user.email, [second]);
    expect((await accept(user.token, firstLink)).status).toBe(404);
    const invitation = (await roster()).invitations[0];
    expect((await request(url + '/secretary-invitations/' + invitation.id, organizer, 'DELETE')).status).toBe(204);
    expect((await accept(user.token, secondLink)).status).toBe(404);
    const third = await invite(user.email, [first]);
    await prisma.secretaryInvitation.updateMany({ where: { eventId }, data: { expiresAt: past } });
    expect((await accept(user.token, third)).status).toBe(404);
    expect((await send(user.email, [first])).status).toBe(429);
    const invalid = randomBytes(32).toString('base64url');
    for (let i = 0; i < 7; i++) expect((await accept(user.token, invalid)).status).toBe(404);
    expect((await accept(user.token, invalid)).status).toBe(429);
    expect((await assignments(user.token)).items).toEqual([]);
  });

  it('передаёт все выбранные ковры атомарно и отклоняет повтор при параллельном принятии', async () => {
    const a = await createAccount('Анна');
    const b = await createAccount('Борис');
    const stale = await invite(a.email, [first, second]);
    const active = await invite(b.email, [second]);
    const concurrent = await Promise.all([accept(b.token, active), accept(b.token, active)]);
    expect(concurrent.map(r => r.status).sort()).toEqual([200, 404]);
    expect((await accept(a.token, stale)).status).toBe(409);
    expect((await roster()).invitations[0]).toMatchObject({ status: 'conflict' });
    expect((await roster()).venues.map(v => v.secretaryAccountId)).toEqual([null, b.id]);
    expect((await transfer(first, a.id, 0, password)).status).toBe(404);
    expect((await transfer(first, b.id, 0, accountPassword)).status).toBe(403);
    expect((await transfer(first, b.id, 0, password)).status).toBe(204);
    expect((await transfer(first, null, 0)).status).toBe(409);
    expect((await transfer(first, null, 1)).status).toBe(204);
    expect((await transfer(first, b.id, 2, password)).status).toBe(204);
    expect((await roster()).venues[0]).toMatchObject({ assignmentVersion: 3, secretaryAccountId: b.id });
    expect((await request(url + '/secretaries/' + b.id, organizer, 'DELETE')).status).toBe(204);
    expect((await assignments(b.token)).items).toEqual([]);
    expect((await transfer(first, b.id, 4, password)).status).toBe(404);
    const audit = await prisma.secretaryAudit.findMany({ where: { eventId, kind: 'accept' } });
    expect(audit).toMatchObject([{ actorId: b.id, details: { actorType: 'account', changes: [{ venueId: second }] } }]);
    expect(await prisma.secretaryAudit.findFirst({ where: { eventId, kind: 'revoke' } })).toMatchObject({
      actorId: orgId, details: { actorType: 'organization', accountId: b.id },
    });
  });

  it('сохраняет доступ до конца начатого с модулем турнира, закрывает назначения и оставшиеся ссылки', async () => {
    const a = await createAccount('Анна');
    const b = await createAccount('Борис');
    const token = await invite(a.email, [first]);
    await prisma.organization.update({ where: { id: orgId }, data: { secretaryUntil: past } });
    expect((await accept(a.token, token)).status).toBe(404);
    expect((await send(b.email, [second])).status).toBe(409);
    await prisma.event.update({
      where: { id: eventId }, data: { secretaryStartedAt: past, startedAt: past, publishedAt: past },
    });
    expect((await accept(a.token, token)).status).toBe(200);
    const other = await invite(b.email, [second]);
    expect(await roster()).toMatchObject({ locked: true, enabled: true });
    await prisma.event.update({ where: { id: eventId }, data: { endedAt: date } });
    expect((await assignments(a.token)).items).toEqual([]);
    expect((await accept(b.token, other)).status).toBe(404);
    expect(await roster()).toMatchObject({ enabled: false, ended: true, invitations: [] });
  });

  it('не оставляет действующих ссылок при сбое почты и отключении профиля', async () => {
    const user = await createAccount('Секретарь');
    mail.sendTo.mockResolvedValueOnce(false);
    expect((await send(user.email, [first])).status).toBe(503);
    expect((await roster()).invitations).toEqual([]);
    const token = await invite(user.email, [first]);
    expect((await accept(user.token, token)).status).toBe(200);
    const pending = await invite(user.email, [second]);
    expect((await setProfile(null)).status).toBe(204);
    expect((await setProfile(profile)).status).toBe(204);
    expect((await accept(user.token, pending)).status).toBe(404);
    expect((await assignments(user.token)).items).toEqual([]);
    expect(await roster()).toMatchObject({ invitations: [], secretaries: [] });
  });
});
