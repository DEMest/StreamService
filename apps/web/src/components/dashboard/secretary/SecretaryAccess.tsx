'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiSchemas } from '@/lib/api';
import { InvitationRecipient, InvitationQR, formatPublicId, type Recipient } from '@/components/InvitationRecipient';
import { CopyButton } from '../CopyButton';
import { useStudioConfirm } from '../StudioConfirm';
import { buttonClass, Field, inputClass, panelClass, primaryClass, studioEventsUrl } from '../tournament/StudioFields';
import { basicDeskUrl, organizerUrl, subscriptionEnd, venueLabel, type Access } from './secretary';

const date = (value: string) => new Date(value).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
type Change = (request: () => Promise<unknown>) => Promise<boolean>;
type Props = { data: Access; change: Change };

export function useSecretaryAccess(eventId: string, canAssign: boolean) {
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['secretary-access', eventId],
    queryFn: ({ signal }) => api.get<Access>(`${studioEventsUrl}/${eventId}/secretaries`, { signal }),
    enabled: canAssign, retry: false, gcTime: 0, refetchInterval: 8_000,
  });
  // Пароль подтверждения живёт только на время запроса, вне кэша мутаций.
  const change: Change = async request => {
    if (!canAssign || sending.current) return false;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await request();
      return true;
    } catch (reason) {
      setError(reason);
      return false;
    } finally {
      await Promise.all([
        query.refetch(),
        client.invalidateQueries({ queryKey: ['secretary-board', eventId] }),
        client.invalidateQueries({ queryKey: ['secretary-requests'] }),
        client.invalidateQueries({ queryKey: ['studio-scoreboard', eventId] }),
      ]);
      sending.current = false;
      setBusy(false);
    }
  };
  return { query, busy, error, change };
}

export function SecretaryProfile({ data, change }: Props) {
  const confirm = useStudioConfirm();
  const { eventId, secretaryProfile, locked, ended, enabled, secretaryUntil, canActivate } = data;
  const path = `${studioEventsUrl}/${eventId}/secretary-profile`;
  const activate = (profile: 'greco-roman-v1' | null) => change(() =>
    api.put(path, { profile } satisfies ApiSchemas['SecretaryProfileInputDto']));
  return <section className={`${panelClass} space-y-3 text-sm text-studio-label`}>
    <h2 className="text-lg font-semibold text-studio-title">Спортивная борьба · Греко-римская</h2>
    {!ended && !enabled && !canActivate && !locked && <>
      <p>Подписка на «Секретарь» действует для всех турниров организации. Подключите её, чтобы назначать секретарей и вести счёт по правилам борьбы.</p>
      <Link href="/#contact" className={buttonClass}>Обсудить подключение</Link>
    </>}
    {locked && <p>После первой схватки менять профиль нельзя.</p>}
    {secretaryUntil && <p>Подписка по {subscriptionEnd(secretaryUntil)}</p>}
    {!secretaryProfile && canActivate && !ended && <>
      <p>После старта первой схватки или записи результата профиль закрепится до конца турнира.</p>
      <button type="button" className={primaryClass} onClick={() => void activate('greco-roman-v1')}>Включить профиль</button>
    </>}
    {secretaryProfile && !locked && !ended && <button type="button" className={buttonClass} onClick={() => {
      void confirm('Вернуться к базовому табло? Все назначения и приглашения этого турнира будут отозваны.', 'Вернуться').then(accepted => {
        if (accepted) void activate(null);
      });
    }}>Вернуться к базовому табло</button>}
    {!secretaryProfile && <Link href={basicDeskUrl(eventId)} className={`${buttonClass} ml-2`}>Базовое табло</Link>}
  </section>;
}

function ConfirmPassword() {
  return <Field label="Ваш пароль для подтверждения">
    <input required type="password" autoComplete="current-password" name="password" className={inputClass} />
  </Field>;
}

function Invite({ data, change }: Props) {
  const [open, setOpen] = useState(false);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [selected, setSelected] = useState<Access['venues']>([]);
  const [created, setCreated] = useState<ApiSchemas['SecretaryInvitationLinkDto']>();
  if (created) return <section className={`${panelClass} space-y-3 break-words text-sm`}>
    <h2 className="text-lg font-semibold text-studio-title">Приглашение секретаря</h2>
    <p>Передайте ссылку или QR. После подачи заявки проверьте имя и ID в разделе «Доступ».</p>
    <p>Действует до {date(created.expiresAt)}</p>
    <InvitationQR link={created.link} />
    <div className="flex gap-2">
      <input className={inputClass} aria-label="Ссылка на приглашение" readOnly value={created.link} onFocus={e => e.target.select()} />
      <CopyButton value={created.link} label="Копировать ссылку" />
    </div>
    <button type="button" className={buttonClass} onClick={() => setCreated(undefined)}>Готово</button>
  </section>;
  if (!open) return <button type="button" className={primaryClass} onClick={() => setOpen(true)}>
    Добавить секретаря
  </button>;

  // Автообновление пульта не должно незаметно изменить версии в подтверждаемом списке.
  const stale = selected.some(v => data.venues.find(item => item.id === v.id)?.assignmentVersion !== v.assignmentVersion);
  function close() {
    setOpen(false);
    setRecipient(null);
    setSelected([]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected.length || !recipient || stale) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const targets = {
      venueIds: selected.map(v => v.id), assignmentVersions: selected.map(v => v.assignmentVersion),
      password: String(fields.get('password')),
    } satisfies ApiSchemas['SecretaryInvitationTargetsDto'];
    form.querySelector<HTMLInputElement>('input[name="password"]')!.value = '';
    const path = `${studioEventsUrl}/${data.eventId}/secretary-invitations`;
    if (await change(async () => {
      if (recipient.mode === 'link') {
        setCreated(await api.post<ApiSchemas['SecretaryInvitationLinkDto']>(path + '/link', targets));
      } else {
        const to = recipient.mode === 'email' ? { email: recipient.email, createAccount: fields.has('createAccount') }
          : { publicId: recipient.publicId };
        await api.post(path, { ...targets, ...to } satisfies ApiSchemas['SecretaryInvitationInputDto']);
      }
    })) close();
  }
  return <form method="post" aria-label="Приглашение секретаря" className={`${panelClass} space-y-4`} onSubmit={submit}>
    <h2 className="text-lg font-semibold text-studio-title">Добавить секретаря</h2>
    <p className="text-sm text-studio-label">{[data.orgName, data.title].filter(Boolean).join(' · ')}</p>
    <InvitationRecipient eventId={data.eventId} value={recipient} onChange={setRecipient} />
    {recipient?.mode === 'email' && <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name="createAccount" className="size-4" /> Добавить в письмо инструкцию по регистрации
    </label>}
    <fieldset className="min-w-0">
      <legend className="font-medium">Ковры</legend>
      <button type="button" className="min-h-11 text-sm underline" onClick={() => setSelected(data.venues)}>
        Выбрать все
      </button>
      <div className="grid gap-x-3 sm:grid-cols-2">
        {data.venues.map(venue => <label key={venue.id} className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 shrink-0" checked={selected.some(v => v.id === venue.id)}
            onChange={event => setSelected(event.target.checked ? [...selected, venue] : selected.filter(v => v.id !== venue.id))} />
          {venueLabel(venue)} · {venue.secretaryName ?? 'Организатор'}
        </label>)}
      </div>
    </fieldset>
    {stale && <p role="alert" className="text-sm text-studio-warning">
      Назначения изменились. <button type="button" className="underline" onClick={() => setSelected([])}>Выбрать ковры заново</button>
    </p>}
    <p className="text-sm text-studio-muted">{recipient?.mode === 'link'
      ? 'Ссылка действует 24 часа. Новая ссылка на те же ковры закроет предыдущую вместе с заявкой.'
      : 'Управление перейдёт после принятия приглашения. У получателя есть 24 часа.'}</p>
    <ConfirmPassword />
    <div className="flex flex-wrap gap-2">
      <button type="submit" className={primaryClass} disabled={!selected.length || !recipient || stale}>
        {recipient?.mode === 'link' ? 'Создать ссылку' : 'Отправить приглашение'}
      </button>
      <button type="button" className={buttonClass} onClick={close}>Отмена</button>
    </div>
  </form>;
}

function Pending({ data, change, invite }: Props & { invite: Access['invitations'][number] }) {
  const confirm = useStudioConfirm();
  const url = `${studioEventsUrl}/${data.eventId}/secretary-invitations/${invite.id}`;
  const name = invite.email ?? invite.displayName ?? 'Одноразовая ссылка';
  const cancel = invite.applicant ? 'Отклонить заявку' : 'Отменить приглашение';
  return <li className="space-y-2 break-words py-3 text-sm">
    <p className="font-medium">{invite.applicant && 'Заявка · '}{name}{invite.publicId && ` · ${formatPublicId(invite.publicId)}`}</p>
    <p className="text-studio-label">{data.venues.filter(v => invite.venueIds.includes(v.id)).map(venueLabel).join(', ')}</p>
    {invite.status === 'conflict' ? <p className="text-studio-warning">Назначения изменились. Отправьте новое приглашение.</p>
      : <p className="text-studio-muted">Ожидает · до {date(invite.expiresAt)}</p>}
    {invite.applicant && invite.status === 'pending' && data.enabled && <form method="post"
      className="flex flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault();
        const password = String(new FormData(event.currentTarget).get('password'));
        event.currentTarget.reset();
        void change(() => api.post(url + '/approve', { password } satisfies ApiSchemas['SecretaryPasswordDto']));
      }}>
      <ConfirmPassword />
      <button className={primaryClass} type="submit">Подтвердить заявку</button>
    </form>}
    <button type="button" className={buttonClass} onClick={() => {
      void confirm(`${cancel}? ${name}`, cancel, 'Оставить').then(accepted => {
        if (accepted) void change(() => api.delete(url));
      });
    }}>{cancel}</button>
  </li>;
}

function Assignment({ data, change, venue }: Props & { venue: Access['venues'][number] }) {
  const confirm = useStudioConfirm(venue.assignmentVersion);
  const [target, setTarget] = useState('');
  const choices = data.secretaries.filter(item => item.accountId !== venue.secretaryAccountId);
  const recipient = choices.find(item => item.accountId === target);
  const path = `${studioEventsUrl}/${data.eventId}/venues/${venue.id}/secretary`;
  const transfer = (accountId: string | null, password?: string) => change(() => api.put(path, {
    accountId, assignmentVersion: venue.assignmentVersion, ...(password && { password }),
  } satisfies ApiSchemas['SecretaryTransferInputDto']));
  return <li className="space-y-2 py-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <p className="font-medium">{venueLabel(venue)}</p>
        <p className="text-sm text-studio-muted">{venue.secretaryName ?? 'Организатор'}</p>
        {venue.replacementRequested && <p className="text-sm text-studio-warning">Секретарь просит замену</p>}
      </div>
      {venue.secretaryAccountId && <button type="button" className={buttonClass} onClick={() => {
        void confirm(`${venueLabel(venue)}. Забрать управление у ${venue.secretaryName}? Текущий счёт сохранится.`, 'Забрать себе').then(accepted => {
          if (accepted) void transfer(null);
        });
      }}>Забрать себе</button>}
    </div>
    {data.enabled && choices.length > 0 && <form method="post" className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]"
      onSubmit={event => {
        event.preventDefault();
        if (!recipient) return;
        const password = String(new FormData(event.currentTarget).get('password'));
        event.currentTarget.reset();
        void transfer(recipient.accountId, password);
        setTarget('');
      }}>
      <select aria-label={`Передать · ${venueLabel(venue)}`} className={inputClass} value={recipient?.accountId ?? ''}
        onChange={event => setTarget(event.target.value)}>
        <option value="">Передать секретарю…</option>
        {choices.map(item => <option key={item.accountId} value={item.accountId}>{item.displayName} · {item.publicId ? formatPublicId(item.publicId) : item.email}</option>)}
      </select>
      {recipient && <>
        <ConfirmPassword />
        <button type="submit" className={buttonClass}>Передать</button>
      </>}
    </form>}
  </li>;
}

export function SecretaryAccess({ data, change }: Props) {
  const confirm = useStudioConfirm();
  const url = `${studioEventsUrl}/${data.eventId}`;
  if (data.ended) return <p>Турнир завершён. Назначения закрыты.</p>;
  if (!data.venues.length) return <Link className={buttonClass} href={`${organizerUrl(data.eventId)}?step=2`}>Добавить ковры в мастере</Link>;
  return <div className="studio-assignments space-y-4">
    {data.enabled && <Invite data={data} change={change} />}
    {data.invitations.length > 0 && <section className={panelClass}>
      <h2 className="text-lg font-semibold text-studio-title">Приглашения</h2>
      <ul className="divide-y divide-studio-line">
        {data.invitations.map(invite => <Pending key={invite.id} data={data} change={change} invite={invite} />)}
      </ul>
    </section>}
    <section className={panelClass}>
      <h2 className="text-lg font-semibold text-studio-title">Кто ведёт ковры</h2>
      <ul className="divide-y divide-studio-line">
        {data.venues.map(venue => <Assignment key={`${venue.id}:${venue.assignmentVersion}`} data={data} change={change} venue={venue} />)}
      </ul>
    </section>
    {data.secretaries.length > 0 && <section className={panelClass}>
      <h2 className="text-lg font-semibold text-studio-title">Секретари турнира</h2>
      <ul className="divide-y divide-studio-line">
        {data.secretaries.map(person => <li key={person.accountId} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <div className="min-w-0">{person.displayName}<p className="text-studio-muted">{person.publicId ? formatPublicId(person.publicId) : person.email}</p></div>
          <button className={buttonClass} type="button" onClick={() => {
            void confirm(`Отозвать все права ${person.displayName} на этом турнире?`, 'Отозвать доступ').then(accepted => {
              if (accepted) void change(() => api.delete(`${url}/secretaries/${person.accountId}`));
            });
          }}>Отозвать весь доступ</button>
        </li>)}
      </ul>
    </section>}
  </div>;
}
