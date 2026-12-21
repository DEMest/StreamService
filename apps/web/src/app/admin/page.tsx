'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { PublicLayout } from '@/components/PublicLayout';
import { Plus, Trash, Prohibit, Warning, Tray, ChatText, Gauge, Megaphone } from '@phosphor-icons/react';

interface Org {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  secretaryUntil: string | null;
  studioAssistantEnabled: boolean;
  studioAssistantConfigured: boolean;
}

const FOREVER_DAY = '2085-12-31';
const formatDay = (day: string) => day.split('-').reverse().join('.');

function SecretarySubscription({ org }: { org: Org }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<string>();
  const until = org.secretaryUntil ? Date.parse(org.secretaryUntil) : null;
  // В ответе API — начало следующего дня UTC, в форме — последний оплаченный день.
  const day = until === null ? '' : new Date(until - 1).toISOString().slice(0, 10);
  const date = formatDay(day);
  const save = useMutation({
    mutationFn: (secretaryUntil: string | null) => api.patch<Org>(
      `/v1/admin/orgs/${encodeURIComponent(org.slug)}`, { secretaryUntil },
    ),
    onSuccess: updated => {
      qc.setQueryData<Org[]>(['admin-orgs'], rows => rows?.map(row =>
        row.id === org.id ? { ...row, secretaryUntil: updated.secretaryUntil } : row));
      setDraft(undefined);
    },
  });

  if (draft === undefined) return (
    <button type="button" className="text-left text-xs text-zinc-300 hover:text-white"
      aria-label={`Подписка на «Секретарь» для @${org.slug}`} onClick={() => setDraft(day)}>
      Секретарь · {until !== null && (until > Date.now() ? `по ${date} (UTC) · ` : `действовал по ${date} (UTC) · `)}
      <span className="text-amber-200 underline underline-offset-2">{day ? 'Изменить срок' : 'Подключить'}</span>
    </button>
  );

  return (
    <form className="space-y-2 text-xs text-zinc-300" aria-label={`Подписка для @${org.slug}`}
      onSubmit={event => {
        event.preventDefault();
        if (draft && !save.isPending) save.mutate(draft);
      }}>
      <fieldset disabled={save.isPending} className="flex min-w-0 flex-wrap items-center gap-2">
        <legend className="mb-1.5">
          «Секретарь» действует до конца выбранного дня по UTC. «Навсегда» — по {formatDay(FOREVER_DAY)}.
        </legend>
        <input type="date" required aria-label="Последний день подписки" value={draft}
          className="min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-base [color-scheme:dark]"
          onChange={event => { setDraft(event.target.value); save.reset(); }} />
        <button type="submit" disabled={!draft || draft === day}
          className="rounded-lg bg-emerald-700 px-3 py-2 font-semibold text-white disabled:opacity-50">
          {save.isPending ? 'Сохраняем…' : 'Сохранить'}
        </button>
        <button type="button" disabled={day >= FOREVER_DAY} onClick={() => save.mutate(FOREVER_DAY)}
          className="rounded-lg bg-amber-400/10 px-3 py-2 font-semibold text-amber-200 enabled:hover:bg-amber-400/20 disabled:opacity-50">
          Навсегда
        </button>
        {day && <button type="button" className="px-2 py-2 text-rose-300 hover:text-rose-200"
          onClick={() => save.mutate(null)}>Отключить подписку</button>}
        <button type="button" className="px-2 py-2 hover:text-white"
          onClick={() => { save.reset(); setDraft(undefined); }}>Отмена</button>
      </fieldset>
      {day && <p>Если отключить подписку, начатые с «Секретарём» турниры можно будет завершить.</p>}
      {save.isError && <p role="alert" className="text-rose-300">{save.error.message}</p>}
    </form>
  );
}

function StudioAssistantSwitch({ org }: { org: Org }) {
  const qc = useQueryClient();
  const enabled = org.studioAssistantEnabled;
  const save = useMutation({
    mutationFn: () => api.patch<Org>(`/v1/admin/orgs/${encodeURIComponent(org.slug)}`, {
      studioAssistantEnabled: !enabled,
    }),
    onSuccess: updated => {
      qc.setQueryData<Org[]>(['admin-orgs'], rows => rows?.map(row =>
        row.id === org.id ? { ...row, studioAssistantEnabled: updated.studioAssistantEnabled } : row));
    },
  });

  return (
    <div className="text-xs text-zinc-300">
      <button type="button" role="switch" aria-checked={enabled}
        aria-label={`ИИ-помощник Студии для @${org.slug}`} aria-describedby="studio-assistant-info"
        disabled={save.isPending || (!enabled && !org.studioAssistantConfigured)}
        onClick={() => save.mutate()}
        className="flex items-center gap-2 rounded py-1 text-left enabled:hover:text-white disabled:opacity-60">
        <span aria-hidden className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5
          ${enabled ? 'bg-emerald-600' : 'bg-zinc-600'}`}>
          <span className={`h-4 w-4 rounded-full bg-white transition-transform ${enabled ? 'translate-x-4' : ''}`} />
        </span>
        ИИ-помощник Студии
      </button>
      {save.isPending && <p role="status">Сохраняем…</p>}
      {save.isError && <p role="alert" className="text-rose-300">{save.error.message}</p>}
    </div>
  );
}

export default function AdminPage() {
  const qc = useQueryClient();
  const [form, setForm] = useState({ slug: '', password: '' });
  const [showCreate, setShowCreate] = useState(false);

  const { data: orgs, isPending, error, refetch } = useQuery({
    queryKey: ['admin-orgs'],
    queryFn: () => api.get<Org[]>('/v1/admin/orgs'),
  });

  const createMutation = useMutation({
    mutationFn: (data: typeof form) => api.post('/v1/admin/orgs', data),
    onSuccess: () => { setForm({ slug: '', password: '' }); setShowCreate(false); qc.invalidateQueries({ queryKey: ['admin-orgs'] }); },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ slug, isActive }: { slug: string; isActive: boolean }) =>
      api.patch(`/v1/admin/orgs/${slug}`, { isActive }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-orgs'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (slug: string) => api.delete(`/v1/admin/orgs/${slug}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-orgs'] }),
  });

  return (
    <PublicLayout>
      <div className="max-w-[920px] mx-auto px-4 py-6 sm:px-6 sm:py-8 max-sm:[&_button]:min-h-11">
        <div className="flex items-center justify-between mb-5 sm:mb-8 flex-wrap gap-3">
          <h1 className="text-xl font-semibold text-zinc-50 tracking-tight">Управление организациями</h1>
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center sm:flex-wrap
            max-sm:[&>*]:justify-center max-sm:[&>*]:min-h-11 max-sm:[&>*]:px-2 max-sm:[&>*]:text-sm max-sm:[&_svg]:shrink-0">
            <Link
              href="/admin/capacity"
              className="flex items-center gap-2 px-4 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium rounded-lg transition-all duration-200 active:scale-[0.98] cursor-pointer no-underline"
            >
              <Gauge size={16} weight="bold" />
              Ёмкость
            </Link>
            <Link
              href="/admin/requests"
              className="flex items-center gap-2 px-4 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium rounded-lg transition-all duration-200 active:scale-[0.98] cursor-pointer no-underline"
            >
              <Tray size={16} weight="bold" />
              Заявки
            </Link>
            <Link
              href="/admin/feedback"
              className="flex items-center gap-2 px-4 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium rounded-lg transition-all duration-200 active:scale-[0.98] cursor-pointer no-underline"
            >
              <ChatText size={16} weight="bold" />
              Обратная связь
            </Link>
            <Link
              href="/admin/ads"
              className="flex items-center gap-2 px-4 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-medium rounded-lg transition-all duration-200 active:scale-[0.98] cursor-pointer no-underline"
            >
              <Megaphone size={16} weight="bold" />
              Реклама
            </Link>
            <button
              onClick={() => setShowCreate((v) => !v)}
              className="col-span-2 flex items-center gap-2 px-4 py-2.5 bg-[#f7d155] text-zinc-950 sm:bg-emerald-600 sm:hover:bg-emerald-700 sm:text-white font-medium rounded-lg transition-all duration-200 active:scale-[0.98] cursor-pointer"
            >
              <Plus size={16} weight="bold" />
              Новая организация
            </button>
          </div>
        </div>

        {showCreate && (
          <form
            onSubmit={(e) => { e.preventDefault(); createMutation.mutate(form); }}
            className="bg-surface-elevated border border-zinc-800 rounded-xl p-5 mb-6 flex flex-col gap-4"
          >
            <div>
              <h2 className="text-base font-medium text-zinc-200">Новая организация</h2>
              <p className="text-xs text-zinc-500 mt-1">Название по умолчанию совпадает с логином — организация сможет поменять его в своём дашборде.</p>
            </div>
            {[
              { key: 'slug' as const, placeholder: 'Логин для входа', label: 'Логин' },
              { key: 'password' as const, placeholder: 'Пароль для входа', label: 'Пароль' },
            ].map(({ key, placeholder, label }) => (
              <div key={key} className="flex flex-col gap-1.5">
                <label className="text-xs text-zinc-500">{label}</label>
                <input
                  value={form[key]}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  placeholder={placeholder}
                  type={key === 'password' ? 'password' : 'text'}
                  className="px-3 py-2.5 bg-surface-primary border border-zinc-700 rounded-lg text-sm text-zinc-200 placeholder:text-zinc-600 focus:border-brand focus:ring-1 focus:ring-brand/30 outline-none transition-colors"
                  required
                />
              </div>
            ))}
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg transition-all duration-200 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {createMutation.isPending ? 'Создание...' : 'Создать'}
            </button>
            {createMutation.isError && (
              <div className="flex items-center gap-2 text-sm text-red-400">
                <Warning size={16} weight="fill" className="shrink-0" />
                {(createMutation.error as Error).message}
              </div>
            )}
          </form>
        )}

        {isPending && <p role="status" className="text-sm text-zinc-400">Загружаем организации…</p>}
        {error && <p role="alert" className="mb-3 text-sm text-rose-300">
          Не удалось загрузить организации.{' '}
          <button type="button" className="underline" onClick={() => refetch()}>Повторить</button>
        </p>}
        {orgs?.length ? (
          <p id="studio-assistant-info" className="mb-3 text-sm text-zinc-300">
            Плагин «ИИ-помощник Студии» можно подключить отдельно для каждой организации.
            Запросы к внешнему сервису оплачивает владелец ключа. Лимита запросов для организации нет.
            {!orgs[0].studioAssistantConfigured && (
              <span className="block text-amber-200">
                На сервере не задан ключ внешнего сервиса. Помощник недоступен. Выданный доступ можно отозвать.
              </span>
            )}
          </p>
        ) : null}
        <div className="bg-surface-elevated border border-zinc-800/50 rounded-xl divide-y divide-zinc-800/60">
          {orgs?.map((org) => (
            <div key={org.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-col gap-1 [overflow-wrap:anywhere] sm:flex-row sm:items-center sm:gap-2">
                  <span className="font-semibold text-zinc-100 sm:truncate">{org.name}</span>
                  <span className="text-zinc-400 sm:text-zinc-600 text-xs font-mono shrink-0">@{org.slug}</span>
                  {!org.isActive && (
                    <span className="flex items-center gap-1 text-zinc-600 text-xs shrink-0">
                      <Prohibit size={12} />
                      Отключена
                    </span>
                  )}
                </div>
                <SecretarySubscription org={org} />
                <StudioAssistantSwitch org={org} />
              </div>
              <div className="flex gap-2 shrink-0 max-sm:[&>button]:flex-1 max-sm:[&>button]:justify-center">
                <button
                  onClick={() => toggleMutation.mutate({ slug: org.slug, isActive: !org.isActive })}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                    org.isActive
                      ? 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
                      : 'bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600/30'
                  }`}
                >
                  {org.isActive ? 'Отключить' : 'Включить'}
                </button>
                <button
                  onClick={() => { if (confirm(`Удалить организацию ${org.name}?`)) deleteMutation.mutate(org.slug); }}
                  className="flex items-center gap-1 px-3 py-1.5 bg-red-900/30 hover:bg-red-900/60 text-red-400 hover:text-red-300 text-xs font-medium rounded-lg transition-all duration-200 active:scale-[0.98] cursor-pointer"
                >
                  <Trash size={12} />
                  Удалить
                </button>
              </div>
            </div>
          ))}

          {orgs?.length === 0 && (
            <div className="flex flex-col items-center py-12 gap-2 opacity-40">
              <span className="text-sm text-zinc-500">Организаций пока нет</span>
            </div>
          )}
        </div>
      </div>
    </PublicLayout>
  );
}
