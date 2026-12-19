import { isIPv4 } from 'node:net';

// UWWtiming REALTIME UDP PROTOCOL 2k23.1, с. 2, 24. Адрес и порт ответов
// подтверждает оператор. Обнаружение соседних устройств не выполняется.
export const requests = [
  'identification', 'informations', 'athletes', 'scores', 'cautions', 'avantage',
  'clock', 'break', 'overtime', 'ac1', 'ac2', 'ij1', 'ij2', 'winmatch',
];

function check(condition) {
  if (!condition) throw new Error('Неизвестный формат UWWTiming');
}

export function cornerOf(color) {
  switch (color?.toLowerCase()) {
    case 'red': case '#ff0000': case '#ba0000': return 'red';
    case 'blue': case '#0000ff': case '#0000aa': return 'blue';
    default: return null;
  }
}

export function methodOf(code) {
  // Классификационные очки перед кодом победы не входят в технический счёт.
  const type = String(code ?? '').toUpperCase().match(/[A-Z]+(?=1?$)/)?.[0];
  return { VPO: 'points', VSU: 'technical', VFA: 'fall', VF: 'fall',
    VFO: 'walkover', VCA: 'warnings' }[type];
}

const integer = (n, min = 0, max = 999) => /^\d{1,5}$/.test(n) && +n >= min && +n <= max;
const time = t => /^(?:\d{1,2}:[0-5]\d|\d{1,3})$/.test(t);
const hex = s => /^#[0-9a-f]{6}$/i.test(s);
const id = s => /^[A-Za-z0-9_-]{1,100}$/.test(s);
export const millis = t => t.split(':').reduce((n, d) => n * 60 + +d, 0) * 1000;

function parseLine(line) {
  // С. 7 приводит оба написания разделителя перед sc2.
  const [code, ...args] = line.replace(/^sc1;(\d+)sc2;/, 'sc1;$1;sc2;').split(';');
  const [a, b, c] = args;
  const n = args.length;
  check(n > 0 && args.every(x => x.length <= 256 && !/[\x00-\x1f\x7f-\x9f]/.test(x)));
  switch (code) {
    case 'mch':
      // В примере на с. 11 поле Hit level пустое и есть завершающий «;».
      check((n === 17 || (n === 18 && args[17] === '')) && integer(a, 1, 99999)
        && args[3] && args.slice(4, 8).every(hex) && id(args[8])
        && integer(args[10], 1, 20) && integer(args[11], 1, 3600)
        && ['cntDown', 'cntUp'].includes(args[12]) && id(args[13]) && id(args[14])
        && (args[16] === '' || integer(args[16])));
      break;
    case 'sc1': case 'lg1': case 'ct1':
      check(n === 3 && b === code.slice(0, 2) + '2' && integer(a, 0, code === 'ct1' ? 99 : 999)
        && integer(c, 0, code === 'ct1' ? 99 : 999)); break;
    case 'at1':
      check(n === 7 && a && b && args[3] === 'at2' && args[4] && args[5]); break;
    case 'clk': case 'ovr': case 'brk':
      check(time(a) && (n === 1 || (n === 2 && ['start', 'stop', 'corr', 'stopEnd'].includes(b)))); break;
    case 'prd': check(n === 1 && integer(a, 1, 20)); break;
    case 'avt': check(n === 1 && /^[012]$/.test(a)); break;
    case 'ij0': case 'ij1': case 'ij2': case 'ac1': case 'ac2':
      check(time(a) && (n === 1 || (n === 2 && ['show', 'hide', 'reset'].includes(b)))); break;
    case 'ch1': case 'ch2':
      check((n === 1 && ['', '-1', '0', '1'].includes(a)) || (n === 2 && a === '1' && /^[01]$/.test(b))); break;
    case 'wmh': check(n <= 2 && a); break;
    case 'mat': check(n === 3 && a && isIPv4(b) && c); break;
    case 'ref':
      check([2, 5, 8, 11].includes(n) && a);
      for (let i = 2; i < n; i += 3) check(args[i] === 'ju' + (i + 1) / 3 && args[i + 1]);
      break;
    case 'pre': case 'rdy': check(n === 1); break;
    case 'hel': case 'bye': check(n === 1 && a === ''); break;
    default: check(false);
  }
  return { code, args };
}

const decoder = new TextDecoder('utf-8', { fatal: true });
export function parsePacket(buffer) {
  check(buffer.length && buffer.length <= 8192);
  const input = decoder.decode(buffer);
  check(input.endsWith('\r\n'));
  const lines = input.slice(0, -2).split('\r\n');
  check(lines.length <= 64);
  return lines.map(parseLine);
}

const nameKey = s => s.toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, '');
function matchesName(athlete, longName) {
  return [athlete.firstName + athlete.lastName, athlete.lastName + athlete.firstName]
    .some(name => nameKey(name) === nameKey(longName));
}

export class Board {
  constructor(mat) {
    this.mat = mat;
    this.previous = new Set();
    this.clear();
  }

  clear(message = 'Ожидание загрузки пары') {
    this.message = message;
    this.fight = this.names = this.lastAt = this.state = null;
  }

  requireScore() {
    if (!this.state) return;
    // После ручного управления новый тик не подтверждает прежние баллы.
    // Идентификация пары сохраняется, даже если источник больше не шлёт mch.
    delete this.state.redScore;
    delete this.state.blueScore;
    delete this.state.winner;
    delete this.state.victoryMethod;
    this.lastAt = null;
    this.message = 'Ожидание свежего счёта с табло';
  }

  load(args, arena) {
    const fight = arena.fights.get(args[8]);
    const one = cornerOf(args[4]);
    const two = cornerOf(args[6]);
    if (args[14] !== arena.eventId || args[3] !== this.mat.name || fight?.matId !== this.mat.id
      || !fight.red || !fight.blue || fight.number !== +args[0] || !one || !two || one === two) {
      this.clear('Сверьте соревнование, ковёр, пару и цвета с Arena');
      return;
    }
    if (this.previous.has(fight.id)) {
      this.clear('Получена предыдущая пара. Запросите актуальное состояние');
      return;
    }
    if (this.fight?.id !== fight.id || this.corners[1] !== one) {
      if (this.fight && this.fight.id !== fight.id) this.previous.add(this.fight.id);
      if (this.previous.size > 64) this.previous.delete(this.previous.values().next().value);
      this.clear('Ожидание участников и счёта');
      this.fight = fight;
      this.corners = [undefined, one, two];
      this.state = { matId: this.mat.id, fightId: fight.id, redWarnings: 0, blueWarnings: 0 };
    }
    this.mode = args[12] === 'cntDown' ? 'countdown' : 'countup';
  }

  receive(buffer, arena, now = Date.now()) {
    let messages;
    try {
      messages = parsePacket(buffer);
    } catch {
      // Повреждённая загрузка новой пары не должна оставить активной старую.
      this.clear('Некорректная датаграмма. Повторите загрузку пары');
      return;
    }
    let corrected = false;
    let updated = false;
    for (const { code, args } of messages) {
      const [a, b, c] = args;
      if (['hel', 'bye', 'pre'].includes(code)) {
        this.clear(code === 'bye' ? 'Табло отключено' : undefined);
      } else if (code === 'mat' && a !== this.mat.name) {
        this.clear('На этом порту другой ковёр');
      } else if (code === 'mch') {
        this.load(args, arena);
      } else if (this.fight) {
        const s = this.state;
        const [, one, two] = this.corners;
        const corner = this.corners[code.at(-1)];
        switch (code) {
          case 'at1':
            if (!matchesName(this.fight[one], b) || !matchesName(this.fight[two], args[5])
              || matchesName(this.fight[two], b) || matchesName(this.fight[one], args[5])) {
              this.clear('ФИО или углы не совпадают с Arena');
              continue;
            }
            this.names = { [one]: [a, b], [two]: [args[4], args[5]] };
            break;
          case 'sc1': case 'ct1': {
            if (!this.names) continue;
            const key = code === 'sc1' ? 'Score' : 'Warnings';
            s[one + key] = +a;
            s[two + key] = +c;
            break;
          }
          case 'avt': s.advantage = this.corners[a]; break;
          case 'prd': s.period = +a; s.break = false; break;
          case 'brk': case 'ovr': case 'clk': {
            const remainingMs = millis(a);
            const mode = code === 'brk' ? 'countdown' : this.mode;
            const delta = (remainingMs - s.clock?.remainingMs) * (mode === 'countdown' ? -1 : 1);
            // Одиночный запоздавший тик не должен отмотать запущенный таймер.
            if (!b && s.clock && delta < 0 && (code === 'brk') === !!s.break
              && (code === 'ovr') === !!s.overtime) continue;
            const running = b === 'start' || (!b && (code === 'brk' || delta > 0))
              || ((b === 'corr' || (!b && !delta)) && !!s.clock?.running);
            corrected ||= b === 'corr';
            s.clock = { remainingMs, running, mode };
            s.break = code === 'brk' && b !== 'stopEnd';
            s.overtime = code === 'ovr' && b !== 'stopEnd';
            break;
          }
          case 'ac1': case 'ac2': case 'ij1': case 'ij2':
            s[corner + (code.startsWith('ac') ? 'Activity' : 'Injury')] =
              b === 'hide' || b === 'reset' ? undefined : a;
            break;
          case 'ch1': case 'ch2': s[corner + 'Challenge'] = (a === '' || a === '1') && !b; break;
          case 'wmh': {
            if (!this.names) continue;
            const winners = [one, two].filter(k => this.names[k].includes(a));
            if (winners.length !== 1) {
              this.message = 'Уточните победителя в Arena';
              continue;
            }
            s.winner = winners[0];
            s.victoryMethod = methodOf(b);
            break;
          }
          default: continue;
        }
        updated = true;
      }
    }
    if (updated && this.names && this.state?.redScore != null) {
      this.lastAt = now;
      this.message = '';
      return { state: structuredClone(this.state), corrected, at: now };
    }
  }
}
