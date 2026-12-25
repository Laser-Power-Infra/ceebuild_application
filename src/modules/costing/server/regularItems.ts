import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { REGULAR_ENQUIRY_STATUS, REGULAR_FAMILY, checkRegularQuote, isStale, matchItem, regularEnquiryMail, type RegularItem } from '@/lib/costing/regularItems';
import { execSettings } from '@/modules/orderExec/server/common';
import { supplierEmails } from './rmEnquiry';

// Regular non-kg items (Puja 25-12-2026): Admin keeps the list (regular_rate_items: item, spec, unit, Costing Master kind /
// subject, 2–3 regular suppliers). Monthly job `regular-item-rate-enquiry`: items whose master rate is older than
// exec_settings REGULAR_RATE_MAX_DAYS (30) and not in an enquiry of the last month -> one enquiry (rm_rate_enquiries,
// families REGULAR_ITEMS, status REGULAR so the steel job never closes it), one mail per supplier with its items, through
// the same n8n path as the steel enquiry (Laser mailbox). Queued only when REGULAR_ENQUIRY_AUTOSEND and
// REGULAR_ENQUIRY_TEMPLATE_APPROVED are both true, else DRAFT (Send on Purchase home). Replies with the [CB-RATE-<id>]
// tag come in on /api/n8n/rm-quote: lines passing the check update the Costing Master by themselves (source + date);
// others go to Puja (via Arpan) in the approval queue.

const sql = Prisma.sql;
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const dmy = (ymd: string) => ymd.split('-').reverse().join('-');
type Who = { id: number | null; name: string };

interface ItemRow extends RegularItem {
  id: number;
  suppliers: string[];
}

async function settings() {
  const ex = await execSettings();
  const n = (k: string, d: number) => (Number.isFinite(Number(ex[k])) && ex[k] !== '' ? Number(ex[k]) : d);
  return {
    maxDays: n('REGULAR_RATE_MAX_DAYS', 30),
    maxMovePct: n('REGULAR_RATE_MAX_MOVE_PCT', 10),
    minValidityDays: n('REGULAR_RATE_MIN_VALIDITY_DAYS', 3),
    replyDays: n('REGULAR_RATE_REPLY_DAYS', 3),
    send: String(ex.REGULAR_ENQUIRY_AUTOSEND ?? 'false') === 'true' && String(ex.REGULAR_ENQUIRY_TEMPLATE_APPROVED ?? 'false') === 'true',
  };
}

export async function regularItems(activeOnly = true): Promise<ItemRow[]> {
  const rows = await prisma.$queryRaw<{ id: number; item_key: string; label: string; spec: string | null; unit: string; rate_kind: string; suppliers: string[]; active: boolean }[]>(
    sql`SELECT id, item_key, label, spec, unit, rate_kind, suppliers, active FROM regular_rate_items WHERE (${!activeOnly} OR active) ORDER BY label`,
  ).catch(() => []);
  return rows.map((r) => ({ id: r.id, itemKey: r.item_key, label: r.label, spec: r.spec, unit: r.unit, rateKind: r.rate_kind, suppliers: r.suppliers ?? [] }));
}

async function latestRate(kind: string, subject: string) {
  const r = await prisma.costRate.findFirst({ where: { kind, subject: subject.toUpperCase(), withdrawnAt: null }, orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }], select: { value: true, effectiveFrom: true } });
  return r ? { value: Number(r.value), date: r.effectiveFrom.toISOString().slice(0, 10) } : null;
}

/** Stale flags for the Costing Master (like the steel rates). */
export async function regularItemStatus() {
  const [items, s] = await Promise.all([regularItems(false), settings()]);
  const today = istToday();
  return Promise.all(items.map(async (i) => {
    const last = await latestRate(i.rateKind, i.itemKey);
    return { ...i, lastRate: last?.value ?? null, lastDate: last?.date ?? null, stale: isStale(last?.date ?? null, today, s.maxDays), maxDays: s.maxDays };
  }));
}

/** Monthly job `regular-item-rate-enquiry`. */
export async function runRegularItemEnquiry(by = 'Scheduler (automatic)') {
  const s = await settings();
  const today = istToday();
  const items = await regularItems();
  if (!items.length) return { created: null, note: 'No regular items in the list (Costing Master › Regular items).' };
  const recent = await prisma.$queryRaw<{ sizes: { items?: string[] } }[]>(sql`SELECT sizes FROM rm_rate_enquiries WHERE ${REGULAR_FAMILY} = ANY(families) AND created_at > now() - make_interval(days => ${s.maxDays})`).catch(() => []);
  const asked = new Set(recent.flatMap((r) => r.sizes?.items ?? []));
  const stale: ItemRow[] = [];
  for (const i of items) {
    if (asked.has(i.itemKey)) continue;
    const last = await latestRate(i.rateKind, i.itemKey);
    if (isStale(last?.date ?? null, today, s.maxDays)) stale.push(i);
  }
  const noSupplier = stale.filter((i) => !i.suppliers.length).map((i) => i.label);
  const todo = stale.filter((i) => i.suppliers.length);
  if (!todo.length) return { created: null, note: stale.length ? `Stale but no supplier set: ${noSupplier.join(', ')}` : 'Every regular item rate is fresh.' };
  const suppliers = [...new Set(todo.flatMap((i) => i.suppliers))];
  const [{ id }] = await prisma.$queryRaw<{ id: number }[]>(sql`
    INSERT INTO rm_rate_enquiries (families, sizes, qty_mt, suppliers, status, template_version, note, created_by_name)
    VALUES (${[REGULAR_FAMILY]}::text[], ${JSON.stringify({ items: todo.map((i) => i.itemKey) })}::jsonb, 0, ${suppliers}::text[], ${REGULAR_ENQUIRY_STATUS}, 'regular-v1',
            ${`Regular items: ${todo.map((i) => i.label).join(', ')}`.slice(0, 1000)}, ${by})
    RETURNING id`);
  const emails = await supplierEmails(suppliers);
  for (const sup of suppliers) {
    const its = todo.filter((i) => i.suppliers.includes(sup));
    const m = regularEnquiryMail({ id, items: its, date: dmy(today), replyDays: s.replyDays });
    const to = emails.get(sup) ?? null;
    const status = !to ? 'NO_EMAIL' : s.send ? 'QUEUED' : 'DRAFT';
    await prisma.$executeRaw(sql`INSERT INTO rm_rate_enquiry_mails (enquiry_id, supplier, to_email, subject, body, status, queued_at, queued_by_name)
      VALUES (${id}, ${sup}, ${to}, ${m.subject}, ${m.body}, ${status}, ${status === 'QUEUED' ? new Date() : null}, ${status === 'QUEUED' ? by : null})`);
  }
  const why = s.send ? 'Auto – queued for n8n (Laser mailbox)' : 'Kept as DRAFT – REGULAR_ENQUIRY_AUTOSEND / template approval off; Send on Purchase home';
  await prisma.editLog.create({ data: { tableName: 'rm_rate_enquiries', recordId: id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: `Regular items enquiry: ${todo.map((i) => i.label).join(', ')} · ${suppliers.join(', ')} · ${why}`.slice(0, 4000), userName: by } });
  return { created: id, items: todo.length, suppliers, queued: s.send, note: noSupplier.length ? `${why}; no supplier set for ${noSupplier.join(', ')}` : why };
}

/** A reply to a regular-items enquiry (n8n /api/n8n/rm-quote with its [CB-RATE-<id>], or typed): check + master update. */
export async function ingestRegularQuote(enquiryId: number, supplier: string, mailId: number | null, body: { lines?: unknown; date?: unknown; via?: unknown }, who: Who) {
  const s = await settings();
  const items = await regularItems();
  const lines = Array.isArray(body.lines) ? (body.lines as { size?: string | null; family?: string | null; rate: unknown; gst?: string | null; validityDays?: unknown }[]) : [];
  if (!lines.length || lines.length > 60) throw new UserError('Send 1 to 60 quoted lines.');
  const date = istToday();
  const out: { line: number; subject: string | null; status: string; rate: number | null; id?: number; fails: string[]; notes: string[] }[] = [];
  for (const [n, l] of lines.entries()) {
    const it = matchItem(l.size ?? l.family ?? null, items);
    const last = it ? await latestRate(it.rateKind, it.itemKey) : null;
    const chk = checkRegularQuote(l, last?.value ?? null, s);
    const fails = [...chk.fails];
    if (!it) fails.unshift(`"${String(l.size ?? l.family ?? '')}" is not on the regular items list.`);
    if (it && !it.suppliers.some((x) => x.toLowerCase() === supplier.toLowerCase())) fails.push(`${supplier} is not a regular supplier of ${it.label}.`);
    const status = fails.length ? 'PENDING' : 'AUTO';
    let costRateId: number | null = null;
    if (status === 'AUTO' && it && chk.rate !== null) {
      const row = await prisma.costRate.create({ data: { kind: it.rateKind, subject: it.itemKey.toUpperCase(), value: chk.rate, unit: `Rs/${it.unit}`, effectiveFrom: new Date(`${date}T00:00:00Z`), source: `Reply to CB-RATE-${enquiryId} – ${supplier}`.slice(0, 300), rateType: 'QUOTE', supplier: supplier.slice(0, 150), owner: 'Purchase', createdByName: who.name } });
      costRateId = row.id;
      await prisma.editLog.create({ data: { tableName: 'cost_rates', recordId: row.id, fieldName: `${it.rateKind} ${it.itemKey}`, oldValue: last ? `${last.value} from ${last.date}` : 'NONE (New Record)', newValue: `${chk.rate} Rs/${it.unit} from ${date} [QUOTE] ${supplier} – Auto – rule followed (CB-RATE-${enquiryId}, move ${chk.movePct ?? '–'} %)`, userId: who.id || null, userName: who.name } });
    }
    const [q] = await prisma.$queryRaw<{ id: number }[]>(sql`INSERT INTO regular_rate_quotes (enquiry_id, mail_id, supplier, item_key, rate_in, rate_net, move_pct, fails, status, cost_rate_id, raw, created_by_name)
      VALUES (${enquiryId}, ${mailId}, ${supplier}, ${it?.itemKey ?? null}, ${Number(l.rate) || null}, ${chk.rate}, ${chk.movePct}, ${fails}::text[], ${status}, ${costRateId}, ${JSON.stringify(l)}::jsonb, ${who.name}) RETURNING id`);
    if (status === 'PENDING') {
      const { submitForApproval } = await import('@/modules/controls/server/approvalQueue');
      await submitForApproval({ source: 'regularrate', approvalType: 'PUJA_REGULAR_RATE', title: `Regular item rate – ${it?.label ?? String(l.size ?? l.family ?? '?')}: Rs ${chk.rate ?? '–'} from ${supplier}`, detail: `CB-RATE-${enquiryId}. ${fails.join(' · ')}. Approve = put this rate in the Costing Master.`, refTable: 'regular_rate_quotes', refId: q.id, amount: null, href: '/admin/costing' }, { id: who.id ?? 0, name: who.name });
    }
    out.push({ line: n + 1, subject: it?.itemKey ?? null, status, rate: chk.rate, id: q.id, fails, notes: [] });
  }
  if (mailId) await prisma.$executeRaw(sql`UPDATE rm_rate_enquiry_mails SET replied_at = COALESCE(replied_at, now()) WHERE id = ${mailId}`).catch(() => 0);
  return { enquiryId, supplier, results: out };
}

/** Approval of a pending reply line: the rate goes into the Costing Master. */
export async function applyRegularQuote(quoteId: number, approve: boolean, actor: { id: number; name: string }) {
  const rows = await prisma.$queryRaw<{ item_key: string | null; rate_net: unknown; supplier: string; enquiry_id: number; status: string }[]>(sql`SELECT item_key, rate_net, supplier, enquiry_id, status FROM regular_rate_quotes WHERE id = ${quoteId}`);
  const q = rows[0];
  if (!q || q.status !== 'PENDING') return 'Quote no longer pending.';
  if (!approve) {
    await prisma.$executeRaw(sql`UPDATE regular_rate_quotes SET status = 'REJECTED' WHERE id = ${quoteId}`);
    return 'Rate not used.';
  }
  const it = (await regularItems(false)).find((i) => i.itemKey === q.item_key);
  if (!it || q.rate_net === null) {
    await prisma.$executeRaw(sql`UPDATE regular_rate_quotes SET status = 'APPROVED' WHERE id = ${quoteId}`);
    return 'Approved – no list item to update (add the item to the regular list first).';
  }
  const date = istToday();
  const row = await prisma.costRate.create({ data: { kind: it.rateKind, subject: it.itemKey.toUpperCase(), value: Number(q.rate_net), unit: `Rs/${it.unit}`, effectiveFrom: new Date(`${date}T00:00:00Z`), source: `Reply to CB-RATE-${q.enquiry_id} – ${q.supplier} (approved by ${actor.name})`.slice(0, 300), rateType: 'QUOTE', supplier: q.supplier.slice(0, 150), owner: 'Purchase', createdById: actor.id || null, createdByName: actor.name } });
  await prisma.$executeRaw(sql`UPDATE regular_rate_quotes SET status = 'APPROVED', cost_rate_id = ${row.id} WHERE id = ${quoteId}`);
  await prisma.editLog.create({ data: { tableName: 'cost_rates', recordId: row.id, fieldName: `${it.rateKind} ${it.itemKey}`, oldValue: null, newValue: `${q.rate_net} Rs/${it.unit} from ${date} [QUOTE] ${q.supplier} – approved by ${actor.name}`, userId: actor.id || null, userName: actor.name } });
  return `Costing Master updated: ${it.label} Rs ${q.rate_net}/${it.unit}.`;
}

/** Admin: add / change a regular item (key, label, spec, unit, Costing Master kind, suppliers). */
export async function saveRegularItem(input: { itemKey: string; label: string; spec?: string | null; unit: string; rateKind?: string | null; suppliers: string[]; active?: boolean }, user: AuthUser) {
  const key = input.itemKey.trim().toUpperCase().replace(/\s+/g, '_').slice(0, 80);
  if (!key || !input.label.trim() || !input.unit.trim()) throw new UserError('Item key, name and unit are needed.');
  const kind = (input.rateKind || 'BOUGHT_OUT').toUpperCase();
  if (!['BOUGHT_OUT', 'NB_RATE'].includes(kind)) throw new UserError('Costing Master kind must be BOUGHT_OUT or NB_RATE.');
  const sups = [...new Set(input.suppliers.map((x) => x.trim()).filter(Boolean))].slice(0, 5);
  await prisma.$executeRaw(sql`INSERT INTO regular_rate_items (item_key, label, spec, unit, rate_kind, suppliers, active, created_by_name)
    VALUES (${key}, ${input.label.trim()}, ${input.spec?.trim() || null}, ${input.unit.trim()}, ${kind}, ${sups}::text[], ${input.active !== false}, ${user.name})
    ON CONFLICT (item_key) DO UPDATE SET label = EXCLUDED.label, spec = EXCLUDED.spec, unit = EXCLUDED.unit, rate_kind = EXCLUDED.rate_kind, suppliers = EXCLUDED.suppliers, active = EXCLUDED.active, updated_at = now()`);
  await prisma.editLog.create({ data: { tableName: 'regular_rate_items', recordId: 0, fieldName: key, oldValue: null, newValue: JSON.stringify({ ...input, itemKey: key, rateKind: kind, suppliers: sups }).slice(0, 2000), userId: user.id || null, userName: user.name } });
  return `Regular item ${key} saved.`;
}
