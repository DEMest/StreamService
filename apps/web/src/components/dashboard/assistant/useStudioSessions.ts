import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { studioEventsUrl } from '../tournament/StudioFields';

type Chat = ApiSchemas['StudioChatDto'];
type Session = ApiSchemas['StudioChatSessionDto'];
type Binding = Pick<Chat, 'eventId' | 'title' | 'streamId' | 'streamName'>;
type Mode = 'chat' | 'list' | 'new';

export const assistantUrl = studioEventsUrl + '/assistant';
export const statusKey = (orgId: string) => ['studio-assistant-status', orgId];
const url = assistantUrl + '/chat/sessions';
const endpoint = (id: string) => url + '/' + encodeURIComponent(id);

function checked(chat: Chat, orgId: string, id?: string) {
  if (chat.orgId !== orgId || !chat.sessionId || (id && chat.sessionId !== id)) {
    throw new Error('Чат или организация изменились. Обновите страницу.');
  }
  return { ...chat, sessionId: chat.sessionId };
}

export function useStudioSessions(orgId: string, open: boolean) {
  const client = useQueryClient();
  const active = useRef(false);
  const pending = useRef(false);
  const [mode, setMode] = useState<Mode>('chat');
  const [error, setError] = useState<unknown>();
  const [deleting, setDeleting] = useState(false);
  // undefined — ещё не прочитали список, null — явно открыли новый чат.
  const [selected, setSelected] = useState<string | null>();
  const [binding, setBinding] = useState<Binding>({});
  const [prompts, setPrompts] = useState<Record<string, string>>({});
  const storageKey = 'studio-assistant-session:' + orgId;
  const listKey = ['studio-assistant-sessions', orgId];
  const chatKey = (id?: string | null) => ['studio-assistant-chat', orgId, id];
  const list = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) => api.get<Session[]>(url, { signal }),
    enabled: open && (selected === undefined || mode === 'list'), retry: false, gcTime: 0,
  });
  const detail = useQuery({
    queryKey: chatKey(selected),
    queryFn: async ({ signal }) => checked(await api.get<Chat>(endpoint(selected!), { signal }), orgId, selected!),
    enabled: open && !!selected && mode === 'chat', retry: false, gcTime: 0, staleTime: 1000,
  });

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (selected !== undefined || !list.data) return;
    let last: string | null = null;
    try { last = sessionStorage.getItem(storageKey); } catch { /* Хранилище недоступно. */ }
    setSelected(last === null ? list.data[0]?.id ?? null : list.data.find(item => item.id === last)?.id ?? null);
  }, [storageKey, selected, list.data]);
  useEffect(() => {
    if (selected === undefined) return;
    try { sessionStorage.setItem(storageKey, selected ?? ''); } catch { /* Чаты сохраняются на сервере. */ }
  }, [storageKey, selected]);
  useEffect(() => {
    if ([detail.error, list.error, error].some(e => e instanceof ApiRequestError && e.status === 403
        && e.code !== 'ASSISTANT_LIMIT_REACHED')) {
      client.setQueryData<ApiSchemas['StudioAssistantStatusDto']>(statusKey(orgId), data => ({ ...data, enabled: false }));
    }
  }, [client, orgId, detail.error, list.error, error]);

  function show(next: Mode) {
    setError(undefined);
    setMode(next);
  }
  function select(id: string | null) {
    setSelected(id);
    show('chat');
  }
  function start() {
    setBinding({});
    setPrompts(values => ({ ...values, '': '' }));
    select(null);
  }
  function bind(next: Binding) {
    setBinding(next);
    show('chat');
  }
  function setPrompt(value: string) {
    setPrompts(values => ({ ...values, [selected ?? '']: value }));
  }
  function forget(id: string) {
    client.removeQueries({ queryKey: chatKey(id) });
    client.setQueryData<Session[]>(listKey, rows => rows?.filter(row => row.id !== id));
    setPrompts(values => {
      const next = { ...values };
      delete next[id];
      return next;
    });
    if (selected === id) {
      setSelected(null);
      setBinding({});
    }
  }

  async function remove(item: Session) {
    if (pending.current) return;
    pending.current = true;
    setDeleting(true);
    setError(undefined);
    try {
      await api.delete(endpoint(item.id) + '?version=' + item.version + '&expectedOrgId=' + encodeURIComponent(orgId));
      if (active.current) forget(item.id);
    } catch (reason) {
      if (!active.current) return;
      if (reason instanceof ApiRequestError && reason.status === 404) forget(item.id);
      setError(reason);
    } finally {
      pending.current = false;
      if (active.current) {
        setDeleting(false);
        void client.invalidateQueries({ queryKey: listKey });
      }
    }
  }

  async function sendMessage(input: ApiSchemas['StudioChatInputDto']) {
    if (pending.current || selected === undefined) return;
    pending.current = true;
    setError(undefined);
    let id = selected;
    try {
      // Пустая вкладка не засоряет историю. После ошибки модели повторяем только отправку.
      if (!id) {
        const { streamId, eventId } = binding;
        const body: ApiSchemas['CreateStudioChatSessionDto'] = { expectedOrgId: orgId,
          ...(streamId && { streamId }), ...(eventId && { eventId }) };
        const created = checked(await api.post<Chat>(url, body), orgId);
        if (!active.current) return;
        id = created.sessionId;
        client.setQueryData(chatKey(id), created);
        setPrompts(values => ({ ...values, [created.sessionId]: values[''] ?? '', '': '' }));
        setSelected(id);
      }
      const next = checked(await api.post<Chat>(endpoint(id), input), orgId, id);
      await client.cancelQueries({ queryKey: chatKey(id) });
      if (!active.current) return;
      client.setQueryData(chatKey(id), next);
      setPrompts(values => ({ ...values, [next.sessionId]: '' }));
      return next;
    } catch (reason) {
      if (!active.current) return;
      setError(reason);
      if (id && reason instanceof ApiRequestError && (reason.status === 404 || reason.status === 409)) {
        void client.invalidateQueries({ queryKey: chatKey(id) });
      }
    } finally {
      pending.current = false;
      if (active.current) {
        void client.invalidateQueries({ queryKey: listKey });
        if (client.getQueryData<ApiSchemas['StudioAssistantStatusDto']>(statusKey(orgId))?.answerLimit) {
          void client.invalidateQueries({ queryKey: statusKey(orgId) });
        }
      }
    }
  }

  const initial = selected === undefined;
  const missing = detail.error instanceof ApiRequestError && detail.error.status === 404;
  const chat: Chat | undefined = selected === null ? { orgId, version: 0, messages: [], ...binding }
    : missing ? undefined : detail.data;
  const query = initial || mode === 'list' ? list : detail;
  return { chat, prompt: prompts[selected ?? ''] ?? '', setPrompt, sendMessage,
    mode, show, start, bind, select, remove, deleting, items: list.data ?? [], selected: selected ?? undefined,
    error: query.error || error, failed: query.isError, retry: query.refetch, loading: list.isLoading };
}
