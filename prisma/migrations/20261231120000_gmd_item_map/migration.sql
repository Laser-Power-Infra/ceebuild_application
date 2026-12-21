-- Rule 296 (Puja 21-12-2026): confirmed match of a bought-out indent item to its GMD stock ERP code, saved once from the
-- Fix screen so every line with the same item matches by itself. erp_code '' = confirmed "not a GMD item".
-- Only the code is kept here – GMD stock itself is read live, never copied.
CREATE TABLE IF NOT EXISTS gmd_item_map (
  item_key        TEXT PRIMARY KEY,
  item_label      TEXT        NOT NULL,
  erp_code        TEXT        NOT NULL DEFAULT '',
  created_by_name TEXT        NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
