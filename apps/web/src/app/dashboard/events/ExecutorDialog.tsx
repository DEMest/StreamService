'use client';

import { useEffect, useRef, useState } from 'react';
import { useStudioConfirm } from '@/components/dashboard/StudioConfirm';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  buttonClass, ErrorMessage, Field, inputClass, primaryClass, studioEventsUrl,
} from '@/components/dashboard/tournament/StudioFields';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { accessKey, accessUrl, deadline, hasAssignments, shortId, status, useAccess, type Access, type Executor } from '../access/access';
import { initialPermissions, keyNotice, PermissionsFields } from '../access/Permissions';

export type StudioEventItem = ApiSchemas['StudioEventListItemDto'];

export function ExecutionStatus({ event, delegated }: { event: StudioEventItem; delegated?: boolean }) {
  if (delegated) return <p className="mt-1 break-words text-sm font-medium text-studio-accent">
    {`Передан в исполнение · ${event.orgName}`}
  </p>;
  return <>{event.executions?.map(grant => <p key={grant.id} className="mt-1 break-words text-sm text-studio-muted">
    <span className={grant.pending ? 'text-studio-warning' : 'font-medium text-studio-accent'}>
      {grant.pending ? `Ожидает принятия · ${grant.nickname}` : `Исполнитель · ${grant.nickname}`}
    </span>
    {grant.canAssignSecretaries && ' · может назначать секретарей'}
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

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  return <dialog ref={dialog} aria-labelledby="executor-title"
    onCancel={e => { e.preventDefault(); if (!saving.current) onClose(); }}
    className="studio-modal studio-executor m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto overscroll-contain rounded-2xl border border-studio-line bg-studio-panel text-sm text-studio-body shadow-2xl [overflow-wrap:anywhere] backdrop:bg-black/60 max-lg:[&_button]:min-h-11">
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
  const [nickname, setNickname] = useState(person?.nickname ?? '');
  const [rights, setRights] = useState(() => initialPermissions(person, event?.id, draft));
  const [copyStatus, setCopyStatus] = useState('');
  // Каскадное удаление турнира или канала может не поменять версию исполнителя.
  const changed = person?.version !== executor?.version || person?.events.length !== executor?.events.length
    || person?.streamIds.length !== executor?.streamIds.length;
  const hasRights = rights.createDraft || hasAssignments(rights);
  const valid = !!nickname.trim() && hasRights && !changed;
  const change = useMutation({
    mutationKey: rights.createDraft ? ['studio-create-draft'] : ['studio-executor'],
    gcTime: 0,
    mutationFn: async (action: 'save' | 'revoke') => {
      const input = { nickname: nickname.trim(), ...rights } satisfies ApiSchemas['StudioExecutorInputDto'];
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
        ? `Отозвать все права исполнителя «${person.nickname}» ${shortId(person)} на турниры и трансляции? Назначения на ковры сохранятся.${person.streamIds.length ? ' ' + keyNotice : ''}`
        : `Отменить приглашение «${person.nickname}» ${shortId(person)}?`;
      if (!await confirm(message, person.accountId ? 'Отозвать права' : 'Отменить приглашение')) return;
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
  if (invitation) return <>
    <h3 className="font-semibold text-studio-title">Приглашение готово</h3>
    <p>Передайте ссылку лично исполнителю «{nickname.trim()}». Она действует один раз до {deadline(invitation.expiresAt)}.</p>
    <Field label="Одноразовая ссылка">
      <input readOnly autoFocus value={invitation.link} className={inputClass} onFocus={e => e.target.select()} />
    </Field>
    <p className="text-studio-muted">После закрытия окна можно будет создать только новую ссылку.</p>
    {copyStatus && <p role="status">{copyStatus}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={primaryClass} onClick={() => void copy(invitation.link)}>Скопировать ссылку</button>
      <button type="button" className={buttonClass} onClick={onClose}>Готово</button>
    </div>
  </>;

  return <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit('save'); }}>
    <fieldset className="min-w-0 space-y-4" disabled={change.isPending}>
      {choose && !!data.executors.length && <Field label="Исполнитель">
        <select className={inputClass} name="executor" value={person?.id ?? ''} onChange={e => choose(e.target.value)}>
          <option value="">Новый исполнитель</option>
          {data.executors.map(item => <option key={item.id} value={item.id}>
            {[item.nickname, shortId(item), item.displayName, (!item.accountId || !hasAssignments(item)) && status(item),
              item.events.some(grant => grant.eventId === event?.id) && 'Уже выбран'].filter(Boolean).join(' · ')}
          </option>)}
        </select>
      </Field>}
      <Field label="Ник исполнителя">
        <input className={inputClass} name="nickname" autoComplete="off" maxLength={80} required
          value={nickname} onChange={e => setNickname(e.target.value)} />
      </Field>
      {person ? <p className="text-studio-muted">
        {person.accountId ? `Аккаунт «${person.displayName}» ${shortId(person)}. Изменения вступят в силу сразу.`
          : [status(person), shortId(person), hasAssignments(person) && person.expiresAt && deadline(person.expiresAt)].filter(Boolean).join(' · ')}
      </p> : <p className="text-studio-muted">Доступ получит первый, кто примет приглашение, независимо от ника. По ссылке можно войти или зарегистрироваться в течение 24 часов.</p>}
      {person && !person.accountId && <p className="text-studio-warning">
        После сохранения прежняя ссылка перестанет действовать. Передайте новую ссылку лично исполнителю.
        Доступ получит первый, кто примет приглашение, независимо от ника.
      </p>}
      <PermissionsFields data={data} value={rights} onChange={setRights} previous={person} />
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
        {change.isPending ? 'Сохраняем…' : !person ? 'Создать ссылку' : person.accountId ? 'Сохранить доступ' : 'Создать новую ссылку'}
      </button>
    </div>
  </form>;
}
