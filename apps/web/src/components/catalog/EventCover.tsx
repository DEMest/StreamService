'use client';

import { useState } from 'react';
import { CalendarBlank, Check, Play, SquaresFour, Timer } from '@phosphor-icons/react';
import { markerText, markerType, noun, shortDates, videoLink, type CatalogEvent } from '@/lib/catalog';
import { artPath, colors, discipline, styleFor } from '../afisha/design';

export function EventImage({ event, prominent = false }: { event: CatalogEvent; prominent?: boolean }) {
  const [failed, setFailed] = useState<string[]>([]);
  const image = [event.posterUrl, event.catalog?.thumbnailUrl].find(url => url && !failed.includes(url));
  if (image) {
    const quad = image === event.catalog?.thumbnailUrl ? event.catalog.thumbnailQuad : undefined;
    const fail = () => setFailed(list => list.includes(image) ? list : [...list, image]);
    // Ошибка может прийти ещё до гидратации серверной разметки.
    return <img key={image} alt="" className="catalog-photo" draggable={false} src={image}
      style={quad ? { transform: 'scale(2)', transformOrigin: `${quad % 2 ? 'left' : 'right'} ${quad < 3 ? 'top' : 'bottom'}` } : undefined}
      ref={node => { if (node?.complete && !node.naturalWidth) fail(); }}
      loading={prominent ? 'eager' : 'lazy'} onError={fail} />;
  }
  const sport = event.catalog?.disciplines[0] || event.sport;
  const { art, color } = styleFor(discipline([sport, event.title].join(' ')));
  const url = artPath(art);
  if (art !== 'arena' && !failed.includes(url)) return <span className="af-event-art" style={{ backgroundColor: colors[color][0] }}>
    <img alt="" src={url} draggable={false} loading={prominent ? 'eager' : 'lazy'} onError={() => setFailed(list => [...list, url])} />
  </span>;
  return <span aria-hidden className="catalog-art">
    <span>{sport || (event.datesPending ? 'ЛИГА LIVE' : event.startsOn.slice(0, 4))}</span>
  </span>;
}

export function EventCover({ event, lead = false }: { event: CatalogEvent; lead?: boolean }) {
  const info = event.catalog;
  const status = info ? markerType(info) : 'upcoming';
  const air = status === 'broadcasting';
  const past = status === 'finished';
  const video = videoLink(event);
  const title = status === 'upcoming' ? (lead ? 'Скоро' : shortDates(event))
    : air ? 'В эфире' : past && video ? 'Запись' : markerText[status];
  const mats = info?.venueCount;
  const start = status === 'upcoming' && event.plannedStartTime;
  return <span className="catalog-media">
    <EventImage event={event} prominent={lead} />
    <span className="catalog-stamp" data-status={status}>
      {air && <span className="catalog-air-dot" aria-hidden />}
      {status === 'live' && <Timer aria-hidden />}
      {past && !video && <Check weight="bold" aria-hidden />}
      {status === 'calendar' && <CalendarBlank aria-hidden />}
      {title}
    </span>
    {video && <span className="catalog-play"><Play weight="fill" aria-hidden /></span>}
    {lead && start ? <span className="catalog-mats"><CalendarBlank aria-hidden />Начало в {start} по местному времени</span>
      : lead && (!!mats || !!info?.recordingCount) && <span className="catalog-mats">
      <SquaresFour weight="bold" aria-hidden />
      {past && info?.recordingCount ? 'Записи схваток' : noun(mats ?? 0, ['ковёр', 'ковра', 'ковров'])}
    </span>}
  </span>;
}
