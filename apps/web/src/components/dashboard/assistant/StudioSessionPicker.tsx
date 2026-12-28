'use client';

import { useState } from 'react';
import { Broadcast, ChatCircle, Plus, Trash, Trophy } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import { ErrorMessage } from '../tournament/StudioFields';

type Session = ApiSchemas['StudioChatSessionDto'];
type Stream = { id: string; name: string; slug: string; isLive: boolean };
type Props = {
  mode: 'list' | 'new';
  orgId: string;
  personal?: boolean;
  items: Session[];
  selected?: string;
  draft?: { id: string; title: string };
  streamId?: string;
  busy: boolean;
  error?: unknown;
  onRetry?: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onCreate: (binding: Pick<ApiSchemas['StudioChatDto'], 'eventId' | 'title' | 'streamId' | 'streamName'>) => void;
  onDelete: (item: Session) => void;
};

export function StudioSessionPicker(props: Props) {
  return <div key={props.mode} className="studio-chat-picker scrollbar-thin min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 text-sm">
    {!!props.error && <div className="sticky top-0 z-10 bg-studio-panel pt-4">
      <ErrorMessage error={props.error} />
      {props.onRetry && <button type="button" className="min-h-11 underline" onClick={props.onRetry}>
        Обновить список
      </button>}
    </div>}
    {props.mode === 'new' && !props.personal ? <NewSession {...props} /> : <SessionList {...props} />}
  </div>;
}

function SessionList({ items, personal, selected, busy, error, onNew, onSelect, onDelete }: Props) {
  // Сохраняем версию на момент запроса подтверждения, даже если список обновится в фоне.
  const [deleting, setDeleting] = useState<Session>();
  const today = new Date().toDateString();

  return <div className="space-y-4 pt-4">
    <button type="button" onClick={onNew} disabled={busy}
      className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-studio-primary font-semibold text-white hover:bg-studio-primary-hover disabled:opacity-50">
      <Plus size={18} weight="bold" aria-hidden />Новый чат
    </button>
    {!items.length && !error && <p role="status" className="py-4 text-center text-studio-muted">
      {busy ? 'Загружаем чаты…' : personal ? 'Здесь появятся ваши чаты этого турнира.' : 'Здесь появятся чаты вашей организации.'}
    </p>}
    <ul className="space-y-1">
      {items.map(item => {
        const active = selected === item.id;
        const updated = new Date(item.updatedAt);
        const Icon = item.streamId ? Broadcast : item.eventId ? Trophy : ChatCircle;
        const type = personal ? 'Личный чат' : item.streamId ? 'Канал' : item.eventId ? 'Черновик турнира' : 'Без привязки';
        const subject = item.streamName || item.title;
        const context = subject && subject !== item.name ? `${type} · ${subject}` : type;
        return <li key={item.id} className={`rounded-xl border ${active
          ? 'border-studio-primary bg-studio-soft' : 'border-transparent hover:bg-studio-soft'}`}>
          <div className="flex items-center">
            <button type="button" disabled={busy} aria-current={active || undefined} onClick={() => onSelect(item.id)}
              className="min-w-0 flex-1 space-y-1 rounded-xl p-3 pr-1 text-left disabled:opacity-50">
              <span className="flex items-baseline gap-2">
                <span className="flex-1 font-medium" title={item.name}>{item.name}</span>
                <time dateTime={item.updatedAt} title={updated.toLocaleString('ru-RU')} className="shrink-0 text-xs tabular-nums text-studio-muted">
                  {updated.toDateString() === today ? updated.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
                    : updated.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}
                </time>
              </span>
              <span className={`flex items-center gap-1.5 text-xs ${active ? 'text-studio-accent' : 'text-studio-muted'}`}>
                <Icon size={15} className="shrink-0" aria-hidden />
                <span title={context}>{context}</span>
              </span>
            </button>
            <button type="button" aria-label={`Удалить чат ${item.name}`} disabled={busy || deleting?.id === item.id}
              onClick={() => setDeleting({ ...item })}
              className="grid size-11 shrink-0 place-items-center rounded-xl text-studio-muted hover:bg-rose-500/10 hover:text-studio-red disabled:opacity-50">
              <Trash size={18} aria-hidden />
            </button>
          </div>
          {deleting?.id === item.id && <div className="space-y-2 rounded-xl bg-studio-inset p-3">
            <p className="font-medium [overflow-wrap:anywhere]">Удалить чат «{deleting.name}»?</p>
            <p className="text-xs leading-relaxed text-studio-label">
              {personal ? 'Личная переписка удалится. Данные турнира сохранятся.'
                : 'Переписка исчезнет у всей организации. Трансляции и турниры останутся без изменений.'}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" autoFocus disabled={busy} onClick={() => setDeleting(undefined)}
                className="min-h-11 rounded-xl px-3 hover:bg-studio-soft">Отмена</button>
              <button type="button" disabled={busy} onClick={() => { setDeleting(undefined); onDelete(deleting); }}
                className="min-h-11 rounded-xl bg-rose-500/15 px-3 font-medium text-studio-red hover:bg-rose-500/25">Удалить</button>
            </div>
          </div>}
        </li>;
      })}
    </ul>
  </div>;
}

const choice = 'flex min-h-12 w-full items-center gap-3 rounded-xl border border-studio-control p-3 text-left hover:bg-studio-soft disabled:opacity-50';
const icon = 'shrink-0 text-studio-accent';

function NewSession({ orgId, draft, streamId, busy, onCreate }: Props) {
  const streams = useQuery({
    queryKey: ['org-streams-list', orgId],
    queryFn: ({ signal }) => api.get<Stream[]>('/v1/org/streams', { signal }),
    retry: false, gcTime: 0,
  });
  const channels = [...(streams.data ?? [])].sort((a, b) =>
    Number(b.id === streamId) - Number(a.id === streamId) || (a.name || a.slug).localeCompare(b.name || b.slug, 'ru'));

  return <div className="space-y-2 pt-4">
    <button type="button" className={choice} disabled={busy} onClick={() => onCreate({})}>
      <ChatCircle size={20} className={icon} aria-hidden />
      <span className="font-medium">Без привязки
        <span className="mt-1 block text-xs font-normal text-studio-muted">Задать вопрос или создать турнир</span>
      </span>
    </button>
    {draft && <button type="button" className={choice} disabled={busy} onClick={() => onCreate({ eventId: draft.id, title: draft.title })}>
      <Trophy size={20} className={icon} aria-hidden />
      <span className="min-w-0">
        <span className="block font-medium">{draft.title || 'Турнир без названия'}</span>
        <span className="mt-1 block text-xs text-studio-muted">Открытый черновик</span>
      </span>
    </button>}
    {!draft && <p className="pt-1 text-xs text-studio-muted">Чтобы выбрать турнир, откройте его черновик в Студии.</p>}
    <h3 className="pb-1 pt-4 font-medium">Каналы</h3>
    {streams.isPending && <p role="status" className="text-studio-muted">Загружаем каналы…</p>}
    {streams.isError && <div>
      <p role="alert" className="text-studio-red">Не удалось загрузить каналы.</p>
      <button type="button" className="min-h-11 underline" disabled={streams.isFetching}
        onClick={() => void streams.refetch()}>Попробовать ещё раз</button>
    </div>}
    {streams.isSuccess && !channels.length && <p className="text-studio-muted">У организации пока нет каналов.</p>}
    {channels.map(channel => <button key={channel.id} type="button" className={choice} disabled={busy}
      onClick={() => onCreate({ streamId: channel.id, streamName: channel.name || channel.slug || 'Основной канал' })}>
      <Broadcast size={20} className={icon} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{channel.name || channel.slug || 'Основной канал'}</span>
        {(channel.slug || channel.id === streamId) && <span className="mt-1 block text-xs text-studio-muted">
          {[channel.id === streamId && 'Текущий', channel.slug && `/${channel.slug}`].filter(Boolean).join(' · ')}
        </span>}
      </span>
      {channel.isLive && <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-studio-success">LIVE</span>}
    </button>)}
  </div>;
}
