-- Two independent AI readers on enquiry items, BOM + cost of an offer and client drawing files (Puja 23-12-2026: "jaise ai
-- validation rule h waise hi bom and cost ka", "enquiry m item identification bhi double ai validation rule use kro").
-- One row per check; the same content (input_hash) is never read twice. Additive and idempotent.
CREATE TABLE IF NOT EXISTS ai_double_checks (
  id              SERIAL PRIMARY KEY,
  -- ITEM | OFFER | DRAWING_FILE
  kind            TEXT        NOT NULL,
  ref_id          INTEGER     NOT NULL,
  input_hash      TEXT        NOT NULL,
  -- PASS | FAIL | NO_READ
  result          TEXT        NOT NULL,
  summary         TEXT,
  diffs           JSONB,
  outcome         JSONB,
  reading_a       JSONB,
  model_a         TEXT,
  reading_b       JSONB,
  model_b         TEXT,
  reading_c       JSONB,
  model_c         TEXT,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_double_checks_ref ON ai_double_checks (kind, ref_id, id DESC);

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('ai-double-checks', 'Two AI readers – enquiry items, BOM + cost of held offers, client drawing files (hourly)', 'SCHEDULED', '25 * * * *', TRUE,
   'Puja 23-12-2026: enquiry items identified, BOM + cost of the offers held on the BOM check, and client drawing files waiting for a drawing no. are read by two separate AI readers (a third decides when they differ). Agreed = applied and logged; not agreed = stays open with the reason. Hard fails, unit, minimum VA / rate band and a drawing not read are never passed by AI. At most exec_settings AI_DOUBLE_CHECK_MAX (18) new checks per run; the same content is never read twice.',
   'App only', 251)
ON CONFLICT (job_key) DO NOTHING;
