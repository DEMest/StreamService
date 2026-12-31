'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowSquareOut, Play } from '@phosphor-icons/react';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { BoutReplayInfo } from './BoutReplayInfo';
import { BoutResult, boutLastNames, boutScoreText } from './BoutResult';

type Partner = ApiSchemas['EventPartnerDto'];
type Bout = ApiSchemas['BoutCardDto'];
type PlayRecording = (start: number, end?: number) => void;

export function PartnerLogo({ partner }: { partner: Partner }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt="Логотип партнёра турнира" src={partner.logoUrl} key={partner.logoUrl}
      className="h-9 w-14 shrink-0 rounded-lg bg-white object-contain shadow-sm sm:h-11 sm:w-16"
      onError={(event) => { event.currentTarget.hidden = true; }} />
  );
}

function PartnerBlock({ partner }: { partner: Partner }) {
  const internal = /^\/watch\/[a-z\d_-]+(?:\/[a-z\d_-]+)?\/?$/i.test(partner.link);
  const external = /^https?:\/\//i.test(partner.link);
  return (
    <section className="space-y-3 border-t pt-3">
      <div className="flex items-center gap-3">
        <PartnerLogo partner={partner} />
        <div className="min-w-0">
          <h3 className="text-xs text-zinc-400">Партнёр турнира</h3>
          <p className="mt-0.5 text-sm font-medium">{partner.text}</p>
        </div>
      </div>
      {(internal || external) && <a href={partner.link} target={external ? '_blank' : undefined}
        rel={external ? 'noopener noreferrer sponsored' : undefined}
        className="catalog-outline w-full text-sm">
        {internal ? 'Открыть канал партнёра' : <>Сайт партнёра <ArrowSquareOut size={18} aria-hidden /></>}
      </a>}
    </section>
  );
}

function RecordingOptions({ eventId, bout, play }: { eventId: string; bout: Bout; play: PlayRecording }) {
  const moments = useQuery({
    queryKey: ['bout-highlights', eventId, bout.id, bout.startedAt, bout.endedAt],
    queryFn: ({ signal }) => api.get<ApiSchemas['PublicBoutHighlightsDto']>(
      `/v1/public/events/${encodeURIComponent(eventId)}/bouts/${encodeURIComponent(bout.id)}/highlights`, { signal },
    ),
    retry: false, gcTime: 0,
  });
  const start = Date.parse(bout.startedAt!);
  const end = Date.parse(bout.endedAt!);
  const ranges = moments.data?.highlights.flatMap((item) => {
    const from = (Date.parse(item.startsAt) - start) / 1000;
    const to = (Date.parse(item.endsAt) - start) / 1000;
    return from >= 0 && from < to && to <= (end - start) / 1000 ? [{ ...item, from, to }] : [];
  }) ?? [];
  if (moments.data?.recordingAvailable === false || (moments.error instanceof ApiRequestError && moments.error.status === 404)) {
    return <p className="text-sm text-zinc-400">Запись недоступна.</p>;
  }

  return (
    <div className="space-y-3">
      {ranges.length > 0 && <section>
        <h3 className="mb-2 text-sm font-medium">Лучшие моменты</h3>
        <div className="grid grid-cols-3 gap-2">
          {ranges.map(({ actionId, corner, from, to, points }) => (
            <button type="button" key={actionId} onClick={() => play(from, to)}
              className={`min-h-12 rounded-xl text-xs ${corner === 'red' ? 'bg-rose-50 text-rose-800' : 'bg-blue-50 text-blue-800'}`}>
              <span className="block font-semibold">{corner === 'red' ? 'Красный' : 'Синий'} +{points}</span>
              <span className="tabular-nums">{Math.floor(from / 60)}:{String(Math.floor(from % 60)).padStart(2, '0')}</span>
            </button>
          ))}
        </div>
      </section>}
      <button type="button" className="catalog-action w-full text-sm"
        onClick={() => play(0)}>
        <Play weight="fill" size={18} aria-hidden />
        {bout.recording?.partial ? 'Смотреть запись до обрыва' : 'Смотреть запись целиком'}
      </button>
    </div>
  );
}

export function BoutCardBack({ eventId, bout, partner, play, standalone = false }: {
  eventId: string; bout: Bout; partner?: Partner | null; play: PlayRecording; standalone?: boolean;
}) {
  const showRecording = bout.status === 'finished' && bout.victoryMethod !== 'walkover';
  const split = partner && showRecording;
  const { red, blue } = boutLastNames(bout);
  return (
    <div className={standalone ? 'mx-auto w-full max-w-lg' : `viewer-page bout-info mx-auto w-full max-w-md space-y-4 rounded-3xl border p-4
      [overflow-wrap:anywhere] ${split ? `landscape:max-lg:grid landscape:max-lg:max-w-2xl landscape:max-lg:grid-cols-2
        landscape:max-lg:items-center landscape:max-lg:gap-3 landscape:max-lg:space-y-0 landscape:max-lg:p-3` : ''}`}>
      {standalone ? <BoutReplayInfo bout={bout} /> : <div className="col-span-2">
        <h2 className="font-semibold">{red ?? 'Красный'} — {blue ?? 'Синий'}</h2>
        <p className="mt-1 text-sm text-zinc-400">
          {[`Ковёр ${bout.venueNumber}`, bout.sequence && `Схватка № ${bout.sequence}`, bout.weightClass].filter(Boolean).join(' · ')}
        </p>
        {bout.status !== 'waiting' && (
          <p className="mt-2 text-center font-semibold tabular-nums">{boutScoreText(bout)}</p>
        )}
        <BoutResult bout={bout} />
      </div>}
      {showRecording && (
        bout.recording && bout.startedAt && bout.endedAt
          ? <RecordingOptions eventId={eventId} bout={bout} play={play} />
          : <p className="text-sm text-zinc-400">Записи схватки пока нет.</p>
      )}
      {partner && <PartnerBlock partner={partner} />}
    </div>
  );
}
