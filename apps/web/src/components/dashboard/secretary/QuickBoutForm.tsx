import { useRef, useState } from 'react';
import { buttonClass, Field, inputClass, panelClass, primaryClass } from '../tournament/StudioFields';
import { boutNumber, cornerLabel, corners, type Bout, type Send, type Venue } from './secretary';

type Props = {
  venue: Venue; bout?: Bout; send: Send; blocked: boolean; cancel?: () => void;
};

// При старте все поля необязательны. При правке пустая подпись стирает прежнюю.
export function QuickBoutForm({ venue, bout, send, blocked, cancel }: Props) {
  const [editing, setEditing] = useState(false);
  const [red, setRed] = useState(bout?.redLastName ?? '');
  const [blue, setBlue] = useState(bout?.blueLastName ?? '');
  const [weight, setWeight] = useState('');
  const commandId = useRef<string>();
  const redLabel = red.trim();
  const blueLabel = blue.trim();
  const weightClass = weight.trim();
  const unchanged = !!bout && redLabel === (bout.redLastName ?? '') && blueLabel === (bout.blueLastName ?? '');
  if (bout && !editing) return <button type="button" className={`${buttonClass} min-h-11 w-full`}
    disabled={blocked} onClick={() => setEditing(true)}>Уточнить имена или номера</button>;

  return <form className={bout ? undefined : panelClass} onSubmit={event => {
    event.preventDefault();
    if (blocked || unchanged) return;
    // Повтор после обрыва связи относится к той же команде до изменения полей.
    commandId.current ??= crypto.randomUUID();
    if (bout) {
      send(venue, { bout, participants: { commandId: commandId.current, redLabel, blueLabel } });
    } else {
      send(venue, { quickStart: {
        commandId: commandId.current, ...(redLabel && { redLabel }), ...(blueLabel && { blueLabel }),
        ...(weightClass && { weightClass }),
      } });
    }
  }}>
    <fieldset disabled={blocked} className="min-w-0 space-y-3">
      <legend className="font-semibold">
        {bout ? `Участники схватки ${boutNumber(venue, bout)}` : `Быстрый старт · Ковёр № ${venue.number}`}
      </legend>
      <p className="text-sm text-studio-muted">
        {bout ? 'Оставьте поле пустым, чтобы показывать только цвет угла.'
          : 'Все поля необязательны. Имена можно добавить во время схватки или после неё.'}
      </p>
      <div className="grid grid-cols-2 gap-3">
        {corners.map(corner => <label key={corner} className={`flex min-w-0 flex-col gap-1.5 text-sm font-medium ${
          corner === 'red' ? 'max-lg:text-rose-200 lg:text-studio-red' : 'max-lg:text-sky-200 lg:text-studio-blue'}`}>
          <span className="flex-1">{cornerLabel[corner]} · имя или номер</span>
          <input name={`${corner}Label`} type="text" autoComplete="off" maxLength={100}
            className={`${inputClass} min-h-11 !text-base`} value={corner === 'red' ? red : blue}
            onChange={event => {
              commandId.current = undefined;
              (corner === 'red' ? setRed : setBlue)(event.target.value);
            }} />
        </label>)}
      </div>
      {!bout && <Field label="Весовая категория">
        <input name="weightClass" type="text" autoComplete="off" maxLength={100} placeholder="Например, 75 кг"
          className={`${inputClass} min-h-11 !text-base`} value={weight} onChange={event => {
            commandId.current = undefined;
            setWeight(event.target.value);
          }} />
      </Field>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={`${primaryClass} min-h-12 flex-1 touch-manipulation`} disabled={blocked || unchanged}>
          {bout ? 'Сохранить подписи' : redLabel || blueLabel ? 'Начать схватку' : 'Начать без имён'}
        </button>
        {(bout || cancel) && <button type="button" className={`${buttonClass} min-h-12`} onClick={() => {
          setRed(bout?.redLastName ?? '');
          setBlue(bout?.blueLastName ?? '');
          setEditing(false);
          cancel?.();
        }}>Отмена</button>}
      </div>
    </fieldset>
  </form>;
}
