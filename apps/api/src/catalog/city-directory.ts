import type { EventMapCoordinatesDto } from '../event/event-map.dto';
import { latin } from './catalog-text';
import cities = require('./cities.json');

type City = EventMapCoordinatesDto & { aliases: string[] };
const index = new Map<string, City | null>();

// Сопоставление строго внутри страны. При неоднозначном названии, например
// Springfield, не выдаём первый найденный город за место проведения.
for (const [iso, rows] of Object.entries(cities)) {
  for (const [lat, lng, ...names] of rows) {
    const city = { lat: Number(lat), lng: Number(lng), aliases: names.map(String) };
    for (const name of city.aliases) {
      const key = iso + '/' + latin(name);
      const old = index.get(key);
      index.set(key, old === undefined || old === city ? city : null);
    }
  }
}

export function knownCity(iso?: string, city?: string | null) {
  return iso && city ? index.get(iso + '/' + latin(city)) : undefined;
}
