import { createSocket } from 'node:dgram';
import { panel, OperatorError } from './local.mjs';

const EVENT = { id: 'demo', name: 'Кубок четырёх ковров' };
const HOST = '127.0.0.1';
const mats = Array.from('ABCD', (id, index) => ({ id, name: id, port: 17901 + index }));
const people = ['Артём Лесной', 'Мирон Речной', 'Лев Северный', 'Семён Яровой',
  'Марк Озёрный', 'Егор Полянский', 'Илья Мостовой', 'Роман Луговой'];
const states = new Map();
const fights = new Map();
const socket = createSocket('udp4');
const mmss = n => Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');

function makeFight(mat, round) {
  const idx = mats.indexOf(mat);
  const number = 124 + 4 * round + idx;
  const fight = {
    sportEventId: EVENT.id, id: 'fight-' + number, fightNumber: number, matName: mat.name,
    weightCategoryName: [74, 65, 86, 97][idx] + ' кг', sportAlternateName: 'FS', audienceName: 'Seniors',
    roundFriendlyName: 'Тур ' + (round + 1), displayOrder: round + 1,
    athlete1Color: '#ba0000', athlete2Color: '#0000aa', isCompleted: false,
  };
  for (const i of [1, 2]) {
    const person = (idx * 2 + i - 1 + round) % people.length;
    const [first, last] = people[person].split(' ');
    fight['fighter' + i + 'GivenName'] = first;
    fight['fighter' + i + 'FamilyName'] = last;
    fight['fighter' + i + 'Id'] = 'fighter-' + person;
    fight['team' + i + 'AlternateName'] = person % 2 ? 'KAZ' : 'RUS';
  }
  fights.set(fight.id, fight);
  return fight;
}

function load(mat, round) {
  const number = 124 + 4 * round + mats.indexOf(mat);
  const fight = fights.get('fight-' + number) ?? makeFight(mat, round);
  if (!fights.has('fight-' + (number + 4))) makeFight(mat, round + 1);
  const s = {
    mat, round, fight, period: 1, seconds: 180, running: false, break: false, offline: false,
    score: [0, 0], warnings: [0, 0], advantage: 0, reversed: false,
  };
  states.set(mat.id, s);
  return s;
}
for (const mat of mats) load(mat, 0);

function athlete(f, i) {
  const first = f['fighter' + i + 'GivenName'];
  const last = f['fighter' + i + 'FamilyName'];
  return [first[0] + '.' + last, first + ' ' + last, f['team' + i + 'AlternateName']];
}

function send(s, action, twice = false) {
  if (s.offline) return;
  const f = s.fight;
  const [a, b] = s.reversed ? [2, 1] : [1, 2];
  const lines = [
    ['mch', f.fightNumber, f.roundFriendlyName, 'FS ' + f.weightCategoryName, s.mat.name,
      f['athlete' + a + 'Color'], '#ffffff', f['athlete' + b + 'Color'], '#ffffff',
      f.id, 'Senior', 2, 180, s.countUp ? 'cntUp' : 'cntDown', 'category-' + s.mat.id, EVENT.id, EVENT.name, 3],
    ['at1', ...athlete(f, a), 'at2', ...athlete(f, b)], ['rdy', 'FightReady'],
    ['prd', s.period], ['sc1', s.score[a - 1], 'sc2', s.score[b - 1]],
    ['ct1', s.warnings[a - 1], 'ct2', s.warnings[b - 1]],
    ['avt', s.advantage ? (s.advantage === a ? 1 : 2) : 0],
    [s.break ? 'brk' : 'clk', mmss(s.seconds), action || (s.running ? 'start' : 'stop')],
  ];
  if (s.winner) lines.push(['wmh', athlete(f, s.winner)[0], '3-0VPO']);
  const bytes = Buffer.from(lines.map(line => line.join(';') + '\r\n').join(''));
  socket.send(bytes, s.mat.port, HOST);
  if (twice) socket.send(bytes, s.mat.port, HOST);
}

function finish(s) {
  if (!s.winner) throw new OperatorError('Сначала выберите победителя');
  const f = s.fight;
  f.isCompleted = true;
  f.winnerFighter = f['fighter' + s.winner + 'Id'];
  f.technicalPoints = { [f.fighter1Id]: s.score[0], [f.fighter2Id]: s.score[1] };
  f.rankingPoint = { fighterId: f.winnerFighter, victoryType: 'VPO' };
}

function command({ matId, op, corner, value }) {
  let s = states.get(matId);
  if (!s || (corner !== undefined && ![1, 2].includes(corner))) throw new OperatorError('Выберите ковёр и угол');
  const i = corner - 1;
  let action;
  switch (op) {
    case 'load': break;
    case 'names': {
      if (!Array.isArray(value) || value.length !== 2 || value.some(n => !/^\p{L}[\p{L}-]{0,40} \p{L}[\p{L}-]{0,40}$/u.test(n))) {
        throw new OperatorError('Введите имя и фамилию через пробел');
      }
      value.forEach((name, j) => {
        const [first, last] = name.split(' ');
        s.fight['fighter' + (j + 1) + 'GivenName'] = first;
        s.fight['fighter' + (j + 1) + 'FamilyName'] = last;
      });
      break;
    }
    case 'clock': s.running = !s.running; break;
    case 'time':
      if (!Number.isInteger(value) || value < 0 || value > 5999) throw new OperatorError('Укажите время в секундах');
      s.seconds = value;
      action = 'corr';
      break;
    case 'reverse': s.reversed = !s.reversed; break;
    case 'mode': s.countUp = !s.countUp; s.seconds = s.countUp ? 0 : 180; break;
    case 'break': s.break = true; s.seconds = 30; s.running = true; break;
    case 'period': s.period = s.period % 4 + 1; s.seconds = s.countUp ? 0 : 180; s.break = s.running = false; break;
    case 'points':
      if (!corner || ![-1, 1, 2, 4].includes(value)) throw new OperatorError('Проверьте баллы');
      s.score[i] = Math.min(99, Math.max(0, s.score[i] + value));
      break;
    case 'warning': s.warnings[i] = (s.warnings[i] + 1) % 4; break;
    case 'advantage': s.advantage = s.advantage === corner ? 0 : corner; break;
    case 'winner': s.winner = corner; s.running = false; break;
    case 'finish': finish(s); break;
    case 'next':
      if (s.round >= 99) throw new OperatorError('Конец турнира. Перезапустите симулятор');
      s = load(s.mat, s.round + 1);
      break;
    case 'offline': s.offline = !s.offline; break;
    case 'auto': s.auto = s.auto == null ? 0 : undefined; break;
    case 'double': break;
    default: throw new OperatorError('Команда не поддерживается');
  }
  send(s, action, op === 'double');
}

let tick = 0;
setInterval(() => {
  tick++;
  for (let s of states.values()) {
    if (s.auto != null) {
      s.auto++;
      if (s.auto === 1) s.running = true;
      if (s.auto === 4) s.score[0] += 2;
      if (s.auto === 8) s.score[1]++;
      if (s.auto === 12) { s.winner = 1; s.running = false; finish(s); }
      if (s.auto === 22 && s.round < 99) { s = load(s.mat, s.round + 1); s.auto = 0; }
    }
    if (s.running) {
      s.seconds += s.countUp && !s.break ? 1 : -1;
      if (s.seconds <= 0 || s.seconds >= 5999) { s.running = false; s.seconds = Math.max(s.seconds, 0); }
      send(s, s.running ? undefined : 'stopEnd');
    } else if (tick % 4 === 0 || s.auto != null) send(s);
  }
}, 1000);

function fixture(url) {
  if (url.startsWith('/api/json/sport-event/?')) return { events: { items: [EVENT], totalCount: 1 } };
  if (url === '/api/json/mat/demo') return { mats };
  if (url === '/api/json/fight/demo') return { fights: [...fights.values()] };
}
await panel(17891, 'simulator', () => [...states.values()], command, fixture);
