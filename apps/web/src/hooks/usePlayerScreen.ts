'use client';

import { useEffect, useRef, useState } from 'react';

// В Safari на iPhone Fullscreen API для контейнера доступен не всегда.
// Растягиваем тот же контейнер, чтобы не потерять кадрирование, звук и позицию.
export function usePlayerScreen(autoLandscape = false) {
  const frame = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const [minimized, setMinimized] = useState(false);

  useEffect(() => {
    const changed = () => {
      if (!document.fullscreenElement) {
        setExpanded(false);
        setMinimized(landscape);
      }
    };
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, [landscape]);

  useEffect(() => {
    if (!autoLandscape) return;
    function resize() {
      if (document.activeElement?.matches('input:not([type=range]), textarea')) return;
      const wide = window.innerHeight < window.innerWidth && window.innerHeight <= 540 && window.innerWidth < 1024;
      setLandscape(wide);
      if (!wide) setMinimized(false);
    }
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [autoLandscape]);

  // Выход из ручного полноэкранного режима в портрете не отменяет следующий поворот.
  const full = expanded || (autoLandscape && landscape && !minimized);
  function close() {
    if (frame.current && document.fullscreenElement === frame.current) void document.exitFullscreen().catch(() => {});
    setExpanded(false);
    setMinimized(landscape);
  }
  useEffect(() => {
    if (!full) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [full, landscape]);

  function toggle() {
    if (full) return close();
    setExpanded(true);
    if (document.fullscreenEnabled && frame.current?.requestFullscreen) {
      // Если браузер отказал, остаёмся в режиме на всю видимую область.
      void frame.current.requestFullscreen().catch(() => {});
    }
  }

  return { frame, full, toggle, close };
}
