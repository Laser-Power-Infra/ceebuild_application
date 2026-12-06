-- Old indents of closed contracts are kept with status LEGACY (src/lib/legacy/legacyIndent.ts, INDENT_STATUSES in
-- src/modules/rm/columns.ts). The check constraint only allowed DRAFT / ISSUED / CANCELLED, so the loader
-- scripts/legacy_indents_closed.ts failed (23514). Widen the allowed list; no row is changed.
ALTER TABLE "rm_indents" DROP CONSTRAINT IF EXISTS "rm_indents_status_chk";
ALTER TABLE "rm_indents" ADD CONSTRAINT "rm_indents_status_chk" CHECK ("status" IN ('DRAFT', 'ISSUED', 'CANCELLED', 'LEGACY'));
