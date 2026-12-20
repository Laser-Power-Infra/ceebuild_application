-- Contractor bill line trail (Puja 21-12-2026): stages of the mark on its order (GI out / in, re-GI, segregation, sale)
-- with their gate / kanta records, and the window looked at after the statement date. Additive only.
ALTER TABLE "contractor_bill_marks" ADD COLUMN IF NOT EXISTS "trail" JSONB NOT NULL DEFAULT '[]';
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('CONTRACTOR_BILL_TRAIL_DAYS', 'Contractor bill – later stages of the mark (GI in, segregation, sale) looked at after the statement date', 60, NULL, 'days', false,
   'Puja 21-12-2026: sale and segregation mapped separately with the respective incoming / outgoing; also used to find the order when no GI-out matches')
ON CONFLICT ("key") DO NOTHING;
