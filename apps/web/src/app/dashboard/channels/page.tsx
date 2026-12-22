'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChannelRow } from '@/components/dashboard/ChannelRow';
import { useMeQuery } from '@/hooks/useMe';
import { api, type ApiSchemas } from '@/lib/api';
import '../channels.css';

export default function ChannelsPage() {
  const me = useMeQuery();
  const channels = useQuery({
    queryKey: ['delegated-streams', me.data?.account?.id],
    queryFn: ({ signal }) => api.get<ApiSchemas['StudioChannelDto'][]>('/v1/me/streams', { signal }),
    enabled: me.isSuccess && me.data.role === 'account' && !!me.data.account?.id,
    gcTime: 0,
    retry: false,
    refetchInterval: 15_000,
  });

  if (me.isSuccess && me.data.role === 'org_admin') {
    return <>
      <Link href="/dashboard" className="inline-flex min-h-11 items-center p-4 text-studio-primary">Каналы организации</Link>
    </>;
  }

  return <>
    <div className="studio-overview studio-delegated">
      <header className="studio-heading mb-5">
        <p className="catalog-kicker text-studio-muted">Студия</p>
        <h1 className="text-2xl font-semibold text-studio-title">Трансляции</h1>
      </header>
      {me.isSuccess && !me.data.account?.id ? <p className="text-sm text-studio-muted">
        Для доступа к трансляциям нужен личный профиль.
      </p> : me.isError || channels.isError ? <p role="alert" className="text-sm text-studio-danger">
        Не удалось загрузить трансляции. <button type="button" className="min-h-11 underline"
          onClick={() => me.isError ? void me.refetch() : void channels.refetch()}>Повторить</button>
      </p> : channels.isPending ? <p role="status" className="text-sm text-studio-muted">
        {me.isPaused || channels.isPaused ? 'Ждём подключения к сети…' : 'Загружаем трансляции…'}
      </p> : channels.data.length === 0 ? <p className="text-sm text-studio-muted">Вам пока не открыли доступ к трансляциям.</p> :
      <ul className="studio-channel-list">
        {channels.data.map(stream => <ChannelRow key={stream.id} stream={stream} />)}
      </ul>}
    </div>
  </>;
}
