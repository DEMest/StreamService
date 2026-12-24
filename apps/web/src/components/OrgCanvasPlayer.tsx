'use client';

import { useEffect } from 'react';
import type { Preset } from '@/lib/viewer-layout';
import { useCatalogDesktop } from './catalog/useCatalog';
import { MultiviewPlayer, useMultiview } from './MultiviewPlayer';
import styles from './TournamentMultiview.module.css';

export interface CanvasTile {
  streamSlug: string;
  streamName: string;
  hlsUrl: string;
}

export function OrgCanvasPlayer({ tiles, preset }: { tiles: CanvasTile[]; preset?: Preset }) {
  const desktop = useCatalogDesktop(false);
  const cameras = tiles.map((tile, index) => ({
    id: tile.streamSlug || tile.hlsUrl,
    name: tile.streamName || tile.streamSlug || `Камера ${index + 1}`,
    number: index + 1,
    hlsUrl: tile.hlsUrl,
  }));
  const view = useMultiview(cameras, { desktop });
  const { screen: { frame, full }, page, focus } = view;
  // При увеличении камеры высота плеера растёт. Оставляем шкалу и кнопки в видимой области.
  useEffect(() => {
    if (full || view.zoom.moving || !frame.current) return;
    frame.current.scrollIntoView({
      block: 'nearest',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }, [frame, full, page, focus?.id, view.zoom.moving]);
  return <div role="region" aria-label="Общий вид организации" className={styles.embedded}>
    <div ref={frame} className={`${styles.frame} scroll-mb-4`} data-player-full={full || undefined}>
      <MultiviewPlayer view={view} name={item => item.name} allLabel="Все камеры" preset={preset}
        renderOverlay={item => <span className={styles.channel}>{item.name}</span>} />
    </div>
  </div>;
}
