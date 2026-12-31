import type { ApiSchemas } from './api';

export type Preset = ApiSchemas['OverviewLayoutDto']['preset'];
export type ScorePosition = ApiSchemas['VenueLayoutDto']['score'];

// Новые камеры идут после расставленных вручную. Пропавшие не оставляют пустых мест.
export function ordered<T>(items: T[], order: string[] | undefined, id: (item: T) => string): T[] {
  if (!order?.length) return items;
  const rank = new Map(order.map((key, index) => [key, index]));
  const position = (item: T) => rank.get(id(item)) ?? order.length;
  return [...items].sort((a, b) => position(a) - position(b));
}

const DESKTOP_CAMERAS = 16;
const MOBILE_CAMERAS = 4;

export function groupSources<T>(items: T[], source: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = source(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

// Четверти одного кадра должны попасть на одну страницу. Порядок кнопок
// внутри страницы остаётся таким, каким его задал организатор.
export function cameraPages<T>(items: T[], compact: boolean, source: (item: T) => string): T[][] {
  const limit = compact ? MOBILE_CAMERAS : DESKTOP_CAMERAS;
  if (items.length <= limit) return [items];
  const pages: T[][] = [[]];
  const pageFor = new Map<string, T[]>();
  let count = 0;
  groupSources(items, source).forEach((group, key) => {
    if (count && count + group.length > limit) {
      pages.push([]);
      count = 0;
    }
    pageFor.set(key, pages[pages.length - 1]);
    count += group.length;
  });
  for (const item of items) pageFor.get(source(item))!.push(item);
  return pages;
}
