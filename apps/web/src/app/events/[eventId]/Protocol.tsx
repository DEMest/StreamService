'use client';

import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { CatalogLoading } from '@/components/catalog/CatalogStates';
import { Competitor, InternationalMatch, roundName } from '@/components/catalog/InternationalResults';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import type { operations } from '@/lib/api-schema';
import { eventPath, flag } from '@/lib/catalog';

type Query = operations['eventFeedProtocol']['parameters']['query'];
type Match = ApiSchemas['CatalogMatchDto'];
type Standing = ApiSchemas['CatalogStandingDto'];
const parts = {
  participants: 'participants', schedule: 'schedule', matches: 'matches',
  brackets: 'matches', results: 'standings', medals: 'standings',
} satisfies Record<string, Query['part']>;
const titles = {
  participants: 'Участники по категориям', schedule: 'Расписание по коврам', matches: 'Международный протокол',
  brackets: 'Турнирная сетка', results: 'Места в турнире', medals: 'Медальный зачёт',
};

function MatSchedule({ matches }: { matches: Match[] }) {
  const mats = Array.from(new Set(matches.map(item => item.mat)));
  return <div className="catalog-grid">{mats.map(mat => <section key={mat || 'unknown'}>
    <h3>{mat ? `Ковёр ${mat}` : 'Ковёр уточняется'}</h3>
    {matches.filter(m => m.mat === mat).map((match, index) => <InternationalMatch match={match} key={index} />)}
  </section>)}</div>;
}

function Bracket({ matches }: { matches: Match[] }) {
  // Пары и порядок берём только из протокола. Утешительные раунды могут быть неполными.
  const groups = new Map<string, Match[]>();
  for (const match of [...matches].sort((a, b) => (a.roundOrder ?? Infinity) - (b.roundOrder ?? Infinity)
    || (a.order ?? Infinity) - (b.order ?? Infinity))) {
    const key = `${match.roundOrder}-${match.round}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(match);
  }
  return <div className="catalog-bracket" role="region" aria-label="Сетка по раундам" tabIndex={0}>
    {Array.from(groups, ([id, group]) => <section key={id}>
      <h3>{roundName(group[0]) || 'Схватки без раунда'}</h3>
      <div>{group.map((match, index) => <InternationalMatch key={index} match={match} bracket />)}</div>
    </section>)}
  </div>;
}

function Results({ entries }: { entries: Standing[] }) {
  const sorted = [...entries].sort((a, b) => (a.weightClass ?? '').localeCompare(b.weightClass ?? '', 'ru', { numeric: true }) || a.place - b.place);
  const weights = entries.some(item => item.weightClass);
  const stats = entries.some(item => item.wins != null || item.losses != null);
  return <div className="catalog-table"><table>
    <thead><tr>{weights && <th>Вес</th>}<th>Место</th><th>Спортсмен</th>{stats && <><th>Победы</th><th>Поражения</th></>}</tr></thead>
    <tbody>{sorted.map(({ place, weightClass, athlete, wins, losses }, index) => <tr key={index}>
      {weights && <td data-label="Вес">{weightClass}</td>}<td data-label="Место"><b data-place={place}>{place}</b></td><td className="standing-athlete"><Competitor athlete={athlete} /></td>
      {stats && <><td data-label="Победы">{wins ?? '—'}</td><td data-label="Поражения">{losses ?? '—'}</td></>}
    </tr>)}</tbody>
  </table></div>;
}

function Medals({ entries }: { entries: Standing[] }) {
  const tally = new Map<string, number[]>();
  for (const { athlete, place } of entries) {
    if (place < 1 || place > 3) continue;
    const name = athlete.country ? `${flag(athlete.countryCode)} ${athlete.country}`.trim() : 'Страна не указана';
    const medals = tally.get(name) ?? [0, 0, 0];
    medals[place - 1]++;
    tally.set(name, medals);
  }
  const countries = Array.from(tally).sort(([n, a], [m, b]) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2] || n.localeCompare(m, 'ru'));
  if (!countries.length) return <p className="catalog-note">Призовые места пока не опубликованы.</p>;
  return <div className="catalog-table"><table>
    <thead><tr><th>Страна</th><th>Золото</th><th>Серебро</th><th>Бронза</th><th>Всего</th></tr></thead>
    <tbody>{countries.map(([name, [a, b, c]]) => <tr key={name}>
      <th scope="row">{name}</th><td data-label="Золото">{a}</td><td data-label="Серебро">{b}</td><td data-label="Бронза">{c}</td><td data-label="Всего"><b>{a + b + c}</b></td>
    </tr>)}</tbody>
  </table></div>;
}

export function Protocol({ event, section, initial }: {
  event: ApiSchemas['EventDetailDto']; section: keyof typeof parts; initial: string | null;
}) {
  const [count, setCount] = useState(1);
  const info = event.catalog!;
  const categories = (info.categories ?? []).filter(item => section !== 'brackets' || item.bracket);
  const group = categories.find(c => c.id === initial) ?? categories[0];
  const competition = (id: string) => id.split(':')[0];
  const schedule = section === 'schedule';
  const options = schedule
    ? categories.filter((c, i) => categories.findIndex(item => competition(item.id) === competition(c.id)) === i)
    : categories;
  const selected = schedule && group ? options.find(c => competition(c.id) === competition(group.id)) : group;
  const part = parts[section];
  const ids = section === 'medals' && selected
    ? [selected.id, ...categories.filter(c => c !== selected).map(c => c.id)].slice(0, count) : [selected?.id];
  const results = useQueries({ queries: ids.map(category => ({
    queryKey: ['catalog-protocol', event.id, part, category],
    queryFn: ({ signal }: { signal: AbortSignal }) => {
      const query = new URLSearchParams({ part });
      if (category) query.set('category', category);
      return api.get<ApiSchemas['CatalogProtocolDto']>(`/v1/public${eventPath(event.id)}/protocol?${query}`, { signal });
    },
    retry: retryRateLimitedRead, staleTime: 60_000, refetchInterval: info.marker === 'finished' ? false as const : 60_000,
  })) });
  const [first] = results;
  const { participants, matches } = first.data ?? {};
  const standings = results.flatMap(r => r.data?.standings ?? []);
  const pending = results.some(r => r.isPending);
  const errors = results.filter(r => r.isError);
  const empty = !participants?.length && !matches?.length && !standings.length;
  const known = part === 'matches' ? selected?.matches : part === 'participants' ? selected?.entries : null;
  const actual = matches?.length ?? participants?.length;
  function changeCategory(value: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('category', value);
    window.history.replaceState(null, '', url.pathname + url.search);
    setCount(1);
  }
  return <section>
    <div className="catalog-list-header">
      <h2>{titles[section]}</h2>
      {selected && <select className="catalog-select" aria-label={schedule ? 'Дисциплина' : 'Весовая категория'}
        value={selected.id} onChange={e => changeCategory(e.target.value)}>
        {options.map(c => <option value={c.id} key={c.id}>{schedule ? c.label.split(' · ').slice(0, -1).join(' · ') || c.label : c.label}</option>)}
      </select>}
    </div>
    {section === 'medals' && categories.length > 1 && <div className="catalog-buttons">
      <p className="catalog-coverage">Категорий с результатами — {results.filter(r => r.data?.standings?.length).length} из {categories.length}.</p>
      {count < categories.length && <button className="catalog-link" disabled={pending}
        onClick={() => setCount(n => n + 3)}>Добавить следующие категории</button>}
    </div>}
    {known != null && actual != null && actual < known && <p className="catalog-coverage">
      {part === 'matches' ? 'Схваток в протоколе' : 'Участников в протоколе'} — {actual} из {known}.
    </p>}
    {pending && <CatalogLoading compact label="Загружаем протокол…" />}
    {!!errors.length && <div className="catalog-notice" role="status">Часть протокола временно недоступна.
      <button className="catalog-link" onClick={() => errors.forEach(r => void r.refetch())}>Повторить</button>
    </div>}
    {empty && !pending && !errors.length && <p className="catalog-note">В этом разделе пока нет опубликованных данных.</p>}
    {!!participants?.length && <div className="catalog-grid catalog-entries">
      {participants.map((athlete, index) => <Competitor athlete={athlete} key={athlete.id ?? index} />)}
    </div>}
    {!!matches?.length && (section === 'brackets' ? <Bracket matches={matches} />
      : schedule ? <MatSchedule matches={matches} /> : <div className="catalog-grid">
        {matches.map((match, index) => <InternationalMatch key={index} match={match} />)}
      </div>)}
    {!!standings.length && (section === 'medals' ? <Medals entries={standings} /> : <Results entries={standings} />)}
  </section>;
}
