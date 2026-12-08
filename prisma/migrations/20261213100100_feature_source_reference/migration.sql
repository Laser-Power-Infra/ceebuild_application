-- Part drawing format (Puja 08-12-2026, Lanarsy annexure): a drawing feature may come from an earlier approved
-- drawing of the same item / client (source REFERENCE, its no. in the note). Widens the source check only;
-- idempotent (safe to apply again from Admin > Maintenance).
ALTER TABLE "drawing_features" DROP CONSTRAINT IF EXISTS "drawing_features_source_chk";
ALTER TABLE "drawing_features" ADD CONSTRAINT "drawing_features_source_chk" CHECK ("source" IN ('DRAWING', 'REFERENCE', 'STANDARD', 'MANUAL'));
