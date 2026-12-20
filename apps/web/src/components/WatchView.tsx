'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { CaretLeft, CaretRight, ChatCircle, Eye, X } from '@phosphor-icons/react';
import { api } from '@/lib/api';
import { useQoeBeacon } from '@/hooks/useQoeBeacon';
import { usePlayerScreen } from '@/hooks/usePlayerScreen';
import MatPlayer from './MatPlayer';
import { WatchTiming, type WatchVenue } from './WatchTiming';
import ViewSwitcher, { CameraSelect, nextCamera, type PlayerViewMode } from './ViewSwitcher';
import { Chat } from './Chat';
import { useCatalogDesktop } from './catalog/useCatalog';
import { WatchBar, WatchIdle } from './WatchPanels';
import { Header } from './Header';
import { AdBanner } from './AdBanner';
import { PlayerControls, usePlayback } from './PlayerControls';

interface Me { sub: string; role: string; orgSlug?: string }

interface OrgWatch {
  slug: string;
  name: string;
  description?: string;
  hasImage?: boolean;
  isLive: boolean;
  streamTitle: string;
  streamDescription?: string;
  streamIsPublic: boolean;
  feedMode: 'single' | 'composite';
  accessDenied?: boolean;
}

interface StreamInfo {
  hlsUrl: string;
  scoreboard?: WatchVenue[];
  feedMode: 'single' | 'composite';
}

interface WatchViewProps {
  phone?: boolean;
  orgSlug: string;
  streamSlug: string;
}

/**
 * Watch-компонент конкретного Stream'а: рендерит плеер + чат для Stream'а
 * `<orgSlug>/<streamSlug>`.
 */
export function WatchView({ orgSlug, streamSlug, phone = false }: WatchViewProps) {
  const apiBasePath = `/v1/public/orgs/${orgSlug}/streams/${streamSlug}`;
  const searchParams = useSearchParams();
  const desktop = useCatalogDesktop(phone);
  const previewKey = searchParams.get('key') ?? undefined;
  const qc = useQueryClient();
  const router = useRouter();

  const { data: me, isLoading: meLoading } = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<Me>('/v1/auth/me'),
    retry: false,
  });
  const isOwner = me?.orgSlug === orgSlug;

  const [viewMode, setViewMode] = useState<PlayerViewMode>('multicam');
  const [chatOpen, setChatOpen] = useState(true);
  const [overlayChat, setOverlayChat] = useState(false);
  const [viewPanelOpen, setViewPanelOpen] = useState(false);
  const [viewerCount, setViewerCount] = useState<number | null>(null);
  const touchStart = useRef<number>();

  // Телеметрия ёмкости: сколько плееров реально тянут эфир и не рвётся ли у
  // них воспроизведение. Только для живого просмотра — архив раздаётся из S3
  // и на канал сервера не влияет.
  const qoe = useQoeBeacon({ orgSlug, streamSlug: streamSlug ?? '', enabled: true });

  const apiUrl = previewKey
    ? `${apiBasePath}?key=${previewKey}`
    : apiBasePath;

  const { data: org, isError: orgFailed, refetch: reloadOrg } = useQuery({
    queryKey: ['watch', orgSlug, streamSlug, previewKey],
    queryFn: () => api.get<OrgWatch>(apiUrl),
    refetchInterval: 15_000,
  });

  // Конфиг стрима + адрес HLS. Своего таймера здесь нет намеренно: адрес
  // плейлиста зависит только от слагов и режима доступа, а feedMode меняется
  // только правкой стрима в кабинете. Пока эфир идёт, перезапрашивать нечего,
  // а зритель смотрит часами.
  //
  // Ответ становится другим в двух случаях, и оба ловит 15-секундный опрос
  // `watch` выше — второй таймер на те же данные не нужен:
  //  - эфир погас и зажёгся снова (пока эфира нет, ручка отдаёт 404 «No live
  //    stream»). Ловит `enabled`: на время офлайна запрос выключен, а обратный
  //    переход false→true react-query отрабатывает новым запросом;
  //  - стрим открыли или закрыли: у приватного адрес с ключом в пути, у
  //    публичного — обычный, и прежний в момент переключения гаснет. Ловит
  //    `streamIsPublic` в ключе запроса. Обычно быстрее успевает
  //    `access_changed` из чата (handleAccessChanged), опрос — страховка на
  //    случай, если сокет это событие пропустил.
  const accessDenied = org?.accessDenied === true;
  const canWatch = org?.isLive === true && !accessDenied;
  const { data: streamData, isError: streamFailed, refetch: reloadStream } = useQuery({
    queryKey: ['stream', orgSlug, streamSlug, previewKey, org?.streamIsPublic],
    queryFn: () => api.get<StreamInfo>(`${apiBasePath}/stream${previewKey ? `?key=${previewKey}` : ''}`),
    enabled: canWatch,
    retry: false,
  });

  // Организация открыла/закрыла стрим или сменила ссылку — сервер сообщает
  // об этом через чат, и мы сразу перезапрашиваем доступ, а не ждём
  // 15-секундного опроса: отрезанный зритель не должен лишние секунды долбить
  // сервер 404-ми. Адрес эфира перезапрашивать отдельно не нужно — и вредно:
  // запрос ушёл бы раньше, чем страница узнает о закрытии, и получил бы 404.
  // Новый адрес стрима, ставшего публичным, приносит смена `streamIsPublic`
  // в ключе запроса выше.
  function handleAccessChanged() {
    qc.invalidateQueries({ queryKey: ['watch', orgSlug, streamSlug] });
  }

  // Отключение запроса не удаляет кэш React Query. После конца эфира
  // или отзыва доступа сразу убираем старый HLS и счётчик зрителей.
  useEffect(() => {
    if (!canWatch) setViewerCount(null);
  }, [canWatch]);

  // ── Derived state ───────────────────────────────────────────────────────
  const stream = canWatch ? streamData : undefined;
  const compositeUrl = stream?.hlsUrl;

  const screen = usePlayerScreen(!!compositeUrl && !desktop);
  const playback = usePlayback(compositeUrl, screen.full, !desktop);
  const showChat = screen.full ? overlayChat : chatOpen;

  useEffect(() => { if (!screen.full) setOverlayChat(false); }, [screen.full]);
  useEffect(() => {
    if (!compositeUrl && screen.full) screen.close();
  }, [compositeUrl, screen.full]);

  function handleVideoClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!desktop) {
      const rect = e.currentTarget.getBoundingClientRect();
      if (composite && !screen.full && e.clientX > rect.left + rect.width / 2) {
        setViewMode(nextCamera);
        playback.show();
      } else {
        playback.tap();
      }
      return;
    }
    playback.setMenu(false);
    if (!stream || stream.feedMode === 'single') return;

    if (viewMode !== 'multicam') { setViewMode('multicam'); return; }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    if      (x < 0.5 && y < 0.5) setViewMode('cam1');
    else if (x >= 0.5 && y < 0.5) setViewMode('cam2');
    else if (x < 0.5)             setViewMode('cam3');
    else                           setViewMode('cam4');
  }

  const archiveBasePath = `/watch/${orgSlug}/${streamSlug}/archive`;
  const archiveLink = previewKey
    ? `${archiveBasePath}?key=${previewKey}`
    : archiveBasePath;

  const orgTitle = org?.name || orgSlug;
  const streamTitle = org?.streamTitle?.trim() || '';
  const orgHref = previewKey ? `/watch/${orgSlug}?key=${previewKey}` : `/watch/${orgSlug}`;

  const retry = !org && orgFailed ? () => void reloadOrg()
    : org?.isLive && streamFailed ? () => void reloadStream() : undefined;
  const composite = stream?.feedMode === 'composite';
  // Один экземпляр MatPlayer на весь эфир, в том числе при смене ориентации.
  return <div className="viewer-page viewer-watch flex flex-col" data-expanded={screen.full || undefined}>
    {!screen.full && <Header />}
    {!screen.full && <WatchBar orgSlug={orgSlug} streamSlug={streamSlug} orgHref={orgHref} orgTitle={orgTitle}
      hasImage={org?.hasImage} streamTitle={accessDenied ? '' : streamTitle}
      live={!!compositeUrl} archive={compositeUrl ? archiveLink : undefined}
      chatOpen={chatOpen} toggleChat={accessDenied ? undefined : () => setChatOpen(v => !v)} />}

    <div className="watch-stage flex-1 flex overflow-hidden" ref={screen.frame}
      data-player-full={screen.full || undefined}>
      <div className="watch-video flex-1 relative overflow-hidden bg-black" onMouseMove={playback.onMouseMove}>
        {compositeUrl ? <>
          <div className="absolute inset-0 cursor-pointer" onClick={handleVideoClick}
            onTouchStart={event => {
              if (!screen.full && !desktop && event.touches.length === 1) touchStart.current = event.touches[0].clientY;
            }}
            onTouchCancel={() => { touchStart.current = undefined; }}
            onTouchEnd={event => {
              if (touchStart.current !== undefined && event.changedTouches[0].clientY - touchStart.current > 200) router.back();
              touchStart.current = undefined;
            }}>
            <MatPlayer {...playback.media} streamUrl={compositeUrl} viewMode={composite ? viewMode : 'multicam'}
              onStall={qoe.onStall} onFragLoad={qoe.onFragLoad} onAlive={qoe.onAlive} onRendition={qoe.onQuality} />
          </div>
          {!!stream.scoreboard?.length && <WatchTiming key={compositeUrl} venues={stream.scoreboard}
            player={playback.player} composite={composite} viewMode={viewMode}
            inset={!desktop && screen.full && playback.visible} />}
          {viewerCount !== null && <div className="watch-count">
            <Eye size={14} aria-hidden />{viewerCount}
          </div>}
          {playback.buffering && <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-12 h-12 border-2 border-zinc-600 border-t-white rounded-full animate-spin" />
          </div>}
        </> : <WatchIdle denied={accessDenied} pending={!org || org.isLive} retry={retry}
          archive={org && !accessDenied ? archiveLink : undefined} />}
        {desktop && <AdBanner isFullscreen={screen.full} />}
        {desktop && !screen.full && compositeUrl && <>
          <button type="button" aria-label="Выбор камеры" aria-expanded={viewPanelOpen}
            onClick={() => setViewPanelOpen(v => !v)}
            className="camera-toggle absolute top-1/2 -translate-y-1/2 z-10 bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700/50 p-1.5 rounded-r-lg transition-all text-white"
            style={{ left: viewPanelOpen ? 160 : 0 }}>
            {viewPanelOpen ? <CaretLeft size={14} /> : <CaretRight size={14} />}
          </button>
          {viewPanelOpen && <div className="absolute left-0 inset-y-0 w-40 bg-zinc-950/95 p-4 flex flex-col justify-center z-[9] overflow-y-auto">
            <ViewSwitcher mode={viewMode} onChange={setViewMode} feedMode={stream?.feedMode} />
          </div>}
        </>}
        {compositeUrl && <PlayerControls live playback={playback} toggleScreen={screen.toggle}>
          {!desktop && screen.full && <>
            {composite && <CameraSelect mode={viewMode} onChange={setViewMode} />}
            <button type="button" aria-label={overlayChat ? 'Скрыть чат' : 'Открыть чат'}
              aria-expanded={overlayChat} aria-controls="watch-chat" onClick={() => setOverlayChat(v => !v)}>
              <ChatCircle aria-hidden />
            </button>
          </>}
        </PlayerControls>}
      </div>
      {!desktop && !screen.full && composite && <ViewSwitcher mode={viewMode} onChange={setViewMode} compact />}
      {!accessDenied && <div id="watch-chat" aria-hidden={!showChat}
        className="watch-chat overflow-hidden shrink-0 transition-[width] duration-200"
        style={{ width: showChat ? 300 : 0 }}>
        {screen.full && showChat && <button className="close-chat" type="button" onClick={() => setOverlayChat(false)}>
          <X aria-hidden />Скрыть чат
        </button>}
        <div className="h-full" style={{ width: 300 }}>
          {org && <Chat orgSlug={orgSlug} streamSlug={streamSlug} previewKey={previewKey}
            onViewersChange={setViewerCount} onAccessChanged={handleAccessChanged}
            authorName={isOwner ? (org.name ?? 'Автор') : undefined} authLoading={meLoading} />}
        </div>
      </div>}
    </div>
  </div>;
}
