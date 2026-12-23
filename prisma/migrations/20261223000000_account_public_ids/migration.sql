BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '2s';

-- Нет ссылки на владельца. Резерв переживает удаление аккаунта.
CREATE TABLE "AccountPublicIdReservation" (
  "publicId" TEXT PRIMARY KEY
);

CREATE FUNCTION reject_public_id_reservation_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Резерв публичного ID постоянный' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER permanent_public_id_reservation
BEFORE UPDATE OR DELETE OR TRUNCATE ON "AccountPublicIdReservation"
FOR EACH STATEMENT EXECUTE FUNCTION reject_public_id_reservation_change();

CREATE FUNCTION reserve_account_public_id() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."publicId" IS NOT NULL THEN
    IF NEW."publicId" IS DISTINCT FROM OLD."publicId" THEN
      RAISE EXCEPTION 'Нельзя заменить или очистить публичный ID' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."publicId" IS NOT NULL THEN
    -- Конфликт с номером удалённого аккаунта откатывает и запись в Account.
    INSERT INTO "AccountPublicIdReservation" ("publicId") VALUES (NEW."publicId");
  END IF;
  RETURN NULL;
END;
$$;

-- Прямая запись при переносе тоже необратима. Проверяем формат и таблицу Дамма
-- из account-public-id.ts до резервирования. Для старых строк без ID действует STRICT.
CREATE FUNCTION valid_account_public_id(value TEXT, created_at TIMESTAMP) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  damm CONSTANT TEXT[] := ARRAY[
    '0317598642', '7092154863', '4206871359', '1750983426', '6123045978',
    '3674209581', '5869720134', '8945362017', '9438617205', '2581436790'
  ];
  state INTEGER := 0;
BEGIN
  IF value !~ '^[0-9]{3}11[0-9]{10}$'
     OR created_at < DATE '2000-01-01' OR created_at >= DATE '2100-01-01'
     OR substr(value, 6, 2) <> right(extract(year FROM created_at)::text, 2) THEN
    RETURN false;
  END IF;
  FOR i IN 1..15 LOOP
    state := substr(damm[state + 1], 1 + substr(value, i, 1)::int, 1)::int;
  END LOOP;
  RETURN state = 0;
END;
$$;

ALTER TABLE "Account"
  ADD COLUMN "publicId" TEXT,
  ADD CONSTRAINT "Account_publicId_format" CHECK (valid_account_public_id("publicId", "createdAt"));
CREATE UNIQUE INDEX "Account_publicId_key" ON "Account"("publicId");
CREATE TRIGGER account_public_id_assigned
AFTER INSERT OR UPDATE OF "publicId" ON "Account"
FOR EACH ROW EXECUTE FUNCTION reserve_account_public_id();

COMMIT;
