-- (1) Gate inward register (Puja 20-12-2026: "Laser AC me GSheet hai Ceebuild related, wo check karo"): the AD Report
--     IN-OUT sheet rows as-is (date, party, goods, unit, qty, kg, weight slip), loaded by the Maintenance job
--     GATE_INWARD; used by the contractor bill stock check ("steel ghar pe tha kya") and never as stock itself.
-- (2) WhatsApp outbox attachments + explicit group (DI -> Accounts group with the draft tax invoice).
-- (3) Settings for the DI billing message. Additive only.
CREATE TABLE IF NOT EXISTS "gate_inward_lines" (
  "id" SERIAL PRIMARY KEY,
  "source" TEXT NOT NULL DEFAULT 'AD_REPORT_IN_OUT',
  "row_key" TEXT NOT NULL,
  "received_date" DATE,
  "party" TEXT,
  "party_id" INTEGER,
  "description" TEXT,
  "size_key" TEXT,
  "unit" TEXT,
  "qty" DECIMAL(16, 3),
  "kg" DECIMAL(16, 3),
  "weight_slip" TEXT,
  "invoice_no" TEXT,
  "grn_no" TEXT,
  -- RM (steel bought) | GALV_IN (back from a galvaniser) | OUTSOURCED (made pieces from a job worker / fabricator) | OTHER
  "kind" TEXT NOT NULL DEFAULT 'OTHER',
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "gate_inward_lines_key" ON "gate_inward_lines" ("source", "row_key");
CREATE INDEX IF NOT EXISTS "gate_inward_lines_date" ON "gate_inward_lines" ("received_date");

ALTER TABLE "wa_outbox" ADD COLUMN IF NOT EXISTS "group_name" TEXT;
ALTER TABLE "wa_outbox" ADD COLUMN IF NOT EXISTS "attachment_key" TEXT;
ALTER TABLE "wa_outbox" ADD COLUMN IF NOT EXISTS "attachment_name" TEXT;

INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('WA_GROUP_ACCOUNTS', 'CEEBUILD Accounts', 'WhatsApp group for accounts messages (DI -> bill creation)', 'WhatsApp', FALSE),
  ('WA_ACCOUNTS_BILLING_TO', '', 'Mobile of the accountant tagged for bill creation on a new DI (Kaushal)', 'WhatsApp', TRUE),
  ('DI_BILLING_AUTO_SEND', 'ON', 'New DI -> Accounts group message with draft tax invoice: ON / OFF', 'WhatsApp', FALSE)
ON CONFLICT (key) DO NOTHING;

INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('DRAFT_INVOICE_GST_PCT', 'Draft tax invoice on a DI – GST %', 18, NULL, '%', false, 'Puja 20-12-2026: draft tax invoice sent with the DI to the Accounts group; CGST + SGST half each within the state, else IGST')
ON CONFLICT ("key") DO NOTHING;
