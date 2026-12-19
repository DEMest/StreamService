'use client';

import { useEffect } from 'react';

// Клавиатура Safari сдвигает видимую область, но оставляет прежнюю высоту
// layout viewport. На Android окно уже может быть уменьшено самим браузером.
export function useMobileViewport() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.visualViewport) return;
    const viewport = window.visualViewport;
    const root = document.documentElement;
    let pending = 0;
    function reset() {
      cancelAnimationFrame(pending);
      root.removeAttribute('data-keyboard');
      root.style.removeProperty('--visible-height');
      root.style.removeProperty('--keyboard-inset');
    }
    function update() {
      if (viewport.scale !== 1 || window.innerWidth >= 1024 ||
        !document.activeElement?.matches('input,textarea,[contenteditable=true]') ||
        window.innerHeight - viewport.height < 80) {
        if (root.hasAttribute('data-keyboard')) reset();
        return;
      }
      const active = document.activeElement;
      const panel = active.closest('dialog, .viewer-dialog, .watch-chat, .bout-chat');
      if (panel) {
        cancelAnimationFrame(pending);
        pending = requestAnimationFrame(() => {
          if (document.activeElement !== active) return;
          const field = active.getBoundingClientRect();
          const bounds = panel.getBoundingClientRect();
          const top = Math.max(bounds.top, viewport.offsetTop);
          const bottom = Math.min(bounds.bottom, viewport.offsetTop + viewport.height);
          if (field.bottom > bottom - 6 || field.top < top + 6) active.scrollIntoView({ block: 'center' });
        });
      }
      root.setAttribute('data-keyboard', '');
      root.style.setProperty('--visible-height', viewport.height + 'px');
      root.style.setProperty('--keyboard-inset', Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) + 'px');
    }
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
      reset();
    };
  }, []);
}
