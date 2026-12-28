-- Расширяем схему до выпуска API. Действующие учётные записи сохраняют прежнюю политику.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '20s';

-- AlterTable
ALTER TABLE "User" ADD COLUMN "email" TEXT,
ADD COLUMN "emailLoginRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Account" ADD COLUMN "emailLoginRequired" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "EmailChallenge" (
    "id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "credential" TEXT NOT NULL,
    "client" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailCodeEvent" (
    "id" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "failed" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailCodeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmailChallenge_subject_idx" ON "EmailChallenge"("subject");

-- CreateIndex
CREATE INDEX "EmailChallenge_expiresAt_idx" ON "EmailChallenge"("expiresAt");

-- CreateIndex
CREATE INDEX "EmailCodeEvent_target_createdAt_idx" ON "EmailCodeEvent"("target", "createdAt");

-- CreateIndex
CREATE INDEX "EmailCodeEvent_subject_createdAt_idx" ON "EmailCodeEvent"("subject", "createdAt");

-- CreateIndex
CREATE INDEX "EmailCodeEvent_createdAt_idx" ON "EmailCodeEvent"("createdAt");

-- AlterTable
ALTER TABLE "StaffSession" ADD COLUMN "clientLabel" TEXT NOT NULL DEFAULT 'Устройство',
ADD COLUMN "deviceId" TEXT,
ADD COLUMN "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "verifiedUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "AccountSession" ADD COLUMN "clientLabel" TEXT NOT NULL DEFAULT 'Устройство',
ADD COLUMN "deviceId" TEXT,
ADD COLUMN "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "verifiedUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "legacyLoginEnabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "OrgSession" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "clientLabel" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrustedDevice" (
    "id" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "credential" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "clientLabel" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrustedDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthRollout" (
    "name" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthRollout_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE INDEX "OrgSession_orgId_expiresAt_idx" ON "OrgSession"("orgId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "TrustedDevice_secretHash_key" ON "TrustedDevice"("secretHash");

-- CreateIndex
CREATE INDEX "TrustedDevice_subject_expiresAt_idx" ON "TrustedDevice"("subject", "expiresAt");

-- AddForeignKey
ALTER TABLE "OrgSession" ADD CONSTRAINT "OrgSession_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "Account" ADD COLUMN "codesIssuedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "RecoveryCode" (
    "codeHash" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,

    CONSTRAINT "RecoveryCode_pkey" PRIMARY KEY ("codeHash")
);

-- CreateTable
CREATE TABLE "AuthGrant" (
    "id" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "client" TEXT NOT NULL,
    "credential" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuthGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecoveryCode_accountId_idx" ON "RecoveryCode"("accountId");

-- CreateIndex
CREATE INDEX "AuthGrant_subject_idx" ON "AuthGrant"("subject");

-- CreateIndex
CREATE INDEX "AuthGrant_expiresAt_idx" ON "AuthGrant"("expiresAt");

-- AddForeignKey
ALTER TABLE "RecoveryCode" ADD CONSTRAINT "RecoveryCode_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "User" ADD COLUMN "activationPending" BOOLEAN NOT NULL DEFAULT false;

-- Повторное назначение прежней роли не возвращает доступ старой сессии.
CREATE FUNCTION revoke_staff_credentials() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "StaffSession" WHERE "userId" = NEW.id;
  DELETE FROM "TrustedDevice" WHERE "subject" = 'staff:' || NEW.id;
  DELETE FROM "EmailChallenge" WHERE "subject" = 'staff:' || NEW.id;
  INSERT INTO "AuthRollout" ("name") VALUES ('sessions:staff:' || NEW.id)
    ON CONFLICT ("name") DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER staff_credentials_changed
AFTER UPDATE OF "role", "passwordHash", "email", "emailVerifiedAt", "emailLoginRequired", "activationPending" ON "User"
FOR EACH ROW WHEN (
  OLD."role" IS DISTINCT FROM NEW."role" OR
  OLD."passwordHash" IS DISTINCT FROM NEW."passwordHash" OR
  OLD."emailVerifiedAt" IS DISTINCT FROM NEW."emailVerifiedAt" OR
  (OLD."emailVerifiedAt" IS NOT NULL AND OLD."email" IS DISTINCT FROM NEW."email") OR
  OLD."activationPending" IS DISTINCT FROM NEW."activationPending" OR
  OLD."emailLoginRequired" IS DISTINCT FROM NEW."emailLoginRequired"
) EXECUTE FUNCTION revoke_staff_credentials();

-- CreateTable
CREATE TABLE "OwnerInvitation" (
    "orgId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OwnerInvitation_pkey" PRIMARY KEY ("orgId")
);

-- CreateTable
CREATE TABLE "OwnershipAudit" (
    "id" BIGSERIAL NOT NULL,
    "orgId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OwnershipAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OwnerInvitation_email_expiresAt_idx" ON "OwnerInvitation"("email", "expiresAt");

-- CreateIndex
CREATE INDEX "OwnershipAudit_orgId_createdAt_idx" ON "OwnershipAudit"("orgId", "createdAt");

-- AddForeignKey
ALTER TABLE "OwnerInvitation" ADD CONSTRAINT "OwnerInvitation_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
