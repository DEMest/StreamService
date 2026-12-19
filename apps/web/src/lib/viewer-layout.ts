import type { ApiSchemas } from './api';

export type Preset = ApiSchemas['OverviewLayoutDto']['preset'];
export type Panel = ApiSchemas['MultiviewLayoutDto']['panel'];
export type ScorePosition = ApiSchemas['VenueLayoutDto']['score'];

// Новые камеры идут после расставленных вручную. Пропавшие не оставляют пустых мест.
export function ordered<T>(items: T[], order: string[] | undefined, id: (item: T) => string): T[] {
  if (!order?.length) return items;
  const rank = new Map(order.map((key, index) => [key, index]));
  const position = (item: T) => rank.get(id(item)) ?? order.length;
  return [...items].sort((a, b) => position(a) - position(b));
}
