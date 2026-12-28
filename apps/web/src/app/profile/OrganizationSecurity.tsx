'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { LEGAL } from '@/lib/legal';
import { AccountCountryField } from './AccountCountryField';
import { Consent, field, primary, secondary } from './AccountAccess';
import { EmailCode, failure, timeLabel, type Challenge } from './EmailCode';

type Security = ApiSchemas['OrganizationSecurityDto'];
type Grant = ApiSchemas['OwnershipGrantDto'];

export function OrganizationSecurity({ status, refresh }: { status: Security; refresh: () => Promise<void> }) {
  const section = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [register, setRegister] = useState(false);
  const [challenge, setChallenge] = useState<Challenge>();
  const [grant, setGrant] = useState<Grant>();
  const [expired, setExpired] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [finished, setFinished] = useState(false);
  const bind = status.action === 'bind';
  const base = '/v1/auth/org-link/' + encodeURIComponent(status.orgId) + '/';
  const live = useQuery({
    queryKey: ['ownership-status', status.orgId],
    queryFn: ({ signal }) => api.get<ApiSchemas['OwnershipStatusDto']>(base + 'status', { signal }),
    enabled: !!grant && !expired && !finished, gcTime: 0, retry: false, refetchInterval: 10_000,
  });

  useEffect(() => {
    if (window.location.hash === '#organization-security') {
      section.current?.scrollIntoView({ block: 'start' });
      setOpen(true);
    }
  }, []);
  useEffect(() => {
    if (!grant) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, Date.parse(grant.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [grant]);

  async function run(action: () => Promise<void>) {
    if (working) return;
    setError('');
    setWorking(true);
    try { await action(); }
    catch (reason) { setError(failure(reason)); }
    finally { setWorking(false); }
  }

  function cancel() {
    return run(async () => {
      const token = grant?.grant ?? challenge?.challengeId;
      if (token) await api.post(base + 'cancel', { grant: token });
      setChallenge(undefined);
      setGrant(undefined);
      setExpired(false);
      setOpen(false);
    });
  }

  async function start(data: FormData) {
    const input: ApiSchemas['StartOwnershipDto'] = { password: String(data.get('password')) };
    if (bind) {
      input.orgPassword = String(data.get('orgPassword'));
      input.email = String(data.get('email')).trim();
      if (register) {
        if (!data.has('consent')) return;
        input.registration = {
          displayName: String(data.get('displayName')).trim(), countryCode: String(data.get('countryCode')),
          consent: true, consentVersion: LEGAL.version,
        };
      }
    }
    setChallenge(await api.post<Challenge>(base + 'start', input));
  }

  function finish() {
    if (!grant) return;
    return run(async () => {
      try {
        await api.post(base + 'finish', { grant: grant.grant });
      } catch (reason) {
        if (reason instanceof ApiRequestError && reason.code === 'BROADCAST_OPEN') await live.refetch();
        throw reason;
      }
      setFinished(true);
      if (bind) {
        // Сервер уже отозвал общий вход. Очищаем старые cookie и обновляем остальные вкладки.
        await api.post('/v1/auth/logout', {});
      } else await refresh();
    });
  }

  const busy = live.data?.busy ?? grant?.busy;
  return (
    <section ref={section} id="organization-security" className="scroll-mt-24 space-y-3 rounded-2xl bg-[var(--paper)] p-4 text-sm">
      <h2 className="break-words text-base font-semibold">Защита организации · {status.name}</h2>
      {finished ? (
        <div className="space-y-3">
          <p role="status">Общий вход отключён. Войдите по личной почте и выберите организацию в профиле.</p>
          <a href="/profile" className={secondary}>К личному профилю</a>
        </div>
      ) : status.action === 'protected' ? (
        <p>Почта владельца подтверждена. Вход по паролю организации отключён.</p>
      ) : status.action === 'verify-owner' ? (
        <p>Владельцу нужно подтвердить адрес по ссылке из письма о регистрации и выбрать организацию в личном профиле.</p>
      ) : status.action === 'owner' ? (
        <p>Владелец уже назначен. После эфира войдите в его личный профиль, выберите эту организацию и завершите переход.
          Вход в другой аккаунт сменит сессию во всех вкладках сайта.</p>
      ) : !open ? (
        <button type="button" className={secondary} onClick={() => setOpen(true)}>
          {bind ? 'Привязать почту' : 'Завершить переход'}
        </button>
      ) : grant ? (
        <div className="space-y-3">
          <p className="break-words">Владельцем «{grant.organization}» станет <strong>{grant.displayName}</strong> · {challenge?.maskedEmail}.</p>
          <p>Прежний логин и технический адрес перестанут работать на всех устройствах.
            Доступы сотрудников и ключи вещания сохранятся.</p>
          {expired ? <p role="alert">Срок проверки истёк. Начните привязку заново.</p> :
            <p>Подтверждение действует до {timeLabel(grant.expiresAt)}.</p>}
          {!expired && (live.isError ? <p role="alert">Не удалось проверить эфир.{' '}
            <button type="button" className="min-h-11 underline" onClick={() => live.refetch()}>Повторить</button>
          </p> : busy ? <p role="status">Идёт эфир или открыта запись, в том числе на паузе.
            После завершения вернитесь к подтверждению.</p> : live.isPending && <p role="status">Проверяем эфир…</p>)}
          <button type="button" className={primary} onClick={finish} disabled={working || expired || !live.isSuccess || !!busy}>
            Подтвердить и отключить вход по паролю организации
          </button>
          <button type="button" className={secondary} disabled={working} onClick={cancel}>Отменить привязку</button>
        </div>
      ) : challenge ? (
        <EmailCode challenge={challenge}
          resend={() => api.post(base + 'resend', { challengeId: challenge.challengeId })}
          cancel={cancel} confirm={async input => {
            setGrant(await api.post<Grant>(base + 'verify', input));
          }} />
      ) : (
        <form method="post" className="space-y-3" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          return run(() => start(data));
        }}>
          {bind && <>
            <p>Владельцем станет тот, кто первым завершит привязку. Если пароль знают несколько человек, заранее договоритесь, кто это сделает.</p>
            <label className="block">Пароль организации
              <input required type="password" autoComplete="current-password" name="orgPassword" className={field} />
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" aria-pressed={!register} className={register ? secondary : primary} onClick={() => setRegister(false)}>Уже есть профиль</button>
              <button type="button" aria-pressed={register} className={register ? primary : secondary} onClick={() => setRegister(true)}>Создать профиль</button>
            </div>
            <label className="block">Личная почта владельца
              <input required type="email" autoComplete="username" name="email" className={field} maxLength={254} />
            </label>
            {register && <label className="block">Имя
              <input required name="displayName" autoComplete="name" className={field} maxLength={80} />
            </label>}
          </>}
          <label className="block">{register ? 'Новый пароль профиля' : 'Пароль личного профиля'}
            <input key={String(register)} required type="password" name="password" className={field}
              minLength={register ? 8 : 1} maxLength={72} autoComplete={register ? 'new-password' : 'current-password'} />
          </label>
          {register && <><AccountCountryField /><Consent /></>}
          <p className="text-zinc-400">Проверка почты не прервёт работу Студии. После эфира потребуется отдельное подтверждение перехода.</p>
          <button type="submit" className={primary} disabled={working}>{working ? 'Отправляем…' : 'Получить код'}</button>
          <button type="button" className={secondary} disabled={working} onClick={cancel}>Отмена</button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function OwnerInvitations({ accountId, enableCode, refresh }: {
  accountId: string;
  enableCode: boolean;
  refresh: () => Promise<void>;
}) {
  const invitations = useQuery({
    queryKey: ['owner-invitations', accountId],
    queryFn: ({ signal }) => api.get<ApiSchemas['OwnerInvitationsDto']>('/v1/auth/owner-invitations', { signal }),
    retry: false, gcTime: 0,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (invitations.isPending) return <p role="status">Загружаем приглашения…</p>;
  if (invitations.isError) return <button className={secondary} onClick={() => invitations.refetch()}>Загрузить приглашения владельца</button>;
  return (
    <>
      {invitations.data.invitations.map(invite => <section key={invite.orgId} className="space-y-2 text-sm">
        <p>Вас приглашают стать владельцем «{invite.name}». Приглашение действует до {timeLabel(invite.expiresAt)}.</p>
        {enableCode && <p>После принятия включится вход с кодом из письма. На всех устройствах понадобится войти заново.
          Дождитесь окончания эфира.</p>}
        <button type="button" className={primary} disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            await api.post('/v1/auth/owner-invitations/' + encodeURIComponent(invite.orgId) + '/accept', {});
            if (!enableCode) await invitations.refetch();
            await refresh();
          } catch (reason) { setError(failure(reason)); }
          finally { setBusy(false); }
        }}>Стать владельцем</button>
      </section>)}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
