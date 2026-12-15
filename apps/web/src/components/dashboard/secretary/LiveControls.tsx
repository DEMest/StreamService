import { useState } from 'react';
import { buttonClass, Field, inputClass, primaryClass } from '../tournament/StudioFields';
import { confirmResult } from './BoutResultForm';
import { athlete, cornerLabel, corners, type Bout, type Corner, type Decision, type Venue } from './secretary';

type Props = {
  venue: Venue; bout: Bout; points: number[]; onAction: (decision: Decision) => void;
};

const reasons = {
  action: 'Приём', passivity: 'Пассивность соперника', sanction: 'Санкция', challenge: 'Проигранный спор',
};

export function LiveControls({ venue, bout, points, onAction }: Props) {
  const [basis, setBasis] = useState('action');
  const [deduct, setDeduct] = useState<Corner>();
  const [warningPoints, setWarningPoints] = useState(0);
  const tied = bout.redScore === bout.blueScore && bout.redScore > 0;
  const [reason, setReason] = useState('');

  function warn(corner: Corner) {
    const third = bout[`${corner}Warnings`] === 2;
    const opponent = corner === 'red' ? 'blue' : 'red';
    const red = bout.redScore + (opponent === 'red' ? warningPoints : 0);
    const blue = bout.blueScore + (opponent === 'blue' ? warningPoints : 0);
    if (third && !confirmResult(venue, bout, opponent, 'warnings', red, blue)) return;
    onAction({ kind: 'warning', corner, points: warningPoints, ...(third && { confirmThird: true }) });
  }

  return <>
    <div className="grid gap-2 sm:grid-cols-2 sm:gap-4">
      <Field label="Основание для следующего балла">
        <select className={inputClass} value={basis} onChange={event => setBasis(event.target.value)}>
          {Object.entries(reasons).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </Field>
      <Field label="При предупреждении">
        <select className={inputClass} value={warningPoints} onChange={event => setWarningPoints(Number(event.target.value))}>
          <option value="0">Без баллов</option>
          <option value="1">+1 сопернику</option>
          <option value="2">+2 сопернику</option>
        </select>
      </Field>
    </div>
    <div className="grid grid-cols-2 gap-3 sm:gap-5">
      {corners.map(corner => <div key={corner} role="group" aria-label={`${cornerLabel[corner]} угол`} className="min-w-0 space-y-2">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {points.map(value => <button key={value} type="button" aria-label={`${cornerLabel[corner]} +${value}`}
            className={`min-h-14 touch-manipulation rounded-xl text-2xl font-bold text-white tabular-nums active:scale-95 disabled:opacity-50 ${
              corner === 'red' ? 'bg-rose-700 hover:bg-rose-600' : 'bg-blue-700 hover:bg-blue-600'}`}
            onClick={() => onAction({ kind: 'score', corner, points: value, reason: basis })}>
            +{value}
          </button>)}
        </div>
        <button type="button" className={`${buttonClass} min-h-11 w-full`} disabled={!bout[`${corner}Score`]}
          aria-label={`${cornerLabel[corner]} −1`} onClick={() => setDeduct(corner)}>−1</button>
        <button type="button" className={`${buttonClass} min-h-11 w-full px-1 text-xs sm:text-sm`}
          aria-label={`Предупреждение · ${cornerLabel[corner]}`} onClick={() => warn(corner)}>
          {bout[`${corner}Warnings`] === 2 ? '3-е предупреждение' : 'Предупреждение'}
        </button>
      </div>)}
    </div>
    {deduct && <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      const value = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
      if (value) onAction({ kind: 'score', corner: deduct, points: -1, reason: value });
    }}>
      <Field label={`За что снимаем балл · ${cornerLabel[deduct]} · ${athlete(bout, deduct)}`}>
        <input key={deduct} required name="reason" maxLength={500} pattern=".*\S.*" className={inputClass} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryClass}>Снять балл</button>
        <button type="button" className={buttonClass} onClick={() => setDeduct(undefined)}>Отмена</button>
      </div>
    </form>}
    <button type="button" className={`${buttonClass} min-h-11 w-full`} disabled={!bout.canUndo} onClick={() => {
      if (window.confirm(`Отменить последнее действие?\n${bout.undoLabel ?? ''}`)) onAction({ kind: 'undo' });
    }}>Отменить последнее{bout.canUndo && bout.undoLabel ? ` · ${bout.undoLabel}` : ''}</button>
    {tied && <section className="space-y-2">
      <Field label="Основание преимущества по решению судей">
        <input className={inputClass} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        {corners.map(corner => <button key={corner} type="button" className={buttonClass}
          disabled={!reason.trim() || bout.leader === corner}
          onClick={() => onAction({ kind: 'leader', corner, reason: reason.trim() })}>
          Лидер · {cornerLabel[corner]}
        </button>)}
      </div>
    </section>}
  </>;
}
