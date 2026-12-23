'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { formatPublicId, InvitationQR } from '@/components/InvitationRecipient';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { primary, secondary } from './AccountAccess';

export function ProfileNumber({ profile }: { profile: ApiSchemas['AccountProfileDto'] }) {
  const { publicId, publicProfile } = profile;
  const [adult, setAdult] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const client = useQueryClient();
  if (!publicId) return null;
  const path = '/u/' + publicId;
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice('Скопировано');
    } catch { setNotice('Скопируйте вручную — ' + value); }
  }

  async function toggle() {
    if (busy || !publicId || (!publicProfile && !adult)) return;
    setBusy(true);
    setError('');
    try {
      const body: ApiSchemas['ProfileVisibilityDto'] = { publicId, visible: !publicProfile, adult };
      await api.put('/v1/me/visibility', body);
      await client.invalidateQueries({ queryKey: ['account-profile', profile.id] });
      client.removeQueries({ queryKey: ['public-profile', publicId] });
      setNotice('');
      setAdult(false);
      setExpanded(false);
    } catch (reason) {
      setError(reason instanceof ApiRequestError ? reason.message : 'Не удалось сохранить видимость. Повторите попытку.');
    } finally { setBusy(false); }
  }

  return <section className="space-y-2 border-y border-[var(--line)] py-3 text-sm">
    <h2 className="font-semibold">Мой ID</h2>
    <p className="text-xl tabular-nums">{formatPublicId(publicId)}</p>
    <div className="flex flex-wrap gap-3">
      <button type="button" className="min-h-11 underline" onClick={() => void copy(publicId)}>Скопировать ID</button>
      {publicProfile && <button type="button" className="min-h-11 underline"
        onClick={() => void copy(window.location.origin + path)}>Скопировать ссылку</button>}
      <button type="button" className="min-h-11 underline" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{expanded ? 'Свернуть' : publicProfile ? 'QR и видимость' : 'Открыть профиль'}</button>
    </div>
    {!publicProfile && <p>Профиль закрыт. Вас можно пригласить по почте или ссылке. Для приглашений по ID откройте профиль.</p>}
    {expanded && <>
      {publicProfile && <>
        <InvitationQR link={window.location.origin + path} />
        <a href={path} className="block break-all text-center underline">Посмотреть мой профиль</a>
      </>}
      <p>По точной ссылке будут видны имя, фото и ID с кодом страны и годом регистрации. Организации смогут приглашать вас по ID.</p>
      {!publicProfile && <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" className="size-4 shrink-0" checked={adult} onChange={event => setAdult(event.target.checked)} />
        Мне уже есть 18 лет, я разрешаю публикацию этих данных
      </label>}
      <button type="button" disabled={busy || (!publicProfile && !adult)}
        className={publicProfile ? secondary : primary} onClick={() => void toggle()}>
        {busy ? 'Сохраняем…' : publicProfile ? 'Закрыть профиль' : 'Опубликовать профиль'}
      </button>
    </>}
    {notice && <p role="status" className="break-all">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
