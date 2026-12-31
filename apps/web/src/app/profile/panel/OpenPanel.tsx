'use client';

import { PageStatus } from '@/components/PageStatus';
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
    <PageStatus>
      {failed ? <>
        <h1 role="alert">Не удалось открыть кабинет</h1>
        <p className="ash">Повторите переход из профиля.</p>
        <a className="pill" href="/profile">Вернуться в профиль</a>
      </> : <p role="status">Открываем кабинет…</p>}
    </PageStatus>
  );
}
