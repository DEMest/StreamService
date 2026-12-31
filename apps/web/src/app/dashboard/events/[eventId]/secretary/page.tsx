'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { FormLoading } from '@/components/FormLoading';
import { BoardOffer } from '@/components/dashboard/secretary/BoardOffer';
import { SecretaryAccess, SecretaryProfile, useSecretaryAccess } from '@/components/dashboard/secretary/SecretaryAccess';
import { SecretaryDesk } from '@/components/dashboard/secretary/SecretaryDesk';
import { basicDeskUrl, organizerUrl, subscriptionEnd } from '@/components/dashboard/secretary/secretary';
import { useSecretaryBoard } from '@/components/dashboard/secretary/useSecretaryBoard';
import { buttonClass, ErrorMessage } from '@/components/dashboard/tournament/StudioFields';
import { scoreboardUrl } from '@/lib/scoreboard';
import './secretary.css';

function Secretary({ eventId }: { eventId: string }) {
  const [tab, setTab] = useState<'venues' | 'access'>('venues');
  useEffect(() => {
    if (window.location?.hash === '#access' || window.location?.hash === '#board-payment') setTab('access');
  }, []);
  const { board, noConnection, blocked, send, status, warning, notice } = useSecretaryBoard(eventId);
  const data = board.data;
  const canAssign = !!data?.canAssignSecretaries;
  const admin = useSecretaryAccess(eventId, canAssign);
  const access = canAssign && admin.query.isSuccess ? admin.query.data : undefined;
  if (!data) return <>
    <Link href="/profile" className="studio-back">← Профиль</Link>
    <h1 className="text-2xl font-semibold">Секретарь</h1>
    {noConnection ? <p role="alert" className="text-sm text-studio-red">
      Нет связи с пультом. <button className="underline" onClick={() => void board.refetch()}>Повторить</button>
    </p> : board.isPending ? <FormLoading>Загружаем ковры…</FormLoading>
      : <p role="alert">Пульт недоступен. Проверьте назначение в профиле.</p>}
  </>;

  const accessTab = canAssign && tab === 'access';
  return <>
    <nav aria-label="Навигация секретаря" className="studio-desk-links flex flex-wrap justify-between gap-2 text-sm text-studio-muted">
      {data.organizer
        ? <Link className="hover:text-studio-primary" href={organizerUrl(data.id)}>← К турниру</Link>
        : <Link className="hover:text-studio-primary" href="/profile">← Профиль</Link>}
      {data.isPublished && <Link className="hover:text-studio-primary" target="_blank" rel="noopener" href={scoreboardUrl(data.id)}>
        Табло для зрителей
      </Link>}
    </nav>
    <header className="studio-desk-title">
      <div className="studio-meta">
        <p>Секретарь</p>
        <p role="status" data-warning={warning} className="studio-desk-connection">{accessTab && !noConnection ? 'Доступ' : status}</p>
      </div>
      <h1 data-long={(data.title?.length ?? 0) > 24}>{data.title || 'Турнир без названия'}</h1>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-studio-label">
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
    {canAssign && <div role="group" aria-label="Разделы пульта" className="studio-desk-tabs flex gap-2">
      <button className={`${buttonClass} aria-pressed:border-studio-primary aria-pressed:bg-studio-soft`}
        aria-pressed={!accessTab} onClick={() => setTab('venues')}>Ковры</button>
      <button className={`${buttonClass} aria-pressed:border-studio-primary aria-pressed:bg-studio-soft`}
        aria-pressed={accessTab} onClick={() => setTab('access')}>Доступ</button>
    </div>}
    {canAssign && admin.query.isPending && <p role="status">Загружаем настройки…</p>}
    {!accessTab && access?.venues.some(v => v.replacementRequested) && <p role="status" className="text-sm text-studio-warning">
      Секретарь просит замену. <button className="underline" onClick={() => setTab('access')}>Открыть назначения</button>
    </p>}
    {canAssign && admin.query.isError && <p role="alert" className="text-sm text-studio-red">
      Не удалось загрузить настройки. <button className="underline" onClick={() => void admin.query.refetch()}>Повторить</button>
    </p>}
    {noConnection && <p role="alert" className="text-sm text-studio-warning">
      Нет связи. Ввод заблокирован. <button className="underline" onClick={() => void board.refetch()}>Обновить</button>
    </p>}
    {notice && <p role="alert" className="text-sm text-studio-warning">{notice}</p>}
    {admin.busy && <p role="status">Сохраняем настройки…</p>}
    {canAssign && <ErrorMessage error={admin.error} />}
    {!data.enabled && data.organizer && !canAssign && <div className="space-y-3 text-sm text-studio-label">
      <p>Пульт недоступен. Попросите организатора проверить профиль турнира и подписку.</p>
      <Link href={basicDeskUrl(data.id)} className={buttonClass}>Базовое табло</Link>
    </div>}
    {access && (accessTab || !data.enabled) && <fieldset className="studio-desk-access min-w-0 space-y-4" disabled={admin.busy || blocked}>
      {(!data.enabled || !access.locked) && <SecretaryProfile data={access} change={admin.change} />}
      {data.enabled && access.locked && !access.ended && <BoardOffer eventId={eventId} entry="secretary" subscribed />}
      {accessTab && <SecretaryAccess data={access} change={admin.change} />}
    </fieldset>}
    {data.enabled && !accessTab && <SecretaryDesk board={data} access={access} blocked={blocked || admin.busy}
      warning={warning} status={status} send={send} />}
  </>;
}

export default function SecretaryPage({ params }: { params: { eventId: string } }) {
  return <div className="studio-secretary">
    <Secretary key={params.eventId} eventId={params.eventId} />
  </div>;
}
