import { isIPv4 } from 'node:net';
import { cornerOf, methodOf } from './protocol.mjs';

export const localIp = ip => isIPv4(ip) && /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.)/.test(ip);

export function arenaOrigin(input) {
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || (!localIp(url.hostname) && url.hostname !== 'localhost')
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Укажите локальный адрес Arena');
  }
  return url.origin;
}

function clean(s, length = 100) {
  if (typeof s !== 'string') return;
  return s.trim().replace(/\s+/gu, ' ').slice(0, length) || undefined;
}

const validId = x => typeof x === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(x) && !Object.hasOwn(Object.prototype, x);
function entries(items) {
  if (!items || typeof items !== 'object') throw new Error('Неожиданный формат ответа Arena');
  return Object.values(items);
}

function list(items) {
  return entries(items).filter(x => validId(x.id) && clean(x.name))
    .map(x => ({ id: x.id, name: clean(x.name) }));
}

function fighter(fight, n) {
  const lastName = clean(fight['fighter' + n + 'FamilyName']);
  const firstName = clean(fight['fighter' + n + 'GivenName']);
  if (!lastName || !firstName || !/\p{L}/u.test(lastName)) return;
  const id = fight['fighter' + n + 'Id'];
  const country = clean(fight['team' + n + 'AlternateName']);
  return {
    id: validId(id) ? id : undefined, lastName, firstName,
    countryCode: /^[A-Z]{2,3}$/.test(country ?? '') ? country : undefined,
  };
}

function result(fight, red, blue) {
  if (!fight.isCompleted || !red?.id || !blue?.id || red.id === blue.id) return;
  if (fight.rankingPoint?.fighterId && fight.winnerFighter
    && fight.rankingPoint.fighterId !== fight.winnerFighter) return;
  const winnerId = fight.rankingPoint?.fighterId || fight.winnerFighter;
  const winner = winnerId === red.id ? 'red' : winnerId === blue.id ? 'blue' : null;
  const redScore = fight.technicalPoints?.[red.id];
  const blueScore = fight.technicalPoints?.[blue.id];
  if (!winner || ![redScore, blueScore].every(n => Number.isInteger(n) && n >= 0 && n <= 999)) return;
  return { winner, redScore, blueScore, victoryMethod: methodOf(fight.rankingPoint?.victoryType || fight.victoryType) };
}

export function schedule(eventId, mats, data) {
  const fights = new Map();
  let skipped = 0;
  let unconfirmed = 0;
  for (const f of entries(data.fights)) {
    if (f.canceled || !f.matName) continue;
    const matches = mats.filter(mat => mat.name === f.matName);
    const first = cornerOf(f.athlete1Color);
    const second = cornerOf(f.athlete2Color);
    if (!first || !second || first === second || matches.length !== 1 || f.sportEventId !== eventId
      || !validId(f.id) || !Number.isInteger(f.fightNumber) || f.fightNumber < 1 || f.fightNumber > 99999) {
      skipped++;
      continue;
    }
    const red = fighter(f, first === 'red' ? 1 : 2);
    const blue = fighter(f, first === 'blue' ? 1 : 2);
    const final = result(f, red, blue);
    if (f.isCompleted && !final) unconfirmed++;
    const time = Date.parse(f.expectedStartDate);
    fights.set(f.id, {
      id: f.id, matId: matches[0].id, number: f.fightNumber, red, blue,
      weightClass: clean(f.weightCategoryName), discipline: clean(f.sportAlternateName || f.sportName),
      ageGroup: clean(f.audienceName), stage: clean(f.roundFriendlyName),
      scheduledAt: Number.isFinite(time) ? new Date(time).toISOString() : undefined,
      sequence: Number.isInteger(f.displayOrder) && f.displayOrder > 0 && f.displayOrder <= 1e7
        ? f.displayOrder : f.fightNumber,
      result: final,
    });
  }
  return { eventId, mats, fights, skipped, unconfirmed };
}

export class Arena {
  constructor({ url, clientId, secret, apiKey }) {
    this.url = arenaOrigin(url);
    this.credentials = new URLSearchParams({
      grant_type: 'https://arena.uww.io/grants/api_key',
      client_id: clientId, client_secret: secret, api_key: apiKey,
    });
    this.auth = !!(clientId || secret || apiKey);
  }

  async authenticate() {
    const response = await fetch(this.url + '/oauth/v2/token', {
      signal: AbortSignal.timeout(8000), redirect: 'error', method: 'POST', body: this.credentials,
    });
    if (!response.ok || !(this.token = (await response.json()).access_token)) {
      throw new Error('Проверьте доступ API в Arena');
    }
  }

  async read(path, retry = true) {
    if (this.auth && !this.token) {
      this.authenticating ??= this.authenticate().finally(() => { this.authenticating = undefined; });
      await this.authenticating;
    }
    const token = this.token;
    const response = await fetch(this.url + '/api/json/' + path, {
      signal: AbortSignal.timeout(8000), redirect: 'error',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
    if (response.status === 401 && retry && token) {
      if (this.token === token) this.token = undefined;
      await response.body?.cancel();
      return this.read(path, false);
    }
    if (!response.ok) throw new Error('Arena отклонила запрос (' + response.status + ')');
    return response.json();
  }

  async events() {
    const all = new Map();
    for (let page = 1; page <= 20; page++) {
      const { events } = await this.read('sport-event/?limit=50&page=' + page);
      const before = all.size;
      for (const event of list(events.items || events)) all.set(event.id, event);
      if (before === all.size || !events.totalCount || all.size >= events.totalCount) break;
    }
    return [...all.values()];
  }

  async schedule(eventId) {
    if (!validId(eventId)) throw new Error('Выберите соревнование');
    const [mat, data] = await Promise.all([this.read('mat/' + eventId), this.read('fight/' + eventId)]);
    return schedule(eventId, list(mat.mats), data);
  }
}
