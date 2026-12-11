-- Project purchase history (Laser) – rule 245 (Puja 11-12-2026: "Refer this sheet, create a new tab and map it as the
-- project historical purchase data"). Source = Google Sheet "Project Purchase Execution Tracking – Power BI Data"
-- (Laser Power & Infra's Power BI report PROJECT PURCHASE EXECUTION TRACKING: Laser's purchase orders to vendors,
-- values in Rs crore as exported). Additive and idempotent.
--
--   laser_purchase_snapshots  one load of the workbook (Maintenance job LASER_PURCHASE_HIST_1112, file hash) or of the
--                             n8n batches of one snapshot date (POST /api/n8n/laser-purchase-import, source N8N).
--                             Never deleted: a newer snapshot is added beside the older ones (the page shows the latest
--                             by default). Only the Undo of the Maintenance run that made it deletes it (rows go with it).
--   laser_purchase_rows       every row of every tab as-is: data = the cells keyed "<column letter>:<header>" (duplicate
--                             header names stay apart by their position), raw tabs (About, Summaries & Lists) keyed by
--                             the column letter with the block title in block. vrno_key = poNoKey(VRNO); order_id = the
--                             app order with that PO no. / order ref alias when exactly one fits (map_basis says why),
--                             else NULL – never guessed.
CREATE TABLE IF NOT EXISTS laser_purchase_snapshots (
  id             SERIAL PRIMARY KEY,
  source         TEXT NOT NULL DEFAULT 'FILE',
  source_title   TEXT NOT NULL,
  snapshot_date  DATE NOT NULL,
  file_name      TEXT,
  file_hash      TEXT,
  loaded_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  loaded_by      TEXT,
  row_counts     JSONB NOT NULL DEFAULT '{}'::jsonb,
  tabs           JSONB NOT NULL DEFAULT '{}'::jsonb,
  note           TEXT,
  CONSTRAINT laser_purchase_snapshots_source_chk CHECK (source IN ('FILE', 'N8N'))
);
CREATE UNIQUE INDEX IF NOT EXISTS laser_purchase_snapshots_hash ON laser_purchase_snapshots (file_hash) WHERE file_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS laser_purchase_snapshots_date ON laser_purchase_snapshots (snapshot_date DESC, id DESC);

CREATE TABLE IF NOT EXISTS laser_purchase_rows (
  id           BIGSERIAL PRIMARY KEY,
  snapshot_id  INTEGER NOT NULL REFERENCES laser_purchase_snapshots(id) ON DELETE CASCADE,
  tab          TEXT NOT NULL,
  row_no       INTEGER NOT NULL,
  block        TEXT,
  vrno         TEXT,
  vrno_key     TEXT,
  item_code    TEXT,
  item_name    TEXT,
  uom          TEXT,
  party        TEXT,
  data         JSONB NOT NULL,
  order_id     INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  map_basis    TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS laser_purchase_rows_pos ON laser_purchase_rows (snapshot_id, tab, row_no);
CREATE INDEX IF NOT EXISTS laser_purchase_rows_vrno ON laser_purchase_rows (vrno_key);
CREATE INDEX IF NOT EXISTS laser_purchase_rows_order ON laser_purchase_rows (order_id) WHERE order_id IS NOT NULL;
