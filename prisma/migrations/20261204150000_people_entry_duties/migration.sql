-- Factory "who does what" (user 04-12-2026): the entry types each person is RESPONSIBLE for, set by Satya
-- (multi-select). Nobody is blocked from an entry; the list fixes responsibility and drives the missing-entries tracker.
-- Additive only; NULL = not assigned yet.
ALTER TABLE people ADD COLUMN IF NOT EXISTS entry_duties text[] NULL;
