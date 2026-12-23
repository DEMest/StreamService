-- Сверка после миграции. Не запускаем полное сканирование при каждом опросе /metrics.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

SELECT
  count(*) FILTER (WHERE a."publicId" IS NULL) AS accounts_without_id,
  count(*) FILTER (WHERE a."publicId" IS NOT NULL AND r."publicId" IS NULL) AS missing_reservations
FROM "Account" a
LEFT JOIN "AccountPublicIdReservation" r USING ("publicId");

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
