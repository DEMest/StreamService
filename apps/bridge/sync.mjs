import { OperatorError } from './local.mjs';

export async function post(url, method, data, token) {
  const response = await fetch(url + '/v1/bridge/' + method, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    await response.body?.cancel();
    const error = new OperatorError(method === 'pair' ? 'Проверьте код и срок его действия'
      : response.status === 401 ? 'Доступ отозван. Введите новый код из Студии'
        : 'Сервер отклонил обновление (' + response.status + ')');
    error.status = response.status;
    throw error;
  }
  return response.json();
}

// Без очереди тиков. Один ожидающий снимок на ковёр, одна передача за раз.
// Восстанавливаем абсолютные значения, никогда не повторяем действия судьи.
export function shouldSend(last, sample) {
  if (!last || sample.corrected || sample.at - last.at >= 8000) return true;
  // Показ/скрытие служебного таймера передаём сразу, промежуточные
  // значения обновляем вместе с контрольным снимком.
  const signature = ({ clock, redActivity, redInjury, blueActivity, blueInjury, ...rest }) =>
    JSON.stringify([rest, clock?.mode, clock?.running, !!redActivity, !!redInjury, !!blueActivity, !!blueInjury]);
  const { clock } = sample.state;
  if (signature(last.state) !== signature(sample.state)) return true;
  if (!clock) return false;
  const elapsed = clock.running ? sample.at - last.at : 0;
  const expected = last.state.clock.remainingMs + elapsed * (clock.mode === 'countup' ? 1 : -1);
  return Math.abs(clock.remainingMs - expected) > (clock.running ? 1250 : 0);
}

export class Link {
  constructor(url, token, site) {
    this.url = url;
    this.token = token;
    this.site = site;
    this.sent = new Map();
    this.pending = new Map();
    this.last = new Map();
    this.errors = {};
    this.next = this.failures = this.heartbeat = 0;
  }

  reset() {
    this.pending.clear();
    this.last.clear();
    this.sent.clear();
    this.metadata = '';
    this.heartbeat = 0;
  }

  submit(matId, sample) {
    if (!sample) {
      this.pending.delete(matId);
      this.last.delete(matId);
      return;
    }
    const venue = this.remote?.venues.find(v => v.matId === matId);
    if (!venue || !this.site.running || !this.session) return;
    if (this.pending.has(matId) || shouldSend(this.last.get(matId), sample)) {
      this.pending.set(matId, { ...sample, assignmentVersion: venue.assignmentVersion });
    }
  }

  async poll() {
    if (this.busy || !this.site.running || Date.now() < this.next || this.revoked) return;
    if (this.heartbeat > Date.now() && !this.pending.size && !this.backlog) return;
    this.busy = true;
    try {
      if (!this.session) {
        this.session = (await post(this.url, 'session', {}, this.token)).sessionId;
        this.sequence = 0;
        this.reset();
        this.site.resetBoards();
      }
      await this.exchange();
      if (this.failures) {
        for (const venue of this.remote?.venues || []) if (venue.matId) this.site.request(venue.matId);
      }
      this.failures = 0;
      this.next = Date.now() + 100;
      this.issue = '';
    } catch (error) {
      this.issue = error instanceof OperatorError ? error.message : 'Нет связи с Лигой. Повторяем подключение';
      if (error.status === 401) this.revoked = true;
      if (error.status === 409) {
        this.session = null;
        this.reset();
      }
      this.next = Date.now() + Math.min(15000, 500 * 2 ** Math.min(5, this.failures++));
    } finally {
      this.busy = false;
    }
  }

  async exchange() {
    const site = this.site;
    const { arena, arenaOnline, events } = site;
    const start = Date.now();
    const body = { sessionId: this.session, sequence: ++this.sequence, arenaOnline };
    const metadata = JSON.stringify([events, arena.mats, arena.eventId]);
    const changes = [];
    if (metadata !== this.metadata || start >= this.resendAt) {
      body.events = events;
      body.mats = arena.mats;
    }
    if (arena.eventId) body.arenaEventId = arena.eventId;
    const remote = this.remote;
    if (arena.eventId && remote?.arenaEventId === arena.eventId) {
      if (remote.importVersion > 0) {
        for (const fight of arena.fights.values()) {
          if (this.sent.get(fight.id) !== JSON.stringify(fight) && remote.venues.some(v => v.matId === fight.matId)) {
            changes.push(fight);
          }
          if (changes.length === 50) break;
        }
        if (changes.length) body.fights = changes;
      }
      for (const [matId, sample] of this.pending) {
        if (start - sample.at > 10000 || !arena.fights.has(sample.state.fightId)) {
          this.pending.delete(matId);
          continue;
        }
        (body.states ??= []).push({ ...sample.state, capturedAt: Math.round(sample.at + this.offset),
          corrected: sample.corrected || undefined, assignmentVersion: sample.assignmentVersion });
      }
    }
    const before = new Map(this.pending);
    const result = await post(this.url, 'sync', body, this.token);
    if (site.link !== this || !site.running) return;
    const end = Date.now();
    this.heartbeat = end + 3000;
    this.offset = result.serverTime - (start + end) / 2;
    this.errors = result.errors;
    this.remote = result;
    this.backlog = changes.length === 50;
    if (body.events) {
      this.metadata = metadata;
      this.resendAt = end + 30000;
    }
    if (result.arenaEventId !== remote?.arenaEventId) {
      this.reset();
      if (result.arenaEventId !== arena.eventId) site.resetBoards();
      return;
    }
    // Ошибка одной пары не должна забить очередь расписания остальных ковров.
    // Повтор возможен после исправления данных или новой команды импорта.
    for (const fight of changes) this.sent.set(fight.id, JSON.stringify(fight));
    if (result.importVersion !== remote?.importVersion) {
      this.sent.clear();
      this.heartbeat = 0;
    }
    for (const state of body.states || []) {
      const sent = before.get(state.matId);
      if (this.pending.get(state.matId) === sent) this.pending.delete(state.matId);
      if (!result.errors[state.matId]) this.last.set(state.matId, sent);
    }
    // Назначение изменяет только один ковёр. Для перехода из предпросмотра
    // достаточно нового пакета проверенной пары с новой версией назначения.
    for (const venue of result.venues) {
      const { matId } = venue;
      const was = remote?.venues.find(v => v.id === venue.id);
      if (was?.matId && was.matId !== matId) this.submit(was.matId, null);
      if (!matId || (was?.matId === matId && was.assignmentVersion === venue.assignmentVersion
        && was.source === venue.source)) continue;
      this.pending.delete(matId);
      this.last.delete(matId);
      if (was?.matId !== matId || (venue.source === 'uww' && was.source !== 'uww')) {
        site.requireScore(matId);
      }
      site.request(matId);
      if (was?.matId !== matId || was.source !== venue.source) {
        for (const fight of arena.fights.values()) if (fight.matId === matId) this.sent.delete(fight.id);
        this.heartbeat = 0;
      }
    }
  }
}
