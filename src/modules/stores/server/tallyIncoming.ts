import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import {
  guessSection,
  indexByPo,
  isSteelItem,
  lineKg,
  matchReceipt,
  sameParty,
  type AppReceiptRef,
  type IndentRef,
  type SectionBasis,
  type TcState,
} from '@/lib/stores/tallyIncoming';
import { refKey } from '@/lib/finance/backwardProfit';

// All incoming steel as per Tally (T-GRN receipt notes, T05 purchase lines when no GRN covers them) with the section
// (item name, else backward-mapped through our PO no. to the indent lines) and the TC status of the app receipt it
// matches. Read only: Tally stays the source; a Tally receipt not entered in the app is shown as a gap.
// No money on this list (it is on the factory Receive screen).

export interface IncomingRow {
  key: string;
  source: 'GRN' | 'Purchase';
  date: string;
  voucherNo: string | null;
  party: string | null;
  item: string | null;
  orderRef: string | null;
  docNo: string | null;
  kg: number | null;
  sections: string;
  basis: SectionBasis;
  basisNote: string;
  /** Indent nos. of the PO's lines (never the client PO no. – rule 240). */
  orders: string;
  tc: TcState;
  receiptNo: string | null;
  matchHow: string;
}

export interface IncomingView {
  from: string;
  rows: IncomingRow[];
  counts: { total: number; tcReceived: number; tcPending: number; notInApp: number; noSection: number; split: number };
  /** Data notes (a Tally table not loaded, etc.). */
  notes: string[];
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

async function safe<T>(p: Promise<T>, fallback: T, what: string, notes: string[]): Promise<T> {
  try {
    return await p;
  } catch {
    notes.push(`${what} could not be read (not loaded on this server yet).`);
    return fallback;
  }
}

export async function tallyIncoming(days = 120): Promise<IncomingView> {
  const notes: string[] = [];
  const fromD = new Date(Date.now() - days * 86_400_000);
  const from = ymd(fromD);
  const sql = Prisma.sql;
  type TRow = { voucher_no: string | null; d: Date; party_name: string | null; order_ref: string | null; doc_no: string | null; item_name: string | null; qty: number | null; uom: string | null; weight_kg: number | null; guid: string; line_no: number };
  const [grn, pur, appInd, lgInd, receipts] = await Promise.all([
    safe(
      prisma.$queryRaw<TRow[]>(sql`SELECT voucher_no, voucher_date AS d, party_name, order_ref, challan_no AS doc_no, item_name, qty::float AS qty, uom, weight_kg::float AS weight_kg, guid, line_no
        FROM tl_grn WHERE voucher_date >= ${fromD} ORDER BY voucher_date DESC LIMIT 3000`),
      [],
      'Tally receipt notes (tl_grn)',
      notes,
    ),
    safe(
      prisma.$queryRaw<TRow[]>(sql`SELECT voucher_no, voucher_date AS d, party_name, order_ref, supplier_invoice_no AS doc_no, item_name, qty::float AS qty, uom, NULL::float AS weight_kg, guid, line_no
        FROM tl_purchase WHERE voucher_date >= ${fromD} ORDER BY voucher_date DESC LIMIT 3000`),
      [],
      'Tally purchases (tl_purchase)',
      notes,
    ),
    // order_no = the INDENT no. the PO line is on (Purchase screen – the client side by the indent no. only, Puja
    // 11-12-2026, rule 240; never the client PO no.); legacy lines = their old indent no.
    prisma.$queryRaw<{ po: string; section_key: string; kg: number | null; order_no: string | null }[]>(sql`
      SELECT l.order_ref AS po, l.section_key, l.wt_kg::float AS kg, ri.indent_no AS order_no
      FROM rm_indent_lines l JOIN rm_indents ri ON ri.id = l.indent_id
      WHERE l.order_ref IS NOT NULL AND ri.status <> 'CANCELLED'`),
    safe(
      prisma.$queryRaw<{ po: string; section_key: string; kg: number | null; order_no: string | null }[]>(sql`
        SELECT il.po_no AS po, il.section_key, coalesce(il.rm_order_kg, il.rm_received_kg)::float AS kg,
          CASE WHEN btrim(coalesce(il.indent_raw, '')) <> '' THEN 'old indent ' || btrim(il.indent_raw) END AS order_no
        FROM lg_indent_line il
        WHERE il.po_no IS NOT NULL AND il.section_key IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM lg_row_flags f WHERE f.lg_row_id = il.planning_lg_row_id AND (f.excluded_reason IS NOT NULL OR f.duplicate_of IS NOT NULL))`),
      [],
      'Legacy indents (lg_indent_line)',
      notes,
    ),
    prisma.rmReceipt.findMany({
      where: { receiptDate: { gte: new Date(fromD.getTime() - 30 * 86_400_000) } },
      select: { id: true, receiptNo: true, supplier: true, invoiceNo: true, receiptDate: true, millTcKey: true, lots: { select: { sectionKey: true } } },
    }),
  ]);
  const nabl = await prisma.rmReceiptNabl.findMany({ where: { receiptId: { in: receipts.map((r) => r.id) } }, select: { receiptId: true, nablStatus: true } });
  const nablOf = new Map(nabl.map((n) => [n.receiptId, n.nablStatus]));
  const appReceipts: AppReceiptRef[] = receipts.map((r) => ({
    id: r.id,
    receiptNo: r.receiptNo,
    supplier: r.supplier,
    invoiceNo: r.invoiceNo,
    date: ymd(r.receiptDate),
    // TC on the receipt, or the NABL flag closed (attached / not needed). No flag + no TC = pending.
    tcOk: !!r.millTcKey || ['ATTACHED', 'NOT_NEEDED'].includes(nablOf.get(r.id) ?? ''),
    sectionKeys: [...new Set(r.lots.map((l) => l.sectionKey))],
  }));
  const refs: IndentRef[] = [...appInd, ...lgInd].map((l) => ({ poNo: l.po, sectionKey: l.section_key, kg: num(l.kg) ?? 0, orderNo: l.order_no }));
  const byPo = indexByPo(refs);

  // Purchase lines are used only where no GRN line of the same party + PO covers them (no double count).
  const grnSteel = grn.filter((g) => isSteelItem(g.item_name));
  const covered = (p: TRow) => grnSteel.some((g) => sameParty(g.party_name, p.party_name) && ((refKey(g.order_ref) && refKey(g.order_ref) === refKey(p.order_ref)) || (!!g.doc_no && g.doc_no === p.doc_no)));
  const purSteel = pur.filter((p) => isSteelItem(p.item_name) && !covered(p));
  if (!grn.length && !notes.length) notes.push('No Tally receipt notes (GRN) in this period – purchase lines are used.');

  const rows: IncomingRow[] = [
    ...grnSteel.map((r) => ({ r, source: 'GRN' as const })),
    ...purSteel.map((r) => ({ r, source: 'Purchase' as const })),
  ].map(({ r, source }) => {
    const g = guessSection(r.item_name, r.order_ref, byPo);
    const date = ymd(r.d);
    const m = matchReceipt({ party: r.party_name, docNos: [r.doc_no, r.voucher_no], date, sectionKeys: g.sections.map((s) => s.sectionKey) }, appReceipts);
    return {
      key: `${source}-${r.guid}-${r.line_no}`,
      source,
      date,
      voucherNo: r.voucher_no,
      party: r.party_name,
      item: r.item_name,
      orderRef: r.order_ref,
      docNo: r.doc_no,
      kg: lineKg(num(r.weight_kg), num(r.qty), r.uom),
      sections: g.sections.map((s) => (s.share < 1 ? `${s.sectionKey} (${Math.round(s.share * 100)} %)` : s.sectionKey)).join(', '),
      basis: g.basis,
      basisNote: g.note,
      orders: g.orders.join(', '),
      tc: m.state,
      receiptNo: m.receipt?.receiptNo ?? null,
      matchHow: m.how,
    };
  });
  rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const c = (f: (r: IncomingRow) => boolean) => rows.filter(f).length;
  return {
    from,
    rows,
    counts: {
      total: rows.length,
      tcReceived: c((r) => r.tc === 'TC_RECEIVED'),
      tcPending: c((r) => r.tc === 'TC_PENDING'),
      notInApp: c((r) => r.tc === 'NOT_IN_APP'),
      noSection: c((r) => r.basis === 'NONE'),
      split: c((r) => r.basis === 'INDENT_SPLIT'),
    },
    notes,
  };
}
