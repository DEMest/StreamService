'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, LockSimple, VideoCamera } from '@phosphor-icons/react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { channelName } from '@/components/dashboard/channel';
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
    return <DashboardLayout section="streams">
      <Link href="/dashboard" className="inline-flex min-h-11 items-center p-4 text-studio-primary">Каналы организации</Link>
    </DashboardLayout>;
  }

  return <DashboardLayout section="channels" delegated hasDelegatedStreams>
    <div className="studio-overview px-4 py-4 sm:px-6 sm:py-8">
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
      <ul className="studio-channel-grid grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {channels.data.map(stream => <li key={stream.id}>
          <Link href={`/dashboard/streams/${encodeURIComponent(stream.id)}`} prefetch={false}
            className="studio-channel flex h-full min-w-0 flex-col gap-3 rounded-xl border border-studio-line bg-studio-inset p-4 no-underline transition-colors hover:border-studio-control">
            <div className="studio-channel-heading flex min-w-0 items-center gap-2">
              <span className="hidden shrink-0 lg:grid"><VideoCamera size={23} aria-hidden /></span>
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <p className="studio-channel-name font-medium text-studio-title">{channelName(stream)}</p>
                <p className="text-sm text-studio-muted">{stream.orgName}{stream.slug && ' · /' + stream.slug}</p>
              </div>
            </div>
            <div className="studio-channel-state flex flex-wrap items-center gap-2 text-xs">
              <span className={`rounded-md px-2 py-1 ${stream.isLive ? 'bg-emerald-500/15 text-studio-success' : 'bg-studio-soft text-studio-muted'}`}>
                {stream.isLive ? 'В эфире' : 'Нет эфира'}
              </span>
              {!stream.isPublic && <span className="inline-flex items-center gap-1 rounded-md bg-studio-soft px-2 py-1 text-studio-label">
                <LockSimple size={14} aria-hidden /> Приватная
              </span>}
              {stream.recordingEnabled && <span className="rounded-md bg-studio-soft px-2 py-1 text-studio-label">Запись включена</span>}
            </div>
            <span className="studio-channel-open inline-flex items-center gap-1 text-sm font-medium text-studio-primary">
              Управлять <ArrowRight size={14} aria-hidden />
            </span>
          </Link>
        </li>)}
      </ul>}
    </div>
  </DashboardLayout>;
}
