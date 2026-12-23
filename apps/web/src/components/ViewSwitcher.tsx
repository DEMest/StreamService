'use client';
import { GridFour, VideoCamera } from '@phosphor-icons/react';

export type ViewMode = 'multicam' | 'cam1' | 'cam2' | 'cam3' | 'cam4';
export type CompositeViewMode = ViewMode;
export type PlayerViewMode = CompositeViewMode;

const COMPOSITE_MODES: { key: CompositeViewMode; label: string }[] = [
  { key: 'multicam', label: 'Мультикам' },
  { key: 'cam1', label: 'Камера 1' },
  { key: 'cam2', label: 'Камера 2' },
  { key: 'cam3', label: 'Камера 3' },
  { key: 'cam4', label: 'Камера 4' },
];

export function nextCamera(mode: CompositeViewMode) {
  const index = COMPOSITE_MODES.findIndex(item => item.key === mode);
  return COMPOSITE_MODES[(index + 1) % COMPOSITE_MODES.length].key;
}

type Props = {
  mode: CompositeViewMode;
  compact?: boolean;
  onChange: (mode: CompositeViewMode) => void;
  /** 'single' — Stream это одна камера целиком, кроп по квадрантам не показывается. */
  feedMode?: 'single' | 'composite';
};

export default function ViewSwitcher({ mode, onChange, feedMode = 'composite', compact }: Props) {
  const options = feedMode === 'single'
    ? COMPOSITE_MODES.filter((m) => m.key === 'multicam')
    : COMPOSITE_MODES;

  return (
    <div role="group" aria-label="Камеры" className={compact ? 'player-cameras' : 'flex flex-col gap-1.5'}>
      {options.map((m) => {
        const active = mode === m.key;
        return (
          <button
            key={m.key}
            type="button"
            aria-label={compact ? m.label : undefined}
            aria-pressed={active}
            onClick={() => onChange(m.key)}
            className={compact ? undefined : `flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium text-left transition-all duration-200 active:scale-[0.97] ${
              active
                ? 'bg-brand text-white shadow-lg shadow-brand/20'
                : 'bg-zinc-800/50 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
            }`}
          >
            {!compact && (m.key === 'multicam' ? (
              <GridFour size={16} weight={active ? 'fill' : 'regular'} />
            ) : (
              <VideoCamera size={16} weight={active ? 'fill' : 'regular'} />
            ))}
            {compact && m.key === 'multicam' ? <GridFour size={19} weight="fill" />
              : m.key === 'multicam' && feedMode === 'single' ? 'Весь кадр' : m.label}
          </button>
        );
      })}
    </div>
  );
}

export function CameraSelect({ mode, onChange }: Pick<Props, 'mode' | 'onChange'>) {
  return <label className="player-setting">
    <GridFour aria-hidden />
    <select aria-label="Выбор камеры" value={mode} onChange={event => onChange(event.target.value as CompositeViewMode)}>
      {COMPOSITE_MODES.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
    </select>
  </label>;
}
