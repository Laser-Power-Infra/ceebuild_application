-- Client query follow-ups (Puja 21-12-2026, LCC PO 42008150 "ye automation hr 3 ghante ka rkho followup krne k lie" –
-- "create within app"): points asked of a client, reminded in the client's WhatsApp group by the app (AI Team number)
-- every interval_hours within staff hours until every point is marked answered.
CREATE TABLE IF NOT EXISTS client_query_followups (
  id SERIAL PRIMARY KEY,
  order_id INTEGER,
  title TEXT NOT NULL,
  group_name TEXT NOT NULL,
  mention_numbers TEXT,
  greeting TEXT,
  closing_note TEXT,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  interval_hours INTEGER NOT NULL DEFAULT 3,
  status TEXT NOT NULL DEFAULT 'OPEN',
  hold_reason TEXT,
  closed_reason TEXT,
  last_sent_at TIMESTAMPTZ,
  send_count INTEGER NOT NULL DEFAULT 0,
  last_result TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_query_followups_status ON client_query_followups (status);
CREATE INDEX IF NOT EXISTS client_query_followups_order ON client_query_followups (order_id);

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order, auto_send) VALUES
  ('client-query-followup', 'Client query follow-ups – WhatsApp group (every 3 h, staff hours)', 'SCHEDULED', '0 * * * *', TRUE,
   'Open client query follow-ups (Orders › Client query follow-ups): pending points re-sent to the client''s WhatsApp group from the app number every interval (default 3 h), 9–19 Mon–Sat, no company holidays, until every point is marked answered.',
   'WhatsApp group', 243, TRUE)
ON CONFLICT (job_key) DO NOTHING;

-- First follow-up: LCC Engineering, Chelligada (PO 42008150) – the four points asked of Arun ji on 16-12-2026.
INSERT INTO client_query_followups (order_id, title, group_name, mention_numbers, greeting, closing_note, items, interval_hours, last_sent_at, send_count, created_by_name)
SELECT o.id, 'LCC Chelligada PO 42008150 – drawing points', 'LCC Chelligada PO 42008150 - Ceebuild', '917778947912',
  'Arun ji, Mohan ji, Akruti ji, Dipak ji',
  'Template fabrication and column cutting are on hold till these are confirmed. Kindly reply here.',
  '[
    {"key":"a","text":"4P: grid A–B spacing – 5,500 or 4,640 mm?","askedOn":"2026-12-16","askedTo":"Arun ji (reminder 17 Dec); Arpan asked Mohan ji 18 Dec"},
    {"key":"b","text":"4P: column height above FGL – 6,400 or 7,316 mm?","askedOn":"2026-12-16","askedTo":"Arun ji (reminder 17 Dec); Arpan asked Mohan ji 18 Dec"},
    {"key":"c","text":"8P: the three beam spans – C–E beam 8,060 mm is 575 mm short of the grid; please confirm the spans","askedOn":"2026-12-16","askedTo":"Arun ji (reminder 17 Dec); Arpan asked Mohan ji 18 Dec"},
    {"key":"d","text":"8P: number of pedestals – 10 or 12? (decides the template count)","askedOn":"2026-12-16","askedTo":"Arun ji (reminder 17 Dec); Arpan asked Mohan ji 18 Dec"}
  ]'::jsonb,
  3, TIMESTAMPTZ '2026-12-21 00:06:00+05:30', 1, 'Puja (seed)'
FROM (SELECT 1) x
LEFT JOIN orders o ON o.po_number = '42008150'
WHERE NOT EXISTS (SELECT 1 FROM client_query_followups WHERE title = 'LCC Chelligada PO 42008150 – drawing points')
LIMIT 1;
