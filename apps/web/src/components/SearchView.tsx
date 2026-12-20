'use client';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { MagnifyingGlass, Broadcast, Buildings } from '@phosphor-icons/react';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { watchPath } from '@/lib/watch-path';
import { RecordingPoster } from '@/components/catalog/RecordingPoster';
import { CatalogError, CatalogLoading } from '@/components/catalog/CatalogStates';
import { AthleteCard } from '@/components/catalog/AthleteCards';
import { EventStatus } from '@/components/catalog/CatalogStatus';
import { EventImage } from '@/components/catalog/EventCover';
import { eventPath, shortDates } from '@/lib/catalog';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';

/** Ответ `GET /v1/public/search` — из контракта API, а не своя копия. */
type SearchResults = ApiSchemas['SearchResultsDto'];

/** Пауза перед запросом: печатающий человек делает 3–5 нажатий в секунду. */
const DEBOUNCE_MS = 300;

export function SearchView() {
  const params = useSearchParams();
  const initial = params.get('q') ?? '';

  const [input, setInput] = useState(initial);
  const [query, setQuery] = useState(initial);

  // Ввод и адресная строка расходятся на время debounce: в URL уезжает уже
  // «осевший» запрос, чтобы историю браузера не засыпало каждой буквой.
  useEffect(() => {
    const id = setTimeout(() => {
      setQuery(input);
      const next = input.trim() ? `/search?q=${encodeURIComponent(input.trim())}` : '/search';
      // Как в каталоге, выдачу уже загружает React Query. Переход через роутер
      // при потере сети заменил бы интерфейс страницей ошибки браузера.
      window.history.replaceState(null, '', next);
    }, DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [input]);

  const trimmed = query.trim();
  const { data, isFetching, isPaused, isError, refetch } = useQuery({
    queryKey: ['search', trimmed],
    queryFn: ({ signal }) => api.get<SearchResults>(
      `/v1/public/search?q=${encodeURIComponent(trimmed)}&catalog=world`, { signal },
    ),
    retry: retryRateLimitedRead,
    enabled: trimmed.length >= 2,
  });

  const total = data ? data.organizations.length + data.streams.length + data.broadcasts.length
    + (data.events?.length ?? 0) + (data.athletes?.length ?? 0) : 0;

  return (
    <div className="min-h-dvh flex flex-col viewer-page catalog-site-search">
      <Header />
      <main className="liga-catalog catalog-main w-full flex-1">
        <section className="flex flex-col gap-6">
          <div className="catalog-heading viewer-heading">
            <h1>Поиск</h1>
            <label className="catalog-search">
              <span className="sr-only">Что ищем</span>
              <MagnifyingGlass size={18} aria-hidden />
              <input autoFocus type="search" value={input} onChange={(e) => setInput(e.target.value)}
                maxLength={100} placeholder="Турнир, спортсмен, организация или трансляция" />
            </label>
          </div>
          {!trimmed && <nav aria-label="Разделы поиска" className="catalog-buttons">
            <Link href="/events" className="catalog-outline">Турниры</Link>
            <Link href="/athletes" className="catalog-outline">Спортсмены</Link>
            <Link href="/organizations" className="catalog-outline">Организации</Link>
            <Link href="/streams" className="catalog-outline">Трансляции</Link>
            <Link href="/archive" className="catalog-outline">Архив</Link>
          </nav>}
          {trimmed.length > 0 && trimmed.length < 2 && (
            <p role="status" className="catalog-note">Введите хотя бы два символа.</p>
          )}
          {isPaused && !data ? <p role="status" className="catalog-note">Ждём подключения к сети…</p>
            : isError && !data ? <CatalogError retry={() => void refetch()} />
            : isFetching && !data ? <CatalogLoading compact label="Ищем совпадения…" />
            : data && <CatalogGroups data={data} />}
          {trimmed.length >= 2 && !isFetching && data && !isError && total === 0 && (
            <div role="status" className="catalog-empty">
              <p>По запросу «{trimmed}» ничего не нашлось</p>
              <Link href="/archive" className="catalog-action">Посмотреть весь архив</Link>
            </div>
          )}

          {data && data.organizations.length > 0 && (
            <Group title="Организации" icon={<Buildings size={16} weight="fill" className="text-zinc-500" />}>
              {data.organizations.map((org) => (
                <Row
                  key={org.orgSlug}
                  href={`/watch/${org.orgSlug}`}
                  title={org.orgName}
                  subtitle={org.liveCount > 0 ? `В эфире: ${org.liveCount}` : 'Сейчас не вещает'}
                  live={org.liveCount > 0}
                />
              ))}
            </Group>
          )}

          {data && data.streams.length > 0 && (
            <Group title="Трансляции" icon={<Broadcast size={16} weight="fill" className="text-zinc-500" />}>
              {data.streams.map((s) => (
                <Row
                  key={`${s.orgSlug}/${s.streamSlug}`}
                  href={watchPath(s.orgSlug, s.streamSlug)}
                  title={s.streamName}
                  subtitle={s.orgName}
                  live={s.isLive}
                />
              ))}
            </Group>
          )}

          {data && <RecordingResults broadcasts={data.broadcasts} />}
        </section>
      </main>
      <Footer />
    </div>
  );
}

function CatalogGroups({ data }: { data: SearchResults }) {
  const query = encodeURIComponent(data.query);
  return <>
    {data.catalogUnavailable && <p className="catalog-notice" role="status">Часть международных данных временно недоступна.</p>}
    {!!data.athletes?.length && <section>
      <div className="catalog-list-header">
        <h2>Спортсмены</h2>
        <Link prefetch={false} href={`/athletes?q=${query}`} className="catalog-link">Все спортсмены</Link>
      </div>
      <div className="catalog-grid">
        {data.athletes.map(athlete => <AthleteCard athlete={athlete} key={athlete.id} />)}
      </div>
    </section>}
    {!!data.events?.length && <section>
      <div className="catalog-list-header">
        <h2>Турниры</h2>
        <Link prefetch={false} href={`/events?q=${query}`} className="catalog-link">Все турниры</Link>
      </div>
      <div className="catalog-grid">
        {data.events.map(event => <Link className="catalog-event-result" prefetch={false} href={eventPath(event.id)} key={event.id}>
          <div className="catalog-media"><EventImage event={event} /></div>
          <div>
            {event.catalog && <EventStatus info={event.catalog} />}
            <strong>{event.title}</strong>
            <small>{[shortDates(event), event.city].filter(Boolean).join(' · ')}</small>
          </div>
        </Link>)}
      </div>
    </section>}
  </>;
}

function RecordingResults({ broadcasts }: Pick<SearchResults, 'broadcasts'>) {
  const ready = broadcasts.filter(item => item.recording?.status === 'ready');
  const other = broadcasts.filter(item => item.recording?.status !== 'ready');
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return <>
    {ready.length > 0 && <section>
      <div className="catalog-list-header"><h2>Записи</h2></div>
      <div className="catalog-grid">
        {ready.map(item => <RecordingPoster key={item.id} item={item} timeZone={timeZone} />)}
      </div>
    </section>}
    {other.length > 0 && <Group title="Прошедшие эфиры">
      {other.map(item => <Row key={item.id}
        href={`${watchPath(item.orgSlug, item.streamSlug)}/archive`}
        title={item.title || item.streamName}
        subtitle={`${item.orgName} · ${new Date(item.startedAt).toLocaleDateString('ru-RU')}`}
        note={!item.recording ? 'Записи нет' : item.recording.status === 'processing' ? 'Запись готовится' : 'Запись недоступна'} />)}
    </Group>}
  </>;
}

function Group({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="search-group flex flex-col gap-2">
      <h2 className="flex items-center gap-2 text-xs uppercase tracking-wider text-zinc-500 font-medium">
        {icon}
        {title}
      </h2>
      <div className="flex flex-col gap-2">
        {children}
      </div>
    </div>
  );
}

function Row({ href, title, subtitle, live, note }: { href: string; title: string; subtitle: string; live?: boolean; note?: string }) {
  return (
    <div>
      <Link
        href={href} prefetch={false}
        className="search-hit flex items-center justify-between gap-4 rounded-xl bg-surface-elevated border border-zinc-800/50 px-4 py-3 no-underline hover:border-zinc-700 transition-colors"
      >
        <span className="min-w-0">
          <span className="search-title block text-sm text-zinc-100 truncate">{title}</span>
          <span className="search-caption block text-xs text-zinc-500 truncate">{subtitle}</span>
          {note && <small>{note}</small>}
        </span>
        {live && (
          <span className="shrink-0 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-brand">
            <span className="w-1.5 h-1.5 rounded-full bg-brand animate-pulse" />
            Эфир
          </span>
        )}
      </Link>
    </div>
  );
}
