'use client';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { watchPath } from '@/lib/watch-path';
import { api } from '@/lib/api';
import MatPlayer from '@/components/MatPlayer';
import { usePlayerScreen } from '@/hooks/usePlayerScreen';
import { useCatalogDesktop } from './catalog/useCatalog';
import { PlayerControls, usePlayback } from './PlayerControls';
import ViewSwitcher, { CameraSelect, type ViewMode } from '@/components/ViewSwitcher';
import { CatalogError, CatalogLoading } from './catalog/CatalogStates';
import { VideoCover } from './catalog/VideoCover';
import { formatTime, formatRecordingDate, recordingStatus } from '@/lib/playback';
import { Header } from '@/components/Header';
import { FeedbackButton } from '@/components/FeedbackButton';
import { recordingCamera, recordingTitle } from './afisha/cards';
import { position, useArchivePosition } from './afisha/progress';
import { X, CaretLeft, CaretRight, VideoCamera } from '@phosphor-icons/react';

interface BroadcastItem {
  id: string;
  title: string;
  description?: string;
  startedAt: string;
  endedAt: string;
  hasPreview?: boolean;
  recording?: {
    id: string;
    status: string;
    // null у processing/failed — см. toRecordingSummary на бэкенде.
    fileSize?: number | null;
    duration?: number | null;
  };
  /**
   * Адрес master.m3u8 записи. Собирает сервер: у приватного стрима архив
   * играет только адрес с ключом в пути, и только сервер знает текущий режим.
   */
  hlsUrl: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? '/api';

interface ArchiveViewProps {
  orgSlug: string;
  streamSlug: string;
}

/**
 * Archive-компонент конкретного Stream'а: рендерит список broadcast'ов и
 * плеер recording'а для Stream'а `<orgSlug>/<streamSlug>`.
 *
 * `streamSlug=''` — дефолтный Stream орги: пустой URL-сегмент между двумя
 * `/` не матчится Express'ом на бэкенде, поэтому в этом случае endpoint'ы
 * идут БЕЗ `/streams/<slug>` — см. соседние роуты в PublicController /
 * RecordingController (getDefaultStreamBroadcasts, serveHlsDefault и т.д.).
 *
 * URL'ы endpoint'ов (именованный Stream / дефолтный Stream):
 *   /v1/public/orgs/<org>/streams/<stream>/broadcasts            | /v1/public/orgs/<org>/broadcasts
 *   адрес записи приходит готовым в `hlsUrl` (у приватного стрима — с ключом в пути)
 *   /v1/public/orgs/<org>/streams/<stream>/broadcasts/<id>/preview | /v1/public/orgs/<org>/broadcasts/<id>/preview
 *
 * Кнопка «← к стриму» ведёт на watch-страницу `/watch/<org>/<stream>`
 * (для дефолтного Stream'а — на обзор орги `/watch/<org>`, у него нет
 * отдельной live-watch страницы).
 */
export function ArchiveView({ orgSlug, streamSlug }: ArchiveViewProps) {
  const isDefaultStream = streamSlug === '';
  const apiBasePath = isDefaultStream
    ? `/v1/public/orgs/${orgSlug}`
    : `/v1/public/orgs/${orgSlug}/streams/${streamSlug}`;

  const searchParams = useSearchParams();
  const previewKey = searchParams.get('key') ?? undefined;
  // Пришли с плоского /archive по ссылке на конкретную запись — откроем её
  // плеер сразу, как только список broadcast'ов подтвердит, что она готова.
  const initialBroadcastId = searchParams.get('broadcast');
  const appliedInitialBroadcast = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [viewMode, setViewMode] = useState<ViewMode>('multicam');
  const [viewPanelOpen, setViewPanelOpen] = useState(false);
  const desktop = useCatalogDesktop(false);
  const selectedCard = useRef<HTMLButtonElement>(null);

  const url = previewKey
    ? `${apiBasePath}/broadcasts?key=${previewKey}`
    : `${apiBasePath}/broadcasts`;

  const { data: broadcasts, isLoading, isPaused: waitingForNetwork, isError, refetch } = useQuery({
    queryKey: ['broadcasts', orgSlug, streamSlug, previewKey],
    queryFn: () => api.get<BroadcastItem[]>(url),
    // Пока есть хоть одна processing-запись — поллим каждые 5 сек, чтобы карточка
    // обновилась как только конвертация завершится.
    refetchInterval: query => query.state.data?.some(b => b.recording?.status === 'processing') ? 5000 : false,
  });

  useEffect(() => {
    if (!initialBroadcastId || appliedInitialBroadcast.current || !broadcasts) return;
    appliedInitialBroadcast.current = true;
    const match = broadcasts.find((b) => b.id === initialBroadcastId && b.recording?.status === 'ready');
    if (!match) return;
    setSelectedId(match.id);
    if (!previewKey && !match.hlsUrl?.includes('/private/')) {
      setOffset(position(searchParams.get('t'), match.recording?.duration ?? 0));
      const camera = recordingCamera(match.id, searchParams.get('cam'));
      if (camera) setViewMode((['multicam', 'cam1', 'cam2', 'cam3', 'cam4'] as const)[camera]);
    }
  }, [initialBroadcastId, broadcasts, previewKey, searchParams]);

  const selected = broadcasts?.find(b => b.id === selectedId);
  const recordingUrl = selected?.hlsUrl ?? null;
  const screen = usePlayerScreen(!!recordingUrl && !desktop);
  const isFullscreen = screen.full && !!recordingUrl;
  const playerContainerRef = screen.frame;
  const playback = usePlayback(recordingUrl, isFullscreen, !desktop);
  const publicId = previewKey || recordingUrl?.includes('/private/') ? undefined : selected?.id;
  useArchivePosition(playback.player, recordingUrl, publicId ? offset : 0, publicId);
  const selectedTitle = selected && recordingTitle(selected);

  useEffect(() => {
    if (selectedId && recordingUrl) {
      playerContainerRef.current?.focus({ preventScroll: true });
      playerContainerRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedId, recordingUrl]);

  const watchBasePath = watchPath(orgSlug, streamSlug);
  const watchLink = previewKey ? `${watchBasePath}?key=${previewKey}` : watchBasePath;

  function closePlayer() {
    if (screen.full) screen.close();
    setSelectedId(null);
    setOffset(0);
    setViewMode('multicam');
    setViewPanelOpen(false);
    selectedCard.current?.focus();
  }

  function handleVideoClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!desktop) {
      playback.tap();
      return;
    }
    playback.setMenu(false);
    if (viewMode !== 'multicam') { setViewMode('multicam'); return; }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    if      (x < 0.5 && y < 0.5) setViewMode('cam1');
    else if (x >= 0.5 && y < 0.5) setViewMode('cam2');
    else if (x < 0.5)             setViewMode('cam3');
    else                           setViewMode('cam4');
  }

  // Показываем все broadcasts, у которых есть Recording-объект (даже processing).
  const visibleBroadcasts = broadcasts?.filter(b => !!b.recording) ?? [];

  return (
    <div className="viewer-page min-h-[100dvh]">
      {!isFullscreen && <Header />}

      {/* Breadcrumb / back link — отдельная плашка между Header'ом и плеером,
          даёт быстрый возврат на watch-страницу соответствующего Stream'а. */}
      {!isFullscreen && (
        <div className="recording-links max-w-[920px] mx-auto px-6 pt-4 flex items-center justify-between gap-4">
          <Link
            href={watchLink}
            prefetch={false}
            className="inline-flex items-center gap-1.5 text-zinc-500 hover:text-zinc-300 transition-colors text-xs no-underline"
          >
            <CaretLeft size={14} weight="bold" />
            К трансляции
          </Link>
          {!!publicId && offset > 0 && (
            <button type="button" className="text-xs font-semibold whitespace-nowrap" onClick={() => {
              playback.player.current?.seekTo(0);
              setOffset(0);
            }}>С начала</button>
          )}
          <FeedbackButton variant="panel" context={{ orgSlug, streamSlug: streamSlug || undefined }} />
        </div>
      )}

      {/* Player */}
      {selectedId && recordingUrl && (
        <div className={!isFullscreen ? 'recording-stage' : 'bg-black'}>
          <div
            ref={playerContainerRef}
            data-player-full={screen.full || undefined}
            onMouseMove={playback.onMouseMove}
            tabIndex={-1}
            role="region"
            aria-label={selectedTitle || 'Плеер записи'}
            className={`recording-player relative bg-black mx-auto w-full ${isFullscreen ? 'h-dvh' : 'max-w-[1100px] md:max-h-[70vh]'}`}
          >
            {!isFullscreen && <div className="w-full" style={{ paddingTop: '56.25%' }} />}
            <div className="absolute inset-0 cursor-pointer" onClick={handleVideoClick}>
              <MatPlayer {...playback.media} streamUrl={recordingUrl} viewMode={viewMode} isArchive />
            </div>

            {/* Buffering spinner */}
            {playback.buffering && (
              <div className="absolute inset-0 flex items-center justify-center z-[11] pointer-events-none">
                <div className="w-12 h-12 border-3 border-zinc-600 border-t-white rounded-full animate-spin" />
              </div>
            )}

            {/* View panel toggle */}
            {desktop && !isFullscreen && (
              <>
                <button
                  aria-label="Выбор камеры" aria-expanded={viewPanelOpen}
                  onClick={(e) => { e.stopPropagation(); setViewPanelOpen((v) => !v); }}
                  className="camera-toggle absolute top-1/2 -translate-y-1/2 z-10 bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700/50 p-1.5 cursor-pointer rounded-r-lg transition-all text-white"
                  style={{ left: viewPanelOpen ? 160 : 0 }}>
                  {viewPanelOpen ? <CaretLeft size={14} /> : <CaretRight size={14} />}
                </button>
                {viewPanelOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-0 inset-y-0 w-40 backdrop-blur-sm p-4 flex flex-col justify-center z-[9]"
                    style={{ background: 'rgba(12,12,14,0.95)' }}>
                    <ViewSwitcher mode={viewMode} onChange={setViewMode} />
                  </div>
                )}
              </>
            )}

            <PlayerControls playback={playback} toggleScreen={screen.toggle}>
              {!desktop && screen.full && <CameraSelect mode={viewMode} onChange={setViewMode} />}
            </PlayerControls>

            {/* Close button */}
            <button
              onClick={closePlayer}
              className="recording-close absolute top-3 right-3 bg-black/70 hover:bg-black text-white p-2 rounded-lg z-20 transition-all cursor-pointer border-none flex items-center gap-1.5 text-xs"
            >
              <X size={14} /> Закрыть
            </button>

            {/* Title overlay */}
            {selected && !isFullscreen && (
              <div className="recording-title pointer-events-none absolute top-0 inset-x-0 px-4 py-3 z-[15]" style={{ background: 'linear-gradient(rgba(0,0,0,0.7), transparent)' }}>
                <div className="font-semibold text-sm text-zinc-100">{selectedTitle}</div>
                <div className="text-zinc-500 text-xs mt-0.5">{formatRecordingDate(selected.startedAt)}</div>
              </div>
            )}
          </div>
          {!desktop && !screen.full && <ViewSwitcher mode={viewMode} onChange={setViewMode} compact />}
        </div>
      )}

      {/* Broadcast list */}
      <main className="liga-catalog catalog-main viewer-recordings">
        <div className="catalog-heading viewer-heading"><h1>Архив трансляции</h1></div>
        {!broadcasts && (waitingForNetwork ? <p className="catalog-note" role="status">Ждём подключения к сети…</p>
          : isError ? <CatalogError retry={() => void refetch()} /> : <CatalogLoading compact label="Загружаем записи…" />)}
        {!isLoading && broadcasts && visibleBroadcasts.length === 0 && (
          <div className="flex flex-col items-center justify-center py-24 gap-3 opacity-50">
            <VideoCamera size={48} className="text-zinc-600" weight="thin" />
            <p className="text-zinc-500 text-sm">Записей пока нет</p>
          </div>
        )}

        <div className="catalog-grid">
          {visibleBroadcasts.map((b) => {
            const status = recordingStatus(b.recording?.status);
            const isReady = status === 'ready';
            const preview = b.hasPreview
              ? `${API_BASE}${apiBasePath}/broadcasts/${b.id}/preview${previewKey ? `?key=${previewKey}` : ''}`
              : null;
            const title = recordingTitle(b);
            const choose = () => {
              if (!isReady) return;
              setOffset(0);
              setViewMode('multicam');
              setSelectedId(b.id);
            };
            return <article className="catalog-poster" key={b.id}>
              <button type="button" disabled={!isReady} aria-pressed={selectedId === b.id}
                ref={selectedId === b.id ? selectedCard : undefined} onClick={selectedId === b.id ? closePlayer : choose}>
                <VideoCover status={status} src={preview}
                  duration={isReady && b.recording?.duration ? formatTime(b.recording.duration) : undefined} />
                <strong>{title || formatRecordingDate(b.startedAt)}</strong>
                {title && <span>{formatRecordingDate(b.startedAt)}</span>}
                {b.description && b.description !== title && <small className="line-clamp-2">{b.description}</small>}
              </button>
            </article>;
          })}
        </div>
      </main>
    </div>
  );
}
