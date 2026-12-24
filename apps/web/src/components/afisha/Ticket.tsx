'use client';

import Link from 'next/link';
import type { CSSProperties } from 'react';
import { formatTime } from '@/lib/playback';
import { Art } from './Art';
import { colors, pad, type Artwork, type Color } from './design';
import { fullName, headline, isCloseUp, type Card, type Recording } from './cards';
import { Icon } from './Icon';
import { Letters } from './Letters';
import { Bookmark } from './saved';
import { usePlaybackLink } from './progress';

type Sample = {
  kind: 'sample';
  art: Artwork;
  color: Color;
  title: string;
  sport: string;
  number: number;
  select: () => void;
};

export function Ticket({ card, face = false }: { card: Card | Sample; face?: boolean }) {
  const { href, progress } = usePlaybackLink(card.kind === 'sample' ? null : card);
  const [bg, ink] = colors[card.color];
  const lines = headline(card);
  const meta =
    card.kind === 'sample'
      ? 'Шаблон ' + pad(card.number)
      : card.kind === 'live'
        ? card.org
        : [card.date, card.time].filter(Boolean).join(' · ') || card.org || card.status;
  const playable = card.kind === 'record' || card.kind === 'live' || (card.kind === 'event' && card.broadcasting);
  const footer =
    card.kind === 'sample'
      ? card.sport
      : card.kind === 'record' && card.seconds
        ? formatTime(card.seconds)
        : playable
          ? card.status
          : [card.city, card.sport].filter(Boolean).join(' · ') || card.status;
  const props = {
    className: `ticket ${isCloseUp(card.art) ? 'portrait ' : ''}art-${card.art}`,
    style: { '--tint': bg, '--ink-card': ink } as CSSProperties,
    'aria-label': card.kind === 'sample' ? 'Выбрать ' + card.sport : fullName(card) + ', ' + meta,
  };
  const content = (
    <>
      <span className="stub-art">
        <i />
        <Art art={card.art} photo={card.kind === 'sample' ? undefined : card.poster} />
      </span>
      <span className="mono">{meta}</span>
      <span className={`stub-title${lines.length === 1 ? ' single' : ''}`}>
        {lines.map((s, i) => (
          <Letters key={i} text={s} />
        ))}
      </span>
      <span className="stub-end">
        {playable && <Icon name="play" size={15} />}
        <span>{footer}</span>
        <Icon name={card.kind === 'sample' ? 'edit' : face ? 'swap' : 'arrow'} />
      </span>
      {progress > 0 && card.kind === 'record' && card.seconds && (
        <span className="played" style={{ width: (progress / card.seconds) * 100 + '%' }} />
      )}
    </>
  );
  if (face)
    return (
      <span {...props} aria-hidden>
        {content}
      </span>
    );
  return card.kind === 'sample' ? (
    <button type="button" {...props} onClick={card.select}>
      {content}
    </button>
  ) : (
    <Link href={href} prefetch={false} {...props}>
      {content}
    </Link>
  );
}
export function CaptionedTicket({ card }: { card: Card }) {
  const { href, progress } = usePlaybackLink(card);
  return (
    <article className="af caption-card">
      <Ticket card={card} />
      <div className="spread">
        <Link href={href} prefetch={false} className="col">
          <b>{fullName(card)}</b>
          <small>
            {progress
              ? 'Продолжить с ' + formatTime(progress)
              : [card.org || card.city, card.sport].filter(Boolean).join(' · ')}
          </small>
        </Link>
        <Bookmark id={card.key} />
      </div>
    </article>
  );
}
export function DayLink({ day }: { day: Recording }) {
  const { href } = usePlaybackLink(day);
  return (
    <Link href={href} prefetch={false} aria-label={fullName(day) + ' ' + day.date} className="pill small secondary">
      <Icon name="play" size={12} />
      {day.subtitle || day.date}
    </Link>
  );
}
export function Shelf({
  title,
  cards,
  href,
  action,
}: {
  title: string;
  cards: Card[];
  href: string;
  action: string;
}) {
  if (!cards.length) return null;
  return (
    <section className="showcase">
      <div className="section">
        <h2>
          {title}
          <span className="mono red">{pad(cards.length)}</span>
        </h2>
        <Link href={href} prefetch={false} className="text-link">
          {action}
          <Icon name="arrow" size={16} />
        </Link>
      </div>
      <div className="rail ticket-row">
        {cards.slice(0, 3).map((card) => (
          <Ticket card={card} key={card.key} />
        ))}
      </div>
    </section>
  );
}
