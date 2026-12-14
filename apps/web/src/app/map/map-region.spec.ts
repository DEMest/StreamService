import type { LatLngBounds } from 'leaflet';
import { lastRegion, mapBounds, saveRegion } from './map-region';

function bounds(west: number, east: number) {
  return {
    getWest: () => west, getEast: () => east, getSouth: () => 40, getNorth: () => 82,
  } as LatLngBounds;
}

it.each([
  [19, 191, [19, 40, -169, 82]],
  [-187, -167, [173, 40, -167, 82]],
  [-270, 230, [-180, 40, 180, 82]],
])('нормализует видимую область от %s до %s для API', (west, east, bbox) => {
  expect(mapBounds(bounds(west, east)).split(',').map(Number)).toEqual(bbox);
});

it('сохраняет только приблизительный центр региона и ограничивает масштаб', () => {
  let stored = '';
  const storage = { getItem: () => stored, setItem: (_: string, value: string) => { stored = value; } };
  Object.assign(globalThis, { localStorage: storage });
  try {
    saveRegion(55.123456, 82.983412, 18);
    expect(JSON.parse(stored)).toEqual({ lat: 55.1, lng: 83, zoom: 8 });
    expect(lastRegion()).toEqual({ lat: 55.1, lng: 83, zoom: 8 });
    stored = '{"lat":91,"lng":83,"zoom":7}';
    expect(lastRegion()).toBeUndefined();
    stored = 'invalid';
    expect(lastRegion()).toBeUndefined();
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
