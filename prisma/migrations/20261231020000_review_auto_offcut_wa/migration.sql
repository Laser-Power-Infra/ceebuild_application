-- Rule 295 (Puja 21-12-2026): remnant fill without approval; offcut allocations -> personal WhatsApp to Pandeyji one at
-- a time (next after a reply); every mark's drawing tolerance read from its own approved sheet (daily 05:30 + in the
-- 6 am review). Additive / idempotent.
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('CUTTING_REVIEW_REMNANT_AUTO', 'true', '6 am cutting review: apply the remnant fill (extra pieces of open orders) automatically (true / false)', 'Production', FALSE),
  ('TOL_CAPTURE_MAX_READS', '40', 'Drawing tolerance read: approved sheets read by AI per run (cached per file – each sheet is read once)', 'Production', FALSE),
  ('WA_ROUTE_OFFCUT_CUT', 'Pandeyji:6394349347', 'Offcut cut instruction (personal WhatsApp, one at a time, next after the reply): "Name:mobile"', 'Production', FALSE)
ON CONFLICT (key) DO NOTHING;

UPDATE exec_settings SET value = value || ',OFFCUT_CUT'
 WHERE key = 'WA_PERSONAL_KINDS' AND position('OFFCUT_CUT' IN value) = 0;

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order, auto_send, whatsapp_to) VALUES
  ('tolerance-capture', 'Drawing tolerances from the approved sheets (05:30 Mon–Sat)', 'SCHEDULED', '30 5 * * 1-6', TRUE,
   'Every live order mark gets its length tolerance read from its own approved drawing sheet (one AI read per sheet, cached); rows an Admin entered are never changed. Used by the 6 am cutting review.',
   'Report', 236, FALSE, NULL)
ON CONFLICT (job_key) DO NOTHING;

-- The tolerance read joins the AI guard allow-list (else every call is flagged as an anomaly).
UPDATE ai_guard_settings SET value = value || ',drawing_tolerance_read'
WHERE key = 'ai_allowed_purposes' AND value NOT LIKE '%drawing_tolerance_read%';
