import 'reflect-metadata';
import { Prisma, PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { MediamtxService } from '../mediamtx/mediamtx.service';
import { ImageService } from '../storage/image.service';
import { S3Service } from '../storage/s3.service';
import { athleteIdentityKey } from './athlete-identity';

const ORG_ID = 'demo-tournament-org-132';
const ORG_SLUG = 'demo-tournament';
const EVENT_ID = 'demo-tournament-132';
const TITLE = '[Тест] Показательный турнир';
const TIME_ZONE = 'Asia/Novosibirsk';
const MEDIA_PREFIX = 'images/demo-tournament-132';
const streams = [
  { slug: 'mat-1', name: 'Тестовый ковёр 1', feedMode: 'single' },
  { slug: 'composite', name: 'Тестовый композит ковров 2 и 3', feedMode: 'composite' },
];
const venues = [
  { number: 1, stream: 'mat-1', quad: null },
  { number: 2, stream: 'composite', quad: 1 },
  { number: 3, stream: 'composite', quad: 2 },
  { number: 4, stream: null, quad: null },
];

const surnames = ['Иванов', 'Петров', 'Соколов', 'Лебедев', 'Козлов', 'Волков', 'Морозов', 'Орлов', 'Никитин', 'Смирнов'];
const athletes = surnames.flatMap((lastName, index) => ['Алексей', 'Дмитрий'].map((firstName, corner) => {
  const id = `${EVENT_ID}-athlete-${index * 2 + corner + 1}`;
  const person = { firstName, lastName, birthYear: 2011 + index % 3, school: `Тестовая школа ${corner + 1}` };
  return {
    ...person, id, orgId: ORG_ID, identityKey: athleteIdentityKey(person),
    photoPath: corner === 0 ? `${MEDIA_PREFIX}/${id}.jpg` : null,
  };
}));

function avatar(index: number): Buffer {
  const colors = ['#385a88', '#46654d', '#754c78', '#795238'];
  return Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">
      <rect width="160" height="160" fill="${colors[index % colors.length]}"/>
      <circle cx="80" cy="58" r="28" fill="#edf2f7"/>
      <path d="M25 154A55 55 0 0 1 135 154Z" fill="#edf2f7"/>
    </svg>
  `);
}

function calendarDate(now: Date): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return new Date(Date.UTC(Number(fields.year), Number(fields.month) - 1, Number(fields.day)));
}

async function provisionStreams(prisma: PrismaClient) {
  const org = await prisma.organization.findUnique({ where: { slug: ORG_SLUG } });
  if (org && (org.id !== ORG_ID || !org.isActive)) {
    throw new Error(`Организация ${ORG_SLUG} занята или отключена`);
  }
  if (!org) {
    await prisma.organization.upsert({
      where: { id: ORG_ID, slug: ORG_SLUG },
      update: {},
      create: {
        id: ORG_ID, slug: ORG_SLUG, name: '[Тест] Организация для показов',
        passwordHash: await bcrypt.hash(randomBytes(32).toString('base64url'), 10),
      },
    });
  }

  const media = new MediamtxService();
  const ids = new Map<string, string>();
  for (const stream of streams) {
    const row = await prisma.stream.upsert({
      where: { orgId_slug: { orgId: ORG_ID, slug: stream.slug } },
      update: {},
      create: { ...stream, orgId: ORG_ID, ingestKey: randomBytes(18).toString('base64url') },
    });
    if (!row.isPublic || row.feedMode !== stream.feedMode || row.recordingEnabled) {
      throw new Error(`У тестового потока ${row.slug} изменены публикация, тип кадра или запись`);
    }
    await media.ensureStreamPath(ORG_SLUG, row.slug, row.ingestKey, row.recordingEnabled);
    ids.set(row.slug, row.id);
  }
  return ids;
}

async function publish(prisma: PrismaClient) {
  const streamIds = await provisionStreams(prisma);
  const images = new ImageService(new S3Service());
  for (const [index, athlete] of athletes.entries()) {
    if (athlete.photoPath) await images.upload(athlete.photoPath, avatar(index / 2), 160, 160);
  }

  const now = new Date();
  const day = calendarDate(now);
  const minutesFromNow = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

  await prisma.$transaction(async (db) => {
    const data = {
      title: TITLE, sport: 'Спортивная борьба', level: 'local', city: 'Новосибирск',
      timeZone: TIME_ZONE, startsOn: day, endsOn: day,
      lat: 55.0308, lng: 82.9204,
      birthYearFrom: 2011, birthYearTo: 2013, regionCode: 'RU-NVS',
      publishedAt: now, startedAt: minutesFromNow(-15), endedAt: null,
    };
    await db.event.upsert({
      where: { id: EVENT_ID, orgId: ORG_ID },
      create: { ...data, id: EVENT_ID, orgId: ORG_ID },
      update: data,
    });

    const venueIds: string[] = [];
    for (const { number, stream, quad } of venues) {
      const data = { name: `Ковёр ${number}`, streamId: stream ? streamIds.get(stream)! : null, quad };
      const venue = await db.venue.upsert({
        where: { eventId_number: { eventId: EVENT_ID, number } },
        create: { ...data, eventId: EVENT_ID, number },
        update: data,
      });
      venueIds.push(venue.id);
    }

    const athleteIds: string[] = [];
    for (const athlete of athletes) {
      const { id, orgId, identityKey, ...profile } = athlete;
      const row = await db.athlete.upsert({
        where: { orgId_identityKey: { orgId, identityKey } },
        create: athlete,
        update: profile,
      });
      athleteIds.push(row.id);
    }

    for (let index = 0; index < 10; index++) {
      const live = index < 4;
      const finished = index === 4;
      const data = {
        eventId: EVENT_ID, venueId: venueIds[index % venues.length],
        redAthleteId: athleteIds[index * 2], blueAthleteId: athleteIds[index * 2 + 1],
        sequence: Math.floor(index / venues.length) + 1, weightClass: index % 2 === 0 ? '35 кг' : '38 кг',
        scheduledAt: minutesFromNow(live ? -3 : finished ? -8 : (index - 4) * 5),
        startedAt: live ? minutesFromNow(-3) : finished ? minutesFromNow(-8) : null,
        endedAt: finished ? minutesFromNow(-5) : null,
        redScore: finished ? 6 : live ? 2 : 0, blueScore: finished ? 1 : 0,
        winner: finished ? 'red' : null,
      };
      const id = `${EVENT_ID}-bout-${index + 1}`;
      await db.bout.upsert({ where: { id, eventId: EVENT_ID }, create: { id, ...data }, update: data });
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
  console.log(`Опубликован ${TITLE} (${EVENT_ID}).`);
}

async function main() {
  const action = process.argv[2];
  if (!['publish', 'hide', 'delete', 'keys'].includes(action) || process.argv.length !== 3) {
    throw new Error('Использование: demo-tournament <publish|hide|delete|keys>');
  }

  const prisma = new PrismaClient();
  try {
    const where = { id: EVENT_ID, orgId: ORG_ID };
    switch (action) {
      case 'publish':
        await publish(prisma);
        break;
      case 'hide':
        await prisma.event.updateMany({ where, data: { publishedAt: null } });
        console.log(`Турнир ${EVENT_ID} скрыт.`);
        break;
      case 'delete':
        await prisma.event.deleteMany({ where });
        console.log(`Турнир ${EVENT_ID} и его расписание удалены.`);
        break;
      case 'keys': {
        const rows = await prisma.stream.findMany({
          where: { orgId: ORG_ID, slug: { in: streams.map(({ slug }) => slug) } },
          select: { slug: true, ingestKey: true },
          orderBy: { slug: 'asc' },
        });
        if (rows.length !== streams.length) throw new Error('Сначала выполните publish');
        for (const { slug, ingestKey } of rows) console.log(`${slug}=${ingestKey}`);
        break;
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
