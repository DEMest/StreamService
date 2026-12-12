'use client';

import { useEffect, useState } from 'react';
import { api, ApiRequestError } from '@/lib/api';

type Action = 'verify-email' | 'reset-password' | 'forgot-password';

const labels: Record<Action, [string, string, string]> = {
  'verify-email': ['Подтвердите почту', 'Пароль, указанный при регистрации', 'Подтвердить'],
  'reset-password': ['Смена пароля', 'Новый пароль', 'Сохранить пароль'],
  'forgot-password': ['Восстановление пароля', 'Электронная почта', 'Отправить ссылку'],
};

export default function ProfileLink() {
  const [action, setAction] = useState<Action>();
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(location.hash.slice(1));
    const key = params.has('verifyEmail') ? 'verifyEmail' : 'resetPassword';
    const value = params.get(key);
    if (value !== null) {
      // Не оставляем одноразовую ссылку в адресной строке и истории.
      history.replaceState(history.state, '', location.pathname);
      if (!/^[\w-]{43}$/.test(value)) {
        setResult('Ссылка повреждена. Запросите новое письмо.');
        return;
      }
      setToken(value);
      setAction(key === 'verifyEmail' ? 'verify-email' : 'reset-password');
    } else {
      setAction(current => current ?? 'forgot-password');
    }
  }, []);

  const forgot = action === 'forgot-password';
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || busy) return;
    const value = String(new FormData(event.currentTarget).get('value'));
    setBusy(true);
    setError('');
    try {
      await api.post('/v1/auth/' + action, forgot ? { email: value.trim() } : { token, password: value });
      setToken('');
      setResult(forgot ? 'Если аккаунт существует, мы отправили ссылку на вашу почту.'
        : action === 'verify-email' ? 'Почта подтверждена. Вернитесь в приложение и войдите.'
          : 'Пароль изменён. Войдите в приложение с новым паролем.');
    } catch (e) {
      setError(e instanceof ApiRequestError && e.status < 500
        ? e.message : 'Не удалось связаться с сервером. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#0d0e10] px-6 text-white">
      <section className="w-full max-w-sm space-y-6">
        <p className="font-bold text-[#f7d154]">Liga Live</p>
        {result ? <p role="status">{result}</p> : action ? (
          <form onSubmit={submit} className="space-y-5">
            <h1 className="text-3xl font-bold">{labels[action][0]}</h1>
            <label className="block text-sm text-gray-300">
              {labels[action][1]}
              <input name="value" required type={forgot ? 'email' : 'password'}
                autoComplete={forgot ? 'email' : action === 'verify-email' ? 'current-password' : 'new-password'}
                minLength={forgot ? undefined : 8} maxLength={forgot ? 254 : 72}
                className="mt-2 block w-full rounded-xl bg-[#1f2229] p-4 text-base text-white" />
            </label>
            {error && <p role="alert" className="text-red-300">{error}</p>}
            <button disabled={busy} className="w-full rounded-full bg-[#f7d154] p-3 font-semibold text-black disabled:opacity-50">
              {busy ? 'Отправляем…' : labels[action][2]}
            </button>
          </form>
        ) : <p>Открываем форму…</p>}
      </section>
    </main>
  );
}
