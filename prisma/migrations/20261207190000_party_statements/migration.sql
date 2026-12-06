-- Party ledger reconciliation for audit (Puja 06-12-2026): the party's statement of account as uploaded (file in S3),
-- its lines, compared with our Tally entries for the party. NEW TABLES ONLY. Take a DB backup first.
CREATE TABLE IF NOT EXISTS acc_party_stmts (
  id              SERIAL PRIMARY KEY,
  party_name      TEXT NOT NULL,
  period_from     DATE,
  period_to       DATE,
  their_closing   NUMERIC(16,2),
  file_name       TEXT,
  file_key        TEXT,
  row_count       INT NOT NULL DEFAULT 0,
  remarks         TEXT,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS acc_party_stmts_party_idx ON acc_party_stmts(party_name);
CREATE TABLE IF NOT EXISTS acc_party_stmt_lines (
  id        SERIAL PRIMARY KEY,
  stmt_id   INT NOT NULL REFERENCES acc_party_stmts(id) ON DELETE CASCADE,
  doc_date  DATE,
  doc_no    TEXT,
  narration TEXT,
  debit     NUMERIC(16,2),
  credit    NUMERIC(16,2)
);
CREATE INDEX IF NOT EXISTS acc_party_stmt_lines_stmt_idx ON acc_party_stmt_lines(stmt_id);
