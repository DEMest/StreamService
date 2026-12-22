'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { eventPath } from '@/lib/catalog';
import { watchPath } from '@/lib/watch-path';
import { eventCard } from '@/components/afisha/cards';
import { CaptionedTicket } from '@/components/afisha/Ticket';
import { useSaved, Bookmark } from '@/components/afisha/saved';
import { useAfisha } from '@/components/afisha/useAfisha';
import { Icon } from '@/components/afisha/Icon';

// В избранном остаются и турниры, ушедшие с первой страницы афиши.
function EarlierEvent({ id }: { id: string }) {
  const detail = useQuery({
    queryKey: ['public-event', id, 'world'],
    queryFn: ({ signal }) =>
      api.get<ApiSchemas['EventDetailDto']>(`/v1/public${eventPath(id)}?catalog=world`, { signal }),
    retry: retryRateLimitedRead,
    staleTime: 60_000,
  });
  if (detail.data) return <CaptionedTicket card={eventCard(detail.data)} />;
  return (
    <div className="spread af-missing">
      {detail.isPending ? (
        <span role="status">Загружаем турнир…</span>
      ) : (
        <Link href={eventPath(id)} prefetch={false} className="text-link">
          Открыть турнир
          <Icon name="arrow" size={16} />
        </Link>
      )}
      <Bookmark id={'e-' + id} />
    </div>
  );
}

function OutsideFeed({ id }: { id: string }) {
  if (id.startsWith('e-')) return <EarlierEvent id={id.slice(2)} />;
  const stream = /^l-([\w-]+)\.([\w-]*)$/.exec(id);
  return (
    <div className="spread af-missing">
      {stream ? (
        <Link href={watchPath(stream[1], stream[2])} prefetch={false} className="text-link">
          К трансляции
          <Icon name="arrow" size={16} />
        </Link>
      ) : (
        <span>Запись сейчас недоступна</span>
      )}
      <Bookmark id={id} />
    </div>
  );
}

function SavedList({ saved }: { saved: Set<string> }) {
  const { streams, events, recordings, errors, pending, refresh } = useAfisha();
  const cards = new Map([...streams, ...events, ...recordings].map((card) => [card.key, card]));
  const [limit, setLimit] = useState(9);
  const keys = Array.from(saved).reverse().slice(0, limit);
  return (
    <>
      {errors.length > 0 && (
        <div className="notice" role="status">
          Не удалось обновить {errors.join(', ')}.
          <button className="text-link" type="button" onClick={refresh}>
            Повторить
          </button>
        </div>
      )}
      {pending && <p role="status">Загружаем избранное…</p>}
      <div className="card-grid">
        {keys.map((key) => {
          const card = cards.get(key);
          if (card) return <CaptionedTicket card={card} key={key} />;
          return pending ? null : <OutsideFeed id={key} key={key} />;
        })}
      </div>
      {saved.size > limit && (
        <button type="button" className="text-link" onClick={() => setLimit(limit + 9)}>
          Показать ещё
          <Icon name="down" size={16} />
        </button>
      )}
    </>
  );
}
export default function Saved() {
  const saved = useSaved();
  return (
    <>
      <Link href="/more" prefetch={false} className="text-link af-nav-back">
        <Icon name="back" size={17} />
        Ещё
      </Link>
      <div className="page-head">
        <h1>Избранное</h1>
      </div>
      {saved.size ? (
        <SavedList saved={saved} />
      ) : (
        <div className="af-empty">
          <h2>Пока нет закладок</h2>
          <p>Откройте афишу и нажмите на значок закладки. Избранное сохранится в этом браузере.</p>
          <Link href="/" prefetch={false} className="pill small">
            На афишу
            <Icon name="arrow" size={16} />
          </Link>
        </div>
      )}
    </>
  );
}
