import { X } from '@phosphor-icons/react';
import type { MouseEvent, ReactNode } from 'react';

const reasons = ['Неинтересно', 'Слишком часто', 'Не по теме'];

export function AdFrame({ feedbackOpen, onClose, onReason, children, overlay = false }: {
  feedbackOpen: boolean;
  onClose: (event: MouseEvent) => void;
  onReason: (reason: string, event: MouseEvent) => void;
  children: ReactNode;
  overlay?: boolean;
}) {
  return (
    <aside className={`ad-frame ${overlay ? 'ad-overlay' : 'mb-5'}`}>
      <div className="flex items-center justify-between pl-4 pr-1">
        <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ash)]">Реклама</span>
        <button type="button" onClick={onClose} aria-label={feedbackOpen ? 'Закрыть опрос' : 'Скрыть рекламу'}
          className="grid size-11 place-items-center rounded-full hover:bg-[var(--mist)]">
          <X size={17} weight="bold" aria-hidden />
        </button>
      </div>
      {feedbackOpen ? (
        <div className="px-4 pb-4 flex flex-col gap-3">
          <strong>Почему скрыли рекламу?</strong>
          <div className="flex flex-wrap gap-1.5">
            {reasons.map(reason => (
              <button key={reason} type="button" onClick={event => onReason(reason, event)}
                className="min-h-11 rounded-full bg-[var(--mist)] px-4 text-sm font-medium hover:bg-[var(--hair)]">
                {reason}
              </button>
            ))}
          </div>
        </div>
      ) : children}
    </aside>
  );
}
