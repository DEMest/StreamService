'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatPublicId } from '@/components/InvitationRecipient';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';

export function PublicProfile({ id }: { id: string }) {
  const [notice, setNotice] = useState('');
  const { data, isPending, isPaused, error, refetch } = useQuery({
    queryKey: ['public-profile', id],
    queryFn: ({ signal }) => api.get<ApiSchemas['PublicAccountDto']>('/v1/public/profiles/' + id, { signal }),
    retry: false, gcTime: 0,
  });

  async function copy() {
    try { await navigator.clipboard.writeText(id); setNotice('ID скопирован'); }
    catch { setNotice('Скопируйте номер вручную — ' + id); }
  }

  return <article className="viewer-profile mx-auto !block !max-w-lg space-y-4 text-center">
    {isPending ? <p role="status">{isPaused ? 'Ждём подключения к сети…' : 'Загружаем профиль…'}</p>
      : error instanceof ApiRequestError && error.status === 404 ? <h1>Профиль недоступен</h1>
      : error || !data ? <p role="alert">Не удалось открыть профиль.{' '}
        <button type="button" className="min-h-11 underline" onClick={() => void refetch()}>Повторить</button>
      </p> : <>
        {data.avatarUrl && <img width={112} height={112} className="mx-auto rounded-full" alt="" src={data.avatarUrl} />}
        <h1 className="break-words text-3xl font-semibold">{data.displayName}</h1>
        <p className="text-lg tabular-nums">ID · {formatPublicId(data.publicId)}</p>
        <button type="button" className="min-h-11 rounded-full bg-zinc-900 px-6 text-white"
          onClick={() => void copy()}>Скопировать ID</button>
        {notice && <p role="status">{notice}</p>}
      </>}
  </article>;
}
