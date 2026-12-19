'use client';

import Link from 'next/link';
import { useState } from 'react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { organizerUrl } from '@/components/dashboard/secretary/secretary';
import { buttonClass, inputClass, panelClass, primaryClass } from '@/components/dashboard/tournament/StudioFields';
import { ExecutorDialog } from '../events/ExecutorDialog';
import { deadline, eventNames, hasAssignments, shortId, status, streamName, useAccess } from './access';

export default function AccessPage() {
  const { data, isPending, isError, refetch } = useAccess();
  const [dialog, setDialog] = useState<{ executorId?: string }>();
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const events = eventNames(data?.events ?? []);
  const streams = new Map(data?.streams.map(stream => [stream.id, streamName(stream)]));
  const executors = data?.executors.filter(person => !term || [
    person.nickname, person.displayName, status(person), shortId(person),
    ...person.events.map(grant => events.get(grant.eventId)),
    ...person.streamIds.map(id => streams.get(id)),
  ].some(value => value?.toLowerCase().includes(term)));

  return <DashboardLayout section="access" containerClassName="max-w-4xl px-4 sm:px-6 lg:max-w-6xl">
    <div className="space-y-5 py-4 [overflow-wrap:anywhere] max-lg:[&_button]:min-h-11 sm:py-8">
      <div className="flex items-center justify-between gap-4 text-sm text-studio-muted lg:hidden">
        <Link className="py-3" href="/dashboard">← Студия</Link>
        <Link className="py-3" href="/dashboard/events">Турниры</Link>
      </div>
      <header className="studio-heading flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="catalog-kicker hidden lg:block">Студия</p>
          <h1 className="text-2xl font-semibold text-studio-title">Доступы</h1>
        </div>
        <button type="button" className={primaryClass} onClick={() => setDialog({})}
          aria-haspopup="dialog" disabled={!data || isError}>Дать доступ</button>
      </header>
      <p className="text-sm text-studio-muted">Можно назначить нескольких исполнителей на один турнир или трансляцию. Зрители видят только организатора.</p>
      {isPending && <p role="status">Загружаем доступы…</p>}
      {isError && <p role="alert" className="text-sm text-studio-red">
        Не удалось загрузить доступы. <button className="underline" onClick={() => void refetch()}>Повторить</button>
      </p>}
      {data && !isError && <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold text-studio-title">Исполнители <span className="text-studio-muted">{data.executors.length}</span></h2>
          {!!data.executors.length && <input type="search" aria-label="Поиск по исполнителю, турниру или трансляции"
            className={`${inputClass} sm:max-w-sm`} placeholder="Исполнитель, турнир или трансляция"
            value={search} onChange={e => setSearch(e.target.value)} />}
        </div>
        {!executors?.length ? <p role="status" className={`${panelClass} text-studio-muted`}>
          {data.executors.length ? 'По вашему запросу никого не нашли.' : 'Здесь появятся приглашения и права каждого исполнителя. Нажмите «Дать доступ», чтобы пригласить первого.'}
        </p> : <ul className="max-lg:space-y-3 lg:divide-y lg:divide-studio-line lg:border-y lg:border-studio-line">
          {executors.map(person => <li key={person.id}
            className="grid items-start gap-4 py-5 text-sm max-lg:rounded-xl max-lg:border max-lg:border-studio-line max-lg:bg-studio-panel max-lg:px-4 sm:grid-cols-2 lg:grid-cols-[1fr_1.4fr_1fr_auto]">
            <div className="space-y-1 sm:max-lg:col-span-2">
              <h3 className="text-lg font-semibold text-studio-title">{person.nickname}</h3>
              <p className="text-studio-muted">
                {person.displayName ? `Аккаунт · ${person.displayName}` : 'Приглашение'} <span className="text-xs">{shortId(person)}</span>
              </p>
              <p className={!hasAssignments(person) ? 'text-studio-muted' : person.accountId ? 'font-medium text-studio-success' : 'font-medium text-studio-warning'}>
                {status(person)}
              </p>
              {hasAssignments(person) && person.expiresAt && Date.parse(person.expiresAt) > Date.now() &&
                <p className="text-xs text-studio-muted">До {deadline(person.expiresAt)}</p>}
            </div>
            <div>
              <h4 className="mb-1 font-semibold text-studio-title">Турниры</h4>
              {!person.events.length && <p className="text-studio-muted">Нет доступа</p>}
              <ul className="space-y-2">
                {person.events.map(grant => <li key={grant.eventId}>
                  <Link prefetch={false} href={organizerUrl(grant.eventId)} className="hover:underline">
                    {events.get(grant.eventId)}
                  </Link>
                  <p className={grant.canAssignSecretaries ? 'text-xs text-studio-accent' : 'text-xs text-studio-muted'}>
                    {grant.canAssignSecretaries ? 'Может назначать секретарей' : 'Без назначения секретарей'}
                  </p>
                </li>)}
              </ul>
            </div>
            <div>
              <h4 className="mb-1 font-semibold text-studio-title">Трансляции</h4>
              {!person.streamIds.length && <p className="text-studio-muted">Нет доступа</p>}
              <ul className="space-y-2">
                {person.streamIds.map(id => <li key={id}>
                  <Link prefetch={false} href={`/dashboard/streams/${encodeURIComponent(id)}`} className="hover:underline">{streams.get(id)}</Link>
                </li>)}
              </ul>
              {!!person.streamIds.length && <p className="text-xs text-studio-muted">Управление и ключи</p>}
            </div>
            <button type="button" className={buttonClass} aria-label={`Настроить доступ · ${person.nickname}`}
              aria-haspopup="dialog" onClick={() => setDialog({ executorId: person.id })}>Настроить</button>
          </li>)}
        </ul>}
      </>}
    </div>
    {dialog && <ExecutorDialog executorId={dialog.executorId} onClose={() => setDialog(undefined)} />}
  </DashboardLayout>;
}
