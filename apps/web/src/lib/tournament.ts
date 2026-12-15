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

type Calendar = Pick<ApiSchemas['EventFeedCardDto'],
  'startsOn' | 'endsOn' | 'datesPending' | 'plannedStartTime' | 'plannedEndTime' | 'timeZone'>;

export function tournamentDates(event: Calendar): string {
  const { plannedStartTime: start, plannedEndTime: end } = event;
  const time = start && end ? `${start}–${end}` : start ? `с ${start}` : end && `до ${end}`;
  const dates = event.datesPending ? null : calendarDays(event);
  return [dates, time, time && event.timeZone].filter(Boolean).join(' · ') || 'Дата уточняется';
}

// formatRange в Node и WebKit ставит разные тире и суффиксы года.
// При гидратации текст должен совпадать, иначе теряется и цель ссылки #contact.
function calendarDays({ startsOn, endsOn }: Calendar): string {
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
