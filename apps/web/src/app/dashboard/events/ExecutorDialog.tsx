'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { secretaryUrl } from '@/lib/sections';
import { useStudioConfirm } from '@/components/dashboard/StudioConfirm';
import { InvitationQR, InvitationRecipient, type Recipient } from '@/components/InvitationRecipient';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  buttonClass, ErrorMessage, Field, inputClass, primaryClass, studioEventsUrl,
} from '@/components/dashboard/tournament/StudioFields';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { accessKey, accessUrl, deadline, eventNames, hasAssignments, shortId, status, streamName, useAccess, type Access, type Executor } from '../access/access';
import { initialPermissions, keyNotice, PermissionsFields } from '../access/Permissions';

export type StudioEventItem = ApiSchemas['StudioEventListItemDto'];

export function ExecutionStatus({ event, delegated }: { event: StudioEventItem; delegated?: boolean }) {
  if (delegated) return <p className="mt-1 break-words text-sm font-medium text-studio-accent">
    {`Передан в исполнение · ${event.orgName}`}
    {event.executions?.some(grant => grant.canUseAssistant) && ' · разрешён ИИ-помощник'}
  </p>;
  return <>{event.executions?.map(grant => <p key={grant.id} className="mt-1 break-words text-sm text-studio-muted">
    <span className={grant.pending ? 'text-studio-warning' : 'font-medium text-studio-accent'}>
      {grant.pending ? `Ожидает принятия · ${grant.nickname}` : `Исполнитель · ${grant.nickname}`}
    </span>
    {grant.canAssignSecretaries && ' · может назначать секретарей'}
    {grant.canUseAssistant && ' · разрешён ИИ-помощник'}
  </p>)}</>;
}

type DialogProps = {
  onClose: () => void;
  event?: StudioEventItem;
  draft?: boolean;
  executorId?: string;
};

export function ExecutorDialog({ event, draft, executorId, onClose }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const [selected, setSelected] = useState(executorId ?? event?.executions?.[0]?.id ?? '');
  const { data, isPending, isPaused, isError, refetch } = useAccess();
  const person = data?.executors.find(item => item.id === selected);
  const missing = data && ((selected && !person) || (event && !data.events.some(item => item.id === event.id)));
  const title = event ? event.title || 'Турнир без названия' : draft ? 'Новый турнир' : 'Студия';

  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  return <dialog ref={dialog} aria-labelledby="executor-title"
    onCancel={e => { e.preventDefault(); if (!saving.current) onClose(); }}
    className="studio-modal studio-executor m-auto w-[calc(100%-1.5rem)] max-w-2xl
      overflow-y-auto overscroll-contain bg-studio-panel text-sm">
    <div className="space-y-4 p-4 sm:p-6">
      <header className="sticky top-0 z-10 -mx-4 -mt-4 flex items-start justify-between gap-3 border-b border-studio-line bg-studio-panel px-4 py-3 sm:-mx-6 sm:-mt-6 sm:px-6">
        <div>
          <p className="mb-1 text-studio-muted">{title}</p>
          <h2 id="executor-title" className="text-xl font-semibold text-studio-title">
            {executorId ? 'Настроить доступ' : 'Дать доступ'}
          </h2>
        </div>
        <button type="button" className="px-2 py-1 text-studio-muted hover:underline"
          onClick={() => { if (!saving.current) onClose(); }}>Закрыть</button>
      </header>
      {isPending && <p role="status">{isPaused ? 'Ждём подключения к сети…' : 'Загружаем доступы…'}</p>}
      {isError && !data && <p role="alert" className="text-studio-red">
        Не удалось загрузить доступы. <button className="underline" onClick={() => void refetch()}>Повторить</button>
      </p>}
      {missing && <p role="alert" className="text-studio-red">Доступы изменились. Обновите страницу.</p>}
      {data && !missing && <AccessForm key={selected} data={data} executor={person} saving={saving}
        event={event} draft={draft} choose={executorId ? undefined : setSelected} onClose={onClose} />}
    </div>
  </dialog>;
}

function AccessForm({ data, executor, event, draft, choose, onClose, saving }: DialogProps & {
  data: Access; executor?: Executor; choose?: (id: string) => void; saving: { current: boolean };
}) {
  const client = useQueryClient();
  const confirm = useStudioConfirm();
  // Сохраняем версию на момент открытия, чтобы обновление списка не затёрло чужие правки.
  const [person] = useState(executor);
  const [role, setRole] = useState<'executor' | 'secretary'>('executor');
  const [tournament, setTournament] = useState(event?.id ?? '');
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [nickname, setNickname] = useState(person?.nickname ?? '');
  const [rights, setRights] = useState(() => initialPermissions(person, event?.id, draft));
  const [copyStatus, setCopyStatus] = useState('');
  // Каскадное удаление турнира или канала может не поменять версию исполнителя.
  const changed = person?.version !== executor?.version || person?.events.length !== executor?.events.length
    || person?.streamIds.length !== executor?.streamIds.length;
  const hasRights = rights.createDraft || hasAssignments(rights);
  const valid = role === 'executor' && !!(person || recipient) && !!nickname.trim() && hasRights && !changed;
  const addressed = person ? person.invitationType === 'email' || person.invitationType === 'publicId'
    : recipient?.mode !== 'link';
  const titles = eventNames(data.events);
  const pending = executor?.pendingSecretaryInvitations ?? [];
  const cancelled = pending.filter(({ eventId }) => !rights.events.some(e => e.eventId === eventId && e.canAssignSecretaries));
  const invitations = (rows: typeof pending) => rows.map(row => titles.get(row.eventId) + ' · ' + row.count).join(', ');
  const summary = [
    ...(rights.createDraft ? ['Черновик' + (rights.draftCanAssignSecretaries ? ' + секретари' : '')
      + (rights.draftCanUseAssistant ? ' + ИИ' : '')] : []),
    ...rights.events.map(e => titles.get(e.eventId) + (e.canAssignSecretaries ? ' + секретари' : '')
      + (e.canUseAssistant ? ' + ИИ' : '')),
    ...data.streams.filter(s => rights.streamIds.includes(s.id)).map(s => streamName(s) + ' + ключи'),
  ];
  const change = useMutation({
    mutationKey: rights.createDraft ? ['studio-create-draft'] : ['studio-executor'],
    gcTime: 0,
    mutationFn: async (action: 'save' | 'revoke') => {
      const input = {
        nickname: nickname.trim(), ...rights,
        ...(recipient?.mode === 'profile' && { publicId: recipient.publicId }),
        ...(recipient?.mode === 'email' && { email: recipient.email }),
      } satisfies ApiSchemas['StudioExecutorInputDto'];
      if (!person) return api.post<ApiSchemas['StudioExecutorLinkDto']>(`${studioEventsUrl}/executor-invitations`, input);
      const path = `${accessUrl}/${encodeURIComponent(person.id)}`;
      if (action === 'revoke') {
        await api.delete(`${path}?version=${person.version}`);
        return null;
      }
      const updated = await api.patch<ApiSchemas['StudioExecutorUpdatedDto']>(path, {
        ...input, version: person.version,
      } satisfies ApiSchemas['StudioExecutorPatchDto']);
      return updated.invitation ?? null;
    },
    onSuccess: link => {
      void client.invalidateQueries({ queryKey: ['studio-events'] });
      void client.invalidateQueries({ queryKey: accessKey });
      if (!link) onClose();
    },
    onSettled: () => { saving.current = false; },
  });

  async function submit(action: 'save' | 'revoke') {
    if (saving.current || changed || (action === 'save' && !valid)) return;
    if (person && action === 'revoke') {
      const message = person.accountId
        ? `Отозвать все права исполнителя «${person.nickname}» ${shortId(person)} на турниры и трансляции? Назначения на ковры сохранятся.${pending.length ? ' Закроются приглашения секретарям — ' + invitations(pending) + '.' : ''}${person.streamIds.length ? ' ' + keyNotice : ''}`
        : `Отменить приглашение «${person.nickname}» ${shortId(person)}?`;
      if (!await confirm(message, person.accountId ? 'Отозвать права' : 'Отменить приглашение', 'Оставить')) return;
    }
    saving.current = true;
    change.mutate(action);
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopyStatus('Ссылка скопирована');
    } catch {
      setCopyStatus('Скопируйте ссылку вручную из поля выше.');
    }
  }

  const invitation = change.data;
  if (invitation && !invitation.link) return <>
    <h3 role="status" className="font-semibold text-studio-title">Приглашение отправлено</h3>
    <p>Получатель сможет принять его в личном профиле до {deadline(invitation.expiresAt)}.</p>
    <button type="button" className={primaryClass} onClick={onClose}>Готово</button>
  </>;
  const link = invitation?.link;
  if (link) return <>
    <h3 className="font-semibold text-studio-title">Приглашение готово</h3>
    <p>Передайте ссылку лично исполнителю «{nickname.trim()}». Она действует один раз до {deadline(invitation.expiresAt)}.
      Сверьте имя и ID в «Доступах» перед подтверждением заявки.</p>
    <InvitationQR link={link} />
    <Field label="Одноразовая ссылка">
      <input readOnly autoFocus value={invitation.link} className={inputClass} onFocus={e => e.target.select()} />
    </Field>
    <p className="text-studio-muted">После закрытия окна можно будет создать только новую ссылку.</p>
    {copyStatus && <p role="status">{copyStatus}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={primaryClass} onClick={() => void copy(link)}>Скопировать ссылку</button>
      <button type="button" className={buttonClass} onClick={onClose}>Готово</button>
    </div>
  </>;

  const rolePicker = !person && !draft && <div role="group" aria-label="Роль" className="flex flex-wrap gap-2">
    <button type="button" className={role === 'executor' ? primaryClass : buttonClass}
      aria-pressed={role === 'executor'} onClick={() => setRole('executor')}>Исполнитель</button>
    <button type="button" className={role === 'secretary' ? primaryClass : buttonClass}
      aria-pressed={role === 'secretary'} onClick={() => setRole('secretary')}>Секретарь</button>
  </div>;
  if (role === 'secretary') return <>
    <p className="break-words font-semibold">{data.orgName}</p>
    {rolePicker}
    {titles.size ? <>
      <Field label="Турнир">
        <select className={inputClass} name="secretaryTournament" value={tournament} onChange={e => setTournament(e.target.value)}>
          <option value="">Выберите турнир</option>
          {Array.from(titles, ([id, title]) => <option key={id} value={id}>{title}</option>)}
        </select>
      </Field>
      <p className="text-studio-muted">В разделе «Доступ» на пульте выберите получателя и ковры. Для назначения потребуется ваш пароль.</p>
      {titles.has(tournament) && <Link prefetch={false} className={primaryClass}
        href={secretaryUrl(tournament) + '#access'}>Перейти к назначениям</Link>}
    </> : <p>Сначала создайте турнир и добавьте ковры.</p>}
  </>;

  return <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit('save'); }}>
    <fieldset className="min-w-0 space-y-4" disabled={change.isPending}>
      <p className="break-words font-semibold">{data.orgName}{!rolePicker && ' · Исполнитель'}</p>
      {rolePicker}
      {choose && !!data.executors.length && <Field label="Исполнитель">
        <select className={inputClass} name="executor" value={person?.id ?? ''} onChange={e => choose(e.target.value)}>
          <option value="">Новый исполнитель</option>
          {data.executors.map(item => <option key={item.id} value={item.id}>
            {[item.nickname, shortId(item), item.displayName, (!item.accountId || !hasAssignments(item)) && status(item),
              item.events.some(grant => grant.eventId === event?.id) && 'Уже выбран'].filter(Boolean).join(' · ')}
          </option>)}
        </select>
      </Field>}
      {!person && <InvitationRecipient value={recipient} onChange={next => {
        setRecipient(next);
        if (next?.mode === 'profile') setNickname(next.displayName);
        else if (next?.mode === 'email') setNickname(next.email.split('@')[0].slice(0, 80));
        else if (!next) setNickname('');
      }} />}
      <Field label="Ник исполнителя">
        <input className={inputClass} name="nickname" autoComplete="off" maxLength={80} required
          value={nickname} onChange={e => setNickname(e.target.value)} />
      </Field>
      {person && <p className="text-studio-muted">
        {person.accountId ? `Аккаунт «${person.displayName}» ${shortId(person)}. Изменения вступят в силу сразу.`
          : [status(person), person.displayName, person.email, shortId(person), hasAssignments(person) && person.expiresAt && deadline(person.expiresAt)].filter(Boolean).join(' · ')}
      </p>}
      {person && !person.accountId && <p className="text-studio-warning">
        {addressed ? 'Прежнее приглашение будет заменено новым для того же получателя.'
          : 'После сохранения прежняя ссылка перестанет действовать. Заявка по ней будет отменена. Передайте новую ссылку лично исполнителю.'}
      </p>}
      <PermissionsFields data={data} value={rights} onChange={setRights} previous={person} />
      {!!pending.length && <p className={cancelled.length ? 'text-studio-warning' : 'text-studio-muted'}>
        {cancelled.length ? 'Закроются приглашения секретарям — ' + invitations(cancelled) + '. Действующие назначения сохранятся.'
          : 'Ожидают ответа приглашения секретарям — ' + invitations(pending) + '.'}
      </p>}
      {hasRights && <p className="break-words text-sm"><strong>Итого</strong> · {summary.join(' · ')}</p>}
      {!person?.accountId && <p className="text-studio-muted">Срок приглашения — 24 часа.</p>}
    </fieldset>
    {changed || change.error instanceof ApiRequestError && change.error.status === 409
      ? <p role="alert" className="text-studio-red">Права изменились. Обновите страницу и проверьте доступы ещё раз.</p>
      : <ErrorMessage error={change.error} />}
    {person && <button type="button" className="studio-button studio-remove disabled:opacity-50"
      disabled={changed || change.isPending} onClick={() => void submit('revoke')}>
      {person.accountId ? 'Отозвать весь доступ' : 'Отменить приглашение'}
    </button>}
    <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-2 border-t border-studio-line bg-studio-panel p-4 sm:-mx-6 sm:-mb-6 sm:px-6">
      <span className="text-xs text-studio-muted">{hasRights
        ? `Турниры · ${rights.events.length + Number(!!rights.createDraft)} / Трансляции · ${rights.streamIds.length}`
        : 'Выберите турнир или трансляцию'}</span>
      <button type="submit" className={primaryClass} disabled={!valid || change.isPending}>
        {change.isPending ? 'Сохраняем…' : person?.accountId ? 'Сохранить доступ'
          : addressed ? 'Отправить приглашение' : person ? 'Создать новую ссылку' : 'Создать ссылку'}
      </button>
    </div>
  </form>;
}
