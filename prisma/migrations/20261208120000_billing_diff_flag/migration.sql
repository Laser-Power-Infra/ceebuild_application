-- Sales / scrap bills (Puja 06-12-2026): billed kg vs actual kg up to this % is shown only as a profit adjustment;
-- a bigger difference is flagged on the Tally steel gaps (d / e) with a Fix button.
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('BILLING_DIFF_FLAG_PCT', 'Billing – flag billed vs actual weight difference above', 5, NULL, '%', false, 'Tally sales / scrap bill kg vs factory outward kg: up to this % = profit adjustment only, above = flagged for a check.')
ON CONFLICT ("key") DO NOTHING;
