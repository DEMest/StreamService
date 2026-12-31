import { useState } from 'react';
import { useStudioConfirm } from '../StudioConfirm';
import { buttonClass, Field, inputClass, primaryClass } from '../tournament/StudioFields';
import { athlete, boutNumber, cornerLabel, corners, methods, namedCorner, pair, venueLabel,
  type Bout, type Corner, type Decision, type Method, type Venue } from './secretary';

type Props = {
  venue: Venue; bout: Bout; technicalDifference: number; blocked: boolean; onAction: (decision: Decision) => void;
};

export function resultQuestion(venue: Venue, bout: Bout, corner: Corner, method: Method,
  red = bout.redScore, blue = bout.blueScore) {
  const result = method === 'walkover' ? '' : ` · ${red}:${blue}`;
  const winner = bout[`${corner}LastName`] ? `${athlete(bout, corner)} (${cornerLabel[corner]})` : cornerLabel[corner];
  return [
    `${venueLabel(venue)} · Схватка ${boutNumber(venue, bout)}`,
    `${pair(bout)}${result}`,
    `${methods[method]} · Победитель — ${winner}`,
    bout.status === 'finished' ? 'Подтвердить исправление итога?' : 'Подтвердить решение судей?',
  ].join('\n');
}

export function BoutResultForm({ venue, bout, technicalDifference, blocked, onAction }: Props) {
  const confirm = useStudioConfirm(blocked ? 'blocked' : bout.revision);
  const correcting = bout.status === 'finished';
  const walkover = bout.status === 'waiting' || (correcting && !bout.startedAt);
  const [open, setOpen] = useState(false);
  const [red, setRed] = useState(String(bout.redScore));
  const [blue, setBlue] = useState(String(bout.blueScore));
  const [choice, setChoice] = useState<Corner>();
  const [selected, setSelected] = useState<Method>();
  const redScore = Number(red);
  const blueScore = Number(blue);
  const difference = redScore - blueScore;
  const technical = Math.abs(difference) >= technicalDifference;
  const leading = difference > 0 ? 'red' : difference < 0 ? 'blue' : null;
  const byPoints = !!leading || (redScore > 0 && (correcting || !!bout.leader));
  const method: Method = walkover ? 'walkover' : selected ?? (correcting && bout.victoryMethod
    ? bout.victoryMethod : technical ? 'technical' : byPoints ? 'points' : 'fall');
  const fixed = method === 'points' || method === 'technical' ? leading ?? (!correcting ? bout.leader : null)
    : method === 'warnings' ? bout.winner : null;
  const winner = fixed ?? choice;
  const valid = winner && (method !== 'points' || byPoints) && (method !== 'technical' || technical)
    && [red, blue].every(value => /^\d+$/.test(value) && Number(value) <= 2147483647);

  if (!open) return <div className="studio-decision space-y-2">
    {technical && !correcting && <p className="text-sm text-studio-warning">
      Техническое превосходство. Дождитесь окончания действия и решения судей.
    </p>}
    <button type="button" className={correcting || walkover ? buttonClass : primaryClass}
      onClick={() => setOpen(true)}>
      {correcting ? 'Исправить итог' : walkover ? 'Неявка' : 'Завершить схватку'}
    </button>
  </div>;
  return <form className="studio-decision space-y-3" onSubmit={event => {
    event.preventDefault();
    if (blocked || !winner || !valid) return;
    const reason = correcting ? String(new FormData(event.currentTarget).get('reason') ?? '').trim() : '';
    if (correcting && !reason) return;
    void confirm(resultQuestion(venue, bout, winner, method, redScore, blueScore), 'Подтвердить итог').then(accepted => {
      if (accepted) onAction(correcting ? { kind: 'correct', corner: winner, method, reason, redScore, blueScore }
        : { kind: 'finish', corner: winner, method });
    });
  }}>
    <h3 className="font-semibold">{correcting ? 'Исправление итога' : walkover ? 'Неявка' : 'Решение судей'}</h3>
    {correcting && !walkover && <div className="grid grid-cols-2 gap-3">
      {corners.map(corner => <Field key={corner} label={namedCorner(bout, corner)}>
        <input required inputMode="numeric" pattern="[0-9]+" maxLength={10} className={inputClass}
          value={corner === 'red' ? red : blue}
          onChange={event => (corner === 'red' ? setRed : setBlue)(event.target.value)} />
      </Field>)}
    </div>}
    {!walkover && <Field label="Способ победы">
      <select className={inputClass} value={method} onChange={event => {
        setSelected(event.target.value as Method);
        setChoice(undefined);
      }}>
        <option value="points" disabled={!byPoints}>{methods.points}</option>
        <option value="technical" disabled={!technical}>{methods.technical}</option>
        <option value="fall">{methods.fall}</option>
        {correcting && bout.victoryMethod === 'warnings' && <option value="warnings">{methods.warnings}</option>}
      </select>
    </Field>}
    <Field label="Победитель">
      <select required disabled={!!fixed} className={inputClass} value={winner ?? ''}
        onChange={event => setChoice(event.target.value as Corner)}>
        <option value="">Выберите победителя</option>
        {corners.map(corner => <option key={corner} value={corner}>{namedCorner(bout, corner)}</option>)}
      </select>
    </Field>
    {correcting && <Field label="Причина исправления">
      <input required name="reason" maxLength={500} pattern=".*\S.*" className={inputClass} />
    </Field>}
    <div className="flex flex-wrap gap-2">
      <button type="submit" className={primaryClass} disabled={!valid}>Подтвердить итог</button>
      <button type="button" className={buttonClass} onClick={() => {
        setRed(String(bout.redScore));
        setBlue(String(bout.blueScore));
        setSelected(undefined);
        setChoice(undefined);
        setOpen(false);
      }}>Отмена</button>
    </div>
  </form>;
}
