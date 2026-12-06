-- Tally party name -> app party (Puja 06-12-2026, owned by Accounts): exact-name / same-GSTIN matches auto-link and are
-- recorded (edit_logs); unclear names wait for Accounts to confirm. Used by the Tally <-> execution gap checks.
-- NEW TABLE ONLY. Take a DB backup first.
CREATE TABLE IF NOT EXISTS tally_party_map (
  id                SERIAL PRIMARY KEY,
  tally_name        TEXT NOT NULL,
  tally_gstin       TEXT,
  sources           TEXT[] NOT NULL DEFAULT '{}',
  party_id          INT,
  app_name          TEXT,
  status            VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  why               TEXT,
  candidates        JSONB NOT NULL DEFAULT '[]',
  confirmed_by_name TEXT,
  confirmed_at      TIMESTAMPTZ,
  remarks           TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS tally_party_map_name_key ON tally_party_map(tally_name);
CREATE INDEX IF NOT EXISTS tally_party_map_status_idx ON tally_party_map(status);

-- Tally data line on Accounts pages (Puja 06-12-2026): amber when the last import is older than this.
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('TALLY_STALE_DAYS', 'Tally data – amber when last import older than', 7, NULL, 'days', false, 'The "Tally data: … last updated …" line under Accounts page titles turns amber after this.')
ON CONFLICT ("key") DO NOTHING;

-- Steel stock Tally vs factory (Puja 06-12-2026): unexplained difference above this % of stock is escalated to Puja.
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('STEEL_GAP_ESCALATE_PCT', 'Steel stock – escalate unexplained difference above', 2, NULL, '%', false, 'Tally stock vs factory stock: what is left after the explained gap lines (a–e) is escalated to Puja above this % of stock.')
ON CONFLICT ("key") DO NOTHING;
