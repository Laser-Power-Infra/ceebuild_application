-- Legacy load (Puja 30-11 "past data - COMPLETE mapping", steps 2-7 + difference reports).
-- Additive only. Old data is kept AS-IS, read-only, in lg_row (one row per source row, all cells as text
-- in header order). Per-source views lg_movement, lg_drawing, lg_equipment, lg_planning_bom, lg_derived_*
-- are (re)created by scripts/legacy_load.ts from each source header.
-- New logic lives in new tables linked to the legacy row id (item_master, party_master, legacy_differences)
-- and in new nullable columns on section_master, machines and register_lines.

CREATE TABLE IF NOT EXISTS "lg_source" (
  "id" SERIAL PRIMARY KEY,
  "source_code" TEXT NOT NULL,
  "source_file" TEXT NOT NULL,
  "source_tab" TEXT NOT NULL,
  "legacy_table" TEXT NOT NULL,
  "snapshot_date" TEXT,
  "header" JSONB NOT NULL,
  "columns" JSONB NOT NULL,
  "header_row" INTEGER NOT NULL DEFAULT 1,
  "rows_in_file" INTEGER NOT NULL DEFAULT 0,
  "rows_loaded" INTEGER NOT NULL DEFAULT 0,
  "blank_rows" INTEGER NOT NULL DEFAULT 0,
  "exceptions" JSONB NOT NULL DEFAULT '[]',
  "file_sha256" TEXT,
  "notes" TEXT,
  "first_loaded_on" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "last_run_on" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_source_file_tab_key" ON "lg_source" ("source_file", "source_tab");
CREATE UNIQUE INDEX IF NOT EXISTS "lg_source_table_key" ON "lg_source" ("legacy_table");

CREATE TABLE IF NOT EXISTS "lg_row" (
  "id" BIGSERIAL PRIMARY KEY,
  "source_id" INTEGER NOT NULL REFERENCES "lg_source" ("id"),
  "source_file" TEXT NOT NULL,
  "source_tab" TEXT NOT NULL,
  "source_row" INTEGER NOT NULL,
  "vals" JSONB NOT NULL,
  "row_hash" TEXT NOT NULL,
  "loaded_on" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_row_source_row_key" ON "lg_row" ("source_id", "source_row");

-- Read-only: an UPDATE or DELETE of a legacy row does nothing (loader inserts new rows only).
CREATE OR REPLACE RULE "lg_row_no_update" AS ON UPDATE TO "lg_row" DO INSTEAD NOTHING;
CREATE OR REPLACE RULE "lg_row_no_delete" AS ON DELETE TO "lg_row" DO INSTEAD NOTHING;

CREATE TABLE IF NOT EXISTS "lg_load_run" (
  "id" SERIAL PRIMARY KEY,
  "source_id" INTEGER REFERENCES "lg_source" ("id"),
  "source_file" TEXT NOT NULL,
  "source_tab" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "rows_in_file" INTEGER NOT NULL DEFAULT 0,
  "inserted" INTEGER NOT NULL DEFAULT 0,
  "already_loaded" INTEGER NOT NULL DEFAULT 0,
  "changed_not_overwritten" INTEGER NOT NULL DEFAULT 0,
  "blank_rows" INTEGER NOT NULL DEFAULT 0,
  "exceptions" JSONB NOT NULL DEFAULT '[]',
  "run_by" TEXT,
  "run_on" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Difference rules D1-D29 (Puja tab 5) + extra checks. Thresholds live here, not in code.
CREATE TABLE IF NOT EXISTS "legacy_diff_rules" (
  "code" TEXT PRIMARY KEY,
  "title" TEXT NOT NULL,
  "old_value" TEXT,
  "new_logic" TEXT,
  "flag_when" TEXT,
  "threshold_pct" DECIMAL(8, 2),
  "threshold_days" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'PENDING_SOURCE',
  "needs" TEXT,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "last_run_at" TIMESTAMPTZ,
  "last_count" INTEGER
);

CREATE TABLE IF NOT EXISTS "legacy_differences" (
  "id" BIGSERIAL PRIMARY KEY,
  "rule_code" TEXT NOT NULL REFERENCES "legacy_diff_rules" ("code"),
  "lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "source_code" TEXT,
  "entity" TEXT NOT NULL,
  "entity_key" TEXT NOT NULL,
  "field" TEXT NOT NULL,
  "old_value" TEXT,
  "new_value" TEXT,
  "diff" TEXT,
  "diff_pct" DECIMAL(12, 2),
  "ref_rows" INTEGER NOT NULL DEFAULT 1,
  "details" JSONB,
  "status" TEXT NOT NULL DEFAULT 'open',
  "reviewed_by" TEXT,
  "reviewed_at" TIMESTAMPTZ,
  "remarks" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "first_seen" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "last_seen" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "legacy_differences_status_chk" CHECK ("status" IN ('open', 'accepted', 'corrected'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "legacy_differences_key" ON "legacy_differences" ("rule_code", "entity", "entity_key", "field");
CREATE INDEX IF NOT EXISTS "legacy_differences_rule_status_idx" ON "legacy_differences" ("rule_code", "status");

-- Section master (step 4): locked standard kg/m, raw material yes/no, weight per piece for bought-outs.
ALTER TABLE "section_master" ADD COLUMN IF NOT EXISTS "section_type" TEXT;
ALTER TABLE "section_master" ADD COLUMN IF NOT EXISTS "std_basis" TEXT;
ALTER TABLE "section_master" ADD COLUMN IF NOT EXISTS "kg_locked" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "section_master" ADD COLUMN IF NOT EXISTS "is_raw_material" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "section_master" ADD COLUMN IF NOT EXISTS "wt_per_piece_kg" DECIMAL(12, 4);
ALTER TABLE "section_master" ADD COLUMN IF NOT EXISTS "legacy_kg_per_m" DECIMAL(10, 3);
ALTER TABLE "section_master" ADD COLUMN IF NOT EXISTS "lg_row_id" BIGINT;

-- Item master (step 5): key mark + section + length, unit weight always calculated (view below).
CREATE TABLE IF NOT EXISTS "item_master" (
  "id" SERIAL PRIMARY KEY,
  "item_code" TEXT NOT NULL,
  "item_key" TEXT NOT NULL,
  "mark_no" TEXT NOT NULL,
  "rm_type" TEXT,
  "section_label" TEXT,
  "section_key" TEXT,
  "length_mm" DECIMAL(12, 2),
  "length_raw" TEXT,
  "description" TEXT,
  "descriptions" TEXT[] NOT NULL DEFAULT '{}',
  "alt_codes" TEXT[] NOT NULL DEFAULT '{}',
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "status_reason" TEXT,
  "legacy_check" TEXT,
  "legacy_unit_wt_kg" DECIMAL(14, 3),
  "has_drawing" BOOLEAN,
  "lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "confirmed_by" TEXT,
  "confirmed_at" TIMESTAMPTZ,
  "source" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "item_master_status_chk" CHECK ("status" IN ('ACTIVE', 'TO_VERIFY', 'NO_STD_WEIGHT'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "item_master_code_key" ON "item_master" ("item_code");
CREATE UNIQUE INDEX IF NOT EXISTS "item_master_item_key" ON "item_master" ("item_key");
CREATE INDEX IF NOT EXISTS "item_master_status_idx" ON "item_master" ("status");

CREATE TABLE IF NOT EXISTS "item_legacy_links" (
  "item_id" INTEGER NOT NULL REFERENCES "item_master" ("id") ON DELETE CASCADE,
  "lg_row_id" BIGINT NOT NULL REFERENCES "lg_row" ("id"),
  "role" TEXT NOT NULL,
  PRIMARY KEY ("item_id", "lg_row_id")
);
CREATE INDEX IF NOT EXISTS "item_legacy_links_row_idx" ON "item_legacy_links" ("lg_row_id");

-- Standard unit weight = section kg/m x length / 1000 (weight per piece for bought-outs). Never typed.
CREATE OR REPLACE VIEW "item_master_std" AS
SELECT i.*, s."kg_per_m" AS "std_kg_per_m", s."wt_per_piece_kg",
  CASE
    WHEN s."kg_per_m" > 0 AND i."length_mm" > 0 THEN round(s."kg_per_m" * i."length_mm" / 1000, 3)
    WHEN s."wt_per_piece_kg" > 0 THEN s."wt_per_piece_kg"
    ELSE NULL
  END AS "std_unit_wt_kg"
FROM "item_master" i
LEFT JOIN "section_master" s ON s."section_key" = i."section_key";

-- Party master (step 6): one record per party, every spelling an alias. GST / PAN / address later (Tally).
CREATE TABLE IF NOT EXISTS "party_master" (
  "id" SERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "party_key" TEXT NOT NULL,
  "party_types" TEXT[] NOT NULL DEFAULT '{}',
  "gst_no" TEXT,
  "pan_no" TEXT,
  "address" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "source" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "party_master_key" ON "party_master" ("party_key");

CREATE TABLE IF NOT EXISTS "party_aliases" (
  "id" SERIAL PRIMARY KEY,
  "party_id" INTEGER NOT NULL REFERENCES "party_master" ("id") ON DELETE CASCADE,
  "alias" TEXT NOT NULL,
  "sources" TEXT[] NOT NULL DEFAULT '{}',
  "legacy_rows" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "party_aliases_alias_key" ON "party_aliases" ("alias");
CREATE INDEX IF NOT EXISTS "party_aliases_party_idx" ON "party_aliases" ("party_id");

-- Machine master (step 7): S3 equipment details keyed on EQPT CODE. New S3 machines are added inactive
-- (status "To confirm" when blank), so the machine plan is unchanged until they are confirmed.
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "eqpt_name" TEXT;
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "eqpt_code" TEXT;
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "capacity" TEXT;
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "eqpt_type" TEXT;
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "operation_type" TEXT;
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "company_make" TEXT;
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "machine_status" TEXT;
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "status_reason" TEXT;
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "status_date" TEXT;
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "lg_row_id" BIGINT;
-- Equipment that is not a planned production operation (testing, measuring, workshop, utilities) is OTHER
-- and new machines carry no rate until confirmed (rate 0 = not planned).
ALTER TABLE "machines" DROP CONSTRAINT IF EXISTS "machines_chk";
ALTER TABLE "machines" ADD CONSTRAINT "machines_chk" CHECK (
  "operation" IN ('CROPPING', 'SHEARING', 'PUNCHING', 'NOTCHING', 'BENDING', 'WELDING', 'NUMBERING', 'THREADING', 'DRILLING', 'ANNEALING', 'OTHER')
  AND "units" >= 1 AND ("rate_per_hour" > 0 OR ("rate_per_hour" = 0 AND "active" = false)) AND "shifts_per_day" BETWEEN 0 AND 3
  AND "hours_per_shift" > 0 AND "utilisation_pct" > 0 AND "utilisation_pct" <= 100);

-- Planning register (already imported cleaned by m14_import_register_2811): link to the as-is legacy row.
ALTER TABLE "register_lines" ADD COLUMN IF NOT EXISTS "lg_row_id" BIGINT;
CREATE INDEX IF NOT EXISTS "register_lines_lg_row_idx" ON "register_lines" ("lg_row_id");
