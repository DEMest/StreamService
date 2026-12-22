'use client';

import Link from 'next/link';
import { ArrowRight, ArrowsClockwise, CalendarBlank } from '@phosphor-icons/react';
import { artPath } from '../afisha/design';
import type { CatalogKind } from '@/lib/catalog';

export function CatalogEmpty({ kind, filtered, reset, disabled = false, subscriptions = false }: {
  kind: CatalogKind; filtered: boolean; reset: () => void; disabled?: boolean; subscriptions?: boolean;
}) {
  const people = kind === 'athletes';
  if (filtered) return <div className="catalog-empty" role="status">
    <h2>{disabled ? 'Этот раздел пока недоступен' : subscriptions ? 'Нет подходящих подписок' : 'Совпадений нет'}</h2>
    <p>{disabled ? 'Пока можно посмотреть каталог Liga Live.' : subscriptions
      ? 'Войдите в личный аккаунт и подпишитесь на турнир, чтобы видеть его здесь.'
      : 'Попробуйте другое написание или измените фильтры.'}</p>
    <div className="catalog-buttons">
      <button type="button" className="catalog-outline" onClick={reset}>Сбросить фильтры</button>
      {subscriptions && <Link prefetch={false} href="/profile" className="catalog-link">Личный аккаунт</Link>}
    </div>
  </div>;
  if (people) return <div className="af">
    <section className="waiting-persons">
      <div className="waiting-copy">
        <h2>Результаты и записи</h2>
        <p>Профили спортсменов появятся здесь, когда организаторы опубликуют составы турниров.</p>
        <Link prefetch={false} href="/events" className="pill">К турнирам<ArrowRight weight="bold" aria-hidden /></Link>
      </div>
      <div className="waiting-art" aria-hidden><i /><span><img src={artPath('duel')} alt="" /></span></div>
    </section>
  </div>;
  return <section className="catalog-welcome">
    <div>
      <p className="catalog-kicker">ЛИГА LIVE</p>
      <h2 className="catalog-title">Ждём новые турниры</h2>
      <p>Здесь появятся даты и места соревнований, когда организаторы опубликуют турниры.</p>
      <div className="catalog-buttons">
        <Link prefetch={false} className="catalog-action" href="/streams">
          К трансляциям<ArrowRight weight="bold" aria-hidden />
        </Link>
        <Link prefetch={false} className="catalog-outline" href="/archive">Архив записей</Link>
      </div>
    </div>
    <div aria-hidden className="catalog-art"><CalendarBlank size="22%" weight="light" /></div>
  </section>;
}

export function CatalogError({ retry, reset }: { retry: () => void; reset?: () => void }) {
  return <div className="catalog-empty" role="alert">
    <p>Не удалось загрузить данные. Попробуйте ещё раз.</p>
    <div className="catalog-buttons">
      <button className="catalog-outline" type="button" onClick={retry}><ArrowsClockwise aria-hidden />Повторить</button>
      {reset && <button className="catalog-link" type="button" onClick={reset}>Сбросить фильтры</button>}
    </div>
  </div>;
}

export function MoreResults({ pending, failed, next, label = 'Показать ещё' }: {
  pending: boolean; failed: boolean; next: () => void; label?: string;
}) {
  return <div className="catalog-more">
    {failed && <p role="status">Не удалось загрузить продолжение.</p>}
    <button className="catalog-outline" type="button" disabled={pending} onClick={next}>
      {pending ? 'Загружаем…' : failed ? 'Повторить' : label}
    </button>
  </div>;
}

export function CatalogLoading({ label = 'Загружаем турниры…', compact = false }: { label?: string; compact?: boolean }) {
  return <div className="catalog-loading" role="status">
    <span className="sr-only">{label}</span>
    {!compact && <div className="catalog-loading-main catalog-skeleton" />}
    <div className="catalog-grid">{[1, 2, 3].map(i => <div key={i} className="catalog-skeleton" />)}</div>
  </div>;
}
