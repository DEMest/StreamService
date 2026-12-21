'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  buttonClass, ErrorMessage, Field, inputClass, primaryClass, studioEventsUrl,
} from '@/components/dashboard/tournament/StudioFields';
import { api, type ApiSchemas } from '@/lib/api';

export type StudioEventItem = ApiSchemas['StudioEventListItemDto'];

function deadline(expiresAt: string) {
  return new Date(expiresAt).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
}

export function ExecutionStatus({ event, delegated }: { event: StudioEventItem; delegated?: boolean }) {
  const { execution, orgName } = event;
  const label = delegated ? orgName : execution?.nickname;
  if (!label) return null;
  return <p className="mt-1 break-words text-sm font-medium text-studio-accent">
    {execution?.pending ? `Ожидает принятия · ${label}` : `Передан в исполнение · ${label}`}
    {execution?.expiresAt && ` · до ${deadline(execution.expiresAt)}`}
  </p>;
}

export function ExecutorDialog({ event, onClose }: { event?: StudioEventItem; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const current = event?.execution;
  const [nickname, setNickname] = useState(current?.pending ? current.nickname : '');
  const [copyStatus, setCopyStatus] = useState('');
  const saving = useRef(false);
  const change = useMutation({
    mutationKey: event ? ['studio-executor', event.id] : ['studio-create-draft'],
    gcTime: 0,
    mutationFn: async (action: 'invite' | 'revoke') => {
      if (action === 'revoke' && event) {
        await api.delete(`${studioEventsUrl}/${encodeURIComponent(event.id)}/executor`);
        return null;
      }
      return api.post<ApiSchemas['StudioExecutorLinkDto']>(`${studioEventsUrl}/executor-invitations`, {
        nickname: nickname.trim(), ...(event && { eventId: event.id }),
      });
    },
    onSuccess: link => {
      void client.invalidateQueries({ queryKey: ['studio-events'] });
      if (!link) onClose();
    },
    onSettled: () => { saving.current = false; },
  });
  const invitation = change.data;

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  function submit(action: 'invite' | 'revoke') {
    if (saving.current || (action === 'invite' && !nickname.trim())) return;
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

  return <dialog ref={dialog} aria-labelledby="executor-title"
    onCancel={e => { e.preventDefault(); if (!saving.current) onClose(); }}
    className="studio-modal m-auto w-[calc(100%-2rem)] max-w-lg space-y-4 overflow-y-auto overscroll-contain rounded-2xl border border-studio-line bg-studio-panel p-5 text-sm text-studio-body shadow-2xl backdrop:bg-black/60 sm:p-6">
    <header>
      <p className="mb-1 break-words text-studio-muted">{event ? event.title || 'Турнир без названия' : 'Новый турнир'}</p>
      <h2 id="executor-title" className="text-xl font-semibold text-studio-title">
        {invitation ? 'Приглашение готово' : current ? 'Исполнитель турнира' : 'Передать в исполнение'}
      </h2>
    </header>
    {invitation ? <>
      <p className="break-words">Передайте ссылку лично исполнителю «{nickname.trim()}». Она действует один раз до {deadline(invitation.expiresAt)}.</p>
      <Field label="Одноразовая ссылка">
        <input readOnly autoFocus value={invitation.link} className={inputClass} onFocus={e => e.target.select()} />
      </Field>
      <p className="text-studio-muted">После закрытия окна можно будет создать только новую ссылку.</p>
      {copyStatus && <p role="status">{copyStatus}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryClass} onClick={() => void copy(invitation.link)}>Скопировать ссылку</button>
        <button type="button" className={buttonClass} onClick={onClose}>Готово</button>
      </div>
    </> : <form className="space-y-4" onSubmit={e => { e.preventDefault(); submit('invite'); }}>
      {event && current && <ExecutionStatus event={event} />}
      <p>{!event && 'Создадим пустой черновик. '}Исполнитель сможет редактировать, публиковать и проводить турнир. Зрители увидят только организатора.</p>
      <Field label={current && !current.pending ? 'Ник нового исполнителя' : 'Ник исполнителя'}>
        <input className={inputClass} name="nickname" autoComplete="off" maxLength={80} required
          disabled={change.isPending} value={nickname} onChange={e => setNickname(e.target.value)} />
      </Field>
      <p className="text-studio-muted">По ссылке можно войти или зарегистрироваться в течение 24 часов. Доступ получит тот, кто первым примет приглашение, независимо от ника.</p>
      {current && <p className="text-studio-warning">
        {current.pending ? 'Новая ссылка сразу отменит предыдущую.' : 'Новая ссылка сразу лишит прежнего исполнителя права управлять турниром. Назначения на ковры сохранятся. Их можно изменить в разделе «Секретарь».'}
      </p>}
      <ErrorMessage error={change.error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass} disabled={change.isPending || !nickname.trim()}>
          {change.isPending ? 'Сохраняем…' : current ? 'Создать новую ссылку' : 'Создать ссылку'}
        </button>
        <button type="button" className={buttonClass} disabled={change.isPending} onClick={onClose}>Закрыть</button>
      </div>
      {current && <button type="button" className="min-h-10 text-studio-red hover:underline disabled:opacity-50"
        disabled={change.isPending} onClick={() => submit('revoke')}>
        {current.pending ? 'Отменить приглашение' : 'Вернуть себе'}
      </button>}
    </form>}
  </dialog>;
}
