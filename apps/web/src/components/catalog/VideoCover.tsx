'use client';

import { Play, VideoCamera } from '@phosphor-icons/react';
import { useState, type ReactNode } from 'react';

export function CoverPhoto({ src, prominent, fallback, retryAt }: {
  src?: string | null;
  prominent?: boolean;
  retryAt?: number;
  fallback: ReactNode;
}) {
  // Первый кадр эфира иногда появляется только при следующем обновлении списка.
  const [failed, setFailed] = useState<{ src: string; at?: number }>();
  if (!src || (failed?.src === src && failed.at === retryAt)) return <>{fallback}</>;
  return <img key={src} className="catalog-photo" alt="" src={src} loading={prominent ? 'eager' : 'lazy'}
    onError={() => setFailed({ src, at: retryAt })} ref={node => {
      // До гидратации событие ошибки уже могло произойти.
      if (node?.complete && !node.naturalWidth) setFailed({ src, at: retryAt });
    }} />;
}

export function VideoCover({ src, status, caption, duration, prominent, retryAt }: {
  src?: string | null;
  status: 'live' | 'ready' | 'processing' | 'failed' | 'offline' | 'archive';
  caption?: string;
  duration?: string;
  prominent?: boolean;
  retryAt?: number;
}) {
  const live = status === 'live';
  const label = {
    live: 'В эфире', ready: 'Запись', processing: 'Подготовка', failed: 'Запись недоступна',
    offline: 'Вне эфира', archive: 'Архив',
  };
  return <span className="catalog-media viewer-cover">
    <CoverPhoto src={src} prominent={prominent} retryAt={retryAt} fallback={
      <span className="catalog-art" aria-hidden>
        {!live && status !== 'ready' && <VideoCamera weight="light" size="22%" />}
      </span>
    } />
    <span className="catalog-stamp" data-status={live ? 'broadcasting' : undefined}>
      {live && <span className="catalog-air-dot" aria-hidden />}
      {label[status]}
    </span>
    {(live || status === 'ready') && <span className="catalog-play"><Play weight="fill" aria-hidden /></span>}
    {caption && <span className="catalog-mats">{caption}</span>}
    {duration && <span className="viewer-duration">{duration}</span>}
  </span>;
}
