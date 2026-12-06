import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import type { AuthUser } from '@/lib/auth/server';
import { buildRefIndex, orderRefKeys, type SmOrder } from '@/lib/finance/salesOrderMatch';
import { sameParty } from '@/lib/stores/tallyIncoming';
import { RCPT_AUTO_LABEL, RCPT_RULE_LABEL, matchReceipts, sameInvoiceNo, type RcptInvoice, type RcptMatch, type RcptReceipt } from '@/lib/finance/receiptMatch';
import { accSettings, dec, sNum, ymd } from '@/modules/accounts/server/common';

// Tally receipts (T09) -> app orders (Puja 06-12-2026). Rules: src/lib/finance/receiptMatch.ts. A link is one row of
// tl_receipt_links (+ tl_order_links 'tl_receipts' for the finance matching) and ONE app collection
// (collections.reference 'TALLY-RCPT:<id>'), so the order receivables, client credit and Home "Collected" read it.
// If the same receipt was already typed in the app (same order, amount, date ± 3 days) that collection is used, never
// a second one. Advance / on account without an order = ON_ACCOUNT (marked); non-customer party = OTHER; Accounts'
// "No order" = a Fix record of list RCPT_LIST. A linked receipt is never re-matched.

export const RCPT_LIST = 'rcptorder';
const sql = Prisma.sql;
const TL = 'tl_receipts';
const REF = (id: string) => `TALLY-RCPT:${id}`;
const safe = <T,>(p: Promise<T>, fb: T) => p.catch((e) => { console.error('[receipt map]', e); return fb; });

export type RcptState = 'AUTO' | 'LINKED' | 'ON_ACCOUNT' | 'OTHER' | 'NO_ORDER' | 'PENDING';
export interface RcptRow extends RcptReceipt {
  voucherNo: string | null;
  retention: number;
  state: RcptState;
  orderId: number | null;
  linkedBy: string | null;
  rule: string | null;
  note: string | null;
  match: RcptMatch | null;
}
export interface RcptOrder { id: number; po: string; client: string; poDate: string | null; closed: boolean }
export interface RcptData {
  rows: RcptRow[];
  orders: Map<number, RcptOrder>;
  invoices: RcptInvoice[];
  settings: { amountTolRs: number; windowDays: number };
  /** tl_receipt_links missing (migration 20261210150000 not applied). */
  migrationMissing: boolean;
}

interface LinkRow { tl_row_id: bigint; state: string; order_id: number | null; invoice_id: number | null; collection_id: number | null; rule: string | null; note: string | null; linked_by_name: string | null }

export async function loadReceiptData(): Promise<RcptData> {
  const s = await accSettings();
  const settings = { amountTolRs: sNum(s, 'RCPT_AMOUNT_TOL_RS', 1) ?? 1, windowDays: sNum(s, 'RCPT_MATCH_DAYS', 180) ?? 180 };
  let migrationMissing = false;
  const [receipts, links, fixes, orders, lgOrders, aliases, sales, saleLinks, appInv] = await Promise.all([
    prisma.tlReceipt.findMany({ orderBy: [{ voucherDate: 'asc' }, { id: 'asc' }] }),
    prisma.$queryRaw<LinkRow[]>(sql`SELECT tl_row_id, state, order_id, invoice_id, collection_id, rule, note, linked_by_name FROM tl_receipt_links`).catch(() => {
      migrationMissing = true;
      return [] as LinkRow[];
    }),
    prisma.fixRecord.findMany({ where: { listKey: RCPT_LIST }, orderBy: [{ fixedAt: 'asc' }, { id: 'asc' }] }).catch(() => []),
    prisma.order.findMany({ select: { id: true, poNumber: true, poDate: true, client: true, cancelStatus: true, docket: { select: { partyName: true } } } }),
    safe(prisma.$queryRaw<{ order_id: number | null; po_no: string | null; tally_so_no: string | null; po_spellings: string | null }[]>(sql`SELECT order_id, po_no, tally_so_no, po_spellings FROM lg_order`), []),
    safe(prisma.$queryRaw<{ alias_key: string; order_id: number }[]>(sql`SELECT alias_key, order_id FROM order_ref_aliases`), []),
    safe(prisma.$queryRaw<{ guid: string; no: string | null; d: Date; party: string | null; total: number | null; ids: bigint[] }[]>(sql`
      SELECT guid, max(voucher_no) AS no, min(voucher_date) AS d, max(party_name) AS party,
        coalesce(max(voucher_total), sum(coalesce(taxable_value, 0) + coalesce(tax_amount, 0)))::float AS total, array_agg(id) AS ids
      FROM tl_sales WHERE coalesce(voucher_type, '') !~* 'credit' GROUP BY guid`), []),
    prisma.tlOrderLink.findMany({ where: { tlTable: 'tl_sales' }, select: { tlRowId: true, orderId: true } }),
    safe(prisma.$queryRaw<{ id: number; no: string; d: Date; order_id: number; total: number; party: string | null }[]>(sql`
      SELECT i.id, i.invoice_no AS no, i.invoice_date AS d, i.order_id, i.total_amount::float AS total, coalesce(nullif(o.client, ''), dk.party_name) AS party
      FROM invoices i JOIN orders o ON o.id = i.order_id LEFT JOIN "docket-party-name" dk ON dk.id = o.docket_id`), []),
  ]);

  // Orders + refs (as the sales map / job-work bills).
  const lgBy = new Map<number, typeof lgOrders>();
  for (const l of lgOrders) if (l.order_id) lgBy.set(l.order_id, [...(lgBy.get(l.order_id) ?? []), l]);
  const smOrders: SmOrder[] = orders.map((o) => ({ id: o.id, po: o.poNumber, refs: (lgBy.get(o.id) ?? []).flatMap((l) => [l.po_no, l.tally_so_no, ...String(l.po_spellings ?? '').split(/[|;\n]+/)]).filter((x): x is string => !!x && !!x.trim()), parties: [o.client, o.docket?.partyName].filter((x): x is string => !!x), items: [], open: !o.cancelStatus, state: null }));
  const idx = buildRefIndex(smOrders, aliases.map((a) => ({ key: a.alias_key, orderId: Number(a.order_id) })));
  const ordersOfRef = (ref: string): number[] => {
    const out = new Set<number>();
    for (const k of orderRefKeys(ref)) {
      const a = idx.alias.get(k);
      if (a) out.add(a);
      for (const id of idx.refs.get(k) ?? []) out.add(id);
    }
    return [...out];
  };
  const orderMap = new Map<number, RcptOrder>(orders.map((o) => [o.id, { id: o.id, po: o.poNumber, client: o.docket?.partyName ?? o.client ?? '', poDate: ymd(o.poDate), closed: !!o.cancelStatus && o.cancelStatus !== 'SUPPLY_HISTORY' }]));

  // Invoices: Tally sales vouchers with their orders (sales map), plus app invoices not in Tally.
  const saleOrders = new Map<string, number>();
  for (const l of saleLinks) saleOrders.set(String(l.tlRowId), l.orderId);
  const invoices: RcptInvoice[] = sales.map((v) => ({ key: `T:${v.guid}`, no: v.no ?? v.guid, date: ymd(v.d)!, party: v.party, total: v.total ?? 0, orderIds: [...new Set((v.ids ?? []).map((id) => saleOrders.get(String(id))).filter((x): x is number => !!x))], appInvoiceId: null }));
  for (const a of appInv) {
    const t = invoices.find((i) => i.key.startsWith('T:') && sameInvoiceNo(i.no, a.no));
    if (t) {
      t.appInvoiceId = a.id;
      if (!t.orderIds.length) t.orderIds = [a.order_id];
    } else invoices.push({ key: `A:${a.id}`, no: a.no, date: ymd(a.d)!, party: a.party, total: a.total, orderIds: [a.order_id], appInvoiceId: a.id });
  }

  // Sales parties (Tally sales + app orders); cached per receipt party.
  const salesParties = [...new Set([...sales.map((v) => v.party), ...orders.flatMap((o) => [o.client, o.docket?.partyName])].filter((x): x is string => !!x && !!x.trim()))];
  const spCache = new Map<string, boolean>();
  const isSalesParty = (p: string | null) => {
    const k = String(p ?? '').toUpperCase().trim();
    if (!k) return false;
    if (!spCache.has(k)) spCache.set(k, salesParties.some((x) => sameParty(x, p)));
    return spCache.get(k)!;
  };

  const linkBy = new Map(links.map((l) => [String(l.tl_row_id), l]));
  const noOrder = new Map<string, string | null>();
  for (const r of fixes) {
    if (r.status === 'UNDONE' || r.status === 'REJECTED') noOrder.delete(r.rowKey);
    else if (r.action === 'NOT_APPLICABLE') noOrder.set(r.rowKey, r.reason);
    else noOrder.delete(r.rowKey);
  }
  const base: (RcptReceipt & { voucherNo: string | null; retention: number })[] = receipts.map((r) => ({
    id: String(r.id), party: r.partyName, date: ymd(r.voucherDate)!, billRef: r.billRef, orderRef: r.orderRef, amount: dec(r.amount) ?? 0, tds: dec(r.tdsAmount) ?? 0, mode: r.mode, narration: r.narration, voucherNo: r.voucherNo, retention: dec(r.retentionAmount) ?? 0,
  }));
  const fixed = new Map<string, number | null>();
  for (const b of base) {
    const l = linkBy.get(b.id);
    if (l) fixed.set(b.id, l.order_id);
    else if (noOrder.has(b.id)) fixed.set(b.id, null);
  }
  const matches = matchReceipts(base, invoices, { partyOk: (a, b) => sameParty(a, b), ordersOfRef, isSalesParty, amountTolRs: settings.amountTolRs, windowDays: settings.windowDays }, fixed);
  const rows: RcptRow[] = base.map((b) => {
    const l = linkBy.get(b.id);
    const m = matches.get(b.id) ?? null;
    if (l) return { ...b, state: (['AUTO', 'LINKED', 'ON_ACCOUNT', 'OTHER'].includes(l.state) ? l.state : 'LINKED') as RcptState, orderId: l.order_id, linkedBy: l.linked_by_name, rule: l.rule, note: l.note, match: m };
    if (noOrder.has(b.id)) return { ...b, state: 'NO_ORDER', orderId: null, linkedBy: null, rule: null, note: noOrder.get(b.id) ?? null, match: m };
    return { ...b, state: 'PENDING', orderId: null, linkedBy: null, rule: null, note: null, match: m };
  });
  rows.sort((a, b) => b.date.localeCompare(a.date) || Number(b.id) - Number(a.id));
  return { rows, orders: orderMap, invoices, settings, migrationMissing };
}

const MIGRATION = 'Receipt links need migration 20261210150000_enquiry_auto_lost_receipts (Admin › Maintenance).';

/** Writes the link: tl_receipt_links + tl_order_links + one app collection (or the matching typed one). */
async function writeLink(row: RcptRow, orderId: number, invoiceId: number | null, rule: string, state: 'AUTO' | 'LINKED', by: string, user: AuthUser) {
  const id = BigInt(row.id);
  await prisma.$transaction(async (tx) => {
    const d = new Date(`${row.date}T00:00:00Z`);
    const lo = new Date(d.getTime() - 3 * 86_400_000);
    const hi = new Date(d.getTime() + 3 * 86_400_000);
    // A collection already typed in the app for this receipt (not one made from another Tally receipt).
    const typed = await tx.collection.findFirst({ where: { orderId, amount: row.amount, receiptDate: { gte: lo, lte: hi }, NOT: { reference: { startsWith: 'TALLY-RCPT:' } } } });
    const taken = typed ? await tx.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM tl_receipt_links WHERE collection_id = ${typed.id}`) : [{ n: 0 }];
    let collectionId: number;
    let how = rule;
    if (typed && !taken[0]?.n) {
      collectionId = typed.id;
      how = `${rule} (app entry #${typed.id})`;
    } else {
      const c = await tx.collection.create({
        data: {
          orderId,
          invoiceId,
          receiptDate: d,
          amount: row.amount,
          mode: /lc/i.test(row.mode ?? '') ? 'LC' : /cheque|chq/i.test(`${row.mode ?? ''} ${row.narration ?? ''}`) ? 'CHEQUE' : 'OTHER',
          reference: REF(row.id),
          retention: row.retention || null,
          remarks: `Tally receipt ${row.voucherNo ?? row.id}${row.tds ? ` (TDS ₹${Math.round(row.tds).toLocaleString('en-IN')})` : ''} – ${by}`.slice(0, 500),
          createdById: user.id || null,
          createdByName: by,
        },
      });
      collectionId = c.id;
      await tx.editLog.create({ data: { tableName: 'collections', recordId: c.id, fieldName: 'created', oldValue: null, newValue: `${REF(row.id)} ₹${row.amount} -> order #${orderId}`, userId: user.id || null, userName: user.name } });
    }
    await tx.$executeRaw(sql`INSERT INTO tl_receipt_links (tl_row_id, state, order_id, invoice_id, collection_id, rule, note, linked_by_name)
      VALUES (${id}, ${state}, ${orderId}, ${invoiceId}, ${collectionId}, ${how}, ${row.match?.why ?? null}, ${by})
      ON CONFLICT (tl_row_id) DO NOTHING`);
    await tx.$executeRaw(sql`INSERT INTO tl_order_links (tl_table, tl_row_id, order_id, share, linked_by_name) VALUES (${TL}, ${id}, ${orderId}, 1, ${by}) ON CONFLICT (tl_table, tl_row_id, order_id) DO NOTHING`);
    await tx.editLog.create({ data: { tableName: TL, recordId: Number(row.id), fieldName: 'order link', oldValue: null, newValue: `${row.party ?? '?'} receipt ${row.voucherNo ?? row.id} ₹${row.amount} -> order #${orderId} (${by})`.slice(0, 4000), userId: user.id || null, userName: user.name } });
  });
}

async function writeMark(row: RcptRow, state: 'ON_ACCOUNT' | 'OTHER', note: string, by: string, user: AuthUser) {
  await prisma.$executeRaw(sql`INSERT INTO tl_receipt_links (tl_row_id, state, note, linked_by_name) VALUES (${BigInt(row.id)}, ${state}, ${note}, ${by}) ON CONFLICT (tl_row_id) DO NOTHING`);
  await prisma.editLog.create({ data: { tableName: TL, recordId: Number(row.id), fieldName: 'receipt mark', oldValue: null, newValue: `${state}: ${note}`.slice(0, 4000), userId: user.id || null, userName: user.name } });
}

/** Removes a link / mark and the collection it made (a typed app collection stays). */
export async function unlinkReceipt(rowId: string, user: AuthUser): Promise<void> {
  const l = (await prisma.$queryRaw<LinkRow[]>(sql`SELECT tl_row_id, state, order_id, invoice_id, collection_id, rule, note, linked_by_name FROM tl_receipt_links WHERE tl_row_id = ${BigInt(rowId)}`).catch(() => []))[0];
  if (!l) return;
  await prisma.$transaction(async (tx) => {
    const made = await tx.collection.findMany({ where: { reference: REF(rowId) }, select: { id: true } });
    if (made.length) {
      await tx.collection.deleteMany({ where: { id: { in: made.map((m) => m.id) } } });
      await tx.editLog.createMany({ data: made.map((m) => ({ tableName: 'collections', recordId: m.id, fieldName: 'deleted', oldValue: REF(rowId), newValue: 'receipt unlinked', userId: user.id || null, userName: user.name })) });
    }
    await tx.$executeRaw(sql`DELETE FROM tl_receipt_links WHERE tl_row_id = ${BigInt(rowId)}`);
    await tx.tlOrderLink.deleteMany({ where: { tlTable: TL, tlRowId: BigInt(rowId) } });
    await tx.editLog.create({ data: { tableName: TL, recordId: Number(rowId), fieldName: 'order link', oldValue: `${l.state}${l.order_id ? ` order #${l.order_id}` : ''}`, newValue: 'removed', userId: user.id || null, userName: user.name } });
  });
}

/** Daily job + "Run now": one order by the rules = auto-link; advance / on account = marked; non-customer = OTHER. */
export async function runReceiptAutoLink(user: AuthUser): Promise<{ linked: number; byRule: Record<string, number>; onAccount: number; other: number; unclear: number; none: number; skipped?: string }> {
  const d = await loadReceiptData();
  if (d.migrationMissing) return { linked: 0, byRule: {}, onAccount: 0, other: 0, unclear: 0, none: 0, skipped: MIGRATION };
  const byRule: Record<string, number> = {};
  let linked = 0;
  let onAccount = 0;
  let other = 0;
  for (const r of d.rows) {
    if (r.state !== 'PENDING' || !r.match) continue;
    const m = r.match;
    if (m.state === 'LINK' && m.orderId && m.rule && d.orders.has(m.orderId)) {
      await writeLink(r, m.orderId, m.appInvoiceId, RCPT_RULE_LABEL[m.rule], 'AUTO', RCPT_AUTO_LABEL(m.rule), user);
      byRule[RCPT_RULE_LABEL[m.rule]] = (byRule[RCPT_RULE_LABEL[m.rule]] ?? 0) + 1;
      linked++;
    } else if (m.state === 'ON_ACCOUNT') {
      await writeMark(r, 'ON_ACCOUNT', m.why, 'Auto – advance / on account', user);
      onAccount++;
    } else if (m.state === 'OTHER') {
      await writeMark(r, 'OTHER', m.why, 'Auto – not a customer receipt', user);
      other++;
    }
  }
  const pend = d.rows.filter((r) => r.state === 'PENDING' && r.match && (r.match.state === 'UNCLEAR' || r.match.state === 'NONE'));
  return { linked, byRule, onAccount, other, unclear: pend.filter((r) => r.match!.state === 'UNCLEAR').length, none: pend.filter((r) => r.match!.state === 'NONE').length };
}

export async function receiptRow(id: string): Promise<{ d: RcptData; r: RcptRow | null }> {
  const d = await loadReceiptData();
  return { d, r: d.rows.find((x) => x.id === id) ?? null };
}

/** Manual link (Fix screen). An order named by the receipt's own invoice / order ref is never overridden. */
export async function linkReceipt(id: string, orderId: number, user: AuthUser): Promise<RcptRow> {
  const { d, r } = await receiptRow(id);
  if (d.migrationMissing) throw new UserError(MIGRATION);
  if (!r) throw new UserError('This receipt is no longer in the list.');
  if (!d.orders.has(orderId)) throw new UserError('Choose the app order.');
  const m = r.match;
  const refLocked = m && m.candidates.length > 0 && m.candidates.every((c) => c.rule === 'BILL_REF' || c.rule === 'ORDER_REF' || c.rule === 'ADVANCE_REF');
  if (refLocked && !m!.candidates.some((c) => c.orderId === orderId)) throw new UserError('The invoice / order ref on the receipt names another order – it is never overridden.');
  await unlinkReceipt(id, user);
  const c = m?.candidates.find((x) => x.orderId === orderId);
  await writeLink(r, orderId, c?.appInvoiceId ?? null, c ? `${RCPT_RULE_LABEL[c.rule]} (confirmed)` : 'Manual', 'LINKED', user.name, user);
  return r;
}

export function receiptCounts(rows: RcptRow[]) {
  const sum = (xs: RcptRow[]) => Math.round(xs.reduce((t, r) => t + r.amount, 0));
  const of = (s: RcptState) => rows.filter((r) => r.state === s);
  return {
    receipts: rows.length,
    amount: sum(rows),
    auto: of('AUTO').length,
    linked: of('LINKED').length,
    linkedRs: sum([...of('AUTO'), ...of('LINKED')]),
    onAccount: of('ON_ACCOUNT').length,
    onAccountRs: sum(of('ON_ACCOUNT')),
    other: of('OTHER').length,
    noOrder: of('NO_ORDER').length,
    pending: of('PENDING').length,
    ready: rows.filter((r) => r.state === 'PENDING' && r.match && ['LINK', 'ON_ACCOUNT', 'OTHER'].includes(r.match.state)).length,
  };
}

/** Tally receipts linked to orders (₹), for the Home "Collected" tile note. null = table not there. */
export async function linkedReceiptsRs(): Promise<number | null> {
  const r = await prisma.$queryRaw<{ amt: number | null }[]>(sql`SELECT sum(t.amount)::float AS amt FROM tl_receipt_links l JOIN tl_receipts t ON t.id = l.tl_row_id WHERE l.state IN ('AUTO', 'LINKED')`).catch(() => null);
  return r ? (r[0]?.amt ?? 0) : null;
}

export const rcptFixHref = (id: string) => `/fix?list=${RCPT_LIST}&k=${encodeURIComponent(id)}&back=${encodeURIComponent('/accounts/receipts-map')}`;
