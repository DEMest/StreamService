'use client';

import { useState } from 'react';
import { ArrowLeft, ArrowSquareOut, Medal, PlayCircle } from '@phosphor-icons/react';
import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AthleteAvatar } from '@/components/AthleteFace';
import { AthleteBout } from '@/components/AthleteProfile';
import { CatalogError, CatalogLoading, MoreResults } from '@/components/catalog/CatalogStates';
import { Coverage } from '@/components/catalog/CatalogStatus';
import { useCatalogDesktop } from '@/components/catalog/useCatalog';
import { InternationalMatch } from '@/components/catalog/InternationalResults';
import { api, ApiRequestError, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import type { operations } from '@/lib/api-schema';
import { athletePath, eventPath, flag, noun, uniqueItems } from '@/lib/catalog';

type Appearance = ApiSchemas['CatalogAppearanceDto'];
type Bout = ApiSchemas['AthleteBoutDto'];
type Profile = ApiSchemas['GlobalAthleteProfileDto'];
type Query = NonNullable<operations['athleteCatalogProfile']['parameters']['query']>;
const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function RecordLine({ label, record }: { label: string; record: ApiSchemas['CatalogRecordDto'] }) {
  return <div><h3>{label}</h3>
    <p>{noun(record.wins, ['победа', 'победы', 'побед'])} · {noun(record.losses, ['поражение', 'поражения', 'поражений'])}</p>
  </div>;
}

function Summary({ profile }: { profile: Profile }) {
  const { athlete, localRecord, internationalRecord, officialUrl, appearances } = profile;
  const disciplines = athlete.disciplines.length ? athlete.disciplines : athlete.sports;
  const medals = appearances.filter(a => a.place && a.place <= 3);
  const geography = [flag(athlete.countryCode), athlete.country].filter(Boolean).join(' ');
  return <>
    <header className="catalog-heading catalog-person">
      <AthleteAvatar athlete={athlete} className="catalog-avatar" />
      <div>
        {!!disciplines.length && <p className="catalog-kicker">{disciplines.join(' · ')}</p>}
        <h1>{athlete.lastName} {athlete.firstName}</h1>
        <div className="catalog-meta">
          {[geography, athlete.school, athlete.ageGroups.join(', '), athlete.weightClasses.join(', ')].map((item, index) =>
            item && <span key={index}>{item}</span>)}
        </div>
      </div>
      {officialUrl && <a className="catalog-link" href={officialUrl} target="_blank" rel="noopener noreferrer">
        Официальный профиль<ArrowSquareOut aria-hidden />
      </a>}
    </header>
    {(athlete.rank || localRecord || internationalRecord || !!medals.length) && <div className="catalog-records">
      {!!athlete.rank && <div><h3>Мировой рейтинг</h3><p>№ {athlete.rank}</p></div>}
      {localRecord && <RecordLine label="Схватки Liga Live" record={localRecord} />}
      {internationalRecord && <RecordLine label="Международные протоколы" record={internationalRecord} />}
      {!!medals.length && <div><h3>Медали по протоколам</h3><div className="catalog-buttons">
        {[1, 2, 3].map(place => <span key={place} aria-label={`Место ${place}`}>
          <Medal weight="fill" data-medal={place} aria-hidden />{medals.filter(a => a.place === place).length}
        </span>)}
      </div></div>}
    </div>}
    <p className="catalog-coverage">История может быть неполной. Учитываем только опубликованные схватки с известным победителем.
      {localRecord && internationalRecord && ' Один и тот же результат может встречаться в обоих списках.'}</p>
  </>;
}

function InternationalEvent({ appearance }: { appearance: Appearance }) {
  const [expanded, setExpanded] = useState(false);
  const { startsOn, title, eventId, weightClass, place, matches } = appearance;
  // У старых выступлений нет ссылки на турнир. Не связываем одноимённые события без подтверждения.
  const link = eventId ? eventPath(eventId)
    : `/events?${new URLSearchParams({ q: title.slice(0, 100), year: startsOn.slice(0, 4) })}`;
  return <article className="catalog-appearance">
    <div>
      <time dateTime={startsOn}>{date.format(new Date(startsOn))}</time>
      <h3><Link prefetch={false} href={link}>{title}</Link></h3>
      <div className="catalog-buttons">
        {weightClass && <span>{weightClass}</span>}
        {place != null && <span><b data-place={place}>{place}</b> место</span>}
        {!eventId && <Link prefetch={false} href={link} className="catalog-link">Найти турнир</Link>}
      </div>
    </div>
    {!!matches.length && <details onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary>{noun(matches.length, ['схватка', 'схватки', 'схваток'])}</summary>
      {expanded && <div className="catalog-grid">{matches.map((match, index) =>
        <InternationalMatch key={index} match={match} />)}</div>}
    </details>}
  </article>;
}

function InternationalHistory({ appearances }: { appearances: Appearance[] }) {
  const [limit, setLimit] = useState(10);
  const [prizes, setPrizes] = useState(false);
  const ordered = [...appearances].sort((a, b) => b.startsOn.localeCompare(a.startsOn));
  const visible = prizes ? ordered.filter(e => e.place && e.place <= 3) : ordered;
  return <section>
    <div className="catalog-list-header">
      <h2>Международные выступления</h2>
      <label className="catalog-check">
        <input type="checkbox" checked={prizes} onChange={e => { setPrizes(e.target.checked); setLimit(10); }} />
        Только призовые места
      </label>
    </div>
    {visible.slice(0, limit).map((appearance, index) => <InternationalEvent appearance={appearance}
      key={`${appearance.eventId ?? appearance.title}-${appearance.startsOn}-${appearance.weightClass}-${index}`} />)}
    {!visible.length && <p className="catalog-note">В доступных протоколах призовых мест нет.</p>}
    {limit < visible.length && <MoreResults pending={false} failed={false} next={() => setLimit(n => n + 10)} />}
  </section>;
}

function LocalHistory({ bouts, section }: { bouts: Bout[]; section: Query['section'] }) {
  const groups = new Map<string, Bout[]>();
  for (const bout of bouts) {
    if (!groups.has(bout.eventId)) groups.set(bout.eventId, []);
    groups.get(bout.eventId)!.push(bout);
  }
  const time = (bout: Bout) => bout.startedAt ?? bout.scheduledAt ?? bout.eventDate ?? '';
  // Первый турнир в ответе содержит текущую или ближайшую схватку.
  const ordered = Array.from(groups.values());
  if (!ordered.length) return <p role="status" className="catalog-note">
    {section === 'schedule' ? 'Предстоящих схваток пока нет.' : section === 'recordings' ? 'Записей пока нет.' : 'Схваток пока нет.'}
  </p>;
  return <div className="catalog-grid catalog-history">{ordered.map(group => {
    const { eventDate, eventId, eventTitle } = group[0];
    return <article key={eventId} className="catalog-local-history" data-single={group.length === 1}>
      {eventDate && <time dateTime={eventDate}>{date.format(new Date(eventDate))}</time>}
      <h3><Link href={eventPath(eventId)} prefetch={false}>{eventTitle}</Link></h3>
      <ul className="catalog-grid">{group.sort((a, b) => time(a).localeCompare(time(b))).map(bout =>
        <AthleteBout key={bout.id} bout={bout} catalog />)}</ul>
    </article>;
  })}</div>;
}

const tabs = [
  { id: undefined, label: 'Все схватки' }, { id: 'schedule', label: 'По расписанию' }, { id: 'recordings', label: 'Записи' },
] as const;

export function GlobalAthlete({ athleteId }: { athleteId: string }) {
  const desktop = useCatalogDesktop(false);
  const params = useSearchParams();
  const section = tabs.find(item => item.id === params.get('section'))?.id;
  const path = athletePath(athleteId);
  const result = useInfiniteQuery({
    queryKey: ['catalog-profile', athleteId, section],
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams();
      if (pageParam) query.set('cursor', pageParam);
      if (section) query.set('section', section);
      return api.get<Profile>(`/v1/public${path}${query.size ? '?' + query : ''}`, { signal });
    },
    initialPageParam: null as string | null, getNextPageParam: page => page.bouts.nextCursor,
    // При смене вкладки сохраняем шапку и фокус. Чужой профиль и список
    // схваток от предыдущей вкладки показывать даже на время запроса нельзя.
    placeholderData: (data, previous) => desktop && previous?.queryKey[1] === athleteId ? data : undefined,
    retry: retryRateLimitedRead, gcTime: 0,
  });
  const first = result.data?.pages[0];
  const back = <Link prefetch={false} className="catalog-link" href="/athletes"><ArrowLeft aria-hidden />Спортсмены</Link>;
  if (result.isPending) return <>{back}<CatalogLoading compact label="Загружаем профиль…" /></>;
  if (result.error instanceof ApiRequestError && result.error.status === 404) {
    return <>{back}<p className="catalog-note" role="status">Профиль спортсмена недоступен.</p></>;
  }
  if (!first) return <>{back}<CatalogError retry={() => void result.refetch()} /></>;
  const bouts = uniqueItems(result.data?.pages.map(page => page.bouts));
  return <>
    {back}
    <Summary profile={first} />
    <Coverage data={first.coverage} />
    <div className="catalog-profile-content">
      {first.athlete.source === 'local' && <section>
        <h2>Выступления на Liga Live</h2>
        <nav className="catalog-tabs" aria-label="Схватки спортсмена">
          {tabs.map(({ id, label }) => <button key={label} type="button" aria-current={section === id ? 'page' : undefined}
            onClick={() => window.history.replaceState(null, '', id ? `${path}?section=${id}` : path)}>
            {id === 'recordings' && <PlayCircle weight="fill" className="inline" aria-hidden />} {label}
          </button>)}
        </nav>
        {result.isPlaceholderData ? <CatalogLoading compact label="Загружаем схватки…" />
          : <LocalHistory key={section} bouts={bouts} section={section} />}
        {!result.isPlaceholderData && result.hasNextPage && <MoreResults pending={result.isFetchingNextPage} failed={result.isFetchNextPageError}
          next={() => void result.fetchNextPage()} label="Ещё схватки" />}
      </section>}
      {!!first.appearances.length && <InternationalHistory appearances={first.appearances} />}
      {!first.appearances.length && first.athlete.source !== 'local' &&
        <p role="status" className="catalog-note">История выступлений пока не опубликована.</p>}
    </div>
  </>;
}
