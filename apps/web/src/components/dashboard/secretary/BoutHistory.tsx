import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import { buttonClass, panelClass } from '../tournament/StudioFields';
import { BoutResultForm } from './BoutResultForm';
import { QuickBoutForm } from './QuickBoutForm';
import { actionsUrl, athlete, boutNumber, methods, pair, score, type Board, type Bout, type Send, type Venue } from './secretary';

export function BoutHistory({ eventId, venue, bout }: { eventId: string; venue: Venue; bout: Bout }) {
  const url = actionsUrl(eventId, venue.id, bout.id);
  const history = useInfiniteQuery({
    queryKey: ['secretary-history', eventId, venue.id, venue.assignmentVersion, bout.id, bout.revision],
    queryFn: ({ pageParam, signal }) => api.get<ApiSchemas['SecretaryHistoryDto']>(
      pageParam ? `${url}?cursor=${encodeURIComponent(pageParam)}` : url, { signal },
    ),
    initialPageParam: null as string | null, getNextPageParam: page => page.nextCursor,
    gcTime: 0, retry: false,
  });
  const actions = history.data?.pages.flatMap(page => page.items) ?? [];
  return <section className="studio-bout-history space-y-2">
    <h3 className="text-sm font-semibold">История счёта</h3>
    {history.isPending && <p role="status" className="text-sm text-studio-muted">Загружаем историю…</p>}
    {history.isError ? <p role="alert" className="text-sm text-studio-red">
      Не удалось загрузить историю. <button type="button" className="underline" onClick={() => void history.refetch()}>Повторить</button>
    </p> : <ol className="max-h-64 divide-y divide-studio-line overflow-y-auto text-sm">
      {actions.map(item => <li key={item.id} className="flex items-baseline gap-3 py-2">
        <time dateTime={item.createdAt} className="text-xs tabular-nums text-studio-muted">{new Date(item.createdAt).toLocaleTimeString('ru-RU')}</time>
        <span className="min-w-0 flex-1">{item.label}</span>
        <b className="tabular-nums">{item.redScore}:{item.blueScore}</b>
      </li>)}
    </ol>}
    {history.isSuccess && !actions.length && <p className="text-sm text-studio-muted">Пока нет действий.</p>}
    {history.hasNextPage && <button type="button" className={buttonClass} disabled={history.isFetching}
      onClick={() => void history.fetchNextPage()}>Ранее</button>}
  </section>;
}

export function FinishedBouts({ board, venue, blocked, send }: {
  board: Board; venue: Venue; blocked: boolean; send: Send;
}) {
  const [detailId, setDetailId] = useState('');
  const results = venue.bouts.filter(bout => bout.status === 'finished').reverse();
  const canEditLabels = board.isPublished && (board.status === 'live' ? venue.canWrite
    : board.status === 'finished' && board.organizer);
  if (!results.length) return null;
  return <section className={panelClass}>
    <h2 className="font-semibold">Завершённые схватки</h2>
    <ul className="divide-y divide-studio-line">
      {results.map(bout => <li key={bout.id} className="space-y-3 py-3">
        <button type="button" className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 text-left text-sm"
          aria-expanded={detailId === bout.id} onClick={() => setDetailId(detailId === bout.id ? '' : bout.id)}>
          <span>
            <span className="block font-medium">{boutNumber(venue, bout)} · {pair(bout)}</span>
            <span className="text-studio-muted">
              {bout.winner && `Победитель · ${athlete(bout, bout.winner)}`}
              {bout.victoryMethod && ` · ${methods[bout.victoryMethod]}`}
            </span>
          </span>
          <span className="flex items-center gap-3">
            {bout.victoryMethod !== 'walkover' && <b className="text-lg tabular-nums">{score(bout)}</b>}
            <span className="underline">{detailId === bout.id ? 'Свернуть' : 'Подробнее'}</span>
          </span>
        </button>
        {detailId === bout.id && <>
          {canEditLabels && bout.quickStart && <QuickBoutForm key={bout.revision} venue={venue}
            bout={bout} send={send} blocked={blocked} />}
          <BoutHistory eventId={board.id} venue={venue} bout={bout} />
          {board.organizer && board.status === 'live' && <fieldset className="min-w-0" disabled={blocked}>
            <BoutResultForm key={bout.revision} blocked={blocked} venue={venue} bout={bout} technicalDifference={board.technicalDifference}
              onAction={action => send(venue, { bout, action })} />
          </fieldset>}
        </>}
      </li>)}
    </ul>
  </section>;
}
