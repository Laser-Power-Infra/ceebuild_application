-- Rule 286 (Puja 21-12-2026): daily stock auto-assign + reassign of uncut surplus bars before the 6 am cutting review.
-- Additive / idempotent: one setting + one scheduled job, no table.
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('STOCK_REASSIGN_MAX_SCRAP_PCT', '2', 'Stock auto-assign / reassign (daily 05:45): free or uncut stock goes to an order only at or below this scrap % (Puja 21-12-2026: 2 %)', 'Production', FALSE)
ON CONFLICT (key) DO NOTHING;

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('stock-auto-assign', 'Stock auto-assign + reassign of uncut surplus (daily 05:45, Mon–Sat)', 'SCHEDULED', '45 5 * * 1-6', TRUE,
   'Free store stock goes to the open order that cuts it with the lowest scrap; an uncut bar assigned to an order moves to the open order that cuts it with less scrap (always when its order no longer needs it, also when its order would waste more on it), only at or below exec_settings STOCK_REASSIGN_MAX_SCRAP_PCT (2 %). A bar held by a request or on the day''s cutting card (planned for today or started) is never changed. edit_logs per move; the production plan of both orders is refreshed.',
   'App only', 239)
ON CONFLICT (job_key) DO NOTHING;
