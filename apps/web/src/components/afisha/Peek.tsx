'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import MatPlayer, { type MatPlayerHandle } from '@/components/MatPlayer';
import { fullName, type Live, type Recording } from './cards';
import { clamp } from './design';
import { useArchivePosition } from './progress';

interface Preview {
  hlsUrl: string;
  cameras: number;
}
interface Broadcast {
  id: string;
  recording?: { status: string };
  hlsUrl: string;
}
interface Watch {
  accessDenied?: boolean;
  streamIsPublic: boolean;
  isLive: boolean;
  feedMode: string;
}

function publicSource(hlsUrl: string, cameras: number): Preview {
  if (!hlsUrl || hlsUrl.includes('/private/')) throw Error('Предпросмотр недоступен');
  return { hlsUrl, cameras };
}

export async function previewSource(card: Live | Recording, signal: AbortSignal): Promise<Preview> {
  const { orgSlug, streamSlug } = card;
  const base =
    '/v1/public/orgs/' +
    encodeURIComponent(orgSlug) +
    (streamSlug ? '/streams/' + encodeURIComponent(streamSlug) : '');
  const watch = streamSlug ? await api.get<Watch>(base, { signal }) : null;
  if (watch && (watch.accessDenied || !watch.streamIsPublic)) throw Error('Закрытая трансляция');
  if (card.kind === 'live') {
    if (!watch?.isLive) throw Error('Эфир завершён');
    const stream = await api.get<{ hlsUrl: string; feedMode: string }>(base + '/stream', { signal });
    return publicSource(stream.hlsUrl, stream.feedMode === 'composite' ? 4 : 1);
  }
  // Используем только адрес готовой записи именно из ответа сервера. Не достраиваем
  // ссылку по slug и не используем параметры приватного просмотра с других страниц.
  const list = await api.get<Broadcast[]>(base + '/broadcasts', { signal });
  const item = list.find((b) => b.id === card.id && b.recording?.status === 'ready');
  if (!item?.hlsUrl) throw Error('Запись недоступна');
  return publicSource(item.hlsUrl, card.mats ?? (watch?.feedMode === 'composite' ? 4 : 1));
}

const modes = ['multicam', 'cam1', 'cam2', 'cam3', 'cam4'] as const;
export default function Peek({ card, fraction }: { card: Live | Recording; fraction: number }) {
  const player = useRef<MatPlayerHandle>(null);
  const [source, setSource] = useState<Preview>();
  const [failed, setFailed] = useState(false);
  const [firstFrame, setFirstFrame] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    previewSource(card, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setSource(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [card]);
  const cameras = source?.cameras ?? card.mats ?? 1;
  const camera = cameras === 1 ? 0 : clamp(Math.floor(fraction * cameras) + 1, 1, cameras);
  const seconds = card.kind === 'record' ? (card.seconds ?? 0) : 0;
  const start =
    card.kind === 'record' ? (card.seek ?? (seconds > 120 ? Math.min(600, Math.floor(seconds * 0.1)) : 0)) : 0;
  useArchivePosition(player, source?.hlsUrl ?? null, start);
  return (
    <div className="peek">
      <div className="film">
        {source && !failed && (
          <MatPlayer
            ref={player}
            streamUrl={source.hlsUrl}
            isArchive={card.kind === 'record'}
            paused={false}
            volume={0}
            viewMode={modes[camera]}
            onFirstFrame={() => setFirstFrame(true)}
            onPlaybackError={() => setFailed(true)}
          />
        )}
        {(!firstFrame || failed) && (
          <span role="status">{failed ? 'Предпросмотр недоступен' : 'Загружаем видео…'}</span>
        )}
      </div>
      <div className="peek-caption">
        <span className="mono">{card.status}</span>
        <strong>{fullName(card)}</strong>
      </div>
      <div className="peek-bar">
        <b className="peek-number">{camera ? 'Ковёр ' + camera : 'Предпросмотр'}</b>
        {camera > 0 && (
          <span className="peek-steps">
            {Array.from({ length: cameras }, (_, i) => (
              <i key={i} className={camera === i + 1 ? 'active' : ''} />
            ))}
          </span>
        )}
      </div>
      <span className="peek-help">Отпустите, чтобы вернуться</span>
    </div>
  );
}
