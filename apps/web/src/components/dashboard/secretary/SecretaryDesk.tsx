import Link from 'next/link';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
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

function RequestReplacement({ board, access, venue }: Pick<Props, 'board' | 'access'> & { venue: Venue }) {
  const [status, setStatus] = useState<'idle' | 'pending' | 'sent'>('idle');
  const [error, setError] = useState('');
  const eventId = board.id;
  // Исполнитель тоже может вести свой ковёр. Без права назначать людей он
  // видит только собственные назначения, даже когда может вести свободные ковры.
  const assignments = useQuery({
    queryKey: ['secretary-events', 'desk', eventId, venue.id, venue.assignmentVersion],
    queryFn: ({ signal }) => api.get<ApiSchemas['SecretaryAssignmentsDto']>('/v1/me/secretary-events', { signal }),
    enabled: board.organizer && !board.canAssignSecretaries, gcTime: 0, retry: false,
  });
  if (board.organizer) {
    const assigned = board.canAssignSecretaries
      ? access?.venues.some(v => v.id === venue.id && v.assignmentVersion === venue.assignmentVersion && v.secretaryAccountId)
      : assignments.data?.items.some(e => e.eventId === eventId && e.venues.some(v => v.id === venue.id));
    if (!assigned) return null;
  }
  async function submit() {
    if (status !== 'idle') return;
    setStatus('pending');
    setError('');
    try {
      await api.post(`/v1/me/secretary-events/${eventId}/venues/${venue.id}/replacement`, {
        assignmentVersion: venue.assignmentVersion,
      } satisfies ApiSchemas['SecretaryReplacementDto']);
      setStatus('sent');
    } catch (reason) {
      setError(reason instanceof ApiRequestError ? reason.message : 'Не удалось отправить запрос. Повторите попытку.');
      setStatus('idle');
    }
  }
  if (status === 'sent') return <p role="status">Замена запрошена. До передачи ковра управление остаётся у вас.</p>;
  return <div className="space-y-2 text-sm">
    <button type="button" className={buttonClass} disabled={status === 'pending'} onClick={() => void submit()}>
      Запросить замену
    </button>
    {error && <p role="alert" className="text-studio-red">{error}</p>}
  </div>;
}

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
    className="studio-venue-card min-w-0 rounded-xl border border-studio-control bg-studio-panel p-3 text-left">
    <span className="block text-sm font-semibold">{venueLabel(venue)}</span>
    <span className="mt-1 flex items-center justify-between gap-2 text-sm tabular-nums">
      <span className={live ? 'font-semibold text-studio-success' : 'text-studio-muted'}>
        {live ? 'Идёт' : !bout && venue.bouts.length ? 'Завершён' : 'Ожидает'}
      </span>
      {live && <b>{score(bout)}</b>}
    </span>
    <span className="mt-1 block text-xs text-studio-label">
      {bout ? `${boutNumber(venue, bout)} · ${pair(bout)}` : 'Нет схваток в очереди'}
    </span>
    <span className="block text-xs text-studio-muted">{sourceLabel(venue) ?? operator ?? 'Вы ведёте'}</span>
    <span className="block text-xs text-studio-muted">
      {venue.video === 'live' ? 'Эфир идёт' : venue.video === 'offline' ? 'Эфир выключен' : 'Без видео'}
    </span>
    <span className={`mt-1 block text-xs font-medium ${selected ? 'text-studio-warning' : 'text-studio-muted'}`}>
      {selected ? '✓ Выбран' : 'Выбрать'}
    </span>
  </button>;
}

function PairHeader({ venue, bout, status, warning }: Pick<Props, 'status' | 'warning'> & {
  venue: Venue; bout: Bout;
}) {
  const live = bout.status === 'live';
  return <header className="studio-pair">
    <div className="studio-pair-heading">
      <h2>Схватка {boutNumber(venue, bout)}
        {bout.weightClass && ` · ${bout.weightClass}`}
      </h2>
      <span className="studio-meta studio-desk-connection" data-warning={warning}>{status}</span>
    </div>
    <div role="group" aria-label="Участники схватки" className="studio-desk-corners">
      {corners.map(corner => {
        const points = bout[`${corner}Score`];
        return <div key={corner} className="studio-desk-corner" data-corner={corner}>
          <div className="studio-meta">
            <span>{cornerLabel[corner]}</span>
            {live && bout.leader === corner && <span>Лидер</span>}
          </div>
          {bout[`${corner}LastName`] && <p>{athlete(bout, corner)}</p>}
          {live && <>
            <b aria-live="polite" aria-atomic="true" style={{ '--digits': String(points).length } as CSSProperties}>
              <span className="sr-only">{cornerLabel[corner]} угол </span>
              <span key={points}>{points}</span>
            </b>
            <div className="studio-warnings">
              <span>Предупреждения</span>
              <span aria-hidden="true">Предупр.</span>
              <strong>{bout[`${corner}Warnings`] ?? 0}</strong>
            </div>
          </>}
        </div>;
      })}
    </div>
  </header>;
}

function SelectedVenue({ venue, board, access, blocked, warning, status, send }: Props & { venue: Venue }) {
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
  return <div className="studio-desk-selected">
    <div className="studio-desk-console">
      {!venue.bouts.length && !showQuick && <p className="text-sm text-studio-muted">На ковре нет схваток.</p>}
      {showQuick ? <QuickBoutForm key={lastQuickId} venue={venue} blocked={blocked} send={send}
        cancel={waiting.length ? () => setOutsideQueue(false) : undefined} /> : bout && <>
        <PairHeader venue={venue} bout={bout} warning={warning} status={status} />
        {canWrite && ready && <fieldset key={bout.id} className="studio-live-controls" disabled={warning}
          aria-disabled={blocked} aria-busy={blocked && !warning}
          onClickCapture={event => {
            // На время сохранения блокируем повтор, не сбрасывая фокус кнопки.
            if (blocked) { event.preventDefault(); event.stopPropagation(); }
          }}>
          {live
            ? <LiveControls blocked={blocked} venue={venue} bout={bout} points={board.points} onAction={onAction} />
            : <button type="button" className={`${primaryClass} min-h-12 w-full`} onClick={() => onAction({ kind: 'start' })}>
              Начать схватку
            </button>}
          <Fragment key={bout.revision}>
            {live && bout.quickStart && <QuickBoutForm venue={venue} bout={bout} blocked={blocked} send={send} />}
            <BoutResultForm blocked={blocked} venue={venue} bout={bout}
              technicalDifference={board.technicalDifference} onAction={onAction} />
          </Fragment>
        </fieldset>}
        {!ready && <p className="text-sm text-studio-warning">Для старта нужны оба участника.</p>}
        {canWrite && !live && <button type="button" className={`${buttonClass} min-h-12 w-full`}
          disabled={blocked} onClick={() => setOutsideQueue(true)}>Быстрый старт вне очереди</button>}
      </>}
      {!venue.canWrite && board.status === 'live' && <p className="text-sm text-studio-muted">
        {sourceLabel(venue) ? <>
          На ковре выбран другой источник счёта · {sourceLabel(venue)}.{' '}
          {board.organizer && <Link className="underline" href={`${organizerUrl(board.id)}?step=4`}>Настроить источник</Link>}
        </> : <>Ковёр ведёт другой секретарь.{board.canAssignSecretaries && ' Для смены ответственного откройте «Доступ».'}</>}
      </p>}
    </div>
    <aside className="studio-desk-log">
      {canWrite && live && <RequestReplacement board={board} access={access} venue={venue} />}
      {live && <BoutHistory eventId={board.id} venue={venue} bout={bout} />}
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
    </aside>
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
  const target = useRef<HTMLDivElement>(null);
  const moveToDesk = useRef(false);
  useEffect(() => {
    if (!moveToDesk.current) return;
    moveToDesk.current = false;
    target.current?.focus({ preventScroll: true });
    target.current?.scrollIntoView({ block: 'start' });
  }, [selected?.id]);
  if (!board.isPublished && !board.organizer) return <p>Пульт откроется после публикации турнира.</p>;
  if (!venues.length) return board.organizer
    ? <Link className={buttonClass} href={`${organizerUrl(board.id)}?step=2`}>Добавить ковры в мастере</Link>
    : <p>Нет доступных ковров.</p>;
  return <>
    {(venues.length > 1 || !selected) && <div role="group" id="desk-venues" className="studio-desk-mats" aria-label="Ковры турнира">
      {venues.map(venue => {
        const owner = access?.venues.find(item => item.id === venue.id && item.assignmentVersion === venue.assignmentVersion);
        const operator = owner?.secretaryName ?? (venue.canWrite ? 'Организатор' : 'Секретарь');
        return <VenueCard key={venue.id} venue={venue} selected={selected === venue} select={() => {
          if (selected === venue) target.current?.scrollIntoView({ block: 'start' });
          else {
            moveToDesk.current = true;
            setSelectedId(venue.id);
          }
        }}
          operator={board.organizer ? operator : undefined} />;
      })}
    </div>}
    {selected
      ? <div ref={target} tabIndex={-1} className="studio-desk-station">
        <div className="studio-desk-mat-info">
          <strong>{venueLabel(selected)}</strong>
          {venues.length > 1 && <a href="#desk-venues">Сменить ковёр ↑</a>}
          <span>{selected.video === 'live' ? 'Эфир идёт' : selected.video === 'offline' ? 'Эфир выключен' : 'Без видео'}</span>
        </div>
        <SelectedVenue key={`${selected.id}:${selected.assignmentVersion}`} venue={selected} {...props} />
      </div>
      : <p className="py-2 text-sm text-studio-label">Выберите ковёр для работы.</p>}
  </>;
}
