-- Rule 286 (Puja 21-12-2026): daily stock auto-assign + reassign of uncut surplus bars before the 6 am cutting review.
-- Additive / idempotent: one scheduled job, no table.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('stock-auto-assign', 'Stock auto-assign + reassign of uncut surplus (daily 05:45, Mon–Sat)', 'SCHEDULED', '45 5 * * 1-6', TRUE,
   'Free store stock goes to the open order that cuts it with the lowest scrap; uncut bars assigned to an order that no longer needs them (BOM / plan changed, order closed, over-covered) move to the open order with the least scrap (at most plan_settings.stock_assign_auto_max_scrap_pct). A bar still needed by its order, held by a request or picked for a cutting job is never moved. edit_logs per move; the production plan of both orders is refreshed.',
   'App only', 239)
ON CONFLICT (job_key) DO NOTHING;
