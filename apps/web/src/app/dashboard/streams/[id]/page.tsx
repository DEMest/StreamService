'use client';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useMeQuery } from '@/hooks/useMe';
import { recordingStatus } from '@/lib/playback';
import './stream.css';
import { channelName } from '@/components/dashboard/channel';
import { DashboardLayout } from '@/components/DashboardLayout';
import { RecordingControl, type RecordingMode } from '@/components/dashboard/RecordingControl';
import { StreamStats } from '@/components/dashboard/StreamStats';
import { StreamAccessControl } from '@/components/dashboard/StreamAccessControl';
import { ImageCropModal } from '@/components/ImageCropModal';
import {
  Broadcast,
  Gear,
  Archive,
  Copy,
  Eye,
  EyeSlash,
  ArrowsClockwise,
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
}

/**
 * Параметры подключения энкодера из ответа для конкретной трансляции.
 * `host: null` — норма: значит ингест на том же хосте, где открыт дашборд,
 * и адрес надо брать из `window.location`.
 */
interface IngestConfig {
  host: string | null;
  srtPort: number;
  rtmpPort: number;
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
  'w-full min-w-0 px-3 py-2 bg-studio-inset border border-studio-control rounded-lg max-sm:min-h-11 sm:text-sm text-studio-body placeholder:text-studio-hint focus:border-studio-primary focus:ring-1 max-lg:focus:ring-brand/30 lg:focus:ring-transparent outline-none transition-colors';

const ingestRow = 'grid grid-cols-[1fr_auto] items-center gap-1 py-3 border-b max-lg:border-zinc-800/40 lg:border-studio-line sm:flex sm:gap-3';
const ingestValue = 'col-span-2 row-start-2 flex-1 font-mono text-sm text-studio-label break-all';

function copyText(text: string) {
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
  } else {
    legacyCopy(text);
  }
}

function legacyCopy(text: string) {
  const el = document.createElement('textarea');
  el.value = text;
  el.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(el);
  el.focus();
  el.select();
  document.execCommand('copy');
  document.body.removeChild(el);
}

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
  if (!me.isSuccess) {
    return <DashboardLayout>
      <p role="status" className="p-6 text-sm text-studio-muted">
        {me.isError ? 'Не удалось проверить доступ.' : 'Проверяем доступ…'}
      </p>
    </DashboardLayout>;
  }
  const delegated = me.data.role === 'account';
  const scope = delegated ? me.data.account?.id : me.data.role === 'org_admin' ? me.data.orgId : undefined;
  if (!scope) {
    return <DashboardLayout><p className="p-6 text-sm text-studio-muted">Трансляция недоступна.</p></DashboardLayout>;
  }
  // При смене профиля закрываем открытый ключ и сбрасываем локальные формы.
  return <StreamDetailView key={`${me.data.role}:${scope}:${id}`} id={id} scope={scope} delegated={delegated} />;
}

function StreamDetailView({ id, scope, delegated }: { id: string; scope: string; delegated: boolean }) {
  const layout = delegated
    ? { section: 'channels' as const, delegated, hasDelegatedStreams: true }
    : { section: 'streams' as const };
  const studioHref = delegated ? '/dashboard/channels' : '/dashboard';
  const qc = useQueryClient();
  const [keyVisible, setKeyVisible] = useState(false);
  const [protocol, setProtocol] = useState<'srt' | 'rtmp'>('srt');

  // ── Queries ──

  const { data: stream, isPending: streamLoading, isPaused: streamPaused, isError: streamError } = useQuery({
    queryKey: ['org-stream-detail', id, scope, delegated, keyVisible],
    queryFn: ({ signal }) =>
      api.get<StreamDetail>(`/v1/org/streams/${id}${keyVisible ? '?reveal=true' : ''}`, { signal }),
    refetchInterval: 10_000,
    gcTime: 0,
    retry: false,
  });

  const {
    data: broadcasts, isPending: loadingArchive, isPaused: archivePaused, isError: archiveError, refetch: reloadArchive,
  } = useQuery({
    queryKey: ['org-stream-broadcasts', id, scope, delegated],
    queryFn: ({ signal }) => api.get<BroadcastItem[]>(`/v1/org/streams/${id}/broadcasts`, { signal }),
    enabled: stream?.delegated === delegated && !streamError,
    gcTime: 0,
    retry: false,
  });

  // ── Mutations ──

  const rotateKey = useMutation({
    mutationFn: async () => { await api.post(`/v1/org/streams/${id}/rotate-key`); },
    onSuccess: () => {
      setKeyVisible(true);
      qc.invalidateQueries({ queryKey: ['org-stream-detail', id] });
    },
  });

  const streamPatch = {
    mutationFn: (patch: Partial<Pick<StreamDetail, 'name' | 'description' | 'isPublic' | 'previewMode' | 'feedMode'>>) =>
      api.patch(`/v1/org/streams/${id}`, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['org-stream-detail', id] }),
  };
  // Сохранение текста по blur не должно отключить кнопку формата или доступа
  // между нажатием и отпусканием мыши.
  const updateStream = useMutation(streamPatch);
  const updateFormat = useMutation(streamPatch);
  const updateAccess = useMutation(streamPatch);

  const rotatePreviewKey = useMutation({
    mutationFn: async () => { await api.post(`/v1/org/streams/${id}/rotate-preview-key`); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['org-stream-detail', id] }),
  });

  const patchRecording = useMutation({
    mutationFn: (patch: { enabled?: boolean; mode?: RecordingMode }) =>
      api.patch(`/v1/org/streams/${id}/recording`, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['org-stream-detail', id] }),
  });

  const deleteBroadcast = useMutation({
    mutationFn: (bid: string) => api.delete(`/v1/org/broadcasts/${bid}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['org-stream-broadcasts', id] }),
  });

  // Мультивыбор для массового удаления записей.
  const [selectedBroadcasts, setSelectedBroadcasts] = useState<Set<string>>(new Set());
  const bulkDeleteBroadcasts = useMutation({
    mutationFn: (ids: string[]) => Promise.all(ids.map((bid) => api.delete(`/v1/org/broadcasts/${bid}`))),
    onSuccess: () => {
      setSelectedBroadcasts(new Set());
      qc.invalidateQueries({ queryKey: ['org-stream-broadcasts', id] });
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
    onSuccess: () => qc.invalidateQueries({ queryKey: ['org-stream-detail', id] }),
  });

  const clearChat = useMutation({
    mutationFn: () => api.post(`/v1/org/streams/${id}/chat/clear`),
  });

  // ── Derived ingest URLs ──

  // Хост берём из адресной строки, а не из конфига: дашборд открыт по тому же
  // адресу, по которому доступен и ингест — для развёртывания «всё на одной
  // машине» это верно всегда и не требует настройки. INGEST_HOST на бэкенде
  // перебивает это, когда медиа-сервер вынесен отдельно.
  //
  // Через useEffect, а не напрямую: на сервере window нет, и чтение его при
  // рендере дало бы расхождение разметки при гидрации.
  const [browserHost, setBrowserHost] = useState('');
  useEffect(() => setBrowserHost(window.location.hostname), []);

  const ingest = stream?.ingest;
  const serverHost = ingest?.host ?? browserHost;
  const srtPort = String(ingest?.srtPort ?? '');
  const rtmpPort = String(ingest?.rtmpPort ?? '');
  const orgSlug = stream?.orgSlug ?? '';
  const streamSlug = stream?.slug ?? '';

  // У приватного стрима всё публичное (страница, превью) открывается только
  // с ключом — без него студия сама упёрлась бы в «Трансляция закрыта».
  const viewKey = stream && !stream.isPublic && stream.previewKey ? stream.previewKey : null;
  const keyPart = viewKey ? `key=${viewKey}&` : '';
  const watchHref = `/watch/${orgSlug}/${streamSlug}${viewKey ? `?key=${viewKey}` : ''}`;

  const broadcastPreviewUrl = (bid: string) =>
    `${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1/public/orgs/${orgSlug}/streams/${streamSlug}/broadcasts/${bid}/preview?${keyPart}t=${previewBump}`;

  // Адрес показываем только когда известны И хост, И порт: строка с пустым
  // портом (`srt://host:?streamid=…`) выглядит рабочей, копируется одной
  // кнопкой и молча не подключается.
  const ingestReady = Boolean(serverHost && ingest);

  const srtStreamId = `publish:live/${orgSlug}/${streamSlug}`;
  const srtFullUrl =
    ingestReady && stream?.ingestKey
      ? `srt://${serverHost}:${srtPort}?streamid=${srtStreamId}&passphrase=${stream.ingestKey}`
      : '';
  const rtmpServer = ingestReady ? `rtmp://${serverHost}:${rtmpPort}/live` : '';
  const rtmpStreamKey = `${orgSlug}/${streamSlug}?key=${stream?.ingestKey ?? ''}`;
  const rtmpFullUrl =
    ingestReady && stream?.ingestKey
      ? `rtmp://${serverHost}:${rtmpPort}/live/${orgSlug}/${streamSlug}?key=${stream.ingestKey}`
      : '';

  // ── Loading / 404 ──

  if (streamLoading) {
    return (
      <DashboardLayout {...layout}>
        <div role="status" className="max-w-[920px] mx-auto px-6 py-8 text-studio-meta text-sm">
          {streamPaused ? 'Ждём подключения к сети…' : 'Загрузка...'}
        </div>
      </DashboardLayout>
    );
  }

  if (!stream || streamError || stream.delegated !== delegated) {
    return (
      <DashboardLayout {...layout}>
        <div className="max-w-[920px] mx-auto px-6 py-8 space-y-3">
          <p className="text-studio-muted text-sm">Трансляция недоступна.</p>
          <Link href={studioHref} className="inline-flex items-center max-sm:min-h-11 text-studio-primary text-sm hover:underline">
            ← Студия
          </Link>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout {...layout}>
      <div className="studio-stream max-w-[920px] mx-auto px-4 py-4 sm:px-6 sm:py-8 space-y-5 [overflow-wrap:anywhere]
        max-sm:[&>section]:p-4 max-sm:[&_button:not([role=switch])]:min-h-11">

        {/* Header */}
        <div className="studio-heading grid grid-cols-[1fr_auto] gap-y-1 sm:flex sm:items-start sm:justify-between sm:gap-4 sm:flex-wrap">
          <div className="contents sm:flex min-w-0 flex-col gap-1">
            <Link
              href={studioHref}
              className="studio-return inline-flex items-center gap-1 max-sm:min-h-11 text-sm text-studio-muted sm:text-xs sm:text-studio-meta hover:text-studio-label transition-colors no-underline mb-1"
            >
              <CaretLeft size={12} weight="bold" />
              Студия
            </Link>
            <h1 className="col-span-2 text-xl font-semibold max-lg:text-zinc-50 lg:text-studio-title tracking-tight flex max-sm:flex-wrap items-center gap-2.5">
              {channelName(stream)}
              {stream.isLive && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-studio-success text-[10px] font-medium">
                  <span className="w-1 h-1 rounded-full bg-emerald-400 animate-pulse" />
                  LIVE
                </span>
              )}
            </h1>
            <span className="col-span-2 text-xs text-studio-meta font-mono">/{stream.slug}</span>
          </div>
          <div className="hidden lg:flex flex-wrap items-center gap-2">
            <a href="#access" className="catalog-outline">Доступ</a>
            <a href="#archive" className="catalog-outline"><Archive aria-hidden /> Записи канала</a>
          </div>
          {orgSlug && streamSlug && (
            <Link
              href={watchHref}
              className="studio-watch studio-action col-start-2 row-start-1 inline-flex items-center gap-1.5 max-sm:min-h-11 px-3 py-1.5 bg-studio-soft hover:bg-studio-hover text-studio-body text-sm sm:text-xs font-medium rounded-md transition-all active:scale-[0.98] no-underline"
            >
              Смотреть
              <ArrowRight size={12} weight="bold" />
            </Link>
          )}
        </div>

        {/* Section: Broadcast Parameters */}
        {/* Живые метрики эфира: битрейт, транскодер, пропуск кадров, графики */}
        <StreamStats streamId={id} scope={scope} />

        <section id="broadcast" className="scroll-mt-4 bg-studio-panel border max-lg:border-zinc-800/50 lg:border-studio-line rounded-xl p-5">
          <div className="flex items-center justify-between mb-4 gap-3 flex-wrap max-sm:[&>div]:ml-auto">
            <h2 className="flex items-center gap-2 text-base font-medium text-studio-label">
              <Broadcast size={18} className="text-studio-primary" weight="fill" />
              Параметры трансляции
            </h2>
            <RecordingControl
              enabled={stream.recordingEnabled}
              isLive={stream.isLive}
              mode={stream.recordingMode}
              onPatch={(p) => patchRecording.mutate(p)}
              pending={patchRecording.isPending}
              available={true}
            />
          </div>

          {stream.recordingMode === 'manual' && stream.recordingEnabled && !stream.isLive && stream.currentBroadcastId && (
            <div
              className="flex items-center gap-1.5 mb-4 px-2.5 py-1.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-studio-warning text-xs font-medium w-fit"
              title="Стрим оборвался, но запись не завершена: следующий эфир продолжит эту же запись. Чтобы завершить и опубликовать в архив — выключите запись."
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              Запись на паузе — ждёт возврата стрима
            </div>
          )}

          {/* Protocol tabs */}
          <div role="group" aria-label="Протокол трансляции" className="studio-protocol flex gap-1 mb-4 bg-studio-inset rounded-lg p-1">
            {(['srt', 'rtmp'] as const).map((p) => (
              <button
                key={p}
                aria-pressed={protocol === p}
                onClick={() => setProtocol(p)}
                className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-all cursor-pointer ${
                  protocol === p ? 'bg-studio-primary text-white shadow-sm' : 'text-studio-muted hover:text-studio-body'
                }`}
              >
                {p.toUpperCase()}
              </button>
            ))}
          </div>

          <div key={protocol} className="studio-ingest flex flex-col">
            {protocol === 'srt' ? (
              <>
                <div className={ingestRow}>
                  <span className="w-28 shrink-0 text-xs text-studio-meta">Сервер</span>
                  <span className={ingestValue}>
                    {ingestReady ? serverHost : <span className="text-studio-hint">Загрузка...</span>}
                  </span>
                  {ingestReady && (
                    <button
                      onClick={() => copyText(serverHost)}
                      className="shrink-0 flex items-center gap-1 px-2.5 py-1 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer"
                    >
                      <Copy size={12} /> Копировать
                    </button>
                  )}
                </div>
                <div className={ingestRow}>
                  <span className="w-28 shrink-0 text-xs text-studio-meta">Порт</span>
                  <span className={ingestValue}>
                    {srtPort || <span className="text-studio-hint">Загрузка...</span>}
                  </span>
                  {srtPort && (
                    <button
                      onClick={() => copyText(srtPort)}
                      className="shrink-0 flex items-center gap-1 px-2.5 py-1 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer"
                    >
                      <Copy size={12} /> Копировать
                    </button>
                  )}
                </div>
                <div className={ingestRow}>
                  <span className="w-28 shrink-0 text-xs text-studio-meta">Stream ID</span>
                  <span className={ingestValue}>{srtStreamId}</span>
                  <button
                    onClick={() => copyText(srtStreamId)}
                    className="shrink-0 flex items-center gap-1 px-2.5 py-1 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer"
                  >
                    <Copy size={12} /> Копировать
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className={ingestRow}>
                  <span className="w-28 shrink-0 text-xs text-studio-meta">Сервер</span>
                  <span className={ingestValue}>
                    {rtmpServer || <span className="text-studio-hint">Загрузка...</span>}
                  </span>
                  {rtmpServer && (
                    <button
                      onClick={() => copyText(rtmpServer)}
                      className="shrink-0 flex items-center gap-1 px-2.5 py-1 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer"
                    >
                      <Copy size={12} /> Копировать
                    </button>
                  )}
                </div>
                <div className={ingestRow}>
                  <span className="w-28 shrink-0 text-xs text-studio-meta">Порт</span>
                  <span className={ingestValue}>
                    {rtmpPort || <span className="text-studio-hint">Загрузка...</span>}
                  </span>
                  {rtmpPort && (
                    <button
                      onClick={() => copyText(rtmpPort)}
                      className="shrink-0 flex items-center gap-1 px-2.5 py-1 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer"
                    >
                      <Copy size={12} /> Копировать
                    </button>
                  )}
                </div>
                <div className={ingestRow}>
                  <span className="w-28 shrink-0 text-xs text-studio-meta">Ключ потока</span>
                  <span className={ingestValue}>
                    {keyVisible
                      ? rtmpStreamKey
                      : `${orgSlug}/${streamSlug}?key=••••••••`}
                  </span>
                  {keyVisible && (
                    <button
                      onClick={() => copyText(rtmpStreamKey)}
                      className="shrink-0 flex items-center gap-1 px-2.5 py-1 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer"
                    >
                      <Copy size={12} /> Копировать
                    </button>
                  )}
                </div>
              </>
            )}

            {/* Passphrase row */}
            <div className="flex flex-col sm:flex-row sm:items-center py-3 gap-3">
              <span className="w-28 shrink-0 text-xs text-studio-meta">
                {protocol === 'srt' ? 'Passphrase' : 'Пароль'}
              </span>
              <span className={ingestValue}>
                {keyVisible
                  ? stream.ingestKey
                  : '••••••••••••••••••'}
              </span>
              <div className="sm:shrink-0 flex gap-1.5 flex-wrap sm:justify-end">
                {keyVisible && stream.ingestKey && (
                  <button
                    onClick={() => copyText(stream.ingestKey!)}
                    className="flex items-center gap-1 px-2.5 py-1 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer"
                  >
                    <Copy size={12} /> Копировать
                  </button>
                )}
                <button
                  onClick={() => setKeyVisible((v) => !v)}
                  className="flex items-center gap-1 px-2.5 py-1 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer"
                >
                  {keyVisible ? (
                    <>
                      <EyeSlash size={12} /> Скрыть
                    </>
                  ) : (
                    <>
                      <Eye size={12} /> Показать
                    </>
                  )}
                </button>
                <button
                  onClick={() => {
                    if (confirm('Сгенерировать новый ключ? Текущий стрим будет прерван.'))
                      rotateKey.mutate();
                  }}
                  disabled={rotateKey.isPending}
                  className="flex items-center gap-1 px-2.5 py-1 bg-studio-primary hover:bg-studio-primary-hover text-white text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50"
                >
                  <ArrowsClockwise size={12} /> Сменить
                </button>
              </div>
            </div>

            {/* Full URL hint */}
            {protocol === 'srt' && (
              <div className="pt-3 border-t max-lg:border-zinc-800/40 lg:border-studio-line">
                <p className="text-xs text-studio-meta mb-1.5">Полная ссылка для OBS (поле «Сервер»):</p>
                <div className="flex items-center gap-2 max-lg:bg-zinc-900 lg:bg-studio-soft rounded-lg px-3 py-2 border border-studio-line">
                  <code className="flex-1 text-xs text-studio-label font-mono break-all">
                    {srtFullUrl ||
                      `srt://${serverHost || 'сервер'}:${srtPort || 'порт'}?streamid=${srtStreamId}&passphrase=•••`}
                  </code>
                  {srtFullUrl && (
                    <button
                      onClick={() => copyText(srtFullUrl)}
                      className="shrink-0 p-1.5 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body rounded-md transition-all active:scale-[0.95] cursor-pointer"
                      title="Копировать"
                    >
                      <Copy size={14} />
                    </button>
                  )}
                </div>
                {!keyVisible && (
                  <p className="text-xs text-studio-hint mt-1">Покажите ключ, чтобы скопировать ссылку</p>
                )}
              </div>
            )}
            {protocol === 'rtmp' && (
              <div className="pt-3 border-t max-lg:border-zinc-800/40 lg:border-studio-line">
                <p className="text-xs text-studio-meta mb-1.5">
                  vMix / OBS: в поле «URL» («Сервер») вставьте Сервер, в поле «Stream Name or
                  Key» («Ключ потока») — Ключ потока. Не вставляйте полную ссылку в поле «URL»
                  vMix: он допишет «/» в конец, и сервер отклонит ключ.
                </p>
                <p className="text-xs text-studio-meta mb-1.5">
                  Полная ссылка (для клиентов с одним полем адреса, например ffmpeg):
                </p>
                <div className="flex items-center gap-2 max-lg:bg-zinc-900 lg:bg-studio-soft rounded-lg px-3 py-2 border border-studio-line">
                  <code className="flex-1 text-xs text-studio-label font-mono break-all">
                    {rtmpFullUrl ||
                      `rtmp://${serverHost || 'сервер'}:${rtmpPort || 'порт'}/live/${orgSlug}/${streamSlug}?key=•••`}
                  </code>
                  {rtmpFullUrl && (
                    <button
                      onClick={() => copyText(rtmpFullUrl)}
                      className="shrink-0 p-1.5 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body rounded-md transition-all active:scale-[0.95] cursor-pointer"
                      title="Копировать"
                    >
                      <Copy size={14} />
                    </button>
                  )}
                </div>
                {!keyVisible && (
                  <p className="text-xs text-studio-hint mt-1">Покажите ключ, чтобы скопировать ссылку</p>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Section: Stream Settings */}
        <section className="studio-stream-settings bg-studio-panel border max-lg:border-zinc-800/50 lg:border-studio-line rounded-xl p-5">
          <h2 className="flex items-center gap-2 text-base font-medium text-studio-label mb-4">
            <Gear size={18} className="text-studio-muted" />
            Настройки стрима
          </h2>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="stream-name" className="text-xs text-studio-meta">Название</label>
              <input
                id="stream-name"
                key={stream.name}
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
                key={stream.description}
                defaultValue={stream.description ?? ''}
                onBlur={(e) => {
                  if (e.target.value !== (stream.description ?? '')) {
                    updateStream.mutate({ description: e.target.value || undefined });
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
                pending={updateAccess.isPending}
                rotatePending={rotatePreviewKey.isPending}
                onCopy={copyText}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="stream-camera" className="text-xs text-studio-meta">Камера для превью (во время стрима)</label>
              <select
                id="stream-camera"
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
                  disabled={updateFormat.isPending}
                  onClick={() => updateFormat.mutate({ feedMode: 'composite' })}
                  className={`flex flex-col gap-1 p-3 rounded-lg border text-left cursor-pointer transition-colors ${
                    stream.feedMode === 'composite' ? 'border-studio-primary max-lg:bg-brand/10 lg:bg-studio-soft' : 'border-studio-line bg-studio-inset hover:border-studio-control'
                  }`}
                >
                  <span className="text-sm text-studio-body font-medium">Composite</span>
                  <span className="text-[11px] text-studio-meta leading-snug">Единый кадр с несколькими камерами (vMix), зритель кропает квадранты</span>
                </button>
                <button
                  type="button"
                  aria-pressed={stream.feedMode === 'single'}
                  disabled={updateFormat.isPending}
                  onClick={() => updateFormat.mutate({ feedMode: 'single' })}
                  className={`flex flex-col gap-1 p-3 rounded-lg border text-left cursor-pointer transition-colors ${
                    stream.feedMode === 'single' ? 'border-studio-primary max-lg:bg-brand/10 lg:bg-studio-soft' : 'border-studio-line bg-studio-inset hover:border-studio-control'
                  }`}
                >
                  <span className="text-sm text-studio-body font-medium">Single</span>
                  <span className="text-[11px] text-studio-meta leading-snug">Одна камера целиком, для холста-компоновки на стороне зрителя</span>
                </button>
              </div>
            </div>

            {!delegated && <div className="flex items-center justify-between gap-3 pt-3 border-t max-lg:border-zinc-800/40 lg:border-studio-line">
              <span className="text-xs text-studio-meta">Удалить все сообщения чата этого стрима</span>
              <button
                onClick={() => {
                  if (clearChat.isPending) return;
                  if (confirm('Удалить все сообщения чата этого стрима? Действие необратимо.')) clearChat.mutate();
                }}
                disabled={clearChat.isPending}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-studio-soft hover:bg-studio-hover text-studio-label hover:text-studio-title transition-all cursor-pointer disabled:opacity-50"
              >
                <Trash size={12} />
                {clearChat.isPending ? 'Очистка...' : 'Очистить чат'}
              </button>
            </div>}
          </div>
        </section>

        {/* Section: Preview image */}
        <section className="studio-preview bg-studio-panel border max-lg:border-zinc-800/50 lg:border-studio-line rounded-xl p-5">
          <h2 className="flex items-center gap-2 text-base font-medium text-studio-label mb-4">
            <ImageSquare size={18} className="text-studio-muted" />
            Статичное превью (когда стрим не идёт)
          </h2>
          <div className="flex flex-col gap-4">
            {stream.previewImagePath ? (
              <div className="flex flex-wrap items-center gap-4">
                <img
                  src={`${process.env.NEXT_PUBLIC_API_URL ?? '/api'}/v1/public/orgs/${orgSlug}/streams/${streamSlug}/thumbnail?${keyPart}t=${previewBump}`}
                  alt="Текущее превью"
                  className="w-40 aspect-video object-cover rounded-lg border border-studio-control"
                />
                {!delegated && <button
                  onClick={() => { if (confirm('Удалить превью?')) deletePreview.mutate(); }}
                  className="flex items-center gap-1 px-3 py-1.5 max-lg:bg-red-900/30 lg:bg-red-50 max-lg:hover:bg-red-900/60 lg:hover:bg-red-100 text-studio-danger max-lg:hover:text-red-300 lg:hover:text-red-800 text-xs rounded-lg transition-all active:scale-[0.98] cursor-pointer"
                >
                  <Trash size={12} /> Удалить
                </button>}
              </div>
            ) : (
              <p className="text-studio-hint text-xs">Не установлено</p>
            )}
            <label className="flex items-center gap-2 px-3 py-2 bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body text-xs rounded-lg transition-all cursor-pointer w-fit">
              <Upload size={14} />
              Загрузить изображение
              <input
                type="file"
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

        {/* Section: Broadcasts Archive */}
        <section id="archive" className="scroll-mt-4 bg-studio-panel border max-lg:border-zinc-800/50 lg:border-studio-line rounded-xl p-5">
          <h2 className="flex items-center gap-2 text-base font-medium text-studio-label mb-4">
            <Archive size={18} className="text-studio-muted" />
            Архив трансляций
          </h2>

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
            <div className="flex flex-col items-center py-8 gap-2 max-lg:opacity-40">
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
                  checked={selectedBroadcasts.size === visibleBroadcasts.length}
                  onChange={(e) =>
                    setSelectedBroadcasts(
                      e.target.checked ? new Set(visibleBroadcasts.map((b) => b.id)) : new Set(),
                    )
                  }
                />
                Выбрать все
              </label>
              {selectedBroadcasts.size > 0 && (
                <button
                  onClick={() => {
                    if (confirm(`Удалить выбранные записи (${selectedBroadcasts.size})?`))
                      bulkDeleteBroadcasts.mutate(Array.from(selectedBroadcasts));
                  }}
                  disabled={bulkDeleteBroadcasts.isPending}
                  className="flex items-center gap-1 px-2.5 py-1 max-lg:bg-red-900/30 lg:bg-red-50 max-lg:hover:bg-red-900/60 lg:hover:bg-red-100 text-studio-danger max-lg:hover:text-red-300 lg:hover:text-red-800 text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50"
                >
                  <Trash size={12} />
                  {bulkDeleteBroadcasts.isPending
                    ? 'Удаление...'
                    : `Удалить выбранные (${selectedBroadcasts.size})`}
                </button>
              )}
            </div>
          )}

          <div className="flex flex-col gap-2">
            {visibleBroadcasts.map((b) => (
              <div key={b.id} className="bg-studio-inset rounded-lg p-3.5">
                <div className="flex max-sm:flex-wrap items-center gap-3">
                  {!delegated && <input
                    type="checkbox"
                    className="accent-studio-primary shrink-0"
                    aria-label={`Выбрать запись «${b.title}»`}
                    checked={selectedBroadcasts.has(b.id)}
                    onChange={(e) =>
                      setSelectedBroadcasts((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(b.id);
                        else next.delete(b.id);
                        return next;
                      })
                    }
                  />}
                  <div className="relative w-28 shrink-0 aspect-video max-lg:bg-zinc-900 lg:bg-studio-soft rounded-md overflow-hidden hidden sm:block">
                    {b.hasPreview ? (
                      <img
                        src={broadcastPreviewUrl(b.id)}
                        alt=""
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                    ) : (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <VideoCamera size={20} className="max-lg:text-zinc-700 lg:text-studio-muted" weight="thin" />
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
                  <div className="flex gap-1.5 max-sm:w-full sm:shrink-0 flex-wrap sm:justify-end max-sm:[&>*]:min-h-11">
                    {b.recording?.status === 'ready' && (
                      <a
                        href={`/api/v1/org/broadcasts/${b.id}/recording/download`}
                        className="flex items-center gap-1 px-2.5 py-1 bg-studio-primary hover:bg-studio-primary-hover text-white text-xs rounded-md transition-all active:scale-[0.98] no-underline"
                      >
                        <DownloadSimple size={12} />
                        Скачать
                        {b.recording.fileSize
                          ? ` (${(b.recording.fileSize / 1024 / 1024 / 1024).toFixed(1)} ГБ)`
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
                        type="file"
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
                      onClick={() => {
                        if (confirm(`Удалить запись "${b.title}"?`))
                          deleteBroadcast.mutate(b.id);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 max-lg:bg-red-900/30 lg:bg-red-50 max-lg:hover:bg-red-900/60 lg:hover:bg-red-100 text-studio-danger max-lg:hover:text-red-300 lg:hover:text-red-800 text-xs rounded-md transition-all active:scale-[0.98] cursor-pointer"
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
        <ImageCropModal
          file={cropTarget.file}
          title={cropTarget.kind === 'stream' ? 'Статичное превью стрима' : 'Превью записи'}
          onCancel={() => setCropTarget(null)}
          onApply={(cropped) => {
            if (cropTarget.kind === 'stream') uploadPreview.mutate(cropped);
            else uploadBroadcastPreview.mutate({ bid: cropTarget.broadcastId, file: cropped });
            setCropTarget(null);
          }}
        />
      )}
    </DashboardLayout>
  );
}
