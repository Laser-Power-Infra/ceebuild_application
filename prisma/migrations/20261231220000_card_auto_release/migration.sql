-- Puja 25-12-2026: production cards released when made; a plan held by the safety check is tried again hourly.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order)
SELECT 'card-auto-release', 'Production cards – automatic release (hourly)', 'SCHEDULED', '15 * * * *', TRUE,
  'Draft production plans (cards made from received material) are released automatically – no Satya validation; a plan stopped by the approved-drawing / machine safety check is logged and tried again every hour.', 'App only', 237
WHERE NOT EXISTS (SELECT 1 FROM scheduled_jobs WHERE job_key = 'card-auto-release');
