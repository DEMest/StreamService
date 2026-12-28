'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { useStudioConfirm } from '@/components/dashboard/StudioConfirm';
import { organizerUrl } from '@/components/dashboard/secretary/secretary';
import { SecretaryRequests } from '@/components/dashboard/secretary/SecretaryRequests';
import { buttonClass, inputClass, panelClass, primaryClass } from '@/components/dashboard/tournament/StudioFields';
import { Icon } from '@/components/afisha/Icon';
import './access.css';
import { ExecutorDialog } from '../events/ExecutorDialog';
import { accessKey, accessUrl, deadline, eventNames, hasAssignments, shortId, status, streamName, useAccess, type Executor } from './access';

function Application({ person }: { person: Executor }) {
  const confirm = useStudioConfirm();
  const client = useQueryClient();
  const review = useMutation({
    mutationFn: (decision: 'approve' | 'reject') =>
      api.post(`${accessUrl}/${encodeURIComponent(person.id)}/${decision}`, { version: person.version }),
    onSettled: async () => {
      await Promise.all([accessKey, ['studio-events']].map(queryKey => client.invalidateQueries({ queryKey })));
    },
  });
  if (!person.requestedBy || !person.expiresAt || Date.parse(person.expiresAt) <= Date.now()) return null;
  const applicant = person.requestedBy.displayName + ' · ' + shortId(person);
  async function decide(approve: boolean) {
    const message = approve ? `Открыть доступ для «${applicant}»? Турниры · ${person.events.length}. Каналы с ключами · ${person.streamIds.length}.`
      : `Отклонить заявку «${applicant}»? Ссылка перестанет действовать.`;
    if (await confirm(message, approve ? 'Подтвердить' : 'Отклонить', 'Отмена')) review.mutate(approve ? 'approve' : 'reject');
  }
  return <div className="space-y-2 break-words">
    <p>Заявка · {applicant}</p>
    {!person.requestedBy.publicId && <p>У аккаунта пока нет ID. Сверьте имя с отправителем.</p>}
    <div className="flex flex-wrap gap-2">
      <button className={primaryClass} disabled={review.isPending} onClick={() => void decide(true)}>Подтвердить</button>
      <button className={buttonClass} disabled={review.isPending} onClick={() => void decide(false)}>Отклонить</button>
    </div>
    {review.isError && <p role="alert">{review.error instanceof ApiRequestError ? review.error.message : 'Не удалось сохранить решение.'}</p>}
  </div>;
}

export default function AccessPage() {
  const { data, isPending, isPaused, isError, refetch } = useAccess();
  const [dialog, setDialog] = useState<{ executorId?: string }>();
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const events = eventNames(data?.events ?? []);
  const streams = new Map(data?.streams.map(stream => [stream.id, streamName(stream)]));
  const executors = data?.executors.filter(person => !term || [
    person.nickname, person.displayName, person.email, person.requestedBy?.displayName,
    status(person), shortId(person), person.publicId, person.requestedBy?.publicId,
    ...person.events.map(grant => events.get(grant.eventId)),
    ...person.streamIds.map(id => streams.get(id)),
  ].some(value => value?.toLowerCase().includes(term)));

  return <>
    <div className="studio-access">
      <header className="studio-heading flex flex-wrap items-center justify-between gap-3">
        <h1>Доступы</h1>
        <button type="button" className={primaryClass} onClick={() => setDialog({})}
          aria-haspopup="dialog" disabled={!data || isError}>Дать доступ</button>
      </header>
      <p>Назначайте исполнителей на турниры и каналы, секретарей — на ковры. Зрители видят только организатора.</p>
      {isPending && <p role="status">{isPaused ? 'Ждём подключения к сети…' : 'Загружаем доступы…'}</p>}
      {isError && <p role="alert" className="text-sm text-studio-red">
        Не удалось загрузить доступы. <button className="underline" onClick={() => void refetch()}>Повторить</button>
      </p>}
      {data && !isError && <>
        <SecretaryRequests />
        <div className="studio-access-filter">
          <h2>Исполнители<span className="studio-count">{String(data.executors.length).padStart(2, '0')}</span></h2>
          {!!data.executors.length && <label>
            <Icon name="search" size={19} />
            <input type="search" aria-label="Поиск по исполнителю, турниру или трансляции"
              className={inputClass} placeholder="Найти исполнителя"
              value={search} onChange={e => setSearch(e.target.value)} />
          </label>}
        </div>
        {!executors?.length ? <p role="status" className={`${panelClass} text-studio-muted`}>
          {data.executors.length ? 'По вашему запросу никого не нашли.' : 'Здесь появятся приглашения и права каждого исполнителя. Нажмите «Дать доступ», чтобы пригласить первого.'}
        </p> : <ul className="studio-people">
          {executors.map(person => <li key={person.id}>
            <div className="studio-person space-y-1 break-words">
              <span className="studio-initial" aria-hidden>{Array.from(person.nickname.trim())[0]?.toUpperCase()}</span>
              <h3>{person.nickname}</h3>
              <p className="text-studio-muted">
                {person.displayName ? `Аккаунт · ${person.displayName}` : 'Приглашение'} <span className="text-xs">{shortId(person)}</span>
              </p>
              {person.email && <p className="break-all">{person.email}</p>}
              <p className={!hasAssignments(person) ? 'text-studio-muted' : person.accountId ? 'font-medium text-studio-success' : 'font-medium text-studio-warning'}>
                {status(person)}
              </p>
              {hasAssignments(person) && person.expiresAt && Date.parse(person.expiresAt) > Date.now() &&
                <p className="text-xs text-studio-muted">До {deadline(person.expiresAt)}</p>}
              {person.requestedBy && <Application key={person.version} person={person} />}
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
                  {grant.canUseAssistant && <p className="text-xs text-studio-accent">Разрешён ИИ-помощник</p>}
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
  </>;
}
