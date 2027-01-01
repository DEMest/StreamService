import { randomBytes } from 'node:crypto';
import { hash } from 'bcrypt';
import { PrismaClient } from '@prisma/client';
import { athleteIdentityKey } from '../../src/event/athlete-identity';
import { StudioScoreboardService } from '../../src/org/studio-scoreboard.service';
import { version } from '../../src/common/legal-version.json';
import { archive, eventId, org, Source } from './media';

const names = ['Волков', 'Смирнов', 'Козлов', 'Белов', 'Орлов', 'Соколов', 'Морозов', 'Петров'];
const random = () => randomBytes(24).toString('hex');

export async function seed(db: PrismaClient, composite: boolean, password: string) {
  const now = new Date();
  const day = new Date(now.toISOString().slice(0, 10));
  await db.account.create({ data: {
    email: 'viewer@example.org', displayName: 'Зритель стенда', passwordHash: await hash(password, 10),
    emailVerifiedAt: now, consentAt: now, consentVersion: version, contextSelected: true,
  } });
  await db.organization.create({ data: {
    id: org, slug: org, name: 'Тест плеера', passwordHash: await hash(random(), 10),
  } });
  await db.event.create({ data: {
    id: eventId, orgId: org, title: 'Тестирование Android — Liga Live', sport: 'Вольная борьба',
    city: 'Новосибирск', regionCode: 'RU-NVS', level: 'local', timeZone: 'UTC',
    startsOn: day, endsOn: day, publishedAt: now, startedAt: new Date(+now - 120000),
  } });
  const archives = new Map<string, Source>();
  for (let n = 1; n <= 4; n++) {
    const source = composite ? 'composite' : String(n) as Source;
    const slug = composite ? 'composite' : 'mat-' + n;
    const quad = composite ? n : null;
    if (!composite || n === 1) {
      await db.stream.create({ data: {
        id: slug, orgId: org, slug, name: slug, isLive: true, ingestKey: random(),
        feedMode: composite ? 'composite' : 'single', currentBroadcastId: slug,
        broadcasts: { create: { id: slug, title: slug, startedAt: new Date(+now - 120000) } },
      } });
    }
    const venue = await db.venue.create({ data: { eventId, number: n, streamId: slug, quad } });
    for (let slot = 0; slot < 4; slot++) {
      const athlete = async (side: number) => {
        const profile = {
          firstName: ['Иван', 'Пётр'][side], lastName: names[((n - 1) * 2 + side + slot) % names.length],
          birthYear: 2011 + slot, school: ['Барс', 'Олимп'][side],
        };
        return db.athlete.create({ data: { ...profile, orgId: org, identityKey: athleteIdentityKey(profile) } });
      };
      const finished = slot === 0;
      const start = new Date(+now - 62000);
      const end = new Date(+start + 32000);
      const id = `mat-${n}-bout-${slot}`;
      const live = slot === 1;
      await db.bout.create({ data: {
        id, eventId, venueId: venue.id, sequence: slot + 1, weightClass: 'до 57 кг',
        redAthleteId: (await athlete(0)).id, blueAthleteId: (await athlete(1)).id,
        startedAt: finished ? start : live ? now : null, endedAt: finished ? end : null,
        clockStartedAt: live ? now : null, scheduledAt: new Date(+now + (slot - 1) * 180000),
        redScore: finished ? 5 : live ? n : 0, winner: finished ? 'red' : null,
      } });
      if (!finished) continue;
      const prefix = archive(id, end);
      archives.set(prefix, source);
      await db.boutRecording.create({ data: {
        boutId: id, broadcastId: slug, startedAt: start, endedAt: end, quad, manifestPath: prefix + '/vod.m3u8',
      } });
      for (const [revision, before, after, offset] of [[1, 0, 2, 12], [2, 2, 5, 25]]) {
        await db.boutScoreAction.create({ data: {
          boutId: id, revision, kind: 'score', source: 'studio', createdAt: new Date(+start + offset * 1000),
          before: { redScore: before, blueScore: 0 }, after: { redScore: after, blueScore: 0 },
        } });
      }
    }
  }
  return archives;
}

export async function tick(db: PrismaClient, studio: StudioScoreboardService) {
  const bouts = await db.bout.findMany({ where: { eventId, startedAt: { not: null }, endedAt: null } });
  for (const bout of bouts) {
    const apply = (kind: 'nextPeriod' | 'resumeClock' | 'score', revision = bout.scoreboardRevision) =>
      studio.applyAction({ orgId: org, delegated: false }, eventId, bout.id, { kind, revision, ...(kind === 'score' && {
        redScore: (bout.redScore + 1) % 12, blueScore: (bout.blueScore + bout.redScore % 2) % 12,
      }) });
    if (bout.clockStartedAt && Date.now() - +bout.clockStartedAt >= bout.remainingMs) {
      const next = await apply('nextPeriod');
      await apply('resumeClock', next.revision);
    } else await apply('score');
  }
}
