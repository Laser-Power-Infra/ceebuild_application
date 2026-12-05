-- Production entry: who did the work (user 05-12-2026: "against each production entry two options to be given:
-- production done by in-house labour or the contractor labour"). Additive; existing rows stay NULL = not stated.
ALTER TABLE production_entries       ADD COLUMN IF NOT EXISTS labour_by TEXT;
ALTER TABLE production_entries       ADD COLUMN IF NOT EXISTS contractor_party_id INTEGER;
ALTER TABLE production_logs          ADD COLUMN IF NOT EXISTS labour_by TEXT;
ALTER TABLE production_logs          ADD COLUMN IF NOT EXISTS contractor_party_id INTEGER;
ALTER TABLE daily_production_entries ADD COLUMN IF NOT EXISTS labour_by TEXT;
ALTER TABLE daily_production_entries ADD COLUMN IF NOT EXISTS contractor_party_id INTEGER;
ALTER TABLE production_entry         ADD COLUMN IF NOT EXISTS labour_by TEXT;
ALTER TABLE production_entry         ADD COLUMN IF NOT EXISTS contractor_party_id INTEGER;

CREATE INDEX IF NOT EXISTS production_entries_labour_idx ON production_entries (labour_by, contractor_party_id);
