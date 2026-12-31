'use client';

import { useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { api, ApiRequestError, type ApiSchemas } from '@/lib/api';
import { buttonClass, inputClass } from '@/components/dashboard/tournament/StudioFields';

export type Recipient = { mode: 'link' } | { mode: 'email'; email: string }
  | { mode: 'profile'; publicId: string; displayName: string };
type Card = ApiSchemas['PublicAccountDto'];

export function formatPublicId(id: string) {
  return id.replace(/\d{3}(?=\d)/g, '$& ');
}

export function InvitationQR({ link }: { link: string }) {
  return <QRCodeSVG value={link} marginSize={4} size={200} title="QR-код ссылки"
    className="mx-auto block h-auto max-w-full rounded-xl" />;
}

export function profileNumber(value: string) {
  const digits = value.replace(/[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, '');
  if (/^\d{15}$/.test(digits)) return digits;
  if (!value.startsWith('/') && !/^https?:\/\//i.test(value)) return;
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin || url.search || url.hash || url.username || url.password) return;
    return /^\/u\/(\d{15})\/?$/.exec(url.pathname)?.[1];
  } catch { return; }
}

async function readProfileQr(file: File) {
  if (file.size > 5 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error('Выберите PNG, JPEG или WebP до 5 МБ.');
  }
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1500 / Math.max(image.width, image.height));
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Не удалось прочитать изображение.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
    const { default: decode } = await import('jsqr');
    return profileNumber(decode(data, width, height)?.data ?? '');
  } finally { image.close(); }
}

type Props = {
  value: Recipient | null;
  onChange: (value: Recipient | null) => void;
  eventId?: string;
};

export function InvitationRecipient({ value, onChange, eventId }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Card[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);

  function change(text: string) {
    setQuery(text);
    setError('');
    setResults([]);
    onChange(null);
  }

  async function find(upload?: File) {
    if (busy) return;
    const term = query.trim();
    change(term);
    setBusy(true);
    try {
      const id = upload ? await readProfileQr(upload) : profileNumber(term);
      if (upload && !id) {
        setError('На изображении не найден QR-код профиля ЛИГА LIVE.');
        return;
      }
      if (!id && (term.includes('/') || /^[\d\s]+$/.test(term))) {
        setError('Проверьте адрес профиля или введите все 15 цифр ID.');
        return;
      }
      if (!id && term.includes('@')) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(term)) setError('Проверьте адрес почты.');
        else onChange({ mode: 'email', email: term });
        return;
      }
      if (id) setQuery(formatPublicId(id));
      const found = id
        ? [await api.get<Card>('/v1/public/profiles/' + id)]
        : await api.post<Card[]>('/v1/org/invitation-recipients', { name: term, eventId });
      setResults(found);
      if (!found.length) setError('Среди знакомых никого не нашли. Попросите ID или почту.');
    } catch (reason) {
      setError(reason instanceof ApiRequestError ? reason.message :
        upload ? 'Не удалось прочитать QR. Введите ID вручную.' : 'Нет связи. Повторите поиск.');
    } finally { setBusy(false); }
  }

  return <fieldset className="min-w-0 space-y-2" disabled={busy}>
    <legend className="font-semibold text-studio-title">Кого пригласить</legend>
    {value ? <div className="space-y-2 rounded-xl border border-studio-line p-3 break-words">
      {value.mode === 'link' ? <>
        <strong>Ссылка или QR</strong>
        <p>Получатель отправит заявку. Доступ откроется после вашего подтверждения.</p>
      </> : value.mode === 'email' ? <>
        <strong>{value.email}</strong>
        <p>Письмо можно принять после подтверждения этого адреса.</p>
      </> : <>
        <strong>{value.displayName}</strong>
        <p className="tabular-nums">ID · {formatPublicId(value.publicId)}</p>
      </>}
      <button type="button" className="min-h-10 underline" onClick={() => change('')}>Изменить получателя</button>
    </div> : <>
      <div className="flex items-center gap-2">
        <input aria-label="Получатель приглашения" className={inputClass} autoComplete="off" maxLength={254}
          placeholder="ID, адрес профиля, почта или имя" value={query} onChange={e => change(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); if (query.trim().length >= 2) void find(); }
          }} />
        <button type="button" className={buttonClass} onClick={() => void find()} disabled={query.trim().length < 2}>
          {query.includes('@') ? 'Выбрать' : 'Найти'}
        </button>
      </div>
      <p className="text-xs text-studio-muted">По имени ищем только среди знакомых. Для поиска по ID человек должен открыть профиль.</p>
      {busy && <p role="status">Ищем получателя…</p>}
      {error && <p role="alert" className="text-studio-red">{error}</p>}
      {results.map(item => <button key={item.publicId} type="button" className="flex w-full items-center gap-3 rounded-xl border border-studio-line p-3 text-left"
        onClick={() => onChange({ mode: 'profile', publicId: item.publicId, displayName: item.displayName })}>
        {item.avatarUrl && <img className="size-10 rounded-full" alt="" src={item.avatarUrl} />}
        <span className="min-w-0 flex-1 break-words">{item.displayName}<br />
          <span className="text-xs tabular-nums">{formatPublicId(item.publicId)}</span>
        </span>
        <span className="text-studio-accent">Выбрать</span>
      </button>)}
      <div className="flex flex-wrap gap-2">
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="Изображение QR профиля"
          onChange={e => {
            const image = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (image) void find(image);
          }} />
        <button type="button" className={buttonClass} onClick={() => file.current?.click()}>Загрузить QR профиля</button>
        <button type="button" className={buttonClass} onClick={() => onChange({ mode: 'link' })}>Ссылка или QR</button>
      </div>
    </>}
  </fieldset>;
}
