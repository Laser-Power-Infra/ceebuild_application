import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { UserError } from '@/lib/actionResult';
import { sectionKey as toSectionKey } from '@/lib/bom/parse';
import { poNoKey } from '@/lib/orders/poNumber';
import { barsKg, mailPoNote, matchMailPoLine, samePoNo, type MailPoCandidate } from '@/lib/purchase/mailPo';
import { getPlanSettings } from '@/modules/settings/server';
import { supplyStepMm } from '@/modules/rm/server/receiptWeight';
import { nextIndentNo } from '@/modules/rm/server/common';
import { autoPartDrawingsOnEvent } from '@/modules/drawingmap/server/autoPartDrawingsHook';

// PO placed by mail (Puja 06-12-2026): Aanchal's R-PO-138 (and its 02-12-2026 amendment) were ordered by mail and
// never entered, so every section read "0 ordered". A mail PO is recorded here: header (PO no., supplier from the
// vendor master, date, Rs/kg, tolerance text) + lines (order, section, length, bars). Each line is booked on the
// order's indent line it covers (Draft indents too) – order_ref / ordered_to / ordered bars / rate / note – or an extra
// indent line is made (on the order's open indent, else a new issued "by mail" indent). Every write is in edit_logs.
// Used by the Purchase form (/purchase/mail-po) and the maintenance job AIL_REMAP_0612 (dry run = apply: false).

type Tx = Prisma.TransactionClient;
type Who = { id: number | null; name: string };

export interface MailPoInput {
  poNo: string;
  vendorId?: number | null;
  /** Vendor master name (job): first word match ("Aanchal" = "Aanchal Ispat Limited"). */
  vendorName?: string | null;
  poDate: string;
  rate: number | null;
  tolText: string | null;
  lines: { orderId?: number | null; orderPo?: string | null; section: string; lengthMm: number; bars: number; forMark?: string | null }[];
}

export interface MailPoRow {
  order: string;
  orderId: number | null;
  section: string;
  lengthMm: number;
  bars: number;
  kg: number | null;
  action: 'ALREADY' | 'MATCH' | 'NEW_LINE' | 'NEW_INDENT' | 'CONFLICT' | 'ERROR';
  note: string;
  lineId: number | null;
}

const D = (s: string) => new Date(`${s}T00:00:00Z`);
const log = (tx: Tx, who: Who, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
  tx.editLog.create({ data: { tableName, recordId, fieldName: fieldName.slice(0, 100), oldValue: oldValue === null || oldValue === undefined ? null : typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue), newValue: typeof newValue === 'string' ? newValue : JSON.stringify(newValue), userId: who.id, userName: who.name } });

async function findVendor(i: MailPoInput) {
  if (i.vendorId) {
    const v = await prisma.partyMaster.findUnique({ where: { id: i.vendorId }, select: { id: true, name: true } });
    if (!v) throw new UserError('Supplier not found in the vendor master.');
    return v;
  }
  const want = String(i.vendorName ?? '').trim();
  if (!want) throw new UserError('Pick the supplier.');
  const all = await prisma.partyMaster.findMany({ where: { name: { contains: want.split(/\s+/)[0], mode: 'insensitive' } }, select: { id: true, name: true, vendorTypes: true } });
  const vend = all.filter((v) => v.vendorTypes.length > 0);
  const pick = (vend.length ? vend : all).filter((v) => v.name.toUpperCase().startsWith(want.split(/\s+/)[0].toUpperCase()));
  if (pick.length !== 1) throw new UserError(`Supplier "${want}": ${pick.length ? `${pick.length} vendors match (${pick.map((p) => p.name).join(', ')})` : 'not in the vendor master'} – not guessed.`);
  return pick[0];
}

/** Live order by id or by PO no. (label / spaces / case ignored); several or none = error (never guessed). */
export async function orderByPo(po: string): Promise<{ id: number; poNumber: string } | string> {
  const key = poNoKey(po);
  if (!key) return 'no PO no.';
  const rows = await prisma.$queryRaw<{ id: number; po_number: string }[]>(Prisma.sql`
    SELECT id, po_number FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') = ${key} AND cancel_status IS NULL`);
  if (rows.length === 1) return { id: rows[0].id, poNumber: rows[0].po_number };
  const like = rows.length ? rows : await prisma.$queryRaw<{ id: number; po_number: string }[]>(Prisma.sql`
    SELECT id, po_number FROM orders WHERE strpos(regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g'), ${key}) > 0 AND cancel_status IS NULL`);
  if (like.length === 1) return { id: like[0].id, poNumber: like[0].po_number };
  return like.length ? `${like.length} orders match PO ${po} (${like.map((r) => r.po_number).join(', ')}) – not guessed` : `no live order with PO ${po}`;
}

async function candidates(db: Tx | typeof prisma, orderId: number): Promise<MailPoCandidate[]> {
  const rows = await db.rmIndentLine.findMany({ where: { indent: { orderId } }, orderBy: { id: 'asc' }, include: { indent: { select: { indentNo: true, status: true } } } });
  return rows.map((l) => ({ id: l.id, indentNo: l.indent.indentNo, indentStatus: l.indent.status, sectionKey: l.sectionKey, barLengthMm: l.barLengthMm, lineType: l.lineType, bars: l.bars, bufferBars: l.bufferBars, orderedBars: l.orderedBars, orderRef: l.orderRef, forMark: l.forMark }));
}

/**
 * Records (apply) or previews (apply: false) a mail PO. Idempotent: lines already on this PO are left alone.
 * Lines that cannot be placed (order not found, section not in the master, line on another PO) are reported, never guessed.
 */
export async function recordMailPo(i: MailPoInput, who: Who, opts: { apply: boolean }): Promise<{ vendor: string; rows: MailPoRow[] }> {
  const poNo = String(i.poNo ?? '').trim().toUpperCase().slice(0, 60);
  if (!poNo) throw new UserError('Give the PO no.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.poDate)) throw new UserError('Give the PO date.');
  if (!i.lines.length) throw new UserError('Add at least one line (order, section, length, bars).');
  const v = await findVendor(i);
  if (/sanjay\s*steel/i.test(v.name)) throw new UserError("Nothing is ordered to Sanjay Steel (Puja's routing rule).");
  const [step, ps] = await Promise.all([supplyStepMm().catch(() => 0), getPlanSettings()]);
  const rows: MailPoRow[] = [];
  const plan: { row: MailPoRow; orderId: number; sectionKey: string; label: string; kgPerM: number; match: ReturnType<typeof matchMailPoLine>; forMark: string | null }[] = [];
  for (const l of i.lines) {
    const label = String(l.section ?? '').trim();
    const row: MailPoRow = { order: l.orderPo ?? String(l.orderId ?? ''), orderId: null, section: label, lengthMm: l.lengthMm, bars: l.bars, kg: null, action: 'ERROR', note: '', lineId: null };
    rows.push(row);
    if (!Number.isInteger(l.lengthMm) || l.lengthMm < 100 || l.lengthMm > 20000) { row.note = 'length must be 100–20000 mm'; continue; }
    if (!Number.isInteger(l.bars) || l.bars <= 0) { row.note = 'bars must be a whole number above 0'; continue; }
    const o = l.orderId ? await prisma.order.findUnique({ where: { id: l.orderId }, select: { id: true, poNumber: true } }) : await orderByPo(String(l.orderPo ?? ''));
    if (!o || typeof o === 'string') { row.note = typeof o === 'string' ? o : 'order not found'; continue; }
    row.order = o.poNumber;
    row.orderId = o.id;
    const key = toSectionKey(label);
    const sm = key ? await prisma.sectionMaster.findUnique({ where: { sectionKey: key }, select: { sectionKey: true, label: true, kgPerM: true } }) : null;
    if (!key || !sm) { row.note = `section "${label}" not in the section master – add it first`; continue; }
    row.section = sm.label ?? sm.sectionKey;
    row.kg = barsKg(l.lengthMm, l.bars, Number(sm.kgPerM));
    const m = matchMailPoLine(poNo, { sectionKey: sm.sectionKey, lengthMm: l.lengthMm, bars: l.bars, forMark: l.forMark ?? null }, await candidates(prisma, o.id), step);
    row.note = m.note;
    row.lineId = m.kind === 'NEW' ? null : m.line.id;
    row.action = m.kind === 'NEW' ? 'NEW_LINE' : m.kind;
    if (m.kind === 'NEW') {
      const open = await prisma.rmIndent.findFirst({ where: { orderId: o.id, status: { in: ['ISSUED', 'DRAFT'] } }, orderBy: [{ status: 'desc' }, { id: 'desc' }], select: { indentNo: true, status: true } });
      if (open) row.note = `extra line on ${open.indentNo} (${open.status})`;
      else { row.action = 'NEW_INDENT'; row.note = 'order has no open indent – a new issued indent "by mail" is made with this line'; }
    }
    plan.push({ row, orderId: o.id, sectionKey: sm.sectionKey, label: sm.label ?? sm.sectionKey, kgPerM: Number(sm.kgPerM), match: m, forMark: l.forMark ? String(l.forMark).trim().slice(0, 60) : null });
  }
  if (!opts.apply) return { vendor: v.name, rows };

  await prisma.$transaction(async (tx) => {
    for (const p of plan) {
      const r = p.row;
      const note = mailPoNote({ poNo, poDate: i.poDate, lengthMm: r.lengthMm, bars: r.bars, tolText: i.tolText });
      const ordered = { orderedToKind: 'SUPPLIER', orderedToName: v.name, vendorId: v.id, orderRef: poNo, orderDate: D(i.poDate), orderRate: i.rate, orderedBars: r.bars, orderNote: note, orderedByName: who.name, orderedAt: new Date() };
      if (p.match.kind === 'MATCH') {
        const was = await tx.rmIndentLine.findUnique({ where: { id: p.match.line.id } });
        if (!was || was.orderRef) { r.action = 'CONFLICT'; r.note = `line changed since the preview (${was?.orderRef ?? 'gone'})`; continue; }
        await tx.rmIndentLine.update({ where: { id: was.id }, data: ordered });
        await log(tx, who, 'rm_indent_lines', was.id, 'ordered by mail PO', { kind: was.orderedToKind, to: was.orderedToName, ref: was.orderRef, bars: was.orderedBars, note: was.orderNote }, { kind: 'SUPPLIER', to: v.name, ref: poNo, date: i.poDate, rate: i.rate, bars: r.bars, note });
        continue;
      }
      if (p.match.kind !== 'NEW') continue;
      let indent = await tx.rmIndent.findFirst({ where: { orderId: p.orderId, status: { in: ['ISSUED', 'DRAFT'] } }, orderBy: [{ status: 'desc' }, { id: 'desc' }], select: { id: true, indentNo: true, totalBars: true, totalWtKg: true } });
      if (!indent) {
        const indentNo = await nextIndentNo(tx, p.orderId);
        indent = await tx.rmIndent.create({
          data: { orderId: p.orderId, indentNo, kind: 'SUPPLEMENTARY', strategy: 'MIXED', status: 'ISSUED', settings: { source: 'MAIL_PO', poNo } as Prisma.InputJsonValue, remarks: `Indented by mail – recorded from mail PO ${poNo} (${v.name})`, createdById: who.id, createdByName: who.name, issuedByName: who.name, issuedAt: new Date() },
          select: { id: true, indentNo: true, totalBars: true, totalWtKg: true },
        });
        await log(tx, who, 'rm_indents', indent.id, 'created (indent by mail PO)', null, { indentNo, poNo, vendor: v.name });
      }
      const wt = barsKg(r.lengthMm, r.bars, p.kgPerM);
      const line = await tx.rmIndentLine.create({
        data: { indentId: indent.id, sectionKey: p.sectionKey, sectionLabel: p.label, barLengthMm: r.lengthMm, lineType: r.lengthMm === ps.stdBarMm ? 'STANDARD' : 'CUSTOM', forMark: p.forMark, bars: r.bars, kgPerM: p.kgPerM, wtKg: wt, ...ordered },
      });
      await tx.rmIndent.update({ where: { id: indent.id }, data: { totalBars: indent.totalBars + r.bars, totalWtKg: new Prisma.Decimal(Number(indent.totalWtKg)).plus(wt ?? 0) } });
      await log(tx, who, 'rm_indent_lines', line.id, 'created (extra line from mail PO)', null, { indent: indent.indentNo, section: p.label, lengthMm: r.lengthMm, bars: r.bars, kg: wt, mark: p.forMark, poNo, vendor: v.name, rate: i.rate, tol: i.tolText });
      await log(tx, who, 'rm_indents', indent.id, 'total bars / kg (mail PO line added)', { bars: indent.totalBars, kg: Number(indent.totalWtKg) }, { bars: indent.totalBars + r.bars, kg: Number(indent.totalWtKg) + (wt ?? 0) });
      r.lineId = line.id;
      r.note = `extra line on ${indent.indentNo}`;
    }
  });
  autoPartDrawingsOnEvent({ kind: 'PO_PLACED_LINES', indentLineIds: rows.filter((x) => x.action !== 'ERROR' && x.action !== 'CONFLICT' && x.lineId).map((x) => x.lineId!) }); // backlog 1.9
  return { vendor: v.name, rows };
}

/** Form post of /purchase/mail-po: header + up to 20 line rows (order id, section, length, bars, mark). */
export async function recordMailPoForm(f: Record<string, unknown>, who: Who): Promise<string> {
  const n = (v: unknown) => Number(String(v ?? '').replace(/,/g, '').trim());
  const lines: MailPoInput['lines'] = [];
  for (let k = 0; k < 20; k++) {
    const sec = String(f[`section${k}`] ?? '').trim();
    const len = String(f[`length${k}`] ?? '').trim();
    const bars = String(f[`bars${k}`] ?? '').trim();
    const ord = Number(f[`order${k}`] ?? 0) || null;
    if (!sec && !len && !bars) continue;
    if (!ord) throw new UserError(`Line ${k + 1}: pick the indent.`);
    lines.push({ orderId: ord, section: sec, lengthMm: n(len), bars: n(bars), forMark: String(f[`mark${k}`] ?? '').trim() || null });
  }
  const rateText = String(f.rate ?? '').replace(/,/g, '').trim();
  const rate = rateText ? Number(rateText) : null;
  if (rate !== null && (!Number.isFinite(rate) || rate <= 0)) throw new UserError('Rate must be Rs per kg (a positive number).');
  const r = await recordMailPo({ poNo: String(f.poNo ?? ''), vendorId: Number(f.vendorId) || null, poDate: String(f.poDate ?? ''), rate, tolText: String(f.tolText ?? '').trim().slice(0, 100) || null, lines }, who, { apply: true });
  // Purchase screen message: the line no. + the indent no. in the note – never the client PO no. (Puja 11-12-2026, rule 240).
  const rows = r.rows.map((x, i) => ({ ...x, n: i + 1 }));
  const bad = rows.filter((x) => x.action === 'ERROR' || x.action === 'CONFLICT');
  const done = rows.filter((x) => x.action !== 'ERROR' && x.action !== 'CONFLICT');
  const head = `Mail PO ${String(f.poNo ?? '').trim().toUpperCase()} – ${r.vendor}: ${done.length} line(s) booked (${done.map((x) => `line ${x.n} ${x.section} ${x.lengthMm} mm × ${x.bars}: ${x.note}`).join('; ')}).`;
  if (bad.length) throw new UserError(`${done.length ? `${head} ` : ''}Not booked: ${bad.map((x) => `line ${x.n} ${x.section} ${x.lengthMm} mm – ${x.note}`).join('; ')}`);
  return head;
}

/**
 * Choices of the "Indent" select on /purchase/mail-po (Puja 11-12-2026, rule 240 – the client side by the indent no.
 * only): each live order with an indent, labelled by its indent nos. (issued, else draft, else any other with its
 * status); the value stays the order id (the line lands on that order's indent line). An order without any indent
 * cannot be named on a Purchase screen – its indent is raised first (RM indent).
 */
export async function mailPoIndentChoices(limit = 400): Promise<{ orderId: number; label: string }[]> {
  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, orderBy: { id: 'desc' }, take: limit, select: { id: true, rmIndents: { select: { indentNo: true, status: true } } } });
  const out: { orderId: number; label: string }[] = [];
  for (const o of orders) {
    const nat = (a: { indentNo: string }, b: { indentNo: string }) => a.indentNo.localeCompare(b.indentNo, 'en', { numeric: true });
    const issued = o.rmIndents.filter((i) => i.status === 'ISSUED').sort(nat);
    const draft = o.rmIndents.filter((i) => i.status === 'DRAFT').sort(nat);
    const pick = issued.length ? issued.map((i) => i.indentNo) : draft.length ? draft.map((i) => `${i.indentNo} (Draft)`) : [...o.rmIndents].sort(nat).map((i) => `${i.indentNo} (${i.status.toLowerCase()})`);
    if (pick.length) out.push({ orderId: o.id, label: pick.join(', ') });
  }
  return out;
}

/** Indent lines booked from mail POs (order_note "Mail PO …"), newest first. */
export async function listMailPoLines(limit = 200) {
  const rows = await prisma.rmIndentLine.findMany({
    where: { orderNote: { startsWith: 'Mail PO' } },
    orderBy: { id: 'desc' },
    take: limit,
    select: { id: true, orderRef: true, orderedToName: true, orderDate: true, orderRate: true, sectionLabel: true, sectionKey: true, barLengthMm: true, orderedBars: true, bars: true, wtKg: true, orderNote: true, forMark: true, indent: { select: { indentNo: true, status: true } } },
  });
  // Purchase screen rows: tracked by the indent no. only (Puja 11-12-2026, rule 240) – no order id / client PO no.
  return rows.map((l) => ({
    id: l.id, poNo: l.orderRef, vendor: l.orderedToName, date: l.orderDate ? l.orderDate.toISOString().slice(0, 10) : null, rate: l.orderRate === null ? null : Number(l.orderRate),
    indentNo: l.indent.indentNo, indentStatus: l.indent.status, indent: `${l.indent.indentNo} (${l.indent.status})`, section: l.sectionLabel ?? l.sectionKey, lengthMm: l.barLengthMm, bars: l.orderedBars ?? l.bars, mark: l.forMark, kg: l.wtKg === null ? null : Number(l.wtKg), note: l.orderNote,
  }));
}

export { samePoNo };
