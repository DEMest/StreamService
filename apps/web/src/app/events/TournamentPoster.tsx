'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, CalendarBlank, MapPin } from '@phosphor-icons/react';
import type { ApiSchemas } from '@/lib/api';

type EventCard = ApiSchemas['EventFeedCardDto'];
const mobilePosterMedia = '(max-width: 767px)';

const levels: Record<string, string> = {
  international: 'Международный',
  regional: 'Региональный',
  local: 'Местный',
};

const calendarDate = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});

function birthYears({ birthYearFrom: from, birthYearTo: to }: EventCard): string | null {
  if (from && to) return from === to ? `${from} г. р.` : `${from}–${to} г. р.`;
  if (from) return `С ${from} г. р.`;
  if (to) return `До ${to} г. р.`;
  return null;
}

function VenueStatus({ venue }: { venue: ApiSchemas['EventVenueSummaryDto'] }) {
  const { liveBout: bout } = venue;
  return (
    <li className="flex items-baseline justify-between gap-3 border-t border-white/15 py-1.5 text-xs sm:text-sm">
      <span className="max-w-[50%] break-words font-medium">{venue.name || `Ковёр ${venue.number}`}</span>
      {bout ? (
        <span className="min-w-0 break-words text-right text-zinc-300">
          {[bout.redAthlete?.lastName, bout.blueAthlete?.lastName].filter(Boolean).join(' — ')}
          <span className="ml-2 whitespace-nowrap font-semibold tabular-nums text-white">
            {bout.redScore}:{bout.blueScore}
          </span>
        </span>
      ) : <span className="text-right text-zinc-300">Нет текущей схватки</span>}
    </li>
  );
}

export function TournamentPoster({ event, href, onOpen, first }: {
  event: EventCard;
  href: string;
  onOpen: () => void;
  first: boolean;
}) {
  const [failedPoster, setFailedPoster] = useState<string | null>(null);
  const [failedMobilePoster, setFailedMobilePoster] = useState<string | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const titleId = `tournament-${event.id}`;
  const start = new Date(event.startsOn);
  const end = new Date(event.endsOn);
  // Версии ICU в Node и браузере используют разные пробелы перед «г.».
  const dates = (event.startsOn === event.endsOn
    ? calendarDate.format(start)
    : calendarDate.formatRange(start, end)).replace(/[\u00a0\u202f]/g, ' ');
  const place = [event.city, event.address].filter(Boolean).join(', ');
  const details = [event.sport, birthYears(event), levels[event.level] ?? levels.local].filter(Boolean).join(' · ');
  const poster = event.posterUrl !== failedPoster ? event.posterUrl : null;
  const mobilePoster = poster ? `${poster}/mobile` : null;
  const mobileSource = mobilePoster !== failedMobilePoster ? mobilePoster : null;

  const handlePosterError = useCallback((image: HTMLImageElement) => {
    if (mobileSource && (image.currentSrc.endsWith(mobileSource)
      || (!image.currentSrc && window.matchMedia(mobilePosterMedia).matches))) {
      setFailedMobilePoster(mobileSource);
    } else {
      setFailedPoster(poster);
    }
  }, [mobileSource, poster]);

  useEffect(() => {
    // При прямом открытии eager-картинка может завершиться ошибкой до гидратации.
    const image = imageRef.current;
    if (image?.complete && image.naturalWidth === 0) handlePosterError(image);
  }, [handlePosterError]);

  return (
    <article className="relative h-full snap-start snap-always">
      <Link
        href={href}
        prefetch={false}
        onClick={onOpen}
        aria-labelledby={titleId}
        className="group relative isolate flex size-full flex-col overflow-y-auto bg-[#24171a] text-white
          lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:bg-surface-elevated
          no-underline outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 overflow-hidden lg:right-1/2
            bg-[radial-gradient(ellipse_at_80%_5%,#75372f,transparent_64%)]"
        >
          {poster ? (
            <picture className="block size-full">
              {mobileSource && (
                <source media={mobilePosterMedia} type="image/webp" srcSet={mobileSource} />
              )}
              <img
                key={mobileSource ?? poster}
                ref={imageRef}
                src={poster}
                alt=""
                draggable={false}
                loading={first ? 'eager' : 'lazy'}
                onError={({ currentTarget }) => handlePosterError(currentTarget)}
                className="size-full object-cover object-top lg:object-contain lg:object-center"
              />
            </picture>
          ) : (
            <div
              className="absolute -right-[22%] top-[4%] aspect-square w-[94%] rounded-full
                border border-orange-200/20 shadow-[0_0_0_2.75rem_#ffccaa0b,0_0_0_5.5rem_#ffccaa09]"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-[#100b0e]/75 to-[#100b0e] lg:hidden" />
        </div>

        <div className="flex shrink-0 items-start p-5 sm:p-8">
          {event.isLive && (
            <span className="flex items-center gap-2 rounded-full bg-[#b62d21] px-3 py-1.5 text-xs font-bold tracking-wider">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-white" />
              LIVE
            </span>
          )}
        </div>

        <div
          className="mt-auto flex shrink-0 flex-col gap-3 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]
            sm:gap-4 sm:px-8 sm:pb-8 lg:my-auto lg:px-[clamp(2rem,4vw,5rem)] lg:py-8"
        >
          <p className="break-words text-sm font-medium text-orange-100">{details}</p>
          <h2 id={titleId} className="break-words text-3xl font-bold leading-tight tracking-tight sm:text-5xl">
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
            className="flex w-fit items-center gap-2 rounded-xl bg-white px-4 py-2.5
              text-sm font-bold text-zinc-950 group-hover:bg-orange-100"
          >
            Смотреть турнир <ArrowUpRight size={17} weight="bold" aria-hidden="true" />
          </span>
        </div>
      </Link>
      {event.isLive && <Link prefetch={false} onClick={onOpen} href={`/events/${encodeURIComponent(event.id)}/multiview`}
        aria-label={`Мультивью · ${event.title}`}
        className="absolute right-4 top-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-zinc-950/90 px-4 text-sm font-semibold text-white hover:bg-zinc-800">
        Мультивью <ArrowUpRight size={16} aria-hidden />
      </Link>}
    </article>
  );
}
