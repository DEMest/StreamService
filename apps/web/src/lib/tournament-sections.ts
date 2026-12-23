import { eventPath, type CatalogInfo } from './catalog';

export const labels = {
  overview: 'Обзор', broadcasts: 'Трансляции', schedule: 'Расписание', participants: 'Участники',
  matches: 'Схватки', brackets: 'Турнирные сетки', results: 'Результаты', medals: 'Медальный зачёт', recordings: 'Записи',
};
export type Section = keyof typeof labels;

export function sections(info: CatalogInfo) {
  const categories = info.categories ?? [];
  const historic = info.source === 'historical';
  const remote = categories.length > 0;
  const local = info.source === 'local';
  const available = {
    overview: true,
    broadcasts: info.liveCount > 0,
    schedule: (local && info.boutCount > info.finishedCount) || !!info.scheduleUrl || remote && info.marker !== 'finished',
    participants: (local && info.boutCount > 0) || remote,
    matches: info.boutCount > 0 || remote,
    brackets: categories.some(item => item.bracket),
    results: info.finishedCount > 0 || !!info.resultsUrl || historic || remote && info.marker !== 'upcoming',
    medals: historic || remote && info.marker === 'finished',
    recordings: info.recordingCount > 0,
  };
  return (Object.keys(labels) as Section[]).filter(key => available[key]);
}

export function sectionHref(id: string, section: Section, category?: string | null) {
  const path = eventPath(id);
  if (section === 'broadcasts') return path + '/multiview';
  if (section === 'overview') return path;
  const query = new URLSearchParams({ tab: section });
  if (category) query.set('category', category);
  return `${path}?${query}`;
}
