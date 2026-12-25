-- Puja 25-12-2026: offer follow-up steps per sent offer + the order acknowledgement (offer_send_id = -order id).
CREATE TABLE IF NOT EXISTS offer_followups (
  id            SERIAL PRIMARY KEY,
  offer_send_id INTEGER NOT NULL,
  docket_id     INTEGER NOT NULL,
  step          TEXT NOT NULL,
  status        TEXT NOT NULL,
  note          TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS offer_followups_step_uq ON offer_followups (offer_send_id, step);
CREATE INDEX IF NOT EXISTS offer_followups_docket_idx ON offer_followups (docket_id, created_at);

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('offer-followups', 'Offer follow-up + order acknowledgement (every 30 min)', 'SCHEDULED', '*/30 * * * *', TRUE,
   'Per sent offer: buyer WhatsApp after the mail, next working day 11:00 / 16:00 follow-up mails on the same thread, then Arpan follows up by phone (one daily list); on the validity end day Puja decides via Arpan: keep open (revised offer at today''s rates) or close (Lost – no response). Stops on a party reply / PO / Lost. Orders whose contract review is approved get the acknowledgement on the PO thread. Party mails only while OFFER_AUTO_SEND is on.',
   'WhatsApp + mail', 237)
ON CONFLICT (job_key) DO NOTHING;
