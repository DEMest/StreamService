import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { countryCode } from '../catalog/catalog-text';
import { athleteIdentityKey } from '../event/athlete-identity';
import type { StudioAthleteInputDto } from './studio-event.dto';

export function athleteData(input: StudioAthleteInputDto) {
  if (input.countryCode && !countryCode(input.countryCode)) throw new BadRequestException('Проверьте код страны');
  const data = {
    ...(input.countryCode !== undefined && { countryCode: input.countryCode }),
    lastName: input.lastName.trim(), firstName: input.firstName.trim(),
    school: input.school?.trim() || null, birthYear: input.birthYear ?? null,
  };
  try {
    return { ...data, identityKey: athleteIdentityKey(data) };
  } catch {
    throw new BadRequestException('В фамилии спортсмена должна быть хотя бы одна буква');
  }
}

export async function saveStudioAthlete(tx: Prisma.TransactionClient, orgId: string, athlete: StudioAthleteInputDto) {
  const data = athleteData(athlete);
  const saved = await tx.athlete.upsert({
    where: { orgId_identityKey: { orgId, identityKey: data.identityKey } },
    create: { ...data, orgId }, update: {}, select: { id: true },
  });
  return saved.id;
}

// И импорт, и чат дописывают строки в порядке ввода под блокировкой организации.
export async function boutSequence(tx: Prisma.TransactionClient, eventId: string) {
  const groups = await tx.bout.groupBy({ by: ['venueId'], where: { eventId }, _max: { sequence: true } });
  const sequenceByVenue = new Map(groups.map(({ venueId, _max }) => [venueId, _max.sequence ?? 0]));
  return (venueId: string) => {
    const next = (sequenceByVenue.get(venueId) ?? 0) + 1;
    sequenceByVenue.set(venueId, next);
    return next;
  };
}
