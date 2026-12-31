-- Сверка RFC 003 до и после миграции. Пример для локальной тестовой БД из корня проекта
-- psql -X -v ON_ERROR_STOP=1 -h localhost -d streamservice_test -f prisma/data/public-id-preflight.sql
-- Три группы аккаунтов не пересекаются. Год вне диапазона проверяем во всех группах.
-- Считаем карточки и назначения в активных организациях. Один турнир у двух
-- исполнителей даёт две связи. Приглашения считаем отдельно от выданных прав.
-- Для ковров сверяем и сохранённые назначения, и действующие по правилам secretaryEnabled.
-- Сроки и даты Prisma записаны в UTC без часового пояса.

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

SELECT
  count(*) AS accounts_total,
  count(*) FILTER (WHERE NOT technical AND verified) AS verified_accounts,
  count(*) FILTER (WHERE NOT technical AND NOT verified) AS unverified_accounts,
  count(*) FILTER (WHERE technical) AS technical_accounts,
  count(*) FILTER (WHERE "createdAt" < DATE '2000-01-01' OR "createdAt" >= DATE '2100-01-01')
    AS created_outside_2000_2099
FROM (
  SELECT email ILIKE '%@legacy.local' AS technical, "emailVerifiedAt" IS NOT NULL AS verified, "createdAt"
  FROM "Account"
) accounts;

-- После удаления последнего объекта карточка без назначений не даёт доступа.
WITH cards AS MATERIALIZED (
  SELECT x."accountId", x."expiresAt",
    (SELECT count(*) FROM "ExecutorEvent" WHERE "executorId" = x.id) AS events,
    (SELECT count(*) FROM "ExecutorStream" WHERE "executorId" = x.id) AS streams
  FROM "StudioExecutor" x
  JOIN "Organization" o ON o.id = x."orgId" AND o."isActive"
)
SELECT
  count(*) FILTER (WHERE "accountId" IS NOT NULL) AS active_executor_cards,
  coalesce(sum(events) FILTER (WHERE "accountId" IS NOT NULL), 0) AS executor_events,
  coalesce(sum(streams) FILTER (WHERE "accountId" IS NOT NULL), 0) AS executor_streams,
  count(*) FILTER (WHERE "accountId" IS NULL AND "expiresAt" > (now() AT TIME ZONE 'UTC'))
    AS pending_executor_invitations
FROM cards
WHERE events + streams > 0;

SELECT
  count(*) AS assigned_venues,
  count(*) FILTER (
    WHERE o."isActive" AND e."endedAt" IS NULL AND e."secretaryProfile" = 'greco-roman-v1'
      AND (e."secretaryStartedAt" IS NOT NULL OR o."secretaryUntil" > (now() AT TIME ZONE 'UTC'))
  ) AS active_assigned_venues
FROM "Venue" v
JOIN "Event" e ON e.id = v."eventId"
JOIN "Organization" o ON o.id = e."orgId"
WHERE v."secretaryAccountId" IS NOT NULL;

-- Включаем ожидающие письма с конфликтом версий ковров. При принятии API
-- дополнительно проверяет версии и доступность модуля секретаря.
SELECT count(*) AS pending_secretary_invitations
FROM "SecretaryInvitation" i
JOIN "Event" e ON e.id = i."eventId" AND e."endedAt" IS NULL
JOIN "Organization" o ON o.id = e."orgId" AND o."isActive"
WHERE i."acceptedAt" IS NULL AND i."revokedAt" IS NULL
  AND i."expiresAt" > (now() AT TIME ZONE 'UTC');

COMMIT;
