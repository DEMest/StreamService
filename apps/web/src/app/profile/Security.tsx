'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import { primary, secondary } from './AccountAccess';
import { EmailCode, failure, timeLabel, type Challenge } from './EmailCode';
import { Recovery } from './Recovery';

type User = ApiSchemas['CurrentUserDto'];

export function Security({ me }: { me: User }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="space-y-3">
      <button type="button" className={secondary} aria-expanded={open} onClick={() => setOpen(!open)}>Безопасность</button>
      {open && <SecuritySettings me={me} />}
    </section>
  );
}

function SecuritySettings({ me }: { me: User }) {
  const devices = useQuery({
    queryKey: ['devices', me.role, me.sub],
    queryFn: ({ signal }) => api.get<ApiSchemas['DevicesDto']>('/v1/auth/devices', { signal }),
    retry: false, gcTime: 0,
  });
  const [purpose, setPurpose] = useState<'backup' | 'change'>();
  const [challenge, setChallenge] = useState<Challenge>();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function change(action: 'renew' | 'forget' | 'revoke' | 'revoke-others', id?: string) {
    if (busy) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (action === 'renew') {
        setChallenge(await api.post<Challenge>('/v1/auth/devices/renew', {}));
        return;
      }
      await api.post('/v1/auth/devices/' + action, id ? { id } : {});
      setAsk(false);
      setNotice(action === 'revoke-others' ? 'Вы вышли на всех других устройствах.' :
        action === 'forget' ? 'При следующем входе понадобится код.' : 'Доступ устройства отозван.');
      await devices.refetch();
    } catch (reason) { setError(failure(reason)); }
    finally { setBusy(false); }
  }

  if (purpose) return <Recovery purpose={purpose} cancel={() => setPurpose(undefined)} />;
  if (challenge) return <EmailCode challenge={challenge}
    resend={() => api.post('/v1/auth/devices/resend', { challengeId: challenge.challengeId })}
    cancel={() => setChallenge(undefined)}
    confirm={async input => {
      await api.post('/v1/auth/devices/confirm', input);
      setChallenge(undefined);
      setNotice('Устройство подтверждено ещё на 30 дней.');
      await devices.refetch();
    }} />;
  if (devices.isPending) return <p role="status">Загружаем устройства…</p>;
  if (devices.isError) return <p role="alert">Не удалось загрузить устройства.{' '}
    <button type="button" onClick={() => devices.refetch()} className="min-h-11 underline">Повторить</button>
  </p>;
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3 text-sm">
      <legend className="text-base font-semibold">Устройства</legend>
      {devices.data.devices.map(row => (
        <div key={row.id} className="rounded-2xl bg-[var(--paper)] p-3">
          <h3 className="font-semibold">{row.detailsPending ? 'Устройство пока неизвестно' : row.clientLabel}</h3>
          {row.current && <p className="font-medium text-[var(--blue)]">Это устройство</p>}
          <p className="text-zinc-400">{row.detailsPending
            ? 'Данные появятся, когда этим сеансом снова воспользуются.'
            : <>{row.active ? 'Активность' : 'Вход завершён · подтверждено'} · {timeLabel(row.lastSeenAt)}</>}</p>
          {row.trustedUntil ? <p>Доверие до {timeLabel(row.trustedUntil)}</p> :
            row.verifiedUntil && <p>Следующая проверка до {timeLabel(row.verifiedUntil)}</p>}
          {row.current && row.trustedUntil && <div className="flex flex-wrap gap-x-4">
            <button type="button" className="min-h-11 text-left underline" onClick={() => change('renew')}>Подтвердить устройство заново</button>
            <button type="button" className="min-h-11 text-left underline" onClick={() => change('forget')}>Забыть это устройство</button>
          </div>}
          {!row.current && <button type="button" className="min-h-11 text-red-300 underline" onClick={() => change('revoke', row.id)}>
            {row.active ? 'Завершить сеанс' : 'Отозвать доверие'}
          </button>}
        </div>
      ))}
      {!devices.data.devices.length && <p>Нет активных устройств.</p>}
      {ask ? (
        <div className="space-y-2">
          <p>Завершить остальные сеансы и отозвать доверие на других устройствах? Здесь вы останетесь в аккаунте.</p>
          <button type="button" className={primary} onClick={() => change('revoke-others')}>Выйти на остальных</button>
          <button type="button" className={secondary} onClick={() => setAsk(false)}>Отмена</button>
        </div>
      ) : <button type="button" className={secondary} onClick={() => setAsk(true)}>Выйти на всех других устройствах</button>}
      {busy && <p role="status">Подождите…</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {me.emailLoginRequired && me.account && !me.account.technical && !me.account.needsConsent && <>
        <button type="button" className={secondary} onClick={() => setPurpose('change')}>Сменить почту</button>
        <button type="button" className={secondary} onClick={() => setPurpose('backup')}>Получить новые резервные коды</button>
      </>}
    </fieldset>
  );
}
