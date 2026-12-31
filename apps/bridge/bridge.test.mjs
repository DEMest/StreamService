import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createSocket } from 'node:dgram';
import { createServer } from 'node:http';
import { Arena, schedule, arenaOrigin } from './arena.mjs';
import { Board, parsePacket, methodOf } from './protocol.mjs';
import { Link, shouldSend } from './sync.mjs';

const packet = (...lines) => Buffer.from(lines.join('\r\n') + '\r\n');
const mat = { name: 'A', id: 'm1' };
const fight = {
  sportEventId: 'demo', id: 'f1', matName: 'A', fightNumber: 124, displayOrder: 1,
  athlete1Color: '#ba0000', athlete2Color: '#0000aa',
  fighter1FamilyName: 'Лесной', fighter1GivenName: 'Артём', fighter1Id: 'red-1',
  fighter2FamilyName: 'Речной', fighter2GivenName: 'Мирон', fighter2Id: 'blue-2',
};
const event = schedule('demo', [mat], { fights: [fight, { ...fight, id: 'f2', fightNumber: 125 }] });
const match = 'mch;124;Final;FS 74;A;#ba0000;#ffffff;#0000aa;#ffffff;f1;Seniors;2;180;cntDown;category;demo;Кубок;;';
const names = 'at1;А.Лесной;Артём Лесной;RUS;at2;М.Речной;Мирон Речной;KAZ';
const score = 'sc1;4;sc2;2';
const initial = packet(match, names, score, 'prd;1', 'clk;1:59;start');

async function serve(t, handle) {
  const server = createServer(handle).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

test('Протокол 2k23.1 · варианты, разделители и валидация целой датаграммы', () => {
  const all = ['hel;', 'mat;1;192.168.0.1;V1.2', 'pre;', 'rdy;FightReady', match, names, 'lg1;0;lg2;0',
    'ref;Test;RUS;ju1;Judge;KAZ', 'sc1;1sc2;2', 'avt;2', 'ij0;1:00', 'ij1;1:02;show', 'ac2;23;reset',
    'ch1;', 'ch2;1;0', 'ch1;-1', 'ovr;1:23;corr', 'brk;0;stopEnd', 'bye;'];
  assert.equal(parsePacket(packet(...all)).length, all.length);
  for (const bad of ['sc1;2', 'sc1;-1;sc2;5', 'sc1;NaN;sc2;5', 'ct1;100;ct2;0', 'ch1;0;1', 'clk;1:60',
    'prd;0', 'clk;1:23;reset', 'bye;abc', 'mch;1;2', 'hel;\n', 'sc2;1', 'junk;1']) {
    assert.throws(() => parsePacket(packet(score, bad)), bad);
  }
  assert.throws(() => parsePacket(Buffer.from(score)));
  assert.throws(() => parsePacket(Buffer.alloc(9000)));
  assert.throws(() => parsePacket(Buffer.from([0xff, 13, 10])));
});

test('Исправление судьи, предупреждения, остановка периода, перерыв и победитель', () => {
  const board = new Board(mat);
  const read = (...lines) => board.receive(packet(...lines), event)?.state;
  assert.equal(read(score), undefined);
  const first = board.receive(initial, event, 1000);
  assert.equal(shouldSend(first, board.receive(initial, event, 1010)), false);
  assert.equal(shouldSend(first, board.receive(packet('clk;1:58'), event, 2000)), false);
  assert.equal(shouldSend(first, board.receive(packet('clk;1:58;corr'), event, 2000)), true);
  assert.equal(read('clk;1:59'), undefined);
  assert.equal(read('clk;1:52;stop').clock.running, false);
  const s = read('sc1;3;sc2;2', 'ct1;1;ct2;0', 'avt;1', 'ij2;2:00;show', 'ac1;29;show', 'ch2;1');
  assert.equal(s.redScore, 3);
  assert.equal(s.redWarnings, 1);
  assert.equal(s.advantage, 'red');
  assert.equal(s.blueInjury, '2:00');
  assert.equal(s.redActivity, '29');
  assert.equal(s.blueChallenge, true);
  assert.equal(read('clk;0:00;stopEnd').winner, undefined);
  assert.equal(read('brk;29').break, true);
  assert.equal(read('prd;2', 'clk;3:00;start').break, false);
  const last = read('wmh;А.Лесной;5-0VFA');
  assert.equal(last.winner, 'red');
  assert.equal(last.redScore, 3);
  assert.equal(last.victoryMethod, 'fall');
  assert.equal(methodOf('4-1VSU1'), 'technical');
});

test('Матч и цвета сверяются независимо от порядка спортсменов Arena и UDP', () => {
  const board = new Board(mat);
  const reverse = match.replace('#ba0000;#ffffff;#0000aa', '#0000aa;#ffffff;#ba0000').replace('cntDown', 'cntUp');
  const other = 'at1;М.Речной;Мирон Речной;KAZ;at2;А.Лесной;Артём Лесной;RUS';
  const s = board.receive(packet(reverse, other, score, 'clk;0:01;start'), event).state;
  assert.equal(s.redScore, 2);
  assert.equal(s.blueScore, 4);
  assert.equal(s.clock.mode, 'countup');
  for (const m of [match.replace('demo', 'alien'), match.replace(';A;', ';B;'), match.replace('#0000aa', '#ba0000'), reverse]) {
    assert.equal(board.receive(packet(m, names, score), event), undefined);
  }
  const f = { ...fight, athlete1Color: '#0000aa', athlete2Color: '#ba0000', isCompleted: true,
    winnerFighter: 'red-1', technicalPoints: { 'red-1': 9, 'blue-2': 4 }, fighter1RankingPoint: 3 };
  const entry = schedule('demo', [mat], { fights: [f] }).fights.get('f1');
  assert.equal(entry.red.lastName, 'Речной');
  assert.equal(entry.result.winner, 'blue');
  assert.equal(entry.result.blueScore, 9);
  assert.equal(schedule('demo', [mat], { fights: [{ ...f, athlete2Color: 'unknown' }] }).skipped, 1);
});

test('После смены пары старые пакеты не переносят состояние и не возвращают старую пару', () => {
  const board = new Board(mat);
  board.receive(initial, event);
  const next = match.replace(';124;', ';125;').replace(';f1;', ';f2;');
  assert.equal(board.receive(packet(next, score), event), undefined);
  const s = board.receive(packet(names, 'sc1;0;sc2;0'), event).state;
  assert.equal(s.clock, undefined);
  assert.equal(s.redScore, 0);
  assert.equal(board.receive(initial, event), undefined);
  board.receive(packet('bye;'), event);
  assert.equal(board.receive(packet(score), event), undefined);
});

test('Настоящие UDP-датаграммы одновременно для четырёх независимых слушателей', async t => {
  const sender = createSocket('udp4');
  t.after(() => sender.close());
  await Promise.all([0, 1, 2, 3].map(async n => {
    const receiver = createSocket('udp4');
    receiver.bind(0, '127.0.0.1');
    t.after(() => receiver.close());
    await once(receiver, 'listening');
    const data = once(receiver, 'message', { signal: AbortSignal.timeout(2000) });
    sender.send(packet(match, names, 'sc1;' + n + ';sc2;0'), receiver.address().port, '127.0.0.1');
    const [buffer, from] = await data;
    assert.equal(from.address, '127.0.0.1');
    assert.equal(new Board(mat).receive(buffer, event).state.redScore, n);
  }));
});

test('REST Arena · OAuth, получение расписания, истёкший токен, запрет внешнего адреса', async t => {
  let tokens = 0;
  let reads = 0;
  const url = await serve(t, async (req, res) => {
    if (req.url === '/oauth/v2/token') {
      let body = '';
      for await (const chunk of req) body += chunk;
      assert.equal(req.method, 'POST');
      assert.equal(new URLSearchParams(body).get('grant_type'), 'https://arena.uww.io/grants/api_key');
      return res.end(JSON.stringify({ access_token: 'fixture' + (++tokens) }));
    }
    assert.equal(req.method, 'GET');
    assert.equal(req.headers.authorization, 'Bearer fixture' + tokens);
    if (++reads === 1) return res.writeHead(401).end();
    if (req.url === '/api/json/mat/demo') return res.end(JSON.stringify({ mats: [mat] }));
    if (req.url === '/api/json/fight/demo') return res.end(JSON.stringify({ fights: [fight] }));
    res.end(JSON.stringify({ events: { items: [{ id: 'demo', name: 'Кубок' }] } }));
  });
  const arena = new Arena({ url, clientId: 'fixture', secret: 'example', apiKey: 'example' });
  assert.equal((await arena.events())[0].id, 'demo');
  assert.equal((await arena.schedule('demo')).fights.size, 1);
  assert.equal(tokens, 2);
  for (const addr of ['https://example.com', 'http://1.2.3.4', 'http://x@127.0.0.1']) assert.throws(() => arenaOrigin(addr));
});

test('Контракт Bridge · дельты, смена источника, обрыв, восстановление сессии и отзыв доступа', async t => {
  let sessions = 0;
  let status = 200;
  let body;
  let version = 1;
  let reset = 0;
  const url = await serve(t, async (req, res) => {
    let str = '';
    for await (const chunk of req) str += chunk;
    assert.equal(req.headers.authorization, 'Bearer local');
    if (req.url.endsWith('/session')) return res.end(JSON.stringify({ sessionId: 's' + (++sessions) }));
    body = JSON.parse(str);
    res.writeHead(status).end(JSON.stringify({
      serverTime: Date.now() + 30000, errors: {}, arenaEventId: 'demo', importVersion: 1,
      venues: [{ id: 'v1', matId: mat.id, source: version === 1 ? 'manual' : 'uww', assignmentVersion: version }],
    }));
  });
  const board = new Board(mat);
  const site = {
    running: true, request() {}, resetBoards() { reset++; },
    requireScore(id) { assert.equal(id, mat.id); board.requireScore(); },
    arena: event, arenaOnline: true, events: [],
  };
  const link = site.link = new Link(url, 'local', site);
  const send = async () => { link.heartbeat = link.next = 0; await link.poll(); };
  await send();
  await send();
  assert.equal(body.sequence, 2);
  assert.equal(body.fights.length, 2);
  board.receive(initial, event);
  version++;
  await send();
  assert.equal(body.fights, undefined);
  assert.equal(reset, 1);
  assert.equal(board.receive(packet('clk;1:58'), event), undefined);
  const sample = board.receive(packet('sc1;2;sc2;0'), event);
  assert.equal(sample.state.redScore, 2);
  for (let i = 0; i < 1000; i++) link.submit(mat.id, sample);
  assert.equal(link.pending.size, 1);
  status = 503;
  await send();
  assert.equal(link.pending.size, 1);
  status = 200;
  await send();
  assert.equal(body.states[0].assignmentVersion, 2);
  assert.ok(body.states[0].capturedAt > sample.at + 29000);
  assert.equal(link.pending.size, 0);
  status = 409;
  await send();
  status = 200;
  await send();
  assert.equal(body.sessionId, 's2');
  assert.equal(body.sequence, 1);
  assert.equal(body.states, undefined);
  assert.equal(reset, 2);
  status = 401;
  await send();
  assert.equal(link.revoked, true);
});

test('При обрыве связи не отправляются старые пакеты, в том числе после удаления пары в Arena', async t => {
  const requests = [];
  let online = false;
  const url = await serve(t, async (req, res) => {
    let input = '';
    for await (const chunk of req) input += chunk;
    requests.push(JSON.parse(input));
    if (!online) return res.writeHead(503).end();
    res.end(JSON.stringify({ serverTime: Date.now(), ...remote }));
  });
  const remote = { arenaEventId: 'demo', errors: {}, venues: [{ id: 'v', matId: mat.id, assignmentVersion: 4 }] };
  const site = { running: true, request() {}, arena: event, arenaOnline: true, events: [] };
  const link = site.link = new Link(url, 'local', site);
  Object.assign(link, { remote, session: 'session', sequence: 10, offset: 0 });
  const board = new Board(mat);
  link.submit(mat.id, board.receive(initial, event));
  await link.poll();
  assert.equal(requests[0].states[0].redScore, 4);
  assert.equal(link.pending.size, 1);
  online = true;
  link.pending.get(mat.id).at -= 11000;
  link.next = 0;
  await link.poll();
  assert.equal(requests[1].states, undefined);
  assert.equal(link.pending.size, 0);
  site.arena = schedule('demo', [mat], { fights: [] });
  link.submit(mat.id, board.receive(initial, event));
  link.next = 0;
  await link.poll();
  assert.equal(requests[2].states, undefined);
  assert.equal(link.pending.size, 0);
});

test('Идентификаторы, пустые углы и неизвестный победитель не подменяют данные спортсмена', () => {
  const arena = schedule('demo', [mat], { fights: [
    { ...fight, id: 'alien', sportEventId: 'foreign' },
    { ...fight, id: 'empty', fighter2FamilyName: null },
    { ...fight, id: 'classification', isCompleted: true, winnerFighter: 'red-1', fighter1RankingPoint: 5, fighter2RankingPoint: 0 },
  ] });
  assert.equal(arena.fights.has('alien'), false);
  assert.equal(arena.fights.get('classification').result, undefined);
  assert.equal(arena.unconfirmed, 1);
  const board = new Board(mat);
  assert.equal(board.receive(packet(match.replace(';f1;', ';empty;'), names, score), arena), undefined);
  board.receive(initial, event);
  assert.equal(board.receive(packet('wmh;И.Неизвестный;3-0VPO'), event), undefined);
  assert.equal(board.state.winner, undefined);
  assert.equal(board.receive(packet('pre;FightLoaded', score), event), undefined);
  assert.equal(board.receive(packet('rdy;FightReady', score), event), undefined);
  assert.equal(board.receive(packet('hel;', score), event), undefined);
});

test('Оба порядка ФИО возможны или источники итогов противоречат друг другу', () => {
  const arena = schedule('demo', [mat], { fights: [{
    ...fight, fighter1GivenName: 'Роман', fighter1FamilyName: 'Марк',
    fighter2GivenName: 'Марк', fighter2FamilyName: 'Роман', isCompleted: true,
    winnerFighter: 'red-1', rankingPoint: { fighterId: 'blue-2' },
    technicalPoints: { 'red-1': 3, 'blue-2': 1 },
  }] });
  assert.equal(arena.fights.get('f1').result, undefined);
  assert.equal(arena.unconfirmed, 1);
  const ambiguous = 'at1;Р.Марк;Роман Марк;RUS;at2;М.Роман;Марк Роман;KAZ';
  assert.equal(new Board(mat).receive(packet(match, ambiguous, score), arena), undefined);
});

test('Повторный wmh со способом победы передаётся до следующего контрольного снимка', () => {
  const board = new Board(mat);
  board.receive(initial, event, 1000);
  const first = board.receive(packet('wmh;А.Лесной'), event, 1200);
  assert.equal(first.state.winner, 'red');
  assert.equal(first.state.victoryMethod, undefined);
  const second = board.receive(packet('wmh;А.Лесной;5-0VFA'), event, 1400);
  assert.equal(second.state.victoryMethod, 'fall');
  assert.equal(shouldSend(first, second), true);
  assert.equal(shouldSend(second, board.receive(packet('wmh;А.Лесной;5-0VFA'), event, 1500)), false);
});

test('После потери Arena не возникает ложного пустого расписания или передачи секретов на другой адрес', async t => {
  let state = 'ok';
  let forwarded = 0;
  const target = await serve(t, (_req, res) => { forwarded++; res.end(); });
  const url = await serve(t, (req, res) => {
    if (req.url === '/oauth/v2/token') return res.end(JSON.stringify({ access_token: 'fixture' }));
    if (state === 'offline') return res.writeHead(503).end();
    if (state === 'redirect') return res.writeHead(307, { Location: target }).end();
    if (req.url === '/api/json/mat/demo') return res.end(JSON.stringify({ mats: [mat] }));
    res.end(JSON.stringify({ fights: [fight] }));
  });
  const client = new Arena({ url, apiKey: 'example' });
  assert.equal((await client.schedule('demo')).fights.size, 1);
  state = 'offline';
  await assert.rejects(client.schedule('demo'), /503/);
  state = 'redirect';
  await assert.rejects(client.schedule('demo'));
  state = 'ok';
  assert.equal((await client.schedule('demo')).fights.size, 1);
  assert.equal(forwarded, 0);
});

test('Новый экземпляр Bridge начинает с новой сессии, повторяет расписание и ждёт идентификации пары', async t => {
  const uploads = [];
  let session = 0;
  const url = await serve(t, async (req, res) => {
    let input = '';
    for await (const chunk of req) input += chunk;
    if (req.url.endsWith('/session')) return res.end(JSON.stringify({ sessionId: 'session' + ++session }));
    uploads.push(JSON.parse(input));
    res.end(JSON.stringify({
      serverTime: Date.now(), arenaEventId: 'demo', errors: {}, importVersion: 1,
      venues: [{ id: 'v', matId: mat.id, source: 'uww', assignmentVersion: 1 }],
    }));
  });
  const board = new Board(mat);
  const site = {
    running: true, request() {}, resetBoards() { board.clear(); },
    arena: event, arenaOnline: true, events: [{ id: 'demo', name: 'Кубок' }],
  };
  for (const id of ['session1', 'session2']) {
    const link = site.link = new Link(url, 'local', site);
    await link.poll();
    assert.equal(uploads.at(-1).sessionId, id);
    assert.equal(uploads.at(-1).sequence, 1);
    assert.equal(uploads.at(-1).states, undefined);
    assert.equal(board.receive(packet('sc1;0;sc2;0'), event), undefined);
    link.submit(mat.id, board.receive(initial, event));
    link.next = 0;
    await link.poll();
    assert.equal(uploads.at(-1).sequence, 2);
    assert.equal(uploads.at(-1).states[0].redScore, 4);
    assert.deepEqual(uploads.at(-1).fights.map(f => f.id), ['f1', 'f2']);
  }
});
