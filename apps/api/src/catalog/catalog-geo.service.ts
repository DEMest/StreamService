import { Injectable } from '@nestjs/common';
import { photon, toResult } from '../common/photon';
import { PrismaService } from '../prisma/prisma.service';
import type { EventMapCoordinatesDto } from '../event/event-map.dto';
import { CatalogCache } from './catalog-cache';
import { countryCode, countryName, latin } from './catalog-text';
import { knownCity } from './city-directory';
import { WorldCard } from './local-events';

type Place = { countryCode: string; city: string };
type Point = EventMapCoordinatesDto;

@Injectable()
export class CatalogGeoService {
  private active = 0;

  constructor(private readonly prisma: PrismaService, private readonly cache: CatalogCache) {}

  async locate(items: WorldCard[]) {
    const missing = new Map<string, { place: Place; items: WorldCard[] }>();
    for (const item of items) {
      const c = item.catalog;
      if (c.lat != null && c.lng != null || !item.city || !c.countryCode) continue;
      const known = knownCity(c.countryCode, item.city);
      if (known) {
        c.lat = known.lat;
        c.lng = known.lng;
        c.cityLevel = true;
        continue;
      }
      if (known === null) continue;
      const place = { countryCode: c.countryCode, city: latin(item.city) };
      if (!place.city) continue;
      const key = place.countryCode + '/' + place.city;
      if (!missing.has(key)) missing.set(key, { place, items: [] });
      missing.get(key).items.push(item);
    }
    if (!missing.size) return;
    const saved = await this.prisma.catalogCity.findMany({
      where: { city: { in: [...missing.values()].map(({ place }) => place.city) } },
    });
    const byKey = new Map<string, Point>(saved.map(p => [p.countryCode + '/' + p.city, p]));
    const url = process.env.GEOCODER_URL?.trim();
    // Не ставим тысячи запросов в очередь общего со Студией геокодера.
    // На следующем открытии уже известные города берутся из БД/кэша.
    await Promise.all([...missing].map(async ([key, { place, items }]) => {
      let point = byKey.get(key);
      if (!point && url) {
        try {
          point = await this.cache.load('city:' + key, 86400, () => this.lookup(url, place, items[0].city));
        } catch { /* Нет надёжных координат. Карточка остаётся в каталоге. */ }
      }
      if (point) for (const item of items) {
        item.catalog.lat = point.lat;
        item.catalog.lng = point.lng;
        item.catalog.cityLevel = true;
      }
    }));
  }

  private async lookup(url: string, place: Place, name: string): Promise<Point | undefined> {
    if (this.active >= 2) throw new Error('Геокодер занят');
    this.active++;
    try {
      const features = await photon(url, `${name}, ${countryName(place.countryCode)}`);
      const results = features.flatMap(feature => {
        const p = feature?.properties;
        if (!p || !['city', 'town', 'village', 'locality'].includes(String(p.type))) return [];
        const code = countryCode(String(p.countrycode || p.country || ''));
        if (code !== place.countryCode || latin(String(p.name ?? p.city ?? '')) !== place.city) return [];
        return toResult(feature);
      });
      if (results.length !== 1) return;
      const { lat, lng } = results[0];
      return this.prisma.catalogCity.upsert({
        where: { countryCode_city: place }, create: { ...place, lat, lng }, update: {},
      });
    } finally { this.active--; }
  }
}
