import type { ApiSchemas } from '@/lib/api';
import { secretaryUrl } from '@/lib/sections';
import { basicDeskUrl, organizerUrl } from '../secretary/secretary';

type Topic = NonNullable<ApiSchemas['StudioChatDto']['topic']>;
type Section = ApiSchemas['StudioChatInputDto']['section'];

export function studioSection(path: string): Section {
  if (path.startsWith('/dashboard/streams/')) return 'stream';
  if (path.endsWith('/secretary')) return 'secretary';
  if (path === '/dashboard/scoreboard') return 'scoreboard';
  if (path.startsWith('/dashboard/events/')) return 'event';
  if (path === '/dashboard/events') return 'events';
  return 'studio';
}

// Модель выбирает только тему. Адрес строим из известных маршрутов самой Студии.
export function studioLink(topic: Topic, path: string, eventId?: string) {
  const events = { href: '/dashboard/events', label: 'К турнирам' };
  const streams = { href: '/dashboard#channels', label: 'К каналам' };
  switch (topic) {
    case 'channels': return streams;
    case 'broadcast':
    case 'recording':
    case 'access':
      if (studioSection(path) !== 'stream') return streams;
      return topic === 'access'
        ? { href: path + '#access', label: 'К настройке доступа' }
        : { href: path + '#broadcast', label: 'К параметрам трансляции' };
    case 'organization': return { href: '/dashboard#organization', label: 'К настройкам организации' };
    case 'chat': return { href: '/dashboard#chat', label: 'К настройкам чата' };
    case 'events': return events;
    case 'scoreboard': return { href: eventId ? basicDeskUrl(eventId) : '/dashboard/scoreboard', label: 'К табло' };
    case 'secretary': return eventId ? { href: secretaryUrl(eventId), label: 'Открыть секретаря' } : events;
    case 'venues':
    case 'bouts':
    case 'premiere':
      if (!eventId) return events;
      return topic === 'venues'
        ? { href: organizerUrl(eventId) + '?step=2', label: 'К коврам' }
        : { href: organizerUrl(eventId) + '?step=3', label: 'К схваткам и премьере' };
  }
}
