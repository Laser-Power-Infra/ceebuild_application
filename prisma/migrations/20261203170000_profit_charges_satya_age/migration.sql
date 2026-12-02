-- WP3 / WP6 (02-12-2026 r3): order profit reads the allocated acc_bank_charges (no schema change);
-- "Cut – not assigned" ageing flag days for Satya's stock (stock mail 01-12-2026 19:45). Additive, idempotent.

INSERT INTO satya_settings (key, value, label, pending_input, note) VALUES
  ('CUT_UNASSIGNED_FLAG_DAYS', '30', 'Cut – not assigned: flag for reuse / scrap decision after (days)', false, 'Puja stock mail 01-12-2026: pieces in "Cut – not assigned" for more than 30 days are flagged to her (reuse or scrap).')
ON CONFLICT (key) DO NOTHING;

