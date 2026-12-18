// Узкая проекция Natural Earth 5.1.2, Public Domain. Исходный GeoJSON в Git не нужен.
// https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_populated_places.geojson
// node apps/api/scripts/catalog-cities.mjs /path/to/ne_10m_populated_places.geojson
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const raw = readFileSync(process.argv[2]);
if (createHash('sha256').update(raw).digest('hex') !== '9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b') {
  throw new Error('Проверьте версию и контрольную сумму справочника');
}
const byCountry = new Map();
for (const { properties: p } of JSON.parse(raw).features) {
  const { ISO_A2: iso, LATITUDE: lat, LONGITUDE: lng } = p;
  if (!/^[A-Z]{2}$/.test(iso) || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
  const names = new Set([p.NAME, p.NAMEASCII, p.NAME_EN, p.NAME_RU].filter(Boolean));
  if (!names.size) continue;
  if (!byCountry.has(iso)) byCountry.set(iso, []);
  byCountry.get(iso).push([+lat.toFixed(4), +lng.toFixed(4), p.ADM1NAME || '', ...names]);
}
const rows = [...byCountry.keys()].sort().map(key => `  "${key}": ${JSON.stringify(byCountry.get(key))}`);
writeFileSync(new URL('../src/catalog/cities.json', import.meta.url), `{\n${rows.join(',\n')}\n}\n`);
