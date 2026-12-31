'use client';

import { useStudioConfirm } from '../StudioConfirm';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import { clockText, periodText, STALE_MS } from '@/lib/timing';
import { basicDeskUrl } from '../secretary/secretary';
import { BoardOffer } from '../secretary/BoardOffer';
import { channelName } from '../channel';
import { OverlayEditor, withGraphics, type OverlayDraft } from './OverlayEditor';
import { templateAllowed } from '../../ExternalScoreboard';
import { buttonClass, ErrorMessage, Field, inputClass, panelClass, primaryClass, studioEventsUrl } from './StudioFields';

type Tournament = ApiSchemas['StudioTournamentDto'];
type Stream = { id: string; name: string; slug: string; isLive: boolean; isPublic: boolean };
type Preview = ApiSchemas['PreviewDto'];
type Venue = ApiSchemas['StudioBridgeVenueDto'];
type Status = ApiSchemas['BridgeStatusDto'];
type PairCode = ApiSchemas['BridgeCodeDto'];
const sources = {
  legacy: 'По настройкам турнира',
  manual: 'Ручной ввод',
  secretary: 'Секретарь Liga Live',
  uww: 'UWW Arena / UWWTiming',
};
const release = 'https://github.com/DEMest/StreamService/releases/download/bridge/liga-live-bridge-';

function MatPreview({ preview, now, online }: { preview: Preview; now: number; online: boolean }) {
  const stale = !online || now - preview.at > STALE_MS;
  return <div className="space-y-2 rounded-lg bg-studio-inset px-3 py-3 tabular-nums">
    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm text-studio-label">
      <span>Схватка № {preview.number ?? preview.fightId}</span>
      <span>{periodText(preview)} · <strong>{clockText(preview, now)}</strong></span>
    </div>
    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 font-semibold">
      <span className="min-w-0 break-words text-studio-red">{preview.redLastName || 'Красный'}</span>
      <span className="text-2xl text-studio-title">{preview.redScore} : {preview.blueScore}</span>
      <span className="min-w-0 break-words text-right text-studio-blue">{preview.blueLastName || 'Синий'}</span>
    </div>
    <p className={`text-xs ${stale ? 'text-studio-warning' : 'text-studio-muted'}`}>
      {stale ? 'Данные задерживаются' : 'Табло на связи'} · {new Date(preview.at).toLocaleTimeString('ru-RU')}
    </p>
  </div>;
}

function MatSettings({ venue, status, now, online, event, stream, save, busy }: {
  venue: Venue; status: Status; now: number; online: boolean; event: Tournament; stream?: Stream;
  save: (input: ApiSchemas['MappingDto'] | FormData) => Promise<void>; busy: boolean;
}) {
  const confirm = useStudioConfirm();
  const [mat, setMat] = useState(venue.matId ?? '');
  const [source, setSource] = useState(venue.source);
  const [delay, setDelay] = useState(String(venue.delayMs / 1000));
  const [overlay, setOverlay] = useState(venue.overlay);
  const [open, setOpen] = useState(!venue.matId);
  const [draft, setDraft] = useState<OverlayDraft>();
  const invalidTemplate = overlay && draft?.mode === 'external' && !templateAllowed(draft.style.templateUrl ?? '');
  const [error, setError] = useState<unknown>();
  const video = event.venues.find(v => v.id === venue.id);
  const delayMs = Math.round(Number(delay) * 1000);
  const changed = mat !== (venue.matId ?? '') || source !== venue.source || delayMs !== venue.delayMs ||
    overlay !== venue.overlay || (overlay && !!draft);
  const publishing = source === 'uww' && (source !== venue.source || mat !== venue.matId);
  const canPublish = online && !event.endedAt && status.importVersion > 0 && !!venue.preview &&
    now - venue.preview.at <= STALE_MS && !venue.error && !!mat && mat === venue.matId;
  const matLabel = status.mats.find(m => m.id === venue.matId)?.name ?? venue.matId;
  const label = venue.name || `Ковёр ${venue.number}`;

  async function submit() {
    if (!changed || invalidTemplate || busy || (publishing && !canPublish)) return;
    if (publishing && !await confirm(`Публиковать счёт с табло «${label}»? Ввод вручную и через секретаря будет заблокирован.`)) return;
    if (venue.source === 'uww' && source !== 'uww' &&
      !await confirm(`Отключить публикацию UWWTiming на ковре «${label}»? Последний подтверждённый счёт сохранится.`)) return;
    setError(null);
    try {
      await save(withGraphics({
        venueId: venue.id, assignmentVersion: venue.assignmentVersion, matId: mat || null, source, delayMs, overlay,
      }, draft));
    } catch (reason) {
      setError(reason);
    }
  }

  return <article className={`${panelClass} min-w-0 space-y-3`}>
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold text-studio-title">{label}</h3>
        <span className={`text-sm font-medium ${venue.source === 'uww' ? 'text-studio-success' : 'text-studio-muted'}`}>
          {venue.source === 'uww' ? 'Публикация включена' : sources[venue.source]}
        </span>
      </div>
      <p className="text-sm text-studio-muted">{video?.streamId
        ? [stream ? channelName(stream) : 'Поток', video.quad && `четверть ${video.quad}`,
          stream && !stream.isPublic && 'закрытый', stream?.isLive && 'в эфире'].filter(Boolean).join(' · ')
        : 'Без видео'}</p>
    </div>
    {venue.matId && venue.source !== 'uww' && <p className="text-sm text-studio-warning">Предпросмотр · входящий счёт скрыт от зрителей</p>}
    {venue.preview && venue.matId
      ? <MatPreview preview={venue.preview} now={now} online={online} />
      : <p className="rounded-lg bg-studio-inset p-3 text-sm text-studio-muted">
        {venue.matId ? 'Ожидание данных с табло' : 'Ковёр Arena не выбран'}
      </p>}
    {venue.error && <p role="alert" className="text-sm text-studio-red">{venue.error}</p>}
    {venue.source === 'manual' && <Link className="inline-block text-sm text-studio-label underline" prefetch={false}
      href={`${basicDeskUrl(event.id)}&venueId=${encodeURIComponent(venue.id)}`}>Открыть ручной ввод</Link>}
    <details open={open} onToggle={e => setOpen(e.currentTarget.open)} className="space-y-3">
      <summary className="cursor-pointer text-sm font-medium text-studio-label">
        Настроить табло{matLabel && ` · Arena ${matLabel}`}
        {venue.overlay ? ` · ${venue.overlayStyle?.templateUrl ? 'по ссылке' : venue.overlayStyle ? 'своё' : 'базовое'} · ${venue.delayMs / 1000} с` : ' · выключено'}
      </summary>
      <form aria-label={`Настройки · ${label}`} className="space-y-3"
        onSubmit={e => { e.preventDefault(); void submit(); }} onChange={() => setError(null)}>
        <Field label="Ковёр Arena"><select value={mat} className={inputClass} onChange={e => setMat(e.target.value)}
          disabled={!status.paired || venue.source === 'uww'}>
          <option value="">Не подключён</option>
          {mat && !status.mats.some(m => m.id === mat) && <option value={mat}>{mat}</option>}
          {status.mats.map(m => <option key={m.id} value={m.id}
            disabled={status.venues.some(v => v.id !== venue.id && v.matId === m.id)}>{m.name}</option>)}
        </select></Field>
        <Field label="Источник счёта"><select value={source} className={inputClass} onChange={e => setSource(e.target.value as Venue['source'])}>
          {Object.entries(sources).map(([id, name]) => <option key={id} value={id}
            disabled={(id === 'uww' && venue.source !== 'uww' && !canPublish) || (id === 'secretary' && !event.secretaryEnabled)}>
            {name}
          </option>)}
        </select></Field>
        {venue.source !== 'uww' && !canPublish && status.paired && <p className="text-xs text-studio-muted">
          Для публикации сохраните привязку, импортируйте расписание и проверьте табло.
        </p>}
        <label className="flex items-center gap-2 text-sm text-studio-label">
          <input type="checkbox" className="h-4 w-4" checked={overlay} onChange={e => setOverlay(e.target.checked)} />
          Накладывать табло на видео в Liga Live
        </label>
        {overlay && <>
          <Field label="Минимальная задержка счёта на видео, с"><input className={inputClass} type="number" min={0} max={90}
            step="0.001" required value={delay} onChange={e => setDelay(e.target.value)} /></Field>
          <p className="text-xs text-studio-muted">
            В эфире Liga Live синхронизирует счёт UWWTiming с кадром. Без меток времени учитывается и задержка плеера.
          </p>
          <OverlayEditor venue={venue} now={now} open={open} draft={draft} onChange={setDraft} />
        </>}
        <ErrorMessage error={error} />
        <button type="submit" className={publishing ? primaryClass : buttonClass}
          disabled={busy || !changed || invalidTemplate || (publishing && !canPublish)}>
          {publishing ? 'Включить публикацию'
            : venue.source === 'uww' && source !== 'uww' ? 'Отключить публикацию' : 'Сохранить настройки'}
        </button>
      </form>
    </details>
  </article>;
}

export function EventBridge({ event, refresh, editVenues, disabled }: {
  event: Tournament; refresh: () => Promise<unknown>; editVenues: () => void; disabled?: boolean;
}) {
  const path = `${studioEventsUrl}/${encodeURIComponent(event.id)}/bridge`;
  const confirm = useStudioConfirm();
  const [pair, setPair] = useState<PairCode>();
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState('');
  const query = useQuery({
    queryKey: ['studio-bridge', event.id],
    queryFn: ({ signal }) => api.get<Status>(path, { signal }),
    retry: false, gcTime: 0,
    refetchInterval: q => pair || q.state.data?.paired ? 2_000 : 15_000,
  });
  const streams = useQuery({
    queryKey: event.delegated ? ['studio-event-streams', event.id] : ['org-streams-list'],
    enabled: !!query.data && !query.data.subscriptionRequired,
    queryFn: () => api.get<Stream[]>(event.delegated ? `${studioEventsUrl}/${event.id}/streams` : '/v1/org/streams'),
  });
  const data = query.data;
  const online = !query.isError && !!data?.paired && !!data.lastSeen && now - data.lastSeen <= STALE_MS;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (pair && (data?.subscriptionRequired || data?.paired || now >= pair.expiresAt)) setPair(undefined);
  }, [pair, data?.subscriptionRequired, data?.paired, now]);
  // Расписание приходит отдельным запросом с площадки после подтверждения импорта.
  const imported = data?.imported;
  useEffect(() => {
    if (imported) void refresh();
  }, [imported, refresh]);

  async function command(action: 'code' | 'revoke' | 'import' | 'select' | 'venue', body = {}, message = '') {
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      if (action === 'code') setPair(await api.post<PairCode>(`${path}/code`, {}));
      else if (action === 'venue' && body instanceof FormData) await api.postForm(`${path}/venue/graphics`, body);
      else await api.post(`${path}/${action}`, body);
      if (action === 'revoke') setPair(undefined);
      await query.refetch();
      setNotice(message);
    } catch (reason) {
      if (action === 'venue') throw reason;
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (await confirm('Отозвать код и доступ Bridge? На всех коврах UWWTiming останется последний подтверждённый счёт и включится ручной ввод.')) {
      void command('revoke', {}, 'Прежний код и доступ отозваны.');
    }
  }

  return <section className="studio-bridge space-y-4">
    <h2 className="text-xl font-semibold text-studio-title">Интеграция с судейским оборудованием</h2>
    {query.isPending && <p role="status">{query.isPaused ? 'Ждём подключения к сети…' : 'Загружаем настройки…'}</p>}
    {query.isError && <p role="alert" className="text-sm text-studio-red">Не удалось обновить настройки. <button className="underline" onClick={() => void query.refetch()}>Повторить</button></p>}
    {data?.subscriptionRequired ? <>
      {!event.endedAt && <BoardOffer eventId={event.id} entry="integration" subscribed={false}
        delegated={event.delegated} busy={busy || disabled} />}
      <div className="flex flex-wrap gap-2">
        <Link prefetch={false} href={basicDeskUrl(event.id)} className={buttonClass}>Базовое табло</Link>
        {data.canRevoke && <button type="button" className={buttonClass + ' studio-remove'}
          onClick={revoke} disabled={busy || disabled}>Отозвать доступ Bridge и вернуть ручной ввод</button>}
      </div>
      {notice && <p role="status">{notice}</p>}
      <ErrorMessage error={error} />
    </> : data && <fieldset className="min-w-0 space-y-4" disabled={busy || disabled}>
      <div className={`${panelClass} space-y-3 text-sm text-studio-label`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold text-studio-title">Liga Live Bridge</h3>
          <span className={online ? 'text-studio-success' : 'text-studio-muted'}>
            {online ? 'Компьютер на связи' : data.paired ? 'Связь прервана' : 'Нет подключения'}
            {data.lastSeen && ` · ${new Date(data.lastSeen).toLocaleTimeString('ru-RU')}`}
          </span>
        </div>
        {data.paired && <p className={online && data.arenaOnline ? 'text-studio-success' : 'text-studio-warning'}>
          {online && data.arenaOnline ? 'Arena на связи' : 'Нет связи с Arena. Проверьте подключение в Bridge.'}
          {data.arenaEventId && ` · ${data.events.find(e => e.id === data.arenaEventId)?.name ?? data.arenaEventId}`}
        </p>}
        <details className="space-y-3" open={!data.paired || !data.importVersion}>
          <summary className="cursor-pointer font-medium text-studio-title">Подключение и расписание</summary>
          <details open={!data.paired}>
            <summary className="cursor-pointer font-medium">Скачать Liga Live Bridge</summary>
            <p className="mt-2 text-studio-muted">На компьютере площадки распакуйте архив, запустите Bridge и введите код этого турнира.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <a className={buttonClass} href={release + 'win-x64.zip'}>Windows x64</a>
              <a className={buttonClass} href={release + 'mac-arm64.tar.gz'}>Mac · Apple Silicon</a>
              <a className={buttonClass} href={release + 'mac-x64.tar.gz'}>Mac · Intel</a>
            </div>
          </details>
          {pair && !data.paired && <p role="status" className="rounded-lg bg-studio-inset p-3">
            <strong className="mr-3 select-all font-mono text-lg tracking-widest">{pair.code}</strong>
            Код действует до {new Date(pair.expiresAt).toLocaleTimeString('ru-RU')}
          </p>}
          {!data.paired && <button type="button" className={primaryClass} onClick={() => void command('code')}>
            {pair ? 'Заменить код' : 'Создать одноразовый код'}
          </button>}
          <button type="button" className={buttonClass + ' studio-remove'} onClick={revoke}>
            {data.paired ? 'Отозвать доступ' : 'Отозвать прежний код и доступ'}
          </button>
          {data.paired && <>
            <Field label="Соревнование Arena"><select value={data.arenaEventId ?? ''} disabled={!online || !data.events.length}
              className={inputClass} onChange={async e => {
                const arenaEventId = e.target.value;
                if (!data.arenaEventId || await confirm('Сменить соревнование Arena? Проверьте привязки ковров перед публикацией.')) {
                  void command('select', { arenaEventId });
                }
              }}>
              <option value="" disabled>{data.events.length ? 'Выберите соревнование' : 'Ожидаем список соревнований'}</option>
              {data.arenaEventId && !data.events.some(e => e.id === data.arenaEventId) && <option value={data.arenaEventId}>{data.arenaEventId}</option>}
              {data.events.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select></Field>
            {data.arenaEventId && <div className="flex flex-wrap items-center gap-3">
              <button type="button" className={buttonClass} disabled={!online || !data.arenaOnline || !data.venues.some(v => v.matId)}
                onClick={() => void command('import', {}, 'Запрос отправлен на площадку. Проверьте расписание на вкладке «Схватки».')}>
                Импортировать расписание
              </button>
              <span>Ковров в Arena — {data.mats.length} · Схваток импортировано — {data.imported}</span>
            </div>}
          </>}
        </details>
        {notice && <p role="status" className="text-studio-success">{notice}</p>}
        <ErrorMessage error={error} />
        {!event.endedAt && <BoardOffer eventId={event.id} entry="integration" subscribed delegated={event.delegated} />}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-studio-title">Ковры и источники счёта</h3>
        <button type="button" className={buttonClass} onClick={editVenues}>
          {data.venues.length ? 'Настроить видеопотоки' : 'Добавить ковры'}
        </button>
      </div>
      {data.mats.length > 0 && !data.venues.length && <p className="text-sm text-studio-label">
        Ковры Arena · {data.mats.map(mat => mat.name).join(', ')}
      </p>}
      {!data.importVersion && <p className="text-sm text-studio-muted">
        Сначала сопоставьте ковры и проверьте красный и синий углы. Импорт изменит расписание турнира.
        Публикация счёта включается отдельно для каждого ковра.
      </p>}
      <div className="grid min-w-0 items-start gap-4 md:grid-cols-2">
        {data.venues.map(venue => <MatSettings key={`${venue.id}:${venue.assignmentVersion}`}
          venue={venue} status={data} now={now} online={online} event={event}
          stream={streams.data?.find(s => s.id === event.venues.find(v => v.id === venue.id)?.streamId)}
          save={input => command('venue', input, 'Настройки сохранены')} busy={busy} />)}
      </div>
    </fieldset>}
  </section>;
}
