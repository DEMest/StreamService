'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import { organizerUrl } from '../secretary/secretary';
import { ErrorMessage, Field, buttonClass, inputClass, panelClass, studioEventsUrl } from './StudioFields';

const statusKey = ['studio-assistant-status'];
const assistantUrl = `${studioEventsUrl}/assistant`;

export function useDraft(edit?: { eventId: string; dirty: boolean; saved: () => void }) {
  const eventId = edit?.eventId;
  const router = useRouter();
  const client = useQueryClient();
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [busy, setBusy] = useState<'blank' | 'assistant'>();
  const [error, setError] = useState<unknown>();

  async function save(prompt?: string) {
    if (pending.current || (edit && !prompt)) return;
    if (edit?.dirty && !window.confirm('Помощник обновит сохранённый черновик. Несохранённые правки будут потеряны. Продолжить?')) return;
    pending.current = true;
    setBusy(prompt ? 'assistant' : 'blank');
    setError(null);
    try {
      const { id } = prompt
        ? await api.post<ApiSchemas['StudioSavedDto']>(assistantUrl, {
          prompt, ...(eventId && { eventId }), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
        : await api.post<ApiSchemas['StudioSavedDto']>(`${studioEventsUrl}/drafts`);
      void client.invalidateQueries({ queryKey: ['studio-events'] });
      if (!mounted.current) {
        if (edit) void client.invalidateQueries({ queryKey: ['studio-event', eventId] });
        return;
      }
      const url = `${organizerUrl(id)}?step=1`;
      if (edit) {
        router.replace(url, { scroll: false });
        // Сбрасываем и локальные значения формы, и кеш. При ошибке чтения
        // можно повторить GET, не отправляя описание в DeepSeek второй раз.
        await client.resetQueries({ queryKey: ['studio-event', eventId] });
        edit.saved();
      } else {
        router.push(url);
      }
    } catch (reason) {
      setError(reason);
      pending.current = false;
      setBusy(undefined);
    }
  }

  return { busy, error, save, eventId };
}

type Messages = ApiSchemas['StudioTournamentDto']['assistantMessages'];

export function DraftAssistant({ draft, messages = [], disabled }: {
  draft: ReturnType<typeof useDraft>; messages?: Messages; disabled?: boolean;
}) {
  const [prompt, setPrompt] = useState('');
  const [open, setOpen] = useState(messages.length > 0);
  const history = useRef<HTMLOListElement>(null);
  const { data } = useQuery({
    queryKey: statusKey,
    queryFn: () => api.get<ApiSchemas['StudioAssistantStatusDto']>(`${assistantUrl}/status`),
    retry: false,
  });
  useEffect(() => {
    if (open && history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [open, messages.length, data?.enabled]);
  const blocked = !!draft.busy || disabled;

  return <>
    {data?.enabled && <details open={open} onToggle={e => setOpen(e.currentTarget.open)} className={panelClass}>
      <summary className="cursor-pointer font-medium text-zinc-100">
        {messages.length ? 'Диалог с DeepSeek' : 'Заполнить по описанию с DeepSeek'}
      </summary>
      <form aria-label="Помощник DeepSeek" className="mt-3 space-y-3 text-sm text-zinc-300" onSubmit={form => {
        form.preventDefault();
        if (!blocked && prompt.trim()) void draft.save(prompt.trim());
      }}>
        {!messages.length && <p>Укажите то, что уже известно — название, вид спорта, уровень,
          дату, время, часовой пояс, город, адрес или число ковров. Новые ковры будут без видео.</p>}
        <p>DeepSeek получит сообщение, последние 12 пар реплик и данные афиши без списка участников.
          Не указывайте персональные данные, пароли и ключи трансляций.</p>
        {!!messages.length && <ol ref={history} aria-label="История диалога" aria-live="polite"
          className="max-h-60 space-y-3 overflow-y-auto rounded-lg bg-surface-primary p-3">
          {messages.map(({ role, content }, index) => <li key={index} className="whitespace-pre-wrap break-words">
            <span className="block font-medium text-zinc-100">{role === 'user' ? 'Вы' : 'DeepSeek'}</span>
            {content}
          </li>)}
        </ol>}
        <Field label={messages.length ? 'Ваш ответ или уточнение' : 'Описание турнира'}>
          <textarea name="prompt" rows={2} className={inputClass} value={prompt} maxLength={2000}
            disabled={blocked} required onChange={e => setPrompt(e.target.value)}
            placeholder={messages.length ? 'Например, добавь ещё один ковёр' : 'Кубок Омска по вольной борьбе, сегодня 14:00–18:00, два ковра'} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={buttonClass} disabled={blocked || !prompt.trim()}>
            {draft.eventId ? 'Отправить' : 'Создать по описанию'}
          </button>
          <p className="min-w-0 flex-1 basis-64 text-zinc-400">Помощник обновит только черновик. Проверьте данные и при необходимости отметьте точку на карте вручную.</p>
        </div>
      </form>
    </details>}
    {draft.busy === 'assistant' && <p role="status" className="text-sm text-zinc-300">DeepSeek готовит ответ…</p>}
    <ErrorMessage error={draft.error} />
  </>;
}
