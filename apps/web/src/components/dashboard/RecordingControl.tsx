'use client';

import { useEffect, useRef, useState } from 'react';
import { CaretDown, Check } from '@phosphor-icons/react';
import { useStudioConfirm } from './StudioConfirm';

export type RecordingMode = 'auto' | 'manual';

export interface RecordingControlProps {
  enabled: boolean;
  isLive: boolean;
  paused?: boolean;
  mode: RecordingMode;
  /** Режим автостарта и текущее состояние меняются раздельно. */
  onPatch: (patch: { enabled?: boolean; mode?: RecordingMode }) => void | Promise<void>;
  pending: boolean;
  available?: boolean;
}

export function RecordingControl({
  enabled, isLive, paused = false, mode, onPatch, pending, available = true,
}: RecordingControlProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const settings = useRef<HTMLButtonElement>(null);
  const changing = useRef(false);
  const confirm = useStudioConfirm();
  const recording = isLive && enabled;
  const disabled = pending || !available;
  const action = paused ? 'Завершить запись' : recording ? 'Остановить запись' :
    enabled ? 'Выключить запись' : isLive ? 'Начать запись' : 'Включить запись';

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  async function change(patch: Parameters<RecordingControlProps['onPatch']>[0]) {
    if (disabled || changing.current) return;
    if (open) {
      setOpen(false);
      settings.current?.focus();
    }
    if (patch.mode === mode) return;
    if (paused && (patch.enabled === false || patch.mode === 'auto')) {
      const question = patch.mode === 'auto' ? 'Перейти на автоматическую запись?' : 'Завершить запись?';
      if (!await confirm(question + ' Текущая запись отправится в архив. Продолжить её уже не получится.', 'Завершить')) return;
    }
    // React Query сообщает pending на следующем рендере. Два быстрых
    // нажатия до него должны дать один запрос, в том числе с клавиатуры.
    changing.current = true;
    try {
      await onPatch(patch);
    } finally {
      changing.current = false;
    }
  }

  return <div ref={wrapRef} className="studio-recording"
    onKeyDown={event => {
      if (event.key !== 'Escape' || !open) return;
      event.preventDefault();
      setOpen(false);
      settings.current?.focus();
    }}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
    <div className="studio-rec-summary">
      <span role="status" data-state={recording ? 'active' : paused ? 'paused' : 'idle'}>
        {recording ? 'Идёт запись' : paused ? 'Запись на паузе' : enabled ? 'Запись включена' : 'Запись выключена'}
      </span>
      <button type="button" ref={settings} aria-expanded={open} aria-label="Настройки записи"
        onClick={() => !disabled && setOpen(v => !v)} aria-disabled={disabled}>
        {mode === 'auto' ? 'Авто' : 'Вручную'} <CaretDown size={16} weight="bold" aria-hidden />
      </button>
    </div>
    {paused && <p>Следующий эфир продолжит эту запись. Чтобы отправить её в архив, завершите запись.</p>}
    <button type="button" aria-pressed={enabled} aria-disabled={disabled} aria-busy={pending}
      className="studio-record-toggle" onClick={() => change({ enabled: !enabled })}>
      <i aria-hidden />{pending ? 'Сохраняем…' : action}
    </button>
    {open && <div className="studio-popup studio-mode">
      <p className="studio-meta">Начало записи</p>
      {(['auto', 'manual'] as const).map(value => (
        <button key={value} type="button" aria-pressed={value === mode} aria-disabled={disabled}
          onClick={() => change({ mode: value })}>
          <span>
            <b>{value === 'auto' ? 'Автоматически' : 'Только вручную'}</b>
            <small>{value === 'auto' ? 'При каждом выходе в эфир' : 'По кнопке записи. После обрыва можно продолжить ту же запись.'}</small>
          </span>
          {value === mode && <Check size={19} weight="bold" aria-hidden />}
        </button>
      ))}
    </div>}
  </div>;
}
