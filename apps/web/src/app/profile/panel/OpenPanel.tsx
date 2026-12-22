'use client';

import { useEffect, useState } from 'react';
import { enterPanel } from '@/lib/enterPanel';

export function OpenPanel({ path }: { path: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    void enterPanel(path, signal).catch(() => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [path]);

  return (
    <main className="viewer-page grid min-h-dvh place-content-center gap-4 p-5 text-center">
      {failed ? <>
        <p role="alert">Не удалось открыть кабинет. Повторите переход из профиля.</p>
        <a className="viewer-primary flex items-center justify-center" href="/profile">Вернуться в профиль</a>
      </> : <p role="status">Открываем кабинет…</p>}
    </main>
  );
}
