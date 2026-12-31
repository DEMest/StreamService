import type { LatLngBounds } from 'leaflet';

const regionKey = 'tournament-map:region';

export const levelColors: Record<string, string> = {
  international: 'bg-red-600', regional: 'bg-blue-600', local: 'bg-zinc-500',
};

function wrap(lng: number) {
  return ((lng + 180) % 360 + 360) % 360 - 180;
}

export function mapBounds(bounds: LatLngBounds) {
  const west = bounds.getWest();
  const east = bounds.getEast();
  const world = east - west >= 360;
  return [world ? -180 : wrap(west), bounds.getSouth(), world ? 180 : wrap(east), bounds.getNorth()]
    .map(value => value.toFixed(7)).join(',');
}

// Достаточно центра региона. Точные координаты зрителя не сохраняем.
export function region(lat: number, lng: number, zoom = 8) {
  return { lat: Math.round(lat * 10) / 10, lng: Math.round(wrap(lng) * 10) / 10, zoom: Math.min(zoom, 8) };
}

export function saveRegion(lat: number, lng: number, zoom: number) {
  try {
    localStorage.setItem(regionKey, JSON.stringify(region(lat, lng, zoom)));
  } catch {
    // В приватном режиме карту можно двигать без сохранения.
  }
}

export function lastRegion() {
  try {
    const { lat, lng, zoom } = JSON.parse(localStorage.getItem(regionKey) ?? 'null') ?? {};
    if (Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180
      && Number.isFinite(zoom) && zoom >= 1 && zoom <= 8) return region(lat, lng, zoom);
  } catch {
    // Без сохранённого региона показываем всю Россию.
  }
}
