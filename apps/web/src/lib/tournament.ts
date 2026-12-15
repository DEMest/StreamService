import type { ApiSchemas } from './api';

export const levels: Record<string, string> = {
  international: 'Международный',
  regional: 'Региональный',
  local: 'Местный',
};

const dayMonth = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', timeZone: 'UTC',
});

export function tournamentStart(startsOn: string) {
  return dayMonth.format(new Date(startsOn));
}

// formatRange в Node и WebKit ставит разные тире и суффиксы года.
// При гидратации текст должен совпадать, иначе теряется и цель ссылки #contact.
export function tournamentDates({ startsOn, endsOn }: Pick<ApiSchemas['EventFeedCardDto'], 'startsOn' | 'endsOn'>): string {
  const start = new Date(startsOn);
  const end = new Date(endsOn);
  const endLabel = `${dayMonth.format(end)} ${end.getUTCFullYear()} г.`;
  if (startsOn === endsOn) return endLabel;
  if (start.getUTCFullYear() !== end.getUTCFullYear()) {
    return `${dayMonth.format(start)} ${start.getUTCFullYear()} г. – ${endLabel}`;
  }
  if (start.getUTCMonth() !== end.getUTCMonth()) return `${dayMonth.format(start)} – ${endLabel}`;
  return `${start.getUTCDate()}–${endLabel}`;
}
