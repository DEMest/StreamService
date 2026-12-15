import type { ApiSchemas } from '@/lib/api';
import { VICTORY_METHOD_LABELS } from '@/lib/scoreboard';

type Bout = ApiSchemas['PublicScoreboardBoutDto'] | ApiSchemas['BoutScoreDto'] | ApiSchemas['StudioBoutDto'];

export function boutScoreText(bout: Bout) {
  return bout.victoryMethod === 'walkover' ? VICTORY_METHOD_LABELS.walkover : `${bout.redScore} : ${bout.blueScore}`;
}

export function boutLastNames(bout: Bout) {
  return {
    red: 'redLastName' in bout ? bout.redLastName : bout.redAthlete?.lastName ?? bout.redLabel,
    blue: 'blueLastName' in bout ? bout.blueLastName : bout.blueAthlete?.lastName ?? bout.blueLabel,
  };
}

export function BoutResult({ bout, className = '' }: { bout: Bout; className?: string }) {
  const { redWarnings = 0, blueWarnings = 0, victoryMethod } = bout;
  const finished = bout.status === 'finished';
  // Туше и предупреждения могут отдать победу отстающему по баллам.
  const side = finished ? bout.winner : bout.status === 'live' ? bout.leader : null;
  const corner = side === 'red' || side === 'blue' ? side : null;
  const method = finished && victoryMethod && victoryMethod !== 'walkover'
    ? VICTORY_METHOD_LABELS[victoryMethod] : null;
  if (!corner && !method && !redWarnings && !blueWarnings) return null;

  const { red, blue } = boutLastNames(bout);
  const name = corner === 'red' ? red : blue;
  const cornerName = corner === 'red' ? 'Красный угол' : 'Синий угол';
  return (
    <span className={`flex flex-wrap items-baseline justify-center gap-x-2 gap-y-0.5 whitespace-normal
      [overflow-wrap:anywhere] text-center text-xs text-zinc-200 ${className}`}>
      {corner && <span className={corner === 'red' ? 'font-bold text-rose-200' : 'font-bold text-sky-200'}>
        {`${finished ? 'Победитель' : 'Лидер'} · ${name && red !== blue ? name : cornerName}`}
      </span>}
      {method && <span>{method}</span>}
      {(redWarnings > 0 || blueWarnings > 0) && <span>
        Предупреждения <span className="whitespace-nowrap font-semibold tabular-nums">
          <span className="sr-only">Красный угол </span><span className="text-rose-200">{redWarnings}</span>
          {' : '}
          <span className="sr-only">Синий угол </span><span className="text-sky-200">{blueWarnings}</span>
        </span>
      </span>}
    </span>
  );
}
