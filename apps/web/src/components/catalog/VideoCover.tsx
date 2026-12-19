'use client';

import { Play, VideoCamera } from '@phosphor-icons/react';
import { useState, type ReactNode } from 'react';

export function CoverPhoto({ src, prominent, fallback }: {
  src?: string | null;
  prominent?: boolean;
  fallback: ReactNode;
}) {
  const [failed, setFailed] = useState<string>();
  if (!src || failed === src) return <>{fallback}</>;
  return <img key={src} className="catalog-photo" alt="" src={src} loading={prominent ? 'eager' : 'lazy'}
    onError={() => setFailed(src)} ref={node => {
      // До гидратации событие ошибки уже могло произойти.
      if (node?.complete && !node.naturalWidth) setFailed(src);
    }} />;
}

export function VideoCover({ src, status, caption, duration, prominent }: {
  src?: string | null;
  status: 'live' | 'ready' | 'processing' | 'failed' | 'offline' | 'archive';
  caption?: string;
  duration?: string;
  prominent?: boolean;
}) {
  const live = status === 'live';
  const label = {
    live: 'В эфире', ready: 'Запись', processing: 'Подготовка', failed: 'Запись недоступна',
    offline: 'Вне эфира', archive: 'Архив',
  };
  return <span className="catalog-media viewer-cover">
    <CoverPhoto src={src} prominent={prominent} fallback={
      <span className="catalog-art" aria-hidden><VideoCamera weight="light" size="22%" /></span>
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
