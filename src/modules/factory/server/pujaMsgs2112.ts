import 'server-only';
import { prisma } from '@/lib/prisma';
import { waQueue } from '@/lib/wa/outbox';

// One-time WhatsApp messages Puja asked for on 20/21-12-2026, sent by the app (her linked number) through the outbox at
// 09:30 IST on 21-12-2026 (scheduler job 'puja-msgs-2112'). Mobiles: known ones fixed, others looked up by contact name
// on the Evolution instance (one clear match only; else reported, nothing guessed). Idempotent (ref_table puja_msgs_2112).

const PANDEYJI = '916394349347';

async function contactMobile(words: string[]): Promise<{ mobile: string | null; note: string }> {
  const key = String(process.env.EVOLUTION_API_KEY ?? '').trim();
  if (!key) return { mobile: null, note: 'EVOLUTION_API_KEY missing' };
  const base = (String(process.env.EVOLUTION_URL ?? '').trim() || 'http://192.168.1.190:6026').replace(/\/+$/, '');
  const inst = String(process.env.EVOLUTION_INSTANCE ?? '').trim() || 'reminder-bot';
  const rows = (await fetch(`${base}/chat/findContacts/${encodeURIComponent(inst)}`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify({ where: {} }), signal: AbortSignal.timeout(30_000) })
    .then((r) => r.json())
    .catch(() => [])) as { remoteJid?: string; id?: string; pushName?: string; name?: string }[];
  const hits = (Array.isArray(rows) ? rows : []).filter((c) => {
    const jid = String(c.remoteJid ?? c.id ?? '');
    const nm = `${c.name ?? ''} ${c.pushName ?? ''}`.toLowerCase();
    return jid.endsWith('@s.whatsapp.net') && words.every((w) => nm.includes(w.toLowerCase()));
  });
  const nums = [...new Set(hits.map((c) => String(c.remoteJid ?? c.id).split('@')[0]))];
  if (nums.length === 1) return { mobile: nums[0], note: `${hits[0].name ?? hits[0].pushName}` };
  return { mobile: null, note: nums.length ? `${nums.length} contacts match "${words.join(' ')}" – not sent` : `no contact "${words.join(' ')}" – not sent` };
}

export async function runPujaMsgs2112(opts: { force?: boolean } = {}) {
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  if (today !== '2026-12-21' && !opts.force) return { skipped: `only on 2026-12-21 (today ${today})` };
  if (await prisma.waOutbox.count({ where: { refTable: 'puja_msgs_2112' } })) return { skipped: 'already queued' };
  const msgs: { who: string[] | 'PANDEYJI'; kind: string; name: string; text: string }[] = [
    { who: ['minmoy'], kind: 'TALLY_LOAD', name: 'Minmoy', text: 'Minmoy, Ceebuild ka Tally data 17-12-2026 se aage ka app mein load karna hai. Saath mein GI pipe 40 NB (Laser ko weight basis par sale / scrap) ka bill confirm karo – 16-12 tak Tally mein nahi mila. – Puja' },
    { who: 'PANDEYJI', kind: 'FACTORY_LAB_INSTRUMENTS', name: 'Pandeyji', text: 'Pandeyji, 2 kaam: (A) Lanarsy PO 112, 50x50x6 angle – app mein 18-12 ko shaam 4:50–5:20 Satya ji ke login se 1737 mm ke 342 pcs ki cutting entry hai (17-12 ke cards, Aanchal ke 4450–4720 mm bar se; 22 pcs purane stock se). Physically gin kar batayein: kitne 1737 pcs kate rakhe hain, Aanchal ke kitne bar bina kate bache hain (length-wise), aur 1737 kis bar se kate. Aapki ginti se app theek karenge. (B) Lab ke liye: 1) glass thermometer CCPL/GTM/01 (JRM, −10 to 360 °C) ki least count kitni hai (1 °C / 2 °C)? 2) ye instruments factory mein kahan hain – dhoondh kar make / serial / range / calibration batayein: try square (300 mm+), bevel protractor, radius gauge, weld fillet gauge, hole pin gauge set (14–26 mm), thread ring gauges M12/M16/M20/M24, adhesion test knife, 300 mm vernier, 10 m tape. App (Quality › Lab) mein bharna hai. – Puja' },
    { who: ['abhijit', 'ceebuild'], kind: 'FACTORY_GALV_TC', name: 'Abhijit', text: 'Abhijit, galvaniser abhi har lot ke saath test certificate (coating mass / thickness, Preece, adhesion) kyun nahi dete? Kaun dete hain, kaun nahi, aur kab se band hai? – Puja' },
    { who: ['avirup'], kind: 'PURCHASE_ZINC_TC', name: 'Avirup', text: 'Avirup, zinc ingot purchase ke TC (IS 209, 99.95% Zn) – purani saari zinc purchases ke TC app mein upload / update kar do (jaise steel mill TC), aur aage har zinc purchase ke saath. – Puja' },
  ];
  const out: string[] = [];
  for (const m of msgs) {
    const c = m.who === 'PANDEYJI' ? { mobile: PANDEYJI, note: 'Pandeyji (known mobile)' } : await contactMobile(m.who);
    if (!c.mobile) { out.push(`${m.name}: ${c.note}`); continue; }
    const r = await waQueue([c.mobile], m.text, { kind: m.kind, toName: m.name, refTable: 'puja_msgs_2112', refId: 1, by: 'Puja Agarwal instruction 21-12-2026', urgent: true });
    out.push(`${m.name} (${c.note}): ${r.map((x) => (x.ok ? x.id : x.error)).join(', ')}`);
  }
  const { flushOutbox } = await import('@/modules/stores/server/common');
  await flushOutbox().catch((e: Error) => out.push(`flush: ${e.message}`));
  await prisma.editLog.create({ data: { tableName: 'wa_outbox', recordId: 0, fieldName: 'puja_msgs_2112', oldValue: null, newValue: out.join(' | ').slice(0, 4000), userName: 'Puja Agarwal instruction 21-12-2026' } }).catch(() => null);
  return { out };
}
