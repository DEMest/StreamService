import { useEffect, useRef, useState } from 'react';
import { useIsMutating, useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { useStudioConfirm } from '../StudioConfirm';
import { organizerUrl } from '../secretary/secretary';
import { useStudioAssistant } from './StudioAssistantContext';
import { studioLink, studioSection } from './studio-navigation';
import { useStudioSessions, type Assignment } from './useStudioSessions';

export function useStudioChat(orgId: string, open: boolean, assignment?: Assignment) {
  const path = usePathname();
  const confirm = useStudioConfirm(path);
  const router = useRouter();
  const section = studioSection(path);
  const client = useQueryClient();
  const { draft, busy, setBusy, saved } = useStudioAssistant();
  const creating = useIsMutating({ mutationKey: ['studio-create-draft'] });
  const sessions = useStudioSessions(orgId, open, assignment);
  const { chat, prompt, sendMessage } = sessions;
  const [sending, setSending] = useState('');
  const pending = useRef(false);
  const active = useRef(false);
  const currentPath = useRef(path);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; setBusy(false); };
  }, [setBusy]);
  useEffect(() => { currentPath.current = path; }, [path]);

  // Переход на другую страницу не переключает рабочий объект чата.
  const editor = draft && draft.id !== 'new' && organizerUrl(draft.id) === path ? draft : undefined;
  const target = chat?.eventId ? { id: chat.eventId, title: chat.title } : undefined;
  const canEdit = target && (!assignment || assignment.editable)
    && ((!assignment && section !== 'event') || (editor?.editable && editor.id === target.id));
  const blocked = busy || !!creating || !!draft?.busy || !chat || sessions.failed;
  const streamId = section === 'stream' ? path.split('/')[3] : undefined;
  const channel = chat?.streamId ? '/dashboard/streams/' + encodeURIComponent(chat.streamId) : undefined;
  const topic = chat?.topic;
  const link = topic && (!assignment || ['venues', 'bouts', 'premiere', 'scoreboard', 'secretary'].includes(topic))
    ? studioLink(topic, channel ?? path, channel ? undefined : target?.id ?? editor?.id)
    : !assignment && target && target.id !== editor?.id
      ? { href: organizerUrl(target.id) + '?step=1', label: 'Открыть черновик' }
      : undefined;

  const dirty = !!draft?.dirty;
  function confirmChanges() {
    return confirm('В форме есть несохранённые правки. При переходе или обновлении черновика они будут потеряны. Продолжить?', 'Продолжить');
  }

  async function send(quickReply?: string) {
    const message = quickReply ?? prompt.trim();
    if (pending.current || blocked || !chat || !message) return;
    if (dirty && !await confirmChanges()) return;
    if (!active.current) return;
    pending.current = true;
    setBusy(true);
    setSending(message);
    try {
      const next = await sendMessage({
        prompt: message, expectedOrgId: orgId, section, version: chat.version,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(canEdit && { eventId: target.id }),
      });
      if (!active.current || !next?.eventId || next.action === 'reply') return;
      void client.invalidateQueries({ queryKey: ['studio-events'] });
      if (next.action === 'update') {
        // При сбое чтения редактор предлагает повторить GET, не отправляя платный запрос снова.
        await client.resetQueries({ queryKey: ['studio-event', next.eventId] });
        if (active.current) saved(next.eventId);
      } else if (currentPath.current === path) {
        router.push(organizerUrl(next.eventId) + '?step=1');
      }
    } finally {
      pending.current = false;
      if (active.current) {
        setSending('');
        setBusy(false);
      }
    }
  }

  return { ...sessions, send, sending, blocked, target, canEdit, link, dirty, confirmChanges, editor, channel, streamId };
}
