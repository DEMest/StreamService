BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '2s';

-- Заполняет только отдельная data migration. Действующие записи Account не меняем.
CREATE TABLE "AccountIdBackfill" (
  "accountId" TEXT PRIMARY KEY REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "serial" INTEGER NOT NULL CHECK ("serial" BETWEEN 0 AND 9999999)
);

COMMIT;
