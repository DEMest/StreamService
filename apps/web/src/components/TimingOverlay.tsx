'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { flag } from '@/lib/catalog';
import { VICTORY_METHOD_LABELS } from '@/lib/scoreboard';
import {
  clockText, latestTiming, periodText, playbackPosition, STALE_MS, timingAt,
  type Timeline, type Timing,
} from '@/lib/timing';
import type { MatPlayerHandle } from './MatPlayer';
import styles from './TimingOverlay.module.css';

export function Country({ code }: { code?: string }) {
  return code ? <span className="whitespace-nowrap">{flag(code)} {code}</span> : null;
}

export function OfficialsClock({ timeline, boutId }: { timeline?: Timeline; boutId: string }) {
  const point = latestTiming(timeline, boutId);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!point) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [point]);
  if (!point || !timeline) return null;
  const at = now + timeline.offsetMs;
  const stale = at - point.at >= STALE_MS;
  return (
    <span className="inline-flex flex-wrap items-baseline justify-center gap-x-2 tabular-nums">
      <span className="text-sm">{periodText(point)}</span>
      <time aria-label="Судейское время" className="font-bold">{clockText(point, at)}</time>
      {stale ? <span role="status" className="text-sm">Обновления задерживаются</span>
        : point.clock && !point.clock.running && !point.winner && <span className="text-xs">Пауза</span>}
    </span>
  );
}

function Corner({ point, side }: { point: Timing; side: 'red' | 'blue' }) {
  const warnings = point[`${side}Warnings`];
  const activity = point[`${side}Activity`];
  const injury = point[`${side}Injury`];
  const name = point[`${side}LastName`] || (side === 'red' ? 'Красный' : 'Синий');
  return <div className={styles.corner} data-side={side}>
    <Country code={point[`${side}Country`]} />
    <span className={styles.name}>{name}</span>
    {injury && <span title="Медицинская пауза">✚ {injury}</span>}
    {activity && <span title="Активность">А {activity}</span>}
    {point[`${side}Challenge`] && <span title="Челлендж">Ч</span>}
    {warnings > 0 && <span className={styles.warning} aria-label={`Предупреждения ${warnings}`}>{warnings}</span>}
    {point.winner === side ? <span title="Победитель">✓</span>
      : !point.winner && point.advantage === side && <span className={styles.advantage} title="Преимущество">◆</span>}
    <strong>{point[`${side}Score`]}</strong>
  </div>;
}

export function TimingOverlay({ timeline, player, bottom = false, boutId, onPosition, venueName }: {
  timeline: Timeline;
  player: RefObject<MatPlayerHandle>;
  bottom?: boolean;
  boutId?: string;
  venueName?: string | null;
  onPosition?: (at: number) => void;
}) {
  const [hidden, setHidden] = useState(false);
  const [time, setTime] = useState<number>();
  const view = useRef({ player, offsetMs: timeline.offsetMs });
  view.current = { player, offsetMs: timeline.offsetMs };
  const current = latestTiming(timeline, boutId);
  const delayMs = current?.delayMs;
  const enabled = current?.overlay;
  const source = current?.venueId;
  useEffect(() => {
    if (!enabled || delayMs == null) return;
    let active: HTMLVideoElement | null | undefined;
    let last: ReturnType<typeof playbackPosition> | undefined;
    const sync = () => {
      const handle = view.current.player.current;
      const video = handle?.getVideoElement();
      if (video !== active) last = undefined;
      active = video;
      const frame = handle?.getFrameTime();
      if (!frame) {
        setTime(undefined);
        return;
      }
      last = playbackPosition(frame, Date.now() + view.current.offsetMs, delayMs, last);
      setTime(last.at);
      onPosition?.(last.at);
    };
    sync();
    const timer = setInterval(sync, 200);
    return () => clearInterval(timer);
  }, [enabled, delayMs, source, onPosition]);
  if (!enabled || time == null) return null;
  const point = timingAt(timeline, time);
  if (!point || (boutId && point.boutId !== boutId)) return null;

  const label = hidden ? 'Показать счёт поверх видео' : 'Скрыть счёт с видео';
  const method = point.victoryMethod;
  const caption = method && VICTORY_METHOD_LABELS[method];
  const delayed = time - point.at >= STALE_MS;
  return (
    <div className={styles.area} data-bottom={bottom || undefined}>
      <button type="button" className={styles.toggle} aria-label={label} title={label}
        onClick={event => { event.stopPropagation(); setHidden(value => !value); }}>
        {hidden ? 'Счёт' : '×'}
      </button>
      {!hidden && <div className={styles.board} aria-label={`Счёт на видео ${point.redScore} : ${point.blueScore}`}>
        <div className={styles.strip}>
          {[venueName || `Ковёр ${point.venueNumber}`, point.number != null && `№${point.number}`,
            point.discipline, point.weightClass, point.stage].filter(Boolean).join(' · ')}
        </div>
        <div className={styles.layout}>
          <div className="min-w-0">
            <Corner point={point} side="red" />
            <Corner point={point} side="blue" />
          </div>
          <div className={styles.clock} data-stopped={!point.clock?.running || undefined}>
            <span>{point.winner ? 'Итог' : periodText(point)}</span>
            <time>{clockText(point, time)}</time>
          </div>
        </div>
        {point.winner
          ? <div className={styles.strip}>Победитель · {point[`${point.winner}LastName`] || (point.winner === 'red' ? 'Красный' : 'Синий')}{caption && ` · ${caption}`}</div>
          : delayed && <div className={styles.strip}>Обновления задерживаются</div>}
      </div>}
    </div>
  );
}
