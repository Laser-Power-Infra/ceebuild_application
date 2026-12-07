-- Auto BOM of open enquiries (Puja 07-12-2026, CEE-000545: "BOM to auto run hona tha enquiry ke against as per IS
-- standards"). Data only, no schema change; additive and idempotent. Before it is applied the BOMs are still made at
-- intake / docket / item creation; only the periodic catch-up job does not run.

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('auto-bom', 'Auto BOM of open enquiries (every 30 min)', 'SCHEDULED', '*/30 * * * *', TRUE,
   'Open enquiries (no PO / Lost / Regret yet) with a line without a BOM or a finish: finish from the enquiry general note when it states one finish for all items; BOM by rule only (plain section per m / kg / MT, single piece by section + length per No. / Set, same product made before; standard weights – formula sections added to the section master / RM list, IS 808 sections only from the master); ONE BOM check per docket that changed; prices applied and the offer flow started when the check passes (OFFER_AUTO_SEND decides); our proposal drawing per new BOM. No AI. Logged in edit_logs.',
   'App only', 235)
ON CONFLICT (job_key) DO NOTHING;
