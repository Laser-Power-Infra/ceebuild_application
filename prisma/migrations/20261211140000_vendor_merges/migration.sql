-- Vendor master merge (Puja 06-12-2026, fix list item 20): an Admin merges a duplicate vendor into the one kept
-- (e.g. ARIHANTH -> ARIHANT ENGG. & GALVANIZING WORKS) after a preview. Every reference (foreign key to
-- party_master) is re-pointed; the moved row ids are kept here so the merge can be undone. The merged vendor is
-- never deleted (inactive, "merged into …"). Additive / idempotent.

CREATE TABLE IF NOT EXISTS vendor_merges (
  id serial PRIMARY KEY,
  keep_id integer NOT NULL REFERENCES party_master(id),
  merged_id integer NOT NULL REFERENCES party_master(id),
  keep_name text NOT NULL,
  merged_name text NOT NULL,
  reason text,
  -- [{ "table": "rm_receipts", "column": "vendor_id", "pk": "id", "ids": [..], "skipped": [..] }]
  moved jsonb NOT NULL DEFAULT '[]',
  -- aliases created on the kept vendor (names of the merged one) and the merged vendor's fields before
  aliases_added jsonb NOT NULL DEFAULT '[]',
  merged_before jsonb NOT NULL DEFAULT '{}',
  merged_by_name text,
  merged_at timestamptz NOT NULL DEFAULT now(),
  undone_by_name text,
  undone_at timestamptz
);
CREATE INDEX IF NOT EXISTS vendor_merges_merged_idx ON vendor_merges (merged_id) WHERE undone_at IS NULL;

-- Pairs the Admin marked "not the same firm": never suggested again.
CREATE TABLE IF NOT EXISTS vendor_merge_dismissed (
  a_id integer NOT NULL REFERENCES party_master(id),
  b_id integer NOT NULL REFERENCES party_master(id),
  reason text,
  by_name text,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (a_id, b_id)
);
