'use client';
import { ViewerCollection } from '@/components/catalog/ViewerCollection';
import { RecordingPoster, useRecordings } from '@/components/catalog/RecordingPoster';
import { fullName, recordingCards } from '@/components/afisha/cards';
import { CaptionedTicket } from '@/components/afisha/Ticket';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import type { ArchiveFeedItem } from '@/lib/types';
/**
 * Архив — плоский список всех записей всех публичных Stream'ов, от новых к
 * старым (глубина 1: без выбора орги/Stream'а на отдельных экранах). Питается
 * `GET /v1/public/broadcasts`. Клик по карточке ведёт на архивную страницу
 * соответствующего Stream'а с `?broadcast=<id>` — она открывает плеер на
 * нужной записи (см. ArchiveView), так что сам проигрыватель не дублируется.
 */
export function ArchiveFeed({ initialItems }: { initialItems?: ArchiveFeedItem[] }) {
  const [timeZone, setTimeZone] = useState('UTC');
  useEffect(() => setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);
  const query = useRecordings({ initialItems, refresh: true });
  const { data: items } = query;
  const cards = useMemo(() => new Map(recordingCards(items ?? []).map(card => [card.id, card])), [items]);

  return (
    <ViewerCollection title="Архив" placeholder="Запись или организация" notice="archive"
      query={query} items={items} terms={item => {
        const card = cards.get(item.id);
        return [item.title, item.orgName, item.streamName, card && fullName(card), card?.sport, card?.date].join(' ');
      }}
      empty={<div role="status" className="catalog-empty">
        <h2>Записей пока нет</h2>
        <Link prefetch={false} href="/streams" className="catalog-action">К трансляциям</Link>
      </div>}>
      {item => {
        const card = cards.get(item.id);
        return card ? <CaptionedTicket key={item.id} card={card} />
          : <RecordingPoster key={item.id} item={item} timeZone={timeZone} />;
      }}
    </ViewerCollection>
  );
}
