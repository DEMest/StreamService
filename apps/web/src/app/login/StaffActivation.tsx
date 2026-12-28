'use client';

import { useState } from 'react';
import { api, type ApiSchemas } from '@/lib/api';
import { field, primary, secondary } from '../profile/AccountAccess';
import { EmailCode, failure, type Challenge } from '../profile/EmailCode';

export function StaffActivation({ cancel, done }: { cancel: () => void; done: () => void }) {
  const [challenge, setChallenge] = useState<Challenge>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function activate(data: FormData) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setChallenge(await api.post<Challenge>('/v1/auth/staff/activate', {
        email: String(data.get('email')).trim(),
        login: String(data.get('login')).trim(),
        password: String(data.get('password')),
      } satisfies ApiSchemas['ActivateStaffDto']));
    } catch (reason) { setError(failure(reason)); }
    finally { setBusy(false); }
  }
  if (challenge) return <EmailCode challenge={challenge}
    resend={() => api.post('/v1/auth/staff/resend', { challengeId: challenge.challengeId })}
    cancel={() => setChallenge(undefined)} confirm={async input => {
      await api.post('/v1/auth/staff/confirm', input);
      done();
    }} />;

  return (
    <form className="space-y-4" method="post" onSubmit={event => {
      event.preventDefault();
      return activate(new FormData(event.currentTarget));
    }}>
      <h1 className="profile-form-title">Служебная почта</h1>
      <p className="text-sm">Укажите назначенный вам адрес и действующий пароль. При первой активации нового кабинета придумайте пароль от 8 символов.</p>
      <label className="block text-sm">Служебный логин
        <input required name="login" autoComplete="username" className={field} />
      </label>
      <label className="block text-sm">Назначенная почта
        <input required name="email" type="email" maxLength={254} autoComplete="email" className={field} />
      </label>
      <label className="block text-sm">Пароль
        <input required type="password" name="password" autoComplete="current-password" className={field} />
      </label>
      <p className="text-sm text-zinc-400">После подтверждения почты прежние сеансы завершатся. Для входа понадобится код из письма.</p>
      {error && <p role="alert" className="text-sm">{error}</p>}
      <button type="submit" className={primary} disabled={busy}>{busy ? 'Отправляем…' : 'Получить код'}</button>
      <button type="button" className={secondary} disabled={busy} onClick={cancel}>Назад</button>
    </form>
  );
}
