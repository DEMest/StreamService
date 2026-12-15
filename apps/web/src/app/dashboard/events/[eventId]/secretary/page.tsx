'use client';

import Link from 'next/link';
import { useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { SecretaryAccess, SecretaryProfile, useSecretaryAccess } from '@/components/dashboard/secretary/SecretaryAccess';
import { SecretaryDesk } from '@/components/dashboard/secretary/SecretaryDesk';
import { basicDeskUrl, organizerUrl, subscriptionEnd } from '@/components/dashboard/secretary/secretary';
import { useSecretaryBoard } from '@/components/dashboard/secretary/useSecretaryBoard';
import { buttonClass, ErrorMessage } from '@/components/dashboard/tournament/StudioFields';
import { scoreboardUrl } from '@/lib/scoreboard';

function Secretary({ eventId }: { eventId: string }) {
  const [tab, setTab] = useState<'venues' | 'access'>('venues');
  const { board, noConnection, blocked, send, status, notice } = useSecretaryBoard(eventId);
  const admin = useSecretaryAccess(eventId, !!board.data?.organizer);
  const data = board.data;
  const access = admin.query.isSuccess && data?.organizer ? admin.query.data : undefined;
  if (!data) return <>
    <Link href="/profile" className="text-sm text-zinc-400 hover:text-white">← Профиль</Link>
    <h1 className="text-2xl font-semibold">Секретарь</h1>
    {noConnection ? <p role="alert" className="text-sm text-rose-300">
      Нет связи с пультом. <button className="underline" onClick={() => void board.refetch()}>Повторить</button>
    </p> : board.isPending ? <p role="status">Загружаем ковры…</p>
      : <p role="alert">Пульт недоступен. Проверьте назначение в профиле.</p>}
  </>;

  const accessTab = data.organizer && tab === 'access';
  return <>
    <nav className="flex flex-wrap justify-between gap-2 text-sm text-zinc-400">
      {data.organizer
        ? <Link className="hover:text-white" href={organizerUrl(data.id)}>← К турниру</Link>
        : <Link className="hover:text-white" href="/profile">← Профиль</Link>}
      {data.isPublished && <Link className="hover:text-white" target="_blank" rel="noopener" href={scoreboardUrl(data.id)}>
        Табло для зрителей
      </Link>}
    </nav>
    <header className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-sm">
        <p className="font-semibold text-amber-200">Секретарь</p>
        <p role="status" className="text-zinc-300">{noConnection ? 'Нет связи' : accessTab ? 'Доступ' : status}</p>
      </div>
      <h1 className="text-xl font-semibold text-white sm:text-2xl">{data.title}</h1>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-zinc-300">
        <p>{!data.isPublished ? 'Черновик' : data.status === 'live' ? 'Турнир идёт'
          : data.status === 'finished' ? 'Турнир завершён' : 'Турнир ещё не начался'}</p>
        {data.organizer && data.enabled && !data.isPublished && data.venues.length > 0 &&
          <Link className="underline" href={`${organizerUrl(data.id)}?step=3`}>К публикации турнира</Link>}
        {data.organizer && data.enabled && data.isPublished && data.status !== 'finished' &&
          <Link className="underline" href={basicDeskUrl(data.id)}>{data.status === 'waiting' ? 'К запуску турнира' : 'Управление турниром'}</Link>}
        {access?.enabled && <p>Греко-римская борьба{access.secretaryUntil &&
          ` · Подписка по ${subscriptionEnd(access.secretaryUntil)}`}
          {access.locked && ' · Турнир можно довести до конца'}
        </p>}
      </div>
    </header>
    {data.organizer && <div className="flex gap-2">
      <button className={`${buttonClass} aria-pressed:border-brand aria-pressed:bg-brand/10`}
        aria-pressed={!accessTab} onClick={() => setTab('venues')}>Ковры</button>
      <button className={`${buttonClass} aria-pressed:border-brand aria-pressed:bg-brand/10`}
        aria-pressed={accessTab} onClick={() => setTab('access')}>Доступ</button>
    </div>}
    {data.organizer && admin.query.isPending && <p role="status">Загружаем настройки…</p>}
    {data.organizer && admin.query.isError && <p role="alert" className="text-sm text-rose-300">
      Не удалось загрузить настройки. <button className="underline" onClick={() => void admin.query.refetch()}>Повторить</button>
    </p>}
    {noConnection && <p role="alert" className="text-sm text-amber-300">
      Нет связи. Ввод заблокирован. <button className="underline" onClick={() => void board.refetch()}>Обновить</button>
    </p>}
    {notice && <p role="alert" className="text-sm text-amber-300">{notice}</p>}
    {admin.busy && <p role="status">Сохраняем настройки…</p>}
    <ErrorMessage error={admin.error} />
    {access && (accessTab || !data.enabled) && <fieldset className="min-w-0 space-y-4" disabled={admin.busy || blocked}>
      {(!data.enabled || !access.locked) && <SecretaryProfile data={access} change={admin.change} />}
      {accessTab && <SecretaryAccess data={access} change={admin.change} />}
    </fieldset>}
    {data.enabled && !accessTab && <SecretaryDesk board={data} access={access} blocked={blocked || admin.busy}
      noConnection={noConnection} status={status} send={send} />}
  </>;
}

export default function SecretaryPage({ params }: { params: { eventId: string } }) {
  return <DashboardLayout containerClassName="max-w-4xl px-3 sm:px-6">
    <div className="space-y-4 py-5 [overflow-wrap:anywhere] sm:py-8">
      <Secretary key={params.eventId} eventId={params.eventId} />
    </div>
  </DashboardLayout>;
}
