'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { CaretLeft, SquaresFour, ListNumbers } from '@phosphor-icons/react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useUpdatedCards, useBoutRecording } from '@/hooks/useBoutCards';
import { usePublicScoreboard } from '@/hooks/usePublicScoreboard';
import { useFeedMode } from '@/hooks/useFeedMode';
import { latestTiming, type Timeline } from '@/lib/timing';
import { ApiRequestError, api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { boutFilterParams, readBoutFilters, updateBoutFilterUrl, type BoutFilters } from '@/lib/bout-filters';
import { boutMedia } from '@/lib/bout-media';
import { isPhoneBrowser } from '@/lib/phone';
import { markReplayEntry, returnFromReplay } from '@/lib/replay-navigation';
import { sectionHref } from '@/lib/tournament-sections';
import { useTournamentMenu } from './TournamentMenu';
import { TournamentSubscription } from './TournamentSubscription';
import { BoutCard, BoutVideoScore } from './BoutCard';
import { BoutList } from './BoutList';
import { BoutFeedControls } from './BoutFeedControls';
import { ScoreFeed } from './ScoreFeed';

const ACTIVE_RATIO = 0.6;
type Bout = ApiSchemas['BoutCardDto'];

// Не переключаем уже играющий эфир на итоговую карточку, пока в кадре ещё
// идёт схватка. Новое открытие карточки и запись сразу получают обычный статус.
function useFinishOnVideo(
  bout: Bout | undefined, timeline: Timeline | undefined, visible: boolean,
  { data, error, refetch }: UseQueryResult<ApiSchemas['EventDetailDto'], unknown>,
) {
  const live = useRef<Bout>();
  const position = useRef<{ id: string; at: number }>();
  const [done, setDone] = useState<string>();
  const last = latestTiming(timeline);
  const id = bout?.id;
  const onPosition = useCallback((at: number) => { if (id) position.current = { id, at }; }, [id]);
  const venue = data?.venues.find(v => v.id === bout?.venueId);
  const allowed = venue?.hlsUrl && venue.hlsUrl === live.current?.hlsUrl && venue.quad === live.current?.quad &&
    !(error instanceof ApiRequestError && [401, 403, 404].includes(error.status));
  const end = visible && allowed && bout?.status === 'finished' && bout.endedAt && last?.overlay &&
    live.current?.id === id && done !== id && position.current?.id === id
    ? Date.parse(bout.endedAt) + (last.boutId === id ? 2_500 : 0) : undefined;
  const playing = end != null ? live.current : bout;
  // Обычный опрос привязки в useUpdatedCards прекращается после последней live-пары.
  useEffect(() => {
    if (end == null) return;
    const timer = setInterval(() => void refetch(), 3_000);
    return () => clearInterval(timer);
  }, [end, refetch]);
  useEffect(() => {
    if (end == null) {
      live.current = visible && bout?.status === 'live' && bout.hlsUrl && last?.overlay ? bout : undefined;
      if (!live.current) position.current = undefined;
      return;
    }
    // Потеря видео не должна навсегда задержать итог.
    const timer = setInterval(() => {
      if ((position.current?.at ?? 0) >= end || Date.now() + (timeline?.offsetMs ?? 0) > end + 120_000) setDone(id);
    }, 250);
    return () => clearInterval(timer);
  }, [id, end, bout, visible, timeline, last]);
  const history = end != null && timeline ? timeline.history.filter(point => point.boutId === id) : undefined;
  return { playing, onPosition, timing: history && timeline ? { ...timeline, history } : timeline };
}

function canAutoExpand() {
  // При чтении комментариев поворот не должен возвращать зрителя к началу записи.
  const article = document.querySelector('[data-bout-recording]')?.closest('article');
  if (article && article.scrollTop > 0) return false;
  return !document.activeElement?.matches('input, textarea, select')
    && !document.querySelector('dialog[open], #bout-filter-options:not([hidden])');
}

function useBoutDisplay() {
  const [mode, setMode] = useState<'inline' | 'awaitVideo' | 'expanded'>('inline');
  const expand = useCallback(() => setMode('expanded'), []);
  const collapse = useCallback(() => setMode('inline'), []);
  const onReady = useCallback(() => {
    // Пока загружался первый кадр, зритель мог открыть поиск или диалог.
    const next = canAutoExpand() ? 'expanded' : 'inline';
    setMode(current => current === 'awaitVideo' ? next : current);
  }, []);

  useEffect(() => {
    // Высота окна меняется и при открытии клавиатуры. Следим за самим экраном
    // телефона, а в старом Safari — за window.orientation.
    if (!isPhoneBrowser() || !window.matchMedia('(pointer: coarse)').matches) return;
    const orientation = window.screen.orientation;
    function rotate() {
      const landscape = orientation ? orientation.type.startsWith('landscape') : Math.abs(window.orientation) === 90;
      if (!landscape) collapse();
      else if (canAutoExpand()) {
        setMode(current => current === 'expanded' ? current : 'awaitVideo');
      }
    }
    rotate();
    if (orientation) {
      orientation.addEventListener('change', rotate);
      return () => orientation.removeEventListener('change', rotate);
    }
    window.addEventListener('orientationchange', rotate);
    return () => window.removeEventListener('orientationchange', rotate);
  }, [collapse]);

  useEffect(() => {
    if (mode !== 'expanded') return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) collapse();
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [mode, collapse]);

  return { expanded: mode === 'expanded', onReady: mode === 'awaitVideo' ? onReady : undefined, expand, collapse };
}

export function BoutFeed({ eventId, incomingQuery, initialTitle }: {
  eventId: string; incomingQuery: string; initialTitle?: string;
}) {
  const id = encodeURIComponent(eventId);
  const profileOpen = !!usePathname()?.includes('/athletes/');
  const params = new URLSearchParams(incomingQuery);
  const boutId = params.get('boutId');
  const singleBout = boutId && /^[A-Za-z0-9_-]{1,128}$/.test(boutId) ? boutId : undefined;
  const from = params.get('from');
  const fromPosters = from === 'posters';
  const replaySource = singleBout && (from === 'multiview' || from === 'broadcasts' || from === 'recordings')
    ? from : null;
  useEffect(() => {
    if (replaySource) markReplayEntry();
  }, [eventId, singleBout, replaySource]);
  const eventUrl = `/v1/public/events/${id}`;
  const client = useQueryClient();
  const filterStorageKey = `bout-feed:filters:${eventId}`;
  // При возврате из другой схватки Next заново монтирует ленту под профилем.
  const [returnPoint] = useState<{ filters: BoutFilters; activeId: string; sound: boolean } | undefined>(() =>
    profileOpen && typeof window !== 'undefined' ? window.history.state?.boutReturn : undefined);
  const [filters, setFilters] = useState<BoutFilters | undefined>(returnPoint?.filters);
  const [wide, setWide] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const desktop = wide && !singleBout;

  useEffect(() => {
    if (isPhoneBrowser()) return;
    const screen = window.matchMedia('(min-width: 1024px)');
    const sync = () => {
      setWide(screen.matches);
      if (screen.matches) setShowResults(false);
    };
    sync();
    screen.addEventListener('change', sync);
    return () => screen.removeEventListener('change', sync);
  }, []);

  const filterQuery = singleBout ? `boutId=${singleBout}` : boutFilterParams(filters ?? {}).toString();
  const feedKey = ['public-bouts', eventId, filterQuery];

  useEffect(() => {
    if (singleBout || returnPoint) return;
    const incoming = readBoutFilters(new URLSearchParams(incomingQuery));
    try {
      const explicit = boutFilterParams(incoming).toString();
      if (explicit) {
        localStorage.setItem(filterStorageKey, explicit);
      } else {
        setFilters(readBoutFilters(new URLSearchParams(localStorage.getItem(filterStorageKey) ?? '')));
        return;
      }
    } catch {
      // Ссылка с фильтрами работает и без доступа к хранилищу.
    }
    setFilters(incoming);
  }, [filterStorageKey, incomingQuery, singleBout, returnPoint]);
  const event = useQuery({
    queryKey: ['public-event', eventId],
    queryFn: () => api.get<ApiSchemas['EventDetailDto']>(eventUrl),
    retry: retryRateLimitedRead,
  });
  const feed = useInfiniteQuery({
    queryKey: feedKey,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams(filterQuery);
      if (pageParam) params.set('cursor', pageParam);
      const query = params.toString();
      const page = await api.get<ApiSchemas['BoutFeedPageDto']>(`${eventUrl}/bouts${query ? `?${query}` : ''}`, { signal });
      return { ...page, fetchedAt: Date.now() };
    },
    enabled: !!singleBout || filters !== undefined,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    retry: retryRateLimitedRead,
  });
  const viewport = useRef<HTMLDivElement>(null);
  const openTarget = useRef<string>();
  const [activeId, setActiveId] = useState<string | undefined>(returnPoint?.activeId);
  const [sound, setSound] = useState(returnPoint?.sound ?? false);
  const [visible, setVisible] = useState(true);
  const display = useBoutDisplay();
  const { mode, select, onStall, suggest } = useFeedMode(incomingQuery, !!replaySource);
  const video = mode === 'video';

  useEffect(() => {
    const sync = () => {
      setVisible(!document.hidden);
      if (document.hidden) void client.cancelQueries({ queryKey: ['bout-recording', eventId] });
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [client, eventId]);

  const { bouts: latest, timelines, snapshot, connected } = usePublicScoreboard(eventId);
  const bouts = useUpdatedCards(
    eventId, feed.data?.pages.flatMap(({ items }) => items) ?? [], latest,
    filters?.venueNumber, feed.data && !singleBout ? feed.refetch : undefined, video,
  );
  const activeIndex = Math.max(0, bouts.findIndex((bout) => bout.id === activeId));
  const chosenAthlete = filters?.athleteId
    ? bouts.flatMap(({ redAthlete, blueAthlete }) => [redAthlete, blueAthlete])
      .find((athlete) => athlete?.id === filters.athleteId) ?? undefined
    : undefined;
  const { data, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = feed;

  useLayoutEffect(() => {
    const root = viewport.current;
    const target = openTarget.current;
    if (showResults || !root || !target) return;
    openTarget.current = undefined;
    if (target !== activeId) return;
    const article = root.querySelector<HTMLElement>('[aria-current="true"]');
    if (article) {
      root.scrollTop = article.offsetTop;
      if (!desktop) root.focus({ preventScroll: true });
    }
  }, [activeId, desktop, showResults, video]);

  useLayoutEffect(() => {
    const root = viewport.current;
    if (!root || showResults) return;
    // WebKit может перепривязать scroll-snap к соседу при изменении высоты.
    // Восстанавливаем выбранную карточку до обработки новых пересечений.
    let height = 0;
    const restore = () => {
      if (height === root.clientHeight) return;
      height = root.clientHeight;
      const current = root.querySelector<HTMLElement>('[aria-current="true"]');
      if (current && height) root.scrollTop = current.offsetTop;
    };
    // После замены содержимого карточки WebKit иногда завершает прокрутку
    // между двумя точками привязки. Не вмешиваемся, пока жест продолжается.
    const snap = () => {
      if (!height || height !== root.clientHeight) return;
      const top = Math.round(root.scrollTop / height) * height;
      if (Math.abs(root.scrollTop - top) > 1) root.scrollTop = top;
    };
    restore();
    const resize = new ResizeObserver(restore);
    resize.observe(root);
    root.addEventListener('scrollend', snap);
    return () => {
      resize.disconnect();
      root.removeEventListener('scrollend', snap);
    };
  }, [display.expanded, filterQuery, showResults, video]);

  useEffect(() => {
    const root = viewport.current;
    if (showResults || !root || !data) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const card = entry.target as HTMLElement;
        if (entry.intersectionRatio >= ACTIVE_RATIO && Math.abs(root.scrollTop - card.offsetTop) <= root.clientHeight / 2) {
          setActiveId(card.dataset.boutId);
        }
      }
    }, { root, threshold: ACTIVE_RATIO });
    root.querySelectorAll('[data-bout-id]').forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [data, showResults, video]);

  useEffect(() => {
    if (video && !showResults && hasNextPage && !isFetching && !isFetchNextPageError && activeIndex >= bouts.length - 2) {
      void fetchNextPage();
    }
  }, [activeIndex, bouts.length, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, showResults, video]);

  const missing = [event.error, feed.error, snapshot?.error].some(error => error instanceof ApiRequestError && error.status === 404);
  const cursorExpired = feed.error instanceof ApiRequestError && feed.error.code === 'BOUT_FEED_CHANGED';
  const hasBouts = !missing && bouts.length > 0;
  const expanded = video && display.expanded && hasBouts && !showResults;
  const sidePanel = video && desktop && hasBouts && !expanded;
  const selected = video && !showResults && hasBouts ? bouts[activeIndex] : undefined;
  // Догрузка следующей страницы не обновляет данные о записи на предыдущей.
  const checkedAt = selected?.status === 'finished' && !selected.recording
    ? data?.pages.find(page => page.items.some(row => row.id === selected.id
      && row.startedAt === selected.startedAt && row.endedAt === selected.endedAt))?.fetchedAt
    : undefined;
  const { playing, onPosition, timing } = useFinishOnVideo(
    selected, selected && timelines?.get(selected.venueId), visible && !profileOpen, event,
  );
  const activeBout = useBoutRecording(eventId, playing, checkedAt, visible);
  const timed = activeBout?.status === 'live' ? latestTiming(timing, activeBout.id) : undefined;
  const venueNames = new Map(event.data?.venues.map(venue => [venue.id, venue.name]));

  useEffect(() => {
    if (!profileOpen || !selected || !filters) return;
    const boutReturn = { filters, activeId: selected.id, sound };
    window.history.replaceState({ ...window.history.state, boutReturn }, '');
  }, [profileOpen, selected?.id, filters, sound]);

  // Два первых HLS-сегмента делят мобильный канал пополам. До первого
  // кадра отдаём приоритет текущему видео. При сбое сосед не ждёт дольше секунды.
  const source = activeBout && boutMedia(activeBout).hlsUrl;
  const [preloadAfter, setPreloadAfter] = useState<string>();
  const canPreload = !source || preloadAfter === source;
  const onReady = useCallback(() => {
    if (source) setPreloadAfter(source);
    display.onReady?.();
  }, [source, display.onReady]);
  useEffect(() => {
    if (!source || canPreload || !visible) return;
    const timeout = window.setTimeout(() => setPreloadAfter(source), 1_000);
    return () => window.clearTimeout(timeout);
  }, [source, canPreload, visible]);

  function changeFilters(next: BoutFilters, results = showResults) {
    const query = boutFilterParams(next).toString();
    if (query !== filterQuery) {
      openTarget.current = undefined;
      setActiveId(undefined);
      setFilters(next);
      updateBoutFilterUrl(next);
      try {
        localStorage.setItem(filterStorageKey, query);
      } catch {
        // Фильтры остаются в адресе страницы.
      }
    }
    setShowResults(!desktop && Boolean(next.q) && results);
  }

  function openBout(boutId: string) {
    openTarget.current = boutId;
    setActiveId(boutId);
    setShowResults(false);
  }

  function watch(boutId?: string) {
    if (boutId) openBout(boutId);
    select('video');
  }

  function retry() {
    if (cursorExpired) {
      setActiveId(undefined);
      viewport.current?.scrollTo(0, 0);
      void client.resetQueries({ queryKey: feedKey, exact: true });
    } else if (isFetchNextPageError) {
      void fetchNextPage();
    } else {
      if (event.isLoadingError) void event.refetch();
      if (feed.isError) void feed.refetch();
    }
  }

  const recordingPage = !!singleBout && activeBout?.status === 'finished' && !!activeBout.recording;
  // В шапке записи этот переход нужен только тогда, когда эфир уже недоступен.
  const [backLabel, backHref] = replaySource && (recordingPage || replaySource === 'recordings')
    ? ['К записям', sectionHref(eventId, 'recordings')]
    : replaySource ? ['К эфиру', sectionHref(eventId, 'broadcasts')]
    : singleBout ? ['К ленте турнира', `/events/${id}?feed=1`]
    : fromPosters ? ['К афишам', '/events?feed=1'] : ['К турниру', `/events/${id}`];
  const backLink = (
    <Link
      prefetch={false}
      replace={!!replaySource}
      href={backHref}
      aria-label={backLabel}
      onClick={click => {
        if (replaySource) return returnFromReplay(click);
        if (!fromPosters || singleBout || missing || !event.data) return;
        try {
          sessionStorage.setItem('tournament-feed:selected-event', eventId);
        } catch {
          // Возврат работает и без хранилища, но позиция не восстановится.
        }
      }}
      className={recordingPage ? 'catalog-action' : 'inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-2 text-sm font-semibold'}
    >
      {recordingPage ? backLabel : <>
        <CaretLeft size={16} aria-hidden />
        <span className={replaySource ? undefined : 'hidden sm:inline'}>{backLabel}</span>
      </>}
    </Link>
  );
  const menu = useTournamentMenu(event.data, {
    enabled: recordingPage && !expanded, desktop: wide, section: 'recordings', fallbackBack: backLink,
  });

  return (
    <main aria-label="Схватки турнира" data-bout-expanded={expanded || undefined}
      className={`flex min-h-0 flex-1 flex-col overflow-hidden ${!expanded
        ? 'viewer-page viewer-fights' : 'bg-zinc-950 text-zinc-100'}`}>
      {menu.toolbar ? <div className="shrink-0 px-4 lg:px-[2vw]" {...menu.gestures}>
        {menu.toolbar}
        {menu.drawer}
      </div> : <header className="relative z-10 shrink-0 border-b" hidden={expanded}
        onFocusCapture={display.collapse} onPointerDownCapture={display.collapse}>
        <div className="mx-auto flex min-h-14 max-w-3xl lg:max-w-[1600px] items-center gap-2 px-3">
          {backLink}
          <h1 className="min-w-0 flex-1 font-semibold max-sm:line-clamp-2 sm:truncate sm:text-lg">
            {!missing && (event.data?.title || initialTitle) || 'Схватки турнира'}
          </h1>
          {!missing && event.data && !replaySource && <>
            <TournamentSubscription eventId={eventId} subscribed={event.data.subscribed} compact />
            <Link prefetch={false} href={`/events/${id}/scoreboard`} aria-label="Табло" title="Табло"
              className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold">
              <ListNumbers size={18} aria-hidden /><span className="hidden sm:inline">Табло</span>
            </Link>
            {event.data.isLive && <Link prefetch={false} href={`/events/${id}/multiview`}
              aria-label="Мультивью" className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold">
              <SquaresFour size={18} aria-hidden /><span className="hidden sm:inline">Мультивью</span>
            </Link>}
          </>}
        </div>
        {(!replaySource || !video) && <div className="mx-auto max-w-3xl sm:flex lg:max-w-[1600px]">
          {!missing && <div className="flex flex-wrap items-center gap-2 px-3 pb-2 sm:max-w-[40%] sm:self-start">
            <div className="bout-mode inline-flex gap-1 whitespace-nowrap text-sm font-semibold" role="group" aria-label="Режим просмотра">
              <button type="button" className="min-h-11 rounded-full px-3"
                aria-pressed={video} onClick={() => watch(activeId)}>Видео</button>
              <button type="button" className="min-h-11 rounded-full px-3"
                aria-pressed={mode === 'score'} onClick={() => select('score')}>Только счёт</button>
            </div>
            {video && suggest && <button type="button" className="text-sm text-orange-200 underline"
              onClick={() => select('score')}>Видео зависает. Следить за счётом без видео</button>}
            {mode === 'score' && (snapshot?.isError || snapshot?.isPaused || connected === false) &&
              <span className="text-xs text-zinc-300" role="status">Обновления могут задерживаться</span>}
          </div>}
          {!missing && event.data && filters && <BoutFeedControls
            eventUrl={eventUrl}
            compact={!wide}
            venues={event.data.venues}
            filters={filters}
            chosenAthlete={chosenAthlete}
            viewingResults={!video || showResults || desktop}
            onChange={changeFilters}
            onShowResults={() => setShowResults(true)}
          />}
        </div>}
      </header>}

      {missing ? (
        <p className="m-auto p-4" role="status">Турнир недоступен.</p>
      ) : (
        <>
          {!hasBouts && (feed.isPending || feed.isSuccess) && (
            <p className="m-auto p-4" role="status">
              {feed.isPending ? 'Загружаем схватки…' : singleBout ? 'Схватка недоступна.'
                : filterQuery ? 'Подходящих схваток нет.' : 'В расписании пока нет схваток.'}
            </p>
          )}
          {(feed.isError || event.isLoadingError) && (
            <div className={`flex flex-wrap items-center justify-center gap-2 px-4 py-2 text-sm
              ${expanded ? `fixed z-[70] w-fit max-w-[calc(100%-5rem-env(safe-area-inset-left)-env(safe-area-inset-right))]
                bottom-[max(0.5rem,env(safe-area-inset-bottom))] left-[max(0.5rem,env(safe-area-inset-left))]
                rounded-xl bg-black/80 [@media(max-height:280px)]:bottom-14` : ''}`} role="status">
              {cursorExpired ? 'Расписание изменилось.' : 'Не удалось загрузить данные турнира.'}
              <button type="button" className={expanded ? 'min-h-11 rounded-full bg-white px-4 font-semibold text-black' : 'catalog-action'} onClick={retry}>
                {cursorExpired ? 'Обновить ленту' : 'Повторить'}
              </button>
            </div>
          )}
          {mode === 'score' && hasBouts && <ScoreFeed
            bouts={bouts} timelines={timelines} watch={watch} loading={feed.isFetchingNextPage} venueNames={venueNames}
            more={hasNextPage && !isFetchNextPageError ? () => void fetchNextPage() : undefined}
          />}
          {video && <div className={sidePanel ? 'mx-auto flex min-h-0 w-full max-w-[1600px] flex-1' : 'contents'}>
            {!showResults && <div
              key={filterQuery}
              ref={viewport}
              className={`min-h-0 snap-y snap-mandatory overflow-y-auto overscroll-contain [scrollbar-width:none] ${expanded
                ? 'fixed inset-0 z-[60] bg-black'
                : hasBouts ? 'relative flex-1' : 'relative'}`}
              tabIndex={hasBouts && !recordingPage ? 0 : undefined}
              role="region"
              aria-label="Лента схваток"
            >
              {bouts.map((bout, index) => (
                <article
                  key={bout.id}
                  data-bout-id={bout.id}
                  aria-current={index === activeIndex ? true : undefined}
                  className={`h-full snap-start snap-always ${display.expanded
                    ? 'overflow-hidden'
                    : recordingPage
                    ? 'overflow-y-auto overscroll-contain lg:px-[2vw] [container-type:size]'
                    : 'flex flex-col items-center overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 [container-type:size]'}`}
                >
                  <div className={display.expanded ? 'h-full' : recordingPage ? 'w-full' :
                    `flex w-full max-w-3xl justify-center lg:max-w-[1600px] ${replaySource ? '' : 'my-auto'}`}>
                    <BoutCard
                      {...display}
                      single={!!singleBout}
                      wide={wide}
                      sidebar={menu.sidebar}
                      sidePanel={sidePanel}
                      eventId={eventId}
                      partner={event.data?.partner}
                      bout={index === activeIndex && activeBout ? activeBout : bout}
                      active={index === activeIndex}
                      visible={visible && !profileOpen}
                      onReady={onReady}
                      timeline={index === activeIndex ? timing : undefined}
                      venueName={venueNames.get(bout.venueId)}
                      onPosition={onPosition}
                      onStall={onStall}
                      warm={visible && ((canPreload && index === activeIndex + 1) || (profileOpen && index === activeIndex))}
                      sound={sound}
                      onSound={setSound}
                      onAccessChanged={() => void feed.refetch()}
                    />
                  </div>
                </article>
              ))}
            </div>}
            {hasBouts && (showResults || sidePanel) && (
              <div className={sidePanel
                ? 'bout-results my-3 mr-3 flex w-[clamp(20rem,27vw,24rem)] flex-col overflow-hidden border'
                : 'bout-results contents'}>
                {sidePanel && (
                  <>
                    {source && activeBout && (
                      <div className="max-h-[45%] shrink-0 overflow-y-auto scrollbar-thin">
                        <BoutVideoScore eventId={eventId} bout={activeBout} active={visible && !profileOpen}
                          timing={timed} venueName={venueNames.get(activeBout.venueId)} />
                      </div>
                    )}
                    <h2 className="border-b px-6 py-3 text-lg font-bold tracking-tight">Схватки</h2>
                  </>
                )}
                <BoutList
                  key={filterQuery}
                  bouts={playing && playing !== selected ? bouts.map(row => row.id === playing.id ? playing : row) : bouts}
                  venueNames={venueNames}
                  hideScoreFor={activeBout && timed && source ? activeBout.id : undefined}
                  currentId={sidePanel ? selected?.id : undefined}
                  onOpen={openBout}
                  onLoadMore={hasNextPage && !isFetchNextPageError ? () => void fetchNextPage() : undefined}
                  loadingMore={feed.isFetchingNextPage}
                />
              </div>
            )}
          </div>}
        </>
      )}
    </main>
  );
}
