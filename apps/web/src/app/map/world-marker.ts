import type { ApiSchemas } from '@/lib/api';
import { markerText, markerType } from '@/lib/catalog';

type MapData = ApiSchemas['EventMapDto'];
type Point = MapData['points'][number] | MapData['clusters'][number];

export function pinType(point: Point) {
  const calendarNow = 'count' in point ? point.calendarNow === point.count : Boolean(point.calendarNow);
  return markerType({ marker: point.marker ?? 'upcoming', calendarNow });
}

export function mapResults(data: MapData, world = false) {
  const rows: Point[] = [...data.points, ...data.clusters];
  if (!world) return rows;
  const order = { broadcasting: 0, live: 1, calendar: 2, upcoming: 3, finished: 4 };
  return rows.sort((a, b) => order[pinType(a)] - order[pinType(b)]);
}

// Справочник даёт координаты города. Масштаб 18 предназначен для известной площадки.
export const focusZoom = (cityLevel = false) => cityLevel ? 12 : 18;

const date = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
});

export function mapPointLabel(point: MapData['points'][number]) {
  return [
    point.startsOn && date.format(new Date(point.startsOn)),
    point.ageGroups?.join(', '), point.disciplines?.join(', '),
    point.source === 'historical' ? 'Архив' : point.source === 'uww' ? 'UWW' : '',
  ].filter(Boolean).join(' · ');
}

export function markerTitle(point: Point) {
  if ('count' in point) {
    const action = point.firstEventId ? 'Открыть турниры в этой точке' : 'Приблизить группу турниров';
    return `${action} (${point.count})${point.city ? ' · ' + point.city : ''}. Идут сейчас — ${point.live}. В эфире — ${point.broadcasting}`;
  }
  return [point.title, point.city, markerText[pinType(point)], mapPointLabel(point)].filter(Boolean).join(' · ');
}

// Leaflet вставляет HTMLElement без React. Не добавляем в HTML названия из источников.
export function worldMarker(icon: HTMLElement, point: Point) {
  const type = pinType(point);
  const symbols = {
    broadcasting: 'M6 4Q-1 12 6 20M18 4Q25 12 18 20M9 7Q5 12 9 17M15 7Q19 12 15 17M12 11V13',
    live: 'M5 14a7 7 0 1 1 14 0a7 7 0 1 1 -14 0M12 14V10M10 3H14M12 3V7M17 8L19 6',
    calendar: 'M4 5H20V20H4ZM8 3V7M16 3V7M4 10H20M9 15L11 17L15 13',
    upcoming: 'M4 5H20V20H4ZM8 3V7M16 3V7M4 10H20M8 15H10',
    finished: 'M4 13L9 18L20 6',
  };
  icon.className = 'catalog-pin';
  icon.dataset.status = type;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', symbols[type]);
  svg.append(path);
  icon.append(svg);
  if ('count' in point) icon.append(String(point.count));
}
