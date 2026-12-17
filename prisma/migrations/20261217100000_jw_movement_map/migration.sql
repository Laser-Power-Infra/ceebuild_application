-- Job-work bill -> order through the legacy Material Transaction sheet (Puja 17-12-2026): window and weight tolerance
-- between the galvaniser's bill and the IN docket of the sheet (its weights are pieces x average weight). Additive only.
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('JW_MOVE_DAYS', 'Job-work bill -> material movement – days around the bill', 5, NULL, 'days', false, 'Puja 17-12-2026: the IN docket of the Material Transaction sheet within these days of the bill date'),
  ('JW_MOVE_KG_TOL_PCT', 'Job-work bill -> material movement – weight tolerance', 12, NULL, '%', false, 'Puja 17-12-2026: docket kg (pieces x average weight, black) against the billed galvanised kg'),
  ('JW_MOVE_KNOWN_PCT', 'Job-work bill -> material movement – least kg with a known order', 95, NULL, '%', false, 'Below this the bill stays in Fix with the orders of the docket listed')
ON CONFLICT ("key") DO NOTHING;
