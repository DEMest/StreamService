'use client';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { useMeQuery } from '@/hooks/useMe';
import { recordingStatus } from '@/lib/playback';
import './stream.css';
import { IngestSettings, type IngestConfig } from '@/components/dashboard/IngestSettings';
import { channelName, formatBytes, recordingPaused } from '@/components/dashboard/channel';
import { FormLoading } from '@/components/FormLoading';
import { RecordingControl, type RecordingMode } from '@/components/dashboard/RecordingControl';
import { StreamStats } from '@/components/dashboard/StreamStats';
import { StreamAccessControl } from '@/components/dashboard/StreamAccessControl';
import { StudioCrop } from '@/components/dashboard/StudioCrop';
import { useStudioConfirm } from '@/components/dashboard/StudioConfirm';
import { useStudioOffline } from '@/components/dashboard/useStudioOffline';
import {
  Broadcast,
  Archive,
  DownloadSimple,
  Trash,
  VideoCamera,
  CaretLeft,
  ArrowRight,
  ImageSquare,
  Upload,
} from '@phosphor-icons/react';

// ─── Types ──────────────────────────────────────────────────────────────────

interface StreamDetail {
  orgSlug: string;
  delegated: boolean;
  ingest: IngestConfig;
  id: string;
  slug: string;
  name: string;
  description?: string;
  isPublic: boolean;
  previewKey?: string;
  previewMode: string;
  feedMode: 'single' | 'composite';
  previewImagePath?: string | null;
  isLive: boolean;
  ingestKey?: string;
  ingestKeyCreatedAt?: string;
  recordingEnabled: boolean;
  recordingMode: RecordingMode;
  currentBroadcastId: string | null;
  pausedAt: string | null;
  latestRecordedBroadcastId: string | null;
}

interface RecordingCommand {
  enabled?: boolean;
  mode?: RecordingMode;
  expected: { broadcastId: string | null; pausedAt: string | null };
}

function recordingChanged(error: unknown) {
  return error instanceof ApiRequestError && error.status === 409;
}

interface BroadcastItem {
  id: string;
  title: string;
  description?: string;
  startedAt: string;
  endedAt?: string;
  hasPreview?: boolean;
  recording?: {
    id: string;
    status: string;
    // null у processing/failed — размер и хронометраж проставляются только
    // при финализации (toRecordingSummary на бэкенде отдаёт именно null).
    fileSize?: number | null;
    duration?: number | null;
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const inputClasses =
  'w-full min-w-0 px-3 py-2 bg-studio-inset border border-studio-control rounded-lg max-sm:min-h-11 sm:text-sm text-studio-body placeholder:text-studio-hint focus:border-studio-primary focus:ring-1 focus:ring-transparent outline-none transition-colors';

function formatTime(seconds: number): string {
  if (!seconds || !isFinite(seconds)) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function StreamDetailPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMeQuery();
  if (me.isError) return <p role="alert">
    Не удалось проверить доступ. <button className="underline" onClick={() => void me.refetch()}>Повторить</button>
  </p>;
  if (!me.isSuccess) return <p role="status" className="text-sm text-studio-muted">
    {me.isPaused ? 'Ждём подключения к сети…' : 'Проверяем доступ…'}
  </p>;
  const delegated = me.data.role === 'account';
  const scope = delegated ? me.data.account?.id : me.data.role === 'org_admin' ? me.data.orgId : undefined;
  if (!scope) {
    return <p role="alert">Трансляция недоступна.</p>;
  }
  // При смене профиля закрываем открытый ключ и сбрасываем локальные формы.
  return <StreamDetailView key={`${me.data.role}:${scope}:${id}`} id={id} scope={scope} delegated={delegated} />;
}

function StreamDetailView({ id, scope, delegated }: { id: string; scope: string; delegated: boolean }) {
  const studioHref = delegated ? '/dashboard/channels' : '/dashboard';
  const qc = useQueryClient();
  const [keyVisible, setKeyVisible] = useState(false);

  // ── Queries ──

  const { data: stream, isPending: streamLoading, isPaused: streamPaused, isError: streamError, refetch } = useQuery({
    queryKey: ['org-stream-detail', id, scope, delegated, keyVisible],
    queryFn: ({ signal }) =>
      api.get<StreamDetail>(`/v1/org/streams/${id}${keyVisible ? '?reveal=true' : ''}`, { signal }),
    // Смена видимости ключа меняет queryKey. Остальная форма остаётся на месте.
    placeholderData: previous => previous && { ...previous, ingestKey: undefined },
    refetchInterval: 10_000,
    gcTime: 0,
    retry: false,
  });

  const offline = useStudioOffline(refetch) || streamPaused;
  const confirm = useStudioConfirm(offline ? 'offline' : 'online');
  const canReadArchive = stream?.delegated === delegated && !streamError && !offline;
  const latestRecording = stream?.latestRecordedBroadcastId;
  const previousRecording = useRef<string | null>();
  const {
    data: broadcasts, isPending: loadingArchive, isPaused: archivePaused, isError: archiveError, refetch: reloadArchive,
  } = useQuery({
    queryKey: ['org-stream-broadcasts', id, scope, delegated],
    queryFn: ({ signal }) => api.get<BroadcastItem[]>(`/v1/org/streams/${id}/broadcasts`, { signal }),
    enabled: canReadArchive,
    refetchInterval: ({ state: { data, status } }) =>
      status !== 'error' && data?.some(b => b.recording?.status === 'processing') ? 5000 : false,
    gcTime: 0,
    retry: false,
  });

  useEffect(() => {
    if (!canReadArchive) return;
    // При первом открытии список загружается сам. Дальше ждём появления
    // Recording, даже если автозапись создалась уже после завершения эфира.
    const previous = previousRecording.current;
    previousRecording.current = latestRecording;
    if (previous !== undefined && previous !== latestRecording) void reloadArchive();
  }, [latestRecording, canReadArchive, reloadArchive]);

  function refreshChannel() {
    void qc.invalidateQueries({ queryKey: delegated ? ['delegated-streams', scope] : ['org-streams-list'] });
    return qc.invalidateQueries({ queryKey: ['org-stream-detail', id] });
  }

  // ── Mutations ──

  const rotateKey = useMutation({
    networkMode: 'always',
    mutationFn: async () => { await api.post(`/v1/org/streams/${id}/rotate-key`); },
    onSuccess: () => {
      setKeyVisible(true);
      qc.invalidateQueries({ queryKey: ['org-stream-detail', id] });
    },
  });

  const streamPatch = {
    mutationFn: (patch: Partial<Pick<StreamDetail, 'name' | 'description' | 'isPublic' | 'previewMode' | 'feedMode'>>) =>
      api.patch(`/v1/org/streams/${id}`, patch),
    onSuccess: refreshChannel,
  };
  // Сохранение текста по blur не должно отключить кнопку формата или доступа
  // между нажатием и отпусканием мыши.
  const updateStream = useMutation(streamPatch);
  const updateFormat = useMutation(streamPatch);
  const updateAccess = useMutation({ ...streamPatch, networkMode: 'always' });

  const rotatePreviewKey = useMutation({
    networkMode: 'always',
    mutationFn: async () => { await api.post(`/v1/org/streams/${id}/rotate-preview-key`); },
    onSuccess: refreshChannel,
  });

  // При потере сети между кликом и отправкой запрос должен завершиться
  // ошибкой. Повторять его после подключения уже к другому эфиру нельзя.
  const patchRecording = useMutation({
    networkMode: 'always',
    mutationFn: (patch: RecordingCommand) =>
      api.patch(`/v1/org/streams/${id}/recording`, patch),
    onError: error => {
      if (recordingChanged(error)) return refreshChannel();
    },
    onSuccess: refreshChannel,
  });

  const deleteBroadcast = useMutation({
    mutationFn: (bid: string) => api.delete(`/v1/org/broadcasts/${bid}`),
    onSuccess: (_, bid) => {
      setSelectedBroadcasts(prev => new Set(Array.from(prev).filter(id => id !== bid)));
      return qc.invalidateQueries({ queryKey: ['org-stream-broadcasts', id] });
    },
  });

  // Мультивыбор для массового удаления записей.
  const [selectedBroadcasts, setSelectedBroadcasts] = useState<Set<string>>(new Set());
  const bulkDeleteBroadcasts = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(ids.map(bid => api.delete('/v1/org/broadcasts/' + bid)));
      return ids.filter((_, index) => results[index].status === 'rejected');
    },
    onSuccess: failed => {
      setSelectedBroadcasts(new Set(failed));
      return qc.invalidateQueries({ queryKey: ['org-stream-broadcasts', id] });
    },
  });
  // На дашборде скрываем пустые сессии (эфиры без записи) — показываем только записи.
  const visibleBroadcasts = broadcasts?.filter((b) => b.recording) ?? [];

  /**
   * Версия загруженных превью (стрима и записей) в URL картинок. Считается от
   * данных — сдвигается только успешной загрузкой нового файла, — а не от
   * `Date.now()` прямо в JSX: страница опрашивает стрим раз в 10 секунд, и
   * «живой» таймер в src давал бы новый URL на каждом рендере — превью
   * перекачивалось бы с сервера каждые 10 секунд мимо его `max-age=300`.
   */
  const [previewBump, setPreviewBump] = useState(() => Date.now());
  /**
   * Выбранный файл ждёт кропа. Обе точки загрузки (превью стрима и превью
   * записи) делят одно окно, поэтому храним ещё и куда его потом отправлять.
   */
  const [cropTarget, setCropTarget] = useState<
    { kind: 'stream'; file: File } | { kind: 'broadcast'; file: File; broadcastId: string } | null
  >(null);

  const uploadBroadcastPreview = useMutation({
    mutationFn: async ({ bid, file }: { bid: string; file: File }) => {
      const form = new FormData();
      form.append('file', file);
      return api.postForm(`/v1/org/broadcasts/${bid}/preview`, form);
    },
    onSuccess: () => {
      setPreviewBump(Date.now());
      qc.invalidateQueries({ queryKey: ['org-stream-broadcasts', id] });
    },
  });

  const uploadPreview = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      return api.postForm(`/v1/org/streams/${id}/preview`, formData);
    },
    onSuccess: () => {
      // Версия превью сдвигается фактом загрузки, а не часами: только так
      // новый кадр виден сразу, а до следующей загрузки URL остаётся
      // постоянным и картинка берётся из кеша браузера.
      setPreviewBump(Date.now());
      qc.invalidateQueries({ queryKey: ['org-stream-detail', id] });
    },
  });

  const deletePreview = useMutation({
    mutationFn: () => api.delete(`/v1/org/streams/${id}/preview`),
    onSuccess: refreshChannel,
  });

  const clearChat = useMutation({
    mutationFn: () => api.post(`/v1/org/streams/${id}/chat/clear`),
  });

  const archiveBlocked = offline || deleteBroadcast.isPending || bulkDeleteBroadcasts.isPending;
  const selectedIds = visibleBroadcasts.filter(b => selectedBroadcasts.has(b.id)).map(b => b.id);

  const orgSlug = stream?.orgSlug ?? '';
  const streamSlug = stream?.slug ?? '';

  // У приватного стрима всё публичное (страница, превью) открывается только
  // с ключом — без него студия сама упёрлась бы в «Трансляция закрыта».
  const viewKey = stream && !stream.isPublic && stream.previewKey ? stream.previewKey : null;
  const keyPart = viewKey ? `key=${viewKey}&` : '';
  const watchHref = `/watch/${orgSlug}/${streamSlug}${viewKey ? `?key=${viewKey}` : ''}`;

  const broadcastPreviewUrl = (bid: string) =>
    `${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1/public/orgs/${orgSlug}/streams/${streamSlug}/broadcasts/${bid}/preview?${keyPart}t=${previewBump}`;

  const studioLink = (
    <Link href={studioHref} className="studio-back">
      <CaretLeft size={16} weight="bold" /> Каналы
    </Link>
  );

  if (streamLoading) return <div className="studio-stream">
    {studioLink}
    {streamPaused ? <p role="status" className="py-8 text-studio-muted">Ждём подключения к сети…</p>
      : <FormLoading>Загружаем канал…</FormLoading>}
  </div>;

  if (!stream || streamError || stream.delegated !== delegated) return <div className="space-y-3">
    {studioLink}
    <p role="alert">Трансляция недоступна.</p>
    <button type="button" className="studio-button" onClick={() => void refetch()}>Повторить</button>
  </div>;

  const name = channelName(stream);
  const paused = recordingPaused(stream);
  const checkingPause = paused && !stream.pausedAt;
  const expected = { broadcastId: stream.currentBroadcastId, pausedAt: stream.pausedAt };
  return (
    <>
      <div className="studio-stream">
        <header className="studio-heading">
          {studioLink}
          <h1 data-long={name.length > 24}>{name}</h1>
          <div className="studio-shortcuts">
            <a href="#connection">Подключение</a>
            <a href="#access">Доступ</a>
            <a href="#archive"><Archive size={18} aria-hidden /> Записи</a>
          </div>
          {orgSlug && streamSlug && (stream.isPublic || viewKey) && (
            <Link href={watchHref} prefetch={false} className="studio-watch studio-action">
              Смотреть <ArrowRight size={18} weight="bold" />
            </Link>
          )}
        </header>

        <div className="studio-operation" id="broadcast">
          <div className="studio-signal">
            <section className="studio-on-air" data-live={stream.isLive}>
              <div>
                <span className="studio-meta">/{streamSlug || orgSlug}</span>
                <h2><Broadcast size={38} weight="bold" aria-hidden />{stream.isLive ? 'В эфире' : 'Нет эфира'}</h2>
              </div>
              <RecordingControl enabled={stream.recordingEnabled} isLive={stream.isLive}
                paused={paused} pauseId={paused ? `${stream.currentBroadcastId}/${stream.pausedAt}` : undefined}
                mode={stream.recordingMode} onPatch={async patch => {
                  // Берём снимок, для которого открыли подтверждение, даже если опрос уже вернул новый.
                  await patchRecording.mutateAsync({ ...patch, expected }).catch(() => undefined);
                }}
                pending={patchRecording.isPending} available={!offline && !checkingPause} />
              {offline && <p role="status">Нет связи. Ждём подключения к сети…</p>}
              {!offline && checkingPause && <p role="status">Уточняем состояние записи…</p>}
              {patchRecording.isError && <p role="alert">{recordingChanged(patchRecording.error)
                ? 'Состояние эфира изменилось. Команду отменили. Проверьте запись.'
                : 'Не удалось изменить запись. Проверьте подключение и повторите.'}</p>}
            </section>
            <StreamStats streamId={id} scope={scope} />
          </div>
          <IngestSettings config={stream.ingest} path={[orgSlug, streamSlug].filter(Boolean).join('/')}
            secret={stream.ingestKey} visible={keyVisible} onReveal={setKeyVisible}
            rotating={rotateKey.isPending || offline} failed={rotateKey.isError} onRotate={() => rotateKey.mutate()} />
        </div>

        <div className="studio-channel-options">
          <section className="studio-stream-settings">
            <h2>Настройки канала</h2>
            {(updateStream.isError || updateFormat.isError) && <p role="alert">Не удалось сохранить настройки.</p>}
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="stream-name" className="text-xs text-studio-meta">Название</label>
                <input
                  id="stream-name"
                  defaultValue={stream.name ?? ''}
                  onBlur={(e) => {
                    if (e.target.value !== stream.name) {
                      updateStream.mutate({ name: e.target.value });
                    }
                  }}
                  className={inputClasses}
                  placeholder="Название трансляции"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="stream-description" className="text-xs text-studio-meta">Описание</label>
                <textarea
                  id="stream-description"
                  defaultValue={stream.description ?? ''}
                  onBlur={(e) => {
                    if (e.target.value !== (stream.description ?? '')) {
                      updateStream.mutate({ description: e.target.value });
                    }
                  }}
                  rows={2}
                  className={`${inputClasses} resize-y min-h-[60px]`}
                  placeholder="Описание (необязательно)"
                />
              </div>

              <div id="access" className="scroll-mt-4 flex flex-col gap-1.5">
                <span className="text-xs text-studio-meta">Доступ</span>
                <StreamAccessControl
                  isPublic={stream.isPublic}
                  isLive={stream.isLive}
                  privateLink={
                    viewKey && orgSlug && streamSlug && typeof window !== 'undefined'
                      ? `${window.location.origin}${watchHref}`
                      : null
                  }
                  onChange={(isPublic) => updateAccess.mutate({ isPublic })}
                  onRotate={() => rotatePreviewKey.mutate()}
                  pending={updateAccess.isPending || offline}
                  rotatePending={rotatePreviewKey.isPending}
                />
                {(updateAccess.isError || rotatePreviewKey.isError) && <p role="alert">Не удалось изменить доступ.</p>}
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="stream-camera" className="text-xs text-studio-meta">Превью во время эфира</label>
                <select
                  id="stream-camera"
                  disabled={offline}
                  value={stream.previewMode ?? 'multicam'}
                  onChange={(e) => updateStream.mutate({ previewMode: e.target.value })}
                  className={`${inputClasses} cursor-pointer`}
                >
                  <option value="multicam">Мультикам (все камеры)</option>
                  <option value="cam1">Камера 1 (верхний левый)</option>
                  <option value="cam2">Камера 2 (верхний правый)</option>
                  <option value="cam3">Камера 3 (нижний левый)</option>
                  <option value="cam4">Камера 4 (нижний правый)</option>
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-xs text-studio-meta">Формат трансляции</span>
                <div role="group" aria-label="Формат трансляции" className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={stream.feedMode === 'composite'}
                    disabled={updateFormat.isPending || offline}
                    onClick={() => updateFormat.mutate({ feedMode: 'composite' })}
                    className={`flex flex-col gap-1 p-3 rounded-lg border text-left cursor-pointer transition-colors ${
                      stream.feedMode === 'composite' ? 'border-studio-primary bg-studio-soft' : 'border-studio-line bg-studio-inset hover:border-studio-control'
                    }`}
                  >
                    <span className="text-sm text-studio-body font-medium">Composite</span>
                    <span className="text-[11px] text-studio-meta leading-snug">Несколько камер в одном кадре vMix. Зритель выбирает камеру.</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={stream.feedMode === 'single'}
                    disabled={updateFormat.isPending || offline}
                    onClick={() => updateFormat.mutate({ feedMode: 'single' })}
                    className={`flex flex-col gap-1 p-3 rounded-lg border text-left cursor-pointer transition-colors ${
                      stream.feedMode === 'single' ? 'border-studio-primary bg-studio-soft' : 'border-studio-line bg-studio-inset hover:border-studio-control'
                    }`}
                  >
                    <span className="text-sm text-studio-body font-medium">Single</span>
                    <span className="text-[11px] text-studio-meta leading-snug">Одна камера. Зритель видит кадр целиком.</span>
                  </button>
                </div>
              </div>

              {!delegated && <div className="studio-clear-chat">
                <span className="text-xs text-studio-meta">
                  Удалить все сообщения чата. Во время турнира чат общий для всех его ковров.
                </span>
                <button
                  onClick={async () => {
                    if (clearChat.isPending || offline) return;
                    const warning = 'Удалить все сообщения? Если канал показывает один турнир, '
                      + 'чат очистится на всех его коврах. Восстановить сообщения нельзя.';
                    if (await confirm(warning, 'Очистить чат')) {
                      clearChat.mutate();
                    }
                  }}
                  disabled={clearChat.isPending || offline}
                  className="studio-button studio-remove"
                >
                  <Trash size={12} />
                  {clearChat.isPending ? 'Очистка...' : 'Очистить чат'}
                </button>
                {clearChat.isError && <p role="alert">Не удалось очистить чат.</p>}
                {clearChat.isSuccess && <p role="status">Чат очищен</p>}
              </div>}
            </div>
          </section>

          <section className="studio-preview">
            <h2>Превью вне эфира</h2>
            {(uploadPreview.isError || deletePreview.isError) && <p role="alert">Не удалось изменить превью.</p>}
            <div className="flex flex-col gap-4">
              {stream.previewImagePath ? (
                <div className="flex flex-wrap items-center gap-4">
                  <img
                    src={`${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1/public/orgs/${orgSlug}/streams/${streamSlug}/thumbnail?${keyPart}t=${previewBump}`}
                    alt="Текущее превью"
                    className="w-40 aspect-video object-cover rounded-lg border border-studio-control"
                  />
                  {!delegated && <button
                    disabled={uploadPreview.isPending || deletePreview.isPending || offline}
                    onClick={async () => { if (await confirm('Удалить превью?', 'Удалить')) deletePreview.mutate(); }}
                    className="flex items-center gap-1 px-3 py-1.5 bg-red-50 hover:bg-red-100 text-studio-danger hover:text-red-800 text-xs rounded-lg transition-all active:scale-[0.98] cursor-pointer"
                  >
                    <Trash size={12} /> Удалить
                  </button>}
                </div>
              ) : (
                <div className="studio-no-preview"><ImageSquare size={40} />Нет изображения</div>
              )}
              <label className="flex items-center gap-2 px-3 py-2 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body text-xs rounded-lg transition-all cursor-pointer w-fit">
                <Upload size={14} />
                Загрузить изображение
                <input
                  type="file" disabled={uploadPreview.isPending || deletePreview.isPending || offline}
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) setCropTarget({ kind: 'stream', file });
                    e.target.value = '';
                  }}
                  className="sr-only"
                />
              </label>
              {uploadPreview.isPending && <p className="text-studio-meta text-xs">Загрузка...</p>}
            </div>
          </section>

        </div>

        <section id="archive" className="studio-archive">
          <h2>Записи канала</h2>
          {uploadBroadcastPreview.isError && <p role="alert">Не удалось обновить превью записи.</p>}
          {deleteBroadcast.isError && <p role="alert">Не удалось удалить запись.</p>}
          {!!bulkDeleteBroadcasts.data?.length && <p role="alert">Некоторые записи удалить не удалось. Проверьте список.</p>}
          {loadingArchive && <p role="status" className="text-sm text-studio-meta">
            {archivePaused ? 'Ждём подключения к сети…' : 'Загружаем записи…'}
          </p>}
          {archiveError && (
            <div role="alert" className="flex flex-wrap gap-3 items-center text-sm text-studio-danger">
              Не удалось загрузить архив
              <button type="button" className="studio-button px-3 py-2 rounded-lg border border-studio-line text-studio-body"
                onClick={() => reloadArchive()}>Повторить</button>
            </div>
          )}
          {!loadingArchive && !archiveError && visibleBroadcasts.length === 0 && (
            <div className="flex flex-col items-center py-8 gap-2">
              <VideoCamera size={32} className="text-studio-hint" weight="thin" />
              <p className="text-studio-meta text-sm">Записей пока нет</p>
            </div>
          )}

          {!delegated && visibleBroadcasts.length > 0 && (
            <div className="flex flex-wrap items-center justify-between mb-3">
              <label className="flex items-center gap-2 text-xs text-studio-meta cursor-pointer select-none">
                <input
                  type="checkbox"
                  className="accent-studio-primary"
                  disabled={archiveBlocked} checked={selectedIds.length === visibleBroadcasts.length}
                  onChange={(e) =>
                    setSelectedBroadcasts(
                      e.target.checked ? new Set(visibleBroadcasts.map((b) => b.id)) : new Set(),
                    )
                  }
                />
                Выбрать все
              </label>
              {selectedIds.length > 0 && (
                <button
                  onClick={async () => {
                    if (await confirm(`Удалить выбранные записи (${selectedIds.length})?`, 'Удалить'))
                      bulkDeleteBroadcasts.mutate(selectedIds);
                  }}
                  disabled={archiveBlocked}
                  className="flex items-center gap-1 px-2.5 py-1 bg-red-50 hover:bg-red-100 text-studio-danger hover:text-red-800 text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50"
                >
                  <Trash size={12} />
                  {bulkDeleteBroadcasts.isPending
                    ? 'Удаление...'
                    : `Удалить выбранные (${selectedIds.length})`}
                </button>
              )}
            </div>
          )}

          <div className="flex flex-col gap-2">
            {visibleBroadcasts.map((b) => (
              <div key={b.id} className="studio-archive-row">
                <div className="flex max-sm:flex-wrap items-center gap-3">
                  {!delegated && <label className="grid shrink-0 place-items-center max-lg:size-11">
                    <input
                      type="checkbox"
                      className="accent-studio-primary shrink-0"
                      aria-label={`Выбрать запись «${b.title}»`}
                      disabled={archiveBlocked} checked={selectedBroadcasts.has(b.id)}
                      onChange={(e) =>
                        setSelectedBroadcasts((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(b.id);
                          else next.delete(b.id);
                          return next;
                        })
                      }
                    />
                  </label>}
                  <div className="relative w-28 shrink-0 aspect-video bg-studio-soft rounded-md overflow-hidden hidden sm:block">
                    {b.hasPreview ? (
                      <img
                        src={broadcastPreviewUrl(b.id)}
                        alt=""
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                    ) : (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <VideoCamera size={20} className="text-studio-muted" weight="thin" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="min-w-0">
                      <span className="font-semibold text-sm text-studio-title">{b.title}</span>
                      {b.description && (
                        <span className="ml-2 text-studio-hint text-xs">{b.description}</span>
                      )}
                      <div className="text-xs text-studio-hint mt-0.5 font-mono tabular-nums">
                        {new Date(b.startedAt).toLocaleDateString('ru-RU')}
                        {b.recording?.duration ? ` · ${formatTime(b.recording.duration)}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="studio-archive-actions">
                    {b.recording?.status === 'ready' && (
                      <a
                        href={`/api/v1/org/broadcasts/${b.id}/recording/download`}
                        className="flex items-center gap-1 px-2.5 py-1 bg-studio-primary hover:bg-studio-primary-hover text-white text-xs rounded-md transition-all active:scale-[0.98] no-underline"
                      >
                        <DownloadSimple size={12} />
                        Скачать
                        {b.recording.fileSize
                          ? ` (${formatBytes(b.recording.fileSize)})`
                          : ''}
                      </a>
                    )}
                    {recordingStatus(b.recording?.status) === 'failed' && (
                      <span className="text-studio-danger text-xs">Не удалось обработать запись</span>
                    )}
                    {b.recording?.status === 'processing' && (
                      <span className="px-2.5 py-1 bg-studio-soft text-studio-meta text-xs rounded-md">
                        Обрабатывается...
                      </span>
                    )}
                    <label className="flex items-center gap-1 px-2.5 py-1 bg-studio-soft hover:bg-studio-hover text-studio-label text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer">
                      <ImageSquare size={12} />
                      {uploadBroadcastPreview.isPending ? 'Загрузка...' : 'Заменить превью'}
                      <input
                        type="file" disabled={uploadBroadcastPreview.isPending || archiveBlocked}
                        accept="image/jpeg,image/png,image/webp"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) setCropTarget({ kind: 'broadcast', file, broadcastId: b.id });
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {!delegated && <button
                      disabled={archiveBlocked}
                      onClick={async () => {
                        if (await confirm(`Удалить запись "${b.title}"?`, 'Удалить'))
                          deleteBroadcast.mutate(b.id);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 bg-red-50 hover:bg-red-100 text-studio-danger hover:text-red-800 text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer"
                    >
                      <Trash size={12} /> Удалить
                    </button>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {cropTarget && (
        <StudioCrop
          file={cropTarget.file}
          title={cropTarget.kind === 'stream' ? 'Статичное превью канала' : 'Превью записи'}
          onCancel={() => setCropTarget(null)}
          onApply={(cropped) => {
            if (cropTarget.kind === 'stream') uploadPreview.mutate(cropped);
            else uploadBroadcastPreview.mutate({ bid: cropTarget.broadcastId, file: cropped });
            setCropTarget(null);
          }}
        />
      )}
    </>
  );
}
