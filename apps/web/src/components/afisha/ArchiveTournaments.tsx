'use client';

import Link from 'next/link';
import { noun } from '@/lib/catalog';
import { useRecordings } from '@/components/catalog/RecordingPoster';
import { CatalogEmpty, CatalogLoading, CatalogError } from '@/components/catalog/CatalogStates';
import { recordingCards, recordingGroups } from './cards';
import { Icon } from './Icon';
import { pad } from './design';
import { DayLink, Ticket } from './Ticket';
import { Bookmark } from './saved';

export function ArchiveTournaments({ reset }: { reset: () => void }) {
  const archive = useRecordings();
  const groups = recordingGroups(recordingCards(archive.data ?? []));
  if (archive.isPending) return <CatalogLoading compact label="Загружаем записи…" />;
  if (archive.isError && !groups.length) return <CatalogError retry={() => void archive.refetch()} />;
  if (!groups.length) return <CatalogEmpty kind="events" filtered={false} reset={reset} />;
  return (
    <div className="af af-tournaments">
      <p className="subline">Новых анонсов пока нет.</p>
      <div className="section">
        <h2>
          Турниры в записи<span className="mono red">{pad(groups.length)}</span>
        </h2>
        <Link href="/archive" className="text-link" prefetch={false}>
          Архив
          <Icon name="arrow" size={16} />
        </Link>
      </div>
      <div className="card-grid">
        {groups.map((group) => {
          const [card] = group;
          const first = group[group.length - 1];
          const multiple = group.length > 1;
          const date =
            first.day === card.day
              ? card.date
              : first.day?.slice(0, 7) === card.day?.slice(0, 7)
                ? Number(first.day?.slice(-2)) + '–' + card.date
                : first.date + ' – ' + card.date;
          return (
            <article className="af caption-card" key={card.key}>
              <Ticket card={multiple ? { ...card, subtitle: undefined, seconds: undefined, date } : card} />
              <div className="spread">
                <Link href={card.href} prefetch={false} className="col">
                  <b>{card.title}</b>
                  <small>
                    {date}
                    {multiple && ' · ' + noun(group.length, ['запись', 'записи', 'записей'])}
                  </small>
                </Link>
                <Bookmark id={card.key} />
              </div>
              {multiple && (
                <div className="af-days">
                  {group.map((day) => (
                    <DayLink day={day} key={day.key} />
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
