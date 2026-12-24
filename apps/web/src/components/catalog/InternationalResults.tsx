import Link from 'next/link';
import { CheckCircle } from '@phosphor-icons/react';
import type { ApiSchemas } from '@/lib/api';
import { athletePath, flag, stageLabel } from '@/lib/catalog';

type Match = ApiSchemas['CatalogMatchDto'];
type Athlete = ApiSchemas['CatalogCompetitorDto'];

export function Competitor({ athlete }: { athlete?: Athlete }) {
  if (!athlete) return <span>Участник уточняется</span>;
  const name = `${athlete.lastName} ${athlete.firstName}`.trim();
  const person = <>
    <strong>{name}</strong>
    {athlete.country && <small>{flag(athlete.countryCode)} {athlete.country}</small>}
  </>;
  return athlete.id
    ? <Link prefetch={false} className="catalog-competitor" href={athletePath(athlete.id)}>{person}</Link>
    : <div className="catalog-competitor">{person}</div>;
}

export function roundName(match: Match) {
  return stageLabel(match.round);
}

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function InternationalMatch({ match, bracket }: { match: Match; bracket?: boolean }) {
  const title = [
    match.number != null && `№ ${match.number}`, match.mat && `Ковёр ${match.mat}`,
    !bracket && roundName(match), match.weightClass,
    match.scheduledAt && new Date(match.scheduledAt).toLocaleString('ru-RU', { timeZoneName: 'short' }),
  ].filter(Boolean).join(' · ');
  const verdict = match.finished && [
    match.victoryMethod, match.durationSeconds != null && clock(match.durationSeconds),
  ].filter(Boolean).join(' · ');
  return <article className="catalog-international">
    {(title || verdict) && <header><span>{title}</span><b>{verdict}</b></header>}
    {(['red', 'blue'] as const).map(side => {
      const score = side === 'red' ? match.redScore : match.blueScore;
      return <div key={side} data-corner={side}>
        <small>{side === 'red' ? 'Красный' : 'Синий'}</small>
        <Competitor athlete={match[side]} />
        {match.winner === side && <CheckCircle weight="fill" role="img" aria-label="Победа" />}
        {match.finished && score != null && <b>{score}</b>}
      </div>;
    })}
  </article>;
}
