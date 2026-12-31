BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE TABLE "MainAdminIdentity" (
  "staffId" TEXT PRIMARY KEY DEFAULT '000000000000000' CHECK ("staffId" = '000000000000000'),
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "MainAdminIdentity_userId_key" ON "MainAdminIdentity"("userId");

-- Привязка постоянна даже при смене SUPERADMIN_LOGIN или появлении второго администратора.
CREATE TRIGGER permanent_main_admin_identity
BEFORE UPDATE OR DELETE OR TRUNCATE ON "MainAdminIdentity"
FOR EACH STATEMENT EXECUTE FUNCTION reject_public_id_reservation_change();

COMMIT;
