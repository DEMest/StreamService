'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { ArrowsClockwise, Play } from '@phosphor-icons/react';
import { useSwipeTurn } from '@/hooks/useSwipeTurn';
import { useBoutSection } from '@/hooks/useBoutCards';
import { ApiRequestError, type ApiSchemas } from '@/lib/api';
import { eventPath, stageLabel, uniqueItems } from '@/lib/catalog';
import { rememberReplay } from '@/lib/replay-navigation';
import { AthleteAvatar } from './AthleteFace';
import { BoutLike } from './BoutLike';
import { BoutReplayInfo, replayCorner } from './BoutReplayInfo';
import { boutScoreText } from './BoutResult';
import { MoreResults } from './catalog/CatalogStates';
import styles from './BoutReplays.module.css';

type Bout = ApiSchemas['BoutCardDto'];
type RecordedBout = Bout & { recording: NonNullable<Bout['recording']> };
type Venue = Pick<ApiSchemas['EventVenueDto'], 'number' | 'name'>;
type Props = {
  eventId: string;
  venues?: Venue[];
  from: 'multiview' | 'recordings';
};

function ReplayCard({ bout, eventId, venues, from }: Props & { bout: RecordedBout }) {
  const [failedPreview, setFailedPreview] = useState<string>();
  const [turns, setTurns] = useState(0);
  const back = turns % 2 !== 0;
  const infoId = useId();
  const swipe = useSwipeTurn(dx => setTurns(value => value + dx));
  const { previewUrl, partial } = bout.recording;
  const path = eventPath(eventId);
  const corners = { red: replayCorner(bout, 'red'), blue: replayCorner(bout, 'blue') };
  const score = boutScoreText(bout);
  const venue = venues?.find(v => v.number === bout.venueNumber)?.name || `Ковёр ${bout.venueNumber}`;
  const meta = [stageLabel(bout.stage, true), venue].filter(Boolean).join(' · ');
  const status = partial ? 'Запись до обрыва' : 'Запись';

  return <article className={styles.card}>
    <Link prefetch={false} href={`${path}?boutId=${encodeURIComponent(bout.id)}&from=${from}`}
      className={styles.open} onClick={rememberReplay}
      {...swipe}
      aria-describedby={back ? infoId : undefined}
      aria-label={`${status} · ${corners.red.name} · ${score} · ${corners.blue.name} · ${meta}`}>
      <span className={styles.turn} style={{ transform: `perspective(900px) rotateY(${turns * 180}deg)` }}>
        <span className={styles.cover} aria-hidden={back}>
          {previewUrl && previewUrl !== failedPreview && (
            <img src={previewUrl} loading="lazy" decoding="async" alt="" onError={() => setFailedPreview(previewUrl)} />
          )}
          <span className={styles.play}><Play weight="fill" aria-hidden /></span>
          {partial && <span className={styles.badge}>{status}</span>}
        </span>
        <BoutReplayInfo bout={bout} preview={{ id: infoId, hidden: !back }} />
      </span>
    </Link>
    <button type="button" className={styles.flip} aria-expanded={back} aria-controls={infoId}
      aria-label={`${back ? 'К превью' : 'Перевернуть карточку'} · ${corners.red.name} — ${corners.blue.name}`}
      aria-describedby={back ? infoId : undefined}
      onClick={() => setTurns(value => value + (back ? -1 : 1))}>
      <span><ArrowsClockwise weight="bold" aria-hidden /><span>{back ? 'К превью' : 'Перевернуть'}</span></span>
    </button>
    <div className={styles.pair}>
      {(['red', 'blue'] as const).map(side => {
        const { athlete, name } = corners[side];
        const avatar = <AthleteAvatar athlete={athlete} className={styles.avatar} />;
        return <div key={side} className={styles.corner} data-side={side}>
          {athlete ? <Link prefetch={false} scroll={false} rel="nofollow"
            href={`${path}/athletes/${encodeURIComponent(athlete.id)}`}
            aria-label={`Профиль спортсмена ${name}`}>{avatar}</Link> : avatar}
          <span className={styles.name}>{name}</span>
        </div>;
      })}
      <strong className={styles.score}>{score}</strong>
    </div>
    <div className={styles.meta}>{meta}</div>
    {from === 'recordings' && <div className={styles.like}><BoutLike eventId={eventId} bout={bout} active /></div>}
  </article>;
}

export function ReplayGrid({ bouts, ...props }: Props & { bouts: Bout[] }) {
  const clips = bouts.filter((bout): bout is RecordedBout => bout.status === 'finished' && !!bout.recording?.hlsUrl);
  if (!clips.length) return <p role="status">Здесь появятся записи завершённых схваток турнира.</p>;
  return <div className={styles.grid}>
    {clips.map(bout => <ReplayCard key={bout.id} {...props} bout={bout} />)}
  </div>;
}

export function BoutReplays(props: Props) {
  const feed = useBoutSection(props.eventId, 'recordings', { live: true, limit: 12 });
  const bouts = uniqueItems(feed.data?.pages);
  const changed = feed.error instanceof ApiRequestError && feed.error.code === 'BOUT_FEED_CHANGED';
  if (feed.error instanceof ApiRequestError && feed.error.status === 404) return null;
  return <section className={styles.replays} data-bout-replays aria-label="Записи схваток">
    <h2>Записи схваток</h2>
    {feed.isPending ? <p role="status">Загружаем записи…</p> : feed.isError && !feed.isFetchNextPageError
      ? <p role="status">Не удалось обновить записи. <button className="catalog-link" type="button"
        onClick={() => void feed.refetch()}>Повторить</button></p>
      : null}
    {(feed.isSuccess || !!bouts.length) && <ReplayGrid {...props} bouts={bouts} />}
    {changed ? <button className="catalog-link" type="button" onClick={() => void feed.refetch()}>
      Появились новые записи. Обновить список
    </button> : feed.hasNextPage && <MoreResults pending={feed.isFetchingNextPage} failed={feed.isFetchNextPageError}
      next={() => void feed.fetchNextPage()} />}
  </section>;
}
