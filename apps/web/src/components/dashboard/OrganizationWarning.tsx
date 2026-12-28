'use client';

import { useEffect, useState } from 'react';
import type { ApiSchemas } from '@/lib/api';

type Security = ApiSchemas['OrganizationSecurityDto'];

export function OrganizationWarning({ status }: { status: Security }) {
  const key = 'organization-warning:' + status.orgId;
  const [until, setUntil] = useState<number>();
  useEffect(() => {
    try { setUntil(Number(localStorage.getItem(key)) || 0); }
    catch { setUntil(0); }
  }, [key]);
  useEffect(() => {
    if (!until || until <= Date.now()) return;
    const id = setTimeout(() => setUntil(0), until - Date.now());
    return () => clearTimeout(id);
  }, [until]);

  function tomorrow() {
    const next = new Date();
    next.setHours(24, 0, 0, 0);
    setUntil(next.getTime());
    try { localStorage.setItem(key, String(next.getTime())); }
    catch { /* Можно скрыть до закрытия страницы и без хранилища. */ }
  }

  if (status.action === 'protected' || until === undefined || until > Date.now()) return null;

  return (
    <aside className="studio-container mt-3" aria-label="Аккаунт организации уязвим">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
        <div className="min-w-0 flex-[1_1_26rem]">
          <strong>Аккаунт организации уязвим</strong>
          <p>Сейчас для входа в Студию достаточно пароля. {status.action === 'bind'
            ? 'Привяжите почту владельца, чтобы подтверждать вход с новых устройств кодом из письма.'
            : status.action === 'verify-owner' ? 'Попросите владельца подтвердить почту в личном профиле.'
            : 'Завершить переход на вход с кодом может владелец из личного профиля.'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4">
          <a className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
            href="/profile#organization-security" target="_blank" rel="noopener noreferrer">
            {status.action === 'bind' ? 'Привязать почту' : status.action === 'finish' ? 'Завершить переход' : 'Как защитить аккаунт'}
          </a>
          <button type="button" className="min-h-11" onClick={tomorrow}>Напомнить завтра</button>
        </div>
      </div>
    </aside>
  );
}
