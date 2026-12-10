-- Copy of the inspection call letter as actually sent (Puja 09-12-2026): a call mailed by hand links its sent copy
-- (file already in the store, e.g. the order document) – shown as "Sent copy" on the call. Additive, idempotent.
ALTER TABLE inspection_calls ADD COLUMN IF NOT EXISTS sent_copy_key  TEXT;
ALTER TABLE inspection_calls ADD COLUMN IF NOT EXISTS sent_copy_name TEXT;
