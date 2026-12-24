'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { noun } from '@/lib/catalog';
import { formatTime } from '@/lib/playback';
import { accent, fullName, headline, isCloseUp, type Card } from './cards';
import { colors, cycle, pad } from './design';
import { InfoDialog } from './InfoDialog';
import { Icon } from './Icon';
import { Letters } from './Letters';
import { attachMotion } from './motion';
import { usePlaybackLink } from './progress';
import { Art } from './Art';

// HLS и плеер загружаются только после удержания афиши.
const Peek = dynamic(() => import('./Peek'), {
  ssr: false,
  loading: () => (
    <div className="peek">
      <div className="film">Загружаем видео…</div>
    </div>
  ),
});
const peekSource = (card: Card) => card.kind === 'event' ? card.preview : card;
const canPeek = (card: Card) => card.kind === 'record' || !!peekSource(card)?.streamSlug;

function Story({ card, index, active, open }: { card: Card; index: number; active: boolean; open: () => void }) {
  const withPhoto = (card.kind === 'event' && card.broadcasting) || (card.kind === 'live' && card.art === 'arena');
  const photo = withPhoto ? card.poster : undefined;
  const cut = !photo && isCloseUp(card.art);
  const lines = headline(card);
  const style = { '--tint': colors[card.color][0], '--angle': accent(card) } as CSSProperties;
  return (
    <button
      type="button"
      className={`poster poster-${index} art-${card.art}${cut ? ' cut' : ''}${active ? ' reveal' : ''}`}
      aria-label={fullName(card) + (canPeek(card) ? '. Удерживайте для просмотра' : '')}
      aria-hidden={!active}
      tabIndex={active ? 0 : -1}
      data-play={canPeek(card) || undefined}
      style={style}
      onClick={open}
    >
      <span className={`poster-title${lines.length === 1 ? ' one-line' : ''}`}>
        {lines.map((s, i) => (
          <span key={i}>
            <Letters text={s} />
          </span>
        ))}
      </span>
      <span className="cross" />
      <span className="cross right" />
      {cut ? (
        <span className="sun" />
      ) : (
        <>
          <span className="cast-shadow" />
          <canvas aria-hidden />
        </>
      )}
      <span className="subject">
        <Art art={card.art} prominent photo={photo} />
      </span>
      {!cut && <canvas aria-hidden />}
      {canPeek(card) ? (
        <span className="mono hold-label">
          <Icon name="hold" size={15} />
          Зажмите
        </span>
      ) : (
        <span className="ticks" />
      )}
    </button>
  );
}

function Caption({ card, open }: { card: Card; open: () => void }) {
  const { href, progress } = usePlaybackLink(card);
  const info = [
    card.mats && card.mats > 1 ? noun(card.mats, ['ковёр', 'ковра', 'ковров']) : '',
    card.kind === 'record' && card.seconds ? formatTime(card.seconds) : card.time,
  ].filter(Boolean);
  const label = card.sport || card.city || card.org || 'О турнире';
  const detail = [card.city !== label ? card.city : '', ...info].filter(Boolean).join('  ·  ') || card.status;
  const video = card.kind === 'event' ? card.video : href;
  const live = card.kind === 'live' || card.status === 'В эфире';
  return (
    <div className="cover-cta spread">
      <button type="button" className="sport flex enter" onClick={open}>
        <span className="col">
          <b>
            {label} <Icon name="arrow" size={14} />
          </b>
          <small>{detail}</small>
        </span>
      </button>
      <div className="desktop-only meta-line enter">
        <strong>{label}</strong>
        {info.map((s, i) => (
          <Fragment key={i}>
            <i />
            {s}
          </Fragment>
        ))}
      </div>
      <Link href={video || card.href} prefetch={false} className="pill main-cta enter">
        <Icon name={video ? 'play' : 'arrow'} size={16} />
        {progress ? (
          'Продолжить'
        ) : video ? (
          <>
            Смотреть<span className="desktop-only">{live ? ' эфир' : ' запись'}</span>
          </>
        ) : (
          'О турнире'
        )}
      </Link>
      {card.kind === 'event' ? (
        <Link className="desktop-only about-cta enter" href={video ? card.href : '/events'} prefetch={false}>
          {video ? 'О турнире' : 'Все турниры'}
          <Icon name="arrow" size={18} />
        </Link>
      ) : (
        <button type="button" className="desktop-only about-cta enter" onClick={open}>
          {live ? 'Об эфире' : 'О записи'}
          <Icon name="arrow" size={18} />
        </button>
      )}
    </div>
  );
}

export function Poster({ covers }: { covers: Card[] }) {
  const [selected, setSelected] = useState(0);
  const [detail, setDetail] = useState<Card>();
  const [peek, setPeek] = useState<{ index: number; fraction: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const move = useRef<(i: number) => void>();
  useEffect(() => {
    if (!box.current || typeof matchMedia === 'undefined') return;
    const ctrl = new AbortController();
    move.current = attachMotion(box.current, ctrl.signal, 0, setSelected, (index, fraction) => {
      setPeek(fraction === null ? null : { index, fraction });
    });
    return () => ctrl.abort();
  }, []);
  const snap = (index: number) => move.current?.(cycle(index, covers.length));
  const card = covers[selected];
  const preview = peek && peekSource(covers[peek.index]);
  const air = card.status === 'В эфире';
  const info = card.kind === 'live' ? card.org : card.date;
  const aux = card.kind === 'record' ? card.org : card.city;
  return (
    <section
      className="home-art"
      data-cover={selected}
      style={{ '--tint': colors[card.color][0] } as CSSProperties}
      aria-label="Главные события"
    >
      <div className="topline spread">
        <span className="row cover-city enter" key={card.key}>
          <span className={air ? 'mono red' : 'mono'}>
            {air ? (
              <i className="pulse" />
            ) : (
              <Icon name={card.kind === 'record' ? 'archive' : 'calendar'} size={15} />
            )}
            <span>{card.status}</span>
          </span>
          {info && (
            <>
              <b>·</b>
              <span className="mono">{info}</span>
            </>
          )}
          {aux && (
            <span className="desktop-only venue-line">
              <b>·</b>
              <span className="mono">{aux}</span>
            </span>
          )}
        </span>
        {covers.length > 1 && (
          <button type="button" className="counter" aria-label="Следующая афиша" onClick={() => snap(selected + 1)}>
            <span className="mono">{pad(selected + 1)}</span>
            <span className="dash">
              {covers.map((c, i) => (
                <i key={c.key} className={selected === i ? 'current' : ''} />
              ))}
            </span>
            <span className="mono ash">{pad(covers.length)}</span>
          </button>
        )}
      </div>
      <div className={`posters edge${peek ? ' peeking' : ''}`} role="region" aria-label="Афиши турниров" ref={box}>
        {covers.map((item, i) => (
          <Story key={item.key} card={item} index={i} active={i === selected} open={() => setDetail(item)} />
        ))}
        {peek && preview && <Peek card={preview} fraction={peek.fraction} />}
      </div>
      <Caption card={card} key={card.key} open={() => setDetail(card)} />
      {covers.length > 1 && (
        <div className="desktop-only folio">
          <div className="page-track">
            <span className="mono">{pad(selected + 1)}</span>
            <span className="steps">
              {covers.map((item, i) => (
                <button
                  type="button"
                  key={item.key}
                  aria-label={fullName(item)}
                  aria-pressed={i === selected}
                  onClick={() => snap(i)}
                >
                  <i />
                </button>
              ))}
            </span>
            <span className="mono ash">{pad(covers.length)}</span>
          </div>
          <button type="button" className="turn" aria-label="Предыдущая афиша" onClick={() => snap(selected - 1)}>
            <Icon name="left" size={22} />
          </button>
          <button type="button" className="turn" aria-label="Следующая афиша" onClick={() => snap(selected + 1)}>
            <Icon name="right" size={22} />
          </button>
        </div>
      )}
      {canPeek(card) && !isCloseUp(card.art) && (
        <div className="poster-hint desktop-only">
          <Icon name="mouse" size={17} />
          Зажмите для просмотра
        </div>
      )}
      <span className="sr-only" role="status">
        {fullName(card)}, {card.status}
      </span>
      {detail && <InfoDialog card={detail} covers={covers} close={() => setDetail(undefined)} />}
    </section>
  );
}
