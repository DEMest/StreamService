import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'net';
import { io, Socket } from 'socket.io-client';
import { configureApi } from '../common/api/configure-api';
import { PrismaService } from '../prisma/prisma.service';
import { ScoreboardGateway } from './scoreboard.gateway';
import { ScoreboardModule } from './scoreboard.module';

const startsAt = new Date('2026-12-10T09:00:00Z');
const baseBout = {
  id: 'bout-1',
  venueId: 'v2',
  venue: { number: 2 },
  redAthlete: { id: 'red', orgId: 'org-a', lastName: 'Иванов' },
  blueAthlete: { id: 'private', orgId: 'other-org', lastName: 'Закрытый' },
  redScore: 0,
  blueScore: 1,
  redWarnings: 0,
  blueWarnings: 0,
  leader: null as string | null,
  winner: null as string | null,
  victoryMethod: null as string | null,
  scoreboardRevision: 0,
  scoreActions: [] as { revision: number; kind: string; after: Record<string, unknown> }[],
  startedAt: startsAt,
  endedAt: null as Date | null,
};

describe('Табло турнира по HTTP и Socket.IO', () => {
  let app: INestApplication;
  let url: string;
  let gateway: ScoreboardGateway;
  let row: typeof baseBout;
  let eventAActive: boolean;
  const clients: Socket[] = [];
  const publicEvent = { publishedAt: { not: null }, org: { isActive: true } };
  const prisma = {
    event: {
      findFirst: jest.fn(({ where, select }) => {
        expect(where).toEqual({ id: where.id, ...publicEvent });
        if (where.id !== 'event-b' && !(where.id === 'event-a' && eventAActive)) return null;
        if (!select.bouts) return { id: where.id };
        const { take, where: boutWhere } = select.bouts;
        expect(boutWhere.venue).toEqual({ eventId: where.id });
        return {
          orgId: 'org-a',
          bouts: [row, { ...row, id: 'bout-2', startedAt: null }]
            .filter(({ id }) => !boutWhere.id || id > boutWhere.id.gt)
            .slice(0, take),
        };
      }),
    },
    bout: {
      findFirst: jest.fn(({ where }) => {
        expect(where.event).toEqual(publicEvent);
        expect(where.venue).toEqual({ eventId: where.eventId });
        return where.eventId === 'event-a' && where.id === row.id && eventAActive
          ? { ...row, event: { orgId: 'org-a' } }
          : null;
      }),
    },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [ScoreboardModule] })
      .useMocker((token) => token === PrismaService ? prisma : undefined)
      .compile();
    gateway = module.get(ScoreboardGateway);
    app = module.createNestApplication();
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    row = { ...baseBout };
    eventAActive = true;
  });
  afterEach(() => clients.splice(0).forEach((client) => client.disconnect()));
  afterAll(() => app?.close());

  function snapshot(eventId: string, query = '') {
    return fetch(`${url}/v1/public/events/${eventId}/scoreboard${query}`);
  }

  async function connect() {
    const client = io(`${url}/scoreboard`, { transports: ['websocket'], reconnection: false });
    clients.push(client);
    await new Promise<void>((resolve, reject) => {
      client.once('connect', resolve);
      client.once('connect_error', reject);
    });
    return client;
  }

  function join(client: Socket, eventId: string) {
    return client.timeout(2000).emitWithAck('join', { eventId });
  }

  function receive(client: Socket, event: string) {
    return new Promise<unknown>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Не получено событие ${event} за 2 с`)), 2000);
      client.once(event, (data) => {
        clearTimeout(timeout);
        resolve(data);
      });
    });
  }

  it('возвращает компактный снимок порциями и скрывает черновики и чужих спортсменов', async () => {
    Object.assign(row, { quickStart: false, redLabel: 'Скрытый', blueLabel: 'Скрытый' });
    const response = await snapshot('event-a', '?limit=1');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const first = await response.json();
    expect(first.items).toEqual([{
      id: 'bout-1', revision: 0, venueId: 'v2', venueNumber: 2, redLastName: 'Иванов', blueLastName: null,
      redAthleteId: 'red', blueAthleteId: null,
      redScore: 0, blueScore: 1, status: 'live', startedAt: startsAt.toISOString(), endedAt: null,
      redWarnings: 0, blueWarnings: 0, leader: null, winner: null, victoryMethod: null,
      recentActions: [],
    }]);
    const next = `?limit=1&cursor=${encodeURIComponent(first.nextCursor)}`;
    expect(await (await snapshot('event-a', next)).json()).toMatchObject({
      items: [{ id: 'bout-2', status: 'waiting' }], nextCursor: null,
    });
    expect((await snapshot('event-b', next)).status).toBe(400);
    const draft = await snapshot('draft');
    expect(draft.status).toBe(404);
    expect(await draft.json()).toMatchObject({ code: 'EVENT_NOT_FOUND' });
  });

  it('передаёт начало быстрой схватки и уточнение подписи без ссылок на спортсменов', async () => {
    const spectator = await connect();
    await join(spectator, 'event-a');
    Object.assign(row, {
      quickStart: true, redAthlete: null, blueAthlete: null, redLabel: '№17', blueLabel: null,
    });
    const [start] = await Promise.all([
      receive(spectator, 'bout_status'),
      gateway.publishBoutUpdate('event-a', row.id, 'bout_status'),
    ]);
    expect(start).toMatchObject({
      status: 'live', redAthleteId: null, blueAthleteId: null, redLastName: '№17', blueLastName: null,
    });

    Object.assign(row, { scoreboardRevision: 1, blueLabel: 'Петров' });
    const [update] = await Promise.all([
      receive(spectator, 'bout_score'),
      gateway.publishBoutUpdate('event-a', row.id, 'bout_score'),
    ]);
    const [current] = (await (await snapshot('event-a')).json()).items;
    expect(current).toMatchObject({
      revision: 1, redAthleteId: null, blueAthleteId: null, redLastName: '№17', blueLastName: 'Петров',
    });
    expect(update).toEqual({ eventId: 'event-a', ...current });
  });

  it('передаёт в снимке и обоих событиях одинаковый результат без служебных данных пульта', async () => {
    const spectator = await connect();
    await join(spectator, 'event-a');
    const score = { redScore: 3, blueScore: 3, redWarnings: 1, blueWarnings: 2, leader: 'blue' };
    Object.assign(row, score, {
      scoreboardRevision: 8, leaderReason: 'private', accountId: 'private',
      scoreActions: [
        { revision: 8, kind: 'leader', after: { ...score, reason: 'private' } },
        { revision: 7, kind: 'score', after: { ...score, reason: 'private' } },
      ],
    });
    const [update] = await Promise.all([
      receive(spectator, 'bout_score'),
      gateway.publishBoutUpdate('event-a', row.id, 'bout_score'),
    ]);
    const [live] = (await (await snapshot('event-a')).json()).items;
    expect(live).toMatchObject({
      ...score, venueId: 'v2', revision: 8, status: 'live', winner: null, victoryMethod: null,
      recentActions: [{ revision: 7, kind: 'score', redScore: 3, blueScore: 3 }],
    });
    expect(update).toEqual({ eventId: 'event-a', ...live });
    expect(JSON.stringify(live)).not.toContain('private');

    row.winner = 'red';
    row.victoryMethod = 'fall';
    row.endedAt = new Date('2026-12-10T09:03:00Z');
    row.scoreboardRevision++;
    const [result] = await Promise.all([
      receive(spectator, 'bout_status'),
      gateway.publishBoutUpdate('event-a', row.id, 'bout_status'),
    ]);
    const [finished] = (await (await snapshot('event-a')).json()).items;
    expect(finished).toMatchObject({ revision: 9, status: 'finished', winner: 'red', victoryMethod: 'fall' });
    expect(result).toEqual({ eventId: 'event-a', ...finished });
    expect(JSON.stringify(finished)).not.toContain('private');
  });

  it('после исправления показывает действующий итог без прежнего результата и причины правки', async () => {
    Object.assign(row, {
      scoreboardRevision: 3, redScore: 2, winner: 'red', victoryMethod: 'points',
      endedAt: new Date('2026-12-10T09:03:00Z'),
      scoreActions: [
        { revision: 3, kind: 'correct', after: { redScore: 2, blueScore: 1, reason: 'private' } },
        { revision: 2, kind: 'finish', after: { redScore: 0, blueScore: 1 } },
      ],
    });
    const [finished] = (await (await snapshot('event-a')).json()).items;
    expect(finished).toMatchObject({
      revision: 3, redScore: 2, blueScore: 1, winner: 'red', victoryMethod: 'points', recentActions: [],
    });
    expect(JSON.stringify(finished)).not.toContain('private');

    Object.assign(row, { quickStart: true, redAthlete: null, redLabel: 'Орлов', scoreboardRevision: 4 });
    row.scoreActions.unshift({ revision: 4, kind: 'participants', after: { redScore: 2, blueScore: 1 } });
    const [renamed] = (await (await snapshot('event-a')).json()).items;
    expect(renamed).toMatchObject({ revision: 4, redLastName: 'Орлов', recentActions: [] });
  });

  it('доставляет счёт и статус в комнату турнира и восстанавливает пропущенный счёт по HTTP', async () => {
    const spectator = await connect();
    const other = await connect();
    const otherEvents = jest.fn();
    other.on('comments_changed', otherEvents).on('bout_score', otherEvents).on('bout_status', otherEvents);
    await expect(join(spectator, 'event-a')).resolves.toEqual({ ok: true });
    await expect(join(other, 'draft')).resolves.toEqual({ ok: false, code: 'EVENT_NOT_FOUND' });
    await expect(join(other, 'event-b')).resolves.toEqual({ ok: true });

    const changed = receive(spectator, 'comments_changed');
    gateway.commentsChanged('event-a', row.id);
    await expect(changed).resolves.toEqual({ eventId: 'event-a', boutId: row.id });

    row.redScore = 2;
    row.scoreboardRevision = 1;
    row.scoreActions = [
      { revision: 2, kind: 'score', after: { redScore: 4, blueScore: 1 } },
      { revision: 1, kind: 'score', after: { redScore: 2, blueScore: 1 } },
    ];
    await expect(Promise.all([
      receive(spectator, 'bout_score'),
      gateway.publishBoutUpdate('event-a', row.id, 'bout_score'),
    ])).resolves.toMatchObject([{
      eventId: 'event-a', id: 'bout-1', revision: 1, redScore: 2,
      recentActions: [{ revision: 1, kind: 'score', redScore: 2, blueScore: 1 }],
    }, undefined]);
    spectator.disconnect();

    row.redScore = 4;
    row.scoreboardRevision = 2;
    await gateway.publishBoutUpdate('event-a', row.id, 'bout_score');
    const reconnected = await connect();
    await expect(join(reconnected, 'event-a')).resolves.toEqual({ ok: true });
    expect(await (await snapshot('event-a')).json()).toMatchObject({
      items: [{
        revision: 2,
        redScore: 4,
        recentActions: [
          { revision: 2, kind: 'score', redScore: 4, blueScore: 1 },
          { revision: 1, kind: 'score', redScore: 2, blueScore: 1 },
        ],
      }, {}],
    });

    row.endedAt = new Date('2026-12-10T09:03:00Z');
    row.scoreboardRevision = 3;
    await expect(Promise.all([
      receive(reconnected, 'bout_status'),
      gateway.publishBoutUpdate('event-a', row.id, 'bout_status'),
    ])).resolves.toMatchObject([
      { eventId: 'event-a', revision: 3, status: 'finished', endedAt: row.endedAt.toISOString() },
      undefined,
    ]);
    expect(otherEvents).not.toHaveBeenCalled();
  });

  it('прекращает отправку и закрывает снимок и подписку при отключении организации', async () => {
    const spectator = await connect();
    await expect(join(spectator, 'event-a')).resolves.toEqual({ ok: true });
    const onScore = jest.fn();
    spectator.on('bout_score', onScore);

    eventAActive = false;
    await gateway.publishBoutUpdate('event-a', row.id, 'bout_score');
    const response = await snapshot('event-a');
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'EVENT_NOT_FOUND' });
    await expect(join(spectator, 'event-a')).resolves.toEqual({ ok: false, code: 'EVENT_NOT_FOUND' });
    expect(onScore).not.toHaveBeenCalled();
  });
});
