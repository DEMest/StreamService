'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowsOut, CaretLeft, SpeakerHigh, SpeakerSlash, SquaresFour } from '@phosphor-icons/react';
import { usePublicScoreboard } from '@/hooks/usePublicScoreboard';
import { ApiRequestError, api, type ApiSchemas } from '@/lib/api';
import { venueViewMode } from '@/lib/bout-media';
import { VenueVideo } from './VenueVideo';

type Venue = ApiSchemas['EventVenueDto'];
type Bout = ApiSchemas['PublicScoreboardBoutDto'];
const control = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2.5 text-sm text-zinc-300 hover:bg-zinc-800 hover:text-white';
const unavailable = (error: unknown) => error instanceof ApiRequestError && error.status === 404;

function VenueScore({ venue, bouts, loading }: { venue: Venue; bouts: Bout[]; loading: boolean }) {
  // Между снимками турнира табло уже может сообщить о смене пары на ковре.
  const current = bouts.find(bout => bout.status === 'live');
  const initial = venue.liveBout && !bouts.some(bout => bout.id === venue.liveBout?.id) ? venue.liveBout : null;
  const score = current ?? initial;
  const waiting = bouts.filter(bout => bout.status === 'waiting');
  return (
    <div className="space-y-2 px-4 py-3">
      {score ? <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
        <span className="break-words font-semibold text-rose-200">{current?.redLastName ?? initial?.redAthlete?.lastName ?? 'Красный'}</span>
        <strong className="text-2xl tabular-nums" aria-label={`Счёт ${score.redScore} : ${score.blueScore}`}>{score.redScore} : {score.blueScore}</strong>
        <span className="break-words text-right font-semibold text-sky-200">{current?.blueLastName ?? initial?.blueAthlete?.lastName ?? 'Синий'}</span>
      </div> : <p className="text-sm text-zinc-300">{loading ? 'Загружаем счёт…' : 'Сейчас схватки нет'}</p>}
      {waiting.length === 1 && <p className="text-sm text-zinc-400">Дальше на ковре · {waiting[0].redLastName ?? 'Красный'} — {waiting[0].blueLastName ?? 'Синий'}</p>}
      {waiting.length > 1 && <p className="text-sm text-zinc-400">Схваток в ожидании: {waiting.length}</p>}
    </div>
  );
}

export function TournamentMultiview({ eventId }: { eventId: string }) {
  const parent = `/events/${encodeURIComponent(eventId)}`;
  const event = useQuery({
    queryKey: ['public-event', eventId],
    queryFn: () => api.get<ApiSchemas['EventDetailDto']>(`/v1/public${parent}`),
    refetchInterval: 5_000,
    retry: false,
  });
  const { bouts, snapshot } = usePublicScoreboard(eventId);
  const [selected, setSelected] = useState<string>();
  const [audible, setAudible] = useState<string>();
  const [expanded, setExpanded] = useState<string>();
  const missing = unavailable(event.error) || unavailable(snapshot.error);
  const venues = missing ? [] : event.data?.venues ?? [];
  const focus = venues.find(v => v.id === expanded);
  const visible = focus ? [focus] : venues;
  const byVenue = new Map<number, Bout[]>();
  bouts.forEach(bout => {
    const group = byVenue.get(bout.venueNumber);
    if (group) group.push(bout);
    else byVenue.set(bout.venueNumber, [bout]);
  });

  function select(venue: Venue) {
    if (selected === venue.id) setExpanded(focus ? undefined : venue.id);
    else {
      setSelected(venue.id);
      setAudible(venue.hlsUrl ? venue.id : undefined);
    }
  }

  return (
    <main className="min-h-0 flex-1 overflow-y-auto text-zinc-100">
      <div className="mx-auto w-full max-w-[1920px] space-y-4 px-3 pb-8 sm:px-6 lg:px-8">
        <nav aria-label="Разделы турнира" className="flex items-center gap-2 pt-2">
          <Link prefetch={false} href={parent} className={control}><CaretLeft size={16} /> К схваткам</Link>
          <Link prefetch={false} href={`${parent}/scoreboard`} className={control}>Табло</Link>
        </nav>
        <header className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-sm font-medium text-zinc-400">Мультивью</p>
            <h1 className="break-words text-2xl font-bold sm:text-3xl">{(!missing && event.data?.title) || 'Ковры турнира'}</h1>
          </div>
          {focus && <button className={control} onClick={() => setExpanded(undefined)}><SquaresFour size={18} /> К сетке ковров</button>}
        </header>
        {missing ? <p role="status">Турнир недоступен.</p>
          : !event.data ? <p role="status">{event.isError ? 'Не удалось загрузить ковры. Пробуем снова…' : 'Загружаем ковры…'}</p>
          : !venues.length ? <p role="status">У турнира пока нет ковров.</p> : null}
        {!missing && (snapshot.isError || (event.isError && event.data)) && <p role="status" className="text-sm text-zinc-400">Восстанавливаем связь с турниром…</p>}
        <div className={`grid items-start gap-4 ${visible.length > 1 ? 'md:grid-cols-2' : 'mx-auto max-w-[min(100%,145dvh)]'}`}>
          {visible.map(venue => {
            const name = venue.name || `Ковёр ${venue.number}`;
            const sound = audible === venue.id && Boolean(venue.hlsUrl);
            return <section key={venue.id} aria-label={name}
              className={`min-w-0 overflow-hidden rounded-xl border bg-surface-elevated ${selected === venue.id ? 'border-brand' : 'border-zinc-800'}`}>
              <div className="flex items-center gap-1 px-3">
                <h2 className="mr-auto min-w-0 break-words py-2 font-semibold">{name}</h2>
                {venue.hlsUrl && <button aria-label={`${sound ? 'Выключить' : 'Включить'} звук · ${name}`} aria-pressed={sound}
                  className={control} onClick={() => { setSelected(venue.id); setAudible(sound ? undefined : venue.id); }}>
                  {sound ? <SpeakerHigh size={19} /> : <SpeakerSlash size={19} />}
                </button>}
                {!focus && <button aria-label={`Развернуть · ${name}`} className={control}
                  onClick={() => { setExpanded(venue.id); setSelected(venue.id); if (!sound) setAudible(undefined); }}>
                  <ArrowsOut size={18} />
                </button>}
              </div>
              {venue.hlsUrl ? <div className="relative aspect-video bg-black">
                <VenueVideo key={venue.hlsUrl} src={venue.hlsUrl} viewMode={venueViewMode(venue.quad)} active volume={sound ? 1 : 0}
                  onMutedFallback={() => setAudible(id => id === venue.id ? undefined : id)}
                  fallback={<p className="grid h-full place-items-center text-sm text-zinc-400">Ожидаем видео с ковра…</p>} />
                <button className="absolute inset-0 w-full focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
                  aria-label={`${focus ? 'К сетке ковров' : selected === venue.id ? 'Развернуть ковёр' : 'Выбрать ковёр'} · ${name}`}
                  onClick={() => select(venue)} />
              </div> : <p className="border-y border-zinc-800 bg-zinc-900/60 px-4 py-4 text-sm text-zinc-400">Ковёр без видео</p>}
              <VenueScore venue={venue} bouts={byVenue.get(venue.number) ?? []} loading={snapshot.isPending} />
              {focus && <Link prefetch={false} className={`${control} mb-2 ml-1`} href={`${parent}?venueNumber=${venue.number}`}>Схватки этого ковра</Link>}
            </section>;
          })}
        </div>
      </div>
    </main>
  );
}
