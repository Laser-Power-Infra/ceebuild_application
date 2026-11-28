-- Production role (GM 28-11-2026). users.role is free text with no CHECK constraint, so the new role needs no DDL.
-- Forced password change on first login for accounts made with a temporary password.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "must_change_password" BOOLEAN NOT NULL DEFAULT false;
