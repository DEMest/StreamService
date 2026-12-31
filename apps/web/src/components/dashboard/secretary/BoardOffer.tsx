'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check } from '@phosphor-icons/react';
import { useStudioShop } from '../assistant/StudioPluginTools';
import { StudioTestPayments } from '../StudioTestPayments';

function WrestlingExample() {
  return <section className="studio-board-example">
    <div className="studio-score-sample" role="img" aria-label="Пример табло. Счёт 4–2, второй период">
      <span>Греко-римская борьба</span>
      <div>
        <b>4</b>
        <p>01:26<small>2 период</small></p>
        <b>2</b>
      </div>
    </div>
    <h3>Пульт для каждого ковра</h3>
    <ul>
      {['Баллы, периоды и предупреждения', 'Назначение секретарей на ковры', 'UWW Arena и UWWTiming', 'Все турниры организации'].map(text =>
        <li key={text}><Check size={17} weight="bold" aria-hidden />{text}</li>)}
    </ul>
  </section>;
}

export function BoardOffer({ eventId, entry, subscribed, delegated, busy }: {
  eventId: string; entry: 'integration' | 'secretary'; subscribed: boolean; delegated?: boolean; busy?: boolean;
}) {
  const shop = useStudioShop();
  const [preview, setPreview] = useState(false);
  const [returning, setReturning] = useState(false);
  const block = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shop || window.location?.hash !== '#board-payment') return;
    setPreview(true);
    setReturning(true);
    block.current?.scrollIntoView?.({ block: 'center' });
    if (subscribed) window.history?.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  }, [shop?.orgId, subscribed]);
  if (subscribed && (!shop || delegated)) return null;
  return <div ref={block} className="studio-board-offer">
    {subscribed && <button className="studio-preview-price" type="button" aria-expanded={preview}
      onClick={() => { setPreview(!preview); setReturning(false); }}>{preview ? 'Скрыть тариф' : 'Продлить табло'}</button>}
    {(!subscribed || preview) && <div className="studio-board-card">
      <WrestlingExample />
      <div>
        <h3>Борцовское табло</h3>
        <p>Одна подписка для пульта «Секретарь» и интеграции с судейским оборудованием.</p>
        {delegated ? <p>Подключить табло может организатор турнира.</p>
          : shop ? <StudioTestPayments {...shop} product="secretary" eventId={eventId} entry={entry} open
              busy={busy} subscribed={subscribed} returning={returning} />
            : <Link className="studio-buy" href="/#contact">Обсудить подключение <ArrowRight size={18} aria-hidden /></Link>}
      </div>
    </div>}
  </div>;
}
