-- rule 303 (Puja 22-12-2026): stock take of old pieces that already have work on them (hole / slot / notch / bend / weld).
-- The pieces stay in cut_piece_stock (qty, section, length, mark); this table keeps what was measured on them, one row
-- per cut_piece_stock row. Nothing here is calculated: a size not measured stays NULL ("open").
CREATE TABLE IF NOT EXISTS made_stock_details (
  cut_piece_id    INTEGER PRIMARY KEY REFERENCES cut_piece_stock(id) ON DELETE CASCADE,
  shape           TEXT        NOT NULL,
  stage           TEXT        NOT NULL,
  cut_length_mm   INTEGER,
  final_length_mm NUMERIC(10, 2),
  inside_bend_mm  NUMERIC(10, 2),
  height_mm       NUMERIC(10, 2),
  work_line       TEXT        NOT NULL DEFAULT '',
  typed_mark      TEXT,
  settled_mark    TEXT,
  settled_order_id INTEGER,
  settled_how     TEXT,
  settled_by_name TEXT,
  settled_at      TIMESTAMPTZ,
  created_by_name TEXT        NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
