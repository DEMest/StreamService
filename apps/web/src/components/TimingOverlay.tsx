'use client';

import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { flag } from '@/lib/catalog';
import { VICTORY_METHOD_LABELS } from '@/lib/scoreboard';
import {
  clockText, latestTiming, periodText, playbackPosition, STALE_MS, timingAt,
  type OverlayStyle, type Timeline, type Timing,
} from '@/lib/timing';
import type { MatPlayerHandle } from './MatPlayer';
import { ExternalScoreboard, templateAllowed, templateFrame } from './ExternalScoreboard';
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
  const [time, setTime] = useState<number>();
  const view = useRef({ player, offsetMs: timeline.offsetMs, onPosition });
  view.current = { player, offsetMs: timeline.offsetMs, onPosition };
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
        // Пока canvas держит последний кадр при буферизации, оставляем его табло.
        if (!last || !video?.readyState || video.seeking) setTime(undefined);
        return;
      }
      last = playbackPosition(frame, Date.now() + view.current.offsetMs, delayMs, last);
      setTime(last.at);
      view.current.onPosition?.(last.at);
    };
    sync();
    const timer = setInterval(sync, 200);
    return () => clearInterval(timer);
  }, [enabled, delayMs, source]);
  // Длинная пауза может пережить всё окно истории. Сохраняем один показанный
  // снимок только для того же кадра, без переноса через перемотку или сброс.
  const held = useRef<{ time: number; point: Timing }>();
  const selected = enabled && time != null ? timingAt(timeline, time) : undefined;
  useEffect(() => {
    if (selected && time != null) held.current = { time, point: selected };
    else if (!enabled || time == null) held.current = undefined;
  }, [selected, enabled, time]);
  if (!enabled || time == null) return null;
  const point = selected ?? (held.current?.time === time && held.current.point.venueId === source &&
    timeline.history[0]?.at > time ? held.current.point : undefined);
  if (!point || (boutId && point.boutId !== boutId)) return null;

  const settings = timeline.settings;
  return <BroadcastBoard point={point} time={time} venueName={venueName || settings?.name}
    design={settings?.overlayStyle} logo={settings?.logoUrl} background={settings?.backgroundUrl} bottom={bottom} />;
}

export const standardStyle: OverlayStyle = {
  position: 'top-left', scale: 100, panelColor: '#101725', redColor: '#b40e31', blueColor: '#094fae', caption: '',
};

function foreground(color: string) {
  const [red, green, blue] = [1, 3, 5].map(i => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  });
  return .2126 * red + .7152 * green + .0722 * blue > .179 ? '#101010' : '#fff';
}

export function BroadcastBoard({ point, time, venueName, design, logo, background, bottom, onStatus }: {
  point: Timing; time: number; venueName?: string | null; design?: OverlayStyle | null;
  logo?: string; background?: string; bottom?: boolean; onStatus?: (state: 'ready' | 'fallback') => void;
}) {
  const style = design ?? standardStyle;
  const venue = venueName || `Ковёр ${point.venueNumber}`;
  const position = design?.position ?? (bottom ? 'bottom-left' : 'top-left');
  const template = style.templateUrl;
  const panelText = foreground(style.panelColor);
  const variables = {
    '--scale': style.scale / 100, '--red': style.redColor, '--blue': style.blueColor, '--panel': style.panelColor,
    '--red-text': foreground(style.redColor), '--blue-text': foreground(style.blueColor), '--panel-text': panelText,
    '--pause': panelText === '#fff' ? '#ffe15a' : '#591c00',
    backgroundImage: design && background
      ? `linear-gradient(${style.panelColor}bf, ${style.panelColor}bf), url("${background}")` : undefined,
  } as CSSProperties;
  const method = point.victoryMethod;
  const caption = method && VICTORY_METHOD_LABELS[method];
  const delayed = time - point.at >= STALE_MS;
  const board = <>
    <div className={styles.strip}>
      {design && logo && <img alt="" className={styles.logo} src={logo} />}
      <span>{[style.caption, venue, point.number != null && `№${point.number}`,
        point.discipline, point.weightClass, point.stage].filter(Boolean).join(' · ')}</span>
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
  </>;
  return <div className={styles.area} data-board-position={position}>
    <div style={variables} className={styles.board} aria-label={`Счёт на видео ${point.redScore} : ${point.blueScore}`}>
      {template && templateAllowed(template)
        ? <ExternalScoreboard key={`${template}:${point.boutId}`} url={template} frame={templateFrame(point, time, venue, style.caption)}
          onStatus={onStatus}>{board}</ExternalScoreboard>
        : board}
    </div>
  </div>;
}
