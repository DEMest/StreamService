'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatPublicId } from '@/components/InvitationRecipient';
import { api, type ApiSchemas } from '@/lib/api';
import { secretaryUrl } from '@/lib/sections';
import { buttonClass, panelClass } from '../tournament/StudioFields';

export function SecretaryRequests() {
  const requests = useQuery({
    queryKey: ['secretary-requests'],
    queryFn: ({ signal }) => api.get<ApiSchemas['SecretaryRequestsDto']>('/v1/org/secretary-requests', { signal }),
    gcTime: 0, retry: false, refetchInterval: 30_000,
  });
  if (requests.isError) return <p role="alert" className="text-sm text-studio-red">
    Не удалось загрузить заявки секретарей. <button className="underline" onClick={() => void requests.refetch()}>Повторить</button>
  </p>;
  if (!requests.data?.items?.length) return null;
  return <section className={panelClass}>
    <h2 className="text-lg font-semibold">Заявки секретарей</h2>
    <ul className="divide-y divide-studio-line">
      {requests.data.items.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
        <div className="min-w-0 break-words">
          <p className="font-medium">{item.displayName}{item.publicId && ` · ${formatPublicId(item.publicId)}`}</p>
          <p>{item.title} · Ковры № {item.venueNumbers.join(', ')}</p>
          <p className="text-studio-muted">До {new Date(item.expiresAt).toLocaleString('ru-RU')}</p>
        </div>
        <Link prefetch={false} className={buttonClass} href={secretaryUrl(item.eventId) + '#access'}>Проверить заявку</Link>
      </li>)}
    </ul>
  </section>;
}
