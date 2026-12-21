const { randomBytes } = require('node:crypto');
const { athleteIdentityKey } = require('../../../apps/api/src/event/athlete-identity');

const eventId = 'siberia-cup';
const archiveId = 'novosibirsk-open';
const names = ['Волков', 'Смирнов', 'Козлов', 'Белов', 'Орлов', 'Соколов', 'Морозов', 'Петров'];

async function seedTournament(db, now, mode) {
  const today = new Date(now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Novosibirsk' }));
  const yesterday = new Date(+today - 86400000);
  const start = new Date(+now - 120000);
  const previous = new Date(+start - 86400000);
  const event = {
    orgId: 'bars', sport: 'Вольная борьба', city: 'Новосибирск', regionCode: 'RU-NVS',
    lat: 55.02, lng: 82.92, discipline: 'Вольная борьба', ageGroup: 'U16',
    level: 'regional', timeZone: 'Asia/Novosibirsk', birthYearFrom: 2011, birthYearTo: 2014,
  };
  await db.event.createMany({ data: [
    { ...event, id: eventId, title: 'Кубок Сибири', startsOn: today, endsOn: today,
      posterPath: 'cup-poster', publishedAt: start, startedAt: start },
    { ...event, id: 'open-cup', title: 'Открытый межрегиональный турнир по вольной борьбе среди юношей и девушек',
      city: 'Бердск', lat: 54.76, lng: 83.1, startsOn: new Date(+today + 86400000),
      endsOn: new Date(+today + 172800000), publishedAt: start },
    { ...event, id: archiveId, title: 'Первенство Новосибирска', startsOn: yesterday, endsOn: yesterday,
      partnerText: 'Клуб «Барс»', partnerLink: 'https://example.org/', partnerLogoPath: 'club',
      publishedAt: previous, startedAt: previous, endedAt: new Date(+previous + 120000) },
  ] });

  for (let n = 1; n <= 4; n++) {
    const slug = mode === 'composite' ? 'composite' : `mat-${n}`;
    const quad = mode === 'composite' ? n : null;
    if (mode === 'single' || n === 1) {
      await db.stream.create({ data: {
        id: slug, orgId: 'bars', slug, name: mode === 'composite' ? 'Все ковры' : `Ковёр ${n}`,
        isLive: true, ingestKey: randomBytes(24).toString('hex'),
        feedMode: mode, currentBroadcastId: slug, previewImagePath: slug,
        broadcasts: { create: { id: slug, title: slug, startedAt: start } },
      } });
    }
    const venue = await db.venue.create({ data: { eventId, number: n, streamId: slug, quad } });
    for (let slot = 0; slot < 4; slot++) {
      const athlete = async side => {
        const profile = {
          firstName: ['Иван', 'Пётр'][side], lastName: names[((n - 1) * 2 + side + slot) % names.length],
          birthYear: 2011 + slot, school: ['Барс', 'Олимп'][side],
        };
        if (n === 3 && slot === 1 && side === 0) {
          profile.lastName = 'Александров-Забайкальский';
          profile.school = 'Спортивная школа олимпийского резерва';
        }
        const id = `athlete-${n}-${slot}-${side}`;
        await db.athlete.create({ data: {
          id, ...profile, orgId: 'bars', identityKey: athleteIdentityKey(profile),
          photoPath: profile.lastName === 'Волков' ? 'volkov' : null,
        } });
        return id;
      };
      const bout = {
        id: `mat-${n}-bout-${slot}`, eventId, venueId: venue.id, sequence: slot + 1,
        weightClass: n <= 2 ? 'до 57 кг' : 'до 62 кг',
        redAthleteId: await athlete(0), blueAthleteId: await athlete(1),
      };
      if (slot > 0) {
        await db.bout.create({ data: {
          ...bout, scheduledAt: new Date(+now + (slot - 1) * 180000),
          startedAt: slot === 1 ? now : null, redScore: slot === 1 ? n : 0,
        } });
        continue;
      }
      await record(db, bout, new Date(+now - 62000), slug, slug, quad);
      if (n === 1) {
        const old = await db.venue.create({ data: { eventId: archiveId, number: n } });
        await db.broadcast.create({ data: {
          id: archiveId, streamId: slug, title: 'Первенство Новосибирска',
          startedAt: previous, endedAt: new Date(+previous + 32000), previewImagePath: slug,
          recordings: { create: { status: 'ready', duration: 32, manifestPath: `${slug}/vod.m3u8` } },
        } });
        await record(db, { ...bout, id: 'final', eventId: archiveId, venueId: old.id }, previous, slug, archiveId, quad);
      }
    }
  }
}

async function record(db, bout, startedAt, slug, broadcastId, quad) {
  const endedAt = new Date(+startedAt + 32000);
  await db.bout.create({ data: {
    ...bout, scheduledAt: startedAt, startedAt, endedAt, redScore: 5, winner: 'red', scoreboardRevision: 2,
    recordings: { create: { broadcastId, startedAt, endedAt, quad, manifestPath: `${slug}/vod.m3u8` } },
    scoreActions: { create: [[1, 0, 2, 12], [2, 2, 5, 25]].map(([revision, before, after, offset]) => ({
      revision, kind: 'score', source: 'studio', createdAt: new Date(+startedAt + offset * 1000),
      before: { redScore: before, blueScore: 0 }, after: { redScore: after, blueScore: 0 },
    })) },
  } });
}

async function tick(db, studio) {
  const bouts = await db.bout.findMany({ where: { eventId, startedAt: { not: null }, endedAt: null } });
  for (const bout of bouts) {
    await studio.applyAction({ orgId: 'bars', delegated: false }, eventId, bout.id, {
      kind: 'score', revision: bout.scoreboardRevision,
      redScore: (bout.redScore + 1) % 12, blueScore: (bout.blueScore + bout.redScore % 2) % 12,
    });
  }
}

module.exports = { seedTournament, tick };
