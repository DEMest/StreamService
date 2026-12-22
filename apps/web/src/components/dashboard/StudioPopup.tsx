'use client';

import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';

export function StudioPopup({ trigger, close, id, className = '', children }: {
  trigger: RefObject<HTMLButtonElement>;
  close: () => void;
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = panel.current;
    const button = trigger.current;
    if (!node || !button) return;
    // Под плавающей навигацией нельзя нажать последнюю строку меню.
    const dock = document.querySelector('.studio-header .af-dock');
    const bottom = dock && getComputedStyle(dock).position === 'fixed' ? dock.getBoundingClientRect().top : innerHeight;
    const rect = button.getBoundingClientRect();
    const below = bottom - rect.bottom;
    node.toggleAttribute('data-above', below < node.offsetHeight + 10 && rect.top > below);
    node.scrollIntoView({ block: 'nearest' });
  }, [trigger]);

  useEffect(() => {
    if (!panel.current) return;
    function outside({ target }: Event) {
      if (target instanceof Node && !panel.current?.contains(target) && !trigger.current?.contains(target)) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close();
      trigger.current?.focus();
    }
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside, { capture: true });
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside, { capture: true });
      document.removeEventListener('focusin', outside);
    };
  }, [trigger, close]);

  return <div id={id} ref={panel} className={('studio-popup ' + className).trim()}>{children}</div>;
}
