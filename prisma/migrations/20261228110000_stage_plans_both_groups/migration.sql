-- Puja 20-12-2026: the daily stage plans go to both groups (CEEBUILD ORDERS and CEEBUILD FACTORY). Idempotent.
UPDATE scheduled_jobs SET whatsapp_to = 'group:CEEBUILD ORDERS, group:CEEBUILD FACTORY', updated_by_name = 'Puja Agarwal instruction 20-12-2026'
 WHERE job_key = 'stage-plans-whatsapp' AND coalesce(whatsapp_to, '') <> 'group:CEEBUILD ORDERS, group:CEEBUILD FACTORY';
