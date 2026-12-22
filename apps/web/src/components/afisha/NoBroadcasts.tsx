'use client';

import Link from 'next/link';
import { useRecordings } from '@/components/catalog/RecordingPoster';
import { recordingCards } from './cards';
import { Icon } from './Icon';
import { Shelf } from './Ticket';

export function NoBroadcasts() {
  const { data } = useRecordings();
  const recordings = recordingCards(data ?? []);
  return (
    <div className="af af-no-live">
      <div role="status" className="af-empty">
        <div className="af-signal" aria-hidden>
          <Icon name="play" size={22} />
        </div>
        <div>
          <h2>Сейчас эфиров нет</h2>
          <p>Когда начнётся трансляция, она появится здесь автоматически.</p>
        </div>
        <div className="af-days">
          <Link className="pill small" href="/archive" prefetch={false}>
            Открыть архив
            <Icon name="arrow" size={16} />
          </Link>
          <Link className="pill small secondary" href="/events" prefetch={false}>
            К турнирам
          </Link>
        </div>
      </div>
      <Shelf title="В записи" cards={recordings} href="/archive" action="Весь архив" />
    </div>
  );
}
