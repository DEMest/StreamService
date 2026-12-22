'use client';

import { EventImage } from '@/components/catalog/EventCover';
import Link from 'next/link';
import { BoutResult, boutLastNames } from '@/components/BoutResult';
import { TournamentSubscription } from '@/components/TournamentSubscription';
import { ArrowUpRight, CalendarBlank, MapPin } from '@phosphor-icons/react';
import type { ApiSchemas } from '@/lib/api';
import { levels, tournamentDates } from '@/lib/tournament';

type EventCard = ApiSchemas['EventFeedCardDto'];

function birthYears({ birthYearFrom: from, birthYearTo: to }: EventCard): string | null {
  if (from && to) return from === to ? `${from} г. р.` : `${from}–${to} г. р.`;
  if (from) return `С ${from} г. р.`;
  if (to) return `До ${to} г. р.`;
  return null;
}

function VenueStatus({ venue }: { venue: ApiSchemas['EventVenueSummaryDto'] }) {
  const { liveBout: bout } = venue;
  const names = bout && boutLastNames(bout);
  return (
    <li className="flex items-baseline justify-between gap-3 border-t border-[var(--line)] py-2 text-sm">
      <span className="max-w-[50%] break-words font-medium">{venue.name || `Ковёр ${venue.number}`}</span>
      {bout ? (
        <span className="min-w-0 break-words text-right text-[var(--low)]">
          {names?.red ?? 'Красный'} — {names?.blue ?? 'Синий'}
          <span className="ml-2 whitespace-nowrap font-semibold tabular-nums text-[var(--ink)]">
            {bout.redScore}:{bout.blueScore}
          </span>
          <BoutResult bout={bout} className="mt-1" />
        </span>
      ) : <span className="text-right text-[var(--low)]">Нет текущей схватки</span>}
    </li>
  );
}

interface TournamentPosterProps {
  event: EventCard;
  href: string;
  onOpen: () => void;
  phone: boolean;
}

export function TournamentPoster({ event, href, onOpen, phone }: TournamentPosterProps) {
  const titleId = `tournament-${event.id}`;
  const dates = tournamentDates(event).replace(/[\u00a0\u202f]/g, ' ');
  const place = [event.city, event.address].filter(Boolean).join(', ');
  const details = [event.sport, birthYears(event), levels[event.level]].filter(Boolean).join(' · ');
  return (
    <article className={`poster-slide relative snap-start snap-always overflow-y-auto ${phone ? 'h-full' : 'max-lg:h-full'}`}>
      <Link href={href} prefetch={false} onClick={onOpen} aria-labelledby={titleId}
        className="flex min-h-full flex-col gap-3">
        <span className="catalog-media shrink-0">
          <EventImage event={event} />
          <span className="catalog-stamp" data-status={event.isLive ? 'broadcasting' : undefined}>
            {event.isLive ? 'В эфире' : event.status === 'finished' ? 'Архив' : 'Скоро'}
          </span>
        </span>
        {details && <p className="catalog-kicker">{details}</p>}
        <h2 id={titleId} className="catalog-title" data-long={event.title.length > 54}>{event.title}</h2>
        <div className="catalog-meta">
          <span><CalendarBlank aria-hidden />{dates}</span>
          {place && <span><MapPin aria-hidden />{place}</span>}
        </div>
        {event.isLive && (event.venues.length > 0 ? (
          <ul aria-label="Что на коврах">
            {event.venues.map(venue => <VenueStatus key={venue.id} venue={venue} />)}
          </ul>
        ) : <p className="text-sm text-[var(--low)]">Нет данных о коврах</p>)}
        <span className="catalog-action min-h-11 shrink-0">Смотреть турнир <ArrowUpRight weight="bold" aria-hidden /></span>
      </Link>
      <div className="catalog-bell absolute right-3 top-3">
        <TournamentSubscription eventId={event.id} subscribed={event.subscribed} compact />
      </div>
      {event.isLive && <Link prefetch={false} onClick={onOpen} href={`/events/${encodeURIComponent(event.id)}/multiview`}
        aria-label={`Мультивью · ${event.title}`}
        className="absolute left-3 top-14 inline-flex min-h-11 items-center gap-1 rounded-full bg-white px-4 text-sm font-semibold text-[var(--ink)] shadow-sm">
        Мультивью <ArrowUpRight size={16} aria-hidden />
      </Link>}
    </article>
  );
}
