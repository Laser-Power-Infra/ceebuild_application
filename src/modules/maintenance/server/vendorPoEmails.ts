import 'server-only';
import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';

// Puja 25-12-2026 (voice): "pehle master me (supplier PO email) update karo, and usko automated set karo".
// The vendor master's PO mail (party_master.email_po) of every active supplier is filled from RECORDS only, never
// guessed: (1) replies to our steel rate enquiries (rm_rate_quotes.from_email), (2) the vendor's own contacts
// (party_contacts), (3) the address our rate enquiry mails went to (rm_rate_enquiry_mails.to_email), (4) the mail
// archive – the sender / "From:" lines of mails whose name or domain carries the vendor's own name word.
// Our own domains are never taken. Then PURCHASE_PO_AUTOSEND is switched on.

const OWN = /@(laserpowerinfra\.com|ceebuildcompany\.com|ceebuild\.|gmdalui|thepptsolution\.com|uicwires|dailmer)/i;
const NEVER = /(souvik|samrat|laserentry|noreply|no-reply|mailer-daemon|donotreply)/i;
const GENERIC = new Set(['steel', 'steels', 'industries', 'industry', 'pvt', 'private', 'ltd', 'limited', 'traders', 'trading', 'enterprises', 'enterprise', 'company', 'co', 'corporation', 'the', 'and', 'india', 'sales', 'metal', 'metals', 'iron', 'ispat', 'udyog', 'agency', 'agencies', 'works', 'group', 'llp', 'kolkata', 'calcutta', 'm/s', 'ms']);

const tokens = (name: string) => name.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !GENERIC.has(w));
const ok = (e: string) => /^[^@\s<>]+@[^@\s<>]+\.[a-z]{2,}$/i.test(e) && !OWN.test(e) && !NEVER.test(e);

/** Addresses with their display name from a sender string or a mail body ("Name <a@b>", "From: … <a@b>", bare a@b). */
function addresses(text: string): { name: string; email: string }[] {
  const out: { name: string; email: string }[] = [];
  for (const m of text.matchAll(/(?:From:\s*)?"?([^"<>\n,]{0,60})"?\s*<([^<>\s]+@[^<>\s]+)>/gi)) out.push({ name: m[1].trim(), email: m[2].toLowerCase() });
  for (const m of text.matchAll(/(?:^|[\s:;,(])([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/gi)) if (!out.some((o) => o.email === m[1].toLowerCase())) out.push({ name: '', email: m[1].toLowerCase() });
  return out;
}
const matches = (toks: string[], a: { name: string; email: string }) => {
  const hay = `${a.name} ${a.email.split('@')[1] ?? ''} ${a.email.split('@')[0]}`.toLowerCase();
  return toks.some((t) => hay.includes(t));
};

export async function fillVendorPoEmails(): Promise<string[]> {
  const out: string[] = [];
  const vendors = await prisma.partyMaster.findMany({ where: { active: true, vendorStatus: 'ACTIVE', NOT: { vendorTypes: { isEmpty: true } } }, select: { id: true, name: true, emailPo: true, vendorTypes: true }, orderBy: { name: 'asc' } });
  const missing: string[] = [];
  let filled = 0;
  let had = 0;
  const { searchMailThreads, mailDbConfigured } = await import('@/lib/mailDb');
  const mailOn = mailDbConfigured();
  for (const v of vendors) {
    if (v.emailPo?.trim()) { had++; continue; }
    if (/sanjay/i.test(v.name)) { out.push(`skip ${v.name}: blocked supplier (never ordered)`); continue; }
    const toks = tokens(v.name);
    if (!toks.length) { missing.push(`${v.name} (name too generic to match)`); continue; }
    const like = `%${toks[0]}%`;
    let email: string | null = null;
    let source = '';
    const q1 = await prisma.$queryRaw<{ from_email: string; received_on: Date }[]>(Prisma.sql`SELECT from_email, received_on FROM rm_rate_quotes WHERE from_email IS NOT NULL AND supplier ILIKE ${like} ORDER BY received_on DESC LIMIT 5`).catch(() => []);
    const r1 = q1.find((r) => ok(r.from_email.trim().toLowerCase()));
    if (r1) { email = r1.from_email.trim().toLowerCase(); source = `steel rate reply ${r1.received_on.toISOString().slice(0, 10)}`; }
    if (!email) {
      const c = await prisma.partyContact.findMany({ where: { partyId: v.id, email: { not: null } }, select: { email: true } }).catch(() => []);
      const e = c.map((x) => (x.email ?? '').trim().toLowerCase()).find(ok);
      if (e) { email = e; source = 'vendor contact (party_contacts)'; }
    }
    if (!email) {
      const q3 = await prisma.$queryRaw<{ to_email: string }[]>(Prisma.sql`SELECT m.to_email FROM rm_rate_enquiry_mails m WHERE m.to_email IS NOT NULL AND m.supplier ILIKE ${like} ORDER BY m.id DESC LIMIT 3`).catch(() => []);
      const e = q3.flatMap((r) => r.to_email.split(/[,;\s]+/)).map((x) => x.trim().toLowerCase()).find(ok);
      if (e) { email = e; source = 'address our steel rate enquiry went to'; }
    }
    if (!email && mailOn) {
      const threads = await searchMailThreads(toks[0], 30).catch(() => []);
      for (const t of threads) {
        const cand = [...addresses(t.sender ?? ''), ...addresses(t.raw.slice(0, 20000))].filter((a) => ok(a.email) && matches(toks, a));
        if (cand.length) { email = cand[0].email; source = `mail archive: "${(t.subject ?? '').slice(0, 60)}" ${t.date ?? ''}`.trim(); break; }
      }
    }
    if (!email) { missing.push(v.name); continue; }
    await prisma.partyMaster.update({ where: { id: v.id }, data: { emailPo: email } });
    await prisma.editLog.create({ data: { tableName: 'party_master', recordId: v.id, fieldName: 'email_po', oldValue: null, newValue: `${email} – source: ${source} (Puja 25-12-2026 voice: vendor PO mail from records)`, userName: 'Puja Agarwal instruction 25-12-2026 (entered by system)' } });
    filled++;
    out.push(`${v.name} → ${email} (${source})`);
  }
  // Auto-send on (Puja: "usko automated set karo").
  await prisma.$executeRaw`INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES ('PURCHASE_PO_AUTOSEND', 'true', 'Purchase PO: mail our app PO to the supplier automatically', 'Purchase', FALSE) ON CONFLICT (key) DO UPDATE SET value = 'true'`;
  await prisma.editLog.create({ data: { tableName: 'exec_settings', recordId: 0, fieldName: 'PURCHASE_PO_AUTOSEND', oldValue: 'false', newValue: 'true – Puja 25-12-2026 voice: automated', userName: 'Puja Agarwal instruction 25-12-2026 (entered by system)' } });
  if (missing.length)
    await prisma.adminTask.create({ data: { title: `Vendor master: ${missing.length} supplier(s) without a PO email`, details: `No PO email found in our records for: ${missing.join('; ')}. Add it in the Vendor master – app POs to them stay "would send" until then.`.slice(0, 2000), assignedToName: 'Purchase', source: 'VENDOR_PO_EMAIL', createdByName: 'system' } });
  return [`vendors ${vendors.length}; already had email ${had}; filled ${filled}; still without ${missing.length}; PURCHASE_PO_AUTOSEND = on; mail archive ${mailOn ? 'searched' : 'not configured'}`, ...out, ...(missing.length ? [`WITHOUT EMAIL: ${missing.join('; ')}`] : [])];
}
