'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

// На iPhone системный полноэкранный режим для контейнера доступен не всегда.
// Тогда остаёмся в том же плеере на всю видимую область, с кадрированием и табло.
export function useFullscreenFrame(full: boolean, close: () => void) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!full) {
      if (frame.current && document.fullscreenElement === frame.current) void document.exitFullscreen().catch(() => {});
      return;
    }
    const changed = () => { if (!document.fullscreenElement) close(); };
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, [full, close]);
  function request() {
    if (document.fullscreenEnabled && frame.current?.requestFullscreen) {
      void frame.current.requestFullscreen().catch(() => {});
    }
  }
  return { frame, request };
}

export function usePlayerScreen(autoLandscape = false) {
  const [expanded, setExpanded] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const [minimized, setMinimized] = useState(false);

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
  const close = useCallback(() => {
    setExpanded(false);
    setMinimized(landscape);
  }, [landscape]);
  const { frame, request } = useFullscreenFrame(full, close);
  useEffect(() => {
    if (!full) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [full, close]);

  function toggle() {
    if (full) return close();
    setExpanded(true);
    request();
  }

  return { frame, full, toggle, close };
}
