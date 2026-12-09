-- Per-piece sale items clubbed in a structure BOM (Puja 09-12-2026): never part of the fabricated structure
-- (weight, costing, indent, cutting plan, production) and one mail to the BOM-check approver per BOM.
-- Additive / idempotent (can be applied from Admin > Maintenance).

-- Master of sale-item categories: match terms are phrases looked for in the line description / item type.
CREATE TABLE IF NOT EXISTS sale_item_categories (
  id          SERIAL PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  label       TEXT NOT NULL,
  match_terms TEXT[] NOT NULL DEFAULT '{}',
  unit        TEXT NOT NULL DEFAULT 'NOS',      -- SET | NOS
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO sale_item_categories (code, label, match_terms, unit) VALUES
  ('GI_PIPE',       'GI pipe',               ARRAY['GI PIPE'],                      'NOS'),
  ('STAY_SET',      'Stay set',              ARRAY['STAY SET'],                     'SET'),
  ('DANGER_BOARD',  'Danger board / plate',  ARRAY['DANGER BOARD', 'DANGER PLATE'], 'NOS'),
  ('EARTHING_COIL', 'Earthing coil',         ARRAY['EARTHING COIL', 'COIL EARTH'],  'NOS')
ON CONFLICT (code) DO NOTHING;

-- "Structures above 6 m length": a single BOM piece longer than this (mm) is a sale item (NULL / 0 = rule off).
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS sale_item_max_len_mm INT DEFAULT 6000;
UPDATE plan_settings SET sale_item_max_len_mm = 6000 WHERE sale_item_max_len_mm IS NULL;

-- One mail per BOM (order BOM upload / docket item BOMs): the claim row stops a repeat.
CREATE TABLE IF NOT EXISTS sale_item_notices (
  id          SERIAL PRIMARY KEY,
  ref_key     TEXT NOT NULL UNIQUE,             -- ORDER_BOM:<upload id> | DOCKET:<docket id>
  order_id    INT,
  docket_id   INT,
  ref_label   TEXT,
  lines       JSONB NOT NULL DEFAULT '[]',
  status      TEXT NOT NULL DEFAULT 'SENDING',  -- SENDING | SENT | SKIPPED | FAILED
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ
);
