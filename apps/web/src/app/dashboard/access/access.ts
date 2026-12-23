import { useQuery } from '@tanstack/react-query';
import { channelName } from '@/components/dashboard/channel';
import { formatPublicId } from '@/components/InvitationRecipient';
import { api, type ApiSchemas } from '@/lib/api';

export const accessUrl = '/v1/org/executors';
export const accessKey = ['studio-access'];
export type Access = ApiSchemas['StudioAccessDto'];
export type Executor = ApiSchemas['StudioExecutorDto'];

export function useAccess() {
  return useQuery({
    queryKey: accessKey,
    queryFn: ({ signal }) => api.get<Access>(accessUrl, { signal }),
    gcTime: 0,
    retry: false,
    refetchInterval: 30_000,
  });
}

const eventDate = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC' });

export function eventNames(events: Access['events']) {
  const names = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const event of events) {
    const date = event.datesPending ? '' : eventDate.format(new Date(event.startsOn));
    const label = [event.title || 'Турнир без названия', date].filter(Boolean).join(' · ');
    names.set(event.id, label);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  for (const event of events) {
    const label = names.get(event.id)!;
    if (!event.title || counts.get(label)! > 1) names.set(event.id, label + ' · #' + event.id.slice(-8));
  }
  return names;
}

export function streamName(stream: Access['streams'][number]) {
  return [channelName(stream), stream.name && stream.slug && '/' + stream.slug, !stream.isPublic && 'Закрытая'].filter(Boolean).join(' · ');
}

export function deadline(expiresAt: string) {
  return new Date(expiresAt).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
}

export function hasAssignments(executor: Pick<Executor, 'events' | 'streamIds'>) {
  return !!(executor.events.length || executor.streamIds.length);
}

export function status(executor: Executor) {
  if (!hasAssignments(executor)) return 'Нет назначений';
  if (executor.accountId) return 'Доступ открыт';
  if (!executor.expiresAt || Date.parse(executor.expiresAt) <= Date.now()) {
    return executor.invitationType && executor.invitationType !== 'open' ? 'Приглашение истекло' : 'Ссылка истекла';
  }
  return executor.requestedBy ? 'Ожидает подтверждения' : 'Ожидает принятия';
}

// Имена аккаунтов и ники приглашений могут совпадать.
export function shortId(person: Executor) {
  const id = person.publicId ?? person.requestedBy?.publicId;
  if (id) return formatPublicId(id);
  return '#' + (person.accountId ?? person.id).slice(-8);
}
