import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { PrismaService } from '../prisma/prisma.service';
import { EventLifecycleService } from './event-lifecycle.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const day = new Date('2026-12-10T00:00:00Z');
const midnight = new Date('2026-12-11T00:00:00Z');

describePostgres('Завершение турнира с пультом секретаря', () => {
  const schema = 'event_lifecycle_' + randomUUID().replaceAll('-', '');
  let prisma: PrismaService;
  let lifecycle: EventLifecycleService;
  let orgId: string;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('schema', schema);
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url.href },
    });
    prisma = new PrismaService({ datasourceUrl: url.href });
    lifecycle = new EventLifecycleService(prisma);
    const org = await prisma.organization.create({
      data: { name: 'Орг', slug: 'org', passwordHash: 'fixture', secretaryUntil: day },
    });
    orgId = org.id;
  });

  afterAll(async () => {
    if (prisma) {
      try {
        await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await prisma.$disconnect();
      }
    }
  });

  async function create(startedAt: Date | null = day, secretaryStartedAt: Date | null = day) {
    const event = await prisma.event.create({
      data: {
        orgId, title: 'Турнир', sport: 'Борьба', level: 'local', startsOn: day, endsOn: day,
        publishedAt: day, startedAt, secretaryProfile: 'greco-roman-v1', secretaryStartedAt,
        venues: { create: { number: 1 } },
      },
      include: { venues: true },
    });
    return { eventId: event.id, venueId: event.venues[0].id };
  }

  const event = (id: string) => prisma.event.findUniqueOrThrow({ where: { id } });

  it('ждёт последнюю схватку на всех коврах даже без видео и с истёкшей подпиской', async () => {
    const { eventId, venueId } = await create();
    const scope = { eventId, orgId };
    const other = await prisma.venue.create({ data: { eventId, number: 2 } });
    await prisma.bout.createMany({
      data: [{ eventId, venueId, startedAt: day }, { eventId, venueId: other.id, startedAt: day }],
    });
    await prisma.bout.updateMany({ where: { eventId, venueId }, data: { endedAt: day } });
    await expect(lifecycle.changeStatus(scope, 'finish')).rejects.toMatchObject({
      response: { statusCode: 409, code: 'EVENT_BOUT_LIVE' },
    });
    await lifecycle.finishExpired(midnight);
    expect((await event(eventId)).endedAt).toBeNull();
    await prisma.bout.updateMany({ where: { eventId, venueId: other.id }, data: { endedAt: midnight } });
    const result = await lifecycle.changeStatus(scope, 'finish');
    expect(result.endedAt).toBeInstanceOf(Date);
    expect(await lifecycle.changeStatus(scope, 'finish')).toEqual(result);
  });

  it('сохраняет прежнее завершение без модуля и закрывает не начавшиеся турниры по расписанию', async () => {
    const [notStarted, legacy] = await Promise.all([create(null, null), create(day, null)]);
    await prisma.event.update({ where: { id: legacy.eventId }, data: { secretaryProfile: null } });
    await prisma.bout.create({ data: { ...legacy, startedAt: day } });
    await expect(lifecycle.changeStatus({ orgId, eventId: notStarted.eventId }, 'finish')).rejects.toMatchObject({
      response: { code: 'EVENT_NOT_STARTED' },
    });
    const result = await lifecycle.changeStatus({ orgId, eventId: legacy.eventId }, 'finish');
    expect(result.endedAt).toBeInstanceOf(Date);
    await lifecycle.finishExpired(midnight);
    expect(await event(notStarted.eventId)).toMatchObject({ startedAt: null, endedAt: midnight });
  });

  it.each([
    { which: 'первой', first: true },
    { which: 'следующей', first: false },
  ])('откладывает автозавершение при одновременном старте $which пары', async ({ first }) => {
    const pair = await create(day, first ? null : day);
    let close: Promise<void>;
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${pair.eventId} AND "orgId" = ${orgId} FOR NO KEY UPDATE`;
      if (first) await tx.event.update({ where: { id: pair.eventId, orgId }, data: { secretaryStartedAt: day } });
      await tx.bout.create({ data: { ...pair, startedAt: day } });
      close = lifecycle.finishExpired(midnight);
      // Дожидаемся реального пересечения транзакций, не угадывая задержку до вызова UPDATE.
      const deadline = Date.now() + 2_000;
      while (Date.now() < deadline) {
        const [row] = await tx.$queryRaw<{ waiting: boolean }[]>`
          SELECT EXISTS (SELECT FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid)))
            AS waiting
        `;
        if (row.waiting) return;
        await delay(10);
      }
      throw new Error('Автозавершение не дождалось блокировки турнира');
    });
    await close;
    expect((await event(pair.eventId)).endedAt).toBeNull();
    await prisma.bout.updateMany({ where: pair, data: { endedAt: midnight } });
    await lifecycle.finishExpired(midnight);
    expect((await event(pair.eventId)).endedAt).toEqual(midnight);
  });
});
