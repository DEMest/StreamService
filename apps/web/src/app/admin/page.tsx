'use client';
import { useState } from 'react';
import { CreateWithOwner, ResendInvitation, StaffEmails, useOwnerInvitations } from './AccountProtection';
import { RemoveButton } from './RemoveButton';
import { FormLoading } from '@/components/FormLoading';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { PublicLayout } from '@/components/PublicLayout';
import { Plus, Prohibit, Warning } from '@phosphor-icons/react';

interface Org {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
  legacyLoginEnabled: boolean;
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
    <button type="button" className="min-h-11 text-left text-sm text-studio-body"
      aria-label={`Подписка на «Секретарь» для @${org.slug}`} onClick={() => setDraft(day)}>
      Секретарь · {until !== null && (until > Date.now() ? `по ${date} (UTC) · ` : `действовал по ${date} (UTC) · `)}
      <span className="admin-link font-semibold">{day ? 'Изменить срок' : 'Подключить'}</span>
    </button>
  );

  return (
    <form className="space-y-2 text-sm text-studio-muted" aria-label={`Подписка для @${org.slug}`}
      onSubmit={event => {
        event.preventDefault();
        if (draft && !save.isPending) save.mutate(draft);
      }}>
      <fieldset disabled={save.isPending} className="flex min-w-0 flex-wrap items-center gap-2">
        <legend className="mb-1.5">
          «Секретарь» действует до конца выбранного дня по UTC. «Навсегда» — по {formatDay(FOREVER_DAY)}.
        </legend>
        <input type="date" required aria-label="Последний день подписки" value={draft}
          onChange={event => { setDraft(event.target.value); save.reset(); }} />
        <button type="submit" disabled={!draft || draft === day}
          className="studio-action disabled:opacity-50">
          {save.isPending ? 'Сохраняем…' : 'Сохранить'}
        </button>
        <button type="button" disabled={day >= FOREVER_DAY} onClick={() => save.mutate(FOREVER_DAY)}
          className="studio-button disabled:opacity-50">
          Навсегда
        </button>
        {day && <button type="button" className="studio-button studio-remove"
          onClick={() => save.mutate(null)}>Отключить подписку</button>}
        <button type="button" className="studio-button"
          onClick={() => { save.reset(); setDraft(undefined); }}>Отмена</button>
      </fieldset>
      {day && <p>Если отключить подписку, начатые с «Секретарём» турниры можно будет завершить.</p>}
      {save.isError && <p role="alert">{save.error.message}</p>}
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
    <div className="text-sm text-studio-body">
      <button type="button" role="switch" aria-checked={enabled}
        aria-label={`ИИ-помощник Студии для @${org.slug}`} aria-describedby="studio-assistant-info"
        disabled={save.isPending || (!enabled && !org.studioAssistantConfigured)}
        onClick={() => save.mutate()}
        className="flex min-h-11 items-center gap-2 rounded py-1 text-left disabled:opacity-60">
        <span aria-hidden className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5
          ${enabled ? 'bg-studio-primary' : 'bg-studio-control'}`}>
          <span className={`h-4 w-4 rounded-full bg-white transition-transform ${enabled ? 'translate-x-4' : ''}`} />
        </span>
        ИИ-помощник Студии
      </button>
      {save.isPending && <p role="status">Сохраняем…</p>}
      {save.isError && <p role="alert">{save.error.message}</p>}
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

  const invitations = useOwnerInvitations();
  const [notice, setNotice] = useState('');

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
      <div>
        <div className="studio-heading">
          <h1 className="admin-title">Управление организациями</h1>
          <button onClick={() => setShowCreate(v => !v)} className="studio-action" aria-expanded={showCreate}>
            <Plus size={19} weight="bold" />
            Новая организация
          </button>
        </div>

        <StaffEmails />
        {notice && <p role="status" className="admin-info mb-4">{notice}</p>}
        {showCreate && (invitations.isPending ? <FormLoading>Проверяем способ входа…</FormLoading> :
          invitations.isError ? <p role="alert">Не удалось проверить настройки.{' '}
            <button type="button" className="underline" onClick={() => invitations.refetch()}>Повторить</button>
          </p> : invitations.data.enabled ? (
            <CreateWithOwner cancel={() => setShowCreate(false)} done={delivered => {
              setShowCreate(false);
              setNotice(delivered === false
                ? 'Организация создана, но письмо не отправлено. Повторите отправку в списке организаций.'
                : delivered ? 'Приглашение отправлено. Оно действует сутки.' : 'Организация создана, владелец назначен.');
              void invitations.refetch();
              void qc.invalidateQueries({ queryKey: ['admin-orgs'] });
            }} />
          ) : (
          <form
            onSubmit={(e) => { e.preventDefault(); createMutation.mutate(form); }}
            className="studio-panel admin-form"
          >
            <div>
              <h2>Новая организация</h2>
              <p className="text-sm text-studio-muted mt-1">Название по умолчанию совпадает с логином — организация сможет поменять его в своём дашборде.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { key: 'slug' as const, placeholder: 'Логин для входа', label: 'Логин' },
                { key: 'password' as const, placeholder: 'Пароль для входа', label: 'Пароль' },
              ].map(({ key, placeholder, label }) => (
                <label key={key}>
                  {label}
                  <input
                    value={form[key]}
                    onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                    placeholder={placeholder}
                    type={key === 'password' ? 'password' : 'text'}
                    autoComplete={key === 'password' ? 'new-password' : 'off'}
                    required
                  />
                </label>
              ))}
            </div>
            <div className="admin-actions">
              <button type="button" className="studio-button" onClick={() => setShowCreate(false)}>Отмена</button>
              <button type="submit" disabled={createMutation.isPending} className="studio-action disabled:opacity-50">
                {createMutation.isPending ? 'Создание...' : 'Создать'}
              </button>
            </div>
            {createMutation.isError && (
              <div role="alert" className="flex items-center gap-2 text-sm">
                <Warning size={16} weight="fill" className="shrink-0" />
                {(createMutation.error as Error).message}
              </div>
            )}
          </form>
        ))}

        {isPending && <FormLoading>Загружаем организации…</FormLoading>}
        {error && <p role="alert" className="admin-status">
          Не удалось загрузить организации.{' '}
          <button type="button" className="underline" onClick={() => refetch()}>Повторить</button>
        </p>}
        {orgs?.length ? (
          <p id="studio-assistant-info" className="admin-info mb-6">
            Плагин «ИИ-помощник Студии» можно подключить отдельно для каждой организации.
            Запросы к внешнему сервису оплачивает владелец ключа. Лимита запросов для организации нет.
            {!orgs[0].studioAssistantConfigured && (
              <span className="block text-studio-warning mt-1">
                На сервере не задан ключ внешнего сервиса. Помощник недоступен. Выданный доступ можно отозвать.
              </span>
            )}
          </p>
        ) : null}
        <div className="admin-list">
          {orgs?.map((org) => (
            <article key={org.id} className="admin-org">
              <div>
                <h2 className="admin-name">{org.name}</h2>
                <div className="flex flex-wrap items-center gap-2 mt-1">
                  <span className="text-studio-muted text-sm font-mono">@{org.slug}</span>
                  <span className="text-sm text-studio-muted">
                    {org.legacyLoginEnabled ? 'Общий вход включён' : 'Общий вход отключён'}
                  </span>
                  {!org.isActive && <span className="admin-tag warning"><Prohibit size={15} />Отключена</span>}
                </div>
                {invitations.data?.pending?.filter(row => row.orgId === org.id).map(row =>
                  <ResendInvitation key={row.orgId} {...row} />)}
              </div>
              <div>
                <SecretarySubscription org={org} />
                <StudioAssistantSwitch org={org} />
              </div>
              <div className="admin-actions">
                <button
                  onClick={() => toggleMutation.mutate({ slug: org.slug, isActive: !org.isActive })}
                  className={org.isActive ? 'studio-button' : 'studio-action'}
                >
                  {org.isActive ? 'Отключить' : 'Включить'}
                </button>
                <RemoveButton question={`Удалить организацию ${org.name}?`} onRemove={() => deleteMutation.mutate(org.slug)} />
              </div>
              {toggleMutation.variables?.slug === org.slug && toggleMutation.error &&
                <p role="alert">{toggleMutation.error.message}</p>}
              {deleteMutation.variables === org.slug && deleteMutation.error &&
                <p role="alert">{deleteMutation.error.message}</p>}
            </article>
          ))}
          {orgs?.length === 0 && <p className="admin-status">Организаций пока нет</p>}
        </div>
      </div>
    </PublicLayout>
  );
}
