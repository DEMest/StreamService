-- Сразу после миграции и до возобновления записи приглашений.
-- Все старые карточки, включая истёкшие и оставшиеся без объектов, должны сохраниться.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

WITH slots AS (
  SELECT x."accountId", x."tokenHash", x."expiresAt",
    i.id AS invitation, i."tokenHash" AS transferred, i."issuedAtRevision",
    i."eventCount", i."streamCount",
    (SELECT count(*) FROM "ExecutorEvent" e WHERE e."executorId" = x.id) AS events,
    (SELECT count(*) FROM "ExecutorStream" s WHERE s."executorId" = x.id) AS streams
  FROM "StudioExecutor" x
  LEFT JOIN "ExecutorInvitation" i ON i."executorId" = x.id
)
SELECT
  count(*) FILTER (WHERE "accountId" IS NULL) AS pending_cards,
  count(invitation) FILTER (WHERE "issuedAtRevision" = 0) AS migrated_invitations,
  count(*) FILTER (WHERE ("accountId" IS NULL) <> (invitation IS NOT NULL)
    OR "tokenHash" IS NOT NULL
    OR ("issuedAtRevision" = 0 AND (transferred IS NULL OR "expiresAt" IS NULL))) AS invalid_identities,
  count(*) FILTER (WHERE "eventCount" <> events OR "streamCount" <> streams) AS changed_selections
FROM slots;

SELECT
  count(*) AS secretary_invitations,
  count(*) FILTER (WHERE email IS NULL OR "openLink" OR "targetAccountId" IS NOT NULL)
    AS changed_secretary_recipients
FROM "SecretaryInvitation" WHERE "issuerKind" IS NULL;

COMMIT;
