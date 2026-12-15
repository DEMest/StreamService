'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Trophy } from '@phosphor-icons/react';
import { api, type ApiSchemas } from '@/lib/api';
import { eventCards, useEventPages, type EventPage } from './useEventPages';
import { initialSettings, saveFeed, selectedEventKey, settingsKey, type FeedSettings } from './feedSettings';
import { TournamentControls } from './TournamentControls';
import { TournamentPoster } from './TournamentPoster';

// У афиш в одном ряду общий offsetTop. Высота ряда зависит от текста и числа ковров.
function posterTop(root: HTMLDivElement, index: number, phone: boolean) {
  return phone ? index * root.clientHeight : (root.children[index] as HTMLElement | undefined)?.offsetTop ?? 0;
}

export function TournamentFeed({ phone, initialLive, initialUpcoming, fetchedAt }: {
  phone: boolean;
  initialLive?: EventPage;
  initialUpcoming?: EventPage;
  fetchedAt: number;
}) {
  const [settings, setSettings] = useState(initialSettings);
  const [appliedSearch, setAppliedSearch] = useState('');
  const [restoreId, setRestoreId] = useState<string | null>();
  const scroller = useRef<HTMLDivElement>(null);
  const posterIndex = useRef(0);

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem(settingsKey);
      if (stored) {
        const saved = JSON.parse(stored) as FeedSettings;
        setAppliedSearch(saved.q.trim());
        setSettings(saved);
      }
      setRestoreId(sessionStorage.getItem(selectedEventKey));
    } catch {
      setRestoreId(null);
    }
  }, []);

  const { mode, q, filters } = settings;
  const searchTerm = q.trim();
  const waitingForSearch = searchTerm !== appliedSearch;

  useEffect(() => {
    if (!waitingForSearch) return;
    const timer = window.setTimeout(() => setAppliedSearch(searchTerm), 250);
    return () => window.clearTimeout(timer);
  }, [searchTerm, waitingForSearch]);

  function updateSettings(update: Partial<FeedSettings>) {
    const next = { ...settings, ...update };
    setRestoreId(null);
    setSettings(next);
    saveFeed(next, null);
    if (update.q === undefined) setAppliedSearch(next.q.trim());
    posterIndex.current = 0;
    scroller.current?.scrollTo(0, 0);
  }

  const selectedEvent = useQuery({
    queryKey: ['public-event', restoreId],
    queryFn: () => api.get<ApiSchemas['EventDetailDto']>(`/v1/public/events/${encodeURIComponent(restoreId!)}`),
    enabled: Boolean(restoreId),
    refetchOnMount: 'always',
    retry: false,
  });
  const checkingStatus = Boolean(restoreId && selectedEvent.isFetching);
  const selectedStatus = restoreId ? selectedEvent.data?.status : undefined;
  const activeMode = selectedStatus ? selectedStatus === 'finished' ? 'archive' : 'live' : mode;
  const birthYear = filters.birthYear ? Number(filters.birthYear) : undefined;
  const query = { ...filters, birthYear, q: appliedSearch || undefined };
  const ready = restoreId !== undefined;
  const canLoad = ready && !checkingStatus && !waitingForSearch;
  const hasCriteria = Boolean(searchTerm || Object.keys(filters).length);
  const useInitialPages = activeMode === 'live' && !hasCriteria;
  const events = useEventPages({ ...query, mode: activeMode }, canLoad, fetchedAt, useInitialPages ? initialLive : undefined);
  const showUpcoming = activeMode === 'live' && events.isSuccess && !events.data.pages[0].items.length;
  const upcoming = useEventPages(
    { ...query, mode: 'upcoming' }, canLoad && showUpcoming, fetchedAt, useInitialPages ? initialUpcoming : undefined,
  );
  const feed = showUpcoming ? upcoming : events;
  const { data, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = feed;

  const cards = eventCards(data);
  const restoreIndex = restoreId ? cards.findIndex((event) => event.id === restoreId) : -1;
  const lookingForCard = Boolean(restoreId && restoreIndex < 0);
  const lastId = cards.at(-1)?.id;

  useLayoutEffect(() => {
    if (!restoreId || !data || isFetching || !canLoad) return;
    let next = settings;
    if (restoreIndex >= 0) {
      const feedElement = scroller.current;
      // Якорь #contact скрывает ленту. Сохраняем номер даже при нулевой высоте.
      posterIndex.current = restoreIndex;
      if (feedElement) feedElement.scrollTop = posterTop(feedElement, restoreIndex, phone);
      if (settings.mode !== activeMode) {
        next = { ...settings, mode: activeMode };
        setSettings(next);
      }
    } else if (hasNextPage) {
      return;
    }
    // Вкладку можно сменить снова, не пролистнув ни одной афиши.
    saveFeed(next, restoreIndex > 0 ? restoreId : null);
    setRestoreId(null);
  }, [activeMode, canLoad, data, hasNextPage, isFetching, phone, restoreId, restoreIndex, settings]);

  useEffect(() => {
    if (!canLoad || !hasNextPage || isFetching || isFetchNextPageError) return;
    if (lookingForCard) {
      void fetchNextPage();
      return;
    }
    const root = scroller.current;
    const lastCard = root?.lastElementChild;
    if (!root || !lastCard) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void fetchNextPage();
    }, { root, threshold: phone ? 0.5 : 0 });
    observer.observe(lastCard);
    return () => observer.disconnect();
  }, [canLoad, fetchNextPage, hasNextPage, isFetching, isFetchNextPageError, lastId, lookingForCard, phone]);

  const busy = checkingStatus || waitingForSearch || feed.isPending ||
    (Boolean(restoreId) && isFetching) || (hasNextPage && lookingForCard && !feed.isError);
  const showError = feed.isError && (!lastId || lookingForCard);
  const showCards = Boolean(lastId) && !busy && !showError;

  // WebKit при повороте может привязаться к другой афише и прислать scroll
  // раньше ResizeObserver. Запоминаем позицию только при прежней высоте.
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root || !showCards) return;
    let height = root.clientHeight;
    let width = root.clientWidth;
    const rememberCard = () => {
      if (!height || root.clientHeight !== height || root.clientWidth !== width) return;
      let index = Math.round(root.scrollTop / height);
      if (!phone) {
        const selected = root.children[posterIndex.current] as HTMLElement | undefined;
        // При возврате к последнему ряду браузер может ограничить scrollTop.
        if (selected && selected.offsetTop >= root.scrollTop - 1 && selected.offsetTop < root.scrollTop + height) return;
        index = cards.findIndex((_, i) => {
          const card = root.children[i] as HTMLElement;
          return card.offsetTop + card.offsetHeight > root.scrollTop + 1;
        });
      }
      if (index === posterIndex.current || index < 0 || !cards[index]) return;
      posterIndex.current = index;
      saveFeed(settings, index ? cards[index].id : null);
    };
    rememberCard();
    const observer = new ResizeObserver(() => {
      if (root.clientHeight === height && root.clientWidth === width) return;
      height = root.clientHeight;
      width = root.clientWidth;
      if (height) root.scrollTop = posterTop(root, posterIndex.current, phone);
    });
    observer.observe(root);
    root.addEventListener('scroll', rememberCard);
    return () => {
      observer.disconnect();
      root.removeEventListener('scroll', rememberCard);
    };
  }, [showCards, settings, data, phone]);

  const emptyMessage = hasCriteria ? 'Турниры не найдены'
    : activeMode === 'archive' ? 'В архиве пока нет турниров' : 'Сейчас эфиров нет';
  const boutFilters = new URLSearchParams();
  if (filters.weightClass) boutFilters.set('weightClass', filters.weightClass);
  if (filters.birthYear) boutFilters.set('birthYear', filters.birthYear);
  if (filters.lastName) boutFilters.set('q', filters.lastName);
  const boutQuery = boutFilters.size ? `?${boutFilters}` : '';

  return (
    <main className="mx-auto flex min-h-0 w-full max-w-[1400px] flex-1 flex-col
      md:gap-4 md:px-6 md:py-6">
      <TournamentControls
        ready={ready}
        mode={activeMode}
        search={q}
        filters={filters}
        onMode={(next) => { if (next !== activeMode) updateSettings({ mode: next }); }}
        onSearch={(next) => updateSettings({ q: next })}
        onFilters={(next) => updateSettings({ filters: next })}
      />
      {showUpcoming && showCards && (
        <div className="shrink-0 border-b border-white/10 px-4 py-2 sm:px-6" role="status">
          <p className="text-sm font-semibold text-white">Сейчас эфиров нет</p>
          <p className="text-xs text-zinc-300">Ближайшие предстоящие турниры</p>
        </div>
      )}
      {isFetchNextPageError && showCards && (
        <button
          type="button"
          onClick={() => void fetchNextPage()}
          className="shrink-0 border-b border-white/10 px-4 py-2 text-sm text-orange-100 underline"
        >
          Не удалось загрузить ещё турниры. Повторить
        </button>
      )}

      <div className={`relative min-h-0 flex-1 overflow-hidden md:rounded-2xl md:border md:border-white/10 md:bg-surface-elevated
        ${phone ? '' : 'lg:rounded-none lg:border-0 lg:bg-transparent'}`}>
        <div
          ref={scroller}
          tabIndex={showCards ? 0 : undefined}
          role="region"
          aria-label="Лента турниров"
          aria-busy={feed.isFetchingNextPage}
          className={`relative h-full snap-y snap-mandatory overflow-y-auto overscroll-y-contain
            ${phone ? '' : `lg:grid lg:snap-none lg:grid-cols-2 lg:auto-rows-max lg:content-start
              lg:gap-5 lg:scrollbar-thin xl:grid-cols-3`}
            max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden ${showCards ? '' : 'invisible'}`}
        >
          {cards.map((event) => (
            <TournamentPoster
              key={event.id}
              phone={phone}
              event={event}
              href={`/events/${encodeURIComponent(event.id)}${boutQuery}`}
              onOpen={() => saveFeed(settings, event.id)}
            />
          ))}
        </div>

        {!showCards && (
          <div className="absolute inset-0 flex flex-col items-center overflow-y-auto p-5 text-center sm:p-8">
            <div className="my-auto grid max-w-lg justify-items-center gap-3">
              {busy ? (
                <p role="status" className="text-zinc-400">Загружаем турниры…</p>
              ) : showError ? (
                <>
                  <p role="alert" className="text-zinc-300">Не удалось загрузить турниры</p>
                  <button
                    type="button"
                    onClick={() => void (isFetchNextPageError ? fetchNextPage() : feed.refetch())}
                    className="mx-auto rounded-lg bg-zinc-100 px-4 py-2 text-sm font-semibold text-zinc-950"
                  >
                    Повторить
                  </button>
                </>
              ) : (
                <>
                  <Trophy aria-hidden="true" size={36} className="mb-1 text-brand" />
                  <p role="status" className="text-xl font-semibold tracking-tight text-white sm:text-3xl">{emptyMessage}</p>
                  {showUpcoming && !hasCriteria && <p className="text-sm text-zinc-400">Предстоящих турниров нет</p>}
                  <button
                    type="button"
                    className="mt-1 min-h-11 rounded-xl border border-white/20 px-4 text-sm font-semibold text-white hover:bg-white/10"
                    onClick={() => updateSettings(hasCriteria ? { q: '', filters: {} } : { mode: activeMode === 'live' ? 'archive' : 'live' })}
                  >
                    {hasCriteria ? 'Сбросить поиск и фильтры' : activeMode === 'live' ? 'Открыть архив' : 'Перейти к эфирам'}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
