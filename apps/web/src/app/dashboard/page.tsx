'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './channels.css';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { StudioPopup } from '@/components/dashboard/StudioPopup';
import { ChannelRow } from '@/components/dashboard/ChannelRow';
import { Art } from '@/components/afisha/Art';
import { Icon } from '@/components/afisha/Icon';
import { pad } from '@/components/afisha/design';
import { LayoutEditor } from '@/components/dashboard/LayoutEditor';
import { api, type ApiSchemas } from '@/lib/api';
import { channelName } from '@/components/dashboard/channel';
import { FormLoading } from '@/components/FormLoading';
import { StorageCard } from '@/components/dashboard/StorageCard';
import { StudioCrop } from '@/components/dashboard/StudioCrop';
import { useStudioConfirm } from '@/components/dashboard/StudioConfirm';
import { Gear, Trash, Plus, HardDrives, MagnifyingGlass, DotsThreeVertical, PencilSimple, X, Warning } from '@phosphor-icons/react';

interface OrgStreamSummary {
  createdAt: string;
  id: string;
  slug: string;
  name: string;
  isLive: boolean;
  isPublic: boolean;
  recordingEnabled: boolean;
  recordingMode: string;
  currentBroadcastId: string | null;
}

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function hasBroadcast(stream: OrgStreamSummary) {
  return stream.isLive || !!stream.currentBroadcastId;
}

interface OrgProfile {
  testPaymentsEnabled?: boolean;
  overviewLayout?: ApiSchemas['OverviewLayoutDto'] | null;
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  chatTtlMinutes: number;
  chatEnabled: boolean;
  imagePath?: string | null;
}

const CHAT_TTL_PRESETS: { minutes: number; label: string }[] = [
  { minutes: 5,   label: '5 мин' },
  { minutes: 30,  label: '30 мин' },
  { minutes: 60,  label: '1 час' },
  { minutes: 180, label: '3 часа' },
  { minutes: 300, label: '5 часов' },
];

const inputClasses = 'w-full min-w-0 px-3 py-2 bg-studio-inset border border-studio-control rounded-lg max-sm:min-h-11 sm:text-sm text-studio-body placeholder:text-studio-hint focus:border-studio-primary focus:ring-1 focus:ring-transparent outline-none transition-colors';
const primaryButton = 'bg-studio-primary text-white hover:bg-studio-primary-hover font-semibold rounded-xl sm:rounded-md transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

export default function DashboardPage() {
  const qc = useQueryClient();
  const confirm = useStudioConfirm();
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<OrgStreamSummary | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const [search, setSearch] = useState('');
  const [liveOnly, setLiveOnly] = useState(false);

  const { data: profile, isPending: loadingProfile, isError: profileError, refetch: reloadProfile } = useQuery({
    queryKey: ['org-profile'],
    queryFn: () => api.get<OrgProfile>('/v1/org/me'),
    refetchInterval: 30_000,
  });

  const [nameInput, setNameInput] = useState('');
  const [nameSynced, setNameSynced] = useState(false);
  useEffect(() => {
    if (profile && !nameSynced) {
      setNameInput(profile.name);
      setNameSynced(true);
    }
  }, [profile, nameSynced]);

  const {
    data: streamsList, isPending: loadingStreams, isPaused: streamsPaused, isError: streamsError, refetch: reloadStreams,
  } = useQuery({
    queryKey: ['org-streams-list'],
    queryFn: () => api.get<OrgStreamSummary[]>('/v1/org/streams'),
    refetchInterval: 30_000,
  });

  const sortedStreams = [...(streamsList ?? [])].sort((a, b) =>
    channelName(a).localeCompare(channelName(b), 'ru', { numeric: true }),
  );
  // Во время подтверждения удаления сигнал может вернуться.
  const deleteTarget = sortedStreams.find(stream => stream.id === deleteId);
  const live = sortedStreams.filter(stream => stream.isLive);
  const term = search.trim().toLowerCase();
  const visibleStreams = sortedStreams.filter(stream => (!liveOnly || stream.isLive)
    && (!term || channelName(stream).toLowerCase().includes(term) || `/${stream.slug}`.includes(term)));

  const createStreamMutation = useMutation({
    mutationFn: (data: { slug: string; name?: string }) =>
      api.post<OrgStreamSummary>('/v1/org/streams', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['org-streams-list'] });
      setCreateOpen(false);
      setSearch('');
      setLiveOnly(false);
    },
  });

  const deleteStreamMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/org/streams/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['org-streams-list'] });
      setDeleteId(null);
    },
  });

  const renameStreamMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      api.patch(`/v1/org/streams/${id}`, { name }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['org-streams-list'] });
      setRenameTarget(null);
    },
  });

  const updateSettingsMutation = useMutation({
    mutationFn: (data: Partial<Pick<OrgProfile, 'name' | 'chatTtlMinutes' | 'chatEnabled'>>) =>
      api.patch('/v1/org/settings', data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['org-profile'] }),
  });

  const [imgBump, setImgBump] = useState(() => Date.now());
  /** Выбранный файл ждёт кропа: на сервер уходит уже обрезанный кадр 16:9. */
  const [cropFile, setCropFile] = useState<File | null>(null);

  const uploadImageMutation = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api.postForm('/v1/org/image', form);
    },
    onSuccess: () => {
      setImgBump(Date.now());
      qc.invalidateQueries({ queryKey: ['org-profile'] });
    },
  });

  const deleteImageMutation = useMutation({
    mutationFn: () => api.delete('/v1/org/image'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['org-profile'] }),
  });

  const nameConflict = updateSettingsMutation.error?.message?.toLowerCase().includes('already taken');
  const nameErrorMessage = nameConflict ? 'Это название уже занято другой организацией' : updateSettingsMutation.error?.message;

  return (
    <>
      <div className="studio-overview">
        <header className="studio-heading">
          <h1>Каналы{streamsList && <span className="studio-count">{pad(sortedStreams.length)}</span>}</h1>
          <button type="button" className="studio-action" aria-haspopup="dialog"
            disabled={createStreamMutation.isPending}
                    onClick={() => { createStreamMutation.reset(); setCreateOpen(true); }}>
            <Plus size={19} weight="bold" aria-hidden />Новый канал
          </button>
        </header>
        <div className="studio-channel-board">
          <section aria-label="Рабочая организация" className="studio-identity" data-long={(profile?.name?.length ?? 0) > 22 || !!profileError}>
            <div>
              <p className="studio-meta">Организация</p>
              {loadingProfile ? <div aria-hidden className="catalog-skeleton h-12" /> : <h2>{profile?.name || 'Студия'}</h2>}
              {profileError && <p role="alert">Не удалось обновить профиль. <button className="underline"
                onClick={() => void reloadProfile()}>Повторить</button></p>}
              {streamsList && <div className="studio-live-total">
                <span>В эфире <b>{pad(live.length)}</b></span>
                <span>Идёт запись <b>{pad(live.filter(stream => stream.recordingEnabled).length)}</b></span>
              </div>}
            </div>
            <div className="studio-identity-art" aria-hidden><i /><Art art="clinch" prominent /></div>
          </section>

          <section id="channels" className="studio-channels" aria-label="Каналы">
            {sortedStreams.length > 0 && <div className="studio-filters">
              <label className="studio-search">
                <MagnifyingGlass size={20} aria-hidden />
                <input type="search" aria-label="Поиск каналов" placeholder="Найти канал"
                  className={inputClasses} value={search} onChange={event => setSearch(event.target.value)} />
              </label>
              <button type="button" aria-pressed={liveOnly} aria-label="Только в эфире" onClick={() => setLiveOnly(!liveOnly)}
                className="studio-button">
                <span className="studio-air" data-live={!!live.length}>В эфире</span> {live.length}
              </button>
              {(search || liveOnly) && <button type="button" className="studio-reset"
                onClick={() => { setSearch(''); setLiveOnly(false); }}>Сбросить</button>}
            </div>}
            {streamsError && <p role="alert" className="py-3">
              Не удалось обновить каналы. <button className="underline" onClick={() => void reloadStreams()}>Повторить</button>
            </p>}
            {streamsPaused && <p role="status" className="py-3 text-studio-muted">Ждём подключения к сети…</p>}
            {loadingStreams ? !streamsPaused && <FormLoading>Загружаем каналы…</FormLoading>
              : !streamsList ? null : sortedStreams.length === 0 ? (
                <div className="studio-channel-empty">
                  <h2>Первый эфир</h2>
                  <p>Создайте канал, чтобы получить параметры для OBS или vMix.</p>
                  <button type="button" className="studio-action" disabled={createStreamMutation.isPending}
                    onClick={() => { createStreamMutation.reset(); setCreateOpen(true); }}>
                    Создать канал <Icon name="arrow" size={18} />
                  </button>
                  <Art art="throw" prominent />
                </div>
              ) : !visibleStreams.length ? (
                <p role="status" className="py-5 text-center text-studio-muted">Подходящих каналов нет.</p>
              ) : (
                <ul className="studio-channel-list">
                  {visibleStreams.map(s => (
                    <ChannelRow key={s.id} stream={s} orgSlug={profile?.slug}>
                      <div className="studio-channel-menu">
                        <button type="button" ref={menuFor === s.id ? menuButton : undefined}
                          onClick={event => {
                            event.currentTarget.focus({ preventScroll: true });
                            setMenuFor(menuFor === s.id ? null : s.id);
                          }}
                          aria-label={'Меню канала · ' + channelName(s)} aria-expanded={menuFor === s.id}>
                          <DotsThreeVertical size={21} weight="bold" />
                        </button>
                        {menuFor === s.id && <StudioPopup trigger={menuButton} close={() => setMenuFor(null)}>
                          <button type="button" aria-haspopup="dialog" disabled={renameStreamMutation.isPending} onClick={() => {
                            menuButton.current?.focus({ preventScroll: true });
                            renameStreamMutation.reset();
                            setRenameTarget(s);
                            setMenuFor(null);
                          }}>
                            <PencilSimple size={19} /> Переименовать
                          </button>
                          <button type="button" aria-haspopup="dialog" className="text-studio-danger"
                            disabled={hasBroadcast(s) || deleteStreamMutation.isPending} onClick={() => {
                              menuButton.current?.focus({ preventScroll: true });
                              deleteStreamMutation.reset();
                              setDeleteId(s.id);
                              setMenuFor(null);
                            }}>
                            <Trash size={19} /> Удалить
                          </button>
                          {hasBroadcast(s) && <p>Сначала завершите эфир и запись.</p>}
                        </StudioPopup>}
                      </div>
                    </ChannelRow>
                  ))}
                </ul>
              )}
          </section>
          <div className="studio-settings">
            {profile && streamsList && <LayoutEditor layout={profile.overviewLayout}
              refresh={() => qc.invalidateQueries({ queryKey: ['org-profile'] })}
              items={streamsList.filter(s => s.isPublic).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).map(s => ({
                id: s.id, name: channelName(s), live: s.isLive,
                thumbnail: s.isLive && s.slug ? '/api/v1/public/orgs/' + profile.slug + '/streams/' + s.slug + '/thumbnail' : undefined,
              }))} />}
            <a href="#storage"><HardDrives size={24} aria-hidden /> Хранилище <Icon name="next" size={18} /></a>
            <a href="#organization"><Gear size={24} aria-hidden /> Настройки организации <Icon name="next" size={18} /></a>
          </div>
        </div>

        {/* Storage metrics — сколько места осталось под запись трансляций */}
        <StorageCard />

        {/* Org-level settings (chat policy) */}
        <section id="organization" aria-labelledby="org-title" className="scroll-mt-4 bg-studio-panel border border-studio-line rounded-xl p-5 max-sm:[&_label]:text-studio-label">
          <h2 className="flex items-center gap-2 text-base font-medium text-studio-label mb-4" id="org-title">
            <Gear size={18} className="text-studio-muted" />
            Настройки организации
          </h2>
          <div className="studio-org-settings flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-studio-meta" htmlFor="org-name">Название организации</label>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <input
                  id="org-name" value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  className={inputClasses}
                  placeholder="Название"
                />
                <button
                  onClick={() => updateSettingsMutation.mutate({ name: nameInput.trim() })}
                  disabled={!profile || updateSettingsMutation.isPending || !nameInput.trim() || nameInput.trim() === profile?.name}
                  className={`${primaryButton} shrink-0 px-3 py-2 text-sm sm:text-xs`}
                >
                  Сохранить
                </button>
              </div>
              {updateSettingsMutation.isError && updateSettingsMutation.variables.name && nameErrorMessage && (
                <p role="alert" className="text-xs text-studio-danger">{nameErrorMessage}</p>
              )}
              <p className="text-xs text-studio-muted sm:text-studio-hint">
                Зрители видят это название. Оно должно быть уникальным. Логин для входа останется прежним.
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-studio-meta" htmlFor="org-cover">Картинка организации</label>
              {profile?.imagePath ? (
                <div className="flex flex-wrap items-start gap-3">
                  <img
                    src={`${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1/public/orgs/${profile.slug}/image?t=${imgBump}`}
                    alt="Картинка организации"
                    className="w-44 max-sm:w-3/5 aspect-video object-cover rounded-lg border border-studio-line"
                  />
                  <button
                    onClick={async () => {
                      if (!await confirm('Удалить картинку организации?', 'Удалить')) return;
                      uploadImageMutation.reset();
                      deleteImageMutation.mutate();
                    }}
                    disabled={deleteImageMutation.isPending || uploadImageMutation.isPending}
                    className="px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-studio-danger hover:text-red-800 text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50"
                  >
                    Удалить
                  </button>
                </div>
              ) : (
                <p className="text-xs text-studio-muted sm:text-studio-hint">Не загружена — карточка организации в каталоге показывается с заглушкой.</p>
              )}
              <input
                type="file" id="org-cover" disabled={uploadImageMutation.isPending || deleteImageMutation.isPending}
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) setCropFile(file);
                  e.target.value = '';
                }}
                className="max-w-full text-xs text-studio-meta file:mr-3 file:px-3 file:py-1.5 max-sm:file:min-h-11 file:bg-studio-soft file:hover:bg-studio-hover file:text-studio-body file:text-xs file:font-medium file:rounded-lg file:border-0 file:cursor-pointer cursor-pointer"
              />
              {uploadImageMutation.isPending && <p className="text-xs text-studio-meta">Загрузка...</p>}
              {uploadImageMutation.isError && <p role="alert">Не удалось загрузить картинку. Выберите файл ещё раз.</p>}
              {deleteImageMutation.isError && <p role="alert">Не удалось удалить картинку. Повторите попытку.</p>}
              <p className="text-xs text-studio-muted sm:text-studio-hint">Показывается на карточке организации в каталоге и архиве. JPEG/PNG/WebP — перед загрузкой выбираете область 16:9.</p>
            </div>

            <div id="chat" className="scroll-mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-col">
                <span className="text-sm text-studio-body font-medium">Чат на трансляциях</span>
                <span className="text-xs text-studio-meta">
                  {profile?.chatEnabled === false ? 'Зрители не могут писать сообщения' : 'Открыт для зрителей'}
                </span>
              </div>
              <button
                onClick={() => updateSettingsMutation.mutate({ chatEnabled: !(profile?.chatEnabled ?? true) })}
                disabled={!profile || updateSettingsMutation.isPending}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-all cursor-pointer disabled:opacity-50 ${
                  profile?.chatEnabled === false
                    ? 'bg-studio-primary text-white hover:bg-studio-primary-hover'
                    : 'bg-red-500/15 text-studio-danger hover:bg-red-500/25'
                }`}
              >
                {profile?.chatEnabled === false ? 'Включить чат' : 'Заблокировать'}
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-3">
                <span id="chat-retention" className="text-xs text-studio-meta">Автоудаление сообщений чата</span>
                <span className="shrink-0 text-xs text-studio-muted tabular-nums">
                  {CHAT_TTL_PRESETS.find((p) => p.minutes === (profile?.chatTtlMinutes ?? 180))?.label ?? '3 часа'}
                </span>
              </div>
              <div role="group" aria-labelledby="chat-retention" className="grid grid-cols-5 sm:flex gap-1 bg-studio-inset rounded-lg p-1">
                {CHAT_TTL_PRESETS.map((p) => {
                  const active = (profile?.chatTtlMinutes ?? 180) === p.minutes;
                  return (
                    <button
                      key={p.minutes}
                      onClick={() => updateSettingsMutation.mutate({ chatTtlMinutes: p.minutes })}
                      disabled={!profile || updateSettingsMutation.isPending}
                      aria-pressed={active}
                      className={`flex-1 sm:px-2 py-1.5 text-xs font-medium rounded-md transition-all cursor-pointer ${
                        active ? 'bg-studio-primary text-white shadow-sm' : 'text-studio-muted hover:text-studio-body'
                      } disabled:opacity-50`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
              {updateSettingsMutation.isError && !updateSettingsMutation.variables.name &&
                <p role="alert">Не удалось изменить настройки чата. Повторите попытку.</p>}
              <p className="text-xs text-studio-muted sm:text-studio-hint">Применяется ко всем каналам организации.</p>
            </div>
          </div>
          {profile?.testPaymentsEnabled && <section id="test-payments" className="mt-8 border-t border-studio-line pt-6">
            <h3 className="text-xl font-semibold">Тестовая оплата через ЮKassa</h3>
            <div className="mt-3 flex flex-wrap gap-2">
              <a className="studio-button" href="#studio-assistant">ИИ-помощник</a>
            </div>
          </section>}
        </section>
      </div>

      {createOpen && (
        <CreateStreamModal
          onClose={() => setCreateOpen(false)}
          existingSlugs={sortedStreams.map((s) => s.slug)}
          onSubmit={(payload) => createStreamMutation.mutate(payload)}
          isSubmitting={createStreamMutation.isPending}
          errorMessage={createStreamMutation.error?.message ?? null}
        />
      )}

      {deleteTarget && (
        <DeleteStreamModal
          stream={deleteTarget}
          onClose={() => setDeleteId(null)}
          onConfirm={() => deleteStreamMutation.mutate(deleteTarget.id)}
          isSubmitting={deleteStreamMutation.isPending}
          errorMessage={deleteStreamMutation.error?.message ?? null}
        />
      )}

      {renameTarget && (
        <RenameStreamModal
          stream={renameTarget}
          onClose={() => setRenameTarget(null)}
          onSubmit={(name) => renameStreamMutation.mutate({ id: renameTarget.id, name })}
          isSubmitting={renameStreamMutation.isPending}
          errorMessage={renameStreamMutation.error?.message ?? null}
        />
      )}
      {cropFile && (
        <StudioCrop
          file={cropFile}
          title="Картинка организации"
          onCancel={() => setCropFile(null)}
          onApply={(cropped) => {
            setCropFile(null);
            deleteImageMutation.reset();
            uploadImageMutation.mutate(cropped);
          }}
        />
      )}
    </>
  );
}

// ─── Modals ────────────────────────────────────────────────────────────────

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

function ModalShell({ title, onClose, children }: ModalShellProps) {
  const panel = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    node.showModal();
    node.querySelector('input')?.focus();
    return () => node.close();
  }, []);

  return (
    <dialog
      ref={panel}
      onCancel={onClose}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      aria-label={title}
      className="studio-modal m-auto w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain bg-studio-panel text-studio-body border border-studio-line rounded-2xl backdrop:bg-black/60"
    >
      <div>
        <div className="flex items-center justify-between gap-3 px-4 py-2 sm:px-5 sm:py-4 border-b border-studio-line">
          <h3 className="text-base font-semibold text-studio-title tracking-tight">{title}</h3>
          <button
            onClick={onClose}
            aria-label="Закрыть"
            className="flex shrink-0 items-center justify-center max-sm:w-11 p-1 rounded-md text-studio-muted hover:text-studio-body hover:bg-studio-soft transition-colors cursor-pointer"
          >
            <X size={16} weight="bold" />
          </button>
        </div>
        <div className="p-4 sm:p-5">{children}</div>
      </div>
    </dialog>
  );
}

interface CreateStreamModalProps {
  onClose: () => void;
  existingSlugs: string[];
  onSubmit: (payload: { slug: string; name?: string }) => void;
  isSubmitting: boolean;
  errorMessage: string | null;
}

function CreateStreamModal({ onClose, existingSlugs, onSubmit, isSubmitting, errorMessage }: CreateStreamModalProps) {
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');

  const trimmedSlug = slug.trim().toLowerCase();
  function addressError() {
    if (!trimmedSlug) return null;
    if (trimmedSlug.length > 32) return 'Используйте до 32 символов.';
    if (!SLUG_REGEX.test(trimmedSlug)) return 'Только латинские буквы, цифры и одиночные дефисы. Например, court-b.';
    if (!/[a-z]/.test(trimmedSlug)) return 'Добавьте хотя бы одну латинскую букву.';
    if (existingSlugs.includes(trimmedSlug)) return 'Этот адрес уже занят.';
    return null;
  }
  const slugError = addressError();

  const canSubmit = trimmedSlug.length > 0 && !slugError && !isSubmitting;

  // Серверная ошибка по сообщению — распознаём 409 от других.
  const conflict = errorMessage?.toLowerCase().includes('already taken');
  const visibleError = conflict ? 'Этот адрес уже занят в вашей организации.'
    : errorMessage?.includes('is reserved') ? 'Это служебный адрес. Выберите другой.' : errorMessage;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    onSubmit({
      slug: trimmedSlug,
      name: name.trim() || undefined,
    });
  }

  return (
    <ModalShell title="Новый канал" onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="stream-slug" className="text-xs text-studio-meta">Slug (часть URL)</label>
          <input
            id="stream-slug" aria-invalid={!!slugError} aria-describedby="stream-address"
            autoCapitalize="none" spellCheck={false} autoCorrect="off" autoComplete="off"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="court-b"
            className={inputClasses}
            disabled={isSubmitting}
          />
          {slugError ? (
            <p id="stream-address" role="alert" className="text-xs text-studio-danger">{slugError}</p>
          ) : (
            <p id="stream-address" className="text-xs text-studio-muted sm:text-studio-hint">
              Адрес канала <span className="font-mono text-studio-meta">/{trimmedSlug || 'slug'}</span>
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="stream-name" className="text-xs text-studio-meta">Название (необязательно)</label>
          <input
            id="stream-name" value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Корт B"
            className={inputClasses}
            disabled={isSubmitting}
          />
        </div>

        {visibleError && (
          <div role="alert" className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-studio-danger text-xs">
            <Warning size={14} className="shrink-0 mt-0.5" weight="fill" />
            <span>{visibleError}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 text-sm text-studio-muted hover:text-studio-body transition-colors cursor-pointer disabled:opacity-50"
          >
            Отмена
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className={`${primaryButton} px-4 py-2 text-sm sm:font-medium`}
          >
            {isSubmitting ? 'Создание…' : 'Создать'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

interface DeleteStreamModalProps {
  stream: OrgStreamSummary;
  onClose: () => void;
  onConfirm: () => void;
  isSubmitting: boolean;
  errorMessage: string | null;
}

function DeleteStreamModal({ stream, onClose, onConfirm, isSubmitting, errorMessage }: DeleteStreamModalProps) {
  return (
    <ModalShell title="Удалить канал?" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3 p-3 rounded-lg bg-red-500/10 border border-red-500/30">
          <Warning size={18} weight="fill" className="shrink-0 text-studio-danger mt-0.5" />
          <div className="text-sm text-studio-body">
            Канал{' '}
            <span className="font-semibold">«{channelName(stream)}»</span>{' '}
            и все его записи будут удалены без возможности восстановления.
          </div>
        </div>

        {hasBroadcast(stream) && <p role="alert">Сначала завершите эфир и запись.</p>}
        {errorMessage && (
          <div role="alert" className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-studio-danger text-xs">
            {errorMessage}
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 text-sm text-studio-muted hover:text-studio-body transition-colors cursor-pointer disabled:opacity-50"
          >
            Отмена
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isSubmitting || hasBroadcast(stream)}
            className="px-4 py-2 bg-studio-danger hover:bg-red-800 text-white text-sm font-medium rounded-md transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50"
          >
            {isSubmitting ? 'Удаление…' : 'Удалить'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

interface RenameStreamModalProps {
  stream: OrgStreamSummary;
  onClose: () => void;
  onSubmit: (name: string) => void;
  isSubmitting: boolean;
  errorMessage: string | null;
}

function RenameStreamModal({ stream, onClose, onSubmit, isSubmitting, errorMessage }: RenameStreamModalProps) {
  const [name, setName] = useState(stream.name ?? '');
  const trimmed = name.trim();
  const canSubmit = trimmed.length > 0 && trimmed !== stream.name && !isSubmitting;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    onSubmit(trimmed);
  }

  return (
    <ModalShell title="Переименовать канал" onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="stream-name" className="text-xs text-studio-meta">Название</label>
          <input
            id="stream-name" value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputClasses}
            placeholder={stream.slug}
            disabled={isSubmitting}
          />
          <p className="text-xs text-studio-muted sm:text-studio-hint">
            Slug <span className="font-mono text-studio-meta">/{stream.slug}</span> не меняется.
          </p>
        </div>

        {errorMessage && (
          <div className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-studio-danger text-xs">
            {errorMessage}
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 text-sm text-studio-muted hover:text-studio-body transition-colors cursor-pointer disabled:opacity-50"
          >
            Отмена
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className={`${primaryButton} px-4 py-2 text-sm sm:font-medium`}
          >
            {isSubmitting ? 'Сохранение…' : 'Сохранить'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
