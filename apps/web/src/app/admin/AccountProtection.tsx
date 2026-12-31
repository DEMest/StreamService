'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

type Staff = {
  id: string;
  login: string;
  main: boolean;
  role: 'superadmin' | 'ad_manager';
  email: string | null;
  emailVerifiedAt: string | null;
  activationPending: boolean;
  emailLoginRequired: boolean;
};

type Invitations = {
  enabled: boolean;
  pending: { orgId: string; expiresAt: string }[];
};

const path = '/v1/admin/owner-invitations';
const queryKey = ['owner-invitations-admin'];

export function useOwnerInvitations() {
  return useQuery({ queryKey, queryFn: () => api.get<Invitations>(path), retry: false });
}

export function CreateWithOwner({ done, cancel }: { done: (delivered?: boolean) => void; cancel: () => void }) {
  const [byId, setById] = useState(false);
  const create = useMutation({
    mutationFn: (data: FormData) => api.post<{ orgId: string; delivered?: boolean }>(path, {
      slug: String(data.get('slug')).trim(),
      ...(byId ? { publicId: String(data.get('publicId')).trim() } : { email: String(data.get('email')).trim() }),
    }),
    onSuccess: result => done(result.delivered),
  });
  return (
    <form method="post" className="studio-panel admin-form" onSubmit={event => {
      event.preventDefault();
      create.mutate(new FormData(event.currentTarget));
    }}>
      <div>
        <h2>Новая организация</h2>
        <p className="mt-1 text-sm text-studio-muted">
          Общего пароля не будет. Назначьте подтверждённый профиль по ID или отправьте приглашение на почту.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={byId ? 'studio-button' : 'studio-action'} aria-pressed={!byId}
          onClick={() => setById(false)}>Пригласить по почте</button>
        <button type="button" className={byId ? 'studio-action' : 'studio-button'} aria-pressed={byId}
          onClick={() => setById(true)}>Назначить по ID</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Адрес организации
          <input required name="slug" placeholder="sport-club" pattern="[a-z0-9][a-z0-9_\-]{0,62}"
            title="Строчные латинские буквы и цифры, после первого знака можно добавить дефис и подчёркивание"
            autoCapitalize="none" maxLength={63} />
        </label>
        {byId ? <label key="id">ID владельца
          <input required name="publicId" inputMode="numeric" placeholder="15 цифр" maxLength={32} />
        </label> : <label key="mail">Почта владельца
          <input required name="email" type="email" autoComplete="off" maxLength={254} />
        </label>}
      </div>
      <div className="admin-actions">
        <button type="button" className="studio-button" disabled={create.isPending} onClick={cancel}>Отмена</button>
        <button type="submit" className="studio-action" disabled={create.isPending}>
          {create.isPending ? 'Создаём…' : byId ? 'Создать и назначить' : 'Создать и пригласить'}
        </button>
      </div>
      {create.isError && <p role="alert">{create.error.message}</p>}
    </form>
  );
}

export function ResendInvitation({ orgId, expiresAt }: { orgId: string; expiresAt: string }) {
  const client = useQueryClient();
  const resend = useMutation({
    mutationFn: () => api.post<{ delivered: boolean }>(path + '/' + encodeURIComponent(orgId) + '/resend', {}),
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });
  return (
    <div className="mt-2 text-sm">
      <p>{Date.parse(expiresAt) <= Date.now() ? 'Приглашение истекло' : 'Ожидает владельца'}</p>
      <button type="button" className="min-h-11 underline" onClick={() => resend.mutate()} disabled={resend.isPending}>
        Отправить приглашение ещё раз
      </button>
      {resend.isError && <p role="alert">{resend.error.message}</p>}
      {resend.isSuccess && <p role="status">{resend.data.delivered ? 'Отправлено' : 'Не удалось отправить письмо'}</p>}
    </div>
  );
}

function StaffAddress({ user }: { user: Staff }) {
  const client = useQueryClient();
  const update = useMutation({
    mutationFn: (data: FormData) => api.post('/v1/admin/staff-email/' + encodeURIComponent(user.id), {
      email: String(data.get('email')).trim(), password: String(data.get('password')),
    }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin-staff-email'] }),
  });
  return (
    <div className="space-y-2 border-t border-studio-line py-3 text-sm">
      <p><strong>{user.login}</strong> · {user.main ? 'Главный администратор' :
        user.role === 'superadmin' ? 'Администратор' : 'Менеджер рекламы'}</p>
      {user.main || user.emailVerifiedAt ? <p className="break-all">{user.email}</p> : (
        <form className="grid items-end gap-3 sm:grid-cols-3" method="post" onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          update.mutate(new FormData(form));
          (form.elements.namedItem('password') as HTMLInputElement).value = '';
        }}>
          <label>Адрес сотрудника
            <input name="email" type="email" defaultValue={user.email ?? ''} required autoComplete="off" maxLength={254} />
          </label>
          <label>Ваш пароль
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <button type="submit" className="studio-button" disabled={update.isPending}>Назначить почту</button>
        </form>
      )}
      <p className="text-studio-muted">{user.emailLoginRequired && user.emailVerifiedAt ? 'Вход с кодом включён'
        : user.activationPending ? 'При активации сотрудник сам задаст пароль' : 'Ожидает подтверждения почты'}</p>
      {update.isError && <p role="alert">{update.error.message}</p>}
      {update.isSuccess && <p role="status">Адрес назначен. Сотрудник подтверждает его на странице входа.</p>}
    </div>
  );
}

export function StaffEmails() {
  const [open, setOpen] = useState(false);
  const staff = useQuery({
    queryKey: ['admin-staff-email'], enabled: open, gcTime: 0, retry: false,
    queryFn: () => api.get<Staff[]>('/v1/admin/staff-email'),
  });
  return (
    <section className="mb-6">
      <button type="button" className="studio-button" aria-expanded={open} onClick={() => setOpen(!open)}>Служебные аккаунты</button>
      {open && <div className="studio-panel admin-form mt-3">
        <p>На странице входа в кабинет сотрудник выбирает «Подтвердить служебную почту».
          После подтверждения понадобятся пароль и код из письма. Назначенный и подтверждённый адрес здесь изменить нельзя.</p>
        {staff.isPending && <p role="status">Загружаем…</p>}
        {staff.isError && <p role="alert">{staff.error.message} <button type="button" className="underline" onClick={() => staff.refetch()}>Повторить</button></p>}
        {staff.data?.map(user => <StaffAddress key={user.id} user={user} />)}
      </div>}
    </section>
  );
}
