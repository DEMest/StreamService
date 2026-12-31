// Проверяет запущенный одноразовый стенд. Меняем только ковёр D.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const api = 'http://127.0.0.1:3810';
const web = 'http://127.0.0.1:3811';
const simulator = 'http://127.0.0.1:17891';
const studio = web + '/api/v1/org/events/demo-uww/bridge';
const board = web + '/api/v1/public/events/demo-uww/scoreboard/current';

async function read(url, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200, url);
  return response.json();
}

async function until(label, probe) {
  for (let i = 0; i < 50; i++) {
    if (await probe()) return;
    await sleep(350);
  }
  assert.fail(label);
}

const bridge = await read('http://127.0.0.1:17890/status');
assert.ok(bridge.demo && bridge.connected && bridge.arenaOnline);
const session = await fetch(api + '/studio', { method: 'POST', headers: { Origin: api }, redirect: 'manual' });
assert.equal(session.status, 303);
const cookie = session.headers.getSetCookie().map(s => s.split(';')[0]).join('; ');
assert.ok(cookie);
const mat = async () => (await read(studio, { cookie })).venues.find(v => v.matId === 'D');
const live = async () => (await read(board)).items.find(v => v.venueNumber === 4 && v.status === 'live');
const initial = await mat();
assert.equal(initial.source, 'uww');
const ready = await read(board);
assert.equal(new Set(ready.timing.filter(point => point.boutId).map(point => point.venueId)).size, 4);
assert.equal(await live(), undefined, 'Проверьте на свежем стенде до запуска часов ковра D');
assert.equal((await fetch(studio)).status, 401);

async function command(op, value) {
  const res = await fetch(simulator + '/command', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: simulator },
    body: JSON.stringify({ matId: 'D', op, value, corner: 1 }),
  });
  assert.equal(res.status, 200, op);
}

async function source(venue, target, status = 200, origin = web) {
  const res = await fetch(studio + '/venue', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, cookie },
    body: JSON.stringify({
      venueId: venue.id, matId: venue.matId, assignmentVersion: venue.assignmentVersion,
      delayMs: venue.delayMs, overlay: venue.overlay, source: target,
    }),
  });
  assert.equal(res.status, status, target);
}

await command('clock');
await until('Старт по часам', async () => (await live())?.redScore === 0);
await command('clock');
await until('Пауза', async () => (await mat()).preview?.clock?.running === false);
await source(initial, 'manual', 403, 'https://other.invalid');
await source(initial, 'manual');
await source(initial, 'uww', 409);
await command('points', 2);
await until('Предпросмотр', async () => (await mat()).preview?.redScore === 2);
assert.equal((await live()).redScore, 0);
await source(await mat(), 'uww');
await until('Публикация', async () => (await live()).redScore === 2);
const revision = (await live()).revision;
await command('double');
await command('reverse');
await command('time', 94);
await until('Официальные часы', async () => (await mat()).preview?.clock?.remainingMs === 94000);
assert.equal((await live()).revision, revision);
await command('reverse');
await command('time', 180);
await command('points', -1);
await command('points', -1);
await until('Коррекция судьёй', async () => (await live()).redScore === 0);
console.log('Четыре ковра, защита Студии, ручной ввод, предпросмотр, публикация, дубли, порядок углов и коррекция — успешно.');
