import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Reference, reference, sourceId } from './catalog-source';
import type { UwwSource } from './uww.source';

export type StoredLink = { source: string; externalId: string; slug: string };

export function linkId(link: StoredLink | null): string | undefined {
  return link?.source === 'uww' ? sourceId({ ...link, source: 'uww' }) : undefined;
}

// Подтверждаем ID до начала транзакции. Запрос к федерации не должен держать блокировку организации.
export async function confirmedLink(
  source: UwwSource | undefined, kind: 'event' | 'athlete', id: string | null | undefined,
): Promise<Reference | null | undefined> {
  if (id === undefined) return undefined;
  if (id === null) return null;
  const ref = reference(id, kind);
  if (!ref || ref.source !== 'uww') throw new BadRequestException('Проверьте выбранное соответствие');
  if (source?.enabled) {
    try {
      const confirmed = kind === 'event' ? sourceId(await source.event(ref)) : (await source.athlete(ref)).id;
      if (confirmed === id) return ref;
    } catch {
      // Не сохраняем непроверенные ID при недоступности сайта.
    }
  }
  throw new ServiceUnavailableException('Не удалось проверить соответствие. Повторите позже или сохраните без привязки.');
}

// Вызывается только после проверки владельца, под блокировкой inStudioOrg.
// undefined не меняет связь. Даже при совпадении identityKey новая пара не может
// незаметно отвязать прежний профиль спортсмена.
export async function saveLink(
  tx: Prisma.TransactionClient, orgId: string, owner: { eventId: string } | { athleteId: string },
  ref?: Reference | null, onlyNew = false,
) {
  if (ref === undefined) return;
  try {
    if ('eventId' in owner) {
      const { eventId } = owner;
      await tx.eventCatalogLink.deleteMany({ where: { eventId, event: { orgId } } });
      if (ref) await tx.eventCatalogLink.create({ data: { eventId, ...ref } });
    } else {
      const { athleteId } = owner;
      const where = { athleteId, athlete: { orgId } };
      if (onlyNew) {
        if (!ref) return;
        const old = await tx.athleteCatalogLink.findFirst({ where });
        if (old && old.externalId === ref.externalId && old.source === ref.source) return;
        if (old) throw new ConflictException('Измените существующую привязку в профиле спортсмена');
      } else {
        await tx.athleteCatalogLink.deleteMany({ where });
      }
      if (ref) await tx.athleteCatalogLink.create({ data: { athleteId, ...ref } });
    }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('Это соответствие уже используется. Проверьте выбор.');
    }
    throw error;
  }
}
