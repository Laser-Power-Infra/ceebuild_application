-- Cutting cards checked by two separate checkers and released by the app itself (Puja 25-12-2026: "admin k pas bhi ni
-- chahie, agent bithao validation k lie double check wale"). Results in ai_double_checks (kind CARD). Additive, idempotent.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('card-double-check', 'Cutting cards – double check and release (every 15 min)', 'SCHEDULED', '*/15 * * * *', TRUE,
   'Puja 25-12-2026: every card of a draft cutting plan is checked by the fixed rules (BOM, section, length, qty, bar pattern, pieces already cut on any card) and then by two separate AI readers (a third decides when they differ). All cards pass = the plan is released by the app through the normal gates (machine, approved drawing, drawing validation). Any fail = the plan stays Draft with the reason on the card. A rule fail is never passed by AI. At most a third of exec_settings AI_DOUBLE_CHECK_MAX new AI checks per run; the same content is never read twice.',
   'App only', 252)
ON CONFLICT (job_key) DO NOTHING;
