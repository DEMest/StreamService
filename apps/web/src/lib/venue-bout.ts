import type { ApiSchemas } from './api';

type Venue = ApiSchemas['EventVenueDto'];
type Bout = ApiSchemas['PublicScoreboardBoutDto'];

export function venueBout({ liveBout }: Venue, bouts: Bout[]) {
  // Между снимками турнира табло уже может сообщить о смене пары на ковре.
  const live = bouts.reduce<Bout | undefined>((prev, bout) =>
    bout.status === 'live' && (!prev || (bout.startedAt ?? '') > (prev.startedAt ?? '')) ? bout : prev, undefined);
  if (liveBout && (!live || live.id === liveBout.id || (liveBout.startedAt ?? '') > (live.startedAt ?? ''))) {
    const known = bouts.find(bout => bout.id === liveBout.id);
    if (!known || (liveBout.revision ?? -1) > known.revision) return liveBout;
  }
  if (live) return live;

  // Пока не началась следующая пара, оставляем последний подтверждённый итог.
  const last = bouts.reduce<Bout | undefined>((prev, bout) =>
    bout.endedAt && bout.endedAt > (prev?.endedAt ?? '') ? bout : prev, undefined);
  return last?.winner ? last : null;
}
