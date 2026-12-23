import type { ApiSchemas } from '@/lib/api';

type StudioEvent = ApiSchemas['StudioTournamentDto'];

export function premiereHint(event: StudioEvent) {
  const missing = [];
  if (!event.title.trim()) missing.push('На шаге «Событие» укажите название турнира.');
  if (!event.venues.length) missing.push('Добавьте хотя бы один ковёр.');
  if (event.bouts.length) {
    if (event.bouts.some(({ red, blue, pendingArenaRound }) => red && blue ? red.id === blue.id : !pendingArenaRound)) {
      missing.push('На шаге «Схватки» укажите обоих спортсменов. Полуфиналы и медальные схватки из Arena могут ждать участников.');
    }
  } else if (!event.secretaryEnabled || event.endedAt) {
    missing.push('Добавьте расписание или включите «Секретаря».');
  }
  return missing.join(' ');
}
