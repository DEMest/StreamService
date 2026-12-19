'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { X } from '@phosphor-icons/react';

// Нативный dialog удерживает фокус, блокирует фон и возвращает фокус на кнопку открытия.
export function MobileSheet({ title, children, onClose }: {
  title: string; children: ReactNode; onClose: () => void;
}) {
  const panel = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = panel.current;
    if (!node) return;
    node.showModal();
    return () => node.close();
  }, []);

  function dismiss() {
    const node = panel.current;
    if (!node || !node.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onClose();
      return;
    }
    const exit = node.animate([{ transform: 'translateY(12%)', opacity: 0 }], {
      duration: 130, easing: 'ease-in', fill: 'forwards',
    });
    exit.onfinish = () => { if (node.open) onClose(); };
  }

  return <dialog ref={panel} className="mobile-sheet liga-catalog" aria-label={title}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const { top, right, bottom, left } = event.currentTarget.getBoundingClientRect();
      if (event.clientY < top || event.clientY > bottom || event.clientX < left || event.clientX > right) dismiss();
    }}>
    <div className="sheet-heading">
      <h2>{title}</h2>
      <button type="button" aria-label="Закрыть" onClick={dismiss}><X size={20} aria-hidden /></button>
    </div>
    {children}
  </dialog>;
}
