import { useState } from 'react';
import { Eye, EyeSlash } from '@phosphor-icons/react';
import { LEGAL } from '@/lib/legal';
import type { ApiSchemas } from '@/lib/api';
import { AccountCountryField, RegistrationCountryHint } from './AccountCountryField';

export type Access =
  | { action: 'login' | 'register' | 'forgot-password' }
  | { action: 'verify-email' | 'reset-password'; token: string };

export const primary = 'viewer-primary w-full min-h-11 px-4 py-2 disabled:opacity-60';
export const secondary = 'viewer-secondary block w-full min-h-11 px-4 py-3 text-center';
export const field = 'w-full min-h-11 px-3';

export function LoginFields({ staffOnly = false }: { staffOnly?: boolean }) {
  const [visible, setVisible] = useState(false);
  return (
    <>
      <label className="block space-y-1.5 text-sm font-medium">
        <span>{staffOnly ? 'Служебный логин' : 'Почта или логин'}</span>
        <input required name="login" autoComplete="username" autoCapitalize="none" className={field} />
      </label>
      <div className="space-y-1.5">
        <label htmlFor="password" className="text-sm font-medium">Пароль</label>
        <div className="relative">
          <input required id="password" name="password" type={visible ? 'text' : 'password'}
            autoComplete="current-password" className={field + ' pr-12'} />
          <button type="button" aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
            onClick={() => setVisible(value => !value)}
            className="absolute inset-y-0 right-0 grid w-12 place-items-center text-zinc-600 hover:text-black">
            {visible ? <EyeSlash size={19} /> : <Eye size={19} />}
          </button>
        </div>
      </div>
    </>
  );
}

export function Consent() {
  return (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" name="consent" required className="mt-1 size-4 shrink-0" />
      <span>Соглашаюсь на обработку персональных данных в соответствии с{' '}
        <a className="underline" href="/legal/privacy" target="_blank" rel="noopener noreferrer">политикой конфиденциальности</a>
        {' '}и принимаю{' '}
        <a className="underline" href="/legal/terms" target="_blank" rel="noopener noreferrer">пользовательское соглашение</a>
      </span>
    </label>
  );
}

const labels = {
  login: ['Вход в аккаунт', 'Войти'],
  register: ['Регистрация', 'Зарегистрироваться'],
  'forgot-password': ['Восстановление пароля', 'Получить ссылку'],
  'verify-email': ['Подтверждение почты', 'Подтвердить и войти'],
  'reset-password': ['Новый пароль', 'Сменить пароль'],
};

export function AccountAccess({ access, change, submit, nickname }: {
  access: Access;
  nickname?: string;
  change: (next: Access) => void;
  submit: (action: Access['action'], body: unknown) => void;
}) {
  const { action } = access;
  const [title, button] = labels[action];
  const newPassword = action === 'register' || action === 'reset-password';

  function send(data: FormData) {
    const password = String(data.get('password'));
    const email = String(data.get('email')).trim();
    if (access.action === 'verify-email') {
      const countryCode = data.get('countryCode');
      submit(action, {
        token: access.token, password, ...(typeof countryCode === 'string' && { countryCode }),
      } satisfies ApiSchemas['AccountVerificationDto']);
    } else if ('token' in access) {
      submit(action, { token: access.token, password } satisfies ApiSchemas['AccountPasswordLinkDto']);
    } else if (action === 'register') {
      if (!data.has('consent')) return;
      submit(action, {
        displayName: String(data.get('displayName')).trim(), email, password, consent: true, consentVersion: LEGAL.version,
      } satisfies ApiSchemas['AccountRegistrationDto']);
    } else if (action === 'forgot-password') {
      submit(action, { email });
    } else {
      submit(action, { login: String(data.get('login')).trim(), password });
    }
  }

  return (
    <form key={action} method="post" className="space-y-3" onSubmit={event => {
      event.preventDefault();
      send(new FormData(event.currentTarget));
    }}>
      <p className="profile-form-title">{title}</p>
      {action === 'register' && (
        <input required name="displayName" autoComplete="name" aria-label="Имя" placeholder="Имя" maxLength={80}
          defaultValue={nickname} pattern=".*\S.*" className={field} />
      )}
      {action === 'login' ? (
        <LoginFields />
      ) : (action === 'register' || action === 'forgot-password') && (
        <input required name="email" type="email" autoComplete="email" autoCapitalize="none" maxLength={254}
          aria-label="Электронная почта" placeholder="Электронная почта" className={field} />
      )}
      {action === 'verify-email' && <p className="text-sm">Введите пароль, который вы указали при регистрации.</p>}
      {(newPassword || action === 'verify-email') && (
        <input required type="password" name="password" autoComplete={newPassword ? 'new-password' : 'current-password'}
          aria-label={newPassword ? 'Новый пароль' : 'Пароль'} placeholder={newPassword ? 'Не менее 8 символов' : 'Пароль'}
          minLength={8} maxLength={72}
          className={field} />
      )}
      {action === 'register' && <><RegistrationCountryHint /><Consent /></>}
      {action === 'verify-email' && <AccountCountryField />}
      <button type="submit" className={primary}>{button}</button>
      {action === 'login' ? (
        <>
          <button type="button" className={secondary} onClick={() => change({ action: 'register' })}>Создать аккаунт</button>
          <button type="button" className="min-h-11 w-full text-sm underline"
            onClick={() => change({ action: 'forgot-password' })}>Забыли пароль?</button>
        </>
      ) : (
        <button type="button" className={secondary} onClick={() => change({ action: 'login' })}>Назад</button>
      )}
    </form>
  );
}
