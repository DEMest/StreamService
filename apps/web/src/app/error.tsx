'use client';

import { useEffect, useState } from 'react';
import { isPhoneBrowser } from '@/lib/phone';

const retryKey = 'last-chunk-reload';
const tabPaths = ['/', '/events', '/map', '/streams', '/profile'];

export default function PageError({ error }: { error: Error }) {
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (error.name !== 'ChunkLoadError' || !isPhoneBrowser() || !tabPaths.includes(window.location.pathname)) return;

    // App Router сохраняет отклонённый Promise чанка даже после reset().
    // Повторяем загрузку документа один раз, когда пик запросов уже прошёл.
    try {
      const lastRetry = sessionStorage.getItem(retryKey);
      if (lastRetry && Date.now() - Number(lastRetry) < 60_000) return;
    } catch {
      return;
    }

    const url = window.location.href;
    setRetrying(true);
    const timer = window.setTimeout(() => {
      if (window.location.href !== url) {
        setRetrying(false);
        return;
      }
      try {
        sessionStorage.setItem(retryKey, String(Date.now()));
      } catch {
        // Без метки в этой вкладке нельзя исключить цикл перезагрузок.
        setRetrying(false);
        return;
      }
      window.location.reload();
    }, 2_000);
    return () => window.clearTimeout(timer);
  }, [error]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-5 text-center">
      {retrying ? <p role="status">Загружаем страницу ещё раз…</p> : (
        <>
          <h1 className="text-xl font-semibold text-white" role="alert">Не удалось загрузить страницу</h1>
          <button type="button" className="min-h-11 rounded-xl bg-[#f7d155] px-4 font-semibold text-zinc-950"
            onClick={() => window.location.reload()}>
            Обновить страницу
          </button>
        </>
      )}
    </main>
  );
}
