'use client';

import { useStudioConfirm } from '../StudioConfirm';
import { useState, type FormEvent } from 'react';
import { api, type ApiSchemas } from '@/lib/api';
import { buttonClass, ErrorMessage, Field, inputClass, primaryClass, studioEventsUrl } from './StudioFields';

export function EventPartnerForm({ event, refresh, onDirtyChange }: {
  event: Pick<ApiSchemas['StudioTournamentDto'], 'id' | 'partner'>;
  refresh: () => Promise<unknown>;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const confirm = useStudioConfirm();
  const { partner } = event;
  const path = `${studioEventsUrl}/${event.id}/partner`;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [status, setStatus] = useState('');
  const [stamp, setStamp] = useState(0);

  async function change(form?: FormEvent<HTMLFormElement>) {
    form?.preventDefault();
    if (!form && !await confirm('Убрать партнёра со всех карточек турнира?', 'Убрать')) return;
    setBusy(true);
    setError(null);
    setStatus('');
    try {
      if (form) {
        const data = new FormData(form.currentTarget);
        const logo = data.get('file');
        if (!(logo instanceof File) || !logo.name) data.delete('file');
        else if (logo.size > 2 * 1024 * 1024) throw new Error('Логотип должен быть не больше 2 МБ');
        await api.putForm<ApiSchemas['EventPartnerDto']>(path, data);
      } else {
        await api.delete(path);
      }
      await refresh();
      onDirtyChange?.(false);
      setStamp(Date.now());
      setStatus(form ? 'Партнёр сохранён' : 'Партнёр удалён');
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  return <section id="partner" className="studio-event-partner space-y-3 border-t border-studio-line pt-4">
    <h3 className="font-semibold text-studio-title">Партнёр турнира · по желанию</h3>
    <p className="text-sm text-studio-muted">На каждой карточке появится логотип. На обороте зрители увидят текст и ссылку.</p>
    {partner && <img src={`${partner.logoUrl}?v=${stamp}`} alt="Логотип партнёра" className="size-16 rounded-lg bg-white object-contain" />}
    <form key={stamp} aria-label="Партнёр турнира" onSubmit={change} onChange={() => { setStatus(''); onDirtyChange?.(true); }}>
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <Field label="Текст о партнёре">
          <input name="text" defaultValue={partner?.text} required maxLength={160} className={inputClass} />
        </Field>
        <Field label="Ссылка на сайт или канал">
          <input name="link" defaultValue={partner?.link} inputMode="url" autoCapitalize="none" spellCheck={false}
            placeholder="https://example.org" required maxLength={2048} className={inputClass} />
        </Field>
        <Field label={`${partner ? 'Заменить логотип' : 'Логотип'} · JPEG, PNG или WebP до 2 МБ`}>
          <input name="file" type="file" accept="image/jpeg,image/png,image/webp" required={!partner} className={inputClass} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryClass}>Сохранить партнёра</button>
          {partner && <button type="button" className={buttonClass + ' studio-remove'} onClick={() => void change()}>Убрать партнёра</button>}
        </div>
      </fieldset>
    </form>
    {(busy || status) && <p role="status" className="text-sm text-studio-label">{busy ? 'Сохраняем…' : status}</p>}
    <ErrorMessage error={error} />
  </section>;
}
