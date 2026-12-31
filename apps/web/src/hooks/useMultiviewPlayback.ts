'use client';

import { createRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { MatPlayerHandle } from '@/components/MatPlayer';
import { usePlayback } from '@/components/PlayerControls';

function source() {
  return { player: createRef<MatPlayerHandle>(), start: 0, end: 0, video: null as HTMLVideoElement | null };
}

export function useMultiviewPlayback(
  sources: string[], lead: string | undefined, full: boolean, compact: boolean, switching: boolean,
) {
  // При смене камеры два видео ненадолго занимают одну и ту же плитку.
  const single = switching || sources.length === 1;
  const playback = usePlayback(sources.length ? 'live' : undefined, full, compact, 0, single ? lead : null);
  const delay = useRef(0);
  const pausedAt = useRef<number>();
  const currentDelay = () => delay.current +
    (pausedAt.current == null ? 0 : (performance.now() - pausedAt.current) / 1000);
  const previous = useRef(new Map<string, ReturnType<typeof source>>());
  // Счёт, порядок ковров и выбранная четверть меняются чаще, чем сами потоки.
  const channels = new Map(sources.map(url => [url, previous.current.get(url) ?? source()]));
  useEffect(() => {
    previous.current = channels;
    if (!channels.size) {
      delay.current = 0;
      pausedAt.current = undefined;
    }
  }, [channels]);
  const active = lead ? channels.get(lead) : undefined;
  const primary = () => active?.player.current;

  useImperativeHandle(playback.player, () => ({
    pause() {
      pausedAt.current = performance.now();
      channels.forEach(channel => channel.player.current?.pause());
    },
    play() {
      delay.current = currentDelay();
      pausedAt.current = undefined;
      channels.forEach(channel => channel.player.current?.play());
    },
    seekToLive() {
      delay.current = 0;
      if (pausedAt.current != null) pausedAt.current = performance.now();
      channels.forEach(channel => channel.player.current?.seekToLive());
    },
    seekTo(position: number) {
      if (!active) return;
      // Отсчёт времени у независимо запущенных каналов разный. Совмещаем их
      // по отступу от эфира и не выходим за начало доступного окна каждого.
      delay.current = Math.max(0, active.end - position);
      if (pausedAt.current != null) pausedAt.current = performance.now();
      channels.forEach(channel => {
        if (channel.end <= channel.start) return;
        channel.player.current?.seekTo(Math.max(channel.start, channel.end - delay.current));
      });
    },
    getVideoElement: () => primary()?.getVideoElement() ?? null,
    getFrameTime: () => primary()?.getFrameTime() ?? null,
    getQualityLevels: () => single ? primary()?.getQualityLevels() ?? [] : [],
    getCurrentQuality: () => primary()?.getCurrentQuality() ?? -1,
    setQualityLevel: index => { if (single) primary()?.setQualityLevel(index); },
  }));

  function controlsFor(url: string) {
    const channel = channels.get(url)!;
    return {
      playerRef: channel.player,
      playback: {
        paused: playback.paused,
        gridTile: !single,
        // С третьего ряда сетки достаточно 240p. Общий кадр четырёх ковров остаётся одним видео.
        maxAutoHeight: single ? 1080 : sources.length <= 6 ? 480 : 240,
        onQualityChange: single && channel === active ? playback.media.onQualityChange : undefined,
        onTimeUpdate(position: number, end: number, live: boolean, start: number) {
          const video = channel.player.current?.getVideoElement();
          const joining = video && channel.video !== video && end > start;
          channel.start = start;
          channel.end = end;
          if (joining) {
            channel.video = video;
            const offset = currentDelay();
            if (offset > 0) {
              position = Math.max(start, end - offset);
              channel.player.current?.seekTo(position);
            }
          }
          if (channel === active) playback.media.onTimeUpdate(position, end, live, start);
        },
      },
    };
  }
  return { playback, controlsFor };
}
