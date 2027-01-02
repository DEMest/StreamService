import { S3Service } from '../storage/s3.service';
import { encodeCursor } from '../common/api/cursor';
import { PrismaService } from '../prisma/prisma.service';
import { ImageService } from '../storage/image.service';
import { ThumbnailService } from '../thumbnail/thumbnail.service';
import { EventFeedService } from './event-feed.service';

const publicStream = {
  orgId: 'org', org: { slug: 'club' }, slug: 'main', isLive: true, isPublic: true,
  feedMode: 'composite', previewImagePath: null,
};

const event = {
  id: 'event', orgId: 'org', title: 'Тестовый турнир', sport: 'Борьба', level: 'local',
  birthYearFrom: null, birthYearTo: null, city: null, address: null, regionCode: null, timeZone: null,
  startsOn: new Date('2026-12-02'), endsOn: new Date('2026-12-03'),
  startedAt: new Date('2026-12-02T04:00:00Z'), endedAt: null,
  posterPath: 'private-s3-key', bouts: [],
};

const venue = { id: 'v1', number: 1, name: null, quad: 2, stream: publicStream };

describe('публичная лента турниров', () => {
  const prisma = {
    event: { findFirst: jest.fn(), findMany: jest.fn() },
    venue: { findFirst: jest.fn() },
    athlete: { findFirst: jest.fn() },
  };
  const db = { event: prisma.event, athlete: prisma.athlete, bout: { findMany: jest.fn() }, $queryRaw: jest.fn() };
  const transaction = { ...prisma, $transaction: (run: (tx: typeof db) => unknown) => run(db) };
  const images = { serve: jest.fn() };
  const thumbnails = { getSnapshot: jest.fn() };
  const service = new EventFeedService(
    transaction as unknown as PrismaService, images as unknown as ImageService,
    thumbnails as unknown as ThumbnailService, {} as S3Service,
  );

  beforeEach(() => jest.resetAllMocks());

  it('показывает указанный угол победителя только после завершения', async () => {
    const card = { venue, event, startedAt: null, endedAt: new Date(), recordings: [], scoreboardRevision: 0,
      scoreActions: [], _count: { likes: 0 } };
    const bouts = [
      { ...card, id: 'a', winner: 'blue' },
      { ...card, id: 'b', winner: null },
      { ...card, id: 'c', winner: 'red', endedAt: null },
    ];
    db.$queryRaw.mockResolvedValueOnce(bouts.map(({ id }) => ({ id, tier: 2, stamp: 10 })));
    db.bout.findMany.mockResolvedValueOnce(bouts);
    const page = await service.globalBouts({ limit: 3 });
    expect(page.items.map(item => item.winner)).toEqual(['blue', null, null]);
  });

  it('собирает общую ленту в порядке запроса, сохраняет лайки и границу страницы', async () => {
    const athlete = { id: 'red', orgId: event.orgId, firstName: 'Иван', lastName: 'Орлов', birthYear: 2010 };
    const rows = ['live', 'waiting', 'archive'].map((id, tier) => ({ id, tier, stamp: 10 }));
    const card = { venue, event, startedAt: null, endedAt: null, recordings: [], scoreboardRevision: 0,
      scoreActions: [], _count: { likes: 1 }, likes: [{ accountId: 'viewer' }] };
    db.$queryRaw.mockResolvedValueOnce(rows).mockResolvedValueOnce([]);
    db.bout.findMany.mockResolvedValueOnce([
      { ...card, id: 'waiting', blueAthlete: athlete }, { ...card, id: 'live', startedAt: new Date(), redAthlete: athlete },
    ]);
    const filters = { limit: 2, sport: ['Борьба', 'Самбо'], birthYear: ['2010'], regionCode: ['RU-NVS'], q: 'Орлов' };
    const page = await service.globalBouts(filters, 'viewer');
    expect(page.items).toMatchObject([
      { id: 'live', eventId: event.id, title: event.title, liked: true, redAthlete: { lastName: 'Орлов', birthYear: null } },
      { id: 'waiting', sport: event.sport, status: 'waiting', blueAthlete: { birthYear: null } },
    ]);
    expect(db.$queryRaw.mock.calls[0][0].values).toEqual(expect.arrayContaining(['Самбо', 'Борьба', 2010, 'RU-NVS', 'Орлов']));
    await service.globalBouts({ ...filters, cursor: page.nextCursor! });
    expect(db.$queryRaw.mock.calls[1][0].values).toContain('waiting');
    await expect(service.globalBouts({ limit: 2, cursor: 'bad' })).rejects.toMatchObject({ status: 400 });
  });

  it('показывает в ленте и на ковре один и тот же счёт без журнала исправлений', async () => {
    const result = {
      id: 'bout1', venueId: venue.id, redScore: 3, blueScore: 3, redWarnings: 2, blueWarnings: 1,
      leader: 'blue', winner: null, victoryMethod: null,
    };
    const live = {
      ...result, startedAt: event.startedAt, endedAt: null, venue, scoreboardRevision: 8,
      recordings: [], _count: { likes: 0 }, leaderReason: 'private',
      scoreActions: [{ revision: 8, kind: 'score', after: { ...result, reason: 'private' } }],
    };
    prisma.event.findFirst.mockResolvedValue({ ...event, venues: [venue], bouts: [live] });
    db.$queryRaw.mockResolvedValue([{ revision: 'a'.repeat(32), rows: [{ id: live.id }] }]);
    db.bout.findMany.mockResolvedValue([live]);

    const detail = await service.getEvent(event.id);
    const { items: [card] } = await service.listBouts(event.id, { limit: 1 });
    expect(detail.venues[0].liveBout).toMatchObject({ ...result, revision: 8, status: 'live' });
    expect(card).toMatchObject(detail.venues[0].liveBout!);
    expect(JSON.stringify([detail, card])).not.toContain('private');
  });

  it('отдаёт подписи быстрой схватки в ленте и на ковре без фиктивных спортсменов', async () => {
    const live = {
      id: 'quick', venueId: venue.id, venue, quickStart: true, redLabel: null, blueLabel: '№17',
      redAthlete: null, blueAthlete: null, redScore: 0, blueScore: 0,
      startedAt: event.startedAt, endedAt: null, scoreboardRevision: 1, scoreActions: [],
      recordings: [], _count: { likes: 0 },
    };
    prisma.event.findFirst.mockResolvedValue({ ...event, venues: [venue], bouts: [live] });
    db.$queryRaw.mockResolvedValue([{ revision: 'a'.repeat(32), rows: [{ id: live.id }] }]);
    db.bout.findMany.mockResolvedValue([live]);

    const detail = await service.getEvent(event.id);
    const { items: [card] } = await service.listBouts(event.id, { limit: 1 });
    expect(detail.venues[0].liveBout).toMatchObject({
      status: 'live', redAthlete: null, blueAthlete: null, redLabel: null, blueLabel: '№17',
    });
    expect(card).toMatchObject(detail.venues[0].liveBout!);
    expect(db.bout.findMany.mock.calls[0][0].select).toMatchObject({
      quickStart: true, redLabel: true, blueLabel: true,
    });
  });

  it('в карточке спортсмена собирает схватки из его турниров и ограничивает курсор профилем', async () => {
    const athlete = { id: 'a', orgId: 'org', firstName: 'Иван', lastName: 'Орлов', school: 'Север', photoPath: 'key' };
    db.event.findFirst.mockResolvedValue(event);
    db.athlete.findFirst.mockResolvedValue(athlete);
    db.$queryRaw.mockResolvedValueOnce([{ id: 'b1' }, { id: 'b2' }]).mockResolvedValueOnce([{ id: 'b2' }]);
    const firstBout = {
      id: 'b1', event: { ...event, id: 'other-event' }, venue, redAthlete: athlete,
      blueAthlete: { ...athlete, orgId: 'other' }, startedAt: null, endedAt: null, scheduledAt: null,
    };
    db.bout.findMany.mockResolvedValueOnce([firstBout]).mockResolvedValueOnce([{ ...firstBout, id: 'b2' }]);

    const first = await service.getAthleteProfile('event', 'a', { limit: 1 });
    expect(first.athlete.photoUrl).toBe('/api/v1/public/events/event/athletes/a/photo');
    expect(first.bouts.items).toMatchObject([{
      id: 'b1', eventId: 'other-event', redAthlete: { photoUrl: '/api/v1/public/events/other-event/athletes/a/photo' },
      blueAthlete: null, status: 'waiting',
    }]);
    expect(db.athlete.findFirst.mock.calls[0][0].where).toEqual({
      id: 'a', orgId: 'org', OR: [
        { redBouts: { some: { eventId: 'event', venue: { eventId: 'event' } } } },
        { blueBouts: { some: { eventId: 'event', venue: { eventId: 'event' } } } },
      ],
    });
    const query = { limit: 1, cursor: first.bouts.nextCursor! };
    await expect(service.getAthleteProfile('event', 'other', query)).rejects.toMatchObject({ status: 400 });
    await expect(service.getAthleteProfile('other-event', 'a', query)).rejects.toMatchObject({ status: 400 });
    await expect(service.getAthleteProfile('event', 'a', query)).resolves.toMatchObject({
      bouts: { items: [{ id: 'b2' }], nextCursor: null },
    });
  });

  it('скрывает профиль при закрытом турнире или отсутствии участника в его схватках', async () => {
    db.event.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(event);
    db.athlete.findFirst.mockResolvedValue(null);
    await expect(service.getAthleteProfile('draft', 'a', { limit: 20 })).rejects.toMatchObject({ status: 404 });
    await expect(service.getAthleteProfile('event', 'a', { limit: 20 })).rejects.toMatchObject({ status: 404 });
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('сохраняет порядок порции и отдаёт календарные даты без ключа хранилища', async () => {
    const next = { ...event, id: 'next', posterPath: null, venues: [] };
    db.$queryRaw.mockResolvedValue([{ ...event, subscribed: false }, { ...next, subscribed: false }]);
    prisma.event.findMany.mockResolvedValue([next, { ...event, venues: [] }]);

    const page = await service.listEvents({ limit: 2 });
    expect(page.items).toMatchObject([
      { id: 'event', startsOn: '2026-12-02', endsOn: '2026-12-03', posterUrl: '/api/v1/public/events/event/poster' },
      { id: 'next', posterUrl: null },
    ]);
    expect(page.items[0]).not.toHaveProperty('posterPath');
  });

  it('отмечает на афише только доступную зрителю трансляцию и не раскрывает данные потока', async () => {
    const streams = [publicStream, { ...publicStream, isPublic: false }, { ...publicStream, orgId: 'other' },
      { ...publicStream, isLive: false }];
    const events = streams.map((stream, i) => ({ ...event, id: 'event' + i, venues: [{ ...venue, stream }] }));
    db.$queryRaw.mockResolvedValue(events);
    prisma.event.findMany.mockResolvedValue(events);
    const page = await service.listEvents({ limit: 5 });
    expect(page.items.map(item => !!item.hasLiveVideo)).toEqual([true, false, false, false]);
    for (const card of page.items) expect(card.venues[0]).not.toHaveProperty('stream');
  });

  it('скрывает видео и стоп-кадр закрытого или чужого потока, сохраняя ковёр', async () => {
    prisma.event.findFirst.mockResolvedValue({
      ...event,
      venues: [
        venue,
        { ...venue, id: 'v2', number: 2, stream: { ...publicStream, isPublic: false, previewKey: 'secret' } },
        { ...venue, id: 'v3', number: 3, stream: { ...publicStream, orgId: 'other' } },
        { ...venue, id: 'v4', number: 4, stream: null },
        { ...venue, id: 'v5', number: 5, stream: { ...publicStream, feedMode: 'single', slug: '' } },
      ],
    });
    const card = await service.getEvent('event');
    expect(card.venues).toMatchObject([
      {
        number: 1, hlsUrl: expect.stringContaining('/api/v1/public/orgs/club/streams/main/live/hls/master.m3u8'),
        thumbnailUrl: '/api/v1/public/events/event/venues/v1/thumbnail', quad: 2,
      },
      { number: 2, hlsUrl: null, thumbnailUrl: null, quad: null },
      { number: 3, hlsUrl: null, thumbnailUrl: null, quad: null },
      { number: 4, hlsUrl: null, thumbnailUrl: null, quad: null },
      { number: 5, hlsUrl: '/api/v1/public/orgs/club/live/hls/master.m3u8', quad: null },
    ]);
    expect(JSON.stringify(card)).not.toContain('secret');
  });

  it('отдаёт текущее видео только идущему турниру, даже когда два турнира используют один поток', async () => {
    const ended = { ...event, id: 'ended', endedAt: new Date('2026-12-02T06:00:00Z') };
    const position = { id: 'bout1', group: 2, timeKey: 0, sequenceKey: 1, venueNumber: 1 };
    prisma.event.findFirst.mockResolvedValueOnce({ ...ended, venues: [venue] })
      .mockResolvedValueOnce({ ...event, venues: [venue] })
      .mockResolvedValueOnce(ended)
      .mockResolvedValueOnce(event);
    db.$queryRaw.mockResolvedValue([{ revision: 'a'.repeat(32), rows: [position] }]);
    db.bout.findMany.mockResolvedValue([{
      id: position.id, startedAt: null, endedAt: null, venue, scoreboardRevision: 7, recordings: [], _count: { likes: 0 },
      scoreActions: [{ revision: 7, kind: 'score', after: { redScore: 2, blueScore: 1 } }],
    }]);
    prisma.venue.findFirst.mockResolvedValueOnce({ ...venue, event: ended })
      .mockResolvedValueOnce({ ...venue, event });
    thumbnails.getSnapshot.mockResolvedValue(Buffer.from('current'));

    const oldCard = await service.getEvent(ended.id);
    expect(oldCard.isLive).toBe(false);
    expect(oldCard.venues).toMatchObject([{ hlsUrl: null, thumbnailUrl: null }]);
    const currentCard = await service.getEvent(event.id);
    expect(currentCard.isLive).toBe(true);
    expect(currentCard.venues).toMatchObject([{ hlsUrl: expect.any(String), thumbnailUrl: expect.any(String) }]);

    await expect(service.listBouts(ended.id, { limit: 1 })).resolves.toMatchObject({
      items: [{ hlsUrl: null, thumbnailUrl: null }],
    });
    await expect(service.listBouts(event.id, { limit: 1 })).resolves.toMatchObject({
      items: [{
        hlsUrl: currentCard.venues[0].hlsUrl, thumbnailUrl: currentCard.venues[0].thumbnailUrl,
        revision: 7, recentActions: [{ revision: 7, kind: 'score', redScore: 2, blueScore: 1 }],
      }],
    });

    await expect(service.getVenueThumbnail(ended.id, venue.id)).rejects.toMatchObject({ status: 404 });
    expect(thumbnails.getSnapshot).not.toHaveBeenCalled();
    await expect(service.getVenueThumbnail(event.id, venue.id)).resolves.toEqual(Buffer.from('current'));
  });

  it('требует обновить ленту даже если по устаревшей позиции больше нет строк', async () => {
    prisma.event.findFirst.mockResolvedValue(event);
    db.$queryRaw.mockResolvedValue([{ revision: 'a'.repeat(32), rows: [] }]);
    const cursor = encodeCursor({
      eventId: event.id, asOf: Date.now(), revision: 'b'.repeat(32),
      id: 'bout1', group: 2, timeKey: 0, sequenceKey: 1, venueNumber: 1,
    });
    await expect(service.listBouts(event.id, { limit: 1, cursor })).rejects.toMatchObject({
      status: 409, response: { code: 'BOUT_FEED_CHANGED' },
    });
    expect(db.bout.findMany).not.toHaveBeenCalled();
  });

  it('проверяет видимость турнира до выборки ленты, фильтров и подсказок', async () => {
    prisma.event.findFirst.mockResolvedValue(null);
    await expect(service.listBouts('hidden', { limit: 1, q: 'Орлов' })).rejects.toMatchObject({ status: 404 });
    await expect(service.getBoutFilterOptions('hidden')).rejects.toMatchObject({ status: 404 });
    await expect(service.suggestBoutAthletes('hidden', { q: 'Орлов' })).rejects.toMatchObject({ status: 404 });
    expect(prisma.event.findFirst).toHaveBeenLastCalledWith({
      where: { id: 'hidden', org: { isActive: true }, publishedAt: { not: null } },
      select: { orgId: true },
    });
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('запрашивает полный кадр и подставляет загруженное превью, если кадр ещё недоступен', async () => {
    prisma.venue.findFirst.mockResolvedValue({
      ...venue, event, stream: { ...publicStream, previewImagePath: 'preview' },
    });
    thumbnails.getSnapshot.mockResolvedValue(null);
    images.serve.mockResolvedValue(Buffer.from('preview'));
    await expect(service.getVenueThumbnail('event', 'v1')).resolves.toEqual(Buffer.from('preview'));
    expect(thumbnails.getSnapshot).toHaveBeenCalledWith('club/main', 'full', 'club/main:full');
    expect(images.serve).toHaveBeenCalledWith('preview');
  });

  it('при прямом запросе заново проверяет доступ к стоп-кадру', async () => {
    prisma.venue.findFirst.mockResolvedValue({
      ...venue, event, stream: { ...publicStream, isPublic: false },
    });
    await expect(service.getVenueThumbnail('event', 'v1')).rejects.toMatchObject({ status: 404 });
    expect(thumbnails.getSnapshot).not.toHaveBeenCalled();
    expect(images.serve).not.toHaveBeenCalled();
  });
});
