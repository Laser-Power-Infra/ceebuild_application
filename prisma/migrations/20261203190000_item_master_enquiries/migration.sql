-- Round 3 (02-12-2026): item / BOM master (BOM once per item, revisions only from approved drawings),
-- state-specific mandatory utilities, pre-approved drawing options on every enquiry, and the enquiries
-- page completion (party group, editable enquiry state, Drive folder per enquiry).
-- Puja's enquiries/admin mail 01-12-2026 §1 and §6. Additive only.
-- NOTE: the older table item_master (legacy load, mark + section + length) is a part / mark master and is
-- not touched; the structure-level item master with its BOM is bom_items.

-- Settings with seeded defaults (no constants in code).
CREATE TABLE IF NOT EXISTS enquiry_item_settings (
  id                     INTEGER PRIMARY KEY DEFAULT 1,
  item_code_prefix       TEXT NOT NULL DEFAULT 'ITM',
  item_code_digits       INTEGER NOT NULL DEFAULT 5,
  -- Name similarity (%) from which an existing item is shown as a likely match (blocks a silent duplicate).
  likely_match_pct       NUMERIC(6,2) NOT NULL DEFAULT 60,
  -- Set weight within this % (same item type) also counts as a likely match.
  likely_wt_pct          NUMERIC(6,2) NOT NULL DEFAULT 3,
  -- Enquiry option: set weight difference (%) shown as a difference from the enquiry.
  option_wt_diff_pct     NUMERIC(6,2) NOT NULL DEFAULT 5,
  -- Drive folder per enquiry through the n8n "enquiry-drive-folder" workflow (off until the workflow exists).
  enquiry_drive_enabled  BOOLEAN NOT NULL DEFAULT false,
  enquiry_drive_root     TEXT NOT NULL DEFAULT 'Ceebuild Enquiries',
  -- Laser group: party_master.party_group value, and Laser mail domains (comma list, pending from Puja).
  laser_group_name       TEXT NOT NULL DEFAULT 'Laser',
  laser_email_domains    TEXT NOT NULL DEFAULT '',
  updated_by_name        TEXT,
  updated_at             TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT enquiry_item_settings_one_row CHECK (id = 1)
);
INSERT INTO enquiry_item_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Utilities that require their own pre-approved drawings ("state-specific mandatory").
CREATE TABLE IF NOT EXISTS utility_drawing_rules (
  id               SERIAL PRIMARY KEY,
  utility          TEXT NOT NULL,
  state_name       TEXT,
  mandatory        BOOLEAN NOT NULL DEFAULT true,
  note             TEXT,
  active           BOOLEAN NOT NULL DEFAULT true,
  deleted_at       TIMESTAMPTZ(6),
  updated_by_name  TEXT,
  updated_at       TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS utility_drawing_rules_key ON utility_drawing_rules (upper(utility), upper(coalesce(state_name, '')));
INSERT INTO utility_drawing_rules (utility, state_name, mandatory, note, updated_by_name)
VALUES ('SBPDCL', 'Bihar', true, 'Puja 01-12-2026 §6: only SBPDCL approved drawings', 'seed'),
       ('KESCo', 'Uttar Pradesh', true, 'Puja 01-12-2026 §6: only KESCo approved drawings', 'seed')
ON CONFLICT DO NOTHING;

-- Item master (structure level): one BOM per item, with an item code.
CREATE TABLE IF NOT EXISTS bom_items (
  id               SERIAL PRIMARY KEY,
  item_code        TEXT NOT NULL,
  name             TEXT NOT NULL,
  name_key         TEXT NOT NULL,
  item_type        TEXT,
  utility          TEXT,
  state_name       TEXT,
  finish           TEXT,
  uom              TEXT,
  -- BOM signature of the current revision (section|length|qty per line, sorted): identical BOM = duplicate.
  bom_sig          TEXT,
  current_rev_id   INTEGER,
  -- ACTIVE | INACTIVE
  status           TEXT NOT NULL DEFAULT 'ACTIVE',
  not_dup_reason   TEXT,
  created_by_id    INTEGER,
  created_by_name  TEXT,
  created_at       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at       TIMESTAMPTZ(6)
);
CREATE UNIQUE INDEX IF NOT EXISTS bom_items_code_key ON bom_items (item_code);
CREATE INDEX IF NOT EXISTS bom_items_name_key_idx ON bom_items (name_key);
CREATE INDEX IF NOT EXISTS bom_items_type_idx ON bom_items (item_type);

-- Master BOM revisions: Rev 0 from the first confirmed BOM, later revisions only from an approved drawing
-- or an approved revision (approval ref), with the change comparison against the previous revision.
CREATE TABLE IF NOT EXISTS bom_item_revisions (
  id                 SERIAL PRIMARY KEY,
  bom_item_id        INTEGER NOT NULL REFERENCES bom_items(id) ON DELETE CASCADE,
  rev_no             INTEGER NOT NULL,
  -- FIRST_BOM | APPROVED_DRAWING | APPROVED_REVISION
  source             TEXT NOT NULL,
  drawing_id         INTEGER,
  drawing_ref        TEXT,
  approval_ref       TEXT,
  approval_date      DATE,
  from_item_bom_id   INTEGER,
  set_wt_kg          NUMERIC(14,3),
  line_count         INTEGER NOT NULL DEFAULT 0,
  lines              JSONB NOT NULL DEFAULT '[]'::jsonb,
  changes            JSONB,
  -- CURRENT | SUPERSEDED
  status             TEXT NOT NULL DEFAULT 'CURRENT',
  created_by_name    TEXT,
  created_at         TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS bom_item_revisions_rev_key ON bom_item_revisions (bom_item_id, rev_no);
CREATE INDEX IF NOT EXISTS bom_item_revisions_drawing_idx ON bom_item_revisions (drawing_id);

-- Where an item master revision was used (docket item), so running orders can be kept on their revision.
CREATE TABLE IF NOT EXISTS bom_item_uses (
  id              SERIAL PRIMARY KEY,
  bom_item_id     INTEGER NOT NULL REFERENCES bom_items(id) ON DELETE CASCADE,
  rev_id          INTEGER NOT NULL,
  item_id         INTEGER NOT NULL,
  docket_id       INTEGER,
  item_bom_id     INTEGER,
  -- ENQUIRY_OPTION | MASTER_ADD
  source          TEXT NOT NULL,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS bom_item_uses_item_key ON bom_item_uses (bom_item_id, item_id);
CREATE INDEX IF NOT EXISTS bom_item_uses_docket_idx ON bom_item_uses (docket_id);

-- Running order kept on a revision; only Puja (Admin) moves it to another revision.
CREATE TABLE IF NOT EXISTS bom_item_order_revs (
  id              SERIAL PRIMARY KEY,
  bom_item_id     INTEGER NOT NULL REFERENCES bom_items(id) ON DELETE CASCADE,
  order_id        INTEGER NOT NULL,
  rev_id          INTEGER NOT NULL,
  moved_by_name   TEXT,
  moved_at        TIMESTAMPTZ(6),
  created_at      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS bom_item_order_revs_key ON bom_item_order_revs (bom_item_id, order_id);

-- Option chosen per enquiry item: a pre-approved drawing, a new BOM, or (mandatory utility without a
-- drawing) "subject to approval" / "regret".
CREATE TABLE IF NOT EXISTS enquiry_drawing_choices (
  id              SERIAL PRIMARY KEY,
  intake_id       INTEGER NOT NULL,
  item_id         INTEGER NOT NULL,
  -- DRAWING | NEW_BOM | SUBJECT_TO_APPROVAL | REGRET
  choice          TEXT NOT NULL,
  drawing_id      INTEGER,
  bom_item_id     INTEGER,
  rev_id          INTEGER,
  item_bom_id     INTEGER,
  note            TEXT,
  chosen_by_name  TEXT,
  chosen_at       TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS enquiry_drawing_choices_key ON enquiry_drawing_choices (intake_id, item_id);

-- Per enquiry: editable state / district / end client and its Drive folder.
CREATE TABLE IF NOT EXISTS enquiry_meta (
  id                  SERIAL PRIMARY KEY,
  intake_id           INTEGER NOT NULL,
  state_name          TEXT,
  district            TEXT,
  end_client          TEXT,
  state_edited_by     TEXT,
  -- NONE | REQUESTED | CREATED | MOVE_REQUESTED | MOVED
  drive_status        TEXT NOT NULL DEFAULT 'NONE',
  drive_folder_id     TEXT,
  drive_url           TEXT,
  drive_order_id      INTEGER,
  drive_note          TEXT,
  updated_at          TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS enquiry_meta_intake_key ON enquiry_meta (intake_id);

-- Party master "Party group" (Laser group etc.).
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS party_group TEXT;
