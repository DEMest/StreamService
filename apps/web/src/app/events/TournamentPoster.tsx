'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BoutResult, boutLastNames } from '@/components/BoutResult';
import { TournamentSubscription } from '@/components/TournamentSubscription';
import { ArrowUpRight, CalendarBlank, MapPin } from '@phosphor-icons/react';
import type { ApiSchemas } from '@/lib/api';
import { levels, tournamentDates, tournamentStart } from '@/lib/tournament';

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
    <li className="flex items-baseline justify-between gap-3 border-t border-white/15 py-1.5 text-xs sm:text-sm">
      <span className="max-w-[50%] break-words font-medium">{venue.name || `Ковёр ${venue.number}`}</span>
      {bout ? (
        <span className="min-w-0 break-words text-right text-zinc-300">
          {names?.red ?? 'Красный'} — {names?.blue ?? 'Синий'}
          <span className="ml-2 whitespace-nowrap font-semibold tabular-nums text-white">
            {bout.redScore}:{bout.blueScore}
          </span>
          <BoutResult bout={bout} className="mt-1" />
        </span>
      ) : <span className="text-right text-zinc-300">Нет текущей схватки</span>}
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
  const [failedPoster, setFailedPoster] = useState<string | null>(null);
  const titleId = `tournament-${event.id}`;
  const dates = tournamentDates(event).replace(/[\u00a0\u202f]/g, ' ');
  const place = [event.city, event.address].filter(Boolean).join(', ');
  const details = [event.sport, birthYears(event), levels[event.level]].filter(Boolean).join(' · ');
  const poster = event.posterUrl !== failedPoster ? event.posterUrl : null;
  const cover = phone ? '' : event.level === 'international' ? 'lg:bg-[#151930] lg:from-indigo-500/30'
    : event.level === 'regional' ? 'lg:bg-[#102429] lg:from-teal-500/25' : '';

  return (
    <article className={`relative snap-start snap-always ${phone ? 'h-full' :
      'max-lg:h-full lg:flex lg:min-w-0 lg:overflow-hidden lg:rounded-2xl lg:border lg:border-white/10 lg:hover:border-white/30'}`}>
      <Link
        href={href}
        prefetch={false}
        onClick={onOpen}
        aria-labelledby={titleId}
        className={`group relative isolate flex w-full flex-col overflow-y-auto bg-[#24171a] text-white
          no-underline outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white
          ${phone ? 'h-full' : 'max-lg:h-full lg:overflow-visible lg:bg-surface-elevated'}`}
      >
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-[#24171a]
            bg-[radial-gradient(ellipse_at_80%_5%,#75372f,transparent_64%)]
            ${phone ? '' : 'lg:h-44'} ${cover ? `lg:bg-gradient-to-bl ${cover}` : ''}`}
        >
          {poster ? (
            <img
              src={poster}
              alt=""
              draggable={false}
              loading="lazy"
              onError={() => setFailedPoster(poster)}
              className={`size-full object-cover object-top ${phone ? '' : 'lg:object-contain lg:object-center'}`}
            />
          ) : (
            <>
              <div
                className="absolute -right-[22%] top-[4%] aspect-square w-[94%] rounded-full
                  border border-orange-200/20 shadow-[0_0_0_2.75rem_#ffccaa0b,0_0_0_5.5rem_#ffccaa09]"
              />
              {!phone && !event.datesPending && (
                <div className="absolute bottom-5 left-5 hidden text-4xl font-bold tracking-tight lg:block">
                  {tournamentStart(event.startsOn)}
                </div>
              )}
            </>
          )}
          <div className={`absolute inset-0 bg-gradient-to-b from-black/25 via-[#100b0e]/75 to-[#100b0e] ${phone ? '' : 'lg:hidden'}`} />
        </div>

        <div className={`flex shrink-0 items-start p-5 sm:p-8 ${phone ? '' : 'lg:h-44 lg:p-5'}`}>
          {!phone && !event.isLive && (
            <span className="hidden rounded-full bg-zinc-950/80 px-3 py-1.5 text-xs font-semibold lg:block">
              {event.status === 'finished' ? 'Архив' : 'Скоро'}
            </span>
          )}
          {event.isLive && (
            <span className="flex items-center gap-2 rounded-full bg-[#b62d21] px-3 py-1.5 text-xs font-bold tracking-wider">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-white" />
              LIVE
            </span>
          )}
        </div>

        <div
          className={`mt-auto flex shrink-0 flex-col gap-3 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]
            sm:gap-4 sm:px-8 sm:pb-8 ${phone ? '' : 'lg:mt-0 lg:grow lg:gap-3 lg:p-5'}`}
        >
          {details && <p className="break-words text-sm font-medium text-orange-100">{details}</p>}
          <h2 id={titleId} className={`break-words text-3xl font-bold leading-tight tracking-tight sm:text-5xl
            ${phone ? '' : 'lg:text-2xl'}`}>
            {event.title}
          </h2>
          <div className="space-y-1 text-sm text-zinc-200">
            <p className="flex items-start gap-2">
              <CalendarBlank size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
              {dates}
            </p>
            {place && (
              <p className="flex items-start gap-2">
                <MapPin size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{place}</span>
              </p>
            )}
          </div>
          {event.isLive && (
            event.venues.length > 0 ? (
              <ul aria-label="Что на коврах" className="max-h-[22dvh] overflow-y-auto">
                {event.venues.map((venue) => <VenueStatus key={venue.id} venue={venue} />)}
              </ul>
            ) : <p className="text-sm text-zinc-300">Нет данных о коврах</p>
          )}
          <span
            className={`flex w-fit items-center gap-2 rounded-xl bg-white px-4 py-2.5
              text-sm font-bold text-zinc-950 group-hover:bg-orange-100 ${phone ? '' : 'lg:mt-auto'}`}
          >
            Смотреть турнир <ArrowUpRight size={17} weight="bold" aria-hidden="true" />
          </span>
        </div>
      </Link>
      <div className={`absolute top-4 ${event.isLive ? 'right-40' : 'right-4'}`}>
        <TournamentSubscription eventId={event.id} subscribed={event.subscribed} compact={event.isLive} />
      </div>
      {event.isLive && <Link prefetch={false} onClick={onOpen} href={`/events/${encodeURIComponent(event.id)}/multiview`}
        aria-label={`Мультивью · ${event.title}`}
        className="absolute right-4 top-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-zinc-950/90 px-4 text-sm font-semibold text-white hover:bg-zinc-800">
        Мультивью <ArrowUpRight size={16} aria-hidden />
      </Link>}
    </article>
  );
}
