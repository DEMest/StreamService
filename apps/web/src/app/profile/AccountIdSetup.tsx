import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { primary } from './AccountAccess';
import { AccountCountryField } from './AccountCountryField';

export function AccountIdSetup({ accountId }: { accountId: string }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(form: FormData) {
    const countryCode = form.get('countryCode');
    if (busy || typeof countryCode !== 'string' || !countryCode) return;
    setBusy(true);
    setError('');
    try {
      await api.post<ApiSchemas['AccountIdResultDto']>('/v1/auth/public-id', {
        accountId, countryCode,
      } satisfies ApiSchemas['AccountIdSelectionDto']);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['account-profile', accountId] }),
        client.invalidateQueries({ queryKey: ['me'] }),
      ]);
    } catch (reason) {
      setError(reason instanceof ApiRequestError ? reason.message : 'Не удалось получить номер. Попробуйте ещё раз.');
      if (reason instanceof ApiRequestError && reason.status === 409) {
        await client.invalidateQueries({ queryKey: ['account-id-countries'] });
      }
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={event => { event.preventDefault(); void save(new FormData(event.currentTarget)); }}>
    <fieldset className="min-w-0 space-y-3" disabled={busy}>
      <legend className="font-semibold">Ваш постоянный ID</legend>
      <AccountCountryField transfer />
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <button type="submit" className={primary}>{busy ? 'Сохраняем…' : 'Получить ID'}</button>
    </fieldset>
  </form>;
}
