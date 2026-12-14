-- Rule 248 (Puja 14-12-2026): the Google Sheet "CEEBUILD - Open Orders Drawing & BOM Register" (tab "BOM Register") is
-- linked READ-ONLY. The app never writes to the sheet and a sync never changes the app BOM: rows are mirrored into
-- bom_register_rows (upsert by order + mark / section; rows gone from the sheet are removed from this mirror only) and
-- shown beside the app BOM (order › BOM, order › Drawings & mapping). An approved value reaches the BOM only by an
-- Admin's "Apply approved value" (one line, through Fix line – edit_logs + bom_line_fixes).
-- Additive and idempotent (can be applied from Admin › Maintenance):
--   bom_register_rows             the mirror
--   bom_register_syncs            one row per sync (rows read, inserted / updated / removed, errors)
--   exec_settings BOM_REGISTER_SHEET_ID / BOM_REGISTER_TAB   (Admin › Integrations)
--   scheduled_jobs bom-register-sync   every 30 min + Sync now

CREATE TABLE IF NOT EXISTS bom_register_rows (
  id                     SERIAL PRIMARY KEY,
  order_id               INTEGER NOT NULL,
  row_key                TEXT NOT NULL,
  mark                   TEXT NOT NULL,
  section                TEXT,
  length_mm              NUMERIC(14, 3),
  qty_per_set            NUMERIC(14, 3),
  sets                   NUMERIC(14, 3),
  total_qty              NUMERIC(14, 3),
  kg_per_m               NUMERIC(14, 4),
  unit_wt_kg             NUMERIC(14, 4),
  total_wt_kg            NUMERIC(16, 3),
  description            TEXT,
  approved_drg_ids       INTEGER[] NOT NULL DEFAULT '{}',
  prod_drg_ids           INTEGER[] NOT NULL DEFAULT '{}',
  pd_page                INTEGER,
  legacy_uid             TEXT,
  legacy_drawing_label   TEXT,
  legacy_drawing_url     TEXT,
  app_bom_issue          TEXT,
  dispatched             NUMERIC(14, 3),
  balance_qty            NUMERIC(14, 3),
  balance_wt_kg          NUMERIC(16, 3),
  balance_basis          TEXT,
  check_vs_approved      TEXT,
  approved_length_mm     NUMERIC(14, 3),
  approved_qty_per_set   NUMERIC(14, 3),
  sheet_row_no           INTEGER NOT NULL,
  sig                    TEXT NOT NULL,
  synced_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS bom_register_rows_order_key ON bom_register_rows (order_id, row_key);
CREATE INDEX IF NOT EXISTS bom_register_rows_order ON bom_register_rows (order_id);

CREATE TABLE IF NOT EXISTS bom_register_syncs (
  id            SERIAL PRIMARY KEY,
  at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  by_name       TEXT,
  sheet_id      TEXT,
  sheet_title   TEXT,
  status        TEXT NOT NULL,
  rows_read     INTEGER NOT NULL DEFAULT 0,
  inserted      INTEGER NOT NULL DEFAULT 0,
  updated       INTEGER NOT NULL DEFAULT 0,
  removed       INTEGER NOT NULL DEFAULT 0,
  skipped       INTEGER NOT NULL DEFAULT 0,
  per_order     JSONB,
  error         TEXT
);
CREATE INDEX IF NOT EXISTS bom_register_syncs_at ON bom_register_syncs (at DESC);

INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('BOM_REGISTER_SHEET_ID', '18SG6bdthZ3mIskLH9V4yQvVr4nwAL1I1OloAe8NuNAA', 'BOM Register (Google Sheet, read-only): sheet id or link read by the sync bom-register-sync (share the sheet as Viewer with the Google account shown on Admin › Integrations)', 'Integrations', FALSE),
  ('BOM_REGISTER_TAB', 'BOM Register', 'BOM Register (Google Sheet): tab name to read (row 1 = header)', 'Integrations', FALSE)
ON CONFLICT (key) DO NOTHING;

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('bom-register-sync', 'BOM Register (Google Sheet) – read-only sync (every 30 min)', 'SCHEDULED', '*/30 * * * *', TRUE,
   'Rule 248: the tab exec_settings BOM_REGISTER_TAB of the Google Sheet BOM_REGISTER_SHEET_ID is read from the server (app service account, else the mailbox Drive sign-in) and mirrored into bom_register_rows (upsert; rows gone from the sheet removed from the mirror). Never writes to the sheet, never changes the app BOM. Each sync logged in bom_register_syncs. Page: Admin › Integrations (Test connection / Sync now); order › BOM and Drawings & mapping.',
   'App only', 248)
ON CONFLICT (job_key) DO NOTHING;
