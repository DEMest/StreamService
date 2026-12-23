BEGIN;
SET LOCAL lock_timeout = '2s';

-- Старые приглашения сохраняют обязательную проверку почты и исходный срок.
ALTER TABLE "SecretaryInvitation"
  ALTER COLUMN "email" DROP NOT NULL,
  ADD COLUMN "targetAccountId" TEXT,
  ADD COLUMN "openLink" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "issuerKind" TEXT CHECK ("issuerKind" IN ('owner', 'organization', 'executor')),
  ADD CONSTRAINT "SecretaryInvitation_recipient" CHECK (
    ("email" IS NOT NULL AND "targetAccountId" IS NULL AND NOT "openLink")
    OR ("email" IS NULL AND ("targetAccountId" IS NOT NULL OR "openLink"))
  );
CREATE INDEX "SecretaryInvitation_targetAccountId_expiresAt_idx"
  ON "SecretaryInvitation"("targetAccountId", "expiresAt");
CREATE INDEX "SecretaryInvitation_email_expiresAt_idx"
  ON "SecretaryInvitation"("email", "expiresAt");

COMMIT;
