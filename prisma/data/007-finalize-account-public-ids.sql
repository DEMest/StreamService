-- Только вручную после 006 finish и сверки. В before передаётся граница из 006 prepare.
-- psql -X -v ON_ERROR_STOP=1 -v before=2026-12-23T00:00:00Z -f prisma/data/007-finalize-account-public-ids.sql
\set ON_ERROR_STOP on
SET lock_timeout = '2s';
SET streamservice.id_backfill_before = :'before';

DO $$
DECLARE
  boundary text := current_setting('streamservice.id_backfill_before');
  cutoff timestamp;
BEGIN
  -- PostgreSQL принимает локальные даты, 24:00 и -infinity. Граница должна совпадать с форматом 006.
  IF boundary !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{3})?Z$' THEN
    RAISE EXCEPTION 'Передайте границу переноса из 006 в UTC с Z.';
  END IF;
  cutoff := boundary::timestamptz AT TIME ZONE 'UTC';
  IF cutoff > now() AT TIME ZONE 'UTC' OR EXISTS (
    SELECT 1 FROM "Account" a
    LEFT JOIN "AccountIdBackfill" b ON b."accountId" = a.id
    WHERE a."publicId" IS NULL AND (a."createdAt" < cutoff OR b."accountId" IS NOT NULL
      OR a."emailVerifiedAt" IS NOT NULL OR a.email ILIKE '%@legacy.local')
  ) THEN
    RAISE EXCEPTION 'Перенос ID не завершён. Проверьте границу и повторите 006.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "AccountIdBackfill" b JOIN "Account" a ON a.id = b."accountId"
    WHERE left(a."publicId", 3) <> CASE WHEN a.email ILIKE '%@legacy.local' THEN '000' ELSE '643' END
  ) THEN
    RAISE EXCEPTION 'Префикс ID не совпадает с типом аккаунта в плане переноса. Проверьте 006.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Account" a LEFT JOIN "AccountPublicIdReservation" r USING ("publicId")
    WHERE a."publicId" IS NOT NULL
      AND (r."publicId" IS NULL OR NOT valid_account_public_id(a."publicId", a."createdAt"))
  ) THEN
    RAISE EXCEPTION 'Обнаружены ошибки в номерах или резервах.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"Account"'::regclass
      AND conname = 'Account_verified_publicId') THEN
    ALTER TABLE "Account" ADD CONSTRAINT "Account_verified_publicId"
      CHECK ("emailVerifiedAt" IS NULL OR "publicId" IS NOT NULL) NOT VALID;
  END IF;
END
$$;

-- Проверяем данные после освобождения эксклюзивной блокировки. Старый API ещё читает таблицу плана.
ALTER TABLE "Account" VALIDATE CONSTRAINT "Account_verified_publicId";
DELETE FROM "AccountIdBackfill" b USING "Account" a WHERE b."accountId" = a.id AND a."publicId" IS NOT NULL;
