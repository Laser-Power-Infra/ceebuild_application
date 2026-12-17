-- Trading parties (Puja 17-12-2026, KGN): everything supplied to them is bought outside, so no galvaniser, contractor,
-- fabricator or loading bill is ever charged to their orders. Names separated by ";". Additive only.
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('TRADING_PARTIES', 'Trading parties – bought outside and supplied, no job-work / labour bills', NULL, 'KGN', NULL, false, 'Puja 17-12-2026: names separated by ";", matched as whole words in the client / party / project of the order')
ON CONFLICT ("key") DO NOTHING;
