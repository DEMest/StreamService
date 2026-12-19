import Link from 'next/link';
import { useEffect, useState } from 'react';
import { buttonClass, panelClass, primaryClass } from '../tournament/StudioFields';
import { BoutHistory, FinishedBouts } from './BoutHistory';
import { BoutResultForm } from './BoutResultForm';
import { LiveControls } from './LiveControls';
import { QuickBoutForm } from './QuickBoutForm';
import { athlete, boutNumber, cornerLabel, corners, latestQuickBout, nextBout, organizerUrl, pair, score, venueLabel,
  type Access, type Board, type Bout, type Decision, type Send, type Venue } from './secretary';

type Props = {
  board: Board; access?: Access; blocked: boolean; warning: boolean; status: string; send: Send;
};

function sourceLabel(venue: Venue) {
  if (venue.scoreSource === 'uww') return 'UWWTiming';
  if (venue.scoreSource === 'manual') return 'Ручной ввод';
}

function VenueCard({ venue, operator, selected, select }: {
  venue: Venue; operator?: string; selected: boolean; select: () => void;
}) {
  const bout = nextBout(venue);
  const live = bout?.status === 'live';
  return <button type="button" aria-pressed={selected} onClick={select}
    className="studio-venue-card min-w-0 rounded-xl border border-studio-control bg-studio-panel p-3 text-left max-lg:hover:border-zinc-500 max-lg:aria-pressed:border-amber-300 max-lg:aria-pressed:bg-amber-300/5">
    <span className="block truncate text-sm font-semibold">{venueLabel(venue)}</span>
    <span className="mt-1 flex items-center justify-between gap-2 text-sm tabular-nums">
      <span className={live ? 'font-semibold text-studio-success' : 'text-studio-muted'}>
        {live ? 'Идёт' : !bout && venue.bouts.length ? 'Завершён' : 'Ожидает'}
      </span>
      {live && <b>{score(bout)}</b>}
    </span>
    <span className="mt-1 block truncate text-xs text-studio-label">
      {bout ? `${boutNumber(venue, bout)} · ${pair(bout)}` : 'Нет схваток в очереди'}
    </span>
    <span className="block truncate text-xs text-studio-muted">{sourceLabel(venue) ?? operator ?? 'Вы ведёте'}</span>
    <span className="block truncate text-xs text-studio-muted">
      {venue.video === 'live' ? 'Эфир идёт' : venue.video === 'offline' ? 'Эфир выключен' : 'Без видео'}
    </span>
    <span className={`mt-1 block text-xs font-medium ${selected ? 'max-lg:text-amber-200 lg:text-studio-warning' : 'text-studio-muted'}`}>
      {selected ? '✓ Выбран' : 'Выбрать'}
    </span>
  </button>;
}

function PairHeader({ board, venue, bout, status, warning }: Pick<Props, 'board' | 'status' | 'warning'> & {
  venue: Venue; bout: Bout;
}) {
  const live = bout.status === 'live';
  return <header className="studio-pair sticky top-0 z-10 space-y-2 bg-studio-inset py-2">
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <span className="truncate text-studio-label">{board.title}</span>
      <span role="status" className={`shrink-0 font-medium ${warning ? 'text-studio-warning' : 'text-studio-success'}`}>
        {status}
      </span>
    </div>
    <h2 className="line-clamp-2 text-sm font-semibold tabular-nums text-studio-title sm:text-lg">
      Ковёр № {venue.number} · Схватка {boutNumber(venue, bout)}
      {bout.weightClass && ` · ${bout.weightClass}`}
    </h2>
    <div role="group" aria-label="Участники схватки" className="grid grid-cols-2 gap-3 sm:gap-5">
      {corners.map(corner => <div key={corner} className={`flex min-w-0 flex-col rounded-xl border p-2 sm:p-3 lg:text-white ${corner === 'red'
        ? 'border-rose-700 max-lg:bg-rose-950/60 max-lg:text-rose-200 lg:bg-rose-800' : 'border-blue-700 max-lg:bg-blue-950/60 max-lg:text-sky-200 lg:bg-blue-800'}`}>
        <div className="flex flex-wrap items-center justify-between gap-x-1 text-xs">
          {bout[`${corner}LastName`] && cornerLabel[corner]}
          {live && bout.leader === corner && <span className="font-bold text-white">Лидер</span>}
        </div>
        <p className="line-clamp-2 break-words font-semibold leading-tight sm:text-xl">{athlete(bout, corner)}</p>
        {live && <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 pt-1">
          <b aria-live="polite" aria-atomic="true" className="text-3xl tabular-nums text-white sm:text-5xl">
            <span className="sr-only">{cornerLabel[corner]} угол </span>{bout[`${corner}Score`]}
          </b>
          <span className="text-xs tabular-nums">Предупреждения · {bout[`${corner}Warnings`] ?? 0}</span>
        </div>}
      </div>)}
    </div>
  </header>;
}

function SelectedVenue({ venue, board, blocked, warning, status, send }: Props & { venue: Venue }) {
  const [choice, setChoice] = useState('');
  const [outsideQueue, setOutsideQueue] = useState(false);
  const waiting = venue.bouts.filter(bout => bout.status === 'waiting');
  const bout = venue.bouts.find(item => item.status === 'live') ?? waiting.find(item => item.id === choice) ?? waiting[0];
  const canWrite = board.isPublished && board.status === 'live' && venue.canWrite;
  const live = bout?.status === 'live';
  const lastQuickId = latestQuickBout(venue)?.id;
  const showQuick = canWrite && !live && (outsideQueue || !waiting.length);
  const ready = (live && bout.quickStart) || (!!bout?.redLastName && !!bout?.blueLastName);
  const onAction = (action: Decision) => send(venue, { bout, action });
  // За время обрыва новая пара могла и начаться, и завершиться.
  // Следующему старту нужны чистые поля и новый идентификатор команды.
  useEffect(() => setOutsideQueue(false), [live, lastQuickId]);
  return <div className="studio-desk-selected space-y-4">
    {!venue.bouts.length && !showQuick && <p className="text-sm text-studio-muted">На ковре нет схваток.</p>}
    {showQuick ? <QuickBoutForm key={lastQuickId} venue={venue} blocked={blocked} send={send}
      cancel={waiting.length ? () => setOutsideQueue(false) : undefined} /> : bout && <>
      <PairHeader board={board} venue={venue} bout={bout} warning={warning} status={status} />
      {canWrite && ready && <fieldset key={`${bout.id}:${bout.revision}`} className="min-w-0 space-y-3" disabled={blocked}>
        {live
          ? <LiveControls venue={venue} bout={bout} points={board.points} onAction={onAction} />
          : <button type="button" className={`${primaryClass} min-h-12 w-full`} onClick={() => onAction({ kind: 'start' })}>
            Начать схватку
          </button>}
        {live && bout.quickStart && <QuickBoutForm venue={venue} bout={bout} blocked={blocked} send={send} />}
        <BoutResultForm venue={venue} bout={bout} technicalDifference={board.technicalDifference} onAction={onAction} />
      </fieldset>}
      {!ready && <p className="text-sm text-studio-warning">Для старта нужны оба участника.</p>}
      {canWrite && !live && <button type="button" className={`${buttonClass} min-h-12 w-full`}
        disabled={blocked} onClick={() => setOutsideQueue(true)}>Быстрый старт вне очереди</button>}
      {live && <BoutHistory eventId={board.id} venue={venue} bout={bout} />}
    </>}
    {!venue.canWrite && board.status === 'live' && <p className="text-sm text-studio-muted">
      {sourceLabel(venue) ? <>
        На ковре выбран другой источник счёта · {sourceLabel(venue)}.{' '}
        {board.organizer && <Link className="underline" href={`${organizerUrl(board.id)}?step=4`}>Настроить источник</Link>}
      </> : <>Ковёр ведёт другой секретарь.{board.organizer && ' Для смены ответственного откройте «Доступ».'}</>}
    </p>}
    {waiting.length > 0 && <section className={panelClass}>
      <h2 className="font-semibold">Очередь</h2>
      <ol className="mt-2 divide-y divide-studio-line">
        {waiting.map(item => <li key={item.id} className="flex items-center justify-between gap-2 py-2 text-sm">
          <span>{boutNumber(venue, item)} · {pair(item)}{item.weightClass && ` · ${item.weightClass}`}</span>
          {!showQuick && bout?.status === 'waiting' && waiting.length > 1 && <button type="button" className={buttonClass}
            disabled={blocked || item === bout} onClick={() => setChoice(item.id)}>{item === bout ? 'Выбрана' : 'Выбрать'}</button>}
        </li>)}
      </ol>
    </section>}
    <FinishedBouts board={board} venue={venue} blocked={blocked} send={send} />
  </div>;
}

export function SecretaryDesk(props: Props) {
  const { board, access } = props;
  const [selectedId, setSelectedId] = useState(board.venues.length === 1 ? board.venues[0].id : '');
  // Сортируем при открытии. Начало схватки на соседнем ковре не должно
  // передвигать карточки и кнопки под пальцем.
  const [initiallyLive] = useState(() => board.venues.filter(v => nextBout(v)?.status === 'live').map(v => v.id));
  const venues = [...board.venues].sort((a, b) => Number(initiallyLive.includes(b.id)) - Number(initiallyLive.includes(a.id)));
  const selected = venues.find(item => item.id === selectedId);
  if (!board.isPublished && !board.organizer) return <p>Пульт откроется после публикации турнира.</p>;
  if (!venues.length) return board.organizer
    ? <Link className={buttonClass} href={`${organizerUrl(board.id)}?step=2`}>Добавить ковры в мастере</Link>
    : <p>Нет доступных ковров.</p>;
  return <>
    <div role="group" className="studio-desk-mats grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" aria-label="Ковры турнира">
      {venues.map(venue => {
        const owner = access?.venues.find(item => item.id === venue.id && item.assignmentVersion === venue.assignmentVersion);
        const operator = owner?.secretaryName ?? (venue.canWrite ? 'Организатор' : 'Секретарь');
        return <VenueCard key={venue.id} venue={venue} selected={selected === venue} select={() => setSelectedId(venue.id)}
          operator={board.organizer ? operator : undefined} />;
      })}
    </div>
    {selected
      ? <SelectedVenue key={`${selected.id}:${selected.assignmentVersion}`} venue={selected} {...props} />
      : <p className="py-2 text-sm text-studio-label">Выберите ковёр для работы.</p>}
  </>;
}
