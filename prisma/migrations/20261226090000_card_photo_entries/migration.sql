-- Puja 26-12-2026: factory fills the printed card by hand (pcs per stage per date), a photo of it is read by the app,
-- the supervisor confirms once and the entries are booked. No form-filling on the shop floor.
CREATE TABLE IF NOT EXISTS card_photo_reads (
  id            SERIAL PRIMARY KEY,
  file_name     TEXT,
  s3_key        TEXT,
  file_hash     TEXT,
  card_no       TEXT,
  status        TEXT NOT NULL DEFAULT 'PENDING',   -- PENDING | DONE | REJECTED
  note          TEXT,
  raw           JSONB,
  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by    TEXT,
  decided_at    TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS card_photo_lines (
  id            SERIAL PRIMARY KEY,
  read_id       INT NOT NULL REFERENCES card_photo_reads(id) ON DELETE CASCADE,
  card_line_id  INT,
  mark_no       TEXT,
  operation     TEXT,
  machine_id    INT,
  entry_date    DATE,
  qty           INT,
  status        TEXT NOT NULL DEFAULT 'PENDING',   -- PENDING | BOOKED | SKIPPED | REJECTED | FAILED
  note          TEXT,
  entry_id      INT
);
CREATE INDEX IF NOT EXISTS card_photo_lines_read_idx ON card_photo_lines (read_id);
