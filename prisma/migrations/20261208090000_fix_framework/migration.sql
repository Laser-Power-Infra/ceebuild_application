-- Shared "Fix" for every flag / gap / pending list (Puja 06-12-2026): one record per fix with who / when, the rows it
-- closes, and whether it applied within the rules (AUTO) or waits for Admin. Tally item name -> section mapping
-- (saved once, applies to every voucher with that item name). NEW TABLES ONLY + one AI purpose. Take a DB backup first.
CREATE TABLE IF NOT EXISTS fix_records (
  id               SERIAL PRIMARY KEY,
  list_key         VARCHAR(40) NOT NULL,
  row_key          VARCHAR(300) NOT NULL,
  also_closes      TEXT[] NOT NULL DEFAULT '{}',
  action           VARCHAR(20) NOT NULL,
  status           VARCHAR(20) NOT NULL,
  target_ref       TEXT,
  target_label     TEXT,
  reason           TEXT,
  rule_note        TEXT,
  owner            TEXT,
  fixed_by_id      INT,
  fixed_by_name    TEXT NOT NULL,
  fixed_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by_name  TEXT,
  decided_at       TIMESTAMPTZ,
  decision_remark  TEXT
);
CREATE INDEX IF NOT EXISTS fix_records_list_idx ON fix_records(list_key, row_key);
CREATE INDEX IF NOT EXISTS fix_records_status_idx ON fix_records(status);

CREATE TABLE IF NOT EXISTS tally_item_map (
  id               SERIAL PRIMARY KEY,
  item_name        TEXT NOT NULL,
  item_key         TEXT NOT NULL,
  section_key      TEXT,
  not_steel        BOOLEAN NOT NULL DEFAULT false,
  status           VARCHAR(20) NOT NULL DEFAULT 'CONFIRMED',
  how              TEXT,
  ai_section_key   TEXT,
  mapped_by_name   TEXT,
  mapped_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS tally_item_map_name_key ON tally_item_map(item_name);
CREATE INDEX IF NOT EXISTS tally_item_map_key_idx ON tally_item_map(item_key);

-- AI best-match suggestion on the Fix screen (one lite call per unread item name, cached).
UPDATE ai_guard_settings SET value = value || ',fix_suggest'
WHERE key = 'ai_allowed_purposes' AND value NOT LIKE '%fix_suggest%';
