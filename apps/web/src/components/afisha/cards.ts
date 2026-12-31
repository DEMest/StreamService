import type { ApiSchemas } from '@/lib/api';
import type { ArchiveFeedItem } from '@/lib/types';
import { eventPath, markerText, markerType, videoLink, type CatalogEvent } from '@/lib/catalog';
import { tournamentDates } from '@/lib/tournament';
import { sectionHref } from '@/lib/tournament-sections';
import { archivePath, watchPath } from '@/lib/watch-path';
import {
  clean,
  colors,
  dayLabel,
  discipline,
  pad,
  shortHeadline,
  splitTitle,
  styleFor,
  type Artwork,
  type Color,
} from './design';

type Stream = Pick<ArchiveFeedItem, 'orgSlug' | 'streamSlug'>;
type Look = { art: Artwork; color: Color };
interface Common extends Look {
  key: string;
  title: string;
  subtitle?: string;
  sport: string;
  org?: string;
  city?: string;
  day?: string;
  date?: string;
  time?: string;
  status: string;
  href: string;
  poster?: string | null;
  mats?: number;
}
export type Recording = Common &
  Stream & { kind: 'record'; id: string; seconds?: number; startedAt: string; seek?: number; start?: number };
export type Live = Common & Stream & { kind: 'live'; tournaments?: ApiSchemas['LiveTournamentDto'][] };
export type Tournament = Common & {
  kind: 'event';
  stage: 'now' | 'soon' | 'past';
  video?: string;
  broadcasting: boolean;
  preview?: Live;
};
export type Card = Recording | Live | Tournament;

// В старом архиве нет дисциплины и обложки. Редакционные настройки относятся только
// к этим выпускам. Даты, доступность, названия и сами адреса видео всегда приходят с сайта.
const artwork = new Map<string, Look & { mats: number; seek?: number; start?: number }>([
  ['cmwfxzru204i9lg01qwof6hh1', { art: 'throw', color: 'fire', mats: 4, seek: 930, start: 85 }],
  ['cmv359rsn05xepc01yoftf4mj', { art: 'clinch', color: 'ice', mats: 3, seek: 2120, start: 1908 }],
  ['cmv1y871y03iipc01wi0gqgn2', { art: 'duel', color: 'gold', mats: 3 }],
]);

const organization = (name: string) => (/^лига [il]ive$/i.test(name.trim()) ? 'ЛИГА LIVE' : name);
export function recordingCamera(id: string, camera: string | null) {
  const number = Number(camera);
  return Number.isInteger(number) && number > 0 && number <= (artwork.get(id)?.mats ?? 0) ? number : 0;
}
export function isCloseUp(art: Artwork) {
  return ['duel', 'clinch', 'boxing'].includes(art);
}
export function fullName(e: Card) {
  return [e.title, e.subtitle].filter(Boolean).join(' · ');
}
export function accent({ color }: Look) {
  const inks: Partial<Record<Color, string>> = {
    ice: '#2045eb',
    gold: '#bf7400',
    mint: '#146b50',
    chalk: '#df3217',
    lilac: '#7446cd',
  };
  return inks[color] || colors[color][0];
}
export function headline(e: Pick<Common, 'title' | 'subtitle' | 'city'>) {
  const title = shortHeadline(e.title);
  if (e.subtitle && title.length <= 16) return [title, e.subtitle];
  const lines = splitTitle(title);
  if (lines.length === 1 && e.city && e.city !== title && e.city.length <= 13) return [title, e.city];
  return lines;
}
export function liveCard(s: ApiSchemas['LiveStreamDto']): Live {
  const title = clean(s.streamName) || s.streamSlug || s.orgName;
  const { key, art, color, sport } = styleFor(discipline(title));
  return {
    kind: 'live',
    key: `l-${s.orgSlug}.${s.streamSlug}`,
    orgSlug: s.orgSlug,
    streamSlug: s.streamSlug,
    tournaments: s.tournaments,
    org: organization(s.orgName),
    title,
    sport: key === 'other' ? '' : sport,
    status: 'В эфире',
    art,
    color,
    poster: s.thumbnailUrl,
    href: watchPath(s.orgSlug, s.streamSlug),
  };
}
export function eventCard(e: CatalogEvent): Tournament {
  const sport = e.catalog?.disciplines[0] || e.sport || '';
  const { art, color } = styleFor(discipline(`${sport} ${e.title}`));
  const type = e.catalog
    ? markerType(e.catalog)
    : e.isLive
      ? 'live'
      : e.status === 'finished'
        ? 'finished'
        : 'upcoming';
  const status = type === 'upcoming' ? (e.datesPending ? 'Анонс' : 'Скоро') : markerText[type];
  const date = tournamentDates({ ...e, plannedStartTime: null, plannedEndTime: null })
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/ г\.$/, '');
  return {
    kind: 'event',
    key: 'e-' + e.id,
    title: e.title,
    sport,
    art,
    color,
    city: e.city || undefined,
    day: e.datesPending ? undefined : e.startsOn,
    date,
    status,
    time: e.plannedStartTime || undefined,
    mats: e.catalog?.venueCount,
    stage: type === 'finished' ? 'past' : type === 'upcoming' ? 'soon' : 'now',
    poster: e.posterUrl,
    href: eventPath(e.id),
    video: videoLink(e),
    broadcasting: !!e.catalog?.liveCount,
  };
}

// Афиша сортирует турниры и каналы независимо. Сохраняем порядок турниров,
// а первый подходящий канал используем только для предпросмотра по удержанию.
export function homeBroadcasts(events: Tournament[], streams: Live[]) {
  const live = new Map<string, Tournament>();
  const standalone: Live[] = [];
  for (const event of events) {
    if (event.broadcasting) live.set(event.key, event);
  }
  for (const stream of streams) {
    if (!stream.tournaments?.length) standalone.push(stream);
    for (const { id, title } of stream.tournaments ?? []) {
      const key = 'e-' + id;
      const event = live.get(key);
      if (event?.preview) continue;
      // Турнир может оказаться за первой страницей каталога.
      live.set(key, {
        kind: 'event', key, title, stage: 'now', broadcasting: true, status: 'В эфире',
        href: eventPath(id), video: sectionHref(id, 'broadcasts'),
        art: stream.art, color: stream.color, sport: stream.sport, org: stream.org,
        ...event,
        preview: stream,
        poster: event?.poster || stream.poster,
      });
    }
  }
  return [...Array.from(live.values()), ...standalone];
}

export function recordingTitle(row: { id: string; title: string; description?: string | null }, fallback = '') {
  const alias = clean(row.title) || fallback;
  const description = clean(row.description);
  const named =
    artwork.has(row.id) ||
    /^(кубок|чемпионат|первенство|спартакиада|турнир|соревнования|гран-при|фестиваль)\s/i.test(description);
  return named && /^[a-z\d_-]{1,12}$/i.test(alias) && /^[А-ЯЁа-яё0-9 -]{4,60}$/.test(description)
    ? description
    : alias;
}

function recordingCard(row: ArchiveFeedItem): Recording {
  const layout = artwork.get(row.id);
  const title = recordingTitle(row, clean(row.streamName) || row.orgName);
  const style = styleFor(discipline(title));
  const day = new Date(row.startedAt).toISOString().slice(0, 10);
  return {
    kind: 'record',
    id: row.id,
    key: 'r-' + row.id,
    orgSlug: row.orgSlug,
    streamSlug: row.streamSlug,
    title,
    org: organization(row.orgName),
    day,
    date: dayLabel(day, true),
    startedAt: row.startedAt,
    status: 'В записи',
    art: layout?.art ?? style.art,
    color: layout?.color ?? style.color,
    sport: layout ? 'Спортивная борьба' : style.key === 'other' ? '' : style.sport,
    seconds: row.recording?.duration || undefined,
    mats: layout?.mats,
    seek: layout?.seek,
    start: layout?.start,
    href: archivePath(row.orgSlug, row.streamSlug, row.id),
  };
}

// Нумеруем только соседние даты одного выпуска одного канала.
// Фильтр поиска не должен превращать второй день в первый.
export function recordingCards(rows: ArchiveFeedItem[]) {
  const ready = rows
    .filter((row) => row.recording?.status === 'ready' && row.endedAt && Number.isFinite(Date.parse(row.startedAt)))
    .map(recordingCard)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  for (const group of recordingGroups(ready)) {
    const days = Array.from(new Set(group.map((row) => row.day))).reverse();
    if (days.length > 1) for (const card of group) card.subtitle = 'День ' + pad(days.indexOf(card.day) + 1);
  }
  return ready;
}

export function recordingGroups(ready: Recording[]) {
  const previous = new Map<string, Recording[]>();
  const groups: Recording[][] = [];
  for (const card of ready) {
    const key = JSON.stringify([card.orgSlug, card.streamSlug, card.title]);
    const group = previous.get(key);
    const last = group?.at(-1)?.day;
    if (group && last && card.day && Date.parse(last) - Date.parse(card.day) <= 86400000) group.push(card);
    else {
      const entries = [card];
      groups.push(entries);
      previous.set(key, entries);
    }
  }
  return groups;
}
