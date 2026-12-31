'use client';

import { useEffect, useState } from 'react';
import type { ApiSchemas } from '@/lib/api';
import type { OverlayStyle, Timing } from '@/lib/timing';
import { BroadcastBoard, standardStyle } from '../../TimingOverlay';
import { sampleTemplate, templateAllowed } from '../../ExternalScoreboard';
import { buttonClass, Field, inputClass } from './StudioFields';

type Venue = ApiSchemas['StudioBridgeVenueDto'];
const modes = { standard: 'Базовое', custom: 'Своё', external: 'По ссылке' };
export type OverlayDraft = {
  mode: keyof typeof modes;
  style: OverlayStyle;
  logo?: File | null;
  background?: File | null;
};

function initial(venue: Venue): OverlayDraft {
  const style = venue.overlayStyle;
  return { mode: style?.templateUrl ? 'external' : style ? 'custom' : 'standard', style: style ?? standardStyle };
}

export function withGraphics(input: ApiSchemas['MappingDto'], draft?: OverlayDraft) {
  if (!draft || !input.overlay) return input;
  if (draft.mode === 'standard') return { ...input, overlayStyle: null };
  const { templateUrl, ...style } = draft.style;
  const settings = {
    ...input,
    overlayStyle: { ...style, caption: style.caption.trim(), templateUrl: draft.mode === 'external' ? templateUrl : undefined },
    removeLogo: draft.logo === null || undefined,
    removeBackground: draft.background === null || undefined,
  };
  if (!draft.logo && !draft.background) return settings;
  const form = new FormData();
  form.set('settings', JSON.stringify(settings));
  if (draft.logo) form.set('logo', draft.logo);
  if (draft.background) form.set('background', draft.background);
  return form;
}

function useImage(file?: File | null, saved?: string) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file) return;
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return file === undefined ? saved : file === null ? undefined : url;
}

function ImageField({ label, src, update }: { label: string; src?: string; update: (file: File | null) => void }) {
  const [error, setError] = useState('');
  return <div className="min-w-0 space-y-1">
    <div className="flex items-center gap-2">
      {src && <img alt="" src={src} className="h-9 w-12 rounded bg-studio-inset object-contain" />}
      <label className={`${buttonClass} relative cursor-pointer overflow-hidden focus-within:ring-2`}>
        {label}
        <input type="file" accept="image/png,image/jpeg,image/webp" className="absolute inset-0 w-full cursor-pointer opacity-0"
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
              return setError('Выберите PNG, JPEG или WebP до 2 МБ');
            }
            setError('');
            update(file);
          }} />
      </label>
      {src && <button className="text-xs text-studio-red underline" type="button" aria-label={`Удалить · ${label}`}
        onClick={() => { setError(''); update(null); }}>Удалить</button>}
    </div>
    {error && <p role="alert" className="text-xs text-studio-red">{error}</p>}
  </div>;
}

export function OverlayEditor({ venue, now, draft = initial(venue), onChange, open }: {
  venue: Venue; now: number; draft?: OverlayDraft; onChange: (draft: OverlayDraft) => void; open: boolean;
}) {
  const { mode, style } = draft;
  const [checked, setChecked] = useState(venue.overlayStyle?.templateUrl);
  const [status, setStatus] = useState<'ready' | 'fallback'>();
  const external = mode === 'external';
  const url = style.templateUrl ?? '';
  const valid = templateAllowed(url);
  const previewUrl = external && valid && url === checked ? url : undefined;
  const logo = useImage(draft.logo, venue.logoUrl);
  const background = useImage(draft.background, venue.backgroundUrl);
  function change(patch: Partial<OverlayStyle>) {
    onChange({ ...draft, style: { ...style, ...patch } });
  }
  // Не передаём стороннему шаблону ещё не опубликованный сигнал из Студии.
  const incoming = !external && venue.preview;
  const point: Timing = {
    venueId: venue.id, venueNumber: venue.number, boutId: 'preview', delayMs: venue.delayMs, overlay: true,
    ...(incoming || {
      at: now, redScore: 4, blueScore: 2, redWarnings: 0, blueWarnings: 0, number: 124, period: 2,
      redLastName: 'Кленов', blueLastName: 'Дубов', clock: { remainingMs: 94000, running: false, mode: 'countdown' },
    }),
  };
  return <div className="space-y-3 border-t border-studio-line pt-3">
    <p className="text-sm font-semibold text-studio-title">Оформление табло</p>
    <div role="group" aria-label="Оформление табло" className="grid grid-cols-3 gap-1 rounded-xl bg-studio-inset p-1">
      {(Object.keys(modes) as OverlayDraft['mode'][]).map(key =>
        <button key={key} type="button" aria-pressed={mode === key}
          className={`min-h-10 rounded-lg text-sm font-medium ${mode === key ? 'bg-studio-panel text-studio-title shadow-sm' : 'text-studio-muted'}`}
          onClick={() => {
            if (mode === key) return;
            setStatus(undefined);
            onChange({ ...draft, mode: key, style: key === 'external' && !url
              ? { ...style, templateUrl: sampleTemplate } : style });
            if (key === 'external' && !url) setChecked(sampleTemplate);
          }}>{modes[key]}</button>)}
    </div>
    <figure>
      <div className="relative aspect-video overflow-hidden rounded-xl" style={{
        background: 'radial-gradient(circle at 50% 64%,#164e8f 0 6%,#ff9354 6.3% 6.9%,#164e8f 7.3% 38%,#ff9354 38.3% 45%,#102d5c 45.3%)',
      }}>
        {open && <BroadcastBoard point={point} time={now} venueName={external ? undefined : venue.name}
          design={mode === 'standard' ? null : { ...style, templateUrl: previewUrl }}
          logo={logo} background={background} onStatus={setStatus} />}
      </div>
      <figcaption className="mt-1 text-xs text-studio-muted">Предпросмотр · {incoming ? 'входящий сигнал без задержки' : 'пример счёта'}</figcaption>
    </figure>
    {external && <>
      <Field label="Ссылка на шаблон"><input className={inputClass} inputMode="url" maxLength={512}
        value={url} onChange={e => { setChecked(undefined); setStatus(undefined); change({ templateUrl: e.target.value.trim() }); }} /></Field>
      <p className="text-xs text-studio-muted">Шаблон получает счёт от Liga Live в момент показа кадра. Зрители загружают его с указанного сайта. Используйте публичную HTTPS-ссылку без параметров и пароля.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={buttonClass} disabled={!valid || !!previewUrl}
          onClick={() => setChecked(url)}>Проверить шаблон</button>
        <a className="text-sm text-studio-label underline" href={sampleTemplate} download="liga-live-score.html">Скачать пример</a>
      </div>
      <p role="status" className="text-xs text-studio-label">
        {!valid ? 'Укажите публичный HTTPS-адрес шаблона' : !previewUrl ? 'Проверьте ссылку для предпросмотра'
          : status === 'ready' ? 'Шаблон принял счёт' : status === 'fallback'
            ? 'Нет ответа от шаблона. Зрители увидят встроенное табло.' : 'Проверяем шаблон…'}
      </p>
    </>}
    {mode !== 'standard' && <>
      <Field label="Подпись"><input className={inputClass} value={style.caption} maxLength={32}
        placeholder="Например, Кубок города" onChange={e => change({ caption: e.target.value })} /></Field>
      <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-center gap-3">
        <Field label="Положение"><select className={inputClass} value={style.position}
          onChange={e => change({ position: e.target.value as OverlayStyle['position'] })}>
          <option value="top-left">Слева вверху</option><option value="top-right">Справа вверху</option>
          <option value="bottom-left">Слева внизу</option><option value="bottom-right">Справа внизу</option>
        </select></Field>
        <Field label={`Размер · ${style.scale}%`}><input className="h-10 w-full accent-studio-primary" type="range"
          min={75} max={125} step={5} value={style.scale} onChange={e => change({ scale: Number(e.target.value) })} /></Field>
      </div>
    </>}
    {mode === 'custom' && <>
      <div className="grid grid-cols-3 gap-2">
        {([['redColor', 'Красный'], ['blueColor', 'Синий'], ['panelColor', 'Панель']] as const).map(([field, label]) =>
          <Field key={field} label={label}><input className="h-10 w-full cursor-pointer rounded bg-transparent" type="color"
            value={style[field]} onChange={e => change({ [field]: e.target.value })} /></Field>)}
      </div>
      <div className="flex flex-wrap gap-3">
        <ImageField label="Логотип" src={logo} update={file => onChange({ ...draft, logo: file })} />
        <ImageField label="Фон" src={background} update={file => onChange({ ...draft, background: file })} />
      </div>
      <p className="text-xs text-studio-muted">PNG, JPEG или WebP до 2 МБ. Фон виден под подписью и таймером.</p>
    </>}
  </div>;
}
