'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiRequestError, type ApiSchemas } from '@/lib/api';
import { field, primary, secondary } from './AccountAccess';

export type Challenge = ApiSchemas['ChallengeDto'];
export type Code = ApiSchemas['VerifyCodeDto'];

export function failure(reason: unknown) {
  return reason instanceof ApiRequestError ? reason.message : 'Нет связи с сервером. Попробуйте ещё раз.';
}

export function timeLabel(raw: string) {
  return new Date(raw).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function EmailCode({ challenge, confirm, resend, cancel, canTrust, lost, submitLabel = 'Подтвердить' }: {
  challenge: Challenge;
  confirm: (input: Code, trust: boolean) => Promise<void>;
  resend?: () => Promise<Challenge>;
  cancel: () => void;
  canTrust?: boolean;
  lost?: () => void;
  submitLabel?: string;
}) {
  const [current, setCurrent] = useState(challenge);
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const left = Math.max(0, Math.ceil((Date.parse(current.resendAt) - now) / 1000));
  const expired = Date.parse(current.expiresAt) <= now;
  useEffect(() => {
    if (expired) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [expired]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setError('');
    setSent(false);
    setBusy(true);
    try {
      await action();
    } catch (reason) {
      setError(failure(reason));
      input.current?.select();
    } finally { setBusy(false); }
  }

  return (
    <form method="post" className="space-y-3" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const code = String(data.get('code'));
      if (expired || !/^\d{6}$/.test(code)) return;
      return run(() => confirm({ challengeId: current.challengeId, code }, !!canTrust && data.has('trust')));
    }}>
      <h2 className="profile-form-title">Введите код из письма</h2>
      <p className="break-words text-sm text-zinc-400">
        Отправили на <strong>{current.maskedEmail}</strong>.{' '}
        {expired ? 'Время вышло. Начните проверку заново.' :
          <>Код действует до {new Date(current.expiresAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}.</>}
      </p>
      <input ref={input} name="code" type="text" inputMode="numeric" autoComplete="one-time-code"
        aria-label="Шестизначный код" pattern="[0-9]{6}" maxLength={6} required autoFocus
        placeholder="000000" className={field + ' text-center font-mono text-2xl tracking-[.28em] tabular-nums'}
        onChange={event => { event.currentTarget.value = event.currentTarget.value.replace(/\D/g, '').slice(0, 6); }} />
      {canTrust && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 size-4 shrink-0" name="trust" />
          <span>Доверять этому устройству 30 дней
            <span className="block text-xs text-zinc-400">На общем компьютере оставьте флажок пустым.</span>
          </span>
        </label>
      )}
      {error && <p role="alert" className="text-sm">{error}</p>}
      {sent && <p role="status" className="text-sm">Код отправлен. Введите код из последнего письма.</p>}
      <button type="submit" className={primary} disabled={busy || expired}>{busy ? 'Подождите…' : submitLabel}</button>
      {resend && !expired && (
        <button type="button" className={secondary + ' disabled:opacity-60'} disabled={busy || left > 0}
          onClick={() => run(async () => {
            const next = await resend();
            setCurrent(next);
            setNow(Date.now());
            setSent(true);
            if (input.current) input.current.value = '';
            input.current?.focus();
          })}>
          {left > 0 ? `Отправить ещё раз через ${left} с` : 'Отправить ещё раз'}
        </button>
      )}
      <div className="flex flex-wrap justify-between gap-x-3 text-sm">
        <button type="button" disabled={busy} className="min-h-11 underline" onClick={cancel}>Назад</button>
        {lost && <button type="button" disabled={busy} className="min-h-11 underline" onClick={lost}>Нет доступа к почте?</button>}
      </div>
    </form>
  );
}

export function BackupCodes({ codes, done }: { codes: string[]; done: () => void }) {
  const [copied, setCopied] = useState('');
  return (
    <section className="min-w-0 space-y-3">
      <h2 className="profile-form-title">Сохраните резервные коды</h2>
      <p className="text-sm">Они понадобятся вместе с паролем, если вы потеряете доступ к почте.
        Каждый код сработает один раз. Храните их отдельно от почты и никому не передавайте.</p>
      <pre className="select-all whitespace-pre-wrap break-all rounded-xl bg-[var(--paper)] p-3 font-mono text-xs leading-6">{codes.join('\n')}</pre>
      <p className="text-sm text-zinc-400">После закрытия посмотреть эти коды снова не получится.</p>
      <button type="button" className={secondary} onClick={async () => {
        try {
          await navigator.clipboard.writeText(codes.join('\n'));
          setCopied('Скопировано');
        } catch { setCopied('Выделите и скопируйте коды вручную'); }
      }}>Скопировать коды</button>
      {copied && <p role="status" className="text-sm">{copied}</p>}
      <button type="button" className={primary} onClick={done}>Я сохранил коды</button>
    </section>
  );
}
