'use client';

import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { ApiRequestError, api } from '@/lib/api';

export const studioEventsUrl = '/v1/org/events';
export const inputClass = 'w-full min-w-0 rounded-lg border border-studio-control bg-studio-inset px-3 py-2 text-sm text-studio-title focus:border-studio-primary focus:outline-none';
export const buttonClass = 'studio-button inline-flex min-h-10 items-center justify-center rounded-lg border border-studio-control px-3 py-2 text-sm font-medium text-studio-body hover:border-studio-primary disabled:opacity-50';
export const primaryClass = 'studio-action inline-flex min-h-10 items-center justify-center rounded-lg bg-studio-primary px-4 py-2 text-sm font-semibold text-white hover:bg-studio-primary-hover disabled:opacity-50';
export const panelClass = 'studio-panel rounded-xl border border-studio-line bg-studio-panel p-4 sm:p-5';

// Форма может открыться с другой стороны длинного списка ковров или схваток.
export function ScheduleHeading({ children }: { children: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: 'start' });
  }, []);
  return <h3 ref={title} tabIndex={-1}>{children}</h3>;
}

export function Field({ label, children }: { label: string; children: ReactElement<{ id?: string }> }) {
  const id = useId();
  return <div className="studio-field min-w-0 space-y-1.5 text-sm text-studio-label">
    <label htmlFor={id} className="block">{label}</label>
    {cloneElement(children, { id })}
  </div>;
}

export function ErrorMessage({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof ApiRequestError
    ? error.fields?.map(({ field, messages }) => `${field}: ${messages.join(', ')}`).join(' · ') || error.message
    : error instanceof Error ? error.message : 'Не удалось сохранить изменения';
  return <p role="alert" className="break-words text-sm text-studio-red">{message}</p>;
}

export const optionalText = (value: string) => value.trim() || null;

export async function uploadStudioImage(path: string, file: File) {
  const form = new FormData();
  form.set('file', file);
  await api.postForm(path, form);
}

export function StudioImage({ label, url, path, onSaved, preview }: {
  preview?: (src: string | null) => ReactNode;
  label: string; url: string | null; path: string; onSaved: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [stamp, setStamp] = useState(0);

  async function change(file?: File) {
    setBusy(true);
    setError(null);
    try {
      if (file) await uploadStudioImage(path, file);
      else await api.delete(path);
      setStamp(Date.now());
      await onSaved();
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  const src = url && `${url}${url.includes('?') ? '&' : '?'}v=${stamp}`;
  return <div className="space-y-2">
    {preview ? preview(src) : src && <img src={src} alt={label} className="max-h-40 max-w-full rounded-lg object-contain" />}
    <Field label={`${label} · JPEG, PNG или WebP до 2 МБ`}>
      <input
        type="file" accept="image/jpeg,image/png,image/webp" disabled={busy}
        className={inputClass} onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void change(file);
        }}
      />
    </Field>
    {url && <button type="button" className={buttonClass} disabled={busy} onClick={() => void change()}>Убрать изображение</button>}
    {busy && <p role="status" className="text-sm text-studio-muted">Сохраняем изображение…</p>}
    <ErrorMessage error={error} />
  </div>;
}
