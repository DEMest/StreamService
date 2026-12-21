import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import { AccountSessionsService } from '../auth/account-sessions.service';
import { configureApi } from '../common/api/configure-api';
import { version } from '../common/legal-version.json';
import { MailService } from '../notify/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { PublicStreamsController } from '../public/public-streams.controller';
import { PublicService } from '../public/public.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { ThumbnailService } from '../thumbnail/thumbnail.service';
import { EventFeedController } from './event-feed.controller';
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

describePostgres('лайки, подписки и уведомления о старте турнира', () => {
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
      controllers: [EventFeedController, TournamentEngagementController, PublicStreamsController],
      providers: [
        AccountSessionsService, EventFeedService, EventLifecycleService, PublicService,
        TournamentEngagementService, TournamentStartEmailService,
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

  async function session(email: string): Promise<[string, string]> {
    const account = await prisma.account.create({
      data: {
        email, displayName: 'Зритель', passwordHash: 'fixture', emailVerifiedAt: date,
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
    title: string, { startsOn = date, ...timing }: { publishedAt?: Date | null; startsOn?: Date; startedAt?: Date } = {},
  ) {
    return prisma.event.create({
      data: { title, orgId, sport: 'Борьба', level: 'local', publishedAt: date, startsOn, endsOn: startsOn, ...timing },
    });
  }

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
    const past = await event('Прошлый турнир', { startedAt: date });
    await prisma.event.update({ where: { id: past.id }, data: { endedAt: date } });
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    await prisma.stream.createMany({
      data: ids.map(id => ({
        id, orgId, slug: id, ingestKey: id, isPublic: id !== 'e', isLive: id !== 'f',
      })),
    });
    await prisma.venue.createMany({
      data: [
        { eventId: past.id, streamId: 'b', number: 1 },
        ...['c', 'c', 'd', 'e', 'f'].map((streamId, i) => ({ eventId: live.id, streamId, number: i + 1 })),
      ],
    });
    await prisma.tournamentSubscription.createMany({
      data: [live, past].map(({ id }) => ({ eventId: id, accountId: viewerId })),
    });
    const list = '/v1/public/streams/live';
    const order = async (token?: string) => {
      const { items } = await request(list, 'GET', token).then(r => r.json());
      return items.map((item: { streamSlug: string }) => item.streamSlug);
    };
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
