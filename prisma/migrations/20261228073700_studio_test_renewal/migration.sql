BEGIN;
SET LOCAL lock_timeout = '2s';

-- Задействованные пакеты без продлений по-прежнему читаются по id и тарифу.
ALTER TABLE "StudioTestPayment"
  ADD COLUMN "accessId" TEXT,
  ADD COLUMN "answerLimit" INTEGER;

COMMIT;
