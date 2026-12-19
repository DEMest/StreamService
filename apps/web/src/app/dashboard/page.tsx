'use client';
import { useEffect, useState } from 'react';
import './channels.css';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LayoutEditor } from '@/components/dashboard/LayoutEditor';
import { api, type ApiSchemas } from '@/lib/api';
import { channelName } from '@/components/dashboard/channel';
import { DashboardLayout } from '@/components/DashboardLayout';
import { StorageCard } from '@/components/dashboard/StorageCard';
import { ImageCropModal } from '@/components/ImageCropModal';
import { Gear, Trash, VideoCamera, ArrowRight, Stack, Plus, HardDrives, MagnifyingGlass, DotsThreeVertical, PencilSimple, X, Warning, LockSimple } from '@phosphor-icons/react';

interface OrgStreamSummary {
  createdAt: string;
  id: string;
  slug: string;
  name: string;
  isLive: boolean;
  isPublic: boolean;
}

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface OrgProfile {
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

const inputClasses = 'w-full min-w-0 px-3 py-2 bg-studio-inset border border-studio-control rounded-lg max-sm:min-h-11 sm:text-sm text-studio-body placeholder:text-studio-hint focus:border-studio-primary focus:ring-1 max-lg:focus:ring-brand/30 lg:focus:ring-transparent outline-none transition-colors';
const studioLink = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-studio-panel px-3 py-2 text-sm text-studio-body max-sm:hover:bg-studio-soft sm:min-h-0 sm:rounded-lg sm:border sm:border-studio-control sm:bg-transparent sm:hover:border-studio-primary';
const primaryButton = 'bg-[#f7d155] text-zinc-950 sm:bg-studio-primary sm:text-white sm:hover:bg-studio-primary-hover font-semibold rounded-xl sm:rounded-md transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

export default function DashboardPage() {
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<OrgStreamSummary | null>(null);
  const [renameTarget, setRenameTarget] = useState<OrgStreamSummary | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [liveOnly, setLiveOnly] = useState(false);

  const { data: profile } = useQuery({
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
    channelName(a).localeCompare(channelName(b), 'ru'),
  );
  const term = search.trim().toLowerCase();
  const visibleStreams = sortedStreams.filter(stream => (!liveOnly || stream.isLive)
    && (!term || channelName(stream).toLowerCase().includes(term) || `/${stream.slug}`.includes(term)));

  const createStreamMutation = useMutation({
    mutationFn: (data: { slug: string; name?: string }) =>
      api.post<OrgStreamSummary>('/v1/org/streams', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['org-streams-list'] });
      setCreateOpen(false);
    },
  });

  const deleteStreamMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/org/streams/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['org-streams-list'] });
      setDeleteTarget(null);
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
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1/org/image`, {
        method: 'POST',
        body: form,
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ message: 'Не удалось загрузить' }));
        throw new Error(err.message ?? 'Не удалось загрузить');
      }
      return res.json();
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

  useEffect(() => {
    if (!menuFor) return;
    const onDocClick = () => setMenuFor(null);
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, [menuFor]);

  return (
    <DashboardLayout section="streams">
      <div className="studio-overview max-w-[920px] mx-auto px-4 py-6 sm:px-6 sm:py-8 lg:max-w-6xl space-y-5 [overflow-wrap:anywhere]
        max-sm:[&>section]:rounded-2xl max-sm:[&>section]:p-4 max-sm:[&_button]:min-h-11">
        <div className="studio-heading flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
          <div className="min-w-0">
            <div className="mb-3 flex items-center gap-2 text-xs font-bold tracking-widest sm:hidden">
              <span className="h-1.5 w-7 rounded-full bg-[#f7d155]" /> ЛИГА ЛАЙВ
            </div>
            {profile && <p className="catalog-kicker hidden lg:block">Студия</p>}
            <h1 className="text-3xl font-bold max-lg:text-zinc-50 lg:text-studio-title sm:text-xl sm:font-semibold sm:tracking-tight">
              {profile && <span className="hidden sm:inline">{profile.name}<span className="lg:hidden"> — </span></span>}
              <span className={profile ? 'lg:hidden' : ''}>Студия</span>
            </h1>
            {profile && <p className="mt-1 text-sm text-studio-muted sm:hidden">{profile.name}</p>}
          </div>
          <nav aria-label="Настройки Студии" className="hidden gap-2 lg:flex">
            <a href="#storage" className="catalog-outline"><HardDrives size={18} aria-hidden /> Хранилище</a>
            <a href="#organization" className="catalog-outline"><Gear size={18} aria-hidden /> Настройки организации</a>
          </nav>
          <div className="grid grid-cols-[1fr_auto] gap-2 sm:flex sm:flex-wrap lg:hidden">
            <Link href="/dashboard/events" className={studioLink}>
              Турниры <ArrowRight size={14} />
            </Link>
            <Link href="/dashboard/scoreboard" className={studioLink}>
              Табло турниров <ArrowRight size={14} />
            </Link>
          </div>
        </div>

        {/* Streams list */}
        <section id="channels" className="studio-channels scroll-mt-4 bg-studio-panel border max-lg:border-zinc-800/50 lg:border-studio-line rounded-xl p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <h2 className="flex items-center gap-2 text-base font-medium text-studio-label">
              <Stack size={18} weight="fill" className="text-studio-accent sm:text-studio-primary lg:hidden" />
              <span className="lg:hidden">Мои стримы</span><span className="hidden lg:inline">Каналы</span>
              <span className="studio-count ml-1 text-xs text-studio-muted sm:text-studio-hint font-mono tabular-nums">
                {sortedStreams.length}
              </span>
            </h2>
            <button
              onClick={() => setCreateOpen(true)}
              className={`${primaryButton} studio-action inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm sm:text-xs sm:font-medium`}
            >
              <Plus size={16} weight="bold" aria-hidden className="max-lg:size-3.5" />
              Новый стрим
            </button>
          </div>

          <div className="studio-channel-tools max-lg:contents">
            {profile && streamsList && <LayoutEditor layout={profile.overviewLayout}
              refresh={() => qc.invalidateQueries({ queryKey: ['org-profile'] })}
              items={streamsList.filter(s => s.isPublic).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).map(s => ({
                id: s.id, name: channelName(s), live: s.isLive,
                thumbnail: s.isLive && s.slug ? `/api/v1/public/orgs/${profile.slug}/streams/${s.slug}/thumbnail` : undefined,
              }))} />}
            {streamsError && <p role="alert" className="mb-3 text-sm text-studio-red">
              Не удалось обновить каналы. <button className="underline" onClick={() => void reloadStreams()}>Повторить</button>
            </p>}
            {sortedStreams.length > 0 && <div className={`studio-filters mb-4 flex-wrap items-center gap-3 ${search || liveOnly ? 'flex' : 'hidden lg:flex'}`}>
              <label className="studio-search max-lg:contents">
                <MagnifyingGlass size={20} aria-hidden className="hidden lg:block" />
                <input type="search" aria-label="Поиск каналов" placeholder="Название или адрес канала"
                  className={`${inputClasses} max-w-sm`} value={search} onChange={event => setSearch(event.target.value)} />
              </label>
              <button type="button" aria-pressed={liveOnly} aria-label="Только в эфире" onClick={() => setLiveOnly(!liveOnly)}
                className={`${studioLink} aria-pressed:border-emerald-500 aria-pressed:bg-emerald-500/10 aria-pressed:text-studio-success`}>
                В эфире · {sortedStreams.filter(stream => stream.isLive).length}
              </button>
              {(search || liveOnly) && <button type="button" className="text-sm text-studio-label underline"
                onClick={() => { setSearch(''); setLiveOnly(false); }}>Сбросить</button>}
            </div>}
          </div>
          {loadingStreams ? <p role="status" className="text-sm text-studio-muted">
            {streamsPaused ? 'Ждём подключения к сети…' : 'Загружаем каналы…'}
          </p>
            : !streamsList ? null : sortedStreams.length === 0 ? (
            <div className="flex flex-col items-center py-4 sm:py-8 gap-2 sm:max-lg:opacity-40 lg:bg-studio-soft lg:rounded-xl">
              <VideoCamera size={32} weight="thin" className="text-studio-hint" />
              <p className="text-studio-muted sm:text-studio-meta text-sm">Стримы не настроены</p>
            </div>
          ) : !visibleStreams.length ? (
            <p role="status" className="py-5 text-center text-sm text-studio-muted">Подходящих каналов нет.</p>
          ) : (
            <div className="studio-channel-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {visibleStreams.map((s) => (
                <div
                  key={s.id}
                  className="studio-channel relative flex flex-col gap-2.5 p-4 rounded-xl bg-studio-inset border max-lg:border-zinc-800/60 lg:border-studio-line hover:border-studio-control transition-colors"
                >
                  <div className="studio-channel-heading flex items-start justify-between gap-2 min-w-0">
                    <span className="hidden shrink-0 lg:grid"><VideoCamera size={23} aria-hidden /></span>
                    <div className="min-w-0 lg:flex-1">
                      <div className="studio-channel-name text-sm font-medium text-studio-title sm:truncate" title={channelName(s)}>
                        {channelName(s)}
                      </div>
                      <div className="text-xs text-studio-muted sm:text-[11px] sm:text-studio-meta font-mono sm:truncate">/{s.slug}</div>
                    </div>
                    <div className="relative shrink-0"
                      onKeyDown={event => {
                        if (event.key !== 'Escape' || menuFor !== s.id) return;
                        setMenuFor(null);
                        event.currentTarget.querySelector('button')?.focus();
                      }}
                      onBlur={event => {
                        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMenuFor(null);
                      }}>
                      <button
                        onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === s.id ? null : s.id); }}
                        aria-label={`Меню канала · ${channelName(s)}`}
                        aria-expanded={menuFor === s.id}
                        className="inline-flex items-center justify-center max-sm:w-11 p-1 rounded-md text-studio-muted sm:text-studio-meta hover:text-studio-body hover:bg-studio-soft transition-colors cursor-pointer"
                      >
                        <DotsThreeVertical size={16} weight="bold" />
                      </button>
                      {menuFor === s.id && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-0 top-full mt-1 z-20 min-w-[160px] py-1 bg-studio-panel border border-studio-control rounded-lg shadow-xl"
                        >
                          <button
                            onClick={() => { setRenameTarget(s); setMenuFor(null); }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-sm sm:text-xs text-studio-body hover:bg-studio-soft transition-colors cursor-pointer text-left"
                          >
                            <PencilSimple size={12} /> Переименовать
                          </button>
                          <button
                            onClick={() => { setDeleteTarget(s); setMenuFor(null); }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-sm sm:text-xs text-studio-danger hover:bg-red-500/10 transition-colors cursor-pointer text-left"
                          >
                            <Trash size={12} /> Удалить
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="studio-channel-state flex items-center gap-1.5 flex-wrap">
                    {s.isLive ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-studio-success text-[10px] font-medium">
                        <span className="w-1 h-1 rounded-full bg-emerald-400 animate-pulse" /> <span className="lg:hidden">LIVE</span><span className="hidden lg:inline">В эфире</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md max-lg:bg-zinc-800/60 lg:bg-studio-soft border max-lg:border-zinc-700/40 lg:border-studio-line text-studio-meta text-[10px] font-medium">
                        <span className="w-1 h-1 rounded-full bg-zinc-600" /> <span className="lg:hidden">OFF</span><span className="hidden lg:inline">Нет эфира</span>
                      </span>
                    )}
                    {!s.isPublic && (
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md max-lg:bg-zinc-800/60 lg:bg-studio-soft border max-lg:border-zinc-700/40 lg:border-studio-line text-studio-label text-[10px] font-medium"
                        title="Смотреть можно только по ссылке-приглашению"
                      >
                        <LockSimple size={10} weight="bold" /> Приватная
                      </span>
                    )}
                    {profile?.slug && s.isPublic && s.isLive && <Link prefetch={false}
                      href={`/watch/${encodeURIComponent(profile.slug)}${s.slug ? `/${encodeURIComponent(s.slug)}` : ''}`}
                      className="ml-auto hidden text-xs text-studio-body underline max-lg:hover:text-white lg:hover:text-studio-primary lg:inline"
                      aria-label={`Смотреть эфир · ${channelName(s)}`}>Смотреть эфир</Link>}
                  </div>

                  <Link
                    href={`/dashboard/streams/${s.id}`} prefetch={false} aria-label={`Открыть · ${channelName(s)}`}
                    className="studio-channel-open mt-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-white/10 text-white text-sm rounded-xl max-sm:min-h-11 sm:max-lg:bg-brand/20 sm:max-lg:hover:bg-brand/30 sm:text-studio-primary lg:bg-studio-soft lg:hover:bg-studio-hover sm:text-xs sm:rounded-md font-medium transition-all active:scale-[0.98] no-underline"
                  >
                    Открыть <ArrowRight size={12} weight="bold" />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Storage metrics — сколько места осталось под запись трансляций */}
        <StorageCard />

        {/* Org-level settings (chat policy) */}
        <section id="organization" aria-labelledby="org-title" className="scroll-mt-4 bg-studio-panel border max-lg:border-zinc-800/50 lg:border-studio-line rounded-xl p-5 max-sm:[&_label]:text-studio-label">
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
                  disabled={updateSettingsMutation.isPending || !nameInput.trim() || nameInput.trim() === profile?.name}
                  className={`${primaryButton} shrink-0 px-3 py-2 text-sm sm:text-xs`}
                >
                  Сохранить
                </button>
              </div>
              {updateSettingsMutation.isError && nameErrorMessage && (
                <p className="text-xs text-studio-danger">{nameErrorMessage}</p>
              )}
              <p className="text-xs text-studio-muted sm:text-studio-hint">Отображается зрителям; должно быть уникальным. Логин для входа не меняется.</p>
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
                    onClick={() => { if (confirm('Удалить картинку организации?')) deleteImageMutation.mutate(); }}
                    disabled={deleteImageMutation.isPending}
                    className="px-2.5 py-1.5 max-lg:bg-red-900/30 lg:bg-red-50 max-lg:hover:bg-red-900/60 lg:hover:bg-red-100 text-studio-danger max-lg:hover:text-red-300 lg:hover:text-red-800 text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50"
                  >
                    Удалить
                  </button>
                </div>
              ) : (
                <p className="text-xs text-studio-muted sm:text-studio-hint">Не загружена — карточка организации в каталоге показывается с заглушкой.</p>
              )}
              <input
                type="file" id="org-cover"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) setCropFile(file);
                  e.target.value = '';
                }}
                className="max-w-full text-xs text-studio-meta file:mr-3 file:px-3 file:py-1.5 max-sm:file:min-h-11 file:bg-studio-soft file:hover:bg-studio-hover file:text-studio-body file:text-xs file:font-medium file:rounded-lg file:border-0 file:cursor-pointer cursor-pointer"
              />
              {uploadImageMutation.isPending && <p className="text-xs text-studio-meta">Загрузка...</p>}
              {uploadImageMutation.isError && (
                <p className="text-xs text-studio-danger">{uploadImageMutation.error?.message}</p>
              )}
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
                disabled={updateSettingsMutation.isPending}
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
                      disabled={updateSettingsMutation.isPending}
                      aria-pressed={active}
                      className={`flex-1 sm:px-2 py-1.5 text-xs font-medium rounded-md transition-all cursor-pointer ${
                        active ? 'bg-[#f7d155] text-zinc-950 sm:bg-studio-primary sm:text-white shadow-sm' : 'text-studio-muted hover:text-studio-body'
                      } disabled:opacity-50`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-studio-muted sm:text-studio-hint">Применяется ко всем стримам организации.</p>
            </div>
          </div>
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
          onClose={() => setDeleteTarget(null)}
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
        <ImageCropModal
          file={cropFile}
          title="Картинка организации"
          onCancel={() => setCropFile(null)}
          onApply={(cropped) => { setCropFile(null); uploadImageMutation.mutate(cropped); }}
        />
      )}
    </DashboardLayout>
  );
}

// ─── Modals ────────────────────────────────────────────────────────────────

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  widthClass?: string;
}

function ModalShell({ title, onClose, children, widthClass = 'max-w-md' }: ModalShellProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`studio-modal w-full ${widthClass} max-h-full overflow-y-auto overscroll-contain [overflow-wrap:anywhere]
          bg-studio-panel border border-studio-line rounded-2xl shadow-2xl shadow-black/40 max-sm:[&_button]:min-h-11 max-sm:[&_label]:text-studio-label`}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-2 sm:px-5 sm:py-4 border-b max-lg:border-zinc-800/60 lg:border-studio-line">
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
    </div>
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
  const slugFormatValid = SLUG_REGEX.test(trimmedSlug);
  const slugDuplicate = existingSlugs.includes(trimmedSlug);
  const slugError = !trimmedSlug
    ? null
    : !slugFormatValid
      ? 'Только латинские буквы, цифры и дефисы (например: court-b)'
      : slugDuplicate
        ? 'Такой slug уже занят'
        : null;

  const canSubmit = trimmedSlug.length > 0 && !slugError && !isSubmitting;

  // Серверная ошибка по сообщению — распознаём 409 от других.
  const conflict = errorMessage?.toLowerCase().includes('already taken');
  const visibleError = conflict ? 'Slug уже занят в этой организации' : errorMessage;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    onSubmit({
      slug: trimmedSlug,
      name: name.trim() || undefined,
    });
  }

  return (
    <ModalShell title="Новый стрим" onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="stream-slug" className="text-xs text-studio-meta">Slug (часть URL)</label>
          <input
            autoFocus id="stream-slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="court-b"
            className={inputClasses}
            disabled={isSubmitting}
          />
          {slugError ? (
            <p className="text-xs text-studio-danger">{slugError}</p>
          ) : (
            <p className="text-xs text-studio-muted sm:text-studio-hint">
              URL стрима будет: <span className="font-mono text-studio-meta">/{trimmedSlug || 'slug'}</span>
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

        {visibleError && !conflict && (
          <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 max-lg:text-red-300 lg:text-studio-danger text-xs">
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
    <ModalShell title="Удалить стрим?" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3 p-3 rounded-lg bg-red-500/10 border border-red-500/30">
          <Warning size={18} weight="fill" className="shrink-0 text-studio-danger mt-0.5" />
          <div className="text-sm text-studio-body">
            Стрим{' '}
            <span className="font-semibold">«{channelName(stream)}»</span>{' '}
            и все его записи будут удалены без возможности восстановления.
          </div>
        </div>

        {errorMessage && (
          <div className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 max-lg:text-red-300 lg:text-studio-danger text-xs">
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
            disabled={isSubmitting}
            className="px-4 py-2 max-lg:bg-red-500 max-lg:hover:bg-red-600 lg:bg-studio-danger lg:hover:bg-red-800 text-white text-sm font-medium rounded-md transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50"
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
    <ModalShell title="Переименовать стрим" onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="stream-name" className="text-xs text-studio-meta">Название</label>
          <input
            autoFocus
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
          <div className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 max-lg:text-red-300 lg:text-studio-danger text-xs">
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
