-- Rule 242 (Puja 11-12-2026: "Same (as TCs) for drawings / approved drawings: auto read and populate BOM and indent
-- against any upload or attachment for the same"). Drawings, approved drawings, GTP and BOM files are read as soon as
-- they are stored (no switch). This job is the catch-up: files not read yet (AI was down – "Pending – AI unavailable",
-- an arrival that never ran) are read again, capped by exec_settings DRAWING_READ_CATCHUP_MAX new AI readings per run
-- (cached readings are free). Additive and idempotent (can be applied from Admin › Maintenance); no table changes.

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('drawing-read-catchup', 'Drawings / GTP / BOM files read – catch-up (every 30 min)', 'SCHEDULED', '15,45 * * * *', TRUE,
   'Rule 242: drawings, approved drawings, GTP and BOM files stored since 11-12-2026 that are not read yet, and drawing captures whose AI reading failed ("Pending – AI unavailable"), are read again (one AI reading per file hash, cached) and the rules follow: DRAFT BOM + draft indent for an order without a BOM (never issued from a draft BOM), BOM check, approved-sheet mapping; a ✓ Correct BOM is never changed – BOM revision check (rule 232). At most exec_settings DRAWING_READ_CATCHUP_MAX (10) new AI readings per run. Logged in edit_logs (READ_ON_ARRIVAL).',
   'App only', 242)
ON CONFLICT (job_key) DO NOTHING;
