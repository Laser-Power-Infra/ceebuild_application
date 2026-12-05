-- Common spares & consumables list (Puja 05-12-2026): per stores item the machines it is used for (multi-select),
-- the MOQ (formula R82 / entered / proposed to Puja) and the usage note; a row here = confirmed on the spares master.
-- NEW TABLE ONLY (store_items unchanged), so the app works before this is applied. Take a DB backup first.
CREATE TABLE IF NOT EXISTS store_item_spares (
  id                   SERIAL PRIMARY KEY,
  item_id              INT NOT NULL REFERENCES store_items(id) ON DELETE RESTRICT,
  machine_ids          INT[] NOT NULL DEFAULT '{}',
  moq                  NUMERIC(14,3),
  moq_proposed         NUMERIC(14,3),
  -- APPLIED | PROPOSED (awaiting Puja) | REJECTED
  moq_status           TEXT,
  moq_formula          NUMERIC(14,3),
  moq_by_name          TEXT,
  moq_at               TIMESTAMPTZ,
  moq_approved_by_name TEXT,
  moq_approved_at      TIMESTAMPTZ,
  used_for             TEXT,
  confirmed_by_name    TEXT,
  confirmed_at         TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS store_item_spares_item_key ON store_item_spares(item_id);
