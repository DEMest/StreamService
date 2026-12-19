'use client';

import { useEffect, useRef, useState } from 'react';
import { CaretDown, Check } from '@phosphor-icons/react';

export type RecordingMode = 'auto' | 'manual';

export interface RecordingControlProps {
  enabled: boolean;
  isLive: boolean;
  mode: RecordingMode;
  /** Patch вызывается с тем что изменилось (enabled или mode), а не с обоими сразу. */
  onPatch: (patch: { enabled?: boolean; mode?: RecordingMode }) => void;
  pending: boolean;
  /** Если false — кнопка/dropdown disabled (например когда нет Stream'а). */
  available?: boolean;
}

/**
 * Во время склеиваемой паузы настройка остаётся включённой. Красный индикатор
 * записи показываем только во время эфира.
 */
export function RecordingControl({
  enabled,
  isLive,
  mode,
  onPatch,
  pending,
  available = true,
}: RecordingControlProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const settings = useRef<HTMLButtonElement>(null);
  const recording = isLive && enabled;
  const tone = recording
    ? 'bg-red-500/15 hover:bg-red-500/25 max-lg:text-red-300 lg:text-studio-danger max-lg:hover:text-red-200 lg:hover:text-red-800'
    : 'bg-studio-soft hover:bg-studio-hover text-studio-muted hover:text-studio-body';

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current) return;
      if (!wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  return (
    <div ref={wrapRef} className="studio-recording relative flex items-stretch"
      onKeyDown={event => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        setOpen(false);
        settings.current?.focus();
      }}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}>
      <button
        type="button" aria-pressed={enabled}
        onClick={() => available && onPatch({ enabled: !enabled })}
        disabled={pending || !available}
        title={
          !available
            ? 'Нет активного стрима'
            : enabled
              ? 'Запись включена — клик чтобы выключить'
              : 'Запись выключена — клик чтобы включить'
        }
        className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-l-lg transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-wait ${tone}`}
      >
        <span
          className={`w-2 h-2 rounded-full ${
            recording ? 'bg-red-400 animate-pulse' : enabled ? 'bg-amber-500' : 'bg-zinc-600'
          }`}
        />
        {recording ? 'Идёт запись' : enabled ? 'Запись вкл.' : 'Запись выкл.'}
      </button>
      <button
        type="button" ref={settings} aria-expanded={open} aria-label="Настройки записи"
        onClick={() => available && setOpen((v) => !v)}
        disabled={pending || !available}
        title={!available ? 'Нет активного стрима' : 'Настройки записи'}
        className={`flex items-center gap-1 px-2 py-1.5 border-l max-lg:border-zinc-900 lg:border-studio-control rounded-r-lg transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 ${tone}`}
      >
        <span
          className={`text-[10px] font-semibold tracking-wide ${
            mode === 'auto' ? 'text-studio-success' : 'text-studio-muted'
          }`}
        >
          {mode === 'auto' ? 'AUTO' : 'MAN'}
        </span>
        <CaretDown size={12} />
      </button>

      {open && (
        <div className="absolute top-full right-0 mt-1.5 z-30 min-w-[280px] bg-studio-panel border border-studio-line rounded-lg shadow-xl p-2 space-y-1">
          <div className="text-xs font-medium text-studio-meta uppercase tracking-wider px-2 py-1">
            При публикации стрима
          </div>
          <ModeOption
            label="Автоматически"
            description="Запись включается сама при первом publish-сигнале"
            disabled={pending || !available} selected={mode === 'auto'}
            onSelect={() => onPatch({ mode: 'auto' })}
          />
          <ModeOption
            label="Только вручную"
            description="Записывается только когда нажата кнопка слева"
            disabled={pending || !available} selected={mode === 'manual'}
            onSelect={() => onPatch({ mode: 'manual' })}
          />
        </div>
      )}
    </div>
  );
}

function ModeOption({
  label,
  description,
  selected,
  disabled,
  onSelect,
}: {
  label: string;
  description: string;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected} disabled={disabled}
      onClick={onSelect}
      className={`w-full text-left flex items-start gap-2.5 px-2.5 py-2 rounded-md border transition-colors cursor-pointer ${
        selected
          ? 'bg-emerald-500/10 border-emerald-500/40'
          : 'bg-transparent border-transparent max-lg:hover:bg-zinc-800/60 lg:hover:bg-studio-hover'
      }`}
    >
      <span
        className={`mt-[3px] shrink-0 w-4 h-4 rounded-full flex items-center justify-center transition-colors ${
          selected
            ? 'bg-emerald-500 border border-emerald-400'
            : 'border border-zinc-600 bg-transparent'
        }`}
      >
        {selected && <Check size={10} weight="bold" className="text-white" />}
      </span>
      <span className="flex-1 min-w-0">
        <span
          className={`block text-sm font-medium ${
            selected ? 'max-lg:text-emerald-200 lg:text-studio-success' : 'text-studio-title'
          }`}
        >
          {label}
        </span>
        <span className="block text-xs text-studio-meta mt-0.5">{description}</span>
      </span>
    </button>
  );
}
