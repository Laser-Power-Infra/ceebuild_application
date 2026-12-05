-- Enquiries from two mailboxes (user 05-12-2026): the Ceebuild mailbox and Puja's mailbox; one enquiry per unique mail
-- thread – the same enquiry seen in both is recorded once (status DUPLICATE, linked to the first). Additive only.
ALTER TABLE enquiry_intakes ADD COLUMN IF NOT EXISTS mailbox     TEXT;
ALTER TABLE enquiry_intakes ADD COLUMN IF NOT EXISTS message_id  TEXT;
ALTER TABLE enquiry_intakes ADD COLUMN IF NOT EXISTS subject_key TEXT;
ALTER TABLE enquiry_intakes ADD COLUMN IF NOT EXISTS dup_of_id   INTEGER;
CREATE INDEX IF NOT EXISTS enquiry_intakes_message_id_idx ON enquiry_intakes (message_id);
CREATE INDEX IF NOT EXISTS enquiry_intakes_subject_key_idx ON enquiry_intakes (subject_key, mail_date);
