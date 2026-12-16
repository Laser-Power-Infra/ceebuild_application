-- Kanta (weighbridge) weights of movements from before the app entries (Puja 16-12-2026): one row per slip + document
-- (challan / bill / invoice), loaded by the Maintenance job KANTA_LEGACY. kg = the slip's net weight; a slip shared by
-- several documents is split on the document kg. Read by the Job-work Bill Check. Additive only.
CREATE TABLE IF NOT EXISTS "kanta_legacy_lines" (
  "id" SERIAL PRIMARY KEY,
  "slip_no" TEXT NOT NULL,
  "doc_no" TEXT NOT NULL,
  "flow" TEXT NOT NULL,
  "party_raw" TEXT NOT NULL,
  "party_id" INTEGER REFERENCES "party_master" ("id"),
  "vehicle_no" TEXT,
  "weigh_date" DATE,
  "gross_kg" DECIMAL(16, 3),
  "tare_kg" DECIMAL(16, 3),
  "slip_net_kg" DECIMAL(16, 3) NOT NULL,
  "kg" DECIMAL(16, 3) NOT NULL,
  "doc_date" DATE NOT NULL,
  "doc_kg" DECIMAL(16, 3),
  "description" TEXT,
  "remarks" TEXT,
  "file_name" TEXT,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "kanta_legacy_lines_key" ON "kanta_legacy_lines" ("slip_no", "doc_no");
CREATE INDEX IF NOT EXISTS "kanta_legacy_lines_date_idx" ON "kanta_legacy_lines" ("doc_date", "flow");
