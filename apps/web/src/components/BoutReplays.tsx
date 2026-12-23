'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUp, Play } from '@phosphor-icons/react';
import { usePlayerScreen } from '@/hooks/usePlayerScreen';
import { loadBoutCard, useBoutSection } from '@/hooks/useBoutCards';
import { ApiRequestError, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { venueViewMode } from '@/lib/bout-media';
import { uniqueItems } from '@/lib/catalog';
import { boutLastNames, boutScoreText } from './BoutResult';
import { MoreResults } from './catalog/CatalogStates';
import { useCatalogDesktop } from './catalog/useCatalog';
import MatPlayer from './MatPlayer';
import { PlayerControls, usePlayback } from './PlayerControls';
import styles from './BoutReplays.module.css';

type Bout = ApiSchemas['BoutCardDto'];
type Clip = Bout & { recording: NonNullable<Bout['recording']> };
type Venue = Pick<ApiSchemas['EventVenueDto'], 'number' | 'name'>;
const isClip = (bout: Bout): bout is Clip => bout.status === 'finished' && !!bout.recording?.hlsUrl;
const unavailable = (error: unknown) => error instanceof ApiRequestError && error.status === 404;
type Props = {
  eventId: string;
  venues?: Venue[];
  live: RefObject<HTMLElement>;
  selectedId?: string;
  onSelect: (id?: string) => void;
};

function names(bout: Bout) {
  const { red, blue } = boutLastNames(bout);
  return {
    red: [red, bout.redAthlete?.firstName].filter(Boolean).join(' ') || 'Красный угол',
    blue: [blue, bout.blueAthlete?.firstName].filter(Boolean).join(' ') || 'Синий угол',
  };
}

function ReplayPlayer({ clip, close }: { clip: Clip; close: () => void }) {
  const desktop = useCatalogDesktop(false);
  const screen = usePlayerScreen();
  const playback = usePlayback(clip.recording.hlsUrl, screen.full, !desktop);
  const wrapper = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const { red, blue } = names(clip);
  useEffect(() => {
    wrapper.current?.focus?.({ preventScroll: true });
    wrapper.current?.scrollIntoView?.({ block: 'center' });
  }, []);
  return <div ref={wrapper} tabIndex={-1} className={styles.selected}>
    <div className={styles.caption}>
      <strong>{red} · {boutScoreText(clip)} · {blue}</strong>
      <button type="button" className="catalog-outline" aria-label="Закрыть запись и вернуться в эфир"
        onClick={close}><ArrowUp aria-hidden />К эфиру</button>
    </div>
    <div ref={screen.frame} className={styles.player} data-player-full={screen.full || undefined}
      onMouseMove={playback.onMouseMove} onClick={!desktop ? playback.tap : undefined}>
      {failed ? <div role="alert">
        <p>Не удалось воспроизвести запись</p>
        <button type="button" className="catalog-outline" onClick={() => setFailed(false)}>Повторить</button>
      </div> : <>
        <MatPlayer {...playback.media} streamUrl={clip.recording.hlsUrl} isArchive
          viewMode={venueViewMode(clip.recording.quad)} onEnded={close} onPlaybackError={() => setFailed(true)} />
        {playback.buffering && <span className={styles.buffer} role="status">Загружаем запись…</span>}
        <PlayerControls playback={playback} toggleScreen={screen.toggle} />
      </>}
    </div>
  </div>;
}

function ReplayCard({ clip, mat, selected, play }: {
  clip: Clip; mat: string; selected: boolean; play: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const athletes = names(clip);
  const meta = [mat, clip.weightClass, clip.sequence != null && `№ ${clip.sequence}`].filter(Boolean).join(' · ');
  const status = clip.recording.partial ? 'Запись до обрыва' : 'Запись';
  return <button type="button" className={styles.card} aria-pressed={selected} onClick={play}
    aria-label={`${status} · ${athletes.red} · ${boutScoreText(clip)} · ${athletes.blue} · ${meta}`}>
    <span className={styles.cover}>
      {clip.recording.previewUrl && !failed
        ? <img src={clip.recording.previewUrl} loading="lazy" decoding="async" alt="" onError={() => setFailed(true)} />
        : <span className={styles.fallback} aria-hidden><span>{athletes.red[0]}</span><span>{athletes.blue[0]}</span></span>}
      <span className={styles.play}><Play weight="fill" aria-hidden /></span>
      {(selected || clip.recording.partial) && <span className={styles.badge}>
        {selected ? 'Сейчас смотрите' : status}
      </span>}
    </span>
    {(['red', 'blue'] as const).map(side => <span className={styles.row} key={side}
      data-side={side} data-winner={clip.winner === side || undefined}>
      <span>{athletes[side]}</span><b>{clip[side === 'red' ? 'redScore' : 'blueScore']}</b>
    </span>)}
    <span className={styles.meta}>{meta}</span>
  </button>;
}

export function BoutReplays({ eventId, venues, selectedId, onSelect, live }: Props) {
  const [mat, setMat] = useState('');
  const feed = useBoutSection(eventId, 'recordings', { mat, live: true, limit: 12 });
  const clips = uniqueItems(feed.data?.pages).filter(isClip);
  const visible = clips.find(clip => clip.id === selectedId);
  const missing = unavailable(feed.error);
  const changed = feed.error instanceof ApiRequestError && feed.error.code === 'BOUT_FEED_CHANGED';
  // Новая запись может вытеснить воспроизводимую за границу загруженных страниц.
  // Пока её нет в списке, проверяем доступ к ней в том же турнире отдельно.
  const offPage = !!selectedId && !visible && feed.hasNextPage && !missing;
  const pinned = useQuery({
    queryKey: ['public-bouts', eventId, 'replay', selectedId],
    queryFn: ({ signal }) => selectedId ? loadBoutCard(eventId, selectedId, signal) : null,
    enabled: offPage, initialData: visible, gcTime: 0, refetchInterval: 15_000, retry: retryRateLimitedRead,
  });
  const selected = visible ?? (offPage && !unavailable(pinned.error) && pinned.data && isClip(pinned.data)
    ? pinned.data : undefined);
  useEffect(() => () => onSelect(undefined), [onSelect]);
  useEffect(() => {
    if (selectedId && (!selected || missing)) onSelect(undefined);
  }, [selectedId, selected, missing, onSelect]);

  function backToLive() {
    onSelect(undefined);
    live.current?.scrollIntoView?.({ block: 'nearest' });
  }

  if (missing) return null;
  return <section className={styles.replays} data-bout-replays aria-label="Записи схваток">
    <div className={styles.heading}>
      <h2>Записи схваток</h2>
      {venues && venues.length > 1 && <select className="catalog-select" aria-label="Записи по ковру"
        value={mat} onChange={event => { onSelect(undefined); setMat(event.target.value); }}>
        <option value="">Все ковры</option>
        {venues.map(venue => <option key={venue.number} value={venue.number}>
          {venue.name || `Ковёр ${venue.number}`}
        </option>)}
      </select>}
    </div>
    {selected && <ReplayPlayer key={selected.recording.hlsUrl} clip={selected} close={backToLive} />}
    {feed.isPending ? <p role="status">Загружаем записи…</p> : feed.isError && !feed.isFetchNextPageError
      ? <p role="status">Не удалось обновить записи. <button className="catalog-link" type="button"
        onClick={() => void feed.refetch()}>Повторить</button></p>
      : !clips.length && <p role="status">{mat ? 'На этом ковре пока нет записей.'
        : 'Здесь появятся записи завершённых схваток турнира.'}</p>}
    {!!clips.length && <div className={styles.grid}>
      {clips.map(clip => <ReplayCard key={clip.id} clip={clip}
        mat={venues?.find(v => v.number === clip.venueNumber)?.name || `Ковёр ${clip.venueNumber}`}
        selected={selected?.id === clip.id} play={() => onSelect(selected?.id === clip.id ? undefined : clip.id)} />)}
    </div>}
    {changed ? <button className="catalog-link" type="button" onClick={() => void feed.refetch()}>
      Появились новые записи. Обновить список
    </button> : feed.hasNextPage && <MoreResults pending={feed.isFetchingNextPage} failed={feed.isFetchNextPageError}
      next={() => void feed.fetchNextPage()} />}
  </section>;
}
