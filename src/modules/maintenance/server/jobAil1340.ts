// AANCHAL_1340_0912 (Puja 09-12-2026) – incomplete RM inward of Aanchal Ispat invoice AIL/P/26-27/1340 dt 04-12-2026
// (e-way 841778470011, vehicle WB19J5093, 17.460 MT, received at Dhulagarh 04-12-2026) against our PO
// CB-PO/128/2026-27 dt 30-11-2026. The inward stopped because the PO (amended for the Assam short supply) read "not placed".
//  1. PO placed: CB-PO/128/2026-27 booked on the Flat 75x6 indent lines of OZ26826-003 (M1 / M2 short supply) and
//     "PO AWAITED – ADV-33SETS" with Puja's revision (5500 × 15, 5700 × 31, 5900 × 5; other lengths cancelled), and on
//     the IND-2-4 lines that carry this invoice when they have no PO no. yet. Lines on another PO are never taken over.
//  2. Invoice lines vs what is entered on the GRN (lot booked at the indent length still matches; lots of another
//     invoice never) – src/lib/rm/ail1340.ts.
//  3. The SAME GRN completed (missing lines only; a receipt of the same no. on another order when needed): Flat 50x8 on
//     the nearest IND-2-4 line (over-supply shown – Puja decides); Flat 75x6 × 6100 × the counted pcs (job input) on the
//     CB-PO/128 75x6 lines, length substitution approved by Puja 09-12-2026 (Admin override on the lot); ISMC only when
//     surely not entered. Lots booked at the indent length get the actual (invoice) length through the app's lot edit
//     (standard kg, mapping re-run). Receipt date = 04-12-2026.
//  4. Flat 75x6 6100 bars: M1 / M2 of OZ26826-003 first (pieces cut on the receipt day from these bars – Puja), then
//     ADV-33SETS open pieces (BOM less cut / allocated incl. planning 65, less assigned stock / pending requests), cutting
//     optimizer (planBars), rest free stock – saved as MANUAL lot allocations. ail1340Flat75x6Lots() lists the lots for
//     the back-dated cutting entries of ORDER9_M1M2_0912 (no cutting entry is posted here).
//  5. Open 75x6 balance on CB-PO/128 vs the revision (kg decides – delivered in another length).
//  6. Bill: invoice no., vehicle, Rs/kg and the amounts (remark – no amount column) on the GRN for Tally T05 matching.
// Nothing is mailed (Puja mails Aanchal herself), no vendor message. Undo (maintenance page) reverses every write.
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { applyRevision, barsByOrder, cutsPerBar, invoiceVsEntered, poBalance, revisionWithoutLine, sharesOverLots, spreadBars, type EnteredLot, type InvLine, type LotTag } from '@/lib/rm/ail1340';
import { barPatternLines, planBars, type OpenLine } from '@/lib/planning/dailyPlan';

export const AIL1340_JOB = 'AANCHAL_1340_0912';
export const AIL1340_LABEL =
  'Aanchal invoice AIL/P/26-27/1340 dt 04-12-2026 (PO CB-PO/128/2026-27, 17.460 MT, vehicle WB19J5093) – incomplete RM inward (Puja 09-12-2026): PO marked placed on the Flat 75x6 lines of OZ26826-003 / ADV-33SETS (revision 5500 × 15, 5700 × 31, 5900 × 5, 6000 cancelled), invoice lines vs entered, SAME GRN completed (Flat 50x8 5770 × 106 on IND-2-4 5760 – over-supply Puja decides; Flat 75x6 × 6100 × counted pcs, length substitution approved; ISMC only if surely not entered), booked lengths corrected to actual, 6100 bars → M1 / M2 first, ADV-33SETS, rest free, PO balance, bill on the GRN. No mail. Input: counted Flat 75x6 pcs.';
export const AIL1340_INPUT_HELP = '{"flat75x6Pcs": <counted bars>, "receiptNo": "<GRN no. if not found>", "ismcAlreadyEntered": true|false, "m1m2Pcs": {"M1": n, "M2": n}, "lengthTolMm": 100}';
/** Kept in the remarks of every Flat 75x6 × 6100 lot of this invoice (found again by ail1340Flat75x6Lots). */
export const AIL1340_LOT_TAG = 'AIL/P/26-27/1340 Flat 75x6 6100';

const INVOICE = { no: 'AIL/P/26-27/1340', date: '2026-12-04', eway: '841778470011', vehicle: 'WB19J5093', taxable: 869508, gst: 156511.44, total: 1026019, totalKg: 17460 };
const PO = { no: 'CB-PO/128/2026-27', date: '2026-11-30' };
/** Invoice lines as printed (the 75x6 pcs are not on the invoice – job input). */
const INV_TEXT = [
  { no: 1, section: 'Flat 50x8', lengthMm: 5770, pcs: 106, kg: 1920 },
  { no: 2, section: 'Flat 50x8', lengthMm: 5680, pcs: 70, kg: 1250 },
  { no: 3, section: 'Flat 50x8', lengthMm: 5525, pcs: 27, kg: 490 },
  { no: 4, section: 'Flat 75x6', lengthMm: 6100, pcs: null as number | null, kg: 4250 },
  { no: 5, section: 'ISMC 75x40', lengthMm: 5910, pcs: 227, kg: 9550 },
];
/** Puja's reduction sent to Aanchal (09-12-2026): bars per length; 6000 × 34 cancelled. */
const REVISED: Record<string, number> = { 5500: 15, 5700: 31, 5900: 5 };
const LANARSY_INDENT = 'IND-2-4';
const OZ_PO = 'OZ26826-003';
const ADV_PO = 'PO AWAITED – ADV-33SETS';
const M1M2 = ['M1', 'M2'];
const ADV_MARKS = ['B1', 'B2', 'B3', 'G-1', 'G-1 KIT-2', 'M1', 'M2'];
const SUBST = 'Length substitution approved by Puja 09-12-2026: 6100 mm supplied in place of the indented 5500–6000 mm (CB-PO/128/2026-27 75x6)';
const BILL_NOTE = `Bill ${INVOICE.no} dt 04-12-2026 · e-way ${INVOICE.eway} · taxable Rs 8,69,508 · GST Rs 1,56,511.44 · total Rs 10,26,019 (17.460 MT)`;

type Row = Record<string, unknown>;
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const nz = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const D = (s: string) => new Date(`${s}T00:00:00Z`);
const ymd = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : '');
const dmy = (s: string) => s.split('-').reverse().join('-');
const normNo = (s: unknown) => up(s).replace(/[^A-Z0-9]/g, '');
const wholeOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : NaN);

/** Flat 75x6 × 6100 lots of invoice 1340 (for the back-dated M1 / M2 cutting entries of ORDER9_M1M2_0912). */
export async function ail1340Flat75x6Lots(): Promise<{ lotId: number; receiptId: number; receiptNo: string; orderId: number; poNumber: string; nos: number; allocations: { orderId: number | null; bars: number }[] }[]> {
  const { prisma } = await import('@/lib/prisma');
  const lots = await prisma.rmReceiptLot.findMany({
    where: { remarks: { contains: AIL1340_LOT_TAG }, decision: { not: 'DELETED' } },
    orderBy: { id: 'asc' },
    select: { id: true, nos: true, receiptId: true, receipt: { select: { receiptNo: true, orderId: true, order: { select: { poNumber: true } } } } },
  });
  const { lotAllocTable } = await import('@/modules/rm/server/lotAllocations');
  const alloc = lots.length && (await lotAllocTable())
    ? await prisma.$queryRawUnsafe<{ lot_id: number; order_id: number | null; bars: number }[]>(`SELECT lot_id, order_id, bars FROM rm_lot_allocations WHERE active AND lot_id = ANY($1::int[]) ORDER BY id`, lots.map((l) => l.id))
    : [];
  return lots.map((l) => ({
    lotId: l.id, receiptId: l.receiptId, receiptNo: l.receipt.receiptNo, orderId: l.receipt.orderId, poNumber: l.receipt.order.poNumber, nos: l.nos,
    allocations: alloc.filter((a) => a.lot_id === l.id).map((a) => ({ orderId: a.order_id, bars: Number(a.bars) })),
  }));
}

export async function runAil1340(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { getPlanSettings } = await import('@/modules/settings/server');
  const { loadSectionMasterIndex } = await import('@/modules/sections/server/keys');
  const { sectionKeyWithMaster } = await import('@/lib/bom/parse');
  const { isNotFabricated } = await import('@/lib/bom/checks');
  const { markMatch, looseMark: loose } = await import('@/lib/rm/surplusTransfer');
  const { orderByPo } = await import('@/modules/purchase/server/mailPo');
  const { samePoNo } = await import('@/lib/purchase/mailPo');
  const { supplyStepMm, receiptWtLimitPct, hasWeighedKgColumn, saveWeighedKg, weighedKgOf } = await import('@/modules/rm/server/receiptWeight');
  const { supplyLengthStatus } = await import('@/lib/rm/supplyLength');
  const { lotWeights, receiptWtCheck } = await import('@/lib/stores/inward');
  const { assignedIndentNo, netOpenByBars } = await import('@/lib/stores/stockReservation');
  const q = <T = Row>(s: string, ...p: unknown[]) => prisma.$queryRawUnsafe<T[]>(s, ...p);

  const inp = ctx.input ?? {};
  const pcs75 = wholeOrNull(inp.flat75x6Pcs);
  if (Number.isNaN(pcs75)) throw new Error('Input flat75x6Pcs must be a whole number of bars above 0.');
  const tolMm = nz(inp.lengthTolMm) > 0 ? nz(inp.lengthTolMm) : 100;
  const ismcIn = typeof inp.ismcAlreadyEntered === 'boolean' ? inp.ismcAlreadyEntered : null;
  const grnIn = String(inp.receiptNo ?? '').trim().toUpperCase() || null;
  const m1m2In = inp.m1m2Pcs && typeof inp.m1m2Pcs === 'object' ? (inp.m1m2Pcs as Record<string, unknown>) : null;
  const revised = inp.revisedBars && typeof inp.revisedBars === 'object' ? (inp.revisedBars as Record<string, number>) : REVISED;

  const st = await getPlanSettings();
  const [stepMm, wtLimit] = await Promise.all([supplyStepMm().catch(() => 0), receiptWtLimitPct().catch(() => 25)]);
  const idx = await loadSectionMasterIndex();
  const norm = (k: string | null | undefined) => sectionKeyWithMaster(k ?? '', idx, { storedKey: true }) ?? up(k);
  const kgpmMap = new Map<string, number>();
  for (const s of await q<{ k: string; kgpm: unknown }>(`SELECT section_key AS k, kg_per_m AS kgpm FROM section_master WHERE kg_per_m > 0`)) if (!kgpmMap.has(norm(s.k))) kgpmMap.set(norm(s.k), Number(s.kgpm));
  const K75 = norm('Flat 75x6');
  // Flat kg/m = width × thickness × 0.00785 (CLAUDE.md weights rule) when the master has no row.
  const kgpm75 = kgpmMap.get(K75) ?? 75 * 6 * 0.00785;
  const inv: InvLine[] = INV_TEXT.map((l) => ({ no: l.no, sectionKey: norm(l.section), label: l.section, lengthMm: l.lengthMm, pcs: l.no === 4 ? (pcs75 as number | null) : l.pcs, kg: l.kg }));

  const summary: Row[] = [];
  const changes: Row[] = [];
  const flags: Row[] = [];
  const note = (item: string, value: unknown) => summary.push({ Item: item, Value: value });
  const change = (area: string, record: string, oldV: unknown, newV: unknown, n = '') => changes.push({ Area: area, Record: record, OLD: String(oldV ?? '–'), NEW: String(newV ?? '–'), Note: n });
  const flag = (f: string) => flags.push({ Flag: f });
  const au = user ? ({ id: user.id, name: user.name, username: 'maintenance', role: 'Admin' } as AuthUser) : null;
  const log = (tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
    apply ? prisma.editLog.create({ data: { tableName, recordId, fieldName: `${fieldName} (AIL 1340)`.slice(0, 100), oldValue: oldValue == null ? null : String(oldValue).slice(0, 4000), newValue: String(newValue ?? '').slice(0, 4000), userId: user!.id, userName: user!.name } }) : Promise.resolve(null);
  note('Mode', apply ? 'APPLY' : 'DRY RUN – nothing written');
  note('Input', JSON.stringify(inp));

  // ---------------------------------------------------------------- vendor, orders, indent
  const vend = (await prisma.partyMaster.findMany({ where: { name: { startsWith: 'Aanchal', mode: 'insensitive' } }, select: { id: true, name: true, vendorTypes: true } })).filter((v) => v.vendorTypes.length > 0);
  if (vend.length !== 1) throw new Error(`Aanchal in the vendor master: ${vend.length} match(es) (${vend.map((v) => v.name).join(', ') || 'none'}) – not guessed.`);
  const v = vend[0];
  const ozR = await orderByPo(OZ_PO);
  const oz = typeof ozR === 'string' ? null : ozR;
  if (!oz) flag(`Order ${OZ_PO}: ${ozR}`);
  const adv = (await q<{ id: number; po_number: string }>(`SELECT id, po_number FROM orders WHERE (po_number = $1 OR (upper(po_number) LIKE 'PO AWAITED%' AND upper(po_number) LIKE '%ADV-33SETS%')) AND cancel_status IS NULL ORDER BY id LIMIT 1`, ADV_PO))[0] ?? null;
  if (!adv) flag(`Order "${ADV_PO}" not found`);
  const ind24 = await prisma.rmIndent.findUnique({ where: { indentNo: LANARSY_INDENT }, select: { id: true, orderId: true, status: true, order: { select: { poNumber: true } } } });
  if (!ind24) flag(`Indent ${LANARSY_INDENT} not found – Flat 50x8 / ISMC lines cannot be booked`);
  const poOf = new Map<number, string>([...(oz ? [[oz.id, oz.poNumber] as [number, string]] : []), ...(adv ? [[adv.id, adv.po_number] as [number, string]] : []), ...(ind24 ? [[ind24.orderId, ind24.order.poNumber] as [number, string]] : [])]);
  const ordersTouched = new Set<number>();

  // ---------------------------------------------------------------- 2. the GRN and what is entered
  const recs = await prisma.rmReceipt.findMany({
    where: { OR: [{ receiptDate: { gte: D('2026-11-30') }, OR: [{ vendorId: v.id }, { supplier: { startsWith: 'Aanchal', mode: 'insensitive' } }] }, { invoiceNo: { contains: '1340' } }] },
    include: { lots: true, indent: { select: { indentNo: true } }, order: { select: { poNumber: true } } },
    orderBy: { id: 'asc' },
  });
  const isThisInv = (s: string | null) => !!s && normNo(s) === normNo(INVOICE.no);
  const baseNo = (n: string) => n.replace(/-\d+$/, '');
  let grnNo: string | null = grnIn;
  if (!grnNo) {
    const byDoc = [...new Set(recs.filter((r) => isThisInv(r.invoiceNo) || normNo(r.vehicleNo) === INVOICE.vehicle).map((r) => baseNo(r.receiptNo)))];
    const byInd = [...new Set(recs.filter((r) => ymd(r.receiptDate) === INVOICE.date && r.indent?.indentNo === LANARSY_INDENT).map((r) => baseNo(r.receiptNo)))];
    const pick = byDoc.length ? byDoc : byInd;
    if (pick.length === 1) grnNo = pick[0];
    else flag(pick.length ? `More than one GRN could be invoice 1340 (${pick.join(', ')}) – give "receiptNo" in the input; nothing booked` : 'No GRN of invoice 1340 found (invoice no. / vehicle / IND-2-4 receipt of 04-12-2026) – give "receiptNo" in the input; nothing booked');
  }
  const grn = grnNo ? await prisma.rmReceipt.findMany({ where: { OR: [{ receiptNo: grnNo }, { receiptNo: { startsWith: `${grnNo}-` } }] }, include: { lots: true, order: { select: { poNumber: true } }, indent: { select: { indentNo: true } } }, orderBy: { id: 'asc' } }) : [];
  const grnRecs = grn.filter((r) => r.receiptNo === grnNo || /^-\d+$/.test(r.receiptNo.slice(grnNo!.length)));
  if (grnNo && !grnRecs.length) flag(`GRN ${grnNo} not found – a new receipt of that no. is made for the missing lines`);
  for (const r of grnRecs) if (r.invoiceNo && !isThisInv(r.invoiceNo)) flag(`GRN ${r.receiptNo} carries invoice ${r.invoiceNo} (not 1340) – check the GRN no.`);
  note('2 GRN', grnNo ? `${grnNo}: ${grnRecs.map((r) => `${r.receiptNo} (order ${r.order.poNumber}, indent ${r.indent?.indentNo ?? '–'}, dt ${dmy(ymd(r.receiptDate))}, invoice ${r.invoiceNo ?? '–'})`).join('; ') || 'not on file yet'}` : 'not identified');

  const grnIds = new Set(grnRecs.map((r) => r.id));
  const recById = new Map([...recs, ...grnRecs].map((r) => [r.id, r]));
  const tagOf = (r: (typeof recs)[number]): LotTag => (grnIds.has(r.id) ? 'GRN' : isThisInv(r.invoiceNo) ? 'THIS' : r.invoiceNo ? 'OTHER' : 'NONE');
  const entered: (EnteredLot & { indentLineId: number | null; heatNo: string | null; decision: string })[] = [];
  for (const r of recById.values())
    for (const l of r.lots)
      if (l.decision !== 'DELETED') entered.push({ lotId: l.id, receiptNo: r.receiptNo, sectionKey: norm(l.sectionKey), orderedLengthMm: l.orderedLengthMm, measuredLengthMm: l.measuredLengthMm, nos: l.nos, tag: tagOf(r), indentLineId: l.indentLineId, heatNo: l.heatNo, decision: l.decision });
  const lotRec = new Map<number, number>();
  for (const r of recById.values()) for (const l of r.lots) lotRec.set(l.id, r.id);
  const match = invoiceVsEntered(inv, entered, tolMm);
  // ISMC: the job input decides when the data cannot (545 at 5920 vs 227 on the invoice).
  const ismc = match.find((m) => m.line.no === 5)!;
  if (ismc.status === 'UNCLEAR') {
    if (ismcIn === true) Object.assign(ismc, { status: 'ENTERED', lengthToCorrect: [], note: `${ismc.note} – input: already entered (not added)` });
    else if (ismcIn === false) Object.assign(ismc, { status: 'MISSING', lots: [], note: `${ismc.note} – input: NOT entered (added)` });
    else flag(`ISMC 75x40 5910 × 227: ${ismc.note}. Not added – give "ismcAlreadyEntered": true / false in the input after checking the gate entry / receipts`);
  } else if (ismcIn !== null && (ismc.status === 'ENTERED') !== ismcIn) flag(`ISMC 75x40: input says ${ismcIn ? 'entered' : 'not entered'} but the receipts show ${ismc.status} – the receipts are followed`);
  const invSheet: Row[] = match.map((m) => {
    const got = m.status === 'ENTERED' ? m.lots.reduce((a, x) => a + x.nos, 0) : 0;
    return {
      Line: m.line.no, Section: m.line.label, 'Invoice length mm': m.line.lengthMm, 'Invoice pcs': m.line.pcs ?? 'not on invoice', 'Invoice kg': m.line.kg,
      'Already entered': m.lots.map((x) => `${x.receiptNo}: ${x.measuredLengthMm} mm × ${x.nos}${x.tag === 'GRN' ? '' : ` (${x.tag === 'THIS' ? 'other receipt, same invoice' : 'receipt without invoice no.'})`}`).join('; ') || '–',
      Missing: m.status === 'MISSING' ? (m.line.pcs ?? 'pcs to count') : m.status === 'UNCLEAR' ? '? (unclear)' : Math.max(0, (m.line.pcs ?? got) - got),
      Status: m.status, Note: m.note,
    };
  });

  // ---------------------------------------------------------------- 1. PO CB-PO/128/2026-27 placed (75x6 lines)
  const orderIds75 = [oz?.id, adv?.id].filter((x): x is number => !!x);
  const l75all = orderIds75.length
    ? (await prisma.rmIndentLine.findMany({ where: { indent: { orderId: { in: orderIds75 }, status: { in: ['ISSUED', 'DRAFT'] } }, lineType: { not: 'STOCK' } }, include: { indent: { select: { indentNo: true, status: true, orderId: true } } }, orderBy: { id: 'asc' } })).filter((l) => norm(l.sectionKey) === K75 && l.orderedToKind !== 'STOCK')
    : [];
  const mine = l75all.filter((l) => !l.orderRef || samePoNo(l.orderRef, PO.no));
  for (const l of l75all.filter((x) => !mine.includes(x))) flag(`${l.indent.indentNo} Flat 75x6 ${l.barLengthMm} mm × ${l.bars} is on PO ${l.orderRef} – not taken over`);
  if (!mine.length) flag('No Flat 75x6 indent line of OZ26826-003 / ADV-33SETS to book CB-PO/128/2026-27 on');
  const rev = applyRevision(mine.map((l) => ({ id: l.id, lengthMm: l.barLengthMm, bars: l.bars + l.bufferBars })), revised);
  for (const len of revisionWithoutLine(mine.map((l) => ({ id: l.id, lengthMm: l.barLengthMm, bars: l.bars })), revised)) flag(`Revision has ${len} mm × ${revised[String(len)]} but no Flat 75x6 indent line of ${len} mm – not booked`);
  const revOf = new Map(rev.map((r) => [r.id, r]));
  const poSheet: Row[] = [];
  const now = new Date();
  for (const l of mine) {
    const r = revOf.get(l.id)!;
    const was = `${l.orderRef ?? 'not placed'} · ${l.orderedToName ?? l.orderedToKind} · ordered ${l.orderedBars ?? l.bars + l.bufferBars} bars`;
    const noteText = `${PO.no} dt ${dmy(PO.date)} (amended for Assam: ${OZ_PO} M1 / M2 short supply + ADV-33SETS) – revision 09-12-2026: ${r.note}`.slice(0, 500);
    const want = { orderRef: PO.no, orderedToKind: 'SUPPLIER', orderedToName: v.name, vendorId: v.id, orderDate: D(PO.date), orderedBars: r.orderedBars, orderNote: noteText };
    const same = samePoNo(l.orderRef, PO.no) && l.orderedBars === r.orderedBars && l.vendorId === v.id;
    poSheet.push({ PO: PO.no, Order: poOf.get(l.indent.orderId) ?? l.indent.orderId, Indent: `${l.indent.indentNo} (${l.indent.status})`, Line: l.id, Mark: l.forMark ?? '', 'Length mm': l.barLengthMm, 'Indented bars': l.bars + l.bufferBars, OLD: was, NEW: `${PO.no} · ${v.name} · ordered ${r.orderedBars} bars`, Action: same ? 'ALREADY' : apply ? 'BOOKED' : 'WILL BOOK' });
    if (same) continue;
    change('1 PO placed', `${l.indent.indentNo} line ${l.id} Flat 75x6 ${l.barLengthMm} mm`, was, `${PO.no} dt ${dmy(PO.date)} · ${v.name} · ordered ${r.orderedBars} bars`, r.note);
    if (apply) {
      await prisma.rmIndentLine.update({ where: { id: l.id }, data: { ...want, orderedByName: user!.name, orderedAt: now } });
      await log('rm_indent_lines', l.id, 'PO placed CB-PO/128', was, `${PO.no} · ${v.name} · ${r.orderedBars} bars · ${noteText}`);
    }
  }
  const draft75 = mine.filter((l) => l.indent.status === 'DRAFT');
  if (draft75.length) flag(`Flat 75x6 lines on DRAFT indent(s) ${[...new Set(draft75.map((l) => l.indent.indentNo))].join(', ')}: PO booked, but no receipt can go on a Draft indent (Fix 18) – issue the indent, then run this job again`);

  // IND-2-4 lines of the Lanarsy order: the target lines.
  const lines24 = ind24 ? await prisma.rmIndentLine.findMany({ where: { indentId: ind24.id }, orderBy: { id: 'asc' } }) : [];
  if (ind24 && ind24.status !== 'ISSUED') flag(`${LANARSY_INDENT} is ${ind24.status} – no receipt can be added on it`);
  const recdOn = async (ids: number[]) =>
    new Map((ids.length ? await q<{ id: number; nos: number }>(`SELECT indent_line_id AS id, sum(nos)::int AS nos FROM rm_receipt_lots WHERE decision NOT IN ('REJECTED', 'DELETED') AND indent_line_id = ANY($1::int[]) GROUP BY 1`, ids) : []).map((r) => [r.id, Number(r.nos)]));
  const recd24 = await recdOn(lines24.map((l) => l.id));

  // ---------------------------------------------------------------- 3. complete the GRN – plan the new lots
  type NewLot = { orderId: number; indentId: number; line: { id: number; barLengthMm: number; sectionKey: string; sectionLabel: string | null }; measuredMm: number; nos: number; typedKg: number | null; decision: 'PENDING' | 'ACCEPTED'; override: string | null; remarks: string; inv: number };
  const newLots: NewLot[] = [];
  const grnSheet: Row[] = [];
  const kgm = (k: string) => kgpmMap.get(norm(k)) ?? null;
  for (const m of match.filter((x) => x.status === 'MISSING')) {
    const L = m.line;
    if (L.sectionKey === K75) continue;
    if (!ind24 || ind24.status !== 'ISSUED') continue;
    const cands = lines24.filter((l) => norm(l.sectionKey) === L.sectionKey && Math.abs(l.barLengthMm - L.lengthMm) <= tolMm).sort((a, b) => Math.abs(a.barLengthMm - L.lengthMm) - Math.abs(b.barLengthMm - L.lengthMm));
    if (!cands.length) {
      flag(`Invoice line ${L.no} ${L.label} ${L.lengthMm} × ${L.pcs}: no ${LANARSY_INDENT} line of this section within ${tolMm} mm – not booked`);
      continue;
    }
    const t = cands[0];
    const ordered = t.orderedBars ?? t.bars + t.bufferBars;
    const before = recd24.get(t.id) ?? 0;
    const over = Math.max(0, before + (L.pcs ?? 0) - ordered);
    const remark = `${INVOICE.no} line ${L.no}: ${L.label} ${L.lengthMm} mm × ${L.pcs} (completed by ${AIL1340_JOB})${over ? ` – over-supply ${over} bars beyond ordered ${ordered}: Puja decides` : ''}`;
    if (over) flag(`${L.label} ${L.lengthMm} × ${L.pcs} on ${LANARSY_INDENT} ${t.barLengthMm} mm line: ordered ${ordered}, received before ${before} → over-supply ${over} bars – Puja decides (not rejected)`);
    newLots.push({ orderId: ind24.orderId, indentId: ind24.id, line: t, measuredMm: L.lengthMm, nos: L.pcs ?? 0, typedKg: L.kg, decision: 'PENDING', override: null, remarks: remark, inv: L.no });
  }
  // Flat 75x6 × 6100
  const m75 = match.find((x) => x.line.no === 4)!;
  const estBars = Math.round(4250 / ((6100 / 1000) * kgpm75));
  if (m75.status === 'ENTERED') note('3 Flat 75x6 × 6100', `already entered (${m75.note}) – not added`);
  else if (pcs75 === null) flag(`Flat 75x6 × 6100 (4.250 MT): pcs are not on the invoice – give "flat75x6Pcs" (factory count / weighbridge) in the input. Hint only, never booked: 4250 kg ÷ (6.1 m × ${kgpm75} kg/m) ≈ ${estBars} bars`);
  else {
    const issued = mine.filter((l) => l.indent.status === 'ISSUED' && (revOf.get(l.id)?.orderedBars ?? 0) > 0);
    const recd75 = await recdOn(issued.map((l) => l.id));
    const ordered = [...issued].sort((a, b) => Number(b.indent.orderId === oz?.id) - Number(a.indent.orderId === oz?.id) || a.barLengthMm - b.barLengthMm || a.id - b.id);
    const spread = spreadBars(pcs75, ordered.map((l) => ({ id: l.id, open: (revOf.get(l.id)?.orderedBars ?? 0) - (recd75.get(l.id) ?? 0) })));
    if (!spread.length) flag('Flat 75x6 × 6100: no ISSUED CB-PO/128 75x6 line to receive on – not booked (issue the indent first)');
    const wt = receiptWtCheck({ actualKg: 4250, lengthMm: 6100, nos: pcs75, kgPerM: kgpm75, limitPct: wtLimit });
    note('3 Flat 75x6 × 6100 weight', `${pcs75} bars × 6.1 m × ${kgpm75} kg/m = ${wt.stdKg} kg standard vs invoice 4250 kg (${wt.devPct ?? 0} %)${wt.ok ? '' : ` – ${wt.message}`}`);
    for (const s of spread) {
      const l = issued.find((x) => x.id === s.id)!;
      const remark = `${AIL1340_LOT_TAG} (${INVOICE.no} line 4) on ${PO.no} ${l.barLengthMm} mm line${s.over ? ` – over-supply ${s.over} bars beyond the revised PO: Puja decides` : ''}`;
      if (s.over) flag(`Flat 75x6 × 6100: ${s.over} bars beyond the revised CB-PO/128 75x6 bars – Puja decides (not rejected)`);
      newLots.push({ orderId: l.indent.orderId, indentId: l.indentId, line: l, measuredMm: 6100, nos: s.nos, typedKg: null, decision: 'ACCEPTED', override: SUBST, remarks: remark, inv: 4 });
    }
  }
  // Lots booked at the indent length: the actual (invoice) length.
  const corrections = match.filter((m) => m.status === 'ENTERED').flatMap((m) => m.lengthToCorrect.map((x) => ({ m, x })));
  const weighedOld = await weighedKgOf(corrections.map((c) => c.x.lotId));
  for (const { m, x } of corrections) {
    const s = supplyLengthStatus(x.orderedLengthMm, m.line.lengthMm, st.tolPlusMm, stepMm);
    change('3 Length corrected (actual governs cutting)', `${x.receiptNo} lot ${x.lotId} ${m.line.label} × ${x.nos}`, `${x.measuredLengthMm} mm (booked at the indent length)`, `${m.line.lengthMm} mm (invoice / actual) · ${s.status}${s.status === 'SHORT' ? ' – below the ordered length: mapping decides, Puja decides on a proposed reject' : ''} · standard kg`);
    grnSheet.push({ GRN: x.receiptNo, Lot: x.lotId, Section: m.line.label, Nos: x.nos, 'OLD length mm': x.measuredLengthMm, 'NEW length mm': m.line.lengthMm, Action: apply ? 'CORRECTED' : 'WILL CORRECT' });
  }
  for (const n of newLots) {
    const kg = lotWeights({ typedKg: n.typedKg, lengthMm: n.measuredMm, nos: n.nos, kgPerM: kgm(n.line.sectionKey) });
    grnSheet.push({ GRN: grnNo ?? '–', Lot: 'new', Order: poOf.get(n.orderId) ?? n.orderId, 'Indent line': `${n.line.id} (${n.line.barLengthMm} mm)`, Section: n.line.sectionLabel ?? n.line.sectionKey, Nos: n.nos, 'OLD length mm': '–', 'NEW length mm': n.measuredMm, 'Kg (standard)': kg.wtKg, 'Invoice kg': n.typedKg ?? '', Decision: n.override ? `ACCEPTED – ${n.override}` : 'auto mapping', Note: n.remarks, Action: !grnNo ? 'NOT BOOKED – GRN unknown' : apply ? 'ADDED' : 'WILL ADD' });
    change('3 GRN completed', `${grnNo ?? 'GRN?'} · ${poOf.get(n.orderId) ?? n.orderId} · line ${n.line.id}`, 'not entered', `${n.line.sectionLabel ?? n.line.sectionKey} ${n.measuredMm} mm × ${n.nos} (ordered ${n.line.barLengthMm} mm), ${kg.wtKg ?? '?'} kg standard`, n.remarks);
  }

  // ---------------------------------------------------------------- 4. Flat 75x6 6100 bars: M1 / M2 first, ADV-33SETS, free
  const cut = { kerfMm: st.kerfMm, endAllowanceMm: st.endAllowanceMm };
  async function bomOf(orderId: number, marks: string[]) {
    const ups = await q<{ id: number; status: string; file_name: string | null }>(`SELECT id, status, file_name FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC`, orderId);
    const u = ups.find((x) => x.status === 'CORRECT') ?? ups[0];
    if (!u) return { lines: [] as Row[], bom: 'no BOM' };
    const ps = await q(`SELECT id, mark_no, section, section_key, length_mm, total_qty, qty_per_set, sets, supply_hold, raw FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`, u.id);
    const lines = ps.filter((p) => num(p.length_mm) > 0 && (norm((p.section_key as string) ?? (p.section as string)) === K75 || norm(p.section as string) === K75) && !isNotFabricated(p.raw) && marks.some((m) => markMatch(String(p.mark_no ?? ''), m)));
    return { lines, bom: `${u.status === 'CORRECT' ? 'validated BOM' : `latest BOM (${String(u.status).toLowerCase()})`}${u.file_name ? ` ${u.file_name}` : ''}` };
  }
  function num(v: unknown) { return nz(v); }
  const pcsOf = (p: Row) => num(p.total_qty) || num(p.qty_per_set) * (num(p.sets) || 1);
  /** Pieces cut (cutting entries, optionally only before a date) + pending / approved allocations (planning 65 etc.) per mark. */
  async function doneOf(orderId: number, cutsBefore: string | null) {
    const done = new Map<string, number>();
    const cuts = await q<{ mark: string; pcs: number }>(`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = $1 AND operation IN ('CROPPING', 'SHEARING') AND ($2::date IS NULL OR entry_date < $2::date) GROUP BY 1`, orderId, cutsBefore);
    const allocs = await q<{ mark: string; pcs: number }>(`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pcs), 0)::int AS pcs FROM stock_allocations WHERE order_id = $1 AND status IN ('PENDING', 'APPROVED') AND NOT (status = 'APPROVED' AND source_kind = 'CUT_PIECE') GROUP BY 1`, orderId).catch(() => [] as { mark: string; pcs: number }[]);
    for (const r of [...cuts, ...allocs]) done.set(loose(r.mark), (done.get(loose(r.mark)) ?? 0) + Number(r.pcs));
    return done;
  }
  const needRows: Row[] = [];
  const openLines: OpenLine[] = [];
  let m1Len: number | null = null;
  if (oz) {
    const b = await bomOf(oz.id, M1M2);
    const done = await doneOf(oz.id, INVOICE.date);
    for (const mk of M1M2) {
      const ls = b.lines.filter((p) => markMatch(String(p.mark_no ?? ''), mk));
      if (!ls.length) { flag(`${OZ_PO} mark ${mk}: no Flat 75x6 line on the ${b.bom} – nothing allocated for it`); continue; }
      const len = num(ls[0].length_mm);
      m1Len ??= len;
      const bomPcs = ls.reduce((a, p) => a + pcsOf(p), 0);
      const d = Math.min(bomPcs, done.get(loose(mk)) ?? 0);
      const given = m1m2In && m1m2In[mk] !== undefined ? Number(m1m2In[mk]) : null;
      const open = given !== null && Number.isFinite(given) && given >= 0 ? Math.round(given) : Math.max(0, bomPcs - d);
      needRows.push({ Order: oz.poNumber, Mark: mk, 'Length mm': len, 'BOM pcs': bomPcs, 'Done before 04-12 / allocated': d, 'To cut from 6100': open, Basis: given !== null ? 'input m1m2Pcs' : `${b.bom} less pieces cut before the receipt day and allocated (pieces cut on/after 04-12 are from these bars – Puja)` });
      if (open > 0) openLines.push({ key: `${oz.id}|${mk}`, orderId: oz.id, poNumber: oz.poNumber, markNo: mk, lengthMm: len, open, reservedRank: 0, priority: null, deliveryDue: null, planDate: null, partCode: null });
    }
    const keepRows = (await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, lengthMm: 6000 } })).filter((s) => norm(s.sectionKey) === K75);
    const keepReq = await q<{ id: number; status: string; ref_id: number | null; payload: Row }>(`SELECT id, status, ref_id, payload FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND status IN ('PENDING', 'APPLYING', 'APPROVED') AND order_id = $1`, oz.id);
    const keep75 = keepReq.filter((r) => norm(String(r.payload.section ?? '')) === K75);
    if (keepRows.length || keep75.length) {
      const per = m1Len ? cutsPerBar(6000, m1Len, cut.kerfMm, cut.endAllowanceMm).cuts : 0;
      flag(`Double cover check – Flat 75x6 6000 kept / assigned for ${OZ_PO} M1 / M2 by another job: ${keepRows.map((s) => `store row #${s.id} × ${s.qty}${s.reservedIndentNo ? ` (${s.reservedIndentNo})` : ''}`).join(', ') || '–'}; stock-assign requests ${keep75.map((r) => `#${r.id} ${r.status} ${r.payload.pcs ?? '?'} bars`).join(', ') || '–'} (${per} × ${m1Len ?? '?'} mm per 6000 bar). The 6100 bars now cover M1 / M2 first (Puja) – these 6000 bars would cover the same pieces twice: Puja decides whether to release them (not changed here)`);
    }
  }
  if (adv) {
    const b = await bomOf(adv.id, ADV_MARKS);
    const done = await doneOf(adv.id, null);
    const byLen = new Map<number, number>();
    const advNeeds: { mark: string; len: number; open: number; qps: number | null; bomPcs: number; d: number }[] = [];
    for (const mk of ADV_MARKS) {
      const ls = b.lines.filter((p) => loose(String(p.mark_no ?? '')) === loose(mk) || markMatch(String(p.mark_no ?? ''), mk)).filter((p) => !(mk === 'G-1' && /KIT/i.test(String(p.mark_no ?? ''))));
      if (!ls.length) { flag(`ADV-33SETS mark ${mk}: no Flat 75x6 line on the ${b.bom}`); continue; }
      const len = num(ls[0].length_mm);
      const bomPcs = ls.reduce((a, p) => a + pcsOf(p), 0);
      const d = Math.min(bomPcs, done.get(loose(mk)) ?? 0);
      advNeeds.push({ mark: mk, len, open: Math.max(0, bomPcs - d), qps: num(ls[0].qty_per_set) || null, bomPcs, d });
      byLen.set(len, (byLen.get(len) ?? 0) + Math.max(0, bomPcs - d));
    }
    // Stock already given to it (assigned rows + pending stock-assign requests of 75x6) is netted first.
    const own = (await prisma.rmStoreStock.findMany({ where: { active: true, qty: { gt: 0 }, reservedIndentNo: assignedIndentNo(adv.id) } })).filter((s) => norm(s.sectionKey) === K75);
    let pieces = [...byLen].map(([len, open]) => ({ len, open }));
    if (own.length) pieces = netOpenByBars(pieces, own.map((r) => ({ lengthMm: r.lengthMm, qty: r.qty })), st.endAllowanceMm, st.kerfMm);
    const pend = (await q<{ id: number; payload: Row }>(`SELECT id, payload FROM approval_requests WHERE type = 'STOCK_ASSIGN' AND status IN ('PENDING', 'APPLYING') AND order_id = $1`, adv.id)).filter((r) => norm(String(r.payload.section ?? '')) === K75);
    for (const r of pend) {
      let pc = (Number(r.payload.piecesPerBar) || 1) * (Number(r.payload.pcs) || 0);
      for (const p of pieces.sort((a, b2) => b2.len - a.len)) { const c = Math.min(pc, p.open); p.open -= c; pc -= c; }
    }
    if (own.length || pend.length) flag(`ADV-33SETS Flat 75x6 already covered and netted: ${own.map((s) => `store row #${s.id} × ${s.qty}`).join(', ') || '–'}; pending requests ${pend.map((r) => `#${r.id}`).join(', ') || '–'}`);
    const left = new Map(pieces.map((p) => [p.len, p.open]));
    for (const n of advNeeds) {
      const open = Math.min(n.open, left.get(n.len) ?? 0);
      left.set(n.len, (left.get(n.len) ?? 0) - open);
      needRows.push({ Order: adv.po_number, Mark: n.mark, 'Length mm': n.len, 'BOM pcs': n.bomPcs, 'Done before 04-12 / allocated': n.d, 'To cut from 6100': open, Basis: `${b.bom} less cut / allocated (planning 65 incl.) less stock already given` });
      if (open > 0) openLines.push({ key: `${adv.id}|${n.mark}`, orderId: adv.id, poNumber: adv.po_number, markNo: n.mark, lengthMm: n.len, open, reservedRank: 1, priority: null, deliveryDue: null, planDate: null, partCode: null, qtyPerSet: n.qps });
    }
  }
  const barsFor = m75.status === 'ENTERED' ? null : pcs75 ?? estBars;
  const plan = barsFor ? planBars(6100, barsFor, openLines, cut) : null;
  const byOrder = plan ? barsByOrder(plan.patterns, plan.barsIdle) : [];
  const nameOf = (id: number | null) => (id === null ? 'Free stock' : (poOf.get(id) ?? `order #${id}`));
  const allocSheet: Row[] = [];
  if (plan) {
    const lines = barPatternLines(plan.patterns, 6100);
    plan.patterns.forEach((p, i) => allocSheet.push({ Pattern: lines[i], Bars: p.bars, 'Remnant mm / bar': p.scrapMm, 'Scrap %': p.scrapPct, 'Goes to': nameOf(barsByOrder([p], 0)[0]?.orderId ?? null) }));
    if (plan.barsIdle) allocSheet.push({ Pattern: `${plan.barsIdle} bars uncut`, Bars: plan.barsIdle, 'Goes to': 'Free stock' });
    for (const o of byOrder) note(`4 6100 bars → ${nameOf(o.orderId)}`, `${o.bars} bars${pcs75 === null ? ' (estimate – count not given)' : ''}`);
    for (const [k, n] of plan.alloc) note(`4 pieces ${k.split('|')[1]} (${nameOf(Number(k.split('|')[0]))})`, `${n} pcs`);
    const short = openLines.filter((l) => (plan.alloc.get(l.key) ?? 0) < l.open);
    for (const l of short) flag(`${nameOf(l.orderId)} ${l.markNo} ${l.lengthMm} mm: ${l.open - (plan.alloc.get(l.key) ?? 0)} pcs not covered by the 6100 bars`);
  }
  if (m1Len) {
    const c = cutsPerBar(6100, m1Len, cut.kerfMm, cut.endAllowanceMm);
    note('4 M1 / M2 per 6100 bar', `${c.cuts} × ${m1Len} mm + kerf ${cut.kerfMm} mm per cut${cut.endAllowanceMm ? ` + end trim ${cut.endAllowanceMm} mm` : ''} → remnant ${c.remnantMm} mm`);
    if (c.cuts !== 5) flag(`Brief "5 cuts / bar, 350 mm remnant": at ${m1Len} mm only ${c.cuts} cuts fit a 6100 bar (5 × ${m1Len} = ${5 * m1Len} mm), remnant ${c.remnantMm} mm. 6100 − 5 × 1150 = 350 mm, so the brief's figure fits a 1150 mm piece (M1 length in Satya's BOM Rev1) – check the M1 / M2 length`);
  }

  // ---------------------------------------------------------------- 5. PO balance (75x6)
  const revByLen = new Map<number, number>();
  for (const l of mine) revByLen.set(l.barLengthMm, (revByLen.get(l.barLengthMm) ?? 0) + (revOf.get(l.id)?.orderedBars ?? 0));
  const before75 = await q<{ len: number; nos: number }>(`SELECT measured_length_mm AS len, sum(nos)::int AS nos FROM rm_receipt_lots WHERE decision NOT IN ('REJECTED', 'DELETED') AND indent_line_id = ANY($1::int[]) AND coalesce(remarks, '') NOT LIKE '%' || $2 || '%' GROUP BY 1`, mine.map((l) => l.id), AIL1340_LOT_TAG);
  const already75 = m75.status === 'ENTERED';
  const bal = poBalance({ revised: [...revByLen].map(([lengthMm, bars]) => ({ lengthMm, bars })), kgPerM: kgpm75, receivedBefore: before75.map((r) => ({ lengthMm: r.len, bars: r.nos })), delivery: already75 ? null : pcs75 !== null ? { lengthMm: 6100, bars: pcs75 } : null, deliveryKg: already75 ? 0 : 4250 });
  const balSheet: Row[] = [
    ...[...revByLen].map(([len, bars]) => ({ Item: `Revised CB-PO/128 75x6 ${len} mm`, Bars: bars, Kg: r3((len / 1000) * bars * kgpm75) })),
    { Item: 'Revised total', Bars: bal.orderedBars, Kg: bal.orderedKg },
    { Item: 'Received before on these lines', Bars: before75.reduce((a, r) => a + r.nos, 0), Kg: bal.receivedBeforeKg },
    { Item: `This delivery Flat 75x6 × 6100${pcs75 === null ? ' (invoice kg – count not given)' : ''}`, Bars: pcs75 ?? `≈ ${estBars}`, Kg: bal.deliveryKg },
    { Item: bal.verdict === 'STILL DUE' ? 'Still due from Aanchal' : bal.verdict === 'EXCEEDS PO' ? 'Delivered beyond the revised PO (Puja decides)' : 'Covered', Bars: bal.dueBarsEq === null ? '–' : `${Math.abs(bal.dueBarsEq)} bar-equivalents`, Kg: Math.abs(bal.dueKg) },
  ];
  note('5 CB-PO/128 75x6 balance', `${bal.verdict}: revised ${bal.orderedBars} bars / ${bal.orderedKg} kg, received ${bal.receivedBeforeKg + bal.deliveryKg} kg → ${bal.dueKg > 0 ? `${bal.dueKg} kg still due` : `${Math.abs(bal.dueKg)} kg beyond the PO`}`);

  // ---------------------------------------------------------------- 6. bill on the GRN
  const rate = Math.round((INVOICE.taxable / INVOICE.totalKg) * 100) / 100;
  const billRecs = [...grnRecs, ...[...recById.values()].filter((r) => !grnIds.has(r.id) && match.some((m) => m.status === 'ENTERED' && m.lots.some((x) => lotRec.get(x.lotId) === r.id)))];
  const billPlan = billRecs.map((r) => {
    const data: Record<string, unknown> = {};
    if (!r.invoiceNo) data.invoiceNo = INVOICE.no;
    else if (!isThisInv(r.invoiceNo)) flag(`Receipt ${r.receiptNo} has invoice ${r.invoiceNo} – not overwritten`);
    if (!r.vehicleNo) data.vehicleNo = INVOICE.vehicle;
    if (r.invoiceRate === null) data.invoiceRate = rate;
    if (!String(r.remarks ?? '').includes(INVOICE.no)) data.remarks = [r.remarks, BILL_NOTE].filter(Boolean).join(' · ').slice(0, 1000);
    if (ymd(r.receiptDate) !== INVOICE.date) data.receiptDate = D(INVOICE.date);
    return { r, data };
  });
  for (const { r, data } of billPlan) if (Object.keys(data).length) change('6 Bill / GRN header', `${r.receiptNo} (${r.order.poNumber})`, `invoice ${r.invoiceNo ?? '–'} · vehicle ${r.vehicleNo ?? '–'} · Rs/kg ${r.invoiceRate ?? '–'} · date ${dmy(ymd(r.receiptDate))}`, `invoice ${data.invoiceNo ?? r.invoiceNo} · vehicle ${data.vehicleNo ?? r.vehicleNo} · Rs/kg ${data.invoiceRate ?? r.invoiceRate} · date ${dmy(INVOICE.date)} · ${BILL_NOTE}`, 'amounts in the remark (no amount column on a GRN); Tally T05 matches by invoice no.');

  // ---------------------------------------------------------------- APPLY
  const lots75: { lotId: number; nos: number; orderId: number; lineId: number; kgb: number }[] = [];
  if (apply && au) {
    const { editReceiptLot, remapOrder } = await import('@/modules/rm/server/receipts');
    const { lockOrder } = await import('@/modules/rm/server/common');
    // 3a. lengths
    for (const { m, x } of corrections) {
      try {
        await editReceiptLot(x.lotId, { measuredLengthMm: m.line.lengthMm, nos: x.nos, wtKg: weighedOld.get(x.lotId) ?? null, heatNo: entered.find((e) => e.lotId === x.lotId)?.heatNo ?? null }, au);
        const r = recById.get(lotRec.get(x.lotId)!);
        if (r) ordersTouched.add(r.orderId);
      } catch (e) {
        flag(`Lot ${x.lotId} length not corrected: ${(e as Error).message}`);
      }
    }
    // 3b. new lots on the same GRN (a receipt of the same no. on the order when it has none)
    if (grnNo && newLots.length) {
      const weighCol = await hasWeighedKgColumn();
      const head = grnRecs[0] ?? null;
      for (const orderId of [...new Set(newLots.map((n) => n.orderId))]) {
        const mineLots = newLots.filter((n) => n.orderId === orderId);
        await prisma.$transaction(async (tx) => {
          await lockOrder(tx, orderId);
          let rec = await tx.rmReceipt.findFirst({ where: { orderId, OR: [{ receiptNo: grnNo! }, { receiptNo: { startsWith: `${grnNo}-` } }] }, orderBy: { id: 'asc' }, select: { id: true, receiptNo: true, indentId: true } });
          if (!rec) {
            rec = await tx.rmReceipt.create({
              data: { orderId, indentId: mineLots[0].indentId, receiptNo: grnNo!, receiptDate: D(INVOICE.date), supplier: v.name, vendorId: v.id, invoiceNo: INVOICE.no, invoiceRate: rate, vehicleNo: INVOICE.vehicle, millTcKey: head?.millTcKey ?? null, millTcName: head?.millTcName ?? null, millTcMake: head?.millTcMake ?? null, remarks: `${BILL_NOTE} · same GRN as ${grnNo} (lines of this order) – ${AIL1340_JOB}`, createdById: user!.id, createdByName: user!.name },
              select: { id: true, receiptNo: true, indentId: true },
            });
            await tx.editLog.create({ data: { tableName: 'rm_receipts', recordId: rec.id, fieldName: 'created (AIL 1340 – same GRN no.)', oldValue: null, newValue: `${grnNo} on ${poOf.get(orderId) ?? orderId}`, userId: user!.id, userName: user!.name } });
          }
          for (const n of mineLots) {
            const w = lotWeights({ typedKg: n.typedKg, lengthMm: n.measuredMm, nos: n.nos, kgPerM: kgm(n.line.sectionKey) });
            const plaus = receiptWtCheck({ actualKg: n.typedKg, lengthMm: n.measuredMm, nos: n.nos, kgPerM: kgm(n.line.sectionKey), limitPct: wtLimit });
            // Length substitution approved by Puja = OK (as AIL_REMAP_0612 for a length accepted at actual).
            const status = n.override ? 'OK' : supplyLengthStatus(n.line.barLengthMm, n.measuredMm, st.tolPlusMm, stepMm).status;
            const lot = await tx.rmReceiptLot.create({
              data: { receiptId: rec.id, indentLineId: n.line.id, sectionKey: n.line.sectionKey, sectionLabel: n.line.sectionLabel ?? n.line.sectionKey, orderedLengthMm: n.line.barLengthMm, measuredLengthMm: n.measuredMm, nos: n.nos, wtKg: w.wtKg, lengthStatus: status, decision: n.decision, ...(n.override ? { overrideRemark: n.override, overrideByName: user!.name, decisionReason: n.override } : {}), remarks: n.remarks.slice(0, 500) },
              select: { id: true },
            });
            if (weighCol && plaus.ok && w.weighedKg !== null) await saveWeighedKg(tx, [{ lotId: lot.id, kg: w.weighedKg }]);
            await tx.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: lot.id, fieldName: 'created (AIL 1340 inward completed)', oldValue: null, newValue: `${rec.receiptNo}: ${n.line.sectionLabel ?? n.line.sectionKey} ${n.measuredMm} mm × ${n.nos} on line ${n.line.id} (ordered ${n.line.barLengthMm} mm), ${w.wtKg} kg std${n.override ? `, ACCEPTED – ${n.override}` : ''}`, userId: user!.id, userName: user!.name } });
            if (n.inv === 4) lots75.push({ lotId: lot.id, nos: n.nos, orderId, lineId: n.line.id, kgb: (6100 / 1000) * kgpm75 });
          }
          await remapOrder(tx, orderId);
        }, { timeout: 60_000, maxWait: 10_000 });
        ordersTouched.add(orderId);
      }
    }
    // 4. allocation of the 6100 lots (MANUAL, Puja's order) – the other new lots through the app's automatic allocation
    const { lotAllocTable, allocateAndReserve, reserveOrders } = await import('@/modules/rm/server/lotAllocations');
    if (lots75.length) {
      if (!(await lotAllocTable())) flag('rm_lot_allocations missing (migration 20261211230000) – 6100 bars not allocated');
      else {
        const shares = sharesOverLots(lots75.map((l) => ({ lotId: l.lotId, nos: l.nos })), byOrder);
        const reason = `Puja 09-12-2026 (${INVOICE.no}): ${OZ_PO} M1 / M2 first, then ADV-33SETS (cutting optimizer on 6100), rest free stock`;
        for (const l of lots75) {
          const list = shares.get(l.lotId) ?? [{ orderId: null, bars: l.nos }];
          await prisma.$executeRawUnsafe(`UPDATE rm_lot_allocations SET active = false WHERE lot_id = $1 AND active`, l.lotId);
          for (const s of list) await prisma.$executeRawUnsafe(`INSERT INTO rm_lot_allocations (lot_id, order_id, indent_line_id, bars, kg, basis, reason, created_by_name) VALUES ($1, $2, $3, $4, $5, 'MANUAL', $6, $7)`, l.lotId, s.orderId, s.orderId === l.orderId ? l.lineId : null, s.bars, r3(s.bars * l.kgb), reason, user!.name);
          await log('rm_receipt_lots', l.lotId, 'allocation (Puja 09-12-2026)', null, list.map((s) => `${nameOf(s.orderId)}: ${s.bars}`).join(', '));
          for (const s of list) if (s.orderId) ordersTouched.add(s.orderId);
        }
      }
    }
    const own75 = new Set(lots75.map((l) => l.lotId));
    const otherLots = (await prisma.rmReceiptLot.findMany({ where: { receipt: { orderId: { in: [...ordersTouched] } }, remarks: { contains: `${INVOICE.no} line` } }, select: { id: true } })).map((l) => l.id).filter((id) => !own75.has(id));
    if (otherLots.length) { const a = await allocateAndReserve(otherLots, au, []); if (a) flag(a); }
    for (const n of await reserveOrders([...ordersTouched], au)) flag(`Reservation: ${n}`);
    // 6. bill on the GRN
    for (const { r, data } of billPlan) {
      if (!Object.keys(data).length) continue;
      await prisma.rmReceipt.update({ where: { id: r.id }, data });
      await log('rm_receipts', r.id, 'bill / GRN header', `invoice ${r.invoiceNo ?? '–'} · vehicle ${r.vehicleNo ?? '–'} · Rs/kg ${r.invoiceRate ?? '–'} · date ${ymd(r.receiptDate)} · ${r.remarks ?? ''}`, JSON.stringify(data));
      ordersTouched.add(r.orderId);
    }
    // 1b. IND-2-4 lines that carry this invoice: PO no. when they have none
    const lineIds = new Set<number>([...match.filter((m) => m.status === 'ENTERED').flatMap((m) => m.lots.map((x) => entered.find((e) => e.lotId === x.lotId)?.indentLineId ?? 0)), ...newLots.filter((n) => n.inv !== 4).map((n) => n.line.id)].filter(Boolean));
    for (const l of lines24.filter((x) => lineIds.has(x.id) && !x.orderRef)) {
      await prisma.rmIndentLine.update({ where: { id: l.id }, data: { orderRef: PO.no, orderDate: l.orderDate ?? D(PO.date), vendorId: l.vendorId ?? v.id, orderedToKind: l.orderedToKind === 'NOT_ORDERED' ? 'SUPPLIER' : l.orderedToKind, orderedToName: l.orderedToName ?? v.name } });
      await log('rm_indent_lines', l.id, 'PO no. CB-PO/128', `${l.orderedToKind} ${l.orderedToName ?? ''}`, PO.no);
    }
    // vendor checks re-run without any message to the vendor (Puja mails Aanchal herself)
    const { checkReceiptAndNotify } = await import('@/modules/vendor/server/notices');
    const { proposeReviews } = await import('@/modules/stores/server/inward');
    const rids = (await prisma.rmReceipt.findMany({ where: { orderId: { in: [...ordersTouched] }, OR: [{ receiptNo: grnNo ?? '-' }, { receiptNo: { startsWith: `${grnNo ?? '-'}-` } }] }, select: { id: true } })).map((r) => r.id);
    for (const rid of rids) {
      await checkReceiptAndNotify(rid, user!.name, { notify: false }).catch((e) => flag(`Vendor checks receipt #${rid}: ${(e as Error).message}`));
      await proposeReviews(rid).catch(() => undefined);
    }
    await prisma.editLog.create({ data: { tableName: 'app_maintenance', recordId: 0, fieldName: `${AIL1340_JOB} orders touched`, oldValue: null, newValue: JSON.stringify([...ordersTouched]), userId: user!.id, userName: user!.name } });
  }
  // 1b (dry run view)
  for (const l of lines24.filter((x) => !x.orderRef && (match.some((m) => m.status === 'ENTERED' && m.lots.some((y) => entered.find((e) => e.lotId === y.lotId)?.indentLineId === x.id)) || newLots.some((n) => n.inv !== 4 && n.line.id === x.id))))
    change('1 PO placed', `${LANARSY_INDENT} line ${l.id} ${l.sectionLabel ?? l.sectionKey} ${l.barLengthMm} mm`, `${l.orderedToKind} ${l.orderedToName ?? ''} – no PO no.`, PO.no, 'line carries invoice 1340');

  const lotsSheet: Row[] = apply
    ? (await ail1340Flat75x6Lots()).map((l) => ({ Lot: l.lotId, GRN: l.receiptNo, 'On order': l.poNumber, Bars: l.nos, 'Allocated to': l.allocations.map((a) => `${nameOf(a.orderId)}: ${a.bars}`).join(', ') }))
    : [{ Note: 'Lots are made on apply; the M1 / M2 cutting entries (ORDER9_M1M2_0912) name them as material source (ail1340Flat75x6Lots).' }];
  note('Result', apply ? `${changes.length} change(s) written; ${flags.length} flag(s) – see the sheets` : `${changes.length} change(s) to make; ${flags.length} flag(s)`);
  return {
    Summary: summary,
    'OLD vs NEW': changes,
    Flags: flags,
    '1 PO lines CB-PO-128': poSheet,
    '2 Invoice vs entered': invSheet,
    '3 GRN completed': grnSheet,
    '4 Need from 6100': needRows,
    '4 Bars per mark': allocSheet,
    '4 6100 lots': lotsSheet,
    '5 PO balance 75x6': balSheet,
  };
}
