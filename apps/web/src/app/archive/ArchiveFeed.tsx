'use client';
import { ViewerCollection } from '@/components/catalog/ViewerCollection';
import {
  recordingDetails, RecordingPoster, useRecordings,
} from '@/components/catalog/RecordingPoster';
import Link from 'next/link';
import { useEffect, useState } from 'react';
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

  return (
    <ViewerCollection title="Архив трансляций" placeholder="Запись или организация" notice="archive"
      query={query} items={items} terms={item => [item.title, item.orgName, item.streamName].join(' ')}
      empty={<div role="status" className="catalog-empty">
        <h2>Записей пока нет</h2>
        <Link prefetch={false} href="/streams" className="catalog-action">К трансляциям</Link>
      </div>}>
      {item => <RecordingPoster key={item.id} item={item} timeZone={timeZone} />}
    </ViewerCollection>
  );
}
