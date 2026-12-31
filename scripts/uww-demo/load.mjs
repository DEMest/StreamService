// После сборки API. Создаёт отдельную схему только в локальном TEST_DATABASE_URL.
import { createRequire } from 'node:module';
import { execFileSync, fork } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const load = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const flushes = 4;
const batchInterval = 1000;

async function viewers(count, origin) {
  const { io } = load('socket.io-client');
  const clients = [];
  let received = 0;
  let bytes = 0;
  for (let i = 0; i < count; i += 50) {
    await Promise.all(Array.from({ length: Math.min(50, count - i) }, async () => {
      const client = io(origin + '/scoreboard', { transports: ['websocket'], reconnection: false, forceNew: true });
      clients.push(client);
      await once(client, 'connect');
      client.io.engine.on('packet', ({ type, data }) => {
        if (type !== 'message' || !data.startsWith('2/scoreboard,')) return;
        bytes += 1 + Buffer.byteLength(data);
        received++;
      });
    }));
  }
  process.send('connected');
  for (;;) {
    const [request] = await once(process, 'message');
    if (!request) break;
    const { eventId } = request;
    for (let i = 0; i < count; i += 50) {
      await Promise.all(clients.slice(i, i + 50).map(async client => {
        const ack = await client.timeout(15000).emitWithAck('join', { eventId, compact: true });
        assert.equal(ack.ok, true);
      }));
    }
    received = bytes = 0;
    process.send('ready');
    await once(process, 'message');
    const expected = flushes * count;
    for (let i = 0; received < expected && i < 1000; i++) await sleep(10);
    process.send({ received, expected, bytes });
  }
  clients.forEach(s => s.disconnect());
  process.disconnect();
}

async function run(db, origin, count, mats, queries, worker) {
  const token = randomBytes(32).toString('hex');
  const slug = 'bench-' + randomBytes(8).toString('hex');
  const numbers = Array.from({ length: mats }, (_, i) => i + 1);
  const event = await db.event.create({
    data: {
      title: 'Кубок', sport: 'Борьба', level: 'local', publishedAt: new Date(),
      org: { create: { slug, name: slug, passwordHash: 'fixture' } },
      venues: { create: numbers.map(number => ({ number, scoreSource: 'uww', arenaMatId: String(number) })) },
      bridge: { create: { arenaEventId: 'bench', importVersion: 1, tokenHash: createHash('sha256').update(token).digest('hex') } },
    },
  });
  async function post(path, body) {
    const res = await fetch(origin + '/v1/bridge/' + path, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200);
    const result = await res.json();
    if (result.errors) assert.deepEqual(result.errors, {});
    return result;
  }
  const { sessionId } = await post('session', {});
  const fights = numbers.map(number => ({
    number, matId: String(number), sequence: 1, id: 'fight' + number, weightClass: '74 кг', stage: 'Тур 1', discipline: 'FS',
    red: { firstName: 'Иван', lastName: 'Первый', countryCode: 'RUS' },
    blue: { firstName: 'Лев', lastName: 'Второй', countryCode: 'KAZ' },
  }));
  function send(sequence) {
    return post('sync', {
      arenaEventId: 'bench', arenaOnline: true, sessionId, sequence, fights: sequence === 1 ? fights : undefined,
      states: fights.map(({ id, matId }) => ({
        matId, fightId: id, assignmentVersion: 0, capturedAt: Date.now(), period: 1,
        redScore: sequence - 1, redWarnings: 0, blueScore: 0, blueWarnings: 0,
        clock: { remainingMs: 180000 - sequence * 1000, running: true, mode: 'countdown' },
      })),
    });
  }
  await send(1);
  worker.send({ eventId: event.id });
  assert.equal(await message(worker), 'ready');
  const before = process.cpuUsage();
  const start = performance.now();
  const q = queries();
  let peak = process.memoryUsage.rss();
  const latency = [];
  for (let i = 0; i < flushes; i++) {
    const at = performance.now();
    await send(2 + i);
    latency.push(Math.round(performance.now() - at));
    await sleep(Math.max(0, batchInterval - (performance.now() - at)));
    peak = Math.max(peak, process.memoryUsage.rss());
  }
  const result = message(worker);
  worker.send('stats');
  const { received, expected, bytes } = await result;
  const cpu = process.cpuUsage(before);
  const elapsed = (performance.now() - start) / 1000;
  const sql = queries() - q;
  const points = await db.timingPoint.count({ where: { venue: { eventId: event.id } } });
  const actions = await db.boutScoreAction.count({ where: { bout: { eventId: event.id } } });
  const snapshot = await fetch(origin + '/v1/public/events/' + event.id + '/scoreboard/current');
  const snapshotBytes = (await snapshot.arrayBuffer()).byteLength;
  console.log(JSON.stringify({
    mats, count, received, expected, cpuPercent: +((cpu.user + cpu.system) / 1e4 / elapsed).toFixed(1),
    rssMiB: Math.round(peak / 1048576), bytes, sql, points, actions, snapshotBytes, latency,
  }));
  assert.equal(received, expected);
}

function message(worker) {
  return new Promise((resolve, reject) => {
    const onMessage = value => { worker.off('exit', onExit); resolve(value); };
    const onExit = () => { worker.off('message', onMessage); reject(new Error('Генератор отключился')); };
    worker.once('message', onMessage);
    worker.once('exit', onExit);
  });
}

async function benchmark() {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && !url.search);
  const schema = 'bench_' + randomBytes(8).toString('hex');
  url.searchParams.set('schema', schema);
  execFileSync(process.execPath, [load.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url.href }, cwd: fileURLToPath(new URL('../../apps/api/', import.meta.url)),
  });
  const { PrismaClient } = load('@prisma/client');
  const db = new PrismaClient({ datasourceUrl: url.href, log: [{ emit: 'event', level: 'query' }] });
  let queries = 0;
  db.$on('query', () => queries++);
  const { Test } = load('@nestjs/testing');
  const { configureApi } = load('./dist/common/api/configure-api');
  const { ScoreboardModule } = load('./dist/event/scoreboard.module');
  const { EventLifecycleService } = load('./dist/event/event-lifecycle.service');
  const { BridgeService } = load('./dist/bridge/bridge.service');
  const { BridgeController } = load('./dist/bridge/bridge.controller');
  const { PrismaService } = load('./dist/prisma/prisma.service');
  const moduleRef = await Test.createTestingModule({
    imports: [ScoreboardModule], controllers: [BridgeController], providers: [BridgeService, EventLifecycleService],
  }).useMocker(token => token === PrismaService ? db : undefined).compile();
  const app = moduleRef.createNestApplication();
  try {
    configureApi(app);
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    console.log('baseline MiB', Math.round(process.memoryUsage.rss() / 1048576));
    for (const count of process.argv.includes('--large') ? [10000] : [100, 1000]) {
      const worker = fork(fileURLToPath(import.meta.url), ['viewers', count, origin], { env: { PATH: process.env.PATH } });
      try {
        assert.equal(await message(worker), 'connected');
        for (const mats of [1, 4, 8]) await run(db, origin, count, mats, () => queries, worker);
        worker.send(null);
        await once(worker, 'exit');
      } finally {
        if (worker.exitCode === null) worker.kill();
      }
    }
  } finally {
    await app.close();
    await db.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    await db.$disconnect();
  }
}

if (process.argv[2] === 'viewers') {
  await viewers(+process.argv[3], process.argv[4]);
} else {
  await benchmark();
}
