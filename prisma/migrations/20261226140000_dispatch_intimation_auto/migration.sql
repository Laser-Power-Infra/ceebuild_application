-- Dispatch intimation – auto send (Puja 20-12-2026: "ye system app m inbuilt krdo, auto send ka provision"). Additive, idempotent.
ALTER TABLE dispatch_instructions ADD COLUMN IF NOT EXISTS intimation_to TEXT;
ALTER TABLE dispatch_instructions ADD COLUMN IF NOT EXISTS intimation_cc TEXT;

INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('DISPATCH_INTIMATION_AUTO_SEND', 'true', 'Dispatch intimation to the client is mailed by itself from Puja''s Laser mailbox after each dispatch ("Final" when the DI is complete); false = draft on the DI''s Intimation page', 'Logistics', FALSE),
  ('DISPATCH_INTIMATION_FROM', '2026-12-20', 'Dispatch intimation: only dispatches dated on / after this date (YYYY-MM-DD)', 'Logistics', FALSE),
  ('DISPATCH_INTIMATION_TO', '', 'Dispatch intimation: fallback recipient when the DI has no To and no client mail thread names the DI', 'Logistics', FALSE)
ON CONFLICT (key) DO NOTHING;

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('dispatch-intimation', 'Dispatch intimation to client (every 30 min)', 'SCHEDULED', '*/30 * * * *', TRUE,
   'Each DI with a dispatch not yet intimated: one mail from Puja''s Laser mailbox (n8n ceebuild-send-mail-laser) to the people on the client''s DI mail – vehicle, challan, LR, items per DI line, "Final" once the DI is complete, else the balance – with the challan + packing list + guarantee certificate of the new dispatches attached. DISPATCH_INTIMATION_AUTO_SEND off / no recipient = draft on the DI''s Intimation page. Logged in edit_logs.',
   'Mail via n8n ceebuild-send-mail-laser', 239)
ON CONFLICT (job_key) DO NOTHING;

-- Once (Puja 20-12-2026): DI HV26Y-020 recipients = the people on Saurav Banerjee's DI mail; the final intimation of the
-- three vehicles (HP11C4511, UK 07CD 2237, JH 02BP 9555) was mailed by hand on 20-12-2026 17:53 IST – recorded as SENT.
DO $$
DECLARE di INT; ids INT[];
BEGIN
  SELECT x.id INTO di FROM dispatch_instructions x JOIN orders o ON o.id = x.order_id
    WHERE upper(btrim(x.di_no)) = 'HV26Y-020' AND upper(replace(o.po_number, ' ', '')) LIKE 'NC26Y-00008%' LIMIT 1;
  IF di IS NULL THEN RETURN; END IF;
  UPDATE dispatch_instructions SET
    intimation_to = coalesce(intimation_to, 'saurav.banerjee@laserpowerinfra.com'),
    intimation_cc = coalesce(intimation_cc, 'souvik@laserpowerinfra.com, drout@laserpowerinfra.com, rani_projects@laserpowerinfra.com, subhenduhalder@laserpowerinfra.com, lgoswami@laserpowerinfra.com, techsupport@laserpowerinfra.com, sambhu@laserpowerinfra.com, soumikdey@laserpowerinfra.com, d.mukherjee@laserpowerinfra.com, rishikeshUttarakhand.project@laserpowerinfra.com, info@ceebuildcompany.com, factory@ceebuildcompany.com')
    WHERE id = di;
  SELECT array_agg(id ORDER BY id) INTO ids FROM dispatches WHERE di_id = di;
  IF NOT EXISTS (SELECT 1 FROM dispatch_intimations WHERE di_id = di AND status = 'SENT') THEN
    INSERT INTO dispatch_intimations (di_id, kind, dispatch_ids, subject, sent_to, mail_thread, status, sent_at, created_by)
      VALUES (di, 'FINAL', coalesce(ids, '{}'), 'Re: DI for Hardware materials Lot1- UPCL project (final dispatch intimation, 3 vehicles)',
        'saurav.banerjee@laserpowerinfra.com + all on the DI thread', 'Gmail – DI for Hardware materials Lot1- UPCL project', 'SENT', TIMESTAMPTZ '2026-12-20 17:53:00+05:30', 'PUJA AGARWAL (mailed by Claude on her go-ahead)');
  END IF;
END $$;
