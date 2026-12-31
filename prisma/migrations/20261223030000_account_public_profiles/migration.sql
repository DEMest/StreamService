BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE "Account" ADD COLUMN "publicProfile" BOOLEAN NOT NULL DEFAULT false;
COMMIT;
