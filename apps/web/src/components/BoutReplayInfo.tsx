import { Clock, Trophy } from '@phosphor-icons/react';
import type { ApiSchemas } from '@/lib/api';
import { VICTORY_METHOD_LABELS } from '@/lib/scoreboard';
import { BoutElapsedTime } from './BoutCardMedia';
import { boutScoreText } from './BoutResult';
import styles from './BoutReplays.module.css';

type Bout = ApiSchemas['BoutCardDto'];

export function replayCorner(bout: Bout, side: 'red' | 'blue') {
  const athlete = side === 'red' ? bout.redAthlete : bout.blueAthlete;
  const label = side === 'red' ? bout.redLabel : bout.blueLabel;
  const name = athlete && [athlete.firstName, athlete.lastName].filter(Boolean).join(' ');
  return { athlete, name: name || label || (side === 'red' ? 'Красный угол' : 'Синий угол') };
}

export function BoutReplayInfo({ bout, preview }: { bout: Bout; preview?: { id: string; hidden: boolean } }) {
  const winner = bout.winner && replayCorner(bout, bout.winner);
  const method = bout.victoryMethod && VICTORY_METHOD_LABELS[bout.victoryMethod];
  const detail = [method, winner?.athlete?.school].filter(Boolean).join(' · ');
  const score = boutScoreText(bout);
  return <span className={preview ? styles.info : styles.recap}
    id={preview?.id} aria-hidden={preview?.hidden} data-winner={bout.winner}>
    <span className={styles.label}>
      {winner && <Trophy weight="fill" aria-hidden />}
      {winner ? 'Победитель' : 'Итог схватки'}
    </span>
    <strong title={winner?.name}>{winner?.name || score}</strong>
    {detail && <span className={styles.detail} title={detail}>{detail}</span>}
    <span className={styles.facts}>
      {!preview && winner && <span>{score}</span>}
      {bout.weightClass && <span className={styles.weight} title={bout.weightClass}>{bout.weightClass}</span>}
      {bout.startedAt && bout.endedAt && <span>
        <Clock aria-hidden /><BoutElapsedTime {...bout} />
      </span>}
      {bout.recording?.partial && <span>Запись до обрыва</span>}
    </span>
  </span>;
}
