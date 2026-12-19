import { Injectable } from '@nestjs/common';

export function setting(name: string, fallback: number, max: number): number {
  const n = Number(process.env[`CATALOG_${name}`]);
  return Number.isSafeInteger(n) && n > 0 && n <= max ? n : fallback;
}

export const ttl = {
  calendar: (year: number) => {
    const current = new Date().getUTCFullYear();
    return year < current ? setting('HISTORY_TTL', 604800, 2592000)
      : year === current ? setting('CALENDAR_TTL', 3600, 86400) : setting('FUTURE_TTL', 21600, 604800);
  },
  active: () => setting('ACTIVE_TTL', 60, 300),
  results: () => setting('RESULTS_TTL', 86400, 604800),
  search: () => setting('SEARCH_TTL', 600, 3600),
  athlete: () => setting('ATHLETE_TTL', 86400, 86400),
};

type Entry = { value: unknown; expires: number; bytes: number };

// В k3s один процесс API. Кэш восстанавливается по запросу, без импорта архива на старте.
@Injectable()
export class CatalogCache {
  private readonly items = new Map<string, Entry>();
  private readonly loading = new Map<string, Promise<unknown>>();
  private bytes = 0;
  private readonly capacity = setting('CACHE_ITEMS', 512, 4096);
  private readonly maxSize = setting('CACHE_MB', 32, 128) * 1024 * 1024;

  private drop(key: string) {
    const entry = this.items.get(key);
    if (entry) this.bytes -= entry.bytes;
    this.items.delete(key);
  }

  private read(key: string) {
    const item = this.items.get(key);
    if (item && item.expires <= Date.now()) {
      this.drop(key);
      return;
    }
    return item;
  }

  peek<T>(key: string) {
    return this.read(key)?.value as T | undefined;
  }

  keys(prefix: string): string[] {
    return [...this.items.keys()].filter(key => key.startsWith(prefix) && this.read(key));
  }

  async load<T>(key: string, seconds: number, read: () => Promise<T>): Promise<T> {
    const item = this.read(key);
    if (item) {
      this.items.delete(key);
      this.items.set(key, item);
      return item.value as T;
    }
    const pending = this.loading.get(key);
    if (pending) return pending as Promise<T>;
    if (this.loading.size >= 128) throw new Error('Очередь каталога заполнена');

    const promise = Promise.resolve().then(read).then(value => {
      const bytes = Buffer.byteLength(JSON.stringify(value) ?? '') + Buffer.byteLength(key);
      if (bytes <= this.maxSize && seconds > 0) {
        while (this.items.size >= this.capacity || this.bytes + bytes > this.maxSize) {
          this.drop(this.items.keys().next().value);
        }
        this.items.set(key, { value, bytes, expires: Date.now() + seconds * 1000 });
        this.bytes += bytes;
      }
      return value;
    }).finally(() => this.loading.delete(key));
    this.loading.set(key, promise);
    return promise;
  }
}
