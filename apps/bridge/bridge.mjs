import { createSocket } from 'node:dgram';
import { networkInterfaces, homedir } from 'node:os';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Arena, arenaOrigin, localIp } from './arena.mjs';
import { Board, requests } from './protocol.mjs';
import { Link, post } from './sync.mjs';
import { panel, OperatorError } from './local.mjs';

const demo = process.argv.includes('--demo');
const url = demo ? (process.env.LIGA_URL || 'http://127.0.0.1:3810') : 'https://liga-live.ru/api';
if (demo && !/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) throw new Error('Для демо нужен локальный LIGA_URL');
const folder = join(homedir(), '.liga-live');
const file = join(folder, 'bridge.json');
const config = demo ? { url: 'http://127.0.0.1:17891', eventId: 'demo' }
  : await readFile(file, 'utf8').then(JSON.parse).catch(() => ({ url: 'http://127.0.0.1:8080' }));
const interfaces = () => ['0.0.0.0', ...Object.values(networkInterfaces()).flat()
  .filter(info => info.family === 'IPv4' && localIp(info.address)).map(info => info.address)];
async function save() {
  if (demo) return;
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await writeFile(file + '.tmp', JSON.stringify(config), { mode: 0o600 });
  await rename(file + '.tmp', file);
}

const receivers = new Map();
const empty = () => ({ mats: [], fights: new Map() });
const site = {
  arena: empty(), events: [], arenaOnline: false, running: true,
  request(id) {
    const r = receivers.get(id);
    if (r) inquire(r);
  },
  requireScore(id) {
    receivers.get(id)?.board.requireScore();
  },
  resetBoards() {
    for (const r of receivers.values()) {
      r.board.clear();
      inquire(r);
    }
  },
};
if (config.token) site.link = new Link(url, config.token, site);
let client = new Arena(config);
let arenaIssue = '';
let nextPoll = 0;
let reading = false;

function inquire(r) {
  if (!r.bound || !r.options.requestPort) return;
  for (const req of requests) r.socket.send(req + '\r\n', r.options.requestPort, r.options.source);
}

function stop(id) {
  const r = receivers.get(id);
  if (!r) return;
  if (r.bound) r.socket.close();
  receivers.delete(id);
  site.link?.submit(id, null);
}

function listen(mat, options) {
  stop(mat.id);
  const socket = createSocket('udp4');
  const r = { socket, board: new Board(mat), options };
  receivers.set(mat.id, r);
  socket.on('error', () => {
    r.board.clear('Ошибка связи. Проверьте свободный порт и выбранную сеть');
    site.link?.submit(mat.id, null);
  });
  socket.on('message', (buffer, from) => {
    if (receivers.get(mat.id) !== r || from.address !== options.source) return;
    const sample = r.board.receive(buffer, site.arena);
    if (sample || !r.board.fight) site.link?.submit(mat.id, sample);
  });
  socket.bind(options.port, options.address, () => {
    if (receivers.get(mat.id) !== r) return socket.close();
    r.bound = true;
    inquire(r);
  });
}

function update(arena) {
  for (const [id, r] of receivers) {
    const mat = arena.mats.find(m => m.id === id);
    if (!mat || mat.name !== r.board.mat.name || site.arena.eventId !== arena.eventId) {
      stop(id);
      continue;
    }
    const fight = r.board.fight;
    const athletes = f => JSON.stringify([f?.matId, f?.number, f?.red, f?.blue]);
    if (fight && athletes(fight) !== athletes(arena.fights.get(fight.id))) {
      r.board.clear('Пара изменилась в Arena. Обновите табло');
      site.link?.submit(id, null);
      inquire(r);
    }
  }
  site.arena = arena;
  for (const [i, mat] of arena.mats.entries()) {
    if (receivers.has(mat.id)) continue;
    const options = demo ? { source: '127.0.0.1', address: '127.0.0.1', port: 17901 + i }
      : config.eventId === arena.eventId && Object.hasOwn(config.channels ?? {}, mat.id) && config.channels[mat.id];
    if (options) listen(mat, options);
  }
  if (site.link) site.link.heartbeat = 0;
}

async function pollArena() {
  const selected = site.link?.remote?.arenaEventId || config.eventId;
  if (reading || (Date.now() < nextPoll && (selected === site.arena.eventId || !site.arenaOnline))) return;
  const active = client;
  reading = true;
  try {
    const [events, arena] = await Promise.all([active.events(), selected ? active.schedule(selected) : empty()]);
    if (active !== client) return;
    if (arena.mats.length > 64 || events.length > 250) throw new Error('Превышен размер списка');
    site.events = events;
    site.arenaOnline = true;
    arenaIssue = '';
    update(arena);
  } catch (e) {
    if (active !== client) return;
    site.arenaOnline = false;
    arenaIssue = /^Arena |^Проверьте |^Превышен /.test(e.message) ? e.message : 'Проверьте адрес и подключение к Arena';
  } finally {
    nextPoll = active === client ? Date.now() + (demo ? 1800 : 15000) : 0;
    reading = false;
  }
}

function status() {
  const { link, arena } = site;
  return {
    demo, running: site.running, title: link?.remote?.title, paired: !!link && !link.revoked,
    connected: !!link?.remote && !link.issue && site.running, issue: link?.issue, url: config.url,
    arenaOnline: site.arenaOnline, arenaIssue, eventId: arena.eventId, locked: !!link?.remote?.arenaEventId,
    events: site.events, interfaces: interfaces(), count: arena.fights.size,
    skipped: arena.skipped, unconfirmed: arena.unconfirmed,
    mats: arena.mats.map(mat => {
      const r = receivers.get(mat.id);
      const b = r?.board;
      const venue = link?.remote?.venues.find(v => v.matId === mat.id);
      return { ...mat, venue, state: b?.state, fight: b?.fight, lastAt: b?.lastAt,
        message: link?.errors[mat.id] || b?.message, options: r?.options };
    }),
  };
}

async function pair(code) {
  const result = await post(url, 'pair', { code });
  config.token = result.token;
  site.link = new Link(url, config.token, site);
  site.running = true;
  await save();
}

async function command(data) {
  switch (data.op) {
    case 'pair': return pair(data.code.trim().toUpperCase());
    case 'run':
      site.running = !site.running;
      site.link?.reset();
      site.resetBoards();
      return;
    case 'arena':
      if (demo) throw new OperatorError('В демо используется тестовая Arena');
      if (config.url !== arenaOrigin(data.url)) {
        config.url = arenaOrigin(data.url);
        config.channels = {};
        config.eventId = undefined;
        site.events = [];
        update(empty());
      }
      client = new Arena({ ...data, url: config.url });
      nextPoll = 0;
      await save();
      return pollArena();
    case 'event':
      if (site.link?.remote?.arenaEventId || !site.events.some(x => x.id === data.id)) {
        throw new OperatorError('Выберите соревнование в Студии');
      }
      if (config.eventId !== data.id) {
        config.eventId = data.id;
        config.channels = {};
        update(empty());
      }
      nextPoll = 0;
      await save();
      return pollArena();
    case 'channel': {
      const mat = site.arena.mats.find(x => x.id === data.id);
      const { source, port, address, requestPort } = data;
      const valid = value => Number.isInteger(value) && value > 0 && value <= 65535;
      if (!mat || !localIp(source) || !interfaces().includes(address)
        || !valid(port) || (requestPort !== 0 && !valid(requestPort))) {
        throw new OperatorError('Проверьте локальный IP и номера портов');
      }
      if ([...receivers].some(([id, r]) => mat.id !== id && r.options.port === port)) {
        throw new OperatorError('Этот порт уже занят другим ковром');
      }
      if (config.eventId !== site.arena.eventId) config.channels = {};
      config.eventId = site.arena.eventId;
      config.channels ??= {};
      const options = { source, port, address, requestPort };
      config.channels[mat.id] = options;
      listen(mat, options);
      return save();
    }
    case 'request': {
      const r = receivers.get(data.id);
      if (r?.options.requestPort) inquire(r);
      else throw new OperatorError('Уточните порт запросов у оператора судейского табло');
      return;
    }
    default: throw new OperatorError('Неизвестная команда');
  }
}

await panel(17890, 'bridge', status, command);
if (demo && process.env.LIGA_CODE) await pair(process.env.LIGA_CODE);
setInterval(() => {
  void pollArena();
  void site.link?.poll();
}, 100);
