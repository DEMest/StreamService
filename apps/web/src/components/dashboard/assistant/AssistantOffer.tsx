'use client';

import Link from 'next/link';
import { ArrowRight, ArrowUp, LockSimple, Sparkle, X } from '@phosphor-icons/react';
import type { ApiSchemas } from '@/lib/api';
import { StudioTestPayments } from '../StudioTestPayments';
import { useStudioShop } from './StudioPluginTools';

function ChatExample() {
  return <section className="studio-chat-example" aria-label="Пример диалога">
    <h3>Пример диалога</h3>
    <p>Создай «Кубок Сибири» на 17 января. Два ковра, начало в 10 утра.</p>
    <div><Sparkle weight="fill" size={20} aria-hidden />
      <p>Создал черновик и добавил два ковра. Присылай пары для первых схваток.</p>
    </div>
    <div className="studio-example-draft">
      <span><b>17</b> янв</span>
      <p><strong>Кубок Сибири</strong>10:00 · 2 ковра · Черновик</p>
    </div>
  </section>;
}

export function AssistantOffer({ open, busy, dirty, status, retryStatus, onClose, onBack }: {
  open: boolean; busy: boolean; dirty: boolean; status?: ApiSchemas['StudioAssistantStatusDto'];
  retryStatus?: () => void; onClose: () => void; onBack?: () => void;
}) {
  const shop = useStudioShop();
  return <>
    <header className="studio-pay-head">
      <span><Sparkle weight="fill" size={22} aria-hidden /></span>
      <h2 id="studio-chat-title">ИИ-помощник</h2>
      <button type="button" aria-label="Свернуть ИИ-помощника" onClick={onClose}><X size={20} aria-hidden /></button>
    </header>
    <div className="studio-pay-body scrollbar-thin">
      {!onBack && <ChatExample />}
      {retryStatus ? <div className="studio-pay-actions">
        <p role="alert">Не удалось проверить доступ.</p>
        <button type="button" className="studio-buy" onClick={retryStatus}>Повторить проверку</button>
      </div> : !status ? <p role="status">Проверяем подключение…</p>
        : shop ? <StudioTestPayments {...shop} product="assistant" open={open} dirty={dirty} busy={busy}
            subscribed={!!onBack} currentUntil={status.validUntil} onBack={onBack} />
        : <div className="studio-pay-actions">
            <p className="studio-plan-title"><LockSimple size={19} aria-hidden />Доступ для всей организации</p>
            <Link href="/#contact" className="studio-buy">Обсудить подключение <ArrowRight size={18} aria-hidden /></Link>
          </div>}
    </div>
    {!onBack && <div className="studio-frozen">
      <LockSimple size={19} aria-hidden />
      <textarea disabled rows={1} aria-label="Ваше сообщение" placeholder={shop ? 'Чат доступен после оплаты' : 'Чат пока недоступен'} />
      <span><ArrowUp size={18} weight="bold" aria-hidden /></span>
    </div>}
  </>;
}
