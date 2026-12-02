-- Rev 4 §5 purchase split at 2 MT (02-12-2026): sections below rm_split_min_kg per indent are HELD,
-- released to local purchase (rm_small_lot_purchaser) when the cumulative requirement crosses it.
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS rm_split_min_kg INTEGER NOT NULL DEFAULT 2000;
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS rm_small_lot_purchaser TEXT NOT NULL DEFAULT 'Pandeyji';

-- M-list tracker (Puja 01-12-2026, not_configured_M.json M01-M22): pending setup items, editable.
CREATE TABLE IF NOT EXISTS setup_items (
  id              SERIAL PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,
  parent_code     TEXT,
  kind            TEXT NOT NULL DEFAULT 'SETUP',
  area            TEXT,
  title           TEXT NOT NULL,
  current_state   TEXT,
  required        TEXT,
  owner           TEXT,
  priority        TEXT,
  status          TEXT NOT NULL DEFAULT 'OPEN',
  status_manual   BOOLEAN NOT NULL DEFAULT FALSE,
  target_date     DATE,
  requested_on    DATE,
  details         JSONB,
  remarks         TEXT,
  source_doc      TEXT,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  updated_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS setup_items_status_idx ON setup_items (status);

-- M03: S5 RM indent sheet loaded 02-12-2026 - weight difference rules D17 / D18 now run.
UPDATE legacy_diff_rules SET status = 'ACTIVE', needs = 'S5 loaded 02-12-2026 (lg_indent_domestic / lg_indent_export)' WHERE code IN ('D17', 'D18') AND status = 'PENDING_SOURCE';
