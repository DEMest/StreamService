'use client';

import type { ApiSchemas } from '@/lib/api';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';
import { clockText, latestTiming, type Timeline } from '@/lib/timing';
import { BoutResult, boutLastNames, boutScoreText } from './BoutResult';
import { Country, OfficialsClock } from './TimingOverlay';

type Bout = ApiSchemas['BoutCardDto'];

function LastChanges({ timeline, bout }: { timeline?: Timeline; bout: Bout }) {
  // Из снимков берём только фактические суммы, без предположений о приёмах и судейских действиях.
  const history = timeline?.history.filter(point => point.boutId === bout.id) ?? [];
  const scores = history.filter((point, index) => index > 0 && (
    point.redScore !== history[index - 1].redScore || point.blueScore !== history[index - 1].blueScore
  )).slice(-3);
  const actions = bout.recentActions.filter(action => action.kind !== 'start').slice(0, 3).reverse();
  if (!scores.length && !actions.length) return null;
  return <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-2 text-xs">
    <span className="text-[var(--low)]">Последние изменения</span>
    <ol className="flex gap-3 tabular-nums">
      {scores.length ? scores.map(point => <li key={point.at}>
        {point.clock && <span className="mr-1 text-[var(--low)]">{clockText(point, point.at)}</span>}
        {point.redScore} : {point.blueScore}
      </li>) : actions.map(action => <li key={action.revision}>{action.redScore} : {action.blueScore}</li>)}
    </ol>
  </div>;
}

function ScoreCard({ bout, timeline, watch, venueName }: {
  bout: Bout; timeline?: Timeline; watch: (id: string) => void; venueName?: string | null;
}) {
  const { red, blue } = boutLastNames(bout);
  const live = bout.status === 'live';
  const point = live ? latestTiming(timeline, bout.id) : undefined;
  const number = point?.number ?? bout.sequence;
  const caption = [point?.discipline, point?.weightClass || bout.weightClass, point?.stage].filter(Boolean).join(' · ');
  return <article className="flex min-w-0 flex-col gap-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 sm:p-5">
    <div className="flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wider">
      <span className={live ? 'shrink-0 text-[#0c7150]' : 'shrink-0 text-[var(--low)]'}>
        {live ? '● Сейчас' : BOUT_STATUS_LABELS[bout.status]}
      </span>
      <span className="truncate">{venueName || `Ковёр ${bout.venueNumber}`}{number != null && ` · №${number}`}</span>
    </div>
    {caption && <p className="text-xs text-[var(--low)]">{caption}</p>}
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 text-center">
      <div className="space-y-1 border-l-4 border-[var(--ruby)] pl-1 text-xs text-rose-200">
        <h2 className="break-words text-sm font-bold uppercase sm:text-base">{red || 'Красный'}</h2>
        <Country code={point?.redCountry} />
      </div>
      <strong className="whitespace-nowrap text-2xl tabular-nums sm:text-3xl" aria-live="polite">
        {bout.status === 'waiting' ? '—' : boutScoreText(bout)}
      </strong>
      <div className="space-y-1 border-r-4 border-[#2257b8] pr-1 text-xs text-sky-200">
        <h2 className="break-words text-sm font-bold uppercase sm:text-base">{blue || 'Синий'}</h2>
        <Country code={point?.blueCountry} />
      </div>
    </div>
    {point && <div className="text-center text-xl text-[var(--copper)]">
      <OfficialsClock timeline={timeline} boutId={bout.id} />
    </div>}
    <BoutResult bout={bout} />
    {live && <LastChanges timeline={timeline} bout={bout} />}
    {((live && bout.hlsUrl) || (bout.status === 'finished' && bout.recording)) &&
      <button type="button" className="mt-auto min-h-10 w-full rounded-lg bg-[var(--wash)] text-sm font-semibold hover:text-[var(--copper)]"
        onClick={() => watch(bout.id)}>{live ? 'Смотреть трансляцию' : 'Смотреть запись'}</button>}
  </article>;
}

export function ScoreFeed({ bouts, timelines, watch, more, loading, venueNames }: {
  bouts: Bout[]; timelines?: Map<string, Timeline>; watch: (id: string) => void;
  more?: () => void; loading: boolean;
  venueNames: Map<string, string | null>;
}) {
  const live = bouts.filter(bout => bout.status === 'live').sort((a, b) => a.venueNumber - b.venueNumber);
  const remaining = bouts.filter(bout => bout.status !== 'live');
  return <div className="bout-scores min-h-0 flex-1 overflow-y-auto bg-[var(--wash)] p-3" role="region" aria-label="Счёт без видео">
    <div className="mx-auto grid max-w-6xl gap-3 md:grid-cols-2">
      {[...live, ...remaining].map(bout =>
        <ScoreCard key={bout.id} bout={bout} timeline={timelines?.get(bout.venueId)}
          venueName={venueNames.get(bout.venueId)} watch={watch} />)}
    </div>
    {more && <button className="mx-auto my-3 block rounded-lg bg-[var(--copper)] px-4 py-3 text-white hover:bg-[var(--hover)]" type="button"
      disabled={loading} onClick={more}>{loading ? 'Загружаем…' : 'Ещё схватки'}</button>}
  </div>;
}
