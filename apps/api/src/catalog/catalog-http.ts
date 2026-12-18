import { Injectable } from '@nestjs/common';
import axios from 'axios';
import { setTimeout as wait } from 'node:timers/promises';
import { setting } from './catalog-cache';

const origins = {
  rpc: 'https://uwworg-api.uww.org',
  site: 'https://uww.org',
  history: 'https://whatsmat.uww.org',
};

export function retryDelay(value: unknown, now = Date.now()): number {
  const raw = String(value ?? '').trim();
  if (/^\d+$/.test(raw)) return Number(raw) * 1000;
  const time = Date.parse(raw);
  return Number.isFinite(time) ? Math.max(0, time - now) : 1000;
}

type Host = keyof typeof origins;

@Injectable()
export class CatalogHttp {
  private readonly limit = setting('CONCURRENCY', 4, 12);
  private readonly timeout = setting('TIMEOUT_MS', 4500, 10000);
  private busy = 0;
  private readonly queue: Array<() => void> = [];
  private readonly blocked = new Map<Host, number>();

  async request(host: Host, path: string, body?: unknown, action?: string): Promise<string> {
    const url = new URL(path, origins[host]);
    if (url.origin !== origins[host] || url.username || url.password || !path.startsWith('/')
        || path.startsWith('//') || (action && !/^[0-9a-f]{32,64}$/.test(action))) {
      throw new Error('Недопустимый адрес источника');
    }

    if (this.busy < this.limit) this.busy++;
    else {
      if (this.queue.length >= 32) throw new Error('Очередь источника заполнена');
      await new Promise<void>((resolve, reject) => {
        const resume = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => {
          this.queue.splice(this.queue.indexOf(resume), 1);
          reject(new Error('Источник занят'));
        }, this.timeout);
        this.queue.push(resume);
      });
    }
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        if ((this.blocked.get(host) ?? 0) > Date.now()) break;
        // Не принимаем от клиента адреса, cookie, заголовки авторизации и редиректы.
        const res = await axios.request<ArrayBuffer>({
          url: url.href,
          method: body === undefined ? 'GET' : 'POST',
          data: body === undefined ? undefined : JSON.stringify(body),
          headers: {
            'User-Agent': 'LigaLiveCatalog/1.0 (+https://liga-live.ru)',
            ...(action ? {
              'Next-Action': action, Accept: 'text/x-component', Origin: origins.site, 'Content-Type': 'text/plain;charset=UTF-8',
            } : body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          timeout: this.timeout, signal: AbortSignal.timeout(this.timeout), maxRedirects: 0,
          maxContentLength: 4 * 1024 * 1024, responseType: 'arraybuffer', validateStatus: () => true,
        }).catch(() => undefined);
        if (!res) {
          this.blocked.set(host, Date.now() + 5000);
          break;
        }
        if (res.status === 200) {
          const buffer = Buffer.from(res.data);
          if (host === 'history') {
            try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
            catch { return new TextDecoder('windows-1252').decode(buffer); }
          }
          return buffer.toString('utf8');
        }
        if (res.status === 429 || res.status === 503) {
          const delay = retryDelay(res.headers['retry-after']);
          this.blocked.set(host, Date.now() + delay);
          if (attempt || delay > 1000) break;
          await wait(delay);
        } else if (res.status >= 500 && attempt === 0) {
          await wait(250);
        } else break;
      }
      // Ошибки axios содержат URL и тело запроса, их нельзя писать в лог.
      throw new Error('Нет ответа источника каталога');
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.busy--;
    }
  }
}
