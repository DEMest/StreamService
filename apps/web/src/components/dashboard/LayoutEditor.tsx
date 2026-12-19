'use client';

import { useState } from 'react';
import { api, type ApiSchemas } from '@/lib/api';
import { computeCanvasLayout } from '@/lib/canvas-layout-presets';
import { ordered, type Panel, type Preset, type ScorePosition } from '@/lib/viewer-layout';
import { buttonClass, ErrorMessage, Field, inputClass, primaryClass, studioEventsUrl } from './tournament/StudioFields';

type Tile = {
  id: string;
  name: string;
  thumbnail?: string;
  quad?: number | null;
  live?: boolean;
};

type Props = { items: Tile[]; refresh: () => Promise<unknown> } & (
  | { eventId: string; layout?: ApiSchemas['MultiviewLayoutDto'] }
  | { eventId?: undefined; layout?: ApiSchemas['OverviewLayoutDto'] | null }
);

const presets: [Preset, string][] = [['grid', 'Сетка'], ['lead', 'Главный слева'], ['row', 'В ряд'], ['stack', 'Столбец']];
const scores: [ScorePosition, string][] = [
  ['below', 'Под видео'], ['above', 'Над видео'], ['overlayTop', 'В кадре сверху'],
  ['overlayBottom', 'В кадре снизу'], ['hidden', 'Скрыть'],
];

function TilePicture({ item }: { item: Tile }) {
  const [failed, setFailed] = useState(false);
  const quad = item.quad;
  if (!item.thumbnail || failed) return null;
  return <img alt="" draggable={false} src={item.thumbnail} onError={() => setFailed(true)}
    className="absolute inset-0 h-full w-full object-cover"
    style={quad ? { transform: 'scale(2)', transformOrigin: `${quad % 2 ? 'left' : 'right'} ${quad < 3 ? 'top' : 'bottom'}` } : undefined} />;
}

export function LayoutEditor(props: Props) {
  const [open, setOpen] = useState(false);
  if (!props.items.length) return null;
  return <div className="studio-layout mb-4 rounded-xl border border-studio-control max-lg:bg-surface-primary/60 lg:bg-studio-panel">
    <button type="button" className="flex min-h-12 w-full items-center gap-3 p-3 text-left text-sm font-medium"
      aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="grid grid-cols-2 gap-0.5 text-studio-accent" aria-hidden>
        {[1, 2, 3, 4].map(i => <span key={i} className="h-1.5 w-2.5 rounded-sm bg-current" />)}
      </span>
      {props.eventId ? 'Мультивью и табло' : 'Общий вид организации'}
      <span className="ml-auto text-studio-muted">{open ? 'Свернуть' : 'Настроить'}</span>
    </button>
    {open && <LayoutForm {...props} />}
  </div>;
}

function LayoutForm(props: Props) {
  const { eventId, items, refresh } = props;
  const tournament = eventId !== undefined;
  const layout = props.layout;
  const [preset, setPreset] = useState<Preset>(layout?.preset ?? 'grid');
  const [panel, setPanel] = useState<Panel>(props.eventId ? props.layout?.panel ?? 'right' : 'right');
  const [positions, setPositions] = useState<Record<string, ScorePosition>>(() =>
    Object.fromEntries((props.eventId ? props.layout?.tiles ?? [] : []).map(t => [t.id, t.score])));
  const [order, setOrder] = useState(() => layout && ('tiles' in layout ? layout.tiles.map(t => t.id) : layout.order));
  const [selected, setSelected] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>();
  const tiles = ordered(items, order ?? undefined, item => item.id);
  const live = tiles.filter(t => t.live);
  const preview = tournament ? tiles : (live.length >= 2 ? live : tiles).slice(0, 4);
  const side = tournament && (panel === 'left' || panel === 'right');
  const canvas = tournament ? null : computeCanvasLayout(preview.length, { preset, isMobile: false });

  function swap(from: string, to: string) {
    setSelected(undefined);
    if (busy || from === to || !tiles.some(t => t.id === from)) return;
    setOrder(tiles.map(t => t.id === from ? to : t.id === to ? from : t.id));
    setSaved(false);
  }

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      if (tournament) {
        await api.put(`${studioEventsUrl}/${eventId}/multiview-layout`, {
          preset, panel, tiles: tiles.map(({ id }) => ({ id, score: positions[id] ?? 'below' })),
        } satisfies ApiSchemas['MultiviewLayoutDto']);
      } else {
        await api.put('/v1/org/overview-layout', {
          preset, order: tiles.map(t => t.id),
        } satisfies ApiSchemas['OverviewLayoutDto']);
      }
      await refresh();
      setSaved(true);
    } catch (reason) {
      setError(reason);
    } finally {
      setBusy(false);
    }
  }

  return <fieldset disabled={busy} className="min-w-0 space-y-4 border-t border-studio-line p-3 sm:p-4"
    onChange={e => { e.stopPropagation(); setSaved(false); }}>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Раскладка">
      {presets.map(([value, name]) => <button key={value} type="button" aria-pressed={preset === value}
        onClick={() => { setPreset(value); setSaved(false); }}
        className="flex flex-col items-center gap-2 rounded-lg border border-studio-control py-2 text-sm text-studio-label max-lg:aria-pressed:border-[#f7d155] lg:aria-pressed:border-studio-primary max-lg:aria-pressed:bg-[#f7d155]/10 lg:aria-pressed:bg-studio-soft aria-pressed:text-studio-accent">
        <svg viewBox="0 0 100 60" width="48" height="30" fill="currentColor" aria-hidden>
          {computeCanvasLayout(3, { preset: value, isMobile: false }).tiles.map((t, i) => {
            const scale = value === 'stack' ? 34 : 100;
            return <rect key={i} rx="3" x={t.x * scale + (100 - scale) / 2 + 2} y={t.y * scale + 2}
              width={t.w * scale - 4} height={t.h * scale - 4} />;
          })}
        </svg>
        {name}
      </button>)}
    </div>
    {tournament && <Field label="Панель выбранного ковра">
      <select className={inputClass} value={panel} onChange={e => setPanel(e.target.value as Panel)}>
        <option value="right">Справа</option><option value="left">Слева</option>
        <option value="above">Над сеткой</option><option value="below">Под сеткой</option>
      </select>
    </Field>}
    <div>
      <h3 className="mb-1 text-sm font-semibold">Предпросмотр</h3>
      <p className="mb-3 text-xs leading-5 text-studio-muted">
        Перетащите плитку на другую или нажмите на две плитки по очереди.
        {tournament ? ' Прочерки обозначают место для счёта. На ковре без видео табло остаётся видимым. На узком экране сетка и панель адаптируются по ширине.'
          : ' Зрители видят до четырёх публичных каналов в эфире. На телефоне они идут друг под другом.'}
      </p>
      <div className={`flex max-h-96 gap-2 overflow-auto rounded-lg bg-black p-2 ${side ? 'items-center' : 'flex-col'}`}>
        {tournament && <div className={`shrink-0 rounded-md bg-zinc-800 p-2 text-center text-xs text-zinc-300 ${side ? 'w-1/4' : ''}
          ${panel === 'right' || panel === 'below' ? 'order-last' : ''}`}>Табло<strong className="block text-white">— : —</strong></div>}
        <div className="relative mx-auto grid w-full min-w-0 flex-auto items-center gap-1" style={canvas ? {
          aspectRatio: canvas.aspect, maxWidth: 360 * canvas.aspect, flexShrink: 0,
        } : {
          maxWidth: preset === 'stack' ? '10rem' : preset === 'grid' ? '32rem' : undefined,
          gridTemplateColumns: preview.length < 2 || preset === 'stack' ? '1fr' : preset === 'lead' ? '2fr 1fr'
            : `repeat(${preset === 'row' ? Math.min(preview.length, 4) : 2}, minmax(0, 1fr))`,
        }}>
          {preview.map((item, index) => {
            const score = positions[item.id] ?? 'below';
            const rect = canvas?.tiles[index];
            const center = tournament && preset === 'grid' && preview.length === 3 && index === 2;
            return <button key={item.id} type="button" draggable={!busy} aria-pressed={selected === item.id}
              aria-label={`Позиция ${index + 1} · ${item.name}`}
              className={`${rect ? 'absolute' : 'relative'} flex min-w-0 cursor-grab flex-col overflow-hidden rounded-md border-2 border-transparent bg-zinc-900 text-xs max-lg:aria-pressed:border-[#f7d155] lg:aria-pressed:border-studio-primary
                ${center ? 'col-span-2 w-1/2 justify-self-center' : ''}`}
              style={rect && canvas ? {
                left: `${100 * rect.x}%`, top: `${100 * rect.y * canvas.aspect}%`,
                width: `${100 * rect.w}%`, height: `${100 * rect.h * canvas.aspect}%`,
              } : preset === 'lead' && index === 0 && preview.length > 2 ? { gridRow: `span ${preview.length === 4 ? 3 : 2}` } : undefined}
              onDragStart={e => e.dataTransfer.setData('application/x-viewer-tile', item.id)}
              onDragOver={e => e.preventDefault()}
              onDrop={e => { e.preventDefault(); swap(e.dataTransfer.getData('application/x-viewer-tile'), item.id); }}
              onClick={() => selected ? swap(selected, item.id) : setSelected(item.id)}>
              <span className="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-gradient-to-br from-slate-700 to-zinc-950">
                <TilePicture key={item.thumbnail} item={item} />
                <span className="relative max-w-full truncate rounded bg-black/70 px-1.5 py-1 text-white">{item.name}</span>
              </span>
              {tournament && score !== 'hidden' && <strong className={`w-full bg-black/80 text-center text-white
                ${score === 'above' ? 'order-first' : score === 'overlayTop' ? 'absolute top-0' : score === 'overlayBottom' ? 'absolute bottom-0' : ''}`}>
                — : —
              </strong>}
            </button>;
          })}
        </div>
      </div>
    </div>
    {tournament && <p className="text-sm font-medium">Положение табло на каждом ковре</p>}
    <ol className="max-h-96 divide-y divide-studio-line overflow-auto">
      {tiles.map(({ id, name, live }, i) => <li key={id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
        <span className="min-w-0 flex-1 basis-32 truncate">{i + 1}. {name}
          {live && <span className="ml-2 text-xs max-lg:text-emerald-400 lg:text-studio-success">В эфире</span>}
        </span>
        {tournament && <select className={`${inputClass} order-last sm:order-none sm:!w-auto`} aria-label={`Табло · ${name}`}
          value={positions[id] ?? 'below'} onChange={e => setPositions({ ...positions, [id]: e.target.value as ScorePosition })}>
          {scores.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>}
        <div className="flex gap-1">
          <button type="button" className={buttonClass} aria-label={`Выше · ${name}`} disabled={!i} onClick={() => swap(id, tiles[i - 1].id)}>↑</button>
          <button type="button" className={buttonClass} aria-label={`Ниже · ${name}`} disabled={i === tiles.length - 1} onClick={() => swap(id, tiles[i + 1].id)}>↓</button>
        </div>
      </li>)}
    </ol>
    <ErrorMessage error={error} />
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={primaryClass} onClick={save}>{busy ? 'Сохраняем…' : 'Применить для зрителей'}</button>
      {saved && <span role="status" className="text-sm max-lg:text-emerald-400 lg:text-studio-success">Раскладка сохранена</span>}
    </div>
  </fieldset>;
}
