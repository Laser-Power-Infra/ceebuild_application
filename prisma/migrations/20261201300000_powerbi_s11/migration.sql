-- S11 Power BI "CEEBUILD ORDER TO EXECUTION" (Puja 01-12-2026). Additive only.
-- Each Power BI table is loaded AS-IS into the legacy store (lg_source / lg_row, read-only, one lg_s11_* view
-- per table) by src/modules/powerbi/server/run.ts. Rows are appended by key: a changed row with the same key
-- is a new version row, the old legacy row is never changed.

-- Run log (one row per extract / discovery run).
CREATE TABLE IF NOT EXISTS "powerbi_runs" (
  "id" SERIAL PRIMARY KEY,
  "kind" TEXT NOT NULL DEFAULT 'EXTRACT',
  "status" TEXT NOT NULL DEFAULT 'RUNNING',
  "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "finished_at" TIMESTAMPTZ,
  "triggered_by" TEXT,
  "rows" JSONB NOT NULL DEFAULT '{}',
  "errors" JSONB NOT NULL DEFAULT '[]',
  "datasources" JSONB,
  "notes" TEXT,
  CONSTRAINT "powerbi_runs_kind_chk" CHECK ("kind" IN ('EXTRACT', 'DISCOVER')),
  CONSTRAINT "powerbi_runs_status_chk" CHECK ("status" IN ('RUNNING', 'OK', 'PARTIAL', 'FAILED', 'NOT_CONFIGURED'))
);
CREATE INDEX IF NOT EXISTS "powerbi_runs_started_idx" ON "powerbi_runs" ("started_at" DESC);

-- One row per Power BI table found by discovery (COLUMNSTATISTICS), with the proposed key and last refresh.
CREATE TABLE IF NOT EXISTS "powerbi_tables" (
  "table_name" TEXT PRIMARY KEY,
  "legacy_table" TEXT,
  "source_id" INTEGER REFERENCES "lg_source" ("id"),
  "row_count" INTEGER,
  "columns" JSONB NOT NULL DEFAULT '[]',
  "header" JSONB,
  "paging" JSONB,
  "key_used" JSONB,
  "proposed_key" JSONB,
  "report_page" TEXT,
  "last_extract_rows" INTEGER,
  "last_inserted" INTEGER,
  "last_versions" INTEGER,
  "last_refresh" TIMESTAMPTZ,
  "last_run_id" INTEGER,
  "last_error" TEXT,
  "discovered_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Latest snapshot per table (replaced every run) for the snapshot view / Google Sheet.
CREATE TABLE IF NOT EXISTS "powerbi_snapshot" (
  "table_name" TEXT NOT NULL,
  "row_no" INTEGER NOT NULL,
  "vals" JSONB NOT NULL,
  "run_id" INTEGER,
  "loaded_on" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY ("table_name", "row_no")
);

-- Append-only key register: which legacy row holds which key / version (insert only).
CREATE TABLE IF NOT EXISTS "powerbi_row_keys" (
  "id" BIGSERIAL PRIMARY KEY,
  "source_id" INTEGER NOT NULL REFERENCES "lg_source" ("id"),
  "key_spec" TEXT NOT NULL,
  "row_key" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "lg_row_id" BIGINT NOT NULL REFERENCES "lg_row" ("id"),
  "row_hash" TEXT NOT NULL,
  "run_id" INTEGER,
  "first_seen" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "powerbi_row_keys_key" ON "powerbi_row_keys" ("source_id", "key_spec", "row_key", "version");
CREATE OR REPLACE RULE "powerbi_row_keys_no_update" AS ON UPDATE TO "powerbi_row_keys" DO INSTEAD NOTHING;
CREATE OR REPLACE RULE "powerbi_row_keys_no_delete" AS ON DELETE TO "powerbi_row_keys" DO INSTEAD NOTHING;

-- Which source tables feed which difference rule (S11 pages -> rules). PENDING_SOURCE until data exists.
CREATE TABLE IF NOT EXISTS "legacy_rule_sources" (
  "id" SERIAL PRIMARY KEY,
  "rule_code" TEXT NOT NULL REFERENCES "legacy_diff_rules" ("code"),
  "source_code" TEXT NOT NULL,
  "what" TEXT,
  "page" TEXT NOT NULL,
  "source_table" TEXT,
  "match" TEXT,
  "rows" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'PENDING_SOURCE',
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "legacy_rule_sources_status_chk" CHECK ("status" IN ('PENDING_SOURCE', 'DATA_LOADED'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "legacy_rule_sources_key" ON "legacy_rule_sources" ("rule_code", "source_code", "page");

-- New check rules fed by S11 (seeded also by the app, insert if missing).
INSERT INTO "legacy_diff_rules" ("code", "title", "old_value", "new_logic", "flag_when", "status", "needs", "sort_order") VALUES
  ('X4', 'Receivables / payables', 'S11 Debtors & Creditors, Ledger Balance', 'Tally ledger / app billing and payments', 'balance differs', 'PENDING_SOURCE', 'Pending source S11 (Power BI access)', 33),
  ('X5', 'Stock', 'S11 Ceebuild Stock', 'App store stock / RM lots', 'qty or kg differs', 'PENDING_SOURCE', 'Pending source S11 (Power BI access)', 34),
  ('X6', 'Non-RM purchases', 'S11 Store and Consumable Purchase History', 'App store purchases', 'missing either side, qty / rate differs', 'PENDING_SOURCE', 'Pending source S11 (Power BI access)', 35)
ON CONFLICT ("code") DO NOTHING;
