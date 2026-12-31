'use client';

import Link from 'next/link';
import { Broadcast, MapTrifold, UsersThree, ArrowUpRight } from '@phosphor-icons/react';
import { Intro } from '@/components/afisha/Brand';
import { Poster } from '@/components/afisha/Poster';
import { Shelf } from '@/components/afisha/Ticket';
import { Icon } from '@/components/afisha/Icon';
import { useAfisha, type InitialFeed } from '@/components/afisha/useAfisha';
import { homeBroadcasts } from '@/components/afisha/cards';
import { CatalogLoading } from '@/components/catalog/CatalogStates';

export default function HomeOverview(initial: InitialFeed) {
  const { events, streams, recordings, pending, errors, refresh } = useAfisha(initial);
  const live = homeBroadcasts(events, streams);
  const liveKeys = new Set(live.map(card => card.key));
  const other = events.filter(event => !liveKeys.has(event.key));
  const current = other.filter((e) => e.stage === 'now');
  const soon = other.filter((e) => e.stage === 'soon');
  const past = other.filter((e) => e.stage === 'past');
  const lineup = [...live, ...current, ...soon, ...recordings];
  const covers = (lineup.length ? lineup : past).slice(0, 3);
  return (
    <>
      <Intro />
      <div className="af af-home">
        <h1 className="sr-only">Афиша ЛИГА LIVE — прямые трансляции и записи турниров</h1>
        {!!errors.length && (
          <div className="notice" role="status">
            <Icon name="info" size={18} />
            <span>Не удалось обновить {errors.join(', ')}.</span>
            <button type="button" className="text-link" onClick={refresh}>
              Повторить
            </button>
          </div>
        )}
        {covers.length ? (
          <>
            <Poster key={covers.map((c) => c.key + c.art + c.color).join('/')} covers={covers} />
            <div className="rule" />
          </>
        ) : pending ? (
          <CatalogLoading compact label="Загружаем афишу…" />
        ) : (
          !errors.length && (
            <div className="af-empty">
              <h2>Ждём новые турниры</h2>
              <p>Здесь появятся анонсы, эфиры и записи.</p>
            </div>
          )
        )}
        <Shelf title="Сейчас в эфире" cards={live} href="/streams" action="Все эфиры" />
        <Shelf title="Идут сейчас" cards={current} href="/events" action="Все турниры" />
        <Shelf title="Скоро" cards={soon} href="/events" action="Все турниры" />
        <Shelf title="В записи" cards={recordings} href="/archive" action="Весь архив" />
        {!current.length && !soon.length && (
          <Shelf title="Прошедшие турниры" cards={past} href="/events" action="Все турниры" />
        )}
        <div className="spread home-footer">
          <Link href="/events" prefetch={false} className="text-link">
            Все турниры
            <Icon name="arrow" size={16} />
          </Link>
          <Link href="/archive" prefetch={false} className="text-link">
            Архив записей
            <Icon name="arrow" size={16} />
          </Link>
          <button type="button" onClick={refresh} className="text-link">
            <Icon name="replay" size={16} />
            Обновить
          </button>
        </div>
        <nav className="viewer-shortcuts" aria-label="Зрителям">
          <Link prefetch={false} href="/streams">
            <Broadcast aria-hidden />
            <span>
              <strong>Прямой эфир</strong>
              <small>{!pending && !errors.length && !live.length ? 'Сейчас эфиров нет' : 'Все трансляции'}</small>
            </span>
            <ArrowUpRight aria-hidden />
          </Link>
          <Link prefetch={false} href="/map">
            <MapTrifold aria-hidden />
            <span>
              <strong>Карта турниров</strong>
              <small>
                {!pending && !errors.length && !events.length ? 'Пока нет турниров' : 'Найти соревнования рядом'}
              </small>
            </span>
            <ArrowUpRight aria-hidden />
          </Link>
          <Link prefetch={false} href="/athletes">
            <UsersThree aria-hidden />
            <span>
              <strong>Спортсмены</strong>
              <small>Профили и результаты</small>
            </span>
            <ArrowUpRight aria-hidden />
          </Link>
        </nav>
      </div>
    </>
  );
}
