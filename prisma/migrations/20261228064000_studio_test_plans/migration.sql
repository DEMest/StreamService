BEGIN;
SET LOCAL lock_timeout = '2s';

-- Старые локальные платежи на 10 ₽ не являются покупками новых пакетов.
ALTER TABLE "StudioTestPayment"
  ADD COLUMN "planId" TEXT,
  ADD COLUMN "answersUsed" INTEGER NOT NULL DEFAULT 0;

COMMIT;
