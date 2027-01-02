const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { io } = require('socket.io-client');

const base = 'http://127.0.0.1:3101';
const eventId = 'android-player-demo';
const path = '/v1/public/events/' + eventId;

async function get(path) {
  const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(6000) });
  assert.equal(response.status, 200, String(path));
  return response;
}

async function segment(playlist) {
  const response = await get(playlist);
  const text = await response.text();
  const part = text.split('\n').find(line => line.endsWith('.ts') || line.includes('.ts?'));
  assert.ok(part);
  const data = await (await get(new URL(part, response.url))).arrayBuffer();
  assert.ok(data.byteLength > 188);
  assert.equal(new Uint8Array(data)[0], 0x47);
  return text;
}

test('четыре ковра, переключение качества, обновление HLS и архивы', async () => {
  const { venues } = await (await get(path)).json();
  assert.equal(venues.length, 4);
  const urls = new Set(venues.map(v => v.hlsUrl));
  const { mode } = require('../../node_modules/.cache/player-demo/run.json');
  assert.equal(urls.size, mode === 'composite' ? 1 : 4);
  assert.deepEqual(venues.map(v => v.quad), mode === 'composite' ? [1, 2, 3, 4] : [null, null, null, null]);
  for (const url of urls) {
    const master = await (await get(url)).text();
    const variants = master.split('\n').filter(line => line.endsWith('.m3u8'));
    assert.equal(variants.length, 2);
    for (const variant of variants) {
      const text = await segment(new URL(variant, base + url));
      assert.ok(!text.includes('#EXT-X-ENDLIST'));
    }
  }
  const sample = new URL('360/index.m3u8', base + venues[0].hlsUrl);
  const before = await segment(sample);
  await delay(2150);
  assert.notEqual(await segment(sample), before);
  const { items } = await (await get(path + '/bouts?limit=100')).json();
  const archives = items.filter(b => b.recording);
  assert.equal(archives.length, 4);
  for (const bout of archives) {
    assert.match(await segment(bout.recording.hlsUrl), /#EXT-X-ENDLIST/);
    const { highlights } = await (await get(path + '/bouts/' + bout.id + '/highlights')).json();
    assert.equal(highlights.length, 2);
  }
});

test('таймер и изменение счёта через Socket.IO', async () => {
  const socket = io(base + '/scoreboard', { transports: ['websocket'] });
  try {
    await socket.timeout(4000).emitWithAck('join', { eventId });
    const row = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Нет обновлений табло')), 15000);
      socket.once('bout_score', data => { clearTimeout(timer); resolve(data); });
    });
    assert.equal(row.eventId, eventId);
    assert.ok(row.clock.running && row.clock.remainingMs > 0);
    assert.ok(row.revision > 0);
  } finally { socket.disconnect(); }
});

test('афиша, расписание и записи турнира', async () => {
  const page = await (await get('/v1/public/events?catalog=world&broadcast=1&q=Android')).json();
  assert.ok(page.items.some(item => item.id === eventId && item.catalog.marker === 'broadcasting'));
  const detail = await (await get(path + '?catalog=world')).json();
  assert.equal(detail.catalog.liveCount, 4);
  assert.equal(detail.catalog.recordingCount, 4);
  const schedule = await (await get(path + '/bouts?section=schedule&venueNumber=2')).json();
  assert.ok(schedule.items.length && schedule.items.every(row => row.venueNumber === 2));
  const archive = await (await get(path + '/bouts?section=recordings')).json();
  assert.equal(archive.items.filter(row => row.recording?.hlsUrl).length, 4);
});
