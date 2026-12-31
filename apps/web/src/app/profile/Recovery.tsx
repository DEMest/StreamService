'use client';

import { useState } from 'react';
import { api, type ApiSchemas } from '@/lib/api';
import { field, primary } from './AccountAccess';
import { BackupCodes, EmailCode, failure, timeLabel, type Challenge, type Code } from './EmailCode';

type Purpose = 'change' | 'backup' | 'lost';
type Grant = ApiSchemas['GrantDto'];

export function Recovery({ purpose, cancel }: { purpose: Purpose; cancel: () => void }) {
  const [grant, setGrant] = useState<Grant>();
  const [email, setEmail] = useState('');
  const [challenge, setChallenge] = useState<Challenge>();
  const [codes, setCodes] = useState<string[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const lost = purpose === 'lost';

  function sendAddress(grant: Grant, email: string) {
    return api.post<Challenge>('/v1/auth/recovery/address', { grant: grant.grant, email });
  }

  async function begin(data: FormData) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const password = String(data.get('password'));
      if (grant) {
        const nextEmail = String(data.get('email')).trim();
        setEmail(nextEmail);
        setChallenge(await sendAddress(grant, nextEmail));
      } else if (lost) {
        setGrant(await api.post<Grant>('/v1/auth/recovery/start', {
          email: String(data.get('email')).trim(), password, recoveryCode: String(data.get('recoveryCode')),
        } satisfies ApiSchemas['RecoveryStartDto']));
      } else {
        setChallenge(await api.post<Challenge>('/v1/auth/recovery/begin', { password, purpose }));
      }
    } catch (reason) { setError(failure(reason)); }
    finally { setBusy(false); }
  }

  async function confirm(input: Code) {
    if (grant) {
      await api.post('/v1/auth/recovery/confirm', { ...input, grant: grant.grant });
      setDone(true);
    } else if (purpose === 'backup') {
      const result = await api.post<ApiSchemas['RecoveryCodesDto']>('/v1/auth/recovery/codes', input);
      setCodes(result.recoveryCodes);
    } else {
      setGrant(await api.post<Grant>('/v1/auth/recovery/change', input));
    }
    setChallenge(undefined);
  }

  if (done) return (
    <div className="space-y-3">
      <p role="status">Почта изменена. Все устройства вышли из аккаунта. Войдите с новым адресом и сохраните новые резервные коды.</p>
      <button type="button" className={primary} onClick={() => window.location.replace('/profile')}>Ко входу</button>
    </div>
  );
  if (codes) return <BackupCodes codes={codes} done={cancel} />;
  if (challenge) return (
    <EmailCode challenge={challenge} confirm={confirm} cancel={() => setChallenge(undefined)}
      resend={() => grant
        ? api.post('/v1/auth/recovery/resend-address', { grant: grant.grant, challengeId: challenge.challengeId })
        : api.post('/v1/auth/recovery/resend', { purpose, challengeId: challenge.challengeId })}
      submitLabel={grant ? 'Сменить почту и выйти на всех устройствах' : purpose === 'backup' ? 'Заменить коды' : 'Продолжить'} />
  );
  return (
    <form key={grant ? 'address' : purpose} method="post" className="space-y-3" onSubmit={event => {
      event.preventDefault();
      return begin(new FormData(event.currentTarget));
    }}>
      <h2 className="profile-form-title">{grant ? 'Новая почта' :
        lost ? 'Восстановление доступа' : purpose === 'change' ? 'Смена почты' : 'Замена резервных кодов'}</h2>
      {grant ? (
        <p className="text-sm">Подтвердите новый адрес до {timeLabel(grant.expiresAt)}. До подтверждения действует прежняя почта.
          После смены выйдем на всех устройствах.</p>
      ) : lost ? (
        <p className="text-sm">Укажите прежнюю почту, пароль и один сохранённый код. Он будет использован сразу.
          Если пароля или кода нет, сначала восстановите ящик у почтового провайдера.</p>
      ) : (
        <p className="text-sm">Введите пароль и подтвердите действие кодом из письма.{' '}
          {purpose === 'backup' ? 'После замены прежние коды перестанут действовать.' : 'Затем подтвердите новый адрес.'}</p>
      )}
      {(grant || lost) && <label className="block text-sm">
        {grant ? 'Новый адрес' : 'Прежняя почта'}
        <input required type="email" name="email" defaultValue={grant ? email : ''} className={field}
          autoComplete={grant ? 'email' : 'username'} maxLength={254} />
      </label>}
      {!grant && <label className="block text-sm">Пароль
        <input required type="password" name="password" className={field} autoComplete="current-password" />
      </label>}
      {!grant && lost && <label className="block text-sm">Резервный код
        <input required type="text" name="recoveryCode" className={field} maxLength={64} autoComplete="off" />
      </label>}
      {error && <p role="alert" className="text-sm">{error}</p>}
      <button type="submit" className={primary} disabled={busy}>{busy ? 'Подождите…' : !grant && lost ? 'Продолжить' : 'Получить код'}</button>
      <button type="button" disabled={busy} className="min-h-11 w-full text-sm underline" onClick={cancel}>Отмена</button>
    </form>
  );
}
