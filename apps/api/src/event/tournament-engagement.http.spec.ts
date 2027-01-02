import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { firstValueFrom } from 'rxjs';
import { LiveEventsController } from './live-events.controller';
import type { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import { AccountSessionsService } from '../auth/account-sessions.service';
import { SessionAccessService } from '../auth/session-access.service';
import { configureApi } from '../common/api/configure-api';
import { version } from '../common/legal-version.json';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { PublicStreamsController } from '../public/public-streams.controller';
import type { LiveStreamPageDto } from '../public/live-stream.dto';
import { PublicService } from '../public/public.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { ThumbnailService } from '../thumbnail/thumbnail.service';
import { ScoreboardGateway } from './scoreboard.gateway';
import { BoutCommentsController } from './bout-comments.controller';
import { BoutCommentsService } from './bout-comments.service';
import { GlobalBoutsController, EventFeedController } from './event-feed.controller';
import { EventFeedService } from './event-feed.service';
import { EventLifecycleService } from './event-lifecycle.service';
import { TournamentEngagementController } from './tournament-engagement.controller';
import { TournamentEngagementService } from './tournament-engagement.service';
import { TournamentStartEmailService } from './tournament-start-email.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const publicEvents = '/v1/public/events';
const profileSubscriptions = '/v1/me/event-subscriptions';
const date = new Date('2026-12-10');

describePostgres('лайки, комментарии, подписки и уведомления о старте турнира', () => {
  const schema = `tournament_engagement_${randomUUID().replaceAll('-', '')}`;
  const mail = { canSendToRecipient: jest.fn(), sendTo: jest.fn() };
  let prisma: PrismaClient;
  let app: INestApplication;
  let lifecycle: EventLifecycleService;
  let worker: TournamentStartEmailService;
  let base: string;
  let orgId: string;
  let viewer: string;
  let viewerId: string;
  let secondViewer: string;
  let secondViewerId: string;
  let legacyOrganizer: string;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaClient({ datasourceUrl: url.href });
    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({ secret: 'tournament-engagement-test' })],
      controllers: [GlobalBoutsController, EventFeedController, TournamentEngagementController, PublicStreamsController, BoutCommentsController],
      providers: [
        AccountSessionsService, SessionAccessService, EventFeedService, EventLifecycleService, PublicService,
        { provide: ScoreboardGateway, useValue: { commentsChanged: jest.fn() } },
        TournamentEngagementService, TournamentStartEmailService, BoutCommentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: MailService, useValue: mail },
        { provide: ImageService, useValue: {} },
        { provide: S3Service, useValue: {} },
        { provide: ThumbnailService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    lifecycle = app.get(EventLifecycleService);
    worker = app.get(TournamentStartEmailService);
    const org = await prisma.organization.create({ data: { slug: 'org', name: 'Орг', passwordHash: 'fixture' } });
    orgId = org.id;
    legacyOrganizer = app.get(JwtService).sign({ sub: orgId, orgId, role: 'org_admin' });
    [viewerId, viewer] = await session('one@example.test');
    [secondViewerId, secondViewer] = await session('two@example.test');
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

  async function session(email: string, displayName = 'Зритель', publicProfile = false): Promise<[string, string]> {
    const account = await prisma.account.create({
      data: {
        email, displayName, publicProfile, passwordHash: 'fixture', emailVerifiedAt: date,
        consentAt: date, consentVersion: version,
      },
    });
    const tokens = await app.get(AccountSessionsService).open(account.id, account.credentialVersion);
    return [account.id, tokens.accessToken];
  }

  function request(path: string, method = 'GET', token?: string, bearer = false) {
    const headers = token ? bearer ? { Authorization: `Bearer ${token}` } : { Cookie: `access_token=${token}` } : {};
    return fetch(base + path, { method, headers });
  }

  function event(
    title: string, { startsOn = date, ...options }: {
      orgId?: string; publishedAt?: Date | null; startsOn?: Date; startedAt?: Date; endedAt?: Date;
    } = {},
  ) {
    return prisma.event.create({
      data: { title, orgId, sport: 'Борьба', level: 'local', publishedAt: date, startsOn, endsOn: startsOn, ...options },
    });
  }

  it('объединяет закладки устройств, отделяет аккаунты и скрывает названия черновиков', async () => {
    const [id, token] = await session('favorites@example.test');
    const [, guest] = await session('other-favorites@example.test');
    const cup = await event('Кубок');
    const draft = await event('Закрытый', { publishedAt: null });
    const path = '/v1/me/event-favorites';
    const change = (add: string[], remove: string[] = [], viewer = id) => fetch(base + path, {
      method: 'PUT', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ viewer, add, remove }),
    });
    expect((await request(path)).status).toBe(401);
    expect((await change(['../x'])).status).toBe(400);
    expect((await change([cup.id], [], viewerId)).status).toBe(409);
    const results = await Promise.all([change([cup.id]), change([draft.id])]);
    expect(results.map(r => r.status)).toEqual([200, 200]);
    const current = await (await change([cup.id])).json();
    expect(current.items).toHaveLength(2);
    expect(current.items).toContainEqual({ id: draft.id, title: null });
    expect((await (await change([], [draft.id])).json()).items).toEqual([{ id: cup.id, title: 'Кубок' }]);
    expect((await (await request(path, 'GET', guest)).json()).items).toEqual([]);
    const ids = Array.from({ length: 200 }, (_, i) => 't-' + i);
    expect((await change([...ids, 'overflow'])).status).toBe(400);
    const saved = await (await change(ids)).json();
    expect(saved.items.map((row: { id: string }) => row.id)).toEqual(ids);
  });

  it('показывает комментарии только под своей открытой записью и даёт удалить их только автору', async () => {
    const [, author] = await session('author@example.test', 'Непубличное имя');
    const [, rival] = await session('fan@example.test', 'Антон', true);
    const cup = await event('Финалы');
    const venue = await prisma.venue.create({ data: { eventId: cup.id, number: 1 } });
    const stream = await prisma.stream.create({ data: { orgId, slug: 'finals', ingestKey: randomUUID() } });
    const broadcast = await prisma.broadcast.create({ data: { streamId: stream.id, title: 'Финалы', startedAt: date } });
    async function record(sequence: number) {
      const endedAt = new Date(date.getTime() + 180_000);
      const bout = await prisma.bout.create({ data: {
        eventId: cup.id, venueId: venue.id, sequence, startedAt: date, endedAt,
        recordings: { create: { broadcastId: broadcast.id, startedAt: date, endedAt, manifestPath: 'clip/vod.m3u8' } },
      } });
      return `${publicEvents}/${cup.id}/bouts/${bout.id}/comments`;
    }
    const path = await record(1);
    const other = await record(2);
    const wrongCup = path.replace(cup.id, (await event('Другой турнир')).id);
    const post = (url: string, text: string, token?: string) => fetch(base + url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Cookie: `access_token=${token}` }) },
      body: JSON.stringify({ text }),
    });
    expect((await post(path, 'Текст')).status).toBe(401);
    expect((await post(path, 'Текст', legacyOrganizer)).status).toBe(403);
    expect((await post(wrongCup, 'Текст', viewer)).status).toBe(404);
    expect((await post(path, '   ', viewer)).status).toBe(400);
    expect((await post(path, 'я'.repeat(501), viewer)).status).toBe(400);
    const result = await post(path, '  Отличный бросок!  ', author);
    expect(result.status).toBe(201);
    const first = await result.json();
    expect(first).toEqual({ id: expect.any(String), createdAt: expect.any(String),
      author: 'Зритель', mine: true, text: 'Отличный бросок!' });
    await expect(request(path).then(r => r.json())).resolves.toMatchObject({ signedIn: false, items: [{ ...first, mine: false }] });
    await expect(request(other).then(r => r.json())).resolves.toMatchObject({ items: [] });
    expect((await request(wrongCup)).status).toBe(404);
    expect((await request(`${other}/${first.id}`, 'DELETE', author)).status).toBe(404);
    expect((await request(`${path}/${first.id}`, 'DELETE', rival)).status).toBe(404);
    const notify = app.get(ScoreboardGateway).commentsChanged;
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(cup.id, path.split('/').at(-2));
    await post(path, 'Ещё один', rival);
    const page = await (await request(path + '?limit=1', 'GET', author)).json();
    expect(page).toMatchObject({ signedIn: true, items: [{ text: 'Ещё один', mine: false, author: 'Антон' }] });
    expect((await request(other + '?cursor=' + page.nextCursor)).status).toBe(400);
    const invalid = { ...JSON.parse(Buffer.from(page.nextCursor, 'base64url').toString()), at: -8640000000000000 };
    expect((await request(path + '?cursor=' + Buffer.from(JSON.stringify(invalid)).toString('base64url'))).status).toBe(400);
    await expect(request(path + '?cursor=' + page.nextCursor, 'GET', author).then(r => r.json()))
      .resolves.toMatchObject({ items: [first], nextCursor: null });
    expect((await request(`${path}/${first.id}`, 'DELETE', author)).status).toBe(204);
    expect(notify).toHaveBeenCalledTimes(3);
    const paused = jest.replaceProperty(process, 'env', { ...process.env, ACCOUNT_INVITATIONS_PAUSED: 'true' });
    try {
      await expect(request(path).then(r => r.json())).resolves.toMatchObject({ items: [{ text: 'Ещё один', author: 'Зритель' }] });
    } finally { paused.restore(); }
    await prisma.organization.update({ where: { id: orgId }, data: { chatEnabled: false } });
    try {
      expect((await request(path)).status).toBe(403);
      expect((await post(path, 'Отключено', author)).status).toBe(403);
    } finally {
      await prisma.organization.update({ where: { id: orgId }, data: { chatEnabled: true } });
    }
    await prisma.stream.update({ where: { id: stream.id }, data: { isPublic: false } });
    expect((await request(path)).status).toBe(404);
    expect((await post(path, 'Закрытая запись', viewer)).status).toBe(404);
  });

  it('считает один лайк на аккаунт при параллельных запросах и отдаёт состояние карточки', async () => {
    const tournament = await event('Кубок');
    const hidden = await event('Черновик', { publishedAt: null });
    const venue = await prisma.venue.create({ data: { eventId: tournament.id, number: 1 } });
    const bout = await prisma.bout.create({ data: { eventId: tournament.id, venueId: venue.id } });
    const cards = `${publicEvents}/${tournament.id}/bouts`;
    const like = `${cards}/${bout.id}/like`;
    expect((await request(like, 'PUT')).status).toBe(401);
    expect((await request(like, 'PUT', legacyOrganizer)).status).toBe(403);
    expect((await request(`${publicEvents}/${hidden.id}/bouts/${bout.id}/like`, 'PUT', viewer)).status).toBe(404);

    const results = await Promise.all([request(like, 'PUT', viewer), request(like, 'PUT', viewer, true)]);
    for (const result of results) {
      expect(result.status).toBe(200);
      await expect(result.json()).resolves.toEqual({ liked: true, likeCount: 1 });
    }
    const other = await prisma.venue.create({ data: { eventId: hidden.id, number: 1 } });
    await prisma.bout.create({ data: { eventId: hidden.id, venueId: other.id } });
    await prisma.event.update({ where: { id: hidden.id }, data: { sport: 'Скрытый спорт' } });
    const global = '/v1/public/bouts';
    await expect(request(global + '/filters').then(r => r.json())).resolves.toEqual({
      sports: ['Борьба'], regionCodes: [], birthYears: [],
    });
    const query = '?sport=Самбо&sport=борьба&q=кубок';
    await expect(request(global + query, 'GET', viewer, true).then(r => r.json())).resolves.toMatchObject({
      items: [{ id: bout.id, eventId: tournament.id, title: tournament.title, liked: true, likeCount: 1 }],
    });
    expect((await request(global + '?birthYear=bad')).status).toBe(400);
    const live = await prisma.bout.create({ data: { eventId: tournament.id, venueId: venue.id, startedAt: date } });
    const first = await request(global + query + '&limit=1').then(r => r.json());
    expect(first.items).toMatchObject([{ id: live.id, status: 'live' }]);
    await expect(request(global + query + '&cursor=' + first.nextCursor).then(r => r.json())).resolves.toMatchObject({
      items: [{ id: bout.id, status: 'waiting' }], nextCursor: null,
    });
    await prisma.bout.delete({ where: { id: live.id } });
    await expect(request(cards, 'GET', viewer).then((response) => response.json())).resolves.toMatchObject({
      items: [{ id: bout.id, liked: true, likeCount: 1 }],
    });
    await expect(request(cards).then((response) => response.json())).resolves.toMatchObject({
      items: [{ id: bout.id, liked: false, likeCount: 1 }],
    });

    await expect(request(like, 'PUT', secondViewer).then((response) => response.json()))
      .resolves.toEqual({ liked: true, likeCount: 2 });
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(request(like, 'DELETE', viewer).then((response) => response.json()))
        .resolves.toEqual({ liked: false, likeCount: 1 });
    }
  });

  it('после закрытия турнира оставляет в общей ленте только завершённые пары и их фильтры', async () => {
    const cup = await event('Финал', { startedAt: date, endedAt: new Date(+date + 1000) });
    await prisma.event.update({ where: { id: cup.id }, data: { sport: 'Аудит' } });
    const venue = await prisma.venue.create({ data: { eventId: cup.id, number: 1 } });
    const pair = { eventId: cup.id, venueId: venue.id };
    await prisma.bout.create({ data: { ...pair, startedAt: date } });
    await prisma.bout.create({ data: pair });
    const path = '/v1/public/bouts';
    const page = () => request(path + '?sport=Аудит').then(r => r.json());
    const sports = async () => (await (await request(path + '/filters')).json()).sports;
    expect((await page()).items).toEqual([]);
    expect(await sports()).not.toContain('Аудит');
    const result = await prisma.bout.create({ data: { ...pair, startedAt: date, endedAt: new Date(+date + 500) } });
    expect((await page()).items).toMatchObject([{ id: result.id, status: 'finished' }]);
    expect(await sports()).toContain('Аудит');
  });

  it('поднимает подписки в режиме live до пагинации и показывает их в профиле владельца', async () => {
    const old = await event('Кубок раньше', { startedAt: date });
    const recent = await event('Кубок позже', { startedAt: date, startsOn: new Date('2026-12-11') });
    const hidden = await event('Кубок скрытый', { publishedAt: null, startedAt: date });
    const url = `${publicEvents}/${old.id}`;
    expect((await request(`${url}/subscription`, 'PUT')).status).toBe(401);
    expect((await request(`${publicEvents}/${hidden.id}/subscription`, 'PUT', viewer)).status).toBe(404);
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(request(`${url}/subscription`, 'PUT', viewer).then((response) => response.json()))
        .resolves.toEqual({ subscribed: true });
    }
    await expect(request(url, 'GET', viewer).then((response) => response.json()))
      .resolves.toMatchObject({ subscribed: true });
    await expect(request(url, 'GET', 'expired').then((response) => response.json()))
      .resolves.toMatchObject({ subscribed: false });
    const list = `${publicEvents}?mode=live&limit=1`;
    const first = await request(list, 'GET', viewer).then((response) => response.json());
    expect(first).toMatchObject({ items: [{ id: old.id, subscribed: true }], nextCursor: expect.any(String) });
    const next = `${list}&cursor=${encodeURIComponent(first.nextCursor)}`;
    await expect(request(next, 'GET', viewer).then((response) => response.json()))
      .resolves.toMatchObject({ items: [{ id: recent.id, subscribed: false }], nextCursor: null });
    expect((await request(next, 'GET', secondViewer)).status).toBe(400);
    await expect(request(list).then((response) => response.json()))
      .resolves.toMatchObject({ items: [{ id: recent.id, subscribed: false }] });
    await expect(request(profileSubscriptions, 'GET', viewer).then((response) => response.json()))
      .resolves.toMatchObject({ items: [{ id: old.id, subscribed: true }] });
    await expect(request(profileSubscriptions, 'GET', secondViewer).then((response) => response.json()))
      .resolves.toEqual({ items: [], nextCursor: null });
    expect((await request(`${url}/subscription`, 'DELETE', viewer)).status).toBe(200);
  });

  it('в Эфире поднимает потоки текущих подписок до пагинации без дублей общих ковров', async () => {
    const live = await event('Два ковра', { startedAt: date });
    const draft = await event('Черновик', { publishedAt: null, startedAt: date });
    const waiting = await event('Завтра');
    const foreign = await prisma.organization.create({ data: { slug: 'other', name: 'Другой клуб', passwordHash: 'fixture' } });
    const other = await event('Чужой турнир', { orgId: foreign.id, startedAt: date });
    const past = await event('Прошлый турнир', { startedAt: date, endedAt: date });
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    await prisma.stream.createMany({
      data: ids.map(id => ({
        id, orgId, slug: id, ingestKey: id, isPublic: id !== 'e', isLive: id !== 'f',
      })),
    });
    await prisma.venue.createMany({
      data: [
        { eventId: past.id, streamId: 'b', number: 1 },
        { eventId: draft.id, streamId: 'b', number: 1 },
        { eventId: waiting.id, streamId: 'a', number: 1 },
        { eventId: other.id, streamId: 'a', number: 1 },
        ...['c', 'c', 'd', 'e', 'f'].map((streamId, i) => ({ eventId: live.id, streamId, number: i + 1 })),
      ],
    });
    await prisma.tournamentSubscription.createMany({
      data: [live, past].map(({ id }) => ({ eventId: id, accountId: viewerId })),
    });
    const signals = new LiveEventsController(prisma as PrismaService);
    const snapshot = async () => {
      const row = await firstValueFrom(signals.listen());
      return (JSON.parse(String(row.data)).live as string[]).filter(id =>
        [live, past, waiting, draft, other].some(item => item.id === id));
    };
    expect(await snapshot()).toEqual([live.id]);
    // Остаются только приватный и выключенный потоки.
    await prisma.stream.updateMany({ where: { id: { in: ['c', 'd'] } }, data: { isLive: false } });
    expect(await snapshot()).toEqual([]);
    await prisma.stream.updateMany({ where: { id: { in: ['c', 'd'] } }, data: { isLive: true } });
    const list = '/v1/public/streams/live';
    const order = async (token?: string) => {
      const { items }: LiveStreamPageDto = await request(list, 'GET', token).then(r => r.json());
      const tournament = { id: live.id, title: 'Два ковра' };
      expect(Object.fromEntries(items.map(item => [item.streamSlug, item.tournaments ?? []]))).toEqual({
        a: [], b: [], c: [tournament], d: [tournament],
      });
      return items.map(item => item.streamSlug);
    };
    const overview = await app.get(PublicService).getOrgOverview('org');
    expect(overview.streams.filter(s => s.tournaments).map(s => s.streamSlug).sort()).toEqual(['c', 'd']);
    expect(await order(viewer)).toEqual(['c', 'd', 'a', 'b']);
    for (const token of [undefined, 'expired', secondViewer]) {
      expect(await order(token)).toEqual(['a', 'b', 'c', 'd']);
    }
    const first = await request(`${list}?limit=1`, 'GET', viewer, true).then(r => r.json());
    expect(first.items).toMatchObject([{ streamSlug: 'c' }]);
    const next = `${list}?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`;
    const middle = await request(next, 'GET', viewer).then(r => r.json());
    expect(middle.items).toMatchObject([{ streamSlug: 'd' }, { streamSlug: 'a' }]);
    const last = await request(`${list}?cursor=${encodeURIComponent(middle.nextCursor)}`, 'GET', viewer);
    expect(await last.json()).toMatchObject({ items: [{ streamSlug: 'b' }], nextCursor: null });
    expect((await request(next, 'GET', secondViewer)).status).toBe(400);
    expect((await request(next)).status).toBe(400);
    expect((await request(`${publicEvents}/${live.id}/subscription`, 'DELETE', viewer)).status).toBe(200);
    expect(await order(viewer)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('сохраняет уведомление атомарно со стартом и даёт двум воркерам только одну попытку отправки', async () => {
    const tournament = await event('Финал');
    const scope = { eventId: tournament.id, orgId };
    const subscribe = (token: string, method = 'PUT') =>
      request(`${publicEvents}/${tournament.id}/subscription`, method, token);
    expect((await subscribe(viewer)).status).toBe(200);
    expect((await subscribe(secondViewer)).status).toBe(200);
    await expect(prisma.$transaction(async (tx) => {
      await lifecycle.startWithBout(tx, { ...scope, startedAt: date });
      throw new Error('rollback');
    })).rejects.toThrow('rollback');
    expect(await prisma.tournamentStarted.count({ where: { eventId: tournament.id } })).toBe(0);
    expect(await prisma.tournamentStartEmail.count({ where: { eventId: tournament.id } })).toBe(0);

    await Promise.all([lifecycle.changeStatus(scope, 'start'), lifecycle.changeStatus(scope, 'start')]);
    expect(await prisma.tournamentStarted.count({ where: { eventId: tournament.id } })).toBe(1);
    expect(await prisma.tournamentStartEmail.count({ where: { eventId: tournament.id } })).toBe(2);

    mail.canSendToRecipient.mockReturnValue(false);
    await worker.deliver();
    expect(await prisma.tournamentStartEmail.count({
      where: { eventId: tournament.id, claimedAt: { not: null } },
    })).toBe(0);

    expect((await subscribe(secondViewer, 'DELETE')).status).toBe(200);
    expect((await subscribe(secondViewer)).status).toBe(200);
    mail.canSendToRecipient.mockReturnValue(true);
    mail.sendTo.mockResolvedValue(true);
    await Promise.all([worker.deliver(), worker.deliver()]);
    expect(mail.sendTo).toHaveBeenCalledTimes(1);
    expect(mail.sendTo).toHaveBeenCalledWith('one@example.test', 'Турнир начался', expect.stringContaining('Финал'));
    expect(await prisma.tournamentStartEmail.findMany({ where: { eventId: tournament.id } })).toEqual([
      { accountId: viewerId, eventId: tournament.id, claimedAt: expect.any(Date), sentAt: expect.any(Date) },
    ]);

    const failed = await event('Турнир с потерянным ответом SMTP');
    await prisma.tournamentSubscription.create({ data: { accountId: secondViewerId, eventId: failed.id } });
    await lifecycle.changeStatus({ eventId: failed.id, orgId }, 'start');
    mail.sendTo.mockResolvedValue(false);
    await worker.deliver();
    await worker.deliver();
    expect(mail.sendTo).toHaveBeenCalledTimes(2);
    expect(await prisma.tournamentStartEmail.findFirst({ where: { eventId: failed.id } })).toMatchObject({
      claimedAt: expect.any(Date), sentAt: null,
    });
  });
});
