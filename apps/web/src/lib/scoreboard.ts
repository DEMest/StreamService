import type { ApiSchemas } from './api';

export const BOUT_STATUS_LABELS: Record<ApiSchemas['BoutStatus'], string> = {
  waiting: 'Ожидание', live: 'LIVE', finished: 'Завершена',
};

type VictoryMethod = NonNullable<ApiSchemas['PublicScoreboardBoutDto']['victoryMethod']>;
export const VICTORY_METHOD_LABELS: Record<VictoryMethod, string> = {
  points: 'По баллам',
  technical: 'Техническое превосходство',
  fall: 'Туше',
  walkover: 'Неявка',
  warnings: 'Три предупреждения',
};

export function scoreboardUrl(eventId: string): string {
  return `/events/${encodeURIComponent(eventId)}/scoreboard`;
}
