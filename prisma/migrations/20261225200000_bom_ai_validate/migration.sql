-- BOM validated through AI (Puja 18-12-2026: "validate ai k through krwao, re edit provision rkho user level pr").
-- A draft BOM of a live order is compared with its approved drawing (the drawing's line list read once by AI, cached per
-- file hash) and with the BOM rules; all clear = ✓ Correct BOM by "AI – auto validated". Every run is kept here.
-- Additive and idempotent (can be applied from Admin › Maintenance).
CREATE TABLE IF NOT EXISTS bom_ai_validations (
  id            SERIAL PRIMARY KEY,
  upload_id     INTEGER NOT NULL,
  order_id      INTEGER NOT NULL,
  -- VALIDATED | DIFFERS | RULES_OPEN | PENDING_DRAWING | NO_DRAWING
  status        TEXT NOT NULL,
  note          TEXT,
  diffs         JSONB,
  source        TEXT,
  created_by_name TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bom_ai_validations_upload ON bom_ai_validations (upload_id, id DESC);
CREATE INDEX IF NOT EXISTS bom_ai_validations_order ON bom_ai_validations (order_id, id DESC);

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('bom-ai-validate', 'Draft BOMs validated through AI (every 2 hours)', 'SCHEDULED', '20 */2 * * *', TRUE,
   'Puja 18-12-2026: the latest DRAFT BOM of every live order is checked with the BOM rules and compared mark by mark (section, length, qty / set) with its approved drawing''s line list (AI reading of the drawing, once per file hash). All clear = ✓ Correct BOM by "AI – auto validated"; differences / open rules / drawing not read yet = stays Draft with the reason on the BOM tab. Any BOM user can Reopen and edit, then validate again. Logged in bom_ai_validations and edit_logs.',
   'App only', 250)
ON CONFLICT (job_key) DO NOTHING;
