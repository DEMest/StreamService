'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { formatTime } from '@/lib/playback';
import { fullName, recordingGroups, type Card } from './cards';
import { Icon } from './Icon';
import { Bookmark } from './saved';
import { DayLink, Ticket } from './Ticket';
import { usePlaybackLink } from './progress';

function FlipTicket({ card }: { card: Card }) {
  const [back, setBack] = useState(false);
  return (
    <button type="button" className="flip-ticket" onClick={() => setBack(!back)} aria-pressed={back}>
      <span className="ticket-turn" aria-hidden>
        <Ticket card={card} face />
        <span className="ticket-reverse">
          <span className="mono">{card.status}</span>
          <b>{fullName(card)}</b>
          <span>{[card.date, card.time, card.city || card.org].filter(Boolean).join(' · ')}</span>
          <i />
          <span className="mono">
            ЛИГА LIVE <Icon name="swap" size={18} />
          </span>
        </span>
      </span>
      <span className="turn-note">
        <Icon name="swap" size={17} />
        {back ? 'Вернуть лицевую сторону' : 'Перевернуть билет'}
      </span>
    </button>
  );
}

export function InfoDialog({ card, covers, close }: { card: Card; covers: Card[]; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [message, setMessage] = useState('');
  const { href, progress, start } = usePlaybackLink(card);
  const about = card.kind === 'event' && !card.broadcasting;
  const siblings =
    card.kind === 'record'
      ? recordingGroups(covers.filter((c) => c.kind === 'record'))
          .find((group) => group.some((c) => c.key === card.key))
          ?.filter((c) => c.key !== card.key)
      : undefined;
  const cameras = card.kind === 'record' ? (card.mats ?? 0) : 0;
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => dialog?.close();
  }, []);
  async function share() {
    const url = new URL(card.kind === 'event' ? href : card.href, location.origin).href;
    try {
      if (navigator.share) await navigator.share({ title: fullName(card), url });
      else {
        await navigator.clipboard.writeText(url);
        setMessage('Ссылка скопирована');
      }
    } catch (error) {
      if ((error as Error).name !== 'AbortError') setMessage('Не удалось поделиться ссылкой');
    }
  }
  return (
    <dialog
      ref={ref}
      className="af af-info"
      aria-labelledby="af-info-title"
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <article>
        <div className="spread">
          <span className="mono">{card.status}</span>
          <div className="row">
            <Bookmark id={card.key} />
            <button className="circle" type="button" aria-label="Поделиться" onClick={share}>
              <Icon name="share" size={18} />
            </button>
            <button className="circle" type="button" aria-label="Закрыть" ref={closeButton} onClick={close}>
              <Icon name="close" />
            </button>
          </div>
        </div>
        <FlipTicket card={card} />
        <h2 id="af-info-title">{fullName(card)}</h2>
        <p>{[card.sport, card.city, card.org].filter(Boolean).join(' · ')}</p>
        <p>
          {[card.date, card.time, card.kind === 'record' && card.seconds && formatTime(card.seconds)]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {message && <p role="status">{message}</p>}
        <div className="info-play">
          <Link href={href} prefetch={false} className="pill">
            <Icon name={about ? 'arrow' : 'play'} size={16} />
            {progress
              ? 'Продолжить с ' + formatTime(progress)
              : card.kind === 'record'
                ? 'Смотреть запись'
                : about
                  ? 'О турнире'
                  : 'Смотреть эфир'}
          </Link>
          {start > 0 && (
            <Link href={card.href} prefetch={false} className="text-link">
              С начала
            </Link>
          )}
        </div>
        {cameras > 1 && (
          <nav aria-label="Выберите ковёр" className="af-days">
            {Array.from({ length: cameras }, (_, i) => (
              <Link key={i} href={href + '&cam=' + (i + 1)} prefetch={false} className="pill small secondary">
                Ковёр {i + 1}
              </Link>
            ))}
          </nav>
        )}
        {!!siblings?.length && (
          <nav className="af-days" aria-label="Другие дни">
            {siblings.map((day) => (
              <DayLink key={day.key} day={day} />
            ))}
          </nav>
        )}
      </article>
    </dialog>
  );
}
