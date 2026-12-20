-- Contractor bill mapping (Puja 20-12-2026 "map kro" / "Sudarshan annealing karta hai"). Additive only.
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('CONTRACTOR_BILL_GI_DAYS', 'Contractor bill – GI-out of the same mark looked for around the statement date', 3, NULL, 'days', false,
   'Puja 20-12-2026: the statement is a GI-out statement; the same mark sent to GI on one order (app GI challan / legacy GI-out register) within this many days links the line to that order'),
  ('GATE_JOB_RETURN_PARTIES', 'Gate inward – parties that return our own steel after job work (annealing, galvanising)', NULL, 'SUDARSHAN ENTERPRISE', 'list', false,
   'Puja 20-12-2026: Sudarshan does annealing – their gate arrivals are our steel back, never outsourced made pieces; ; or , separated')
ON CONFLICT ("key") DO NOTHING;
