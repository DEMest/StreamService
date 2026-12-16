import { useEffect, useRef, useState } from 'react';
import { useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { organizerUrl } from '../secretary/secretary';
import { studioEventsUrl } from '../tournament/StudioFields';
import { useStudioAssistant } from './StudioAssistantContext';
import { studioLink, studioSection } from './studio-navigation';

type Chat = ApiSchemas['StudioChatDto'];
export const assistantUrl = studioEventsUrl + '/assistant';
export const statusKey = (orgId: string) => ['studio-assistant-status', orgId];
const url = assistantUrl + '/chat';

export function useStudioChat(orgId: string, open: boolean) {
  const path = usePathname();
  const router = useRouter();
  const section = studioSection(path);
  const client = useQueryClient();
  const { draft, busy, setBusy, saved } = useStudioAssistant();
  const creating = useIsMutating({ mutationKey: ['studio-create-draft'] });
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<unknown>();
  const [sending, setSending] = useState('');
  const pending = useRef(false);
  const active = useRef(false);
  const currentPath = useRef(path);
  const key = ['studio-assistant-chat', orgId];
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const result = await api.get<Chat>(url, { signal });
      if (result.orgId !== orgId) throw new Error('Организация изменилась. Обновите страницу.');
      return result;
    },
    enabled: open, retry: false, gcTime: 0,
  });

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; setBusy(false); };
  }, [setBusy]);
  useEffect(() => { currentPath.current = path; }, [path]);
  useEffect(() => {
    if (query.error instanceof ApiRequestError && query.error.status === 403) {
      client.setQueryData(statusKey(orgId), { enabled: false });
    }
  }, [client, orgId, query.error]);

  const chat = query.data;
  // Никогда не подставляем предыдущий турнир поверх открытого сейчас редактора.
  const editor = draft && draft.id !== 'new' && organizerUrl(draft.id) === path ? draft : undefined;
  const previous = chat?.eventId ? { id: chat.eventId, title: chat.title } : undefined;
  const target = section === 'event' ? (editor?.editable ? editor : undefined) : previous;
  const blocked = busy || !!creating || !!draft?.busy || !chat || query.isError;
  const link = chat?.topic ? studioLink(chat.topic, path, editor?.id ?? target?.id)
    : chat?.eventId && chat.eventId !== editor?.id && chat.action && chat.action !== 'reply'
      ? { href: organizerUrl(chat.eventId) + '?step=1', label: 'Открыть черновик' }
      : undefined;

  function canLeave() {
    return !draft?.dirty || window.confirm('В форме есть несохранённые правки. При переходе или обновлении черновика они будут потеряны. Продолжить?');
  }

  async function send() {
    const message = prompt.trim();
    if (pending.current || blocked || !chat || !message || !canLeave()) return;
    pending.current = true;
    setBusy(true);
    setSending(message);
    setError(undefined);
    try {
      const input: ApiSchemas['StudioChatInputDto'] = {
        prompt: message, expectedOrgId: orgId, section, version: chat.version,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(target && { eventId: target.id }),
      };
      const next = await api.post<Chat>(url, input);
      if (!active.current) return;
      if (next.orgId !== orgId) throw new Error('Организация изменилась. Обновите страницу.');
      await client.cancelQueries({ queryKey: key });
      if (!active.current) return;
      client.setQueryData(key, next);
      setPrompt('');
      if (!next.eventId || next.action === 'reply') return;
      void client.invalidateQueries({ queryKey: ['studio-events'] });
      if (next.action === 'update') {
        // При сбое чтения редактор предлагает повторить GET, не отправляя платный запрос снова.
        await client.resetQueries({ queryKey: ['studio-event', next.eventId] });
        if (active.current) saved(next.eventId);
      } else if (currentPath.current === path) {
        router.push(organizerUrl(next.eventId) + '?step=1');
      }
    } catch (reason) {
      if (!active.current) return;
      setError(reason);
      if (reason instanceof ApiRequestError) {
        if (reason.status === 403) client.setQueryData(statusKey(orgId), { enabled: false });
        if (reason.status === 404 || reason.status === 409) void query.refetch();
      }
    } finally {
      pending.current = false;
      if (active.current) {
        setSending('');
        setBusy(false);
      }
    }
  }

  return { chat, prompt, setPrompt, send, sending, blocked, target, link, canLeave, editor,
    error: query.error || error, failed: query.isError, retry: query.refetch };
}
