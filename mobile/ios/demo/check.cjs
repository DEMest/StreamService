const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');

const origin = 'http://127.0.0.1:3102';
const events = '/v1/public/events';
const cup = events + '/siberia-cup';
const password = process.env.LIGA_VIEWER_PASSWORD;

async function request(path, options) {
  const res = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(6000), redirect: 'error', ...options });
  assert.equal(res.status, 200, String(path));
  return res;
}

const json = async (path, options) => (await request(path, options)).json();

async function video(path, live) {
  const res = await request(path);
  const playlist = await res.text();
  assert.equal(playlist.includes('#EXT-X-ENDLIST'), !live);
  const init = playlist.match(/#EXT-X-MAP:URI="([^"]+)"/)[1];
  const parts = playlist.split('\n').filter(line => line.includes('.m4s'));
  assert.equal(parts.length, live ? 6 : 16);
  for (const [part, box] of [[init, 'moov'], [parts[0], 'moof']]) {
    const data = await (await request(new URL(part, res.url))).arrayBuffer();
    const bytes = Buffer.from(data);
    assert.ok(bytes.includes(box));
    if (box === 'moov') {
      assert.ok(bytes.includes('avc1'), 'Нет видеодорожки H.264');
      assert.ok(bytes.includes('mp4a'), 'Нет звуковой дорожки AAC');
    }
  }
  return playlist;
}

test('четыре ковра, два качества и скользящее окно эфира', async () => {
  const { venues, posterUrl } = await json(cup);
  assert.equal((await request(posterUrl)).headers.get('content-type'), 'image/jpeg');
  assert.equal(venues.length, 4);
  const urls = new Set(venues.map(v => v.hlsUrl));
  assert.equal(urls.size, venues[0].quad ? 1 : 4);
  assert.deepEqual(venues.map(v => v.quad), urls.size === 1 ? [1, 2, 3, 4] : [null, null, null, null]);
  for (const url of urls) {
    const master = await request(url);
    const variants = (await master.text()).split('\n').filter(line => line.endsWith('.m3u8'));
    assert.equal(variants.length, 2);
    for (const variant of variants) await video(new URL(variant, master.url), true);
  }
  const sample = new URL('360/index.m3u8', origin + venues[0].hlsUrl);
  const before = await video(sample, true);
  await delay(2150);
  assert.notEqual(await video(sample, true), before);
});

test('архив, моменты, поиск и история спортсмена', async () => {
  const { items: [past] } = await json(events + '?mode=archive');
  for (const path of [cup, `${events}/${past.id}`]) {
    const { items } = await json(path + '/bouts');
    const records = items.filter(b => b.recording);
    assert.equal(records.length, path === cup ? 4 : 1);
    for (const bout of records) {
      await video(bout.recording.hlsUrl, false);
      const { highlights } = await json(`${path}/bouts/${bout.id}/highlights`);
      assert.deepEqual(highlights.map(h => (Date.parse(h.startsAt) - Date.parse(bout.startedAt)) / 1000), [15, 2]);
    }
  }
  const { items } = await json(cup + '/bouts?q=Волков&venueNumber=1&school=Барс&birthYear=2011');
  assert.equal(items.length, 1);
  const profile = await json(cup + '/athletes/' + items[0].redAthlete.id);
  assert.equal(profile.bouts.items.length, 2);
  assert.equal((await request(profile.athlete.photoUrl)).headers.get('content-type'), 'image/jpeg');
});

test('лайк и подписка зрителя', { skip: !password }, async () => {
  const session = await json('/v1/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Client': 'app' },
    body: JSON.stringify({ login: 'viewer@example.org', password }),
  });
  const headers = { Authorization: 'Bearer ' + session.accessToken };
  const bouts = async () => (await json(cup + '/bouts', { headers })).items;
  const subscriptions = async () => (await json('/v1/me/event-subscriptions', { headers })).items;
  const bout = (await bouts())[0];
  const subscribed = async () => (await subscriptions()).some(e => e.id === 'siberia-cup');
  for (const [path, current] of [
    [`${cup}/bouts/${bout.id}/like`, async () => (await bouts()).find(b => b.id === bout.id).liked],
    [cup + '/subscription', subscribed],
  ]) {
    const before = await current();
    try {
      await json(path, { headers, method: before ? 'DELETE' : 'PUT' });
      assert.equal(await current(), !before);
    } finally {
      await json(path, { headers, method: before ? 'PUT' : 'DELETE' });
    }
    assert.equal(await current(), before);
  }
});

test('изменение счёта на четырёх коврах', async () => {
  const scoreboard = async () => (await json(cup + '/scoreboard')).items.filter(b => b.status === 'live');
  const before = await scoreboard();
  assert.equal(before.length, 4);
  await delay(11500);
  const after = await scoreboard();
  for (const row of before) {
    const changed = after.find(b => b.id === row.id);
    assert.ok(changed.revision > row.revision);
    assert.equal(changed.recentActions[0].kind, 'score');
  }
});

test('каталог, карта, глобальный поиск и история спортсмена', async () => {
  const { items } = await json(events + '?catalog=world');
  assert.equal(items.find(row => row.id === 'siberia-cup').catalog.liveCount, 4);
  assert.ok(items.some(row => row.catalog.marker === 'upcoming'));
  assert.ok(items.some(row => row.catalog.marker === 'finished'));
  const map = await json('/v1/public/map/events?catalog=world&bbox=81,53,85,57&zoom=10');
  assert.equal(map.points.length + map.clusters.reduce((sum, group) => sum + group.count, 0), 3);
  const hits = await json('/v1/public/search?catalog=world&q=Волков');
  const athlete = hits.athletes.find(item => item.firstName === 'Иван' && item.hasRecordings);
  assert.ok(athlete);
  const profile = await json('/v1/public/athletes/' + athlete.id);
  assert.ok(profile.bouts.items.some(item => item.id === 'final' && item.hasRecording));
});

test('две страницы спортсменов без повтора и потери участников', async () => {
  const path = '/v1/public/athletes?eventId=siberia-cup';
  const first = await json(path);
  assert.equal(first.items.length, 20);
  assert.ok(first.nextCursor);
  const last = await json(path + '&cursor=' + encodeURIComponent(first.nextCursor));
  assert.equal(last.items.length, 12);
  assert.ok(!last.nextCursor);
  const ids = [...first.items, ...last.items].map(item => item.id);
  assert.equal(new Set(ids).size, 32);
  assert.ok(last.items.some(athlete => athlete.id === 'athlete-4-3-1'));
});

test('эфир и общий архив открываются через адреса канала', async () => {
  const { items } = await json('/v1/public/streams/live');
  const { venues } = await json(cup);
  assert.equal(items.length, venues[0].quad ? 1 : 4);
  for (const stream of items) {
    const route = '/v1/public/orgs/' + stream.orgSlug + '/streams/' + stream.streamSlug;
    const source = await json(route + '/stream');
    assert.equal(source.feedMode, venues[0].quad ? 'composite' : 'single');
    assert.ok(venues.some(venue => venue.hlsUrl === source.hlsUrl));
    assert.equal((await request(stream.thumbnailUrl)).headers.get('content-type'), 'image/jpeg');
  }
  const [recording] = await json('/v1/public/broadcasts');
  assert.equal(recording.recording.status, 'ready');
  const route = '/v1/public/orgs/' + recording.orgSlug + '/streams/' + recording.streamSlug + '/broadcasts';
  const records = await json(route);
  await video(records.find(row => row.id === recording.id).hlsUrl, false);
});
