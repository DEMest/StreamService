-- Сверка после миграции. Не запускаем полное сканирование при каждом опросе /metrics.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

SELECT
  count(*) FILTER (WHERE a."publicId" IS NULL) AS accounts_without_id,
  count(*) FILTER (WHERE a."publicId" IS NOT NULL AND r."publicId" IS NULL) AS missing_reservations
FROM "Account" a
LEFT JOIN "AccountPublicIdReservation" r USING ("publicId");

-- До 006 finish сверяем объём выдачи, до очистки плана в 007 — её результат.
WITH plan AS (
  SELECT CASE WHEN a.email ILIKE '%@legacy.local' THEN '000' ELSE '643' END AS expected_prefix,
    left(a."publicId", 3) AS actual_prefix
  FROM "AccountIdBackfill" b JOIN "Account" a ON a.id = b."accountId"
)
SELECT expected_prefix, count(*) AS planned,
  count(*) FILTER (WHERE actual_prefix IS NULL) AS pending,
  count(*) FILTER (WHERE actual_prefix <> expected_prefix) AS wrong_prefix
FROM plan GROUP BY expected_prefix ORDER BY expected_prefix;

-- Первые семь цифр задают диапазон. Резервы удалённых аккаунтов тоже занимают место.
SELECT
  left("publicId", 7) AS prefix,
  count(*) AS reserved,
  10000000 - count(*) AS remaining,
  round(100.0 * count(*) / 10000000, 5) AS used_percent
FROM "AccountPublicIdReservation"
GROUP BY prefix
ORDER BY reserved DESC, prefix;

COMMIT;
