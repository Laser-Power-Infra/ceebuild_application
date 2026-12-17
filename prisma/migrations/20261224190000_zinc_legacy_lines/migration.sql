-- Zinc account of movements from before the app entries (Puja 17-12-2026): one row per line of the old zinc register,
-- loaded by the Maintenance job ZINC_LEGACY. Never live zinc issues / receipts; read by the zinc account on Factory >
-- Galvanising. Additive only.
CREATE TABLE IF NOT EXISTS "zinc_legacy_lines" (
  "id" SERIAL PRIMARY KEY,
  "line_key" TEXT NOT NULL,
  "flow" TEXT NOT NULL,
  "party_raw" TEXT NOT NULL,
  "party_id" INTEGER REFERENCES "party_master" ("id"),
  "doc_no" TEXT,
  "doc_date" DATE NOT NULL,
  "description" TEXT,
  "black_kg" DECIMAL(16, 3),
  "zinc_pct" DECIMAL(8, 3),
  "zinc_kg" DECIMAL(16, 3),
  "nos" INTEGER,
  "rate" DECIMAL(12, 2),
  "remarks" TEXT,
  "file_name" TEXT,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "zinc_legacy_lines_key" ON "zinc_legacy_lines" ("line_key");
CREATE INDEX IF NOT EXISTS "zinc_legacy_lines_party_idx" ON "zinc_legacy_lines" ("party_id", "doc_date");
