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
  venue: { number: 2 },
  redAthlete: { orgId: 'org-a', lastName: 'Иванов' },
  blueAthlete: { orgId: 'other-org', lastName: 'Закрытый' },
  redScore: 0,
  blueScore: 1,
  scoreboardRevision: 0,
  scoreActions: [] as { revision: number; kind: string; after: { redScore: number; blueScore: number } }[],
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
    const response = await snapshot('event-a', '?limit=1');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const first = await response.json();
    expect(first.items).toEqual([{
      id: 'bout-1', revision: 0, venueNumber: 2, redLastName: 'Иванов', blueLastName: null,
      redScore: 0, blueScore: 1, status: 'live', startedAt: startsAt.toISOString(), endedAt: null,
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

  it('доставляет счёт и статус в комнату турнира и восстанавливает пропущенный счёт по HTTP', async () => {
    const spectator = await connect();
    const other = await connect();
    const otherEvents = jest.fn();
    other.on('bout_score', otherEvents).on('bout_status', otherEvents);
    await expect(join(spectator, 'event-a')).resolves.toEqual({ ok: true });
    await expect(join(other, 'draft')).resolves.toEqual({ ok: false, code: 'EVENT_NOT_FOUND' });
    await expect(join(other, 'event-b')).resolves.toEqual({ ok: true });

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
